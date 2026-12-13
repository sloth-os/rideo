import { describe, expect, it } from 'vitest';
import {
  type CastBox,
  ClipSchema,
  COVER_CRF,
  COVER_MOVE_CRF,
  castTrack,
  compileMasterTakeRequest,
  coverageBoundaries,
  coverEnlargement,
  coverFilter,
  cutsAFigure,
  DEFAULT_COVERAGE_SETTINGS,
  figuresAt,
  framingSpace,
  framingState,
  heardSpans,
  lintFraming,
  MASTER_START_LABEL,
  masterTakeOf,
  musicStretches,
  ProjectSettingsPatchSchema,
  ProjectSettingsSchema,
  parseLevelLog,
  planCoverage,
  plansForMasterTake,
  recutCover,
  rowsBehind,
  type ShotContext,
  sharpenAmount,
  solveWindow,
  soundFloor,
  soundIslands,
  TakeCastSchema,
  TakeCoverSchema,
  TakeSchema,
  TakeSoundSchema,
  windowAt,
} from '../src';
import * as f from '../src/testing/fixtures';

const AT = '2026-12-12T00:00:00.000Z';
const A = 'chr_000000000000000a';
const B = 'chr_000000000000000b';
const C = 'chr_000000000000000c';

/** A standing figure centred at `cx`: 14 % of the frame wide, from 25 % to 85 % of its height, its head the top 25 %. */
const figure = (cx: number, top = 0.25, bottom = 0.85): CastBox => ({
  body: [cx - 0.07, top, cx + 0.07, bottom],
  head: [cx - 0.06, top, cx + 0.06, top + 0.25],
});

const castOf = (frames: { t: number; cast: Record<string, CastBox> }[], cuts: number[] = []) =>
  TakeCastSchema.parse({ stepSec: 0.5, frames, cuts, at: AT });

/** The same figures, every half second for `sec` seconds. */
const still = (cast: Record<string, CastBox>, sec = 10) =>
  castOf(Array.from({ length: sec * 2 + 1 }, (_, k) => ({ t: k / 2, cast })));

const track = (cast: ReturnType<typeof castOf>) => castTrack(cast, 1920, 1080);
const rect = (x: number, y: number, w: number, h: number) =>
  [x * 1280, y * 720, (x + w) * 1280, (y + h) * 720] as [number, number, number, number];

describe('a figure in a window (docs/design/coverage.md#framing-from-the-figures)', () => {
  const space = framingSpace(1920, 1080);
  const fig = track(still({ [A]: figure(0.5) })).frames[0]!.cast[A]!;
  const state = (x: number, y: number, w: number, h: number) =>
    framingState(fig, rect(x, y, w, h), space).state;

  it('is in, out, framed, clipped, sliced or head-cut', () => {
    expect(space).toEqual({ w: 1280, h: 720 });
    expect(state(0, 0, 1, 1)).toBe('in');
    expect(state(0.7, 0, 0.3, 1)).toBe('out');
    // The bottom edge well below the chin and well above the feet: a medium
    expect(state(0.25, 0.15, 0.5, 0.5)).toBe('framed');
    // The bottom edge through the boots: the feet cut
    expect(framingState(fig, rect(0.25, 0.3, 0.5, 0.52), space)).toEqual({
      state: 'headcut',
      detail: 'top/bottom',
    });
    expect(framingState(fig, rect(0.25, 0.2, 0.5, 0.62), space)).toEqual({
      state: 'sliced',
      detail: 'feet cut',
    });
    // The bottom edge at the chin
    expect(framingState(fig, rect(0.25, 0.2, 0.5, 0.31), space)).toEqual({
      state: 'sliced',
      detail: 'cut at the chin',
    });
    // A side edge through the body, and through the head
    expect(state(0.52, 0, 0.48, 1)).toBe('headcut');
    expect(state(0.0, 0.0, 0.5, 1)).toBe('headcut');
  });

  it('only clips a figure that loses a paw at a side', () => {
    // A wide figure whose head is narrow: an arm stretched to the left
    const arm = track(still({ [A]: { body: [0.3, 0.25, 0.57, 0.85], head: [0.44, 0.25, 0.56, 0.5] } }))
      .frames[0]!.cast[A]!;
    // 10 % of it outside the left edge
    expect(framingState(arm, rect(0.327, 0, 0.673, 1), space).state).toBe('clipped');
    // a third of it outside
    expect(framingState(arm, rect(0.39, 0, 0.61, 1), space).state).toBe('sliced');
  });

  it("reads the take's own frame as the camera's, and measures a figure that runs to its bottom edge", () => {
    const whole = rect(0, 0, 1, 1);
    // Seated, the whole of her but the soles of her boots: 2.2 head heights seen of 2.2
    const seated = track(still({ [A]: { body: [0.4, 0.2, 0.7, 1], head: [0.42, 0.2, 0.68, 0.56] } }))
      .frames[0]!.cast[A]!;
    expect(framingState(seated, whole, space, { wholeFrame: true, full: 2.2 })).toEqual({
      state: 'sliced',
      detail: "feet cut by the take's own frame",
    });
    // The model's own medium: the same head, the frame ending at the waist
    const medium = track(still({ [A]: { body: [0.3, 0.1, 0.8, 1], head: [0.35, 0.1, 0.75, 0.75] } }))
      .frames[0]!.cast[A]!;
    expect(framingState(medium, whole, space, { wholeFrame: true, full: 2.2 }).state).toBe('framed');
    // Someone walking in at the left edge
    const entering = track(still({ [A]: { body: [0, 0.25, 0.1, 0.85], head: [0, 0.25, 0.08, 0.5] } }))
      .frames[0]!.cast[A]!;
    expect(framingState(entering, whole, space, { wholeFrame: true })).toEqual({
      state: 'edge',
      detail: 'left',
    });
  });
});

describe('where everyone is at a time', () => {
  it('lies between the two nearest located frames, and never crosses a cut of the take', () => {
    const t = track(
      castOf(
        [
          { t: 0, cast: { [A]: figure(0.2) } },
          { t: 1, cast: { [A]: figure(0.4), [B]: figure(0.8) } },
          { t: 2, cast: { [A]: figure(0.9) } },
        ],
        [1.5],
      ),
    );
    const centre = (time: number) => {
      const b = figuresAt(t, time)[A]!.body;
      return Math.round(((b[0] + b[2]) / 2 / 1280) * 100) / 100;
    };
    expect(centre(0.5)).toBe(0.3);
    // Someone in only one of the two frames is taken from that one
    expect(Object.keys(figuresAt(t, 0.5)).sort()).toEqual([A, B]);
    // 1.2 s is before the cut at 1.5 s: the frame at 2 s is another shot of the take
    expect(centre(1.2)).toBe(0.4);
    expect(centre(1.8)).toBe(0.9);
  });

  it("knows each character's whole height in head heights from the frames that show it whole", () => {
    const t = track(
      still({ [A]: figure(0.5), [B]: { body: [0.7, 0.4, 0.9, 1], head: [0.72, 0.4, 0.88, 0.7] } }),
    );
    expect(t.full[A]).toBeCloseTo(0.6 / 0.25, 5);
    // B is never whole in the frame
    expect(t.full[B]).toBeUndefined();
  });
});

describe('a shot checked over its time (docs/design/coverage.md#the-checks)', () => {
  const two = track(still({ [A]: figure(0.3), [B]: figure(0.7) }));

  it('passes a window that keeps its figure and names the one a window cuts', () => {
    const single = lintFraming(two, { in: 0, out: 4, window: { from: { x: 0.05, y: 0.1, w: 0.5, h: 0.5 } } });
    expect(cutsAFigure(single)).toBe(false);
    expect(single.cast[A]).toMatchObject({ main: 'framed', worst: 'framed' });
    expect(single.cast[B]).toMatchObject({ main: 'out' });
    const bad = lintFraming(two, { in: 0, out: 4, window: { from: { x: 0.2, y: 0, w: 0.5, h: 1 } } });
    expect(cutsAFigure(bad)).toBe(true);
    expect(bad.issues).toEqual([{ characterId: B, what: 'headcut', detail: 'right', share: 1, at: 0 }]);
  });

  it('follows a window that moves, and finds the moment it cuts someone', () => {
    const push = lintFraming(two, {
      in: 0,
      out: 4,
      window: { from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.25, y: 0.2, w: 0.7, h: 0.7 }, ease: 'linear' },
    });
    expect(cutsAFigure(push)).toBe(true);
    const cut = push.issues.find((i) => i.characterId === A)!;
    expect(cut.what).toBe('headcut');
    expect(cut.at).toBeGreaterThan(1);
    expect(cut.share).toBeLessThan(0.7);
    const half = windowAt(
      { from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, ease: 'inOut' },
      0.5,
    );
    expect([half.x, half.y, half.w, half.h].map((v) => Math.round(v * 1000) / 1000)).toEqual([
      0.25, 0.25, 0.75, 0.75,
    ]);
    // eased: slower at both ends than in the middle
    const early = windowAt(
      { from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, ease: 'inOut' },
      0.1,
    );
    expect(early.x).toBeLessThan(0.02);
  });

  it("counts feet cut by the take's own frame only when they stay cut", () => {
    const seated: CastBox = { body: [0.4, 0.2, 0.7, 1], head: [0.42, 0.2, 0.68, 0.56] };
    const whole: CastBox = { body: [0.4, 0.2, 0.7, 0.98], head: [0.42, 0.2, 0.68, 0.56] };
    // Whole for a moment (so her height is known), then seated with her boots at the bottom edge to the end
    const stays = track(
      castOf(Array.from({ length: 9 }, (_, k) => ({ t: k / 2, cast: { [A]: k === 0 ? whole : seated } }))),
    );
    expect(lintFraming(stays, { in: 0.5, out: 4, window: null }).issues).toEqual([
      { characterId: A, what: 'sliced', detail: "feet cut by the take's own frame", share: 1, at: 0.5 },
    ]);
    // One frame of it at the start: an entrance, or one wrong box
    const once = track(
      castOf(Array.from({ length: 9 }, (_, k) => ({ t: k / 2, cast: { [A]: k === 0 ? seated : whole } }))),
    );
    expect(cutsAFigure(lintFraming(once, { in: 0, out: 4, window: null }))).toBe(false);
  });

  it('notes a head at the top edge of a crop', () => {
    const lint = lintFraming(two, { in: 0, out: 2, window: { from: { x: 0.05, y: 0.245, w: 0.5, h: 0.5 } } });
    expect(lint.issues.map((i) => i.what)).toEqual(['headroom']);
    expect(lint.headroom).toBeLessThan(0.03);
  });
});

describe('the tightest window (docs/design/coverage.md#framing-from-the-figures)', () => {
  const two = track(still({ [A]: figure(0.3), [B]: figure(0.7) }));

  it('frames a single without the other, within the cap', () => {
    const r = solveWindow(two, { in: 0, out: 4 }, [A], { cap: 2 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.punch).toBe(2);
    expect(r.window.w).toBeCloseTo(0.5, 5);
    expect(r.window.h).toBeCloseTo(0.5, 5);
    expect(r.states).toEqual({ [A]: ['framed'], [B]: ['out'] });
    // about a tenth of the frame above the head, the figure near the middle
    expect((0.25 - r.window.y) / r.window.h).toBeCloseTo(0.1, 1);
    expect(Math.abs(r.window.x + r.window.w / 2 - 0.3)).toBeLessThan(0.05);
    expect(cutsAFigure(lintFraming(two, { in: 0, out: 4, window: { from: r.window } }))).toBe(false);
  });

  it('keeps the subjects whole when asked, and takes the looser window that is asked for', () => {
    const full = solveWindow(two, { in: 0, out: 4 }, [A], { cap: 2, mode: 'full' });
    expect(full.ok && full.states[A]).toEqual(['in']);
    expect(full.ok && full.punch).toBeLessThan(1.6);
    const both = solveWindow(two, { in: 0, out: 4 }, [A, B], { cap: 2 });
    expect(both.ok && both.states).toEqual({ [A]: ['framed'], [B]: ['framed'] });
    expect(both.ok && both.punch).toBeGreaterThan(1.4);
    const loose = solveWindow(two, { in: 0, out: 4 }, [A, B], { cap: 2, loose: 1.3 });
    expect(loose.ok && both.ok && loose.punch < both.punch).toBe(true);
  });

  it('answers that a single is not there to be had', () => {
    // Shoulder to shoulder: every window that holds A alone cuts B, so the window of A holds both
    const close = track(still({ [A]: figure(0.45), [B]: figure(0.58) }));
    const pairOf = solveWindow(close, { in: 0, out: 4 }, [A], { cap: 2 });
    expect(pairOf.ok && pairOf.states).toEqual({ [A]: ['framed'], [B]: ['framed'] });
    expect(solveWindow(close, { in: 0, out: 4 }, [A], { cap: 2, exclude: [B] })).toMatchObject({
      ok: false,
      reason: 'no_window',
    });
    // Someone at the very edge of the take has no room beside them in any window
    const atEdge = track(still({ [A]: figure(0.07) }));
    expect(solveWindow(atEdge, { in: 0, out: 4 }, [A], { cap: 2 })).toMatchObject({
      ok: false,
      reason: 'no_window',
    });
    expect(solveWindow(two, { in: 0, out: 4 }, [C], { cap: 2 })).toMatchObject({
      ok: false,
      reason: 'absent',
    });
    // Someone the shot must not show at all
    const three = track(still({ [A]: figure(0.2), [B]: figure(0.5), [C]: figure(0.8) }));
    const pair = solveWindow(three, { in: 0, out: 4 }, [A, B], { cap: 2, exclude: [C] });
    expect(pair.ok && pair.states[C]).toEqual(['out']);
  });

  it('holds someone who walks, over the whole of the shot', () => {
    const walk = track(
      castOf(Array.from({ length: 9 }, (_, k) => ({ t: k / 2, cast: { [A]: figure(0.2 + 0.05 * k) } }))),
    );
    const r = solveWindow(walk, { in: 0, out: 4 }, [A], { cap: 2 });
    expect(r.ok && r.window.x).toBeLessThanOrEqual(0.13);
    expect(r.ok && r.window.x + r.window.w).toBeGreaterThanOrEqual(0.67);
  });

  it('counts the rows of the take behind the frame on the scale of a 1080-row film', () => {
    expect(rowsBehind(null, 1080, 1080)).toBe(1080);
    expect(rowsBehind({ from: { x: 0, y: 0, w: 0.5, h: 0.5 } }, 1080, 1080)).toBe(540);
    // A 720-row take punched in to 40 % for a 1080-row film: 288 rows
    expect(rowsBehind({ from: { x: 0, y: 0, w: 0.4, h: 0.4 } }, 720, 1080)).toBe(288);
    // A move counts at its tightest
    expect(
      rowsBehind({ from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0, y: 0, w: 0.8, h: 0.8 } }, 1080, 1080),
    ).toBe(864);
    // A 720-row film cut from a 1080-row take keeps all its rows down to 1.5×
    expect(rowsBehind({ from: { x: 0, y: 0, w: 0.7, h: 0.7 } }, 1080, 720)).toBe(1080);
  });
});

describe('the cut (docs/design/coverage.md#the-cut)', () => {
  const base = {
    take: { width: 1920, height: 1080 },
    film: { width: 1920, height: 1080 },
    fps: 24,
    durationSec: 4,
  };

  it('sharpens in proportion to the enlargement', () => {
    expect(sharpenAmount(2, 0.7)).toBe(0.7);
    expect(sharpenAmount(1.5, 0.7)).toBe(0.35);
    expect(sharpenAmount(3, 0.7)).toBe(0.7);
    expect(sharpenAmount(1.1, 0.7)).toBe(0);
    expect(sharpenAmount(2, 0)).toBe(0);
    expect(coverEnlargement({ from: { x: 0, y: 0, w: 0.5, h: 0.5 } }, 1080, 1080)).toBe(2);
    expect(coverEnlargement(null, 720, 1080)).toBe(1.5);
    expect([COVER_CRF, COVER_MOVE_CRF]).toEqual([16, 12]);
  });

  it('scales the whole frame, crops a still window exactly, and moves a window at sub-pixel positions', () => {
    expect(coverFilter({ ...base, window: null, sharpen: 0.7 })).toBe(
      'scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p',
    );
    // A 720P take shown at 1080: the whole frame is an enlargement too
    expect(
      coverFilter({ ...base, take: { width: 1280, height: 720 }, window: null, sharpen: 0.7 }),
    ).toContain(',unsharp=5:5:0.35:5:5:0,');
    expect(
      coverFilter({ ...base, window: { from: { x: 0.25, y: 0.1, w: 0.5, h: 0.5 } }, sharpen: 0.7 }),
    ).toBe(
      'crop=960:540:480:108:exact=1,scale=1920:1080:flags=lanczos,unsharp=5:5:0.70:5:5:0,setsar=1,format=yuv420p',
    );
    const moving = coverFilter({
      ...base,
      window: { from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, ease: 'inOut' },
      sharpen: 0.7,
    });
    expect(moving).toMatch(
      /^fps=24,format=yuv444p,perspective=x0='\(0\+\(192\)\*\(0\.5-0\.5\*cos\(PI\*min\(1\\,\(on-1\)\/95\)\)\)\)'/,
    );
    // the amount of a move is that of its mean size: 1.33× here
    expect(moving).toContain(
      ':sense=source:eval=frame:interpolation=cubic,scale=1920:1080:flags=lanczos,unsharp=5:5:0.23:5:5:0,',
    );
    expect(moving).not.toMatch(/zoompan|crop=/);
    const linear = coverFilter({
      ...base,
      window: { from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, ease: 'linear' },
      sharpen: 0,
    });
    expect(linear).toContain("x0='(0+(384)*min(1\\,(on-1)/95))'");
    expect(linear).not.toContain('unsharp');
  });
});

const sound = (
  islands: [number, number][],
  lines: { characterId?: string; text: string; start: number; end: number }[] = [],
) => TakeSoundSchema.parse({ islands, lines, hearings: lines.length ? 2 : 0, at: AT });

describe('where the take is cut (docs/design/coverage.md#the-editor-step)', () => {
  const shots = [
    { durationSec: 4, lines: [] },
    { durationSec: 4, lines: [{ characterId: A, text: 'Hello, tree. You are in my way.' }] },
    { durationSec: 4, lines: [{ characterId: B, text: 'The tree was here first.' }] },
  ];

  it('scales the planned lengths to the take and cuts there without sound to go by', () => {
    expect(coverageBoundaries(shots, 15, null)).toEqual({ boundaries: [0, 5, 10, 15], notes: {} });
  });

  it('matches heard lines to written ones by their words, in order', () => {
    const heard = sound(
      [],
      [
        { characterId: A, text: 'Hello tree, you are in my way!', start: 5.6, end: 7.9 },
        { text: 'something else entirely', start: 8.2, end: 8.6 },
        { characterId: B, text: 'the tree was here first', start: 9.1, end: 10.8 },
      ],
    );
    expect(heardSpans(shots, heard)).toEqual([null, [5.6, 7.9], [9.1, 10.8]]);
  });

  it('keeps a cut clear of the lines on both sides and moves it into a gap of the sound', () => {
    // The second shot's line starts at 3.6 s, before its planned start at 4 s; the third's ends late
    const heard = sound(
      [
        [1.0, 2.9],
        [3.6, 6.0],
        [8.3, 10.4],
      ],
      [
        { characterId: A, text: 'Hello, tree. You are in my way.', start: 3.6, end: 6.0 },
        { characterId: B, text: 'The tree was here first.', start: 8.3, end: 10.4 },
      ],
    );
    const { boundaries, notes } = coverageBoundaries(shots, 12, heard);
    // the first cut: before the line at 3.6 s, in the gap 2.9–3.6
    expect(boundaries[1]).toBeGreaterThanOrEqual(2.95);
    expect(boundaries[1]).toBeLessThanOrEqual(3.45);
    // the second: planned at 8 s, clear of the line that starts at 8.3 s, in the gap 6.0–8.3
    expect(boundaries[2]).toBeLessThanOrEqual(8.15);
    expect(boundaries[2]).toBeGreaterThanOrEqual(7.4);
    expect(notes).toEqual({});
  });

  it('says so when a cut has no gap in reach', () => {
    const heard = sound([[0.5, 11.5]]);
    const { boundaries, notes } = coverageBoundaries(shots, 12, heard);
    expect(boundaries).toEqual([0, 4, 8, 12]);
    expect(notes).toEqual({ 1: ['it cuts in inside a sound'], 2: ['it cuts in inside a sound'] });
  });

  it('says so too when the take has no gap at all, a sound from its first frame to its last', () => {
    const { boundaries, notes } = coverageBoundaries(shots, 12, sound([[0, 12]]));
    expect(boundaries).toEqual([0, 4, 8, 12]);
    expect(notes).toEqual({ 1: ['it cuts in inside a sound'], 2: ['it cuts in inside a sound'] });
  });

  it('never leaves a shot under a second', () => {
    const heard = sound(
      [],
      [{ characterId: A, text: 'Hello, tree. You are in my way.', start: 0.2, end: 11.5 }],
    );
    const { boundaries } = coverageBoundaries(shots, 12, heard);
    for (let k = 1; k < boundaries.length; k++)
      expect(boundaries[k]! - boundaries[k - 1]!).toBeGreaterThanOrEqual(1);
  });
});

describe('the cover of every shot (docs/design/coverage.md#the-editor-step)', () => {
  const take = { durationSec: 12, width: 1920, height: 1080 };
  const film = { width: 1920, height: 1080 };
  const shot = (id: string, over: Partial<Parameters<typeof planCoverage>[0]['shots'][number]> = {}) => ({
    id,
    durationSec: 4,
    characterIds: [A, B],
    framing: 'medium' as const,
    movement: 'static' as const,
    lines: [],
    ...over,
  });
  const plan = (
    shots: ReturnType<typeof shot>[],
    cast = still({ [A]: figure(0.3), [B]: figure(0.7) }, 12),
    settings = DEFAULT_COVERAGE_SETTINGS,
  ) =>
    planCoverage({
      shots,
      take,
      film,
      cast,
      sound: null,
      settings,
      names: { [A]: 'Sammy', [B]: 'Rosie', [C]: 'Momo' },
    });

  it('leaves a wide whole, fits a single, and keeps the speaker in the frame', () => {
    const covers = plan([
      shot('sht_0000000000000001', { framing: 'wide' }),
      shot('sht_0000000000000002', { characterIds: [A], framing: 'close_up' }),
      shot('sht_0000000000000003', {
        characterIds: [A],
        framing: 'close_up',
        lines: [{ characterId: B, text: 'Hi.' }],
      }),
    ]);
    expect(covers.map((c) => [c.in, c.out, c.kind])).toEqual([
      [0, 4, 'whole'],
      [4, 8, 'window'],
      [8, 12, 'window'],
    ]);
    expect(covers[0]).toMatchObject({ window: null, rows: 1080, framing: [], notes: [] });
    expect(covers[1]!.window!.from.w).toBeCloseTo(0.5, 5);
    expect(covers[1]).toMatchObject({ subjects: [A], rows: 540, framing: [] });
    // The third shot's line is B's: both are framed
    expect(covers[2]!.subjects).toEqual([A, B]);
    expect(covers[2]!.rows).toBeGreaterThan(540);
    expect(
      TakeCoverSchema.parse({ masterId: 'tak_0000000000000001', ...covers[1], shotId: undefined }),
    ).toMatchObject({
      rows: 540,
    });
  });

  it('frames whoever stands too close to be left out, and says so', () => {
    const close = still({ [A]: figure(0.3), [B]: figure(0.43), [C]: figure(0.85) }, 12);
    const covers = plan([shot('sht_0000000000000001', { characterIds: [A], framing: 'close_up' })], close);
    expect(covers[0]).toMatchObject({ kind: 'window', subjects: [A, B] });
    expect(covers[0]!.notes).toEqual(['Rosie stands too close to be left out: framed with Sammy']);
    expect(covers[0]!.framing).toEqual([]);
    // Someone with no room beside them in any window: the whole frame, and the note says why
    const edge = plan(
      [shot('sht_0000000000000002', { characterIds: [A], framing: 'close_up' })],
      still({ [A]: figure(0.07), [B]: figure(0.7) }, 12),
    );
    expect(edge[0]).toMatchObject({ window: null, kind: 'fallback' });
    expect(edge[0]!.notes).toEqual(['no window keeps Sammy without cutting someone: the whole frame']);
  });

  it('gives the whole frame when the cast could not be located, or the shot asks for another place', () => {
    const lost = castOf([{ t: 0, cast: { [A]: figure(0.3) } }]);
    lost.failed = 20;
    const covers = plan(
      [
        shot('sht_0000000000000001', { characterIds: [A] }),
        shot('sht_0000000000000002', { framing: 'wide' }),
      ],
      lost,
    );
    expect(covers[0]).toMatchObject({
      window: null,
      kind: 'fallback',
      notes: ['the cast could not be located in the take: the whole frame'],
    });
    expect(covers[1]).toMatchObject({ window: null, kind: 'whole', notes: [] });
    expect(plan([shot('sht_0000000000000003', { framing: 'pov' })])[0]).toMatchObject({
      window: null,
      kind: 'fallback',
    });
  });

  it('does not cut between two near-identical framings', () => {
    const covers = plan([
      shot('sht_0000000000000001', { characterIds: [A, B], framing: 'medium' }),
      shot('sht_0000000000000002', { characterIds: [A, B], framing: 'medium_close' }),
    ]);
    // medium (at most 1.6) and medium close (at most 1.8) of the same pair: one framing
    expect(covers[1]!.window).toEqual(covers[0]!.window);
    expect(covers[1]!.notes[0]).toMatch(/near-identical framings/);
  });

  it('pushes in on a long hold of the whole frame, when the project wants it and nobody is cut on the way', () => {
    const long = [shot('sht_0000000000000001', { framing: 'wide', durationSec: 12 })];
    const pushed = plan(long)[0]!;
    expect(pushed.kind).toBe('push');
    expect(pushed.window!.from).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(pushed.window!.to!.w).toBeGreaterThanOrEqual(0.8);
    expect(pushed.window!.to!.w).toBeLessThan(0.95);
    expect(pushed.rows).toBe(Math.round(1080 * pushed.window!.to!.h));
    expect(plan(long, undefined, { ...DEFAULT_COVERAGE_SETTINGS, push: false })[0]).toMatchObject({
      window: null,
      kind: 'whole',
    });
  });

  it('plays a planned push as a move of the window', () => {
    const covers = plan([
      shot('sht_0000000000000001', {
        characterIds: [A],
        framing: 'close_up',
        movement: 'dolly_in',
        durationSec: 12,
      }),
    ]);
    expect(covers[0]!.kind).toBe('push');
    expect(covers[0]!.window!.to!.w).toBeCloseTo(0.5, 5);
    expect(covers[0]!.window!.from.w).toBeCloseTo(0.588, 3);
    expect(covers[0]!.framing).toEqual([]);
  });

  it('respects the largest enlargement the project allows', () => {
    const covers = plan(
      [shot('sht_0000000000000001', { characterIds: [A], framing: 'close_up' })],
      undefined,
      {
        ...DEFAULT_COVERAGE_SETTINGS,
        maxPunch: 1.4,
      },
    );
    expect(covers[0]!.window!.from.w).toBeGreaterThanOrEqual(0.71);
    expect(covers[0]!.rows).toBeGreaterThanOrEqual(771);
  });
});

describe('the master take request (docs/design/coverage.md#the-request)', () => {
  const settings = ProjectSettingsSchema.parse({
    resolution: { width: 1920, height: 1080 },
    generation: { promptVersion: 6, includeAudio: true, sequenceStart: 'references', sceneTake: 'master' },
  });
  const sammy = f.character({ name: 'Sammy' });
  const rosie = f.character({ name: 'Rosie' });
  const ctx = (index: number, over: Partial<ShotContext['shot']> = {}): ShotContext => ({
    shot: f.readyShot([sammy, rosie], {
      index,
      durationSec: 4,
      camera: { framing: 'medium', movement: 'static' },
      ...over,
    }),
    characters: [sammy, rosie],
    elements: [],
    screenplay: null,
    settings,
    scene: { heading: 'EXT. FOREST TRAIL - DAY', location: 'forest trail', timeOfDay: 'day', continuity: '' },
  });
  const limits = {
    exclusive_frames_and_references: true,
    supports_reference_image: true,
    max_duration_seconds: 45,
  };

  it('is on for a project that asks for it on a model that plays a scene from references', () => {
    expect(masterTakeOf(settings, limits)).toBe(true);
    expect(plansForMasterTake(settings, limits)).toBe(true);
    expect(masterTakeOf(settings, { supports_reference_image: true })).toBe(false);
    expect(
      masterTakeOf(ProjectSettingsSchema.parse({ generation: { sequenceStart: 'references' } }), limits),
    ).toBe(false);
    expect(
      plansForMasterTake({ ...settings, generation: { ...settings.generation, multiShot: 'off' } }, limits),
    ).toBe(false);
  });

  it('asks for one continuous take from a locked camera, its shots as beats with their times', () => {
    const req = compileMasterTakeRequest(
      [
        ctx(0, {
          description: 'Wide: Sammy and Rosie on the trail by the old tree',
          action: 'Sammy hurries to the tree and leans on it',
        }),
        ctx(1, {
          description: 'Close-up of Sammy against the bark',
          action: 'Sammy speaks to the tree',
          dialogue: [{ characterId: sammy.id, line: 'Hello, tree.' }],
          durationSec: 3.5,
        }),
      ],
      {
        referenceUris: ['data:image/png;base64,AA', 'data:image/png;base64,BB'],
        referenceLabels: ['Sammy (full body view)', 'Rosie (full body view)'],
        startFrameUri: 'data:image/png;base64,CC',
        attempt: 0,
        model: 'mock-happywan-v1',
        limits,
        includeAudio: true,
      },
    );
    const text = (req.input[0] as { text: string }).text;
    expect(text).toContain(`Image 3 is ${MASTER_START_LABEL}`);
    expect(text).toContain(
      'One continuous take of 8 seconds with no cut inside it. The camera is locked off on a tripod for the whole take: it never moves, pans, tilts, zooms or reframes. The take starts as Image 3. The action, in order:',
    );
    // The first beat sets the stage; the second says what happens, not how it is framed
    expect(text).toContain(
      '0:00–0:04: Wide: Sammy and Rosie on the trail by the old tree. Sammy hurries to the tree and leans on it.',
    );
    expect(text).toMatch(/0:04–0:07\.5: Sammy speaks to the tree\. Sammy says, in [^:]+: "Hello, tree\."/);
    expect(text).not.toContain('Close-up of Sammy');
    expect(text).not.toContain('Hard cut');
    expect(text).toContain('Only a character who has a line in a beat speaks, and only then.');
    expect(text).toContain('Avoid: a cut or a change of angle inside the take, camera movement');
    expect(req.input.slice(1)).toEqual([
      { type: 'image', uri: 'data:image/png;base64,AA', role: 'reference_image' },
      { type: 'image', uri: 'data:image/png;base64,BB', role: 'reference_image' },
      { type: 'image', uri: 'data:image/png;base64,CC', role: 'reference_image' },
    ]);
    expect(req.parameters).toMatchObject({
      duration_seconds: 7.5,
      dimensions: { width: 1920, height: 1080 },
      include_audio: true,
      camera_motion: 'fixed',
    });
    expect(req.model).toBe('mock-happywan-v1');
  });
});

describe('the sound of a take, read without a model (docs/design/coverage.md#where-the-take-is-loud)', () => {
  // 50 ms windows: ambience at -50 dB, a line at -20 dB from 1.0 to 2.0 s with a breath of 50 ms in it, a step at 3 s
  const levels: [number, number][] = Array.from({ length: 80 }, (_, k) => {
    const t = Math.round(k * 0.05 * 100) / 100;
    const loud = (t >= 1 && t < 2 && t !== 1.5) || (t >= 3 && t < 3.1);
    return [t, loud ? -20 : -50];
  });

  it('reads the levels from the log, finds the islands and the floor between them', () => {
    const log = [
      '[Parsed_ametadata_3 @ 0x1] frame:0    pts:0       pts_time:0',
      '[Parsed_ametadata_3 @ 0x1] lavfi.astats.Overall.RMS_level=-50.250000',
      '[Parsed_ametadata_3 @ 0x1] frame:1    pts:2400    pts_time:0.05',
      '[Parsed_ametadata_3 @ 0x1] lavfi.astats.Overall.RMS_level=-inf',
    ].join('\n');
    expect(parseLevelLog(log)).toEqual([
      [0, -50.25],
      [0.05, -99],
    ]);
    // the breath does not split the line; the step is an island of its own
    expect(soundIslands(levels)).toEqual([
      [1, 2],
      [3, 3.1],
    ]);
    expect(soundFloor(levels, soundIslands(levels))).toBe(-50);
    // a bed of music under everything raises the floor
    const bed = levels.map(([t, db]) => [t, Math.max(db, -41)] as [number, number]);
    expect(soundFloor(bed, soundIslands(bed))).toBe(-41);
    expect(soundFloor([], [])).toBeNull();
  });

  it('keeps the music a third of the hearings name', () => {
    // three hearings: two name 6–10 s, one of them also 2–3 s, one hears none
    expect(
      musicStretches(
        [
          [
            [6, 10],
            [2, 3],
          ],
          [[6.4, 9.2]],
          [],
        ],
        12,
      ),
    ).toEqual([
      [2, 3],
      [6, 10],
    ]);
    // one hearing of four is not a third
    expect(musicStretches([[[6, 10]], [], [], []], 12)).toEqual([]);
    expect(musicStretches([], 12)).toEqual([]);
    expect(musicStretches([[[10, 20]]], 12)).toEqual([[10, 12]]);
  });
});

describe('a shot cut again (docs/design/coverage.md#cutting-a-shot-again)', () => {
  const cast = still({ [A]: figure(0.3), [B]: figure(0.7) }, 12);
  const base = {
    current: { in: 4, out: 8, window: null, subjects: [A, B] },
    take: { durationSec: 12, width: 1920, height: 1080 },
    film: { width: 1920, height: 1080 },
    cast,
    settings: DEFAULT_COVERAGE_SETTINGS,
  };

  it('fits the window to other subjects, takes one given by hand, or other seconds', () => {
    const single = recutCover({ ...base, change: { subjects: [B] } });
    expect(single.ok && single.cover).toMatchObject({ in: 4, out: 8, subjects: [B], rows: 540, framing: [] });
    expect(single.ok && single.cover.window!.from.x).toBeGreaterThan(0.4);
    const whole = recutCover({
      ...base,
      current: { ...base.current, window: { from: { x: 0, y: 0, w: 0.5, h: 0.5 }, ease: 'inOut' } },
      change: { window: null, in: 5 },
    });
    expect(whole.ok && whole.cover).toMatchObject({ in: 5, out: 8, window: null, rows: 1080 });
    const moved = recutCover({ ...base, change: { out: 30 } });
    expect(moved.ok && moved.cover).toMatchObject({ in: 4, out: 12, window: null });
  });

  it('says what a window given by hand cuts, and refuses what cannot be cut', () => {
    const through = recutCover({
      ...base,
      change: { window: { from: { x: 0.3, y: 0, w: 0.5, h: 0.5 }, ease: 'inOut' } },
    });
    expect(through.ok && through.cover.framing.map((i) => [i.characterId, i.what])).toEqual([
      // the left edge runs through A's head; the bottom edge sits on B's chin
      [A, 'headcut'],
      [B, 'sliced'],
    ]);
    expect(recutCover({ ...base, change: { in: 7.8 } })).toMatchObject({ ok: false, reason: 'range' });
    expect(recutCover({ ...base, change: { subjects: [C] } })).toMatchObject({ ok: false, reason: 'absent' });
    expect(recutCover({ ...base, cast: null, change: { subjects: [A] } })).toMatchObject({
      ok: false,
      reason: 'absent',
    });
    // without the cast located a window can still be given: nothing is known of what it cuts
    const blind = recutCover({
      ...base,
      cast: null,
      change: { window: { from: { x: 0.3, y: 0, w: 0.5, h: 0.5 }, ease: 'inOut' } },
    });
    expect(blind.ok && blind.cover.framing).toEqual([]);
  });
});

describe('the documents and the settings', () => {
  it('reads older clips and takes with no master and no cover', () => {
    const clip = ClipSchema.parse({ id: 'clp_0000000000000001', index: 0, sceneId: null, title: 'Clip 1' });
    expect(clip.masters).toEqual([]);
    const { cover: _cover, ...old } = f.take();
    expect(TakeSchema.parse(old).cover).toBeNull();
    expect(
      TakeSchema.parse({ ...old, request: { ...old.request, multiShot: { index: 0, of: 3, cut: 'master' } } })
        .request.multiShot,
    ).toEqual({ index: 0, of: 3, cut: 'master' });
  });

  it('has the coverage settings in the schema and in the patch', () => {
    const settings = ProjectSettingsSchema.parse({});
    expect(settings.generation.sceneTake).toBe('cuts');
    expect(settings.coverage).toEqual({ maxPunch: 2, sharpen: 0.7, push: true });
    expect(
      ProjectSettingsPatchSchema.parse({ generation: { sceneTake: 'master' }, coverage: { maxPunch: 1.5 } }),
    ).toEqual({
      generation: { sceneTake: 'master' },
      coverage: { maxPunch: 1.5 },
    });
    expect(ProjectSettingsPatchSchema.safeParse({ coverage: { maxPunch: 4 } }).success).toBe(false);
    expect(ProjectSettingsPatchSchema.safeParse({ generation: { sceneTake: 'takes' } }).success).toBe(false);
  });
});
