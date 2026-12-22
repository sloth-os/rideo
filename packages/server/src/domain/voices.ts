import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type Actor,
  type Character,
  type ConsentInput,
  canonicalJson,
  dialogueMode,
  docPath,
  GATEWAY_VOICES,
  type Job,
  newId,
  type Voice,
  voiceOf,
  voiceProblem,
  voiceSpeakable,
} from '@rideo/shared';
import type { SpeechClient } from '../ai/speech';
import { AppError, invalid, notFound } from '../errors';
import { sha256 } from '../util/crypto';
import { Service } from './base';
import { consentRecord, type UploadSource } from './story';

/** Provider, voice id, sample and description: relocking an unchanged voice keeps its version (rule V6). */
export function voiceIdentityHash(v: Voice): string {
  return sha256(
    canonicalJson({
      provider: v.provider,
      voiceId: v.voiceId,
      sample: v.sample?.hash ?? null,
      description: v.description,
    }),
  );
}

/** What a clone is made from: the start of the recording, as every provider takes it (MiniMax up to 5 minutes). */
const RECORDING_SEC = 290;
/** The voice's sample: the reference audio of native takes and the speaker check's reference. */
const SAMPLE_SEC = 20;

const voiceLocked = (c: Character) =>
  new AppError('voice_locked', `${c.name}'s voice is locked; unlock the voice before changing it (rule V2)`);

/** Character voices (docs/design/dialogue.md#voice-of-a-character): design, pick, clone, lock. */
export class VoiceService extends Service {
  tts(): SpeechClient {
    if (!this.deps.tts)
      throw new AppError(
        'tts_unavailable',
        'Voices need a speech model: set one in Settings → Voices and sound (RIDEO_TTS_MODEL)',
      );
    return this.deps.tts;
  }

  private async character(projectId: string, id: string): Promise<Character> {
    const c = (await this.deps.projects.docs(projectId)).characters[id];
    if (!c) throw notFound(`character ${id}`);
    return c;
  }

  private async updateVoice(
    actor: Actor,
    projectId: string,
    id: string,
    message: (c: Character) => string,
    fn: (v: Voice, c: Character) => Voice,
  ): Promise<Character> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const c = structuredClone(tx.require<Character>(docPath.character(id), `character ${id}`));
        const next: Character = { ...c, voice: fn(voiceOf(c), c) };
        tx.set(docPath.character(id), next);
        return next;
      },
      { message },
    );
    return result;
  }

  /**
   * Casting (docs/design/agents.md#many-things-at-once): voices for every speaking character without one, then the
   * first candidate picked and the voice locked when asked (a `voices.cast` job).
   */
  async cast(
    actor: Actor,
    projectId: string,
    input: { characterIds?: string[]; pick?: boolean; lock?: boolean } = {},
  ): Promise<Job> {
    this.tts();
    const docs = await this.deps.projects.docs(projectId);
    for (const id of input.characterIds ?? []) if (!docs.characters[id]) throw notFound(`character ${id}`);
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'voices.cast',
      params: { characterIds: input.characterIds ?? null, pick: !!input.pick, lock: !!input.lock },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: 'voices:cast',
    });
  }

  /** Starts `voice.design`: voices to choose from, made from the description and reading the character's own lines. */
  async design(actor: Actor, projectId: string, id: string): Promise<Job> {
    const c = await this.character(projectId, id);
    if (voiceOf(c).lock.locked) throw voiceLocked(c);
    this.tts();
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'voice.design',
      params: { characterId: id },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: `voice:${id}`,
      priority: 5,
    });
  }

  /** The picked candidate becomes the voice: it is a finished voice already, so nothing is asked of the gateway. */
  async select(actor: Actor, projectId: string, id: string, candidateId: string): Promise<Character> {
    const docs = await this.deps.projects.docs(projectId);
    const tts = dialogueMode(docs.project.settings) === 'tts';
    return this.updateVoice(
      actor,
      projectId,
      id,
      (x) => `Choose a voice for ${x.name}`,
      (cur, x) => {
        if (cur.lock.locked) throw voiceLocked(x);
        const candidate = cur.candidates.find((y) => y.id === candidateId);
        if (!candidate) throw notFound(`voice candidate ${candidateId}`);
        if (tts && !voiceSpeakable(candidate))
          throw invalid(
            `This voice was offered before voices came from mm-gateway’s speech API, which cannot speak it: design voices for ${x.name} again`,
          );
        return {
          ...cur,
          provider: candidate.provider,
          voiceId: candidate.voiceId,
          model: candidate.model,
          source: candidate.source,
          sample: candidate.sample,
          consent: undefined,
        };
      },
    );
  }

  /** A clone of a recording; a real person's voice needs a consent record (docs/design/provenance.md). */
  async clone(
    actor: Actor,
    projectId: string,
    id: string,
    source: UploadSource,
    consentInput: ConsentInput | undefined,
  ): Promise<Character> {
    const c = await this.character(projectId, id);
    if (voiceOf(c).lock.locked) throw voiceLocked(c);
    const consent = consentRecord(actor, consentInput, 'voice sample');
    const tts = this.tts();
    await tts.requireCloning();
    const upload =
      'uri' in source
        ? await this.deps.media.importUri(projectId, source.uri, {
            kind: 'voices',
            name: `${c.name}-recording`,
            maxBytes: 50 * 1024 * 1024,
          })
        : await this.deps.media.putFile(projectId, source.file, {
            kind: 'voices',
            name: `${c.name}-recording`,
            mime: source.mime,
          });
    if (!/^(audio|video)\//.test(upload.mime) || upload.hasAudio === false)
      throw invalid('a voice sample must be an audio recording');
    const local = await this.deps.media.localPath(projectId, upload);
    const { voice, sample } = await this.deps.media.withTmpDir(async (dir) => {
      const cut = async (file: string, sec: number, codec: string[]) => {
        const out = join(dir, file);
        await this.deps.ff.run(['-i', local, '-t', String(sec), '-vn', '-ac', '1', ...codec, out]);
        return out;
      };
      const mp3 = await cut('recording.mp3', RECORDING_SEC, [
        '-ar',
        '44100',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '128k',
      ]);
      const wav = await cut('sample.wav', SAMPLE_SEC, ['-ar', '24000', '-c:a', 'pcm_s16le']);
      const cloned = await tts.clone(
        {
          name: c.name,
          recording: `data:audio/mpeg;base64,${(await readFile(mp3)).toString('base64')}`,
          durationSec: (await this.deps.ff.probe(mp3)).durationSec,
        },
        {
          idempotencyKey: `voice-clone:${id}:${newId('voice')}`,
          metadata: { rideo_project: projectId, rideo_character: id, rideo_step: 'voice.clone' },
        },
      );
      return {
        voice: cloned,
        sample: await this.deps.media.putFile(projectId, wav, {
          kind: 'voices',
          name: `${c.name}-sample`,
          mime: 'audio/wav',
        }),
      };
    });
    return this.updateVoice(
      actor,
      projectId,
      id,
      (x) => `Clone a voice for ${x.name}`,
      (cur, x) => {
        if (cur.lock.locked) throw voiceLocked(x);
        return { ...cur, provider: GATEWAY_VOICES, ...voice, source: 'cloned', sample, consent };
      },
    );
  }

  /** Lock (V1/V2): needs a sample, and for TTS dialogue a voice the gateway can speak. */
  async lock(actor: Actor, projectId: string, id: string): Promise<Character> {
    const docs = await this.deps.projects.docs(projectId);
    const tts = dialogueMode(docs.project.settings) === 'tts';
    const c = await this.updateVoice(
      actor,
      projectId,
      id,
      (x) => `Lock the voice of ${x.name}`,
      (v, x) => {
        if (v.lock.locked) return v;
        if (tts && v.voiceId && !voiceSpeakable(v)) throw invalid(voiceProblem(x, 'tts')!);
        if (!v.sample || (tts && !v.voiceId))
          throw invalid(`Choose or clone a voice for ${x.name} before locking it`);
        const hash = voiceIdentityHash(v);
        const version =
          v.lock.identityHash === hash && v.lock.version > 0 ? v.lock.version : v.lock.version + 1;
        return {
          ...v,
          lock: {
            locked: true,
            version,
            lockedAt: new Date().toISOString(),
            lockedBy: actor,
            identityHash: hash,
          },
        };
      },
    );
    this.activity(
      projectId,
      actor,
      'voice.lock',
      `Locked the voice of ${c.name} (v${voiceOf(c).lock.version})`,
    );
    return c;
  }

  async unlock(actor: Actor, projectId: string, id: string): Promise<Character> {
    return this.updateVoice(
      actor,
      projectId,
      id,
      (x) => `Unlock the voice of ${x.name}`,
      (v) => ({ ...v, lock: { ...v.lock, locked: false } }),
    );
  }
}
