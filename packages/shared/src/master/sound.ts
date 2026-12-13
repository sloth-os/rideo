import type { SoundIsland } from '../schemas/coverage';

/**
 * The sound of a master take, read without a model (docs/design/coverage.md#where-the-take-is-loud): its level every
 * 50 ms, the stretches above the ambience, the level between them; and the hearings' music stretches put together.
 */

/** A window of sound above this level is part of an island: the takes' ambience sits near -50 dB, voices above -32. */
export const ISLAND_DB = -38;
/** The length of a level window, seconds. */
export const LEVEL_WINDOW_SEC = 0.05;
/** An island ends when the sound stays under the threshold this long. */
const ISLAND_GAP_SEC = 0.1;

/** The ffmpeg audio filter that prints a take's level every `LEVEL_WINDOW_SEC` (read with `parseLevelLog`). */
export const LEVEL_FILTER =
  'aresample=48000,asetnsamples=2400,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level';

/** `[seconds, dB]` of every window in ffmpeg's log of `LEVEL_FILTER`; silence reads -99. */
export function parseLevelLog(log: string): [number, number][] {
  const levels: [number, number][] = [];
  let t: number | null = null;
  for (const line of log.split('\n')) {
    const time = /pts_time:([0-9.]+)/.exec(line);
    if (time) t = Number(time[1]);
    const level = /RMS_level=(-?[0-9.]+|-inf|nan)/.exec(line);
    if (level && t !== null) {
      const db = Number(level[1]);
      levels.push([t, Number.isFinite(db) ? db : -99]);
      t = null;
    }
  }
  return levels;
}

/** The stretches of a take above `db`, gaps under a tenth of a second bridged, to 50 ms. */
export function soundIslands(levels: readonly (readonly [number, number])[], db = ISLAND_DB): SoundIsland[] {
  const islands: SoundIsland[] = [];
  let start: number | null = null;
  let last = 0;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  for (const [t, level] of levels) {
    if (level > db) {
      if (start === null) start = t;
      last = t;
    } else if (start !== null && t - last >= ISLAND_GAP_SEC - 1e-9) {
      islands.push([round(start), round(last + LEVEL_WINDOW_SEC)]);
      start = null;
    }
  }
  if (start !== null) islands.push([round(start), round(last + LEVEL_WINDOW_SEC)]);
  return islands;
}

/**
 * The level between a take's islands, dB (their median window): near -50 on a clean take, near -25 with a bed of
 * music under everything (docs/design/coverage.md#where-the-take-is-loud). Null when the take is all sound or silent.
 */
export function soundFloor(
  levels: readonly (readonly [number, number])[],
  islands: readonly SoundIsland[],
): number | null {
  const between = levels
    .filter(([t, db]) => db > -98 && !islands.some(([a, b]) => t >= a && t < b))
    .map(([, db]) => db)
    .sort((a, b) => a - b);
  if (between.length < 4) return null;
  return Math.round(between[Math.floor(between.length / 2)]! * 10) / 10;
}

/**
 * Where music is heard in a take: a second counts when at least a third of the hearings name it
 * (docs/design/coverage.md#what-is-heard). `hearings` holds each hearing's stretches; a hearing that heard none is an
 * empty list.
 */
export function musicStretches(
  hearings: readonly (readonly (readonly [number, number])[])[],
  durationSec: number,
): SoundIsland[] {
  if (!hearings.length) return [];
  const seconds = Math.max(1, Math.ceil(durationSec));
  const votes = new Array<number>(seconds).fill(0);
  for (const stretches of hearings)
    for (const [a, b] of stretches)
      for (let t = Math.max(0, Math.floor(a)); t < Math.min(seconds, Math.ceil(b)); t++) votes[t]! += 1;
  const need = Math.max(1, Math.ceil(hearings.length / 3));
  const out: SoundIsland[] = [];
  let start: number | null = null;
  for (let t = 0; t <= seconds; t++) {
    const on = t < seconds && votes[t]! >= need;
    if (on && start === null) start = t;
    if (!on && start !== null) {
      out.push([start, Math.min(t, durationSec)]);
      start = null;
    }
  }
  return out;
}
