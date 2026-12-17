import type { Recording, SoundLike } from '@rideo/shared/synth/engine';
import synthWorkletUrl from './synth.worklet.ts?worker&url';

/**
 * The live engine in the page (docs/design/sound-design.md#perform): an AudioWorklet running the shared engine. Play
 * plays a design from its start; while performing, the pad's values and triggers go to the worklet, which applies them
 * at its next block and gives back what it applied when stopped.
 */
export class LiveSynth {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private loading: Promise<void> | null = null;
  private stopped: ((r: { recording: Recording; frames: number }) => void) | null = null;
  private startedAt = 0;
  private durationSec = 0;
  playing = false;
  onEnded?: () => void;

  private async ensure(): Promise<AudioWorkletNode> {
    if (!this.ctx) this.ctx = new AudioContext();
    if (!this.loading) this.loading = this.ctx.audioWorklet.addModule(synthWorkletUrl);
    await this.loading;
    await this.ctx.resume();
    if (!this.node) {
      const node = new AudioWorkletNode(this.ctx, 'rideo-synth', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      node.connect(this.ctx.destination);
      node.port.onmessage = (e: MessageEvent<{ type: string; recording?: Recording; frames: number }>) => {
        if (e.data.type === 'ended') {
          this.playing = false;
          this.onEnded?.();
        } else if (e.data.type === 'recording' && this.stopped) {
          const done = this.stopped;
          this.stopped = null;
          done({ recording: e.data.recording!, frames: e.data.frames });
        }
      };
      this.node = node;
    }
    return this.node;
  }

  /** Plays a design from its start (`perform`: the layers whose events come only from triggers). */
  async play(design: SoundLike, perform: string[] = []): Promise<void> {
    const node = await this.ensure();
    node.port.postMessage({ type: 'load', design: structuredClone(design), perform });
    this.startedAt = this.ctx!.currentTime;
    this.durationSec = design.durationSec;
    this.playing = true;
  }

  /** Seconds into the sound being played. */
  get position(): number {
    if (!this.ctx || !this.playing) return 0;
    return Math.min(this.durationSec, this.ctx.currentTime - this.startedAt);
  }

  live(layer: string, key: string, value: number): void {
    this.node?.port.postMessage({ type: 'live', layer, key, value });
  }

  trigger(layer: string, velocity = 1): void {
    this.node?.port.postMessage({ type: 'trigger', layer, velocity });
  }

  /** Stops, and gives back what was performed. */
  stop(): Promise<{ recording: Recording; frames: number }> {
    this.playing = false;
    if (!this.node) return Promise.resolve({ recording: { params: [], triggers: [] }, frames: 0 });
    return new Promise((resolve) => {
      this.stopped = resolve;
      this.node!.port.postMessage({ type: 'stop' });
      // An engine that had already ended answers too; a lost answer must not hang the page
      setTimeout(() => {
        if (this.stopped === resolve) {
          this.stopped = null;
          resolve({ recording: { params: [], triggers: [] }, frames: 0 });
        }
      }, 1500);
    });
  }

  dispose(): void {
    this.playing = false;
    void this.ctx?.close();
    this.ctx = null;
    this.node = null;
    this.loading = null;
  }
}

/** The worklet's script (fetched once so the service worker keeps it for offline use). */
export const SYNTH_WORKLET_URL = synthWorkletUrl;
