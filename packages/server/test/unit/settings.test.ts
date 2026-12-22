import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type RunningMockGateway, startMockGateway } from '@rideo/mock-gateway';
import type { ModelLimitsEntry } from '@rideo/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '../../src/auth/context';
import { loadConfig } from '../../src/config';
import { GatewayClient } from '../../src/gateway/gateway-client';
import { GatewayProxies } from '../../src/gateway/proxy-sync';
import type { StudioHost } from '../../src/http/host';
import { effectiveConfig } from '../../src/http/host';
import { Metrics } from '../../src/metrics';
import { probeSpeech, speechModelIds } from '../../src/settings/probes';
import { SettingsService } from '../../src/settings/service';
import { SettingsStore } from '../../src/settings/store';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log };
const principal = (over: Partial<Principal> = {}): Principal => ({
  kind: 'studio',
  user: { id: 'local', email: '', name: 'You', studioRole: 'admin', disabled: false },
  admin: true,
  token: null,
  actor: { kind: 'user', id: 'local', name: 'You' },
  ...over,
});

/** The settings service over a studio of this configuration, with a gateway client that answers as told. */
function serviceOf(
  store: SettingsStore,
  config: ReturnType<typeof loadConfig>,
  gateway: Partial<Record<keyof GatewayClient, unknown>> = {},
  env: Record<string, string> = {},
) {
  const deps = {
    config,
    jobs: { runningCount: () => 0 },
    gateway: { modelLimits: async () => [], listedModels: () => null, ...gateway },
    gatewayProxies: new GatewayProxies({ config, log, metrics: new Metrics() }),
  };
  return new SettingsService({
    store,
    host: { config, studio: { deps } } as unknown as StudioHost,
    base: loadConfig(env),
    error: null,
    log,
    metrics: new Metrics(),
  });
}

describe('settings store and service (docs/design/settings.md)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'rideo-settings-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps settings only, written atomically for the server’s user alone', async () => {
    const path = join(dir, 'settings.json');
    await writeFile(
      path,
      JSON.stringify({ version: 1, values: { MM_GATEWAY_URL: 'http://g', RIDEO_DATA_DIR: '/etc' } }),
    );
    const store = await new SettingsStore(path).load();
    expect(store.values).toEqual({ MM_GATEWAY_URL: 'http://g' });
    await store.save(
      { RIDEO_BRAND_NAME: 'Nine', MM_GATEWAY_API_KEY: 's' },
      { kind: 'user', id: 'u', name: 'U' },
    );
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    const file = JSON.parse(await readFile(path, 'utf8'));
    expect(Object.keys(file.values)).toEqual(['MM_GATEWAY_API_KEY', 'RIDEO_BRAND_NAME']);
    expect(file.updatedBy).toMatchObject({ id: 'u' });
    await writeFile(path, '{nope');
    const broken = await new SettingsStore(path).load();
    expect(broken.values).toEqual({});
    expect(broken.loadError).toMatch(/not valid/);
  });

  it('names the stored settings no version reads any more, until the next save drops them', async () => {
    const path = join(dir, 'settings.json');
    const values = {
      RIDEO_TTS_PROVIDER: 'elevenlabs',
      RIDEO_TTS_API_KEY: 'sk-old',
      RIDEO_TTS_MODEL: 'eleven_multilingual_v2',
      RIDEO_VOICE_JUDGE_MODEL: 'gpt-4o-audio-preview',
    };
    await writeFile(path, JSON.stringify({ version: 1, values }));
    const store = await new SettingsStore(path).load();
    expect(store.values).toEqual({ RIDEO_TTS_MODEL: 'eleven_multilingual_v2' });
    expect(store.retired.sort()).toEqual([
      'RIDEO_TTS_API_KEY',
      'RIDEO_TTS_PROVIDER',
      'RIDEO_VOICE_JUDGE_MODEL',
    ]);
    await store.save({ ...store.values }, null);
    expect(await readFile(path, 'utf8')).not.toContain('sk-old');
    expect((await new SettingsStore(path).load()).retired).toEqual([]);
  });

  it('starts on the environment alone when the stored settings no longer validate', () => {
    const base = loadConfig({ RIDEO_DATA_DIR: dir, RIDEO_STORAGE: 'embedded' });
    const ok = effectiveConfig(base, { RIDEO_BRAND_NAME: 'Nine' });
    expect(ok.error).toBeNull();
    expect(ok.config.brand.name).toBe('Nine');
    const bad = effectiveConfig(base, { RIDEO_CONSISTENCY_THRESHOLD: 'high' });
    expect(bad.error).toMatch(/RIDEO_CONSISTENCY_THRESHOLD/);
    expect(bad.config.consistency.threshold).toBe(0.75);
  });

  it('is for administrators, never agent tokens, and masks secrets', async () => {
    const store = await new SettingsStore(join(dir, 'settings.json')).load();
    await store.save({ MM_GATEWAY_API_KEY: 'k-secret' }, null);
    const service = serviceOf(
      store,
      loadConfig({ RIDEO_STORAGE: 'embedded' }),
      {},
      { RIDEO_BRAND_NAME: 'From env' },
    );
    const view = await service.view(principal());
    expect(view.fields.MM_GATEWAY_API_KEY).toEqual({
      value: null,
      source: 'settings',
      locked: false,
      set: true,
    });
    expect(view.fields.RIDEO_BRAND_NAME).toEqual({
      value: 'From env',
      source: 'env',
      locked: true,
      set: true,
    });
    // without a gateway the endpoints are off, and nothing is being registered
    expect(view.endpoints.llm).toMatchObject({ on: false, proxy: 'off', url: 'https://api.openai.com/v1' });
    expect(view.endpoints.stt).toMatchObject({ on: false, proxy: 'off', url: null });
    expect(view.proxySync).toEqual({ status: 'idle', at: null, code: null, detail: null });
    await expect(service.view(null)).rejects.toThrow(/Sign in/);
    await expect(
      service.view(
        principal({
          kind: 'token',
          token: { id: 'tok_1', name: 'agent', role: 'director', projectIds: null } as never,
        }),
      ),
    ).rejects.toThrow(/administrators/);
    await expect(service.view(principal({ kind: 'user', admin: false }))).rejects.toThrow(/administrators/);
    await expect(service.update(principal(), { values: { RIDEO_BRAND_NAME: 'x' } })).rejects.toMatchObject({
      code: 'setting_locked',
    });
  });
});

describe('gateway models (docs/design/settings.md#gateway-models)', () => {
  const speechModel = (id: string, limits: Record<string, unknown> = {}): ModelLimitsEntry =>
    ({ id, modality: 'audio', limits: { modality: 'audio', ...limits } }) as ModelLimitsEntry;
  const GW = { MM_GATEWAY_URL: 'http://gateway.test', RIDEO_STORAGE: 'embedded' };
  let dir: string;
  let store: SettingsStore;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'rideo-settings-'));
    store = await new SettingsStore(join(dir, 'settings.json')).load();
  });
  afterEach(async () => {
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });
  const speechOf = async (
    env: Record<string, string>,
    gateway: Partial<Record<keyof GatewayClient, unknown>>,
  ) => (await serviceOf(store, loadConfig({ ...GW, ...env }), gateway).view(principal())).gatewayModels.tts;

  it('says whether the gateway serves the model of the dialogue voices, and which it has', async () => {
    const listed = [speechModel('minimax-speech-2.8-hd'), speechModel('old', { lifecycle: 'retired' })];
    const gateway = { modelLimits: async () => listed, listedModels: () => listed };
    expect(await speechOf({}, gateway)).toMatchObject({
      on: false,
      model: null,
      state: 'off',
      models: ['minimax-speech-2.8-hd'],
    });
    expect(await speechOf({ RIDEO_TTS_MODEL: 'minimax-speech-2.8-hd' }, gateway)).toEqual({
      on: true,
      model: 'minimax-speech-2.8-hd',
      state: 'served',
      models: ['minimax-speech-2.8-hd'],
      detail: null,
    });
    expect(await speechOf({ RIDEO_TTS_MODEL: 'gpt-4o-mini-tts' }, gateway)).toMatchObject({
      state: 'missing',
      detail: expect.stringContaining('minimax-speech-2.8-hd'),
    });
  });

  it('shows the page without waiting for a gateway that does not answer', async () => {
    vi.useFakeTimers();
    const never = { modelLimits: () => new Promise(() => undefined), listedModels: () => null };
    const view = speechOf({ RIDEO_TTS_MODEL: 'auto' }, never);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await view).toEqual({ on: true, model: 'auto', state: 'unknown', models: null, detail: null });
    vi.useRealTimers();
    // an answer it had before is shown while a new one is asked for
    const stale = { ...never, listedModels: () => [speechModel('minimax-speech-2.8-hd')] };
    expect(await speechOf({ RIDEO_TTS_MODEL: 'auto' }, stale)).toMatchObject({ state: 'served' });
    const down = {
      modelLimits: async () => {
        throw new Error('down');
      },
      listedModels: () => null,
    };
    expect(await speechOf({ RIDEO_TTS_MODEL: 'auto' }, down)).toMatchObject({
      state: 'unknown',
      models: null,
    });
  });

  it('leaves retired models out of what may be chosen', () => {
    expect(
      speechModelIds([speechModel('a'), speechModel('b', { lifecycle: 'retired' }), speechModel('c')]),
    ).toEqual(['a', 'c']);
  });
});

describe('the test of the dialogue voices (docs/design/settings.md#gateway-models)', () => {
  let gw: RunningMockGateway;
  beforeAll(async () => {
    gw = await startMockGateway({ latencyMs: 10 });
  });
  afterAll(async () => {
    await gw.close();
  });
  const probe = (env: Record<string, string>, url = gw.url) => {
    const config = loadConfig({ MM_GATEWAY_URL: url, ...env });
    return probeSpeech(
      config,
      new GatewayClient({ url, pollMs: 10, timeoutsSec: config.gateway.timeoutsSec }),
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

  it('says what is wrong: off, no gateway, a model the gateway lacks, a failure', async () => {
    expect(await probe({})).toEqual({ ok: false, detail: 'Dialogue voices are off' });
    const none = loadConfig({ RIDEO_TTS_MODEL: 'auto' });
    expect(await probeSpeech(none, {} as GatewayClient)).toEqual({
      ok: false,
      detail: 'Connect mm-gateway first',
    });
    const made = gw.store.created.length;
    const missing = await probe({ RIDEO_TTS_MODEL: 'gpt-4o-mini-tts' });
    expect(missing).toMatchObject({ ok: false, detail: expect.stringContaining('mock-speech-v1') });
    expect(gw.store.created.length).toBe(made);
    // the test is one try, so its answer comes at once
    gw.failSpeech(1);
    expect(await probe({ RIDEO_TTS_MODEL: 'auto' })).toEqual({
      ok: false,
      detail: 'Dialogue voices: Speech generation failed.',
    });
    expect(gw.store.created.length).toBe(made + 1);
    expect(await probe({ RIDEO_TTS_MODEL: 'auto' }, 'http://127.0.0.1:9')).toMatchObject({
      ok: false,
      detail: expect.stringMatching(/^Dialogue voices: /),
    });
  });
});
