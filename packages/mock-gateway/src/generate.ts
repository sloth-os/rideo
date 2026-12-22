import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { runFfmpeg, synthesizeFrame, synthesizeMusic, synthesizeVideo } from './media';
import { type MediaModality, MOCK_MODELS } from './models';
import { decodePng, encodePng, isPng, parseDataUri, type Rgba } from './png';
import { allSignatures, type Rgb, signatureColor } from './signature';
import { type RunResult, TaskError } from './tasks';

const execFileP = promisify(execFile);

export interface GenerateContext {
  dir: string;
  fileUrl: (name: string) => string;
  /** True when this generation should drift (identity lost) — MOCK_FLAKY_EVERY / metadata.mock_flaky. */
  flaky: boolean;
  /** True when this video should jump inside the shot (a flash cut) — MOCK_JUMP_EVERY / metadata.mock_jump. */
  jump?: boolean;
  /**
   * True when a multi-shot sequence should join its shots without a cut (one continuous picture), as a render whose
   * shots dissolve into each other looks to the split — blendCuts() / metadata.mock_blend.
   */
  blend?: boolean;
}

export interface ValidationIssue {
  loc: string;
  msg: string;
}

const ENVELOPE = new Set(['model', 'input', 'parameters', 'routing', 'metadata']);

const PARAMS: Record<MediaModality, Set<string>> = {
  image: new Set([
    'background',
    'compression',
    'delivery',
    'dimensions',
    'file_format',
    'guidance_scale',
    'inference_steps',
    'negative_prompt',
    'output_count',
    'quality',
    'seed',
    'strength',
    'style',
    'watermark',
  ]),
  video: new Set([
    'camera_motion',
    'dimensions',
    'duration_seconds',
    'enhance_prompt',
    'file_format',
    'fps',
    'frame_count',
    'guidance_scale',
    'include_audio',
    'include_last_frame',
    'motion_intensity',
    'negative_prompt',
    'seed',
    'watermark',
  ]),
  music: new Set([
    'bitrate_kbps',
    'bpm',
    'duration_seconds',
    'enhance_lyrics',
    'file_format',
    'guidance_scale',
    'inference_steps',
    'instrumental',
    'key',
    'negative_prompt',
    'novelty',
    'output_count',
    'provenance',
    'reference_audio_strength',
    'respect_section_durations',
    'sample_rate_hz',
    'scale',
    'seed',
    'style',
    'style_strength',
    'time_signature',
    'title',
    'vocal_gender',
    'vocal_language',
    'voice',
  ]),
};

const PART_TYPES: Record<MediaModality, Set<string>> = {
  image: new Set(['text', 'image']),
  video: new Set(['text', 'image', 'audio', 'video']),
  music: new Set(['text', 'lyrics', 'image', 'audio']),
};

const ROLES: Record<string, Set<string>> = {
  'video:image': new Set(['first_frame', 'last_frame', 'reference_image']),
  'video:audio': new Set(['reference_audio']),
  'video:video': new Set(['reference_video']),
  'music:audio': new Set(['reference_audio', 'continuation_audio']),
};

export interface Part {
  type: string;
  text?: string;
  uri?: string;
  role?: string;
}

/** Strict request validation, mirroring the gateway: unknown envelope or parameter fields are 422s. */
export function validateRequest(modality: MediaModality, body: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return [{ loc: 'body', msg: 'must be an object' }];
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b))
    if (!ENVELOPE.has(k)) issues.push({ loc: k, msg: 'extra fields not permitted' });
  if (!Array.isArray(b.input) || b.input.length === 0) {
    issues.push({ loc: 'input', msg: 'must be a non-empty list' });
  } else {
    (b.input as Part[]).forEach((p, i) => {
      if (!p || typeof p !== 'object' || !PART_TYPES[modality].has(p.type)) {
        issues.push({ loc: `input.${i}.type`, msg: `unsupported part type for ${modality}` });
        return;
      }
      if (p.type === 'text' || p.type === 'lyrics') {
        if (typeof p.text !== 'string' || p.text.length === 0)
          issues.push({ loc: `input.${i}.text`, msg: 'required' });
      } else {
        if (typeof p.uri !== 'string' || !/^(https?:\/\/|data:)/.test(p.uri)) {
          issues.push({ loc: `input.${i}.uri`, msg: 'must be an absolute http(s) or data URI' });
        }
        const allowed = ROLES[`${modality}:${p.type}`];
        if (p.role !== undefined && !allowed?.has(p.role)) {
          issues.push({ loc: `input.${i}.role`, msg: `invalid role ${p.role}` });
        }
      }
    });
  }
  if (b.parameters !== undefined) {
    if (!b.parameters || typeof b.parameters !== 'object')
      issues.push({ loc: 'parameters', msg: 'must be an object' });
    else
      for (const k of Object.keys(b.parameters))
        if (!PARAMS[modality].has(k))
          issues.push({ loc: `parameters.${k}`, msg: 'extra fields not permitted' });
  }
  return issues;
}

export async function loadUri(uri: string): Promise<Buffer> {
  const data = parseDataUri(uri);
  if (data) return data.data;
  const res = await fetch(uri);
  if (!res.ok) throw new TaskError('invalid_input', `could not fetch ${uri}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function promptOf(parts: Part[]): string {
  return parts
    .filter((p) => p.type === 'text')
    .map((p) => p.text ?? '')
    .join('\n');
}

function referenceSheetName(prompt: string): string | null {
  if (!/(Character|Element) reference (sheet|image)/i.test(prompt)) return null;
  const m = /no text\.\s+([^:]{1,80}):/.exec(prompt);
  return m ? m[1]!.trim() : null;
}

async function signaturesFromImages(parts: Part[]): Promise<Rgb[]> {
  const sigs: Rgb[] = [];
  for (const p of parts) {
    if (p.type !== 'image' || !p.uri || p.role === 'first_frame' || p.role === 'last_frame') continue;
    const buf = await loadUri(p.uri);
    if (!isPng(buf)) continue;
    for (const s of allSignatures(decodePng(buf)))
      if (!sigs.some((x) => x.every((v, i) => Math.abs(v - s[i]!) < 30))) sigs.push(s);
  }
  return sigs;
}

function dims(params: Record<string, unknown> | undefined, fallback: { width: number; height: number }) {
  const d = params?.dimensions as { width?: number; height?: number } | undefined;
  const width = Math.max(64, Math.min(2048, Math.round(d?.width ?? fallback.width)));
  const height = Math.max(64, Math.min(2048, Math.round(d?.height ?? fallback.height)));
  return { width, height };
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

/**
 * A sheet's grid (docs/design/storyboard.md#scene-sheets): "A storyboard sheet of six panels in two columns
 * and three rows".
 */
function sheetGrid(prompt: string): { columns: number; rows: number } | null {
  // A scene's storyboard sheet, or a character's turnaround (docs/design/first-pass.md#a-characters-views-drawn-on-one-sheet)
  const m =
    /^(?:A storyboard sheet|Character reference sheet) of \w+ panels? in (\w+) columns? and (\w+) rows?/i.exec(
      prompt,
    );
  if (!m) return null;
  const n = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUMBER_WORDS.indexOf(w.toLowerCase()));
  const columns = n(m[1]!);
  const rows = n(m[2]!);
  return columns > 0 && rows > 0 ? { columns, rows } : null;
}

/** A white canvas of the grid's panels, each a frame of its own with the references' signatures, thin gutters between. */
function synthesizeSheet(
  width: number,
  height: number,
  grid: { columns: number; rows: number },
  seed: number,
  sigs: Rgb[],
): Rgba {
  const gutter = Math.max(4, Math.round(Math.min(width, height) * 0.02));
  const cellW = Math.floor((width - gutter * (grid.columns + 1)) / grid.columns);
  const cellH = Math.floor((height - gutter * (grid.rows + 1)) / grid.rows);
  const data = Buffer.alloc(width * height * 4, 255);
  for (let r = 0; r < grid.rows; r++)
    for (let c = 0; c < grid.columns; c++) {
      const panel = synthesizeFrame(cellW, cellH, seed ^ (r * grid.columns + c + 1), sigs);
      const x0 = gutter + c * (cellW + gutter);
      const y0 = gutter + r * (cellH + gutter);
      for (let y = 0; y < cellH; y++)
        panel.data.copy(data, ((y0 + y) * width + x0) * 4, y * cellW * 4, (y + 1) * cellW * 4);
    }
  return { width, height, data };
}

export async function runImage(body: Record<string, any>, ctx: GenerateContext): Promise<RunResult> {
  const parts = body.input as Part[];
  const params = (body.parameters ?? {}) as Record<string, unknown>;
  const prompt = promptOf(parts);
  const { width, height } = dims(params, { width: 1024, height: 1024 });
  const count = Math.max(1, Math.min(4, Number(params.output_count ?? 1)));
  const sheetName = referenceSheetName(prompt);
  let sigs = await signaturesFromImages(parts);
  if (sheetName && sigs.length === 0) sigs = [signatureColor(sheetName)];
  if (sheetName && sigs.length > 1) sigs = sigs.slice(0, 1);
  if (ctx.flaky) sigs = [];
  const outputs = [];
  for (let i = 0; i < count; i++) {
    const seed = hash(prompt) ^ Number(params.seed ?? 0) ^ i;
    const grid = sheetGrid(prompt);
    const png = encodePng(
      grid ? synthesizeSheet(width, height, grid, seed, sigs) : synthesizeFrame(width, height, seed, sigs),
    );
    const name = `${randomBytes(8).toString('hex')}.png`;
    if (params.delivery === 'inline') {
      outputs.push({ uri: `data:image/png;base64,${png.toString('base64')}`, mime_type: 'image/png' });
    } else {
      await writeFile(join(ctx.dir, name), png);
      outputs.push({ uri: ctx.fileUrl(name), mime_type: 'image/png', revised_prompt: prompt.slice(0, 200) });
    }
  }
  return { outputs, usage: { output_count: count } };
}

/** Decodes the reference audio parts and joins them (each speaker's sample in order). */
async function referenceAudio(parts: Part[], dir: string, name: string): Promise<string | undefined> {
  const audio = parts.filter(
    (p) => p.type === 'audio' && (p.role ?? 'reference_audio') === 'reference_audio',
  );
  if (!audio.length) return undefined;
  const inputs: string[] = [];
  for (const [i, p] of audio.entries()) {
    const path = join(dir, `${name}-ref-${i}`);
    await writeFile(path, await loadUri(p.uri!));
    inputs.push(path);
  }
  const out = join(dir, `${name}-audio.wav`);
  const filter =
    inputs.length === 1
      ? '[0:a]aformat=sample_rates=48000:channel_layouts=mono[out]'
      : `${inputs.map((_, i) => `[${i}:a]aformat=sample_rates=48000:channel_layouts=mono[a${i}]`).join(';')};${inputs.map((_, i) => `[a${i}]`).join('')}concat=n=${inputs.length}:v=0:a=1[out]`;
  await runFfmpeg([...inputs.flatMap((p) => ['-i', p]), '-filter_complex', filter, '-map', '[out]', out]);
  return out;
}

async function videoDuration(path: string): Promise<number> {
  const { stdout } = await execFileP(process.env.RIDEO_FFPROBE_PATH ?? 'ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=duration',
    '-of',
    'csv=p=0',
    path,
  ]);
  return Number.parseFloat(stdout) || 5;
}

/**
 * The mock multi-shot model: each `Shot k (D s)` of the prompt becomes a segment of D seconds (the first from the
 * first frame), with its own texture and the identity signatures of the references, joined by hard cuts; with sound
 * when asked (`include_audio`).
 */
async function multiShot(
  parts: Part[],
  params: Record<string, unknown>,
  ctx: GenerateContext,
  name: string,
  prompt: string,
  width: number,
  height: number,
): Promise<RunResult> {
  // `Shot k (D s)` (version 1) or `Shot k [a-bs]` (version 2, Wan 3.0's labels)
  const durations = [...prompt.matchAll(/Shot \d+ (?:\(([\d.]+) s\)|\[([\d.]+)-([\d.]+)s\])/g)].map((m) =>
    Math.max(1, m[1] !== undefined ? Number(m[1]) : Number(m[3]) - Number(m[2])),
  );
  const first = parts.find((p) => p.type === 'image' && p.role === 'first_frame');
  const sigs = ctx.flaky ? [] : await signaturesFromImages(parts);
  // A drifting generation also loses the voices, as a single take does
  const sound = !!params.include_audio && !ctx.flaky;
  const total = durations.reduce((n, d) => n + d, 0);
  // Shots that dissolve into each other: one continuous picture, so the split finds no cut
  if (ctx.blend) {
    await synthesizeVideo({
      dir: ctx.dir,
      name,
      width,
      height,
      durationSec: total,
      includeAudio: sound,
      ...(first?.uri && !ctx.flaky
        ? { firstFrame: await loadUri(first.uri) }
        : {
            frame: synthesizeFrame(
              width - (width % 2),
              height - (height % 2),
              hash(prompt) ^ Number(params.seed ?? 0) ^ 7919,
              sigs,
              30,
            ),
          }),
    });
    return {
      outputs: [{ uri: ctx.fileUrl(`${name}.mp4`), mime_type: 'video/mp4' }],
      usage: { output_count: 1, duration_seconds: total },
    };
  }
  const files: string[] = [];
  for (const [k, d] of durations.entries()) {
    const seg = `${name}-seg${k}`;
    const frame = synthesizeFrame(
      width - (width % 2),
      height - (height % 2),
      hash(prompt) ^ Number(params.seed ?? 0) ^ ((k + 1) * 7919),
      sigs,
      k % 2 === 1 ? 200 : 30,
    );
    await synthesizeVideo({
      dir: ctx.dir,
      name: seg,
      width,
      height,
      durationSec: d,
      includeAudio: sound,
      ...(k === 0 && first?.uri && !ctx.flaky ? { firstFrame: await loadUri(first.uri) } : { frame }),
    });
    files.push(join(ctx.dir, `${seg}.mp4`));
  }
  const list = join(ctx.dir, `${name}-list.txt`);
  await writeFile(list, files.map((f) => `file '${f}'`).join('\n'));
  await runFfmpeg([
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    list,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    ...(sound ? ['-c:a', 'aac'] : []),
    '-movflags',
    '+faststart',
    join(ctx.dir, `${name}.mp4`),
  ]);
  return {
    outputs: [{ uri: ctx.fileUrl(`${name}.mp4`), mime_type: 'video/mp4' }],
    usage: { output_count: 1, duration_seconds: total },
  };
}

/** Audio-driven lip sync: the reference video's pictures with the reference audio as its sound. */
async function lipSync(parts: Part[], ctx: GenerateContext, name: string): Promise<RunResult> {
  const video = parts.find((p) => p.type === 'video' && p.role === 'reference_video')!;
  const src = join(ctx.dir, `${name}-src.mp4`);
  await writeFile(src, await loadUri(video.uri!));
  const audio = await referenceAudio(parts, ctx.dir, name);
  if (!audio) throw new TaskError('invalid_input', 'lip sync needs reference_audio');
  const out = join(ctx.dir, `${name}.mp4`);
  await runFfmpeg([
    '-i',
    src,
    '-i',
    audio,
    '-map',
    '0:v',
    '-map',
    '1:a',
    '-af',
    'apad',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    '-t',
    String(await videoDuration(src)),
    '-movflags',
    '+faststart',
    out,
  ]);
  return {
    outputs: [{ uri: ctx.fileUrl(`${name}.mp4`), mime_type: 'video/mp4' }],
    usage: { output_count: 1 },
  };
}

export async function runVideo(body: Record<string, any>, ctx: GenerateContext): Promise<RunResult> {
  const parts = body.input as Part[];
  const params = (body.parameters ?? {}) as Record<string, unknown>;
  const prompt = promptOf(parts);
  const { width, height } = dims(params, { width: 1280, height: 720 });
  // The model's own range (mock-wan3-v1 renders up to 30 s)
  const limits = MOCK_MODELS.find((m) => m.id === body.model)?.limits as
    | { max_duration_seconds?: number }
    | undefined;
  const durationSec = Math.max(
    2,
    Math.min(limits?.max_duration_seconds ?? 10, Number(params.duration_seconds ?? 5)),
  );
  // HappyWan reads a reference video only from a URL, never inline (docs/design/public-links.md#videos-to-models)
  if (
    body.model === 'mock-happywan-v1' &&
    parts.some((p) => p.type === 'video' && typeof p.uri === 'string' && p.uri.startsWith('data:'))
  )
    throw new TaskError('invalid_input', 'a reference video is taken only as an http(s) URL, not inline');
  const first = parts.find((p) => p.type === 'image' && p.role === 'first_frame');
  const name = randomBytes(8).toString('hex');
  // A multi-shot prompt (docs/design/multi-shot.md): one segment per shot, hard cuts between them.
  const sequence = /A multi-shot sequence of (\d+) shots/.exec(prompt);
  if (sequence) return multiShot(parts, params, ctx, name, prompt, width, height);
  // Enhancement (docs/design/finishing.md#mock-gateway): the reference video at the asked size and rate.
  if (body.model === 'mock-enhance-v1') return enhance(parts, params, ctx, name);
  // Segmentation (docs/design/editor.md#segmentation-masks-remove-the-background): a matte of the reference video.
  if (body.model === 'mock-segment-v1') return segment(parts, ctx, name);
  // Performance (docs/design/performance.md#mock-gateway): the first frame acting the reference video.
  if (body.model === 'mock-performance-v1') return perform(parts, params, ctx, name, width, height);
  // Audio-driven lip sync: a reference video and audio without a first frame (a motion reference has a prompt
  // and a first frame).
  if (isLipSyncRequest(parts)) return lipSync(parts, ctx, name);
  // Video-to-video edit (docs/design/take-editing.md): a reference video and an instruction, no first frame.
  if (
    parts.some((p) => p.type === 'video' && p.role === 'reference_video') &&
    !parts.some((p) => p.type === 'image' && p.role === 'first_frame')
  )
    return editVideo(parts, ctx, name, prompt);
  const last = parts.find((p) => p.type === 'image' && p.role === 'last_frame');
  // A drifting generation also loses the voices: its sound is the plain tone.
  const audioPath =
    params.include_audio && !ctx.flaky ? await referenceAudio(parts, ctx.dir, name) : undefined;
  if (first?.uri && !ctx.flaky) {
    await synthesizeVideo({
      dir: ctx.dir,
      name,
      width,
      height,
      durationSec,
      firstFrame: await loadUri(first.uri),
      includeAudio: !!params.include_audio,
      audioPath,
    });
    if (last?.uri)
      await endOn(join(ctx.dir, `${name}.mp4`), await loadUri(last.uri), ctx.dir, name, durationSec);
  } else {
    const sigs = ctx.flaky ? [] : await signaturesFromImages(parts);
    const frame = synthesizeFrame(
      width - (width % 2),
      height - (height % 2),
      hash(prompt) ^ Number(params.seed ?? 0),
      sigs,
    );
    await synthesizeVideo({
      dir: ctx.dir,
      name,
      width,
      height,
      durationSec,
      frame,
      includeAudio: !!params.include_audio,
      audioPath,
    });
  }
  // A stray cut inside the shot, away from the judge's sample points (docs/design/continuity.md#quality-checks-in-the-gate).
  if (ctx.jump) await flashCut(join(ctx.dir, `${name}.mp4`), ctx.dir, name, durationSec);
  return {
    outputs: [
      {
        uri: ctx.fileUrl(`${name}.mp4`),
        mime_type: 'video/mp4',
        cover_uri: ctx.fileUrl(`${name}-frame.png`),
      },
    ],
    usage: { output_count: 1, duration_seconds: durationSec },
  };
}

/** The mock enhancement model: Lanczos scaling to `dimensions` and frame-rate conversion to `fps`. */
async function enhance(
  parts: Part[],
  params: Record<string, unknown>,
  ctx: GenerateContext,
  name: string,
): Promise<RunResult> {
  const ref = parts.find((p) => p.type === 'video' && p.role === 'reference_video');
  if (!ref?.uri) throw new Error('enhancement needs a reference_video');
  const src = join(ctx.dir, `${name}-src.mp4`);
  await writeFile(src, await loadUri(ref.uri));
  const d = (params.dimensions ?? {}) as { width?: number; height?: number };
  const fps = Number(params.fps ?? 0);
  const filters = [
    ...(d.width && d.height
      ? [`scale=${d.width - (d.width % 2)}:${d.height - (d.height % 2)}:flags=lanczos`]
      : []),
    ...(fps > 0 ? [`framerate=fps=${fps}`] : []),
    'format=yuv420p',
  ];
  await runFfmpeg([
    '-i',
    src,
    '-vf',
    filters.join(','),
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '18',
    join(ctx.dir, `${name}.mp4`),
  ]);
  return {
    outputs: [{ uri: ctx.fileUrl(`${name}.mp4`), mime_type: 'video/mp4' }],
    usage: { output_count: 1, duration_seconds: await videoDuration(join(ctx.dir, `${name}.mp4`)) },
  };
}

/**
 * The mock segmentation model: a matte the size, length and frame rate of the reference video, white in an ellipse
 * around the middle (where the mock's subjects stand), black elsewhere.
 */
async function segment(parts: Part[], ctx: GenerateContext, name: string): Promise<RunResult> {
  const ref = parts.find((p) => p.type === 'video' && p.role === 'reference_video');
  if (!ref?.uri) throw new Error('segmentation needs a reference_video');
  const src = join(ctx.dir, `${name}-src.mp4`);
  await writeFile(src, await loadUri(ref.uri));
  await runFfmpeg([
    '-i',
    src,
    '-vf',
    "format=gray,geq=lum='if(lt(hypot((X-W/2)/(W*0.25),(Y-H*0.55)/(H*0.4)),1),255,0)',format=yuv420p",
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '12',
    join(ctx.dir, `${name}.mp4`),
  ]);
  return {
    outputs: [{ uri: ctx.fileUrl(`${name}.mp4`), mime_type: 'video/mp4' }],
    usage: { output_count: 1, duration_seconds: await videoDuration(join(ctx.dir, `${name}.mp4`)) },
  };
}

/**
 * The mock performance model: the first frame as it is (the characters' colours stay, so the judge passes), with the
 * performance playing in the bottom-right corner, for the requested length or the performance's when shorter.
 */
async function perform(
  parts: Part[],
  params: Record<string, unknown>,
  ctx: GenerateContext,
  name: string,
  width: number,
  height: number,
): Promise<RunResult> {
  const ref = parts.find((p) => p.type === 'video' && p.role === 'reference_video');
  const first = parts.find((p) => p.type === 'image' && p.role === 'first_frame');
  if (!ref?.uri || !first?.uri) throw new Error('a performance needs a first_frame and a reference_video');
  const src = join(ctx.dir, `${name}-performance.mp4`);
  const still = join(ctx.dir, `${name}-first.png`);
  await writeFile(src, await loadUri(ref.uri));
  await writeFile(still, await loadUri(first.uri));
  const length = Math.min(10, Number(params.duration_seconds ?? 10), await videoDuration(src));
  const out = join(ctx.dir, `${name}.mp4`);
  await runFfmpeg([
    '-loop',
    '1',
    '-i',
    still,
    '-i',
    src,
    '-filter_complex',
    `[0:v]scale=${width}:${height},setsar=1[bg];[1:v]scale=${Math.round(width / 4 / 2) * 2}:-2[pip];[bg][pip]overlay=W-w-8:H-h-8,format=yuv420p[v]`,
    '-map',
    '[v]',
    '-t',
    String(Math.max(1, length)),
    '-r',
    '24',
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    out,
  ]);
  return {
    outputs: [{ uri: ctx.fileUrl(`${name}.mp4`), mime_type: 'video/mp4' }],
    usage: { output_count: 1, duration_seconds: await videoDuration(out) },
  };
}

/**
 * The mock edit model: the reference video mirrored for a new angle, otherwise slightly brighter; the colours that
 * carry identities survive, so the judge can verify the result.
 */
async function editVideo(
  parts: Part[],
  ctx: GenerateContext,
  name: string,
  prompt: string,
): Promise<RunResult> {
  const video = parts.find((p) => p.type === 'video' && p.role === 'reference_video')!;
  const src = join(ctx.dir, `${name}-src.mp4`);
  await writeFile(src, await loadUri(video.uri!));
  const out = join(ctx.dir, `${name}.mp4`);
  const vf = /new camera angle/i.test(prompt) ? 'hflip' : 'eq=brightness=0.03';
  await runFfmpeg([
    '-i',
    src,
    '-vf',
    `${vf},format=yuv420p`,
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '20',
    '-movflags',
    '+faststart',
    out,
  ]);
  return {
    outputs: [{ uri: ctx.fileUrl(`${name}.mp4`), mime_type: 'video/mp4' }],
    usage: { output_count: 1, duration_seconds: await videoDuration(src) },
  };
}

export function isLipSyncRequest(parts: { type?: string; role?: string }[]): boolean {
  const has = (type: string, role: string) => parts.some((p) => p.type === type && (p.role ?? role) === role);
  return has('video', 'reference_video') && has('audio', 'reference_audio') && !has('image', 'first_frame');
}

/** The video ends on the given last frame: a one-second crossfade into it (`last_frame`). */
async function endOn(video: string, lastFrame: Buffer, dir: string, name: string, durationSec: number) {
  const still = join(dir, `${name}-last.png`);
  await writeFile(still, lastFrame);
  const tmp = join(dir, `${name}-main.mp4`);
  await rename(video, tmp);
  const fade = Math.min(1, durationSec / 3);
  const probe = await execFileP(process.env.RIDEO_FFPROBE_PATH ?? 'ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height',
    '-of',
    'csv=p=0',
    tmp,
  ]);
  const [w, h] = probe.stdout.trim().split(',');
  await runFfmpeg([
    '-i',
    tmp,
    '-loop',
    '1',
    '-framerate',
    '24',
    '-t',
    String(fade + 0.5),
    '-i',
    still,
    '-filter_complex',
    `[1:v]scale=${w}:${h},setsar=1,format=yuv420p,fps=24[l];[0:v]setsar=1,format=yuv420p,fps=24[m];[m][l]xfade=transition=fade:duration=${fade}:offset=${Math.max(0, durationSec - fade)}[v]`,
    '-map',
    '[v]',
    '-map',
    '0:a?',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '20',
    '-c:a',
    'copy',
    '-t',
    String(durationSec),
    '-movflags',
    '+faststart',
    video,
  ]);
}

export async function runMusic(body: Record<string, any>, ctx: GenerateContext): Promise<RunResult> {
  const parts = body.input as Part[];
  const params = (body.parameters ?? {}) as Record<string, unknown>;
  const durationSec = Math.max(5, Math.min(300, Number(params.duration_seconds ?? 30)));
  const format = params.file_format === 'wav' ? 'wav' : 'mp3';
  const name = randomBytes(8).toString('hex');
  await synthesizeMusic({ dir: ctx.dir, name, durationSec, seed: hash(promptOf(parts)), format });
  const lyrics =
    params.instrumental === false
      ? `[Verse]\n${promptOf(parts).slice(0, 80)}\n[Chorus]\nLa la la`
      : undefined;
  return {
    outputs: [
      { uri: ctx.fileUrl(`${name}.${format}`), mime_type: format === 'wav' ? 'audio/wav' : 'audio/mpeg' },
    ],
    usage: { output_count: 1, duration_seconds: durationSec },
    lyrics,
  };
}

/**
 * A flash over 30–37% of the video, black then white: the black-to-white step is a maximal change for any picture,
 * so the temporal check always sees it (an inversion of a mid-grey picture barely changes it).
 */
async function flashCut(video: string, dir: string, name: string, durationSec: number): Promise<void> {
  const tmp = join(dir, `${name}-jump.mp4`);
  const a = (durationSec * 0.3).toFixed(3);
  const m = (durationSec * 0.335).toFixed(3);
  const b = (durationSec * 0.37).toFixed(3);
  await runFfmpeg([
    '-i',
    video,
    '-vf',
    `drawbox=x=0:y=0:w=iw:h=ih:color=black@1:t=fill:enable='between(t,${a},${m})',drawbox=x=0:y=0:w=iw:h=ih:color=white@1:t=fill:enable='between(t,${m},${b})'`,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    tmp,
  ]);
  await rename(tmp, video);
}
