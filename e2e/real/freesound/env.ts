import { z } from 'zod';
import { DEFAULT_GATEWAY_IMAGE, GATEWAY_KEY_ENV, SUITE_TAG } from '../env';

/**
 * The real Freesound suite's variables and what they become (docs/testing.md#the-real-freesound-api-e2erealfreesound):
 * mm-gateway with one proxy, `freesound.org`, whose account carries the key, and a studio whose sound library is on.
 * Pure data and functions, unit-tested in env.test.ts.
 */

/**
 * The account's header value, made from FREESOUND_API_KEY for a run (`Token <key>`) and named whole: a credential only
 * partly a reference is rewritten by the gateway beside its read-only configuration (as the vision credential).
 */
export const FREESOUND_CREDENTIAL_ENV = 'RIDEO_REAL_FREESOUND_CREDENTIAL';

/** GitHub sets a missing `vars.X` / `secrets.X` to an empty string: empty is unset. */
const unsetIfEmpty = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

export const FreesoundEnvSchema = z.object({
  FREESOUND_API_KEY: z.preprocess(
    unsetIfEmpty,
    z.string({ error: 'is not set' }).trim().min(8, 'is too short'),
  ),
  MM_GATEWAY_IMAGE: z.preprocess(unsetIfEmpty, z.string().default(DEFAULT_GATEWAY_IMAGE)),
  /** A gateway already running with this configuration, instead of the container. */
  MM_GATEWAY_URL: z.preprocess(
    unsetIfEmpty,
    z
      .url({ protocol: /^https?$/ })
      .transform((u) => u.replace(/\/+$/, ''))
      .optional(),
  ),
  MM_GATEWAY_API_KEY: z.preprocess(unsetIfEmpty, z.string().optional()),
});
export type FreesoundEnv = z.infer<typeof FreesoundEnvSchema>;

/** The variables, or an error naming every one that is missing or invalid (never their values). */
export function readFreesoundEnv(source: Record<string, string | undefined>): FreesoundEnv {
  const parsed = FreesoundEnvSchema.safeParse(source);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`);
  throw new Error(
    `the Freesound suite needs its variables (docs/testing.md#the-real-freesound-api-e2erealfreesound): ${problems.join('; ')}`,
  );
}

/** mm-gateway's configuration: no backends, one proxy for Freesound's API, one key for the studio. */
export function freesoundGatewayConfig() {
  const ref = (name: string) => `\${${name}}`;
  return {
    server: { host: '0.0.0.0', port: 8000, log_level: 'INFO', log_format: 'json' },
    backends: [],
    proxies: [
      {
        base_url: 'https://freesound.org',
        tags: [SUITE_TAG],
        timeout: 60,
        accounts: [{ id: 'freesound', headers: { authorization: ref(FREESOUND_CREDENTIAL_ENV) } }],
      },
    ],
    keys: [{ id: 'rideo', key: ref(GATEWAY_KEY_ENV), allow_tags: [SUITE_TAG] }],
  };
}

/** What the gateway container's environment carries besides its own key. */
export function freesoundSecrets(env: FreesoundEnv): Record<string, string> {
  return { [FREESOUND_CREDENTIAL_ENV]: `Token ${env.FREESOUND_API_KEY}` };
}

/** The studio's environment: the gateway and the sound library; every other optional endpoint off. */
export function freesoundStudioEnv(gateway: { url: string; apiKey: string }): Record<string, string> {
  return {
    MM_GATEWAY_URL: gateway.url,
    MM_GATEWAY_API_KEY: gateway.apiKey,
    RIDEO_SOUND_LIBRARY_PROVIDER: 'freesound',
    RIDEO_TTS_PROVIDER: 'off',
    RIDEO_SFX_PROVIDER: 'off',
    RIDEO_VOICE_JUDGE_PROVIDER: 'off',
    RIDEO_STT_PROXY_DOMAIN: '',
    RIDEO_EMBEDDINGS_PROXY_DOMAIN: '',
  };
}
