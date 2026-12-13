import type { Camera } from '../schemas/clip';
import type { CoverWindow, FrameWindow, FramingIssue, TakeCast, TakeSound } from '../schemas/coverage';
import type { CoverageSettings } from '../schemas/project';
import {
  type CastTrack,
  castTrack,
  cutsAFigure,
  figuresAt,
  lintFraming,
  rowsBehind,
  solveWindow,
  WHOLE_WINDOW,
} from './framing';

/**
 * The editor step (docs/design/coverage.md#the-editor-step): for every shot of a master take, the seconds it plays and
 * the window it looks through. A pure function of the plan, of what was read from the take and of the settings.
 */

/** No shot is cut shorter. */
export const MIN_SHOT_SEC = 1;
/** How far a cut moves to reach a gap in the take's sound. */
export const SNAP_SEC = 0.6;
/** How clear of a heard line a cut stays. */
export const LINE_CLEAR_SEC = 0.15;
/** A whole-frame shot this long becomes a slow push (`coverage.push`). */
export const PUSH_MIN_SEC = 6;
/** Where such a push ends, at most. */
export const PUSH_MAX_PUNCH = 1.25;
/** A window this close to the whole frame is not worth an enlargement. */
const MIN_PUNCH = 1.12;
/** Two windows whose sizes differ by less than this, and that share more than `ALIKE_SHARED`, are one framing. */
const ALIKE_RATIO = 4 / 3;
const ALIKE_SHARED = 0.5;
/** A take with fewer of its frames located is not cut by windows. */
const LOCATED_MIN_SHARE = 0.5;
/** How well a heard line must match a written one to be it. */
const LINE_MATCH = 0.5;
/** A planned push or pull starts (or ends) this much wider than its window. */
const MOVE_SCALE = 0.85;

type Framing = Camera['framing'];
type Movement = Camera['movement'];

export interface CoverageShot {
  id: string;
  /** The planned length. */
  durationSec: number;
  characterIds: string[];
  framing: Framing;
  movement: Movement;
  /** Its written lines, in order. */
  lines: { characterId: string | null; text: string }[];
}

export interface CoverageInput {
  shots: CoverageShot[];
  take: { durationSec: number; width: number; height: number };
  film: { width: number; height: number };
  cast: TakeCast | null;
  sound: TakeSound | null;
  settings: CoverageSettings;
  /** Names for the notes, by character id. */
  names?: Record<string, string>;
}

/** `whole`: the frame as shot; `window`: fitted to its subjects; `push`: a move; `fallback`: not the framing asked for. */
export type CoverKind = 'whole' | 'window' | 'push' | 'fallback';

export interface PlannedCover {
  shotId: string;
  in: number;
  out: number;
  window: CoverWindow | null;
  subjects: string[];
  rows: number;
  framing: FramingIssue[];
  notes: string[];
  kind: CoverKind;
}

const WIDE: readonly Framing[] = ['extreme_wide', 'wide'];
/** Framings a master take cannot give: another camera position. */
const ELSEWHERE: readonly Framing[] = ['pov', 'insert'];

/** The largest enlargement a framing asks for, within `maxPunch`. */
function capFor(framing: Framing, maxPunch: number): number {
  if (framing === 'medium') return Math.min(maxPunch, 1.6);
  if (framing === 'medium_close' || framing === 'over_shoulder') return Math.min(maxPunch, 1.8);
  return maxPunch;
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** How alike two lines are, by their words: the shared words over the longer line's. */
function similarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const left = [...b];
  let shared = 0;
  for (const w of a) {
    const i = left.indexOf(w);
    if (i >= 0) {
      shared++;
      left.splice(i, 1);
    }
  }
  return shared / Math.max(a.length, b.length);
}

/**
 * The seconds of the take in which each shot's written lines are heard: heard lines are matched to written ones in
 * order, by their words (a heard line may be a few lines late, never early).
 */
export function heardSpans(
  shots: readonly Pick<CoverageShot, 'lines'>[],
  sound: Pick<TakeSound, 'lines'> | null,
): (readonly [number, number] | null)[] {
  const spans: ([number, number] | null)[] = shots.map(() => null);
  if (!sound?.lines.length) return spans;
  const written = shots.flatMap((s, k) =>
    s.lines.map((l) => ({ k, words: words(l.text), who: l.characterId })),
  );
  let next = 0;
  for (const heard of [...sound.lines].sort((a, b) => a.start - b.start)) {
    const w = words(heard.text);
    let best = -1;
    let bestScore = LINE_MATCH;
    for (let j = next; j < Math.min(written.length, next + 4); j++) {
      const line = written[j]!;
      const score =
        similarity(w, line.words) + (heard.characterId && heard.characterId === line.who ? 0.05 : 0);
      if (score > bestScore) [best, bestScore] = [j, score];
    }
    if (best < 0) continue;
    const k = written[best]!.k;
    const span = spans[k];
    spans[k] = span
      ? [Math.min(span[0], heard.start), Math.max(span[1], heard.end)]
      : [heard.start, Math.max(heard.start, heard.end)];
    next = best + 1;
  }
  return spans;
}

/** The gaps between a take's sound islands, each at least 0.1 s. */
function soundGaps(islands: readonly (readonly [number, number])[], total: number): [number, number][] {
  const gaps: [number, number][] = [];
  let at = 0;
  for (const [a, b] of [...islands].sort((x, y) => x[0] - y[0])) {
    if (a - at >= 0.1) gaps.push([at, a]);
    at = Math.max(at, b);
  }
  if (total - at >= 0.1) gaps.push([at, total]);
  return gaps;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Where the take is cut: each cut at its planned time (the planned lengths scaled to the take's), kept clear of the
 * lines heard on either side, then moved to the nearest gap in the sound within `SNAP_SEC`
 * (docs/design/coverage.md#the-editor-step). Returns the `shots.length + 1` boundaries and a note per cut that lands
 * inside a sound.
 */
export function coverageBoundaries(
  shots: readonly Pick<CoverageShot, 'durationSec' | 'lines'>[],
  totalSec: number,
  sound: TakeSound | null,
): { boundaries: number[]; notes: Record<number, string[]> } {
  const n = shots.length;
  const sum = shots.reduce((s, x) => s + x.durationSec, 0) || 1;
  const spans = heardSpans(shots, sound);
  const gaps = sound ? soundGaps(sound.islands, totalSec) : [];
  const notes: Record<number, string[]> = {};
  const note = (k: number, text: string) => {
    notes[k] = [...(notes[k] ?? []), text];
  };
  const boundaries = [0];
  let expected = 0;
  // A take shorter than its shots' least lengths is cut evenly
  const min = Math.min(MIN_SHOT_SEC, totalSec / Math.max(1, n));
  for (let i = 1; i < n; i++) {
    expected += (shots[i - 1]!.durationSec / sum) * totalSec;
    const prev = boundaries[i - 1]!;
    const [floor, ceiling] = [prev + min, totalSec - (n - i) * min];
    const before = spans[i - 1];
    const after = spans[i];
    const lo = Math.max(floor, before ? before[1] + LINE_CLEAR_SEC : Number.NEGATIVE_INFINITY);
    const hi = Math.min(ceiling, after ? after[0] - LINE_CLEAR_SEC : Number.POSITIVE_INFINITY);
    let t: number;
    if (lo <= hi) t = clamp(expected, lo, hi);
    else {
      // The lines of the two shots overlap, or one runs to where the other must start: cut between them
      t = clamp((lo + hi) / 2, floor, Math.max(floor, ceiling));
      note(i, 'its first line follows the line before it without a gap');
    }
    let best: number | null = null;
    for (const [a, b] of gaps) {
      // The nearest point of the gap, a twentieth of a second inside it
      const inner: [number, number] = b - a >= 0.15 ? [a + 0.05, b - 0.05] : [(a + b) / 2, (a + b) / 2];
      const c = clamp(t, inner[0], inner[1]);
      if (Math.abs(c - t) > SNAP_SEC || c < Math.min(lo, hi) - 1e-9 || c > Math.max(lo, hi) + 1e-9) continue;
      if (best === null || Math.abs(c - t) < Math.abs(best - t)) best = c;
    }
    if (best !== null) t = best;
    // No gap in reach, or none at all (a sound from the take's first frame to its last)
    else if (sound?.islands.some(([a, b]) => t > a && t < b)) note(i, 'it cuts in inside a sound');
    boundaries.push(round3(clamp(t, floor, Math.max(floor, ceiling))));
  }
  boundaries.push(round3(totalSec));
  return { boundaries, notes };
}

const area = (w: FrameWindow) => w.w * w.h;
function sharedShare(a: FrameWindow, b: FrameWindow): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (ix * iy) / Math.max(1e-9, Math.min(area(a), area(b)));
}
const sameWindow = (a: FrameWindow, b: FrameWindow) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1e-4;
/** Two framings a cut between which reads as a jump: nearly the same size, mostly the same picture, not the same. */
function nearlyAlike(a: FrameWindow, b: FrameWindow): boolean {
  if (sameWindow(a, b)) return false;
  return Math.max(a.w, b.w) / Math.min(a.w, b.w) < ALIKE_RATIO && sharedShare(a, b) > ALIKE_SHARED;
}

/** A window scaled about its centre and kept inside the picture. */
function scaled(w: FrameWindow, k: number): FrameWindow {
  const [nw, nh] = [Math.min(1, w.w / k), Math.min(1, w.h / k)];
  return {
    x: round3(clamp(w.x + w.w / 2 - nw / 2, 0, 1 - nw)),
    y: round3(clamp(w.y + w.h / 2 - nh / 2, 0, 1 - nh)),
    w: round3(nw),
    h: round3(nh),
  };
}

interface Draft {
  window: CoverWindow | null;
  subjects: string[];
  kind: CoverKind;
  notes: string[];
}

function windowOf(
  track: CastTrack,
  range: { in: number; out: number },
  shot: CoverageShot,
  input: CoverageInput,
): Draft {
  const name = (id: string) => input.names?.[id] ?? id;
  const list = (ids: string[]) => ids.map(name).join(', ');
  const aspect = input.film.width / input.film.height;
  const speakers = shot.lines.flatMap((l) => (l.characterId ? [l.characterId] : []));
  const wanted = [...new Set([...shot.characterIds, ...speakers])];
  // Who the take shows over these seconds
  const n = Math.max(2, Math.round((range.out - range.in) / 0.25) + 1);
  const samples = Array.from({ length: n }, (_, k) =>
    figuresAt(track, range.in + ((range.out - range.in) * k) / (n - 1)),
  );
  const present = [...new Set(samples.flatMap((s) => Object.keys(s)))];
  const subjects = wanted.filter((id) => present.includes(id));
  const whole = (kind: CoverKind, notes: string[] = []): Draft => ({ window: null, subjects, kind, notes });
  if (WIDE.includes(shot.framing)) return longPush(track, range, present, input, whole('whole'));
  if (ELSEWHERE.includes(shot.framing))
    return whole('fallback', ['a view from another place cannot be cut from the take: the whole frame']);
  if (!subjects.length)
    return whole(
      wanted.length ? 'fallback' : 'whole',
      wanted.length ? [`the take does not show ${list(wanted)} here`] : [],
    );
  const cap = capFor(shot.framing, input.settings.maxPunch);
  const found = solveWindow(track, range, subjects, { cap, aspect });
  // No window at all: a subject at the very edge of the take, or with no room above its head
  if (!found.ok)
    return whole('fallback', [`no window keeps ${list(subjects)} without cutting someone: the whole frame`]);
  // Whoever stands too close to be left out is in the frame too
  const company = Object.entries(found.states)
    .filter(([id, states]) => !subjects.includes(id) && states.some((s) => s !== 'out'))
    .map(([id]) => id);
  const framed = [...subjects, ...company];
  const notes = company.length
    ? [
        `${list(company)} ${company.length === 1 ? 'stands' : 'stand'} too close to be left out: framed with ${list(subjects)}`,
      ]
    : [];
  if (found.punch < MIN_PUNCH)
    return longPush(track, range, present, input, { window: null, subjects: framed, kind: 'whole', notes });
  let window: CoverWindow = { from: found.window, ease: 'inOut' };
  let kind: CoverKind = 'window';
  // A planned push or pull is a move of the window, kept only if nobody is cut on the way
  if (shot.movement === 'dolly_in' || shot.movement === 'zoom' || shot.movement === 'dolly_out') {
    const wide = scaled(found.window, MOVE_SCALE);
    const moved: CoverWindow =
      shot.movement === 'dolly_out'
        ? { from: found.window, to: wide, ease: 'inOut' }
        : { from: wide, to: found.window, ease: 'inOut' };
    if (!sameWindow(wide, found.window) && !cutsAFigure(lintFraming(track, { ...range, window: moved }))) {
      window = moved;
      kind = 'push';
    }
  }
  return { window, subjects: framed, kind, notes };
}

/** A long hold on the whole frame as a slow push toward everyone in it (`coverage.push`). */
function longPush(
  track: CastTrack,
  range: { in: number; out: number },
  present: string[],
  input: CoverageInput,
  draft: Draft,
): Draft {
  if (!input.settings.push || range.out - range.in < PUSH_MIN_SEC || !present.length) return draft;
  const found = solveWindow(track, range, present, {
    cap: Math.min(PUSH_MAX_PUNCH, input.settings.maxPunch),
    mode: 'full',
    aspect: input.film.width / input.film.height,
  });
  if (!found.ok || found.punch < 1.08) return draft;
  const window: CoverWindow = { from: WHOLE_WINDOW, to: found.window, ease: 'inOut' };
  if (cutsAFigure(lintFraming(track, { ...range, window }))) return draft;
  return { ...draft, window, kind: 'push' };
}

/** Where a draft's picture starts and ends. */
const startOf = (d: Draft): FrameWindow => d.window?.from ?? WHOLE_WINDOW;
const endOf = (d: Draft): FrameWindow => d.window?.to ?? d.window?.from ?? WHOLE_WINDOW;

/**
 * The cover of every shot of a master take, in the shots' order (docs/design/coverage.md#the-editor-step).
 */
export function planCoverage(input: CoverageInput): PlannedCover[] {
  const { shots, take, film } = input;
  if (!shots.length) return [];
  const { boundaries, notes: cutNotes } = coverageBoundaries(shots, take.durationSec, input.sound);
  const located =
    !!input.cast &&
    input.cast.frames.length > 0 &&
    input.cast.frames.length / (input.cast.frames.length + input.cast.failed) >= LOCATED_MIN_SHARE;
  const track = located ? castTrack(input.cast!, take.width, take.height) : null;
  const ranges = shots.map((_, k) => ({ in: boundaries[k]!, out: boundaries[k + 1]! }));
  const drafts: Draft[] = shots.map((shot, k) =>
    track
      ? windowOf(track, ranges[k]!, shot, input)
      : {
          window: null,
          subjects: [],
          kind: WIDE.includes(shot.framing) ? 'whole' : 'fallback',
          notes: WIDE.includes(shot.framing)
            ? []
            : ['the cast could not be located in the take: the whole frame'],
        },
  );
  // A cut between two near-identical windows of one take reads as a jump: the later shot takes the earlier framing
  if (track)
    for (let k = 1; k < drafts.length; k++) {
      const [prev, cur] = [drafts[k - 1]!, drafts[k]!];
      if (!nearlyAlike(endOf(prev), startOf(cur))) continue;
      const kept = endOf(prev);
      const window: CoverWindow | null = sameWindow(kept, WHOLE_WINDOW)
        ? null
        : { from: kept, ease: 'inOut' };
      const lint = lintFraming(track, { ...ranges[k]!, window });
      const shows = cur.subjects.every((id) => (lint.cast[id]?.main ?? 'out') !== 'out');
      if (!cutsAFigure(lint) && shows) {
        drafts[k] = {
          ...cur,
          window,
          kind: window ? cur.kind : 'whole',
          notes: [
            ...cur.notes,
            'framed as the shot before it: a cut between two near-identical framings reads as a jump',
          ],
        };
      } else cur.notes.push('its framing is close to the shot before it: the cut may read as a jump');
    }
  return shots.map((shot, k) => {
    const d = drafts[k]!;
    const range = ranges[k]!;
    const lint = track ? lintFraming(track, { ...range, window: d.window }) : null;
    return {
      shotId: shot.id,
      in: range.in,
      out: range.out,
      window: d.window,
      subjects: d.subjects,
      rows: rowsBehind(d.window, take.height, film.height),
      framing: lint?.issues.filter((i) => i.what !== 'headroom' || d.window !== null) ?? [],
      notes: [...(cutNotes[k] ?? []), ...d.notes].slice(0, 12),
      kind: d.kind,
    };
  });
}

export interface RecutChange {
  /** Who the shot is of: the window is solved again. */
  subjects?: string[];
  /** An explicit window; null: the whole frame. */
  window?: CoverWindow | null;
  in?: number;
  out?: number;
}

export type RecutResult =
  | { ok: true; cover: Omit<PlannedCover, 'shotId' | 'kind'> }
  | { ok: false; reason: 'range' | 'absent' | 'no_window'; detail: string };

/**
 * The cover of a shot cut again from its master (docs/design/coverage.md#cutting-a-shot-again): other seconds, the
 * window of other subjects, or a window given by hand, with what the checks then say of it.
 */
export function recutCover(input: {
  current: { in: number; out: number; window: CoverWindow | null; subjects: string[] };
  change: RecutChange;
  take: { durationSec: number; width: number; height: number };
  film: { width: number; height: number };
  cast: TakeCast | null;
  settings: CoverageSettings;
}): RecutResult {
  const { current, change, take, film } = input;
  const range = {
    in: round3(clamp(change.in ?? current.in, 0, take.durationSec)),
    out: round3(clamp(change.out ?? current.out, 0, take.durationSec)),
  };
  if (range.out - range.in < 0.5)
    return { ok: false, reason: 'range', detail: 'a shot plays at least half a second of the take' };
  const track = input.cast?.frames.length ? castTrack(input.cast, take.width, take.height) : null;
  let window = current.window;
  let subjects = current.subjects;
  const notes: string[] = [];
  if (change.window !== undefined) {
    window = change.window;
    notes.push(window ? 'its window was set by hand' : 'the whole frame, set by hand');
  } else if (change.subjects) {
    if (!track)
      return { ok: false, reason: 'absent', detail: 'the cast was not located in the take: give a window' };
    const found = solveWindow(track, range, change.subjects, {
      cap: input.settings.maxPunch,
      aspect: film.width / film.height,
    });
    if (!found.ok) return { ok: false, reason: found.reason, detail: found.detail };
    subjects = [
      ...change.subjects.filter((id) => found.states[id]),
      ...Object.entries(found.states)
        .filter(([id, states]) => !change.subjects!.includes(id) && states.some((s) => s !== 'out'))
        .map(([id]) => id),
    ];
    window = found.punch < MIN_PUNCH ? null : { from: found.window, ease: 'inOut' };
    notes.push('framed again for its subjects');
  }
  const lint = track ? lintFraming(track, { ...range, window }) : null;
  return {
    ok: true,
    cover: {
      ...range,
      window,
      subjects,
      rows: rowsBehind(window, take.height, film.height),
      framing: lint?.issues.filter((i) => i.what !== 'headroom' || window !== null) ?? [],
      notes,
    },
  };
}
