import {
  type Actor,
  applyOps,
  type CreditEntry,
  creditsText,
  DEFAULT_FREESOUND_LICENSES,
  docPath,
  effectiveKind,
  emptyTimeline,
  FREESOUND_KIND_SPECS,
  FREESOUND_MAX_SEC,
  type FreesoundKind,
  type FreesoundLicenseId,
  type FreesoundPage,
  type FreesoundPlaceInput,
  type FreesoundSearchInput,
  type FreesoundSound,
  licenseAllowed,
  licenseName,
  newId,
  PlacementError,
  type Project,
  type ProjectDocs,
  placementItems,
  placementPieces,
  plural,
  type Resource,
  type SoundtrackSummary,
  soundtrackSummary,
  stockCredits,
  type Timeline,
  type TimelineOp,
} from '@rideo/shared';
import { AppError, invalid, notFound } from '../errors';
import type { FreesoundClient, FreesoundSearchResult } from '../freesound/client';
import { Service } from './base';
import type { Deps } from './deps';

/**
 * Freesound in the studio (docs/design/freesound.md): search, a sound, similar sounds and packs, previews, imports and
 * places, credits and the soundtrack. REST and MCP call these same methods.
 */

/** A project's resource of a Freesound sound: one id per sound, so a sound is imported once (docs/design/freesound.md#import-and-place). */
export function freesoundResourceId(soundId: number): string {
  return `res_fsnd${soundId.toString(36).padStart(8, '0')}`;
}

export interface FreesoundPlaced {
  sound: FreesoundSound;
  resource: Resource;
  created: boolean;
  trackId: string;
  itemIds: string[];
}

export class FreesoundService extends Service {
  constructor(
    deps: Deps,
    private readonly client: FreesoundClient | undefined,
  ) {
    super(deps);
  }

  get enabled(): boolean {
    return !!this.client;
  }

  private require(): FreesoundClient {
    if (!this.client) {
      this.deps.metrics.freesound.inc({ op: 'search', outcome: 'unavailable' });
      throw new AppError(
        'freesound_unavailable',
        this.deps.config.gateway.configured
          ? 'The sound library is off: set a Freesound API key in Settings → Sound library (RIDEO_SOUND_LIBRARY_API_KEY)'
          : 'The sound library needs mm-gateway: connect one in Settings, then set a Freesound API key',
      );
    }
    return this.client;
  }

  private licensesOf(project: Project | undefined): FreesoundLicenseId[] {
    return [...(project?.settings.freesound?.licenses ?? DEFAULT_FREESOUND_LICENSES)];
  }

  /** Marks the results a project already has. */
  private mark<P extends FreesoundPage>(page: P, docs: ProjectDocs | null): P {
    if (!docs) return page;
    return {
      ...page,
      results: page.results.map((s) => {
        const id = freesoundResourceId(s.id);
        return docs.resources[id] ? { ...s, inProject: id } : s;
      }),
    };
  }

  async search(input: FreesoundSearchInput, signal?: AbortSignal): Promise<FreesoundSearchResult> {
    const client = this.require();
    const docs = input.projectId ? await this.deps.projects.docs(input.projectId) : null;
    const { projectId: _project, ...search } = input;
    const out = await client.search(search, { licenses: this.licensesOf(docs?.project) }, signal);
    return this.mark(out, docs);
  }

  get(soundId: number, signal?: AbortSignal): Promise<FreesoundSound> {
    return this.require().sound(soundId, signal);
  }

  async similar(soundId: number, opts: { page?: number; pageSize?: number } = {}): Promise<FreesoundPage> {
    return this.require().similar(soundId, opts.page ?? 1, opts.pageSize ?? 15);
  }

  async pack(packId: number, opts: { page?: number; pageSize?: number } = {}): Promise<FreesoundPage> {
    return this.require().pack(packId, opts.page ?? 1, opts.pageSize ?? 15);
  }

  /** The preview as a stream, for the studio's preview route. */
  async preview(soundId: number, quality: 'hq' | 'lq' = 'hq', signal?: AbortSignal): Promise<Response> {
    const client = this.require();
    const sound = await client.sound(soundId, signal);
    return client.openPreview(client.previewUrl(sound, quality), signal);
  }

  private checkLicense(
    sound: FreesoundSound,
    allowed: readonly FreesoundLicenseId[],
    op: 'import' | 'place',
  ) {
    if (licenseAllowed(sound.license, allowed)) return;
    this.deps.metrics.freesound.inc({ op, outcome: 'refused' });
    throw invalid(
      `“${sound.name}” is under ${licenseName(sound.license)}, which this project does not allow (Project settings → Freesound licences: ${allowed.join(', ')})`,
    );
  }

  /** The sound's HQ preview stored as media, unless the project has it (docs/design/freesound.md#import-and-place). */
  private async media(projectId: string, sound: FreesoundSound, existing: Resource | undefined) {
    if (existing?.status === 'ready') return existing.media;
    if (sound.durationSec > FREESOUND_MAX_SEC)
      throw invalid(
        `“${sound.name}” is ${plural(Math.round(sound.durationSec / 60), 'minute')} long; sounds longer than ${plural(FREESOUND_MAX_SEC / 60, 'minute')} are not imported`,
      );
    const client = this.require();
    const url = client.previewUrl(sound, 'hq');
    const media = await this.deps.media.importUri(projectId, url, {
      kind: 'freesound',
      name: sound.name.replace(/\.[a-z0-9]{2,4}$/i, '') || `freesound-${sound.id}`,
      mime: 'audio/mpeg',
      maxBytes: 200 * 1024 * 1024,
    });
    if (!media.durationSec)
      throw new AppError(
        'gateway_error',
        `the preview of “${sound.name}” is not audio Rideo can read`,
        [],
        true,
      );
    return media;
  }

  private resourceOf(sound: FreesoundSound, kind: FreesoundKind, media: Resource['media']): Resource {
    return {
      id: freesoundResourceId(sound.id),
      kind: 'audio',
      role: FREESOUND_KIND_SPECS[kind].role,
      name: `${sound.name} — ${sound.author}`.slice(0, 300),
      media,
      createdAt: new Date().toISOString(),
      origin: 'stock',
      status: 'ready',
      notes: `Freesound sound ${sound.id}, ${licenseName(sound.license)}`,
      credit: {
        source: 'freesound',
        id: String(sound.id),
        name: sound.name.slice(0, 300),
        author: sound.author.slice(0, 200) || 'unknown',
        url: sound.url,
        license: sound.license,
      },
    };
  }

  /** A sound into the project's resources, credited; once per project. */
  async import(
    actor: Actor,
    projectId: string,
    input: { soundId: number; kind?: FreesoundKind },
  ): Promise<{ sound: FreesoundSound; resource: Resource; created: boolean }> {
    const client = this.require();
    const docs = await this.deps.projects.docs(projectId);
    const sound = await client.sound(input.soundId);
    this.checkLicense(sound, this.licensesOf(docs.project), 'import');
    const id = freesoundResourceId(sound.id);
    const existing = docs.resources[id];
    if (existing?.status === 'ready') {
      this.deps.metrics.freesound.inc({ op: 'import', outcome: 'cached' });
      return { sound, resource: existing, created: false };
    }
    const media = await this.media(projectId, sound, existing);
    const kind = effectiveKind(input.kind, sound.kind);
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const had = tx.get<Resource>(docPath.resource(id));
        if (had?.status === 'ready') return { resource: had, created: false };
        const resource = this.resourceOf(sound, kind, media);
        tx.set(docPath.resource(id), resource);
        return { resource, created: true };
      },
      { message: `Import “${sound.name}” from Freesound`, meta: { freesoundId: sound.id } },
    );
    this.deps.metrics.freesound.inc({ op: 'import', outcome: 'ok' });
    this.deps.log.info(
      { projectId, soundId: sound.id, resourceId: id, actor: actor.id, created: result.created },
      'freesound import',
    );
    return { sound, ...result };
  }

  /** The first result of a query that the project may use and that fits the length (docs/design/freesound.md#import-and-place). */
  private async bestMatch(
    input: FreesoundPlaceInput,
    allowed: readonly FreesoundLicenseId[],
  ): Promise<FreesoundSound> {
    const client = this.require();
    const fits = (s: FreesoundSound) =>
      licenseAllowed(s.license, allowed) &&
      s.durationSec <= FREESOUND_MAX_SEC &&
      s.durationSec >= 0.05 &&
      (input.fill || input.lengthSec === undefined || s.durationSec + 1e-6 >= input.lengthSec) &&
      !!(s.previews.hq || s.previews.lq);
    const base = { ...input.search, kind: input.search?.kind ?? input.kind, query: input.query };
    // A fill asks for loopable sounds first
    const tries = input.fill && base.loopable === undefined ? [{ ...base, loopable: true }, base] : [base];
    for (const search of tries) {
      const page = await client.search({ ...search, pageSize: 30 }, { licenses: allowed });
      const found = page.results.find(fits);
      if (found) return found;
    }
    throw notFound(
      `no Freesound sound for “${input.query}” fits (${[
        base.kind && base.kind !== 'any' ? FREESOUND_KIND_SPECS[base.kind].label.toLowerCase() : null,
        input.lengthSec && !input.fill ? `at least ${input.lengthSec} s` : null,
        `licences ${allowed.join(', ')}`,
      ]
        .filter(Boolean)
        .join('; ')})`,
    );
  }

  /** A sound, or a query's best match, onto the cut: imported and placed in one commit. */
  async place(actor: Actor, projectId: string, input: FreesoundPlaceInput): Promise<FreesoundPlaced> {
    const client = this.require();
    const docs = await this.deps.projects.docs(projectId);
    const allowed = this.licensesOf(docs.project);
    const sound =
      input.soundId !== undefined ? await client.sound(input.soundId) : await this.bestMatch(input, allowed);
    this.checkLicense(sound, allowed, 'place');
    const kind = effectiveKind(input.kind ?? input.search?.kind, sound.kind);
    const resourceId = freesoundResourceId(sound.id);
    const existing = docs.resources[resourceId];
    const media = await this.media(projectId, sound, existing);
    let pieces: ReturnType<typeof placementPieces>;
    try {
      pieces = placementPieces({
        at: input.at,
        durationSec: media.durationSec ?? sound.durationSec,
        in: input.in,
        out: input.out,
        lengthSec: input.lengthSec,
        fill: input.fill,
        fadeIn: input.fadeIn,
        fadeOut: input.fadeOut,
      });
    } catch (err) {
      if (err instanceof PlacementError) throw invalid(err.message);
      throw err;
    }
    const spec = FREESOUND_KIND_SPECS[kind].track;
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const p = tx.require<Project>('project.json', 'project');
        const had = tx.get<Resource>(docPath.resource(resourceId));
        const created = had?.status !== 'ready';
        const resource = created ? this.resourceOf(sound, kind, media) : had!;
        if (created) tx.set(docPath.resource(resourceId), resource);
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
          trackId = spec.id;
          if (!t.tracks.some((x) => x.id === trackId))
            ops.push({
              op: 'add_track',
              track: { id: trackId, kind: 'audio', name: spec.name, role: spec.role },
            });
        }
        const items = placementItems(
          pieces,
          { media: resource.media, resourceId, label: sound.name, gainDb: input.gainDb },
          () => newId('item'),
        );
        for (const item of items) ops.push({ op: 'insert', trackId, item });
        tx.set('timeline.json', applyOps(t, ops));
        return { resource, created, trackId, itemIds: items.map((i) => i.id) };
      },
      {
        message: `Place “${sound.name}” from Freesound at ${input.at.toFixed(2)} s`,
        meta: { freesoundId: sound.id },
      },
    );
    this.deps.metrics.freesound.inc({ op: 'place', outcome: 'ok' });
    this.deps.log.info(
      {
        projectId,
        soundId: sound.id,
        resourceId,
        trackId: result.trackId,
        itemIds: result.itemIds,
        actor: actor.id,
      },
      'freesound place',
    );
    return { sound, ...result };
  }

  /** The stock-sound credits of the cut as it is now. */
  async credits(projectId: string): Promise<{ credits: CreditEntry[]; text: string }> {
    const docs = await this.deps.projects.docs(projectId);
    const credits = stockCredits(docs.timeline, docs.resources, docs.sounds);
    return { credits, text: creditsText(credits) };
  }

  /** The soundtrack as an agent reads it. */
  async soundtrack(projectId: string): Promise<SoundtrackSummary> {
    return soundtrackSummary(await this.deps.projects.docs(projectId));
  }
}
