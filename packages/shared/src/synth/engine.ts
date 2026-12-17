import { biquadCoefficients } from '../audio/clip';
import type { EqBand } from '../schemas/timeline';
import { clamp } from '../util/hash';
import { adsr, dbToLin, Limiter, panGains, Reverb, Rng, Svf, seedOf } from './dsp';
import { makeSource, type NoteFrames, type SamplePcm, type SourceContext, type SynthSource } from './models';
import { LAYER_PARAMS, type NumberParam, SOURCE_INFO, SOURCE_PARAMS, type SourceKind } from './params';
import type { ParamValue, SoundLayer, SoundMaster } from './schema';

/**
 * The synthesis engine (docs/design/sound-design.md#the-engine). A design is rendered in blocks of `BLOCK` frames on
 * a fixed grid from its first frame: parameters are read at each block's edges and are linear in between, live values
 * ramp over one block, triggers fire at a block's start. So the output does not depend on how a caller chunks it, and
 * a performance recorded live plays back offline as it was heard.
 */
export const BLOCK = 128;

export interface SoundLike {
  durationSec: number;
  seed: number;
  layers: SoundLayer[];
  master: SoundMaster;
}

export interface RenderOptions {
  sampleRate: number;
  /** PCM of the project files `sample` layers play, by media hash. */
  samples?: Record<string, SamplePcm>;
  /** Render only these layers (a layer heard alone); mute and solo still apply among them. */
  only?: string[];
  /**
   * Layers being performed live (docs/design/sound-design.md#perform): their events come only from triggers, as
   * they will once the performance is kept, so the take plays back as it was heard.
   */
  perform?: string[];
}

/** A parameter's value at `t` seconds from its origin: a constant, or its curve (linear, held at the ends). */
export function automationAt(v: ParamValue, t: number): number {
  if (typeof v === 'number') return v;
  const p = v.points;
  if (!p.length) return 0;
  if (t <= p[0]!.t) return p[0]!.v;
  if (t >= p[p.length - 1]!.t) return p[p.length - 1]!.v;
  let lo = 0;
  let hi = p.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const a = p[lo]!;
  const b = p[hi]!;
  return b.t - a.t < 1e-12 ? b.v : a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
}

/** A numeric parameter read block by block, with a live value while it is performed (recorded as it is applied). */
class Track {
  private live: number | null = null;
  private pending: number | null = null;
  readonly recorded: { t: number; v: number }[] = [];
  b0 = Number.NaN;
  v0 = 0;
  v1 = 0;
  constructor(
    private value: ParamValue,
    /** The sound frame its curve's seconds count from. */
    private readonly origin: number,
    private readonly sr: number,
    private readonly spec: NumberParam,
  ) {}
  at(frame: number): number {
    return automationAt(this.value, (frame - this.origin) / this.sr);
  }
  setLive(v: number): void {
    this.pending = clamp(v, this.spec.min, this.spec.max);
  }
  begin(b0: number): void {
    this.b0 = b0;
    const b1 = b0 + BLOCK;
    if (this.pending !== null) {
      const from = this.live ?? this.at(b0);
      const to = this.pending;
      this.pending = null;
      this.live = to;
      // Two points per change: the block's start at the old value, its end at the new one
      this.recorded.push(
        { t: Math.max(0, (b0 - this.origin) / this.sr), v: from },
        { t: Math.max(0, (b1 - this.origin) / this.sr), v: to },
      );
      this.v0 = from;
      this.v1 = to;
      return;
    }
    if (this.live !== null) {
      this.v0 = this.live;
      this.v1 = this.live;
      return;
    }
    this.v0 = this.at(b0);
    this.v1 = this.at(b1);
  }
  /** The value at a sound frame: linear across the current block, else its curve. */
  read(frame: number): number {
    const d = frame - this.b0;
    if (d >= 0 && d <= BLOCK) return this.v0 + ((this.v1 - this.v0) * d) / BLOCK;
    return this.at(frame);
  }
}

const LAYER_SPEC = (key: string) => LAYER_PARAMS.find((p) => p.key === key)!;

/** One layer: its source, its shaping (filter, drive, envelope, gain, pan) and its parameter tracks. */
class LayerVoice {
  readonly start: number;
  readonly frames: number;
  readonly source: SynthSource;
  readonly tracks = new Map<string, Track>();
  private readonly consts = new Map<string, number | string>();
  private readonly filters: [Svf, Svf] | null;
  private readonly scratchL = new Float32Array(BLOCK);
  private readonly scratchR = new Float32Array(BLOCK);
  private readonly gate: number;
  private readonly fadeIn: number;
  private readonly fadeOut: number;
  private restartIdx = 0;
  private lastRestart = 0;
  readonly kind: SourceKind;

  constructor(
    readonly layer: SoundLayer,
    private readonly sr: number,
    seed: number,
    opts: RenderOptions,
  ) {
    this.kind = layer.source.kind as SourceKind;
    this.start = Math.round(layer.start * sr);
    this.frames = Math.max(1, Math.round(layer.duration * sr));
    for (const spec of SOURCE_PARAMS[this.kind]) {
      const v = layer.source[spec.key];
      if (spec.kind === 'enum') this.consts.set(spec.key, typeof v === 'string' ? v : spec.default);
      else if (spec.automatable)
        this.tracks.set(
          spec.key,
          new Track((v as ParamValue | undefined) ?? spec.default, this.start, sr, spec),
        );
      else this.consts.set(spec.key, typeof v === 'number' ? v : spec.default);
    }
    this.tracks.set('gainDb', new Track(layer.gainDb ?? 0, this.start, sr, LAYER_SPEC('gainDb')));
    this.tracks.set('pan', new Track(layer.pan ?? 0, this.start, sr, LAYER_SPEC('pan')));
    if (layer.filter)
      this.tracks.set('cutoff', new Track(layer.filter.cutoff, this.start, sr, LAYER_SPEC('cutoff')));
    this.filters = layer.filter ? [new Svf(sr, layer.filter.type), new Svf(sr, layer.filter.type)] : null;
    const amp = layer.amp ?? { attack: 0.005, decay: 0.1, sustain: 1, release: 0.05 };
    this.gate = Math.max(0, layer.duration - amp.release);
    this.fadeIn = Math.min(Math.round(0.001 * sr), this.frames);
    this.fadeOut = Math.min(Math.round(0.003 * sr), this.frames);
    const notes: NoteFrames[] = SOURCE_INFO[this.kind].tonal
      ? layer.notes?.length
        ? [...layer.notes]
            .sort((a, b) => a.at - b.at)
            .map((n) => ({
              start: Math.round(n.at * sr),
              end: Math.round((n.at + n.dur) * sr),
              pitch: n.pitch,
              velocity: n.velocity ?? 0.8,
            }))
        : [{ start: 0, end: Math.round(this.gate * sr), pitch: null, velocity: 1 }]
      : [];
    const triggers = [...(layer.triggers ?? [])]
      .sort((a, b) => a.at - b.at)
      .map((t) => ({ frame: Math.round(t.at * sr), velocity: t.velocity ?? 1 }));
    const src = layer.source as { media?: { hash: string }; in?: number; out?: number };
    const pitch = layer.pitch;
    const ctx: SourceContext = {
      sr,
      rng: new Rng(seedOf(seed, layer.id)),
      frames: this.frames,
      value: (key, j) => {
        const t = this.tracks.get(key);
        if (t) return t.read(this.start + j);
        const c = this.consts.get(key);
        return typeof c === 'number' ? c : 0;
      },
      text: (key) => String(this.consts.get(key) ?? ''),
      pitchRatio: pitch
        ? (j) => 2 ** ((pitch.from + ((pitch.to - pitch.from) * j) / this.frames) / 12)
        : () => 1,
      notes,
      triggers,
      performed: !!opts.perform?.includes(layer.id),
      amp,
      sample: src.media ? (opts.samples?.[src.media.hash] ?? null) : null,
      sampleRange: { in: src.in ?? 0, out: src.out ?? 0 },
    };
    this.source = makeSource(this.kind, ctx);
  }

  /** Starts the block at sound frame `b0`: its parameters' edges, live values and triggers. */
  begin(b0: number, triggers: number[]): void {
    for (const t of this.tracks.values()) t.begin(b0);
    // The source keeps the frames where its filter envelope restarts (notes, hits, performed triggers)
    for (const v of triggers) this.source.fire?.(Math.max(0, b0 - this.start), v);
  }

  /** Adds sound frames [f0, f1) (within one block) into the mix at index `off`. */
  render(f0: number, f1: number, mixL: Float32Array, mixR: Float32Array, off: number): void {
    const a = Math.max(f0, this.start);
    const b = Math.min(f1, this.start + this.frames);
    if (b <= a) return;
    const n = b - a;
    const sl = this.scratchL;
    const sr = this.scratchR;
    sl.fill(0, 0, n);
    sr.fill(0, 0, n);
    const j0 = a - this.start;
    this.source.render(sl, sr, 0, j0, j0 + n);
    const f = this.layer.filter;
    const amp = this.layer.amp ?? { attack: 0.005, decay: 0.1, sustain: 1, release: 0.05 };
    const drive = this.layer.drive ?? 0;
    const k = 1 + 4 * drive;
    const kn = Math.tanh(k);
    const shapes = this.source.shapesItself;
    const gain = this.tracks.get('gainDb')!;
    const pan = this.tracks.get('pan')!;
    const cutoff = this.tracks.get('cutoff');
    for (let i = 0; i < n; i++) {
      const j = j0 + i;
      const frame = a + i;
      let l = sl[i]!;
      let r = sr[i]!;
      if (this.filters && f && cutoff) {
        const restarts = this.source.restarts ?? [];
        while (this.restartIdx < restarts.length && restarts[this.restartIdx]! <= j) {
          this.lastRestart = Math.max(this.lastRestart, restarts[this.restartIdx]!);
          this.restartIdx++;
        }
        const env = f.envAmount
          ? Math.exp(-(j - this.lastRestart) / (Math.max(0.005, f.envDecay) * this.sr))
          : 0;
        const fc = cutoff.read(frame) * 2 ** (f.envAmount * env);
        this.filters[0].set(fc, f.resonance);
        this.filters[1].set(fc, f.resonance);
        l = this.filters[0].process(l);
        r = this.filters[1].process(r);
      }
      if (drive > 0) {
        l = Math.tanh(k * l) / kn;
        r = Math.tanh(k * r) / kn;
      }
      let g = dbToLin(gain.read(frame));
      if (!shapes) g *= adsr(j / this.sr, this.gate, amp);
      if (j < this.fadeIn) g *= j / this.fadeIn;
      const left = this.frames - j;
      if (left < this.fadeOut) g *= left / this.fadeOut;
      const [gl, gr] = panGains(pan.read(frame));
      mixL[off + i]! += l * g * gl;
      mixR[off + i]! += r * g * gr;
    }
  }
}

/** Biquad sections run in series on one channel (the master's EQ, with the audio-editing coefficients). */
class Eq {
  private readonly c: { b: number[]; a: number[] }[];
  private readonly z: Float64Array[];
  constructor(bands: EqBand[], sr: number) {
    this.c = bands.map((b) => biquadCoefficients(b, sr));
    this.z = this.c.map(() => new Float64Array(4));
  }
  process(x: number): number {
    let y = x;
    for (let s = 0; s < this.c.length; s++) {
      const { b, a } = this.c[s]!;
      const z = this.z[s]!;
      const out = b[0]! * y + b[1]! * z[0]! + b[2]! * z[1]! - a[1]! * z[2]! - a[2]! * z[3]!;
      z[1] = z[0]!;
      z[0] = y;
      z[3] = z[2]!;
      z[2] = out;
      y = out;
    }
    return y;
  }
}

/** A performance as the engine applied it: parameter curves (seconds from their layer's start) and triggers. */
export interface Recording {
  params: { layer: string; key: string; points: { t: number; v: number }[] }[];
  triggers: { layer: string; at: number; velocity: number }[];
}

/** A design rendering block by block: offline in a loop, or live in an AudioWorklet with performed values. */
export class SoundEngine {
  readonly frames: number;
  readonly sampleRate: number;
  private frame = 0;
  private readonly voices: LayerVoice[];
  private readonly mixL = new Float32Array(BLOCK);
  private readonly mixR = new Float32Array(BLOCK);
  private readonly eq: [Eq, Eq] | null;
  private readonly reverb: Reverb | null;
  private readonly wet: number;
  private readonly masterGain: number;
  private readonly limiter: Limiter | null;
  private readonly endFade: number;
  private readonly queued = new Map<string, number[]>();
  private readonly fired: Recording['triggers'] = [];

  constructor(design: SoundLike, opts: RenderOptions) {
    this.sampleRate = opts.sampleRate;
    const sr = opts.sampleRate;
    this.frames = Math.max(1, Math.round(design.durationSec * sr));
    const chosen = design.layers.filter((l) => !opts.only || opts.only.includes(l.id));
    const soloed = chosen.some((l) => l.solo);
    this.voices = chosen
      .filter((l) => !l.mute && (!soloed || l.solo))
      .map((l) => new LayerVoice(l, sr, design.seed, opts));
    const m = design.master;
    this.eq = m.eq?.length ? [new Eq(m.eq, sr), new Eq(m.eq, sr)] : null;
    this.wet = m.reverb?.mix ?? 0;
    this.reverb = this.wet > 0 ? new Reverb(sr) : null;
    this.reverb?.set(m.reverb?.size ?? 0.5, m.reverb?.damping ?? 0.5);
    this.masterGain = dbToLin(m.gainDb ?? 0);
    this.limiter = m.limit === false ? null : new Limiter(sr);
    this.endFade = Math.min(Math.round(0.01 * sr), this.frames);
  }

  /** Frames rendered so far. */
  get position(): number {
    return this.frame;
  }

  get done(): boolean {
    return this.frame >= this.frames;
  }

  /** Performs a parameter of a layer from the next block (a source's or `gainDb`, `pan`, `cutoff`). */
  setLive(layerId: string, key: string, value: number): boolean {
    const t = this.voices.find((v) => v.layer.id === layerId)?.tracks.get(key);
    t?.setLive(value);
    return !!t;
  }

  /** Fires a layer's event (a footstep, a hit) at the next block's start. */
  trigger(layerId: string, velocity = 1): void {
    const q = this.queued.get(layerId) ?? [];
    q.push(clamp(velocity, 0, 1));
    this.queued.set(layerId, q);
  }

  /** Renders the next frames (at most `n`) into L and R from index 0; returns how many were written. */
  process(L: Float32Array, R: Float32Array, n: number): number {
    let written = 0;
    while (written < n && this.frame < this.frames) {
      const b0 = Math.floor(this.frame / BLOCK) * BLOCK;
      if (this.frame === b0) this.begin(b0);
      const end = Math.min(b0 + BLOCK, this.frame + (n - written), this.frames);
      const count = end - this.frame;
      const off = this.frame - b0;
      this.mixL.fill(0, off, off + count);
      this.mixR.fill(0, off, off + count);
      for (const v of this.voices) v.render(this.frame, end, this.mixL, this.mixR, off);
      for (let i = 0; i < count; i++) {
        let l = this.mixL[off + i]!;
        let r = this.mixR[off + i]!;
        if (this.eq) {
          l = this.eq[0].process(l);
          r = this.eq[1].process(r);
        }
        if (this.reverb) {
          const wl = this.reverb.process(0, l);
          const wr = this.reverb.process(1, r);
          l = l * (1 - 0.5 * this.wet) + wl * this.wet;
          r = r * (1 - 0.5 * this.wet) + wr * this.wet;
        }
        l *= this.masterGain;
        r *= this.masterGain;
        if (this.limiter) {
          const g = this.limiter.gain(Math.max(Math.abs(l), Math.abs(r)));
          l *= g;
          r *= g;
        }
        const left = this.frames - (this.frame + i);
        if (left < this.endFade) {
          l *= left / this.endFade;
          r *= left / this.endFade;
        }
        L[written + i] = l;
        R[written + i] = r;
      }
      written += count;
      this.frame = end;
    }
    return written;
  }

  private begin(b0: number): void {
    for (const v of this.voices) {
      const q = v.source.fire ? (this.queued.get(v.layer.id) ?? []) : [];
      if (q.length) {
        const at = Math.max(0, (b0 - v.start) / this.sampleRate);
        for (const velocity of q) this.fired.push({ layer: v.layer.id, at, velocity });
      }
      v.begin(b0, q);
    }
    this.queued.clear();
  }

  /** What was performed so far: each performed parameter's points, and the triggers fired. */
  recording(): Recording {
    const params: Recording['params'] = [];
    for (const v of this.voices)
      for (const [key, t] of v.tracks)
        if (t.recorded.length) params.push({ layer: v.layer.id, key, points: t.recorded });
    return { params, triggers: [...this.fired] };
  }
}

/** A whole design rendered offline, at any rate: the same samples whatever the chunking. */
export function renderSound(
  design: SoundLike,
  opts: RenderOptions,
): { left: Float32Array; right: Float32Array } {
  const engine = new SoundEngine(design, opts);
  const left = new Float32Array(engine.frames);
  const right = new Float32Array(engine.frames);
  const chunk = 4096;
  const l = new Float32Array(chunk);
  const r = new Float32Array(chunk);
  let at = 0;
  while (!engine.done) {
    const n = engine.process(l, r, chunk);
    left.set(l.subarray(0, n), at);
    right.set(r.subarray(0, n), at);
    at += n;
  }
  return { left, right };
}
