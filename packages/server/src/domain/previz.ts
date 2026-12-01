import { type Actor, type Job, type ProjectDocs, previzEnabled } from '@rideo/shared';
import { AppError, invalid, notFound } from '../errors';
import { Service } from './base';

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
      .slice(0, 20);
    return this.deps.jobs.enqueue({
      projectId,
      kind: 'previz.stage',
      params: { clipId, source, ...(notes.length ? { notes } : {}) },
      actor,
      branch: await this.branchOf(projectId),
      dedupeKey: `previz:${clipId}`,
      priority: 4,
      maxAttempts: 2,
    });
  }
}
