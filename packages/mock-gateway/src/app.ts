import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import type { CoverageHearOutput } from '@rideo/shared';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { freesoundPreview, handleFreesound } from './freesound';
import {
  type GenerateContext,
  isLipSyncRequest,
  runImage,
  runMusic,
  runVideo,
  validateRequest,
} from './generate';
import { handleChat, multipartFile } from './llm';
import { ManagementError, type MockKey, MockManagement } from './management';
import { type MediaModality, MOCK_MODELS } from './models';
import { embeddings } from './search';
import { handleSound } from './speech';
import {
  createdTask,
  etagOf,
  publicTask,
  type RunResult,
  TaskError,
  type TaskRecord,
  TaskStore,
} from './tasks';
import { MockSpeech, SpeechRefusal } from './voices';

const execFileP = promisify(execFile);

/** A chat call that mentions this is answered `503 system cpu overloaded`. */
export const OVERLOAD_MARKER = '[provider overloaded]';
/**
 * A task create whose text mentions this is turned away with `429` every time, as ctaigw answers when other clients
 * hold a model's concurrent slots (e2e specs share the mock; docs/design/ai-gateway.md#sdk-usage).
 */
export const BUSY_MARKER = '[provider busy]';

export interface MockGatewayOptions {
  /** Bearer key required on /v1 and /proxy (open when unset). */
  apiKey?: string;
  /** Management token of /v1/management (docs/design/ai-gateway.md#mock-gateway); disabled when unset. */
  managementKey?: string;
  /** Only domains with a registered proxy are served (404 otherwise), like the real gateway. */
  strictProxies?: boolean;
  /** pending→running→done latency (ms). */
  latencyMs?: number;
  /** Every n-th identity-bearing generation drifts (drops signatures). 0 = never. */
  flakyEvery?: number;
  /** Every n-th video generation jumps inside the shot (a flash cut). 0 = never. */
  jumpEvery?: number;
  /** Directory for generated files (a temp dir by default). */
  dir?: string;
  logger?: boolean;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

export interface MockGatewayApp {
  app: FastifyInstance;
  store: TaskStore;
  dir: string;
  counters: {
    generations: number;
    flaky: number;
    /** Video generations that jump inside the shot (MOCK_JUMP_EVERY, metadata.mock_jump). */
    jumps: number;
    videos: number;
    /** Chat calls answered `503 system cpu overloaded` (overloadChat). */
    overloaded: number;
    /** Task creates turned away with `429` (busyCreates). */
    busy: number;
    /** Image and video tasks failed as a provider's moderation refusing its output (refuseOutputs). */
    refused: number;
    /** Speech and voice tasks failed without a reason, as the gateway fails them (failSpeech). */
    speechFailed: number;
    proxyCalls: Record<string, number>;
    /** The input of the last call of each structured task (`screenplay.generate`, `clip.plan`…). */
    lastInputs: Record<string, unknown>;
    /** The reasoning fields of the last call of each structured task (`enable_thinking`, `thinking_budget`). */
    lastReasoning: Record<string, { enable_thinking?: unknown; thinking_budget?: unknown }>;
    /** The `max_tokens` of the last call of each structured task (undefined when it named none). */
    lastMaxTokens: Record<string, number | undefined>;
    /** The model the last call of each structured task asked for. */
    lastModels: Record<string, string | undefined>;
    /** The account and gateway key of the last call to each registered proxy. */
    proxyAccounts: Record<string, { account: string; key: string; headers: Record<string, string> }>;
  };
  /** The management API's state: proxies and keys with their real credentials. */
  management: MockManagement;
  /** The next `times` chat calls through the proxy answer `503 system cpu overloaded`, as an overloaded upstream does. */
  overloadChat(times: number): void;
  /**
   * Chat calls through the proxy that mention `marker` (a task's `rideo-task: <id>` line) wait until `release()`, as a
   * model still answering does; `held()` counts the calls waiting now.
   */
  holdChat(marker: string): { held(): number; release(): void };
  /** The next `times` task creates answer `429`, as a provider at its concurrency limit does (no task is made). */
  busyCreates(times: number): void;
  /** The next `times` video generations jump inside the shot (a flash cut), like MOCK_JUMP_EVERY. */
  jumpVideos(times: number): void;
  /**
   * The next `times` multi-shot sequences join their shots without a cut, as a render whose shots dissolve into each
   * other looks to the split (docs/design/multi-shot.md#mock-gateway).
   */
  blendCuts(times: number): void;
  /** The next `times` image or video tasks fail as a provider's moderation refusing what it generated. */
  refuseOutputs(times: number): void;
  /** The next `times` speech and voice tasks fail, with no reason given (docs/design/dialogue.md#mock-gateway). */
  failSpeech(times: number): void;
  /** Drops every designed and cloned voice, as a gateway that keeps them in memory does when it restarts. */
  forgetVoices(): void;
  /** The next `times` sound checks hear no speech, as when the video model does not voice its lines. */
  muffleSpeech(times: number): void;
  /**
   * What every hearing of a master take hears from now on (docs/design/coverage.md#what-is-heard): its lines with
   * their times, and where music is; null: nothing, as before.
   */
  heardLines(heard: CoverageHearOutput | null): void;
  close(): Promise<void>;
}

export async function buildMockGateway(opts: MockGatewayOptions = {}): Promise<MockGatewayApp> {
  const dir = opts.dir ?? (await mkdtemp(join(tmpdir(), 'rideo-mock-gateway-')));
  const ownsDir = !opts.dir;
  const store = new TaskStore(opts.latencyMs ?? 200);
  const speech = new MockSpeech(dir, store);
  const counters: MockGatewayApp['counters'] = {
    generations: 0,
    flaky: 0,
    jumps: 0,
    videos: 0,
    overloaded: 0,
    busy: 0,
    refused: 0,
    speechFailed: 0,
    proxyCalls: {},
    lastInputs: {},
    lastReasoning: {},
    lastMaxTokens: {},
    lastModels: {},
    proxyAccounts: {},
  };
  let overloads = 0;
  const holds: { marker: string; waiting: number; released: Promise<void>; release(): void }[] = [];
  let busyLeft = 0;
  let jumpsLeft = 0;
  let blendsLeft = 0;
  let refusalsLeft = 0;
  let speechFailuresLeft = 0;
  let mufflesLeft = 0;
  let heard: CoverageHearOutput | null = null;
  const management = new MockManagement({ apiKey: opts.apiKey, managementKey: opts.managementKey });
  const keyOf = new WeakMap<FastifyRequest, MockKey>();
  const flakyEvery = opts.flakyEvery ?? Number(process.env.MOCK_FLAKY_EVERY ?? 0);
  const jumpEvery = opts.jumpEvery ?? Number(process.env.MOCK_JUMP_EVERY ?? 0);
  // Closing ends every connection: a test's gateway stops at once even when a client keeps a socket open
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 200 * 1024 * 1024,
    forceCloseConnections: true,
  });
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  const problem = (
    req: FastifyRequest,
    reply: FastifyReply,
    status: number,
    code: string,
    detail: string,
    errors?: unknown[],
  ) =>
    reply
      .code(status)
      .type('application/problem+json')
      .send({
        type: `urn:mm-gateway:problem:${code}`,
        title: code.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        status,
        detail,
        instance: req.url.split('?')[0],
        code,
        request_id: `req_${randomBytes(8).toString('hex')}`,
        errors: errors ?? null,
      });

  const baseUrl = (req: FastifyRequest) => `${req.protocol}://${req.host}`;

  // What every kind of task answers with, as the gateway does
  const OWNER = 'default';
  const keyOfTask = (req: FastifyRequest) => req.headers['idempotency-key'] as string | undefined;
  /** A provider at its concurrency limit: mm-gateway passes its 429 on and makes no task. */
  const turnedAway = (req: FastifyRequest, reply: FastifyReply) => {
    const { input } = (req.body ?? {}) as { input?: unknown };
    if (busyLeft <= 0 && !JSON.stringify(input ?? '').includes(BUSY_MARKER)) return null;
    busyLeft = Math.max(0, busyLeft - 1);
    counters.busy++;
    return problem(req, reply, 429, 'generation_service_error', 'The generation service returned an error.');
  };
  const keyConflict = (req: FastifyRequest, reply: FastifyReply) =>
    problem(
      req,
      reply,
      409,
      'idempotency_conflict',
      'The Idempotency-Key was already used with a different request.',
    );
  const accepted = (req: FastifyRequest, reply: FastifyReply, task: TaskRecord, replayed: boolean) => {
    const resource = createdTask(task, baseUrl(req));
    const { self } = resource.links as { self: string };
    if (replayed) reply.header('idempotency-replayed', 'true');
    return reply
      .code(202)
      .header('location', self)
      .header('link', `<${self}>; rel="self"`)
      .header('etag', etagOf(resource))
      .header('retry-after', '1')
      .send(resource);
  };
  const polled = (req: FastifyRequest, reply: FastifyReply, task: TaskRecord) => {
    const resource = publicTask(task, baseUrl(req));
    const etag = etagOf(resource);
    reply.header('etag', etag);
    if (!['succeeded', 'failed', 'cancelled', 'expired'].includes(task.status))
      reply.header('retry-after', '1');
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return resource;
  };

  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/v1/management/')) {
      try {
        management.authorize(req.headers.authorization);
      } catch (err) {
        const e = err as ManagementError;
        return problem(req, reply, e.status, e.code, e.message);
      }
      return;
    }
    if (!req.url.startsWith('/v1/') && !req.url.startsWith('/proxy/')) return;
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const key = management.keyFor(token);
    if (!key) return problem(req, reply, 401, 'unauthorized', 'Missing or unknown API key.');
    keyOf.set(req, key);
  });

  // Management (docs/design/ai-gateway.md#mock-gateway)
  const managed =
    (fn: (req: FastifyRequest) => ReturnType<MockManagement['view']>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const out = fn(req);
        return reply.header('etag', `"${out.revision}"`).header('cache-control', 'no-store').send(out);
      } catch (err) {
        if (!(err instanceof ManagementError)) throw err;
        return problem(req, reply, err.status, err.code, err.message);
      }
    };
  const ifMatch = (req: FastifyRequest) => req.headers['if-match'] as string | undefined;
  const param = (req: FastifyRequest, name: string) => (req.params as Record<string, string>)[name]!;
  const jsonBody = (req: FastifyRequest): unknown =>
    Buffer.isBuffer(req.body) ? JSON.parse(req.body.toString('utf8')) : req.body;
  app.get(
    '/v1/management/config',
    managed(() => management.view()),
  );
  app.put(
    '/v1/management/proxies/:domain',
    managed((req) => management.putProxy(param(req, 'domain'), jsonBody(req), ifMatch(req))),
  );
  app.delete(
    '/v1/management/proxies/:domain',
    managed((req) => management.deleteProxy(param(req, 'domain'), ifMatch(req))),
  );
  app.put(
    '/v1/management/keys/:id',
    managed((req) => management.putKey(param(req, 'id'), jsonBody(req), ifMatch(req))),
  );
  app.delete(
    '/v1/management/keys/:id',
    managed((req) => management.deleteKey(param(req, 'id'), ifMatch(req))),
  );

  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/metrics', async (_req, reply) =>
    reply
      .type('text/plain')
      .send(
        `# mock gateway\nmock_generations_total ${counters.generations}\nmock_flaky_total ${counters.flaky}\n`,
      ),
  );

  const listModels = (withLimits: boolean) => async (req: FastifyRequest) => {
    const modality = (req.query as { modality?: string }).modality;
    return {
      object: 'list',
      data: MOCK_MODELS.filter((m) => !modality || m.modality === modality).map((m) => ({
        id: m.id,
        object: 'model',
        modality: m.modality,
        ...(withLimits ? { limits: m.limits } : {}),
      })),
    };
  };
  app.get('/v1/models', listModels(false));
  app.get('/v1/models/limits', listModels(true));

  const routes: {
    modality: MediaModality;
    path: string;
    run: (body: any, ctx: GenerateContext) => Promise<RunResult>;
  }[] = [
    { modality: 'image', path: 'images', run: runImage },
    { modality: 'video', path: 'videos', run: runVideo },
    { modality: 'music', path: 'music', run: runMusic },
  ];

  for (const route of routes) {
    app.post(`/v1/${route.path}`, async (req, reply) => {
      const body = req.body as Record<string, any>;
      const issues = validateRequest(route.modality, body);
      if (issues.length)
        return problem(req, reply, 422, 'validation_error', 'Request validation failed.', issues);
      // Auto routing (like mm-gateway's fit step): a reference video goes to the lip-sync model.
      const lipSync = isLipSyncRequest((body.input as { type?: string; role?: string }[] | undefined) ?? []);
      const model =
        body.model && body.model !== 'auto'
          ? body.model
          : lipSync && route.modality === 'video'
            ? 'mock-lipsync-v1'
            : MOCK_MODELS.find((m) => m.modality === route.modality)!.id;
      if (!MOCK_MODELS.some((m) => m.id === model && m.modality === route.modality)) {
        return problem(req, reply, 422, 'validation_error', `Unknown model ${model}.`, [
          { loc: 'model', msg: 'unknown model' },
        ]);
      }
      const away = turnedAway(req, reply);
      if (away) return away;
      const key = keyOfTask(req);
      const replay = store.replay(OWNER, key, body);
      if (replay === 'conflict') return keyConflict(req, reply);
      const identityBearing =
        route.modality === 'video' || (body.input as { type: string }[]).some((p) => p.type === 'image');
      let flaky = body.metadata?.mock_flaky === true;
      if (!replay && identityBearing && route.modality !== 'music') {
        counters.generations++;
        if (flakyEvery > 0 && counters.generations % flakyEvery === 0) flaky = true;
      }
      if (flaky) counters.flaky++;
      let jump = body.metadata?.mock_jump === true;
      if (!replay && route.modality === 'video') {
        counters.videos++;
        if (jumpEvery > 0 && counters.videos % jumpEvery === 0) jump = true;
        if (jumpsLeft > 0) {
          jump = true;
          jumpsLeft--;
        }
      }
      if (jump) counters.jumps++;
      // A multi-shot sequence whose shots dissolve into each other: no cut for the split to find
      let blend = body.metadata?.mock_blend === true;
      const sequence = (body.input as { type: string; text?: string }[]).some(
        (p) => p.type === 'text' && /A multi-shot sequence of \d+ shots/.test(p.text ?? ''),
      );
      if (!replay && route.modality === 'video' && sequence && blendsLeft > 0) {
        blend = true;
        blendsLeft--;
      }
      const failCode = typeof body.metadata?.mock_fail === 'string' ? body.metadata.mock_fail : null;
      // A provider's moderation refusing what it generated (docs/design/ai-gateway.md#mock-gateway)
      let refused = false;
      if (!replay && route.modality !== 'music' && refusalsLeft > 0) {
        refusalsLeft--;
        counters.refused++;
        refused = true;
      }
      const base = baseUrl(req);
      const task =
        replay ??
        store.create({
          modality: route.modality,
          model,
          owner: OWNER,
          metadata: body.metadata,
          idempotencyKey: key,
          body,
          run: async () => {
            if (failCode) throw new TaskError(failCode, `mock failure: ${failCode}`);
            if (refused) {
              throw new TaskError(
                'provider_error',
                `mock ${route.modality} failed: Error code: 400 - {'error': {'message': 'The request failed because the output ${route.modality} may contain sensitive information.', 'code': 'Output${route.modality === 'image' ? 'Image' : 'Video'}SensitiveContentDetected'}}`,
              );
            }
            return route.run(body, { dir, fileUrl: (name) => `${base}/files/${name}`, flaky, jump, blend });
          },
        });
      return accepted(req, reply, task, !!replay);
    });

    app.get(`/v1/${route.path}/:id`, async (req, reply) => {
      const task = store.get((req.params as { id: string }).id);
      if (!task || task.object !== route.modality)
        return problem(req, reply, 404, 'not_found', 'Task not found.');
      return polled(req, reply, task);
    });
  }

  // Speech and voices (docs/design/dialogue.md#mock-gateway): `POST /v1/voices` clones
  for (const [path, prepare] of [
    ['audio', (body: unknown) => speech.speech(body)],
    ['voices', (body: unknown) => speech.clone(body)],
    ['voices/designs', (body: unknown) => speech.design(body)],
  ] as const)
    app.post(`/v1/${path}`, async (req, reply) => {
      const away = turnedAway(req, reply);
      if (away) return away;
      const key = keyOfTask(req);
      const replay = store.replay(OWNER, key, req.body);
      if (replay === 'conflict') return keyConflict(req, reply);
      if (replay) return accepted(req, reply, replay, true);
      try {
        const { failure, ...prepared } = await prepare(req.body);
        const { metadata } = req.body as { metadata?: Record<string, unknown> };
        const fails = speechFailuresLeft > 0;
        if (fails) {
          speechFailuresLeft--;
          counters.speechFailed++;
          prepared.run = () => Promise.reject(new TaskError('generation_failed', failure));
        }
        const task = store.create({
          ...prepared,
          owner: OWNER,
          metadata,
          idempotencyKey: key,
          body: req.body,
        });
        return accepted(req, reply, task, false);
      } catch (err) {
        if (!(err instanceof SpeechRefusal)) throw err;
        return problem(req, reply, err.status, err.code, err.message, err.errors);
      }
    });
  app.get('/v1/audio/:id', async (req, reply) => {
    const task = store.get((req.params as { id: string }).id);
    if (task?.object !== 'audio') return problem(req, reply, 404, 'task_not_found', 'Audio task not found.');
    return polled(req, reply, task);
  });
  app.get('/v1/voices', async (req) => ({
    object: 'list',
    data: [
      ...speech.presets(baseUrl(req)),
      // Lists leave the previews out
      ...store.voices().map(({ preview: _preview, ...voice }) => publicTask(voice, baseUrl(req))),
    ],
  }));
  app.get('/v1/voices/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const preset = speech.preset(id, baseUrl(req));
    if (preset) return preset;
    const task = store.get(id);
    if (task?.object !== 'voice') return problem(req, reply, 404, 'task_not_found', 'Voice not found.');
    return polled(req, reply, task);
  });

  app.get('/files/:name', async (req, reply) => {
    const name = (req.params as { name: string }).name;
    if (!/^[a-z0-9-]+\.[a-z0-9]+$/.test(name)) return problem(req, reply, 404, 'not_found', 'No such file.');
    const path = join(dir, name);
    const st = await stat(path).catch(() => null);
    if (!st) return problem(req, reply, 404, 'not_found', 'No such file.');
    reply.header('content-length', st.size).type(MIME[extname(name)] ?? 'application/octet-stream');
    return reply.send(createReadStream(path));
  });

  // Freesound's previews, public files on its CDN (docs/design/freesound.md#mock-gateway)
  app.get('/freesound-cdn/previews/:name', async (req, reply) => {
    const path = await freesoundPreview((req.params as { name: string }).name, dir);
    if (!path) return problem(req, reply, 404, 'not_found', 'No such preview.');
    const st = await stat(path);
    reply.header('content-length', st.size).header('access-control-allow-origin', '*').type('audio/mpeg');
    return reply.send(createReadStream(path));
  });

  app.all('/proxy/:domain/*', async (req, reply) => {
    const { domain } = req.params as { domain: string; '*': string };
    const path = (req.params as { '*': string })['*'];
    // A registered proxy is served like mm-gateway does: to the keys its tags allow, with an account's credential
    const registered = management.proxy(domain);
    if (registered) {
      const key = keyOf.get(req)!;
      if (!management.allowed(key, registered))
        return problem(
          req,
          reply,
          403,
          'forbidden',
          `API key '${key.id}' is not allowed to use proxy '${domain}'.`,
        );
      const account = registered.accounts.find((a) => Object.keys(a.headers).length);
      if (!account)
        return problem(
          req,
          reply,
          503,
          'provider_not_configured',
          `Proxy '${domain}' has no configured account.`,
        );
      counters.proxyAccounts[domain] = { account: account.id, key: key.id, headers: account.headers };
      reply.header('x-mm-gateway-proxy-account', account.id);
    } else if (opts.strictProxies) {
      return problem(
        req,
        reply,
        404,
        'generation_service_not_found',
        'The requested generation service was not found.',
      );
    }
    counters.proxyCalls[domain] = (counters.proxyCalls[domain] ?? 0) + 1;
    // Freesound's APIv2 (docs/design/freesound.md#mock-gateway)
    if (domain === 'freesound.org') {
      const answer = handleFreesound(path, req.query as Record<string, string>, baseUrl(req));
      if (answer) return reply.code(answer.status).send(answer.body);
    }
    // Model lists (endpoint tests): the mock's chat and sound models
    if (req.method === 'GET' && /(^|\/)models$/.test(path))
      return {
        object: 'list',
        data: ['mock-llm', 'gpt-4.1-mini', 'eleven_text_to_sound_v2'].map((id) => ({
          id,
          object: 'model',
          owned_by: 'mock',
        })),
      };
    const sound = await handleSound(path, req.body, String(req.headers['content-type'] ?? ''), dir);
    if (sound) return reply.code(sound.status).headers(sound.headers).send(sound.body);
    if (/audio\/transcriptions$/.test(path)) {
      const buf = req.body as Buffer;
      const file = multipartFile(buf, String(req.headers['content-type'] ?? ''));
      let duration = 6;
      if (file) {
        const tmp = join(dir, `stt-${randomBytes(6).toString('hex')}`);
        await writeFile(tmp, file);
        try {
          const { stdout } = await execFileP(process.env.RIDEO_FFPROBE_PATH ?? 'ffprobe', [
            '-v',
            'error',
            '-show_entries',
            'format=duration',
            '-of',
            'csv=p=0',
            tmp,
          ]);
          duration = Number.parseFloat(stdout) || duration;
        } catch {
          // not a media file: keep the default duration
        }
      }
      // Every other line hesitates, for filler-word removal (docs/design/editor.md#transcript-editing).
      const segments = [];
      for (let t = 0, i = 0; t < duration - 0.5; t += 3, i++) {
        segments.push({
          id: i,
          start: t,
          end: Math.min(duration, t + 2.5),
          text:
            i % 2 ? `Um, line ${i + 1} of the conversation, you know.` : `Line ${i + 1} of the conversation.`,
        });
      }
      // Word timings (`timestamp_granularities[]=word`): spread over each line by length.
      const words = segments.flatMap((s) => {
        const parts = s.text.split(' ');
        const total = parts.reduce((n, w) => n + w.length + 1, 0);
        let at = s.start;
        return parts.map((w) => {
          const d = ((s.end - s.start) * (w.length + 1)) / total;
          const word = {
            word: w.replace(/[,.]+$/, ''),
            start: Math.round(at * 1000) / 1000,
            end: Math.round((at + d) * 1000) / 1000,
          };
          at += d;
          return word;
        });
      });
      return { text: segments.map((s) => s.text).join(' '), duration, language: 'en', segments, words };
    }
    let body: unknown = req.body;
    if (Buffer.isBuffer(body)) {
      try {
        body = JSON.parse(body.toString('utf8'));
      } catch {
        return problem(req, reply, 400, 'bad_request', 'Mock proxy expects JSON.');
      }
    }
    // Caption embeddings for semantic search (docs/design/search.md)
    if (/(^|\/)embeddings$/.test(path)) {
      const res = embeddings(body);
      return reply.code(res.status).send(res.body);
    }
    const text = JSON.stringify(body);
    // A model still answering (holdChat): the call waits until the test releases it
    const hold = holds.find((h) => text.includes(h.marker));
    if (hold) {
      hold.waiting++;
      await hold.released;
      hold.waiting--;
    }
    // An upstream turning calls away for load (newapi's words), passed through by the proxy: the next calls after
    // overloadChat(), or every call that mentions OVERLOAD_MARKER (e2e specs share the mock)
    if (overloads > 0 || text.includes(OVERLOAD_MARKER)) {
      if (overloads > 0) overloads--;
      counters.overloaded++;
      return reply.code(503).type('text/plain').send('system cpu overloaded');
    }
    const res = handleChat(path, body, {
      heard: () => heard,
      muffled: () => {
        if (mufflesLeft <= 0) return false;
        mufflesLeft--;
        return true;
      },
      onInput: (task, input) => {
        counters.lastInputs[task] = input;
        const b = (body && typeof body === 'object' ? body : {}) as {
          enable_thinking?: unknown;
          thinking_budget?: unknown;
        };
        const model = (b as { model?: unknown }).model;
        counters.lastModels[task] = typeof model === 'string' ? model : undefined;
        counters.lastMaxTokens[task] =
          typeof (b as { max_tokens?: unknown }).max_tokens === 'number'
            ? (b as { max_tokens: number }).max_tokens
            : undefined;
        counters.lastReasoning[task] = {
          ...('enable_thinking' in b ? { enable_thinking: b.enable_thinking } : {}),
          ...('thinking_budget' in b ? { thinking_budget: b.thinking_budget } : {}),
        };
      },
    });
    return reply.code(res.status).headers(res.headers).send(res.body);
  });

  return {
    app,
    store,
    dir,
    counters,
    management,
    overloadChat(times) {
      overloads = times;
    },
    holdChat(marker) {
      let open!: () => void;
      const released = new Promise<void>((resolve) => {
        open = resolve;
      });
      const hold = {
        marker,
        waiting: 0,
        released,
        release() {
          const i = holds.indexOf(hold);
          if (i >= 0) holds.splice(i, 1);
          open();
        },
      };
      holds.push(hold);
      return { held: () => hold.waiting, release: () => hold.release() };
    },
    busyCreates(times) {
      busyLeft = times;
    },
    jumpVideos(times) {
      jumpsLeft = times;
    },
    blendCuts(times) {
      blendsLeft = times;
    },
    refuseOutputs(times) {
      refusalsLeft = times;
    },
    failSpeech(times) {
      speechFailuresLeft = times;
    },
    forgetVoices() {
      store.forgetVoices();
    },
    muffleSpeech(times) {
      mufflesLeft = times;
    },
    heardLines(next) {
      heard = next;
    },
    async close() {
      // Held calls answer, so closing never waits on a test that forgot to release them
      for (const h of [...holds]) h.release();
      await app.close();
      if (ownsDir) await rm(dir, { recursive: true, force: true });
    },
  };
}
