import { type Timeline, timelineDuration } from '@rideo/shared';
import { recordTiming } from '../../../lib/telemetry';
import { scheduleAudio } from './audio';
import { Compositor } from './compositor';
import type { GpuRenderer } from './gpu';
import type { MediaPool } from './media-pool';

/** Preview playback clocked by the AudioContext; frames come from sequential WebCodecs iterators. */
export class Player {
  private readonly compositor: Compositor;
  private readonly ctx: CanvasRenderingContext2D;
  private audio: AudioContext | null = null;
  /** The buses' sum, metered per side on its way out (docs/design/audio-editing.md#monitoring). */
  private master: {
    gain: GainNode;
    meters: [AnalyserNode, AnalyserNode];
    data: Float32Array<ArrayBuffer>;
  } | null = null;
  private nodes: AudioScheduledSourceNode[] = [];
  private raf = 0;
  private epoch = 0;
  private startedAt = 0;
  private from = 0;
  private drawing = false;
  private pending = false;
  playing = false;
  time = 0;
  onTime?: (t: number) => void;
  onPlaying?: (playing: boolean) => void;

  /** When the player was made, until its first frame is drawn (docs/design/observability.md#telemetry-from-the-studio). */
  private readonly born = performance.now();
  private drawnOnce = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly pool: MediaPool,
    private timeline: Timeline,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
    this.compositor = new Compositor(pool, timeline);
  }

  /** Composites on the GPU from now on, and redraws (docs/design/engine-performance.md#webgpu-compositing). */
  setGpu(renderer: GpuRenderer | null): void {
    this.compositor.setGpu(renderer);
    if (!this.playing) void this.draw();
  }

  get duration(): number {
    return timelineDuration(this.timeline);
  }

  setTimeline(t: Timeline): void {
    this.timeline = t;
    this.compositor.setTimeline(t);
    if (this.playing) this.start(this.time);
    else void this.draw();
  }

  /**
   * Draws the frame at `time`. A request that arrives while a draw is in flight (a seek while the first frame is
   * still loading, e.g. a local proxy being built) is not dropped: the latest time is drawn once the current
   * draw finishes.
   */
  async draw(): Promise<void> {
    if (this.drawing) {
      this.pending = true;
      return;
    }
    this.drawing = true;
    try {
      do {
        this.pending = false;
        await this.compositor.render(
          this.ctx,
          Math.min(this.time, Math.max(0, this.duration - 1e-3)),
          this.canvas.width,
          this.canvas.height,
          false,
        );
      } while (this.pending && !this.playing);
      if (!this.drawnOnce) {
        this.drawnOnce = true;
        recordTiming('first_frame', (performance.now() - this.born) / 1000);
      }
    } finally {
      this.drawing = false;
    }
  }

  async seek(t: number): Promise<void> {
    this.time = Math.max(0, Math.min(t, this.duration));
    this.onTime?.(this.time);
    if (this.playing) this.start(this.time);
    else {
      this.compositor.resetCursors();
      await this.draw();
    }
  }

  async play(): Promise<void> {
    if (this.playing || this.duration <= 0) return;
    if (this.time >= this.duration - 0.05) this.time = 0;
    this.audio ??= new AudioContext();
    this.master ??= meteredOutput(this.audio);
    await this.audio.resume();
    this.playing = true;
    this.onPlaying?.(true);
    this.start(this.time);
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.epoch++;
    cancelAnimationFrame(this.raf);
    this.stopAudio();
    this.onPlaying?.(false);
  }

  private stopAudio(): void {
    for (const n of this.nodes) {
      try {
        n.stop();
      } catch {
        // already stopped
      }
    }
    this.nodes = [];
  }

  private start(from: number): void {
    const audio = this.audio!;
    const epoch = ++this.epoch;
    this.stopAudio();
    cancelAnimationFrame(this.raf);
    this.compositor.resetCursors();
    this.from = from;
    this.startedAt = audio.currentTime + 0.12;
    void scheduleAudio(
      audio,
      this.timeline,
      this.pool,
      from,
      this.startedAt,
      () => epoch !== this.epoch,
      this.master?.gain,
    )
      .then((nodes) => {
        if (epoch === this.epoch) this.nodes.push(...nodes);
        else for (const n of nodes) n.stop();
      })
      .catch(() => undefined);
    const loop = () => {
      if (!this.playing || epoch !== this.epoch) return;
      const t = this.from + Math.max(0, audio.currentTime - this.startedAt);
      if (t >= this.duration) {
        this.time = this.duration;
        this.onTime?.(this.time);
        this.pause();
        return;
      }
      if (!this.drawing) {
        this.drawing = true;
        this.compositor
          .render(this.ctx, t, this.canvas.width, this.canvas.height, true)
          .catch(() => undefined)
          .finally(() => {
            this.drawing = false;
          });
        this.time = t;
        this.onTime?.(t);
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Each side's peak over the last ~20 ms in dBFS (−Infinity when silent or not playing). */
  levels(): { left: number; right: number } {
    const m = this.master;
    if (!m || !this.playing) return { left: Number.NEGATIVE_INFINITY, right: Number.NEGATIVE_INFINITY };
    const peak = (a: AnalyserNode) => {
      a.getFloatTimeDomainData(m.data);
      let p = 0;
      for (const v of m.data) p = Math.max(p, Math.abs(v));
      return p > 0 ? 20 * Math.log10(p) : Number.NEGATIVE_INFINITY;
    };
    return { left: peak(m.meters[0]), right: peak(m.meters[1]) };
  }

  dispose(): void {
    this.pause();
    this.compositor.dispose();
    void this.audio?.close();
  }
}

/** The master: the buses' sum to the speakers, and each side into an analyser for the output meter. */
function meteredOutput(ctx: AudioContext): {
  gain: GainNode;
  meters: [AnalyserNode, AnalyserNode];
  data: Float32Array<ArrayBuffer>;
} {
  const gain = ctx.createGain();
  gain.channelCount = 2;
  gain.channelCountMode = 'explicit';
  gain.connect(ctx.destination);
  const split = ctx.createChannelSplitter(2);
  gain.connect(split);
  const meters = [0, 1].map((ch) => {
    const a = ctx.createAnalyser();
    a.fftSize = 1024;
    split.connect(a, ch);
    return a;
  }) as [AnalyserNode, AnalyserNode];
  return { gain, meters, data: new Float32Array(1024) };
}
