import { type RefObject, useEffect, useRef, useState } from 'react';
import { cx } from '../../components/ui';
import type { Player } from './engine/player';

/** The meter's range: −60 dBFS at its foot, 0 dBFS (clipping) at its top. */
const FLOOR = -60;
const HOLD_MS = 1000;

/**
 * The preview's output meter (docs/design/audio-editing.md#monitoring): each side's peak in dBFS with a 1 s peak hold,
 * red at 0 dBFS.
 */
export function OutputMeter({
  playerRef,
  playing,
}: {
  playerRef: RefObject<Player | null>;
  playing: boolean;
}) {
  const [levels, setLevels] = useState({ left: Number.NEGATIVE_INFINITY, right: Number.NEGATIVE_INFINITY });
  const hold = useRef({
    left: { db: Number.NEGATIVE_INFINITY, at: 0 },
    right: { db: Number.NEGATIVE_INFINITY, at: 0 },
  });
  const [held, setHeld] = useState({ left: Number.NEGATIVE_INFINITY, right: Number.NEGATIVE_INFINITY });
  useEffect(() => {
    if (!playing) {
      setLevels({ left: Number.NEGATIVE_INFINITY, right: Number.NEGATIVE_INFINITY });
      return;
    }
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      const l = playerRef.current?.levels() ?? {
        left: Number.NEGATIVE_INFINITY,
        right: Number.NEGATIVE_INFINITY,
      };
      for (const side of ['left', 'right'] as const) {
        const h = hold.current[side];
        if (l[side] >= h.db || now - h.at > HOLD_MS) hold.current[side] = { db: l[side], at: now };
      }
      setLevels(l);
      setHeld({ left: hold.current.left.db, right: hold.current.right.db });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, playerRef]);
  const pct = (db: number) =>
    Number.isFinite(db) ? Math.max(0, Math.min(1, (db - FLOOR) / -FLOOR)) * 100 : 0;
  const fmt = (db: number) => (Number.isFinite(db) ? db.toFixed(1) : '-inf');
  return (
    <div
      className="flex h-7 w-16 flex-col justify-center gap-0.5"
      role="meter"
      aria-label="Output level"
      aria-valuemin={FLOOR}
      aria-valuemax={0}
      aria-valuenow={
        Number.isFinite(Math.max(levels.left, levels.right)) ? Math.max(levels.left, levels.right) : FLOOR
      }
      title={`Output peak: L ${fmt(held.left)} dBFS, R ${fmt(held.right)} dBFS`}
      data-testid="output-meter"
      data-peak-left={fmt(held.left)}
      data-peak-right={fmt(held.right)}
    >
      {(['left', 'right'] as const).map((side) => (
        <div key={side} className="relative h-1.5 overflow-hidden rounded-full bg-surface-2">
          <div
            className={cx(
              'absolute inset-y-0 left-0 rounded-full',
              held[side] >= 0 ? 'bg-danger' : held[side] > -6 ? 'bg-warning' : 'bg-success',
            )}
            style={{ width: `${pct(levels[side])}%` }}
          />
          {Number.isFinite(held[side]) ? (
            <div className="absolute inset-y-0 w-0.5 bg-text/70" style={{ left: `${pct(held[side])}%` }} />
          ) : null}
        </div>
      ))}
    </div>
  );
}
