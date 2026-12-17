import type { RenderOptions, SoundLike } from '@rideo/shared/synth/engine';
import renderWorkerUrl from './render.worker.ts?worker&url';

/** Offline renders in a worker (docs/design/sound-design.md#the-engine): the latest asked wins nothing; all answer. */
let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (r: Rendered) => void; reject: (e: Error) => void }>();

export interface Rendered {
  left: Float32Array;
  right: Float32Array;
  ms: number;
}

function ensure(): Worker {
  if (worker) return worker;
  worker = new Worker(renderWorkerUrl, { type: 'module' });
  worker.onmessage = (
    e: MessageEvent<{ id: number; left?: Float32Array; right?: Float32Array; ms?: number; error?: string }>,
  ) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.error) p.reject(new Error(e.data.error));
    else p.resolve({ left: e.data.left!, right: e.data.right!, ms: e.data.ms ?? 0 });
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'the render worker failed'));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** A design rendered offline at a rate, off the page's thread. */
export function renderInWorker(design: SoundLike, opts: RenderOptions): Promise<Rendered> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ensure().postMessage({ id, design: structuredClone(design), opts });
  });
}

/** The engine's worker script (fetched once so the service worker keeps it for offline use). */
export const RENDER_WORKER_URL = renderWorkerUrl;
