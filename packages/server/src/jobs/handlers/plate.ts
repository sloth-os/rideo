import { type Clip, compilePlateRequest, docPath, plateContextOf, platePromptHash } from '@rideo/shared';
import { notFound } from '../../errors';
import type { JobContext } from '../queue';
import { commitAs, docsFor, gatewayOptions, type HandlerDeps } from './common';
import { prepareShotReferences } from './keyframe';

/**
 * `clip.plate` (docs/design/storyboard.md#set-plates): the scene's set drawn empty once, from its place's and props'
 * references, and kept on the clip; every storyboard frame of the scene takes it as its last image. A plate drawn from
 * the scene as it is now is kept.
 */
export async function clipPlate(deps: HandlerDeps, ctx: JobContext) {
  const { clipId } = ctx.job.params as { clipId: string };
  const docs = await docsFor(deps, ctx);
  const clip = docs.clips[clipId];
  if (!clip) throw notFound(`clip ${clipId}`);
  const plateCtx = plateContextOf(clip, docs);
  if (!plateCtx) {
    deps.metrics.storyboardPlates.inc({ outcome: 'none' });
    return { plate: false };
  }
  const promptHash = platePromptHash(plateCtx);
  if (clip.plate?.promptHash === promptHash) {
    deps.metrics.storyboardPlates.inc({ outcome: 'kept' });
    return { plate: true, kept: true };
  }
  const settings = docs.project.settings;
  return deps.media.withTmpDir(async (dir) => {
    ctx.progress(0.1, 1, 'preparing the set’s references');
    const imageLimits = await deps.gateway.limitsFor('image', settings.models.image);
    const refs = await prepareShotReferences(deps, ctx, {
      shot: plateCtx.shot,
      characters: [],
      elements: plateCtx.elements ?? [],
      judgedElements: [],
      maxInputImages: imageLimits.limits?.max_input_images,
      dir,
    });
    const req = compilePlateRequest(plateCtx, {
      referenceUris: refs.referenceUris,
      referenceLabels: refs.referenceLabels.slice(0, refs.referenceUris.length),
      model: settings.models.image,
    });
    ctx.progress(0.3, 1, 'drawing the set');
    const task = await deps.gateway.generateImage(req, gatewayOptions(ctx, 'image', 'plate'));
    const keyframe = await deps.media.importUri(ctx.job.projectId, task.outputs![0]!.uri, {
      kind: 'keyframes',
      name: `plate-c${clip.index + 1}`,
      signal: ctx.signal,
    });
    const prompt = req.input[0]?.type === 'text' ? (req.input[0] as { text: string }).text : '';
    await commitAs(
      deps,
      ctx,
      (tx) => {
        const c = structuredClone(tx.require<Clip>(docPath.clip(clipId), `clip ${clipId}`));
        c.plate = {
          keyframe,
          promptHash,
          prompt,
          ...(task.model ? { imageModel: task.model } : {}),
          taskIds: [task.id],
          jobId: ctx.job.id,
          createdAt: new Date().toISOString(),
        };
        tx.set(docPath.clip(clipId), c);
      },
      `Set plate of clip ${clip.index + 1}`,
    );
    deps.metrics.storyboardPlates.inc({ outcome: 'drawn' });
    ctx.log.info(
      { clipId, taskId: task.id, references: refs.referenceUris.length },
      'drew the scene set plate',
    );
    return { plate: true, kept: false };
  });
}
