import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  absentCast,
  boardApprovable,
  boardNeedsGeneration,
  boardPromptHash,
  boardState,
  type Clip,
  docPath,
  drawnOnSheet,
  drawsOnPreviz,
  headCropped,
  type Job,
  type MediaRef,
  orderedShotCharacters,
  orderedShotElements,
  type ProjectDocs,
  plateCurrent,
  plural,
  previzFrameLabel,
  promptVersionOf,
  type Shot,
  type ShotBoard,
  type ShotContext,
  shotContextOf,
  storyboardScenes,
  voicesNotReady,
} from '@rideo/shared';
import { assertCastReady } from '../../domain/clips';
import { notFound } from '../../errors';
import { extractFrame } from '../../media/frames';
import type { JobContext } from '../queue';
import { commitAs, docsFor, type HandlerDeps } from './common';
import { speakLines } from './dialogue';
import {
  generateKeyframe,
  prepareShotReferences,
  stagingFor,
  withPrevizFrame,
  withSceneReference,
} from './keyframe';
import type { SheetPanel } from './sheet';

/**
 * The scene reference of a storyboard frame (docs/design/storyboard.md#jobs): the clip's first shot's frame when it is
 * drawn and did not fail, approved or not; none for the first shot itself.
 */
export function boardSceneReference(clip: Clip, shot: Shot, docs: ProjectDocs): MediaRef | null {
  const first = [...clip.shots].sort((a, b) => a.index - b.index)[0];
  if (!first || first.id === shot.id || !first.board) return null;
  return boardApprovable(boardState(first, docs)) ? first.board.keyframe : null;
}

/**
 * Draws these frames and waits for them: each clip's first shot first, then the others in parallel, so they take
 * the first frame as their scene reference (docs/design/storyboard.md#jobs). With `sheets`, a scene drawn whole (every
 * shot of its clip, two or more) is drawn on its sheets first and each shot starts from its panel
 * (docs/design/storyboard.md#scene-sheets); a sheet that fails leaves its shots to be drawn one at a time.
 */
export async function drawBoards(
  ctx: JobContext,
  targets: { clip: Clip; shot: Shot }[],
  opts: { sheets?: boolean; plates?: boolean } = {},
): Promise<(Job | undefined)[]> {
  const isFirst = ({ clip, shot }: { clip: Clip; shot: Shot }) =>
    shot.index === Math.min(...clip.shots.map((s) => s.index));
  // Each scene's set drawn empty first, so every frame of it takes the same set (docs/design/storyboard.md#set-plates)
  if (opts.plates) await drawPlates(ctx, targets);
  const panels = opts.sheets ? await drawSheets(ctx, targets) : new Map<string, SheetPanel>();
  const spawn = async (list: { clip: Clip; shot: Shot }[]) => {
    const jobs: Job[] = [];
    for (const { clip, shot } of list) {
      const panel = panels.get(shot.id);
      jobs.push(
        await ctx.spawn(
          'shot.board',
          { clipId: clip.id, shotId: shot.id, ...(panel ? { panel } : {}) },
          { dedupeKey: `board:${shot.id}` },
        ),
      );
    }
    return jobs.length ? ctx.waitFor(jobs.map((j) => j.id)) : [];
  };
  const firsts = await spawn(targets.filter(isFirst));
  return [...firsts, ...(await spawn(targets.filter((t) => !isFirst(t))))];
}

/**
 * The set plates of the scenes these frames belong to, at once (docs/design/storyboard.md#set-plates); a plate that fails
 * leaves its frames to take the scene's first frame as before.
 */
async function drawPlates(ctx: JobContext, targets: { clip: Clip; shot: Shot }[]): Promise<void> {
  const clipIds = [...new Set(targets.map((t) => t.clip.id))];
  const jobs: Job[] = [];
  for (const clipId of clipIds)
    jobs.push(await ctx.spawn('clip.plate', { clipId }, { dedupeKey: `plate:${clipId}` }));
  for (const job of await ctx.waitFor(jobs.map((j) => j.id)))
    if (job?.status !== 'succeeded')
      ctx.log.warn(
        { plateJobId: job?.id, error: job?.error?.message },
        "a scene's set plate failed; its frames take the scene's first frame",
      );
}

/** The sheets of the scenes these frames draw whole, at once; each shot's panel by its id. */
async function drawSheets(
  ctx: JobContext,
  targets: { clip: Clip; shot: Shot }[],
): Promise<Map<string, SheetPanel>> {
  const byClip = new Map<string, { clip: Clip; shotIds: string[] }>();
  for (const { clip, shot } of targets) {
    const entry = byClip.get(clip.id) ?? { clip, shotIds: [] };
    entry.shotIds.push(shot.id);
    byClip.set(clip.id, entry);
  }
  const whole = [...byClip.values()].filter(({ clip, shotIds }) => drawnOnSheet(clip, shotIds));
  const jobs: Job[] = [];
  for (const { clip, shotIds } of whole)
    jobs.push(await ctx.spawn('clip.sheet', { clipId: clip.id, shotIds }, { dedupeKey: `sheet:${clip.id}` }));
  const panels = new Map<string, SheetPanel>();
  if (!jobs.length) return panels;
  for (const job of await ctx.waitFor(jobs.map((j) => j.id))) {
    if (job?.status !== 'succeeded') {
      ctx.log.warn(
        { sheetJobId: job?.id, error: job?.error?.message },
        'a scene sheet failed; its frames are drawn one at a time',
      );
      continue;
    }
    for (const [shotId, panel] of Object.entries(
      (job.result as { panels?: Record<string, SheetPanel> })?.panels ?? {},
    ))
      panels.set(shotId, panel);
  }
  return panels;
}

/**
 * The first frame of a previz shot's clay render as a PNG data URI, or null for any other shot or a clip that cannot be
 * read (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot).
 */
async function previzFrameUri(
  deps: HandlerDeps,
  ctx: JobContext,
  shot: Shot,
  docs: ProjectDocs,
  dir: string,
): Promise<string | null> {
  // not with `settings.previz.frameGuide: 'off'` (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes)
  if (!drawsOnPreviz(shot, docs.project.settings) || !shot.motionReference) return null;
  const resource = docs.resources[shot.motionReference.resourceId];
  if (resource?.kind !== 'video') return null;
  try {
    const local = await deps.media.localPath(ctx.job.projectId, resource.media);
    const out = await extractFrame(deps.ff, local, 0, join(dir, 'previz-frame.png'), 1280, ctx.signal);
    return `data:image/png;base64,${(await readFile(out)).toString('base64')}`;
  } catch (err) {
    ctx.log.warn(
      { err, resourceId: resource.id },
      'the previz clip could not be read; the frame is drawn without it',
    );
    return null;
  }
}

/**
 * `shot.board` (docs/design/storyboard.md#jobs): the shot's keyframe with references, judge and retries (R4), and its
 * TTS dialogue when the speakers have locked voices; committed as the shot's unapproved storyboard frame.
 */
export async function shotBoard(deps: HandlerDeps, ctx: JobContext) {
  const { clipId, shotId, panel } = ctx.job.params as { clipId: string; shotId: string; panel?: SheetPanel };
  const docs = await docsFor(deps, ctx);
  const clip = docs.clips[clipId];
  if (!clip) throw notFound(`clip ${clipId}`);
  const shot = clip.shots.find((s) => s.id === shotId);
  if (!shot) throw notFound(`shot ${shotId}`);
  if (shot.board?.jobId === ctx.job.id) return { status: shot.board.consistency.status, reused: true };
  assertCastReady([shot], docs.characters, docs.elements);
  const settings = docs.project.settings;
  const characters = orderedShotCharacters(shot, docs.characters);
  const elements = orderedShotElements(shot, docs.elements);
  const judgedElements = settings.consistency.judgeElements ? elements : [];
  const judge = settings.consistency.judge === 'off' ? deps.offJudge : deps.judge;
  const { threshold, maxAttempts } = settings.consistency;
  const name = `board-c${clip.index + 1}-s${shot.index + 1}`;
  const baseCtx: ShotContext = { ...shotContextOf(shot, docs, clip), characters, elements };
  // A frame drawn on its own makes sure its scene's set plate is drawn (the same job as its siblings')
  // (docs/design/storyboard.md#set-plates)
  let plated = clip;
  if (settings.storyboard.plate && !plateCurrent(clip, docs)) {
    const plateJob = await ctx.spawn('clip.plate', { clipId }, { dedupeKey: `plate:${clipId}` });
    const [done] = await ctx.waitFor([plateJob.id]);
    if (done?.status === 'succeeded') plated = (await docsFor(deps, ctx)).clips[clipId] ?? clip;
    else
      ctx.log.warn(
        { clipId, error: done?.error?.message },
        "the scene's set plate failed; the frame goes on",
      );
  }
  return deps.media.withTmpDir(async (dir) => {
    ctx.progress(0.05, 1, 'preparing references');
    const imageLimits = await deps.gateway.limitsFor('image', settings.models.image);
    const shotRefs = await prepareShotReferences(deps, ctx, {
      shot,
      characters,
      elements,
      judgedElements,
      maxInputImages: imageLimits.limits?.max_input_images,
      dir,
      headCrop: headCropped({ shot, settings }),
    });
    // The scene's first frame as one more image, as for the video pass's keyframes (docs/design/storyboard.md#jobs);
    // with version 4 never for a frame drawn from its previz, whose clay gives every position
    // (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot)
    const fromPreviz = drawsOnPreviz(shot, settings) && promptVersionOf(settings) >= 4;
    // The scene's set drawn empty takes the place of its first frame, for the first shot too
    // (docs/design/storyboard.md#set-plates)
    // (not for a frame drawn on its previz, whose poster gives the composition, as for the scene's first frame)
    const plate =
      settings.storyboard.plate && !fromPreviz && plated.plate && plateCurrent(plated, docs)
        ? plated.plate.keyframe
        : null;
    const sceneFrame =
      plate ?? (promptVersionOf(settings) >= 2 && !fromPreviz ? boardSceneReference(clip, shot, docs) : null);
    const maxImages = imageLimits.limits?.max_input_images;
    const withScene =
      sceneFrame &&
      (maxImages === undefined || (maxImages >= 3 && shotRefs.referenceUris.length < maxImages));
    const view = withSceneReference(
      shotRefs,
      withScene ? await deps.media.pngDataUri(ctx.job.projectId, sceneFrame, 1024) : null,
      withScene && plate ? 'plate' : 'frame',
    );
    // A previz shot is drawn from its render's first frame (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot)
    const previzFrame = await previzFrameUri(deps, ctx, shot, docs, dir);
    const refs = withPrevizFrame(
      view.refs,
      previzFrame,
      // a colour previz is labelled as one (docs/design/previz.md#the-render), a loose guide as one
      previzFrameLabel(
        promptVersionOf(settings),
        !!baseCtx.previzColours?.length,
        settings.previz?.frameGuide === 'loose',
      ),
    );
    const shotCtx: ShotContext = {
      ...baseCtx,
      sceneReference: view.sceneReference,
      previzFrame: !!previzFrame,
    };
    const kf = await generateKeyframe(deps, ctx, {
      shotCtx,
      refs,
      judge,
      judgedElements,
      threshold,
      maxAttempts,
      // A frame is checked like a keyframe (docs/design/continuity.md#quality-checks-in-the-gate)
      ...(settings.consistency.qualityChecks
        ? {
            quality: {
              threshold: settings.consistency.qualityThreshold,
              absent: absentCast(shotCtx.offscreen, docs.characters),
              castOnly: settings.consistency.castOnly === true,
            },
          }
        : {}),
      name,
      step: 'board',
      // Drawn again while it contradicts its shot (docs/design/first-pass.md#frames-that-follow-their-shot)
      staging: stagingFor(shotCtx, 'storyboard', withScene ? sceneFrame : null),
      // Its panel of the scene's sheet first (docs/design/storyboard.md#scene-sheets)
      ...(panel
        ? {
            given: {
              keyframe: panel.keyframe,
              prompt: panel.prompt,
              seed: panel.seed,
              imageModel: panel.imageModel,
              taskId: panel.taskId,
              seen: panel.seen ?? null,
            },
          }
        : {}),
      progress: (attempt) =>
        ctx.progress(0.1 + (0.6 * attempt) / maxAttempts, 1, `frame attempt ${attempt + 1}/${maxAttempts}`),
    });
    // The animatic speaks the lines when every speaker has a locked voice (docs/design/dialogue.md).
    const spoken =
      voicesNotReady([shot], docs.characters, 'tts').length === 0
        ? await speakLines(deps, ctx, { shot, characters: docs.characters, settings, dir, name })
        : null;
    const report = kf.report!;
    const kept = !!panel && kf.keyframe?.hash === panel.keyframe.hash;
    if (panel) deps.metrics.storyboardSheetPanels.inc({ result: kept ? 'kept' : 'redrawn' });
    const board: ShotBoard = {
      keyframe: kf.keyframe!,
      createdAt: new Date().toISOString(),
      jobId: ctx.job.id,
      request: {
        imageModel: kf.imageModel,
        prompt: kf.prompt,
        seed: kf.seed,
        // The cast's and elements' images, as for takes (the scene reference is one more)
        referenceCount: shotRefs.referenceUris.length,
      },
      promptHash: boardPromptHash(shotCtx),
      consistency: report,
      characterLocks: Object.fromEntries(characters.map((c) => [c.id, c.lock.version])),
      elementLocks: Object.fromEntries(elements.map((e) => [e.id, e.lock.version])),
      audio: spoken
        ? {
            mode: 'tts',
            dialogue: spoken.mix.ref,
            lines: spoken.lines,
            voiceLocks: spoken.voiceLocks,
            lipSync: 'none',
          }
        : null,
      sheet: kept ? { keyframe: panel!.sheet, panel: panel!.panel, panels: panel!.panels } : null,
      gatewayTaskIds: kf.taskIds,
      approved: false,
      approvedAt: null,
      approvedBy: null,
      // Its reading, which the video pass reuses (docs/design/first-pass.md#the-video-reads-its-first-frame)
      seen:
        kf.seen && kf.keyframe && kf.seen.keyframeHash === kf.keyframe.hash
          ? {
              keyframeHash: kf.seen.keyframeHash,
              description: kf.seen.description,
              action: kf.seen.action,
              conflicts: kf.seen.conflicts,
              missing: kf.seen.missing ?? [],
              model: kf.seen.model,
              at: new Date().toISOString(),
            }
          : null,
    };
    await commitAs(
      deps,
      ctx,
      (tx) => {
        const c = structuredClone(tx.require<Clip>(docPath.clip(clipId), `clip ${clipId}`));
        const s = c.shots.find((x) => x.id === shotId);
        if (!s) throw notFound(`shot ${shotId}`);
        s.board = board;
        tx.set(docPath.clip(clipId), c);
      },
      `Storyboard frame c${clip.index + 1}-s${shot.index + 1} (${report.status}${report.characters.length ? ` ${report.score.toFixed(2)}` : ''})`,
    );
    deps.metrics.storyboardFrames.inc({ result: report.status });
    ctx.progress(1, 1, `frame ${report.status}`);
    return { status: report.status, score: report.score, dialogue: !!spoken };
  });
}

/**
 * `storyboard.generate`: plans the storyboarded scenes that have no clip, then draws every frame that is missing,
 * failed, stale or outdated, and waits for them.
 */
export async function storyboardGenerate(deps: HandlerDeps, ctx: JobContext) {
  const { sceneIds } = ctx.job.params as { sceneIds?: string[] };
  let docs = await docsFor(deps, ctx);
  const scenes = storyboardScenes(docs).filter((s) => !sceneIds?.length || sceneIds.includes(s.id));
  const planned = new Set(Object.values(docs.clips).map((c) => c.sceneId));
  const plans = [];
  for (const scene of scenes) {
    if (planned.has(scene.id)) continue;
    plans.push(await ctx.spawn('clip.plan', { sceneId: scene.id }, { dedupeKey: `plan:${scene.id}` }));
  }
  if (plans.length) {
    ctx.progress(0.1, 1, `planning ${plural(plans.length, 'scene')}`);
    await ctx.waitFor(plans.map((j) => j.id));
    docs = await docsFor(deps, ctx);
  }
  const ids = new Set(scenes.map((s) => s.id));
  const targets = Object.values(docs.clips)
    .filter((c) => c.sceneId && ids.has(c.sceneId))
    .flatMap((clip) =>
      clip.shots
        .filter((shot) => boardNeedsGeneration(boardState(shot, docs)))
        .map((shot) => ({ clip, shot })),
    );
  // Every frame needs its cast locked (rule R1): one failure naming who, before any frame is drawn, instead of one a frame
  assertCastReady(
    targets.map((t) => t.shot),
    docs.characters,
    docs.elements,
  );
  ctx.progress(0.2, 1, `drawing ${plural(targets.length, 'frame')}`);
  const done = await drawBoards(ctx, targets, {
    sheets: docs.project.settings.storyboard.sheet,
    plates: docs.project.settings.storyboard.plate,
  });
  // The frames are reviewed before any video (docs/design/ai-review.md#how-a-review-runs)
  await deps.services.aiReviews
    .followUp(ctx.actor, ctx.job.projectId, 'storyboard')
    .catch((err) => ctx.log.warn({ err: (err as Error).message }, 'could not queue the storyboard review'));
  return {
    scenes: scenes.length,
    planned: plans.length,
    frames: targets.length,
    failed: done.filter((j) => j?.status !== 'succeeded').length,
  };
}
