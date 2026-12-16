import {
  type AudioItem,
  isStillMedia,
  itemDuration,
  placeEnvelope,
  soundOf,
  sourceTimeAt,
  type VideoItem,
} from '@rideo/shared';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { MediaPool } from './engine/media-pool';
import { drawPeaks, thumbnailAt, waveformPeaks } from './engine/peaks';

/** The visible pixels of an item block, at most this wide (keeps long items cheap). */
const MAX_PX = 2400;

/**
 * Whether an element has come on screen (and stays counted once it has): a long cut reads only the media of the
 * blocks in view (docs/design/engine-performance.md#media-requests).
 */
export function useSeen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setSeen(true);
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}

/**
 * A video item's filmstrip: thumbnails at the lane's height across the item, from the source times they show
 * (docs/design/editor.md#waveforms-and-filmstrips).
 */
export function Filmstrip({
  pool,
  item,
  zoom,
  height,
}: {
  pool: MediaPool | null;
  item: VideoItem;
  zoom: number;
  height: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const seen = useSeen(ref);
  const [ready, setReady] = useState(false);
  const media = item.source.media;
  const width = Math.min(MAX_PX, Math.max(8, Math.round(itemDuration(item) * zoom || 8)));
  const key = `${media.hash}|${item.in}|${item.out}|${item.speed}|${zoom}|${JSON.stringify(item.ramp ?? null)}`;
  useEffect(() => {
    const canvas = ref.current;
    if (!pool || !canvas || !seen) return;
    let alive = true;
    setReady(false);
    const aspect = media.width && media.height ? media.width / media.height : 16 / 9;
    const tile = Math.max(8, Math.round(height * aspect));
    const count = Math.max(1, Math.min(40, Math.ceil(width / tile)));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    void (async () => {
      for (let k = 0; k < count && alive; k++) {
        const x = k * tile;
        const t = isStillMedia(media)
          ? 0
          : sourceTimeAt(item, item.start + Math.min(x + tile / 2, width) / zoom);
        const img = await thumbnailAt(pool, media, t).catch(() => null);
        if (!alive || !img) continue;
        ctx.drawImage(img, x, 0, tile, height);
      }
      if (alive) setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, [pool, key, width, height, seen]);
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      className="pointer-events-none absolute inset-0 h-full opacity-60"
      style={{ width }}
      data-testid="filmstrip"
      data-ready={ready}
      aria-hidden
    />
  );
}

/** A sound's waveform across its item: the isolated voice's when it plays (docs/design/audio-editing.md#voice-isolation). */
export function Waveform({
  pool,
  item,
  zoom,
  height,
}: {
  pool: MediaPool | null;
  item: VideoItem | AudioItem;
  zoom: number;
  height: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const seen = useSeen(ref);
  const [ready, setReady] = useState(false);
  const sound = soundOf(item);
  const media = sound.media;
  const span = itemDuration(item);
  const width = Math.min(MAX_PX, Math.max(8, Math.round(span * zoom)));
  useEffect(() => {
    const canvas = ref.current;
    if (!pool || !canvas || media.hasAudio === false || !seen) return;
    let alive = true;
    setReady(false);
    void waveformPeaks(pool, media)
      .then((peaks) => {
        const ctx = canvas.getContext('2d');
        if (!alive || !peaks || !ctx) return;
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = getComputedStyle(canvas).color || '#9aa2b4';
        drawPeaks(ctx, peaks, sound.in, sound.out, width, height);
        setReady(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [pool, media.hash, sound.in, sound.out, width, height, seen]);
  if (media.hasAudio === false) return null;
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      className="pointer-events-none absolute bottom-0 left-0 text-text/60"
      style={{ width, height }}
      data-testid="waveform"
      data-ready={ready}
      data-isolated={sound.isolated || undefined}
      aria-hidden
    />
  );
}

/**
 * An item's volume keyframes drawn across its block (docs/design/audio-editing.md#volume-keyframes): unity gain at
 * the middle of the block, silence at its foot, +6 dB at its top.
 */
export function EnvelopeLine({
  item,
  zoom,
  height,
}: {
  item: VideoItem | AudioItem;
  zoom: number;
  height: number;
}) {
  const points = item.audio?.envelope?.points;
  if (!points?.length) return null;
  const span = itemDuration(item);
  const width = Math.min(MAX_PX, Math.max(8, Math.round(span * zoom)));
  const placed = placeEnvelope(points, {
    start: 0,
    end: span,
    in: item.in,
    speed: item.kind === 'video' ? item.speed : 1,
  });
  const pts =
    'points' in placed
      ? placed.points
      : [
          { t: 0, gain: placed.constant },
          { t: span, gain: placed.constant },
        ];
  const y = (gain: number) => height * (1 - Math.min(2, Math.max(0, gain)) / 2);
  return (
    <svg
      width={width}
      height={height}
      className="pointer-events-none absolute top-0 left-0 text-warning"
      aria-hidden
      data-testid="envelope-line"
      data-points={points.length}
    >
      <polyline
        points={pts
          .map((p) => `${Math.round(p.t * zoom * 10) / 10},${Math.round(y(p.gain) * 10) / 10}`)
          .join(' ')}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
      />
      {points.map((p) => {
        const x = ((p.at - item.in) / (item.kind === 'video' ? item.speed : 1)) * zoom;
        if (x < 0 || x > width) return null;
        return <circle key={`${p.at}-${p.gain}`} cx={x} cy={y(p.gain)} r={2.5} fill="currentColor" />;
      })}
    </svg>
  );
}
