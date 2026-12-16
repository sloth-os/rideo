import type { MediaRef } from '../schemas/common';
import type { AudioItem, EnvelopePoint, EqBand, FadeCurve, ItemAudio, VideoItem } from '../schemas/timeline';

/**
 * Audio editing (docs/design/audio-editing.md): an item's own sound planned once, for the preview (Web Audio) and the
 * render (the ffmpeg soundtrack graph). Clip gain, the channel and pan matrix, the EQ's biquads, the volume envelope
 * and the fade curves are computed here, and both engines apply exactly these numbers.
 */

export const dbToGain = (db: number) => 10 ** (db / 20);
export const gainToDb = (gain: number) => (gain > 0 ? 20 * Math.log10(gain) : Number.NEGATIVE_INFINITY);

/** The clip gain as a linear factor (1 without one). */
export function clipGain(audio: ItemAudio | undefined): number {
  return audio?.gainDb ? dbToGain(audio.gainDb) : 1;
}

/** The static level of an item's sound: its volume times its clip gain (what NLE exports carry). */
export function itemLevel(item: Pick<VideoItem | AudioItem, 'volume' | 'audio'>): number {
  return item.volume * clipGain(item.audio);
}

// ---------------------------------------------------------------------------------------------------------- EQ

/** A band's Q: 0.707 (Butterworth, the cookbook's shelf slope S = 1) unless it says, 1 for a peak. */
export function bandQ(band: EqBand): number {
  return band.q ?? (band.type === 'peaking' ? 1 : Math.SQRT1_2);
}

/** Biquad coefficients normalized to `a0 = 1`: `y = b0·x + b1·x₁ + b2·x₂ − a1·y₁ − a2·y₂`. */
export interface Biquad {
  b: [number, number, number];
  a: [number, number, number];
}

/** The Audio EQ Cookbook's biquad for a band at a sample rate (Q linear for every type). */
export function biquadCoefficients(band: EqBand, sampleRate: number): Biquad {
  const f = Math.min(band.freq, sampleRate * 0.49);
  const w0 = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * bandQ(band));
  const A = 10 ** ((band.gainDb ?? 0) / 40);
  let b: [number, number, number];
  let a: [number, number, number];
  switch (band.type) {
    case 'lowpass':
      b = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
      a = [1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'highpass':
      b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
      a = [1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'peaking':
      b = [1 + alpha * A, -2 * cos, 1 - alpha * A];
      a = [1 + alpha / A, -2 * cos, 1 - alpha / A];
      break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b = [A * (A + 1 - (A - 1) * cos + s), 2 * A * (A - 1 - (A + 1) * cos), A * (A + 1 - (A - 1) * cos - s)];
      a = [A + 1 + (A - 1) * cos + s, -2 * (A - 1 + (A + 1) * cos), A + 1 + (A - 1) * cos - s];
      break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b = [
        A * (A + 1 + (A - 1) * cos + s),
        -2 * A * (A - 1 + (A + 1) * cos),
        A * (A + 1 + (A - 1) * cos - s),
      ];
      a = [A + 1 - (A - 1) * cos + s, 2 * (A - 1 - (A + 1) * cos), A + 1 - (A - 1) * cos - s];
      break;
    }
  }
  const a0 = a[0];
  return { b: [b[0] / a0, b[1] / a0, b[2] / a0], a: [1, a[1] / a0, a[2] / a0] };
}

/** The magnitude response of a chain of bands at a frequency, in dB. */
export function eqResponseDb(bands: readonly EqBand[], freq: number, sampleRate: number): number {
  const w = (2 * Math.PI * freq) / sampleRate;
  let db = 0;
  for (const band of bands) {
    const { b, a } = biquadCoefficients(band, sampleRate);
    // H(e^jw) = (b0 + b1 e^-jw + b2 e^-2jw) / (1 + a1 e^-jw + a2 e^-2jw)
    const re = (c: number[]) => c[0]! + c[1]! * Math.cos(w) + c[2]! * Math.cos(2 * w);
    const im = (c: number[]) => -(c[1]! * Math.sin(w) + c[2]! * Math.sin(2 * w));
    const num = Math.hypot(re(b), im(b));
    const den = Math.hypot(re(a), im(a));
    db += 20 * Math.log10(num / den);
  }
  return db;
}

/** The inspector's EQ presets (docs/design/audio-editing.md#eq). */
export const EQ_PRESETS: { id: string; label: string; bands: EqBand[] }[] = [
  {
    id: 'voice_clarity',
    label: 'Voice clarity',
    bands: [
      { type: 'highpass', freq: 80 },
      { type: 'peaking', freq: 250, gainDb: -3 },
      { type: 'peaking', freq: 3000, gainDb: 3 },
      { type: 'highshelf', freq: 10_000, gainDb: 2 },
    ],
  },
  { id: 'reduce_rumble', label: 'Reduce rumble', bands: [{ type: 'highpass', freq: 100 }] },
  {
    id: 'warm',
    label: 'Warm',
    bands: [
      { type: 'lowshelf', freq: 200, gainDb: 3 },
      { type: 'highshelf', freq: 8000, gainDb: -2 },
    ],
  },
  {
    id: 'bright',
    label: 'Bright',
    bands: [
      { type: 'peaking', freq: 300, gainDb: -2 },
      { type: 'highshelf', freq: 6000, gainDb: 4 },
    ],
  },
  {
    id: 'telephone',
    label: 'Telephone',
    bands: [
      { type: 'highpass', freq: 300 },
      { type: 'lowpass', freq: 3400 },
      { type: 'peaking', freq: 1500, gainDb: 4 },
    ],
  },
  {
    id: 'through_a_wall',
    label: 'Through a wall',
    bands: [
      { type: 'lowpass', freq: 800 },
      { type: 'lowshelf', freq: 150, gainDb: 2 },
    ],
  },
];

/** The preset an EQ is, if it is one. */
export function eqPresetOf(bands: readonly EqBand[] | undefined): string | null {
  if (!bands?.length) return null;
  const key = JSON.stringify(bands);
  return EQ_PRESETS.find((p) => JSON.stringify(p.bands) === key)?.id ?? null;
}

/** A number for an ffmpeg option or expression: fixed notation (no exponent), at most 12 decimals. */
export function fixed(v: number, decimals = 12): string {
  const s = v
    .toFixed(decimals)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

/** The EQ as ffmpeg `biquad` filters at the soundtrack's rate (empty without bands). */
export function eqFilters(bands: readonly EqBand[] | null | undefined, sampleRate = 48_000): string[] {
  return (bands ?? []).map((band) => {
    const { b, a } = biquadCoefficients(band, sampleRate);
    return `biquad=b0=${fixed(b[0])}:b1=${fixed(b[1])}:b2=${fixed(b[2])}:a0=1:a1=${fixed(a[1])}:a2=${fixed(a[2])}`;
  });
}

// ------------------------------------------------------------------------------------------- channels and pan

/** `[[a, b], [c, d]]`: `L' = a·L + b·R`, `R' = c·L + d·R`. */
export type ChannelMatrix = [[number, number], [number, number]];

const IDENTITY: ChannelMatrix = [
  [1, 0],
  [0, 1],
];

const multiply = (p: ChannelMatrix, q: ChannelMatrix): ChannelMatrix => [
  [p[0][0] * q[0][0] + p[0][1] * q[1][0], p[0][0] * q[0][1] + p[0][1] * q[1][1]],
  [p[1][0] * q[0][0] + p[1][1] * q[1][0], p[1][0] * q[0][1] + p[1][1] * q[1][1]],
];

/**
 * The pan: an equal-power balance, `θ = (p + 1)·π/4`, `L' = √2·cos θ·L`, `R' = √2·sin θ·R`. The centre leaves the
 * sound as it is, and the power stays the same at every position whether the sides are alike (a voice) or not (a
 * stereo bed), so a pan never changes an item's loudness.
 */
export function panMatrix(pan: number): ChannelMatrix {
  const theta = ((Math.min(1, Math.max(-1, pan)) + 1) * Math.PI) / 4;
  const tidy = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(v - 1) < 1e-12 ? 1 : v);
  return [
    [tidy(Math.SQRT2 * Math.cos(theta)), 0],
    [0, tidy(Math.SQRT2 * Math.sin(theta))],
  ];
}

const CHANNELS: Record<NonNullable<ItemAudio['channels']>, ChannelMatrix> = {
  stereo: IDENTITY,
  mono: [
    [0.5, 0.5],
    [0.5, 0.5],
  ],
  left: [
    [1, 0],
    [1, 0],
  ],
  right: [
    [0, 1],
    [0, 1],
  ],
  swap: [
    [0, 1],
    [1, 0],
  ],
};

/** The item's channels then its pan, or null when they leave the sound as it is. */
export function channelMatrix(audio: ItemAudio | undefined): ChannelMatrix | null {
  const m = multiply(panMatrix(audio?.pan ?? 0), CHANNELS[audio?.channels ?? 'stereo']);
  const identity = m[0][0] === 1 && m[0][1] === 0 && m[1][0] === 0 && m[1][1] === 1;
  return identity ? null : m;
}

/** The matrix as an ffmpeg `pan` filter. */
export function panFilter(m: ChannelMatrix): string {
  const side = (row: [number, number]) =>
    row
      .map((g, k) => (g === 0 ? null : `${fixed(g, 9)}*c${k}`))
      .filter(Boolean)
      .join('+') || '0*c0';
  return `pan=stereo|c0=${side(m[0])}|c1=${side(m[1])}`;
}

/** What ffmpeg's resampler gives each side of a mono source spread over two (−3 dB). */
export const MONO_UPMIX_GAIN = Math.SQRT1_2;

// ---------------------------------------------------------------------------------------------- the envelope

/** The envelope's gain at a source second: linear between points, held before the first and after the last. */
export function envelopeGainAt(points: readonly EnvelopePoint[] | undefined, at: number): number {
  if (!points?.length) return 1;
  const first = points[0]!;
  if (at <= first.at) return first.gain;
  for (let k = 1; k < points.length; k++) {
    const p = points[k]!;
    if (at < p.at) {
      const q = points[k - 1]!;
      return q.gain + ((p.gain - q.gain) * (at - q.at)) / (p.at - q.at);
    }
  }
  return points[points.length - 1]!.gain;
}

/** A point of an envelope placed on the timeline. */
export interface TimedGain {
  t: number;
  gain: number;
}

/**
 * An envelope over a sound placed at `start…end` from source second `in` at `speed`, in timeline seconds: the gains at
 * both ends and the points between. A constant envelope (every gain the same) is returned as `{constant}`.
 */
export function placeEnvelope(
  points: readonly EnvelopePoint[] | undefined,
  seg: { start: number; end: number; in: number; speed: number },
): { points: TimedGain[] } | { constant: number } {
  if (!points?.length) return { constant: 1 };
  const srcEnd = seg.in + (seg.end - seg.start) * seg.speed;
  const placed: TimedGain[] = [{ t: seg.start, gain: envelopeGainAt(points, seg.in) }];
  for (const p of points)
    if (p.at > seg.in && p.at < srcEnd)
      placed.push({ t: seg.start + (p.at - seg.in) / seg.speed, gain: p.gain });
  placed.push({ t: seg.end, gain: envelopeGainAt(points, srcEnd) });
  const g0 = placed[0]!.gain;
  if (placed.every((p) => Math.abs(p.gain - g0) < 1e-9)) return { constant: g0 };
  return { points: placed };
}

/** The gain of placed points at a timeline time (the reference both engines are tested against). */
export function timedGainAt(points: readonly TimedGain[], t: number): number {
  const first = points[0]!;
  if (t <= first.t) return first.gain;
  for (let k = 1; k < points.length; k++) {
    const p = points[k]!;
    if (t < p.t) {
      const q = points[k - 1]!;
      return p.t - q.t < 1e-9 ? p.gain : q.gain + ((p.gain - q.gain) * (t - q.t)) / (p.t - q.t);
    }
  }
  return points[points.length - 1]!.gain;
}

/** `t - x` with a readable sign. */
const tMinus = (x: number) => (x >= 0 ? `t-${fixed(x, 6)}` : `t+${fixed(-x, 6)}`);

/**
 * Placed points as an ffmpeg expression of `t` (timeline seconds), for `volume=…:eval=frame`:
 * `g0 + Σ (g_k − g_{k−1})·clip((t − t_{k−1})/(t_k − t_{k−1}), 0, 1)`, a step where two points share a time.
 */
export function envelopeExpression(points: readonly TimedGain[]): string {
  let expr = fixed(points[0]!.gain, 6);
  for (let k = 1; k < points.length; k++) {
    const p = points[k]!;
    const q = points[k - 1]!;
    const dg = p.gain - q.gain;
    if (Math.abs(dg) < 1e-9) continue;
    const sign = dg >= 0 ? '+' : '-';
    const term =
      p.t - q.t < 1e-6 ? `gte(t,${fixed(p.t, 6)})` : `clip((${tMinus(q.t)})/${fixed(p.t - q.t, 6)},0,1)`;
    expr += `${sign}${fixed(Math.abs(dg), 6)}*${term}`;
  }
  return expr;
}

// -------------------------------------------------------------------------------------------- fade curves

/** A fade-in's gain at `x` (0 → 1 through the fade); a fade-out is the same curve backwards. */
export function fadeCurveGain(curve: FadeCurve, x: number): number {
  const v = Math.min(1, Math.max(0, x));
  return curve === 'equal_power' ? Math.sin((v * Math.PI) / 2) : v;
}

/** ffmpeg `afade`'s name for a curve (`tri`, its default, is linear). */
export const AFADE_CURVE: Record<FadeCurve, string> = { linear: 'tri', equal_power: 'qsin' };

/** Ramps an equal-power fade is drawn with in the preview (linear in between: within 4·10⁻⁴ of the curve). */
export const CURVE_STEPS = 32;

// ---------------------------------------------------------------------------------------- the isolated voice

/** Whether an item's isolated voice covers the part of the source it plays. */
export function isolatedCovers(item: Pick<VideoItem | AudioItem, 'in' | 'out' | 'audio'>): boolean {
  const iso = item.audio?.isolated;
  if (!iso) return false;
  const d = iso.media.durationSec;
  return item.in >= iso.offset - 0.01 && (d === undefined || item.out <= iso.offset + d + 0.01);
}

/** The file an item's sound plays and its range there: the isolated voice when it covers the item, else the source. */
export function soundOf(item: Pick<VideoItem | AudioItem, 'in' | 'out' | 'audio' | 'source'>): {
  media: MediaRef;
  in: number;
  out: number;
  /** Seconds to subtract from a source time to read it in `media`. */
  shift: number;
  isolated: boolean;
} {
  const iso = item.audio?.isolated;
  if (iso && isolatedCovers(item)) {
    const d = iso.media.durationSec;
    const from = Math.max(0, item.in - iso.offset);
    const to = item.out - iso.offset;
    return {
      media: iso.media,
      in: from,
      out: Math.max(from + 1e-3, d === undefined ? to : Math.min(to, d)),
      shift: iso.offset,
      isolated: true,
    };
  }
  return { media: item.source.media, in: item.in, out: item.out, shift: 0, isolated: false };
}

/** A source a minute long or shorter (a take) is isolated whole; a longer one over the item's range and a margin. */
export const ISOLATE_WHOLE_MAX_SEC = 60;
export const ISOLATE_MARGIN_SEC = 2;
/** The longest range one isolation sends. */
export const ISOLATE_MAX_SEC = 1800;

/** The source range an isolation sends for an item (docs/design/audio-editing.md#voice-isolation). */
export function isolationRange(item: Pick<VideoItem | AudioItem, 'in' | 'out' | 'source'>): {
  from: number;
  to: number;
} {
  const d = item.source.media.durationSec;
  if (d !== undefined && d <= ISOLATE_WHOLE_MAX_SEC) return { from: 0, to: d };
  const from = Math.max(0, item.in - ISOLATE_MARGIN_SEC);
  const to = d !== undefined ? Math.min(d, item.out + ISOLATE_MARGIN_SEC) : item.out + ISOLATE_MARGIN_SEC;
  return { from, to };
}

/**
 * The lag (seconds) at which `b` best matches `a`, both mono at `rate`: positive when `b` is late. Searched over ±`maxLag`
 * on the first `windowSec`; null when the best normalized correlation is under `minCorr` (no reliable match).
 */
export function bestLag(
  a: Float32Array,
  b: Float32Array,
  rate: number,
  opts: { maxLag?: number; windowSec?: number; minCorr?: number } = {},
): { lag: number; corr: number } | null {
  const maxLag = Math.round((opts.maxLag ?? 0.15) * rate);
  const n = Math.min(a.length, Math.round((opts.windowSec ?? 10) * rate));
  let best = { k: 0, corr: -1 };
  for (let k = -maxLag; k <= maxLag; k++) {
    let dot = 0;
    let ea = 0;
    let eb = 0;
    for (let i = Math.max(0, -k); i < n && i + k < b.length; i++) {
      const x = a[i]!;
      const y = b[i + k]!;
      dot += x * y;
      ea += x * x;
      eb += y * y;
    }
    const corr = ea > 0 && eb > 0 ? dot / Math.sqrt(ea * eb) : 0;
    if (corr > best.corr) best = { k, corr };
  }
  return best.corr >= (opts.minCorr ?? 0.3) ? { lag: best.k / rate, corr: best.corr } : null;
}
