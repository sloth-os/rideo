import {
  type AudioItem,
  designHash,
  EQ_PRESETS,
  encodeWav,
  eqPresetOf,
  getLayerParam,
  isTerminalJob,
  type Job,
  LAYER_PARAMS,
  MASTER_PARAMS,
  MAX_LAYERS,
  type ParamValue,
  type ProjectDocs,
  primaryTrack,
  type Resource,
  SOURCE_INFO,
  SOURCE_KINDS,
  SOURCE_PARAMS,
  type SoundDesign,
  type SoundLayer,
  type SourceKind,
  setLayerParam,
  setMasterParam,
  sourceTimeAt,
  type VideoItem,
} from '@rideo/shared';
import {
  AudioWaveform,
  Copy,
  Download,
  Ear,
  Layers,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { JobRow } from '../../components/JobProgress';
import { Badge, Button, Card, cx, Field, Input, Select } from '../../components/ui';
import { api, mediaUrl } from '../../lib/api';
import { reportError, useUi } from '../../store/ui';
import { NumberControl, ParamControl } from './controls';
import type { SaveState } from './drafts';
import { LiveSynth } from './engine/live';
import { renderInWorker } from './engine/render';
import { PerformPad } from './PerformPad';

const BOUNCE_RATE = 48_000;
const PREVIEW_RATE = 24_000;
const layerSpec = (key: string) => LAYER_PARAMS.find((p) => p.key === key)!;
const masterSpec = (key: string) => MASTER_PARAMS.find((p) => p.key === key)!;

const SAVE_LABEL: Record<SaveState, string> = {
  saved: 'Saved',
  pending: 'Saving…',
  saving: 'Saving…',
  offline: 'Saved in this browser; saved to the project when the studio is back',
  error: 'Not saved',
  local: 'Kept in this browser',
};

/** The project around a designer: its documents and jobs, and whether the audio-visual model can review. */
export interface DesignerProject {
  id: string;
  docs: ProjectDocs;
  jobs: Job[];
  omni: boolean;
  /** Saves the draft now (a bounce must be of the design the server has). */
  flush: () => Promise<void>;
}

/** A new layer of a source, after the others. */
function newLayer(kind: SourceKind, design: SoundDesign): SoundLayer {
  const ids = new Set(design.layers.map((l) => l.id));
  let n = design.layers.length + 1;
  while (ids.has(`l${n}`)) n++;
  const source: Record<string, unknown> = { kind };
  for (const p of SOURCE_PARAMS[kind]) source[p.key] = p.default;
  return {
    id: `l${n}`,
    name: SOURCE_INFO[kind].label,
    start: 0,
    duration: design.durationSec,
    gainDb: -6,
    pan: 0,
    amp: { attack: 0.005, decay: 0.1, sustain: 1, release: 0.05 },
    source: source as SoundLayer['source'],
  };
}

/** Below this correlation of the two sides the layers cancel when played in mono. */
const MONO_WARNING = -0.3;

/** Peaks of a render for the waveform, its level, and how its sides correlate (the mono check). */
function summarize(left: Float32Array, right: Float32Array, columns: number) {
  const peaks = new Float32Array(columns);
  const per = Math.max(1, Math.floor(left.length / columns));
  let peak = 0;
  let sum = 0;
  let lr = 0;
  let ll = 0;
  let rr = 0;
  for (let i = 0; i < left.length; i++) {
    lr += left[i]! * right[i]!;
    ll += left[i]! * left[i]!;
    rr += right[i]! * right[i]!;
  }
  const correlation = ll > 0 && rr > 0 ? Math.round((lr / Math.sqrt(ll * rr)) * 100) / 100 : 1;
  for (let c = 0; c < columns; c++) {
    let m = 0;
    for (let i = c * per; i < Math.min(left.length, (c + 1) * per); i++) {
      const v = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
      if (v > m) m = v;
      sum += left[i]! * left[i]! + right[i]! * right[i]!;
    }
    peaks[c] = m;
    if (m > peak) peak = m;
  }
  const rms = Math.sqrt(sum / Math.max(1, 2 * left.length));
  const db = (v: number) => (v > 0 ? Math.round(20 * Math.log10(v) * 10) / 10 : -120);
  return { peaks, peakDb: db(peak), rmsDb: db(rms), correlation };
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * The sound designer (docs/design/sound-design.md#surfaces): layers as lanes, the selected layer's source and shaping,
 * the master, Play, Perform, and in a project Bounce and place, Update in cut and the audio-visual model's review.
 */
export function SoundDesigner({
  design,
  onChange,
  saveState,
  project,
  onCopyToProject,
}: {
  design: SoundDesign;
  onChange: (d: SoundDesign) => void;
  saveState?: { state: SaveState; error?: string };
  project?: DesignerProject;
  onCopyToProject?: () => void;
}) {
  const [selected, setSelected] = useState(design.layers[0]?.id ?? '');
  const layer = design.layers.find((l) => l.id === selected) ?? design.layers[0]!;
  const synth = useRef(new LiveSynth());
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [render, setRender] = useState<ReturnType<typeof summarize> | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const hash = useMemo(() => designHash(design), [design]);

  useEffect(() => {
    const s = synth.current;
    return () => s.dispose();
  }, []);
  useEffect(() => {
    if (!design.layers.some((l) => l.id === selected)) setSelected(design.layers[0]?.id ?? '');
  }, [design.layers, selected]);

  // The waveform: the design rendered offline in the worker after each change
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      renderInWorker(design, { sampleRate: PREVIEW_RATE })
        .then((r) => alive && setRender(summarize(r.left, r.right, 600)))
        .catch(() => undefined);
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [hash]);
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !render) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = getComputedStyle(c).color || '#9aa2b4';
    const mid = c.height / 2;
    for (let x = 0; x < render.peaks.length; x++) {
      const h = Math.max(1, render.peaks[x]! * mid);
      ctx.fillRect(
        (x * c.width) / render.peaks.length,
        mid - h,
        Math.max(1, c.width / render.peaks.length),
        2 * h,
      );
    }
  }, [render]);

  // Where the sound plays in the cut, and the shot under it (the picture Play and Perform show)
  const placements = useMemo(() => {
    const t = project?.docs.timeline;
    const rid = design.bounce?.resourceId;
    if (!t || !rid) return [] as AudioItem[];
    return t.tracks
      .filter((tr) => tr.kind === 'audio')
      .flatMap((tr) => tr.items as AudioItem[])
      .filter((i) => i.source.type === 'media' && i.source.resourceId === rid)
      .sort((a, b) => a.start - b.start);
  }, [project?.docs.timeline, design.bounce?.resourceId]);
  const shot = useMemo(() => {
    const t = project?.docs.timeline;
    const at = placements[0]?.start;
    if (!t || at === undefined) return null;
    const item = (primaryTrack(t).items as VideoItem[]).find(
      (i) => at >= i.start && at < i.start + (i.out - i.in) / i.speed,
    );
    if (!item?.source.media.mime.startsWith('video/')) return null;
    return { url: mediaUrl(project!.id, item.source.media.path), from: sourceTimeAt(item, at) };
  }, [project, placements]);

  const picture = (on: boolean) => {
    const v = video.current;
    if (!v || !shot) return;
    if (on) {
      v.currentTime = shot.from;
      void v.play().catch(() => undefined);
    } else v.pause();
  };

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      setPosition(synth.current.position);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const play = async () => {
    try {
      synth.current.onEnded = () => {
        setPlaying(false);
        picture(false);
      };
      await synth.current.play(design);
      setPlaying(true);
      picture(true);
    } catch (err) {
      reportError(err);
    }
  };
  const stop = async () => {
    await synth.current.stop();
    setPlaying(false);
    picture(false);
  };

  const setLayer = (next: SoundLayer) =>
    onChange({ ...design, layers: design.layers.map((l) => (l.id === next.id ? next : l)) });
  const setParam = (key: string, v: ParamValue | string) => setLayer(setLayerParam(layer, key, v));

  const state = saveState?.state;
  const stale = design.bounce && design.bounce.designHash !== hash;
  return (
    <div className="space-y-4" data-testid="sound-designer" data-sound-id={design.id} data-design-hash={hash}>
      <Card className="space-y-3 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Name" className="min-w-40 flex-1">
            <Input
              value={design.name}
              onChange={(e) => e.target.value && onChange({ ...design, name: e.target.value.slice(0, 120) })}
              data-testid="sound-name"
            />
          </Field>
          <Field label="Length (s)" className="w-24">
            <Input
              type="number"
              min={0.1}
              max={60}
              step={0.1}
              defaultValue={design.durationSec}
              key={`d${design.durationSec}`}
              onBlur={(e) => {
                const v = Math.min(60, Math.max(0.1, Number(e.target.value)));
                if (Number.isFinite(v) && v !== design.durationSec)
                  onChange({
                    ...design,
                    durationSec: v,
                    layers: design.layers.map((l) => ({
                      ...l,
                      start: Math.min(l.start, v - 0.05),
                      duration: Math.min(l.duration, v - Math.min(l.start, v - 0.05)),
                    })),
                  });
              }}
              data-testid="sound-length"
            />
          </Field>
          <Button
            size="sm"
            variant="ghost"
            className="h-9"
            onClick={() => onChange({ ...design, seed: Math.floor(Math.random() * 2 ** 31) })}
            title="Another take of every random part"
            data-testid="sound-reseed"
          >
            New seed
          </Button>
          {playing ? (
            <Button
              size="sm"
              variant="primary"
              className="h-9"
              icon={<Square className="size-3.5" />}
              onClick={() => void stop()}
              data-testid="sound-stop"
            >
              Stop
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              className="h-9"
              icon={<Play className="size-3.5" />}
              onClick={() => void play()}
              data-testid="sound-play"
            >
              Play
            </Button>
          )}
        </div>
        <Field label="Intent: what it should be (the reviewer's brief)">
          <Input
            value={design.intent ?? ''}
            maxLength={500}
            placeholder="a heavy oak door slams in a stone hall"
            onChange={(e) => onChange({ ...design, intent: e.target.value })}
            data-testid="sound-intent"
          />
        </Field>
        <div className="relative">
          <canvas
            ref={canvas}
            width={1200}
            height={120}
            className="h-24 w-full rounded bg-surface-2 text-accent/70"
            data-testid="sound-waveform"
            data-peak-db={render?.peakDb}
            data-rms-db={render?.rmsDb}
            data-correlation={render?.correlation}
            aria-label="The sound rendered"
          />
          {playing ? (
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-accent"
              style={{ left: `${(position / design.durationSec) * 100}%` }}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
          {state ? (
            <Badge
              tone={state === 'error' ? 'danger' : state === 'offline' ? 'warning' : 'neutral'}
              testid="sound-save-state"
            >
              {SAVE_LABEL[state]}
            </Badge>
          ) : null}
          {saveState?.error ? <span className="text-danger">{saveState.error}</span> : null}
          {render ? (
            <span className="tabular">
              peak {render.peakDb} dBFS · RMS {render.rmsDb} dBFS
            </span>
          ) : null}
          {stale ? (
            <Badge tone="warning" testid="sound-stale">
              changed since its bounce
            </Badge>
          ) : null}
          {render && render.correlation < MONO_WARNING ? (
            <Badge tone="warning" testid="sound-mono-warning">
              layers cancel in mono (correlation {render.correlation})
            </Badge>
          ) : null}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <Card className="space-y-2 p-3" data-testid="sound-layers">
            <p className="flex items-center gap-1.5 text-[13px] font-medium">
              <Layers className="size-4" /> Layers
            </p>
            {design.layers.map((l) => (
              <div
                key={l.id}
                className={cx(
                  'grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 rounded border px-2 py-1.5 text-[12px]',
                  l.id === layer.id ? 'border-accent' : 'border-border',
                  l.mute && 'opacity-50',
                )}
                data-testid="sound-layer"
                data-layer-id={l.id}
              >
                <button
                  type="button"
                  className="min-w-0 truncate text-left"
                  onClick={() => setSelected(l.id)}
                >
                  {l.name}{' '}
                  <span className="text-muted">· {SOURCE_INFO[l.source.kind as SourceKind].label}</span>
                </button>
                <button
                  type="button"
                  className="relative h-5 rounded bg-surface-2"
                  onClick={() => setSelected(l.id)}
                  aria-label={`Select ${l.name}`}
                >
                  <span
                    className="absolute inset-y-0 rounded bg-accent/40"
                    style={{
                      left: `${(l.start / design.durationSec) * 100}%`,
                      width: `${Math.max(1, (Math.min(l.duration, design.durationSec - l.start) / design.durationSec) * 100)}%`,
                    }}
                  />
                </button>
                <span className="flex gap-0.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cx('h-6 px-1.5 text-[11px]', l.mute && 'text-warning')}
                    aria-pressed={!!l.mute}
                    onClick={() => setLayer({ ...l, mute: !l.mute })}
                    data-testid="layer-mute"
                  >
                    M
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cx('h-6 px-1.5 text-[11px]', l.solo && 'text-accent')}
                    aria-pressed={!!l.solo}
                    onClick={() => setLayer({ ...l, solo: !l.solo })}
                    data-testid="layer-solo"
                  >
                    S
                  </Button>
                </span>
              </div>
            ))}
            {design.layers.length < MAX_LAYERS ? (
              <Select
                value=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  const l = newLayer(e.target.value as SourceKind, design);
                  onChange({ ...design, layers: [...design.layers, l] });
                  setSelected(l.id);
                }}
                aria-label="Add a layer"
                data-testid="sound-add-layer"
              >
                <option value="">Add a layer…</option>
                {(['procedural', 'traditional', 'sample'] as const).map((approach) => (
                  <optgroup
                    key={approach}
                    label={
                      approach === 'sample' ? 'Recorded' : `${approach[0]!.toUpperCase()}${approach.slice(1)}`
                    }
                  >
                    {SOURCE_KINDS.filter((k) => SOURCE_INFO[k].approach === approach).map((k) => (
                      <option key={k} value={k}>
                        {SOURCE_INFO[k].label}: {SOURCE_INFO[k].description}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            ) : null}
          </Card>

          <LayerInspector
            layer={layer}
            design={design}
            onLayer={setLayer}
            setParam={setParam}
            resources={project ? Object.values(project.docs.resources).filter((r) => r.kind === 'audio') : []}
            onRemove={
              design.layers.length > 1
                ? () => onChange({ ...design, layers: design.layers.filter((l) => l.id !== layer.id) })
                : undefined
            }
          />
        </div>

        <div className="min-w-0 space-y-4">
          <Card className="space-y-2 p-3" data-testid="perform-card">
            <p className="flex items-center gap-1.5 text-[13px] font-medium">
              <Wand2 className="size-4" /> Perform: {layer.name}
            </p>
            {shot ? (
              <video
                ref={video}
                src={shot.url}
                muted
                playsInline
                preload="metadata"
                className="w-full rounded"
                data-testid="perform-picture"
              />
            ) : null}
            <PerformPad
              design={design}
              layer={layer}
              synth={synth.current}
              onRecorded={onChange}
              onStart={() => {
                setPlaying(true);
                picture(true);
              }}
              onStop={() => {
                setPlaying(false);
                picture(false);
              }}
            />
          </Card>
          <MasterCard design={design} onChange={onChange} />
          {project ? (
            <PlaceCard design={design} project={project} placements={placements} stale={!!stale} />
          ) : null}
          {project ? <ReviewCard design={design} project={project} hash={hash} /> : null}
          {!project ? (
            <Card className="space-y-2 p-3" data-testid="lab-actions">
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  icon={<Download className="size-3.5" />}
                  onClick={async () => {
                    const r = await renderInWorker(design, { sampleRate: BOUNCE_RATE });
                    download(
                      new Blob([encodeWav(r.left, r.right, BOUNCE_RATE)], { type: 'audio/wav' }),
                      `${design.name}.wav`,
                    );
                  }}
                  data-testid="lab-download-wav"
                >
                  WAV
                </Button>
                <Button
                  size="sm"
                  icon={<Download className="size-3.5" />}
                  onClick={() =>
                    download(
                      new Blob([JSON.stringify(design, null, 2)], { type: 'application/json' }),
                      `${design.name}.json`,
                    )
                  }
                  data-testid="lab-download-json"
                >
                  JSON
                </Button>
                {onCopyToProject ? (
                  <Button
                    size="sm"
                    icon={<Copy className="size-3.5" />}
                    onClick={onCopyToProject}
                    data-testid="lab-copy"
                  >
                    Copy to project
                  </Button>
                ) : null}
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function LayerInspector({
  layer,
  design,
  onLayer,
  setParam,
  resources,
  onRemove,
}: {
  layer: SoundLayer;
  design: SoundDesign;
  onLayer: (l: SoundLayer) => void;
  setParam: (key: string, v: ParamValue | string) => void;
  resources: Resource[];
  onRemove?: () => void;
}) {
  const kind = layer.source.kind as SourceKind;
  const info = SOURCE_INFO[kind];
  const num = (v: string) => Number.parseFloat(v);
  return (
    <Card className="space-y-3 p-3" data-testid="layer-inspector" data-layer-id={layer.id} data-kind={kind}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Layer" className="min-w-32 flex-1">
          <Input
            value={layer.name}
            onChange={(e) => e.target.value && onLayer({ ...layer, name: e.target.value.slice(0, 80) })}
          />
        </Field>
        <Field label="Start (s)" className="w-24">
          <Input
            type="number"
            step={0.05}
            min={0}
            defaultValue={layer.start}
            key={`s${layer.id}${layer.start}`}
            onBlur={(e) => {
              const v = Math.max(0, Math.min(design.durationSec - 0.05, num(e.target.value)));
              if (Number.isFinite(v))
                onLayer({ ...layer, start: v, duration: Math.min(layer.duration, design.durationSec - v) });
            }}
            data-testid="layer-start"
          />
        </Field>
        <Field label="Length (s)" className="w-24">
          <Input
            type="number"
            step={0.05}
            min={0.01}
            defaultValue={layer.duration}
            key={`l${layer.id}${layer.duration}`}
            onBlur={(e) => {
              const v = Math.max(0.01, Math.min(design.durationSec - layer.start, num(e.target.value)));
              if (Number.isFinite(v)) onLayer({ ...layer, duration: v });
            }}
            data-testid="layer-length"
          />
        </Field>
        {onRemove ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-9"
            icon={<Trash2 className="size-3.5" />}
            onClick={onRemove}
            data-testid="layer-remove"
          >
            Remove
          </Button>
        ) : null}
      </div>
      <p className="text-[12px] text-muted">
        <Badge tone={info.approach === 'procedural' ? 'accent' : 'info'}>{info.approach}</Badge> {info.label}:{' '}
        {info.description}
      </p>
      {kind === 'sample' ? (
        <Field label="Audio of the project">
          <Select
            value={(layer.source as { resourceId?: string }).resourceId ?? ''}
            onChange={(e) => {
              const r = resources.find((x) => x.id === e.target.value);
              if (r)
                onLayer({
                  ...layer,
                  source: {
                    ...layer.source,
                    media: r.media,
                    resourceId: r.id,
                    in: 0,
                    out: r.media.durationSec ?? layer.duration,
                  },
                });
            }}
            data-testid="layer-sample"
          >
            <option value="">{resources.length ? 'Choose a sound…' : 'No audio in this project'}</option>
            {resources.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2" data-testid="layer-source">
        {SOURCE_PARAMS[kind].map((spec) => (
          <ParamControl
            key={spec.key}
            spec={spec}
            value={layer.source[spec.key]}
            onChange={(v) => setParam(spec.key, v)}
          />
        ))}
      </div>
      <div
        className="grid grid-cols-1 gap-x-4 gap-y-2 border-t border-border pt-3 sm:grid-cols-2"
        data-testid="layer-shaping"
      >
        <NumberControl
          spec={layerSpec('gainDb')}
          value={layer.gainDb}
          onChange={(v) => setParam('gainDb', v)}
        />
        <NumberControl spec={layerSpec('pan')} value={layer.pan} onChange={(v) => setParam('pan', v)} />
        {(['attack', 'decay', 'sustain', 'release'] as const).map((k) => (
          <NumberControl
            key={k}
            spec={layerSpec(k)}
            value={getLayerParam(layer, k) as number | undefined}
            onChange={(v) => setParam(k, v)}
          />
        ))}
        <NumberControl
          spec={layerSpec('drive')}
          value={layer.drive ?? 0}
          onChange={(v) => setParam('drive', v)}
        />
        {info.tonal || kind === 'sample' || kind === 'engine' ? (
          <>
            <NumberControl
              spec={layerSpec('pitchFrom')}
              value={layer.pitch?.from ?? 0}
              onChange={(v) => setParam('pitchFrom', v)}
            />
            <NumberControl
              spec={layerSpec('pitchTo')}
              value={layer.pitch?.to ?? 0}
              onChange={(v) => setParam('pitchTo', v)}
            />
          </>
        ) : null}
      </div>
      <div className="space-y-2 border-t border-border pt-3" data-testid="layer-filter">
        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={!!layer.filter}
            onChange={(e) =>
              onLayer(
                e.target.checked
                  ? {
                      ...layer,
                      filter: { type: 'lowpass', cutoff: 4000, resonance: 0.71, envAmount: 0, envDecay: 0.3 },
                    }
                  : (({ filter: _, ...rest }) => rest)(layer),
              )
            }
            className="accent-[var(--color-accent)]"
            data-testid="layer-filter-toggle"
          />
          Filter
        </label>
        {layer.filter ? (
          <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
            <Select
              value={layer.filter.type}
              onChange={(e) =>
                onLayer({ ...layer, filter: { ...layer.filter!, type: e.target.value as 'lowpass' } })
              }
              aria-label="Filter type"
              data-testid="layer-filter-type"
            >
              <option value="lowpass">Low-pass</option>
              <option value="highpass">High-pass</option>
              <option value="bandpass">Band-pass</option>
            </Select>
            <NumberControl
              spec={layerSpec('cutoff')}
              value={layer.filter.cutoff}
              onChange={(v) => setParam('cutoff', v)}
            />
            <NumberControl
              spec={layerSpec('resonance')}
              value={layer.filter.resonance}
              onChange={(v) => setParam('resonance', v)}
            />
            <NumberControl
              spec={layerSpec('envAmount')}
              value={layer.filter.envAmount}
              onChange={(v) => setParam('envAmount', v)}
            />
            <NumberControl
              spec={layerSpec('envDecay')}
              value={layer.filter.envDecay}
              onChange={(v) => setParam('envDecay', v)}
            />
          </div>
        ) : null}
      </div>
      {info.tonal ? <NotesEditor layer={layer} onLayer={onLayer} /> : null}
      {info.events ? <TriggersEditor layer={layer} onLayer={onLayer} /> : null}
    </Card>
  );
}

/** A tonal layer's notes: start, length, MIDI pitch and velocity (a small piano roll as a list). */
function NotesEditor({ layer, onLayer }: { layer: SoundLayer; onLayer: (l: SoundLayer) => void }) {
  const notes = layer.notes ?? [];
  const set = (next: NonNullable<SoundLayer['notes']>) =>
    onLayer({ ...layer, notes: next.length ? next : undefined });
  const field = (k: number, key: 'at' | 'dur' | 'pitch' | 'velocity', v: number) =>
    set(notes.map((n, i) => (i === k ? { ...n, [key]: v } : n)));
  return (
    <div className="space-y-1.5 border-t border-border pt-3" data-testid="layer-notes">
      <div className="flex items-center justify-between text-[12px] text-muted">
        <span>Notes {notes.length ? '' : '(none: it plays its frequency for the whole layer)'}</span>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-1.5"
          icon={<Plus className="size-3" />}
          onClick={() => {
            const last = notes.at(-1);
            const at = last ? Math.min(layer.duration - 0.05, last.at + last.dur) : 0;
            set([
              ...notes,
              { at, dur: Math.min(0.5, layer.duration - at), pitch: last?.pitch ?? 60, velocity: 0.8 },
            ]);
          }}
          data-testid="note-add"
        >
          Note
        </Button>
      </div>
      {notes.map((n, k) => (
        <div
          key={`${k}-${n.at}`}
          className="grid grid-cols-[repeat(4,minmax(0,1fr))_auto] gap-1"
          data-testid="note-row"
        >
          {(['at', 'dur', 'pitch', 'velocity'] as const).map((key) => (
            <Input
              key={key}
              type="number"
              step={key === 'pitch' ? 1 : 0.05}
              defaultValue={n[key]}
              aria-label={`Note ${k + 1} ${key}`}
              onBlur={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v !== n[key]) field(k, key, v);
              }}
            />
          ))}
          <Button
            size="sm"
            variant="ghost"
            className="h-9 px-1.5"
            onClick={() => set(notes.filter((_, i) => i !== k))}
            aria-label={`Remove note ${k + 1}`}
          >
            ×
          </Button>
        </div>
      ))}
    </div>
  );
}

/** An event layer's triggers: when its steps or hits fire (seconds from the layer's start). */
function TriggersEditor({ layer, onLayer }: { layer: SoundLayer; onLayer: (l: SoundLayer) => void }) {
  const triggers = layer.triggers ?? [];
  const [at, setAt] = useState('0.5');
  return (
    <div className="space-y-1.5 border-t border-border pt-3" data-testid="layer-triggers">
      <div className="text-[12px] text-muted">
        Triggers:{' '}
        {triggers.length ? triggers.map((t) => t.at.toFixed(2)).join(', ') : 'none (it fires on its own)'}
      </div>
      <div className="flex gap-1">
        <Input
          type="number"
          step={0.05}
          min={0}
          value={at}
          onChange={(e) => setAt(e.target.value)}
          aria-label="Trigger at (s)"
        />
        <Button
          size="sm"
          className="h-9 shrink-0"
          onClick={() => {
            const t = Math.min(layer.duration, Math.max(0, Number(at)));
            onLayer({
              ...layer,
              triggers: [...triggers, { at: t, velocity: 1 }].sort((a, b) => a.at - b.at),
            });
          }}
          data-testid="trigger-add"
        >
          Add
        </Button>
        {triggers.length ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-9 shrink-0"
            onClick={() => onLayer({ ...layer, triggers: undefined })}
            data-testid="trigger-clear"
          >
            Clear
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function MasterCard({ design, onChange }: { design: SoundDesign; onChange: (d: SoundDesign) => void }) {
  const m = design.master;
  return (
    <Card className="space-y-2 p-3" data-testid="sound-master">
      <p className="flex items-center gap-1.5 text-[13px] font-medium">
        <AudioWaveform className="size-4" /> Master
      </p>
      <NumberControl
        spec={masterSpec('gainDb')}
        value={m.gainDb}
        onChange={(v) => onChange(setMasterParam(design, 'gainDb', v as number))}
      />
      <NumberControl
        spec={masterSpec('reverbMix')}
        value={m.reverb?.mix ?? 0}
        onChange={(v) => onChange(setMasterParam(design, 'reverbMix', v as number))}
      />
      {m.reverb?.mix ? (
        <>
          <NumberControl
            spec={masterSpec('reverbSize')}
            value={m.reverb.size}
            onChange={(v) => onChange(setMasterParam(design, 'reverbSize', v as number))}
          />
          <NumberControl
            spec={masterSpec('reverbDamping')}
            value={m.reverb.damping}
            onChange={(v) => onChange(setMasterParam(design, 'reverbDamping', v as number))}
          />
        </>
      ) : null}
      <Field label="EQ">
        <Select
          value={eqPresetOf(m.eq) ?? (m.eq?.length ? 'custom' : '')}
          onChange={(e) => {
            const p = EQ_PRESETS.find((x) => x.id === e.target.value);
            onChange({ ...design, master: { ...m, eq: p ? p.bands : undefined } });
          }}
          data-testid="sound-master-eq"
        >
          <option value="">Off</option>
          {EQ_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          {m.eq?.length && !eqPresetOf(m.eq) ? <option value="custom">Custom</option> : null}
        </Select>
      </Field>
      <label className="flex items-center gap-2 text-[13px]">
        <input
          type="checkbox"
          checked={m.limit}
          onChange={(e) => onChange({ ...design, master: { ...m, limit: e.target.checked } })}
          className="accent-[var(--color-accent)]"
          data-testid="sound-master-limit"
        />
        Limiter at −1 dBFS
      </label>
    </Card>
  );
}

function PlaceCard({
  design,
  project,
  placements,
  stale,
}: {
  design: SoundDesign;
  project: DesignerProject;
  placements: AudioItem[];
  stale: boolean;
}) {
  const [at, setAt] = useState(String(placements[0]?.start ?? 0));
  const [busy, setBusy] = useState<'place' | 'update' | null>(null);
  const bounce = async () => {
    await project.flush();
    const r = await renderInWorker(design, { sampleRate: BOUNCE_RATE });
    return api.bounceSound(project.id, design.id, {
      wav: new Blob([encodeWav(r.left, r.right, BOUNCE_RATE)], { type: 'audio/wav' }),
      designHash: designHash(design),
    });
  };
  const run = async (what: 'place' | 'update') => {
    setBusy(what);
    try {
      await bounce();
      if (what === 'place') await api.placeSound(project.id, design.id, { at: Math.max(0, Number(at) || 0) });
      useUi
        .getState()
        .toast(
          what === 'place' ? `${design.name} placed in the cut` : `${design.name} updated in the cut`,
          'success',
        );
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="space-y-2 p-3" data-testid="sound-place">
      <p className="flex items-center gap-1.5 text-[13px] font-medium">
        <Sparkles className="size-4" /> In the cut
      </p>
      <div className="flex gap-1">
        <Input
          type="number"
          min={0}
          step={0.1}
          value={at}
          onChange={(e) => setAt(e.target.value)}
          aria-label="Place at (s)"
          data-testid="sound-place-at"
        />
        <Button
          size="sm"
          className="h-9 shrink-0"
          loading={busy === 'place'}
          onClick={() => void run('place')}
          data-testid="sound-bounce-place"
        >
          Bounce and place
        </Button>
      </div>
      {placements.length ? (
        <ul className="space-y-0.5 text-[12px]" data-testid="sound-placements">
          {placements.map((p) => (
            <li key={p.id} className="tabular">
              at {p.start.toFixed(2)} s on the Effects track
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12px] text-muted">Not in the cut yet.</p>
      )}
      {placements.length && stale ? (
        <Button
          size="sm"
          variant="primary"
          loading={busy === 'update'}
          onClick={() => void run('update')}
          data-testid="sound-update-cut"
        >
          Update in cut
        </Button>
      ) : null}
    </Card>
  );
}

function ReviewCard({
  design,
  project,
  hash,
}: {
  design: SoundDesign;
  project: DesignerProject;
  hash: string;
}) {
  const [busy, setBusy] = useState<'review' | 'refine' | 'apply' | null>(null);
  const jobs = project.jobs.filter(
    (j) =>
      (j.kind === 'sound.review' || j.kind === 'sound.refine') &&
      (j.params as { soundId?: string }).soundId === design.id,
  );
  const running = jobs.some((j) => !isTerminalJob(j));
  const review = design.reviews[0];
  const start = async (what: 'review' | 'refine') => {
    setBusy(what);
    try {
      await project.flush();
      if (what === 'review') await api.reviewSound(project.id, design.id);
      else await api.refineSound(project.id, design.id);
      useUi
        .getState()
        .toast(what === 'review' ? 'The audio-visual model is listening…' : 'Refining the sound…', 'info');
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(null);
    }
  };
  const apply = async (editIds?: string[]) => {
    if (!review) return;
    setBusy('apply');
    try {
      await project.flush();
      await api.applySoundEdits(project.id, design.id, { reviewId: review.id, editIds });
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="space-y-2 p-3" data-testid="sound-review">
      <p className="flex items-center gap-1.5 text-[13px] font-medium">
        <Ear className="size-4" /> Review
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          loading={busy === 'review'}
          disabled={!project.omni || running}
          title={
            project.omni
              ? 'The audio-visual model watches it where it plays'
              : 'No audio-visual model on this server'
          }
          onClick={() => void start('review')}
          data-testid="sound-review-start"
        >
          Review
        </Button>
        <Button
          size="sm"
          loading={busy === 'refine'}
          disabled={!project.omni || running}
          title="Review, apply the edits and bounce again, until it scores 8"
          onClick={() => void start('refine')}
          data-testid="sound-refine-start"
        >
          Refine
        </Button>
      </div>
      {jobs
        .filter((j) => !isTerminalJob(j))
        .map((j) => (
          <JobRow key={j.id} job={j} projectId={project.id} />
        ))}
      {review ? (
        <div className="space-y-2" data-testid="sound-review-result" data-overall={review.overall}>
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <Badge tone={review.overall >= 8 ? 'success' : review.overall >= 6 ? 'warning' : 'danger'}>
              {review.overall}/10
            </Badge>
            {(['fit', 'sync', 'realism', 'mix'] as const).map((k) => (
              <span key={k} className="text-muted">
                {k} {review.scores[k]}
              </span>
            ))}
            {review.designHash !== hash ? <Badge tone="neutral">of an earlier version</Badge> : null}
          </div>
          {review.summary ? <p className="text-[12px]">{review.summary}</p> : null}
          {review.issues.length ? (
            <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-muted">
              {review.issues.map((i) => (
                <li key={`${i.title}-${i.at}`}>
                  {i.at !== null ? `${i.at.toFixed(1)} s: ` : ''}
                  {i.title}
                  {i.detail ? `: ${i.detail}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
          {review.edits.length ? (
            <ul className="space-y-1" data-testid="sound-edits">
              {review.edits.map((e) => (
                <li
                  key={e.id}
                  className="flex items-center justify-between gap-2 text-[12px]"
                  data-testid="sound-edit"
                  data-applied={e.applied}
                >
                  <span className="min-w-0">
                    <span className="font-medium">
                      {e.layer === 'master'
                        ? 'master'
                        : (design.layers.find((l) => l.id === e.layer)?.name ?? e.layer)}{' '}
                      {e.param} → {e.value}
                    </span>
                    {e.reason ? <span className="text-muted"> · {e.reason}</span> : null}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5"
                    disabled={e.applied || busy === 'apply'}
                    onClick={() => void apply([e.id])}
                    data-testid="sound-edit-apply"
                  >
                    {e.applied ? 'Applied' : 'Apply'}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {review.edits.some((e) => !e.applied) ? (
            <Button
              size="sm"
              variant="primary"
              loading={busy === 'apply'}
              onClick={() => void apply()}
              data-testid="sound-edits-apply-all"
            >
              Apply all
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-[12px] text-muted">
          The audio-visual model watches the sound in its shot and suggests edits.
        </p>
      )}
    </Card>
  );
}
