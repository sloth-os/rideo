import { describe, expect, it } from 'vitest';
import {
  apiBaseProblem,
  credentialHeaders,
  desiredProxies,
  endpointOfSetting,
  gatewayModelOf,
  gatewayModelOfSetting,
  gatewayModelStatus,
  PROVIDER_APIS,
  parseApiBase,
  RETIRED_SETTINGS,
  resolveEndpoints,
  SETTING_ENDPOINT_IDS,
  SETTING_ENDPOINTS,
  SETTING_FIELDS,
  SETTING_GATEWAY_MODEL_IDS,
  SETTING_GATEWAY_MODELS,
  SETTING_SHARED_MODELS,
  settingEndpoint,
  settingField,
  withPrefix,
} from '../src';

describe('the endpoint table (docs/design/settings.md#endpoints)', () => {
  it('names settings of its own group, with secret keys, and falls back to earlier endpoints', () => {
    expect(SETTING_ENDPOINTS.map((e) => e.id)).toEqual([...SETTING_ENDPOINT_IDS]);
    for (const [i, e] of SETTING_ENDPOINTS.entries()) {
      for (const env of [e.provider, e.url, e.key, e.model].filter((v): v is string => !!v)) {
        expect(settingField(env)?.group, env).toBe(e.group);
        expect(endpointOfSetting(env)?.id, env).toBe(e.id);
      }
      expect(settingField(e.key)?.kind, e.key).toBe('secret');
      expect(settingField(e.url)?.kind, e.url).toBe('url');
      expect(!!e.provider !== !!e.fixedProvider, e.id).toBe(true);
      if (e.inherits)
        expect(
          SETTING_ENDPOINTS.findIndex((x) => x.id === e.inherits),
          e.id,
        ).toBeLessThan(i);
      for (const p of Object.keys(e.paths)) expect(p in PROVIDER_APIS, `${e.id} ${p}`).toBe(true);
    }
    // every option of a select reads as something
    for (const f of SETTING_FIELDS.filter((f) => f.optionLabels))
      for (const o of f.options ?? []) expect(f.optionLabels?.[o], `${f.env} ${o}`).toBeTruthy();
  });

  it('puts each provider’s key in the header its API reads', () => {
    expect(credentialHeaders('openai', 'sk')).toEqual({ authorization: 'Bearer sk' });
    expect(credentialHeaders('gemini', 'g')).toEqual({ 'x-goog-api-key': 'g' });
    expect(credentialHeaders('anthropic', 'a')).toEqual({ 'x-api-key': 'a' });
    expect(credentialHeaders('elevenlabs', 'e')).toEqual({ 'xi-api-key': 'e' });
  });
});

describe('the other model cards (docs/design/settings.md#gateway-models)', () => {
  it('declares the dialogue voices as a model of the gateway’s own API, without a provider, URL or key', () => {
    expect(SETTING_GATEWAY_MODELS.map((m) => m.id)).toEqual([...SETTING_GATEWAY_MODEL_IDS]);
    for (const m of SETTING_GATEWAY_MODELS)
      for (const env of [m.model, ...m.fields]) {
        expect(settingField(env)?.group, env).toBe(m.group);
        expect(settingField(env)?.kind, env).not.toBe('secret');
        expect(gatewayModelOfSetting(env)?.id, env).toBe(m.id);
        expect(endpointOfSetting(env), env).toBeUndefined();
      }
    expect(gatewayModelOfSetting('RIDEO_SFX_MODEL')).toBeUndefined();
  });

  it('runs the speaker check on the audio-visual model', () => {
    expect(SETTING_SHARED_MODELS.map((s) => [s.id, s.group, s.uses])).toEqual([
      ['voiceJudge', 'audio', 'omni'],
    ]);
    // which takes sound: no provider without audio input
    expect(Object.keys(settingEndpoint('omni').paths)).toEqual(['openai', 'gemini']);
  });

  it('retires the settings the cards replaced, and says what replaced each', () => {
    const known = new Set(SETTING_FIELDS.map((f) => f.env));
    expect(RETIRED_SETTINGS.map((s) => s.env)).toEqual([
      'RIDEO_TTS_PROVIDER',
      'RIDEO_TTS_PROXY_DOMAIN',
      'RIDEO_TTS_API_KEY',
      'RIDEO_VOICE_JUDGE_PROVIDER',
      'RIDEO_VOICE_JUDGE_PROXY_DOMAIN',
      'RIDEO_VOICE_JUDGE_API_KEY',
      'RIDEO_VOICE_JUDGE_MODEL',
    ]);
    for (const { env, now } of RETIRED_SETTINGS) {
      expect(known.has(env), env).toBe(false);
      expect(known.has(/^RIDEO_[A-Z_]+/.exec(now)![0]), now).toBe(true);
    }
  });

  it('reads a model setting: off, auto or a model', () => {
    for (const off of [undefined, null, '', '  ', 'off', 'OFF']) expect(gatewayModelOf(off)).toBeNull();
    expect(gatewayModelOf(' Auto ')).toBe('auto');
    expect(gatewayModelOf('minimax-speech-2.8-hd ')).toBe('minimax-speech-2.8-hd');
  });

  it('says whether the gateway has the model', () => {
    const listed = ['minimax-speech-2.8-hd', 'eleven-v3'];
    const at = (model: string | null, models: string[] | null) => gatewayModelStatus(model, models);
    expect(at('eleven-v3', listed)).toEqual({
      on: true,
      model: 'eleven-v3',
      state: 'served',
      models: listed,
      detail: null,
    });
    expect(at('auto', listed)).toMatchObject({ on: true, state: 'served', detail: null });
    expect(at('gpt-4o-mini-tts', listed)).toMatchObject({
      on: true,
      state: 'missing',
      detail: 'mm-gateway has no speech model “gpt-4o-mini-tts”; it has minimax-speech-2.8-hd, eleven-v3',
    });
    // not answered yet: nothing is said against the model
    expect(at('eleven-v3', null)).toMatchObject({ on: true, state: 'unknown', models: null, detail: null });
    // a gateway without speech, whatever the setting asks for; turned off it is said too, without a warning
    const none = expect.stringContaining('no speech model yet');
    expect(at('auto', [])).toMatchObject({ on: true, state: 'missing', detail: none });
    expect(at(null, [])).toMatchObject({ on: false, state: 'off', models: [], detail: none });
    expect(at(null, listed)).toMatchObject({ on: false, state: 'off', models: listed, detail: null });
    // a long list is cut
    const many = Array.from({ length: 12 }, (_, i) => `m${i}`);
    expect(at('x', many).detail).toMatch(/it has m0, .*m7, …$/);
  });
});

describe('API base URLs (docs/design/settings.md#api-base-url)', () => {
  it('reads documented base URLs and bare domains', () => {
    expect(parseApiBase('api.openai.com')).toEqual({
      domain: 'api.openai.com',
      origin: 'https://api.openai.com',
      prefix: null,
    });
    expect(parseApiBase('https://ai.example.com/v1/')).toEqual({
      domain: 'ai.example.com',
      origin: 'https://ai.example.com',
      prefix: 'v1',
    });
    expect(parseApiBase('https://ark.cn-beijing.volces.com/api/v3')).toMatchObject({ prefix: 'api/v3' });
    expect(parseApiBase('https://AI.Example.com')).toEqual({
      domain: 'ai.example.com',
      origin: 'https://ai.example.com',
      prefix: null,
    });
    expect(parseApiBase('http://localhost:8080/v1')).toEqual({
      domain: 'localhost',
      origin: 'http://localhost:8080',
      prefix: 'v1',
    });
    expect(parseApiBase('tts.internal:9000')).toEqual({
      domain: 'tts.internal',
      origin: 'https://tts.internal:9000',
      prefix: null,
    });
  });

  it('refuses credentials, queries, fragments and other schemes', () => {
    for (const bad of [
      'https://user:pw@ai.example.com/v1',
      'https://ai.example.com/v1?key=1',
      'https://ai.example.com/v1#x',
      'ftp://files.example.com',
      'not a url',
    ]) {
      expect(parseApiBase(bad), bad).toBeNull();
      expect(apiBaseProblem(bad), bad).toMatch(/API base URL/);
    }
    // dot segments are resolved, never kept
    expect(parseApiBase('https://ai.example.com/a/%2e%2e/v1')?.prefix).toBe('v1');
    expect(apiBaseProblem('')).toBeNull();
    expect(apiBaseProblem(null)).toBeNull();
  });

  it('replaces the version segment of a path with the base URL’s path', () => {
    expect(withPrefix('v1/chat/completions', null)).toBe('v1/chat/completions');
    expect(withPrefix('v1/chat/completions', 'api/v3')).toBe('api/v3/chat/completions');
    expect(withPrefix('/v1beta/models/m:generateContent', 'v1')).toBe('v1/models/m:generateContent');
    expect(withPrefix('v1/models', 'compatible-mode/v1')).toBe('compatible-mode/v1/models');
  });
});

describe('endpoints from settings (docs/design/settings.md#keys)', () => {
  const gw = { gateway: true };

  it('applies the documented defaults and fallbacks', () => {
    const e = resolveEndpoints({ RIDEO_LLM_PROVIDER: 'openai' }, gw);
    expect(e.llm).toMatchObject({
      provider: 'openai',
      url: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
    });
    expect(e.vision).toMatchObject({ provider: 'openai', model: 'gpt-4.1-mini' });
    // the audio-visual model needs a name: the vision model may not take sound
    expect(e.omni).toBeNull();
    expect(e.stt).toBeNull();
    expect(e.embeddings).toBeNull();
    expect(e.sfx).toBeNull();
    // Gemini keeps its own API version; Anthropic models take no sound
    const g = resolveEndpoints(
      { RIDEO_LLM_PROVIDER: 'gemini', RIDEO_VISION_PROVIDER: 'anthropic', RIDEO_OMNI_MODEL: 'some-model' },
      gw,
    );
    expect(g.llm?.url).toBe('https://generativelanguage.googleapis.com/v1beta');
    expect(g.vision).toMatchObject({ provider: 'anthropic', url: 'https://api.anthropic.com/v1' });
    expect(g.omni).toBeNull();
    // without a gateway only the text and vision models resolve
    const off = resolveEndpoints(
      {
        RIDEO_STT_PROXY_DOMAIN: 'api.openai.com',
        RIDEO_SFX_PROVIDER: 'elevenlabs',
        RIDEO_DESK_LLM_MODEL: 'kimi-k3',
      },
      { gateway: false },
    );
    expect(off.stt).toBeNull();
    expect(off.sfx).toBeNull();
    expect(off.desk).toBeNull();
    expect(off.llm).not.toBeNull();
  });

  it('directs the 3D-Editor with the text model until another is set (docs/design/previz.md#the-blocking)', () => {
    const text = {
      RIDEO_LLM_PROXY_DOMAIN: 'https://ai.example.com/v1',
      RIDEO_LLM_API_KEY: 'k',
      RIDEO_LLM_MODEL: 'qwen4-max',
    };
    const base = resolveEndpoints(text, gw);
    expect(base.desk).toMatchObject({
      provider: 'openai',
      model: 'qwen4-max',
      url: 'https://ai.example.com/v1',
      apiKey: 'k',
      keyFrom: 'llm',
    });
    // another model of the same API: only its name is set
    const named = resolveEndpoints({ ...text, RIDEO_DESK_LLM_MODEL: 'kimi-k3' }, gw);
    expect(named.desk).toMatchObject({ model: 'kimi-k3', url: 'https://ai.example.com/v1', keyFrom: 'llm' });
    expect(named.llm?.model).toBe('qwen4-max');
    // another provider: its own API, model and key
    const own = resolveEndpoints(
      {
        ...text,
        RIDEO_DESK_LLM_PROVIDER: 'anthropic',
        RIDEO_DESK_LLM_MODEL: 'claude-opus-5-6',
        RIDEO_DESK_LLM_API_KEY: 'sk-ant',
      },
      gw,
    );
    expect(own.desk).toMatchObject({
      provider: 'anthropic',
      model: 'claude-opus-5-6',
      url: 'https://api.anthropic.com/v1',
      apiKey: 'sk-ant',
    });
    expect(own.desk?.keyFrom).toBeUndefined();
  });

  it('resolves a fallback per family only when it is given a base URL and a model (docs/design/ai-gateway.md#outages)', () => {
    // None configured: no fallback
    const none = resolveEndpoints({ RIDEO_LLM_PROVIDER: 'openai' }, gw);
    expect([none.llmFallback, none.visionFallback, none.omniFallback]).toEqual([null, null, null]);
    // A base URL without a model is not enough
    expect(
      resolveEndpoints(
        { RIDEO_LLM_FALLBACK_PROXY_DOMAIN: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
        gw,
      ).llmFallback,
    ).toBeNull();
    // The text fallback: vision's comes from it, the audio-visual one needs a model of its own
    const e = resolveEndpoints(
      {
        RIDEO_LLM_PROXY_DOMAIN: 'https://newapi.example.org/v1',
        RIDEO_LLM_MODEL: 'qwen3.8-max',
        RIDEO_OMNI_MODEL: 'qwen3.8-omni-flash',
        RIDEO_LLM_FALLBACK_PROXY_DOMAIN: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        RIDEO_LLM_FALLBACK_MODEL: 'qwen-max',
        RIDEO_LLM_FALLBACK_API_KEY: 'sk-fallback',
      },
      gw,
    );
    expect(e.llmFallback).toMatchObject({
      provider: 'openai',
      url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen-max',
      apiKey: 'sk-fallback',
    });
    expect(e.visionFallback).toMatchObject({
      provider: 'openai',
      url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen-max',
      apiKey: 'sk-fallback',
    });
    expect(e.omniFallback).toBeNull();
    const omni = resolveEndpoints(
      {
        RIDEO_LLM_FALLBACK_PROXY_DOMAIN: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        RIDEO_LLM_FALLBACK_MODEL: 'qwen-max',
        RIDEO_VISION_FALLBACK_MODEL: 'qwen-vl-max',
        RIDEO_OMNI_FALLBACK_MODEL: 'qwen3-omni-flash',
      },
      gw,
    );
    expect(omni.visionFallback?.model).toBe('qwen-vl-max');
    expect(omni.omniFallback).toMatchObject({
      provider: 'openai',
      url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen3-omni-flash',
    });
    // A vision fallback of its own, with no text fallback
    const v = resolveEndpoints(
      {
        RIDEO_VISION_FALLBACK_PROVIDER: 'gemini',
        RIDEO_VISION_FALLBACK_MODEL: 'gemini-2.5-flash',
      },
      gw,
    );
    expect(v.llmFallback).toBeNull();
    expect(v.visionFallback).toMatchObject({ provider: 'gemini', model: 'gemini-2.5-flash' });
    // Without a gateway there are none
    expect(
      resolveEndpoints(
        {
          RIDEO_LLM_FALLBACK_PROXY_DOMAIN: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
          RIDEO_LLM_FALLBACK_MODEL: 'qwen-max',
        },
        { gateway: false },
      ).llmFallback,
    ).toBeNull();
  });

  it('shares a key with endpoints on the same origin, never across origins', () => {
    const e = resolveEndpoints(
      {
        RIDEO_LLM_PROXY_DOMAIN: 'https://ai.example.com/v1',
        RIDEO_STT_PROXY_DOMAIN: 'https://ai.example.com/v1',
        RIDEO_STT_API_KEY: 'sk-stt',
        RIDEO_EMBEDDINGS_PROXY_DOMAIN: 'https://other.example.com/v1',
        RIDEO_SFX_PROVIDER: 'elevenlabs',
        RIDEO_SFX_API_KEY: 'xi',
      },
      gw,
    );
    // the text model has no key of its own: the first endpoint on its origin with one lends it
    expect(e.llm).toMatchObject({ apiKey: 'sk-stt', keyFrom: 'stt' });
    expect(e.vision).toMatchObject({ apiKey: 'sk-stt', keyFrom: 'stt' });
    expect(e.stt).toMatchObject({ apiKey: 'sk-stt' });
    expect(e.stt?.keyFrom).toBeUndefined();
    expect(e.embeddings?.apiKey).toBeUndefined();
    expect(e.sfx).toMatchObject({
      provider: 'elevenlabs',
      apiKey: 'xi',
      url: 'https://api.elevenlabs.io/v1',
    });
    // a vision provider of its own leaves the text model's base URL and key alone
    const v = resolveEndpoints(
      {
        RIDEO_LLM_PROXY_DOMAIN: 'https://ai.example.com/v1',
        RIDEO_LLM_API_KEY: 'k',
        RIDEO_VISION_PROVIDER: 'gemini',
      },
      gw,
    );
    expect(v.vision).toMatchObject({
      provider: 'gemini',
      url: 'https://generativelanguage.googleapis.com/v1beta',
    });
    expect(v.vision?.apiKey).toBeUndefined();
  });

  it('derives one proxy per domain and one account per key, refusing a second origin', () => {
    const e = resolveEndpoints(
      {
        RIDEO_LLM_PROXY_DOMAIN: 'https://ai.example.com/v1',
        RIDEO_LLM_API_KEY: 'k1',
        RIDEO_VISION_PROVIDER: 'anthropic',
        RIDEO_VISION_PROXY_DOMAIN: 'https://ai.example.com',
        RIDEO_VISION_API_KEY: 'k1',
        RIDEO_EMBEDDINGS_PROXY_DOMAIN: 'https://ai.example.com/v1',
        RIDEO_EMBEDDINGS_API_KEY: 'k2',
        RIDEO_SFX_PROVIDER: 'elevenlabs',
        RIDEO_SFX_PROXY_DOMAIN: 'http://ai.example.com:8080/v1',
        RIDEO_SFX_API_KEY: 'k3',
      },
      gw,
    );
    const { proxies, conflicts } = desiredProxies(e, (key) => `acct-${key}`);
    expect([...proxies.keys()]).toEqual(['ai.example.com']);
    expect(proxies.get('ai.example.com')).toEqual({
      domain: 'ai.example.com',
      origin: 'https://ai.example.com',
      accounts: [
        // the text and vision models share k1: one account carrying both providers' headers (the 3D-Editor's model
        // is the text model's here)
        {
          id: 'acct-k1',
          headers: { authorization: 'Bearer k1', 'x-api-key': 'k1' },
          endpoints: ['llm', 'vision', 'desk'],
        },
        { id: 'acct-k2', headers: { authorization: 'Bearer k2' }, endpoints: ['embeddings'] },
      ],
    });
    expect(conflicts).toEqual([
      {
        id: 'sfx',
        message: expect.stringMatching(/one API per domain: ai.example.com is https:\/\/ai.example.com/),
      },
    ]);
    expect(desiredProxies(resolveEndpoints({}, gw), (k) => k).proxies.size).toBe(0);
  });
});
