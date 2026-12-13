import type {
  CastBox,
  CoverWindow,
  FrameWindow,
  FramingIssue,
  NormBox,
  TakeCast,
  WindowEase,
} from '../schemas/coverage';

/**
 * Framing checked against where the characters are, not by eye (docs/design/coverage.md#framing-from-the-figures):
 * the state of every character in a window, a check of a shot over its time, and the same rules run backwards to
 * find the tightest window that keeps a shot's subjects and cuts nobody.
 *
 * Everything here works in a "space": the take's picture scaled to FRAMING_SPACE_W wide, in whole units, so the
 * thresholds below mean the same on a 720P and on a 1080P take.
 */

/** A window as it is given: `ease` may be left out (`inOut`). */
export type WindowLike = Pick<CoverWindow, 'from' | 'to'> & { ease?: WindowEase };

export const FRAMING_SPACE_W = 1280;
/** A box this close to an edge (space units) touches it; it is not cut by it. */
const EPS = 4;
/** A figure's whole height in head heights when it was never seen whole in the take. */
const DEFAULT_FULL = 2.15;
/** The share of a figure a side or the top may cut and still only clip it (a tail tip, a paw). */
const CLIP_SHARE = 0.12;
/** The share of a shot a clipping, or feet cut by the take's own frame, must last to count. */
const LASTING_SHARE = 0.3;

export interface Space {
  w: number;
  h: number;
}

/** The space of a take: its picture FRAMING_SPACE_W wide. */
export function framingSpace(width: number, height: number): Space {
  return { w: FRAMING_SPACE_W, h: Math.max(1, Math.round((FRAMING_SPACE_W * height) / Math.max(1, width))) };
}

/** A rectangle in space units: left, top, right, bottom. */
export type Rect = [number, number, number, number];

export interface Figure {
  body: Rect;
  head: Rect;
}
export type Figures = Record<string, Figure>;

/** A take's cast in space units, ready to be asked where everyone is at a time. */
export interface CastTrack {
  space: Space;
  frames: { t: number; cast: Figures }[];
  cuts: number[];
  /** Each character's whole height in head heights, from the frames of this take that show it whole. */
  full: Record<string, number>;
}

const toRect = (b: NormBox, s: Space): Rect => [b[0] * s.w, b[1] * s.h, b[2] * s.w, b[3] * s.h];

function figureOf(box: CastBox, s: Space): Figure {
  const body = toRect(box.body, s);
  // No head given: the top 45 % of the figure
  const head: Rect = box.head
    ? toRect(box.head, s)
    : [body[0], body[1], body[2], body[1] + 0.45 * (body[3] - body[1])];
  return { body, head };
}

/** The cast of a take in its space (`width`, `height`: the take's picture). */
export function castTrack(cast: TakeCast, width: number, height: number): CastTrack {
  const space = framingSpace(width, height);
  const frames = [...cast.frames]
    .sort((a, b) => a.t - b.t)
    .map((f) => ({
      t: f.t,
      cast: Object.fromEntries(Object.entries(f.cast).map(([id, box]) => [id, figureOf(box, space)])),
    }));
  const ratios: Record<string, number[]> = {};
  for (const f of frames) {
    for (const [id, fig] of Object.entries(f.cast)) {
      const [b, h] = [fig.body, fig.head];
      const inside = b[0] > 2 && b[1] > 2 && b[2] < space.w - 2 && b[3] < space.h - 2;
      if (!inside || h[3] - h[1] <= 1) continue;
      const seen = ratios[id] ?? [];
      seen.push((b[3] - b[1]) / (h[3] - h[1]));
      ratios[id] = seen;
    }
  }
  const full = Object.fromEntries(
    Object.entries(ratios).map(([id, v]) => [id, [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!]),
  );
  return { space, frames, cuts: [...cast.cuts].sort((a, b) => a - b), full };
}

const lerpRect = (a: Rect, b: Rect, k: number): Rect => [
  a[0] + (b[0] - a[0]) * k,
  a[1] + (b[1] - a[1]) * k,
  a[2] + (b[2] - a[2]) * k,
  a[3] + (b[3] - a[3]) * k,
];

/**
 * Where everyone is at `t`: between the two nearest located frames (a character in only one of them is taken from
 * that one), never across one of the take's own cuts.
 */
export function figuresAt(track: CastTrack, t: number): Figures {
  const { frames, cuts } = track;
  if (!frames.length) return {};
  const same = (u: number) => !cuts.some((c) => Math.min(u, t) < c && c <= Math.max(u, t));
  let lo: (typeof frames)[number] | null = null;
  let hi: (typeof frames)[number] | null = null;
  for (const f of frames) {
    if (f.t <= t + 1e-6 && same(f.t)) lo = f;
    if (f.t >= t - 1e-6 && same(f.t) && !hi) hi = f;
  }
  if (!lo && !hi) {
    const nearest = frames.reduce((best, f) => (Math.abs(f.t - t) < Math.abs(best.t - t) ? f : best));
    return nearest.cast;
  }
  const a = lo ?? hi!;
  const b = hi ?? lo!;
  if (a.t === b.t) return a.cast;
  const k = (t - a.t) / (b.t - a.t);
  const out: Figures = {};
  for (const id of new Set([...Object.keys(a.cast), ...Object.keys(b.cast)])) {
    const [fa, fb] = [a.cast[id], b.cast[id]];
    out[id] =
      fa && fb ? { body: lerpRect(fa.body, fb.body, k), head: lerpRect(fa.head, fb.head, k) } : (fa ?? fb)!;
  }
  return out;
}

/**
 * A character in a window at one moment:
 * - `out`: nothing of it in the window; `in`: the whole figure inside;
 * - `framed`: the head whole and the body cut by the bottom edge only, below the chin and above the feet;
 * - `edge`: on a whole frame, the figure touches the take's own edge (an entrance, an exit);
 * - `clipped`: the head whole, a small part outside a side or the top (a tail tip, a paw);
 * - `sliced`: an edge passes through the body, or cuts the feet off; `headcut`: an edge passes through the head.
 */
export type FramingState = 'out' | 'in' | 'framed' | 'edge' | 'clipped' | 'sliced' | 'headcut';

/** How bad a state is: 0 fine, 1 worth a note, 2 a figure cut, 3 a head cut. */
export const FRAMING_RANK: Record<FramingState, number> = {
  out: 0,
  in: 0,
  framed: 0,
  edge: 1,
  clipped: 1,
  sliced: 2,
  headcut: 3,
};

const OWN_FRAME_FEET = "feet cut by the take's own frame";

function shareInside(b: Rect, w: Rect): number {
  const ix = Math.max(0, Math.min(b[2], w[2]) - Math.max(b[0], w[0]));
  const iy = Math.max(0, Math.min(b[3], w[3]) - Math.max(b[1], w[1]));
  return (ix * iy) / Math.max(1e-6, (b[2] - b[0]) * (b[3] - b[1]));
}

/**
 * The state of one figure in a window (space units). `wholeFrame`: the window is the take's own frame, whose edges
 * are the camera's, not a crop's; `full`: the figure's whole height in head heights.
 */
export function framingState(
  fig: Figure,
  win: Rect,
  space: Space,
  opts: { wholeFrame?: boolean; full?: number } = {},
): { state: FramingState; detail: string } {
  const { body: b, head: h } = fig;
  if (shareInside(b, win) <= 0.02) return { state: 'out', detail: '' };
  let cut = (
    [
      ['left', b[0] < win[0] - EPS],
      ['right', b[2] > win[2] + EPS],
      ['top', b[1] < win[1] - EPS],
      ['bottom', b[3] > win[3] + EPS],
    ] as const
  )
    .filter(([, bad]) => bad)
    .map(([e]) => e as string);
  if (opts.wholeFrame) {
    cut = [];
    const edge = (
      [
        ['left', b[0] <= 2],
        ['right', b[2] >= space.w - 2],
        ['top', b[1] <= 2],
        ['bottom', b[3] >= space.h - 2],
      ] as const
    )
      .filter(([, bad]) => bad)
      .map(([e]) => e as string);
    const headInside = h[0] > 2 && h[1] > 2 && h[2] < space.w - 2 && h[3] - h[1] > 1;
    if (edge.length === 1 && edge[0] === 'bottom' && headInside) {
      // The take's own frame ends somewhere down the figure: at its feet (nearly all of it is there: the same fault
      // as a crop's), or a medium of the model's own
      const seen = (b[3] - b[1]) / (h[3] - h[1]) / (opts.full ?? DEFAULT_FULL);
      if (seen >= 1 - CLIP_SHARE) return { state: 'sliced', detail: OWN_FRAME_FEET };
      return { state: 'framed', detail: `the take's own framing, ${Math.round(100 * seen)} % of the figure` };
    }
    if (edge.length) return { state: 'edge', detail: edge.join('/') };
  }
  if (!cut.length) return { state: 'in', detail: '' };
  const headWhole =
    h[0] >= win[0] - EPS && h[2] <= win[2] + EPS && h[1] >= win[1] - EPS && h[3] <= win[3] + EPS;
  if (!headWhole) return { state: 'headcut', detail: cut.join('/') };
  const bh = Math.max(1e-6, b[3] - b[1]);
  if (cut.length === 1 && cut[0] === 'bottom') {
    const belowChin = (win[3] - h[3]) / bh;
    const leftOut = (b[3] - win[3]) / bh;
    if (belowChin >= 0.1 && leftOut >= CLIP_SHARE)
      return {
        state: 'framed',
        detail: `cut at ${Math.round((100 * (win[3] - b[1])) / bh)} % of the figure`,
      };
    return { state: 'sliced', detail: leftOut < CLIP_SHARE ? 'feet cut' : 'cut at the chin' };
  }
  if (shareInside(b, win) >= 1 - CLIP_SHARE && !cut.includes('bottom'))
    return { state: 'clipped', detail: cut.join('/') };
  return { state: 'sliced', detail: cut.join('/') };
}

const eased = (p: number, ease: WindowEase): number =>
  ease === 'inOut' ? 0.5 - 0.5 * Math.cos(Math.PI * p) : p;

/** A window in fractions at `p` (0–1) of its item: `from`, or on the way to `to`. */
export function windowAt(window: WindowLike, p: number): FrameWindow {
  if (!window.to) return window.from;
  const k = eased(Math.min(1, Math.max(0, p)), window.ease ?? 'inOut');
  const { from: a, to: b } = window;
  return {
    x: a.x + (b.x - a.x) * k,
    y: a.y + (b.y - a.y) * k,
    w: a.w + (b.w - a.w) * k,
    h: a.h + (b.h - a.h) * k,
  };
}

/** The whole picture. */
export const WHOLE_WINDOW: FrameWindow = { x: 0, y: 0, w: 1, h: 1 };

/** Whether a window is the whole picture and stays there. */
export function isWholeWindow(window: Pick<WindowLike, 'from' | 'to'> | null | undefined): boolean {
  if (!window) return true;
  const whole = (w: FrameWindow) => w.w >= 1 - 1e-3 && w.h >= 1 - 1e-3;
  return whole(window.from) && (!window.to || whole(window.to));
}

const rectOf = (w: FrameWindow, s: Space): Rect => [
  w.x * s.w,
  w.y * s.h,
  (w.x + w.w) * s.w,
  (w.y + w.h) * s.h,
];

export interface FramingLint {
  /** Moments checked. */
  samples: number;
  /** Each character seen: its state for most of the shot, and its worst. */
  cast: Record<
    string,
    { main: FramingState; worst: FramingState; states: Partial<Record<FramingState, number>> }
  >;
  issues: FramingIssue[];
  /** The least room above a head, as a share of the frame's height (null: nobody framed). */
  headroom: number | null;
}

/** Whether a lint names a figure the frame cuts. */
export function cutsAFigure(lint: Pick<FramingLint, 'issues'>): boolean {
  return lint.issues.some((i) => i.what === 'sliced' || i.what === 'headcut');
}

/**
 * A shot checked against the figures over its time (docs/design/coverage.md#the-checks): `in`–`out` seconds of the
 * take seen through `window` (null: the whole frame). Passes when nobody is sliced or head-cut at any moment.
 */
export function lintFraming(
  track: CastTrack,
  shot: { in: number; out: number; window: WindowLike | null },
  stepSec = 0.25,
): FramingLint {
  const { space } = track;
  const n = Math.max(2, Math.round((shot.out - shot.in) / stepSec) + 1);
  const whole = isWholeWindow(shot.window);
  const seen: Record<string, Partial<Record<FramingState, { n: number; detail: string; t: number }>>> = {};
  const headroom: number[] = [];
  for (let k = 0; k < n; k++) {
    const p = k / (n - 1);
    const t = shot.in + (shot.out - shot.in) * p;
    const win = rectOf(shot.window ? windowAt(shot.window, p) : WHOLE_WINDOW, space);
    const tops: number[] = [];
    for (const [id, fig] of Object.entries(figuresAt(track, t))) {
      const { state, detail } = framingState(fig, win, space, { wholeFrame: whole, full: track.full[id] });
      const rec = seen[id] ?? {};
      seen[id] = rec;
      const r = rec[state] ?? { n: 0, detail, t: Math.round(t * 100) / 100 };
      rec[state] = r;
      r.n += 1;
      if (state === 'in' || state === 'framed' || state === 'clipped')
        tops.push((fig.head[1] - win[1]) / (win[3] - win[1]));
    }
    if (tops.length) headroom.push(Math.min(...tops));
  }
  const out: FramingLint = { samples: n, cast: {}, issues: [], headroom: null };
  for (const [id, rec] of Object.entries(seen)) {
    const states = Object.keys(rec) as FramingState[];
    const worst = states.reduce((a, b) =>
      FRAMING_RANK[b] > FRAMING_RANK[a] || (FRAMING_RANK[b] === FRAMING_RANK[a] && rec[b]!.n > rec[a]!.n)
        ? b
        : a,
    );
    const main = states.reduce((a, b) => (rec[b]!.n > rec[a]!.n ? b : a));
    out.cast[id] = { main, worst, states: Object.fromEntries(states.map((s) => [s, rec[s]!.n])) };
    for (const s of states) {
      const r = rec[s]!;
      // A moment of feet at the take's own edge is an entrance, an exit or one wrong box
      const own = s === 'sliced' && r.detail === OWN_FRAME_FEET;
      const lasting = r.n / n > LASTING_SHARE;
      if ((FRAMING_RANK[s] >= 2 && !own) || ((s === 'clipped' || own) && lasting))
        out.issues.push({
          characterId: id,
          what: s as FramingIssue['what'],
          detail: r.detail,
          share: Math.round((r.n / n) * 100) / 100,
          at: r.t,
        });
    }
  }
  if (headroom.length) {
    out.headroom = Math.round(Math.min(...headroom) * 1000) / 1000;
    if (!whole && out.headroom < 0.03)
      out.issues.push({
        characterId: null,
        what: 'headroom',
        detail: 'a head touches the top edge',
        share: 1,
        at: shot.in,
      });
  }
  return out;
}

export interface SolveOptions {
  /** The largest enlargement: 2 leaves half the take's rows behind the frame. */
  cap?: number;
  /** Above 1: a window this much wider than the tightest is preferred when one is valid. */
  loose?: number;
  /** `any`: the tightest valid window; `full`: the subjects whole; `medium`: framed from the lap or chest up where that is tighter. */
  mode?: 'any' | 'full' | 'medium';
  /** Characters the shot must not show at all. */
  exclude?: readonly string[];
  /** The frame's width over its height (the film's); the take's own by default. */
  aspect?: number;
  stepSec?: number;
}

export type SolveResult =
  | {
      ok: true;
      window: FrameWindow;
      /** The enlargement: the take's width over the window's. */
      punch: number;
      states: Record<string, FramingState[]>;
      /** The subjects' heads as a share of the frame's height. */
      headFill: number;
    }
  | { ok: false; reason: 'absent' | 'no_window'; detail: string };

/**
 * The tightest window of the film's aspect that keeps the subjects whole or framed over `in`–`out` and cuts nobody
 * else (docs/design/coverage.md#framing-from-the-figures). It often answers that a single is not there to be had.
 */
export function solveWindow(
  track: CastTrack,
  range: { in: number; out: number },
  subjects: readonly string[],
  opts: SolveOptions = {},
): SolveResult {
  const { space } = track;
  const [W, H] = [space.w, space.h];
  const cap = Math.max(1, opts.cap ?? 1.5);
  const loose = opts.loose ?? 1;
  const mode = opts.mode ?? 'any';
  const exclude = new Set(opts.exclude ?? []);
  const aspect = opts.aspect ?? W / H;
  const n = Math.max(2, Math.round((range.out - range.in) / (opts.stepSec ?? 0.25)) + 1);
  const samples = Array.from({ length: n }, (_, k) =>
    figuresAt(track, range.in + ((range.out - range.in) * k) / (n - 1)),
  );
  const present = subjects.filter((s) => samples.some((f) => f[s]));
  if (!present.length)
    return { ok: false, reason: 'absent', detail: 'no subject is in the take over this time' };
  const of = (pick: (f: Figure) => number) =>
    samples.flatMap((f) => present.filter((s) => f[s]).map((s) => pick(f[s]!)));
  const ux0 = Math.min(...of((f) => f.body[0]));
  const ux1 = Math.max(...of((f) => f.body[2]));
  const hy0 = Math.min(...of((f) => f.head[1]));
  const hy1 = Math.max(...of((f) => f.head[3]));
  const by1 = Math.max(...of((f) => f.body[3]));
  // The widest window of the aspect the take holds, and the narrowest the cap allows
  const wMax = Math.min(W, H * aspect);
  const wMin = Math.floor(wMax / cap);
  type Candidate = { w: number; score: number; win: Rect; states: Record<string, Set<FramingState>> };
  let best = null as Candidate | null;
  for (let w = wMin - (wMin % 16); w <= wMax + 1e-6; w += 16) {
    if (w < wMin) continue;
    const h = w / aspect;
    let found = null as Candidate | null;
    for (let x = 0; x <= W - w + 1e-6; x += 8) {
      if (x > ux0 - 0.03 * w || x + w < ux1 + 0.03 * w) continue;
      for (let y = 0; y <= H - h + 1e-6; y += 8) {
        if (y > hy0 - 0.05 * h || y + h < hy1 + 0.08 * h) continue;
        const win: Rect = [x, y, x + w, y + h];
        const states: Record<string, Set<FramingState>> = {};
        let ok = true;
        for (const figs of samples) {
          for (const [id, fig] of Object.entries(figs)) {
            const { state } = framingState(fig, win, space);
            if (FRAMING_RANK[state] >= 1) ok = false;
            else if (exclude.has(id) && state !== 'out') ok = false;
            else if (present.includes(id) && (state === 'out' || (mode === 'full' && state !== 'in')))
              ok = false;
            if (!ok) break;
            const known = states[id] ?? new Set<FramingState>();
            known.add(state);
            states[id] = known;
          }
          if (!ok) break;
        }
        if (!ok) continue;
        const full = present.every((s) => states[s]?.size === 1 && states[s]!.has('in'));
        let score = Math.abs((hy0 - y) / h - 0.1) * 2 + Math.abs(((ux0 + ux1) / 2 - (x + w / 2)) / w);
        if (full) score += Math.max(0, 0.04 - (y + h - by1) / h) * 4;
        else if (mode === 'medium') score -= 0.05;
        if (!found || score < found.score) found = { w, score, win, states };
      }
    }
    if (found) {
      best = found;
      if (w >= wMin * loose) break;
    }
  }
  if (!best)
    return {
      ok: false,
      reason: 'no_window',
      detail: `no window keeps ${present.length === 1 ? 'the subject' : 'the subjects'} without cutting someone`,
    };
  const { win } = best;
  const round = (v: number) => Math.round(v * 1e5) / 1e5;
  return {
    ok: true,
    window: {
      x: round(win[0] / W),
      y: round(win[1] / H),
      w: round((win[2] - win[0]) / W),
      h: round((win[3] - win[1]) / H),
    },
    punch: Math.round((wMax / best.w) * 100) / 100,
    states: Object.fromEntries(Object.entries(best.states).map(([id, s]) => [id, [...s].sort()])),
    headFill: Math.round(((hy1 - hy0) / (win[3] - win[1])) * 100) / 100,
  };
}

/**
 * The rows of the take behind a frame of `frameRows` rows, on the scale of a 1080-row film: 1080 for a whole frame
 * of a take as large as the film, 540 for a window half its height (docs/design/coverage.md#rows-behind-the-frame).
 */
export function rowsBehind(
  window: Pick<WindowLike, 'from' | 'to'> | null | undefined,
  takeHeight: number,
  frameRows: number,
): number {
  const share = window ? Math.min(window.from.h, window.to?.h ?? 1) : 1;
  return Math.round(1080 * Math.min(1, (takeHeight * share) / Math.max(1, frameRows)));
}
