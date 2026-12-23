import { type RunningMockGateway, startMockGateway } from '@rideo/mock-gateway';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AskOptions, SpeechClient } from '../../src/ai/speech';
import { loadConfig } from '../../src/config';
import { GatewayClient, GatewayTaskError, type GenerateOptions } from '../../src/gateway/gateway-client';
import { Metrics } from '../../src/metrics';
import { probeSpeech } from '../../src/settings/probes';

/**
 * The clients of mm-gateway's speech API against the mock gateway, whose voices ffmpeg makes: what the unit suite, which
 * has none, leaves out (docs/testing.md#unit).
 */

const TIMEOUTS = { image: 30, video: 30, music: 30, audio: 30, voice: 30 };
const DESCRIPTION = 'A warm alto with a coastal accent, unhurried.';
const TEXT =
  'Who keeps sending these letters? My name is Mira. I have waited a long time to tell this story, and I will.';

let gw: RunningMockGateway;
beforeAll(async () => {
  gw = await startMockGateway({ latencyMs: 10 });
});
afterAll(async () => {
  await gw.close();
});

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

describe('the speech client (docs/design/dialogue.md#the-speech-model)', () => {
  let gateway: GatewayClient;
  let metrics: Metrics;
  const log = { info: vi.fn(), warn: vi.fn() };
  let job = 0;

  beforeEach(() => {
    metrics = new Metrics();
    log.warn.mockClear();
    job++;
    gateway = new GatewayClient({
      url: gw.url,
      pollMs: 10,
      timeoutsSec: TIMEOUTS,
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

describe('the gateway client (docs/design/ai-gateway.md#speech-and-voices)', () => {
  const DESIGN = {
    input: [{ type: 'text' as const, text: 'A warm alto with a coastal accent, unhurried.' }],
    parameters: {
      name: 'Mira 1',
      preview_text:
        'Who keeps sending these letters? My name is Mira. I have waited a long time to tell this story, and I will.',
    },
  };
  const line = (text: string, voice = 'default') => ({
    input: [{ type: 'text' as const, text }],
    parameters: { voice },
  });
  const clientOf = (over: Partial<ConstructorParameters<typeof GatewayClient>[0]> = {}) => {
    const local = new Metrics();
    const warn = vi.fn();
    const made = new GatewayClient({
      url: gw.url,
      pollMs: 20,
      timeoutsSec: TIMEOUTS,
      metrics: local,
      log: { info: vi.fn(), warn },
      ...over,
    });
    return {
      client: made,
      warn,
      count: (status: string, modality = 'audio') => local.gatewayTasks.get({ modality, status }),
    };
  };

  it('designs a voice, speaks a line with it and lists it beside the presets', async () => {
    const meter = { gateway: vi.fn() };
    const { client, count } = clientOf({ meter: meter as never });
    const seen: string[] = [];
    const voice = await client.designVoice(DESIGN, {
      idempotencyKey: 'v1',
      metadata: { rideo_job: 'job-1' },
      onTask: (t, key) => seen.push(`${key} ${t.status}`),
    });
    // a voice is the task itself: no outputs, a preview
    expect(voice).toMatchObject({
      kind: 'designed',
      name: 'Mira 1',
      status: 'succeeded',
      model: 'mock-speech-v1',
    });
    expect(voice.id).toMatch(/^voice_\d+x/);
    expect(voice.preview?.uri).toMatch(/^data:audio\/mpeg;base64,/);
    expect(seen[0]).toBe('v1 pending');
    expect(count('succeeded', 'voice')).toBe(1);

    const said = await client.speak(
      { ...line('Hello there.', voice.id), parameters: { voice: voice.id, timestamps: 'word', seed: 7 } },
      { idempotencyKey: 's1', metadata: { rideo_job: 'job-1' } },
    );
    expect(said.outputs).toHaveLength(1);
    expect(said.outputs![0]!.words?.map((w) => w.text)).toEqual(['Hello', 'there.']);
    // neither says anything about a watermark: the contract of speech has no such field
    const body = gw.store.requests.get(said.id) as { parameters: object; metadata: object };
    expect(body.parameters).toEqual({ voice: voice.id, timestamps: 'word', seed: 7 });
    expect(body.metadata).toEqual({ rideo_job: 'job-1' });
    // both are metered by what the provider read aloud
    expect(meter.gateway.mock.calls.map(([u]) => [u.modality, u.model, u.characters])).toEqual([
      ['voice', 'mock-speech-v1', DESIGN.parameters.preview_text.length],
      ['audio', 'mock-speech-v1', 12],
    ]);

    const listed = await client.voices();
    expect(listed.filter((v) => v.kind === 'preset').map((v) => v.id)).toContain('default');
    const own = listed.find((v) => v.id === voice.id)!;
    expect(own).toMatchObject({ kind: 'designed', name: 'Mira 1' });
    expect(own.preview).toBeUndefined();
  });

  it('asks again as a new task when speech fails, since the gateway gives no reason, and gives up after three', async () => {
    const { client, count, warn } = clientOf();
    const before = gw.store.created.length;
    gw.failSpeech(2);
    const keys = new Set<string>();
    const done = await client.speak(line('Once more.'), {
      idempotencyKey: 'again',
      metadata: { rideo_project: 'prj_1', rideo_job: 'job-2', rideo_step: 'speech-1' },
      onTask: (_t, key) => keys.add(key),
    });
    expect(done.status).toBe('succeeded');
    expect([...keys]).toEqual(['again', 'again:again1', 'again:again2']);
    expect(gw.store.created.length - before).toBe(3);
    expect([count('failed'), count('again'), count('succeeded')]).toEqual([2, 2, 1]);
    expect(warn.mock.calls.map(([o]) => o)).toEqual([
      expect.objectContaining({ projectId: 'prj_1', jobId: 'job-2', step: 'speech-1', tries: 1, waitMs: 20 }),
      expect.objectContaining({
        projectId: 'prj_1',
        jobId: 'job-2',
        step: 'speech-1',
        tries: 2,
        waitMs: 100,
      }),
    ]);

    // the job runs again, as after a restart: the failures the gateway remembers are passed over without a wait
    warn.mockClear();
    const replay = await client.speak(line('Once more.'), {
      idempotencyKey: 'again',
      metadata: { rideo_project: 'prj_1', rideo_job: 'job-2', rideo_step: 'speech-1' },
    });
    expect(replay.id).toBe(done.id);
    expect(gw.store.created.length - before).toBe(3);
    expect(warn.mock.calls.map(([o]) => o.waitMs)).toEqual([0, 0]);

    gw.failSpeech(4);
    const failed = await client.speak(line('Never.'), { idempotencyKey: 'never' }).catch((e) => e);
    expect(failed).toBeInstanceOf(GatewayTaskError);
    expect(failed).toMatchObject({ taskCode: 'generation_failed', message: 'Speech generation failed.' });
    // a connection test does not try again
    gw.failSpeech(1);
    const once = await client.speak(line('Test.'), { idempotencyKey: 'once', once: true }).catch((e) => e);
    expect(once).toMatchObject({ taskCode: 'generation_failed' });
    expect(gw.store.created.length - before).toBe(3 + 4 + 1);
  });

  it('passes on what the gateway refuses, without asking again', async () => {
    const { client, count } = clientOf();
    const before = gw.store.created.length;
    const refused = async (body: Parameters<GatewayClient['speak']>[0], key = 'r') =>
      client.speak(body, { idempotencyKey: `refused-${key}` }).catch((e) => e);
    // a control the model does not take, an unknown voice, preset or model
    expect(
      await refused({
        model: 'mock-speech-lite-v1',
        ...line('x'),
        parameters: { voice: 'default', seed: 1 },
      }),
    ).toMatchObject({ status: 422, problemCode: 'validation_error', retryable: false });
    expect(await refused(line('x', 'voice_gone'))).toMatchObject({
      status: 404,
      problemCode: 'task_not_found',
    });
    expect(await refused(line('x', 'nobody'))).toMatchObject({
      status: 400,
      problemCode: 'invalid_request_error',
    });
    expect(await refused({ model: 'eleven-v9', ...line('x') })).toMatchObject({
      status: 404,
      problemCode: 'model_not_found',
    });
    expect(gw.store.created.length).toBe(before);
    // a key used for another request
    await client.speak(line('One.'), { idempotencyKey: 'refused-key' });
    expect(await refused(line('Two.'), 'key')).toMatchObject({
      status: 409,
      problemCode: 'idempotency_conflict',
    });
    expect(count('rejected')).toBe(5);
  });
});

describe('the Settings test of the dialogue voices (docs/design/settings.md#gateway-models)', () => {
  const probe = (env: Record<string, string>) => {
    const config = loadConfig({ MM_GATEWAY_URL: gw.url, ...env });
    return probeSpeech(
      config,
      new GatewayClient({ url: gw.url, pollMs: 10, timeoutsSec: config.gateway.timeoutsSec }),
    );
  };

  it('speaks one word and says what the model can do', async () => {
    const auto = await probe({ RIDEO_TTS_MODEL: 'auto' });
    expect(auto).toEqual({
      ok: true,
      detail: expect.stringMatching(
        /^mock-speech-v1 spoke in (\d+ ms|\d+\.\d s): designs voices, clones voices, times words$/,
      ),
      latencyMs: expect.any(Number),
    });
    expect((await probe({ RIDEO_TTS_MODEL: 'mock-speech-lite-v1' })).detail).toMatch(
      /^mock-speech-lite-v1 spoke in (\d+ ms|\d+\.\d s): speaks with the gateway’s preset voices$/,
    );
  });
});
