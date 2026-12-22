import {
  canonicalJson,
  type GatewayOutput,
  type GatewaySpeechRequest,
  type GatewayVoiceDesignRequest,
  gatewayModelStatus,
  type ModelLimitsEntry,
  speechAbilities,
  speechControls,
  speechModels,
  TakeLineSchema,
  type Voice,
  voiceDesignText,
} from '@rideo/shared';
import type { SpeechConfig } from '../config';
import { AppError } from '../errors';
import {
  type GatewayClient,
  GatewayHttpError,
  GatewayTaskError,
  type GenerateOptions,
  logIds,
} from '../gateway/gateway-client';
import type { Metrics } from '../metrics';
import { sha256 } from '../util/crypto';

/** Audio the gateway made, as the URI it answered with (`data:` or http): `MediaStore.downloadTo` reads both. */
export interface SpokenAudio {
  uri: string;
  mime: string;
}

export interface Speech extends SpokenAudio {
  /** Where the words are within the audio (seconds), when the model times them. */
  span?: { start: number; end: number };
  /** Every word with its time in the audio (animated captions, docs/design/localization.md). */
  words?: { text: string; start: number; end: number }[];
}

/** A finished voice to choose from, with what it sounds like. */
export interface VoiceOffer {
  voiceId: string;
  /** The speech model that made it. */
  model: string | null;
  source: 'designed' | 'preset';
  sample: SpokenAudio;
}

/** The key, metadata and callbacks of one step's gateway task: jobs record speech and voices apart. */
export type AskOptions = (modality: 'audio' | 'voice', step: string) => GenerateOptions;

type Log = { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void };

/** A refusal of the request itself: another model, voice or recording may do. */
const refused = (err: unknown): err is GatewayHttpError =>
  err instanceof GatewayHttpError && (err.status === 400 || err.status === 404 || err.status === 422);

/** The gateway does not have the voice, or made it with another API key. */
function voiceGone(err: unknown): err is GatewayHttpError {
  if (!(err instanceof GatewayHttpError)) return false;
  if (err.status === 404) return err.problemCode === 'task_not_found';
  return err.status === 403 || (err.status === 400 && /voice preset/i.test(err.message));
}

const mimeOf = (out: GatewayOutput) => out.mime_type?.split(';')[0]?.trim() || 'audio/mpeg';

/** The words of an output on its own clock, when they are few and short enough for a take's line. */
function timing(out: GatewayOutput): Pick<Speech, 'span' | 'words'> {
  const words = (out.words ?? []).map((w) => ({
    text: w.text,
    start: w.start_seconds,
    end: Math.max(w.start_seconds, w.end_seconds),
  }));
  if (!words.length) return {};
  const span = { start: words[0]!.start, end: words.at(-1)!.end };
  return TakeLineSchema.shape.words.safeParse(words).success ? { span, words } : { span };
}

/**
 * Dialogue voices through mm-gateway's speech API (docs/design/dialogue.md#the-speech-model): which model is asked,
 * and which fields it is sent, follow from the setting and from the limits the gateway lists, since the gateway
 * refuses what a model does not take.
 */
export class SpeechClient {
  /** Voices the model in Settings was refused for: the model that made them is asked first from then on. */
  private readonly unspeakable = new Set<string>();

  constructor(
    private readonly deps: {
      gateway: GatewayClient;
      config: SpeechConfig;
      metrics?: Metrics;
      log?: Log;
    },
  ) {}

  /** `auto`, or the model in Settings. */
  get model(): string {
    return this.deps.config.model;
  }

  /** What the models that may be used can do; while the gateway does not list them, everything (it will say). */
  async capabilities(): Promise<{ model: string; design: boolean; clone: boolean }> {
    const entries = await this.listed();
    const usable = entries && speechModels(entries, this.model);
    return {
      model: this.model,
      design: !usable || usable.length > 0,
      clone: !usable || speechAbilities(usable).clone,
    };
  }

  /** The gateway's speech models, or null while it does not answer. */
  private listed(): Promise<ModelLimitsEntry[] | null> {
    return this.deps.gateway.modelLimits('audio').catch(() => null);
  }

  /** The models the setting may use (null while the gateway does not list any); `tts_unavailable` when it has none. */
  private async usable(): Promise<ModelLimitsEntry[] | null> {
    const entries = await this.listed();
    if (!entries) return null;
    const usable = speechModels(entries, this.model);
    if (usable.length) return usable;
    const all = speechModels(entries, 'auto').map((e) => e.id);
    throw new AppError('tts_unavailable', gatewayModelStatus(this.model, all).detail!);
  }

  /** Fails with `tts_unavailable` when no model that may be used clones voices. */
  async requireCloning(): Promise<void> {
    const models = await this.usable();
    if (!models || speechAbilities(models).clone) return;
    throw new AppError(
      'tts_unavailable',
      this.model === 'auto'
        ? 'None of mm-gateway’s speech models clones voices: add one that does (MiniMax, ElevenLabs, DashScope or Fish Audio)'
        : `${this.model} does not clone voices: set a speech model that does (Settings → Voices and sound)`,
    );
  }

  /**
   * Voices to choose from: designed from the description, or without a model that designs, the gateway's presets
   * reading the text. Fewer than asked for when some could not be made, and an error when none could.
   */
  async design(
    req: { name: string; description: string; text: string; seed: number },
    ask: AskOptions,
  ): Promise<VoiceOffer[]> {
    const models = await this.usable();
    const designers = models?.filter((m) => m.limits?.supports_voice_design === true);
    if (models && !designers!.length) return this.presets(req, models, ask);
    // Models that write the preview's text themselves refuse one (Gemini)
    const reads = !designers || designers.some((m) => m.limits?.supports_preview_text !== false);
    const made = await Promise.allSettled(
      Array.from({ length: this.deps.config.previews }, (_, i) => this.designOne(req, i, reads, ask)),
    );
    const offers = made.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failures = made.flatMap((r) => (r.status === 'rejected' ? [r.reason as Error] : []));
    const aborted = failures.find((e) => e.name === 'AbortError');
    if (aborted || !offers.length) throw aborted ?? failures[0];
    if (failures.length)
      this.deps.log?.warn(
        {
          ...logIds(ask('voice', 'design')),
          made: offers.length,
          failed: failures.length,
          err: failures[0]!.message,
        },
        'some of the voices could not be designed',
      );
    return offers;
  }

  private async designOne(
    req: { name: string; description: string; text: string },
    i: number,
    reads: boolean,
    ask: AskOptions,
  ): Promise<VoiceOffer> {
    const body: GatewayVoiceDesignRequest = {
      ...this.pinned(this.model),
      input: [{ type: 'text', text: voiceDesignText(req.description) }],
      parameters: {
        name: `${req.name.slice(0, 100)} ${i + 1}`,
        ...(reads ? { preview_text: req.text } : {}),
      },
    };
    const voice = await this.counted('design', this.model, () =>
      this.deps.gateway.designVoice(body, this.keyed(ask('voice', `design-${i}`), body)),
    );
    const made = { voiceId: voice.id, model: voice.model || null, source: 'designed' as const };
    if (voice.preview?.uri)
      return { ...made, sample: { uri: voice.preview.uri, mime: mimeOf(voice.preview) } };
    // No preview came with it: the voice reads the text itself
    const { uri, mime } = await this.say(
      'speak',
      { voiceId: voice.id, model: made.model ?? undefined, text: req.text, controls: {} },
      ask('audio', `design-${i}-sample`),
    );
    return { ...made, sample: { uri, mime } };
  }

  /** The gateway's presets, each reading the text, in an order the seed gives; the ones a model refuses are skipped. */
  private async presets(
    req: { description: string; text: string; seed: number },
    models: ModelLimitsEntry[],
    ask: AskOptions,
  ): Promise<VoiceOffer[]> {
    const ids = (await this.deps.gateway.voices(ask('audio', 'voices').signal))
      .filter((v) => v.kind === 'preset')
      .map((v) => v.id);
    // `default` is one of the provider's own voices, so it comes last
    const named = ids.filter((id) => id !== 'default');
    const start = named.length ? req.seed % named.length : 0;
    const order = [...named.slice(start), ...named.slice(0, start), ...ids.filter((id) => id === 'default')];
    // The description steers a preset, here as in the lines it will speak; auto routing then picks a model it steers
    const steered = models.some((m) => m.limits?.supports_instructions);
    const controls = speechControls(
      { supports_instructions: steered },
      { seed: req.seed, instructions: req.description },
    );
    const offers: VoiceOffer[] = [];
    let failure: unknown = new AppError('tts_unavailable', 'mm-gateway lists no voice to choose from');
    for (const id of order) {
      if (offers.length >= this.deps.config.previews) break;
      const opts = ask('audio', `preset-${id}`);
      try {
        const said = await this.say(
          'preset',
          { voiceId: id, model: this.pinned(this.model).model, text: req.text, controls },
          opts,
        );
        offers.push({
          voiceId: id,
          model: said.model,
          source: 'preset',
          sample: { uri: said.uri, mime: said.mime },
        });
      } catch (err) {
        if (opts.signal?.aborted) throw err;
        failure = err;
        if (!refused(err)) break;
      }
    }
    if (!offers.length) throw failure;
    return offers;
  }

  /** A voice from a recording of it (the caller has the speaker's consent, docs/design/provenance.md). */
  async clone(
    req: { name: string; recording: string; durationSec: number },
    opts: GenerateOptions,
  ): Promise<{ voiceId: string; model: string | null }> {
    try {
      const voice = await this.counted('clone', this.model, () =>
        this.deps.gateway.cloneVoice(
          {
            ...this.pinned(this.model),
            input: [{ type: 'audio', uri: req.recording }],
            parameters: { name: req.name.slice(0, 128) },
            consent: { granted: true },
          },
          opts,
        ),
      );
      return { voiceId: voice.id, model: voice.model || null };
    } catch (err) {
      if (!(err instanceof GatewayTaskError) && !refused(err)) throw err;
      if (err instanceof GatewayTaskError && err.taskCode === 'verification_required')
        throw new AppError(
          'gateway_error',
          'The voice’s provider wants to verify the speaker before it clones them: verify them in the provider’s console, or set a speech model that clones without it (Settings → Voices and sound)',
        );
      throw new AppError(
        'gateway_error',
        `The recording could not be cloned (${err.message}). Providers want 10 seconds or more of one clear voice; this one has ${req.durationSec.toFixed(1)} s.`,
      );
    }
  }

  /**
   * A line in a character's voice (rule V3), by the model in Settings (`auto`: the one that made the voice, so the
   * character does not change sound with the gateway's routing). A voice belongs to the provider that made it: when
   * that model cannot speak it, the one that made it does.
   */
  async speak(
    line: {
      /** Whose voice it is, for errors. */
      who: string;
      voice: Pick<Voice, 'voiceId' | 'model' | 'source' | 'description'>;
      text: string;
      seed: number;
      language?: string;
    },
    opts: GenerateOptions,
  ): Promise<Speech> {
    const { voice } = line;
    const voiceId = voice.voiceId!;
    const maker = voice.model ?? undefined;
    const auto = this.model === 'auto';
    // undefined: the gateway chooses
    const choices = auto ? [maker, undefined] : maker ? [this.model, maker] : [this.model];
    const order = [...new Set(choices)];
    const known = order.filter((m) => !this.unspeakable.has(`${m} ${voiceId}`));
    const entries = await this.listed();
    for (const [k, model] of known.entries()) {
      const limits = entries?.find((e) => e.id === model)?.limits;
      const controls = speechControls(limits, {
        seed: line.seed,
        language: line.language,
        // A designed voice already is its description, and a clone its recording
        ...(voice.source === 'preset' ? { instructions: voice.description } : {}),
      });
      try {
        return await this.say('speak', { voiceId, model, text: line.text, controls }, opts);
      } catch (err) {
        if (voiceGone(err))
          throw new AppError(
            'voice_missing',
            `mm-gateway cannot speak ${line.who}’s voice: it does not have it any more, or another API key made it (${err.message}). Unlock the voice, then design or clone a new one`,
          );
        if (k + 1 >= known.length || !refused(err)) throw err;
        this.unspeakable.add(`${model} ${voiceId}`);
        this.deps.log?.warn(
          { ...logIds(opts), voiceId, model, instead: known[k + 1] ?? 'auto', err: err.message },
          auto
            ? 'the model that made the voice cannot speak it any more; the gateway chooses one'
            : 'the voice is spoken by the model that made it',
        );
      }
    }
    throw new AppError('gateway_error', `no speech model can speak ${line.who}’s voice`);
  }

  /** One spoken task. */
  private async say(
    op: 'speak' | 'preset',
    req: {
      voiceId: string;
      model: string | undefined;
      text: string;
      controls: Omit<GatewaySpeechRequest['parameters'], 'voice'>;
    },
    opts: GenerateOptions,
  ): Promise<Speech & { model: string | null }> {
    const body: GatewaySpeechRequest = {
      ...(req.model ? { model: req.model } : {}),
      input: [{ type: 'text', text: req.text }],
      parameters: { voice: req.voiceId, ...req.controls },
    };
    const task = await this.counted(op, req.model ?? 'auto', () =>
      this.deps.gateway.speak(body, this.keyed(opts, body)),
    );
    const model = task.model || req.model || null;
    this.deps.metrics?.ttsCharacters.inc({ model: model ?? 'auto' }, [...req.text].length);
    const out = task.outputs![0]!;
    return { uri: out.uri, mime: mimeOf(out), model, ...timing(out) };
  }

  /** The model field of a request; nothing with `auto`, so the gateway chooses. */
  private pinned(model: string): { model?: string } {
    return model === 'auto' ? {} : { model };
  }

  /**
   * The step's key with a digest of what is asked: the fields follow from limits and refusals that may differ when
   * the job runs again, and the gateway refuses a key it knows with another request.
   */
  private keyed(opts: GenerateOptions, body: object): GenerateOptions {
    return { ...opts, idempotencyKey: `${opts.idempotencyKey}:${sha256(canonicalJson(body)).slice(0, 12)}` };
  }

  private async counted<T extends { model: string }>(
    op: 'design' | 'preset' | 'clone' | 'speak',
    model: string,
    call: () => Promise<T>,
  ): Promise<T> {
    try {
      const made = await call();
      this.deps.metrics?.tts.inc({ model: made.model || model, op, outcome: 'ok' });
      return made;
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError')
        this.deps.metrics?.tts.inc({ model, op, outcome: voiceGone(err) ? 'missing' : 'error' });
      throw err;
    }
  }
}
