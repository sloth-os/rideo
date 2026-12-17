import { clamp } from '../util/hash';

/**
 * The synthesis engine's building blocks (docs/design/sound-design.md#the-engine): plain arithmetic, no Web Audio,
 * so the same samples come out live, offline in the tab and on the server.
 */

export const TWO_PI = Math.PI * 2;

/** A seeded PRNG (mulberry32): every random draw of a design follows its seed. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 0x9e3779b9;
  }
  /** Uniform in [0, 1). */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** Uniform in [-1, 1). */
  bipolar(): number {
    return this.next() * 2 - 1;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  /** Frames until the next event of a Poisson process at `rate` events a second. */
  wait(rate: number, sr: number): number {
    if (!(rate > 0)) return Number.POSITIVE_INFINITY;
    return Math.max(1, Math.round((-Math.log(1 - this.next()) / rate) * sr));
  }
}

/** A seed for a part of a design: the design's seed and a name (a layer's id, a channel). */
export function seedOf(seed: number, name: string): number {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export const dbToLin = (db: number) => 10 ** (db / 20);
export const midiToHz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

/** PolyBLEP: the correction of a naive edge at phase `t` (0–1) for a phase step `dt`. */
export function polyblep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

export type Waveform = 'sine' | 'square' | 'saw' | 'triangle';

/** One sample of a waveform at phase `t` (0–1) moving `dt` a sample, band-limited at its edges. */
export function waveSample(w: Waveform, t: number, dt: number): number {
  switch (w) {
    case 'sine':
      return Math.sin(TWO_PI * t);
    case 'saw':
      return 2 * t - 1 - polyblep(t, dt);
    case 'square': {
      let v = t < 0.5 ? 1 : -1;
      v += polyblep(t, dt);
      v -= polyblep((t + 0.5) % 1, dt);
      return v;
    }
    case 'triangle':
      return 1 - 4 * Math.abs(t - 0.5);
  }
}

/** A state-variable filter (Simper's trapezoidal SVF): stable however fast its cutoff moves. */
export class Svf {
  private ic1 = 0;
  private ic2 = 0;
  private g = 0;
  private k = 1;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private lastFc = -1;
  private lastQ = -1;
  constructor(
    private readonly sr: number,
    public type: 'lowpass' | 'highpass' | 'bandpass' = 'lowpass',
  ) {}
  set(fc: number, q: number): void {
    if (fc === this.lastFc && q === this.lastQ) return;
    this.lastFc = fc;
    this.lastQ = q;
    const f = clamp(fc, 10, this.sr * 0.49);
    this.g = Math.tan((Math.PI * f) / this.sr);
    this.k = 1 / Math.max(0.05, q);
    this.a1 = 1 / (1 + this.g * (this.g + this.k));
    this.a2 = this.g * this.a1;
    this.a3 = this.g * this.a2;
  }
  process(v0: number): number {
    const v3 = v0 - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    if (this.type === 'lowpass') return v2;
    if (this.type === 'bandpass') return v1;
    return v0 - this.k * v1 - v2;
  }
}

/** A one-pole low-pass (and its high-pass complement) at a cutoff. */
export class OnePole {
  private z = 0;
  private a = 0;
  constructor(sr: number, fc: number) {
    this.a = Math.exp((-TWO_PI * fc) / sr);
  }
  low(x: number): number {
    this.z = x * (1 - this.a) + this.z * this.a;
    return this.z;
  }
  high(x: number): number {
    return x - this.low(x);
  }
}

export type NoiseColor = 'white' | 'pink' | 'brown';

/** Coloured noise from a PRNG: pink by Paul Kellet's filter, brown by a leaky integrator. */
export class Noise {
  private b = [0, 0, 0, 0, 0, 0, 0];
  private brown = 0;
  constructor(
    private readonly rng: Rng,
    public color: NoiseColor = 'white',
  ) {}
  next(): number {
    const w = this.rng.bipolar();
    if (this.color === 'white') return w;
    if (this.color === 'brown') {
      this.brown = (this.brown + 0.02 * w) / 1.02;
      return this.brown * 3.5;
    }
    const b = this.b;
    b[0] = 0.99886 * b[0]! + w * 0.0555179;
    b[1] = 0.99332 * b[1]! + w * 0.0750759;
    b[2] = 0.969 * b[2]! + w * 0.153852;
    b[3] = 0.8665 * b[3]! + w * 0.3104856;
    b[4] = 0.55 * b[4]! + w * 0.5329522;
    b[5] = -0.7616 * b[5]! - w * 0.016898;
    const pink = b[0]! + b[1]! + b[2]! + b[3]! + b[4]! + b[5]! + b[6]! + w * 0.5362;
    b[6] = w * 0.115926;
    return pink * 0.11;
  }
}

/** A gate's ADSR level `t` seconds into a note whose gate lasts `gate` seconds (linear segments). */
export function adsr(
  t: number,
  gate: number,
  e: { attack: number; decay: number; sustain: number; release: number },
): number {
  const held = (x: number) => {
    if (x < e.attack) return e.attack > 0 ? x / e.attack : 1;
    const d = x - e.attack;
    if (d < e.decay) return 1 - (1 - e.sustain) * (e.decay > 0 ? d / e.decay : 1);
    return e.sustain;
  };
  if (t < 0) return 0;
  if (t <= gate) return held(t);
  if (e.release <= 0) return 0;
  const r = t - gate;
  return r >= e.release ? 0 : held(gate) * (1 - r / e.release);
}

/** A plucked string (Karplus–Strong): a burst of noise through a delay of the period, averaged and damped. */
export class Pluck {
  private readonly buf: Float32Array;
  private idx = 0;
  private readonly len: number;
  private readonly frac: number;
  private readonly rho: number;
  constructor(sr: number, freq: number, damping: number, brightness: number, rng: Rng) {
    const period = Math.max(2, sr / Math.max(20, freq) - 0.5);
    this.len = Math.floor(period);
    this.frac = period - this.len;
    this.buf = new Float32Array(this.len + 2);
    // The burst, darker when the brightness is low
    const lp = new OnePole(sr, 200 + 12000 * brightness);
    for (let i = 0; i < this.buf.length; i++) this.buf[i] = lp.low(rng.bipolar());
    this.rho = 0.9995 - 0.03 * damping;
  }
  next(): number {
    const n = this.buf.length;
    const a = this.buf[this.idx]!;
    const b = this.buf[(this.idx + 1) % n]!;
    const out = a + (b - a) * this.frac;
    this.buf[this.idx] = this.rho * 0.5 * (a + b);
    this.idx = (this.idx + 1) % this.len;
    return out;
  }
}

/** Decaying sinusoids (modal synthesis): one per mode, started together. */
export class Modes {
  private readonly phase: Float64Array;
  private readonly step: Float64Array;
  private readonly amp: Float64Array;
  private readonly decay: Float64Array;
  constructor(sr: number, modes: { freq: number; decaySec: number; gain: number }[], rng: Rng) {
    const kept = modes.filter((m) => m.freq < sr * 0.45);
    this.phase = new Float64Array(kept.map(() => rng.next()));
    this.step = new Float64Array(kept.map((m) => m.freq / sr));
    this.amp = new Float64Array(kept.map((m) => m.gain));
    this.decay = new Float64Array(kept.map((m) => Math.exp(-1 / (Math.max(0.001, m.decaySec) * sr))));
  }
  next(): number {
    let s = 0;
    for (let i = 0; i < this.phase.length; i++) {
      s += this.amp[i]! * Math.sin(TWO_PI * this.phase[i]!);
      this.phase[i] = (this.phase[i]! + this.step[i]!) % 1;
      this.amp[i]! *= this.decay[i]!;
    }
    return s;
  }
  get silent(): boolean {
    for (let i = 0; i < this.amp.length; i++) if (this.amp[i]! > 1e-4) return false;
    return true;
  }
}

/** A slow random curve in [-1, 1]: a value every `every` seconds, eased between them. */
export class Drift {
  private a: number;
  private b: number;
  private pos = 0;
  private readonly step: number;
  constructor(
    private readonly rng: Rng,
    sr: number,
    every: number,
  ) {
    this.a = rng.bipolar();
    this.b = rng.bipolar();
    this.step = 1 / Math.max(1, every * sr);
  }
  next(): number {
    this.pos += this.step;
    if (this.pos >= 1) {
      this.pos -= 1;
      this.a = this.b;
      this.b = this.rng.bipolar();
    }
    const e = (1 - Math.cos(Math.PI * this.pos)) / 2;
    return this.a + (this.b - this.a) * e;
  }
}

/** The equal-power balance of audio editing: the gains of left and right at a pan (−1…1). */
export function panGains(pan: number): [number, number] {
  const theta = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  return [Math.SQRT2 * Math.cos(theta), Math.SQRT2 * Math.sin(theta)];
}

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES = [556, 441, 341, 225];
const STEREO_SPREAD = 23;

/** A Freeverb-style reverb: 8 low-passed combs and 4 all-passes a side. */
export class Reverb {
  private readonly combs: { buf: Float32Array; idx: number; store: number }[][];
  private readonly alls: { buf: Float32Array; idx: number }[][];
  private feedback = 0.84;
  private damp = 0.2;
  constructor(sr: number) {
    const scale = sr / 44100;
    this.combs = [0, 1].map((side) =>
      COMBS.map((d) => ({
        buf: new Float32Array(Math.round((d + side * STEREO_SPREAD) * scale)),
        idx: 0,
        store: 0,
      })),
    );
    this.alls = [0, 1].map((side) =>
      ALLPASSES.map((d) => ({
        buf: new Float32Array(Math.round((d + side * STEREO_SPREAD) * scale)),
        idx: 0,
      })),
    );
  }
  set(size: number, damping: number): void {
    this.feedback = 0.7 + 0.28 * clamp(size, 0, 1);
    this.damp = 0.4 * clamp(damping, 0, 1);
  }
  /** The wet signal of one side for an input sample. */
  process(side: 0 | 1, input: number): number {
    const x = input * 0.015;
    let out = 0;
    for (const c of this.combs[side]!) {
      const y = c.buf[c.idx]!;
      c.store = y * (1 - this.damp) + c.store * this.damp;
      c.buf[c.idx] = x + c.store * this.feedback;
      c.idx = (c.idx + 1) % c.buf.length;
      out += y;
    }
    for (const a of this.alls[side]!) {
      const b = a.buf[a.idx]!;
      a.buf[a.idx] = out + b * 0.5;
      out = b - out;
      a.idx = (a.idx + 1) % a.buf.length;
    }
    return out * 3;
  }
}

/** A peak limiter with an instant attack: nothing leaves above the threshold; it recovers over `releaseSec`. */
export class Limiter {
  private g = 1;
  private readonly rel: number;
  constructor(
    sr: number,
    private readonly threshold = 10 ** (-1 / 20),
    releaseSec = 0.08,
  ) {
    this.rel = 1 - Math.exp(-1 / (releaseSec * sr));
  }
  gain(peak: number): number {
    const target = peak > this.threshold ? this.threshold / peak : 1;
    this.g = target < this.g ? target : this.g + (target - this.g) * this.rel;
    return this.g;
  }
}
