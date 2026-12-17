import {
  FREESOUND_FIELDS,
  FreesoundApiSoundSchema,
  type FreesoundLicenseId,
  type FreesoundPage,
  type FreesoundSearchInput,
  type FreesoundSound,
  freesoundQuery,
  normalizeFreesoundPage,
  normalizeFreesoundSound,
  queryString,
} from '@rideo/shared';
import type { ProxyApi } from '../config';
import type { Logger } from '../domain/deps';
import { AppError } from '../errors';
import type { ProxyClient } from '../gateway/proxy-client';
import type { Metrics } from '../metrics';
import { describeProxyFailure } from '../settings/probes';

/**
 * Freesound's APIv2 through the mm-gateway proxy (docs/design/freesound.md#the-api-through-mm-gateway): the key is the
 * proxy account's `authorization: Token …` header, never here. Searches and sounds are cached in memory, and the
 * studio keeps to Freesound's 60 calls a minute (docs/design/freesound.md#budget-and-caches).
 */

export type FreesoundOp = 'search' | 'sound' | 'similar' | 'pack' | 'preview' | 'probe';

export interface FreesoundSearchResult extends FreesoundPage {
  /** The filter as sent. */
  filter: string;
  licenses: FreesoundLicenseId[];
}

/** A small LRU with a time to live. */
export class TtlCache<K, V> {
  private readonly map = new Map<K, { value: V; until: number }>();
  constructor(
    private readonly max: number,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: K): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    this.map.delete(key);
    if (hit.until <= this.now()) return undefined;
    this.map.set(key, hit);
    return hit.value;
  }

  set(key: K, value: V): void {
    this.map.delete(key);
    this.map.set(key, { value, until: this.now() + this.ttlMs });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as K);
  }

  get size(): number {
    return this.map.size;
  }
}

/** A token bucket: `capacity` calls at once, refilled at `perSec`. */
export class TokenBucket {
  private tokens: number;
  private at: number;
  constructor(
    private readonly capacity: number,
    private readonly perSec: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.at = now();
  }

  /** Takes one; else the seconds until one is there. */
  take(): { ok: true } | { ok: false; waitSec: number } {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.at) / 1000) * this.perSec);
    this.at = t;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return { ok: true };
    }
    return { ok: false, waitSec: Math.max(1, Math.ceil((1 - this.tokens) / this.perSec)) };
  }
}

/** Freesound's 60 calls a minute: a minute's worth at once, then one a second. */
export const FREESOUND_CALLS_PER_MINUTE = 60;

/**
 * Whether a preview URL may be fetched: https on Freesound's hosts, or the gateway's own origin (the mock serves
 * its previews there). A changed answer cannot make the studio fetch an arbitrary address.
 */
export function previewUrlAllowed(url: string, gatewayOrigin?: string | null): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (gatewayOrigin && u.origin === gatewayOrigin) return true;
  return u.protocol === 'https:' && (u.hostname === 'freesound.org' || u.hostname.endsWith('.freesound.org'));
}

const unavailable = (detail: string) => new AppError('freesound_unavailable', detail);

export class FreesoundClient {
  private readonly searches: TtlCache<string, FreesoundSearchResult>;
  private readonly sounds: TtlCache<number, FreesoundSound>;
  private readonly pages: TtlCache<string, FreesoundPage>;
  private readonly budget: TokenBucket;
  private readonly gatewayOrigin: string | null;

  constructor(
    private readonly proxy: ProxyClient,
    private readonly api: ProxyApi,
    private readonly deps: {
      metrics?: Metrics;
      log?: Logger;
      /** MM_GATEWAY_URL: previews it serves itself are allowed (the mock). */
      gatewayUrl?: string;
      now?: () => number;
    } = {},
  ) {
    const now = deps.now ?? Date.now;
    this.searches = new TtlCache(200, 10 * 60_000, now);
    this.pages = new TtlCache(200, 10 * 60_000, now);
    this.sounds = new TtlCache(1000, 60 * 60_000, now);
    this.budget = new TokenBucket(FREESOUND_CALLS_PER_MINUTE, FREESOUND_CALLS_PER_MINUTE / 60, now);
    let origin: string | null = null;
    try {
      origin = deps.gatewayUrl ? new URL(deps.gatewayUrl).origin : null;
    } catch {
      origin = null;
    }
    this.gatewayOrigin = origin;
  }

  private count(op: FreesoundOp, outcome: string): void {
    this.deps.metrics?.freesound.inc({ op, outcome });
  }

  /** One API call: the budget, the proxy, Freesound's errors as the studio's. */
  private async call(op: FreesoundOp, path: string, signal?: AbortSignal): Promise<unknown> {
    const slot = this.budget.take();
    if (!slot.ok) {
      this.count(op, 'rate_limited');
      throw new AppError(
        'freesound_rate_limited',
        `Freesound allows ${FREESOUND_CALLS_PER_MINUTE} calls a minute; try again in ${slot.waitSec} s`,
        [],
        true,
        { retryAfterMs: slot.waitSec * 1000 },
      );
    }
    const started = Date.now();
    let res: Response;
    try {
      res = await this.proxy.fetch(this.api, path, { signal, timeoutMs: 30_000 });
    } catch (err) {
      if (err instanceof AppError) throw err;
      if ((err as Error)?.name === 'AbortError' && signal?.aborted) throw err;
      this.count(op, 'error');
      this.deps.log?.warn({ op, err: (err as Error).message }, 'freesound call failed');
      throw new AppError(
        'gateway_error',
        `Freesound via mm-gateway failed: ${(err as Error).message}`,
        [],
        true,
      );
    }
    const ms = Date.now() - started;
    if (res.ok) {
      const text = await res.text();
      this.deps.log?.debug({ op, status: res.status, ms, cached: false }, 'freesound call');
      try {
        return JSON.parse(text) as unknown;
      } catch {
        this.count(op, 'error');
        throw new AppError('gateway_error', 'Freesound answered with something that is not JSON', [], true);
      }
    }
    const body = (await res.text().catch(() => '')).slice(0, 2000);
    this.deps.log?.warn({ op, status: res.status, ms, body: body.slice(0, 300) }, 'freesound call');
    throw this.failure(op, res, body);
  }

  private failure(op: FreesoundOp, res: Response, body: string): AppError {
    const status = res.status;
    let detail = '';
    let gatewayProblem = false;
    try {
      const parsed = JSON.parse(body) as { detail?: unknown; type?: unknown };
      if (typeof parsed.detail === 'string') detail = parsed.detail;
      gatewayProblem = typeof parsed.type === 'string' && parsed.type.startsWith('urn:mm-gateway:problem:');
    } catch {
      // not JSON
    }
    if (gatewayProblem && status !== 429 && status < 500) {
      this.count(op, 'unavailable');
      return unavailable(describeProxyFailure(status, body, this.api.domain));
    }
    if (status === 401 || status === 403) {
      this.count(op, 'unavailable');
      return unavailable(`Freesound refused the API key (${status}${detail ? `: ${detail}` : ''})`);
    }
    if (status === 503 && gatewayProblem) {
      this.count(op, 'unavailable');
      return unavailable(describeProxyFailure(status, body, this.api.domain));
    }
    if (status === 429) {
      this.count(op, 'rate_limited');
      const after = Number(res.headers.get('retry-after'));
      return new AppError(
        'freesound_rate_limited',
        `Freesound's limit is reached${detail ? `: ${detail}` : ''}`,
        [],
        true,
        Number.isFinite(after) && after > 0 ? { retryAfterMs: after * 1000 } : {},
      );
    }
    this.count(op, 'error');
    if (status === 404) return new AppError('not_found', detail || 'Freesound has no such sound or pack');
    if (status >= 400 && status < 500)
      return new AppError(
        'validation_error',
        `Freesound refused the request (${status})${detail ? `: ${detail}` : ''}`,
      );
    return new AppError(
      'gateway_error',
      `Freesound answered ${status}${detail ? `: ${detail}` : ''}`,
      [],
      true,
    );
  }

  private page(op: FreesoundOp, raw: unknown, page: number, pageSize: number): FreesoundPage {
    try {
      const out = normalizeFreesoundPage(raw, page, pageSize);
      for (const s of out.results) this.sounds.set(s.id, s);
      this.count(op, 'ok');
      return out;
    } catch {
      this.count(op, 'error');
      throw new AppError('gateway_error', 'Freesound answered in a shape the studio does not know', [], true);
    }
  }

  /** A search; `licenses` default to the given ones (the project's). */
  async search(
    input: Omit<FreesoundSearchInput, 'projectId'>,
    defaults: { licenses?: readonly FreesoundLicenseId[] } = {},
    signal?: AbortSignal,
  ): Promise<FreesoundSearchResult> {
    const q = freesoundQuery(input, defaults);
    const key = queryString(q.params);
    const hit = this.searches.get(key);
    if (hit) {
      this.count('search', 'cached');
      return hit;
    }
    const raw = await this.call('search', `apiv2/search/?${key}`, signal);
    const out: FreesoundSearchResult = {
      ...this.page('search', raw, q.page, q.pageSize),
      filter: q.filter,
      licenses: q.licenses,
    };
    this.searches.set(key, out);
    return out;
  }

  /** One sound (cached for an hour; searches fill the cache). */
  async sound(id: number, signal?: AbortSignal): Promise<FreesoundSound> {
    const hit = this.sounds.get(id);
    if (hit) {
      this.count('sound', 'cached');
      return hit;
    }
    const raw = await this.call('sound', `apiv2/sounds/${id}/?fields=${FREESOUND_FIELDS}`, signal);
    const parsed = FreesoundApiSoundSchema.safeParse(raw);
    if (!parsed.success) {
      this.count('sound', 'error');
      throw new AppError('gateway_error', 'Freesound answered in a shape the studio does not know', [], true);
    }
    const sound = normalizeFreesoundSound(parsed.data);
    this.sounds.set(id, sound);
    this.count('sound', 'ok');
    return sound;
  }

  private async listing(
    op: 'similar' | 'pack',
    path: string,
    page: number,
    pageSize: number,
    signal?: AbortSignal,
  ): Promise<FreesoundPage> {
    const key = `${path}?fields=${FREESOUND_FIELDS}&page=${page}&page_size=${pageSize}`;
    const hit = this.pages.get(key);
    if (hit) {
      this.count(op, 'cached');
      return hit;
    }
    const out = this.page(op, await this.call(op, key, signal), page, pageSize);
    this.pages.set(key, out);
    return out;
  }

  similar(id: number, page = 1, pageSize = 15, signal?: AbortSignal): Promise<FreesoundPage> {
    return this.listing('similar', `apiv2/sounds/${id}/similar/`, page, pageSize, signal);
  }

  pack(id: number, page = 1, pageSize = 15, signal?: AbortSignal): Promise<FreesoundPage> {
    return this.listing('pack', `apiv2/packs/${id}/sounds/`, page, pageSize, signal);
  }

  /** The Settings test: a one-result search (never cached). */
  async probe(signal?: AbortSignal): Promise<{ count: number }> {
    const raw = await this.call('probe', 'apiv2/search/?query=rain&page_size=1&fields=id', signal);
    const count = (raw as { count?: unknown })?.count;
    if (typeof count !== 'number') throw new AppError('gateway_error', 'Freesound answered without a count');
    return { count };
  }

  /** The preview of a sound to download: the HQ (or LQ) MP3, from Freesound's hosts only. */
  previewUrl(sound: FreesoundSound, quality: 'hq' | 'lq' = 'hq'): string {
    const url = sound.previews[quality] ?? sound.previews[quality === 'hq' ? 'lq' : 'hq'];
    if (!url) throw new AppError('not_found', `Freesound sound ${sound.id} has no preview`);
    if (!previewUrlAllowed(url, this.gatewayOrigin)) {
      this.count('preview', 'error');
      throw new AppError('gateway_error', `Freesound gave a preview off its hosts (${url.slice(0, 120)})`);
    }
    return url;
  }

  /** The preview's bytes as a stream (the studio's preview route): not an API call, not counted in the budget. */
  async openPreview(url: string, signal?: AbortSignal): Promise<Response> {
    if (!previewUrlAllowed(url, this.gatewayOrigin))
      throw new AppError('gateway_error', 'a preview off Freesound’s hosts');
    let res: Response;
    try {
      res = await fetch(url, {
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
      });
    } catch (err) {
      this.count('preview', 'error');
      throw new AppError('gateway_error', `Freesound's preview failed: ${(err as Error).message}`, [], true);
    }
    if (!res.ok || !res.body) {
      this.count('preview', 'error');
      await res.body?.cancel().catch(() => undefined);
      throw new AppError(
        res.status === 404 ? 'not_found' : 'gateway_error',
        `Freesound's preview answered ${res.status}`,
        [],
        res.status >= 500,
      );
    }
    this.count('preview', 'ok');
    return res;
  }
}
