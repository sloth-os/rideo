import { z } from 'zod';
import { withoutEdgeSlashes } from '../util/slashes';

/**
 * The AI endpoints reached through the mm-gateway proxy and the provider APIs they speak
 * (docs/design/settings.md#provider-endpoints-and-api-keys): declared once, as data. The Settings page draws one card
 * per endpoint from this table; the server derives the endpoints, their API keys and the gateway proxies the studio
 * registers from it. Beside it, two smaller tables declare the other cards: models of the gateway's own API
 * (`SETTING_GATEWAY_MODELS`) and uses that run on another card's model (`SETTING_SHARED_MODELS`).
 */

export interface ProviderApi {
  label: string;
  /** The API's domain when no base URL is given. */
  domain: string;
  /** The API version segment the adapters' paths start with. */
  version: string;
  /** The header the API reads its key from, and what precedes the key in it. */
  header: string;
  scheme: string;
}

export const PROVIDER_APIS = {
  openai: {
    label: 'OpenAI or compatible',
    domain: 'api.openai.com',
    version: 'v1',
    header: 'authorization',
    scheme: 'Bearer ',
  },
  gemini: {
    label: 'Google Gemini',
    domain: 'generativelanguage.googleapis.com',
    version: 'v1beta',
    header: 'x-goog-api-key',
    scheme: '',
  },
  anthropic: {
    label: 'Anthropic',
    domain: 'api.anthropic.com',
    version: 'v1',
    header: 'x-api-key',
    scheme: '',
  },
  elevenlabs: {
    label: 'ElevenLabs',
    domain: 'api.elevenlabs.io',
    version: 'v1',
    header: 'xi-api-key',
    scheme: '',
  },
  /** Freesound's APIv2, token authentication (docs/design/freesound.md#the-api-through-mm-gateway). */
  freesound: {
    label: 'Freesound',
    domain: 'freesound.org',
    version: 'apiv2',
    header: 'authorization',
    scheme: 'Token ',
  },
} as const satisfies Record<string, ProviderApi>;
export type ProviderApiId = keyof typeof PROVIDER_APIS;

/** The header carrying a key for a provider's API (an account of a gateway proxy). */
export function credentialHeaders(provider: ProviderApiId, key: string): Record<string, string> {
  const api = PROVIDER_APIS[provider];
  return { [api.header]: `${api.scheme}${key}` };
}

export const SETTING_ENDPOINT_IDS = [
  'llm',
  'vision',
  'omni',
  // The model that directs the 3D-Editor (docs/design/previz.md#the-blocking)
  'desk',
  'stt',
  'embeddings',
  'sfx',
  // Recorded sounds (docs/design/freesound.md)
  'soundLibrary',
  // Fallbacks for an endpoint that is paused or overloaded (docs/design/ai-gateway.md#outages)
  'llmFallback',
  'visionFallback',
  'omniFallback',
] as const;
export type SettingEndpointId = (typeof SETTING_ENDPOINT_IDS)[number];
export const SettingEndpointIdSchema = z.enum(SETTING_ENDPOINT_IDS);

export interface SettingEndpoint {
  id: SettingEndpointId;
  group: 'ai' | 'audio';
  label: string;
  /** How other cards name it (“the text fallback’s key”); the label in lower case when unset. */
  short?: string;
  /** What the studio uses it for. */
  help: string;
  /** The provider select; endpoints without one speak `fixedProvider`'s API. */
  provider?: string;
  fixedProvider?: ProviderApiId;
  /**
   * The provider when the select is empty: OpenAI's API, the parent endpoint's (`inherits`), or `keyProvider` while a
   * key is set here (`key`: an endpoint that is off until someone gives it a key).
   */
  providerFrom?: 'openai' | 'parent' | 'key';
  keyProvider?: ProviderApiId;
  /** The API base URL (or just its domain), its key and the model (none: an API without models). */
  url: string;
  key: string;
  model?: string;
  /** Provider, base URL and model left empty come from this endpoint (when the provider matches). */
  inherits?: SettingEndpointId;
  /** Off while the base URL is empty (optional endpoints). */
  needsUrl?: boolean;
  /** Off while the model is empty: no provider has a default, and the parent's model may not take its input. */
  needsModel?: boolean;
  /** What a call looks like, per provider (the card shows it). */
  paths: Partial<Record<ProviderApiId, string>>;
  /** The model when none is set, per provider. */
  models: Partial<Record<ProviderApiId, string>>;
}

const CHAT_PATHS = {
  openai: 'v1/chat/completions',
  gemini: 'v1beta/models/{model}:generateContent',
  anthropic: 'v1/messages',
} as const;

export const SETTING_ENDPOINTS: readonly SettingEndpoint[] = [
  {
    id: 'llm',
    group: 'ai',
    label: 'Text model',
    help: 'Writes screenplays, plans shots and scores, translates dialogue.',
    provider: 'RIDEO_LLM_PROVIDER',
    providerFrom: 'openai',
    url: 'RIDEO_LLM_PROXY_DOMAIN',
    key: 'RIDEO_LLM_API_KEY',
    model: 'RIDEO_LLM_MODEL',
    paths: CHAT_PATHS,
    models: { openai: 'gpt-4.1-mini', gemini: 'gpt-4.1-mini', anthropic: 'gpt-4.1-mini' },
  },
  {
    id: 'vision',
    group: 'ai',
    label: 'Vision',
    help: 'Reads attachments and footage, judges every take’s consistency, captions frames for search.',
    provider: 'RIDEO_VISION_PROVIDER',
    providerFrom: 'parent',
    url: 'RIDEO_VISION_PROXY_DOMAIN',
    key: 'RIDEO_VISION_API_KEY',
    model: 'RIDEO_VISION_MODEL',
    inherits: 'llm',
    paths: CHAT_PATHS,
    models: {},
  },
  {
    id: 'omni',
    group: 'ai',
    label: 'Audio-visual model',
    help: 'Watches video with its sound: checks that every take speaks its lines and in whose voice, and listens to the finished film for feedback.',
    provider: 'RIDEO_OMNI_PROVIDER',
    // Audio input: Anthropic models do not take it (no path)
    providerFrom: 'parent',
    url: 'RIDEO_OMNI_PROXY_DOMAIN',
    key: 'RIDEO_OMNI_API_KEY',
    model: 'RIDEO_OMNI_MODEL',
    inherits: 'vision',
    needsModel: true,
    paths: { openai: CHAT_PATHS.openai, gemini: CHAT_PATHS.gemini },
    models: {},
  },
  {
    id: 'desk',
    group: 'ai',
    label: '3D-Editor model',
    help: 'Directs the 3D-Editor for the Director’s desk: where everyone stands and how they move in each shot of a staged scene. A project can name another model of this endpoint.',
    provider: 'RIDEO_DESK_LLM_PROVIDER',
    providerFrom: 'parent',
    url: 'RIDEO_DESK_LLM_PROXY_DOMAIN',
    key: 'RIDEO_DESK_LLM_API_KEY',
    model: 'RIDEO_DESK_LLM_MODEL',
    inherits: 'llm',
    paths: CHAT_PATHS,
    models: {},
  },
  {
    id: 'stt',
    group: 'ai',
    label: 'Speech-to-text',
    help: 'Transcripts of footage, with the word timings transcript editing uses.',
    fixedProvider: 'openai',
    url: 'RIDEO_STT_PROXY_DOMAIN',
    key: 'RIDEO_STT_API_KEY',
    model: 'RIDEO_STT_MODEL',
    needsUrl: true,
    paths: { openai: 'v1/audio/transcriptions' },
    models: { openai: 'whisper-1' },
  },
  {
    id: 'embeddings',
    group: 'ai',
    label: 'Embeddings',
    help: 'Media search by meaning: captions of frames compared as embeddings.',
    fixedProvider: 'openai',
    url: 'RIDEO_EMBEDDINGS_PROXY_DOMAIN',
    key: 'RIDEO_EMBEDDINGS_API_KEY',
    model: 'RIDEO_EMBEDDINGS_MODEL',
    needsUrl: true,
    paths: { openai: 'v1/embeddings' },
    models: { openai: 'text-embedding-3-small' },
  },
  {
    id: 'sfx',
    group: 'audio',
    label: 'Sound effects',
    help: 'Effects generated from the action lines.',
    provider: 'RIDEO_SFX_PROVIDER',
    url: 'RIDEO_SFX_PROXY_DOMAIN',
    key: 'RIDEO_SFX_API_KEY',
    model: 'RIDEO_SFX_MODEL',
    paths: { elevenlabs: 'v1/sound-generation' },
    models: { elevenlabs: 'eleven_text_to_sound_v2' },
  },
  {
    id: 'soundLibrary',
    group: 'audio',
    label: 'Sound library',
    help: 'Recorded effects, ambiences and music from Freesound: agents and the Sounds view search, hear and place them, and the cut keeps their credits. Free Freesound keys are for non-commercial use.',
    provider: 'RIDEO_SOUND_LIBRARY_PROVIDER',
    providerFrom: 'key',
    keyProvider: 'freesound',
    url: 'RIDEO_SOUND_LIBRARY_PROXY_DOMAIN',
    key: 'RIDEO_SOUND_LIBRARY_API_KEY',
    paths: { freesound: 'apiv2/search/' },
    models: {},
  },
  {
    id: 'llmFallback',
    group: 'ai',
    label: 'Text model, fallback',
    short: 'text fallback',
    help: 'Takes the text model’s calls while it is paused or overloaded (another provider).',
    provider: 'RIDEO_LLM_FALLBACK_PROVIDER',
    providerFrom: 'openai',
    url: 'RIDEO_LLM_FALLBACK_PROXY_DOMAIN',
    key: 'RIDEO_LLM_FALLBACK_API_KEY',
    model: 'RIDEO_LLM_FALLBACK_MODEL',
    needsUrl: true,
    needsModel: true,
    paths: CHAT_PATHS,
    models: {},
  },
  {
    id: 'visionFallback',
    group: 'ai',
    label: 'Vision, fallback',
    short: 'vision fallback',
    help: 'Takes the judge’s and the other vision calls while vision is paused or overloaded.',
    provider: 'RIDEO_VISION_FALLBACK_PROVIDER',
    providerFrom: 'parent',
    url: 'RIDEO_VISION_FALLBACK_PROXY_DOMAIN',
    key: 'RIDEO_VISION_FALLBACK_API_KEY',
    model: 'RIDEO_VISION_FALLBACK_MODEL',
    inherits: 'llmFallback',
    paths: CHAT_PATHS,
    models: {},
  },
  {
    id: 'omniFallback',
    group: 'ai',
    label: 'Audio-visual model, fallback',
    short: 'audio-visual fallback',
    help: 'Takes the sound checks and the listening while the audio-visual model is paused or overloaded.',
    provider: 'RIDEO_OMNI_FALLBACK_PROVIDER',
    providerFrom: 'parent',
    url: 'RIDEO_OMNI_FALLBACK_PROXY_DOMAIN',
    key: 'RIDEO_OMNI_FALLBACK_API_KEY',
    model: 'RIDEO_OMNI_FALLBACK_MODEL',
    inherits: 'visionFallback',
    needsModel: true,
    paths: { openai: CHAT_PATHS.openai, gemini: CHAT_PATHS.gemini },
    models: {},
  },
];

export function settingEndpoint(id: SettingEndpointId): SettingEndpoint {
  return SETTING_ENDPOINTS.find((e) => e.id === id)!;
}

/** The endpoint a setting belongs to (its card on the Settings page). */
export function endpointOfSetting(env: string): SettingEndpoint | undefined {
  return SETTING_ENDPOINTS.find((e) => [e.provider, e.url, e.key, e.model].includes(env));
}

/** Models of mm-gateway's own API with a card of their own (docs/design/settings.md#gateway-models). */
export const SETTING_GATEWAY_MODEL_IDS = ['tts'] as const;
export type SettingGatewayModelId = (typeof SETTING_GATEWAY_MODEL_IDS)[number];
export const SettingGatewayModelIdSchema = z.enum(SETTING_GATEWAY_MODEL_IDS);

export interface SettingGatewayModel {
  id: SettingGatewayModelId;
  group: SettingEndpoint['group'];
  label: string;
  /** What the studio uses it for. */
  help: string;
  /** The modality its models are listed under (`/v1/models?modality=…`). */
  modality: 'audio';
  /** The model setting: empty or `off`, `auto`, or a model id. */
  model: string;
  /** The other settings of its card. */
  fields: readonly string[];
  /** The gateway's API its calls go to (the card shows it). */
  path: string;
}

export const SETTING_GATEWAY_MODELS: readonly SettingGatewayModel[] = [
  {
    id: 'tts',
    group: 'audio',
    label: 'Dialogue voices',
    help: 'Designed and cloned character voices speaking the dialogue.',
    modality: 'audio',
    model: 'RIDEO_TTS_MODEL',
    fields: ['RIDEO_TTS_PREVIEWS'],
    path: '/v1/audio',
  },
];

export function settingGatewayModel(id: SettingGatewayModelId): SettingGatewayModel {
  return SETTING_GATEWAY_MODELS.find((m) => m.id === id)!;
}

/** The gateway model a setting belongs to (its card on the Settings page). */
export function gatewayModelOfSetting(env: string): SettingGatewayModel | undefined {
  return SETTING_GATEWAY_MODELS.find((m) => m.model === env || m.fields.includes(env));
}

/** A use without a model of its own: it runs on another card's (docs/design/settings.md#the-settings-page). */
export interface SettingSharedModel {
  id: string;
  group: SettingEndpoint['group'];
  label: string;
  help: string;
  /** The endpoint whose model it runs on. */
  uses: SettingEndpointId;
}

export const SETTING_SHARED_MODELS: readonly SettingSharedModel[] = [
  {
    id: 'voiceJudge',
    group: 'audio',
    label: 'Speaker check',
    help: 'Compares who speaks in takes with native dialogue with each character’s voice sample.',
    uses: 'omni',
  },
];

/** The model a gateway-model setting asks for: null when it is off, else `auto` or the model's id. */
export function gatewayModelOf(value: string | null | undefined): string | null {
  const v = value?.trim();
  if (!v || v.toLowerCase() === 'off') return null;
  return v.toLowerCase() === 'auto' ? 'auto' : v;
}

/** Settings that are no longer read, with what took their place (docs/design/settings.md#the-settings-table). */
export const RETIRED_SETTINGS: readonly { env: string; now: string }[] = [
  ...['PROVIDER', 'PROXY_DOMAIN', 'API_KEY'].map((x) => ({
    env: `RIDEO_TTS_${x}`,
    now: 'RIDEO_TTS_MODEL: dialogue voices are speech models of mm-gateway, which holds the provider and its key',
  })),
  ...['PROVIDER', 'PROXY_DOMAIN', 'API_KEY', 'MODEL'].map((x) => ({
    env: `RIDEO_VOICE_JUDGE_${x}`,
    now: `RIDEO_OMNI_${x}: the speaker check runs on the audio-visual model`,
  })),
];

/** Whether an endpoint names a model (APIs like Freesound's have none). */
export function endpointHasModel(e: SettingEndpoint): e is SettingEndpoint & { model: string } {
  return !!e.model;
}

/** Where an API is: the gateway proxy's domain, the origin it is registered at, and the path standing for the version. */
export interface ApiBase {
  domain: string;
  origin: string;
  /** Replaces the version segment of the adapters' paths (`v1`, `api/v3`); null keeps the provider's. */
  prefix: string | null;
}

const BARE_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/i;

/**
 * An API base URL as the provider documents it (`https://api.openai.com/v1`) or just its domain (`api.openai.com`)
 * (docs/design/settings.md#api-base-url); null when it is neither.
 */
export function parseApiBase(raw: string): ApiBase | null {
  const value = raw.trim();
  if (!value) return null;
  if (BARE_HOST.test(value)) {
    const host = value.toLowerCase();
    return { domain: host.replace(/:\d+$/, ''), origin: `https://${host}`, prefix: null };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.search || url.hash || !url.hostname) return null;
  // The URL parser has resolved dot segments already; a loop trims the slashes (a regular expression would take time
  // quadratic in a run of them)
  const path = withoutEdgeSlashes(url.pathname);
  return { domain: url.hostname.toLowerCase(), origin: url.origin, prefix: path || null };
}

/** Why a base URL is refused, for the field (null when it parses or is empty). */
export function apiBaseProblem(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  return parseApiBase(raw)
    ? null
    : 'an API base URL like https://api.openai.com/v1 (no credentials, query or fragment), or just its domain';
}

/** An adapter's path through a base URL: the base URL's path replaces the version segment. */
export function withPrefix(path: string, prefix: string | null | undefined): string {
  const clean = path.replace(/^\/+/, '');
  if (!prefix) return clean;
  const rest = clean.includes('/') ? clean.slice(clean.indexOf('/') + 1) : '';
  return rest ? `${prefix}/${rest}` : prefix;
}

/** One endpoint as the studio uses it. */
export interface ResolvedEndpoint {
  id: SettingEndpointId;
  provider: ProviderApiId;
  base: ApiBase;
  /** The base URL calls go to: the origin and the version path. */
  url: string;
  model: string;
  apiKey?: string;
  /** The endpoint whose key it shares (same origin), when it has none of its own. */
  keyFrom?: SettingEndpointId;
}

export type ResolvedEndpoints = Record<SettingEndpointId, ResolvedEndpoint | null>;

type Values = Readonly<Record<string, string | undefined>>;
const isProvider = (v: string | undefined): v is ProviderApiId => !!v && v in PROVIDER_APIS;

/**
 * Every endpoint from the settings' effective values (the environment over the settings file; empty is unset): null
 * when it is off. Provider, base URL and model fall back along `inherits` when the provider matches, keys are shared
 * by endpoints with the same origin. Without a gateway every endpoint but the text and vision models is off.
 */
export function resolveEndpoints(values: Values, opts: { gateway: boolean }): ResolvedEndpoints {
  const v = (env: string | undefined) => (env && values[env]?.trim() ? values[env]!.trim() : undefined);
  const out = {} as ResolvedEndpoints;
  for (const e of SETTING_ENDPOINTS) {
    const parent = e.inherits ? out[e.inherits] : null;
    const chosen = v(e.provider);
    let provider: ProviderApiId | undefined;
    if (e.fixedProvider) provider = e.fixedProvider;
    else if (chosen === 'off') provider = undefined;
    else if (isProvider(chosen)) provider = chosen;
    else if (e.providerFrom === 'openai') provider = 'openai';
    // An endpoint that is off until it is given a key (the sound library)
    else if (e.providerFrom === 'key') provider = v(e.key) ? e.keyProvider : undefined;
    // The audio-visual models need audio input, which Anthropic models do not take (no path)
    else if (e.providerFrom === 'parent') provider = parent?.provider;
    if (!provider || !e.paths[provider] || (e.needsModel && !v(e.model))) {
      out[e.id] = null;
      continue;
    }
    const sameAsParent = !!parent && parent.provider === provider;
    const rawUrl = v(e.url);
    if (e.needsUrl && !rawUrl) {
      out[e.id] = null;
      continue;
    }
    const base =
      (rawUrl ? parseApiBase(rawUrl) : null) ??
      (sameAsParent ? parent.base : parseApiBase(PROVIDER_APIS[provider].domain)!);
    const model = e.model ? (v(e.model) ?? e.models[provider] ?? parent?.model ?? '') : '';
    // No model, no endpoint: a fallback with no model of its own and none to inherit is off (APIs without models aside)
    if (!model && e.model) {
      out[e.id] = null;
      continue;
    }
    out[e.id] = {
      id: e.id,
      provider,
      base,
      url: `${base.origin}/${base.prefix ?? PROVIDER_APIS[provider].version}`,
      model,
      apiKey: v(e.key),
    };
  }
  // Keys shared by origin: an endpoint without one uses the first endpoint's on the same origin that has one.
  const own = SETTING_ENDPOINT_IDS.map((id) => out[id]).filter((ep) => !!ep?.apiKey);
  for (const id of SETTING_ENDPOINT_IDS) {
    const ep = out[id];
    if (!ep || ep.apiKey) continue;
    const donor = own.find((d) => d!.base.origin === ep.base.origin);
    if (donor) out[id] = { ...ep, apiKey: donor.apiKey, keyFrom: donor.id };
  }
  if (!opts.gateway)
    for (const id of SETTING_ENDPOINT_IDS) if (id !== 'llm' && id !== 'vision') out[id] = null;
  return out;
}

/** A gateway proxy the studio registers for its API keys (docs/design/settings.md#registration-in-mm-gateway). */
export interface DesiredProxy {
  domain: string;
  origin: string;
  accounts: { id: string; headers: Record<string, string>; endpoints: SettingEndpointId[] }[];
}

/**
 * The proxies the API keys need: one per domain, one account per distinct key carrying the credential header of every
 * provider using it there. `accountId` names an account after a key (the studio's instance and the key's
 * fingerprint). Two origins on one domain cannot share a proxy: the later endpoint is reported.
 */
export function desiredProxies(
  endpoints: ResolvedEndpoints,
  accountId: (key: string) => string,
): { proxies: Map<string, DesiredProxy>; conflicts: { id: SettingEndpointId; message: string }[] } {
  const proxies = new Map<string, DesiredProxy>();
  const conflicts: { id: SettingEndpointId; message: string }[] = [];
  for (const id of SETTING_ENDPOINT_IDS) {
    const ep = endpoints[id];
    if (!ep?.apiKey) continue;
    let proxy = proxies.get(ep.base.domain);
    if (proxy && proxy.origin !== ep.base.origin) {
      const holder = proxy.accounts[0]?.endpoints[0];
      conflicts.push({
        id,
        message: `mm-gateway proxies one API per domain: ${ep.base.domain} is ${proxy.origin} for the ${settingEndpoint(holder ?? id).label.toLowerCase()}`,
      });
      continue;
    }
    if (!proxy) {
      proxy = { domain: ep.base.domain, origin: ep.base.origin, accounts: [] };
      proxies.set(ep.base.domain, proxy);
    }
    const aid = accountId(ep.apiKey);
    let account = proxy.accounts.find((a) => a.id === aid);
    if (!account) {
      account = { id: aid, headers: {}, endpoints: [] };
      proxy.accounts.push(account);
    }
    Object.assign(account.headers, credentialHeaders(ep.provider, ep.apiKey));
    account.endpoints.push(id);
  }
  return { proxies, conflicts };
}

/** How an endpoint is reached (docs/design/settings.md#endpoint-status-and-tests). */
export const EndpointProxyStateSchema = z.enum([
  'off',
  'registered',
  'gateway',
  'missing',
  'unknown',
  'pending',
  'conflict',
  'failed',
]);
export type EndpointProxyState = z.infer<typeof EndpointProxyStateSchema>;

export const EndpointStatusSchema = z.object({
  on: z.boolean(),
  provider: z.string().nullable(),
  /** The base URL calls go to. */
  url: z.string().nullable(),
  /** The gateway proxy (`/proxy/{domain}/…`). */
  domain: z.string().nullable(),
  model: z.string().nullable(),
  key: z.enum(['own', 'shared', 'none']),
  keyFrom: SettingEndpointIdSchema.nullable(),
  proxy: EndpointProxyStateSchema,
  detail: z.string().nullable(),
});
export type EndpointStatus = z.infer<typeof EndpointStatusSchema>;

/** Whether the gateway has the model a gateway-model card asks for (docs/design/settings.md#gateway-models). */
export const GatewayModelStatusSchema = z.object({
  on: z.boolean(),
  /** `auto` or the model's id; null while it is off. */
  model: z.string().nullable(),
  state: z.enum(['off', 'served', 'missing', 'unknown']),
  /** The gateway's models of this kind; null until it has answered. */
  models: z.array(z.string()).nullable(),
  detail: z.string().nullable(),
});
export type GatewayModelStatus = z.infer<typeof GatewayModelStatusSchema>;

/**
 * Where a gateway model stands: what the setting asks for (`gatewayModelOf`) against the models the gateway lists of
 * its kind (null: it has not answered yet). Turned off it still says when the gateway has none to choose from.
 */
export function gatewayModelStatus(
  model: string | null,
  models: readonly string[] | null,
): GatewayModelStatus {
  const at = (state: GatewayModelStatus['state'], detail: string | null = null): GatewayModelStatus => ({
    on: model !== null,
    model,
    state,
    models: models && [...models],
    detail,
  });
  const none =
    models?.length === 0
      ? 'mm-gateway has no speech model yet: add a speech backend to it (MiniMax, ElevenLabs, …)'
      : null;
  if (model === null) return at('off', none);
  if (!models) return at('unknown');
  if (none) return at('missing', none);
  if (model === 'auto' || models.includes(model)) return at('served');
  return at(
    'missing',
    `mm-gateway has no speech model “${model}”; it has ${models.slice(0, 8).join(', ')}${models.length > 8 ? ', …' : ''}`,
  );
}

/** Why registering the API keys failed (docs/design/settings.md#registration-in-mm-gateway). */
export const ProxySyncCodeSchema = z.enum([
  'gateway_admin_missing',
  'gateway_admin_unauthorized',
  'gateway_management_unavailable',
  'gateway_unreachable',
  'gateway_error',
]);
export type ProxySyncCode = z.infer<typeof ProxySyncCodeSchema>;

export const ProxySyncStateSchema = z.object({
  status: z.enum(['idle', 'pending', 'ok', 'failed']),
  at: z.string().nullable(),
  code: ProxySyncCodeSchema.nullable(),
  detail: z.string().nullable(),
});
export type ProxySyncState = z.infer<typeof ProxySyncStateSchema>;
