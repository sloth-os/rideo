import {
  apiBaseProblem,
  desiredProxies,
  deskHostProblem,
  deskUrlProblem,
  gatewayModelOf,
  type ModelVideoLinks,
  ModelVideoLinksSchema,
  type Prices,
  parsePrices,
  parseThemeJson,
  type ResolvedEndpoint,
  type ResolvedEndpoints,
  resolveEndpoints,
  SETTING_ENDPOINTS,
  settingEndpoint,
  type Theme,
  ThemeSchema,
  withoutEdgeSlashes,
  withoutTrailingSlashes,
} from '@rideo/shared';
import { z } from 'zod';

/**
 * Every runtime setting, parsed once from the environment merged over the studio's settings file
 * (docs/deployment.md, docs/design/settings.md).
 */
const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) =>
      v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()),
    );
const num = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : Number(v)))
    .pipe(z.number().finite());
const str = (def?: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : v));

/** A comma-separated list, lowercased. */
const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

/**
 * The longest base path (docs/design/subpath.md#the-base-path): a longer `RIDEO_BASE_PATH` is refused, a longer
 * `X-Forwarded-Prefix` is not read.
 */
export const MAX_BASE_PATH_LENGTH = 256;

/**
 * The studio's own top-level paths, which no base path starts with (docs/design/subpath.md#the-base-path): its routes
 * (`/api`, which holds the health checks and the live channel, `/mcp`, `/metrics`) and the built-in WebDAV server
 * (`/dav`, mounted before the routes). Under a base path that starts with one, a path could be read two ways. Checked
 * against what a built server registers (test/unit/base-path.test.ts).
 */
export const RESERVED_PREFIXES: readonly string[] = ['/api', '/mcp', '/metrics', '/dav'];

/**
 * The names at the top of the web app's build (packages/web/dist), which the server answers at the root: like the
 * server's own paths, never the first segment of a base path. Checked against `public/` and the build.
 */
export const BUILD_TOP_LEVEL: readonly string[] = [
  'assets',
  'icons',
  'index.html',
  'logo.svg',
  'manifest.webmanifest',
  'sw.js',
  'sw.js.map',
];

/** The rule a value breaks that keeps it from being a base path (docs/design/subpath.md#the-base-path). */
export type BasePathProblem = 'too_long' | 'not_a_path' | 'reserved';

const OWN_PATHS = [...RESERVED_PREFIXES, ...BUILD_TOP_LEVEL.map((name) => `/${name}`)].join(', ');

/** What `RIDEO_BASE_PATH` must be, by the rule a value breaks: the error that stops the server at start. */
const BASE_PATH_REQUIREMENTS: Record<BasePathProblem, string> = {
  too_long: `a path of at most ${MAX_BASE_PATH_LENGTH} characters`,
  not_a_path: 'a path like /rideo (letters, digits, . _ ~ -)',
  reserved: `a path whose first segment is not one of the studio's own (${OWN_PATHS})`,
};

/** Why the path of `RIDEO_PUBLIC_URL` is not the base path, by the rule it breaks: the warning at start. */
const BASE_PATH_REASONS: Record<BasePathProblem, string> = {
  too_long: `it is longer than ${MAX_BASE_PATH_LENGTH} characters`,
  not_a_path: 'it is not a path of segments of letters, digits and . _ ~ -',
  reserved: `its first segment is one of the studio's own paths (${OWN_PATHS})`,
};

/** The rest of the warning at start for a path of `RIDEO_PUBLIC_URL` that neither setting nor header can serve. */
const UNSERVED_PATH =
  ', and nothing serves it under that path, since X-Forwarded-Prefix and RIDEO_BASE_PATH follow the same rules: give ' +
  'RIDEO_PUBLIC_URL a path like /rideo';

/**
 * What serves the studio under the path of `RIDEO_PUBLIC_URL` when that path is not the base path, by the rule it breaks
 * (docs/design/subpath.md#the-base-path): the rest of the warning at start, after "the studio serves at the root".
 */
const PUBLIC_PATH_REMEDIES: Record<BasePathProblem | 'not_a_url', (path: string) => string> = {
  // X-Forwarded-Prefix may start with one of the studio's own paths; RIDEO_BASE_PATH may not
  reserved: (path) =>
    `, and under ${path} only behind a stripping proxy that sends X-Forwarded-Prefix: ${path}, since RIDEO_BASE_PATH ` +
    "cannot start with one of the studio's own paths",
  too_long: () => UNSERVED_PATH,
  not_a_path: () => UNSERVED_PATH,
  not_a_url: () => ': give RIDEO_PUBLIC_URL a URL like https://example.com/rideo',
};

const SEGMENT = /^[A-Za-z0-9._~-]+$/;

/**
 * Whether the first segment of `path` (`/a/b`) is one of the studio's own top-level paths
 * (docs/design/subpath.md#the-base-path): never the configured base path's, but a stripping proxy's X-Forwarded-Prefix
 * may start with one.
 */
export function startsWithOwnPath(path: string): boolean {
  const first = path.split('/', 2)[1] ?? '';
  return RESERVED_PREFIXES.includes(`/${first}`) || BUILD_TOP_LEVEL.includes(first);
}

/**
 * Why `raw` cannot be a base path, or null when it can ('' and '/' are the root). Trailing slashes are dropped first;
 * a value longer than MAX_BASE_PATH_LENGTH is refused before anything else reads it, and the rest takes time linear in
 * its length.
 */
export function basePathProblem(raw: string): BasePathProblem | null {
  if (raw.length > MAX_BASE_PATH_LENGTH) return 'too_long';
  const value = withoutTrailingSlashes(raw.trim());
  if (value === '') return null;
  if (value.charCodeAt(0) !== 0x2f) return 'not_a_path';
  const segments = value.slice(1).split('/');
  for (const segment of segments)
    if (segment === '.' || segment === '..' || !SEGMENT.test(segment)) return 'not_a_path';
  return startsWithOwnPath(value) ? 'reserved' : null;
}

/** A base path (docs/design/subpath.md#the-base-path): `/a/b`, no trailing slash; '' for the root; null for none. */
export function normalizeBasePath(raw: string | undefined | null): string | null {
  if (raw === undefined || raw === null || basePathProblem(raw) !== null) return null;
  return withoutTrailingSlashes(raw.trim());
}

/** Why the path of `RIDEO_PUBLIC_URL` is not the base path, and what serves the studio under it (`remedy`). */
export interface IgnoredPublicUrlPath {
  path: string;
  reason: string;
  remedy: string;
}

/**
 * The path of `RIDEO_PUBLIC_URL` as the base path, or why it is not one. Such a path is not refused: the studio serves
 * at the root, and under a path whose first segment is one of its own behind a stripping proxy that sends it in
 * `X-Forwarded-Prefix` (docs/design/subpath.md#the-base-path).
 */
export function publicUrlBasePath(publicUrl: string | undefined): {
  base: string;
  ignored: IgnoredPublicUrlPath | null;
} {
  if (!publicUrl) return { base: '', ignored: null };
  let path: string;
  try {
    path = new URL(publicUrl).pathname;
  } catch {
    const remedy = PUBLIC_PATH_REMEDIES.not_a_url('');
    return { base: '', ignored: { path: '', reason: 'RIDEO_PUBLIC_URL is not a URL', remedy } };
  }
  const problem = basePathProblem(path);
  if (problem === null) return { base: withoutTrailingSlashes(path), ignored: null };
  const remedy = PUBLIC_PATH_REMEDIES[problem](withoutTrailingSlashes(path));
  return { base: '', ignored: { path, reason: BASE_PATH_REASONS[problem], remedy } };
}

const basePath = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (v === undefined || v === '') return undefined;
    const problem = basePathProblem(v);
    if (problem !== null) {
      ctx.addIssue({ code: 'custom', message: BASE_PATH_REQUIREMENTS[problem] });
      return z.NEVER;
    }
    return withoutTrailingSlashes(v.trim());
  });

const theme = z
  .string()
  .optional()
  .transform((v, ctx): Theme | null => {
    try {
      return parseThemeJson(v);
    } catch (err) {
      ctx.addIssue({
        code: 'custom',
        message:
          err instanceof z.ZodError
            ? `invalid theme: ${err.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`
            : (err as Error).message,
      });
      return z.NEVER;
    }
  });

const prices = z
  .string()
  .optional()
  .transform((v, ctx): Prices => {
    try {
      return parsePrices(v);
    } catch (err) {
      ctx.addIssue({ code: 'custom', message: (err as Error).message });
      return z.NEVER;
    }
  });

export const EnvSchema = z
  .object({
    RIDEO_HOST: str('0.0.0.0'),
    RIDEO_PORT: num(8787),
    RIDEO_PUBLIC_URL: str(),
    /** Serving under a subpath (docs/design/subpath.md); default: the path of RIDEO_PUBLIC_URL. */
    RIDEO_BASE_PATH: basePath,
    /** Origins whose pages may use this server through the studio library (docs/design/embedding.md). */
    RIDEO_CORS_ORIGINS: str(''),
    /** The 3D-Editor's desk page the Director's desk section embeds (docs/design/director-desk.md#the-setting). */
    RIDEO_DESK_URL: str(),
    /** The same 3D-Editor's server, which stages and renders the previz (docs/design/previz.md#configuration). */
    RIDEO_DESK_API_URL: str(),
    RIDEO_DESK_API_TOKEN: str(),
    /** The studio theme (docs/design/embedding.md#themes), JSON. */
    RIDEO_THEME: theme,
    RIDEO_API_TOKEN: str(),
    RIDEO_USER_ID: str('local'),
    RIDEO_USER_NAME: str('You'),
    // Accounts (docs/design/accounts.md)
    RIDEO_OIDC_ISSUER: str(),
    RIDEO_OIDC_CLIENT_ID: str(),
    RIDEO_OIDC_CLIENT_SECRET: str(),
    RIDEO_OIDC_SCOPES: str('openid profile email'),
    RIDEO_OIDC_NAME: str('your identity provider'),
    RIDEO_ADMINS: str(''),
    RIDEO_OIDC_ALLOWED_DOMAINS: str(''),
    RIDEO_SESSION_DAYS: num(14),
    RIDEO_DATA_DIR: str('./data'),
    RIDEO_CACHE_MAX_BYTES: num(5 * 1024 ** 3),
    RIDEO_WEB_DIST: str(),
    RIDEO_LOG_LEVEL: str('info'),
    /** Where projects live (docs/design/browser-storage.md); `auto` is resolved at start (docs/design/settings.md). */
    RIDEO_STORAGE: z.enum(['auto', 'browser', 'webdav', 'embedded']).optional().default('auto'),
    RIDEO_WEBDAV_URL: str(),
    RIDEO_WEBDAV_USERNAME: str(),
    RIDEO_WEBDAV_PASSWORD: str(),
    RIDEO_WEBDAV_ROOT: str('/rideo'),
    RIDEO_EMBEDDED_DAV: z.enum(['auto', 'true', 'false']).optional().default('auto'),
    RIDEO_DAV_USERNAME: str(),
    RIDEO_DAV_PASSWORD: str(),
    RIDEO_WEBDAV_SYNC_INTERVAL_SEC: num(15),
    RIDEO_COALESCE_WINDOW_SEC: num(30),
    /** No default: without a gateway the studio runs without AI (docs/design/settings.md#without-mm-gateway). */
    MM_GATEWAY_URL: str(),
    MM_GATEWAY_API_KEY: str(),
    /** The gateway's management token: registers the API keys below as proxies (docs/design/settings.md). */
    MM_GATEWAY_ADMIN_KEY: str(),
    MM_GATEWAY_ROUTING_PROFILE: str(),
    RIDEO_IMAGE_MODEL: str('auto'),
    RIDEO_VIDEO_MODEL: str('auto'),
    RIDEO_MUSIC_MODEL: str('auto'),
    RIDEO_GATEWAY_POLL_MS: num(2000),
    RIDEO_GATEWAY_TIMEOUT_IMAGE_SEC: num(300),
    // a whole scene in one request takes HappyWan 20 minutes with four at once (docs/design/multi-shot.md#reference-mode)
    RIDEO_GATEWAY_TIMEOUT_VIDEO_SEC: num(3600),
    RIDEO_GATEWAY_TIMEOUT_MUSIC_SEC: num(600),
    // a line of dialogue, and making a voice (docs/design/ai-gateway.md#speech-and-voices)
    RIDEO_GATEWAY_TIMEOUT_AUDIO_SEC: num(600),
    // a stored video to a model as a public link, or inline (docs/design/public-links.md#videos-to-models)
    RIDEO_MODEL_VIDEO_LINKS: ModelVideoLinksSchema.optional().default('auto'),
    // AI endpoints through the gateway proxy (docs/design/settings.md#provider-endpoints-and-api-keys): the base URL
    // (or domain) and key of each; defaults and fallbacks are in SETTING_ENDPOINTS.
    RIDEO_LLM_PROVIDER: z.enum(['openai', 'gemini', 'anthropic']).optional().default('openai'),
    RIDEO_LLM_PROXY_DOMAIN: str(),
    RIDEO_LLM_API_KEY: str(),
    RIDEO_LLM_MODEL: str(),
    RIDEO_LLM_TIMEOUT_SEC: num(600),
    RIDEO_LLM_MAX_OUTPUT_TOKENS: num(32_000),
    RIDEO_CHECK_REASONING: z.enum(['off', 'model']).optional().default('off'),
    RIDEO_LLM_PAUSE_SEC: num(30),
    RIDEO_VISION_PROVIDER: z.enum(['openai', 'gemini', 'anthropic']).optional(),
    RIDEO_VISION_PROXY_DOMAIN: str(),
    RIDEO_VISION_API_KEY: str(),
    RIDEO_VISION_MODEL: str(),
    RIDEO_OMNI_PROVIDER: z.enum(['openai', 'gemini', 'off']).optional(),
    RIDEO_OMNI_PROXY_DOMAIN: str(),
    RIDEO_OMNI_API_KEY: str(),
    RIDEO_OMNI_MODEL: str(),
    /** The model that directs the 3D-Editor (docs/design/previz.md#the-blocking); the text model when unset. */
    RIDEO_DESK_LLM_PROVIDER: z.enum(['openai', 'gemini', 'anthropic']).optional(),
    RIDEO_DESK_LLM_PROXY_DOMAIN: str(),
    RIDEO_DESK_LLM_API_KEY: str(),
    RIDEO_DESK_LLM_MODEL: str(),
    // Fallbacks on another provider while an endpoint is paused or overloaded (docs/design/ai-gateway.md#outages)
    RIDEO_LLM_FALLBACK_PROVIDER: z.enum(['openai', 'gemini', 'anthropic']).optional(),
    RIDEO_LLM_FALLBACK_PROXY_DOMAIN: str(),
    RIDEO_LLM_FALLBACK_API_KEY: str(),
    RIDEO_LLM_FALLBACK_MODEL: str(),
    RIDEO_VISION_FALLBACK_PROVIDER: z.enum(['openai', 'gemini', 'anthropic']).optional(),
    RIDEO_VISION_FALLBACK_PROXY_DOMAIN: str(),
    RIDEO_VISION_FALLBACK_API_KEY: str(),
    RIDEO_VISION_FALLBACK_MODEL: str(),
    RIDEO_OMNI_FALLBACK_PROVIDER: z.enum(['openai', 'gemini', 'off']).optional(),
    RIDEO_OMNI_FALLBACK_PROXY_DOMAIN: str(),
    RIDEO_OMNI_FALLBACK_API_KEY: str(),
    RIDEO_OMNI_FALLBACK_MODEL: str(),
    RIDEO_STT_PROXY_DOMAIN: str(),
    RIDEO_STT_API_KEY: str(),
    RIDEO_STT_MODEL: str(),
    /** Web Push (docs/design/pwa.md#notifications-on-the-phone-web-push): VAPID keys, made once when unset. */
    RIDEO_VAPID_PUBLIC_KEY: str(),
    RIDEO_VAPID_PRIVATE_KEY: str(),
    RIDEO_VAPID_SUBJECT: str('mailto:rideo@localhost'),
    /** Plain-HTTP push endpoints (tests only; push services are HTTPS). */
    RIDEO_PUSH_ALLOW_HTTP: z.enum(['true', 'false']).optional().default('false'),
    /** Cross-origin isolation of the studio (docs/design/engine-performance.md): threads for ffmpeg.wasm. */
    RIDEO_CROSS_ORIGIN_ISOLATION: z
      .enum(['require-corp', 'credentialless', 'off'])
      .optional()
      .default('require-corp'),
    /** Semantic search by meaning (docs/design/search.md#the-index); words without it. */
    RIDEO_EMBEDDINGS_PROXY_DOMAIN: str(),
    RIDEO_EMBEDDINGS_API_KEY: str(),
    RIDEO_EMBEDDINGS_MODEL: str(),
    /** Dialogue voices (docs/design/settings.md#gateway-models): `off`, `auto` or a speech model of the gateway. */
    RIDEO_TTS_MODEL: str(),
    RIDEO_TTS_PREVIEWS: z
      .string()
      .optional()
      .transform((v) => (v === undefined || v === '' ? 3 : Number(v)))
      .pipe(z.number('a number from 1 to 4').int('a whole number').min(1, 'at least 1').max(4, 'at most 4')),
    RIDEO_SFX_PROVIDER: z.enum(['elevenlabs', 'off']).optional().default('off'),
    RIDEO_SFX_PROXY_DOMAIN: str(),
    RIDEO_SFX_API_KEY: str(),
    RIDEO_SFX_MODEL: str(),
    /** The sound library (docs/design/freesound.md): unset, Freesound while a key is set here. */
    RIDEO_SOUND_LIBRARY_PROVIDER: z.enum(['freesound', 'off']).optional(),
    RIDEO_SOUND_LIBRARY_PROXY_DOMAIN: str(),
    RIDEO_SOUND_LIBRARY_API_KEY: str(),
    RIDEO_LIPSYNC_MODEL: str('auto'),
    RIDEO_EDIT_MODEL: str('auto'),
    /** Performance takes (docs/design/performance.md): `auto`, a model id or `off`. */
    RIDEO_PERFORMANCE_MODEL: str('auto'),
    RIDEO_ENHANCE_MODEL: str('auto'),
    RIDEO_CONSISTENCY_JUDGE: z.enum(['vision-llm', 'off']).optional().default('vision-llm'),
    RIDEO_CONSISTENCY_THRESHOLD: num(0.75),
    RIDEO_CONSISTENCY_MAX_ATTEMPTS: num(3),
    RIDEO_LANES: str(''),
    /** Model prices for cost estimates (docs/design/observability.md#usage-ledger), JSON. */
    RIDEO_PRICES: prices,
    /** Telemetry from the studio (docs/design/observability.md#telemetry-from-the-studio). */
    RIDEO_TELEMETRY: z.enum(['on', 'off']).optional().default('on'),
    RIDEO_WATERMARK_KEY: str(),
    RIDEO_WATERMARK_KEYS_OLD: str(''),
    RIDEO_WATERMARK_STRENGTH: num(16),
    RIDEO_BRAND_NAME: str('Rideo'),
    RIDEO_BRAND_OWNER: str(''),
    RIDEO_BRAND_URL: str(''),
    RIDEO_C2PA: z.enum(['on', 'off']).optional().default('on'),
    RIDEO_C2PA_CERT: str(),
    RIDEO_C2PA_KEY: str(),
    RIDEO_C2PA_TSA_URL: str(),
    RIDEO_C2PA_TRUST_ANCHORS: str(),
    RIDEO_PUBLIC_DETECT_MAX_BYTES: num(512 * 1024 ** 2),
    RIDEO_FFMPEG_PATH: str('ffmpeg'),
    RIDEO_FFPROBE_PATH: str('ffprobe'),
    RIDEO_EDITOR_LEASE_SEC: num(60),
    RIDEO_EDITOR_FILE_MAX_BYTES: num(4 * 1024 ** 3),
    RIDEO_JOB_RECOVERY: bool(true),
    NODE_ENV: str('development'),
  })
  // Rules across settings, reported on the setting to fix (docs/design/settings.md#surfaces).
  .superRefine((e, ctx) => {
    if (e.RIDEO_OIDC_ISSUER && !e.RIDEO_OIDC_CLIENT_ID)
      ctx.addIssue({
        code: 'custom',
        path: ['RIDEO_OIDC_CLIENT_ID'],
        message: 'RIDEO_OIDC_CLIENT_ID is required with RIDEO_OIDC_ISSUER',
      });
    if (e.RIDEO_STORAGE === 'webdav' && !e.RIDEO_WEBDAV_URL)
      ctx.addIssue({
        code: 'custom',
        path: ['RIDEO_WEBDAV_URL'],
        message: 'set the WebDAV URL, or store projects in the browser or the built-in server',
      });
    for (const key of [
      'RIDEO_WEBDAV_URL',
      'MM_GATEWAY_URL',
      'RIDEO_OIDC_ISSUER',
      'RIDEO_C2PA_TSA_URL',
      'RIDEO_DESK_API_URL',
    ] as const) {
      const v = e[key];
      if (v && !/^https?:\/\/[^\s/]+/i.test(v))
        ctx.addIssue({ code: 'custom', path: [key], message: 'an http:// or https:// URL' });
    }
    if (e.RIDEO_DESK_URL) {
      // with accounts on, a desk on the studio's own host (any port) would get the session cookie
      // (docs/design/director-desk.md#topology-and-headers); the public URL defaults to localhost
      const problem =
        deskUrlProblem(e.RIDEO_DESK_URL) ??
        (e.RIDEO_OIDC_ISSUER
          ? deskHostProblem(e.RIDEO_DESK_URL, e.RIDEO_PUBLIC_URL ?? 'http://localhost')
          : null);
      if (problem) ctx.addIssue({ code: 'custom', path: ['RIDEO_DESK_URL'], message: problem });
    }
    // API base URLs, and one origin per domain among the endpoints whose keys the studio registers
    const values = e as unknown as Record<string, string | undefined>;
    let parsed = true;
    for (const ep of SETTING_ENDPOINTS) {
      const problem = apiBaseProblem(values[ep.url]);
      if (problem) {
        parsed = false;
        ctx.addIssue({ code: 'custom', path: [ep.url], message: problem });
      }
    }
    if (!parsed) return;
    const { conflicts } = desiredProxies(resolveEndpoints(values, { gateway: true }), (key) => key);
    for (const c of conflicts)
      ctx.addIssue({ code: 'custom', path: [settingEndpoint(c.id).url], message: c.message });
  });

export type Env = z.infer<typeof EnvSchema>;

/** Where projects live: `auto` until the server resolves it at start (resolveStorageMode). */
export type StorageModeSetting = 'auto' | 'browser' | 'webdav' | 'embedded';

/**
 * An API behind the gateway proxy: `domain` is the proxy (`/proxy/{domain}/…`), `prefix` the path standing for the
 * API version of the adapters' paths (docs/design/settings.md#api-base-url).
 */
export interface ProxyApi {
  domain: string;
  prefix?: string | null;
}

export interface LlmEndpoint extends ProxyApi {
  provider: 'openai' | 'gemini' | 'anthropic';
  model: string;
}

/** Whether two endpoints are one model of one API. */
export function sameModel(a: LlmEndpoint, b: LlmEndpoint): boolean {
  const same = (k: 'provider' | 'domain' | 'prefix' | 'model') => (a[k] ?? null) === (b[k] ?? null);
  return same('provider') && same('domain') && same('prefix') && same('model');
}

/** Dialogue voices: mm-gateway's speech API (docs/design/dialogue.md#the-speech-model). */
export interface SpeechConfig {
  /** `auto` (the gateway chooses) or a speech model of the gateway. */
  model: string;
  /** Voices a design offers to choose from. */
  previews: number;
}

/** Sound effects through the gateway proxy (docs/design/post-audio.md#effects-from-action-lines). */
export interface SfxEndpoint extends ProxyApi {
  provider: 'elevenlabs';
  model: string;
}

/** An endpoint as a proxy API with its provider and model. */
function api<P extends string>(ep: ResolvedEndpoint): ProxyApi & { provider: P; model: string } {
  return { provider: ep.provider as P, domain: ep.base.domain, prefix: ep.base.prefix, model: ep.model };
}

export interface Config {
  host: string;
  port: number;
  /** The studio's external URL, with the base path (links in MCP results, share links, OIDC). */
  publicUrl: string;
  /** Serving under a subpath (docs/design/subpath.md): '' or `/a/b`. */
  basePath: string;
  /**
   * Why the path of `RIDEO_PUBLIC_URL` is not the base path and what serves the studio under it
   * (docs/design/subpath.md#the-base-path), for the warning logged at start; null when it is, when it is the root, or
   * when `RIDEO_BASE_PATH` gives the base path.
   */
  publicUrlPathIgnored: IgnoredPublicUrlPath | null;
  /** Origins that may call the API from their pages (docs/design/embedding.md); `*` for any. */
  cors: { origins: string[] };
  /** The 3D-Editor's desk page (docs/design/director-desk.md#the-setting); null: no desk. */
  desk: { url: string } | null;
  /** The 3D-Editor's server that stages and renders the previz (docs/design/previz.md#configuration); null: none. */
  deskApi: { url: string; token: string | null } | null;
  /** The studio theme (docs/design/embedding.md#themes). */
  theme: Theme | null;
  /** Where projects live (docs/design/browser-storage.md). */
  storage: { mode: StorageModeSetting };
  apiToken?: string;
  user: { id: string; name: string };
  /** Accounts (docs/design/accounts.md): OIDC sign-in when `oidc` is set. */
  auth: {
    oidc?: { issuer: string; clientId: string; clientSecret?: string; scopes: string; name: string };
    /** Emails that are administrators. */
    admins: string[];
    /** Email domains that may join (empty: anyone the provider signs in). */
    allowedDomains: string[];
    sessionDays: number;
  };
  dataDir: string;
  cacheMaxBytes: number;
  webDist?: string;
  /** Web Push to people's devices (docs/design/pwa.md). */
  push: { vapid: { publicKey?: string; privateKey?: string; subject: string }; allowHttp: boolean };
  /** COEP of the studio's files (docs/design/engine-performance.md); `off` sends no isolation headers. */
  crossOriginIsolation: 'require-corp' | 'credentialless' | 'off';
  logLevel: string;
  production: boolean;
  webdav: {
    url?: string;
    username?: string;
    password?: string;
    root: string;
    /** Mount the built-in WebDAV server at /dav (set once the storage mode is resolved). */
    embedded: boolean;
    /** RIDEO_EMBEDDED_DAV as given. */
    embeddedSetting: 'auto' | 'true' | 'false';
    davUsername?: string;
    davPassword?: string;
    syncIntervalSec: number;
  };
  coalesceWindowSec: number;
  gateway: {
    /** Unset: no gateway, no AI (docs/design/settings.md#without-mm-gateway). */
    url?: string;
    configured: boolean;
    apiKey?: string;
    /** The management token that registers the API keys set in Settings (docs/design/settings.md). */
    adminKey?: string;
    routingProfile?: string;
    models: {
      image: string;
      video: string;
      music: string;
      lipSync: string;
      edit: string;
      enhance: string;
      performance: string;
    };
    pollMs: number;
    /** Per kind of task; `audio` is speech, `voice` designing or cloning one. */
    timeoutsSec: { image: number; video: number; music: number; audio: number; voice: number };
    /** How a job hands a stored video to a model (docs/design/public-links.md#videos-to-models). */
    videoLinks: ModelVideoLinks;
  };
  llm: LlmEndpoint;
  vision: LlmEndpoint;
  /**
   * How long a text or vision model call may go without receiving anything (`RIDEO_LLM_TIMEOUT_SEC`); a streamed
   * answer may take four times that in all (docs/design/ai-gateway.md#proxy-usage-llm-vision-stt-embeddings).
   */
  llmTimeoutMs: number;
  /**
   * The most a text or vision model call may write, its reasoning included (`RIDEO_LLM_MAX_OUTPUT_TOKENS`): a call
   * that may reason asks for its answer's limit plus room for its reasoning, up to this
   * (docs/design/ai-gateway.md#reasoning).
   */
  llmMaxOutputTokens: number;
  /** Whether checks and captions answer with the model's reasoning (`RIDEO_CHECK_REASONING`). */
  checkReasoning: 'off' | 'model';
  /** The first pause of a model endpoint that keeps failing; 0 never pauses (`RIDEO_LLM_PAUSE_SEC`). */
  llmPauseMs: number;
  stt?: ProxyApi & { model: string };
  /** Caption embeddings for semantic search; unset: search ranks by words. */
  embeddings?: ProxyApi & { model: string };
  /** Dialogue voices; unset while RIDEO_TTS_MODEL is empty or `off`. */
  tts?: SpeechConfig;
  /** Generated sound effects; unset when RIDEO_SFX_PROVIDER=off. */
  sfx?: SfxEndpoint;
  /** Recorded sounds from Freesound (docs/design/freesound.md); unset while the sound library is off. */
  soundLibrary?: ProxyApi & { provider: 'freesound' };
  /**
   * The audio-visual model: watches video with its sound for the sound check of takes and listening feedback
   * (docs/design/continuity.md#quality-checks-in-the-gate), and compares voices for the speaker check (rule V4);
   * unset until a model is named.
   */
  omni?: ProxyApi & { provider: 'openai' | 'gemini'; model: string };
  /**
   * The model that directs the 3D-Editor (docs/design/previz.md#the-blocking): the text model's endpoint unless one
   * is set for it. Unset without a gateway.
   */
  deskLlm?: LlmEndpoint;
  /** Each family's fallback on another provider (docs/design/ai-gateway.md#outages); unset unless configured. */
  fallbacks: {
    text?: LlmEndpoint;
    vision?: LlmEndpoint;
    omni?: ProxyApi & { provider: 'openai' | 'gemini'; model: string };
  };
  /** Every AI endpoint with its base and API key (docs/design/settings.md#provider-endpoints-and-api-keys). */
  endpoints: ResolvedEndpoints;
  consistency: { judge: 'vision-llm' | 'off'; threshold: number; maxAttempts: number };
  lanes: Record<string, number>;
  /** Model prices (`RIDEO_PRICES`) and whether the studio sends telemetry (docs/design/observability.md). */
  prices: Prices;
  telemetry: boolean;
  watermark: { key?: string; oldKeys: string[]; strength: number };
  brand: { name: string; owner: string; url: string };
  /** C2PA Content Credentials (docs/design/provenance.md#signing-credentials). */
  c2pa: { enabled: boolean; cert?: string; key?: string; tsaUrl?: string; trustAnchors?: string };
  /** Largest upload the public detection endpoint accepts. */
  publicDetectMaxBytes: number;
  ffmpegPath: string;
  ffprobePath: string;
  /** Editor jobs (docs/design/editor.md#editor-jobs). */
  editor: { leaseSec: number; fileMaxBytes: number };
  jobRecovery: boolean;
  /** What the config was built from, to rebuild it when settings change (docs/design/settings.md). */
  source: {
    env: Readonly<Record<string, string | undefined>>;
    settings: Readonly<Record<string, string>>;
    overrides: Partial<Config>;
  };
}

export const DEFAULT_LANES: Record<string, number> = {
  control: 16,
  llm: 2,
  image: 2,
  video: 2,
  music: 1,
  media: 1,
  /** Previz staging on the 3D-Editor, which renders one export at a time (docs/design/previz.md). */
  desk: 1,
};

export function parseLanes(spec: string | undefined): Record<string, number> {
  const lanes = { ...DEFAULT_LANES };
  for (const part of (spec ?? '').split(',')) {
    const [k, v] = part.split('=').map((s) => s.trim());
    if (k && v && Number(v) > 0) lanes[k] = Math.floor(Number(v));
  }
  return lanes;
}

/** Environment variables that are set and not empty: they win over the settings file. */
export function nonEmptyEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v !== '') out[k] = v;
  return out;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<Config> = {},
  settings: Readonly<Record<string, string>> = {},
): Config {
  const e = EnvSchema.parse({ ...settings, ...nonEmptyEnv(env) });
  const port = e.RIDEO_PORT;
  const publicUrlBase = publicUrlBasePath(e.RIDEO_PUBLIC_URL);
  const base = e.RIDEO_BASE_PATH ?? publicUrlBase.base;
  const storageMode: StorageModeSetting =
    e.RIDEO_STORAGE !== 'auto'
      ? e.RIDEO_STORAGE
      : e.RIDEO_WEBDAV_URL
        ? 'webdav'
        : e.RIDEO_EMBEDDED_DAV === 'true'
          ? 'embedded'
          : 'auto';
  // Optional AI endpoints exist only with a gateway to reach them (docs/design/settings.md#without-mm-gateway).
  const endpoints = resolveEndpoints(e as unknown as Record<string, string | undefined>, {
    gateway: !!e.MM_GATEWAY_URL,
  });
  const speechModel = e.MM_GATEWAY_URL ? gatewayModelOf(e.RIDEO_TTS_MODEL) : null;
  const cfg: Config = {
    host: e.RIDEO_HOST!,
    port,
    publicUrl: withoutTrailingSlashes(e.RIDEO_PUBLIC_URL ?? `http://localhost:${port}${base}`),
    basePath: base,
    // the path of RIDEO_PUBLIC_URL matters only when it is the base path's source
    publicUrlPathIgnored: e.RIDEO_BASE_PATH === undefined ? publicUrlBase.ignored : null,
    cors: {
      origins: (e.RIDEO_CORS_ORIGINS ?? '')
        .split(',')
        .map((o) => withoutTrailingSlashes(o.trim()))
        .filter(Boolean),
    },
    desk: e.RIDEO_DESK_URL?.trim() ? { url: e.RIDEO_DESK_URL.trim() } : null,
    deskApi: e.RIDEO_DESK_API_URL?.trim()
      ? {
          url: withoutTrailingSlashes(e.RIDEO_DESK_API_URL.trim()),
          token: e.RIDEO_DESK_API_TOKEN?.trim() || null,
        }
      : null,
    theme: e.RIDEO_THEME ? ThemeSchema.parse(e.RIDEO_THEME) : null,
    storage: { mode: storageMode },
    apiToken: e.RIDEO_API_TOKEN,
    user: { id: e.RIDEO_USER_ID!, name: e.RIDEO_USER_NAME! },
    auth: {
      oidc: e.RIDEO_OIDC_ISSUER
        ? {
            issuer: e.RIDEO_OIDC_ISSUER,
            clientId: e.RIDEO_OIDC_CLIENT_ID!,
            clientSecret: e.RIDEO_OIDC_CLIENT_SECRET,
            scopes: e.RIDEO_OIDC_SCOPES!,
            name: e.RIDEO_OIDC_NAME!,
          }
        : undefined,
      admins: list(e.RIDEO_ADMINS),
      allowedDomains: list(e.RIDEO_OIDC_ALLOWED_DOMAINS),
      sessionDays: e.RIDEO_SESSION_DAYS,
    },
    dataDir: e.RIDEO_DATA_DIR!,
    cacheMaxBytes: e.RIDEO_CACHE_MAX_BYTES,
    webDist: e.RIDEO_WEB_DIST,
    crossOriginIsolation: e.RIDEO_CROSS_ORIGIN_ISOLATION,
    push: {
      vapid: {
        publicKey: e.RIDEO_VAPID_PUBLIC_KEY,
        privateKey: e.RIDEO_VAPID_PRIVATE_KEY,
        subject: e.RIDEO_VAPID_SUBJECT!,
      },
      allowHttp: e.RIDEO_PUSH_ALLOW_HTTP === 'true',
    },
    logLevel: e.RIDEO_LOG_LEVEL!,
    production: e.NODE_ENV === 'production',
    webdav: {
      url: e.RIDEO_WEBDAV_URL,
      username: e.RIDEO_WEBDAV_USERNAME,
      password: e.RIDEO_WEBDAV_PASSWORD,
      root: `/${withoutEdgeSlashes(e.RIDEO_WEBDAV_ROOT!)}`,
      embedded: mountsEmbeddedDav(storageMode, e.RIDEO_EMBEDDED_DAV),
      embeddedSetting: e.RIDEO_EMBEDDED_DAV,
      davUsername: e.RIDEO_DAV_USERNAME,
      davPassword: e.RIDEO_DAV_PASSWORD,
      syncIntervalSec: e.RIDEO_WEBDAV_SYNC_INTERVAL_SEC,
    },
    coalesceWindowSec: e.RIDEO_COALESCE_WINDOW_SEC,
    gateway: {
      url: e.MM_GATEWAY_URL === undefined ? undefined : withoutTrailingSlashes(e.MM_GATEWAY_URL),
      configured: !!e.MM_GATEWAY_URL,
      apiKey: e.MM_GATEWAY_API_KEY,
      adminKey: e.MM_GATEWAY_ADMIN_KEY,
      routingProfile: e.MM_GATEWAY_ROUTING_PROFILE,
      models: {
        image: e.RIDEO_IMAGE_MODEL!,
        video: e.RIDEO_VIDEO_MODEL!,
        music: e.RIDEO_MUSIC_MODEL!,
        lipSync: e.RIDEO_LIPSYNC_MODEL!,
        edit: e.RIDEO_EDIT_MODEL!,
        enhance: e.RIDEO_ENHANCE_MODEL!,
        performance: e.RIDEO_PERFORMANCE_MODEL!,
      },
      pollMs: e.RIDEO_GATEWAY_POLL_MS,
      timeoutsSec: {
        image: e.RIDEO_GATEWAY_TIMEOUT_IMAGE_SEC,
        video: e.RIDEO_GATEWAY_TIMEOUT_VIDEO_SEC,
        music: e.RIDEO_GATEWAY_TIMEOUT_MUSIC_SEC,
        audio: e.RIDEO_GATEWAY_TIMEOUT_AUDIO_SEC,
        voice: e.RIDEO_GATEWAY_TIMEOUT_AUDIO_SEC,
      },
      videoLinks: e.RIDEO_MODEL_VIDEO_LINKS,
    },
    llm: api(endpoints.llm!),
    vision: api(endpoints.vision!),
    llmTimeoutMs: Math.max(10, e.RIDEO_LLM_TIMEOUT_SEC) * 1000,
    llmMaxOutputTokens: Math.max(1_000, Math.round(e.RIDEO_LLM_MAX_OUTPUT_TOKENS)),
    checkReasoning: e.RIDEO_CHECK_REASONING,
    llmPauseMs: Math.max(0, e.RIDEO_LLM_PAUSE_SEC) * 1000,
    stt: endpoints.stt ? api(endpoints.stt) : undefined,
    embeddings: endpoints.embeddings ? api(endpoints.embeddings) : undefined,
    tts: speechModel ? { model: speechModel, previews: e.RIDEO_TTS_PREVIEWS } : undefined,
    sfx: endpoints.sfx ? api(endpoints.sfx) : undefined,
    soundLibrary: endpoints.soundLibrary
      ? {
          provider: 'freesound',
          domain: endpoints.soundLibrary.base.domain,
          prefix: endpoints.soundLibrary.base.prefix,
        }
      : undefined,
    omni: endpoints.omni ? api(endpoints.omni) : undefined,
    deskLlm: endpoints.desk ? api(endpoints.desk) : undefined,
    fallbacks: {
      ...(endpoints.llmFallback ? { text: api(endpoints.llmFallback) } : {}),
      ...(endpoints.visionFallback ? { vision: api(endpoints.visionFallback) } : {}),
      ...(endpoints.omniFallback ? { omni: api(endpoints.omniFallback) } : {}),
    },
    endpoints,
    consistency: {
      judge: e.RIDEO_CONSISTENCY_JUDGE,
      threshold: e.RIDEO_CONSISTENCY_THRESHOLD,
      maxAttempts: Math.max(1, Math.floor(e.RIDEO_CONSISTENCY_MAX_ATTEMPTS)),
    },
    lanes: parseLanes(e.RIDEO_LANES),
    prices: e.RIDEO_PRICES,
    telemetry: e.RIDEO_TELEMETRY === 'on',
    watermark: {
      key: e.RIDEO_WATERMARK_KEY,
      oldKeys: (e.RIDEO_WATERMARK_KEYS_OLD ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      strength: e.RIDEO_WATERMARK_STRENGTH,
    },
    brand: { name: e.RIDEO_BRAND_NAME!, owner: e.RIDEO_BRAND_OWNER ?? '', url: e.RIDEO_BRAND_URL ?? '' },
    c2pa: {
      enabled: e.RIDEO_C2PA === 'on',
      cert: e.RIDEO_C2PA_CERT,
      key: e.RIDEO_C2PA_KEY,
      tsaUrl: e.RIDEO_C2PA_TSA_URL,
      trustAnchors: e.RIDEO_C2PA_TRUST_ANCHORS,
    },
    publicDetectMaxBytes: e.RIDEO_PUBLIC_DETECT_MAX_BYTES,
    ffmpegPath: e.RIDEO_FFMPEG_PATH!,
    ffprobePath: e.RIDEO_FFPROBE_PATH!,
    editor: { leaseSec: e.RIDEO_EDITOR_LEASE_SEC, fileMaxBytes: e.RIDEO_EDITOR_FILE_MAX_BYTES },
    jobRecovery: e.RIDEO_JOB_RECOVERY,
    source: { env, settings, overrides },
  };
  return { ...cfg, ...overrides };
}

/** Whether the built-in WebDAV server is mounted at /dav: embedded storage needs it; RIDEO_EMBEDDED_DAV=true adds it. */
function mountsEmbeddedDav(mode: StorageModeSetting, setting: 'auto' | 'true' | 'false'): boolean {
  return mode === 'embedded' || setting === 'true';
}

/**
 * Resolves `RIDEO_STORAGE=auto` (docs/design/settings.md#storage-mode-on-first-start): an installation whose built-in
 * store already holds projects keeps using it; a fresh one stores projects in the browser.
 */
export function resolveStorageMode(config: Config, embeddedHasProjects: boolean): Config {
  if (config.storage.mode !== 'auto') return config;
  const mode = embeddedHasProjects ? 'embedded' : 'browser';
  return {
    ...config,
    storage: { mode },
    webdav: { ...config.webdav, embedded: mountsEmbeddedDav(mode, config.webdav.embeddedSetting) },
  };
}
