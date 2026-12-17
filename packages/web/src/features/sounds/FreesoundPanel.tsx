import {
  creditsText,
  FREESOUND_KIND_SPECS,
  FREESOUND_KINDS,
  FREESOUND_LICENSES,
  type FreesoundKind,
  type FreesoundLicenseId,
  type FreesoundSort,
  type FreesoundSound,
  licenseShort,
  type ProjectDocs,
  stockCredits,
} from '@rideo/shared';
import { ArrowLeft, Copy, Library, Pause, Play, Plus, Repeat, Search } from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Card, EmptyState, Field, Input, Select } from '../../components/ui';
import { api, type FreesoundSearchResult, freesoundPreviewUrl } from '../../lib/api';
import { reportError, useUi } from '../../store/ui';
import {
  EMPTY_FREESOUND_FORM,
  type FreesoundForm,
  formatLength,
  freesoundSearchParams,
  type PlaceForm,
  placeFormFor,
  placeRequest,
  trackFor,
} from './freesound';

const SORT_LABELS: Record<FreesoundSort, string> = {
  relevance: 'Best match',
  downloads: 'Most downloaded',
  rating: 'Best rated',
  newest: 'Newest',
  shortest: 'Shortest',
  longest: 'Longest',
};

/** The place form of one result: at, length, fill, gain. */
function PlaceRow({
  sound,
  kind,
  onPlace,
  onCancel,
}: {
  sound: FreesoundSound;
  kind: FreesoundKind;
  onPlace: (form: PlaceForm) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState(() => placeFormFor(sound, kind));
  const [busy, setBusy] = useState(false);
  const check = placeRequest(sound, kind, form);
  return (
    <div
      className="mt-2 flex flex-wrap items-end gap-2 rounded-[var(--radius-control)] bg-surface-2 p-2"
      data-testid="freesound-place-form"
    >
      <Field label="At (s)" className="w-24">
        <Input
          inputMode="decimal"
          value={form.at}
          onChange={(e) => setForm({ ...form, at: e.target.value })}
          data-testid="freesound-at"
        />
      </Field>
      <Field label="Length (s)" className="w-24">
        <Input
          inputMode="decimal"
          placeholder={formatLength(sound.durationSec)}
          value={form.length}
          onChange={(e) => setForm({ ...form, length: e.target.value })}
          data-testid="freesound-length"
        />
      </Field>
      <Field label="Gain (dB)" className="w-24">
        <Input
          inputMode="decimal"
          value={form.gainDb}
          onChange={(e) => setForm({ ...form, gainDb: e.target.value })}
          data-testid="freesound-gain"
        />
      </Field>
      <label className="flex h-9 items-center gap-1.5 text-[13px]">
        <input
          type="checkbox"
          checked={form.fill}
          onChange={(e) => setForm({ ...form, fill: e.target.checked })}
          className="size-4 accent-[var(--color-accent)]"
          data-testid="freesound-fill"
        />
        <Repeat className="size-3.5" /> Fill
      </label>
      <Button
        variant="primary"
        size="sm"
        loading={busy}
        disabled={!check.ok}
        title={check.ok ? `On the ${trackFor(kind, sound)} track` : check.error}
        onClick={async () => {
          setBusy(true);
          try {
            await onPlace(form);
          } finally {
            setBusy(false);
          }
        }}
        data-testid="freesound-place"
      >
        Place on {trackFor(kind, sound)}
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      {!check.ok ? <p className="w-full text-[12px] text-danger">{check.error}</p> : null}
    </div>
  );
}

function ResultRow({
  sound,
  kind,
  playing,
  placing,
  onPlay,
  onAdd,
  onSimilar,
  onPlace,
  onCancel,
}: {
  sound: FreesoundSound;
  kind: FreesoundKind;
  playing: boolean;
  placing: boolean;
  onPlay: () => void;
  onAdd: () => void;
  onSimilar: () => void;
  onPlace: (form: PlaceForm) => Promise<void>;
  onCancel: () => void;
}) {
  return (
    <li
      className="border-b border-border px-1 py-2 last:border-b-0"
      data-testid="freesound-result"
      data-id={sound.id}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          icon={playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          onClick={onPlay}
          aria-label={playing ? `Stop ${sound.name}` : `Play ${sound.name}`}
          data-testid="freesound-play"
          data-playing={playing ? 'true' : 'false'}
        />
        <div className="min-w-0 flex-1">
          <a
            href={sound.url}
            target="_blank"
            rel="noreferrer"
            className="block truncate font-medium hover:underline"
            title={sound.description || sound.name}
          >
            {sound.name}
          </a>
          <div className="truncate text-[12px] text-muted">
            {sound.author} · {formatLength(sound.durationSec)}
            {sound.tags.length ? ` · ${sound.tags.slice(0, 5).join(', ')}` : ''}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Badge
            tone={sound.license.id === 'cc0' ? 'success' : 'neutral'}
            title={sound.license.url}
            testid="freesound-license"
          >
            {licenseShort(sound.license)}
          </Badge>
          {sound.loopable ? <Badge tone="info">loop</Badge> : null}
          {sound.bpm ? <Badge>{Math.round(sound.bpm)} bpm</Badge> : null}
          {sound.inProject ? (
            <Badge tone="accent" testid="freesound-in-project">
              in project
            </Badge>
          ) : null}
        </div>
        <div className="flex gap-1">
          <Button size="sm" icon={<Plus className="size-3.5" />} onClick={onAdd} data-testid="freesound-add">
            Add to cut
          </Button>
          <Button size="sm" variant="ghost" onClick={onSimilar} data-testid="freesound-similar">
            More like this
          </Button>
        </div>
      </div>
      {placing ? <PlaceRow sound={sound} kind={kind} onPlace={onPlace} onCancel={onCancel} /> : null}
    </li>
  );
}

/**
 * The Sounds view's Freesound tab (docs/design/freesound.md#in-the-studio): search recorded sounds, hear them through
 * the studio, place them on the cut (filled for beds and loops), and the cut's credits.
 */
export function FreesoundPanel({
  projectId,
  docs,
  enabled,
}: {
  projectId: string;
  docs: ProjectDocs;
  enabled: boolean;
}) {
  const [form, setForm] = useState<FreesoundForm>(EMPTY_FREESOUND_FORM);
  const [result, setResult] = useState<FreesoundSearchResult | null>(null);
  const [like, setLike] = useState<FreesoundSound | null>(null);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState<number | null>(null);
  const [placing, setPlacing] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const licenses: FreesoundLicenseId[] = docs.project.settings.freesound?.licenses ?? ['cc0', 'by'];
  const credits = useMemo(
    () => stockCredits(docs.timeline, docs.resources, docs.sounds),
    [docs.timeline, docs.resources, docs.sounds],
  );
  useEffect(
    () => () => {
      audio.current?.pause();
    },
    [],
  );

  if (!enabled)
    return (
      <div data-testid="freesound-off">
        <EmptyState icon={<Library className="size-8" />} title="Freesound is off">
          Set a Freesound API key in{' '}
          <Link to="/settings" className="text-accent underline">
            Settings → Sound library
          </Link>{' '}
          to search recorded effects, ambiences and music here (free keys are for non-commercial use).
        </EmptyState>
      </div>
    );

  const run = async (page = 1) => {
    setBusy(true);
    try {
      const next = await api.freesoundSearch(freesoundSearchParams(form, projectId, page));
      setLike(null);
      setResult(page > 1 && result ? { ...next, results: [...result.results, ...next.results] } : next);
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(1);
  };
  const similar = async (sound: FreesoundSound) => {
    setBusy(true);
    try {
      const page = await api.freesoundSimilar(sound.id);
      setLike(sound);
      setResult({ ...page, filter: '', licenses });
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };
  const play = (sound: FreesoundSound) => {
    if (!audio.current) {
      audio.current = new Audio();
      audio.current.addEventListener('ended', () => setPlaying(null));
    }
    if (playing === sound.id) {
      audio.current.pause();
      setPlaying(null);
      return;
    }
    audio.current.src = freesoundPreviewUrl(sound.id);
    setPlaying(sound.id);
    audio.current.play().catch(() => setPlaying(null));
  };
  const place = async (sound: FreesoundSound, placeForm: PlaceForm) => {
    const check = placeRequest(sound, form.kind, placeForm);
    if (!check.ok) return;
    try {
      const out = await api.freesoundPlace(projectId, check.body);
      setPlacing(null);
      useUi
        .getState()
        .toast(
          `Placed “${sound.name}” on the ${trackFor(form.kind, sound)} track (${out.itemIds.length} item${out.itemIds.length === 1 ? '' : 's'})`,
          'success',
        );
    } catch (err) {
      reportError(err);
    }
  };
  const copyCredits = async () => {
    try {
      await navigator.clipboard.writeText(creditsText(credits));
      useUi.getState().toast('Credits copied', 'success');
    } catch (err) {
      reportError(err);
    }
  };
  const shown = result?.results ?? [];
  const more = result && !like && result.page < result.pages;

  return (
    <div className="space-y-4" data-testid="freesound-panel">
      <Card className="space-y-3 p-3">
        <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
          <Field label="Search Freesound" className="min-w-48 flex-1">
            <Input
              type="search"
              placeholder="wooden door creak, night city rain, calm piano loop…"
              value={form.query}
              onChange={(e) => setForm({ ...form, query: e.target.value })}
              data-testid="freesound-query"
            />
          </Field>
          <Field label="Kind" className="w-40">
            <Select
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value as FreesoundKind })}
              data-testid="freesound-kind"
            >
              {FREESOUND_KINDS.map((k) => (
                <option key={k} value={k}>
                  {FREESOUND_KIND_SPECS[k].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Min s" className="w-20">
            <Input
              inputMode="decimal"
              value={form.minSec}
              onChange={(e) => setForm({ ...form, minSec: e.target.value })}
              data-testid="freesound-min"
            />
          </Field>
          <Field label="Max s" className="w-20">
            <Input
              inputMode="decimal"
              value={form.maxSec}
              onChange={(e) => setForm({ ...form, maxSec: e.target.value })}
              data-testid="freesound-max"
            />
          </Field>
          <Field label="Sort" className="w-40">
            <Select
              value={form.sort}
              onChange={(e) => setForm({ ...form, sort: e.target.value as FreesoundSort })}
              data-testid="freesound-sort"
            >
              {(Object.keys(SORT_LABELS) as FreesoundSort[]).map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s]}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex h-9 items-center gap-1.5 text-[13px]">
            <input
              type="checkbox"
              checked={form.loopable}
              onChange={(e) => setForm({ ...form, loopable: e.target.checked })}
              className="size-4 accent-[var(--color-accent)]"
              data-testid="freesound-loopable"
            />
            Loopable
          </label>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            icon={<Search className="size-4" />}
            data-testid="freesound-search"
          >
            Search
          </Button>
        </form>
        <p
          className="text-[12px] text-muted"
          data-testid="freesound-licenses"
          data-licenses={licenses.join(',')}
        >
          Licences this project allows: {licenses.map((l) => FREESOUND_LICENSES[l].short).join(', ')} (Project
          settings). Every sound placed is credited to its author.
        </p>
      </Card>

      {result ? (
        <Card className="p-2">
          <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
            {like ? (
              <Button
                size="sm"
                variant="ghost"
                icon={<ArrowLeft className="size-3.5" />}
                onClick={() => void run(1)}
              >
                Back to the search
              </Button>
            ) : null}
            <span className="text-[13px] text-muted" data-testid="freesound-count" data-count={result.count}>
              {like ? `Like “${like.name}”: ` : ''}
              {result.count.toLocaleString()} sound{result.count === 1 ? '' : 's'}
            </span>
          </div>
          {shown.length ? (
            <ul data-testid="freesound-results">
              {shown.map((sound) => (
                <ResultRow
                  key={sound.id}
                  sound={sound}
                  kind={form.kind}
                  playing={playing === sound.id}
                  placing={placing === sound.id}
                  onPlay={() => play(sound)}
                  onAdd={() => setPlacing(placing === sound.id ? null : sound.id)}
                  onSimilar={() => void similar(sound)}
                  onPlace={(f) => place(sound, f)}
                  onCancel={() => setPlacing(null)}
                />
              ))}
            </ul>
          ) : (
            <p className="px-1 py-4 text-[13px] text-muted">
              Nothing found: fewer words, another kind or a longer range.
            </p>
          )}
          {more ? (
            <div className="px-1 pt-2">
              <Button
                size="sm"
                loading={busy}
                onClick={() => void run(result.page + 1)}
                data-testid="freesound-more"
              >
                More
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card className="space-y-2 p-3" data-testid="freesound-credits" data-count={credits.length}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto font-semibold">Credits of the cut</h3>
          <Button
            size="sm"
            icon={<Copy className="size-3.5" />}
            disabled={!credits.length}
            onClick={() => void copyCredits()}
            data-testid="freesound-copy-credits"
          >
            Copy
          </Button>
        </div>
        {credits.length ? (
          <ul className="space-y-1 text-[12px] break-words">
            {credits.map((c) => (
              <li key={c.id} data-testid="freesound-credit">
                {c.line}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-muted">No Freesound sound is in the cut yet.</p>
        )}
      </Card>
    </div>
  );
}
