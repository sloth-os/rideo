import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ClipPlanOutputSchema,
  CoverageHearOutputSchema,
  CoverageLocateOutputSchema,
  FeedbackSceneOutputSchema,
  FocusOutputSchema,
  FrameCaptionOutputSchema,
  INPUT_PREFIX,
  JUDGE_FRAME_LABEL,
  JUDGE_REFERENCE_LABEL,
  JudgeOutputSchema,
  ScorePlanOutputSchema,
  ScreenplayGenerateOutputSchema,
  ScreenplayReviseOutputSchema,
  SfxPlanOutputSchema,
  SoundCheckOutputSchema,
  StageReviewOutputSchema,
  TakeWatchOutputSchema,
  ThumbnailPickOutputSchema,
  TranslateOutputSchema,
} from '@rideo/shared';
import { Configuration, ImagesApi, MetaApi } from '@sloth-os/mm-gateway-ts';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { isAxiosError } from 'axios';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RunningMockGateway, startMockGateway } from '../src';
import { synthesizeFrame } from '../src/media';
import { encodePng } from '../src/png';
import { signatureColor } from '../src/signature';

const spec = JSON.parse(
  readFileSync(join(import.meta.dirname, '../openapi/mm-gateway.openapi.json'), 'utf8'),
);
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: 'mmg', components: spec.components });

function expectSchema(name: string, data: unknown) {
  const validate = ajv.getSchema(`mmg#/components/schemas/${name}`)!;
  const ok = validate(data);
  if (!ok)
    throw new Error(
      `${name} invalid: ${ajv.errorsText(validate.errors)}\n${JSON.stringify(data).slice(0, 500)}`,
    );
}

let gw: RunningMockGateway;

beforeAll(async () => {
  gw = await startMockGateway({ latencyMs: 40, apiKey: 'test-key' });
});
afterAll(async () => {
  await gw.close();
});

const auth = { authorization: 'Bearer test-key', 'content-type': 'application/json' };

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${gw.url}${path}`, {
    method: 'POST',
    headers: { ...auth, ...headers },
    body: JSON.stringify(body),
  });
  return { res, json: (await res.json()) as any };
}

async function waitTask(path: string): Promise<any> {
  for (let i = 0; i < 400; i++) {
    const res = await fetch(`${gw.url}${path}`, { headers: auth });
    const json = (await res.json()) as any;
    if (['succeeded', 'failed', 'cancelled', 'expired'].includes(json.status)) return json;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('task did not finish');
}

async function chat(task: string, input: unknown, extra: object[] = []) {
  const { json } = await post('/proxy/api.openai.com/v1/chat/completions', {
    model: 'gpt-test',
    messages: [
      { role: 'system', content: `rideo-task: ${task}\nReturn JSON.` },
      {
        role: 'user',
        content: [{ type: 'text', text: `${INPUT_PREFIX}${JSON.stringify(input)}` }, ...extra],
      },
    ],
  });
  return JSON.parse(json.choices[0].message.content);
}

describe('public contract', () => {
  it('lists models and limits per modality', async () => {
    const models = (await (
      await fetch(`${gw.url}/v1/models?modality=video`, { headers: auth })
    ).json()) as any;
    expectSchema('ModelListResponse', models);
    expect(models.data.map((m: any) => m.id)).toEqual([
      'mock-video-v1',
      'mock-video-lite-v1',
      'mock-wan3-v1',
      'mock-happywan-v1',
      'mock-multishot-v1',
      'mock-enhance-v1',
      'mock-segment-v1',
      'mock-performance-v1',
      'mock-lipsync-v1',
    ]);
    const limits = (await (await fetch(`${gw.url}/v1/models/limits`, { headers: auth })).json()) as any;
    expectSchema('ModelLimitsListResponse', limits);
    expect(limits.data.find((m: any) => m.id === 'mock-video-v1').limits.max_duration_seconds).toBe(10);
    // Wan 3.0's limits (docs/design/continuity.md#prompts-version-2)
    expect(limits.data.find((m: any) => m.id === 'mock-wan3-v1').limits).toMatchObject({
      max_duration_seconds: 30,
      max_shots: 8,
      exclusive_frames_and_references: true,
      supports_negative_prompt: false,
    });
    // HappyWan's: a whole scene from its references (docs/design/multi-shot.md#reference-mode)
    expect(limits.data.find((m: any) => m.id === 'mock-happywan-v1').limits).toMatchObject({
      max_duration_seconds: 45,
      max_shots: 59,
      max_input_images: 50,
      exclusive_frames_and_references: true,
    });
    // a segmentation model (docs/design/editor.md#segmentation-masks-remove-the-background)
    expect(limits.data.find((m: any) => m.id === 'mock-segment-v1').limits.supports_segmentation).toBe(true);
    // a performance model (docs/design/performance.md#mock-gateway)
    expect(limits.data.find((m: any) => m.id === 'mock-performance-v1').limits).toMatchObject({
      supports_performance: true,
      supports_first_frame: true,
      supports_reference_video: true,
    });
  });

  it('runs an image task with Location, ETag and 304 revalidation', async () => {
    const { res, json } = await post('/v1/images', {
      input: [{ type: 'text', text: 'a lighthouse at night' }],
      parameters: { dimensions: { width: 128, height: 96 }, output_count: 1 },
    });
    expect(res.status).toBe(202);
    expect(res.headers.get('location')).toBe(`${gw.url}/v1/images/${json.id}`);
    expectSchema('ImageTaskResponse', json);
    const done = await waitTask(`/v1/images/${json.id}`);
    expectSchema('ImageTaskResponse', done);
    expect(done.status).toBe('succeeded');
    const png = Buffer.from(await (await fetch(done.outputs[0].uri)).arrayBuffer());
    expect(png.readUInt32BE(0)).toBe(0x89504e47);
    const first = await fetch(`${gw.url}/v1/images/${json.id}`, { headers: auth });
    const again = await fetch(`${gw.url}/v1/images/${json.id}`, {
      headers: { ...auth, 'if-none-match': first.headers.get('etag')! },
    });
    expect(again.status).toBe(304);
  });

  it('runs video and music tasks that produce real media', async () => {
    const { json } = await post('/v1/videos', {
      input: [{ type: 'text', text: 'waves' }],
      parameters: { duration_seconds: 2, dimensions: { width: 160, height: 96 }, include_audio: true },
    });
    const video = await waitTask(`/v1/videos/${json.id}`);
    expectSchema('VideoTaskResponse', video);
    const mp4 = Buffer.from(await (await fetch(video.outputs[0].uri)).arrayBuffer());
    expect(mp4.subarray(4, 8).toString()).toBe('ftyp');
    const music = await post('/v1/music', {
      input: [{ type: 'text', text: 'calm piano' }],
      parameters: { duration_seconds: 5 },
    });
    const done = await waitTask(`/v1/music/${music.json.id}`);
    expectSchema('MusicTaskResponse', done);
    expect(done.outputs[0].mime_type).toBe('audio/mpeg');
  });

  it('rejects unknown fields, parts and roles with problem details', async () => {
    for (const body of [
      { input: [{ type: 'text', text: 'x' }], provider: 'openai' },
      { input: [{ type: 'text', text: 'x' }], parameters: { size: '1024x1024' } },
      { input: [] },
      { input: [{ type: 'image', uri: 'https://x/a.png', role: 'first_frame' }] },
    ]) {
      const { res, json } = await post('/v1/images', body);
      expect(res.status).toBe(422);
      expect(res.headers.get('content-type')).toContain('application/problem+json');
      expectSchema('ProblemDetail', json);
      expect(json.code).toBe('validation_error');
    }
  });

  it('replays idempotent creates and rejects key reuse with another body', async () => {
    const body = {
      input: [{ type: 'text', text: 'same' }],
      parameters: { dimensions: { width: 64, height: 64 } },
    };
    const a = await post('/v1/images', body, { 'idempotency-key': 'k1' });
    const b = await post('/v1/images', body, { 'idempotency-key': 'k1' });
    expect(b.json.id).toBe(a.json.id);
    const c = await post(
      '/v1/images',
      { ...body, parameters: { dimensions: { width: 96, height: 64 } } },
      { 'idempotency-key': 'k1' },
    );
    expect(c.res.status).toBe(409);
  });

  it('requires the bearer key', async () => {
    const res = await fetch(`${gw.url}/v1/models`);
    expect(res.status).toBe(401);
    expect((await fetch(`${gw.url}/health`)).status).toBe(200);
  });
});

describe('SDK compatibility (@sloth-os/mm-gateway-ts)', () => {
  // The configuration's basePath wins over the API constructor's.
  const configuration = () => new Configuration({ basePath: gw.url, accessToken: 'test-key' });

  it('creates and polls tasks through the generated client', async () => {
    const images = new ImagesApi(configuration());
    const body = {
      input: [{ type: 'text' as const, text: 'sdk image' }],
      parameters: { dimensions: { width: 64, height: 64 } },
    };
    const created = await images.createImage(body, 'sdk-1');
    expect(created.status).toBe(202);
    expect(created.data.id).toMatch(/^img_/);
    expectSchema('ImageTaskResponse', created.data);
    let task = created.data;
    for (let i = 0; i < 200 && !['succeeded', 'failed'].includes(task.status); i++) {
      await new Promise((r) => setTimeout(r, 30));
      task = (await images.getImage(task.id)).data;
    }
    expect(task.status).toBe('succeeded');
    expect(task.outputs?.[0]?.uri).toContain('/files/');
    // The same key and body replay the task.
    expect((await images.createImage(body, 'sdk-1')).data.id).toBe(task.id);
    const limits = await new MetaApi(configuration()).listModelLimits('image');
    expect(limits.data.data[0]?.id).toBe('mock-image-v1');
  });

  it('rejects with the problem details as an axios error', async () => {
    const images = new ImagesApi(configuration());
    const bad = await images
      .createImage({ input: [{ type: 'text', text: 'x' }], parameters: { size: '1x1' } as never }, 'sdk-2')
      .catch((e: unknown) => e);
    expect(isAxiosError(bad)).toBe(true);
    if (!isAxiosError(bad)) return;
    expect(bad.response?.status).toBe(422);
    expect(bad.response?.headers['content-type']).toContain('application/problem+json');
    expect(bad.response?.data).toMatchObject({ code: 'validation_error' });
    expectSchema('ProblemDetail', bad.response?.data);
    const anonymous = await new ImagesApi(new Configuration({ basePath: gw.url }))
      .createImage({ input: [{ type: 'text', text: 'x' }] }, 'sdk-3')
      .catch((e: unknown) => e);
    expect(isAxiosError(anonymous) && anonymous.response?.status).toBe(401);
  });
});

describe('deterministic consistency model', () => {
  async function generate(path: string, body: unknown) {
    const { json } = await post(path, body);
    const done = await waitTask(`${path}/${json.id}`);
    return Buffer.from(await (await fetch(done.outputs[0].uri)).arrayBuffer());
  }

  it('copies reference signatures into keyframes and the judge detects drift', async () => {
    const ref = await generate('/v1/images', {
      input: [
        {
          type: 'text',
          text: 'Character reference sheet, front view; neutral background, no text. Mira: early 30s woman.',
        },
      ],
      parameters: { dimensions: { width: 128, height: 128 } },
    });
    const dataUri = `data:image/png;base64,${ref.toString('base64')}`;
    const keyframe = await generate('/v1/images', {
      input: [
        { type: 'text', text: 'Mira at the window' },
        { type: 'image', uri: dataUri },
      ],
      parameters: { dimensions: { width: 160, height: 96 } },
    });
    const drifted = await generate('/v1/images', {
      input: [
        { type: 'text', text: 'Mira at the window' },
        { type: 'image', uri: dataUri },
      ],
      parameters: { dimensions: { width: 160, height: 96 } },
      metadata: { mock_flaky: true },
    });
    const img = (buf: Buffer) => ({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${buf.toString('base64')}` },
    });
    const verdict = JudgeOutputSchema.parse(
      await chat(
        'consistency.judge',
        {
          characters: [{ id: 'chr_mira', name: 'Mira', identity: '', referenceCount: 1 }],
          frameCount: 2,
          shotDescription: 'x',
        },
        [
          { type: 'text', text: `${JUDGE_REFERENCE_LABEL} chr_mira (Mira):` },
          img(ref),
          { type: 'text', text: `${JUDGE_FRAME_LABEL} 0:` },
          img(keyframe),
          { type: 'text', text: `${JUDGE_FRAME_LABEL} 1:` },
          img(drifted),
        ],
      ),
    );
    expect(verdict.frames[0]!.characters[0]).toMatchObject({ present: true });
    expect(verdict.frames[1]!.characters[0]).toMatchObject({ present: false });
  });
});

describe('proxy LLM formats', () => {
  const input = {
    prompt: 'A lighthouse keeper receives letters from the future',
    targetDurationSec: 60,
    pilotDurationSec: 20,
    language: 'en',
    aspectRatio: '16:9',
    attachments: [],
  };

  it('answers OpenAI, Gemini and Anthropic shapes with schema-valid JSON', async () => {
    const openai = ScreenplayGenerateOutputSchema.parse(await chat('screenplay.generate', input));
    expect(openai.outline.reduce((s, b) => s + b.estDurationSec, 0)).toBe(60);
    // a brief that allows only its cast says so (docs/design/continuity.md#quality-checks-in-the-gate)
    expect(openai.castOnly).toBe(false);
    const castOnly = ScreenplayGenerateOutputSchema.parse(
      await chat('screenplay.generate', {
        ...input,
        prompt: 'Two pandas ski. Only these two characters appear.',
      }),
    );
    expect(castOnly.castOnly).toBe(true);
    expect(openai.scenes.length).toBeGreaterThan(0);
    const gem = await post(
      '/proxy/generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent',
      {
        systemInstruction: { parts: [{ text: 'rideo-task: clip.plan' }] },
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `${INPUT_PREFIX}${JSON.stringify({ scene: { heading: 'INT. ROOM', summary: 's', action: 'a', dialogue: [], estDurationSec: 18 }, characters: [{ name: 'Mira', summary: '' }], style: '', limits: { minDurationSec: 2, maxDurationSec: 10 }, targetDurationSec: 18 })}`,
              },
            ],
          },
        ],
      },
    );
    const plan = ClipPlanOutputSchema.parse(JSON.parse(gem.json.candidates[0].content.parts[0].text));
    expect(plan.shots.reduce((s, x) => s + x.durationSec, 0)).toBeCloseTo(18);
    const claude = await post('/proxy/api.anthropic.com/v1/messages', {
      model: 'claude-test',
      max_tokens: 1000,
      system: 'rideo-task: screenplay.generate',
      messages: [
        { role: 'user', content: [{ type: 'text', text: `${INPUT_PREFIX}${JSON.stringify(input)}` }] },
        { role: 'assistant', content: '{' },
      ],
    });
    expect(ScreenplayGenerateOutputSchema.parse(JSON.parse(`{${claude.json.content[0].text}`)).title).toBe(
      openai.title,
    );
  });

  it('counts the reasoning against max_tokens, as qwen3.8-max does (docs/design/ai-gateway.md#reasoning)', async () => {
    const ask = async (extra: object) => {
      const { json } = await post('/proxy/api.openai.com/v1/chat/completions', {
        model: 'gpt-test',
        messages: [
          { role: 'system', content: 'rideo-task: screenplay.generate\nReturn JSON.' },
          { role: 'user', content: [{ type: 'text', text: `${INPUT_PREFIX}${JSON.stringify(input)}` }] },
        ],
        ...extra,
      });
      return json.choices[0] as { message: { content: string }; finish_reason: string };
    };
    const whole = await ask({});
    expect(whole.finish_reason).toBe('stop');
    // 9,000 tokens of reasoning leave 50 tokens (200 characters) of a 9,050-token limit to the answer
    const cut = await ask({ max_tokens: 9_050 });
    expect(cut.finish_reason).toBe('length');
    expect(cut.message.content).toBe(whole.message.content.slice(0, 200));
    expect(() => JSON.parse(cut.message.content)).toThrow();
    // No reasoning, or a capped one, leaves the limit to the answer
    expect((await ask({ max_tokens: 9_050, enable_thinking: false })).message.content).toBe(
      whole.message.content,
    );
    expect(
      (await ask({ max_tokens: 9_050, enable_thinking: true, thinking_budget: 1_000 })).finish_reason,
    ).toBe('stop');
  });

  it('turns chat calls away like an overloaded upstream when asked (docs/design/ai-gateway.md#mock-gateway)', async () => {
    gw.overloadChat(2);
    const body = {
      model: 'gpt-test',
      messages: [{ role: 'system', content: 'rideo-task: screenplay.generate' }],
    };
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${gw.url}/proxy/api.openai.com/v1/chat/completions`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(503);
      expect(await res.text()).toBe('system cpu overloaded');
    }
    expect(gw.counters.overloaded).toBe(2);
    expect(ScreenplayGenerateOutputSchema.parse(await chat('screenplay.generate', input)).title).toBeTruthy();
  });

  it('holds the chat calls that mention a marker until they are released (docs/design/ai-gateway.md#mock-gateway)', async () => {
    const hold = gw.holdChat('rideo-task: settings.test');
    const ping = () =>
      post('/proxy/api.openai.com/v1/chat/completions', {
        model: 'gpt-test',
        messages: [{ role: 'user', content: 'rideo-task: settings.test' }],
      }).then(({ json }) => json.choices[0].message.content);
    let answered = false;
    const held = ping().then((out) => {
      answered = true;
      return out;
    });
    await expect.poll(() => hold.held()).toBe(1);
    // Other tasks answer while it waits
    expect(ScreenplayGenerateOutputSchema.parse(await chat('screenplay.generate', input)).title).toBeTruthy();
    expect(answered).toBe(false);
    hold.release();
    expect(await held).toBe('OK');
    expect(hold.held()).toBe(0);
    // Released for good: the next call answers at once
    expect(await ping()).toBe('OK');
  });

  it('locates the cast in a frame of a master take and hears what a test says is heard (docs/design/coverage.md)', async () => {
    // The mock's own frame of two figures, padded to the square picture the task is sent
    const frame = synthesizeFrame(1000, 562, 7, [signatureColor('Sammy'), signatureColor('Rosie')]);
    const data = Buffer.alloc(1000 * 1000 * 4);
    frame.data.copy(data);
    for (let i = 562 * 1000 * 4 + 3; i < data.length; i += 4) data[i] = 255;
    const picture = {
      type: 'image_url',
      image_url: {
        url: `data:image/png;base64,${encodePng({ width: 1000, height: 1000, data }).toString('base64')}`,
      },
    };
    const input = {
      cast: [
        { name: 'Sammy', look: 'a panda in blue' },
        { name: 'Rosie', look: 'a panda in pink' },
      ],
      picture: 1000,
    };
    const located = CoverageLocateOutputSchema.parse(await chat('coverage.locate', input, [picture]));
    expect(located.characters.map((c) => c.name)).toEqual(['Sammy', 'Rosie']);
    // The figures stand a third and two thirds across the frame: a head circle on a torso 2.6 units wide
    const [sammy, rosie] = located.characters;
    expect((sammy!.body[0] + sammy!.body[2]) / 2).toBeCloseTo(333, -1);
    expect((rosie!.body[0] + rosie!.body[2]) / 2).toBeCloseTo(667, -1);
    expect(sammy!.body[3]).toBeLessThan(562);
    expect(sammy!.head![3] - sammy!.head![1]).toBeCloseTo((sammy!.body[2] - sammy!.body[0]) / 1.3, -1);
    // someone the frame does not show is left out
    const three = { ...input, cast: [...input.cast, { name: 'Momo', look: 'a monkey' }] };
    expect(
      CoverageLocateOutputSchema.parse(await chat('coverage.locate', three, [picture])).characters,
    ).toHaveLength(2);
    expect(CoverageLocateOutputSchema.parse(await chat('coverage.locate', input)).characters).toEqual([]);

    const video = {
      type: 'video_url',
      video_url: { url: `data:;base64,${Buffer.from('mp4').toString('base64')}` },
    };
    const hearing = { cast: [{ name: 'Sammy', voice: 'a warm voice' }], durationSec: 12 };
    expect(CoverageHearOutputSchema.parse(await chat('coverage.hear', hearing, [video]))).toEqual({
      lines: [],
      music: { present: false, stretches: [] },
    });
    const heard = {
      lines: [{ who: 'Sammy', text: 'Hello, tree.', start: 3.5, end: 5 }],
      music: { present: true, stretches: [{ start: 8, end: 12, what: 'a melody' }] },
    };
    gw.heardLines(heard);
    expect(CoverageHearOutputSchema.parse(await chat('coverage.hear', hearing, [video]))).toEqual(heard);
    gw.heardLines(null);
    expect(CoverageHearOutputSchema.parse(await chat('coverage.hear', hearing, [video])).lines).toEqual([]);
  });

  it('hears a take’s lines unless the speaker mumbles or the gateway muffles the check, and hears a scene', async () => {
    const video = {
      type: 'video_url',
      video_url: { url: `data:;base64,${Buffer.from('mp4').toString('base64')}` },
    };
    const input = {
      shot: { description: 'Rosie waves.', action: '', place: 'slope', durationSec: 5 },
      lines: [{ character: 'Rosie', voice: 'a young female voice', line: 'Hi Sammy!' }],
      cast: [],
      music: false,
    };
    const heard = SoundCheckOutputSchema.parse(await chat('sound.check', input, [video]));
    expect(heard.speech).toEqual([
      { text: 'Hi Sammy!', speaker: 'Rosie', voice: 'a young female voice', lipSync: 0.9 },
    ]);
    expect(heard.music).toBe(false);
    gw.muffleSpeech(1);
    expect(SoundCheckOutputSchema.parse(await chat('sound.check', input, [video])).speech).toEqual([]);
    expect(SoundCheckOutputSchema.parse(await chat('sound.check', input, [video])).speech).toHaveLength(1);
    const mumbled = { ...input, shot: { ...input.shot, description: 'Rosie mumbles, music plays.' } };
    expect(SoundCheckOutputSchema.parse(await chat('sound.check', mumbled, [video]))).toMatchObject({
      speech: [],
      music: true,
    });
    const scene = {
      film: { title: 'T', logline: '', genre: '', tone: '', style: '', dialogueLevel: 'B1' },
      scene: {
        number: 1,
        heading: 'SLOPE',
        location: '',
        timeOfDay: '',
        continuity: '',
        summary: '',
        action: '',
        dialogue: [],
        start: 0,
        end: 10,
      },
      previousScene: null,
      nextScene: null,
      cast: [],
      shots: [0, 1].map((index) => ({
        index,
        label: `C1·S${index + 1}`,
        start: index * 5,
        end: index * 5 + 5,
        description: index ? 'Sammy mumbles.' : 'Rosie waves.',
        action: '',
        camera: 'wide, static',
        dialogue: [{ character: index ? 'Sammy' : 'Rosie', line: index ? 'So white!' : 'Hi Sammy!' }],
        characters: [],
        video: { from: index * 5, to: index * 5 + 5 },
        take: null,
      })),
      signals: { unexpectedCuts: [], frozen: [], black: [] },
      stripCount: 0,
      listening: true,
    };
    const out = FeedbackSceneOutputSchema.parse(await chat('feedback.listen', scene, [video]));
    expect(out.transcript).toEqual([{ time: 0.3, speaker: 'Rosie', text: 'Hi Sammy!' }]);
    // Only what is heard: dialogue and sound, and the mumbled shot to generate again
    expect(out.scores).toEqual({ dialogue: 4, sound: 8 });
    expect(out.issues).toMatchObject([{ shot: 1, dimension: 'dialogue', time: 5.5 }]);
    expect(out.recommendations).toMatchObject([{ shot: 1, action: { kind: 'regenerate_shot' } }]);
    // The picture, from strips, says nothing about the sound
    const seen = FeedbackSceneOutputSchema.parse(
      await chat('feedback.scene', { ...scene, listening: false }),
    );
    expect(seen.scores).not.toHaveProperty('dialogue');
    expect(seen.transcript).toEqual([]);
    // Before the edit (docs/design/ai-review.md#mock-gateway): a regeneration is urgent only for a shot with a problem
    const takes = { ...scene, listening: false, stage: 'takes', video: undefined };
    const clean = FeedbackSceneOutputSchema.parse(await chat('feedback.scene', takes));
    expect(clean.recommendations.find((r) => r.action?.kind === 'regenerate_shot')).toMatchObject({
      priority: 2,
    });
    const broken = {
      ...takes,
      shots: takes.shots.map((x) =>
        x.index === 1 ? { ...x, description: 'Sammy holds the ball. Continuity break.' } : x,
      ),
    };
    const seenBroken = FeedbackSceneOutputSchema.parse(await chat('feedback.scene', broken));
    expect(seenBroken.scores.continuity).toBe(4);
    expect(seenBroken.issues).toMatchObject([{ shot: 1, dimension: 'continuity', severity: 'major' }]);
    const fix = seenBroken.recommendations.find((r) => r.action?.kind === 'regenerate_shot')!;
    expect(fix).toMatchObject({ shot: 1, priority: 1 });
    // The revision drops the break and keeps who is in frame
    expect(fix.action).toMatchObject({
      description: 'Sammy holds the ball. Steady camera, feet planted on the ground.',
    });
    expect(fix.action).not.toHaveProperty('characters');
  });

  it('reviews a screenplay, rewrites the scene it cannot film, and reviews storyboard frames', async () => {
    const scene = (number: number, action: string, characters = ['Rosie', 'Sammy']) => ({
      number,
      heading: 'EXT. PIER - DAY',
      location: 'Pier',
      timeOfDay: 'day',
      continuity: '',
      summary: 'They meet',
      action,
      dialogue: [],
      characters,
      props: [],
      estDurationSec: 20,
    });
    const screenplay = {
      title: 'The Keeper',
      logline: '',
      synopsis: '',
      genre: '',
      tone: '',
      style: '',
      outline: [],
      scenes: [scene(1, 'Rosie waves. A crowd of tourists cheers.'), scene(2, 'Sammy rows.')],
    };
    const review = StageReviewOutputSchema.parse(await chat('screenplay.review', { screenplay }));
    expect(review.scores.feasibility).toBe(3);
    expect(review.issues).toMatchObject([{ scene: 1, severity: 'critical', dimension: 'feasibility' }]);
    expect(review.recommendations[0]).toMatchObject({
      scene: 1,
      priority: 1,
      action: { kind: 'revise_scene' },
    });
    const revised = ScreenplayReviseOutputSchema.parse(
      await chat('screenplay.revise', { screenplay, instructions: [{ scene: 1, instruction: 'No crowd' }] }),
    );
    expect(revised.scenes).toHaveLength(1);
    expect(revised.scenes[0]!.action).not.toMatch(/crowd|tourists/i);
    const board = StageReviewOutputSchema.parse(
      await chat('storyboard.review', {
        scene: { number: 1 },
        shots: [
          { index: 0, label: 'C1·S1', description: 'Rosie waves', frame: 'attached' },
          { index: 1, label: 'C1·S2', description: 'A blurry pier', frame: 'attached' },
        ],
      }),
    );
    expect(board.issues).toMatchObject([{ shot: 1, dimension: 'composition' }]);
    expect(board.recommendations[0]).toMatchObject({
      shot: 1,
      action: { kind: 'redraw_board', description: 'A sharp pier' },
    });
  });

  it('answers the whole-take watch and the cast review (docs/design/ai-review.md#mock-gateway)', async () => {
    const watched = TakeWatchOutputSchema.parse(
      await chat(
        'take.watch',
        {
          shot: {
            description: 'Rosie spins (motion glitch)',
            action: '',
            camera: 'wide',
            durationSec: 5,
            place: '',
            endState: '',
          },
          cast: [],
          absent: [],
          castOnly: false,
          watching: 'video',
          durationSec: 5,
        },
        [{ type: 'video_url', video_url: { url: 'data:video/mp4;base64,AAAA' } }],
      ),
    );
    expect(watched).toMatchObject({ motion: 0.2, issues: [{ severity: 'critical' }] });
    const cast = StageReviewOutputSchema.parse(
      await chat('cast.review', {
        film: { title: 'T', style: '', tone: '' },
        subject: {
          kind: 'character',
          name: 'Rosie',
          role: 'protagonist',
          identity: 'inconsistent face',
          wardrobe: '',
          references: [],
        },
        others: [],
      }),
    );
    expect(cast.recommendations[0]).toMatchObject({
      character: 'Rosie',
      action: { kind: 'regenerate_refs' },
    });
  });

  it('streams a chat completion when asked: content deltas, the usage last, then [DONE]', async () => {
    const res = await fetch(`${gw.url}/proxy/api.openai.com/v1/chat/completions`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        model: 'gpt-test',
        stream: true,
        stream_options: { include_usage: true },
        messages: [
          { role: 'system', content: 'rideo-task: screenplay.generate' },
          {
            role: 'user',
            content: `${INPUT_PREFIX}${JSON.stringify({ prompt: 'Two pandas ski', targetDurationSec: 60 })}`,
          },
        ],
      }),
    });
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
    const events = (await res.text())
      .split('\n\n')
      .filter((e) => e.startsWith('data: '))
      .map((e) => e.slice(6));
    expect(events.at(-1)).toBe('[DONE]');
    const chunks = events.slice(0, -1).map((e) => JSON.parse(e));
    const content = chunks.map((c) => c.choices[0]?.delta?.content ?? '').join('');
    expect(ScreenplayGenerateOutputSchema.parse(JSON.parse(content)).title).toBeTruthy();
    expect(chunks.at(-1).usage.completion_tokens).toBeGreaterThan(0);
  });
});

describe('post audio (docs/design/post-audio.md#mock-gateway)', () => {
  it('plans a cue per scene and a spot effect per shot', async () => {
    const score = ScorePlanOutputSchema.parse(
      await chat('score.plan', {
        film: { title: 'T', logline: '', genre: 'drama', tone: 'melancholic', style: '' },
        direction: 'sparse piano',
        cues: [
          {
            index: 0,
            durationSec: 12,
            heading: 'INT. LIGHTHOUSE - NIGHT',
            summary: '',
            action: '',
            dialogue: true,
          },
          {
            index: 1,
            durationSec: 9,
            heading: 'EXT. CLIFF - DAWN',
            summary: '',
            action: '',
            dialogue: false,
          },
        ],
      }),
    );
    expect(score.cues.map((c) => c.index)).toEqual([0, 1]);
    expect(score.cues[0]!.prompt).toContain('INT. LIGHTHOUSE - NIGHT');
    expect(score.cues[0]!.prompt).toContain('sparse piano');
    const sfx = SfxPlanOutputSchema.parse(
      await chat('sfx.plan', {
        maxPerShot: 3,
        shots: [{ index: 0, durationSec: 5, description: 'd', action: 'The door slams shut.', location: '' }],
      }),
    );
    expect(sfx.effects).toEqual([
      { shot: 0, description: 'the sound of the door slams shut', at: 1.5, durationSec: 2, kind: 'spot' },
    ]);
  });

  it('translates every line with the language marker (docs/design/localization.md#mock-gateway)', async () => {
    const out = TranslateOutputSchema.parse(
      await chat('dialogue.translate', {
        language: 'es',
        languageName: 'Spanish',
        film: { title: 'T', logline: '', tone: '' },
        characters: [{ name: 'Mira', summary: '' }],
        scene: 'INT. LIGHTHOUSE - NIGHT',
        lines: [{ key: 'sht_0000000001:0', speaker: 'Mira', text: 'Who writes?' }],
      }),
    );
    expect(out.lines).toEqual([{ key: 'sht_0000000001:0', text: '«es» Who writes?' }]);
  });

  it('finds the subject and ranks thumbnails by saturation (docs/design/finishing.md#mock-gateway)', async () => {
    // grey frames with a saturated patch on the right (frame 0) or on the left (frame 1)
    const frame = (right: boolean, patch: number) => {
      const width = 40;
      const height = 20;
      const data = Buffer.alloc(width * height * 4);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const inPatch = (right ? x >= width - patch : x < patch) && y < patch;
          data.set(inPatch ? [220, 30, 30, 255] : [120, 120, 120, 255], i);
        }
      return encodePng({ width, height, data });
    };
    const image = (png: Buffer) => ({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${png.toString('base64')}` },
    });
    const focus = FocusOutputSchema.parse(
      await chat(
        'reframe.focus',
        {
          shot: 's',
          characters: [],
          frames: [
            { index: 0, t: 0 },
            { index: 1, t: 1 },
          ],
        },
        [image(frame(true, 8)), image(frame(false, 8))],
      ),
    );
    expect(focus.frames[0]!.x).toBeGreaterThan(0.8);
    expect(focus.frames[1]!.x).toBeLessThan(0.2);
    expect(focus.frames[0]!.y).toBeLessThan(0.3);
    const picks = ThumbnailPickOutputSchema.parse(
      await chat(
        'thumbnail.pick',
        {
          title: 't',
          count: 1,
          frames: [
            { index: 0, t: 0 },
            { index: 1, t: 1 },
          ],
        },
        [image(frame(true, 2)), image(frame(false, 12))],
      ),
    );
    expect(picks.picks.map((p) => p.index)).toEqual([1]);
  });

  it('upscales and interpolates a reference video with the enhancement model', async () => {
    const { json } = await post('/v1/videos', {
      input: [{ type: 'text', text: 'waves' }],
      parameters: { duration_seconds: 2, dimensions: { width: 160, height: 96 } },
    });
    const source = await waitTask(`/v1/videos/${json.id}`);
    const mp4 = Buffer.from(await (await fetch(source.outputs[0].uri)).arrayBuffer());
    const enhanced = await post('/v1/videos', {
      model: 'mock-enhance-v1',
      input: [
        { type: 'text', text: 'Enhance' },
        { type: 'video', uri: `data:video/mp4;base64,${mp4.toString('base64')}`, role: 'reference_video' },
      ],
      parameters: { dimensions: { width: 320, height: 192 }, fps: 48 },
    });
    const done = await waitTask(`/v1/videos/${enhanced.json.id}`);
    expect(done.status).toBe('succeeded');
    const out = Buffer.from(await (await fetch(done.outputs[0].uri)).arrayBuffer());
    const { execFileSync } = await import('node:child_process');
    const { writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const path = join(tmpdir(), `mock-enhanced-${enhanced.json.id}.mp4`);
    writeFileSync(path, out);
    const probe = JSON.parse(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=width,height,r_frame_rate',
        '-of',
        'json',
        path,
      ]).toString(),
    ).streams[0];
    expect(probe).toMatchObject({ width: 320, height: 192, r_frame_rate: '48/1' });
  });

  it('generates a sound effect of the asked length through the ElevenLabs proxy', async () => {
    const res = await fetch(
      `${gw.url}/proxy/api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ text: 'a door slams', duration_seconds: 1.5 }),
      },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/mpeg');
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    const bad = await post('/proxy/api.elevenlabs.io/v1/sound-generation', { duration_seconds: 1 });
    expect(bad.res.status).toBe(422);
  });
});

describe('semantic search (docs/design/search.md#mock-gateway)', () => {
  const solid = (rgb: [number, number, number]) => {
    const data = Buffer.alloc(16 * 8 * 4);
    for (let i = 0; i < 16 * 8; i++) data.set([...rgb, 255], i * 4);
    return {
      type: 'image_url',
      image_url: {
        url: `data:image/png;base64,${encodePng({ width: 16, height: 8, data }).toString('base64')}`,
      },
    };
  };

  it('captions a frame by its colour and light, naming who the input says it shows', async () => {
    const night = FrameCaptionOutputSchema.parse(
      await chat(
        'frame.caption',
        { kind: 'take', known: [{ name: 'Mira', description: '' }], cast: ['Mira'] },
        [solid([0, 0, 96])],
      ),
    );
    expect(night.caption).toBe('Mira in a blue scene at night, medium shot.');
    const day = FrameCaptionOutputSchema.parse(
      await chat('frame.caption', { kind: 'footage', known: [], cast: [] }, [solid([250, 240, 10])]),
    );
    expect(day.caption).toBe('A yellow scene in bright daylight, wide shot.');
  });

  it('embeds texts in order, synonyms close together', async () => {
    const { res, json } = await post('/proxy/api.openai.com/v1/embeddings', {
      model: 'text-embedding-3-small',
      input: ['crimson at night', 'A red scene at night, still frame.', 'A yellow scene in bright daylight.'],
    });
    expect(res.status).toBe(200);
    expect(json.data.map((d: { index: number }) => d.index)).toEqual([0, 1, 2]);
    const [q, red, yellow] = json.data.map((d: { embedding: number[] }) => d.embedding);
    const dot = (a: number[], b: number[]) => a.reduce((n, x, i) => n + x * b[i]!, 0);
    expect(dot(q, red)).toBeGreaterThan(0.6);
    expect(dot(q, yellow)).toBeLessThan(0.2);
    expect((await post('/proxy/api.openai.com/v1/embeddings', { input: [] })).res.status).toBe(400);
  });
});

describe('performance (docs/design/performance.md#mock-gateway)', () => {
  it("acts a performance from the first frame, for the performance's length when shorter", async () => {
    const { execFileSync } = await import('node:child_process');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'mock-performance-'));
    const performance = join(dir, 'performance.mp4');
    execFileSync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=160x96:rate=24:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      performance,
    ]);
    const data = Buffer.alloc(160 * 96 * 4);
    for (let i = 0; i < 160 * 96; i++) data.set([220, 20, 20, 255], i * 4);
    const first = encodePng({ width: 160, height: 96, data });
    const { json } = await post('/v1/videos', {
      model: 'mock-performance-v1',
      input: [
        { type: 'text', text: 'Animate the characters of the first frame with the performance.' },
        { type: 'image', uri: `data:image/png;base64,${first.toString('base64')}`, role: 'first_frame' },
        {
          type: 'video',
          uri: `data:video/mp4;base64,${readFileSync(performance).toString('base64')}`,
          role: 'reference_video',
        },
      ],
      parameters: { duration_seconds: 5, dimensions: { width: 320, height: 192 } },
    });
    const done = await waitTask(`/v1/videos/${json.id}`);
    expect(done.status).toBe('succeeded');
    const out = join(dir, 'acted.mp4');
    writeFileSync(out, Buffer.from(await (await fetch(done.outputs[0].uri)).arrayBuffer()));
    const probe = JSON.parse(
      execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', out], {
        encoding: 'utf8',
      }),
    );
    expect(Number(probe.format.duration)).toBeCloseTo(2, 0);
    // the first frame stays where the performance does not play
    const pixel = execFileSync('ffmpeg', [
      '-v',
      'error',
      '-ss',
      '1',
      '-i',
      out,
      '-frames:v',
      '1',
      '-vf',
      'crop=8:8:8:8,scale=1:1:flags=area',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ]);
    expect(pixel[0]).toBeGreaterThan(180);
    expect(pixel[1]).toBeLessThan(70);
  });
});

describe('management (docs/design/ai-gateway.md#mock-gateway)', () => {
  let mgw: RunningMockGateway;
  beforeAll(async () => {
    mgw = await startMockGateway({
      latencyMs: 20,
      apiKey: 'gw-key',
      managementKey: 'admin',
      strictProxies: true,
    });
  });
  afterAll(async () => {
    await mgw.close();
  });
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${mgw.url}${path}`, {
      method,
      headers: {
        authorization: 'Bearer admin',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { res, json: (await res.json()) as any };
  };

  it('answers the redacted configuration with its revision, behind the management token', async () => {
    const { res, json } = await call('GET', '/v1/management/config');
    expect(res.status).toBe(200);
    expect(res.headers.get('etag')).toBe(`"${json.revision}"`);
    expectSchema('ManagementConfigResponse', json);
    expect(json.config.keys).toEqual([expect.objectContaining({ id: 'default', key: '[redacted]' })]);
    const anon = await fetch(`${mgw.url}/v1/management/config`, {
      headers: { authorization: 'Bearer gw-key' },
    });
    expect(anon.status).toBe(401);
  });

  it('writes proxies and keys with If-Match, keeping redacted secrets', async () => {
    const proxy = {
      base_url: 'https://ai.example.com',
      tags: ['studio'],
      accounts: [{ id: 'main', headers: { authorization: 'Bearer sk-1' } }],
    };
    expect((await call('PUT', '/v1/management/proxies/ai.example.com', proxy)).res.status).toBe(428);
    expect(
      (await call('PUT', '/v1/management/proxies/ai.example.com', proxy, { 'if-match': '"stale"' })).res
        .status,
    ).toBe(412);
    let rev = (await call('GET', '/v1/management/config')).json.revision;
    const put = await call('PUT', '/v1/management/proxies/ai.example.com', proxy, { 'if-match': `"${rev}"` });
    expect(put.res.status).toBe(200);
    expectSchema('ManagementConfigResponse', put.json);
    expect(put.json.config.proxies[0]).toMatchObject({
      domain: 'ai.example.com',
      accounts: [{ id: 'main', headers: { authorization: '[redacted]' } }],
    });
    // sent back redacted, the stored value stays; a redacted value with nothing stored is refused
    rev = put.json.revision;
    const again = await call(
      'PUT',
      '/v1/management/proxies/ai.example.com',
      { ...put.json.config.proxies[0], tags: ['studio', 'more'] },
      { 'if-match': rev },
    );
    expect(again.res.status).toBe(200);
    expect(mgw.management.proxies[0]?.accounts[0]?.headers.authorization).toBe('Bearer sk-1');
    const orphan = await call(
      'PUT',
      '/v1/management/proxies/new.example.com',
      {
        base_url: 'https://new.example.com',
        accounts: [{ id: 'x', headers: { authorization: '[redacted]' } }],
      },
      { 'if-match': again.json.revision },
    );
    expect(orphan.res.status).toBe(422);
    const key = await call(
      'PUT',
      '/v1/management/keys/studio',
      { id: 'studio', key: 'studio-token', allow_tags: ['studio'] },
      { 'if-match': again.json.revision },
    );
    expect(key.res.status).toBe(200);
    expectSchema('ManagementConfigResponse', key.json);
  });

  it('serves a registered proxy to the keys its tags allow, with an account’s credential', async () => {
    const chat = (domain: string, token: string) =>
      fetch(`${mgw.url}/proxy/${domain}/v1/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'm',
          messages: [{ role: 'system', content: 'rideo-task: settings.test' }],
        }),
      });
    const ok = await chat('ai.example.com', 'studio-token');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('x-mm-gateway-proxy-account')).toBe('main');
    expect(((await ok.json()) as any).choices[0].message.content).toBe('OK');
    expect(mgw.counters.proxyAccounts['ai.example.com']).toEqual({
      account: 'main',
      key: 'studio',
      headers: { authorization: 'Bearer sk-1' },
    });
    // the open default key may use it too; an unregistered domain is not served in strict mode
    expect((await chat('ai.example.com', 'gw-key')).status).toBe(200);
    expect((await chat('unknown.example.com', 'gw-key')).status).toBe(404);
    // a key whose tags do not match is refused
    let rev = (await call('GET', '/v1/management/config')).json.revision;
    rev = (
      await call(
        'PUT',
        '/v1/management/keys/other',
        { id: 'other', key: 'other-token', allow_tags: ['nope'] },
        {
          'if-match': rev,
        },
      )
    ).json.revision;
    const refused = await chat('ai.example.com', 'other-token');
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as any).code).toBe('forbidden');
    expect(
      (await call('DELETE', '/v1/management/keys/other', undefined, { 'if-match': rev })).res.status,
    ).toBe(200);
  });
});

describe('speech and voices (docs/design/ai-gateway.md#mock-gateway)', () => {
  const PREVIEW =
    'Who keeps sending these letters? My name is Mira. I have waited a long time to tell this story, and I will.';
  const DESIGN = {
    input: [{ type: 'text', text: 'A warm alto with a coastal accent, unhurried.' }],
    parameters: { name: 'Mira', preview_text: PREVIEW },
  };
  const line = (text: string, parameters: object = { voice: 'default' }) => ({
    input: [{ type: 'text', text }],
    parameters,
  });
  /** A task made and waited for, its answers checked against the gateway's own schema. */
  async function made(path: string, at: string, schema: string, body: unknown): Promise<any> {
    const { res, json } = await post(path, body);
    expect(res.status).toBe(202);
    expectSchema(schema, json);
    const done = await waitTask(`${at}/${json.id}`);
    expectSchema(schema, done);
    return done;
  }
  const design = () => made('/v1/voices/designs', '/v1/voices', 'VoiceResponse', DESIGN);

  it('designs a voice, clones its preview, speaks with both and lists them', async () => {
    const voice = await design();
    expect(voice).toMatchObject({ kind: 'designed', status: 'succeeded', model: 'mock-speech-v1' });
    const clone = await made('/v1/voices', '/v1/voices', 'VoiceResponse', {
      input: [{ type: 'audio', uri: voice.preview.uri }],
      parameters: { name: 'Mira again' },
      consent: { granted: true },
    });
    expect(clone).toMatchObject({ kind: 'cloned', status: 'succeeded' });
    for (const id of [voice.id, clone.id]) {
      const said = await made(
        '/v1/audio',
        '/v1/audio',
        'AudioTaskResponse',
        line('Hello there.', { voice: id, timestamps: 'word' }),
      );
      expect(said.outputs[0].words.map((w: any) => w.text)).toEqual(['Hello', 'there.']);
    }
    const list = (await (await fetch(`${gw.url}/v1/voices`, { headers: auth })).json()) as any;
    expectSchema('VoiceListResponse', list);
    expect(list.data.map((v: any) => v.id)).toEqual(expect.arrayContaining(['default', voice.id, clone.id]));
  });

  it('takes and refuses the requests the gateway’s contract does', async () => {
    const consent = { granted: true };
    const audio = [{ type: 'audio', uri: 'data:audio/mpeg;base64,AA==' }];
    const cases: [path: string, schema: string, body: object][] = [
      ['/v1/audio', 'AudioRequest', line('Hi.')],
      ['/v1/audio', 'AudioRequest', line('Hi.', { voice: 'default', pitch: 2 })],
      ['/v1/audio', 'AudioRequest', line('Hi.', { voice: 'default', timestamps: 'letter' })],
      ['/v1/audio', 'AudioRequest', { input: [], parameters: { voice: 'default' } }],
      ['/v1/voices/designs', 'VoiceDesignRequest', DESIGN],
      ['/v1/voices/designs', 'VoiceDesignRequest', { input: DESIGN.input, parameters: {} }],
      ['/v1/voices', 'VoiceCloneRequest', { input: audio, parameters: { name: 'Ada' } }],
      [
        '/v1/voices',
        'VoiceCloneRequest',
        { input: audio, parameters: { name: 'Ada' }, consent: { granted: false } },
      ],
      ['/v1/voices', 'VoiceCloneRequest', { input: [], parameters: { name: 'Ada' }, consent }],
    ];
    for (const [path, schema, body] of cases) {
      const allowed = ajv.getSchema(`mmg#/components/schemas/${schema}`)!(body) as boolean;
      const { res, json } = await post(path, body);
      expect([JSON.stringify(body), res.status === 202]).toEqual([JSON.stringify(body), allowed]);
      if (!allowed) expect(json.code).toBe('validation_error');
    }
  });

  it('names what it cannot speak, repeats a create as it was answered, and fails or forgets when asked', async () => {
    const code = async (body: object) => {
      const { res, json } = await post('/v1/audio', body);
      return [res.status, json.code];
    };
    expect(await code(line('x', { voice: 'voice_gone' }))).toEqual([404, 'task_not_found']);
    expect(await code(line('x', { voice: 'nobody' }))).toEqual([400, 'invalid_request_error']);
    expect(await code({ model: 'nope', ...line('x') })).toEqual([404, 'model_not_found']);
    expect(await code({ model: 'mock-speech-lite-v1', ...line('x', { voice: 'default', seed: 1 }) })).toEqual(
      [422, 'validation_error'],
    );

    gw.failSpeech(1);
    const key = { 'idempotency-key': 'speech-replay' };
    const first = await post('/v1/audio', line('Again.'), key);
    expect((await waitTask(`/v1/audio/${first.json.id}`)).error).toMatchObject({
      code: 'generation_failed',
      message: 'Speech generation failed.',
    });
    const replay = await post('/v1/audio', line('Again.'), key);
    expect(replay.res.headers.get('idempotency-replayed')).toBe('true');
    expect(replay.json).toEqual(first.json);

    const voice = await design();
    gw.forgetVoices();
    expect(await code(line('x', { voice: voice.id }))).toEqual([404, 'task_not_found']);
  });
});
