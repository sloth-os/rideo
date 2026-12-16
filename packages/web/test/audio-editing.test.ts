import {
  applyOps,
  audioSegments,
  biquadCoefficients,
  CURVE_STEPS,
  DEFAULT_TRACK_IDS,
  emptyTimeline,
  fadeCurveGain,
  MONO_UPMIX_GAIN,
  panMatrix,
  primaryTrack,
  type Timeline,
} from '@rideo/shared';
import * as f from '@rideo/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  automate,
  envelopePoints,
  levelAt,
  levelPoints,
  monitorTimeline,
  segmentChain,
} from '../src/features/editor/engine/audio';

/** The preview's clip sound (docs/design/audio-editing.md#one-plan-two-engines): the render's chain in Web Audio. */

function cut(audio: Record<string, unknown>, fades: { fadeIn?: number; fadeOut?: number } = {}): Timeline {
  const base = emptyTimeline({ fps: 24, width: 320, height: 180 });
  return applyOps(base, [
    {
      op: 'insert',
      trackId: DEFAULT_TRACK_IDS.audio,
      item: {
        id: 'itm_a00000000001',
        kind: 'audio',
        source: { type: 'media', media: f.media({ durationSec: 20 }) },
        start: 2,
        in: 0,
        out: 10,
        ...fades,
      },
    },
    { op: 'set_audio', itemId: 'itm_a00000000001', audio },
  ]);
}

/** A fake context that records the nodes a chain is built of. */
function fakeContext(sampleRate = 44_100) {
  const made: { kind: string; node: any }[] = [];
  const param = () => {
    const calls: [string, number, number][] = [];
    return {
      value: 1,
      calls,
      setValueAtTime(v: number, t: number) {
        calls.push(['set', v, t]);
      },
      linearRampToValueAtTime(v: number, t: number) {
        calls.push(['ramp', v, t]);
      },
    };
  };
  const node = (kind: string, extra: Record<string, unknown> = {}) => {
    const n: any = {
      kind,
      outputs: [] as { to: any; output?: number; input?: number }[],
      connect(to: any, output?: number, input?: number) {
        n.outputs.push({ to, output, input });
        return to;
      },
      ...extra,
    };
    made.push({ kind, node: n });
    return n;
  };
  const ctx = {
    sampleRate,
    createGain: () => node('gain', { gain: param() }),
    createIIRFilter: (feedforward: number[], feedback: number[]) => node('iir', { feedforward, feedback }),
    createChannelSplitter: (n: number) => node('splitter', { n }),
    createChannelMerger: (n: number) => node('merger', { n }),
  };
  return { ctx: ctx as unknown as BaseAudioContext, made };
}

describe('the preview’s clip sound', () => {
  it('draws linear fades with their ends and equal-power ones along the curve', () => {
    const linear = audioSegments(cut({ gainDb: 6 }, { fadeIn: 1, fadeOut: 2 }))[0]!;
    expect(linear.volume).toBeCloseTo(10 ** (6 / 20), 9);
    expect(
      levelPoints(linear, 0).map((p) => [p.t, Math.round((p.gain / linear.volume) * 1000) / 1000]),
    ).toEqual([
      [2, 0],
      [3, 1],
      [10, 1],
      [12, 0],
    ]);
    const pow = audioSegments(cut({ fadeCurve: 'equal_power' }, { fadeIn: 1, fadeOut: 2 }))[0]!;
    const pts = levelPoints(pow, 0);
    expect(pts.length).toBe(2 * CURVE_STEPS + 2);
    for (const p of pts) expect(p.gain).toBeCloseTo(levelAt(pow, p.t), 12);
    // between the points a ramp stays within 4·10⁻⁴ of the curve
    let worst = 0;
    for (let k = 0; k + 1 < pts.length; k++) {
      const [a, b] = [pts[k]!, pts[k + 1]!];
      const mid = (a.t + b.t) / 2;
      worst = Math.max(worst, Math.abs((a.gain + b.gain) / 2 - levelAt(pow, mid)));
    }
    expect(worst).toBeLessThan(4e-4);
    expect(levelAt(pow, 2.5)).toBeCloseTo(fadeCurveGain('equal_power', 0.5), 12);
    // from inside the fade-in: start where the curve is
    expect(levelPoints(pow, 2.5)[0]).toEqual({ t: 2.5, gain: levelAt(pow, 2.5) });
  });

  it('automates keyframes with ramps, and steps where two share a time', () => {
    const seg = audioSegments(
      cut({
        envelope: {
          points: [
            { at: 1, gain: 1 },
            { at: 3, gain: 0.5 },
            { at: 3, gain: 0 },
            { at: 6, gain: 1 },
          ],
        },
      }),
    )[0]!;
    const pts = envelopePoints(seg, 4)!;
    expect(pts[0]).toEqual({ t: 4, gain: 0.75 });
    const calls: [string, number, number][] = [];
    const param = {
      setValueAtTime: (v: number, t: number) => calls.push(['set', v, t]),
      linearRampToValueAtTime: (v: number, t: number) => calls.push(['ramp', v, t]),
    } as unknown as AudioParam;
    // playing from the start at context time 10
    automate(param, envelopePoints(seg, 0)!, 0, 10);
    expect(calls).toEqual([
      ['set', 1, 12],
      ['ramp', 1, 13],
      ['ramp', 0.5, 15],
      ['set', 0, 15],
      ['ramp', 1, 18],
      ['ramp', 1, 22],
    ]);
  });

  it('builds the render’s chain: mono at −3 dB, the EQ’s coefficients at the context’s rate, the matrix', () => {
    const band = { type: 'peaking' as const, freq: 2000, gainDb: 5 };
    const seg = audioSegments(cut({ eq: [band, { type: 'highpass', freq: 80 }], pan: 0.6 }))[0]!;
    const { ctx, made } = fakeContext(44_100);
    const bus = { kind: 'bus' };
    const chain = segmentChain(ctx, seg, 0, 0, bus as unknown as AudioNode);
    const iirs = made.filter((m) => m.kind === 'iir').map((m) => m.node);
    expect(iirs).toHaveLength(2);
    // the first band is the first filter the sound meets
    const first = biquadCoefficients(band, 44_100);
    expect(iirs[1].feedforward).toEqual(first.b);
    expect(iirs[1].feedback).toEqual(first.a);
    expect((chain.mono as any).gain.value).toBeCloseTo(MONO_UPMIX_GAIN, 12);
    expect((chain.stereo as any).gain.value).toBe(1);
    expect((chain.mono as any).channelCount).toBe(2);
    expect((chain.mono as any).outputs[0].to).toBe(iirs[1]);
    // the matrix: a gain per non-zero route, from the splitter's channel to the merger's input
    const m = panMatrix(0.6);
    const routes = made
      .filter((x) => x.kind === 'gain' && x.node.outputs[0]?.to?.kind === 'merger')
      .map((x) => [x.node.gain.value, x.node.outputs[0].input]);
    expect(routes).toEqual([
      [m[0][0], 0],
      [m[1][1], 1],
    ]);
  });

  it('mutes every other track while some are soloed, for listening only', () => {
    const t = cut({ gainDb: 1 });
    const video = primaryTrack(t).id;
    expect(monitorTimeline(t, new Set())).toBe(t);
    const solo = monitorTimeline(t, new Set([DEFAULT_TRACK_IDS.audio]));
    expect(solo.tracks.find((x) => x.id === video)!.muted).toBe(true);
    expect(solo.tracks.find((x) => x.id === DEFAULT_TRACK_IDS.audio)!.muted).toBeUndefined();
    expect(t.tracks.find((x) => x.id === video)!.muted).toBeUndefined();
    // a solo on a track that is gone changes nothing
    expect(monitorTimeline(t, new Set(['trk_gone00000001']))).toBe(t);
  });
});
