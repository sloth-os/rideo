import {
  type Clip,
  formatDuration,
  isTerminalJob,
  type PrevizState,
  plural,
  previzEnabled,
  previzProgress,
  previzState,
  type Shot,
  sortedClips,
  storyboardScenes,
} from '@rideo/shared';
import { Box, Check, Clapperboard, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { JobRow } from '../../components/JobProgress';
import { MediaVideo } from '../../components/Media';
import { Badge, Button, Card, Dialog, EmptyState, SectionHeader, type Tone } from '../../components/ui';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';
import { useProject } from '../../store/project';
import { reportError, useUi } from '../../store/ui';
import { AiReviewPanel } from '../ai-review/AiReviewPanel';
import { DeskPanel } from './DeskPanel';
import { DeskUnitBadge } from './DeskUnitBadge';

/*
 * The Director's desk section (docs/design/previz.md#the-section): the storyboarded scenes' previz, the rough sketch
 * and structure of every shot staged in 3D and rendered in plain colours or clay; staging, the review, the gate, and the embedded desk
 * on each scene's stored staging.
 */

const STATE: Record<PrevizState, { label: string; tone: Tone }> = {
  off: { label: 'previz off', tone: 'neutral' },
  unplanned: { label: 'not planned', tone: 'neutral' },
  missing: { label: 'not staged', tone: 'neutral' },
  staging: { label: 'staging', tone: 'info' },
  failed: { label: 'failed', tone: 'danger' },
  outdated: { label: 'plan changed', tone: 'warning' },
  desk_changed: { label: 'desk changed', tone: 'warning' },
  ready: { label: 'ready', tone: 'success' },
};

/** How long after the desk closes a changed staging is rendered by itself (the state may still be on its way). */
const RENDER_AFTER_CLOSE_MS = 20_000;
/** The wait after the desk closes for the state it stores on the way out. */
const SETTLE_MS = 1_500;

function ShotTile({ clip, shot }: { clip: Clip; shot: Shot }) {
  const { docs, projectId } = useProject();
  if (!docs || !projectId) return null;
  const ref = shot.motionReference;
  const resource =
    ref && Object.hasOwn(docs.resources, ref.resourceId) ? docs.resources[ref.resourceId] : undefined;
  const previz = ref?.mode === 'previz' && resource?.kind === 'video' ? resource : undefined;
  const staged = clip.previz?.shots.find((s) => s.shotId === shot.id);
  const issues = (clip.previz?.issues ?? []).filter((i) => i.shotId === shot.id);
  const label = `C${clip.index + 1}·S${shot.index + 1}`;
  const camera = [
    shot.camera.framing.replace(/_/g, ' '),
    shot.camera.lensMm ? `${shot.camera.lensMm} mm` : null,
    shot.camera.move ? shot.camera.move.replace(/_/g, ' ') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Card className="overflow-hidden p-0" data-testid="previz-shot" data-shot={label}>
      {previz ? (
        <MediaVideo projectId={projectId} media={previz.media} className="aspect-video w-full" />
      ) : (
        <div className="flex aspect-video w-full items-center justify-center bg-surface-2 text-[12px] text-muted">
          {ref && ref.mode !== 'previz' ? `Follows a ${ref.mode} reference` : 'No previz'}
        </div>
      )}
      <div className="space-y-1 p-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium tabular">{label}</span>
          <span className="text-muted tabular">{formatDuration(shot.durationSec)}</span>
          <span className="text-muted">{camera}</span>
          {issues.length ? (
            <Badge tone={issues.some((i) => i.severity === 'error') ? 'danger' : 'warning'}>
              {plural(issues.length, 'check')}
            </Badge>
          ) : null}
        </div>
        <p className="line-clamp-2 text-muted">{shot.description}</p>
        {staged?.line ? (
          <p className="line-clamp-2 text-muted" title={staged.moves ?? undefined}>
            {staged.line}
          </p>
        ) : null}
      </div>
    </Card>
  );
}

function SceneRow({ clip, title, duration }: { clip: Clip | undefined; title: string; duration: number }) {
  const { docs, projectId, jobs } = useProject();
  const config = useConfig();
  const [deskOpen, setDeskOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const section = useRef<HTMLElement>(null);
  /** When the desk closed: a staging changed on it is rendered from the stored state. */
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const state = docs ? previzState(docs, clip) : 'off';
  const staging = clip
    ? Object.values(jobs).find(
        (j) =>
          !isTerminalJob(j) &&
          j.kind === 'previz.stage' &&
          (j.params as { clipId?: string }).clipId === clip.id,
      )
    : undefined;
  // The desk closed after a change: render what was staged on it (docs/design/previz.md#the-section), once the state
  // it stores on the way out has had a moment to arrive; a change stored while it was open counts too
  const clipId = clip?.id;
  useEffect(() => {
    if (closedAt === null || !clipId || !projectId) return;
    const left = RENDER_AFTER_CLOSE_MS - (Date.now() - closedAt);
    if (left <= 0) {
      setClosedAt(null);
      return;
    }
    if (state !== 'desk_changed' || staging) return;
    const timer = setTimeout(() => {
      setClosedAt(null);
      api.stagePreviz(projectId, clipId, { source: 'desk' }).catch(reportError);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [closedAt, state, staging, clipId, projectId]);
  if (!docs || !projectId) return null;
  const server = !!config?.features.previz;
  const desk = !!config?.features.desk && !!clip?.shots.length;
  const enabled = state !== 'off';
  const shots = clip ? [...clip.shots].sort((a, b) => a.index - b.index) : [];
  const byPerson = clip?.previz?.source === 'desk';
  const stage = (source: 'brief' | 'desk') => {
    if (!clip) return;
    api
      .stagePreviz(projectId, clip.id, { source })
      .then(() => useUi.getState().toast(`${title}: staging`, 'info'))
      .catch(reportError);
  };
  const s = STATE[state];
  return (
    <section ref={section} className="space-y-2" data-testid="desk-scene" data-state={state}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="min-w-0 text-[13px] font-semibold">
            {title}
            <span className="ml-2 font-normal text-muted">{formatDuration(duration)}</span>
          </h3>
          {enabled ? (
            <Badge tone={s.tone} testid="previz-state">
              {s.label}
            </Badge>
          ) : null}
          {byPerson && state !== 'off' ? <Badge tone="info">staged on the desk</Badge> : null}
          {/* the scene's library units against its stored desk state (docs/design/director-desk.md#drift-the-storyboard-badge) */}
          {desk && clip ? <DeskUnitBadge clipId={clip.id} /> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {enabled && server && clip?.shots.length ? (
            <Button
              size="sm"
              icon={<RefreshCw className="size-4" />}
              disabled={!!staging}
              onClick={() => (byPerson ? setConfirm(true) : stage('brief'))}
              data-testid="stage-previz"
            >
              {clip.previz ? 'Stage again' : 'Stage'}
            </Button>
          ) : null}
          {enabled && server && state === 'desk_changed' ? (
            <Button
              size="sm"
              icon={<Clapperboard className="size-4" />}
              disabled={!!staging}
              onClick={() => stage('desk')}
              data-testid="render-desk"
            >
              Render the desk’s staging
            </Button>
          ) : null}
          {desk ? (
            <Button
              size="sm"
              icon={<Box className="size-4" />}
              onClick={() => setDeskOpen(true)}
              data-testid="open-desk"
              title={clip?.status === 'approved' ? 'Opens read-only: the clip is approved' : undefined}
            >
              Director’s desk
            </Button>
          ) : null}
        </div>
      </div>
      {staging ? <JobRow job={staging} projectId={projectId} /> : null}
      {state === 'failed' && clip?.previz?.error ? (
        <p className="text-[12px] text-danger" data-testid="previz-error">
          {clip.previz.error.message}
        </p>
      ) : null}
      {deskOpen && clip ? (
        <DeskPanel
          clip={clip}
          onClose={() => {
            setDeskOpen(false);
            setClosedAt(Date.now());
            section.current?.querySelector<HTMLButtonElement>('[data-testid="open-desk"]')?.focus();
          }}
        />
      ) : null}
      {clip?.shots.length ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shots.map((shot) => (
            <ShotTile key={shot.id} clip={clip} shot={shot} />
          ))}
        </div>
      ) : (
        <p className="text-[12px] text-muted">Not planned yet: staging the previz plans it.</p>
      )}
      {clip?.previz?.warnings.length ? (
        <details className="text-[12px] text-muted" data-testid="previz-warnings">
          <summary>{plural(clip.previz.warnings.length, 'note')} from the staging</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {clip.previz.warnings.slice(0, 20).map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Stage again from the plan?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirm(false);
                stage('brief');
              }}
              data-testid="confirm-restage"
            >
              Stage again
            </Button>
          </>
        }
      >
        <p className="text-[13px]">
          This scene was staged on the desk. Staging it again from its plan replaces that staging; the
          project’s history keeps it.
        </p>
      </Dialog>
    </section>
  );
}

/** The scenes the previz stages, by their count. */
function scenesText(count: number): string {
  if (count === 0) return 'The first scenes of the screenplay';
  return count === 1 ? 'The first scene' : `The first ${plural(count, 'scene')}`;
}

export function DeskView() {
  const { docs, projectId, workflow, jobs } = useProject();
  const config = useConfig();
  const navigate = useNavigate();
  if (!docs || !projectId) return null;
  const enabled = previzEnabled(docs);
  const server = !!config?.features.previz;
  const scenes = storyboardScenes(docs);
  const progress = previzProgress(docs);
  const clipsByScene = new Map(sortedClips(docs).map((c) => [c.sceneId, c]));
  const storyboarded = new Set(scenes.map((s) => s.id));
  const others = sortedClips(docs).filter(
    (c) => c.shots.length && !(c.sceneId && storyboarded.has(c.sceneId)),
  );
  const gate = workflow?.stages.find((s) => s.id === 'desk')?.gate;
  const running = Object.values(jobs).find((j) => !isTerminalJob(j) && j.kind === 'previz.generate');
  const approve = () =>
    api
      .approve(projectId, 'previz_approved')
      .then(() => {
        useUi.getState().toast('Previz approved', 'success');
        navigate(`/p/${projectId}/storyboard`);
      })
      .catch(reportError);
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <SectionHeader
        title="Director’s desk"
        subtitle={
          enabled
            ? `${scenesText(scenes.length)} staged in 3D: the rough sketch and structure of every shot (who stands where, faces whom, moves where, through which camera), reviewed before the storyboard draws each frame on it.`
            : 'The previz is off for this project (Overview → Settings → Director’s desk): the storyboard draws its frames without one.'
        }
        actions={
          <>
            {enabled ? (
              <Button
                icon={<Sparkles className="size-4" />}
                disabled={!server || !!running || !docs.screenplay?.scenes.length}
                onClick={() => api.generatePreviz(projectId).catch(reportError)}
                data-testid="generate-previz"
                title={server ? undefined : 'This studio has no 3D-Editor server for the previz'}
              >
                {progress.ready ? 'Stage what is left' : 'Stage previz'}
              </Button>
            ) : null}
            {workflow?.stage === 'desk' && gate ? (
              <Button
                variant="primary"
                icon={<Check className="size-4" />}
                disabled={!gate.satisfied}
                onClick={approve}
                data-testid="approve-previz"
              >
                Approve previz
              </Button>
            ) : null}
          </>
        }
      />
      {enabled && !server ? (
        <p className="text-[13px] text-warning" data-testid="previz-no-server">
          This studio has no 3D-Editor server to stage the previz on (Settings → Limits and embedding →
          Director’s desk server).
        </p>
      ) : null}
      {running ? <JobRow job={running} projectId={projectId} /> : null}
      {enabled ? <AiReviewPanel stage="previz" /> : null}
      {enabled ? (
        <p className="text-[13px] text-muted" data-testid="previz-progress">
          {progress.ready} of {plural(progress.scenes, 'scene')} staged
          {progress.states.failed ? ` · ${progress.states.failed} failed` : ''}
          {progress.states.outdated + progress.states.desk_changed
            ? ` · ${progress.states.outdated + progress.states.desk_changed} to stage again`
            : ''}
        </p>
      ) : null}
      {!docs.screenplay?.scenes.length ? (
        <EmptyState title="No scenes yet">
          Generate or <Link to={`/p/${projectId}/story`}>import the screenplay</Link> first.
        </EmptyState>
      ) : (
        scenes.map((scene) => (
          <SceneRow
            key={scene.id}
            clip={clipsByScene.get(scene.id)}
            title={`${scene.index + 1}. ${scene.heading}`}
            duration={scene.estDurationSec}
          />
        ))
      )}
      {others.length ? (
        <div className="space-y-4" data-testid="other-scenes">
          <h3 className="text-[14px] font-semibold">Other scenes</h3>
          {others.map((clip) => (
            <SceneRow
              key={clip.id}
              clip={clip}
              title={`${clip.index + 1}. ${clip.title}`}
              duration={clip.shots.reduce((n, s) => n + s.durationSec, 0)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
