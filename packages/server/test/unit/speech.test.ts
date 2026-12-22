import { type RunningMockGateway, startMockGateway } from '@rideo/mock-gateway';
import type { GatewaySpeechRequest, GatewayTask, GatewayVoice, ModelLimitsEntry } from '@rideo/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AskOptions, SpeechClient } from '../../src/ai/speech';
import {
  GatewayClient,
  GatewayHttpError,
  GatewayTaskError,
  type GenerateOptions,
} from '../../src/gateway/gateway-client';
import { Metrics } from '../../src/metrics';

/** Dialogue voices through mm-gateway's speech API (docs/design/dialogue.md#the-speech-model). */

const DESCRIPTION = 'A warm alto with a coastal accent, unhurried.';
const TEXT =
  'Who keeps sending these letters? My name is Mira. I have waited a long time to tell this story, and I will.';

/** A second of a tone as a WAV data URI (silent at 0 Hz). */
function recording(hz: number, sec = 1): string {
  const rate = 16_000;
  const pcm = Buffer.alloc(rate * sec * 2);
  for (let i = 0; i < rate * sec; i++)
    pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 12_000), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return `data:audio/wav;base64,${Buffer.concat([head, pcm]).toString('base64')}`;
}

const pitchOf = (voiceId: string) => Number(/^voice_(\d+)x/.exec(voiceId)?.[1]);

describe('the speech client against the mock gateway', () => {
  let gw: RunningMockGateway;
  let gateway: GatewayClient;
  let metrics: Metrics;
  const log = { info: vi.fn(), warn: vi.fn() };
  let job = 0;

  beforeAll(async () => {
    gw = await startMockGateway({ latencyMs: 10 });
  });
  afterAll(async () => {
    await gw.close();
  });
  beforeEach(() => {
    metrics = new Metrics();
    log.warn.mockClear();
    job++;
    gateway = new GatewayClient({
      url: gw.url,
      pollMs: 10,
      timeoutsSec: { image: 30, video: 30, music: 30, audio: 30, voice: 30 },
      metrics,
    });
  });

  const speech = (model = 'auto', previews = 3) =>
    new SpeechClient({ gateway, config: { model, previews }, metrics, log });
  const opts = (step: string, id = `job-${job}`): GenerateOptions => ({
    idempotencyKey: `${id}:${step}:0`,
    metadata: { rideo_project: 'prj_1', rideo_job: id, rideo_step: step },
  });
  const ask =
    (id?: string): AskOptions =>
    (_modality, step) =>
      opts(step, id);
  /** The bodies of the tasks made since. */
  const made = (since: number) =>
    gw.store.created.slice(since).map((t) => gw.store.requests.get(t.id) as any);
  const count = (op: string, outcome: string, model = 'mock-speech-v1') =>
    metrics.tts.get({ model, op, outcome });

  it('designs as many voices as the studio offers, each heard reading the character’s lines', async () => {
    const since = gw.store.created.length;
    const offers = await speech().design(
      { name: 'Mira', description: 'warm alto', text: TEXT, seed: 7 },
      ask(),
    );
    expect(offers).toHaveLength(3);
    for (const o of offers)
      expect(o).toMatchObject({
        voiceId: expect.stringMatching(/^voice_/),
        model: 'mock-speech-v1',
        source: 'designed',
        sample: { mime: 'audio/mpeg', uri: expect.stringMatching(/^data:audio\/mpeg;base64,/) },
      });
    const bodies = made(since);
    expect(bodies.map((b) => b.parameters.name).sort()).toEqual(['Mira 1', 'Mira 2', 'Mira 3']);
    for (const b of bodies) {
      // padded to what every provider takes, and no model with `auto`: the gateway chooses
      expect(b.input[0].text).toBe('warm alto speaking voice, clear and expressive');
      expect(b.parameters.preview_text).toBe(TEXT);
      expect(b).not.toHaveProperty('model');
    }
    expect(count('design', 'ok')).toBe(3);
    // the number to offer is the studio's (RIDEO_TTS_PREVIEWS); a pinned model is asked for by name
    const one = await speech('mock-speech-v1', 1).design(
      { name: 'Tom', description: DESCRIPTION, text: TEXT, seed: 7 },
      ask(),
    );
    expect(one).toHaveLength(1);
    expect(made(since).at(-1)).toMatchObject({ model: 'mock-speech-v1', parameters: { name: 'Tom 1' } });
  });

  it('gives a job that runs again the voices it made, and a new design others', async () => {
    const req = { name: 'Mira', description: DESCRIPTION, text: TEXT, seed: 7 };
    const first = await speech().design(req, ask('design-1'));
    const since = gw.store.created.length;
    const resumed = await speech().design(req, ask('design-1'));
    expect(resumed.map((o) => o.voiceId)).toEqual(first.map((o) => o.voiceId));
    expect(gw.store.created.length).toBe(since);
    const other = await speech().design(req, ask('design-2'));
    expect(other.map((o) => o.voiceId)).not.toEqual(first.map((o) => o.voiceId));
  });

  it('offers the presets, steered by the description, when no model designs voices', async () => {
    const since = gw.store.created.length;
    const lite = speech('mock-speech-lite-v1');
    const req = { name: 'Mira', description: DESCRIPTION, text: TEXT, seed: 4 };
    const offers = await lite.design(req, ask());
    // from the seed's place in the list, `default` (one of the provider's own) only when there is no other
    expect(offers.map((o) => [o.voiceId, o.source, o.model])).toEqual([
      ['tenor', 'preset', 'mock-speech-lite-v1'],
      ['alto', 'preset', 'mock-speech-lite-v1'],
      ['baritone', 'preset', 'mock-speech-lite-v1'],
    ]);
    for (const b of made(since))
      expect(b).toMatchObject({
        model: 'mock-speech-lite-v1',
        input: [{ text: TEXT }],
        parameters: { instructions: DESCRIPTION },
      });
    expect(count('preset', 'ok', 'mock-speech-lite-v1')).toBe(3);
    // the chosen one is steered the same way in its lines, and sent no seed: this model declares none
    const line = { who: 'Mira', text: 'Hello.', seed: 9, language: 'en' };
    await lite.speak(
      {
        ...line,
        voice: { voiceId: 'tenor', model: 'mock-speech-lite-v1', source: 'preset', description: DESCRIPTION },
      },
      opts('line'),
    );
    expect(made(since).at(-1).parameters).toEqual({ voice: 'tenor', instructions: DESCRIPTION });
  });

  it('names what is missing when the gateway does not serve the model', async () => {
    const gone = speech('gpt-4o-mini-tts');
    const err = await gone
      .design({ name: 'Mira', description: DESCRIPTION, text: TEXT, seed: 1 }, ask())
      .catch((e) => e);
    expect(err).toMatchObject({
      code: 'tts_unavailable',
      message: 'mm-gateway has no speech model “gpt-4o-mini-tts”; it has mock-speech-v1, mock-speech-lite-v1',
    });
    expect(await gone.capabilities()).toEqual({ model: 'gpt-4o-mini-tts', design: false, clone: false });
    expect(await speech().capabilities()).toEqual({ model: 'auto', design: true, clone: true });
    expect(await speech('mock-speech-lite-v1').capabilities()).toEqual({
      model: 'mock-speech-lite-v1',
      design: true,
      clone: false,
    });
  });

  it('clones a recording, and says what a recording needs when it cannot be cloned', async () => {
    const since = gw.store.created.length;
    const cloned = await speech().clone(
      { name: 'Ada', recording: recording(200), durationSec: 12 },
      opts('clone'),
    );
    expect(cloned.model).toBe('mock-speech-v1');
    expect(Math.abs(pitchOf(cloned.voiceId) - 200)).toBeLessThanOrEqual(5);
    expect(made(since)[0]).toMatchObject({ parameters: { name: 'Ada' }, consent: { granted: true } });
    const silent = await speech()
      .clone({ name: 'Ada', recording: recording(0), durationSec: 3.2 }, opts('clone-silent'))
      .catch((e) => e);
    expect(silent).toMatchObject({
      code: 'gateway_error',
      message:
        'The recording could not be cloned (Voice cloning failed.). Providers want 10 seconds or more of one clear voice; this one has 3.2 s.',
    });
    expect([count('clone', 'ok'), count('clone', 'error', 'auto')]).toEqual([1, 1]);
    await expect(speech().requireCloning()).resolves.toBeUndefined();
    await expect(speech('mock-speech-lite-v1').requireCloning()).rejects.toMatchObject({
      code: 'tts_unavailable',
      message: expect.stringMatching(/^mock-speech-lite-v1 does not clone voices/),
    });
  });

  it('speaks a line with a fixed seed, the project’s language and the time of every word (V3)', async () => {
    const [mira] = await speech('auto', 1).design(
      { name: 'Mira', description: DESCRIPTION, text: TEXT, seed: 7 },
      ask(),
    );
    const voice = { ...mira!, description: DESCRIPTION };
    const since = gw.store.created.length;
    const said = await speech().speak(
      { who: 'Mira', voice, text: 'Who keeps sending these?', seed: 70_000, language: 'en-GB' },
      opts('line-0'),
    );
    expect(said.uri).toMatch(/^data:audio\/mpeg;base64,/);
    expect(said.words?.map((w) => w.text)).toEqual(['Who', 'keeps', 'sending', 'these?']);
    expect(said.span).toEqual({ start: said.words![0]!.start, end: said.words!.at(-1)!.end });
    // with `auto` the model that made the voice, so a character keeps its sound whatever the gateway would pick
    expect(made(since)).toEqual([
      expect.objectContaining({
        model: 'mock-speech-v1',
        parameters: { voice: mira!.voiceId, seed: 70_000 - 65_536, language: 'en', timestamps: 'word' },
      }),
    ]);
    expect(metrics.ttsCharacters.get({ model: 'mock-speech-v1' })).toBe('Who keeps sending these?'.length);
    expect(count('speak', 'ok')).toBe(1);
  });

  it('lets the model that made a voice speak it when the one in Settings cannot, and remembers', async () => {
    const [mira] = await speech('mock-speech-v1', 1).design(
      { name: 'Mira', description: DESCRIPTION, text: TEXT, seed: 7 },
      ask(),
    );
    const voice = { ...mira!, description: DESCRIPTION };
    const lite = speech('mock-speech-lite-v1');
    const line = (text: string) => ({ who: 'Mira', voice, text, seed: 1, language: 'en' });
    const rejected = () => metrics.gatewayTasks.get({ modality: 'audio', status: 'rejected' });
    const since = gw.store.created.length;
    await lite.speak(line('First.'), opts('line-0'));
    expect(rejected()).toBe(1);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'prj_1',
        jobId: `job-${job}`,
        voiceId: mira!.voiceId,
        model: 'mock-speech-lite-v1',
        instead: 'mock-speech-v1',
      }),
      'the voice is spoken by the model that made it',
    );
    await lite.speak(line('Second.'), opts('line-1'));
    expect(rejected()).toBe(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
    // each request has the controls of the model it goes to
    expect(made(since).map((b) => [b.model, b.parameters.timestamps])).toEqual([
      ['mock-speech-v1', 'word'],
      ['mock-speech-v1', 'word'],
    ]);
  });

  it('says that a voice is gone, whose it was and what to do', async () => {
    const [mira] = await speech('auto', 1).design(
      { name: 'Mira', description: DESCRIPTION, text: TEXT, seed: 7 },
      ask(),
    );
    gw.forgetVoices();
    const err = await speech()
      .speak({ who: 'Mira', voice: { ...mira!, description: '' }, text: 'Hello?', seed: 1 }, opts('line-0'))
      .catch((e) => e);
    expect(err).toMatchObject({ code: 'voice_missing', status: 409 });
    expect(err.message).toMatch(
      /^mm-gateway cannot speak Mira’s voice: .* Unlock the voice, then design or clone/,
    );
    expect(count('speak', 'missing')).toBe(1);
    // the same for a preset the gateway's operator removed
    const preset = await speech()
      .speak(
        {
          who: 'Tom',
          voice: { voiceId: 'narrator', model: 'mock-speech-lite-v1', source: 'preset', description: '' },
          text: 'Hello?',
          seed: 1,
        },
        opts('line-1'),
      )
      .catch((e) => e);
    expect(preset).toMatchObject({ code: 'voice_missing' });
  });
});

describe('the speech client where gateways differ', () => {
  const entry = (id: string, limits: Record<string, unknown> = {}): ModelLimitsEntry =>
    ({ id, modality: 'audio', limits: { modality: 'audio', ...limits } }) as ModelLimitsEntry;
  const spoken = (model: string): GatewayTask =>
    ({
      id: 'aud_1',
      model,
      status: 'succeeded',
      outputs: [{ uri: 'data:audio/wav;base64,AA==', mime_type: 'audio/wav; rate=24000' }],
    }) as unknown as GatewayTask;
  const voiceOf = (over: Partial<GatewayVoice> = {}): GatewayVoice =>
    ({
      id: 'voice_1',
      model: 'maker',
      status: 'succeeded',
      preview: { uri: 'data:audio/mpeg;base64,AA==', mime_type: 'audio/mpeg' },
      ...over,
    }) as unknown as GatewayVoice;
  const http = (status: number, code: string, message = 'no') =>
    new GatewayHttpError(`mm-gateway ${status}: ${message}`, status, code, false);

  function clientOf(gateway: Partial<Record<keyof GatewayClient, unknown>>, model = 'auto', previews = 3) {
    const warn = vi.fn();
    const speech = new SpeechClient({
      gateway: gateway as unknown as GatewayClient,
      config: { model, previews },
      metrics: new Metrics(),
      log: { info: vi.fn(), warn },
    });
    return { speech, warn };
  }
  const ask: AskOptions = (_m, step) => ({
    idempotencyKey: `job:${step}:0`,
    metadata: { rideo_project: 'prj_1', rideo_job: 'job', rideo_step: step },
  });
  const req = { name: 'Mira', description: DESCRIPTION, text: TEXT, seed: 1 };
  const line = {
    who: 'Mira',
    voice: { voiceId: 'voice_1', model: 'maker', source: 'designed' as const, description: DESCRIPTION },
    text: 'Hello.',
    seed: 5,
    language: 'en',
  };

  it('sends no control while the gateway does not list its models, and still speaks', async () => {
    const speak = vi.fn(async (_req: GatewaySpeechRequest) => spoken('maker'));
    const designVoice = vi.fn(async () => voiceOf());
    const { speech } = clientOf({
      modelLimits: async () => {
        throw http(503, 'unavailable');
      },
      speak,
      designVoice,
    });
    expect(await speech.speak(line, ask('audio', 's'))).toEqual({
      uri: 'data:audio/wav;base64,AA==',
      mime: 'audio/wav',
      model: 'maker',
    });
    expect(speak.mock.calls[0]![0]).toEqual({
      model: 'maker',
      input: [{ type: 'text', text: 'Hello.' }],
      parameters: { voice: 'voice_1' },
    });
    // it is assumed able to do everything: the gateway will say
    expect(await speech.capabilities()).toEqual({ model: 'auto', design: true, clone: true });
    expect(await speech.design(req, ask)).toHaveLength(3);
  });

  it('offers the voices that could be made, and fails when none could', async () => {
    const failed = new GatewayTaskError('generation_failed', 'Voice design failed.');
    const entries = [entry('maker', { supports_voice_design: true })];
    let n = 0;
    const some = clientOf({
      modelLimits: async () => entries,
      designVoice: async () => {
        if (n++ === 1) throw failed;
        return voiceOf({ id: `voice_${n}` });
      },
    });
    expect((await some.speech.design(req, ask)).map((o) => o.voiceId)).toEqual(['voice_1', 'voice_3']);
    expect(some.warn).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'prj_1', jobId: 'job', made: 2, failed: 1 }),
      'some of the voices could not be designed',
    );
    const none = clientOf({
      modelLimits: async () => entries,
      designVoice: async () => {
        throw failed;
      },
    });
    await expect(none.speech.design(req, ask)).rejects.toBe(failed);
  });

  it('has a designed voice read the text itself when no preview came with it, and writes none for models that do', async () => {
    const speak = vi.fn(async (_req: GatewaySpeechRequest) => spoken('gemini-tts'));
    const designVoice = vi.fn(async (_req: { parameters: object }) =>
      voiceOf({ model: 'gemini-tts', preview: undefined }),
    );
    const { speech } = clientOf(
      {
        modelLimits: async () => [
          entry('gemini-tts', { supports_voice_design: true, supports_preview_text: false }),
        ],
        designVoice,
        speak,
      },
      'gemini-tts',
      1,
    );
    expect(await speech.design(req, ask)).toEqual([
      {
        voiceId: 'voice_1',
        model: 'gemini-tts',
        source: 'designed',
        sample: { uri: 'data:audio/wav;base64,AA==', mime: 'audio/wav' },
      },
    ]);
    expect(designVoice.mock.calls[0]![0].parameters).toEqual({ name: 'Mira 1' });
    expect(speak.mock.calls[0]![0]).toMatchObject({
      model: 'gemini-tts',
      input: [{ text: TEXT }],
      parameters: { voice: 'voice_1' },
    });
  });

  it('lets the gateway choose with auto when the model that made the voice is gone', async () => {
    const speak = vi.fn(async (r: GatewaySpeechRequest) => {
      if (r.model === 'maker') throw http(404, 'model_not_found', "Model 'maker' was not found.");
      return spoken('successor');
    });
    const { speech, warn } = clientOf({ modelLimits: async () => [entry('successor')], speak });
    await speech.speak(line, ask('audio', 's'));
    await speech.speak(line, ask('audio', 't'));
    expect(speak.mock.calls.map(([r]) => r.model)).toEqual(['maker', undefined, undefined]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'maker', instead: 'auto' }),
      'the model that made the voice cannot speak it any more; the gateway chooses one',
    );
    // a pinned model that is the maker has nobody to stand in
    const pinned = clientOf({ modelLimits: async () => [entry('successor')], speak }, 'maker');
    await expect(pinned.speech.speak(line, ask('audio', 's'))).rejects.toMatchObject({
      problemCode: 'model_not_found',
    });
  });

  it('takes a voice made with another API key as gone, and passes other failures on', async () => {
    const failing = (err: Error) =>
      clientOf({
        modelLimits: async () => [entry('maker')],
        speak: async () => {
          throw err;
        },
      }).speech.speak(line, ask('audio', 's'));
    await expect(
      failing(http(403, 'forbidden', 'The API key is not allowed to access this task.')),
    ).rejects.toMatchObject({ code: 'voice_missing' });
    const down = new GatewayHttpError('mm-gateway 503', 503, undefined, true);
    await expect(failing(down)).rejects.toBe(down);
    const failed = new GatewayTaskError('generation_failed', 'Speech generation failed.');
    await expect(failing(failed)).rejects.toBe(failed);
  });

  it('keys a request by what it asks, since the gateway refuses a key it knows with another request', async () => {
    const keys: string[] = [];
    const speak = async (_r: GatewaySpeechRequest, o: GenerateOptions) => {
      keys.push(o.idempotencyKey);
      return spoken('maker');
    };
    const say = (limits: Record<string, unknown>, text = 'Hello.') =>
      clientOf({ modelLimits: async () => [entry('maker', limits)], speak }).speech.speak(
        { ...line, text },
        ask('audio', 's'),
      );
    await say({});
    await say({});
    await say({ supports_seed: true });
    await say({}, 'Goodbye.');
    expect(keys[0]).toMatch(/^job:s:0:[0-9a-f]{12}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(new Set(keys).size).toBe(3);
  });

  it('says who must act when a provider wants the speaker of a clone verified', async () => {
    const { speech } = clientOf({
      cloneVoice: async () => {
        throw new GatewayTaskError('verification_required', 'the provider wants the speaker verified');
      },
    });
    await expect(
      speech.clone({ name: 'Ada', recording: 'data:,', durationSec: 12 }, ask('voice', 'c')),
    ).rejects.toMatchObject({ code: 'gateway_error', message: expect.stringMatching(/verify the speaker/) });
  });
});
