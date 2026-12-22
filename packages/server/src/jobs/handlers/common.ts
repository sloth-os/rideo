import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type GatewayTask,
  type MediaRef,
  meanOfReviews,
  type ProjectDocs,
  type StageReviewOutput,
} from '@rideo/shared';
import type { AiReviewService } from '../../domain/ai-review';
import type { ClipService } from '../../domain/clips';
import type { Deps } from '../../domain/deps';
import type { DeskService } from '../../domain/desk';
import type { EditService } from '../../domain/edit';
import type { ElementService } from '../../domain/elements';
import type { FeedbackService } from '../../domain/feedback';
import type { LinkService } from '../../domain/links';
import type { PrevizService } from '../../domain/previz';
import type { ProjectService } from '../../domain/projects';
import type { RecipeService } from '../../domain/recipes';
import type { SearchService } from '../../domain/search';
import type { SoundService } from '../../domain/sounds';
import type { StoryService } from '../../domain/story';
import type { StoryboardService } from '../../domain/storyboard';
import type { VoiceService } from '../../domain/voices';
import type { WorkflowService } from '../../domain/workflow';
import { AppError } from '../../errors';
import type { GenerateOptions, Modality } from '../../gateway/gateway-client';
import { LANE_PEAKS_PER_SEC, makePeaks, makeStrip } from '../../media/lanes';
import { makePoster } from '../../media/poster';
import { sleep } from '../../util/abort';
import type { Tx } from '../../vcs/repo';
import type { JobContext } from '../queue';

export interface HandlerDeps extends Deps {
  services: {
    projects: ProjectService;
    workflow: WorkflowService;
    story: StoryService;
    elements: ElementService;
    voices: VoiceService;
    storyboard: StoryboardService;
    clips: ClipService;
    edit: EditService;
    recipes: RecipeService;
    search: SearchService;
    feedback: FeedbackService;
    /** Model links: a stored video handed to a model by URL (docs/design/public-links.md#videos-to-models). */
    links: LinkService;
    aiReviews: AiReviewService;
    desk: DeskService;
    previz: PrevizService;
    /** Sound designs (docs/design/sound-design.md). */
    sounds: SoundService;
  };
}

/** Commits as the job's system actor on the job's branch, tagged with meta.jobId (idempotent re-runs). */
export async function commitAs<R>(
  deps: HandlerDeps,
  ctx: JobContext,
  fn: (tx: Tx) => R | Promise<R>,
  message: string | ((r: R) => string),
  meta: Record<string, unknown> = {},
) {
  const h = await deps.projects.existing(ctx.job.projectId);
  const out = await h.repo.transact(fn, {
    actor: ctx.actor,
    message,
    branch: ctx.job.branch,
    meta: { jobId: ctx.job.id, ...meta },
  });
  if (out.commit) deps.hub.activity(ctx.job.projectId, ctx.actor, ctx.job.kind, out.commit.message);
  return out;
}

export function docsFor(deps: HandlerDeps, ctx: JobContext): Promise<ProjectDocs> {
  return deps.projects.docs(ctx.job.projectId, ctx.job.branch);
}

export function gatewayOptions(
  ctx: JobContext,
  modality: Modality,
  step: string,
  attempt = 0,
): GenerateOptions {
  const idempotencyKey = `${ctx.job.id}:${step}:${attempt}`;
  return {
    idempotencyKey,
    signal: ctx.signal,
    metadata: { rideo_project: ctx.job.projectId, rideo_job: ctx.job.id, rideo_step: step },
    onTask: (t: GatewayTask, key: string) =>
      ctx.gatewayTask({
        modality,
        id: t.id,
        status: t.status,
        idempotencyKey: key,
        model: t.model || undefined,
      }),
  };
}

/**
 * Adds the editor's lane files to stored media (docs/design/editor.md#waveforms-and-filmstrips): its waveform peaks
 * and its filmstrip, so the tab does not decode the whole file to draw its lanes. Best effort: media without them is
 * drawn by the tab, as before.
 */
export async function withLanes(
  deps: Deps,
  projectId: string,
  local: string,
  ref: MediaRef,
  signal?: AbortSignal,
): Promise<MediaRef> {
  if (!/^(video|audio)\//.test(ref.mime)) return ref;
  const stem = ref.hash.slice(0, 12);
  try {
    return await deps.media.withTmpDir(async (dir) => {
      const lanes: NonNullable<MediaRef['lanes']> = {};
      const peaks =
        ref.hasAudio === false ? null : await makePeaks(deps.ff, local, dir, signal).catch(() => null);
      if (peaks?.length) {
        const file = join(dir, 'peaks.json');
        await writeFile(file, JSON.stringify({ perSec: LANE_PEAKS_PER_SEC, peaks }));
        const stored = await deps.media.putFile(projectId, file, {
          kind: 'lanes',
          name: 'peaks',
          stem: `${stem}-peaks`,
          mime: 'application/json',
          probe: false,
        });
        lanes.peaks = { path: stored.path, perSec: LANE_PEAKS_PER_SEC };
      }
      const strip = ref.mime.startsWith('video/') ? await makeStrip(deps.ff, local, dir, ref, signal) : null;
      if (strip) {
        const stored = await deps.media.putFile(projectId, strip.file, {
          kind: 'lanes',
          name: 'strip',
          stem: `${stem}-strip`,
          mime: 'image/jpeg',
          probe: false,
        });
        const { file: _, ...shape } = strip;
        lanes.strip = { path: stored.path, ...shape };
      }
      return lanes.peaks || lanes.strip ? { ...ref, lanes } : ref;
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    deps.log?.warn?.(
      { projectId, path: ref.path, err: (err as Error).message },
      'could not make the lane files',
    );
    return ref;
  }
}

/** Adds the JPEG poster to a stored video (generated takes; there are no server-side proxies). */
export async function withPoster(
  deps: Deps,
  projectId: string,
  local: string,
  ref: MediaRef,
  signal?: AbortSignal,
): Promise<MediaRef> {
  if (!ref.mime.startsWith('video/')) return ref;
  const posterTmp = deps.media.tmp('jpg');
  try {
    await makePoster(deps.ff, local, Math.min(1, (ref.durationSec ?? 2) / 2), posterTmp, signal);
    const poster = await deps.media.putFile(projectId, posterTmp, {
      kind: 'posters',
      name: 'poster',
      stem: ref.hash.slice(0, 12),
      mime: 'image/jpeg',
      probe: false,
    });
    return { ...ref, poster: { path: poster.path, mime: poster.mime } };
  } finally {
    await rm(posterTmp, { force: true });
  }
}

/**
 * A review asked `samples` times at once and taken as one: each dimension's mean, the words of the answer nearest it
 * (docs/design/ai-review.md#the-verdict).
 */
export async function sampledReview(
  samples: number | undefined,
  call: () => Promise<StageReviewOutput>,
): Promise<StageReviewOutput> {
  const n = Math.max(1, Math.min(5, Math.floor(samples ?? 1)));
  if (n === 1) return call();
  return meanOfReviews(await Promise.all(Array.from({ length: n }, () => call())));
}

/**
 * How many subjects a review of several reviews at once when each takes `samples` judge answers: the calls in flight
 * stay at `concurrency` (docs/design/ai-review.md#the-verdict).
 */
export function subjectsAtOnce(concurrency: number, samples: number | undefined): number {
  return Math.max(1, Math.floor(concurrency / Math.max(1, Math.floor(samples ?? 1))));
}

/**
 * Runs a call that a paused model may turn away (docs/design/ai-gateway.md#outages): a retryable error that says how
 * long to wait is waited for (at most two minutes) and the call made again, up to `tries` times, as a job would wait.
 */
export async function waitingOutPauses<T>(
  call: () => Promise<T>,
  opts: { signal?: AbortSignal; tries?: number; onWait?: (waitMs: number) => void } = {},
): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await call();
    } catch (err) {
      const wait = err instanceof AppError && err.retryable ? err.hint.retryAfterMs : undefined;
      if (wait === undefined || tries >= (opts.tries ?? 3)) throw err;
      opts.onWait?.(wait);
      await sleep(Math.min(wait + 1000, 120_000), opts.signal);
    }
  }
}
