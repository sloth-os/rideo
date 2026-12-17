import { clamp } from '../util/hash';
import {
  adsr,
  Drift,
  Modes,
  midiToHz,
  Noise,
  type NoiseColor,
  OnePole,
  Pluck,
  panGains,
  type Rng,
  Svf,
  TWO_PI,
  type Waveform,
  waveSample,
} from './dsp';

/**
 * The sources of a layer (docs/design/sound-design.md#the-engine): traditional generators (oscillators, FM, additive,
 * noise, a plucked string), a sample player, and the procedural models. Each keeps its state and adds frames of the
 * layer into a stereo buffer.
 */

export interface Envelope {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

/** A note of a tonal layer, in layer frames; `pitch` null plays the source's frequency. */
export interface NoteFrames {
  start: number;
  end: number;
  pitch: number | null;
  velocity: number;
}

/** PCM of a project audio file, for `sample` layers. */
export interface SamplePcm {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export interface SourceContext {
  sr: number;
  rng: Rng;
  /** The layer's length in frames. */
  frames: number;
  /** A numeric parameter at a layer frame (its curve read block by block; a constant when fixed). */
  value(key: string, j: number): number;
  text(key: string): string;
  /** The pitch glide's ratio at a layer frame. */
  pitchRatio(j: number): number;
  /** Notes of a tonal layer, sorted by start. */
  notes: NoteFrames[];
  /** Triggers of an event layer, in layer frames, sorted. */
  triggers: { frame: number; velocity: number }[];
  /** The layer is being performed: its events come only from triggers (no pace, no hit of its own). */
  performed: boolean;
  amp: Envelope;
  /** The PCM of a `sample` layer's file, when the caller has it. */
  sample: SamplePcm | null;
  sampleRange: { in: number; out: number };
}

export interface SynthSource {
  /** Adds layer frames [j0, j1) into L and R from index `off`. */
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void;
  /** An event at layer frame `j` (a performed trigger). */
  fire?(j: number, velocity: number): void;
  /** Tonal sources shape their own notes; the layer applies the envelope to the others. */
  readonly shapesItself?: boolean;
  /** Frames at which the filter envelope restarts (notes, hits). */
  restarts?: number[];
}

// ------------------------------------------------------------------------------------------ tonal sources

interface ToneVoice {
  note: NoteFrames;
  next(j: number, freq: number): number;
}

/** A tonal source: a voice per note, each with its own envelope; the frequency from the note or the source. */
abstract class Tonal implements SynthSource {
  readonly shapesItself = true;
  readonly restarts: number[];
  private readonly voices: ToneVoice[] = [];
  private nextNote = 0;
  private readonly releaseFrames: number;
  constructor(protected readonly c: SourceContext) {
    this.restarts = c.notes.map((n) => n.start);
    this.releaseFrames = Math.round(c.amp.release * c.sr);
  }
  protected abstract voice(note: NoteFrames): ToneVoice;
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void {
    const { c } = this;
    for (let j = j0; j < j1; j++) {
      while (this.nextNote < c.notes.length && c.notes[this.nextNote]!.start <= j) {
        this.voices.push(this.voice(c.notes[this.nextNote]!));
        this.nextNote++;
      }
      let s = 0;
      const ratio = c.pitchRatio(j);
      const base = c.value('frequency', j);
      for (let v = this.voices.length - 1; v >= 0; v--) {
        const voice = this.voices[v]!;
        const n = voice.note;
        const t = (j - n.start) / c.sr;
        const gate = (n.end - n.start) / c.sr;
        if (j >= n.end + this.releaseFrames) {
          this.voices.splice(v, 1);
          continue;
        }
        const f = (n.pitch === null ? base : midiToHz(n.pitch)) * ratio;
        s += voice.next(j, f) * adsr(t, gate, c.amp) * n.velocity;
      }
      L[off + j - j0]! += s;
      R[off + j - j0]! += s;
    }
  }
}

export class OscillatorSource extends Tonal {
  protected voice(note: NoteFrames): ToneVoice {
    const { c } = this;
    const voices = Math.max(1, Math.round(c.value('unison', 0)));
    const spread = c.value('spread', 0);
    const detune = c.value('detune', 0);
    const wave = c.text('waveform') as Waveform;
    const phases = Array.from({ length: voices }, () => c.rng.next());
    const cents = Array.from(
      { length: voices },
      (_, k) => detune + (voices > 1 ? spread * ((2 * k) / (voices - 1) - 1) : 0),
    );
    const ratios = cents.map((x) => 2 ** (x / 1200));
    const norm = 1 / Math.sqrt(voices);
    return {
      note,
      next: (_j, f) => {
        let s = 0;
        for (let k = 0; k < voices; k++) {
          const dt = (f * ratios[k]!) / c.sr;
          s += waveSample(wave, phases[k]!, dt);
          phases[k] = (phases[k]! + dt) % 1;
        }
        return s * norm * 0.5;
      },
    };
  }
}

export class FmSource extends Tonal {
  protected voice(note: NoteFrames): ToneVoice {
    const { c } = this;
    let pc = 0;
    let pm = 0;
    const ratio = c.value('ratio', 0);
    const decay = c.value('indexDecay', 0);
    return {
      note,
      next: (j, f) => {
        const t = (j - note.start) / c.sr;
        const index = c.value('index', j) * (decay > 0 ? Math.exp(-t / decay) : 1);
        const s = Math.sin(TWO_PI * pc + index * Math.sin(TWO_PI * pm));
        pc = (pc + f / c.sr) % 1;
        pm = (pm + (f * ratio) / c.sr) % 1;
        return s * 0.5;
      },
    };
  }
}

export class AdditiveSource extends Tonal {
  protected voice(note: NoteFrames): ToneVoice {
    const { c } = this;
    const count = Math.round(c.value('partials', 0));
    const tilt = c.value('tilt', 0);
    const odd = c.value('odd', 0);
    const inh = c.value('inharmonicity', 0);
    const ks = Array.from({ length: count }, (_, i) => i + 1);
    const gains = ks.map((k) => 10 ** ((tilt * Math.log2(k)) / 20) * (k % 2 === 0 ? 1 - odd : 1));
    const mults = ks.map((k) => k * (1 + inh * k * k));
    const norm =
      0.5 /
      Math.max(
        1e-6,
        gains.reduce((a, b) => a + b, 0),
      );
    const phases = ks.map(() => c.rng.next());
    return {
      note,
      next: (_j, f) => {
        let s = 0;
        for (let i = 0; i < count; i++) {
          const fk = f * mults[i]!;
          if (fk >= c.sr * 0.45) continue;
          s += gains[i]! * Math.sin(TWO_PI * phases[i]!);
          phases[i] = (phases[i]! + fk / c.sr) % 1;
        }
        return s * norm;
      },
    };
  }
}

export class PluckSource extends Tonal {
  protected voice(note: NoteFrames): ToneVoice {
    const { c } = this;
    const f0 =
      (note.pitch === null ? c.value('frequency', note.start) : midiToHz(note.pitch)) *
      c.pitchRatio(note.start);
    const string = new Pluck(c.sr, f0, c.value('damping', 0), c.value('brightness', 0), c.rng);
    return { note, next: () => string.next() * 0.8 };
  }
}

// ------------------------------------------------------------------------------------------ noise and samples

export class NoiseSource implements SynthSource {
  private readonly l: Noise;
  private readonly r: Noise;
  constructor(c: SourceContext) {
    const color = c.text('color') as NoiseColor;
    this.l = new Noise(c.rng, color);
    this.r = new Noise(c.rng, color);
  }
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void {
    for (let j = j0; j < j1; j++) {
      L[off + j - j0]! += this.l.next() * 0.35;
      R[off + j - j0]! += this.r.next() * 0.35;
    }
  }
}

export class SampleSource implements SynthSource {
  private pos: number;
  constructor(private readonly c: SourceContext) {
    this.pos = c.sample ? c.sampleRange.in * c.sample.sampleRate : 0;
  }
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void {
    const s = this.c.sample;
    if (!s) return;
    const end = Math.min(s.left.length - 1, this.c.sampleRange.out * s.sampleRate);
    for (let j = j0; j < j1; j++) {
      if (this.pos >= end) return;
      const i = Math.floor(this.pos);
      const f = this.pos - i;
      L[off + j - j0]! += s.left[i]! + (s.left[i + 1]! - s.left[i]!) * f;
      R[off + j - j0]! += s.right[i]! + (s.right[i + 1]! - s.right[i]!) * f;
      this.pos += (this.c.value('rate', j) * this.c.pitchRatio(j) * s.sampleRate) / this.c.sr;
    }
  }
}

// ------------------------------------------------------------------------------------------ event voices

interface EventVoice {
  /** One stereo sample; false when it has finished. */
  next(out: [number, number]): boolean;
}

/** A short decaying sine whose pitch rises: a rain drop on a hard surface, a bubble. */
function chirp(sr: number, f0: number, rise: number, tau: number, amp: number, pan: number): EventVoice {
  let ph = 0;
  let a = amp;
  let t = 0;
  const k = Math.exp(-1 / (tau * sr));
  const [gl, gr] = panGains(pan);
  return {
    next(out) {
      const f = f0 * (1 + rise * t);
      const s = Math.sin(TWO_PI * ph) * a;
      ph = (ph + f / sr) % 1;
      t += 1 / sr;
      a *= k;
      out[0] += s * gl;
      out[1] += s * gr;
      return a > 1e-4;
    },
  };
}

/** A burst of high-passed noise with a fast decay: a crackle, a click, a tick. */
function tick(sr: number, rng: Rng, tau: number, amp: number, pan: number, highHz: number): EventVoice {
  let a = amp;
  const k = Math.exp(-1 / (tau * sr));
  const hp = new OnePole(sr, highHz);
  const [gl, gr] = panGains(pan);
  return {
    next(out) {
      const s = hp.high(rng.bipolar()) * a;
      a *= k;
      out[0] += s * gl;
      out[1] += s * gr;
      return a > 1e-4;
    },
  };
}

/** Modes struck at once, with a noise burst as long as the strike is soft: a hit, a heel on wood. */
function strike(
  sr: number,
  rng: Rng,
  modes: { freq: number; decaySec: number; gain: number }[],
  burstSec: number,
  amp: number,
  pan: number,
  burstHighHz = 800,
): EventVoice {
  const m = new Modes(sr, modes, rng);
  const [gl, gr] = panGains(pan);
  const hp = new OnePole(sr, burstHighHz);
  let burst = Math.max(1, Math.round(burstSec * sr));
  const burstLen = burst;
  return {
    next(out) {
      let s = m.next() * 0.35;
      if (burst > 0) {
        s += hp.high(rng.bipolar()) * (burst / burstLen) * 0.6;
        burst--;
      }
      s *= amp;
      out[0] += s * gl;
      out[1] += s * gr;
      return burst > 0 || !m.silent;
    },
  };
}

/** Many tiny ticks over a window: gravel and snow under a foot. */
function grains(
  sr: number,
  rng: Rng,
  count: number,
  windowSec: number,
  amp: number,
  pan: number,
  bandHz: [number, number],
): EventVoice {
  const starts = Array.from({ length: count }, () => Math.round(rng.next() ** 1.6 * windowSec * sr)).sort(
    (a, b) => a - b,
  );
  const live: EventVoice[] = [];
  let t = 0;
  let next = 0;
  const tmp: [number, number] = [0, 0];
  return {
    next(out) {
      while (next < starts.length && starts[next]! <= t) {
        live.push(
          tick(sr, rng, rng.range(0.0006, 0.002), amp * rng.range(0.3, 1), pan, rng.range(...bandHz)),
        );
        next++;
      }
      tmp[0] = 0;
      tmp[1] = 0;
      for (let i = live.length - 1; i >= 0; i--) if (!live[i]!.next(tmp)) live.splice(i, 1);
      out[0] += tmp[0];
      out[1] += tmp[1];
      t++;
      return next < starts.length || live.length > 0;
    },
  };
}

/** A soft noise swell: grass brushed by a foot. */
function rustle(sr: number, rng: Rng, durSec: number, amp: number, pan: number): EventVoice {
  const len = Math.max(1, Math.round(durSec * sr));
  const hp = new OnePole(sr, 1800);
  const [gl, gr] = panGains(pan);
  let t = 0;
  return {
    next(out) {
      const env = Math.sin((Math.PI * t) / len) ** 2;
      const s = hp.high(rng.bipolar()) * env * amp * 0.5;
      out[0] += s * gl;
      out[1] += s * gr;
      return ++t < len;
    },
  };
}

/** A layer whose sound is events: it fires the design's triggers (and performed ones) and keeps their voices. */
abstract class Events implements SynthSource {
  readonly restarts: number[];
  protected readonly voices: EventVoice[] = [];
  private readonly queue: { frame: number; velocity: number }[];
  private q = 0;
  private readonly out: [number, number] = [0, 0];
  constructor(protected readonly c: SourceContext) {
    this.queue = [...c.triggers];
    this.restarts = this.queue.map((t) => t.frame);
  }
  protected abstract spawn(j: number, velocity: number): void;
  /** Events the source makes by itself (rain drops, a pace of steps) at frame j. */
  protected tick?(j: number): void;
  fire(j: number, velocity: number): void {
    this.queue.splice(this.q, 0, { frame: j, velocity });
    this.queue.sort((a, b) => a.frame - b.frame);
    this.restarts.push(j);
  }
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void {
    for (let j = j0; j < j1; j++) {
      while (this.q < this.queue.length && this.queue[this.q]!.frame <= j) {
        this.spawn(j, this.queue[this.q]!.velocity);
        this.q++;
      }
      this.tick?.(j);
      this.out[0] = 0;
      this.out[1] = 0;
      for (let i = this.voices.length - 1; i >= 0; i--)
        if (!this.voices[i]!.next(this.out)) this.voices.splice(i, 1);
      this.bed?.(j, this.out);
      L[off + j - j0]! += this.out[0];
      R[off + j - j0]! += this.out[1];
    }
  }
  /** A continuous part under the events (rain's hiss, a stream). */
  protected bed?(j: number, out: [number, number]): void;
}

// ------------------------------------------------------------------------------------------ procedural models

export class WindSource implements SynthSource {
  private readonly nl: Noise;
  private readonly nr: Noise;
  private readonly body: Svf[];
  private readonly whistle: Svf[];
  private readonly rumble: OnePole[];
  private readonly gust: Drift;
  constructor(private readonly c: SourceContext) {
    this.nl = new Noise(c.rng, 'pink');
    this.nr = new Noise(c.rng, 'pink');
    this.body = [new Svf(c.sr, 'bandpass'), new Svf(c.sr, 'bandpass')];
    this.whistle = [new Svf(c.sr, 'bandpass'), new Svf(c.sr, 'bandpass')];
    this.rumble = [new OnePole(c.sr, 120), new OnePole(c.sr, 120)];
    this.gust = new Drift(c.rng, c.sr, 0.35);
  }
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void {
    const { c } = this;
    const gustiness = c.value('gustiness', 0);
    for (let j = j0; j < j1; j++) {
      const speed = c.value('speed', j);
      const whistle = c.value('whistle', j);
      const g = this.gust.next();
      const level = Math.max(0, speed * (1 + 0.8 * gustiness * g));
      const fc = 180 + 1500 * speed * (1 + 0.5 * gustiness * g);
      const q = 0.6 + 1.6 * speed;
      const fw = 500 + 1900 * speed * (1 + 0.3 * gustiness * g);
      const inputs = [this.nl.next(), this.nr.next()];
      for (let ch = 0; ch < 2; ch++) {
        this.body[ch]!.set(fc, q);
        this.whistle[ch]!.set(fw * (ch ? 1.01 : 1), 28);
        const x = inputs[ch]!;
        const s =
          this.body[ch]!.process(x) * level * 1.6 +
          this.whistle[ch]!.process(x) * whistle * level * 2.5 +
          this.rumble[ch]!.low(x) * level * 0.8;
        (ch ? R : L)[off + j - j0]! += s;
      }
    }
  }
}

export class RainSource extends Events {
  private wait: number;
  private readonly hissL: Svf;
  private readonly hissR: Svf;
  private readonly nl: Noise;
  private readonly nr: Noise;
  constructor(c: SourceContext) {
    super(c);
    this.wait = c.rng.wait(c.value('intensity', 0), c.sr);
    this.hissL = new Svf(c.sr, 'highpass');
    this.hissR = new Svf(c.sr, 'highpass');
    this.hissL.set(900, 0.7);
    this.hissR.set(900, 0.7);
    this.nl = new Noise(c.rng, 'pink');
    this.nr = new Noise(c.rng, 'pink');
  }
  protected spawn(_j: number, velocity: number): void {
    this.drop(velocity);
  }
  private drop(velocity: number): void {
    const { c } = this;
    const size = c.value('dropSize', 0);
    const pan = c.rng.bipolar() * 0.9;
    const amp = c.rng.range(0.2, 0.8) * velocity;
    if (this.voices.length > 96) this.voices.shift();
    if (c.text('surface') === 'hard')
      this.voices.push(
        chirp(c.sr, 1200 + 3200 * (1 - size) * c.rng.next(), 0.8, 0.003 + 0.01 * size, amp, pan),
      );
    else
      this.voices.push(
        tick(c.sr, c.rng, 0.002 + 0.006 * size, amp * 0.8, pan, c.text('surface') === 'leaves' ? 2500 : 700),
      );
  }
  protected override tick(j: number): void {
    if (--this.wait > 0) return;
    this.drop(1);
    this.wait = this.c.rng.wait(this.c.value('intensity', j), this.c.sr);
  }
  protected override bed(j: number, out: [number, number]): void {
    const intensity = this.c.value('intensity', j);
    const level = 0.015 + (0.12 * Math.log10(1 + intensity)) / Math.log10(2001);
    out[0] += this.hissL.process(this.nl.next()) * level;
    out[1] += this.hissR.process(this.nr.next()) * level;
  }
}

export class FireSource extends Events {
  private wait: number;
  private readonly lap: Noise;
  private readonly lapLp: OnePole;
  private readonly lapDrift: Drift;
  private readonly hiss: OnePole;
  private readonly flutter: Drift;
  constructor(c: SourceContext) {
    super(c);
    this.wait = 1;
    this.lap = new Noise(c.rng, 'brown');
    this.lapLp = new OnePole(c.sr, 260);
    this.lapDrift = new Drift(c.rng, c.sr, 0.6);
    this.hiss = new OnePole(c.sr, 3200);
    this.flutter = new Drift(c.rng, c.sr, 0.15);
  }
  protected spawn(_j: number, velocity: number): void {
    this.crackle(velocity);
  }
  private crackle(velocity: number): void {
    const { c } = this;
    if (this.voices.length > 64) this.voices.shift();
    this.voices.push(
      tick(
        c.sr,
        c.rng,
        c.rng.range(0.0012, 0.006),
        c.rng.range(0.25, 1) * velocity,
        c.rng.bipolar() * 0.8,
        c.rng.range(1000, 6000),
      ),
    );
  }
  protected override tick(j: number): void {
    if (--this.wait > 0) return;
    // No intensity, no crackles: look again a little later (the intensity may be a curve that rises)
    const rate = 40 * this.c.value('crackling', 0) * this.c.value('intensity', j);
    if (rate < 0.01) {
      this.wait = Math.round(0.05 * this.c.sr);
      return;
    }
    this.crackle(1);
    this.wait = this.c.rng.wait(rate, this.c.sr);
  }
  protected override bed(j: number, out: [number, number]): void {
    const { c } = this;
    const intensity = c.value('intensity', j);
    const lap =
      this.lapLp.low(this.lap.next()) *
      (0.7 + 0.3 * this.lapDrift.next()) *
      c.value('lapping', 0) *
      intensity *
      1.5;
    const hiss =
      this.hiss.high(c.rng.bipolar()) *
      (0.8 + 0.2 * this.flutter.next()) *
      c.value('hissing', 0) *
      intensity *
      0.12;
    out[0] += lap + hiss;
    out[1] += lap + hiss * 0.9;
  }
}

const SURFACE_MODES: Record<string, { freq: number; decaySec: number; gain: number }[]> = {
  wood: [
    { freq: 120, decaySec: 0.08, gain: 1 },
    { freq: 290, decaySec: 0.05, gain: 0.6 },
    { freq: 510, decaySec: 0.03, gain: 0.35 },
  ],
  concrete: [{ freq: 90, decaySec: 0.03, gain: 0.8 }],
  metal: [
    { freq: 400, decaySec: 0.3, gain: 0.7 },
    { freq: 1080, decaySec: 0.2, gain: 0.5 },
    { freq: 2200, decaySec: 0.12, gain: 0.35 },
  ],
  snow: [{ freq: 70, decaySec: 0.04, gain: 0.4 }],
};

export class FootstepsSource extends Events {
  private paceNext: number;
  private step = 0;
  private readonly paced: boolean;
  constructor(c: SourceContext) {
    super(c);
    this.paced = c.triggers.length === 0 && !c.performed;
    this.paceNext = Math.round(0.05 * c.sr);
  }
  protected spawn(_j: number, velocity: number): void {
    this.footfall(velocity);
  }
  protected override tick(j: number): void {
    if (!this.paced || j < this.paceNext) return;
    this.footfall(1);
    this.paceNext = j + Math.round(this.c.sr / Math.max(0.3, this.c.value('pace', j)));
    this.restarts.push(j);
  }
  private footfall(velocity: number): void {
    const { c } = this;
    const surface = c.text('surface');
    const weight = c.value('weight', 0);
    const soft = c.text('shoe') === 'soft';
    const pan = (this.step++ % 2 ? 1 : -1) * 0.15;
    const amp = (0.5 + 0.5 * weight) * velocity * c.rng.range(0.85, 1.15);
    const heelToToe = Math.round(c.rng.range(0.06, 0.11) * c.sr);
    this.event(surface, amp, pan, soft, weight);
    // The toe follows the heel: a silent voice that fires it when its delay runs out
    let delay = heelToToe;
    this.voices.push({
      next: () => {
        if (delay-- > 0) return true;
        this.event(surface, amp * 0.6, pan, soft, weight);
        return false;
      },
    });
  }
  private event(surface: string, amp: number, pan: number, soft: boolean, weight: number): void {
    const { c } = this;
    const click = soft ? 400 : 1500;
    const scale = 1 - 0.3 * weight;
    switch (surface) {
      case 'gravel':
        this.voices.push(grains(c.sr, c.rng, 30, 0.07, amp * 0.9, pan, [1800, 5000]));
        break;
      case 'snow':
        this.voices.push(grains(c.sr, c.rng, 55, 0.11, amp * 0.7, pan, [900, 3000]));
        this.voices.push(strike(c.sr, c.rng, SURFACE_MODES.snow!, 0.004, amp * 0.6, pan, 300));
        break;
      case 'grass':
        this.voices.push(rustle(c.sr, c.rng, 0.09, amp, pan));
        break;
      default: {
        const modes = (SURFACE_MODES[surface] ?? SURFACE_MODES.concrete!).map((m) => ({
          ...m,
          freq: m.freq * scale,
        }));
        this.voices.push(strike(c.sr, c.rng, modes, soft ? 0.006 : 0.003, amp, pan, click));
      }
    }
  }
}

/** Mode tables of struck materials: frequency ratios, decays and gains (base frequency, Hz). */
export const MATERIALS: Record<string, { base: number; modes: [number, number, number][] }> = {
  wood: {
    base: 180,
    modes: [
      [1, 0.12, 1],
      [2.57, 0.08, 0.6],
      [4.13, 0.05, 0.35],
      [6.3, 0.03, 0.2],
    ],
  },
  metal: {
    base: 320,
    modes: [
      [1, 1.6, 1],
      [2.756, 1.2, 0.7],
      [5.404, 0.9, 0.5],
      [8.933, 0.6, 0.35],
      [13.34, 0.4, 0.25],
    ],
  },
  glass: {
    base: 900,
    modes: [
      [1, 0.9, 1],
      [2.32, 0.6, 0.6],
      [4.25, 0.4, 0.4],
      [6.63, 0.25, 0.3],
    ],
  },
  stone: {
    base: 140,
    modes: [
      [1, 0.06, 1],
      [1.83, 0.04, 0.7],
      [3.1, 0.03, 0.5],
      [4.6, 0.02, 0.3],
    ],
  },
  plastic: {
    base: 420,
    modes: [
      [1, 0.08, 1],
      [2.1, 0.05, 0.5],
      [3.4, 0.03, 0.3],
    ],
  },
};

/** The modes an impact rings with: the material's, scaled by size and decay. */
export function impactModes(material: string, size: number, decay: number) {
  const m = MATERIALS[material] ?? MATERIALS.wood!;
  const scale = 2 ** (-3 * (size - 0.5));
  return m.modes.map(([ratio, d, gain]) => ({ freq: m.base * ratio * scale, decaySec: d * decay, gain }));
}

export class ImpactSource extends Events {
  constructor(c: SourceContext) {
    super(c);
    // Without triggers (and while not performed), one hit at the layer's start
    if (!c.triggers.length && !c.performed) this.fire(Math.round(0.002 * c.sr), 1);
  }
  protected spawn(_j: number, velocity: number): void {
    const { c } = this;
    const hardness = c.value('hardness', 0);
    this.voices.push(
      strike(
        c.sr,
        c.rng,
        impactModes(c.text('material'), c.value('size', 0), c.value('decay', 0)),
        0.0005 + 0.01 * (1 - hardness),
        velocity,
        0,
        300 + 3000 * hardness,
      ),
    );
  }
}

export class WhooshSource implements SynthSource {
  private readonly bp: Svf[];
  private readonly body: OnePole[];
  private readonly n: Noise[];
  constructor(private readonly c: SourceContext) {
    this.bp = [new Svf(c.sr, 'bandpass'), new Svf(c.sr, 'bandpass')];
    this.body = [new OnePole(c.sr, 220), new OnePole(c.sr, 220)];
    this.n = [new Noise(c.rng, 'white'), new Noise(c.rng, 'white')];
  }
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void {
    const { c } = this;
    const size = c.value('size', 0);
    const bright = c.value('brightness', 0);
    const tp = c.frames / 2;
    for (let j = j0; j < j1; j++) {
      const speed = c.value('speed', j);
      const w = Math.max(1, (1.1 - speed) * c.frames * 0.35);
      const x = (j - tp) / w;
      const a = Math.exp(-x * x);
      const doppler = 1 + 0.15 * Math.tanh(-x);
      const fc = (300 + 2600 * bright) * (1 - 0.6 * size) * (0.6 + 0.8 * a) * doppler;
      const [gl, gr] = panGains(0.8 * Math.tanh(x));
      for (let ch = 0; ch < 2; ch++) {
        this.bp[ch]!.set(fc, 1.2 + 2 * (1 - size));
        const nz = this.n[ch]!.next();
        const s = (this.bp[ch]!.process(nz) * 1.4 + this.body[ch]!.low(nz) * size * 1.2) * a;
        (ch ? R : L)[off + j - j0]! += s * (ch ? gr : gl);
      }
    }
  }
}

export class EngineSource implements SynthSource {
  private phase = 0;
  private cycleAmp = 1;
  private whine = 0;
  private readonly lp: Svf;
  private readonly exhaust: Svf;
  constructor(private readonly c: SourceContext) {
    this.lp = new Svf(c.sr, 'lowpass');
    this.exhaust = new Svf(c.sr, 'bandpass');
  }
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void {
    const { c } = this;
    const cyl = Math.round(c.value('cylinders', 0));
    const exhaust = c.value('exhaust', 0);
    for (let j = j0; j < j1; j++) {
      const rpm = c.value('rpm', j);
      const load = c.value('load', j);
      const distance = c.value('distance', j);
      const ff = (rpm / 60) * (cyl / 2) * c.pitchRatio(j);
      this.phase += ff / c.sr;
      if (this.phase >= 1) {
        this.phase -= 1;
        this.cycleAmp = c.rng.range(0.82, 1.18);
      }
      const pulse = Math.exp(-this.phase * (6 + 22 * (1 - exhaust))) * this.cycleAmp;
      const combustion = pulse * c.rng.bipolar() * (0.2 + 0.8 * load);
      this.whine = (this.whine + (ff * 8) / c.sr) % 1;
      const raw = pulse * 1.2 + combustion * 0.6 + Math.sin(TWO_PI * this.whine) * 0.05 * load * (rpm / 9000);
      this.lp.set((400 + 6000 * load) * (1 - 0.7 * distance), 0.8);
      this.exhaust.set(70 + 230 * exhaust, 2);
      const x = this.lp.process(raw);
      const s = (x + this.exhaust.process(raw) * exhaust * 0.8) * (1 - 0.6 * distance) * 0.5;
      L[off + j - j0]! += s;
      R[off + j - j0]! += s;
    }
  }
}

export class WaterSource extends Events {
  private wait: number;
  private readonly bp: Svf[];
  private readonly n: Noise[];
  private readonly drift: Drift;
  constructor(c: SourceContext) {
    super(c);
    this.wait = c.rng.wait(c.value('flow', 0), c.sr);
    this.bp = [new Svf(c.sr, 'bandpass'), new Svf(c.sr, 'bandpass')];
    this.n = [new Noise(c.rng, 'pink'), new Noise(c.rng, 'pink')];
    this.drift = new Drift(c.rng, c.sr, 0.5);
  }
  protected spawn(_j: number, velocity: number): void {
    this.bubble(velocity);
  }
  private bubble(velocity: number): void {
    const { c } = this;
    const size = c.value('bubbleSize', 0);
    // Minnaert: f ≈ 3.26 / radius (m); radii 1–8 mm by size
    const radius = (1 + 7 * clamp(size + c.rng.bipolar() * 0.25, 0, 1)) / 1000;
    const f0 = 3.26 / radius;
    if (this.voices.length > 48) this.voices.shift();
    this.voices.push(
      chirp(
        c.sr,
        f0,
        6,
        clamp(0.03 * (800 / f0), 0.004, 0.06),
        c.rng.range(0.15, 0.5) * velocity,
        c.rng.bipolar() * 0.6,
      ),
    );
  }
  protected override tick(j: number): void {
    if (--this.wait > 0) return;
    this.bubble(1);
    this.wait = this.c.rng.wait(this.c.value('flow', j), this.c.sr);
  }
  protected override bed(j: number, out: [number, number]): void {
    const stream = this.c.value('stream', j);
    if (stream <= 0) return;
    const fc = 900 + 500 * this.drift.next();
    for (let ch = 0; ch < 2; ch++) {
      this.bp[ch]!.set(fc * (ch ? 1.07 : 1), 1.1);
      out[ch]! += this.bp[ch]!.process(this.n[ch]!.next()) * stream * 0.35;
    }
  }
}

export class ThunderSource implements SynthSource {
  private readonly crackHp: Svf;
  private readonly rumbleLp: Svf[];
  private readonly brown: Noise[];
  private readonly swell: Drift;
  constructor(private readonly c: SourceContext) {
    const distance = c.value('distance', 0);
    this.crackHp = new Svf(c.sr, 'highpass');
    this.crackHp.set(300 + 1500 * (1 - distance), 0.7);
    this.rumbleLp = [new Svf(c.sr, 'lowpass'), new Svf(c.sr, 'lowpass')];
    for (const f of this.rumbleLp) f.set(150 + 300 * (1 - distance), 0.7);
    this.brown = [new Noise(c.rng, 'brown'), new Noise(c.rng, 'brown')];
    this.swell = new Drift(c.rng, c.sr, 0.4);
  }
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void {
    const { c } = this;
    const distance = c.value('distance', 0);
    const size = c.value('size', 0);
    const rumble = c.value('rumble', 0);
    const crackAt = (0.02 + 0.4 * distance) * c.sr;
    const crackTau = (0.05 + 0.2 * size) * c.sr;
    const rumbleTau = (1 + 4 * size) * (0.5 + rumble) * c.sr;
    for (let j = j0; j < j1; j++) {
      const t = j - crackAt;
      let s = 0;
      if (t >= 0) {
        s += this.crackHp.process(c.rng.bipolar()) * Math.exp(-t / crackTau) * (1 - 0.7 * distance) * 0.9;
        const onset = Math.min(1, t / (0.15 * c.sr));
        const env = onset * Math.exp(-t / rumbleTau) * (0.7 + 0.3 * this.swell.next());
        const lr = [0, 1].map(
          (ch) => this.rumbleLp[ch]!.process(this.brown[ch]!.next()) * env * (0.6 + rumble) * 1.6,
        );
        L[off + j - j0]! += s + lr[0]!;
        R[off + j - j0]! += s + lr[1]!;
      }
    }
  }
}

export class CreakSource implements SynthSource {
  private phase = 0;
  private readonly body: Svf[];
  private readonly jitter: Drift;
  constructor(private readonly c: SourceContext) {
    const pitch = c.value('pitch', 0);
    this.body = [300, 700, 1300, 2400].map((f, k) => {
      const s = new Svf(c.sr, 'bandpass');
      s.set(f * (0.7 + 0.6 * pitch), 10 + 2 * k);
      return s;
    });
    this.jitter = new Drift(c.rng, c.sr, 0.08);
  }
  render(L: Float32Array, R: Float32Array, off: number, j0: number, j1: number): void {
    const { c } = this;
    const pitch = c.value('pitch', 0);
    for (let j = j0; j < j1; j++) {
      const pressure = c.value('pressure', j);
      const speed = c.value('speed', j);
      const rate =
        (20 + 180 * pitch) * (0.6 + 0.8 * speed) * (1 + 0.15 * this.jitter.next() * (0.5 + pressure));
      this.phase += rate / c.sr;
      let x = 0;
      if (this.phase >= 1) {
        this.phase -= 1;
        x = pressure * c.rng.range(0.7, 1);
      }
      let s = 0;
      for (const b of this.body) s += b.process(x);
      s *= 2.2 * (0.3 + 0.7 * speed);
      L[off + j - j0]! += s;
      R[off + j - j0]! += s;
    }
  }
}

/** A layer's source for its kind. */
export function makeSource(kind: string, c: SourceContext): SynthSource {
  switch (kind) {
    case 'oscillator':
      return new OscillatorSource(c);
    case 'fm':
      return new FmSource(c);
    case 'additive':
      return new AdditiveSource(c);
    case 'pluck':
      return new PluckSource(c);
    case 'noise':
      return new NoiseSource(c);
    case 'sample':
      return new SampleSource(c);
    case 'wind':
      return new WindSource(c);
    case 'rain':
      return new RainSource(c);
    case 'fire':
      return new FireSource(c);
    case 'footsteps':
      return new FootstepsSource(c);
    case 'impact':
      return new ImpactSource(c);
    case 'whoosh':
      return new WhooshSource(c);
    case 'engine':
      return new EngineSource(c);
    case 'water':
      return new WaterSource(c);
    case 'thunder':
      return new ThunderSource(c);
    case 'creak':
      return new CreakSource(c);
    default:
      throw new Error(`unknown source ${kind}`);
  }
}
