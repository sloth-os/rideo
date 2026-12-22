import {
  ClipPlanOutputSchema,
  FeedbackSceneOutputSchema,
  JudgeOutputSchema,
  newId,
  VIDEO_MODEL_FACTS,
  VISION_DIMENSION_IDS,
} from '@rideo/shared';
import * as f from '@rideo/shared/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  AnthropicAdapter,
  createAdapter,
  DESK_MODEL_MAX_OUTPUT_TOKENS,
  GeminiAdapter,
  type LlmAdapter,
  LlmError,
  type LlmRequest,
  OpenAiAdapter,
  outputLimit,
  retryAfterOf,
} from '../../src/ai/llm';
import { DEFAULT_PAUSES, EndpointPauses } from '../../src/ai/pauses';
import {
  extractJson,
  LlmTasks,
  objectsFromArray,
  REASONING_OFF_TASKS,
  SYSTEM_PROMPTS,
  SYSTEM_PROMPTS_ANCHORED,
  SYSTEM_PROMPTS_V2,
} from '../../src/ai/tasks';
import { AppError } from '../../src/errors';
import type { ProxyClient } from '../../src/gateway/proxy-client';
import { forReview, screenplayReviewInput } from '../../src/jobs/handlers/ai-review';
import { Metrics } from '../../src/metrics';

/** Every picture score a scene's review must give (`REQUIRED_SCORES`). */
const PICTURE = Object.fromEntries(VISION_DIMENSION_IDS.map((d) => [d, 7]));

class FakeProxy {
  calls: { domain: string; path: string; body: any; headers: Headers; timeoutMs?: number }[] = [];
  /** A JSON body, or a function answering each call (the call's index and its signal). */
  constructor(private readonly reply: unknown | ((i: number, signal: AbortSignal) => Response)) {}
  async fetch(domain: string, path: string, init: RequestInit & { timeoutMs?: number }) {
    this.calls.push({
      domain,
      path,
      body: JSON.parse(String(init.body)),
      headers: new Headers(init.headers),
      timeoutMs: init.timeoutMs,
    });
    if (typeof this.reply === 'function')
      return (this.reply as (i: number, signal: AbortSignal) => Response)(
        this.calls.length - 1,
        init.signal!,
      );
    return new Response(JSON.stringify(this.reply), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
}

/** An event stream as an upstream sends it: `data:` lines, split across chunks anywhere. */
function eventStream(chunks: string[], signal?: AbortSignal, opts: { hang?: boolean } = {}): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
      if (!opts.hang) controller.close();
      // A real fetch errors its body when the signal aborts
      else signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}

const req: LlmRequest = {
  system: 'rideo-task: clip.plan',
  parts: [
    { type: 'text', text: 'INPUT:\n{}' },
    { type: 'image', data: Buffer.from('png'), mime: 'image/png' },
  ],
  json: true,
  temperature: 0.2,
};

describe('LLM adapters speak each upstream through the gateway proxy', () => {
  it('OpenAI chat completions are streamed: the deltas joined, the usage of the last event', async () => {
    const proxy = new FakeProxy((_i: number, signal: AbortSignal) =>
      eventStream(
        [
          'data: {"choices":[{"delta":{"role":"assistant","content":""}}]}\n\n',
          'data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n\ndata: {"choices":[{"delta":{"content":"{\\"a\\""}}]}\n',
          '\ndata: {"choices":[{"delta":{"content":":1}"}}]}\r\n\r\n: keep-alive\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":4}}\n\ndata: [DONE]\n\n',
        ],
        signal,
      ),
    );
    const res = await new OpenAiAdapter(proxy as unknown as ProxyClient, 'api.openai.com', 'gpt-x').complete(
      req,
    );
    expect(res).toEqual({ text: '{"a":1}', usage: { input: 3, output: 4 } });
    expect(proxy.calls[0]!.body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });

  it('asks again without a field the upstream refuses, and keeps it when the error only says "upstream"', async () => {
    const refused = (text: string) => () => new Response(text, { status: 400 });
    const proxy = new FakeProxy((i: number) =>
      i === 0
        ? refused('{"error":{"message":"stream_options is not supported by this model"}}')()
        : new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
    );
    const adapter = new OpenAiAdapter(proxy as unknown as ProxyClient, 'api.openai.com', 'gpt-x', 600_000);
    expect((await adapter.complete(req)).text).toBe('{}');
    expect(proxy.calls[1]!.body).not.toHaveProperty('stream');
    expect(proxy.calls[1]!.body).not.toHaveProperty('stream_options');
    expect(proxy.calls[1]!.body.temperature).toBe(0.2);
    // Not streamed: one timeout for the whole answer.
    expect(proxy.calls.map((c) => c.timeoutMs)).toEqual([2_400_000, 600_000]);

    const upstream = new FakeProxy(refused('{"error":{"message":"upstream_error: the image is too large"}}'));
    await expect(
      new OpenAiAdapter(upstream as unknown as ProxyClient, 'api.openai.com', 'gpt-x').complete(req),
    ).rejects.toMatchObject({ status: 400, retryable: false });
    expect(upstream.calls).toHaveLength(1);
  });

  it('asks checks for no reasoning, and stops asking an upstream that refuses the switch', async () => {
    const json = () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const proxy = new FakeProxy((i: number) =>
      i === 0
        ? new Response('{"error":{"message":"Unrecognized request argument: enable_thinking"}}', {
            status: 400,
          })
        : json(),
    );
    const adapter = new OpenAiAdapter(proxy as unknown as ProxyClient, 'api.openai.com', 'gpt-x', 600_000);
    await adapter.complete({ ...req, reasoning: 'off' });
    expect(proxy.calls[0]!.body.enable_thinking).toBe(false);
    expect(proxy.calls[1]!.body).not.toHaveProperty('enable_thinking');
    // Remembered: the next check goes without the switch at once
    await adapter.complete({ ...req, reasoning: 'off' });
    expect(proxy.calls).toHaveLength(3);
    expect(proxy.calls[2]!.body).not.toHaveProperty('enable_thinking');
    // Writing tasks never send it
    const writer = new FakeProxy(json);
    await new OpenAiAdapter(writer as unknown as ProxyClient, 'api.openai.com', 'qwen-x').complete(req);
    expect(writer.calls[0]!.body).not.toHaveProperty('enable_thinking');
  });

  it('caps a task’s reasoning when asked, and stops asking an upstream that refuses the cap', async () => {
    const json = () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const qwen = new FakeProxy(json);
    const adapter = new OpenAiAdapter(qwen as unknown as ProxyClient, 'api.openai.com', 'qwen-x');
    await adapter.complete({ ...req, reasoningBudget: 2048 });
    expect(qwen.calls[0]!.body).toMatchObject({ enable_thinking: true, thinking_budget: 2048 });
    // A check without reasoning never sends a budget
    await adapter.complete({ ...req, reasoning: 'off', reasoningBudget: 2048 });
    expect(qwen.calls[1]!.body.enable_thinking).toBe(false);
    expect(qwen.calls[1]!.body).not.toHaveProperty('thinking_budget');
    const other = new FakeProxy((i: number) =>
      i === 0
        ? new Response('{"error":{"message":"Unrecognized request argument: thinking_budget"}}', {
            status: 400,
          })
        : json(),
    );
    const strict = new OpenAiAdapter(other as unknown as ProxyClient, 'api.openai.com', 'gpt-x');
    await strict.complete({ ...req, reasoningBudget: 2048 });
    expect(other.calls[1]!.body).not.toHaveProperty('thinking_budget');
    await strict.complete({ ...req, reasoningBudget: 2048 });
    expect(other.calls).toHaveLength(3);
    expect(other.calls[2]!.body).not.toHaveProperty('thinking_budget');
    // Gemini's own field
    const gemini = new FakeProxy({ candidates: [{ content: { parts: [{ text: '{}' }] } }] });
    await new GeminiAdapter(gemini as unknown as ProxyClient, 'x', 'g').complete({
      ...req,
      reasoningBudget: 1024,
    });
    expect(gemini.calls[0]!.body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 1024 });
    // The staging check passes its cap through
    const seen: LlmRequest[] = [];
    const fake = {
      provider: 'fake',
      model: 'm',
      complete: async (r: LlmRequest) => {
        seen.push(r);
        return { text: '{"description":"d","action":"a","conflicts":[],"redraw":false,"fix":""}' };
      },
    };
    const tasks = new LlmTasks(fake, fake);
    await tasks.reconcileFrame({ shot: {} } as never, Buffer.from('png'), undefined, undefined, 1500);
    await tasks.reconcileFrame({ shot: {} } as never, Buffer.from('png'));
    expect(seen[0]!.reasoningBudget).toBe(1500);
    expect(seen[1]).not.toHaveProperty('reasoningBudget');
  });

  it('gives a call that may reason room for its reasoning on top of its answer’s limit (docs/design/ai-gateway.md#reasoning)', async () => {
    // fp84: qwen3.8-max counts its reasoning against max_tokens; a review's 8,000 cut most of its answers
    expect(outputLimit({ maxTokens: 8000 })).toBe(32_000);
    expect(outputLimit({})).toBe(32_000);
    expect(outputLimit({ maxTokens: 16_000 })).toBe(32_000);
    // A capped reasoning gets twice its budget (a capped model overruns it a little)
    expect(outputLimit({ maxTokens: 6000, reasoningBudget: 2048 })).toBe(10_096);
    expect(outputLimit({ reasoningBudget: 2048 })).toBe(12_096);
    // No reasoning: the answer's limit alone, or none
    expect(outputLimit({ maxTokens: 300, reasoning: 'off' })).toBe(300);
    expect(outputLimit({ reasoning: 'off' })).toBeUndefined();
    // Up to the ceiling (RIDEO_LLM_MAX_OUTPUT_TOKENS), never under the answer's own limit
    expect(outputLimit({ maxTokens: 8000 }, 20_000)).toBe(20_000);
    expect(outputLimit({ maxTokens: 16_000 }, 10_000)).toBe(16_000);

    const json = () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const qwen = new FakeProxy(json);
    const adapter = new OpenAiAdapter(qwen as unknown as ProxyClient, 'api.openai.com', 'qwen-x');
    await adapter.complete({ ...req, maxTokens: 8000 });
    await adapter.complete({ ...req, maxTokens: 300, reasoning: 'off' });
    await adapter.complete(req);
    expect(qwen.calls.map((c) => c.body.max_tokens)).toEqual([32_000, 300, 32_000]);
    const lower = new FakeProxy(json);
    await new OpenAiAdapter(
      lower as unknown as ProxyClient,
      'api.openai.com',
      'qwen-x',
      undefined,
      20_000,
    ).complete({ ...req, maxTokens: 8000 });
    expect(lower.calls[0]!.body.max_tokens).toBe(20_000);
    // the previz's blocking (32,000 for its answer, a 16,000 budget its model may ignore): the 3D-Editor's model has
    // room for twice the budget on top (docs/design/previz.md#the-blocking); the text model keeps the studio's ceiling
    const blocking = { ...req, maxTokens: 32_000, reasoningBudget: 16_000 };
    expect(outputLimit(blocking)).toBe(32_000);
    expect(outputLimit(blocking, DESK_MODEL_MAX_OUTPUT_TOKENS)).toBe(64_000);
    const kimi = new FakeProxy(json);
    await new OpenAiAdapter(
      kimi as unknown as ProxyClient,
      'api.openai.com',
      'kimi-x',
      undefined,
      DESK_MODEL_MAX_OUTPUT_TOKENS,
    ).complete(blocking);
    expect(kimi.calls[0]!.body.max_tokens).toBe(64_000);
    const gemini = new FakeProxy({ candidates: [{ content: { parts: [{ text: '{}' }] } }] });
    const g = new GeminiAdapter(gemini as unknown as ProxyClient, 'x', 'g');
    await g.complete({ ...req, maxTokens: 8000 });
    await g.complete({ ...req, maxTokens: 300, reasoning: 'off' });
    expect(gemini.calls.map((c) => c.body.generationConfig.maxOutputTokens)).toEqual([32_000, 300]);
    // Anthropic's models do not reason unless asked: the answer's limit as it was
    const claude = new FakeProxy({ content: [{ type: 'text', text: '}' }], usage: {} });
    await new AnthropicAdapter(claude as unknown as ProxyClient, 'api.anthropic.com', 'claude-x').complete({
      ...req,
      maxTokens: 8000,
    });
    expect(claude.calls[0]!.body.max_tokens).toBe(8000);
  });

  it('says when the token limit cut an answer, for every provider', async () => {
    const openai = new FakeProxy((_i: number, signal: AbortSignal) =>
      eventStream(
        [
          'data: {"choices":[{"delta":{"content":"{\\"shots\\":["}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
        ],
        signal,
      ),
    );
    const cut = await new OpenAiAdapter(
      openai as unknown as ProxyClient,
      'api.openai.com',
      'qwen-x',
    ).complete(req);
    expect(cut).toMatchObject({ text: '{"shots":[', cut: true });
    const whole = new FakeProxy((_i: number, signal: AbortSignal) =>
      eventStream(['data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\n'], signal),
    );
    expect(
      await new OpenAiAdapter(whole as unknown as ProxyClient, 'api.openai.com', 'qwen-x').complete(req),
    ).not.toHaveProperty('cut');
    const plain = new FakeProxy({ choices: [{ message: { content: '{' }, finish_reason: 'length' }] });
    expect(
      (await new OpenAiAdapter(plain as unknown as ProxyClient, 'api.openai.com', 'qwen-x').complete(req))
        .cut,
    ).toBe(true);
    const gemini = new FakeProxy({
      candidates: [{ content: { parts: [{ text: '{' }] }, finishReason: 'MAX_TOKENS' }],
    });
    expect((await new GeminiAdapter(gemini as unknown as ProxyClient, 'x', 'g').complete(req)).cut).toBe(
      true,
    );
    const claude = new FakeProxy((_i: number, signal: AbortSignal) =>
      eventStream(
        [
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"\\"a\\""}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":8000}}\n\n',
        ],
        signal,
      ),
    );
    expect(
      await new AnthropicAdapter(claude as unknown as ProxyClient, 'api.anthropic.com', 'claude-x').complete(
        req,
      ),
    ).toMatchObject({ text: '{"a"', cut: true });
  });

  it('turns reasoning off for the checks and captions only, unless the studio keeps the model’s default', async () => {
    const seen: LlmRequest[] = [];
    const fake = {
      provider: 'fake',
      model: 'm',
      complete: async (r: LlmRequest) => {
        seen.push(r);
        return { text: '{"frames":[{"index":0,"characters":[]}]}' };
      },
    };
    await new LlmTasks(fake, fake).judge(
      { characters: [], frameCount: 1, shotDescription: 'x' } as never,
      new Map(),
      [Buffer.from('png')],
    );
    expect(seen[0]!.reasoning).toBe('off');
    await new LlmTasks(fake, fake, { checkReasoning: 'model' }).judge(
      { characters: [], frameCount: 1, shotDescription: 'x' } as never,
      new Map(),
      [Buffer.from('png')],
    );
    expect(seen[1]!.reasoning).toBeUndefined();
    expect(REASONING_OFF_TASKS.has('screenplay.generate')).toBe(false);
    // the checks, the captions, and the readings of a master take (a frame every half second, docs/design/coverage.md)
    expect([...REASONING_OFF_TASKS].sort()).toEqual([
      'consistency.judge',
      'coverage.hear',
      'coverage.locate',
      'frame.caption',
      'sound.check',
      'voice.judge',
    ]);
  });

  it("blocks a scene with the 3D-Editor's model or the one the project names, the text model when it is busy (docs/design/previz.md#the-blocking)", async () => {
    const answer = '{"pieces":[],"shots":[{"shot":"S1","marks":[]}],"notes":""}';
    const asked: string[] = [];
    const text = {
      provider: 'fake',
      model: 'qwen-text',
      complete: async () => {
        asked.push('qwen-text');
        return { text: answer };
      },
    };
    let busy = false;
    const made: string[] = [];
    const deskModel = (model: string) => {
      made.push(model);
      return {
        provider: 'fake',
        model,
        complete: async () => {
          asked.push(model);
          if (busy) throw new LlmError('the upstream is overloaded', 503, true);
          return { text: answer };
        },
      };
    };
    const retry = { retries: 0, baseMs: 1, maxMs: 1 };
    const tasks = new LlmTasks(text, text, { deskModel, retry });
    const input = { shots: [] } as never;
    await tasks.blockScene(input, undefined, 'kimi-k3.1-pro');
    await tasks.blockScene(input, undefined, 'kimi-k3.1-pro');
    // the text model's own id, or none: the text model
    await tasks.blockScene(input, undefined, 'qwen-text');
    await tasks.blockScene(input);
    expect(asked).toEqual(['kimi-k3.1-pro', 'kimi-k3.1-pro', 'qwen-text', 'qwen-text']);
    // one adapter per model
    expect(made).toEqual(['kimi-k3.1-pro']);
    expect([tasks.blockingModel(), tasks.blockingModel('kimi-k3.1-pro')]).toEqual([
      'qwen-text',
      'kimi-k3.1-pro',
    ]);
    // the blocking model turned away for load: the text model answers
    busy = true;
    asked.length = 0;
    await tasks.blockScene(input, undefined, 'kimi-k3.1-pro');
    expect(asked).toEqual(['kimi-k3.1-pro', 'qwen-text']);
    // without a way to make other models (a server without the text endpoint's config): the text model
    const plain = new LlmTasks(text, text);
    asked.length = 0;
    await plain.blockScene(input, undefined, 'kimi-k3.1-pro');
    expect(asked).toEqual(['qwen-text']);
    // a model of the studio's own for the 3D-Editor (Settings): it blocks unless the project names another
    busy = false;
    const studio = new LlmTasks(text, text, { desk: deskModel('claude-desk'), deskModel, retry });
    asked.length = 0;
    await studio.blockScene(input);
    await studio.blockScene(input, undefined, 'kimi-k3.1-pro');
    expect(asked).toEqual(['claude-desk', 'kimi-k3.1-pro']);
    expect(studio.blockingModel()).toBe('claude-desk');
    // and gives way to the text model when it is busy too
    busy = true;
    asked.length = 0;
    await studio.blockScene(input);
    expect(asked).toEqual(['claude-desk', 'qwen-text']);
  });

  it('checks voices with the audio-visual model, metered as vision, and not at all without one (docs/design/dialogue.md#rules)', async () => {
    const seen: LlmRequest[] = [];
    const model = (id: string) => ({
      provider: 'fake',
      model: id,
      complete: async (r: LlmRequest) => {
        if (id !== 'omni') throw new Error(`${id} was asked`);
        seen.push(r);
        return { text: '{"speakers":[{"characterId":"chr_1","present":true,"score":0.9,"issues":[]}]}' };
      },
    });
    const meter = { llm: vi.fn() };
    const input = { speakers: [{ characterId: 'chr_1', name: 'Mira', description: '' }], lines: [] };
    const samples = new Map([['chr_1', Buffer.from('ref')]]);
    const tasks = new LlmTasks(model('text'), model('vision'), {
      omni: model('omni'),
      meter: meter as never,
    });
    const out = await tasks.judgeVoices(input as never, samples, Buffer.from('take'));
    expect(out.speakers[0]).toMatchObject({ characterId: 'chr_1', present: true, score: 0.9 });
    expect(seen[0]!.parts.filter((p) => p.type === 'audio')).toHaveLength(2);
    expect(seen[0]!.reasoning).toBe('off');
    expect(meter.llm).toHaveBeenCalledWith(expect.objectContaining({ modality: 'vision', model: 'omni' }));
    const without = new LlmTasks(model('text'), model('vision'));
    await expect(without.judgeVoices(input as never, samples, Buffer.from('take'))).rejects.toThrow(
      /audio-visual model/,
    );
  });

  it('asks once more at temperature 0 when the provider refuses an answer, then fails as refused', async () => {
    const metrics = new Metrics();
    const refusal = () =>
      new LlmError(
        'streamed an error: data_inspection_failed: output data may contain inappropriate content',
        undefined,
        true,
        '{"code":"data_inspection_failed"}',
      );
    let calls = 0;
    const temps: number[] = [];
    const flaky = {
      provider: 'fake',
      model: 'm',
      complete: async (r: LlmRequest) => {
        temps.push(r.temperature);
        if (calls++ === 0) throw refusal();
        return { text: '{"frames":[{"index":0,"characters":[]}]}' };
      },
    };
    const tasks = new LlmTasks(flaky, flaky, { metrics, retry: { retries: 0, baseMs: 1, maxMs: 1 } });
    await tasks.judge({ characters: [], frameCount: 1, shotDescription: 'x' } as never, new Map(), [
      Buffer.from('png'),
    ]);
    expect(temps).toEqual([0, 0]);
    expect(metrics.llmCalls.get({ task: 'consistency.judge', status: 'refused' })).toBe(1);
    const always = { ...flaky, complete: async () => Promise.reject(refusal()) };
    await expect(
      new LlmTasks(always, always, { retry: { retries: 0, baseMs: 1, maxMs: 1 } }).judge(
        { characters: [], frameCount: 1, shotDescription: 'x' } as never,
        new Map(),
        [Buffer.from('png')],
      ),
    ).rejects.toMatchObject({ code: 'llm_refused', retryable: false });
  });

  it('ends a stream that goes quiet for the timeout with a TimeoutError', async () => {
    const proxy = new FakeProxy((_i: number, signal: AbortSignal) =>
      eventStream(['data: {"choices":[{"delta":{"content":"{"}}]}\n\n'], signal, { hang: true }),
    );
    const adapter = new OpenAiAdapter(proxy as unknown as ProxyClient, 'api.openai.com', 'gpt-x', 50);
    await expect(adapter.complete(req)).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('a streamed error event is a retryable LlmError', async () => {
    const proxy = new FakeProxy((_i: number, signal: AbortSignal) =>
      eventStream(['data: {"error":{"message":"system cpu overloaded"}}\n\n'], signal),
    );
    await expect(
      new OpenAiAdapter(proxy as unknown as ProxyClient, 'api.openai.com', 'gpt-x').complete(req),
    ).rejects.toMatchObject({ code: 'llm_error', retryable: true });
  });

  it('OpenAI chat completions answered as plain JSON', async () => {
    const proxy = new FakeProxy({
      choices: [{ message: { content: '{"a":1}' } }],
      usage: { prompt_tokens: 3, completion_tokens: 4 },
    });
    const res = await new OpenAiAdapter(proxy as unknown as ProxyClient, 'api.openai.com', 'gpt-x').complete(
      req,
    );
    expect(res).toEqual({ text: '{"a":1}', usage: { input: 3, output: 4 } });
    const call = proxy.calls[0]!;
    expect([call.domain, call.path]).toEqual(['api.openai.com', 'v1/chat/completions']);
    expect(call.body.response_format).toEqual({ type: 'json_object' });
    expect(call.body.messages[1].content[1].image_url.url).toBe(
      `data:image/png;base64,${Buffer.from('png').toString('base64')}`,
    );
  });

  it('Gemini is streamed: the parts of every event joined, the usage of the last; keep-alives skipped', async () => {
    const proxy = new FakeProxy((_i: number, signal: AbortSignal) =>
      eventStream(
        [
          'data: {"candidates":[{"content":{"parts":[{"text":"{\\"b\\":"}]}}],"usageMetadata":{"promptTokenCount":9}}\r\n\r\n',
          ': keep-alive\n\ndata: not json\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"2}"}]}}],',
          '"usageMetadata":{"promptTokenCount":9,"candidatesTokenCount":4}}',
        ],
        signal,
      ),
    );
    const res = await new GeminiAdapter(
      proxy as unknown as ProxyClient,
      'generativelanguage.googleapis.com',
      'gemini-x',
    ).complete(req);
    expect(res).toEqual({ text: '{"b":2}', usage: { input: 9, output: 4 } });
    const call = proxy.calls[0]!;
    expect(call.path).toBe('v1beta/models/gemini-x:streamGenerateContent?alt=sse');
    expect(call.body.generationConfig.responseMimeType).toBe('application/json');
    expect(call.body.contents[0].parts[1].inline_data.mime_type).toBe('image/png');
  });

  it('Gemini: an upstream without the streamed endpoint is asked generateContent, then always', async () => {
    const proxy = new FakeProxy((i: number) =>
      i === 0
        ? new Response('not found', { status: 404 })
        : Response.json({ candidates: [{ content: { parts: [{ text: '{"b":' }, { text: '2}' }] } }] }),
    );
    const adapter = new GeminiAdapter(
      proxy as unknown as ProxyClient,
      'generativelanguage.googleapis.com',
      'g',
    );
    expect((await adapter.complete(req)).text).toBe('{"b":2}');
    await adapter.complete(req);
    expect(proxy.calls.map((c) => c.path.split(':')[1])).toEqual([
      'streamGenerateContent?alt=sse',
      'generateContent',
      'generateContent',
    ]);
    // A stream asked without alt=sse answers an array of chunks
    const array = new FakeProxy([
      { candidates: [{ content: { parts: [{ text: 'a' }] } }] },
      { candidates: [{ content: { parts: [{ text: 'b' }] } }] },
    ]);
    expect((await new GeminiAdapter(array as unknown as ProxyClient, 'x', 'g').complete(req)).text).toBe(
      'ab',
    );
  });

  it('Gemini and Anthropic streams that go quiet end with a TimeoutError; error events are retryable', async () => {
    const quiet = (data: string) =>
      new FakeProxy((_i: number, signal: AbortSignal) => eventStream([data], signal, { hang: true }));
    const gemini = quiet('data: {"candidates":[{"content":{"parts":[{"text":"{"}]}}]}\n\n');
    await expect(
      new GeminiAdapter(gemini as unknown as ProxyClient, 'x', 'g', 50).complete(req),
    ).rejects.toMatchObject({ name: 'TimeoutError' });
    const anthropic = quiet('event: ping\ndata: {"type":"ping"}\n\n');
    await expect(
      new AnthropicAdapter(anthropic as unknown as ProxyClient, 'x', 'c', 50).complete(req),
    ).rejects.toMatchObject({ name: 'TimeoutError' });
    const failing = (data: string) =>
      new FakeProxy((_i: number, signal: AbortSignal) => eventStream([data], signal));
    await expect(
      new GeminiAdapter(
        failing('data: {"error":{"code":503,"message":"overloaded"}}\n\n') as unknown as ProxyClient,
        'x',
        'g',
      ).complete(req),
    ).rejects.toMatchObject({ code: 'llm_error', retryable: true });
    await expect(
      new AnthropicAdapter(
        failing(
          'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n',
        ) as unknown as ProxyClient,
        'x',
        'c',
      ).complete(req),
    ).rejects.toMatchObject({ code: 'llm_error', retryable: true });
  });

  it('Anthropic messages are streamed, with a JSON prefill: the text deltas joined, the usage of the events', async () => {
    const proxy = new FakeProxy((_i: number, signal: AbortSignal) =>
      eventStream(
        [
          'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":1}}}\n\n',
          'event: ping\ndata: {"type":"ping"}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"\\"c\\""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":":3}"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ],
        signal,
      ),
    );
    const res = await new AnthropicAdapter(
      proxy as unknown as ProxyClient,
      'api.anthropic.com',
      'claude-x',
    ).complete(req);
    expect(res).toEqual({ text: '{"c":3}', usage: { input: 12, output: 5 } });
    const call = proxy.calls[0]!;
    expect(call.headers.get('anthropic-version')).toBe('2023-06-01');
    expect(call.body.stream).toBe(true);
    expect(call.body.messages.at(-1)).toEqual({ role: 'assistant', content: '{' });
    expect(call.body.messages[0].content[1].source.type).toBe('base64');
  });

  it('Anthropic: an upstream that refuses stream is asked without it, then always; its JSON answer is read', async () => {
    const proxy = new FakeProxy((i: number) =>
      i === 0
        ? new Response('{"error":{"message":"stream: unsupported"}}', { status: 400 })
        : Response.json({
            content: [{ type: 'text', text: '"c":3}' }],
            usage: { input_tokens: 3, output_tokens: 2 },
          }),
    );
    const adapter = new AnthropicAdapter(proxy as unknown as ProxyClient, 'api.anthropic.com', 'claude-x');
    expect(await adapter.complete(req)).toEqual({ text: '{"c":3}', usage: { input: 3, output: 2 } });
    await adapter.complete(req);
    expect(proxy.calls.map((c) => c.body.stream)).toEqual([true, undefined, undefined]);
  });

  it('sends a video with its sound to the audio-visual model: video_url with text answers, inline video, never Anthropic', async () => {
    const watch: LlmRequest = {
      ...req,
      parts: [
        { type: 'text', text: 'INPUT:\n{}' },
        { type: 'video', data: Buffer.from('mp4'), mime: 'video/mp4' },
      ],
    };
    const openai = new FakeProxy({ choices: [{ message: { content: '{}' } }] });
    await new OpenAiAdapter(
      openai as unknown as ProxyClient,
      'newapi.example.com',
      'qwen3.8-omni-flash',
    ).complete(watch);
    expect(openai.calls[0]!.body.messages[1].content[1]).toEqual({
      type: 'video_url',
      video_url: { url: `data:video/mp4;base64,${Buffer.from('mp4').toString('base64')}` },
    });
    expect(openai.calls[0]!.body.modalities).toEqual(['text']);
    // Images alone do not ask for modalities
    const still = new FakeProxy({ choices: [{ message: { content: '{}' } }] });
    await new OpenAiAdapter(still as unknown as ProxyClient, 'api.openai.com', 'gpt-x').complete(req);
    expect(still.calls[0]!.body).not.toHaveProperty('modalities');

    const gemini = new FakeProxy({ candidates: [{ content: { parts: [{ text: '{}' }] } }] });
    await new GeminiAdapter(
      gemini as unknown as ProxyClient,
      'generativelanguage.googleapis.com',
      'g',
    ).complete(watch);
    expect(gemini.calls[0]!.body.contents[0].parts[1].inline_data.mime_type).toBe('video/mp4');

    const anthropic = new FakeProxy({ content: [] });
    await expect(
      new AnthropicAdapter(anthropic as unknown as ProxyClient, 'api.anthropic.com', 'c').complete(watch),
    ).rejects.toMatchObject({ retryable: false });
    expect(anthropic.calls).toHaveLength(0);
  });

  it('streams every provider: four times the configured idle timeout (RIDEO_LLM_TIMEOUT_SEC), else the default, in all', async () => {
    const replies = {
      openai: { choices: [{ message: { content: '{}' } }] },
      gemini: { candidates: [{ content: { parts: [{ text: '{}' }] } }] },
      anthropic: { content: [{ type: 'text', text: '}' }] },
    } as const;
    for (const provider of ['openai', 'gemini', 'anthropic'] as const) {
      const proxy = new FakeProxy(replies[provider]);
      const endpoint = { provider, domain: 'ai.example.com', model: 'm' };
      await createAdapter(proxy as unknown as ProxyClient, endpoint, 600_000).complete(req);
      await createAdapter(proxy as unknown as ProxyClient, endpoint).complete(req);
      expect(
        proxy.calls.map((c) => c.timeoutMs),
        provider,
      ).toEqual([2_400_000, 720_000]);
    }
  });
});

class ScriptedAdapter implements LlmAdapter {
  readonly provider = 'fake';
  readonly model = 'fake-1';
  calls: LlmRequest[] = [];
  constructor(private readonly answers: string[]) {}
  async complete(r: LlmRequest) {
    this.calls.push(r);
    return { text: this.answers[Math.min(this.calls.length - 1, this.answers.length - 1)]! };
  }
}

describe('the screenplay reviewer (docs/design/ai-review.md#how-a-review-runs)', () => {
  it('knows that scenes are split into shots later, so it judges moments, not scene lengths', () => {
    const prompt = SYSTEM_PROMPTS['screenplay.review'];
    expect(prompt).toContain('A shot planner splits every scene into shots of "video.shotSeconds" later');
    expect(prompt).toContain("never the scene's length, and do not ask for shots in the screenplay");
    expect(VIDEO_MODEL_FACTS.weaknesses).toContain(
      'one take longer than ten seconds: it drifts and cuts itself (scenes are split into shorter shots)',
    );
  });

  it('knows which beats production writes later, and judges them as an outline', () => {
    const scene = {
      id: newId('scene'),
      index: 0,
      beatId: null,
      heading: 'EXT. BEACH - MORNING',
      location: 'Beach',
      timeOfDay: 'morning',
      summary: 'They arrive.',
      action: 'They walk to the water.',
      dialogue: [],
      characterIds: [],
      locationId: null,
      elementIds: [],
      estDurationSec: 30,
      continuity: '',
    };
    const beats = [0, 1, 2].map((index) => ({
      id: newId('beat'),
      index,
      title: `Beat ${index + 1}`,
      summary: 'They swim.',
      purpose: 'setup',
      estDurationSec: 30,
      sceneId: index === 0 ? scene.id : null,
    }));
    const docs = f.docs({ screenplay: f.screenplay({ outline: beats, scenes: [scene] }) });
    const input = screenplayReviewInput(docs, { shotSeconds: { min: 2, max: 10 }, ...VIDEO_MODEL_FACTS });
    expect(input.screenplay.outline.map((b) => b.written)).toEqual([true, false, false]);
    expect(SYSTEM_PROMPTS['screenplay.review']).toContain('never ask for them to be written now');
  });

  it('reads beats and summaries whole, and cuts a long action at a sentence, never in a word', () => {
    // docs/design/ai-review.md#how-a-review-runs: a beat cut at 1,500 characters read as "truncated mid-sentence"
    const long = `${'Sammy walks on. '.repeat(120)}And the monkeys offer the next stage of the climb.`;
    expect(long.length).toBeGreaterThan(1500);
    const scene = {
      id: newId('scene'),
      index: 0,
      beatId: null,
      heading: 'EXT. CLEARING - DAY',
      location: 'Clearing',
      timeOfDay: 'day',
      summary: 'They meet.',
      action: `${'Pip copies Sammy. '.repeat(400)}The end.`,
      dialogue: [],
      characterIds: [],
      locationId: null,
      elementIds: [],
      estDurationSec: 30,
      continuity: '',
    };
    const beat = {
      id: newId('beat'),
      index: 0,
      title: 'The Funny Little Dance',
      summary: long,
      purpose: 'turn',
      estDurationSec: 25,
      sceneId: scene.id,
    };
    const docs = f.docs({
      screenplay: f.screenplay({ outline: [beat], scenes: [scene] }),
      characters: { [f.character().id]: f.character({ summary: 'Pip is small. '.repeat(100) }) },
    });
    const input = screenplayReviewInput(docs, { shotSeconds: { min: 2, max: 10 }, ...VIDEO_MODEL_FACTS });
    expect(input.screenplay.outline[0]!.summary).toBe(long);
    expect(input.cast[0]!.summary).toHaveLength(1400);
    const action = input.screenplay.scenes[0]!.action;
    expect(action.length).toBeLessThanOrEqual(6004);
    expect(action.endsWith('Pip copies Sammy. […]')).toBe(true);
    expect(forReview('One two three', 7)).toBe('One two […]');
    expect(forReview('Short.', 100)).toBe('Short.');
  });
});

describe('structured tasks', () => {
  it('extracts JSON from fences and prose', () => {
    expect(extractJson('```json\n{"x":1}\n```')).toEqual({ x: 1 });
    expect(extractJson('Sure! {"y":[1,2]} Hope that helps.')).toEqual({ y: [1, 2] });
    expect(() => extractJson('no json here')).toThrow();
  });

  it('reads a bare array as the object it stands for (docs/design/ai-gateway.md#structured-tasks)', async () => {
    // The object it holds, then the object's only list: the consistency judge's frames, answered without their key
    expect(objectsFromArray(ClipPlanOutputSchema, [{ shots: [] }])).toEqual([
      { shots: [] },
      { shots: [{ shots: [] }] },
    ]);
    const frames = [
      { index: 0, characters: [{ name: 'Sammy', present: true, identityScore: 0.9, issues: [] }] },
    ];
    const candidates = objectsFromArray(JudgeOutputSchema, frames);
    expect(candidates).toEqual([frames[0], { frames }]);
    expect(candidates.map((c) => JudgeOutputSchema.safeParse(c).success)).toEqual([false, true]);
    // Nothing to read: not an array, or a schema without exactly one list
    expect(objectsFromArray(JudgeOutputSchema, { frames })).toEqual([]);
    expect(objectsFromArray(FeedbackSceneOutputSchema, [1, 2])).toEqual([]);
    // Through a task, with no repair call
    const scripted = new ScriptedAdapter([JSON.stringify(frames)]);
    const out = await new LlmTasks(scripted, scripted).run('consistency.judge', JudgeOutputSchema, {});
    expect(out.frames[0]!.characters[0]!.identityScore).toBe(0.9);
    expect(scripted.calls).toHaveLength(1);
  });

  it('reads judged frames numbered frameIndex, or by their place (docs/design/ai-gateway.md#structured-tasks)', async () => {
    // qwen4-max's answer for three hiking-film takes (December 11, 2026): a bare array, its frames numbered frameIndex
    const verdict = (characterId: string) => ({
      characterId,
      present: true,
      identityScore: 0.95,
      outfitScore: 0.95,
      issues: [],
    });
    const answer = [0, 1, 2].map((frameIndex) => ({
      frameIndex,
      characters: [verdict('chr_sammy'), verdict('chr_rosie')],
      elements: [],
      physics: { score: 0.9, issues: [] },
      continuity: null,
      extras: [],
      others: [],
      duplicates: [],
    }));
    const scripted = new ScriptedAdapter([JSON.stringify(answer, null, 2)]);
    const out = await new LlmTasks(scripted, scripted).run('consistency.judge', JudgeOutputSchema, {});
    expect(out.frames.map((f) => f.index)).toEqual([0, 1, 2]);
    expect(out.frames[2]!.characters.map((c) => c.identityScore)).toEqual([0.95, 0.95]);
    expect(out.frames[0]!.continuity).toBeUndefined();
    expect(scripted.calls).toHaveLength(1);
    // A frame with no number takes its place; a number given wins over the place
    const unnumbered = JudgeOutputSchema.parse({
      frames: [
        { characters: [] },
        { frameIndex: 0, characters: [] },
        { index: 1, frameIndex: 0, characters: [] },
      ],
    });
    expect(unnumbered.frames.map((f) => f.index)).toEqual([0, 0, 1]);
  });

  it('repairs invalid output once, then fails with llm_invalid_output', async () => {
    const good = JSON.stringify({ shots: [{ description: 'Wide', durationSec: 5 }] });
    const repaired = new ScriptedAdapter(['{"shots": []}', good]);
    const tasks = new LlmTasks(repaired, repaired);
    const out = await tasks.run('clip.plan', ClipPlanOutputSchema, { scene: {} });
    expect(out.shots[0]!.description).toBe('Wide');
    expect(repaired.calls).toHaveLength(2);
    expect((repaired.calls[1]!.parts.at(-1) as { text: string }).text).toContain('did not match');
    expect(repaired.calls[0]!.system).toBe(SYSTEM_PROMPTS['clip.plan']);

    const broken = new ScriptedAdapter(['nope', 'still nope']);
    const log = { info: vi.fn(), warn: vi.fn() };
    await expect(
      new LlmTasks(broken, broken, { log }).run('clip.plan', ClipPlanOutputSchema, {}),
    ).rejects.toMatchObject({ code: 'llm_invalid_output', retryable: true });
    // Both failures are logged with the answer's start
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ task: 'clip.plan', answer: 'nope' }),
      'LLM output invalid, repairing',
    );
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ task: 'clip.plan', answer: 'still nope' }),
      'LLM output invalid after its repair',
    );
  });

  it('logs and counts an answer its token limit cut, then repairs it (docs/design/ai-gateway.md#reasoning)', async () => {
    const good = JSON.stringify({ shots: [{ description: 'Wide', durationSec: 5 }] });
    const calls: LlmRequest[] = [];
    const answers = [{ text: '{"shots": [{"description": "Wi', cut: true }, { text: good }];
    const adapter: LlmAdapter = {
      provider: 'fake',
      model: 'fake-1',
      complete: async (r: LlmRequest) => {
        calls.push(r);
        return answers[calls.length - 1]!;
      },
    };
    const metrics = new Metrics();
    const warn = vi.fn();
    const out = await new LlmTasks(adapter, adapter, { metrics, log: { info: vi.fn(), warn } }).run(
      'clip.plan',
      ClipPlanOutputSchema,
      { scene: {} },
    );
    expect(out.shots[0]!.description).toBe('Wide');
    expect(calls).toHaveLength(2);
    expect(metrics.llmCutAnswers.get({ task: 'clip.plan' })).toBe(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ task: 'clip.plan', model: 'fake-1' }),
      'LLM answer cut at its token limit',
    );
  });

  it('repairs a review that leaves out a score it must give, and fails when the repair leaves it out too', async () => {
    const picture = [
      'storytelling',
      'continuity',
      'character',
      'temporal',
      'physics',
      'realism',
      'cinematography',
      'editing',
    ];
    const full = JSON.stringify({ scores: Object.fromEntries(picture.map((d) => [d, 6])), summary: 'Seen.' });
    // fp56: the picture's scores as a list read as none, and the scene was scored on its sound alone
    const listed = JSON.stringify({
      scores: picture.map((dimension) => ({ dimension, score: 6 })),
      summary: 'Seen.',
    });
    const metrics = new Metrics();
    const repaired = new ScriptedAdapter([listed, full]);
    const out = await new LlmTasks(repaired, repaired, { metrics }).run(
      'feedback.scene',
      FeedbackSceneOutputSchema,
      {},
    );
    expect(out.scores).toMatchObject({ storytelling: 6, editing: 6 });
    expect(repaired.calls).toHaveLength(2);
    const ask = (repaired.calls[1]!.parts.at(-1) as { text: string }).text;
    expect(ask).toContain('did not match');
    expect(ask).toContain('scores.storytelling: Required');

    const partial = JSON.stringify({
      scores: { ...Object.fromEntries(picture.map((d) => [d, 6])), physics: null },
    });
    const stillPartial = new ScriptedAdapter([partial, partial]);
    await expect(
      new LlmTasks(stillPartial, stillPartial, { metrics }).run(
        'feedback.scene',
        FeedbackSceneOutputSchema,
        {},
      ),
    ).rejects.toMatchObject({
      code: 'llm_invalid_output',
      retryable: true,
      message: expect.stringContaining('physics'),
    });
    expect(metrics.llmCalls.get({ task: 'feedback.scene', status: 'invalid' })).toBe(1);
    expect(metrics.llmCalls.get({ task: 'feedback.scene', status: 'ok' })).toBe(1);
  });

  it('makes a call again while the provider turns it away for load, and only then', async () => {
    const good = JSON.stringify({ shots: [{ description: 'Wide', durationSec: 5 }] });
    const problem = (code: string) =>
      JSON.stringify({ type: `urn:mm-gateway:problem:${code}`, code, title: code, status: 503 });
    class FlakyAdapter implements LlmAdapter {
      readonly provider = 'fake';
      readonly model = 'fake-1';
      calls = 0;
      constructor(private readonly failures: Error[]) {}
      async complete() {
        this.calls++;
        const err = this.failures.shift();
        if (err) throw err;
        return { text: good };
      }
    }
    const metrics = new Metrics();
    const info = vi.fn();
    const retry = { retries: 3, baseMs: 1, maxMs: 50 };
    const overloaded = new FlakyAdapter([
      new LlmError('503', 503, true, 'system cpu overloaded'),
      new LlmError('429', 429, true, '', 30),
      Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }),
    ]);
    const tasks = new LlmTasks(overloaded, overloaded, { metrics, log: { info }, retry });
    const started = Date.now();
    expect((await tasks.run('clip.plan', ClipPlanOutputSchema, {})).shots).toHaveLength(1);
    expect(overloaded.calls).toBe(4);
    expect(Date.now() - started).toBeGreaterThanOrEqual(30); // the 429's Retry-After
    expect(metrics.llmRetries.get({ task: 'clip.plan', status: '503' })).toBe(1);
    expect(metrics.llmRetries.get({ task: 'clip.plan', status: '429' })).toBe(1);
    expect(metrics.llmRetries.get({ task: 'clip.plan', status: 'ECONNRESET' })).toBe(1);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ task: 'clip.plan', status: '503', attempt: 1 }),
      'LLM call turned away; retrying',
    );

    // gives up after its retries with the provider's error
    const down = new FlakyAdapter(Array.from({ length: 5 }, () => new LlmError('502', 502, true)));
    await expect(
      new LlmTasks(down, down, { retry }).run('clip.plan', ClipPlanOutputSchema, {}),
    ).rejects.toMatchObject({
      status: 502,
    });
    expect(down.calls).toBe(4);
    // ...and does not repeat what waiting does not fix
    for (const err of [
      new LlmError('400', 400, false),
      new LlmError('504', 504, true),
      new LlmError('503', 503, true, problem('provider_not_configured')),
    ]) {
      const once = new FlakyAdapter([err]);
      await expect(
        new LlmTasks(once, once, { retry }).run('clip.plan', ClipPlanOutputSchema, {}),
      ).rejects.toBe(err);
      expect(once.calls).toBe(1);
    }
    // A call that timed out or lost its connection is not repeated at once, but the job runs again
    for (const [err, message] of [
      [new DOMException('the model sent nothing for 600 s', 'TimeoutError'), 'did not answer in time'],
      [
        Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } }),
        'UND_ERR_HEADERS_TIMEOUT',
      ],
    ] as const) {
      const once = new FlakyAdapter([err as Error]);
      await expect(
        new LlmTasks(once, once, { retry }).run('clip.plan', ClipPlanOutputSchema, {}),
      ).rejects.toMatchObject({
        code: 'llm_error',
        retryable: true,
        message: expect.stringContaining(message),
      });
      expect(once.calls).toBe(1);
    }
    // mm-gateway's own load problems are worth waiting for, its 502 for a failed upstream too
    const busy = new FlakyAdapter([
      new LlmError('503', 503, true, problem('upstream_error')),
      new LlmError('502', 502, true, problem('generation_service_error')),
    ]);
    await new LlmTasks(busy, busy, { retry }).run('clip.plan', ClipPlanOutputSchema, {});
    expect(busy.calls).toBe(3);
    // a cancelled job stops waiting
    const controller = new AbortController();
    const slow = new FlakyAdapter([new LlmError('503', 503, true)]);
    const pending = new LlmTasks(slow, slow, { retry: { retries: 3, baseMs: 10_000, maxMs: 60_000 } }).run(
      'clip.plan',
      ClipPlanOutputSchema,
      {},
      { signal: controller.signal },
    );
    setTimeout(() => controller.abort(), 20);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('does not call a paused endpoint: the call fails at once and tells the job when to try again (outages)', async () => {
    const plan = JSON.stringify({ shots: [] });
    /** Answers from a script: an Error is thrown, a string is the answer. */
    class Scripted implements LlmAdapter {
      readonly provider = 'openai';
      readonly model = 'qwen3.8-max';
      readonly endpoint = 'newapi.example.org';
      calls = 0;
      constructor(private readonly script: (Error | string)[]) {}
      async complete() {
        this.calls++;
        const next = this.script.shift() ?? plan;
        if (next instanceof Error) throw next;
        return { text: next };
      }
    }
    const overloaded = () => new LlmError('503', 503, true, 'system cpu overloaded');
    const metrics = new Metrics();
    const pauses = new EndpointPauses({ ...DEFAULT_PAUSES, failures: 3 }, { metrics });
    const retry = { retries: 5, baseMs: 1, maxMs: 1 };
    const busy = new Scripted([overloaded(), overloaded(), overloaded(), overloaded()]);
    const err = await new LlmTasks(busy, busy, { metrics, pauses, retry })
      .run('clip.plan', ClipPlanOutputSchema, {})
      .catch((e) => e);
    // The third failure paused it: the fourth try was not made
    expect(busy.calls).toBe(3);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({
      code: 'llm_error',
      retryable: true,
      message:
        'clip.plan: newapi.example.org/qwen3.8-max is paused after 3 failed calls in a row; next try in 30 s',
      hint: { retryAfterMs: expect.any(Number), sparesAttempt: true },
    });
    expect(err.hint.retryAfterMs).toBeGreaterThan(29_000);
    expect(metrics.llmCalls.get({ task: 'clip.plan', status: 'paused' })).toBe(1);
    expect(metrics.llmPaused.get({ endpoint: 'newapi.example.org/qwen3.8-max' })).toBe(1);
    // Another task on the same endpoint is not called either
    const judge = new Scripted([]);
    await expect(
      new LlmTasks(judge, judge, { pauses, retry }).run('clip.plan', ClipPlanOutputSchema, {}),
    ).rejects.toMatchObject({ hint: { sparesAttempt: true } });
    expect(judge.calls).toBe(0);

    // Any answer, even a 400, is not a failure: it resets the count; timeouts and stream errors are failures
    const mixed = new Scripted([
      overloaded(),
      new LlmError('400', 400, false, 'bad request'),
      Object.assign(new Error('the model sent nothing for 600 s'), { name: 'TimeoutError' }),
      new LlmError('openai via mm-gateway proxy streamed an error', undefined, true),
    ]);
    const fresh = new EndpointPauses({ ...DEFAULT_PAUSES, failures: 2 });
    const tasks = new LlmTasks(mixed, mixed, { pauses: fresh, retry });
    await expect(tasks.run('clip.plan', ClipPlanOutputSchema, {})).rejects.toMatchObject({
      code: 'llm_error',
    });
    expect(fresh.admit('newapi.example.org/qwen3.8-max')).toEqual({ ok: true });
    await expect(tasks.run('clip.plan', ClipPlanOutputSchema, {})).rejects.toMatchObject({ retryable: true });
    await expect(tasks.run('clip.plan', ClipPlanOutputSchema, {})).rejects.toMatchObject({ retryable: true });
    expect(fresh.admit('newapi.example.org/qwen3.8-max')).toMatchObject({ ok: false, failures: 2 });
  });

  it('watches videos with the audio-visual model and its listening prompt, and only with it', async () => {
    const text = new ScriptedAdapter([JSON.stringify({ scores: PICTURE, summary: 's' })]);
    const omni = new ScriptedAdapter([
      JSON.stringify({ speech: [{ text: 'Hello', speaker: 'Rosie' }], music: 'no', score: 0.9 }),
      JSON.stringify({
        scores: { dialogue: 6 },
        summary: 's',
        transcript: [{ time: 1, speaker: 'Rosie', text: 'Hi' }],
      }),
    ]);
    const tasks = new LlmTasks(text, text, { omni });
    const heard = await tasks.checkSound(
      {
        shot: { description: 'd', action: 'a', place: 'p', durationSec: 5 },
        lines: [{ character: 'Rosie', voice: 'a young female voice', line: 'Hello' }],
        cast: [],
        music: false,
      },
      Buffer.from('mp4'),
    );
    expect(heard).toMatchObject({ speech: [{ text: 'Hello', speaker: 'Rosie' }], music: false, score: 0.9 });
    expect(omni.calls[0]!.system).toMatch(/^rideo-task: sound\.check/);
    expect(omni.calls[0]!.parts.find((p) => p.type === 'video')).toMatchObject({ mime: 'video/mp4' });
    const scene = await tasks.feedbackListen({} as never, Buffer.from('mp4'));
    expect(scene.transcript).toEqual([{ time: 1, speaker: 'Rosie', text: 'Hi' }]);
    expect(omni.calls[1]!.system).toMatch(/^rideo-task: feedback\.listen/);
    expect(omni.calls[1]!.system).toContain('Another reviewer judges the picture');
    expect(text.calls).toHaveLength(0);
    // Strips still go to the vision model with the prompt that cannot hear
    await tasks.feedbackScene({} as never, [{ label: '0: C1·S1', data: Buffer.from('jpg') }]);
    expect(text.calls[0]!.system).toContain('You cannot hear the sound.');
    await expect(new LlmTasks(text, text).checkSound({} as never, Buffer.from('mp4'))).rejects.toMatchObject({
      code: 'llm_error',
      retryable: false,
    });
  });

  it('asks the version 2 writer for complete outfits and for places and props without characters', () => {
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain('Each wardrobe entry is a complete outfit');
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain(
      'the first is what the character wears most of the film',
    );
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain('with no character in it');
  });

  it('reads Retry-After in seconds or as a date', () => {
    const answer = (value: string) => new Response('', { status: 503, headers: { 'retry-after': value } });
    expect(retryAfterOf(answer('2'))).toBe(2000);
    expect(retryAfterOf(answer(new Date(Date.now() + 5000).toUTCString()))).toBeGreaterThan(3000);
    expect(retryAfterOf(answer('soon'))).toBeUndefined();
    expect(retryAfterOf(new Response('', { status: 503 }))).toBeUndefined();
  });

  it('routes image tasks to the vision adapter with labelled parts', async () => {
    const text = new ScriptedAdapter(['{}']);
    const vision = new ScriptedAdapter([JSON.stringify({ frames: [{ index: 0, characters: [] }] })]);
    await new LlmTasks(text, vision).judge(
      {
        characters: [{ id: 'chr_x', name: 'X', identity: '', referenceCount: 1 }],
        frameCount: 1,
        shotDescription: '',
      },
      new Map([['chr_x', [Buffer.from('r')]]]),
      [Buffer.from('f')],
    );
    expect(text.calls).toHaveLength(0);
    const labels = vision.calls[0]!.parts.filter((p) => p.type === 'text').map(
      (p) => (p as { text: string }).text,
    );
    expect(labels.slice(1)).toEqual(['Reference images for character chr_x (X):', 'Candidate frame 0:']);
  });
});

describe('fallback endpoints (docs/design/ai-gateway.md#outages)', () => {
  const answer = '{"frames":[{"index":0,"characters":[]}]}';
  const ask = (tasks: LlmTasks) =>
    tasks.judge({ characters: [], frameCount: 1, shotDescription: 'x' } as never, new Map(), [
      Buffer.from('png'),
    ]);
  const adapter = (model: string, complete: (r: LlmRequest) => Promise<{ text: string }>) => ({
    provider: 'openai',
    model,
    endpoint: `${model}.example`,
    complete,
  });
  const text = adapter('text', async () => ({ text: '{}' }));
  const retry = { retries: 1, baseMs: 1, maxMs: 1 };

  it('sends a call its endpoint turns away, or a paused endpoint’s, to the family’s fallback', async () => {
    const metrics = new Metrics();
    const seen: string[] = [];
    const overloaded = adapter('primary', async () => {
      seen.push('primary');
      throw new LlmError('503', 503, true, 'system cpu overloaded');
    });
    const fallback = adapter('fallback', async () => {
      seen.push('fallback');
      return { text: answer };
    });
    const pauses = new EndpointPauses({ ...DEFAULT_PAUSES, failures: 2, baseMs: 60_000 }, { metrics });
    const tasks = new LlmTasks(text, overloaded, { metrics, retry, pauses, fallbacks: { vision: fallback } });
    // Turned away after its retries: the fallback answers
    expect(await ask(tasks)).toBeTruthy();
    expect(seen).toEqual(['primary', 'primary', 'fallback']);
    // Now paused: the fallback answers without a call to it
    seen.length = 0;
    await ask(tasks);
    expect(seen).toEqual(['fallback']);
    expect(metrics.llmFallbacks.get({ task: 'consistency.judge' })).toBe(2);
    // Another family has no fallback: its error as before
    const lonely = new LlmTasks(overloaded, overloaded, { retry, fallbacks: { vision: fallback } });
    await expect(lonely.reviewScreenplay({} as never)).rejects.toMatchObject({ status: 503 });
  });

  it('keeps an invalid answer or a refusal on its endpoint: only load goes to the fallback', async () => {
    const metrics = new Metrics();
    const seen: string[] = [];
    const fallback = adapter('fallback', async () => {
      seen.push('fallback');
      return { text: answer };
    });
    const garbled = adapter('primary', async () => ({ text: 'not json' }));
    await expect(
      ask(new LlmTasks(text, garbled, { metrics, retry, fallbacks: { vision: fallback } })),
    ).rejects.toMatchObject({ code: 'llm_invalid_output' });
    const refusing = adapter('primary', async () => {
      throw new LlmError('400', 400, false, '{"error":{"code":"data_inspection_failed"}}');
    });
    await expect(
      ask(new LlmTasks(text, refusing, { metrics, retry, fallbacks: { vision: fallback } })),
    ).rejects.toMatchObject({ code: 'llm_refused' });
    expect(seen).toEqual([]);
    expect(metrics.llmFallbacks.get({ task: 'consistency.judge' })).toBe(0);
  });
});

describe('who watches video (docs/design/ai-review.md#takes-watched-whole)', () => {
  const answering = (
    model: string,
    answer: object,
    calls: { model: string; req: LlmRequest }[],
  ): LlmAdapter => ({
    provider: 'openai',
    model,
    endpoint: `${model}.example`,
    complete: async (req) => {
      calls.push({ model, req });
      return { text: JSON.stringify(answer) };
    },
  });
  const watch = { overall: 8, motion: 0.9, physics: 0.9, action: 0.9, camera: 0.8, identity: 0.9 };
  const input = {
    shot: { description: 'x', action: '', camera: 'wide', durationSec: 5, place: '', endState: '' },
    cast: [],
    absent: [],
    castOnly: false,
    watching: 'video' as const,
    durationSec: 5,
  };

  it('sends the whole take to the vision model, with the cast references before it', async () => {
    const calls: { model: string; req: LlmRequest }[] = [];
    const vision = answering('vision-x', watch, calls);
    const tasks = new LlmTasks(vision, vision, { omni: answering('omni-x', watch, calls) });
    const { out, via, model } = await tasks.watchTake(
      input,
      [{ name: 'Rosie', data: Buffer.from('png') }],
      Buffer.from('mp4'),
    );
    expect({ via, model, motion: out.motion }).toEqual({ via: 'vision', model: 'vision-x', motion: 0.9 });
    expect(calls.map((c) => c.model)).toEqual(['vision-x']);
    expect(calls[0]!.req.parts.map((p) => p.type)).toEqual(['text', 'text', 'image', 'text', 'video']);
    expect(calls[0]!.req.system.startsWith('rideo-task: take.watch')).toBe(true);
  });

  it('lets the audio-visual model watch once the vision model refuses video, and remembers it', async () => {
    const calls: { model: string; req: LlmRequest }[] = [];
    const refusing: LlmAdapter = {
      provider: 'openai',
      model: 'vision-x',
      complete: async (req) => {
        calls.push({ model: 'vision-x', req });
        if (req.parts.some((p) => p.type === 'video'))
          throw new LlmError('400', 400, false, '{"error":"unsupported content type: video_url"}');
        return { text: JSON.stringify({ scores: PICTURE, summary: 'frames only' }) };
      },
    };
    const tasks = new LlmTasks(refusing, refusing, { omni: answering('omni-x', watch, calls) });
    const first = await tasks.watchTake(input, [], Buffer.from('mp4'));
    expect(first.via).toBe('omni');
    await tasks.watchTake(input, [], Buffer.from('mp4'));
    expect(calls.map((c) => c.model)).toEqual(['vision-x', 'omni-x', 'omni-x']);
    expect(tasks.watcher).toBe('omni');
    // A scene review then sees the strips alone, from the vision model
    const scene = await tasks.feedbackScene(
      { shots: [] } as never,
      [{ label: '0', data: Buffer.from('jpg') }],
      undefined,
      Buffer.from('mp4'),
    );
    expect(scene.watched).toBe('frames');
    expect(calls.at(-1)!.req.parts.some((p) => p.type === 'video')).toBe(false);
  });

  it('watches a scene as one video with its strips', async () => {
    const calls: { model: string; req: LlmRequest }[] = [];
    const vision = answering('vision-x', { scores: { ...PICTURE, continuity: 6 }, summary: 'ok' }, calls);
    const tasks = new LlmTasks(vision, vision);
    const out = await tasks.feedbackScene(
      { shots: [] } as never,
      [{ label: '0', data: Buffer.from('jpg') }],
      undefined,
      Buffer.from('mp4'),
    );
    expect(out.watched).toBe('video');
    const parts = calls[0]!.req.parts;
    expect(parts.filter((p) => p.type === 'video')).toHaveLength(1);
    expect(JSON.parse((parts[0] as { text: string }).text.replace(/^INPUT:\n/, ''))).toMatchObject({
      watching: true,
    });
  });

  it('reviews scenes and the film with the anchored rubric when the project asks for it (docs/design/feedback.md#the-yardstick)', async () => {
    const calls: { model: string; req: LlmRequest }[] = [];
    const vision = answering('vision-x', { scores: PICTURE, summary: 'ok' }, calls);
    const tasks = new LlmTasks(vision, vision);
    const strips = [{ label: '0', data: Buffer.from('jpg') }];
    await tasks.feedbackScene({ shots: [] } as never, strips);
    await tasks.feedbackScene({ shots: [] } as never, strips, undefined, undefined, 'anchored');
    await tasks.feedbackFilm({} as never, undefined, 'anchored');
    await tasks.feedbackFilm({} as never);
    const systems = calls.map((c) => c.req.system);
    expect(systems[0]).toBe(SYSTEM_PROMPTS['feedback.scene']);
    expect(systems[1]).toBe(SYSTEM_PROMPTS_ANCHORED['feedback.scene']);
    expect(systems[2]).toBe(SYSTEM_PROMPTS_ANCHORED['feedback.film']);
    expect(systems[3]).toBe(SYSTEM_PROMPTS['feedback.film']);
    // The same task markers, so the gateway's routing and the mock see the same tasks
    expect(systems[1]).toMatch(/^rideo-task: feedback\.scene\n/);
    expect(systems[2]).toMatch(/^rideo-task: feedback\.film\n/);
    // The scale is anchored, the scores follow from the issues, and the measured picture counts as seen
    expect(systems[1]).toContain('8 = good, with a flaw or two that a general audience does not notice');
    expect(systems[1]).toContain('a dimension with a major issue scores 7 or less');
    expect(systems[1]).toContain('"soft" lists shots whose picture is a blow-up');
    expect(systems[2]).toContain('The other six are computed from the scenes');
  });
});
