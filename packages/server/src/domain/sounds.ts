import {
  type Actor,
  applyOps,
  applySoundEdits,
  audioSegments,
  decodeWav,
  designHash,
  docPath,
  EFFECTS_TRACK_ID,
  emptyTimeline,
  encodeWav,
  type Job,
  LAYER_PARAMS,
  MASTER_PARAMS,
  newId,
  type Project,
  type Resource,
  renderSound,
  type SamplePcm,
  SOUND_PRESETS,
  SOURCE_INFO,
  SOURCE_KINDS,
  SOURCE_PARAMS,
  type SoundDesign,
  SoundDesignSchema,
  soundFromPreset,
  type Timeline,
  type TimelineOp,
} from '@rideo/shared';
import { AppError, invalid, notFound } from '../errors';
import type { Tx } from '../vcs/repo';
import { Service } from './base';

/** The sample rate of every bounce. */
export const BOUNCE_RATE = 48_000;

/** Sources, models, parameters and presets: what a designer and an agent can build with. */
export function soundCatalog() {
  return {
    sources: SOURCE_KINDS.map((kind) => ({ kind, ...SOURCE_INFO[kind], params: SOURCE_PARAMS[kind] })),
    layerParams: LAYER_PARAMS,
    masterParams: MASTER_PARAMS,
    presets: SOUND_PRESETS.map(({ id, label, approach, intent, durationSec, layers }) => ({
      id,
      label,
      approach,
      intent,
      durationSec,
      layers: layers.map((l) => l.source.kind),
    })),
  };
}

/** The fields of a design a client may replace: the rest (id, bounce, reviews, dates) are the server's. */
const CONTENT_KEYS = ['name', 'intent', 'durationSec', 'seed', 'layers', 'master'] as const;

function parseDesign(raw: unknown): SoundDesign {
  const res = SoundDesignSchema.safeParse(raw);
  if (!res.success)
    throw invalid(
      `invalid sound design: ${res.error.issues
        .slice(0, 6)
        .map((i) => `${i.path.join('.') || '(root)'} ${i.message}`)
        .join('; ')}`,
    );
  return res.data as SoundDesign;
}

/** Ops that point every item playing a resource at a new file. */
function replaceOps(t: Timeline, resourceId: string, media: Resource['media']): TimelineOp[] {
  return t.tracks.flatMap((track) =>
    track.items.flatMap((item) =>
      item.kind !== 'text' && item.source.type === 'media' && item.source.resourceId === resourceId
        ? [
            {
              op: 'replace_source' as const,
              itemId: item.id,
              source: { type: 'media' as const, media, resourceId },
            },
          ]
        : [],
    ),
  );
}

/**
 * Sound designs (docs/design/sound-design.md): one service behind REST and MCP. Designs are documents; a bounce is the
 * design rendered (by a tab, or here with the same engine) and kept as the sound's resource; placements are audio
 * items of that resource, updated when the sound is bounced again.
 */
export class SoundService extends Service {
  async list(projectId: string): Promise<SoundDesign[]> {
    const docs = await this.deps.projects.docs(projectId);
    return Object.values(docs.sounds).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async get(projectId: string, soundId: string): Promise<SoundDesign> {
    const docs = await this.deps.projects.docs(projectId);
    const s = docs.sounds[soundId];
    if (!s) throw notFound(`sound ${soundId}`);
    return s;
  }

  async create(
    actor: Actor,
    projectId: string,
    input: { id?: string; name?: string; preset?: string; design?: unknown },
  ): Promise<SoundDesign> {
    const now = new Date().toISOString();
    const id = input.id ?? newId('sound');
    const base = soundFromPreset(input.preset, {
      id,
      name: input.name,
      now,
      seed: Math.floor(Math.random() * 2 ** 31),
    });
    const design = input.design
      ? parseDesign({
          ...base,
          ...pick(input.design as Record<string, unknown>),
          id,
          bounce: null,
          reviews: [],
          createdAt: now,
          updatedAt: now,
        })
      : base;
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        if (tx.get(docPath.sound(id))) throw invalid(`sound ${id} exists`);
        tx.set(docPath.sound(id), design);
        return design;
      },
      { message: (s) => `Add sound ${s.name}` },
    );
    this.count('edit', 'ok');
    return result;
  }

  /** Replaces a design's content (name, intent, length, seed, layers, master); its bounce and reviews stay. */
  async update(actor: Actor, projectId: string, soundId: string, raw: unknown): Promise<SoundDesign> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const cur = this.require(tx, soundId);
        const next = parseDesign({
          ...cur,
          ...pick(raw as Record<string, unknown>),
          updatedAt: new Date().toISOString(),
        });
        tx.set(docPath.sound(soundId), next);
        return next;
      },
      { message: (s) => `Edit sound ${s.name}`, coalesce: { key: `sound:${soundId}` } },
    );
    this.count('edit', 'ok');
    return result;
  }

  async remove(actor: Actor, projectId: string, soundId: string): Promise<void> {
    await this.mutate(
      actor,
      projectId,
      (tx) => {
        const s = this.require(tx, soundId);
        tx.delete(docPath.sound(soundId));
        return s;
      },
      { message: (s) => `Delete sound ${s.name}` },
    );
  }

  /**
   * Keeps a render of the design as the sound's resource and points every placement at it: the tab's WAV (its hash
   * must be the design's), or one rendered here with the same engine.
   */
  async bounce(
    actor: Actor,
    projectId: string,
    soundId: string,
    upload?: { bytes: Buffer; designHash: string },
  ): Promise<{ sound: SoundDesign; resource: Resource }> {
    const design = await this.get(projectId, soundId);
    const hash = designHash(design);
    let bytes: Buffer;
    if (upload) {
      if (upload.designHash !== hash)
        throw invalid(`the bounce is of another version of the sound (${upload.designHash}, now ${hash})`);
      let wav: ReturnType<typeof decodeWav>;
      try {
        wav = decodeWav(new Uint8Array(upload.bytes));
      } catch (err) {
        throw invalid(`the bounce is not a PCM WAV file: ${(err as Error).message}`);
      }
      if (Math.abs(wav.left.length / wav.sampleRate - design.durationSec) > 0.05)
        throw invalid(
          `the bounce lasts ${(wav.left.length / wav.sampleRate).toFixed(2)} s, the sound ${design.durationSec} s`,
        );
      bytes = upload.bytes;
    } else bytes = await this.render(projectId, design);
    const media = await this.deps.media.putBuffer(projectId, bytes, {
      kind: 'sounds',
      name: design.name,
      mime: 'audio/wav',
    });
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const cur = this.require(tx, soundId);
        if (designHash(cur) !== hash)
          throw invalid('the sound changed while it was bounced; bounce it again');
        const resourceId = cur.bounce?.resourceId ?? newId('resource');
        const prior = tx.get<Resource>(docPath.resource(resourceId));
        const resource: Resource = {
          id: resourceId,
          kind: 'audio',
          role: 'sfx',
          name: cur.name,
          media,
          createdAt: prior?.createdAt ?? new Date().toISOString(),
          origin: 'synthesized',
          status: 'ready',
          synthesis: { soundId, designHash: hash },
        };
        tx.set(docPath.resource(resourceId), resource);
        const sound: SoundDesign = { ...cur, bounce: { resourceId, media, designHash: hash } };
        tx.set(docPath.sound(soundId), sound);
        const t = tx.get<Timeline>('timeline.json');
        const ops = t ? replaceOps(t, resourceId, media) : [];
        if (t && ops.length) tx.set('timeline.json', applyOps(t, ops));
        return { sound, resource, placements: ops.length };
      },
      {
        message: (r) =>
          `Bounce sound ${r.sound.name}${r.placements ? ` (${r.placements} placement${r.placements > 1 ? 's' : ''} updated)` : ''}`,
      },
    );
    this.count('bounce', 'ok');
    this.deps.log.info(
      {
        projectId,
        soundId,
        designHash: hash,
        media: media.path,
        placements: result.placements,
        by: upload ? 'tab' : 'server',
      },
      'sound bounced',
    );
    return { sound: result.sound, resource: result.resource };
  }

  /** An audio item of the sound's bounce at `at` (bounced here first when the bounce is not current). */
  async place(
    actor: Actor,
    projectId: string,
    soundId: string,
    input: { at: number; trackId?: string },
  ): Promise<{ sound: SoundDesign; itemId: string }> {
    let sound = await this.get(projectId, soundId);
    if (!sound.bounce || sound.bounce.designHash !== designHash(sound))
      sound = (await this.bounce(actor, projectId, soundId)).sound;
    const bounce = sound.bounce!;
    const itemId = newId('item');
    await this.mutate(
      actor,
      projectId,
      (tx) => {
        const p = tx.require<Project>('project.json', 'project');
        const t =
          tx.get<Timeline>('timeline.json') ??
          emptyTimeline({
            fps: p.settings.fps,
            width: p.settings.resolution.width,
            height: p.settings.resolution.height,
          });
        const ops: TimelineOp[] = [];
        let trackId = input.trackId;
        if (trackId) {
          if (t.tracks.find((x) => x.id === trackId)?.kind !== 'audio')
            throw invalid(`track ${trackId} is not an audio track`);
        } else {
          trackId = EFFECTS_TRACK_ID;
          if (!t.tracks.some((x) => x.id === trackId))
            ops.push({
              op: 'add_track',
              track: { id: trackId, kind: 'audio', name: 'Effects', role: 'effects' },
            });
        }
        ops.push({
          op: 'insert',
          trackId,
          item: {
            id: itemId,
            kind: 'audio',
            source: { type: 'media', media: bounce.media, resourceId: bounce.resourceId },
            start: input.at,
            in: 0,
            out: bounce.media.durationSec ?? sound.durationSec,
            label: sound.name,
          },
        });
        tx.set('timeline.json', applyOps(t, ops));
        return itemId;
      },
      { message: `Place sound ${sound.name} at ${input.at.toFixed(2)} s`, meta: { soundId } },
    );
    return { sound, itemId };
  }

  /** Applies a review's edits (all, or those named) as one new version of the design. */
  async applyEdits(
    actor: Actor,
    projectId: string,
    soundId: string,
    input: { reviewId: string; editIds?: string[] },
  ): Promise<SoundDesign> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const cur = this.require(tx, soundId);
        const review = cur.reviews.find((r) => r.id === input.reviewId);
        if (!review) throw notFound(`review ${input.reviewId} of sound ${soundId}`);
        const chosen = review.edits.filter(
          (e) => !e.applied && (!input.editIds || input.editIds.includes(e.id)),
        );
        if (!chosen.length) throw invalid('no edits left to apply in that review');
        const applied = applySoundEdits(cur, chosen);
        const next = parseDesign({
          ...applied,
          reviews: cur.reviews.map((r) =>
            r.id === review.id
              ? {
                  ...r,
                  edits: r.edits.map((e) =>
                    chosen.some((c) => c.id === e.id) ? { ...e, applied: true } : e,
                  ),
                }
              : r,
          ),
          updatedAt: new Date().toISOString(),
        });
        tx.set(docPath.sound(soundId), next);
        return { next, count: chosen.length };
      },
      {
        message: (r) => `Apply ${r.count} edit${r.count > 1 ? 's' : ''} to sound ${r.next.name}`,
        meta: { soundId },
      },
    );
    this.count('edit', 'ok');
    return result.next;
  }

  /** The audio-visual model hears the reviews: without one, a review is refused at once. */
  private requireOmni(): void {
    if (!this.deps.config.omni)
      throw new AppError(
        'omni_unavailable',
        'no audio-visual model is configured to hear the sound (Settings: Audio-visual model, RIDEO_OMNI_MODEL)',
      );
  }

  async review(
    actor: Actor,
    projectId: string,
    soundId: string,
    input: { itemId?: string } = {},
  ): Promise<Job> {
    this.requireOmni();
    await this.get(projectId, soundId);
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'sound.review',
      params: { soundId, ...(input.itemId ? { itemId: input.itemId } : {}) },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: `sound-review:${soundId}`,
      priority: 10,
    });
  }

  async refine(
    actor: Actor,
    projectId: string,
    soundId: string,
    input: { itemId?: string; rounds?: number; target?: number } = {},
  ): Promise<Job> {
    this.requireOmni();
    await this.get(projectId, soundId);
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'sound.refine',
      params: {
        soundId,
        rounds: input.rounds ?? 2,
        target: input.target ?? 8,
        ...(input.itemId ? { itemId: input.itemId } : {}),
      },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: `sound-refine:${soundId}`,
      priority: 10,
    });
  }

  /** The design rendered here as a WAV (sample layers' files decoded with ffmpeg). */
  async render(projectId: string, design: SoundDesign): Promise<Buffer> {
    const samples: Record<string, SamplePcm> = {};
    for (const l of design.layers) {
      const media = (l.source as { media?: Resource['media'] }).media;
      if (l.source.kind !== 'sample' || !media || samples[media.hash]) continue;
      samples[media.hash] = await this.decode(projectId, media);
    }
    const t0 = Date.now();
    const { left, right } = renderSound(design, { sampleRate: BOUNCE_RATE, samples });
    this.count('render', 'ok');
    this.deps.log.info({ projectId, soundId: design.id, ms: Date.now() - t0 }, 'sound rendered');
    return Buffer.from(encodeWav(left, right, BOUNCE_RATE));
  }

  /** A project audio file as stereo floats at the bounce rate. */
  async decode(projectId: string, media: Resource['media']): Promise<SamplePcm> {
    const local = await this.deps.media.localPath(projectId, media);
    const proc = this.deps.ff.spawn(
      ['-loglevel', 'error', '-i', local, '-vn', '-f', 'f32le', '-ac', '2', '-ar', String(BOUNCE_RATE), '-'],
      { stdout: true },
    );
    const chunks: Buffer[] = [];
    proc.stdout!.on('data', (d: Buffer) => chunks.push(d));
    const code = await new Promise<number | null>((r) => proc.on('close', r));
    if (code !== 0) throw invalid(`the sample ${media.path} could not be decoded`);
    const buf = Buffer.concat(chunks);
    const all = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const left = new Float32Array(all.length / 2);
    const right = new Float32Array(all.length / 2);
    for (let i = 0; i < left.length; i++) {
      left[i] = all[2 * i]!;
      right[i] = all[2 * i + 1]!;
    }
    return { left, right, sampleRate: BOUNCE_RATE };
  }

  /** The audio items that play a sound's bounce, in time order. */
  placements(t: Timeline | null, sound: SoundDesign): { itemId: string; start: number }[] {
    if (!t || !sound.bounce) return [];
    const rid = sound.bounce.resourceId;
    return audioSegments(t)
      .filter((s) =>
        t.tracks.some((tr) =>
          tr.items.some(
            (i) =>
              i.id === s.itemId &&
              i.kind !== 'text' &&
              i.source.type === 'media' &&
              i.source.resourceId === rid,
          ),
        ),
      )
      .map((s) => ({ itemId: s.itemId, start: s.start }))
      .sort((a, b) => a.start - b.start);
  }

  private require(tx: Tx, soundId: string): SoundDesign {
    return tx.require<SoundDesign>(docPath.sound(soundId), `sound ${soundId}`);
  }

  private count(op: string, outcome: string): void {
    this.deps.metrics.sounds.inc({ op, outcome });
  }
}

/** The content fields of a client's design. */
function pick(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of CONTENT_KEYS) if (raw[k] !== undefined) out[k] = raw[k];
  return out;
}
