import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type RunningMockGateway, startMockGateway } from '@rideo/mock-gateway';
import axios from 'axios';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { toAppError } from '../../src/errors';
import {
  GatewayClient,
  GatewayHttpError,
  GatewayTaskError,
  reseeded,
} from '../../src/gateway/gateway-client';
import { ProxyClient } from '../../src/gateway/proxy-client';
import { Metrics } from '../../src/metrics';

let gw: RunningMockGateway;
let client: GatewayClient;
const metrics = new Metrics();
const TIMEOUTS = { image: 30, video: 60, music: 30, audio: 30, voice: 30 };
const SHORT_TIMEOUTS = { image: 5, video: 5, music: 5, audio: 5, voice: 5 };

beforeAll(async () => {
  gw = await startMockGateway({ latencyMs: 20, apiKey: 'k' });
  client = new GatewayClient({
    url: gw.url,
    apiKey: 'k',
    pollMs: 20,
    timeoutsSec: TIMEOUTS,
    metrics,
  });
});
afterAll(async () => {
  await gw.close();
});

describe('GatewayClient (SDK)', () => {
  it('creates and polls tasks to completion with idempotency', async () => {
    const seen: string[] = [];
    const req = {
      input: [{ type: 'text' as const, text: 'a lighthouse' }],
      parameters: { dimensions: { width: 64, height: 64 } },
    };
    const task = await client.generateImage(req, {
      idempotencyKey: 'job-1:kf:0',
      onTask: (t) => seen.push(t.status),
      metadata: { rideo_job: 'job-1' },
    });
    expect(task.status).toBe('succeeded');
    expect(task.outputs?.[0]?.uri).toContain('/files/');
    expect(task.metadata?.rideo_job).toBe('job-1');
    expect(seen[0]).toBe('pending');
    // A re-run (e.g. after a restart) sends the identical body with the same key and gets the same task back.
    const replay = await client.generateImage(req, {
      idempotencyKey: 'job-1:kf:0',
      metadata: { rideo_job: 'job-1' },
    });
    expect(replay.id).toBe(task.id);
    expect(metrics.gatewayTasks.get({ modality: 'image', status: 'succeeded' })).toBe(2);
  });

  it('asks image and video models for no visible watermark, unless a request says otherwise', async () => {
    const parametersOf = (id: string) => (gw.store.requests.get(id) as { parameters?: object }).parameters;
    const image = await client.generateImage(
      { input: [{ type: 'text', text: 'a slope' }], parameters: { output_count: 1 } },
      { idempotencyKey: 'wm-image' },
    );
    expect(parametersOf(image.id)).toEqual({ watermark: false, output_count: 1 });
    // The request is what matters: the unit job has no ffmpeg to render the mock's video or music
    const created: string[] = [];
    const onTask = (t: { id: string }) => {
      if (!created.includes(t.id)) created.push(t.id);
    };
    await client
      .generateVideo(
        { input: [{ type: 'text', text: 'a run' }], parameters: { duration_seconds: 5 } },
        { idempotencyKey: 'wm-video', onTask },
      )
      .catch(() => undefined);
    expect(parametersOf(created[0]!)).toMatchObject({ watermark: false, duration_seconds: 5 });
    const marked = await client.generateImage(
      { input: [{ type: 'text', text: 'a slope' }], parameters: { watermark: true } },
      { idempotencyKey: 'wm-kept' },
    );
    expect(parametersOf(marked.id)).toEqual({ watermark: true });
    await client
      .generateMusic(
        { input: [{ type: 'text', text: 'a theme' }], parameters: { duration_seconds: 5 } },
        { idempotencyKey: 'wm-music', onTask },
      )
      .catch(() => undefined);
    expect(parametersOf(created[1]!)).not.toHaveProperty('watermark');
    // several generations through the mock: more than vitest's 5 s on a loaded two-core box
  }, 30_000);

  it('classifies task failures and HTTP problems', async () => {
    const failed = await client
      .generateVideo(
        { input: [{ type: 'text', text: 'x' }], metadata: { mock_fail: 'rate_limited' } },
        { idempotencyKey: 'f1' },
      )
      .catch((e) => e);
    expect(failed).toBeInstanceOf(GatewayTaskError);
    expect(failed).toMatchObject({ taskCode: 'rate_limited', retryable: true });
    const bad = await client
      .generateImage(
        { input: [{ type: 'text', text: 'x' }], parameters: { size: '1x1' } as never },
        { idempotencyKey: 'b1' },
      )
      .catch((e) => e);
    expect(bad).toBeInstanceOf(GatewayHttpError);
    expect(bad).toMatchObject({ status: 422, problemCode: 'validation_error', retryable: false });
    const offline = new GatewayClient({
      url: 'http://127.0.0.1:9',
      pollMs: 20,
      timeoutsSec: SHORT_TIMEOUTS,
    });
    const net = await offline
      .generateImage({ input: [{ type: 'text', text: 'x' }] }, { idempotencyKey: 'n1' })
      .catch((e) => e);
    expect(net).toMatchObject({ retryable: true });
    expect(await offline.health()).toBe(false);
  });

  it('waits for a busy provider to create the task: a 429 made no task (docs/design/ai-gateway.md#sdk-usage)', async () => {
    const local = new Metrics();
    const patient = new GatewayClient({
      url: gw.url,
      apiKey: 'k',
      pollMs: 20,
      timeoutsSec: TIMEOUTS,
      metrics: local,
    });
    const before = gw.counters.busy;
    gw.busyCreates(2);
    // An image (the unit job has no ffmpeg for the mock's videos): every modality creates the same way
    const done = await patient.generateImage(
      { input: [{ type: 'text', text: 'x' }] },
      { idempotencyKey: 'busy-1' },
    );
    expect(done.status).toBe('succeeded');
    expect(gw.counters.busy - before).toBe(2);
    expect(local.gatewayTasks.get({ modality: 'image', status: 'busy' })).toBe(2);
    expect(local.gatewayTasks.get({ modality: 'image', status: 'rejected' })).toBe(0);
    // Another answer than 429 is not waited for
    const bad = await patient
      .generateImage(
        { input: [{ type: 'text', text: 'x' }], parameters: { size: '1x1' } as never },
        { idempotencyKey: 'busy-2' },
      )
      .catch((e) => e);
    expect(bad).toMatchObject({ status: 422 });
    expect(local.gatewayTasks.get({ modality: 'image', status: 'busy' })).toBe(2);
    expect(local.gatewayTasks.get({ modality: 'image', status: 'rejected' })).toBe(1);
  });

  it('queues the job again without spending its runs while the provider stays busy, for up to its spare window (docs/design/ai-gateway.md#sdk-usage)', async () => {
    const local = new Metrics();
    // Short polls scale the busy budgets down: 50 polls of waits per call, 500 polls of spared runs, 40 to the next run
    const pollMs = 4;
    const patient = new GatewayClient({
      url: gw.url,
      apiKey: 'k',
      pollMs,
      timeoutsSec: TIMEOUTS,
      metrics: local,
    });
    const ask = (key: string) =>
      patient
        .generateImage({ input: [{ type: 'text', text: 'x' }] }, { idempotencyKey: key })
        .catch((e) => e);
    gw.busyCreates(100_000);
    const first = await ask('spare-1');
    expect(first).toBeInstanceOf(GatewayHttpError);
    expect(first).toMatchObject({
      status: 429,
      retryable: true,
      sparesAttempt: true,
      retryAfterMs: pollMs * 40,
    });
    expect(first.message).toMatch(/the provider is busy .*the job waits for a free slot, next try in \d+ s/);
    // A job's error: the next run waits and does not count
    expect(toAppError(first).hint).toEqual({ retryAfterMs: pollMs * 40, sparesAttempt: true });
    expect(local.gatewayTasks.get({ modality: 'image', status: 'rejected' })).toBe(0);
    // Busy without a break for longer than the spare window: an ordinary retryable failure again
    let last = first;
    for (let n = 2; last.sparesAttempt && n < 40; n++) last = await ask(`spare-${n}`);
    expect(last).toMatchObject({ status: 429, retryable: true, sparesAttempt: false });
    expect(toAppError(last).hint.sparesAttempt).toBeUndefined();
    expect(local.gatewayTasks.get({ modality: 'image', status: 'rejected' })).toBe(1);
    // A created task ends the busy spell: the next busy call spares its run again
    gw.busyCreates(0);
    expect(
      (await patient.generateImage({ input: [{ type: 'text', text: 'x' }] }, { idempotencyKey: 'spare-ok' }))
        .status,
    ).toBe('succeeded');
    gw.busyCreates(100_000);
    expect(await ask('spare-again')).toMatchObject({ sparesAttempt: true });
    gw.busyCreates(0);
  });

  it('asks again, as a new task with another seed, when the provider refuses its own output (docs/design/ai-gateway.md#sdk-usage)', async () => {
    const local = new Metrics();
    const warned: unknown[] = [];
    const refused = new GatewayClient({
      url: gw.url,
      apiKey: 'k',
      pollMs: 20,
      timeoutsSec: TIMEOUTS,
      metrics: local,
      log: { info: () => undefined, warn: (o) => warned.push(o) },
    });
    const keys: string[] = [];
    const before = gw.counters.refused;
    gw.refuseOutputs(2);
    const done = await refused.generateImage(
      { input: [{ type: 'text', text: 'a plush panda' }], parameters: { seed: 42 } },
      { idempotencyKey: 'refused-1', onTask: (t) => keys.push(t.id) },
    );
    expect(done.status).toBe('succeeded');
    expect(gw.counters.refused - before).toBe(2);
    // Three tasks: the refused two and the one that passed, each its own
    expect(new Set(keys).size).toBe(3);
    expect(local.gatewayTasks.get({ modality: 'image', status: 'refused' })).toBe(2);
    expect(warned).toHaveLength(2);
    // A third refusal fails as output_refused, which the job does not retry
    gw.refuseOutputs(3);
    const err = await refused
      .generateImage({ input: [{ type: 'text', text: 'x' }] }, { idempotencyKey: 'refused-2' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(GatewayTaskError);
    expect(err).toMatchObject({ taskCode: 'output_refused', retryable: false });
    expect(err.message).toContain('refused the image it generated 3 times');
    // Another failure is not asked again
    const failed = await refused
      .generateImage(
        { input: [{ type: 'text', text: 'x' }], metadata: { mock_fail: 'provider_error' } },
        { idempotencyKey: 'refused-3' },
      )
      .catch((e) => e);
    expect(failed).toMatchObject({ taskCode: 'provider_error' });
    expect(local.gatewayTasks.get({ modality: 'image', status: 'refused' })).toBe(5);
    // Another seed when the request pins one, else the request as it is
    expect(reseeded({ parameters: { seed: 42, watermark: false } }, 1)).toEqual({
      parameters: { seed: 42 + 7919, watermark: false },
    });
    const free = { input: [] };
    expect(reseeded(free, 2)).toBe(free);
  });

  it('aborts the request in flight with the job and reports what the gateway answered', async () => {
    const seen: IncomingHttpHeaders[] = [];
    let closed = 0;
    // A gateway that never answers video creates and sits behind a proxy that fails images with an HTML page.
    const server = createServer((req, res) => {
      seen.push(req.headers);
      if (req.url === '/v1/videos') {
        res.on('close', () => closed++);
        return;
      }
      res.writeHead(502, { 'content-type': 'text/html' }).end('<html>bad gateway</html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const local = new Metrics();
    const stuck = new GatewayClient({
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
      apiKey: 'secret',
      pollMs: 20,
      timeoutsSec: SHORT_TIMEOUTS,
      metrics: local,
    });
    try {
      const ctrl = new AbortController();
      const pending = stuck
        .generateVideo(
          { input: [{ type: 'text', text: 'x' }] },
          { idempotencyKey: 'a1', signal: ctrl.signal },
        )
        .catch((e) => e);
      await vi.waitFor(() => expect(seen).toHaveLength(1));
      ctrl.abort();
      expect(await pending).toMatchObject({ name: 'AbortError' });
      await vi.waitFor(() => expect(closed).toBe(1));
      expect(seen[0]).toMatchObject({
        authorization: 'Bearer secret',
        'idempotency-key': 'a1',
        'content-type': 'application/json',
        'user-agent': 'rideo/0.1 (@sloth-os/mm-gateway-ts)',
      });
      const html = await stuck
        .generateImage({ input: [{ type: 'text', text: 'x' }] }, { idempotencyKey: 'h1' })
        .catch((e) => e);
      expect(html).toBeInstanceOf(GatewayHttpError);
      expect(html).toMatchObject({ status: 502, problemCode: undefined, retryable: true });
      expect(html.message).toBe('mm-gateway 502: Request failed with status code 502');
      expect(local.gatewayTasks.get({ modality: 'video', status: 'rejected' })).toBe(0);
      expect(local.gatewayTasks.get({ modality: 'image', status: 'rejected' })).toBe(1);
    } finally {
      server.close();
    }
  });

  it('reads its URL in time linear in its length, a run of slashes too (docs/design/settings.md)', async () => {
    // `/\/+$/` took about 17 s on such a URL: quadratic in a run of slashes before another character
    const run = '/'.repeat(200_000);
    const url = `http://gateway.example/v1${run}x`;
    // the requests the SDK makes, answered here: the URL it calls is the client's base and the operation's path
    const asked: string[] = [];
    const create = axios.create.bind(axios);
    const spy = vi.spyOn(axios, 'create').mockImplementation((config) =>
      create({
        ...config,
        adapter: async (request) => {
          asked.push(request.url ?? '');
          return { data: { status: 'ok' }, status: 200, statusText: 'OK', headers: {}, config: request };
        },
      }),
    );
    try {
      const timeoutsSec = TIMEOUTS;
      const started = performance.now();
      const slashes = new GatewayClient({ url, pollMs: 20, timeoutsSec });
      expect(performance.now() - started).toBeLessThan(1000);
      expect(await slashes.health()).toBe(true);
      // nothing to trim: the URL ends with a character
      expect(asked).toEqual([`${url}/health`]);
      // a trailing run goes
      expect(
        await new GatewayClient({ url: `http://gateway.example/v1${run}`, pollMs: 20, timeoutsSec }).health(),
      ).toBe(true);
      expect(asked[1]).toBe('http://gateway.example/v1/health');
    } finally {
      spy.mockRestore();
    }
  });

  it('reads model limits and the proxy authenticates with the gateway key', async () => {
    expect((await client.limitsFor('video', 'auto')).limits?.max_duration_seconds).toBe(10);
    expect((await client.limitsFor('image', 'mock-image-v1')).model).toBe('mock-image-v1');
    const proxy = new ProxyClient({ baseUrl: gw.url, apiKey: 'k' });
    const res = await proxy.fetch('api.openai.com', '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    });
    expect(res.status).toBe(200);
    expect(() => proxy.url('evil/../x', 'y')).toThrow(/invalid proxy domain/);
    expect((await new ProxyClient({ baseUrl: gw.url }).fetch('api.openai.com', 'v1/models')).status).toBe(
      401,
    );
  });
});

describe('speech and voices (docs/design/ai-gateway.md#speech-and-voices)', () => {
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
      apiKey: 'k',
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

  it('does not wait for a voice whose speaker the provider wants verified', async () => {
    const server = createServer((req, res) => {
      const voice = {
        id: 'voice_1',
        object: 'voice',
        kind: 'cloned',
        name: 'Ada',
        status: 'running',
        model: 'eleven-v3',
        verification_required: true,
        links: { self: '/v1/voices/voice_1' },
      };
      req.resume();
      res.writeHead(req.method === 'POST' ? 202 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(voice));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { client } = clientOf({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
      const err = await client
        .cloneVoice(
          {
            input: [{ type: 'audio', uri: 'data:audio/mpeg;base64,AA==' }],
            parameters: { name: 'Ada' },
            consent: { granted: true },
          },
          { idempotencyKey: 'clone' },
        )
        .catch((e) => e);
      expect(err).toBeInstanceOf(GatewayTaskError);
      expect(err).toMatchObject({ taskCode: 'verification_required', retryable: false });
    } finally {
      server.close();
    }
  });

  it('keeps the last list of models for the Settings page, and asks again when told to', async () => {
    const { client } = clientOf();
    expect(client.listedModels('audio')).toBeNull();
    expect((await client.modelLimits('audio')).map((m) => m.id)).toEqual([
      'mock-speech-v1',
      'mock-speech-lite-v1',
    ]);
    const listed = client.listedModels('audio');
    expect(listed?.[0]?.limits).toMatchObject({
      supports_voice_design: true,
      supports_word_timestamps: true,
    });
    // asked for at most every five minutes…
    await client.modelLimits('audio');
    expect(client.listedModels('audio')).toBe(listed);
    // …unless the answer must be today's
    await client.modelLimits('audio', { fresh: true });
    expect(client.listedModels('audio')).not.toBe(listed);
    const offline = clientOf({ url: 'http://127.0.0.1:9' }).client;
    await expect(offline.modelLimits('audio')).rejects.toMatchObject({ retryable: true });
    expect(offline.listedModels('audio')).toBeNull();
  });
});

describe('ProxyClient connections', () => {
  /** Answers after `delayMs` with what it received: the content type and the body's length. */
  async function slowServer(delayMs: number) {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (d: Buffer) => chunks.push(d));
      req.on('end', () =>
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              type: req.headers['content-type'] ?? null,
              length: Buffer.concat(chunks).length,
              auth: req.headers.authorization ?? null,
            }),
          );
        }, delayMs),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  it('waits for slow headers as long as the call’s own timeout allows, and no longer', async () => {
    const upstream = await slowServer(300);
    try {
      const proxy = new ProxyClient({ baseUrl: upstream.url, apiKey: 'k' });
      const res = await proxy.fetch('api.openai.com', 'v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"stream":true}',
        timeoutMs: 5_000,
      });
      expect(await res.json()).toEqual({ type: 'application/json', length: 15, auth: 'Bearer k' });
      await expect(
        proxy.fetch('api.openai.com', 'v1/chat/completions', { method: 'POST', body: '{}', timeoutMs: 100 }),
      ).rejects.toMatchObject({ name: 'TimeoutError' });
    } finally {
      await upstream.close();
    }
  });

  it('sends uploads as multipart', async () => {
    const upstream = await slowServer(0);
    try {
      const form = new FormData();
      form.set('file', new Blob([new Uint8Array(100)]), 'a.wav');
      form.set('model', 'whisper-1');
      const res = await new ProxyClient({ baseUrl: upstream.url }).fetch(
        'api.openai.com',
        'v1/audio/transcriptions',
        { method: 'POST', body: form },
      );
      const seen = (await res.json()) as { type: string; length: number };
      expect(seen.type).toMatch(/^multipart\/form-data; boundary=/);
      expect(seen.length).toBeGreaterThan(100);
    } finally {
      await upstream.close();
    }
  });
});
