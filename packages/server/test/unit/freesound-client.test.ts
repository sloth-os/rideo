import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors';
import {
  FREESOUND_CALLS_PER_MINUTE,
  FreesoundClient,
  previewUrlAllowed,
  TokenBucket,
  TtlCache,
} from '../../src/freesound/client';
import type { ProxyClient } from '../../src/gateway/proxy-client';
import type { Metrics } from '../../src/metrics';

/** A proxy that answers from a function and records the paths asked for. */
function fakeProxy(answer: (path: string) => Response | Promise<Response>) {
  const paths: string[] = [];
  const proxy = {
    fetch: async (_api: unknown, path: string) => {
      paths.push(path);
      return answer(path);
    },
  } as unknown as ProxyClient;
  return { proxy, paths };
}

function fakeMetrics() {
  const counts: Record<string, number> = {};
  const metrics = {
    freesound: {
      inc: (labels: { op: string; outcome: string }) => {
        const key = `${labels.op}:${labels.outcome}`;
        counts[key] = (counts[key] ?? 0) + 1;
      },
    },
  } as unknown as Metrics;
  return { metrics, counts };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const sound = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  name: `Sound ${id}`,
  username: 'someone',
  license: 'http://creativecommons.org/publicdomain/zero/1.0/',
  duration: 3,
  category: 'Sound effects',
  previews: { 'preview-hq-mp3': `https://cdn.freesound.org/previews/0/${id}_1-hq.mp3` },
  ...over,
});

const API = { domain: 'freesound.org', prefix: null };

async function failure(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppError) return err;
    throw err;
  }
  throw new Error('expected a failure');
}

describe('FreesoundClient', () => {
  it('searches through the proxy, caches the answer and fills the sound cache', async () => {
    const { proxy, paths } = fakeProxy(() => json({ count: 2, results: [sound(1), sound(2)] }));
    const { metrics, counts } = fakeMetrics();
    const client = new FreesoundClient(proxy, API, { metrics });
    const first = await client.search({ query: 'door', kind: 'effect' }, { licenses: ['cc0'] });
    expect(first).toMatchObject({
      count: 2,
      page: 1,
      filter: 'category:"Sound effects" license:"Creative Commons 0"',
    });
    expect(paths[0]).toMatch(/^apiv2\/search\/\?query=door&filter=category%3A%22Sound%20effects%22/);
    await client.search({ query: 'door', kind: 'effect' }, { licenses: ['cc0'] });
    expect(paths).toHaveLength(1);
    expect(counts).toMatchObject({ 'search:ok': 1, 'search:cached': 1 });
    // Hearing or importing a result costs no call
    expect((await client.sound(2)).name).toBe('Sound 2');
    expect(paths).toHaveLength(1);
    expect(counts['sound:cached']).toBe(1);
  });

  it('asks for a sound, similar sounds and a pack once each', async () => {
    const { proxy, paths } = fakeProxy((path) =>
      path.startsWith('apiv2/sounds/9/?') ? json(sound(9)) : json({ count: 1, results: [sound(10)] }),
    );
    const client = new FreesoundClient(proxy, API);
    expect((await client.sound(9)).id).toBe(9);
    expect((await client.similar(9, 2, 5)).page).toBe(2);
    await client.similar(9, 2, 5);
    expect((await client.pack(77)).results[0]!.id).toBe(10);
    expect(paths.map((p) => p.split('?')[0])).toEqual([
      'apiv2/sounds/9/',
      'apiv2/sounds/9/similar/',
      'apiv2/packs/77/sounds/',
    ]);
    expect(paths[1]).toContain('page=2&page_size=5');
  });

  it('says why Freesound or the gateway turned a call away', async () => {
    const cases: [Response, string, RegExp][] = [
      [
        json({ detail: 'Invalid token' }, 401),
        'freesound_unavailable',
        /refused the API key \(401: Invalid token\)/,
      ],
      [
        json(
          {
            type: 'urn:mm-gateway:problem:generation_service_not_found',
            code: 'generation_service_not_found',
          },
          404,
        ),
        'freesound_unavailable',
        /mm-gateway has no proxy for freesound.org/,
      ],
      [
        json(
          { type: 'urn:mm-gateway:problem:provider_not_configured', code: 'provider_not_configured' },
          503,
        ),
        'freesound_unavailable',
        /no account/,
      ],
      [json({ detail: 'Not found.' }, 404), 'not_found', /Not found/],
      [json({ detail: 'Invalid filter.' }, 400), 'validation_error', /Invalid filter/],
      [json({ detail: 'oops' }, 502), 'gateway_error', /502/],
      [new Response('<html>', { status: 200 }), 'gateway_error', /not JSON/],
      [json({ count: 'many' }), 'gateway_error', /shape/],
    ];
    for (const [res, code, message] of cases) {
      const client = new FreesoundClient(fakeProxy(() => res.clone()).proxy, API);
      const err = await failure(client.search({ query: 'x' }));
      expect([err.code, err.message]).toEqual([code, expect.stringMatching(message)]);
    }
  });

  it('turns Freesound’s 429 into a retryable rate limit with its wait', async () => {
    const { proxy } = fakeProxy(() =>
      json({ detail: 'Request was throttled.' }, 429, { 'retry-after': '42' }),
    );
    const { metrics, counts } = fakeMetrics();
    const err = await failure(new FreesoundClient(proxy, API, { metrics }).sound(3));
    expect(err.code).toBe('freesound_rate_limited');
    expect(err.retryable).toBe(true);
    expect(err.hint.retryAfterMs).toBe(42_000);
    expect(counts['sound:rate_limited']).toBe(1);
  });

  it('keeps to 60 calls a minute', async () => {
    let now = 1_000_000;
    const { proxy, paths } = fakeProxy((path) => json(sound(Number(/sounds\/(\d+)/.exec(path)![1]))));
    const client = new FreesoundClient(proxy, API, { now: () => now });
    for (let i = 1; i <= FREESOUND_CALLS_PER_MINUTE; i++) await client.sound(i);
    const err = await failure(client.sound(999));
    expect(err.code).toBe('freesound_rate_limited');
    expect(err.message).toMatch(/try again in 1 s/);
    expect(paths).toHaveLength(FREESOUND_CALLS_PER_MINUTE);
    now += 1000;
    expect((await client.sound(999)).id).toBe(999);
  });

  it('downloads previews from Freesound’s hosts only', async () => {
    expect(previewUrlAllowed('https://cdn.freesound.org/previews/1/1234_600-hq.mp3')).toBe(true);
    expect(previewUrlAllowed('https://freesound.org/data/previews/1/1234_600-hq.mp3')).toBe(true);
    expect(previewUrlAllowed('http://cdn.freesound.org/previews/1/1.mp3')).toBe(false);
    expect(previewUrlAllowed('https://evil.example/freesound.org/x.mp3')).toBe(false);
    expect(previewUrlAllowed('https://freesound.org.evil.example/x.mp3')).toBe(false);
    expect(
      previewUrlAllowed('http://127.0.0.1:9000/freesound-cdn/previews/1-hq.mp3', 'http://127.0.0.1:9000'),
    ).toBe(true);
    expect(previewUrlAllowed('not a url')).toBe(false);
    const { proxy } = fakeProxy(() =>
      json(sound(5, { previews: { 'preview-hq-mp3': 'https://elsewhere.example/5.mp3' } })),
    );
    const client = new FreesoundClient(proxy, API);
    const err = await failure(Promise.resolve().then(async () => client.previewUrl(await client.sound(5))));
    expect(err.code).toBe('gateway_error');
    await expect(client.openPreview('https://elsewhere.example/5.mp3')).rejects.toThrow(/off Freesound/);
  });
});

describe('the caches and the budget', () => {
  it('forgets after the time to live and the oldest beyond the size', () => {
    let now = 0;
    const cache = new TtlCache<string, number>(2, 1000, () => now);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1);
    cache.set('c', 3);
    // b was the least recently used
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    now = 1001;
    expect(cache.get('c')).toBeUndefined();
  });

  it('refills a token a second', () => {
    let now = 0;
    const bucket = new TokenBucket(2, 1, () => now);
    expect(bucket.take().ok).toBe(true);
    expect(bucket.take().ok).toBe(true);
    expect(bucket.take()).toEqual({ ok: false, waitSec: 1 });
    now = 500;
    expect(bucket.take().ok).toBe(false);
    now = 1000;
    expect(bucket.take().ok).toBe(true);
  });
});
