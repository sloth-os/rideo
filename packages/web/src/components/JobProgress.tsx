import { isTerminalJob, type Job } from '@rideo/shared';
import { Ban, CheckCircle2, Cpu, Loader2, XCircle } from 'lucide-react';
import { useEngine } from '../engine/state';
import { api } from '../lib/api';
import { reportError } from '../store/ui';
import { Button, cx, Progress } from './ui';

const LABEL: Record<string, string> = {
  'screenplay.generate': 'Writing screenplay',
  'screenplay.extend': 'Writing more scenes',
  'character.refs': 'Generating references',
  'character.describe': 'Describing photo',
  'clip.plan': 'Planning shots',
  'clip.generate': 'Generating clip',
  'clip.review': 'Watching the scene',
  'shot.generate': 'Generating shot',
  'batch.generate': 'Generating the film',
  'music.generate': 'Composing music',
  'media.process': 'Preparing media',
  'analysis.signals': 'Analyzing footage',
  'analysis.suggest': 'Suggesting edits',
  'edit.auto': 'Auto editing',
  'timeline.assemble': 'Assembling timeline',
  'export.render': 'Rendering export',
  'export.finish': 'Finishing export',
  'export.prepare': 'Preparing export',
  'element.refs': 'Generating element references',
  'voice.design': 'Designing voices',
  'voices.cast': 'Casting voices',
  'storyboard.generate': 'Drawing the storyboard',
  'shot.board': 'Drawing a board frame',
  'shot.group': 'Generating shots together',
  'shot.recut': 'Cutting a shot again',
  'take.edit': 'Editing a take',
  'take.extend': 'Extending a take',
  'timeline.extend': 'Extending the cut',
  'mask.generate': 'Removing the background',
  'audio.match': 'Matching loudness',
  'audio.isolate': 'Isolating the voice',
  'sound.review': 'Reviewing the sound',
  'sound.refine': 'Refining the sound',
  'score.generate': 'Scoring the cut',
  'sfx.generate': 'Adding sound effects',
  'localize.generate': 'Making a language version',
  'recipe.run': 'Running a recipe',
  'search.index': 'Indexing for search',
};

export function jobLabel(job: Job): string {
  return LABEL[job.kind] ?? job.kind;
}

export function JobRow({ job, projectId, compact }: { job: Job; projectId: string; compact?: boolean }) {
  // Editor jobs run in a studio tab: show this tab's live progress, or who is (not yet) running it.
  const here = useEngine((s) => (s.busy?.jobId === job.id ? s.busy : null));
  const done = isTerminalJob(job);
  const progress = here?.progress ?? job.progress;
  const ratio = progress.total > 0 ? progress.done / progress.total : 0;
  const where =
    job.lane !== 'client' || done
      ? null
      : here
        ? 'in this tab'
        : job.status === 'running'
          ? 'in another tab'
          : 'waiting for an editor tab';
  return (
    <div
      data-entity={`job:${job.id}`}
      className={cx(
        'rounded-[var(--radius-control)] border border-border bg-surface-2 px-3 py-2',
        compact && 'py-1.5',
      )}
    >
      <div className="flex items-center gap-2 text-[13px]">
        {job.status === 'succeeded' ? (
          <CheckCircle2 className="size-4 shrink-0 text-success" />
        ) : job.status === 'failed' ? (
          <XCircle className="size-4 shrink-0 text-danger" />
        ) : job.status === 'cancelled' ? (
          <Ban className="size-4 shrink-0 text-muted" />
        ) : (
          <Loader2
            className={cx('size-4 shrink-0 text-accent', job.status === 'running' && 'animate-spin')}
          />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">{jobLabel(job)}</span>
        {where ? (
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-info" data-testid="job-where">
            <Cpu className="size-3" />
            {where}
          </span>
        ) : null}
        <span className="text-[11px] text-muted">
          {job.status === 'queued' && job.attempts > 0 ? `retry ${job.attempts + 1}` : job.status}
        </span>
        {!done ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-1.5"
            onClick={() => api.cancelJob(projectId, job.id).catch(reportError)}
            aria-label="Cancel job"
          >
            <Ban className="size-3.5" />
          </Button>
        ) : null}
      </div>
      {!done ? (
        <div className="mt-1.5">
          <Progress value={ratio} label={jobLabel(job)} />
          {progress.message && !compact ? (
            <div className="mt-1 truncate text-[11px] text-muted">{progress.message}</div>
          ) : null}
          {job.status === 'queued' && job.error ? (
            // Why a job waits to run again: its last error, e.g. a paused model (docs/design/ai-gateway.md#outages)
            <div className="mt-1 text-[11px] break-words text-warning" data-testid="job-waiting">
              {job.error.message}
            </div>
          ) : null}
        </div>
      ) : job.error && job.status === 'failed' ? (
        <div className="mt-1 text-[12px] break-words text-danger">{job.error.message}</div>
      ) : null}
    </div>
  );
}
