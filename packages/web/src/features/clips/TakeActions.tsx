import {
  type Character,
  type Clip,
  cutsAFigure,
  type EditKind,
  type Shot,
  type ShotRecutInput,
  SOFT_ROWS,
  type Take,
} from '@rideo/shared';
import { Crop, Expand, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Dialog, Field, Input, Select, Textarea } from '../../components/ui';
import { api } from '../../lib/api';
import { reportError, useUi } from '../../store/ui';
import { PublicLinkButton } from '../links/PublicLinks';

const KINDS: { kind: EditKind; label: string; placeholder: string }[] = [
  { kind: 'restyle', label: 'Restyle', placeholder: 'hand-painted watercolour, muted palette' },
  { kind: 'relight', label: 'Relight', placeholder: 'warm golden-hour light from the window' },
  { kind: 'replace', label: 'Replace', placeholder: 'the red umbrella with a black one' },
  { kind: 'angle', label: 'New angle', placeholder: 'from behind, over her shoulder' },
  { kind: 'remove', label: 'Remove', placeholder: 'the lamp post on the left' },
];

/** The lineage of a derived take (docs/design/take-editing.md#derived-takes). */
export function LineageBadge({ take }: { take: Take }) {
  const d = take.derivedFrom;
  if (!d) return null;
  return (
    <Badge tone="info" title={d.instruction ?? undefined} testid="take-lineage">
      {d.op === 'edit' ? `edited · ${d.kind}` : d.op === 'recut' ? 'cut again' : `extended +${d.seconds}s`}
    </Badge>
  );
}

/** A take cut from a multi-shot render (docs/design/multi-shot.md#splitting-and-verification). */
/** How a multi-shot render was split (docs/design/multi-shot.md#splitting-and-verification). */
const SPLIT_AT = {
  detected: 'the cuts found in it',
  aligned: 'the cuts found in it, and the planned lengths where none was found',
  planned: 'the planned lengths',
  master: 'the seconds the editor step gave it',
} as const;

export function MultiShotBadge({ take }: { take: Take }) {
  const m = take.request.multiShot;
  if (!m) return null;
  return (
    <Badge
      title={
        m.cut === 'master'
          ? "Cut from the scene's master take: one continuous take of the group's shots"
          : `Rendered with the group's other shots in one request; split at ${SPLIT_AT[m.cut]}`
      }
      testid="take-multishot"
    >
      shot {m.index + 1} of {m.of}
    </Badge>
  );
}

/**
 * How a take cut from its scene's master take is framed (docs/design/coverage.md#the-checks): the whole frame, a window
 * or a push, the rows of real picture behind it when it is a blow-up, and a warning when its frame cuts a figure or
 * it is visibly soft.
 */
export function CoverBadge({ take, characters }: { take: Take; characters?: Record<string, Character> }) {
  const c = take.cover;
  if (!c) return null;
  const cuts = cutsAFigure({ issues: c.framing });
  const soft = c.rows < SOFT_ROWS;
  const name = (id: string | null) => (id ? (characters?.[id]?.name ?? 'someone') : 'someone');
  const label = c.window === null ? 'whole frame' : c.window.to ? 'push' : 'window';
  const title = [
    `Cut from the master take, ${c.in.toFixed(1)}–${c.out.toFixed(1)} s`,
    c.rows < 1080 ? `${c.rows} rows of real picture behind the frame` : 'the full picture behind the frame',
    ...c.framing
      .filter((f) => f.what === 'headcut' || f.what === 'sliced')
      .map((f) => `the frame ${f.what === 'headcut' ? 'cuts the head of' : 'slices'} ${name(f.characterId)}`),
    ...c.notes,
  ].join('\n');
  return (
    <Badge tone={cuts || soft ? 'warning' : 'neutral'} title={title} testid="take-cover">
      {label}
      {c.rows < 1080 ? ` · ${c.rows} rows` : ''}
    </Badge>
  );
}

/**
 * Edit (video-to-video) and Extend (+N s) a take (docs/design/take-editing.md), and frame again a take cut from its
 * scene's master take (docs/design/coverage.md#cutting-a-shot-again).
 */
export function TakeActions({
  projectId,
  clip,
  shot,
  take,
  characters,
}: {
  projectId: string;
  clip: Clip;
  shot: Shot;
  take: Take;
  characters?: Record<string, Character>;
}) {
  const [open, setOpen] = useState<'edit' | 'extend' | 'recut' | null>(null);
  const [kind, setKind] = useState<EditKind>('relight');
  const [instruction, setInstruction] = useState('');
  const [seconds, setSeconds] = useState(3);
  const [prompt, setPrompt] = useState('');
  if (!take.video) return null;
  const done = (what: string) => {
    useUi.getState().toast(`${what}: the new take appears when it is verified`, 'info');
    setOpen(null);
  };
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="h-7"
        icon={<Wand2 className="size-3.5" />}
        onClick={() => setOpen('edit')}
        data-testid="edit-take"
      >
        Edit
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-7"
        icon={<Expand className="size-3.5" />}
        onClick={() => setOpen('extend')}
        data-testid="extend-take"
      >
        Extend
      </Button>
      {take.cover ? (
        <Button
          size="sm"
          variant="ghost"
          className="h-7"
          icon={<Crop className="size-3.5" />}
          onClick={() => setOpen('recut')}
          data-testid="recut-take"
        >
          Frame again
        </Button>
      ) : null}
      <PublicLinkButton target={{ kind: 'take', clipId: clip.id, shotId: shot.id, takeId: take.id }} />
      {take.cover && open === 'recut' ? (
        <RecutDialog
          projectId={projectId}
          clip={clip}
          shot={shot}
          take={take}
          characters={characters}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <Dialog
        open={open === 'edit'}
        onClose={() => setOpen(null)}
        title="Edit this take"
        footer={
          <Button
            variant="primary"
            disabled={instruction.trim().length < 2}
            onClick={() =>
              api
                .editTake(projectId, clip.id, shot.id, take.id, { kind, instruction: instruction.trim() })
                .then(() => done('Editing'))
                .catch(reportError)
            }
            data-testid="edit-submit"
          >
            Edit
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Change">
            <Select
              value={kind}
              onChange={(e) => setKind(e.target.value as EditKind)}
              data-testid="edit-kind"
            >
              {KINDS.map((k) => (
                <option key={k.kind} value={k.kind}>
                  {k.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Instruction">
            <Textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              rows={3}
              maxLength={1000}
              placeholder={KINDS.find((k) => k.kind === kind)!.placeholder}
              data-testid="edit-instruction"
            />
          </Field>
          <p className="text-[12px] text-muted">
            The faces, the action and the camera move are kept; the result is checked against the cast like
            any take and keeps this take's sound.
          </p>
        </div>
      </Dialog>
      <Dialog
        open={open === 'extend'}
        onClose={() => setOpen(null)}
        title="Extend this take"
        footer={
          <Button
            variant="primary"
            onClick={() =>
              api
                .extendTake(projectId, clip.id, shot.id, take.id, {
                  seconds,
                  ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
                })
                .then(() => done('Extending'))
                .catch(reportError)
            }
            data-testid="extend-submit"
          >
            Extend +{seconds} s
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Seconds">
            <Select
              value={seconds}
              onChange={(e) => setSeconds(Number(e.target.value))}
              data-testid="extend-take-seconds"
            >
              {[1, 2, 3, 4, 5, 6, 8, 10].map((s) => (
                <option key={s} value={s}>
                  +{s} s
                </option>
              ))}
            </Select>
          </Field>
          <Field label="What happens next (optional)">
            <Input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={1000}
              placeholder="she turns to the window"
              data-testid="extend-take-prompt"
            />
          </Field>
        </div>
      </Dialog>
    </>
  );
}

/**
 * Frame again (docs/design/coverage.md#cutting-a-shot-again): who the shot is of, or the whole frame, and other
 * seconds of the master; the take is cut again from the master, with no generation.
 */
function RecutDialog({
  projectId,
  clip,
  shot,
  take,
  characters,
  onClose,
}: {
  projectId: string;
  clip: Clip;
  shot: Shot;
  take: Take;
  characters?: Record<string, Character>;
  onClose: () => void;
}) {
  const cover = take.cover!;
  const master = clip.masters.find((m) => m.id === cover.masterId);
  const length = master?.video.durationSec ?? cover.out;
  // Who the master shows: the cast located anywhere in it, and the shot's own
  const cast = [
    ...new Set([
      ...shot.characterIds,
      ...(master?.cast?.frames.flatMap((frame) => Object.keys(frame.cast)) ?? []),
    ]),
  ];
  const [whole, setWhole] = useState(cover.window === null && !cover.subjects.length);
  const [subjects, setSubjects] = useState<string[]>(
    cover.subjects.length ? cover.subjects : shot.characterIds,
  );
  const [from, setFrom] = useState(cover.in);
  const [to, setTo] = useState(cover.out);
  const [busy, setBusy] = useState(false);
  const moved = Math.abs(from - cover.in) > 0.01 || Math.abs(to - cover.out) > 0.01;
  const body: ShotRecutInput = {
    ...(whole ? { window: null } : subjects.length ? { subjects } : {}),
    ...(moved ? { in: from, out: to } : {}),
  };
  const valid = to - from >= 0.5 && (whole || subjects.length > 0 || moved);
  const seconds = (v: string, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(length, Math.max(0, Math.round(n * 10) / 10)) : fallback;
  };
  const submit = async () => {
    setBusy(true);
    try {
      await api.recutShot(projectId, clip.id, shot.id, body);
      useUi.getState().toast('Cutting again: the new take is selected when it is ready', 'info');
      onClose();
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Frame this shot again"
      footer={
        <Button
          variant="primary"
          loading={busy}
          disabled={!valid}
          onClick={submit}
          data-testid="recut-submit"
        >
          Cut again
        </Button>
      }
    >
      <div className="space-y-3">
        <p className="text-[12px] text-muted">
          The take is cut again from the scene’s master take: nothing is generated. A frame that would cut
          someone is refused.
        </p>
        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={whole}
            onChange={(e) => setWhole(e.target.checked)}
            className="size-4 accent-[var(--color-accent)]"
            data-testid="recut-whole"
          />
          The whole frame of the take
        </label>
        <fieldset disabled={whole} className="space-y-1 disabled:opacity-50">
          <legend className="mb-1 text-[12px] font-medium">Who the shot is of</legend>
          {cast.map((id) => (
            <label key={id} className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={subjects.includes(id)}
                onChange={(e) =>
                  setSubjects(e.target.checked ? [...subjects, id] : subjects.filter((x) => x !== id))
                }
                className="size-4 accent-[var(--color-accent)]"
                data-testid={`recut-subject-${id}`}
              />
              {characters?.[id]?.name ?? id}
            </label>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From (s of the master)">
            <Input
              type="number"
              step={0.1}
              min={0}
              max={length}
              value={from}
              onChange={(e) => setFrom(seconds(e.target.value, from))}
              data-testid="recut-in"
            />
          </Field>
          <Field label="To (s of the master)">
            <Input
              type="number"
              step={0.1}
              min={0}
              max={length}
              value={to}
              onChange={(e) => setTo(seconds(e.target.value, to))}
              data-testid="recut-out"
            />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}
