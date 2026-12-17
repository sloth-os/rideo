import { type Recording, SoundEngine, type SoundLike } from '@rideo/shared/synth/engine';

/**
 * The live engine (docs/design/sound-design.md#perform): the same generators as the offline render, run block by
 * block in the audio thread, with the pad's values and triggers applied at the next block and recorded.
 */

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

type Message =
  | { type: 'load'; design: SoundLike; perform: string[]; samples?: Record<string, never> }
  | { type: 'live'; layer: string; key: string; value: number }
  | { type: 'trigger'; layer: string; velocity: number }
  | { type: 'stop' };

class SynthProcessor extends AudioWorkletProcessor {
  private engine: SoundEngine | null = null;
  private ended = false;
  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<Message>) => {
      const m = e.data;
      if (m.type === 'load') {
        this.engine = new SoundEngine(m.design, { sampleRate, perform: m.perform });
        this.ended = false;
      } else if (m.type === 'live') this.engine?.setLive(m.layer, m.key, m.value);
      else if (m.type === 'trigger') this.engine?.trigger(m.layer, m.velocity);
      else if (m.type === 'stop') this.finish();
    };
  }
  private finish(): void {
    if (!this.engine) return;
    const recording: Recording = this.engine.recording();
    this.port.postMessage({ type: 'recording', recording, frames: this.engine.position });
    this.engine = null;
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out?.length) return true;
    const left = out[0]!;
    const right = out[1] ?? out[0]!;
    if (!this.engine) {
      left.fill(0);
      right.fill(0);
      return true;
    }
    const n = this.engine.process(left, right, left.length);
    if (n < left.length) {
      left.fill(0, n);
      right.fill(0, n);
    }
    if (this.engine.done && !this.ended) {
      this.ended = true;
      this.port.postMessage({ type: 'ended', frames: this.engine.position });
    }
    return true;
  }
}

registerProcessor('rideo-synth', SynthProcessor);
