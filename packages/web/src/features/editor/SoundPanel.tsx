import {
  type AudioItem,
  type EnvelopePoint,
  EQ_BAND_TYPES,
  EQ_PRESETS,
  type EqBand,
  envelopeGainAt,
  eqPresetOf,
  gainToDb,
  type ItemAudioPatch,
  isolatedCovers,
  isTerminalJob,
  itemEnd,
  MAX_EQ_BANDS,
  sourceTimeAt,
  type TimelineOp,
  type VideoItem,
} from '@rideo/shared';
import { AudioWaveform, Mic, Plus, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { JobRow } from '../../components/JobProgress';
import { Badge, Button, Field, Input, Select } from '../../components/ui';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';
import { useProject } from '../../store/project';
import { reportError, useUi } from '../../store/ui';

type Apply = (ops: TimelineOp[]) => void;

const BAND_LABELS: Record<EqBand['type'], string> = {
  highpass: 'High-pass',
  lowpass: 'Low-pass',
  lowshelf: 'Low shelf',
  highshelf: 'High shelf',
  peaking: 'Peak',
};
const CHANNELS = [
  { id: 'stereo', label: 'Stereo' },
  { id: 'mono', label: 'Mono (both sides)' },
  { id: 'left', label: 'Left channel only' },
  { id: 'right', label: 'Right channel only' },
  { id: 'swap', label: 'Swap left and right' },
] as const;
/** Keyframe levels at or under this are silence. */
const FLOOR_DB = -60;

const round = (v: number, step = 0.1) => Math.round(v / step) * step;
const dbLabel = (gain: number) => (gain <= 0 ? '−∞ dB' : `${round(gainToDb(gain)).toFixed(1)} dB`);
const num = (v: string) => Number.parseFloat(v);

/** Whether an item has a sound of its own the inspector can edit. */
export function hasEditableSound(item: VideoItem | AudioItem): boolean {
  if (item.source.media.hasAudio === false || item.source.media.mime.startsWith('image/')) return false;
  return !(item.kind === 'video' && item.freeze);
}

/**
 * The inspector's Sound section (docs/design/audio-editing.md#surfaces): clip gain, pan, channels, EQ, volume keyframes
 * at the playhead, the fade curve, loudness matching and voice isolation.
 */
export function SoundSection({
  item,
  time,
  apply,
}: {
  item: VideoItem | AudioItem;
  time: number;
  apply: Apply;
}) {
  const projectId = useProject((s) => s.projectId);
  const allJobs = useProject((s) => s.jobs);
  const cfg = useConfig();
  const [busy, setBusy] = useState<'match' | 'isolate' | null>(null);
  const audio = item.audio ?? {};
  const set = (patch: ItemAudioPatch) => apply([{ op: 'set_audio', itemId: item.id, audio: patch }]);
  const jobs = useMemo(
    () =>
      Object.values(allJobs).filter(
        (j) =>
          (j.kind === 'audio.isolate' && (j.params as { itemId?: string }).itemId === item.id) ||
          (j.kind === 'audio.match' &&
            ((j.params as { itemIds?: string[] }).itemIds ?? []).includes(item.id)),
      ),
    [allJobs, item.id],
  );
  const running = (kind: string) => jobs.some((j) => j.kind === kind && !isTerminalJob(j));
  const run = async (what: 'match' | 'isolate') => {
    if (!projectId) return;
    setBusy(what);
    try {
      if (what === 'match') await api.matchLoudness(projectId, { itemIds: [item.id] });
      else await api.isolateVoice(projectId, item.id);
      useUi.getState().toast(what === 'match' ? 'Measuring the loudness…' : 'Isolating the voice…', 'info');
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(null);
    }
  };

  // Volume keyframes at the playhead, in source seconds (docs/design/audio-editing.md#volume-keyframes)
  const points = audio.envelope?.points ?? [];
  const at = Math.round(sourceTimeAt(item, time) * 1000) / 1000;
  const inside = time >= item.start && time <= itemEnd(item);
  const here = points.findIndex((p) => Math.abs(p.at - at) < 0.02);
  const speed = item.kind === 'video' ? item.speed : 1;
  const timelineOf = (p: EnvelopePoint) => item.start + (p.at - item.in) / speed;
  const setPoints = (next: EnvelopePoint[]) => set({ envelope: next.length ? { points: next } : null });
  const [level, setLevel] = useState<string>('');
  const levelNow = envelopeGainAt(points, at);
  const setKeyframe = () => {
    const db = level.trim() === '' ? gainToDb(levelNow) : num(level);
    const gain = !Number.isFinite(db) || db <= FLOOR_DB ? 0 : Math.min(4, 10 ** (db / 20));
    setPoints([...points.filter((_, k) => k !== here), { at, gain: Math.round(gain * 10000) / 10000 }]);
    setLevel('');
  };

  const bands = audio.eq ?? [];
  const preset = eqPresetOf(bands);
  const setBands = (next: EqBand[]) => set({ eq: next.length ? next : null });
  const setBand = (k: number, patch: Partial<EqBand>) =>
    setBands(bands.map((b, i) => (i === k ? clean({ ...b, ...patch }) : b)));
  const covers = isolatedCovers(item);
  const isolation = cfg?.features.isolation ?? null;

  return (
    <div className="space-y-2 border-t border-border pt-3" data-testid="sound-section">
      <div className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted uppercase">
        <AudioWaveform className="size-3.5" />
        Sound
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Clip gain (dB)">
          <Input
            type="number"
            min={-30}
            max={30}
            step={0.5}
            defaultValue={audio.gainDb ?? 0}
            key={`g${audio.gainDb}`}
            onBlur={(e) => {
              const v = Math.max(-30, Math.min(30, num(e.target.value)));
              if (Number.isFinite(v) && v !== (audio.gainDb ?? 0)) set({ gainDb: v === 0 ? null : v });
            }}
            data-testid="sound-gain"
          />
        </Field>
        <Field label="Pan (L −100 … 100 R)">
          <div className="flex gap-1">
            <Input
              type="number"
              min={-100}
              max={100}
              step={5}
              defaultValue={Math.round((audio.pan ?? 0) * 100)}
              key={`p${audio.pan}`}
              onBlur={(e) => {
                const v = Math.max(-100, Math.min(100, num(e.target.value))) / 100;
                if (Number.isFinite(v) && v !== (audio.pan ?? 0)) set({ pan: v === 0 ? null : v });
              }}
              data-testid="sound-pan"
            />
            <Button
              size="sm"
              variant="ghost"
              className="h-9 shrink-0 px-2"
              disabled={!audio.pan}
              onClick={() => set({ pan: null })}
              data-testid="sound-pan-center"
            >
              C
            </Button>
          </div>
        </Field>
        <Field label="Channels">
          <Select
            value={audio.channels ?? 'stereo'}
            onChange={(e) =>
              set({
                channels:
                  e.target.value === 'stereo' ? null : (e.target.value as (typeof CHANNELS)[number]['id']),
              })
            }
            data-testid="sound-channels"
          >
            {CHANNELS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Fade curve">
          <Select
            value={audio.fadeCurve ?? 'linear'}
            onChange={(e) => set({ fadeCurve: e.target.value === 'linear' ? null : 'equal_power' })}
            data-testid="sound-curve"
          >
            <option value="linear">Linear</option>
            <option value="equal_power">Equal power</option>
          </Select>
        </Field>
      </div>
      {audio.match ? (
        <p className="text-[12px] text-muted" data-testid="sound-match-note">
          Measured {audio.match.lufs.toFixed(1)} LUFS, matched to {audio.match.targetLufs} LUFS.
        </p>
      ) : null}

      <div className="space-y-1.5" data-testid="sound-eq">
        <div className="flex items-center gap-1.5 text-[12px] text-muted">
          <SlidersHorizontal className="size-3.5" /> EQ
        </div>
        <Select
          value={preset ?? (bands.length ? 'custom' : '')}
          onChange={(e) => {
            const p = EQ_PRESETS.find((x) => x.id === e.target.value);
            if (p) setBands(p.bands);
            else if (e.target.value === '') setBands([]);
          }}
          aria-label="EQ preset"
          data-testid="sound-eq-preset"
        >
          <option value="">Off</option>
          {EQ_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          {bands.length && !preset ? <option value="custom">Custom</option> : null}
        </Select>
        {bands.map((band, k) => (
          <div
            key={k}
            className="grid grid-cols-[1fr_1fr_1fr_1fr_auto] items-center gap-1"
            data-testid="sound-eq-band"
          >
            <Select
              value={band.type}
              onChange={(e) => setBand(k, { type: e.target.value as EqBand['type'] })}
              aria-label={`Band ${k + 1} type`}
              className="px-1 text-[12px]"
            >
              {EQ_BAND_TYPES.map((t) => (
                <option key={t} value={t}>
                  {BAND_LABELS[t]}
                </option>
              ))}
            </Select>
            <Input
              type="number"
              min={20}
              max={20000}
              defaultValue={band.freq}
              key={`f${k}${band.freq}`}
              onBlur={(e) => {
                const v = Math.max(20, Math.min(20_000, num(e.target.value)));
                if (Number.isFinite(v) && v !== band.freq) setBand(k, { freq: v });
              }}
              aria-label={`Band ${k + 1} frequency (Hz)`}
              title="Frequency (Hz)"
              data-testid="sound-band-freq"
            />
            <Input
              type="number"
              min={-24}
              max={24}
              step={0.5}
              disabled={band.type === 'highpass' || band.type === 'lowpass'}
              defaultValue={band.gainDb ?? 0}
              key={`d${k}${band.gainDb}`}
              onBlur={(e) => {
                const v = Math.max(-24, Math.min(24, num(e.target.value)));
                if (Number.isFinite(v) && v !== (band.gainDb ?? 0)) setBand(k, { gainDb: v });
              }}
              aria-label={`Band ${k + 1} gain (dB)`}
              title="Gain (dB)"
              data-testid="sound-band-gain"
            />
            <Input
              type="number"
              min={0.1}
              max={18}
              step={0.1}
              defaultValue={band.q ?? (band.type === 'peaking' ? 1 : Math.round(Math.SQRT1_2 * 1000) / 1000)}
              key={`q${k}${band.q}`}
              onBlur={(e) => {
                const v = Math.max(0.1, Math.min(18, num(e.target.value)));
                if (Number.isFinite(v) && v !== band.q) setBand(k, { q: v });
              }}
              aria-label={`Band ${k + 1} Q`}
              title="Q"
            />
            <Button
              size="sm"
              variant="ghost"
              className="h-8 px-1.5"
              onClick={() => setBands(bands.filter((_, i) => i !== k))}
              aria-label={`Remove band ${k + 1}`}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        ))}
        {bands.length < MAX_EQ_BANDS ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-7"
            icon={<Plus className="size-3.5" />}
            onClick={() => setBands([...bands, { type: 'peaking', freq: 1000, gainDb: 0 }])}
            data-testid="sound-eq-add"
          >
            Add band
          </Button>
        ) : null}
      </div>

      <div className="space-y-1.5" data-testid="sound-keyframes">
        <div className="text-[12px] text-muted">Volume keyframes</div>
        <div className="flex gap-1">
          <Input
            type="number"
            step={0.5}
            max={12}
            value={level}
            placeholder={dbLabel(levelNow)}
            onChange={(e) => setLevel(e.target.value)}
            aria-label="Level at the playhead (dB)"
            data-testid="sound-keyframe-level"
          />
          <Button
            size="sm"
            variant="primary"
            className="h-9 shrink-0"
            disabled={!inside}
            onClick={setKeyframe}
            data-testid="sound-keyframe-set"
          >
            {here >= 0 ? 'Update keyframe' : 'Set keyframe'}
          </Button>
        </div>
        {points.length ? (
          <ul className="space-y-0.5 text-[12px]">
            {points.map((p, k) => (
              <li
                key={`${p.at}-${k}`}
                className="flex items-center justify-between gap-2"
                data-testid="sound-keyframe-row"
              >
                <span className="tabular">
                  {timelineOf(p).toFixed(2)} s · {dbLabel(p.gain)}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5"
                  onClick={() => setPoints(points.filter((_, i) => i !== k))}
                  aria-label={`Remove the keyframe at ${timelineOf(p).toFixed(2)} s`}
                  data-testid="sound-keyframe-remove"
                >
                  <X className="size-3" />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {points.length ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-7"
            onClick={() => setPoints([])}
            data-testid="sound-keyframes-clear"
          >
            Clear keyframes
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
        <Button
          size="sm"
          icon={<AudioWaveform className="size-3.5" />}
          loading={busy === 'match' || running('audio.match')}
          onClick={() => void run('match')}
          title="Measure this item and set its clip gain to the target loudness"
          data-testid="sound-match"
        >
          Match loudness
        </Button>
        {audio.isolated ? (
          <>
            <Badge tone={covers ? 'success' : 'warning'} testid="sound-isolated-badge">
              {covers ? 'voice isolated' : 'isolated voice out of range'}
            </Badge>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => set({ isolated: null })}
              data-testid="sound-original"
            >
              Use the original
            </Button>
          </>
        ) : null}
        {!audio.isolated || !covers ? (
          <Button
            size="sm"
            icon={<Mic className="size-3.5" />}
            loading={busy === 'isolate' || running('audio.isolate')}
            disabled={!isolation}
            title={isolation ? 'Keep the voice without what is under it' : 'No voice isolator on this server'}
            onClick={() => void run('isolate')}
            data-testid="sound-isolate"
          >
            {audio.isolated ? 'Isolate again' : 'Isolate voice'}
          </Button>
        ) : null}
        {item.audio ? (
          <Button
            size="sm"
            variant="ghost"
            icon={<RotateCcw className="size-3.5" />}
            onClick={() => apply([{ op: 'set_audio', itemId: item.id, audio: null }])}
            data-testid="sound-reset"
          >
            Reset sound
          </Button>
        ) : null}
      </div>
      {projectId
        ? jobs
            .filter((j) => !isTerminalJob(j))
            .map((j) => <JobRow key={j.id} job={j} projectId={projectId} />)
        : null}
    </div>
  );
}

/** A band without the fields its type does not use. */
function clean(band: EqBand): EqBand {
  const out: EqBand = { type: band.type, freq: band.freq };
  if (band.type !== 'highpass' && band.type !== 'lowpass') out.gainDb = band.gainDb ?? 0;
  if (band.q !== undefined) out.q = band.q;
  return out;
}
