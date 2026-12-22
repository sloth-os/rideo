import {
  type CoverageHearOutput,
  INPUT_PREFIX,
  JUDGE_ELEMENT_REFERENCE_LABEL,
  JUDGE_FRAME_LABEL,
  JUDGE_REFERENCE_LABEL,
  JUDGE_SCENE_REFERENCE_LABEL,
  type LlmTaskId,
  TAKE_AUDIO_LABEL,
  TASK_MARKER_PATTERN,
  VOICE_REFERENCE_LABEL,
} from '@rideo/shared';
import {
  castReview,
  previzBlock,
  previzReview,
  screenplayReview,
  screenplayRevise,
  storyboardReview,
  takeWatch,
} from './ai-review';
import { feedbackFilm, feedbackListen, feedbackScene, soundCheck } from './feedback';
import {
  characterDescribe,
  clipPlan,
  consistencyJudge,
  coverageHear,
  coverageLocate,
  footageAnalyze,
  type LabelledImages,
  mediaDescribe,
  reframeFocus,
  scorePlan,
  screenplayExtend,
  screenplayGenerate,
  sfxPlan,
  thumbnailPick,
  translate,
} from './fixtures';
import { parseDataUri } from './png';
import { frameCaption } from './search';
import { soundReview } from './sound-review';
import { voiceJudge } from './speech';

type Part =
  | { kind: 'text'; text: string }
  | { kind: 'image'; data: Buffer; mime: string }
  | { kind: 'audio'; data: Buffer; format: string }
  /** A video with its sound (the audio-visual model). */
  | { kind: 'video'; data: Buffer; mime: string };

/** What a chat call may depend on besides its body: the gateway's switches. */
export interface ChatOptions {
  /** True when this sound check hears no speech (muffleSpeech). */
  muffled?: () => boolean;
  /** What the next hearings of a master take hear (heardLines); null: nothing. */
  heard?: () => CoverageHearOutput | null;
  /** Called with every structured task's input, so tests can see what a task was sent. */
  onInput?: (task: string, input: unknown) => void;
}

/** Models that take a sound clip only as a data URI; every other one takes the bare base64 OpenAI documents. */
const TAKES_AUDIO_URI = /qwen.*omni/i;

/**
 * What an upstream answers when a sound clip comes in the form it does not take, or null
 * (docs/design/ai-gateway.md#proxy-usage-llm-vision-stt-embeddings): Qwen-Omni's words, and OpenAI's.
 */
function audioRefusal(body: any): string | null {
  const clips = (body.messages ?? []).flatMap((m: any) =>
    Array.isArray(m.content) ? m.content.filter((c: any) => c.type === 'input_audio') : [],
  );
  const uri = TAKES_AUDIO_URI.test(String(body.model ?? ''));
  if (clips.every((c: any) => /^data:/.test(String(c.input_audio?.data)) === uri)) return null;
  return uri
    ? 'The provided URL does not appear to be valid. Ensure it is correctly formatted.'
    : "Invalid value for 'input_audio.data': expected base64-encoded audio.";
}

/** A video data URI, typed (`data:video/mp4;base64,…`) or not (`data:;base64,…`, as Qwen-Omni documents it). */
function videoFromUrl(url: unknown): Part | null {
  const m = typeof url === 'string' ? /^data:([^;,]*);base64,(.*)$/s.exec(url) : null;
  return m ? { kind: 'video', data: Buffer.from(m[2]!, 'base64'), mime: m[1] || 'video/mp4' } : null;
}

export interface ProxyResponse {
  status: number;
  headers: Record<string, string>;
  body: string | Buffer;
}

export interface ChatRequest {
  system: string;
  parts: Part[];
  prefill?: string;
}

function imageFromUrl(url: string): Part | null {
  const d = parseDataUri(url);
  return d ? { kind: 'image', data: d.data, mime: d.mime } : null;
}

export function parseOpenAi(body: any): ChatRequest {
  const parts: Part[] = [];
  let system = '';
  for (const m of body.messages ?? []) {
    const content = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content ?? []);
    for (const c of content) {
      if (m.role === 'system' || m.role === 'developer') {
        if (c.type === 'text') system += `${c.text}\n`;
        continue;
      }
      if (c.type === 'text') parts.push({ kind: 'text', text: c.text });
      else if (c.type === 'input_audio' && c.input_audio?.data)
        parts.push({
          kind: 'audio',
          data: Buffer.from(String(c.input_audio.data).replace(/^data:[^,]*,/, ''), 'base64'),
          format: c.input_audio.format ?? 'wav',
        });
      else if (c.type === 'image_url') {
        const img = imageFromUrl(typeof c.image_url === 'string' ? c.image_url : c.image_url?.url);
        if (img) parts.push(img);
      } else if (c.type === 'video_url') {
        const video = videoFromUrl(typeof c.video_url === 'string' ? c.video_url : c.video_url?.url);
        if (video) parts.push(video);
      }
    }
  }
  return { system, parts };
}

export function parseGemini(body: any): ChatRequest {
  const system = (body.systemInstruction?.parts ?? body.system_instruction?.parts ?? [])
    .map((p: any) => p.text ?? '')
    .join('\n');
  const parts: Part[] = [];
  for (const c of body.contents ?? []) {
    for (const p of c.parts ?? []) {
      if (typeof p.text === 'string') parts.push({ kind: 'text', text: p.text });
      const inline = p.inline_data ?? p.inlineData;
      const mime = String(inline?.mime_type ?? inline?.mimeType ?? '');
      if (inline?.data && mime.startsWith('audio/'))
        parts.push({ kind: 'audio', data: Buffer.from(inline.data, 'base64'), format: mime.split('/')[1]! });
      else if (inline?.data && mime.startsWith('video/'))
        parts.push({ kind: 'video', data: Buffer.from(inline.data, 'base64'), mime });
      else if (inline?.data) parts.push({ kind: 'image', data: Buffer.from(inline.data, 'base64'), mime });
    }
  }
  return { system, parts };
}

export function parseAnthropic(body: any): ChatRequest {
  const system =
    typeof body.system === 'string'
      ? body.system
      : (body.system ?? []).map((b: any) => b.text ?? '').join('\n');
  const parts: Part[] = [];
  let prefill: string | undefined;
  for (const m of body.messages ?? []) {
    const content = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content ?? []);
    if (m.role === 'assistant') {
      prefill = content.map((c: any) => c.text ?? '').join('');
      continue;
    }
    for (const c of content) {
      if (c.type === 'text') parts.push({ kind: 'text', text: c.text });
      else if (c.type === 'image' && c.source?.type === 'base64') {
        parts.push({ kind: 'image', data: Buffer.from(c.source.data, 'base64'), mime: c.source.media_type });
      }
    }
  }
  return { system, parts, prefill };
}

function labelledImages(parts: Part[]): LabelledImages {
  const references = new Map<string, Buffer[]>();
  const frames = new Map<number, Buffer>();
  let refOwner: string | null = null;
  let frameIndex: number | null = null;
  for (const p of parts) {
    if (p.kind === 'text') {
      const ref = new RegExp(`(?:${JUDGE_REFERENCE_LABEL}|${JUDGE_ELEMENT_REFERENCE_LABEL})\\s+(\\S+)`).exec(
        p.text,
      );
      const frame = new RegExp(`${JUDGE_FRAME_LABEL}\\s+(\\d+)`).exec(p.text);
      if (ref) {
        refOwner = ref[1]!.replace(/[^a-z0-9_]/gi, '');
        frameIndex = null;
      } else if (frame) {
        frameIndex = Number(frame[1]);
        refOwner = null;
      } else if (p.text.startsWith(JUDGE_SCENE_REFERENCE_LABEL)) {
        // The scene reference frame is neither a reference of the cast nor a candidate.
        refOwner = null;
        frameIndex = null;
      }
      continue;
    }
    if (p.kind !== 'image') continue;
    if (refOwner) references.set(refOwner, [...(references.get(refOwner) ?? []), p.data]);
    else if (frameIndex !== null) frames.set(frameIndex, p.data);
  }
  return { references, frames };
}

/** The speaker check's audio: each character's reference voice, then the take (docs/design/dialogue.md). */
function labelledAudio(parts: Part[]): { references: Map<string, Buffer>; take: Buffer | null } {
  const references = new Map<string, Buffer>();
  let take: Buffer | null = null;
  let owner: string | null = null;
  let isTake = false;
  for (const p of parts) {
    if (p.kind === 'text') {
      const ref = new RegExp(`${VOICE_REFERENCE_LABEL}\\s+(\\S+)`).exec(p.text);
      if (ref) {
        owner = ref[1]!.replace(/[^a-z0-9_]/gi, '');
        isTake = false;
      } else if (p.text.startsWith(TAKE_AUDIO_LABEL)) {
        owner = null;
        isTake = true;
      }
      continue;
    }
    if (p.kind !== 'audio') continue;
    if (owner) references.set(owner, p.data);
    else if (isTake) take = p.data;
  }
  return { references, take };
}

const imagesOf = (parts: Part[]) =>
  parts.filter((p): p is Extract<Part, { kind: 'image' }> => p.kind === 'image').map((p) => p.data);

/** Routes a chat request to the fixture for its `rideo-task:` marker; unknown tasks get a small echo. */
export function answer(req: ChatRequest, opts: ChatOptions = {}): string {
  const text = [
    req.system,
    ...req.parts.filter((p) => p.kind === 'text').map((p) => (p as { text: string }).text),
  ].join('\n');
  const task = TASK_MARKER_PATTERN.exec(text)?.[1] as LlmTaskId | 'settings.test' | undefined;
  // The Settings page's endpoint test (docs/design/settings.md#endpoint-status-and-tests)
  if (task === 'settings.test') return 'OK';
  const inputText = req.parts.find((p) => p.kind === 'text' && p.text.startsWith(INPUT_PREFIX)) as
    | { text: string }
    | undefined;
  const input = inputText ? JSON.parse(inputText.text.slice(INPUT_PREFIX.length)) : {};
  if (task) opts.onInput?.(task, input);
  const imageCount = req.parts.filter((p) => p.kind === 'image').length;
  const videoCount = req.parts.filter((p) => p.kind === 'video').length;
  // The repair call after an invalid answer (docs/design/ai-gateway.md#structured-tasks)
  const repairing = req.parts.some(
    (p) => p.kind === 'text' && p.text.includes('did not match the required JSON shape'),
  );
  let out: unknown;
  switch (task) {
    case 'screenplay.generate':
      out = screenplayGenerate(input);
      break;
    case 'screenplay.extend':
      out = screenplayExtend(input);
      break;
    case 'clip.plan':
      out = clipPlan(input);
      break;
    case 'media.describe':
      out = mediaDescribe({ imageCount, videoFrameCount: 0, prompt: '', ...input });
      break;
    case 'character.describe':
      out = characterDescribe(input);
      break;
    case 'consistency.judge':
      out = consistencyJudge(input, labelledImages(req.parts));
      break;
    case 'voice.judge':
      out = voiceJudge(input, labelledAudio(req.parts));
      break;
    case 'footage.analyze':
      out = footageAnalyze(input);
      break;
    case 'score.plan':
      out = scorePlan(input);
      break;
    case 'sfx.plan':
      out = sfxPlan(input);
      break;
    case 'dialogue.translate':
      out = translate(input);
      break;
    case 'reframe.focus':
      out = reframeFocus(input, imagesOf(req.parts));
      break;
    case 'thumbnail.pick':
      out = thumbnailPick(input, imagesOf(req.parts));
      break;
    case 'coverage.locate':
      out = coverageLocate(input, imagesOf(req.parts));
      break;
    case 'coverage.hear':
      out = coverageHear(input, opts.heard?.() ?? null);
      break;
    case 'frame.caption':
      out = frameCaption(input, imagesOf(req.parts));
      break;
    case 'frame.reconcile':
      out = frameReconcile(input);
      break;
    case 'reference.check':
      out = referenceCheck(input);
      break;
    case 'brief.adapt':
      out = briefAdapt(input);
      break;
    case 'feedback.scene':
      out = feedbackScene(input, imagesOf(req.parts).length, videoCount > 0, repairing);
      break;
    case 'feedback.listen':
      out = feedbackListen(input, videoCount > 0);
      break;
    case 'sound.check':
      out = soundCheck(input, { watched: videoCount > 0, muffled: opts.muffled?.() ?? false });
      break;
    case 'sound.review':
      out = soundReview(input as never);
      break;
    case 'feedback.film':
      out = feedbackFilm(input);
      break;
    case 'screenplay.review':
      out = screenplayReview(input);
      break;
    case 'screenplay.revise':
      out = screenplayRevise(input);
      break;
    case 'storyboard.review':
      out = storyboardReview(input, imagesOf(req.parts).length);
      break;
    case 'previz.block':
      // a re-blocking whose notes say "unanswerable" gets prose, never JSON: its repair too (docs/design/previz.md)
      if ((input.notes as string[] | undefined)?.some((n) => /unanswerable/i.test(n)))
        return 'I would rather describe the blocking in words.';
      out = previzBlock(input);
      break;
    case 'previz.review':
      out = previzReview(input, imagesOf(req.parts).length);
      break;
    case 'take.watch':
      out = takeWatch(input, videoCount > 0);
      break;
    case 'cast.review':
      out = castReview(input, imageCount);
      break;
    default:
      out = { ok: true, echo: text.slice(0, 200) };
  }
  return JSON.stringify(out);
}

/** What the mock "reasons" before it answers when reasoning is on and no `thinking_budget` caps it: a long review's. */
export const MOCK_REASONING_TOKENS = 9_000;

/**
 * An OpenAI-style answer within the call's `max_tokens`, which counts the model's reasoning too, as `qwen3.8-max` does
 * from November 12, 2026 (docs/design/ai-gateway.md#reasoning): a call that names a limit gets `limit - reasoning`
 * tokens (4 characters each) of answer, and an answer longer than that is cut (`finish_reason: length`). Reasoning is
 * none when `enable_thinking` is false, else `thinking_budget`, else `MOCK_REASONING_TOKENS`. A call without a limit
 * is answered whole.
 */
export function withinLimit(body: any, answer: string): { content: string; cut: boolean; reasoning: number } {
  const reasoning =
    body?.enable_thinking === false
      ? 0
      : typeof body?.thinking_budget === 'number'
        ? body.thinking_budget
        : MOCK_REASONING_TOKENS;
  if (typeof body?.max_tokens !== 'number') return { content: answer, cut: false, reasoning };
  const room = Math.max(0, body.max_tokens - reasoning) * 4;
  if (answer.length <= room) return { content: answer, cut: false, reasoning };
  return { content: answer.slice(0, room), cut: true, reasoning: Math.min(reasoning, body.max_tokens) };
}

function usage(req: ChatRequest, out: string) {
  const inTokens =
    Math.ceil(JSON.stringify(req.parts.filter((p) => p.kind === 'text')).length / 4) +
    req.parts.filter((p) => p.kind === 'image').length * 258 +
    req.parts.filter((p) => p.kind === 'video').length * 1300;
  return { input: inTokens, output: Math.ceil(out.length / 4) };
}

/**
 * A streamed chat completion as OpenAI sends it (docs/design/ai-gateway.md#proxy-usage-llm-vision-stt-embeddings): the
 * content in three deltas, the usage in a last event when `stream_options.include_usage` asks for it, then `[DONE]`.
 */
function chatStream(
  body: any,
  content: string,
  u: { input: number; output: number },
  finish: 'stop' | 'length' = 'stop',
): ProxyResponse {
  const id = `chatcmpl-mock-${Date.now()}`;
  const event = (payload: object) =>
    `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: body.model ?? 'mock-llm', ...payload })}\n\n`;
  const third = Math.ceil(content.length / 3);
  const pieces = [content.slice(0, third), content.slice(third, 2 * third), content.slice(2 * third)];
  let out = event({
    choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
  });
  for (const piece of pieces)
    out += event({ choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] });
  out += event({ choices: [{ index: 0, delta: {}, finish_reason: finish }] });
  if (body.stream_options?.include_usage)
    out += event({
      choices: [],
      usage: { prompt_tokens: u.input, completion_tokens: u.output, total_tokens: u.input + u.output },
    });
  return {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
    body: `${out}data: [DONE]\n\n`,
  };
}

export function handleChat(path: string, body: any, opts: ChatOptions = {}): ProxyResponse {
  const json = (payload: unknown): ProxyResponse => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (/chat\/completions$/.test(path)) {
    const refusal = audioRefusal(body);
    if (refusal)
      return {
        status: 400,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ error: { message: refusal, type: 'invalid_request_error' } }),
      };
    const req = parseOpenAi(body);
    const { content, cut, reasoning } = withinLimit(body, answer(req, opts));
    const u = usage(req, content);
    u.output += reasoning;
    const finish = cut ? 'length' : 'stop';
    if (body.stream === true) return chatStream(body, content, u, finish);
    return json({
      id: `chatcmpl-mock-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: body.model ?? 'mock-llm',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finish }],
      usage: { prompt_tokens: u.input, completion_tokens: u.output, total_tokens: u.input + u.output },
    });
  }
  if (/:generateContent$/.test(path)) {
    const req = parseGemini(body);
    const text = answer(req, opts);
    const u = usage(req, text);
    return json({
      candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }],
      usageMetadata: {
        promptTokenCount: u.input,
        candidatesTokenCount: u.output,
        totalTokenCount: u.input + u.output,
      },
      modelVersion: 'mock-gemini',
    });
  }
  if (/\/messages$/.test(path)) {
    const req = parseAnthropic(body);
    let text = answer(req, opts);
    if (req.prefill && text.startsWith(req.prefill)) text = text.slice(req.prefill.length);
    const u = usage(req, text);
    return json({
      id: `msg_mock_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      model: body.model ?? 'mock-claude',
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      usage: { input_tokens: u.input, output_tokens: u.output },
    });
  }
  return {
    status: 404,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ error: 'unknown mock proxy path' }),
  };
}

/** Minimal multipart reader (transcription uploads): returns the named file part. */
export function multipartFile(body: Buffer, contentType: string, field = 'file'): Buffer | null {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  if (!boundary) return null;
  const marker = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  let start = body.indexOf(marker);
  while (start >= 0) {
    const next = body.indexOf(marker, start + marker.length);
    if (next < 0) break;
    const part = body.subarray(start + marker.length, next);
    const headerEnd = part.indexOf('\r\n\r\n');
    const headers = part.subarray(0, headerEnd).toString();
    if (new RegExp(`name="${field}"`).test(headers)) return part.subarray(headerEnd + 4, part.length - 2);
    start = next;
  }
  return null;
}

/** How many times each "drawn missing" shot was read, by its description. */
const missingReads = new Map<string, number>();

/**
 * `frame.reconcile` (docs/design/first-pass.md#the-video-reads-its-first-frame): the frame agrees with its shot,
 * unless the shot says "drawn otherwise", whose frame shows the gate open, or "drawn missing", whose first frame draws
 * the lamp too dim and the gate ajar and whose later frames leave the gate out
 * (docs/design/first-pass.md#frames-that-follow-their-shot).
 */
function frameReconcile(input: { shot: { description: string; action: string } }) {
  const { description, action } = input.shot;
  if (/drawn missing/i.test(description)) {
    const n = (missingReads.get(description) ?? 0) + 1;
    missingReads.set(description, n);
    return n === 1
      ? {
          description,
          action,
          redraw: true,
          fix: 'the lamp glows bright; the gate stands closed',
          conflicts: ['the lamp is too dim', 'the gate is ajar, not closed'],
          missing: [],
        }
      : {
          description,
          action,
          redraw: true,
          fix: 'the gate stands closed behind them',
          conflicts: ['the gate is missing'],
          missing: ['the gate'],
        };
  }
  if (!/drawn otherwise/i.test(description))
    return { description, action, conflicts: [], missing: [], redraw: false };
  return {
    redraw: true,
    fix: 'the gate stands closed behind them',
    // The sentence the frame contradicts gives way to what it shows
    description: `As drawn: ${description.replace(/[^.]*drawn otherwise[^.]*\.?/gi, '').trim()} The gate stands open.`,
    action: `${action} Through the open gate.`,
    conflicts: ['the gate is open, not closed'],
  };
}

/**
 * `reference.check` (docs/design/first-pass.md#references-that-match-their-subject): a reference matches its subject,
 * unless the subject's description says "drawn wrong".
 */
function referenceCheck(input: { subject: { description: string } }) {
  return /drawn wrong/i.test(input.subject.description)
    ? { matches: false, issues: ['a toy peeks out of the backpack'], fix: "the backpack's top is closed" }
    : { matches: true, issues: [], fix: '' };
}

/**
 * `brief.adapt` (docs/design/first-pass.md#the-brief-adapted-for-the-video-model): two riders "side by side" are four
 * characters in one moment, filmed far off; any other brief is left as it is.
 */
function briefAdapt(input: { prompt: string }) {
  if (!/side by side/i.test(input.prompt)) return { moments: [], prompt: input.prompt };
  return {
    moments: [
      {
        asked: 'riding side by side',
        why: 'four characters in one moment; the video model keeps three at most',
        filmed: 'they ride side by side along the far fence, small against the hills',
      },
    ],
    prompt: input.prompt.replace(
      /side by side/gi,
      'side by side along the far fence, small against the hills',
    ),
  };
}
