import { type ConsistencyReport, withPrefix } from '@rideo/shared';
import { describe, expect, it } from 'vitest';
import { AnthropicAdapter, GeminiAdapter, LlmError, type LlmRequest, OpenAiAdapter } from '../../src/ai/llm';
import { SfxClient } from '../../src/ai/sfx';
import { type VoiceJudge, verifyVoices } from '../../src/consistency/voice';
import type { ProxyClient, ProxyTarget } from '../../src/gateway/proxy-client';
import { Metrics } from '../../src/metrics';

/** Records proxy calls and answers each path from a table; a reply may depend on what was asked. */
class FakeProxy {
  calls: { domain: string; path: string; body: any; form?: FormData }[] = [];
  constructor(private readonly replies: Record<string, (body: any) => Response>) {}
  async fetch(target: ProxyTarget, rawPath: string, init: RequestInit) {
    const form = init.body instanceof FormData ? init.body : undefined;
    const domain = typeof target === 'string' ? target : target.domain;
    const path = withPrefix(rawPath, typeof target === 'string' ? null : target.prefix);
    this.calls.push({ domain, path, body: form ? null : JSON.parse(String(init.body)), form });
    const key = Object.keys(this.replies).find((k) => path.startsWith(k));
    const call = this.calls.at(-1)!;
    return key ? this.replies[key]!(call.body) : new Response('{"detail":"no"}', { status: 404 });
  }
}

const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
describe('sound effects through the gateway proxy (docs/design/post-audio.md)', () => {
  it('asks ElevenLabs sound generation for the length and counts outcomes', async () => {
    const mp3 = Buffer.alloc(2048, 7);
    const proxy = new FakeProxy({
      'v1/sound-generation': () => new Response(mp3, { headers: { 'content-type': 'audio/mpeg' } }),
    });
    const metrics = new Metrics();
    const sfx = new SfxClient(
      proxy as unknown as ProxyClient,
      { provider: 'elevenlabs', domain: 'api.elevenlabs.io', model: 'eleven_text_to_sound_v2' },
      metrics,
    );
    const out = await sfx.generate({ text: 'a door slams in a stone hallway', durationSec: 31 });
    expect(out).toEqual({ audio: mp3, mime: 'audio/mpeg' });
    expect(proxy.calls.at(-1)).toMatchObject({
      domain: 'api.elevenlabs.io',
      path: 'v1/sound-generation?output_format=mp3_44100_128',
      body: {
        text: 'a door slams in a stone hallway',
        duration_seconds: 22,
        prompt_influence: 0.4,
        model_id: 'eleven_text_to_sound_v2',
      },
    });
    const failing = new SfxClient(
      new FakeProxy({ 'v1/sound-generation': () => json({ detail: 'busy' }, 503) }) as unknown as ProxyClient,
      { provider: 'elevenlabs', domain: 'api.elevenlabs.io', model: 'm' },
      metrics,
    );
    await expect(failing.generate({ text: 'rain', durationSec: 2 })).rejects.toMatchObject({
      code: 'gateway_error',
      retryable: true,
    });
    expect(metrics.render()).toContain('rideo_post_audio_total{op="sfx",outcome="ok"} 1');
    expect(metrics.render()).toContain('rideo_post_audio_total{op="sfx",outcome="error"} 1');
  });
});

describe('LLM adapters carry audio for the speaker check', () => {
  const req: LlmRequest = {
    system: 'rideo-task: voice.judge',
    parts: [
      { type: 'text', text: 'INPUT:\n{}' },
      { type: 'audio', data: Buffer.from('wav'), format: 'wav' },
    ],
    json: true,
    temperature: 0,
  };
  it('OpenAI input_audio and Gemini inline audio; Anthropic refuses', async () => {
    const openai = new FakeProxy({
      'v1/chat/completions': () => json({ choices: [{ message: { content: '{}' } }] }),
    });
    await new OpenAiAdapter(
      openai as unknown as ProxyClient,
      'api.openai.com',
      'gpt-4o-audio-preview',
    ).complete(req);
    expect(openai.calls[0]!.body.messages[1].content[1]).toEqual({
      type: 'input_audio',
      input_audio: { data: Buffer.from('wav').toString('base64'), format: 'wav' },
    });
    const gemini = new FakeProxy({
      'v1beta/': () => json({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }),
    });
    await new GeminiAdapter(gemini as unknown as ProxyClient, 'g', 'gemini-2.5-flash').complete(req);
    expect(gemini.calls[0]!.body.contents[0].parts[1]).toEqual({
      inline_data: { mime_type: 'audio/wav', data: Buffer.from('wav').toString('base64') },
    });
    await expect(
      new AnthropicAdapter(new FakeProxy({}) as unknown as ProxyClient, 'a', 'claude').complete(req),
    ).rejects.toMatchObject({ code: 'llm_error', retryable: false });
  });
});

describe('sound clips for OpenAI-compatible models (docs/design/ai-gateway.md#proxy-usage-llm-vision-stt-embeddings)', () => {
  const req: LlmRequest = {
    system: 'rideo-task: voice.judge',
    parts: [
      { type: 'text', text: 'INPUT:\n{}' },
      { type: 'audio', data: Buffer.from('wav'), format: 'wav' },
    ],
    json: true,
    temperature: 0,
  };
  const base64 = Buffer.from('wav').toString('base64');
  const uri = `data:audio/wav;base64,${base64}`;
  const clipOf = (body: any): string => body.messages[1].content[1].input_audio.data;
  const answer = () => json({ choices: [{ message: { content: '{}' } }] });
  const adapterOf = (proxy: FakeProxy, model = 'qwen3.8-omni-flash') =>
    new OpenAiAdapter(proxy as unknown as ProxyClient, 'ai.example.com', model);

  it('go as a data URI after the bare base64 was refused, and from then on', async () => {
    // Qwen-Omni's answer, measured on December 22, 2026
    const qwen = new FakeProxy({
      'v1/chat/completions': (body) =>
        clipOf(body).startsWith('data:')
          ? answer()
          : json({ error: { message: 'The provided URL does not appear to be valid.' } }, 400),
    });
    const adapter = adapterOf(qwen);
    expect((await adapter.complete(req)).text).toBe('{}');
    expect(qwen.calls.map((c) => clipOf(c.body))).toEqual([base64, uri]);
    // omni models answer in text only when asked
    expect(qwen.calls[1]!.body.modalities).toEqual(['text']);
    await adapter.complete(req);
    expect(qwen.calls.map((c) => clipOf(c.body))).toEqual([base64, uri, uri]);
  });

  it('are refused for what the documented form was, when neither is taken', async () => {
    const strict = new FakeProxy({
      'v1/chat/completions': (body) =>
        json(
          { error: { message: clipOf(body).startsWith('data:') ? 'bad base64' : 'audio is too short' } },
          400,
        ),
    });
    const adapter = adapterOf(strict);
    await expect(adapter.complete(req)).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('audio is too short'),
    });
    expect(strict.calls).toHaveLength(2);
    // the form is not changed by a refusal of both
    await adapter.complete(req).catch(() => undefined);
    expect(clipOf(strict.calls[2]!.body)).toBe(base64);
  });

  it('are not sent twice when the content was refused, or when there is no sound', async () => {
    const moderated = new FakeProxy({
      'v1/chat/completions': () =>
        json(
          {
            error: {
              code: 'data_inspection_failed',
              message: 'Input data may contain inappropriate content.',
            },
          },
          400,
        ),
    });
    await expect(adapterOf(moderated).complete(req)).rejects.toBeInstanceOf(LlmError);
    expect(moderated.calls).toHaveLength(1);
    const silent = new FakeProxy({ 'v1/chat/completions': () => json({ error: { message: 'no' } }, 400) });
    await expect(adapterOf(silent).complete({ ...req, parts: [req.parts[0]!] })).rejects.toBeInstanceOf(
      LlmError,
    );
    expect(silent.calls).toHaveLength(1);
    expect(silent.calls[0]!.body).not.toHaveProperty('modalities');
  });
});

describe('speaker check (rule V4)', () => {
  const report: ConsistencyReport = {
    status: 'passed',
    judge: 'test',
    threshold: 0.75,
    score: 0.9,
    attempts: 1,
    checkedAt: '2026-10-01T00:00:00.000Z',
    characters: [],
    elements: [],
    voices: [],
    frames: [],
    quality: null,
  };
  const speakers = [
    { id: 'chr_0000000000aaaaaa', name: 'Mira', description: '', sample: Buffer.from('ref') },
  ];
  const judge = (verdict: { present: boolean; score: number }): VoiceJudge => ({
    id: 'fake',
    judge: async () => [{ characterId: speakers[0]!.id, issues: [], ...verdict }],
  });
  const run = (j: VoiceJudge | null, audio: Buffer | null = Buffer.from('take'), base = report) =>
    verifyVoices({
      judge: j,
      report: base,
      speakers,
      audio,
      lines: [],
      threshold: 0.75,
      metrics: new Metrics(),
    });

  it('passes the same voice, fails a different or missing one, and fails closed without a judge', async () => {
    expect(await run(judge({ present: true, score: 0.9 }))).toMatchObject({ status: 'passed', score: 0.9 });
    expect(await run(judge({ present: true, score: 0.3 }))).toMatchObject({ status: 'failed', score: 0.3 });
    expect(await run(judge({ present: false, score: 0.9 }))).toMatchObject({ status: 'failed', score: 0 });
    const silent = await run(judge({ present: true, score: 1 }), null);
    expect(silent).toMatchObject({
      status: 'failed',
      voices: [{ present: false, issues: ['the take has no sound'] }],
    });
    expect(await run(null)).toMatchObject({ status: 'unverified' });
    const broken: VoiceJudge = {
      id: 'x',
      judge: async () => {
        throw new Error('upstream down');
      },
    };
    expect((await run(broken)).note).toMatch(/voice judge unavailable: upstream down/);
    // A failed identity check stays failed whatever the voices say.
    expect(await run(null, Buffer.from('take'), { ...report, status: 'failed' })).toMatchObject({
      status: 'failed',
    });
    // Shots without speakers are untouched.
    expect(
      await verifyVoices({ judge: null, report, speakers: [], audio: null, lines: [], threshold: 0.75 }),
    ).toBe(report);
  });
});
