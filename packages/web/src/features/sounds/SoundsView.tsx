import {
  newId,
  type ProjectSummary,
  SOUND_PRESETS,
  type SoundDesign,
  SoundDesignSchema,
  soundFromPreset,
} from '@rideo/shared';
import { ArrowLeft, AudioWaveform, Library, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Badge, Button, Card, cx, EmptyState, PRESSED, Select } from '../../components/ui';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';
import { useProject } from '../../store/project';
import { reportError, useUi } from '../../store/ui';
import { draftKey, LAB, shown, useSoundDrafts } from './drafts';
import { SYNTH_WORKLET_URL } from './engine/live';
import { RENDER_WORKER_URL } from './engine/render';
import { FreesoundPanel } from './FreesoundPanel';
import { SoundDesigner } from './SoundDesigner';

/** Presets grouped by approach, for the New sound menu. */
function PresetSelect({ onPick, testid }: { onPick: (id: string) => void; testid: string }) {
  const groups: [string, string][] = [
    ['procedural', 'Procedural'],
    ['traditional', 'Traditional'],
    ['layered', 'Layered'],
  ];
  return (
    <Select
      value=""
      onChange={(e) => e.target.value && onPick(e.target.value)}
      aria-label="New sound"
      data-testid={testid}
    >
      <option value="">New sound from…</option>
      {groups.map(([approach, label]) => (
        <optgroup key={approach} label={label}>
          {SOUND_PRESETS.filter((p) => p.approach === approach).map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

function SoundList({
  sounds,
  selected,
  onSelect,
  onDelete,
  status,
}: {
  sounds: SoundDesign[];
  selected: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  status: (id: string) => string | undefined;
}) {
  return (
    <ul className="space-y-1" data-testid="sound-list">
      {sounds.map((s) => (
        <li key={s.id} className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSelect(s.id)}
            className={cx(
              'flex min-w-0 flex-1 items-center gap-2 rounded border px-2 py-1.5 text-left text-[13px]',
              s.id === selected ? 'border-accent' : 'border-border',
            )}
            data-testid="sound-row"
            data-sound-id={s.id}
          >
            <AudioWaveform className="size-3.5 shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">{s.name}</span>
            {status(s.id) === 'offline' ? <Badge tone="warning">unsaved</Badge> : null}
            {s.bounce ? <Badge tone="neutral">in cut</Badge> : null}
          </button>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 px-1.5"
            onClick={() => onDelete(s.id)}
            aria-label={`Delete ${s.name}`}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The project's Sounds view (docs/design/sound-design.md#surfaces): its sound designs, each opened in the designer.
 * Changes go into the browser first and are saved to the project a second later (offline too).
 */
export function SoundsView() {
  const projectId = useProject((s) => s.projectId)!;
  const docs = useProject((s) => s.docs)!;
  const jobs = useProject((s) => s.jobs);
  const cfg = useConfig();
  const drafts = useSoundDrafts((s) => s.drafts);
  const status = useSoundDrafts((s) => s.status);
  const { load, edit, discard, flush } = useSoundDrafts.getState();
  const [selected, setSelected] = useState<string | null>(null);
  // Designs, or recorded sounds from Freesound (docs/design/freesound.md#in-the-studio); `?tab=freesound` opens it
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'freesound' ? 'freesound' : 'designs';
  const setTab = (next: 'designs' | 'freesound') =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        if (next === 'freesound') out.set('tab', 'freesound');
        else out.delete('tab');
        return out;
      },
      { replace: true },
    );
  useEffect(() => {
    void load(projectId);
  }, [projectId, load]);
  const sounds = useMemo(() => {
    const byId = new Map(Object.values(docs.sounds).map((s) => [s.id, s]));
    for (const d of Object.values(drafts))
      if (d.scope === projectId && !byId.has(d.id)) byId.set(d.id, d.design);
    return [...byId.values()]
      .map((s) => shown(docs.sounds[s.id], drafts[draftKey(projectId, s.id)])!)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [docs.sounds, drafts, projectId]);
  const current = sounds.find((s) => s.id === selected) ?? sounds[0];

  const create = (preset: string) => {
    const now = new Date().toISOString();
    const d = soundFromPreset(preset, { id: newId('sound'), now, seed: Math.floor(Math.random() * 2 ** 31) });
    edit(projectId, d, { isNew: true });
    setSelected(d.id);
  };
  const remove = async (id: string) => {
    try {
      if (docs.sounds[id]) await api.deleteSound(projectId, id);
      discard(projectId, id);
      if (selected === id) setSelected(null);
    } catch (err) {
      reportError(err);
    }
  };

  return (
    <div className="space-y-4 p-4" data-testid="sounds-view">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <AudioWaveform className="size-5" /> Sounds
        </h2>
        <div className="w-64 max-w-full">
          <PresetSelect onPick={create} testid="sound-new" />
        </div>
        <Link to="/lab" className="text-[13px] text-muted hover:text-text" data-testid="sounds-lab-link">
          Sound lab
        </Link>
      </div>
      <div className="flex gap-1" role="tablist" aria-label="Sounds">
        <Button
          size="sm"
          role="tab"
          aria-selected={tab === 'designs'}
          className={cx(tab === 'designs' && PRESSED)}
          icon={<AudioWaveform className="size-3.5" />}
          onClick={() => setTab('designs')}
          data-testid="sounds-tab-designs"
        >
          Designs
        </Button>
        <Button
          size="sm"
          role="tab"
          aria-selected={tab === 'freesound'}
          className={cx(tab === 'freesound' && PRESSED)}
          icon={<Library className="size-3.5" />}
          onClick={() => setTab('freesound')}
          data-testid="sounds-tab-freesound"
        >
          Freesound
        </Button>
      </div>
      {tab === 'freesound' ? (
        <FreesoundPanel projectId={projectId} docs={docs} enabled={!!cfg?.features.freesound} />
      ) : !sounds.length ? (
        <EmptyState icon={<AudioWaveform className="size-8" />} title="No sounds yet">
          Start from a preset: a procedural model (wind, rain, fire, footsteps, an engine…), a synth, or a
          layered hit. It plays and renders in this browser, offline too.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[240px_minmax(0,1fr)]">
          <Card className="h-fit p-2">
            <SoundList
              sounds={sounds}
              selected={current?.id ?? null}
              onSelect={setSelected}
              onDelete={(id) => void remove(id)}
              status={(id) => status[draftKey(projectId, id)]?.state}
            />
          </Card>
          {current ? (
            <SoundDesigner
              key={current.id}
              design={current}
              onChange={(d) => edit(projectId, d)}
              saveState={status[draftKey(projectId, current.id)]}
              project={{
                id: projectId,
                docs,
                jobs: Object.values(jobs),
                omni: !!cfg?.features.omni,
                flush: () => flush(projectId),
              }}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * The Sound lab (docs/design/sound-design.md#offline): the designer with the browser's store only. It needs no project,
 * server or account, so it opens offline from the app shell.
 */
export function LabPage() {
  const drafts = useSoundDrafts((s) => s.drafts);
  const { load, edit, discard } = useSoundDrafts.getState();
  const [selected, setSelected] = useState<string | null>(null);
  const [copying, setCopying] = useState<ProjectSummary[] | null>(null);
  useEffect(() => {
    void load(LAB);
  }, [load]);
  const sounds = Object.values(drafts)
    .filter((d) => d.scope === LAB)
    .map((d) => d.design)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const current = sounds.find((s) => s.id === selected) ?? sounds[0];
  const create = (preset: string) => {
    const d = soundFromPreset(preset, {
      id: newId('sound'),
      now: new Date().toISOString(),
      seed: Math.floor(Math.random() * 2 ** 31),
    });
    edit(LAB, d);
    setSelected(d.id);
  };
  const copyTo = async (projectId: string) => {
    if (!current) return;
    try {
      const design = SoundDesignSchema.parse({ ...current, id: newId('sound'), bounce: null, reviews: [] });
      await api.createSound(projectId, { design });
      useUi.getState().toast(`${current.name} copied to the project`, 'success');
      setCopying(null);
    } catch (err) {
      reportError(err);
    }
  };
  return (
    <div className="min-h-full space-y-4 p-4" data-testid="sound-lab">
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/" className="rounded p-1.5 text-muted hover:text-text" aria-label="Back to the studio">
          <ArrowLeft className="size-4" />
        </Link>
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <AudioWaveform className="size-5" /> Sound lab
        </h1>
        <div className="w-64 max-w-full">
          <PresetSelect onPick={create} testid="lab-new" />
        </div>
        <span className="text-[12px] text-muted">Kept in this browser; works offline.</span>
      </div>
      {copying ? (
        <Card className="flex flex-wrap items-center gap-2 p-3" data-testid="lab-copy-target">
          <span className="text-[13px]">Copy to</span>
          <Select
            value=""
            onChange={(e) => e.target.value && void copyTo(e.target.value)}
            aria-label="Project"
          >
            <option value="">a project…</option>
            {copying.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </Select>
          <Button size="sm" variant="ghost" onClick={() => setCopying(null)}>
            Cancel
          </Button>
        </Card>
      ) : null}
      {!sounds.length ? (
        <EmptyState icon={<Plus className="size-8" />} title="Make a sound">
          Pick a preset to start. Everything plays and renders in this browser.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[240px_minmax(0,1fr)]">
          <Card className="h-fit p-2">
            <SoundList
              sounds={sounds}
              selected={current?.id ?? null}
              onSelect={setSelected}
              onDelete={(id) => discard(LAB, id)}
              status={() => 'local'}
            />
          </Card>
          {current ? (
            <SoundDesigner
              key={current.id}
              design={current}
              onChange={(d) => edit(LAB, d)}
              saveState={{ state: 'local' }}
              onCopyToProject={() =>
                void api
                  .projects()
                  .then(setCopying)
                  .catch(() =>
                    useUi.getState().toast('The studio cannot be reached: copy when you are online', 'error'),
                  )
              }
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * Fetches the engine's worker and worklet once, so the service worker keeps them with this chunk and the Sound lab
 * opens and renders with no connection (docs/design/sound-design.md#offline).
 */
export async function warmOffline(): Promise<void> {
  await Promise.all([RENDER_WORKER_URL, SYNTH_WORKLET_URL].map((u) => fetch(u).catch(() => undefined)));
}
