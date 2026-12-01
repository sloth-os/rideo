import { readFile } from 'node:fs/promises';
import {
  assembleStageReview,
  autoApplicable,
  type Clip,
  castIdsOf,
  figureColourName,
  mergeSceneReviews,
  type PrevizSceneReviewInput,
  type ProjectDocs,
  plural,
  previzReviewSubject,
  previzState,
  type ReviewTargets,
  reviewSettings,
  type Scene,
  type StageAction,
  type StageReviewOutput,
  shotLabel,
  storyboardClips,
  storyboardScenes,
  type VideoModelFacts,
  videoFacts,
} from '@rideo/shared';
import { invalid } from '../../errors';
import { clipStrip } from '../../media/frames';
import { throwIfAborted } from '../../util/abort';
import { eachLimit } from '../../util/limit';
import type { JobContext } from '../queue';
import { asReview, finish, historyEntry, markApplied, withCarried, writeReview } from './ai-review';
import { docsFor, type HandlerDeps, sampledReview, subjectsAtOnce } from './common';

/*
 * `previz.review` (docs/design/previz.md#the-review): each storyboarded scene's previz reviewed by the vision model,
 * one call per scene with every shot's strip; fixes applied (scenes blocked again with the review's notes, shots
 * revised, scenes planned again, then staged) and reviewed again up to `settings.review.maxRounds`; a pass approves the
 * gate on autopilot.
 */

const byIndex = <T extends { index: number }>(a: T, b: T) => a.index - b.index;

/** Scene reviews in flight at once (as the storyboard's). */
const SCENE_REVIEW_CONCURRENCY = 3;

/** The label of a shot in the review: `C1·S3`. */
const labelOf = (clip: Pick<Clip, 'index'>, index: number) => `C${clip.index + 1}·S${index + 1}`;

/** One scene's previz as the reviewer sees it, each shot's strip attached in shot order. */
export function previzSceneInput(
  docs: ProjectDocs,
  clip: Clip,
  scene: Scene,
  number: number,
  video: VideoModelFacts,
  stripped: Set<string>,
): PrevizSceneReviewInput {
  const sp = docs.screenplay!;
  const ordered = [...sp.scenes].sort(byIndex);
  const neighbour = (s?: Scene) => (s ? { heading: s.heading, summary: s.summary } : null);
  const at = ordered.findIndex((s) => s.id === scene.id);
  const name = (id: string) => docs.characters[id]?.name ?? '';
  const previz = clip.previz;
  const staged = new Map((previz?.shots ?? []).map((s) => [s.shotId, s]));
  return {
    film: {
      title: sp.title,
      tone: sp.tone,
      style: [sp.style.visual, sp.style.palette, sp.style.lighting].filter(Boolean).join('; '),
    },
    scene: {
      number,
      heading: scene.heading,
      timeOfDay: scene.timeOfDay,
      continuity: scene.continuity,
      summary: scene.summary,
    },
    previousScene: neighbour(ordered[at - 1]),
    nextScene: neighbour(ordered[at + 1]),
    cast: (previz?.cast ?? [])
      .filter((f) => !!docs.characters[f.castId])
      // the colour look gives each figure its cast member's colour; the clay look renders them alike (the shot's
      // staged line says who stands where)
      .map((f) => ({
        name: name(f.castId),
        figure:
          previz?.look === 'colour'
            ? `the ${figureColourName(f.color)} mannequin (${f.kind})`
            : `a clay mannequin (${f.kind})`,
      })),
    shots: [...clip.shots].sort(byIndex).map((s, i) => {
      const st = staged.get(s.id);
      return {
        index: i,
        label: labelOf(clip, s.index),
        durationSec: s.durationSec,
        camera: [
          s.camera.framing.replace(/_/g, ' '),
          s.camera.movement.replace(/_/g, ' '),
          s.camera.lensMm ? `${s.camera.lensMm} mm` : '',
          s.camera.move ? `move ${s.camera.move.replace(/_/g, ' ')}` : '',
        ]
          .filter(Boolean)
          .join(', '),
        description: s.description,
        action: s.action,
        characters: s.characterIds.map(name).filter(Boolean),
        staged: [
          st?.line ?? '',
          st?.moves ?? '',
          st?.planAgrees === false ? 'the camera does not show the planned layout' : '',
        ]
          .map((l) => l.trim())
          .filter(Boolean),
        issues: (previz?.issues ?? [])
          .filter((i) => i.shotId === s.id)
          .map((i) => `${i.severity}: ${i.message}`)
          .slice(0, 8),
        strip: stripped.has(s.id) ? 'attached' : 'missing',
      };
    }),
    notes: previz?.notes ?? [],
    video,
  };
}

/** One scene's previz reviewed: its strips made from each shot's previz clip, in shot order. */
async function reviewScenePreviz(
  deps: HandlerDeps,
  ctx: JobContext,
  docs: ProjectDocs,
  clip: Clip,
  scene: Scene,
  number: number,
  video: VideoModelFacts,
) {
  const shots = [...clip.shots].sort(byIndex);
  const strips: { label: string; data: Buffer }[] = [];
  const stripped = new Set<string>();
  await deps.media.withTmpDir(async (dir) => {
    for (const s of shots) {
      throwIfAborted(ctx.signal);
      const ref = s.motionReference;
      const resource = ref?.mode === 'previz' ? docs.resources[ref.resourceId] : undefined;
      if (resource?.kind !== 'video') continue;
      const file = await deps.media.localPath(ctx.job.projectId, resource.media);
      const strip = await clipStrip(
        deps.ff,
        file,
        resource.media.durationSec ?? s.durationSec,
        dir,
        `strip-${s.id}`,
        384,
        ctx.signal,
      );
      strips.push({ label: labelOf(clip, s.index), data: await readFile(strip) });
      stripped.add(s.id);
    }
  });
  const out = await sampledReview(docs.project.settings.review?.judgeSamples, () =>
    deps.llm.reviewPrevizScene(
      previzSceneInput(docs, clip, scene, number, video, stripped),
      strips,
      ctx.signal,
    ),
  );
  return {
    out,
    durationSec: shots.reduce((n, s) => n + s.durationSec, 0),
    target: { clipId: clip.id, shots: shots.map((s) => ({ shotId: s.id, label: labelOf(clip, s.index) })) },
  };
}

/**
 * Applies a round's fixes (docs/design/previz.md#the-review): shots revised, scenes planned again, then every scene
 * they touch blocked and staged again with the round's notes. A scene a person staged on the desk is left alone.
 */
export async function applyPrevizFixes(
  deps: HandlerDeps,
  ctx: JobContext,
  fixes: { action: StageAction; title: string }[],
): Promise<void> {
  const projectId = ctx.job.projectId;
  const docs = await docsFor(deps, ctx);
  const notes = new Map<string, string[]>();
  const add = (clipId: string, note: string) => notes.set(clipId, [...(notes.get(clipId) ?? []), note]);
  const replans: { sceneId: string; job: { id: string } }[] = [];
  for (const { action: a, title } of fixes) {
    throwIfAborted(ctx.signal);
    if (a.kind === 'restage_scene') {
      if (docs.clips[a.clipId]?.shots.length) add(a.clipId, a.instruction);
    } else if (a.kind === 'revise_shot') {
      const clip = docs.clips[a.clipId];
      if (!clip?.shots.some((s) => s.id === a.shotId)) continue;
      const cast = a.characters?.length ? castIdsOf(a.characters, docs.characters) : [];
      const camera =
        a.framing || a.movement
          ? { ...(a.framing ? { framing: a.framing } : {}), ...(a.movement ? { movement: a.movement } : {}) }
          : undefined;
      await deps.services.clips.updateShot(ctx.actor, projectId, a.clipId, a.shotId, {
        ...(a.description ? { description: a.description } : {}),
        ...(a.action ? { action: a.action } : {}),
        ...(camera ? { camera } : {}),
        ...(cast.length ? { characterIds: cast } : {}),
        ...(a.durationSec ? { durationSec: a.durationSec } : {}),
      });
      // the shot it revised names it, so that the restaging blocks it again (docs/design/previz.md#shot-scoped-re-blocking)
      const shot = clip.shots.find((x) => x.id === a.shotId)!;
      add(a.clipId, `${shotLabel(clip.index, shot.index)}: ${title}`);
    } else if (a.kind === 'replan_scene') {
      const sceneId = docs.clips[a.clipId]?.sceneId;
      if (!sceneId) continue;
      replans.push({
        sceneId,
        job: await ctx.spawn(
          'clip.plan',
          { sceneId, direction: a.direction },
          { dedupeKey: `plan:${sceneId}:review` },
        ),
      });
    }
  }
  if (replans.length) await ctx.waitFor(replans.map((r) => r.job.id));
  const fresh = await docsFor(deps, ctx);
  // a plan replaces the scene's shots: its new clip is staged with no notes (the plan carries the direction)
  for (const r of replans) {
    const clip = Object.values(fresh.clips).find((c) => c.sceneId === r.sceneId && c.shots.length);
    if (clip && !notes.has(clip.id)) notes.set(clip.id, []);
  }
  const jobs = [];
  for (const [clipId, list] of notes) {
    if (!fresh.clips[clipId]?.shots.length) continue;
    jobs.push(
      await ctx.spawn(
        'previz.stage',
        { clipId, source: 'brief', ...(list.length ? { notes: [...new Set(list)].slice(0, 20) } : {}) },
        { dedupeKey: `previz:${clipId}` },
      ),
    );
  }
  if (jobs.length) {
    ctx.progress(0, jobs.length, `staging ${plural(jobs.length, 'scene')} again`);
    await ctx.waitFor(jobs.map((j) => j.id));
  }
}

/** `previz.review`: every storyboarded scene's previz, in rounds (docs/design/previz.md#the-review). */
export async function previzReview(deps: HandlerDeps, ctx: JobContext) {
  const first = await docsFor(deps, ctx);
  assertStaged(first);
  return asReview(deps, ctx, 'previz', () => reviewPrevizRounds(deps, ctx));
}

/** The review needs every storyboarded scene planned and its previz ready. */
function assertStaged(docs: ProjectDocs): Clip[] {
  const clips = storyboardClips(docs).filter((c) => c.shots.length);
  if (!clips.length || clips.length < storyboardScenes(docs).length)
    throw invalid('stage the previz of every storyboarded scene first');
  const unready = clips.filter((c) => previzState(docs, c) !== 'ready');
  if (unready.length)
    throw invalid(
      `stage the previz first: ${unready.map((c) => `scene ${c.index + 1} (${previzState(docs, c)})`).join(', ')}`,
    );
  return clips;
}

async function reviewPrevizRounds(deps: HandlerDeps, ctx: JobContext) {
  let docs = await docsFor(deps, ctx);
  const settings = reviewSettings(docs);
  const { limits } = await deps.gateway.limitsFor('video', docs.project.settings.models.video);
  const video = videoFacts(limits, docs.project.settings);
  const previous = docs.aiReviews.previz;
  let history = previous?.verdict
    ? [...previous.history, historyEntry(previous, 0)].slice(-20)
    : (previous?.history ?? []);
  for (let round = 1; ; round++) {
    throwIfAborted(ctx.signal);
    docs = await docsFor(deps, ctx);
    const clips = assertStaged(docs);
    const ordered = [...(docs.screenplay?.scenes ?? [])].sort(byIndex);
    const numberOf = (sceneId: string) => ordered.findIndex((s) => s.id === sceneId) + 1;
    const subject = previzReviewSubject(docs);
    const targets: ReviewTargets = { scenes: new Map(), clips: new Map() };
    const answers: ({ number: number; durationSec: number; out: StageReviewOutput } | undefined)[] =
      new Array(clips.length);
    let reviewed = 0;
    ctx.progress(
      0,
      clips.length,
      `reviewing the previz of ${plural(clips.length, 'scene')} (round ${round})`,
    );
    await eachLimit(
      clips.map((clip, k) => ({ clip, k })),
      subjectsAtOnce(SCENE_REVIEW_CONCURRENCY, settings.judgeSamples),
      async ({ clip, k }) => {
        throwIfAborted(ctx.signal);
        const scene = ordered.find((s) => s.id === clip.sceneId)!;
        const number = numberOf(scene.id);
        targets.scenes.set(number, scene.id);
        const { out, durationSec, target } = await reviewScenePreviz(
          deps,
          ctx,
          docs,
          clip,
          scene,
          number,
          video,
        );
        targets.clips!.set(number, target);
        answers[k] = { number, durationSec, out };
        ctx.progress(++reviewed, clips.length, `reviewed the previz of scene ${number} (round ${round})`);
      },
    );
    const parts = answers.filter((a) => a !== undefined);
    const review = await writeReview(
      deps,
      ctx,
      'previz',
      {
        status: 'succeeded',
        jobId: ctx.job.id,
        model: deps.llm.vision.model,
        subject,
        round,
        threshold: settings.threshold,
        minDimension: settings.minDimension,
        history,
        error: undefined,
        ...withCarried(
          assembleStageReview(
            'previz',
            mergeSceneReviews(parts),
            targets,
            settings.threshold,
            round,
            settings.minDimension,
          ),
          docs.aiReviews.previz,
          round,
        ),
      },
      `Review the previz (round ${round})`,
    );
    deps.metrics.aiReviewScore.observe({ stage: 'previz' }, review.verdict!.score);
    ctx.log.info(
      { stage: 'previz', round, score: review.verdict!.score, passed: review.verdict!.passed },
      'reviewed',
    );
    if (review.verdict!.passed) return finish(deps, ctx, 'previz', review, round);
    // a scene a person staged on the desk keeps its fixes open for the person (docs/design/previz.md#the-review)
    const byPerson = (clipId: string) => docs.clips[clipId]?.previz?.source === 'desk';
    const todo =
      settings.autoRevise && round - 1 < settings.maxRounds
        ? autoApplicable(review).filter((r) => {
            const a = r.action!;
            return !('clipId' in a) || !byPerson(a.clipId);
          })
        : [];
    if (!todo.length) return finish(deps, ctx, 'previz', review, round);
    ctx.progress(clips.length, clips.length, `staging again after the review (${todo.length} fix(es))`);
    await markApplied(
      deps,
      ctx,
      'previz',
      todo.map((r) => r.id),
      ctx.actor,
    );
    await applyPrevizFixes(
      deps,
      ctx,
      todo.map((r) => ({ action: r.action!, title: r.title })),
    );
    for (const r of todo)
      deps.metrics.aiReviewRecommendations.inc({ stage: 'previz', action: r.action!.kind, outcome: 'auto' });
    history = [...history, historyEntry(review, todo.length)].slice(-20);
  }
}
