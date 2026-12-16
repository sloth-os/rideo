import {
  AUDIO_ROLES,
  type AudioRole,
  type AudioSegment,
  audioSegments,
  biquadCoefficients,
  type ChannelMatrix,
  CURVE_STEPS,
  type DuckEnvelope,
  duckEnvelope,
  duckPoints,
  fadeCurveGain,
  MONO_UPMIX_GAIN,
  type TimedGain,
  type Timeline,
  timedGainAt,
} from '@rideo/shared';
import type { MediaPool } from './media-pool';

/**
 * Schedules the timeline's audio segments on an (Offline)AudioContext from `from` seconds. Each segment plays through
 * the chain the render gives it (docs/design/audio-editing.md#one-plan-two-engines): an up-mix (mono at −3 dB a side,
 * as ffmpeg spreads it), the EQ as IIR filters with the shared coefficients, the channel and pan matrix, the volume
 * keyframes, then volume and fades; speed maps to playbackRate. Segments play into their stem's bus, and the music bus
 * ducks under speech exactly like the render (docs/design/post-audio.md#ducking). Buses feed `output` (the
 * destination unless the player meters it).
 */
export async function scheduleAudio(
  ctx: BaseAudioContext,
  timeline: Timeline,
  pool: MediaPool,
  from: number,
  startAt: number,
  isCancelled: () => boolean = () => false,
  output: AudioNode = ctx.destination,
): Promise<AudioScheduledSourceNode[]> {
  const nodes: AudioScheduledSourceNode[] = [];
  const segments = audioSegments(timeline).filter((s) => s.end > from);
  const buses = {} as Record<AudioRole, GainNode>;
  for (const role of AUDIO_ROLES) {
    buses[role] = ctx.createGain();
    buses[role].connect(output);
  }
  const duck = duckEnvelope(timeline);
  if (duck) automateDuck(buses.music.gain, duck, from, startAt);
  await Promise.all(
    segments.map((seg) =>
      scheduleSegment(ctx, seg, pool, from, startAt, nodes, isCancelled, buses[seg.role]),
    ),
  );
  return nodes;
}

type Automatable = Pick<AudioParam, 'setValueAtTime' | 'linearRampToValueAtTime'>;

/** The duck as gain automation from timeline second `from` (played at context time `startAt`). */
export function automateDuck(param: Automatable, env: DuckEnvelope, from: number, startAt: number): void {
  automate(
    param,
    duckPoints(env, from).map((p) => ({ t: p.time, gain: p.gain })),
    from,
    startAt,
  );
}

/**
 * Breakpoints as automation: the first set, each next one reached by a linear ramp, or set at once where two points
 * share a time (a step).
 */
export function automate(param: Automatable, points: TimedGain[], from: number, startAt: number): void {
  const at = (t: number) => startAt + (t - from);
  const [first, ...rest] = points;
  if (!first) return;
  param.setValueAtTime(first.gain, at(first.t));
  let prev = first;
  for (const p of rest) {
    if (p.t - prev.t < 1e-9) param.setValueAtTime(p.gain, at(p.t));
    else param.linearRampToValueAtTime(p.gain, at(p.t));
    prev = p;
  }
}

/** A segment's level (volume and fades) at a timeline time: the fades follow its curve. */
export function levelAt(seg: AudioSegment, t: number): number {
  let v = seg.volume;
  if (seg.fadeIn > 0 && t < seg.start + seg.fadeIn)
    v *= fadeCurveGain(seg.fadeCurve, (t - seg.start) / seg.fadeIn);
  if (seg.fadeOut > 0 && t > seg.end - seg.fadeOut)
    v *= fadeCurveGain(seg.fadeCurve, (seg.end - t) / seg.fadeOut);
  return v;
}

/**
 * Breakpoints of a segment's level from `from` on: the fades' ends for linear fades, and `CURVE_STEPS` points along
 * an equal-power fade (linear in between, within 4·10⁻⁴ of the curve).
 */
export function levelPoints(seg: AudioSegment, from: number): TimedGain[] {
  const t0 = Math.max(seg.start, from);
  const times = [t0, seg.end];
  const steps = seg.fadeCurve === 'linear' ? 1 : CURVE_STEPS;
  if (seg.fadeIn > 0) for (let k = 1; k <= steps; k++) times.push(seg.start + (seg.fadeIn * k) / steps);
  if (seg.fadeOut > 0)
    for (let k = 0; k < steps; k++) times.push(seg.end - seg.fadeOut + (seg.fadeOut * k) / steps);
  const sorted = [...new Set(times.filter((t) => t >= t0 - 1e-9 && t <= seg.end + 1e-9))].sort(
    (a, b) => a - b,
  );
  return sorted
    .filter((t, k) => k === 0 || t - sorted[k - 1]! > 1e-9)
    .map((t) => ({ t, gain: levelAt(seg, t) }));
}

/** A segment's volume keyframes from `from` on (null without them). */
export function envelopePoints(seg: AudioSegment, from: number): TimedGain[] | null {
  if (!seg.envelope) return null;
  const t0 = Math.max(seg.start, from);
  return [{ t: t0, gain: timedGainAt(seg.envelope, t0) }, ...seg.envelope.filter((p) => p.t > t0 + 1e-9)];
}

/** Spreads buffers over two channels as ffmpeg does: stereo as it is, mono at −3 dB on each side. */
function upmix(ctx: BaseAudioContext, mono: boolean, out: AudioNode): GainNode {
  const node = ctx.createGain();
  node.channelCount = 2;
  node.channelCountMode = 'explicit';
  node.channelInterpretation = 'speakers';
  node.gain.value = mono ? MONO_UPMIX_GAIN : 1;
  node.connect(out);
  return node;
}

/** The channel and pan matrix (`L' = a·L + b·R`, `R' = c·L + d·R`) as splitter, gains and merger. */
function matrixInput(ctx: BaseAudioContext, m: ChannelMatrix, out: AudioNode): AudioNode {
  const split = ctx.createChannelSplitter(2);
  const merge = ctx.createChannelMerger(2);
  const routes: [number, number, number][] = [
    [0, 0, m[0][0]],
    [1, 0, m[0][1]],
    [0, 1, m[1][0]],
    [1, 1, m[1][1]],
  ];
  for (const [input, output, gain] of routes) {
    if (gain === 0) continue;
    const g = ctx.createGain();
    g.gain.value = gain;
    split.connect(g, input);
    g.connect(merge, 0, output);
  }
  merge.connect(out);
  return split;
}

/**
 * A segment's chain into `bus`, built from its end: the level, the envelope, the matrix, the EQ, then one input for
 * stereo buffers and one for mono ones.
 */
export function segmentChain(
  ctx: BaseAudioContext,
  seg: AudioSegment,
  from: number,
  startAt: number,
  bus: AudioNode,
): { stereo: AudioNode; mono: AudioNode } {
  const level = ctx.createGain();
  level.connect(bus);
  automate(level.gain, levelPoints(seg, from), from, startAt);
  let head: AudioNode = level;
  const env = envelopePoints(seg, from);
  if (env) {
    const g = ctx.createGain();
    g.connect(head);
    automate(g.gain, env, from, startAt);
    head = g;
  }
  if (seg.matrix) head = matrixInput(ctx, seg.matrix, head);
  for (const band of [...(seg.eq ?? [])].reverse()) {
    const { b, a } = biquadCoefficients(band, ctx.sampleRate);
    const filter = ctx.createIIRFilter(b, a);
    filter.connect(head);
    head = filter;
  }
  return { stereo: upmix(ctx, false, head), mono: upmix(ctx, true, head) };
}

async function scheduleSegment(
  ctx: BaseAudioContext,
  seg: AudioSegment,
  pool: MediaPool,
  from: number,
  startAt: number,
  nodes: AudioScheduledSourceNode[],
  isCancelled: () => boolean,
  bus: AudioNode,
): Promise<void> {
  const entry = await pool.get(seg.media);
  if (!entry.audio) return;
  const chain = segmentChain(ctx, seg, from, startAt, bus);
  const at = (timelineTime: number) => startAt + (timelineTime - from);
  const srcFrom = seg.in + Math.max(0, from - seg.start) * seg.speed;
  for await (const wrapped of entry.audio.buffers(srcFrom, seg.out)) {
    if (isCancelled()) return;
    const node = ctx.createBufferSource();
    node.buffer = wrapped.buffer;
    node.playbackRate.value = seg.speed;
    node.connect(wrapped.buffer.numberOfChannels === 1 ? chain.mono : chain.stereo);
    const timelineAt = seg.start + (wrapped.timestamp - seg.in) / seg.speed;
    const offset = Math.max(0, (from - timelineAt) * seg.speed);
    const when = at(Math.max(timelineAt, from));
    if (offset >= wrapped.duration) continue;
    const remaining = Math.min(wrapped.duration - offset, seg.out - wrapped.timestamp - offset + 1e-3);
    if (remaining <= 0) continue;
    node.start(Math.max(when, ctx.currentTime), offset, remaining);
    nodes.push(node);
  }
}

/** The timeline as heard while some tracks are soloed: every other track with sound is muted for listening. */
export function monitorTimeline(t: Timeline, solo: ReadonlySet<string>): Timeline {
  if (!solo.size || !t.tracks.some((tr) => solo.has(tr.id))) return t;
  return {
    ...t,
    tracks: t.tracks.map((tr) => (tr.kind === 'text' || solo.has(tr.id) ? tr : { ...tr, muted: true })),
  };
}
