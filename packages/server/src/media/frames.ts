import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Ffmpeg, MediaError } from './ffmpeg';

/** Single frame at `atSec`, scaled to at most `maxWidth` (PNG). */
export async function extractFrame(
  ff: Ffmpeg,
  input: string,
  atSec: number,
  out: string,
  maxWidth?: number,
  signal?: AbortSignal,
): Promise<string> {
  const vf = maxWidth ? ['-vf', `scale='min(${maxWidth},iw)':-2`] : [];
  await ff.run(['-ss', Math.max(0, atSec).toFixed(3), '-i', input, '-frames:v', '1', ...vf, out], { signal });
  return out;
}

/** The frame at `atSec`, or the nearest earlier one when the pictures end before (the sound can be longer). */
export async function extractFrameNear(
  ff: Ffmpeg,
  input: string,
  atSec: number,
  out: string,
  maxWidth?: number,
  signal?: AbortSignal,
): Promise<string> {
  for (let at = atSec; at >= 0; at -= 0.25) {
    await extractFrame(ff, input, at, out, maxWidth, signal);
    if (existsSync(out)) return out;
  }
  await extractFrame(ff, input, 0, out, maxWidth, signal);
  if (!existsSync(out)) throw new MediaError(`no video frame in ${input}`);
  return out;
}

/** The last decodable frame at full resolution (continuity chaining). */
export async function extractLastFrame(
  ff: Ffmpeg,
  input: string,
  durationSec: number,
  fps: number,
  out: string,
  signal?: AbortSignal,
): Promise<string> {
  const back = Math.max(0.05, 2 / Math.max(1, fps));
  const tryRun = (args: string[]) =>
    ff.run(args, { signal }).then(
      () => existsSync(out),
      () => false,
    );
  // The sound can outlast the pictures (dialogue, provider padding): widen the window until a frame is found.
  for (const window of [back, 1, 3]) {
    if (
      await tryRun([
        '-sseof',
        `-${window.toFixed(3)}`,
        '-i',
        input,
        '-map',
        '0:v:0',
        '-update',
        '1',
        '-q:v',
        '1',
        out,
      ])
    )
      return out;
  }
  await ff.run(
    ['-ss', Math.max(0, durationSec - back).toFixed(3), '-i', input, '-map', '0:v:0', '-frames:v', '1', out],
    { signal },
  );
  if (!existsSync(out)) throw new MediaError(`no video frame near the end of ${input}`);
  return out;
}

export const JUDGE_SAMPLE_FRACTIONS = [0.15, 0.5, 0.85];

export async function sampleFrames(
  ff: Ffmpeg,
  input: string,
  durationSec: number,
  dir: string,
  prefix: string,
  opts: { fractions?: number[]; maxWidth?: number; signal?: AbortSignal } = {},
): Promise<string[]> {
  const fractions = opts.fractions ?? JUDGE_SAMPLE_FRACTIONS;
  const out: string[] = [];
  for (const [i, f] of fractions.entries()) {
    const path = join(dir, `${prefix}-${i}.png`);
    await extractFrame(ff, input, durationSec * f, path, opts.maxWidth ?? 512, opts.signal);
    // Past the pictures (the sound can be longer): step back until a frame exists.
    for (let at = durationSec * f - 0.5; !existsSync(path) && at >= 0; at -= 0.5)
      await extractFrame(ff, input, at, path, opts.maxWidth ?? 512, opts.signal);
    if (!existsSync(path)) throw new MediaError(`no video frame in ${input}`);
    out.push(path);
  }
  return out;
}

/** Converts/downscales any image to PNG (judge and gateway inputs). */
/** The top `share` of a still, whole width (the head and shoulders of a standing figure), as a PNG. */
export async function topCrop(
  ff: Ffmpeg,
  input: string,
  out: string,
  share: number,
  signal?: AbortSignal,
): Promise<string> {
  await ff.run(['-i', input, '-frames:v', '1', '-vf', `crop=iw:trunc(ih*${share}/2)*2:0:0`, out], { signal });
  return out;
}

export async function toPng(
  ff: Ffmpeg,
  input: string,
  out: string,
  maxSide?: number,
  signal?: AbortSignal,
): Promise<string> {
  const vf = maxSide
    ? ['-vf', `scale='if(gt(iw,ih),min(${maxSide},iw),-2)':'if(gt(iw,ih),-2,min(${maxSide},ih))'`]
    : [];
  await ff.run(['-i', input, '-frames:v', '1', ...vf, out], { signal });
  return out;
}

/** What a strip's label may show: letters, digits, the middle dot, spaces, dots and dashes (drawtext reads no more). */
const STRIP_LABEL_DROP = /[^A-Za-z0-9\u00b7 .-]/g;
/** How tall (px) the band above a strip's frames its label is drawn on. */
const STRIP_LABEL_BAND_PX = 28;

/**
 * A clip's strip (docs/design/previz.md#the-review): its first, middle and last frames side by side, each at most
 * `width` wide, as one JPEG. Frames past the pictures' end fall back to the nearest earlier one. With `label` (the
 * shot's: "C1·S3"), that is drawn on a band above its frames: strips from one camera look alike, and the review read one
 * shot's frames into another's (the hiking film's round 60, C1·S2: S5's walk read into S2's hop on one mark, its strip
 * from the same camera); where no font draws it, the strip goes unlabelled.
 */
export async function clipStrip(
  ff: Ffmpeg,
  input: string,
  durationSec: number,
  dir: string,
  stem: string,
  width = 384,
  signal?: AbortSignal,
  label?: string,
): Promise<string> {
  const end = Math.max(0, durationSec - 0.05);
  const frames: string[] = [];
  for (const [k, at] of [0, durationSec / 2, end].entries())
    frames.push(await extractFrameNear(ff, input, at, join(dir, `${stem}-${k}.png`), width, signal));
  const out = join(dir, `${stem}.jpg`);
  // the three frames as they are, padded to one height, in a row with a 4 px gap
  const row = `[0:v]pad=iw+4:ih:0:0:white[a];[1:v]pad=iw+4:ih:0:0:white[b];[a][b][2:v]hstack=inputs=3`;
  const run = (graph: string) =>
    ff.run(
      [...frames.flatMap((f) => ['-i', f]), '-filter_complex', graph, '-frames:v', '1', '-q:v', '3', out],
      {
        signal,
      },
    );
  const text = label?.replace(STRIP_LABEL_DROP, '').trim();
  if (text) {
    try {
      // on a band of its own above the frames, covering none of them
      await run(
        `${row},pad=iw:ih+${STRIP_LABEL_BAND_PX}:0:${STRIP_LABEL_BAND_PX}:color=white,` +
          `drawtext=text='${text}':x=6:y=4:fontsize=20:fontcolor=black`,
      );
      return out;
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }
  await run(row);
  return out;
}
