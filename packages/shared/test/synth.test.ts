import { describe, expect, it, vi } from 'vitest';
import {
  adsr,
  applyRecording,
  applySoundEdits,
  BLOCK,
  decodeWav,
  designHash,
  encodeWav,
  LayerSourceSchema,
  performableParams,
  renderSound,
  SOUND_PRESETS,
  SOURCE_INFO,
  SOURCE_KINDS,
  SOURCE_PARAMS,
  type SoundDesign,
  SoundDesignSchema,
  SoundEngine,
  type SoundLayer,
  sanitizeEdits,
  soundFromPreset,
  thinPoints,
} from '../src';

/** Sound design's engine (docs/design/sound-design.md#the-engine): what each part makes, and that it is repeatable. */

const SR = 48_000;

// Renders are CPU-bound DSP: coverage instrumentation (CI's unit job) makes them several times slower than a plain
// run, and rendering every model and preset took 9.7 s there (December 18, 2026), past the 5 s default.
vi.setConfig({ testTimeout: 60_000 });
const NOW = '2026-12-17T10:00:00.000Z';

function design(layers: Partial<SoundLayer>[], over: Partial<SoundDesign> = {}): SoundDesign {
  return SoundDesignSchema.parse({
    id: 'snd_00000000000001',
    name: 'Test',
    durationSec: 1,
    seed: 7,
    layers: layers.map((l, i) => ({ id: `l${i}`, name: `L${i}`, duration: over.durationSec ?? 1, ...l })),
    master: { gainDb: 0, limit: false },
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  }) as SoundDesign;
}

const flatAmp = { attack: 0, decay: 0, sustain: 1, release: 0 };
const render = (d: SoundDesign) => renderSound(d, { sampleRate: SR });

/** Goertzel: the magnitude of one frequency over a signal (or a window of it). */
function magnitude(x: Float32Array, freq: number, from = 0, len = x.length - from): number {
  const w = (2 * Math.PI * freq) / SR;
  const c = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = from; i < from + len; i++) {
    const s = x[i]! + c * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  return Math.sqrt(s1 * s1 + s2 * s2 - c * s1 * s2) / len;
}

/** Mean power at a frequency over many windows (for noise). */
function bandPower(x: Float32Array, freq: number): number {
  let sum = 0;
  let n = 0;
  for (let at = 0; at + 2048 <= x.length; at += 2048) {
    sum += magnitude(x, freq, at, 2048) ** 2;
    n++;
  }
  return sum / n;
}

const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
};
const db = (v: number) => 20 * Math.log10(v);

function zeroCrossings(x: Float32Array, from = 0, to = x.length): number {
  let n = 0;
  for (let i = from + 1; i < to; i++) if ((x[i - 1]! < 0 && x[i]! >= 0) || (x[i - 1]! >= 0 && x[i]! < 0)) n++;
  return n;
}

/** Times (s) where the energy of 10 ms windows jumps above a threshold after being under it. */
function onsets(x: Float32Array, threshold: number): number[] {
  const win = SR / 100;
  const out: number[] = [];
  let under = true;
  for (let at = 0; at + win <= x.length; at += win) {
    const e = rms(x, at, at + win);
    if (under && e > threshold) {
      out.push(at / SR);
      under = false;
    } else if (e < threshold * 0.3) under = true;
  }
  return out;
}

describe('the parameter table (docs/design/sound-design.md#the-sound-document)', () => {
  it('is the schema of every source: defaults filled, ranges enforced', () => {
    for (const kind of SOURCE_KINDS) {
      if (kind === 'sample') continue;
      const parsed = LayerSourceSchema.parse({ kind }) as Record<string, unknown>;
      for (const spec of SOURCE_PARAMS[kind])
        expect(parsed[spec.key], `${kind}.${spec.key}`).toBe(spec.default);
      expect(SOURCE_INFO[kind].label).toBeTruthy();
    }
    expect(LayerSourceSchema.safeParse({ kind: 'engine', rpm: 20000 }).success).toBe(false);
    expect(LayerSourceSchema.safeParse({ kind: 'wind', speed: { points: [{ t: 0, v: 0.2 }] } }).success).toBe(
      true,
    );
    // fixed parameters take no curve
    expect(
      LayerSourceSchema.safeParse({ kind: 'wind', gustiness: { points: [{ t: 0, v: 0.2 }] } }).success,
    ).toBe(false);
    expect(
      SoundDesignSchema.safeParse({ ...design([{ source: { kind: 'noise' } }]), layers: [] }).success,
    ).toBe(false);
  });

  it('keeps every preset valid, and names a design by its content', () => {
    for (const p of SOUND_PRESETS) {
      const d = soundFromPreset(p.id, { id: 'snd_00000000000002', now: NOW });
      expect(d.name).toBe(p.label);
      expect(d.layers.length).toBe(p.layers.length);
    }
    const a = soundFromPreset('breeze', { id: 'snd_00000000000002', now: NOW });
    const b = { ...a, name: 'Other', intent: 'x' };
    expect(designHash(a)).toBe(designHash(b));
    expect(designHash({ ...a, seed: 2 })).not.toBe(designHash(a));
    expect(designHash(a)).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('traditional synthesis', () => {
  it('plays oscillators at their frequency, with band-limited edges', () => {
    const sine = render(
      design([{ amp: flatAmp, source: { kind: 'oscillator', waveform: 'sine', frequency: 440 } }]),
    );
    expect(zeroCrossings(sine.left, 4800, 43200)).toBeGreaterThan(0.8 * 880 * 0.98);
    expect(zeroCrossings(sine.left, 4800, 43200)).toBeLessThan(0.8 * 880 * 1.02);
    // a 3.1 kHz saw: its 9th harmonic (27.9 kHz) folds to 20.1 kHz, between two real harmonics; PolyBLEP keeps
    // that alias well under a naive saw's
    const saw = render(
      design([{ amp: flatAmp, source: { kind: 'oscillator', waveform: 'saw', frequency: 3100 } }]),
    );
    const naive = new Float32Array(48000);
    for (let i = 0; i < naive.length; i++) naive[i] = 2 * ((i * 3100) / SR - Math.floor((i * 3100) / SR)) - 1;
    const alias = (x: Float32Array) => db(magnitude(x, 20100, 4800, 38400) / magnitude(x, 3100, 4800, 38400));
    expect(alias(saw.left)).toBeLessThan(alias(naive) - 8);
    // unison detunes voices around the pitch: still at the pitch
    const wide = render(
      design([
        {
          amp: flatAmp,
          source: { kind: 'oscillator', waveform: 'sine', frequency: 440, unison: 5, spread: 20 },
        },
      ]),
    );
    expect(magnitude(wide.left, 440, 4800, 38400)).toBeGreaterThan(
      magnitude(wide.left, 520, 4800, 38400) * 4,
    );
  });

  it('colours noise: pink −3 dB and brown −6 dB an octave', () => {
    const slope = (color: string) => {
      const x = renderSound(
        design([{ amp: flatAmp, source: { kind: 'noise', color } }], { durationSec: 3 }),
        {
          sampleRate: SR,
        },
      ).left;
      return (10 * Math.log10(bandPower(x, 4000) / bandPower(x, 500))) / 3;
    };
    expect(Math.abs(slope('white'))).toBeLessThan(1.2);
    expect(slope('pink')).toBeGreaterThan(-4.2);
    expect(slope('pink')).toBeLessThan(-1.8);
    expect(slope('brown')).toBeLessThan(-4.5);
  });

  it('shapes with the envelope, the filter and FM', () => {
    const e = { attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.3 };
    expect(adsr(0.05, 1, e)).toBeCloseTo(0.5, 9);
    expect(adsr(0.2, 1, e)).toBeCloseTo(0.75, 9);
    expect(adsr(0.6, 1, e)).toBe(0.5);
    expect(adsr(1.15, 1, e)).toBeCloseTo(0.25, 9);
    expect(adsr(1.5, 1, e)).toBe(0);
    // a 1 kHz low-pass on white noise
    const lp = render(
      design(
        [
          {
            amp: flatAmp,
            source: { kind: 'noise', color: 'white' },
            filter: { type: 'lowpass', cutoff: 1000, resonance: 0.71, envAmount: 0, envDecay: 0.3 },
          },
        ],
        { durationSec: 2 },
      ),
    ).left;
    expect(10 * Math.log10(bandPower(lp, 250) / bandPower(lp, 4000))).toBeGreaterThan(20);
    // FM: a 1 kHz carrier at ratio 1, index 1, has its first sideband at 2 kHz
    const fm = render(
      design([{ amp: flatAmp, source: { kind: 'fm', frequency: 1000, ratio: 1, index: 1, indexDecay: 0 } }]),
    ).left;
    expect(db(magnitude(fm, 2000, 4800, 38400) / magnitude(fm, 1000, 4800, 38400))).toBeGreaterThan(-14);
    const pure = render(
      design([{ amp: flatAmp, source: { kind: 'fm', frequency: 1000, ratio: 1, index: 0, indexDecay: 0 } }]),
    ).left;
    expect(db(magnitude(pure, 2000, 4800, 38400) / magnitude(pure, 1000, 4800, 38400))).toBeLessThan(-40);
  });

  it('plucks a string at its pitch, and plays notes', () => {
    const pluck = render(
      design([{ amp: flatAmp, source: { kind: 'pluck', frequency: 220, damping: 0.1, brightness: 0.8 } }]),
    );
    // autocorrelation peak at the period
    const x = pluck.left;
    let best = 0;
    let lag = 0;
    for (let k = 150; k < 300; k++) {
      let c = 0;
      for (let i = 2000; i < 12000; i++) c += x[i]! * x[i + k]!;
      if (c > best) {
        best = c;
        lag = k;
      }
    }
    expect(SR / lag).toBeGreaterThan(220 * 0.97);
    expect(SR / lag).toBeLessThan(220 * 1.03);
    // notes: A4 then A5, each its own pitch
    const seq = render(
      design([
        {
          amp: { attack: 0.001, decay: 0, sustain: 1, release: 0.01 },
          source: { kind: 'oscillator', waveform: 'sine', frequency: 100 },
          notes: [
            { at: 0, dur: 0.4, pitch: 69, velocity: 1 },
            { at: 0.5, dur: 0.4, pitch: 81, velocity: 1 },
          ],
        },
      ]),
    ).left;
    expect(magnitude(seq, 440, 4800, 9600)).toBeGreaterThan(magnitude(seq, 880, 4800, 9600) * 10);
    expect(magnitude(seq, 880, 28800, 9600)).toBeGreaterThan(magnitude(seq, 440, 28800, 9600) * 10);
  });
});

describe('procedural models', () => {
  const one = (source: Record<string, unknown>, extra: Partial<SoundLayer> = {}, durationSec = 3) =>
    renderSound(
      design([{ amp: flatAmp, source: source as SoundLayer['source'], ...extra }], { durationSec }),
      {
        sampleRate: SR,
      },
    );

  it('renders every model and preset with sound, without overs', () => {
    for (const kind of SOURCE_KINDS) {
      if (kind === 'sample') continue;
      const { left, right } = one({ kind }, {}, 2);
      expect(rms(left) + rms(right), kind).toBeGreaterThan(1e-3);
      expect(
        left.every((v) => Number.isFinite(v)),
        kind,
      ).toBe(true);
    }
    for (const p of SOUND_PRESETS) {
      const { left } = render(soundFromPreset(p.id, { id: 'snd_00000000000002', now: NOW }));
      expect(db(rms(left)), p.id).toBeGreaterThan(-45);
      let peak = 0;
      for (const v of left) peak = Math.max(peak, Math.abs(v));
      expect(peak, p.id).toBeLessThanOrEqual(0.892);
    }
  });

  it('rains as hard as asked, steps at a pace or at triggers', () => {
    // more drops, more energy above the hiss
    const drops = (intensity: number) =>
      rms(one({ kind: 'rain', intensity, dropSize: 0.2, surface: 'hard' }, {}, 4).left);
    expect(drops(400)).toBeGreaterThan(drops(10) * 2);
    const paced = onsets(one({ kind: 'footsteps', surface: 'wood', pace: 2, weight: 0.6 }, {}, 3).left, 0.02);
    // heel and toe of each of about six steps (0.05 s, then every 0.5 s)
    const heels = paced.filter((t, i) => i === 0 || t - paced[i - 1]! > 0.2);
    expect(heels.length).toBeGreaterThanOrEqual(5);
    expect(heels.length).toBeLessThanOrEqual(7);
    const triggered = onsets(
      one(
        { kind: 'footsteps', surface: 'concrete', pace: 2 },
        {
          triggers: [
            { at: 0.5, velocity: 1 },
            { at: 2, velocity: 1 },
          ],
        },
      ).left,
      0.02,
    ).filter((t, i, a) => i === 0 || t - a[i - 1]! > 0.2);
    expect(triggered.map((t) => Math.round(t * 10) / 10)).toEqual([0.5, 2]);
  });

  it('runs an engine at its firing rate, rings metal longer than stone', () => {
    // 1200 rpm, 4 cylinders: 40 firings a second
    const eng = one(
      { kind: 'engine', rpm: 1200, cylinders: 4, load: 0.4, exhaust: 0.5, distance: 0 },
      {},
      2,
    ).left;
    let best = 0;
    let lag = 0;
    for (let k = SR / 60; k < SR / 25; k++) {
      let c = 0;
      for (let i = 9600; i < 57600; i++) c += eng[i]! * eng[i + k]!;
      if (c > best) {
        best = c;
        lag = k;
      }
    }
    expect(SR / lag).toBeGreaterThan(38);
    expect(SR / lag).toBeLessThan(42);
    const ring = (material: string) => {
      const x = one({ kind: 'impact', material, size: 0.5, hardness: 0.7, decay: 1 }, {}, 1.5).left;
      return rms(x, Math.round(0.4 * SR), Math.round(0.6 * SR)) / rms(x, 0, Math.round(0.05 * SR));
    };
    expect(ring('metal')).toBeGreaterThan(ring('stone') * 20);
  });
});

describe('one engine live and offline (docs/design/sound-design.md#perform)', () => {
  const wind = () =>
    design(
      [
        { amp: flatAmp, source: { kind: 'wind', speed: 0.3, gustiness: 0.5, whistle: 0.3 } },
        { amp: flatAmp, source: { kind: 'impact', material: 'glass' } },
      ],
      { durationSec: 1.5 },
    );

  it('renders the same samples whatever the chunking, run after run; the seed changes them', () => {
    const d = wind();
    const whole = render(d);
    const again = render(d);
    expect(Buffer.from(whole.left.buffer).equals(Buffer.from(again.left.buffer))).toBe(true);
    const e = new SoundEngine(d, { sampleRate: SR });
    const left = new Float32Array(e.frames);
    const right = new Float32Array(e.frames);
    const l = new Float32Array(37);
    const r = new Float32Array(37);
    let at = 0;
    while (!e.done) {
      const n = e.process(l, r, 37);
      left.set(l.subarray(0, n), at);
      right.set(r.subarray(0, n), at);
      at += n;
    }
    expect(Buffer.from(left.buffer).equals(Buffer.from(whole.left.buffer))).toBe(true);
    expect(Buffer.from(right.buffer).equals(Buffer.from(whole.right.buffer))).toBe(true);
    const other = render({ ...d, seed: 8 });
    expect(Buffer.from(other.left.buffer).equals(Buffer.from(whole.left.buffer))).toBe(false);
  });

  it('plays a recorded performance back offline exactly as it was heard', () => {
    const d = wind();
    // the glass layer is performed: its hits come only from the triggers
    const live = new SoundEngine(d, { sampleRate: SR, perform: ['l1'] });
    const left = new Float32Array(live.frames);
    const right = new Float32Array(live.frames);
    const chunk = 128;
    const l = new Float32Array(chunk);
    const r = new Float32Array(chunk);
    let at = 0;
    let k = 0;
    while (!live.done) {
      // the pad moves the wind's speed and the layer's gain now and then; the space bar hits the glass twice
      if (k % 23 === 0) live.setLive('l0', 'speed', 0.2 + 0.6 * Math.abs(Math.sin(k / 9)));
      if (k % 31 === 5) live.setLive('l0', 'gainDb', -6 + 6 * Math.cos(k / 7));
      if (k === 100 || k === 400) live.trigger('l1', 0.9);
      const n = live.process(l, r, chunk);
      left.set(l.subarray(0, n), at);
      right.set(r.subarray(0, n), at);
      at += n;
      k++;
    }
    const rec = live.recording();
    expect(rec.triggers.map((t) => Math.round(t.at * SR))).toEqual([100 * BLOCK, 400 * BLOCK]);
    expect(rec.params.map((p) => p.key).sort()).toEqual(['gainDb', 'speed']);
    // kept without thinning, the offline render is the live one, sample for sample
    const kept = applyRecording(d, rec, 0);
    const back = render(kept);
    let worst = 0;
    for (let i = 0; i < left.length; i++) worst = Math.max(worst, Math.abs(back.left[i]! - left[i]!));
    expect(worst).toBeLessThan(1e-6);
    // thinned to 0.5 % of each range, it stays close
    const thinned = render(applyRecording(d, rec));
    expect(db(rms(thinned.left) / rms(left))).toBeLessThan(0.5);
    expect(kept.layers[1]!.triggers!.length).toBe(2);
    expect(performableParams(d.layers[0]!).map((p) => p.key)).toEqual(['speed', 'whistle', 'gainDb', 'pan']);
  });
});

describe('the reviewer’s edits (docs/design/sound-design.md#review-by-the-audio-visual-model-and-re-edit)', () => {
  it('drops edits of what does not exist, clamps the rest, and applies them', () => {
    const d = design([
      {
        amp: flatAmp,
        source: {
          kind: 'wind',
          speed: {
            points: [
              { t: 0, v: 0.2 },
              { t: 1, v: 0.4 },
            ],
          },
          gustiness: 0.5,
          whistle: 0.3,
        },
      },
    ]);
    const edits = sanitizeEdits(d, [
      { layer: 'l0', param: 'speed', value: 0.6, reason: 'more wind' },
      { layer: 'l0', param: 'cutoff', value: 50_000, reason: 'darker' },
      { layer: 'master', param: 'gainDb', value: -3, reason: 'louder' },
      { layer: 'l9', param: 'speed', value: 1, reason: 'no such layer' },
      { layer: 'l0', param: 'rpm', value: 1000, reason: 'not a wind parameter' },
    ]);
    expect(edits.map((e) => [e.id, e.layer, e.param, e.value])).toEqual([
      ['e1', 'l0', 'speed', 0.6],
      ['e2', 'l0', 'cutoff', 20000],
      ['e3', 'master', 'gainDb', -3],
    ]);
    const after = applySoundEdits(d, edits);
    // a curve moves by the difference from its mean (0.3 → 0.6)
    expect(after.layers[0]!.source.speed).toEqual({
      points: [
        { t: 0, v: 0.5 },
        { t: 1, v: 0.7 },
      ],
    });
    expect(after.layers[0]!.filter).toMatchObject({ type: 'lowpass', cutoff: 20000 });
    expect(after.master.gainDb).toBe(-3);
    expect(
      thinPoints(
        [
          { t: 0, v: 0 },
          { t: 1, v: 0.001 },
          { t: 2, v: 0 },
          { t: 3, v: 1 },
        ],
        0.01,
      ).length,
    ).toBe(3);
  });

  it('writes and reads WAV files', () => {
    const { left, right } = render(
      design([{ amp: flatAmp, source: { kind: 'noise' } }], { durationSec: 0.2 }),
    );
    const back = decodeWav(encodeWav(left, right, SR));
    expect(back.sampleRate).toBe(SR);
    expect(back.left.length).toBe(left.length);
    let worst = 0;
    for (let i = 0; i < left.length; i++) worst = Math.max(worst, Math.abs(back.left[i]! - left[i]!));
    expect(worst).toBeLessThan(1 / 16000);
  });
});
