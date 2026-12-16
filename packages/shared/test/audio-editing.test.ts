import { describe, expect, it } from 'vitest';
import {
  activeAt,
  applyOps,
  audioSegments,
  biquadCoefficients,
  channelMatrix,
  clipGain,
  DEFAULT_TRACK_IDS,
  EQ_PRESETS,
  emptyTimeline,
  envelopeExpression,
  envelopeGainAt,
  eqFilters,
  eqPresetOf,
  eqResponseDb,
  exportCut,
  fadeCurveGain,
  fromOtio,
  type ItemAudio,
  isolatedCovers,
  itemLevel,
  panFilter,
  panMatrix,
  placeEnvelope,
  primaryTrack,
  type Source,
  soundOf,
  soundtrackGraph,
  type Timeline,
  TimelineOpError,
  TimelineOpSchema,
  timedGainAt,
  toFcpxml,
  toXmeml,
  type VideoItem,
} from '../src';
import * as f from '../src/testing/fixtures';

/** Audio editing (docs/design/audio-editing.md): the clip sound, planned once for the preview and the render. */

const inputPath = (m: { hash: string }) => `/in/${m.hash}`;
const graphOf = (args: string[]) => args[args.indexOf('-filter_complex') + 1]!;
const VIDEO = 'itm_video0000001';
const SOUND = 'itm_sound0000001';

/** A 10 s clip with sound on the primary track and a 20 s bed on the Music track. */
function cut(): Timeline {
  const base = emptyTimeline({ fps: 24, width: 320, height: 180 });
  return applyOps(base, [
    {
      op: 'insert',
      trackId: primaryTrack(base).id,
      item: {
        id: VIDEO,
        kind: 'video',
        source: { type: 'media', media: f.media({ durationSec: 12 }) },
        in: 1,
        out: 11,
      },
    },
    {
      op: 'insert',
      trackId: DEFAULT_TRACK_IDS.audio,
      item: {
        id: SOUND,
        kind: 'audio',
        source: { type: 'media', media: f.media({ durationSec: 30, mime: 'audio/wav' }) },
        start: 2,
        in: 0,
        out: 20,
      },
    },
  ]);
}

const itemOf = (t: Timeline, id: string) =>
  t.tracks.flatMap((tr) => tr.items).find((i) => i.id === id) as VideoItem;
const segOf = (t: Timeline, id: string) => audioSegments(t).find((s) => s.itemId === id)!;

describe('set_audio (docs/design/audio-editing.md#clip-sound)', () => {
  it('merges fields, removes the ones set to null and the whole sound with null', () => {
    let t = applyOps(cut(), [{ op: 'set_audio', itemId: SOUND, audio: { gainDb: 6, pan: -0.5 } }]);
    expect(itemOf(t, SOUND).audio).toEqual({ gainDb: 6, pan: -0.5 });
    t = applyOps(t, [{ op: 'set_audio', itemId: SOUND, audio: { pan: null, channels: 'mono' } }]);
    expect(itemOf(t, SOUND).audio).toEqual({ gainDb: 6, channels: 'mono' });
    t = applyOps(t, [{ op: 'set_audio', itemId: SOUND, audio: null }]);
    expect(itemOf(t, SOUND).audio).toBeUndefined();
    // removing the last field removes the sound
    t = applyOps(t, [
      { op: 'set_audio', itemId: VIDEO, audio: { fadeCurve: 'equal_power' } },
      { op: 'set_audio', itemId: VIDEO, audio: { fadeCurve: null } },
    ]);
    expect(itemOf(t, VIDEO).audio).toBeUndefined();
  });

  it('sorts keyframes, and a gain set by hand drops the match', () => {
    let t = applyOps(cut(), [
      {
        op: 'set_audio',
        itemId: SOUND,
        audio: {
          gainDb: 4.2,
          match: { lufs: -27.2, targetLufs: -23 },
          envelope: {
            points: [
              { at: 5, gain: 0.5 },
              { at: 1, gain: 1 },
            ],
          },
        },
      },
    ]);
    expect(itemOf(t, SOUND).audio!.envelope!.points.map((p) => p.at)).toEqual([1, 5]);
    expect(itemOf(t, SOUND).audio!.match).toEqual({ lufs: -27.2, targetLufs: -23 });
    t = applyOps(t, [{ op: 'set_audio', itemId: SOUND, audio: { gainDb: 3 } }]);
    expect(itemOf(t, SOUND).audio).toMatchObject({ gainDb: 3 });
    expect(itemOf(t, SOUND).audio!.match).toBeUndefined();
  });

  it('refuses items without sound, locked tracks and values out of range', () => {
    const base = cut();
    const withText = applyOps(base, [
      {
        op: 'add_text',
        item: {
          id: 'itm_text00000001',
          kind: 'text',
          start: 0,
          duration: 2,
          text: 'Hi',
          style: { preset: 'title' },
        },
      },
    ]);
    expect(() =>
      applyOps(withText, [{ op: 'set_audio', itemId: 'itm_text00000001', audio: { pan: 1 } }]),
    ).toThrow(/text items have no sound/);
    const frozen = applyOps(base, [{ op: 'freeze_frame', itemId: VIDEO, at: 4, duration: 1 }]);
    const hold = primaryTrack(frozen).items.find((i) => (i as VideoItem).freeze)!;
    expect(() => applyOps(frozen, [{ op: 'set_audio', itemId: hold.id, audio: { pan: 1 } }])).toThrow(
      /no sound/,
    );
    const silent = applyOps(base, [
      {
        op: 'insert',
        trackId: primaryTrack(base).id,
        item: {
          id: 'itm_silent000001',
          kind: 'video',
          source: { type: 'media', media: f.media({ hasAudio: false }) },
          in: 0,
          out: 2,
        },
      },
    ]);
    expect(() =>
      applyOps(silent, [{ op: 'set_audio', itemId: 'itm_silent000001', audio: { gainDb: 1 } }]),
    ).toThrow(TimelineOpError);
    const locked = applyOps(base, [{ op: 'set_track', trackId: DEFAULT_TRACK_IDS.audio, locked: true }]);
    expect(() => applyOps(locked, [{ op: 'set_audio', itemId: SOUND, audio: { gainDb: 1 } }])).toThrow(
      /is locked/,
    );
    expect(TimelineOpSchema.safeParse({ op: 'set_audio', itemId: SOUND, audio: { pan: 2 } }).success).toBe(
      false,
    );
    const band = { type: 'peaking', freq: 1000, gainDb: 3 };
    expect(
      TimelineOpSchema.safeParse({
        op: 'set_audio',
        itemId: SOUND,
        audio: { eq: [band, band, band, band, band] },
      }).success,
    ).toBe(false);
    expect(
      TimelineOpSchema.safeParse({ op: 'set_audio', itemId: SOUND, audio: { gainDb: 31 } }).success,
    ).toBe(false);
  });

  it('keeps the sound through split, detach and duplicate; a freeze has none; a new source drops the voice', () => {
    const audio: ItemAudio = {
      gainDb: -3,
      eq: [{ type: 'highpass', freq: 100 }],
      envelope: {
        points: [
          { at: 2, gain: 1 },
          { at: 8, gain: 0.25 },
        ],
      },
      isolated: { media: f.media({ durationSec: 12, mime: 'audio/mpeg' }), offset: 0, model: 'eleven' },
      match: { lufs: -20, targetLufs: -23 },
    };
    const base = applyOps(cut(), [{ op: 'set_audio', itemId: VIDEO, audio }]);
    // split at 4 s of the cut (source 5): both halves keep the curve, which stays continuous over the cut
    const split = applyOps(base, [{ op: 'split', itemId: VIDEO, at: 4 }]);
    const [a, b] = primaryTrack(split).items as VideoItem[];
    expect(a!.audio).toEqual(audio);
    expect(b!.audio).toEqual(audio);
    const before = activeAt(split, 3.999).audio[0]!.gain;
    const after = activeAt(split, 4.001).audio[0]!.gain;
    expect(Math.abs(before - after)).toBeLessThan(0.01);
    // detach: the audio item has the sound
    const detached = applyOps(base, [{ op: 'detach_audio', itemId: VIDEO }]);
    const sound = detached.tracks.find((tr) => tr.name === 'Sound')!.items[0]!;
    expect((sound as VideoItem).audio).toEqual(audio);
    // duplicate
    const dup = applyOps(base, [{ op: 'duplicate', itemId: VIDEO }]);
    expect((primaryTrack(dup).items[1] as VideoItem).audio).toEqual(audio);
    // a freeze frame is silent
    const frozen = applyOps(base, [{ op: 'freeze_frame', itemId: VIDEO, at: 4, duration: 1 }]);
    expect((primaryTrack(frozen).items as VideoItem[]).find((i) => i.freeze)!.audio).toBeUndefined();
    // another take: gain, EQ and envelope stay; the isolated voice and the match go
    const replaced = applyOps(base, [
      { op: 'replace_source', itemId: VIDEO, source: { type: 'media', media: f.media({ durationSec: 12 }) } },
    ]);
    expect(itemOf(replaced, VIDEO).audio).toEqual({ gainDb: -3, eq: audio.eq, envelope: audio.envelope });
  });
});

describe('EQ (docs/design/audio-editing.md#eq)', () => {
  const rate = 48_000;
  it('computes cookbook biquads with the asked gain and corners', () => {
    expect(eqResponseDb([{ type: 'peaking', freq: 1000, gainDb: 6 }], 1000, rate)).toBeCloseTo(6, 6);
    expect(eqResponseDb([{ type: 'peaking', freq: 1000, gainDb: 6 }], 100, rate)).toBeCloseTo(0, 0);
    expect(eqResponseDb([{ type: 'peaking', freq: 1000, gainDb: -9, q: 4 }], 1000, rate)).toBeCloseTo(-9, 6);
    // Butterworth corners: −3 dB at the frequency
    expect(eqResponseDb([{ type: 'highpass', freq: 100 }], 100, rate)).toBeCloseTo(-3.01, 2);
    expect(eqResponseDb([{ type: 'highpass', freq: 100 }], 50, rate)).toBeLessThan(-11);
    expect(eqResponseDb([{ type: 'highpass', freq: 100 }], 5000, rate)).toBeCloseTo(0, 2);
    expect(eqResponseDb([{ type: 'lowpass', freq: 3400 }], 3400, rate)).toBeCloseTo(-3.01, 2);
    // shelves: the gain far from the corner, half of it at the corner
    expect(eqResponseDb([{ type: 'lowshelf', freq: 200, gainDb: 6 }], 20, rate)).toBeCloseTo(6, 1);
    expect(eqResponseDb([{ type: 'lowshelf', freq: 200, gainDb: 6 }], 200, rate)).toBeCloseTo(3, 1);
    expect(eqResponseDb([{ type: 'lowshelf', freq: 200, gainDb: 6 }], 10_000, rate)).toBeCloseTo(0, 1);
    expect(eqResponseDb([{ type: 'highshelf', freq: 6000, gainDb: -4 }], 20_000, rate)).toBeCloseTo(-4, 0);
    expect(eqResponseDb([{ type: 'highshelf', freq: 6000, gainDb: -4 }], 100, rate)).toBeCloseTo(0, 2);
    // bands add up
    const both = [
      { type: 'peaking' as const, freq: 1000, gainDb: 3 },
      { type: 'peaking' as const, freq: 1000, gainDb: 3 },
    ];
    expect(eqResponseDb(both, 1000, rate)).toBeCloseTo(6, 6);
    // normalized; the same filter at another rate has other coefficients but the same response
    const c = biquadCoefficients({ type: 'peaking', freq: 1000, gainDb: 6 }, 44_100);
    expect(c.a[0]).toBe(1);
    expect(eqResponseDb([{ type: 'peaking', freq: 1000, gainDb: 6 }], 1000, 44_100)).toBeCloseTo(6, 6);
  });

  it('writes biquad filters in fixed notation, and knows its presets', () => {
    const [hp] = eqFilters([{ type: 'highpass', freq: 20 }]);
    expect(hp).toMatch(/^biquad=b0=0\.\d+:b1=-1\.\d+:b2=0\.\d+:a0=1:a1=-1\.\d+:a2=0\.\d+$/);
    expect(hp).not.toMatch(/e-/);
    expect(eqFilters(null)).toEqual([]);
    expect(EQ_PRESETS.map((p) => p.id)).toEqual([
      'voice_clarity',
      'reduce_rumble',
      'warm',
      'bright',
      'telephone',
      'through_a_wall',
    ]);
    for (const p of EQ_PRESETS) expect(p.bands.length).toBeLessThanOrEqual(4);
    expect(eqPresetOf(EQ_PRESETS[1]!.bands)).toBe('reduce_rumble');
    expect(eqPresetOf([{ type: 'highpass', freq: 101 }])).toBeNull();
  });
});

describe('channels and pan (docs/design/audio-editing.md#pan-and-channels)', () => {
  const power = (m: number[][], l: number, r: number) =>
    (m[0]![0]! * l + m[0]![1]! * r) ** 2 + (m[1]![0]! * l + m[1]![1]! * r) ** 2;
  it('leaves the centre alone and keeps the power at every position', () => {
    expect(channelMatrix(undefined)).toBeNull();
    expect(channelMatrix({ pan: 0, channels: 'stereo' })).toBeNull();
    expect(panMatrix(-1)).toEqual([
      [Math.SQRT2, 0],
      [0, 0],
    ]);
    for (const p of [-1, -0.6, -0.2, 0.3, 0.75, 1]) {
      const m = panMatrix(p);
      // a voice (both sides alike) and a stereo bed (sides independent): the same power as at the centre
      expect(power(m, 1, 1)).toBeCloseTo(2, 9);
      expect(power(m, 1, 0) + power(m, 0, 1)).toBeCloseTo(2, 9);
    }
  });

  it('maps channels before the pan', () => {
    expect(channelMatrix({ channels: 'mono' })).toEqual([
      [0.5, 0.5],
      [0.5, 0.5],
    ]);
    expect(channelMatrix({ channels: 'left' })).toEqual([
      [1, 0],
      [1, 0],
    ]);
    expect(channelMatrix({ channels: 'swap' })).toEqual([
      [0, 1],
      [1, 0],
    ]);
    // the right channel, panned hard left: only on the left, at +3 dB
    expect(channelMatrix({ channels: 'right', pan: -1 })).toEqual([
      [0, Math.SQRT2],
      [0, 0],
    ]);
    expect(panFilter(channelMatrix({ channels: 'left' })!)).toBe('pan=stereo|c0=1*c0|c1=1*c0');
    expect(panFilter(panMatrix(-1))).toBe('pan=stereo|c0=1.414213562*c0|c1=0*c0');
  });
});

describe('volume keyframes (docs/design/audio-editing.md#volume-keyframes)', () => {
  const points = [
    { at: 2, gain: 1 },
    { at: 4, gain: 0.5 },
    { at: 4, gain: 0 },
    { at: 7, gain: 2 },
  ];
  it('interpolates in source time and holds at the ends', () => {
    expect(envelopeGainAt(undefined, 3)).toBe(1);
    expect(envelopeGainAt(points, 0)).toBe(1);
    expect(envelopeGainAt(points, 3)).toBeCloseTo(0.75, 9);
    expect(envelopeGainAt(points, 4)).toBe(0);
    expect(envelopeGainAt(points, 5.5)).toBeCloseTo(1, 9);
    expect(envelopeGainAt(points, 9)).toBe(2);
  });

  it('places the curve on the timeline, and its ffmpeg expression is the same curve', () => {
    // a sound from source 1 s, at 2× from timeline 10 s to 14 s (source 1–9)
    const placed = placeEnvelope(points, { start: 10, end: 14, in: 1, speed: 2 });
    expect('points' in placed).toBe(true);
    const timed = (placed as { points: { t: number; gain: number }[] }).points;
    expect(timed.map((p) => p.t)).toEqual([10, 10.5, 11.5, 11.5, 13, 14]);
    const expr = envelopeExpression(timed);
    const evalAt = (t: number) =>
      new Function('t', 'clip', 'gte', `return ${expr};`)(
        t,
        (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)),
        (a: number, b: number) => (a >= b ? 1 : 0),
      ) as number;
    for (const t of [9, 10, 10.25, 11, 11.49, 11.5, 12, 12.9, 13.5, 15])
      expect(evalAt(t)).toBeCloseTo(timedGainAt(timed, t), 6);
    for (const t of [10.25, 11, 12, 13.5])
      expect(timedGainAt(timed, t)).toBeCloseTo(envelopeGainAt(points, 1 + (t - 10) * 2), 9);
    // a flat curve is a constant
    expect(placeEnvelope([{ at: 0, gain: 0.5 }], { start: 0, end: 3, in: 0, speed: 1 })).toEqual({
      constant: 0.5,
    });
  });

  it('shapes fades with the chosen curve', () => {
    expect(fadeCurveGain('linear', 0.5)).toBe(0.5);
    expect(fadeCurveGain('equal_power', 0.5)).toBeCloseTo(Math.SQRT1_2, 12);
    // an equal-power crossfade keeps the power: in² + out² = 1
    for (const x of [0, 0.2, 0.5, 0.9, 1])
      expect(fadeCurveGain('equal_power', x) ** 2 + fadeCurveGain('equal_power', 1 - x) ** 2).toBeCloseTo(
        1,
        12,
      );
  });
});

describe('the clip sound in the plan (docs/design/audio-editing.md#one-plan-two-engines)', () => {
  it('folds the clip gain into the volume and carries EQ, matrix, curve and keyframes', () => {
    const t = applyOps(cut(), [
      {
        op: 'set_audio',
        itemId: SOUND,
        audio: {
          gainDb: 6,
          pan: 0.5,
          eq: [{ type: 'highpass', freq: 120 }],
          fadeCurve: 'equal_power',
          envelope: {
            points: [
              { at: 4, gain: 1 },
              { at: 6, gain: 0.5 },
            ],
          },
        },
      },
    ]);
    const s = segOf(t, SOUND);
    expect(s.volume).toBeCloseTo(clipGain({ gainDb: 6 }), 9);
    expect(itemLevel(itemOf(t, SOUND))).toBeCloseTo(1.9953, 4);
    expect(s.eq).toEqual([{ type: 'highpass', freq: 120 }]);
    expect(s.matrix).toEqual(panMatrix(0.5));
    expect(s.fadeCurve).toBe('equal_power');
    expect(s.envelope).toEqual([
      { t: 2, gain: 1 },
      { t: 6, gain: 1 },
      { t: 8, gain: 0.5 },
      { t: 22, gain: 0.5 },
    ]);
    // the preview's state at a time agrees
    expect(activeAt(t, 7).audio.find((a) => a.item.id === SOUND)!.gain).toBeCloseTo(
      clipGain({ gainDb: 6 }) * 0.75,
      9,
    );
    // a plain item is planned as before
    const v = segOf(t, VIDEO);
    expect([v.eq, v.matrix, v.envelope, v.fadeCurve, v.isolated]).toEqual([
      null,
      null,
      null,
      'linear',
      false,
    ]);
  });

  it('plays the isolated voice while it covers the item, the source when a trim leaves it', () => {
    const voice = f.media({ durationSec: 12, mime: 'audio/mpeg', path: 'media/isolated/a-voice-abc.mp3' });
    let t = applyOps(cut(), [
      {
        op: 'set_audio',
        itemId: VIDEO,
        audio: { isolated: { media: voice, offset: -0.025, model: 'eleven_voice_isolator' } },
      },
    ]);
    t = applyOps(t, [{ op: 'trim', itemId: VIDEO, out: 10 }]);
    const item = itemOf(t, VIDEO);
    expect(isolatedCovers(item)).toBe(true);
    const s = segOf(t, VIDEO);
    expect(s.media.path).toBe(voice.path);
    expect([s.in, s.out, s.isolated]).toEqual([1.025, 10.025, true]);
    expect(soundOf(item).shift).toBe(-0.025);
    // a trim past what was isolated: the original sound
    const long = applyOps(cut(), [
      { op: 'set_audio', itemId: VIDEO, audio: { isolated: { media: voice, offset: 3, model: null } } },
    ]);
    expect(isolatedCovers(itemOf(long, VIDEO))).toBe(false);
    expect(segOf(long, VIDEO).media.path).toBe(itemOf(long, VIDEO).source.media.path);
  });

  it('honours the primary track’s speaker and volume', () => {
    const t = cut();
    const video = primaryTrack(t).id;
    expect(segOf(t, VIDEO)).toBeTruthy();
    const muted = applyOps(t, [{ op: 'set_track', trackId: video, muted: true }]);
    expect(audioSegments(muted).some((s) => s.itemId === VIDEO)).toBe(false);
    expect(activeAt(muted, 3).audio.some((a) => a.item.id === VIDEO)).toBe(false);
    const quiet = applyOps(t, [{ op: 'set_track', trackId: video, volume: 0.5 }]);
    expect(segOf(quiet, VIDEO).volume).toBeCloseTo(0.5, 9);
  });

  it('puts EQ and channels before the range is cut and keyframes on the film’s grid', () => {
    const t = applyOps(cut(), [
      {
        op: 'set_audio',
        itemId: SOUND,
        audio: {
          eq: [{ type: 'peaking', freq: 1000, gainDb: 6 }],
          channels: 'left',
          fadeCurve: 'equal_power',
          envelope: {
            points: [
              { at: 0, gain: 1 },
              { at: 5, gain: 0.5 },
            ],
          },
        },
      },
      { op: 'set_fades', itemId: SOUND, fadeIn: 1, fadeOut: 2 },
    ]);
    const graph = graphOf(soundtrackGraph(t, { inputPath }).args);
    const chain = graph.split(';').find((c) => c.endsWith('[a1]'))!;
    const order = [
      'aformat',
      'biquad=',
      'pan=stereo',
      'atrim=start_sample',
      'volume=1',
      'afade=t=in',
      'curve=qsin',
      'adelay',
      "volume='",
    ];
    const at = order.map((x) => chain.indexOf(x));
    expect(at.every((k) => k >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(chain).toContain(',asetnsamples=n=480:p=0,asetpts=(N+0)/SR/TB,volume=');
    // a window keeps the film's grid
    const w = graphOf(soundtrackGraph(t, { inputPath, window: { start: 4, end: 10 } }).args);
    expect(w).toContain('asetpts=(N+192000)/SR/TB,volume=');
    // without a clip sound the chain is the one rendered before
    const plain = graphOf(soundtrackGraph(cut(), { inputPath }).args);
    expect(plain).not.toMatch(/biquad|pan=|curve=|eval=frame/);
  });
});

describe('NLE exports (docs/design/audio-editing.md#surfaces)', () => {
  it('carry the static level: volume and clip gain', () => {
    const t = applyOps(cut(), [
      { op: 'set_volume', itemId: SOUND, volume: 0.5 },
      { op: 'set_audio', itemId: SOUND, audio: { gainDb: -6, eq: [{ type: 'highpass', freq: 80 }] } },
      { op: 'set_audio', itemId: VIDEO, audio: { gainDb: 6 } },
    ]);
    const ctx = { title: 'Levels', mediaUrl: (m: { path: string }) => `file:///dav/${m.path}` };
    const fcp = toFcpxml(t, ctx);
    // the bed: 0.5 × −6 dB = −12 dB; the clip: +6 dB
    expect(fcp).toContain('<adjust-volume amount="-12.0dB"');
    expect(fcp).toContain('<adjust-volume amount="6.0dB"');
    expect(toXmeml(t, ctx)).toMatch(/<value>0\.25\d*<\/value>/);
  });

  it('keep the clip sound through an OTIO round trip', () => {
    const audio: ItemAudio = {
      gainDb: 4,
      pan: 0.25,
      eq: [{ type: 'lowshelf', freq: 120, gainDb: -3 }],
      envelope: {
        points: [
          { at: 2, gain: 1 },
          { at: 5, gain: 0.3 },
        ],
      },
    };
    const t = applyOps(cut(), [
      { op: 'set_audio', itemId: SOUND, audio },
      { op: 'set_audio', itemId: VIDEO, audio: { fadeCurve: 'equal_power', channels: 'left' } },
    ]);
    const ctx = { title: 'Levels', mediaUrl: (m: { path: string }) => `file:///dav/${m.path}` };
    const back = fromOtio(JSON.parse(exportCut('otio', t, ctx)), {
      base: t,
      resolve: (clip) =>
        ((clip.rideo?.item as { source?: Source } | undefined)?.source ?? null) as Source | null,
    }).timeline;
    expect(itemOf(back, SOUND).audio).toEqual(audio);
    expect(itemOf(back, VIDEO).audio).toEqual({ fadeCurve: 'equal_power', channels: 'left' });
  });
});
