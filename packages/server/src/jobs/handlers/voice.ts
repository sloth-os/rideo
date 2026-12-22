import { join } from 'node:path';
import {
  type Character,
  docPath,
  fnv1a32,
  GATEWAY_VOICES,
  newId,
  plural,
  type VoiceCandidate,
  voiceOf,
  voiceSampleText,
} from '@rideo/shared';
import { AppError, notFound } from '../../errors';
import { extFor } from '../../media/store';
import type { JobContext } from '../queue';
import { commitAs, docsFor, gatewayOptions, type HandlerDeps } from './common';

/** `voice.design` (docs/design/dialogue.md#voice-of-a-character): voices to pick from, replacing earlier ones. */
export async function voiceDesign(deps: HandlerDeps, ctx: JobContext) {
  const { characterId } = ctx.job.params as { characterId: string };
  const projectId = ctx.job.projectId;
  const docs = await docsFor(deps, ctx);
  const c = docs.characters[characterId];
  if (!c) throw notFound(`character ${characterId}`);
  const voice = voiceOf(c);
  if (voice.lock.locked) throw new AppError('voice_locked', `${c.name}'s voice is locked (rule V2)`);
  const tts = deps.services.voices.tts();
  const lines = (docs.screenplay?.scenes ?? [])
    .flatMap((s) => s.dialogue)
    .filter((d) => d.characterId === characterId)
    .map((d) => d.line);
  const description =
    voice.description.trim() ||
    [c.identity.age, c.identity.gender, c.personality].filter((x) => x?.trim()).join(', ');
  ctx.progress(0.1, 1, 'designing voices');
  const offers = await tts.design(
    {
      name: c.name,
      description,
      text: voiceSampleText(c, lines),
      seed: fnv1a32(`voice:${characterId}:${voice.candidates.length}`),
    },
    (modality, step) => gatewayOptions(ctx, modality, step),
  );
  const candidates: VoiceCandidate[] = await deps.media.withTmpDir(async (dir) => {
    const out: VoiceCandidate[] = [];
    for (const [i, offer] of offers.entries()) {
      const { uri, mime } = offer.sample;
      const path = join(dir, `preview-${i}.${extFor(mime)}`);
      await deps.media.downloadTo(uri, path, ctx.signal);
      const sample = await deps.media.putFile(projectId, path, {
        kind: 'voices',
        name: `${c.name}-voice-${i + 1}`,
        mime,
      });
      out.push({
        id: newId('voice'),
        provider: GATEWAY_VOICES,
        voiceId: offer.voiceId,
        model: offer.model,
        source: offer.source,
        sample,
        createdAt: new Date().toISOString(),
      });
    }
    return out;
  });
  await commitAs(
    deps,
    ctx,
    (tx) => {
      const cur = structuredClone(
        tx.require<Character>(docPath.character(characterId), `character ${characterId}`),
      );
      const v = voiceOf(cur);
      if (v.lock.locked) throw new AppError('voice_locked', `${cur.name}'s voice is locked (rule V2)`);
      tx.set(docPath.character(characterId), {
        ...cur,
        voice: { ...v, description: v.description || description, candidates },
      });
    },
    `Design ${plural(candidates.length, 'voice')} for ${c.name}`,
  );
  ctx.progress(1, 1, plural(candidates.length, 'voice'));
  return { candidates: candidates.length };
}
