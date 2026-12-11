import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  absentCast,
  attemptDone,
  betterAttempt,
  boardState,
  type Character,
  type Clip,
  type ConsistencyReport,
  compileKeyframeRequest,
  compileVideoRequest,
  deskMovesOf,
  docPath,
  headCropped,
  isAcceptable,
  isPrevizShot,
  type MediaRef,
  orderedShotCharacters,
  orderedShotElements,
  type ProjectDocs,
  promptVersionOf,
  rendersPreviz,
  type Shot,
  type ShotContext,
  shotContextOf,
  stagingReasoningBudget,
  type Take,
  type TakeAudio,
  takePassesChecks,
  takeState,
  takeSwapOps,
  temporalVerdict,
} from '@rideo/shared';
import { verifyFrames } from '../../consistency/gate';
import { checkSound, silentTakeVerdict, spokenLines, withSoundVerdict } from '../../consistency/sound';
import { verifyVoices } from '../../consistency/voice';
import { watchTake, withWatchResult } from '../../consistency/watch';
import {
  assertCastReady,
  assertDirectingResources,
  assertVoicesReady,
  clipStatusOf,
} from '../../domain/clips';
import { performanceModel } from '../../domain/performance';
import { notFound } from '../../errors';
import { sampleFrames } from '../../media/frames';
import { sceneChanges } from '../../media/temporal';
import { throwIfAborted } from '../../util/abort';
import type { JobContext } from '../queue';
import { commitAs, docsFor, gatewayOptions, type HandlerDeps } from './common';
import { lipSyncPass, prepareDialogue, takeAudio, takeAudioWav } from './dialogue';
import {
  type FrameReading,
  generateKeyframe,
  prepareShotReferences,
  reconcileShot,
  stagingFor,
  withSceneReference,
} from './keyframe';
import { type PreparedPerformance, preparePerformance, withPerformanceSound } from './performance';
import { commitTake, finishTake } from './take-finish';

interface Candidate {
  local: string;
  report: ConsistencyReport;
  frames: string[];
  model: string;
  taskId: string;
}

function label(clip: Clip, shot: Shot): string {
  return `c${clip.index + 1}-s${shot.index + 1}`;
}

/** Every item of the cut showing the shot now shows `take` (`replace_source`, its range kept within the take). */
export async function swapInCut(
  deps: HandlerDeps,
  ctx: JobContext,
  clipId: string,
  shotId: string,
  take: Take,
) {
  const timeline = (await docsFor(deps, ctx)).timeline;
  if (!timeline || !take.video) return;
  const ops = takeSwapOps(timeline, { clipId, shotId, takeId: take.id, media: take.video });
  if (ops.length) await deps.services.edit.applyOps(ctx.actor, ctx.job.projectId, ops);
}

/**
 * The scene reference frame (docs/design/continuity.md#scene-reference-frame): the keyframe of the clip's first shot's
 * selected, acceptable take (or its approved board frame), for every later shot of the clip.
 */
export function sceneReferenceOf(clip: Clip, shot: Shot, docs: ProjectDocs): MediaRef | null {
  const anchor = [...clip.shots].sort((a, b) => a.index - b.index)[0];
  if (!anchor || anchor.id === shot.id) return null;
  const take = anchor.takes.find((t) => t.id === anchor.selectedTakeId);
  if (take && isAcceptable(takeState(take, anchor, docs.characters, docs.elements)) && take.keyframe)
    return take.keyframe;
  if (anchor.board && boardState(anchor, docs) === 'approved') return anchor.board.keyframe;
  return null;
}

/**
 * The shot pipeline (docs/design/generation-pipeline.md#shot-pipeline) enforcing the consistency rules
 * R1 (locks), R3 (deterministic conditioning), R4 (judge gate with retries), R5 (continuity) and R9.
 */
export async function shotGenerate(deps: HandlerDeps, ctx: JobContext) {
  const {
    clipId,
    shotId,
    variation = 0,
    startFrame,
  } = ctx.job.params as {
    clipId: string;
    shotId: string;
    variation?: number;
    /** A remake of a failed sequence segment starts from its first frame (docs/design/multi-shot.md). */
    startFrame?: MediaRef;
  };
  const projectId = ctx.job.projectId;
  const docs = await docsFor(deps, ctx);
  const clip = docs.clips[clipId];
  if (!clip) throw notFound(`clip ${clipId}`);
  const shot = clip.shots.find((s) => s.id === shotId);
  if (!shot) throw notFound(`shot ${shotId}`);
  const existing = shot.takes.find((t) => t.jobId === ctx.job.id);
  if (existing) return { takeId: existing.id, status: existing.consistency.status, reused: true };
  // Directing controls (docs/design/directing.md): frames and motion references are project resources.
  assertDirectingResources(shot, (id) => (id ? (docs.resources[id] ?? null) : null));
  assertCastReady([shot], docs.characters, docs.elements);
  assertVoicesReady(deps, [shot], docs.characters, docs.project.settings);

  const characters = orderedShotCharacters(shot, docs.characters);
  // The shot's location, props and styles (docs/design/elements.md): conditioned always, judged when configured.
  const elements = orderedShotElements(shot, docs.elements);
  const settings = docs.project.settings;
  const judgedElements = settings.consistency.judgeElements ? elements : [];
  const judge = settings.consistency.judge === 'off' ? deps.offJudge : deps.judge;
  const { threshold, maxAttempts } = settings.consistency;
  const name = label(clip, shot);

  await commitAs(
    deps,
    ctx,
    (tx) => {
      const c = structuredClone(tx.require<Clip>(docPath.clip(clipId), `clip ${clipId}`));
      const s = c.shots.find((x) => x.id === shotId);
      if (!s) throw notFound(`shot ${shotId}`);
      s.status = 'generating';
      s.lastError = null;
      if (c.status === 'approved') {
        c.approvedAt = null;
        c.approvedBy = null;
        c.status = 'review';
      }
      c.status = clipStatusOf(c);
      tx.set(docPath.clip(clipId), c);
    },
    `Generate shot ${name}`,
  );

  try {
    return await deps.media.withTmpDir(async (dir) => {
      ctx.progress(0.02, 1, 'preparing references');
      // A performance (docs/design/performance.md): the performance model acts it from the shot's first frame.
      const performance = shot.motionReference?.mode === 'performance' ? shot.motionReference : null;
      const videoModel = performance
        ? await performanceModel(deps, settings.models.performance)
        : settings.models.video;
      const [imageLimits, videoLimits] = await Promise.all([
        deps.gateway.limitsFor('image', settings.models.image),
        deps.gateway.limitsFor('video', videoModel),
      ]);
      const refs = await prepareShotReferences(deps, ctx, {
        shot,
        characters,
        elements,
        judgedElements,
        maxInputImages: imageLimits.limits?.max_input_images,
        dir,
        headCrop: headCropped({ shot, settings }),
      });
      const { referenceUris, judgeRefs, elementJudgeRefs } = refs;
      // A previz take re-renders the desk's clay clip from references alone, on a model that takes reference videos
      // (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot): its images are sized for the video
      // model and named in its prompt, and no frame is drawn, chained or read for it.
      // `settings.previz.takes` may animate its frame instead, or route by the shot
      // (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes)
      const rerendered = rendersPreviz(shot, settings, deskMovesOf(shot, clip));
      const previz =
        rerendered && !!shot.motionReference && videoLimits.limits?.supports_reference_video !== false;
      const previzRefs = previz
        ? await prepareShotReferences(deps, ctx, {
            shot,
            characters,
            elements,
            judgedElements,
            maxInputImages: videoLimits.limits?.max_input_images,
            dir,
          })
        : null;
      // Version 2 adds the scene and the previous shot's end state (docs/design/continuity.md#prompts-version-2).
      const shotCtx: ShotContext = { ...shotContextOf(shot, docs, clip), characters, elements };
      const v2 = promptVersionOf(settings) >= 2;
      const sceneRefMedia = v2 ? sceneReferenceOf(clip, shot, docs) : null;
      const sceneRef = sceneRefMedia
        ? {
            uri: await deps.media.pngDataUri(projectId, sceneRefMedia, 1024),
            png: await deps.media.pngBuffer(projectId, sceneRefMedia, 512),
          }
        : null;
      const maxImages = imageLimits.limits?.max_input_images;
      // One more image for the keyframe, when the image model takes at least three and there is room
      const withScene =
        !!sceneRef && (maxImages === undefined || (maxImages >= 3 && referenceUris.length < maxImages));
      const keyframeRefs = withSceneReference(refs, withScene ? sceneRef!.uri : null);
      const qualityChecks = settings.consistency.qualityChecks === true;
      // Who must not be in the frames: the clip's cast who are not in this shot
      const absent = absentCast(shotCtx.offscreen, docs.characters);
      const castOnly = settings.consistency.castOnly === true;
      const keyframeQuality = qualityChecks
        ? { threshold: settings.consistency.qualityThreshold, absent, castOnly }
        : undefined;

      // R5: continuity chaining from the previous shot's passing take.
      let firstFrame: { uri: string; source: Take['request']['firstFrameSource'] } | null = null;
      if (!previz && shot.continuity === 'continuous') {
        const prev = clip.shots.find((s) => s.index === shot.index - 1);
        const prevTake = prev?.takes.find((t) => t.id === prev.selectedTakeId);
        if (
          prev &&
          prevTake?.lastFrame &&
          isAcceptable(takeState(prevTake, prev, docs.characters, docs.elements))
        ) {
          firstFrame = {
            uri: await deps.media.pngDataUri(projectId, prevTake.lastFrame, 1920),
            source: 'previous_shot',
          };
        }
      }

      let keyframeRef: MediaRef | null = null;
      let keyframeReport: ConsistencyReport | null = null;
      // The keyframe's reading by the staging check, reused for the video prompt
      let keyframeSeen: FrameReading | null = null;
      let imageModel: string | undefined;
      const taskIds: string[] = [];
      // An image resource as a frame (videos go through modelVideoUri)
      const resourceUri = (id: string) => deps.media.pngDataUri(projectId, docs.resources[id]!.media, 1920);
      // A start frame chosen by the director wins over continuity, the board and the keyframe.
      if (!previz && shot.startFrame.mode === 'resource' && shot.startFrame.resourceId)
        firstFrame = { uri: await resourceUri(shot.startFrame.resourceId), source: 'resource' };
      // A remake of a sequence's segment keeps the sequence's look (docs/design/multi-shot.md#splitting-and-verification)
      if (!previz && !firstFrame && startFrame)
        firstFrame = { uri: await deps.media.pngDataUri(projectId, startFrame, 1920), source: 'sequence' };
      // An approved, current storyboard frame is the first frame: no second image generation
      // (docs/design/storyboard.md#video-pass).
      if (!previz && !firstFrame && shot.board && boardState(shot, docs) === 'approved') {
        keyframeRef = shot.board.keyframe;
        keyframeReport = shot.board.consistency;
        imageModel = shot.board.request.imageModel;
        firstFrame = { uri: await deps.media.pngDataUri(projectId, keyframeRef, 1920), source: 'storyboard' };
      }
      if (!previz && !firstFrame && settings.generation.keyframes) {
        const keyframeStarted = Date.now();
        const kf = await generateKeyframe(deps, ctx, {
          shotCtx: {
            ...shotCtx,
            sceneReference: keyframeRefs.sceneReference,
          },
          refs: keyframeRefs.refs,
          judge,
          judgedElements,
          threshold,
          maxAttempts,
          name,
          step: 'keyframe',
          variation,
          quality: keyframeQuality,
          // Drawn again while it contradicts its shot (docs/design/first-pass.md#frames-that-follow-their-shot)
          staging: stagingFor(shotCtx, 'keyframe', withScene ? sceneRefMedia : null),
          progress: (attempt) =>
            ctx.progress(
              0.05 + (0.3 * attempt) / maxAttempts,
              1,
              `keyframe attempt ${attempt + 1}/${maxAttempts}`,
            ),
        });
        keyframeRef = kf.keyframe;
        keyframeReport = kf.report;
        imageModel = kf.imageModel;
        keyframeSeen = kf.seen ?? null;
        taskIds.push(...kf.taskIds);
        deps.metrics.shotStepSeconds.observe({ step: 'keyframe' }, (Date.now() - keyframeStarted) / 1000);
        if (kf.report) deps.metrics.takeAttempts.observe({ stage: 'keyframe' }, kf.report.attempts);
        if (keyframeReport?.status === 'failed') {
          // Never spend a video generation on an unverified identity: save the evidence for review.
          const kfRequest = compileKeyframeRequest(shotCtx, {
            referenceUris: [],
            attempt: maxAttempts - 1,
            variation,
          });
          const take = await commitTake(deps, ctx, clipId, shotId, {
            keyframe: keyframeRef,
            video: null,
            lastFrame: null,
            report: { ...keyframeReport, note: 'keyframe failed the consistency gate; no video generated' },
            request: {
              imageModel,
              prompt: (kfRequest.input[0] as { text: string }).text,
              seed: kfRequest.parameters?.seed ?? 0,
              durationSec: shot.durationSec,
              firstFrameSource: 'none',
              referenceCount: referenceUris.length,
              lastFrameSource: null,
              motionReference: null,
              multiShot: null,
            },
            taskIds,
            characters,
            elements,
            audio: null,
            variation,
          });
          return { takeId: take.id, status: 'failed', stage: 'keyframe' };
        }
        firstFrame = keyframeRef
          ? { uri: await deps.media.pngDataUri(projectId, keyframeRef, 1920), source: 'keyframe' }
          : null;
      }

      // The end frame (docs/design/directing.md): generated and verified like the start keyframe (R4), or a resource.
      let endFrameInput: { uri: string; source: 'generated' | 'resource' } | null = null;
      let endKeyframe: MediaRef | null = null;
      const lastFrameAccepted = !previz && videoLimits.limits?.supports_last_frame !== false;
      if (shot.endFrame.mode === 'resource' && shot.endFrame.resourceId && lastFrameAccepted)
        endFrameInput = { uri: await resourceUri(shot.endFrame.resourceId), source: 'resource' };
      if (shot.endFrame.mode === 'generate' && lastFrameAccepted) {
        const endCtx: ShotContext = {
          ...shotCtx,
          shot: { ...shot, description: shot.endFrame.description, promptOverride: null },
        };
        const end = await generateKeyframe(deps, ctx, {
          shotCtx: endCtx,
          refs,
          judge,
          judgedElements,
          threshold,
          maxAttempts,
          name: `${name}-end`,
          step: 'end-keyframe',
          quality: keyframeQuality,
          variation: variation + 50,
          progress: (attempt) => ctx.progress(0.3, 1, `end frame attempt ${attempt + 1}/${maxAttempts}`),
        });
        taskIds.push(...end.taskIds);
        endKeyframe = end.keyframe;
        if (end.report?.status === 'failed') {
          const take = await commitTake(deps, ctx, clipId, shotId, {
            keyframe: keyframeRef,
            endKeyframe,
            video: null,
            lastFrame: null,
            report: { ...end.report, note: 'end frame failed the consistency gate; no video generated' },
            request: {
              imageModel: end.imageModel ?? imageModel,
              prompt: end.prompt,
              seed: end.seed,
              durationSec: shot.durationSec,
              firstFrameSource: firstFrame?.source ?? 'none',
              referenceCount: referenceUris.length,
              lastFrameSource: 'generated',
              motionReference: null,
              multiShot: null,
            },
            taskIds,
            characters,
            elements,
            audio: null,
            variation,
          });
          return { takeId: take.id, status: 'failed', stage: 'end-keyframe' };
        }
        if (endKeyframe)
          endFrameInput = {
            uri: await deps.media.pngDataUri(projectId, endKeyframe, 1920),
            source: 'generated',
          };
      }
      if (shot.endFrame.mode !== 'none' && !lastFrameAccepted && !previz)
        ctx.log.warn(
          { model: videoLimits.model },
          'the video model takes no last frame; the end frame is not used',
        );
      // The video reads its first frame (docs/design/first-pass.md#the-video-reads-its-first-frame): its prompt
      // describes a storyboard frame or a keyframe as drawn, so it never asks the model to morph it
      const frameSeen =
        v2 && keyframeRef && (firstFrame?.source === 'storyboard' || firstFrame?.source === 'keyframe')
          ? keyframeSeen && keyframeSeen.keyframeHash === keyframeRef.hash
            ? { description: keyframeSeen.description, action: keyframeSeen.action }
            : await seeFirstFrame(deps, ctx, {
                clipId,
                shot,
                characters,
                keyframe: keyframeRef,
                source: firstFrame.source,
                reasoningBudget: stagingReasoningBudget(shotCtx.settings.consistency),
              })
          : null;
      const videoCtx: ShotContext = previzRefs
        ? {
            ...shotCtx,
            referenceLabels: previzRefs.referenceLabels.slice(0, previzRefs.referenceUris.length),
          }
        : frameSeen
          ? { ...shotCtx, frameSeen }
          : shotCtx;
      // The motion reference, when the model accepts reference videos; a previz clip only for a take that re-renders it.
      const motionReference =
        shot.motionReference &&
        videoLimits.limits?.supports_reference_video !== false &&
        (!isPrevizShot(shot) || rerendered)
          ? shot.motionReference
          : null;
      // A performance is normalized and trimmed to the shot; the performer speaks the lines (no dialogue voices).
      const performed: PreparedPerformance | null = performance
        ? await preparePerformance(deps, ctx, {
            resource: docs.resources[performance.resourceId]!,
            maxSec: shot.durationSec,
            fps: settings.fps,
            dir,
          })
        : null;
      // a model link when videos go to models as links (docs/design/public-links.md#videos-to-models), else inline
      const referenceVideoUri = performed
        ? performed.uri
        : motionReference
          ? await deps.services.links.modelVideoUri(ctx, {
              target: { kind: 'resource', resourceId: motionReference.resourceId },
              media: docs.resources[motionReference.resourceId]!.media,
            })
          : undefined;

      // Dialogue (docs/design/dialogue.md): TTS lines and their mix, or the speakers' samples for native audio.
      const dialogue = performed
        ? null
        : await prepareDialogue(deps, ctx, {
            shot,
            characters: docs.characters,
            settings,
            videoLimits: videoLimits.limits,
            dir,
            name,
          });
      const videoOpts = (attempt: number) => ({
        firstFrameUri: firstFrame?.uri,
        lastFrameUri: endFrameInput?.uri,
        referenceVideoUri,
        variation,
        referenceUris: previzRefs ? previzRefs.referenceUris : referenceUris,
        attempt,
        model: videoModel,
        limits: videoLimits.limits,
        ...(dialogue
          ? {
              referenceAudioUris: dialogue.referenceAudioUris,
              // TTS takes are heard through the mix; the model renders sound only when the mix drives it.
              includeAudio: dialogue.mode === 'native' || dialogue.conditioned,
              durationSec: dialogue.durationSec,
            }
          : {}),
        // The take lasts the performance when it is shorter than the shot; its sound is muxed on afterwards
        ...(performed
          ? {
              includeAudio: false,
              durationSec: Math.max(1, Math.min(shot.durationSec, performed.durationSec)),
            }
          : {}),
      });
      const judgeVoices = dialogue?.mode === 'native' && settings.consistency.judgeVoices;
      // The sound check (docs/design/continuity.md#quality-checks-in-the-gate): takes that carry their own voices.
      const dialogueMode = settings.dialogue?.mode ?? 'off';
      const voiced =
        dialogueMode === 'native' || (dialogueMode === 'off' && settings.generation.includeAudio === true);
      const listen = qualityChecks && !!deps.llm.omni && !performed && voiced;
      const place = docs.screenplay?.scenes.find((s) => s.id === clip.sceneId)?.location ?? '';

      let best: Candidate | null = null;
      const videoTaskIds: string[] = [];
      let videoReq = compileVideoRequest(videoCtx, videoOpts(0));
      // What the last attempt's watch found wrong, for the next take to show instead
      // (docs/design/first-pass.md#a-take-that-fails-is-told-what-to-correct)
      let correction: string | null = null;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        throwIfAborted(ctx.signal);
        ctx.progress(0.35 + (0.45 * attempt) / maxAttempts, 1, `video attempt ${attempt + 1}/${maxAttempts}`);
        videoReq = compileVideoRequest({ ...videoCtx, correction }, videoOpts(attempt));
        const videoStarted = Date.now();
        const task = await deps.gateway.generateVideo(
          videoReq,
          gatewayOptions(ctx, 'video', 'video', attempt),
        );
        taskIds.push(task.id);
        videoTaskIds.push(task.id);
        // The raw (unwatermarked) generation stays in the temp dir; only the watermarked take is stored.
        const raw = join(dir, `raw-${attempt}.mp4`);
        await deps.media.downloadTo(task.outputs![0]!.uri, raw, ctx.signal);
        deps.metrics.shotStepSeconds.observe({ step: 'video' }, (Date.now() - videoStarted) / 1000);
        const verifyStarted = Date.now();
        const probe = await deps.ff.probe(raw);
        // The temporal check: a single shot must not jump (docs/design/continuity.md#quality-checks-in-the-gate).
        const temporal = qualityChecks
          ? temporalVerdict(await sceneChanges(deps.ff, raw, { signal: ctx.signal }))
          : null;
        // Heard while the judge looks at the frames; a check that fails holds nothing back.
        const sound =
          listen && probe.hasAudio
            ? checkSound({
                llm: deps.llm,
                ff: deps.ff,
                video: raw,
                clip: join(dir, `sound-${attempt}.mp4`),
                shot,
                characters: docs.characters,
                place,
                voiced,
                musicAllowed: settings.generation.modelMusic === true,
                rejectMusic: settings.consistency.rejectMusic === true,
                metrics: deps.metrics,
                log: ctx.log,
                signal: ctx.signal,
              }).catch(() => null)
            : null;
        // Watched whole while the judge looks at the frames (docs/design/ai-review.md#takes-watched-whole)
        const watched =
          settings.review?.watchTakes === true && qualityChecks && !performed
            ? watchTake({
                llm: deps.llm,
                ff: deps.ff,
                video: raw,
                clip: join(dir, `watch-${attempt}.mp4`),
                // The shot as the video was asked to make it
                shot: frameSeen ? { ...shot, ...frameSeen } : shot,
                characters,
                references: judgeRefs,
                offscreen: shotCtx.offscreen ?? [],
                allCharacters: docs.characters,
                place,
                castOnly,
                durationSec: probe.durationSec || shot.durationSec,
                qualityThreshold: settings.consistency.qualityThreshold,
                metrics: deps.metrics,
                log: ctx.log,
                signal: ctx.signal,
              }).catch(() => null)
            : null;
        ctx.progress(0.8, 1, 'verifying identity');
        const framePaths = await sampleFrames(
          deps.ff,
          raw,
          probe.durationSec || shot.durationSec,
          dir,
          `f${attempt}`,
          { maxWidth: 512, signal: ctx.signal },
        );
        const frameBufs = await Promise.all(framePaths.map((p) => readFile(p)));
        let report = await verifyFrames({
          judge,
          shot,
          characters,
          references: judgeRefs,
          elements: judgedElements,
          elementReferences: elementJudgeRefs,
          frames: frameBufs,
          frameRefs: [],
          threshold,
          attempts: attempt + 1,
          metrics: deps.metrics,
          log: ctx.log,
          signal: ctx.signal,
          ...(qualityChecks
            ? {
                quality: {
                  threshold: settings.consistency.qualityThreshold,
                  sceneReference: sceneRef?.png,
                  temporal,
                  absent,
                  castOnly,
                },
              }
            : {}),
        });
        if (sound) report = withSoundVerdict(report, await sound);
        else if (listen && !probe.hasAudio && spokenLines(shot, docs.characters).length)
          report = withSoundVerdict(report, silentTakeVerdict(spokenLines(shot, docs.characters)));
        if (watched) report = withWatchResult(report, await watched);
        if (judgeVoices && dialogue) {
          // Rule V4: the speakers must sound like their locked voices.
          ctx.progress(0.82, 1, 'checking the voices');
          report = await verifyVoices({
            judge: deps.voiceJudge,
            report,
            speakers: dialogue.speakers,
            audio: await takeAudioWav(deps, raw, dir, `a${attempt}`, ctx.signal),
            lines: dialogue.judgeLines,
            threshold,
            metrics: deps.metrics,
            log: ctx.log,
            signal: ctx.signal,
          });
        }
        const candidate: Candidate = {
          local: raw,
          report,
          frames: framePaths,
          model: task.model,
          taskId: task.id,
        };
        deps.metrics.consistencyScore.observe({}, report.score);
        deps.metrics.shotStepSeconds.observe({ step: 'verify' }, (Date.now() - verifyStarted) / 1000);
        // Identity first, then the quality checks, then the score (docs/design/continuity.md#quality-checks-in-the-gate).
        if (betterAttempt(report, best?.report ?? null)) best = candidate;
        if (attemptDone(report)) break;
        correction = report.quality?.watch?.fix?.trim() || correction;
        if (report.status === 'failed')
          ctx.log.info({ attempt, score: report.score }, 'video failed the consistency gate');
        else
          ctx.log.info(
            {
              attempt,
              physics: report.quality?.physics,
              jumps: report.quality?.temporal?.jumps,
              heard: report.quality?.sound?.lines.map((l) => l.heard),
              issues: report.quality?.issues.slice(0, 3),
            },
            'video failed the quality checks',
          );
      }
      // The report counts every attempt made, also when an earlier one is the best (docs/design/character-consistency.md).
      let final: Candidate = { ...best!, report: { ...best!.report, attempts: videoTaskIds.length } };
      deps.metrics.takeAttempts.observe({ stage: 'video' }, final.report.attempts);
      // Attempts the gate threw away are waste (docs/design/observability.md#usage-ledger).
      deps.usage?.meter.discard(videoTaskIds.filter((id) => id !== final.taskId));
      let lipSync: TakeAudio['lipSync'] = dialogue?.conditioned ? 'conditioned' : 'none';
      if (
        dialogue?.mode === 'tts' &&
        dialogue.mix &&
        !dialogue.conditioned &&
        settings.dialogue.lipSync &&
        final.report.status !== 'failed' &&
        shot.characterIds.some((id) => dialogue.voiceLocks[id] !== undefined)
      ) {
        // The model could not take the mix: a lip-sync pass re-renders the take, judged again (R4).
        ctx.progress(0.86, 1, 'lip sync');
        const synced = await lipSyncPass(deps, ctx, {
          video: final.local,
          mixUri: dialogue.mix.uri,
          settings,
          dir,
          attempt: 0,
        });
        if (synced) {
          taskIds.push(synced.taskId);
          const probe = await deps.ff.probe(synced.path);
          const framePaths = await sampleFrames(
            deps.ff,
            synced.path,
            probe.durationSec || shot.durationSec,
            dir,
            'lipsync',
            { maxWidth: 512, signal: ctx.signal },
          );
          const report = await verifyFrames({
            judge,
            shot,
            characters,
            references: judgeRefs,
            elements: judgedElements,
            elementReferences: elementJudgeRefs,
            frames: await Promise.all(framePaths.map((p) => readFile(p))),
            frameRefs: [],
            threshold,
            attempts: final.report.attempts,
            metrics: deps.metrics,
            log: ctx.log,
            signal: ctx.signal,
          });
          if (report.status !== 'failed') {
            final = { ...final, local: synced.path, report, frames: framePaths };
            lipSync = 'pass';
          } else {
            ctx.log.info(
              { score: report.score },
              'lip-synced take failed the consistency gate; keeping the first render',
            );
          }
        }
      }

      if (performed) {
        if (performed.hasAudio)
          final = {
            ...final,
            local: await withPerformanceSound(deps, ctx, { video: final.local, performance: performed, dir }),
          };
        deps.metrics.performanceTakes.inc({
          outcome: final.report.status === 'failed' ? 'failed' : 'passed',
        });
        ctx.log.info({ model: final.model, score: final.report.score }, 'performance take');
      }

      // Watermark (single re-encode), poster, last frame, evidence frames, provenance.
      const done = await finishTake(deps, ctx, {
        local: final.local,
        frames: final.frames,
        dir,
        name,
        title: docs.project.title,
        clipId,
        shotId,
        models: { imageModel, videoModel: final.model || undefined },
        report: final.report,
        keyframe: keyframeRef,
        fallbackDurationSec: shot.durationSec,
      });
      const { takeId, video, lastFrame, frames, watermarkId, contentCredentials } = done;
      const prompt = videoReq.input[0]?.type === 'text' ? (videoReq.input[0] as { text: string }).text : '';
      const take = await commitTake(deps, ctx, clipId, shotId, {
        id: takeId,
        keyframe: keyframeRef,
        video,
        lastFrame,
        report: { ...final.report, frames: keyframeReport ? [...keyframeReport.frames, ...frames] : frames },
        request: {
          imageModel,
          videoModel: final.model || undefined,
          prompt,
          seed: videoReq.parameters?.seed ?? 0,
          durationSec: videoReq.parameters?.duration_seconds ?? shot.durationSec,
          firstFrameSource: firstFrame?.source ?? 'none',
          referenceCount: previzRefs ? previzRefs.referenceUris.length : referenceUris.length,
          lastFrameSource: endFrameInput?.source ?? null,
          motionReference,
          multiShot: null,
        },
        taskIds,
        watermarkId,
        contentCredentials,
        characters,
        elements,
        audio: dialogue ? takeAudio(dialogue, lipSync) : null,
        endKeyframe,
        variation,
        selectIfPasses: (ctx.job.params as { selectIfPasses?: boolean }).selectIfPasses === true,
      });
      // A regeneration a feedback recommendation asked for replaces the shot's old take in the cut when it passes every
      // check; otherwise a person chooses (docs/design/feedback.md#when-a-fix-does-not-pass).
      if ((ctx.job.params as { swapInCut?: boolean }).swapInCut && take.video) {
        if (takePassesChecks(take, shot, docs.characters, docs.elements))
          await swapInCut(deps, ctx, clipId, shotId, take).catch((err) =>
            ctx.log.warn({ err: (err as Error).message }, 'could not put the new take in the cut'),
          );
        else
          ctx.log.info(
            { takeId: take.id },
            'the fix did not pass its checks; the cut keeps the previous take',
          );
      }
      ctx.progress(1, 1, `take ${final.report.status}`);
      return { takeId: take.id, status: final.report.status, score: final.report.score };
    });
  } catch (err) {
    if (shot.motionReference?.mode === 'performance' && !ctx.signal.aborted)
      deps.metrics.performanceTakes.inc({ outcome: 'error' });
    await commitAs(
      deps,
      ctx,
      (tx) => {
        const c = structuredClone(tx.get<Clip>(docPath.clip(clipId)));
        const s = c?.shots.find((x) => x.id === shotId);
        if (!c || !s) return;
        s.status = ctx.signal.aborted ? (s.takes.length ? 'needs_review' : 'planned') : 'failed';
        s.lastError = ctx.signal.aborted
          ? 'cancelled'
          : err instanceof Error
            ? err.message.slice(0, 2000)
            : String(err);
        c.status = clipStatusOf(c);
        tx.set(docPath.clip(clipId), c);
      },
      `Shot ${name} ${ctx.signal.aborted ? 'cancelled' : 'failed'}`,
    ).catch(() => undefined);
    throw err;
  }
}

/**
 * The shot's text as its first frame shows it (`frame.reconcile`, docs/design/first-pass.md#the-video-reads-its-first-frame):
 * a storyboard frame's is made once and kept on the board; a keyframe's for this generation. Null when the model
 * cannot say (the planned text is used, as before).
 */
async function seeFirstFrame(
  deps: HandlerDeps,
  ctx: JobContext,
  opts: {
    clipId: string;
    shot: Shot;
    characters: Character[];
    keyframe: MediaRef;
    source: 'storyboard' | 'keyframe';
    /** consistency.stagingReasoning (docs/design/first-pass.md#the-staging-checks-reasoning-capped) */
    reasoningBudget?: number;
  },
): Promise<{ description: string; action: string } | null> {
  const { shot, keyframe, source } = opts;
  if (shot.promptOverride?.trim()) return null;
  const kept = source === 'storyboard' ? shot.board?.seen : null;
  if (kept && kept.keyframeHash === keyframe.hash)
    return { description: kept.description, action: kept.action };
  try {
    const out = await deps.llm.reconcileFrame(
      { shot: reconcileShot(shot, opts.characters) },
      await deps.media.pngBuffer(ctx.job.projectId, keyframe, 1024),
      ctx.signal,
      undefined,
      opts.reasoningBudget,
    );
    deps.metrics.frameReconciles.inc({
      source,
      outcome: out.redraw ? 'redraw' : out.conflicts.length ? 'adjusted' : 'agreed',
    });
    ctx.log.info(
      { projectId: ctx.job.projectId, shotId: shot.id, source, conflicts: out.conflicts },
      'first frame read for the video prompt',
    );
    if (source === 'storyboard')
      await commitAs(
        deps,
        ctx,
        (tx) => {
          const clip = tx.require<Clip>(docPath.clip(opts.clipId), `clip ${opts.clipId}`);
          const shots = clip.shots.map((s) =>
            s.id === shot.id && s.board && s.board.keyframe.hash === keyframe.hash
              ? {
                  ...s,
                  board: {
                    ...s.board,
                    seen: {
                      keyframeHash: keyframe.hash,
                      description: out.description,
                      action: out.action,
                      conflicts: out.conflicts,
                      model: deps.llm.vision.model,
                      at: new Date().toISOString(),
                    },
                  },
                }
              : s,
          );
          tx.set(docPath.clip(opts.clipId), { ...clip, shots });
        },
        `Read the storyboard frame of ${shot.id} for its video`,
      );
    return { description: out.description, action: out.action };
  } catch (err) {
    throwIfAborted(ctx.signal);
    deps.metrics.frameReconciles.inc({ source, outcome: 'error' });
    ctx.log.warn(
      { projectId: ctx.job.projectId, shotId: shot.id, err: (err as Error).message },
      'could not read the first frame; the video prompt keeps the planned text',
    );
    return null;
  }
}
