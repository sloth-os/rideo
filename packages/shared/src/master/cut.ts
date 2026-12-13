import type { FrameWindow } from '../schemas/coverage';
import { isWholeWindow, type WindowLike } from './framing';

/**
 * The ffmpeg filter that cuts a shot's take from its master (docs/design/coverage.md#the-cut): the window scaled to
 * the film's size, a moving window resampled at sub-pixel positions every frame, the enlarged picture sharpened in
 * proportion.
 */

/** The cut's encode: one generation from the model's file, visually lossless at the film's size. */
export const COVER_CRF = 16;
/**
 * The encode of a window that moves: at 16 the encoder holds flat blocks for a frame and then jumps (a quarter-pixel
 * pan over a soft gradient stepped 0 to 2.2 px with a mean of 1.1); at 12 it steps as evenly as before the encode.
 */
export const COVER_MOVE_CRF = 12;
/** Under this amount a sharpening is not worth a filter. */
const SHARPEN_MIN = 0.1;

const n3 = (v: number) => (Math.round(v * 1000) / 1000).toString();
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** How much a window enlarges the take's picture on a film of `filmHeight` rows (1: not at all). */
export function coverEnlargement(
  window: Pick<WindowLike, 'from' | 'to'> | null,
  takeHeight: number,
  filmHeight: number,
): number {
  // A moving window: its mean size, as the amount cannot follow the move
  const share = window ? (window.from.h + (window.to?.h ?? window.from.h)) / 2 : 1;
  return filmHeight / Math.max(1, takeHeight * share);
}

/** The unsharp amount of a picture enlarged `m` times: `strength` at 2×, less in proportion below it, none at 1×. */
export function sharpenAmount(m: number, strength: number): number {
  const a = Math.min(strength, strength * (m - 1));
  return a >= SHARPEN_MIN ? Math.round(a * 100) / 100 : 0;
}

export interface CoverFilterInput {
  /** Null: the whole frame. */
  window: WindowLike | null;
  /** The master's picture. */
  take: { width: number; height: number };
  /** The film's frame. */
  film: { width: number; height: number };
  fps: number;
  /** The cut's length: a moving window ends where it does. */
  durationSec: number;
  /** `coverage.sharpen`. */
  sharpen: number;
}

/** The `-vf` chain of a cut, ending in `yuv420p` at the film's size. */
export function coverFilter(input: CoverFilterInput): string {
  const { window, take, film, fps } = input;
  const [W, H] = [even(film.width), even(film.height)];
  const amount = sharpenAmount(coverEnlargement(window, take.height, H), input.sharpen);
  const sharpen = amount ? `,unsharp=5:5:${amount.toFixed(2)}:5:5:0` : '';
  const tail = `setsar=1,format=yuv420p`;
  if (!window || isWholeWindow(window)) {
    // The whole frame, letterboxed when the take is not the film's shape
    return `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black${sharpen},${tail}`;
  }
  const px = (w: FrameWindow) => ({
    x: w.x * take.width,
    y: w.y * take.height,
    w: w.w * take.width,
    h: w.h * take.height,
  });
  const a = px(window.from);
  if (!window.to) {
    const cw = Math.min(take.width, Math.max(2, Math.round(a.w)));
    const ch = Math.min(take.height, Math.max(2, Math.round(a.h)));
    const cx = Math.min(take.width - cw, Math.max(0, Math.round(a.x)));
    const cy = Math.min(take.height - ch, Math.max(0, Math.round(a.y)));
    return `crop=${cw}:${ch}:${cx}:${cy}:exact=1,scale=${W}:${H}:flags=lanczos${sharpen},${tail}`;
  }
  // A window that moves: its corners in the take, sent to the corners of the frame, placed anew every frame at
  // sub-pixel positions (crop, zoompan and overlay place a window on whole pixels: a slow push holds, then jumps)
  const b = px(window.to);
  const frames = Math.max(2, Math.round(input.durationSec * fps));
  // `on` counts the frames from 1
  let p = `min(1\\,(on-1)/${frames - 1})`;
  if ((window.ease ?? 'inOut') === 'inOut') p = `(0.5-0.5*cos(PI*${p}))`;
  const at = (from: number, to: number) => `(${n3(from)}+(${n3(to - from)})*${p})`;
  const [X, Y, Wd, Hd] = [at(a.x, b.x), at(a.y, b.y), at(a.w, b.w), at(a.h, b.h)];
  return (
    `fps=${fps},format=yuv444p,` +
    `perspective=x0='${X}':y0='${Y}':x1='${X}+${Wd}':y1='${Y}':x2='${X}':y2='${Y}+${Hd}':x3='${X}+${Wd}':y3='${Y}+${Hd}'` +
    `:sense=source:eval=frame:interpolation=cubic,` +
    `scale=${W}:${H}:flags=lanczos${sharpen},${tail}`
  );
}
