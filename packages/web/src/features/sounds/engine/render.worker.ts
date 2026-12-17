/// <reference lib="webworker" />
import { type RenderOptions, renderSound, type SoundLike } from '@rideo/shared/synth/engine';

/**
 * Offline renders in a worker (docs/design/sound-design.md#the-engine): Play's waveform and Bounce, faster than real
 * time, off the page's thread. The same engine as the AudioWorklet and the server.
 */
interface RenderRequest {
  id: number;
  design: SoundLike;
  opts: RenderOptions;
}

self.onmessage = (e: MessageEvent<RenderRequest>) => {
  const { id, design, opts } = e.data;
  try {
    const t0 = performance.now();
    const { left, right } = renderSound(design, opts);
    (self as unknown as Worker).postMessage({ id, left, right, ms: performance.now() - t0 }, [
      left.buffer,
      right.buffer,
    ]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: (err as Error).message });
  }
};
