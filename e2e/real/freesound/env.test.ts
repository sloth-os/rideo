import { describe, expect, it } from 'vitest';
import { DEFAULT_GATEWAY_IMAGE, GATEWAY_KEY_ENV, SUITE_TAG } from '../env';
import {
  FREESOUND_CREDENTIAL_ENV,
  freesoundGatewayConfig,
  freesoundSecrets,
  freesoundStudioEnv,
  readFreesoundEnv,
} from './env';

describe('the real Freesound suite’s configuration', () => {
  it('needs the key, and names what is missing without values', () => {
    expect(() => readFreesoundEnv({})).toThrow(/FREESOUND_API_KEY is not set/);
    expect(() => readFreesoundEnv({ FREESOUND_API_KEY: '  ' })).toThrow(/FREESOUND_API_KEY is not set/);
    const env = readFreesoundEnv({ FREESOUND_API_KEY: 'abcdefgh12345678', MM_GATEWAY_IMAGE: '' });
    expect(env).toEqual({ FREESOUND_API_KEY: 'abcdefgh12345678', MM_GATEWAY_IMAGE: DEFAULT_GATEWAY_IMAGE });
  });

  it('gives the gateway one Freesound proxy whose account carries the key as a Token header, named whole', () => {
    const config = freesoundGatewayConfig();
    expect(config.backends).toEqual([]);
    expect(config.proxies).toEqual([
      {
        base_url: 'https://freesound.org',
        tags: [SUITE_TAG],
        timeout: 60,
        accounts: [{ id: 'freesound', headers: { authorization: `\${${FREESOUND_CREDENTIAL_ENV}}` } }],
      },
    ]);
    expect(config.keys).toEqual([{ id: 'rideo', key: `\${${GATEWAY_KEY_ENV}}`, allow_tags: [SUITE_TAG] }]);
    // the file holds no key
    expect(JSON.stringify(config)).not.toContain('abcdefgh');
    expect(freesoundSecrets(readFreesoundEnv({ FREESOUND_API_KEY: 'abcdefgh12345678' }))).toEqual({
      [FREESOUND_CREDENTIAL_ENV]: 'Token abcdefgh12345678',
    });
  });

  it('turns the studio’s sound library on through the gateway', () => {
    expect(freesoundStudioEnv({ url: 'http://127.0.0.1:8830', apiKey: 'k' })).toMatchObject({
      MM_GATEWAY_URL: 'http://127.0.0.1:8830',
      MM_GATEWAY_API_KEY: 'k',
      RIDEO_SOUND_LIBRARY_PROVIDER: 'freesound',
      RIDEO_SFX_PROVIDER: 'off',
    });
  });
});
