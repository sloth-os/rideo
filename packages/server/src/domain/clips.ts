import {
  type Actor,
  applyOps,
  approvedElementReferences,
  approvedReferences,
  type Character,
  type Clip,
  clipBlockers,
  dialogueMode,
  docPath,
  type EditKind,
  type Element,
  isAcceptable,
  type Job,
  type Project,
  type ProjectDocs,
  type ProjectSettings,
  plural,
  type Resource,
  recutCover,
  type Screenplay,
  type Shot,
  type ShotRecutInput,
  type ShotUpdateInput,
  shotsWithoutTakes,
  type TakeCover,
  type Timeline,
  takeState,
  takeSwapOps,
  voiceProblem,
  voicesNotReady,
  withArticle,
} from '@rideo/shared';
import { AppError, invalid, notFound } from '../errors';
import type { Tx } from '../vcs/repo';
import { Service } from './base';
import type { Deps } from './deps';
import { performanceModel } from './performance';

/**
 * R1 and E1 preconditions: every character, location and prop in the shots is locked with an approved
 * reference (docs/design/character-consistency.md, docs/design/elements.md).
 */
export function assertCastReady(
  shots: (Pick<Shot, 'characterIds'> & Partial<Pick<Shot, 'elementIds'>>)[],
  characters: Record<string, Character>,
  elements: Record<string, Element> = {},
): void {
  const problems = new Set<string>();
  for (const s of shots) {
    for (const id of s.characterIds) {
      const c = characters[id];
      if (!c) problems.add(`unknown character ${id}`);
      else if (!c.lock.locked) problems.add(`${c.name} is not locked`);
      else if (approvedReferences(c).length === 0) problems.add(`${c.name} has no approved reference`);
    }
  }
  if (problems.size) {
    throw new AppError(
      'character_not_locked',
      `Lock the cast before generating: ${[...problems].join('; ')} (rule R1)`,
      [...problems],
    );
  }
  const elementProblems = new Set<string>();
  for (const s of shots) {
    for (const id of s.elementIds ?? []) {
      const e = elements[id];
      if (!e) elementProblems.add(`unknown element ${id}`);
      else if (!e.lock.locked) elementProblems.add(`${e.name} is not locked`);
      else if (approvedElementReferences(e).length === 0)
        elementProblems.add(`${e.name} has no approved reference`);
    }
  }
  if (elementProblems.size) {
    throw new AppError(
      'element_not_locked',
      `Lock the locations and props before generating: ${[...elementProblems].join('; ')} (rule E1)`,
      [...elementProblems],
    );
  }
}

/** Rule V1: speakers need a ready voice; TTS also needs a speech model. */
export function assertVoicesReady(
  deps: Pick<Deps, 'tts'>,
  shots: Pick<Shot, 'dialogue'>[],
  characters: Record<string, Character>,
  settings: Pick<ProjectSettings, 'dialogue'>,
): void {
  const mode = dialogueMode(settings);
  if (mode === 'off') return;
  const missing = voicesNotReady(shots, characters, mode);
  if (missing.length) {
    const problems = missing.map((c) => voiceProblem(c, mode)!);
    throw new AppError(
      'voice_not_locked',
      `Lock the voices of the speaking characters before generating: ${problems.join('; ')} (rule V1)`,
      problems,
    );
  }
  if (mode === 'tts' && !deps.tts && shots.some((s) => s.dialogue.some((d) => d.characterId))) {
    throw new AppError(
      'tts_unavailable',
      'Dialogue audio needs a speech model: set one in Settings → Voices and sound (RIDEO_TTS_MODEL), or turn dialogue off in the project settings',
    );
  }
}

/** Frames must be image resources and motion references video resources (docs/design/directing.md). */
export function assertDirectingResources(
  shot: Pick<Partial<Shot>, 'startFrame' | 'endFrame' | 'motionReference'>,
  resource: (id: string | null | undefined) => Resource | null | undefined,
): void {
  const need = (id: string | null | undefined, kind: Resource['kind'], what: string) => {
    if (!id) throw invalid(`${what}: choose ${withArticle(kind)} resource`);
    const r = resource(id);
    if (!r) throw notFound(`resource ${id}`);
    if (r.kind !== kind) throw invalid(`${what} must be ${withArticle(kind)} resource, not ${r.kind}`);
    if (r.status !== 'ready') throw invalid(`${what}: resource ${r.name} is not ready`);
  };
  if (shot.startFrame?.mode === 'resource') need(shot.startFrame.resourceId, 'image', 'the start frame');
  if (shot.endFrame?.mode === 'resource') need(shot.endFrame.resourceId, 'image', 'the end frame');
  if (shot.endFrame?.mode === 'generate' && !shot.endFrame.description.trim())
    throw invalid('the end frame needs a description to generate it');
  if (shot.motionReference) need(shot.motionReference.resourceId, 'video', 'the motion reference');
}

export function clipStatusOf(clip: Clip): Clip['status'] {
  if (clip.status === 'approved') return 'approved';
  if (clip.shots.some((s) => s.status === 'generating' || s.status === 'queued')) return 'generating';
  if (clip.shots.length && clip.shots.every((s) => s.takes.length > 0)) return 'review';
  return clip.shots.some((s) => s.takes.length > 0) ? 'generating' : 'planned';
}

export class ClipService extends Service {
  private requireClip(tx: Tx, clipId: string): Clip {
    return tx.require<Clip>(docPath.clip(clipId), `clip ${clipId}`);
  }

  private requireShot(clip: Clip, shotId: string): Shot {
    const s = clip.shots.find((x) => x.id === shotId);
    if (!s) throw notFound(`shot ${shotId}`);
    return s;
  }

  private async docs(projectId: string): Promise<ProjectDocs> {
    return this.deps.projects.docs(projectId);
  }

  async planClip(
    actor: Actor,
    projectId: string,
    sceneId: string,
    /**
     * `direction`: what a new plan must do (a feedback recommendation, docs/design/feedback.md#actions); `thenBoard`:
     * draw the new shots' storyboard frames (an AI review's fix, docs/design/ai-review.md#how-a-review-runs);
     * `thenPreviz`: stage the new shots' previz (a previz review's fix, docs/design/previz.md#the-review).
     */
    opts: { thenGenerate?: boolean; thenBoard?: boolean; thenPreviz?: boolean; direction?: string } = {},
  ): Promise<Job> {
    const docs = await this.docs(projectId);
    const sp = docs.screenplay as Screenplay | null;
    if (!sp?.scenes.some((s) => s.id === sceneId)) throw notFound(`scene ${sceneId}`);
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'clip.plan',
      params: {
        sceneId,
        thenGenerate: !!opts.thenGenerate,
        ...(opts.thenBoard ? { thenBoard: true } : {}),
        ...(opts.thenPreviz ? { thenPreviz: true } : {}),
        ...(opts.direction ? { direction: opts.direction.slice(0, 2000) } : {}),
      },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: `plan:${sceneId}`,
      priority: 5,
    });
  }

  async generateClip(actor: Actor, projectId: string, clipId: string): Promise<Job> {
    const docs = await this.docs(projectId);
    const clip = docs.clips[clipId];
    if (!clip) throw notFound(`clip ${clipId}`);
    if (!clip.shots.length) throw invalid('the clip has no shots; plan it first');
    assertCastReady(clip.shots, docs.characters, docs.elements);
    assertVoicesReady(this.deps, clip.shots, docs.characters, docs.project.settings);
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'clip.generate',
      params: { clipId },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: `clip:${clipId}`,
      priority: clip.index === 0 ? 5 : 1,
    });
  }

  /**
   * Watches the scene's takes before the edit and, unless `fix` is false, makes the shots that break it again
   * (`clip.review`, docs/design/ai-review.md#scenes-before-the-edit).
   */
  async reviewClip(
    actor: Actor,
    projectId: string,
    clipId: string,
    opts: { fix?: boolean } = {},
  ): Promise<Job> {
    const docs = await this.docs(projectId);
    const clip = docs.clips[clipId];
    if (!clip) throw notFound(`clip ${clipId}`);
    const missing = shotsWithoutTakes(clip);
    if (!clip.shots.length || missing.length)
      throw invalid(
        missing.length
          ? `shot ${missing[0]!.index + 1} has no take to watch; generate the clip first`
          : 'the clip has no shots; plan it first',
      );
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'clip.review',
      params: { clipId, ...(opts.fix === false ? { fix: false } : {}) },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: `review:${clipId}`,
      priority: 5,
    });
  }

  async updateShot(
    actor: Actor,
    projectId: string,
    clipId: string,
    shotId: string,
    input: ShotUpdateInput,
  ): Promise<Clip> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const clip = structuredClone(this.requireClip(tx, clipId));
        const shot = this.requireShot(clip, shotId);
        for (const id of input.characterIds ?? [])
          if (!tx.get(docPath.character(id))) throw notFound(`character ${id}`);
        for (const id of input.elementIds ?? [])
          if (!tx.get(docPath.element(id))) throw notFound(`element ${id}`);
        for (const p of input.layout ?? [])
          if (!tx.get(docPath.character(p.characterId))) throw notFound(`character ${p.characterId}`);
        // Directing controls reference project resources (docs/design/directing.md).
        const resource = (id: string | null | undefined) =>
          id ? tx.get<Resource>(docPath.resource(id)) : null;
        assertDirectingResources(input, resource);
        Object.assign(
          shot,
          Object.fromEntries(Object.entries(input).filter(([k, v]) => v !== undefined && k !== 'camera')),
        );
        if (input.camera) shot.camera = { ...shot.camera, ...input.camera };
        if (shot.index === 0) shot.continuity = 'cut';
        tx.set(docPath.clip(clipId), clip);
        return clip;
      },
      { message: `Edit shot ${clipId.slice(-4)}/${shotId.slice(-4)}`, coalesce: { key: `shot:${shotId}` } },
    );
    return result;
  }

  /** The take a derived generation starts from (docs/design/take-editing.md). */
  private async derivable(projectId: string, clipId: string, shotId: string, takeId: string) {
    const docs = await this.docs(projectId);
    const clip = docs.clips[clipId];
    if (!clip) throw notFound(`clip ${clipId}`);
    const shot = this.requireShot(clip, shotId);
    const take = shot.takes.find((t) => t.id === takeId);
    if (!take) throw notFound(`take ${takeId}`);
    if (!take.video) throw invalid('the take has no video to derive from');
    assertCastReady([shot], docs.characters, docs.elements);
    return { docs, clip, shot, take };
  }

  /** A video-to-video edit of a take (`take.edit`). */
  async editTake(
    actor: Actor,
    projectId: string,
    clipId: string,
    shotId: string,
    takeId: string,
    input: { kind: EditKind; instruction: string },
  ): Promise<Job> {
    await this.derivable(projectId, clipId, shotId, takeId);
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'take.edit',
      params: { clipId, shotId, takeId, ...input },
      actor,
      branch: await this.branchOf(projectId),
      priority: 10,
    });
  }

  /**
   * A shot's take cut again from its scene's master take, without a generation (`shot.recut`,
   * docs/design/coverage.md#cutting-a-shot-again): other subjects, a window given by hand, or other seconds. A window
   * that cuts a figure is refused unless `force` is set.
   */
  async recutShot(
    actor: Actor,
    projectId: string,
    clipId: string,
    shotId: string,
    input: ShotRecutInput,
  ): Promise<Job> {
    const docs = await this.docs(projectId);
    const clip = docs.clips[clipId];
    if (!clip) throw notFound(`clip ${clipId}`);
    const shot = this.requireShot(clip, shotId);
    const take = shot.takes.find((t) => t.id === shot.selectedTakeId);
    const master = take?.cover ? clip.masters.find((m) => m.id === take.cover!.masterId) : undefined;
    if (!take?.cover || !master) {
      this.deps.metrics.coverageRecuts.inc({ outcome: 'refused' });
      throw new AppError('coverage_no_master', "the shot's take was not cut from a master take");
    }
    const unknown = (input.subjects ?? []).filter((id) => !docs.characters[id]);
    if (unknown.length) throw invalid(`unknown characters: ${unknown.join(', ')}`);
    const settings = docs.project.settings;
    const next = recutCover({
      current: take.cover,
      change: input,
      take: {
        durationSec: master.video.durationSec ?? master.request.durationSec,
        width: master.video.width ?? settings.resolution.width,
        height: master.video.height ?? settings.resolution.height,
      },
      film: settings.resolution,
      cast: master.cast,
      settings: settings.coverage,
    });
    if (!next.ok) {
      this.deps.metrics.coverageRecuts.inc({ outcome: 'refused' });
      throw invalid(next.detail);
    }
    const cut = next.cover.framing.filter((i) => i.what === 'sliced' || i.what === 'headcut');
    if (cut.length && !input.force) {
      this.deps.metrics.coverageRecuts.inc({ outcome: 'refused' });
      throw new AppError(
        'coverage_cuts_a_figure',
        'the window cuts a figure',
        cut.map((i) => ({
          path: 'window',
          message: `${(i.characterId && docs.characters[i.characterId]?.name) || 'someone'}: ${i.what === 'headcut' ? 'the head is cut' : i.detail || 'the figure is cut'} for ${Math.round(i.share * 100)} % of the shot`,
        })),
      );
    }
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'shot.recut',
      params: { clipId, shotId, takeId: take.id, cover: takeCoverOf(master.id, next.cover) },
      actor,
      branch: await this.branchOf(projectId),
      priority: 10,
    });
  }

  /** `+N s` continuing a take from its last frame (`take.extend`). */
  async extendTake(
    actor: Actor,
    projectId: string,
    clipId: string,
    shotId: string,
    takeId: string,
    input: { seconds: number; prompt?: string },
  ): Promise<Job> {
    const { take } = await this.derivable(projectId, clipId, shotId, takeId);
    if (!take.lastFrame) throw invalid('the take has no last frame to continue from');
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'take.extend',
      params: { clipId, shotId, takeId, ...input },
      actor,
      branch: await this.branchOf(projectId),
      priority: 10,
    });
  }

  /** N takes with offset seeds to compare (docs/design/directing.md#variations-and-comparison). */
  async variations(
    actor: Actor,
    projectId: string,
    clipId: string,
    shotId: string,
    count: number,
  ): Promise<Job[]> {
    const docs = await this.docs(projectId);
    const clip = docs.clips[clipId];
    if (!clip) throw notFound(`clip ${clipId}`);
    const shot = this.requireShot(clip, shotId);
    assertCastReady([shot], docs.characters, docs.elements);
    assertVoicesReady(this.deps, [shot], docs.characters, docs.project.settings);
    assertDirectingResources(shot, (id) => (id ? (docs.resources[id] ?? null) : null));
    if (shot.motionReference?.mode === 'performance')
      await performanceModel(this.deps, docs.project.settings.models.performance);
    const from = Math.max(0, ...shot.takes.map((t) => t.variation)) + 1;
    const branch = await this.branchOf(projectId);
    const jobs: Job[] = [];
    for (let k = 0; k < count; k++) {
      const variation = from + k;
      jobs.push(
        await this.deps.jobs.enqueue({
          projectId,
          kind: 'shot.generate',
          params: { clipId, shotId, variation },
          actor,
          branch,
          dedupeKey: `shot:${shotId}:v${variation}`,
          priority: 10,
        }),
      );
    }
    return jobs;
  }

  /** Variations of every shot of a clip, or of the listed ones (docs/design/agents.md#many-things-at-once). */
  async batchVariations(
    actor: Actor,
    projectId: string,
    clipId: string,
    input: { shotIds?: string[]; count: number },
  ): Promise<Job[]> {
    const docs = await this.docs(projectId);
    const clip = docs.clips[clipId];
    if (!clip) throw notFound(`clip ${clipId}`);
    const shots = input.shotIds?.length
      ? input.shotIds.map((id) => this.requireShot(clip, id))
      : [...clip.shots].sort((a, b) => a.index - b.index);
    if (!shots.length) throw invalid('the clip has no shots');
    const jobs: Job[] = [];
    for (const shot of shots)
      jobs.push(...(await this.variations(actor, projectId, clipId, shot.id, input.count)));
    return jobs;
  }

  /** Unverified takes judged again (docs/design/character-consistency.md#re-checking-unverified-takes). */
  async recheck(actor: Actor, projectId: string, clipIds?: string[]): Promise<Job> {
    const docs = await this.docs(projectId);
    for (const id of clipIds ?? []) if (!docs.clips[id]) throw notFound(`clip ${id}`);
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'consistency.recheck',
      params: clipIds?.length ? { clipIds } : {},
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: 'consistency.recheck',
      priority: 5,
    });
  }

  async regenerateShot(
    actor: Actor,
    projectId: string,
    clipId: string,
    shotId: string,
    /**
     * `swapInCut`: the new take replaces the shot's old take in the cut (feedback, docs/design/feedback.md#actions);
     * `selectIfPasses`: it becomes the selected take only when it passes every check (a review's fix).
     */
    opts: { swapInCut?: boolean; selectIfPasses?: boolean } = {},
  ): Promise<Job> {
    const docs = await this.docs(projectId);
    const clip = docs.clips[clipId];
    if (!clip) throw notFound(`clip ${clipId}`);
    const shot = this.requireShot(clip, shotId);
    assertCastReady([shot], docs.characters, docs.elements);
    assertVoicesReady(this.deps, [shot], docs.characters, docs.project.settings);
    // A performance needs a performance model (docs/design/performance.md): say so now, not in the job
    if (shot.motionReference?.mode === 'performance')
      await performanceModel(this.deps, docs.project.settings.models.performance);
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'shot.generate',
      params: {
        clipId,
        shotId,
        ...(opts.swapInCut ? { swapInCut: true } : {}),
        ...(opts.selectIfPasses ? { selectIfPasses: true } : {}),
      },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: `shot:${shotId}`,
      priority: 10,
    });
  }

  async selectTake(
    actor: Actor,
    projectId: string,
    clipId: string,
    shotId: string,
    takeId: string,
    /** Also put the take in the cut, in place of the shot's items (docs/design/feedback.md#when-a-fix-does-not-pass). */
    opts: { inCut?: boolean } = {},
  ): Promise<Clip> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const clip = structuredClone(this.requireClip(tx, clipId));
        const shot = this.requireShot(clip, shotId);
        const take = shot.takes.find((t) => t.id === takeId);
        if (!take) throw notFound(`take ${takeId}`);
        const timeline = opts.inCut && take.video ? tx.get<Timeline>('timeline.json') : null;
        if (timeline) {
          const ops = takeSwapOps(timeline, { clipId, shotId, takeId, media: take.video! });
          if (ops.length) tx.set('timeline.json', applyOps(timeline, ops));
        }
        const characters = Object.fromEntries(tx.list<Character>('characters/').map((c) => [c.id, c]));
        const elements = Object.fromEntries(tx.list<Element>('elements/').map((e) => [e.id, e]));
        shot.selectedTakeId = takeId;
        shot.status = isAcceptable(takeState(take, shot, characters, elements)) ? 'ready' : 'needs_review';
        if (clip.status === 'approved') {
          clip.status = 'review';
          clip.approvedAt = null;
          clip.approvedBy = null;
        }
        clip.status = clipStatusOf(clip);
        tx.set(docPath.clip(clipId), clip);
        return clip;
      },
      {
        message: `Select take ${takeId.slice(-4)} for shot ${shotId.slice(-4)}${opts.inCut ? ' and put it in the cut' : ''}`,
      },
    );
    return result;
  }

  /** R8: an audited human (or permitted agent) decision to accept a take that is not verified/passed. */
  async overrideTake(
    actor: Actor,
    projectId: string,
    clipId: string,
    shotId: string,
    takeId: string,
    reason: string,
  ): Promise<Clip> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        this.assertAgentMay(tx.require<Project>('project.json', 'project'), actor, 'override');
        return this.overrideIn(tx, actor, clipId, [{ shotId, takeId }], reason);
      },
      {
        message: `Override consistency for shot ${shotId.slice(-4)}: ${reason.trim().slice(0, 120)}`,
        meta: { override: true },
      },
    );
    return result;
  }

  /**
   * Many takes overridden in one commit (docs/design/version-control.md#commit-protocol): the panda demo made one
   * commit for each of 94 overrides, 4–5 s apiece on OpenList.
   */
  async overrideTakes(
    actor: Actor,
    projectId: string,
    takes: { clipId: string; shotId: string; takeId: string }[],
    reason: string,
  ): Promise<Clip[]> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        this.assertAgentMay(tx.require<Project>('project.json', 'project'), actor, 'override');
        const byClip = new Map<string, { shotId: string; takeId: string }[]>();
        for (const t of takes) byClip.set(t.clipId, [...(byClip.get(t.clipId) ?? []), t]);
        return [...byClip].map(([clipId, shots]) => this.overrideIn(tx, actor, clipId, shots, reason));
      },
      {
        message: `Override consistency for ${plural(takes.length, 'take')}: ${reason.trim().slice(0, 120)}`,
        meta: { override: true },
      },
    );
    return result;
  }

  /** Overrides takes of one clip in a transaction: each becomes its shot's take (never a stale one). */
  private overrideIn(
    tx: Tx,
    actor: Actor,
    clipId: string,
    takes: { shotId: string; takeId: string }[],
    reason: string,
  ): Clip {
    const clip = structuredClone(this.requireClip(tx, clipId));
    const characters = Object.fromEntries(tx.list<Character>('characters/').map((c) => [c.id, c]));
    const elements = Object.fromEntries(tx.list<Element>('elements/').map((e) => [e.id, e]));
    for (const { shotId, takeId } of takes) {
      const shot = this.requireShot(clip, shotId);
      const take = shot.takes.find((t) => t.id === takeId);
      if (!take) throw notFound(`take ${takeId}`);
      if (takeState({ ...take, override: null }, shot, characters, elements) === 'stale') {
        throw new AppError(
          'consistency_gate',
          'Stale takes were generated from an older character or element lock; regenerate instead of overriding',
        );
      }
      take.override = { actor, reason: reason.trim(), at: new Date().toISOString() };
      shot.selectedTakeId = takeId;
      shot.status = 'ready';
    }
    if (clip.status === 'approved') clip.status = 'review';
    clip.status = clipStatusOf(clip);
    tx.set(docPath.clip(clipId), clip);
    return clip;
  }

  /** R7: approving requires every selected take to be passed-and-current or overridden. */
  async approveClip(actor: Actor, projectId: string, clipId: string): Promise<Clip> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        this.assertAgentMay(tx.require<Project>('project.json', 'project'), actor, 'approve');
        const clip = structuredClone(this.requireClip(tx, clipId));
        const characters = Object.fromEntries(tx.list<Character>('characters/').map((c) => [c.id, c]));
        const elements = Object.fromEntries(tx.list<Element>('elements/').map((e) => [e.id, e]));
        const blockers = clipBlockers(clip, characters, elements);
        if (blockers.length) {
          throw new AppError(
            'consistency_gate',
            `Clip ${clip.index + 1} cannot be approved: ${blockers.map((b) => b.message).join('; ')}`,
            blockers,
          );
        }
        clip.status = 'approved';
        clip.approvedAt = new Date().toISOString();
        clip.approvedBy = actor;
        tx.set(docPath.clip(clipId), clip);
        return clip;
      },
      { message: (c) => `Approve clip ${c.index + 1} “${c.title}”` },
    );
    return result;
  }

  async unapproveClip(actor: Actor, projectId: string, clipId: string): Promise<Clip> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const clip = structuredClone(this.requireClip(tx, clipId));
        clip.status = 'review';
        clip.approvedAt = null;
        clip.approvedBy = null;
        clip.status = clipStatusOf({ ...clip, status: 'review' });
        tx.set(docPath.clip(clipId), clip);
        return clip;
      },
      { message: (c) => `Reopen clip ${c.index + 1} for review` },
    );
    return result;
  }

  async startBatch(actor: Actor, projectId: string, opts: { maxGenerations?: number } = {}): Promise<Job> {
    const docs = await this.docs(projectId);
    if (docs.project.kind !== 'story') throw invalid('batch generation is for story projects');
    if (!docs.screenplay) throw invalid('generate a screenplay first');
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'batch.generate',
      params: { maxGenerations: opts.maxGenerations ?? docs.project.settings.batch.maxGenerations },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: 'batch',
      priority: 1,
      maxAttempts: 1,
    });
  }

  async pauseBatch(_actor: Actor, projectId: string): Promise<{ cancelled: string | null }> {
    const batch = this.deps.jobs.active(projectId).find((j) => j.kind === 'batch.generate');
    if (!batch) return { cancelled: null };
    await this.deps.jobs.cancel(projectId, batch.id, 'batch paused', { cascade: false });
    return { cancelled: batch.id };
  }
}

/** What a take keeps of a cover (docs/design/coverage.md#documents). */
export function takeCoverOf(
  masterId: string,
  cover: Pick<TakeCover, 'in' | 'out' | 'window' | 'subjects' | 'rows' | 'framing' | 'notes'>,
): TakeCover {
  return {
    masterId,
    in: cover.in,
    out: cover.out,
    window: cover.window,
    subjects: cover.subjects,
    rows: cover.rows,
    framing: cover.framing,
    notes: cover.notes,
  };
}
