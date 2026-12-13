import { readFile } from 'node:fs/promises';
import {
  COVER_CRF,
  COVER_MOVE_CRF,
  coverFilter,
  LEVEL_FILTER,
  LOCATE_PICTURE,
  parseLevelLog,
  type WindowLike,
} from '@rideo/shared';
import type { Ffmpeg } from './ffmpeg';

/**
 * The media work of coverage (docs/design/coverage.md): a frame of a master take as the locating model gets it, the
 * take's level over time, and a shot's take cut from the master through its window.
 */

/**
 * A frame of a take for `coverage.locate` (a PNG): scaled so its longer side is `LOCATE_PICTURE` pixels and padded to a
 * square picture, the frame at its top left, so a box in pixels of the picture is a box in thousandths
 * (docs/design/coverage.md#where-everyone-is).
 */
export async function locateFrame(
  ff: Ffmpeg,
  video: string,
  atSec: number,
  out: string,
  signal?: AbortSignal,
): Promise<Buffer> {
  const side = LOCATE_PICTURE;
  await ff.run(
    [
      '-ss',
      Math.max(0, atSec).toFixed(3),
      '-i',
      video,
      '-frames:v',
      '1',
      '-vf',
      `scale=w='if(gte(iw\\,ih)\\,${side}\\,-2)':h='if(gte(iw\\,ih)\\,-2\\,${side})':flags=lanczos,pad=${side}:${side}:0:0:black`,
      out,
    ],
    { signal },
  );
  return readFile(out);
}

/** The take's level every 50 ms: `[seconds, dB]` (docs/design/coverage.md#where-the-take-is-loud). */
export async function soundLevels(
  ff: Ffmpeg,
  video: string,
  signal?: AbortSignal,
): Promise<[number, number][]> {
  const log = await ff.run(['-i', video, '-vn', '-af', LEVEL_FILTER, '-f', 'null', '-'], {
    signal,
    logLevel: 'info',
  });
  return parseLevelLog(log);
}

/**
 * A shot's take cut from its master (docs/design/coverage.md#the-cut): `in`–`out` seconds of it, seen through the
 * window at the film's size, one encode from the master.
 */
export async function cutCover(
  ff: Ffmpeg,
  input: {
    master: string;
    out: string;
    in: number;
    outSec: number;
    window: WindowLike | null;
    take: { width: number; height: number };
    film: { width: number; height: number };
    fps: number;
    sharpen: number;
    /** The cut keeps its part of the master's sound. */
    sound: boolean;
  },
  signal?: AbortSignal,
): Promise<void> {
  const durationSec = Math.max(0.1, input.outSec - input.in);
  await ff.run(
    [
      '-ss',
      Math.max(0, input.in).toFixed(3),
      '-i',
      input.master,
      '-t',
      durationSec.toFixed(3),
      '-vf',
      coverFilter({
        window: input.window,
        take: input.take,
        film: input.film,
        fps: input.fps,
        durationSec,
        sharpen: input.sharpen,
      }),
      ...(input.sound ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']),
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      String(input.window?.to ? COVER_MOVE_CRF : COVER_CRF),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      input.out,
    ],
    { signal },
  );
}
