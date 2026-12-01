import { type Actor, isTerminalJob, type Job, type ProjectDocs, previzEnabled } from '@rideo/shared';
import { AppError, invalid, notFound } from '../errors';
import { Service } from './base';

/** The most notes a scene's staging takes (one per fix applied to it). */
const PREVIZ_STAGE_NOTES = 20;

/*
 * The Director's desk stage (docs/design/previz.md): REST and MCP call this service to stage the previz of every
 * storyboarded scene (`previz.generate`) or of one scene (`previz.stage`).
 */
export class PrevizService extends Service {
  private assertReady(docs: ProjectDocs): void {
    if (!previzEnabled(docs))
      throw invalid("the previz is off for this project (Overview → Settings → Director's desk)");
    if (!this.deps.deskApi.configured)
      throw new AppError(
        'desk_unavailable',
        'no 3D-Editor server is configured for the previz (RIDEO_DESK_API_URL)',
      );
  }

  /** Plans the storyboarded scenes, stages each one whose previz is missing, failed or outdated, then reviews it. */
  async generate(actor: Actor, projectId: string): Promise<Job> {
    const docs = await this.deps.projects.docs(projectId);
    this.assertReady(docs);
    if (!docs.screenplay?.scenes.length) throw invalid('write or import the screenplay first');
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'previz.generate',
      params: {},
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: 'previz',
      priority: 4,
    });
  }

  /**
   * Stages one scene: `brief` (the default) blocks and stages it anew from its plan, with `notes` for the blocking;
   * `desk` renders the desk state a person stored.
   */
  async stage(
    actor: Actor,
    projectId: string,
    clipId: string,
    input: { source?: 'brief' | 'desk'; notes?: string[] } = {},
  ): Promise<Job> {
    const docs = await this.deps.projects.docs(projectId);
    const clip = Object.hasOwn(docs.clips, clipId) ? docs.clips[clipId] : undefined;
    if (!clip) throw notFound(`clip ${clipId}`);
    this.assertReady(docs);
    if (!clip.shots.length) throw invalid(`plan the shots of scene ${clip.index + 1} first`);
    const source = input.source ?? 'brief';
    if (source === 'desk' && !clip.deskState)
      throw invalid(`scene ${clip.index + 1} has no stored desk state to render: stage it from its plan`);
    const notes = (input.notes ?? [])
      .map((n) => n.trim().slice(0, 2000))
      .filter(Boolean)
      .slice(0, PREVIZ_STAGE_NOTES);
    // one staging of the scene waits at most: a request while it waits adds its notes to it, one while a staging
    // runs is queued after it (docs/design/previz.md#staging-a-scene)
    const pending = this.deps.jobs
      .list(projectId, { kind: 'previz.stage' })
      .filter((j) => !isTerminalJob(j) && j.params.clipId === clipId);
    const waiting = pending.find((j) => j.status === 'queued' && j.params.source === source);
    if (waiting) {
      const own = Array.isArray(waiting.params.notes) ? (waiting.params.notes as string[]) : [];
      const merged = [...new Set([...own, ...notes])].slice(0, PREVIZ_STAGE_NOTES);
      const params = { ...waiting.params, ...(merged.length ? { notes: merged } : {}) };
      if (await this.deps.jobs.amend(waiting.id, params)) {
        this.deps.log.info(
          { projectId, clipId, jobId: waiting.id, notes: merged.length },
          'previz staging request merged into the waiting one',
        );
        return waiting;
      }
    }
    const busy = pending.length > 0;
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'previz.stage',
      params: { clipId, source, ...(notes.length ? { notes } : {}) },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: busy ? `previz:${clipId}:next` : `previz:${clipId}`,
      priority: 4,
      maxAttempts: 2,
    });
  }
}
