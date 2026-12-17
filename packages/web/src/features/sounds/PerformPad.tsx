import {
  applyRecording,
  fromUnit,
  getLayerParam,
  type NumberParam,
  performableParams,
  SOURCE_INFO,
  type SoundDesign,
  type SoundLayer,
  type SourceKind,
  toUnit,
} from '@rideo/shared';
import { Circle, Hand, Square, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Select } from '../../components/ui';
import { useUi } from '../../store/ui';
import { formatValue } from './controls';
import type { LiveSynth } from './engine/live';

/**
 * Perform (docs/design/sound-design.md#perform): the pad's X and Y each drive a performable parameter of the selected
 * layer, live in the AudioWorklet; the trigger (or the space bar) fires the layer's event. Record plays the sound (and
 * the picture, when the caller plays it) and keeps the gesture as automation and triggers.
 */
export function PerformPad({
  design,
  layer,
  synth,
  onRecorded,
  onStart,
  onStop,
}: {
  design: SoundDesign;
  layer: SoundLayer;
  synth: LiveSynth;
  onRecorded: (d: SoundDesign) => void;
  /** Recording starts: the caller plays the picture. */
  onStart?: () => void;
  onStop?: () => void;
}) {
  const params = performableParams(layer);
  const events = SOURCE_INFO[layer.source.kind as SourceKind].events;
  const [xKey, setXKey] = useState(params[0]?.key ?? 'gainDb');
  const [yKey, setYKey] = useState(params[1]?.key ?? params[0]?.key ?? 'pan');
  const [recording, setRecording] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const pad = useRef<HTMLDivElement>(null);
  const spec = (k: string) => params.find((p) => p.key === k) as NumberParam | undefined;
  const xs = spec(xKey);
  const ys = spec(yKey);
  // keep the pickers on parameters this layer has
  useEffect(() => {
    if (!xs && params[0]) setXKey(params[0].key);
    if (!ys && params[0]) setYKey((params[1] ?? params[0]).key);
  }, [layer.id]);
  const valueNow = (s: NumberParam | undefined) => {
    if (!s) return 0;
    const v = getLayerParam(layer, s.key);
    return typeof v === 'number' ? v : s.default;
  };

  const send = (clientX: number, clientY: number) => {
    const r = pad.current?.getBoundingClientRect();
    if (!r) return;
    const x = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, 1 - (clientY - r.top) / r.height));
    setPos({ x, y });
    if (!recording) return;
    if (xs) synth.live(layer.id, xs.key, fromUnit(xs, x));
    if (ys && ys.key !== xs?.key) synth.live(layer.id, ys.key, fromUnit(ys, y));
  };

  const fire = () => {
    if (recording && events) synth.trigger(layer.id, 1);
  };

  useEffect(() => {
    if (!recording || !events) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.code !== 'Space' ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      e.preventDefault();
      synth.trigger(layer.id, 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [recording, events, layer.id, synth]);

  const start = async () => {
    // the performed layer's events come only from the triggers, as they will once kept
    await synth.play(design, events ? [layer.id] : []);
    synth.onEnded = () => void stop();
    setRecording(true);
    onStart?.();
  };
  const stop = async () => {
    if (!synth.playing && !recording) return;
    setRecording(false);
    synth.onEnded = undefined;
    onStop?.();
    const { recording: rec } = await synth.stop();
    if (!rec.params.length && !rec.triggers.length) return;
    onRecorded(applyRecording(design, rec));
    useUi
      .getState()
      .toast(
        `Performance kept: ${rec.params.length} curve${rec.params.length === 1 ? '' : 's'}, ${rec.triggers.length} trigger${rec.triggers.length === 1 ? '' : 's'}`,
        'success',
      );
  };

  const shown = pos ?? { x: xs ? toUnit(xs, valueNow(xs)) : 0.5, y: ys ? toUnit(ys, valueNow(ys)) : 0.5 };
  return (
    <div className="space-y-2" data-testid="perform-panel">
      <div className="grid grid-cols-2 gap-2">
        <Select
          value={xKey}
          onChange={(e) => setXKey(e.target.value)}
          aria-label="Pad X"
          data-testid="perform-x"
        >
          {params.map((p) => (
            <option key={p.key} value={p.key}>
              X: {p.label}
            </option>
          ))}
        </Select>
        <Select
          value={yKey}
          onChange={(e) => setYKey(e.target.value)}
          aria-label="Pad Y"
          data-testid="perform-y"
        >
          {params.map((p) => (
            <option key={p.key} value={p.key}>
              Y: {p.label}
            </option>
          ))}
        </Select>
      </div>
      <div
        ref={pad}
        role="slider"
        tabIndex={0}
        aria-label="Perform pad"
        aria-valuenow={Math.round(shown.x * 100)}
        className="relative aspect-[4/3] w-full touch-none overflow-hidden rounded-[var(--radius-control)] border border-border bg-surface-2"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          send(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.buttons || e.pointerType === 'touch') send(e.clientX, e.clientY);
        }}
        data-testid="perform-pad"
        data-recording={recording}
      >
        <div
          className="pointer-events-none absolute size-4 -translate-x-1/2 translate-y-1/2 rounded-full bg-accent"
          style={{ left: `${shown.x * 100}%`, bottom: `${shown.y * 100}%` }}
        />
        <span className="pointer-events-none absolute bottom-1 left-2 text-[11px] text-muted">
          {xs ? `${xs.label} ${formatValue(xs, fromUnit(xs, shown.x))}` : ''}
        </span>
        <span className="pointer-events-none absolute top-1 left-2 text-[11px] text-muted">
          {ys ? `${ys.label} ${formatValue(ys, fromUnit(ys, shown.y))}` : ''}
        </span>
        <Hand className="pointer-events-none absolute top-1/2 left-1/2 size-6 -translate-x-1/2 -translate-y-1/2 text-muted/40" />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {recording ? (
          <Button
            size="sm"
            variant="primary"
            icon={<Square className="size-3.5" />}
            onClick={() => void stop()}
            data-testid="perform-stop"
          >
            Stop and keep
          </Button>
        ) : (
          <Button
            size="sm"
            variant="primary"
            icon={<Circle className="size-3.5" />}
            onClick={() => void start()}
            data-testid="perform-record"
          >
            Record
          </Button>
        )}
        {events ? (
          <Button
            size="sm"
            icon={<Zap className="size-3.5" />}
            disabled={!recording}
            onPointerDown={fire}
            title="Or the space bar"
            data-testid="perform-trigger"
          >
            Trigger
          </Button>
        ) : null}
      </div>
      <p className="text-[12px] text-muted">
        Record plays the sound{events ? '; the trigger and the space bar fire its events' : ''}. Your gesture
        becomes the layer's curves{events ? ' and triggers' : ''}.
      </p>
    </div>
  );
}
