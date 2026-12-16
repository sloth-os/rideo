import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyOps,
  audioSegments,
  DEFAULT_TRACK_IDS,
  emptyTimeline,
  eqResponseDb,
  type ItemAudio,
  type MediaRef,
  soundtrackEncodeArgs,
  soundtrackGraph,
  type Timeline,
  timedGainAt,
} from '@rideo/shared';
import * as f from '@rideo/shared/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ff } from '../helpers/media';

/**
 * The clip sound (docs/design/audio-editing.md#one-plan-two-engines) through native ffmpeg: the shared soundtrack graph
 * the browser runs in wasm, measured against the shared reference functions.
 */

let dir: string;
const files: Record<string, string> = {};
const inputPath = (m: { hash: string }) => files[m.hash]!;
const wav = (durationSec: number) =>
  f.media({ durationSec, mime: 'audio/wav', width: undefined, height: undefined });
// a 1 kHz tone, a 50 Hz hum, stereo with 440 Hz on the left and 880 Hz on the right, a quiet 330 Hz "voice"
const tone = wav(6);
const hum = wav(6);
const stereo = wav(6);
const voice = wav(8);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rideo-audio-editing-'));
  const make = async (m: MediaRef, name: string, args: string[]) => {
    files[m.hash] = join(dir, name);
    await ff.run([...args, files[m.hash]!]);
  };
  await make(tone, 'tone.wav', [
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=1000:sample_rate=48000:duration=6',
    '-af',
    'volume=2',
  ]);
  await make(hum, 'hum.wav', [
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=50:sample_rate=48000:duration=6',
    '-af',
    'volume=2',
  ]);
  await make(stereo, 'stereo.wav', [
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=6'],
    ...['-filter_complex', '[0:a][1:a]amerge=inputs=2,volume=2[a]', '-map', '[a]'],
  ]);
  await make(voice, 'voice.wav', [
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=330:sample_rate=48000:duration=8',
    '-af',
    'volume=0.5',
  ]);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** One audio item of `media` on the Music track (0–6 s) with a clip sound. */
function one(
  media: MediaRef,
  audio?: ItemAudio,
  extra: { fadeIn?: number; fadeOut?: number } = {},
): Timeline {
  const base = emptyTimeline({ fps: 24, width: 320, height: 180 });
  return applyOps(base, [
    {
      op: 'insert',
      trackId: DEFAULT_TRACK_IDS.audio,
      item: {
        id: 'itm_a00000000001',
        kind: 'audio',
        source: { type: 'media', media },
        start: 0,
        in: 0,
        out: 6,
        ...extra,
      },
    },
    ...(audio ? [{ op: 'set_audio' as const, itemId: 'itm_a00000000001', audio }] : []),
  ]);
}

/** Decodes to float samples at 48 kHz, interleaved when stereo. */
async function samples(path: string, channels = 1): Promise<Float32Array> {
  const proc = ff.spawn(
    ['-loglevel', 'error', '-i', path, '-f', 'f32le', '-ac', String(channels), '-ar', '48000', '-'],
    {
      stdout: true,
    },
  );
  const chunks: Buffer[] = [];
  proc.stdout!.on('data', (d: Buffer) => chunks.push(d));
  const code = await new Promise<number | null>((r) => proc.on('close', r));
  if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
  const buf = Buffer.concat(chunks);
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
}

/** RMS of one channel (of `channels` interleaved) between two times. */
function rms(x: Float32Array, from: number, to: number, channel = 0, channels = 1): number {
  let sum = 0;
  let n = 0;
  for (let i = Math.round(from * 48000); i < Math.round(to * 48000); i++) {
    const v = x[i * channels + channel]!;
    sum += v * v;
    n++;
  }
  return Math.sqrt(sum / n);
}
const db = (v: number) => 20 * Math.log10(v);

let renders = 0;
async function render(t: Timeline): Promise<string> {
  const out = join(dir, `mix-${++renders}.flac`);
  await ff.run([...soundtrackGraph(t, { inputPath }).args, ...soundtrackEncodeArgs(), out]);
  return out;
}

describe('the clip sound rendered (docs/design/audio-editing.md)', () => {
  it('applies the EQ as the shared response says', async () => {
    const plain = await samples(await render(one(tone)));
    const peak = [{ type: 'peaking' as const, freq: 1000, gainDb: 6 }];
    const boosted = await samples(await render(one(tone, { eq: peak })));
    expect(db(rms(boosted, 1, 5) / rms(plain, 1, 5))).toBeCloseTo(eqResponseDb(peak, 1000, 48_000), 1);
    // a high-pass at 200 Hz takes the hum down by what the response says (about 24 dB)
    const hp = [{ type: 'highpass' as const, freq: 200 }];
    const humPlain = await samples(await render(one(hum)));
    const humCut = await samples(await render(one(hum, { eq: hp })));
    const cut = db(rms(humCut, 1, 5) / rms(humPlain, 1, 5));
    expect(cut).toBeLessThan(-20);
    expect(Math.abs(cut - eqResponseDb(hp, 50, 48_000))).toBeLessThan(0.5);
  });

  it('maps channels, pans at equal power and applies the clip gain', async () => {
    const plain = await samples(await render(one(stereo)), 2);
    const [l, r] = [rms(plain, 1, 5, 0, 2), rms(plain, 1, 5, 1, 2)];
    // the left channel on both sides
    const left = await samples(await render(one(stereo, { channels: 'left' })), 2);
    expect(db(rms(left, 1, 5, 0, 2) / l)).toBeCloseTo(0, 1);
    expect(db(rms(left, 1, 5, 1, 2) / l)).toBeCloseTo(0, 1);
    // hard right: the right side at +3 dB, nothing on the left; the power is the same
    const right = await samples(await render(one(stereo, { pan: 1 })), 2);
    expect(rms(right, 1, 5, 0, 2)).toBeLessThan(1e-4);
    expect(db(rms(right, 1, 5, 1, 2) / r)).toBeCloseTo(3.01, 1);
    // half left: both sides at the law's gains
    const half = await samples(await render(one(stereo, { pan: -0.5 })), 2);
    expect(rms(half, 1, 5, 0, 2) / l).toBeCloseTo(Math.SQRT2 * Math.cos(Math.PI / 8), 2);
    expect(rms(half, 1, 5, 1, 2) / r).toBeCloseTo(Math.SQRT2 * Math.sin(Math.PI / 8), 2);
    // clip gain
    const quiet = await samples(await render(one(stereo, { gainDb: -9 })), 2);
    expect(db(rms(quiet, 1, 5, 0, 2) / l)).toBeCloseTo(-9, 1);
  });

  it('follows the volume keyframes within half a decibel', async () => {
    const t = one(tone, {
      envelope: {
        points: [
          { at: 1, gain: 1 },
          { at: 3, gain: 0.25 },
          { at: 4, gain: 0 },
          { at: 5, gain: 1 },
        ],
      },
    });
    const env = audioSegments(t)[0]!.envelope!;
    const plain = await samples(await render(one(tone)));
    const shaped = await samples(await render(t));
    for (const [a, b] of [
      [0.2, 0.8],
      [1.4, 1.6],
      [2, 2.2],
      [2.8, 3],
      [3.2, 3.4],
      [4.6, 4.8],
      [5.3, 5.8],
    ] as const) {
      let sum = 0;
      for (let k = 0; k < 100; k++) sum += timedGainAt(env, a + ((k + 0.5) / 100) * (b - a)) ** 2;
      const expected = Math.sqrt(sum / 100);
      expect(Math.abs(db(rms(shaped, a, b) / rms(plain, a, b)) - db(expected))).toBeLessThan(0.5);
    }
    // silent where the curve is 0
    expect(rms(shaped, 3.995, 4.005)).toBeLessThan(0.02 * rms(plain, 3.995, 4.005));
  });

  it('shapes fades at equal power: −3 dB half-way, where a linear fade is −6 dB', async () => {
    const plain = await samples(await render(one(tone)));
    const lin = await samples(await render(one(tone, undefined, { fadeIn: 2 })));
    const pow = await samples(
      await render(one(tone, { fadeCurve: 'equal_power' }, { fadeIn: 2, fadeOut: 2 })),
    );
    const mid = (x: Float32Array) => db(rms(x, 0.98, 1.02) / rms(plain, 0.98, 1.02));
    expect(mid(lin)).toBeCloseTo(-6.02, 0);
    expect(mid(pow)).toBeCloseTo(-3.01, 0);
    expect(db(rms(pow, 4.98, 5.02) / rms(plain, 4.98, 5.02))).toBeCloseTo(-3.01, 0);
  });

  it('plays the isolated voice in place of the source', async () => {
    const plain = await samples(await render(one(voice)));
    const t = one(tone, { isolated: { media: voice, offset: -1, model: 'mock' } });
    expect(audioSegments(t)[0]!.media.hash).toBe(voice.hash);
    const out = await samples(await render(t));
    // the voice from its second 1 (source 0 sits 1 s into it), at its own level, not the tone's
    expect(db(rms(out, 1, 5) / rms(plain, 2, 6))).toBeCloseTo(0, 1);
  });
});
