import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { loadUri } from './generate';
import { MOCK_MODELS, type MockModel } from './models';
import { dominantPitch, PRESET_PITCH, pitchFor, pitchOfVoice, speechDuration, tone, toWav } from './speech';
import { type NewTask, TaskError, type TaskOutput, type TaskStore } from './tasks';

/**
 * The gateway's speech API (docs/design/dialogue.md#mock-gateway): lines spoken by a voice, voices designed from a
 * description or cloned from a recording, and the presets. As strict as mm-gateway: a field its contract does not have,
 * or a control the model does not declare, is refused with the gateway's status and code.
 */

export interface SpeechIssue {
  loc: string;
  msg: string;
}

/** A request the gateway turns away; no task is made. */
export class SpeechRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly errors?: SpeechIssue[],
  ) {
    super(message);
  }
}

const invalid = (issues: SpeechIssue[]) =>
  new SpeechRefusal(422, 'validation_error', 'Request validation failed.', issues);

const Language = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);
const Name = z.string().min(1).max(128).regex(/\S/);
const PreviewText = z.string().min(1).max(1000).regex(/\S/);
const Texts = z.array(z.strictObject({ type: z.literal('text'), text: z.string().min(1) })).min(1);

const envelope = {
  model: z.string().nullish(),
  routing: z.looseObject({}).nullish(),
  metadata: z.record(z.string(), z.unknown()).optional(),
};

/** The contract's request bodies (openapi/mm-gateway.openapi.json; the contract test compares the verdicts). */
export const AudioRequestSchema = z.strictObject({
  ...envelope,
  input: Texts,
  parameters: z
    .strictObject({
      bitrate_kbps: z.int().min(8).max(320).nullish(),
      delivery: z.enum(['remote', 'inline']).nullish(),
      file_format: z.enum(['mp3', 'wav', 'pcm', 'flac', 'opus', 'aac']).nullish(),
      instructions: z.string().min(1).max(4096).nullish(),
      language: Language.nullish(),
      sample_rate_hz: z.int().min(8000).max(48000).nullish(),
      seed: z.int().min(0).max(4294967295).nullish(),
      speed: z.number().min(0.25).max(4).nullish(),
      timestamps: z.literal('word').nullish(),
      voice: z
        .string()
        .max(128)
        .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
        .default('default'),
    })
    .prefault({}),
});

export const VoiceDesignRequestSchema = z.strictObject({
  ...envelope,
  input: Texts,
  parameters: z.strictObject({
    name: Name,
    preview_text: PreviewText.nullish(),
    language: Language.nullish(),
  }),
});

export const VoiceCloneRequestSchema = z.strictObject({
  ...envelope,
  input: z
    .array(
      z.strictObject({
        type: z.literal('audio'),
        uri: z.string().min(1),
        role: z.enum(['sample', 'prompt']).optional(),
        transcript: PreviewText.nullish(),
      }),
    )
    .min(1)
    .max(10),
  parameters: z.strictObject({
    name: Name,
    description: z.string().max(1000).nullish(),
    language: Language.nullish(),
    normalize_volume: z.boolean().nullish(),
    preview_text: PreviewText.nullish(),
    remove_background_noise: z.boolean().nullish(),
  }),
  consent: z.strictObject({
    granted: z.literal(true),
    language: z
      .string()
      .regex(/^[a-z]{2,3}$/)
      .nullish(),
    recording_uri: z.string().min(1).nullish(),
  }),
});

function parse<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  throw invalid(r.error.issues.map((i) => ({ loc: i.path.map(String).join('.') || 'body', msg: i.message })));
}

const SPEECH_MODELS = MOCK_MODELS.filter((m) => m.modality === 'audio');

/** The model asked for, or with auto routing the first one that takes the request. */
function choose(asked: string | null | undefined, issue: (m: MockModel) => SpeechIssue | null): MockModel {
  if (asked && asked !== 'auto') {
    const model = SPEECH_MODELS.find((m) => m.id === asked);
    if (!model) throw new SpeechRefusal(404, 'model_not_found', `Model '${asked}' was not found.`);
    const found = issue(model);
    if (found) throw invalid([found]);
    return model;
  }
  const found = SPEECH_MODELS.map(issue);
  const i = found.indexOf(null);
  if (i < 0) throw invalid([found[0]!]);
  return SPEECH_MODELS[i]!;
}

/** Controls of speech and the limit that declares each one. */
const CONTROLS = {
  seed: 'supports_seed',
  language: 'supports_language',
  instructions: 'supports_instructions',
  timestamps: 'supports_word_timestamps',
} as const;
/** Output controls of the contract that neither mock model declares. */
const UNDECLARED = ['bitrate_kbps', 'delivery', 'file_format', 'sample_rate_hz', 'speed'] as const;

const chars = (text: string) => [...text].length;
const outside = (text: string, min: number, max: number) => chars(text) < min || chars(text) > max;
const ms = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** The words of a text spread evenly over its speech, as wide as they are long. */
function spreadWords(text: string, duration: number): NonNullable<TaskOutput['words']> {
  const words = [...text.matchAll(/\S+/g)];
  const step = (duration - 0.2) / Math.max(1, text.length);
  return words.map((m) => ({
    text: m[0],
    start_seconds: ms(0.1 + m.index * step),
    end_seconds: ms(0.1 + (m.index + m[0].length) * step),
  }));
}

const voiceId = (pitch: number) =>
  `voice_${Math.max(60, Math.min(999, Math.round(pitch)))}x${randomBytes(6).toString('hex')}`;

type Prepared = Pick<NewTask, 'modality' | 'model' | 'run' | 'id' | 'voice'> & {
  /** What a failed task of this kind says (the gateway gives no reason). */
  failure: string;
};

export class MockSpeech {
  /** How often each design was asked for: asked again, it is another voice, as at a provider. */
  private readonly designs = new Map<string, number>();

  constructor(
    private readonly dir: string,
    private readonly store: TaskStore,
  ) {}

  private async audio(pitch: number, duration: number): Promise<TaskOutput> {
    const mp3 = await tone(this.dir, pitch, duration, 'mp3');
    return {
      uri: `data:audio/mpeg;base64,${mp3.toString('base64')}`,
      mime_type: 'audio/mpeg',
      duration_seconds: ms(duration),
    };
  }

  /** `POST /v1/audio`. */
  async speech(body: unknown): Promise<Prepared> {
    const req = parse(AudioRequestSchema, body);
    const text = req.input.map((p) => p.text).join('\n');
    const p = req.parameters;
    const own = p.voice.startsWith('voice_') ? this.store.get(p.voice) : undefined;
    if (p.voice.startsWith('voice_')) {
      if (own?.object !== 'voice') throw new SpeechRefusal(404, 'task_not_found', 'Voice not found.');
      if (own.status !== 'succeeded')
        throw new SpeechRefusal(409, 'voice_not_ready', 'The voice is not ready for speech generation.');
    } else if (!(p.voice in PRESET_PITCH)) {
      const message = 'Unknown voice preset. Choose a voice from GET /v1/voices.';
      throw new SpeechRefusal(400, 'invalid_request_error', message);
    }
    const model = choose(req.model, (m) => {
      if (own && own.model !== m.id)
        return { loc: 'parameters.voice', msg: 'The voice belongs to another model.' };
      if (!own && p.voice !== 'default' && !m.presets)
        return { loc: 'parameters.voice', msg: 'Voice preset is unavailable for this model.' };
      for (const field of UNDECLARED)
        if (p[field] != null) return { loc: `parameters.${field}`, msg: 'Not supported by this model.' };
      for (const [field, limit] of Object.entries(CONTROLS))
        if (p[field as keyof typeof CONTROLS] != null && m.limits[limit] !== true)
          return { loc: `parameters.${field}`, msg: 'Not supported by this model.' };
      if (chars(text) > Number(m.limits.max_prompt_chars))
        return { loc: 'input', msg: `Up to ${m.limits.max_prompt_chars} characters.` };
      return null;
    });
    return {
      modality: 'audio',
      model: model.id,
      failure: 'Speech generation failed.',
      run: async () => {
        const duration = speechDuration(text);
        const audio = await this.audio(pitchOfVoice(p.voice), duration);
        if (p.timestamps) audio.words = spreadWords(text, duration);
        return { outputs: [audio], usage: { input_characters: chars(text), duration_seconds: ms(duration) } };
      },
    };
  }

  /** `POST /v1/voices/designs`: the limits every provider's design shares (20 to 500, and 100 to 150 characters). */
  async design(body: unknown): Promise<Prepared> {
    const req = parse(VoiceDesignRequestSchema, body);
    const description = req.input.map((p) => p.text).join('\n');
    const { name, preview_text: preview } = req.parameters;
    const model = choose(req.model, (m) => {
      if (!m.limits.supports_voice_design) return { loc: 'model', msg: 'This model does not design voices.' };
      if (outside(description, 20, 500))
        return { loc: 'input', msg: 'A description of 20 to 500 characters.' };
      if (preview && outside(preview, 100, 150))
        return { loc: 'parameters.preview_text', msg: 'Preview text of 100 to 150 characters.' };
      return null;
    });
    const key = `${description}:${name}`;
    const n = this.designs.get(key) ?? 0;
    this.designs.set(key, n + 1);
    const pitch = pitchFor(`${key}:${n}`);
    const said = preview ?? 'Hello, this is my voice. I will tell you a story tonight.';
    return {
      modality: 'voice',
      model: model.id,
      id: voiceId(pitch),
      voice: { kind: 'designed', name },
      failure: 'Voice design failed.',
      run: async () => ({
        preview: await this.audio(pitch, Math.min(4, speechDuration(said))),
        usage: { input_characters: chars(said) },
      }),
    };
  }

  /** `POST /v1/voices`: the voice sounds at the pitch of its recording; one without a sound cannot be cloned. */
  async clone(body: unknown): Promise<Prepared> {
    const req = parse(VoiceCloneRequestSchema, body);
    const model = choose(req.model, (m) =>
      m.limits.supports_voice_cloning ? null : { loc: 'model', msg: 'This model does not clone voices.' },
    );
    const pitch = await loadUri(req.input[0]!.uri)
      .then((sample) => toWav(this.dir, sample))
      .then(dominantPitch)
      .catch(() => null);
    const failure = 'Voice cloning failed.';
    return {
      modality: 'voice',
      model: model.id,
      id: voiceId(pitch ?? 200),
      voice: { kind: 'cloned', name: req.parameters.name },
      failure,
      run: async () => {
        if (pitch === null) throw new TaskError('generation_failed', failure);
        return {};
      },
    };
  }

  /** A preset as a voice of the contract: its id is its name, and no model made it. */
  preset(id: string, baseUrl: string): Record<string, unknown> | null {
    if (!(id in PRESET_PITCH)) return null;
    return {
      id,
      object: 'voice',
      kind: 'preset',
      name: id,
      status: 'succeeded',
      verification_required: false,
      metadata: {},
      links: { self: `${baseUrl}/v1/voices/${id}` },
    };
  }

  /** The presets by name. */
  presets(baseUrl: string): Record<string, unknown>[] {
    return Object.keys(PRESET_PITCH)
      .sort()
      .map((id) => this.preset(id, baseUrl)!);
  }
}
