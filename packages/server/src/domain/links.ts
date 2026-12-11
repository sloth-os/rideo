import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  type Actor,
  authorOf,
  docPath,
  docsFromEntries,
  type Job,
  type MediaRef,
  MODEL_LINK_HOURS,
  modelVideoLinksOn,
  newId,
  type ProjectDocs,
  type PublicLink,
  type PublicLinkCreateInput,
  type PublicLinkInfo,
  type PublicLinkPurpose,
  PublicLinkSchema,
  type PublicLinkTarget,
  parsePublicLinkToken,
  publicLinkActive,
  publicLinkFile,
  publicLinkUrl,
  SYSTEM_ACTOR,
  slugWords,
} from '@rideo/shared';
import { currentPrincipal } from '../auth/context';
import { randomToken } from '../auth/oidc';
import { AppError, notFound } from '../errors';
import type { JobContext } from '../jobs/queue';
import type { Tx } from '../vcs/repo';
import { Service } from './base';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const info = ({ hash: _h, ...rest }: PublicLink): PublicLinkInfo => rest;
/** A plain 404 that never says what was wrong (docs/design/public-links.md#serving). */
const gone = () => new AppError('not_found', 'This link does not exist or has expired');

/** What a link shows, for commit messages. */
function describe(target: PublicLinkTarget, name: string): string {
  if (target.kind === 'take') return `the take ${name}`;
  return target.kind === 'resource' ? `the resource ${name}` : `the export ${name}`;
}

/**
 * Public links (docs/design/public-links.md): a URL to one file of a project that works without an account until it
 * expires or is revoked. People make them to share a file; jobs make them to hand a stored video to a model. REST,
 * MCP and the public route share this service.
 */
export class LinkService extends Service {
  /** The project's links, newest first, without their hash. */
  async list(projectId: string): Promise<PublicLinkInfo[]> {
    const docs = await this.deps.projects.docs(projectId);
    return Object.values(docs.links)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(info);
  }

  /** A person's link to a file: the URL (and its secret) is returned once. */
  async create(
    actor: Actor,
    projectId: string,
    input: PublicLinkCreateInput,
  ): Promise<{ link: PublicLinkInfo; url: string }> {
    const secret = randomToken(32);
    const { result: link } = await this.mutate(
      actor,
      projectId,
      (tx) =>
        this.write(tx, {
          target: input.target,
          purpose: 'share',
          jobId: null,
          actor,
          secret,
          expiresAt: input.expiresInDays
            ? new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString()
            : null,
        }),
      { message: (l) => `Make a public link to ${describe(l.target, l.name)}` },
    );
    await this.created(projectId, link);
    return { link: info(link), url: publicLinkUrl(this.deps.config.publicUrl, projectId, link, secret) };
  }

  async revoke(actor: Actor, projectId: string, linkId: string): Promise<PublicLinkInfo> {
    const { result } = await this.mutate(
      actor,
      projectId,
      (tx) => {
        const cur = tx.get<PublicLink>(docPath.link(linkId));
        if (!cur) throw notFound(`link ${linkId}`);
        if (cur.revokedAt) return cur;
        const next = { ...cur, revokedAt: new Date().toISOString() };
        tx.set(docPath.link(linkId), next);
        return next;
      },
      { message: (l) => `Revoke the public link to ${describe(l.target, l.name)}` },
    );
    await this.revoked(projectId, [result]);
    return info(result);
  }

  /**
   * What a token and name open: the project and the link, or a plain 404 for a malformed token, an unknown project or
   * link, a wrong secret, another name, a revoked or an expired link (docs/design/public-links.md#serving).
   */
  async open(token: string, name: string): Promise<{ projectId: string; link: PublicLink }> {
    const t = parsePublicLinkToken(token);
    const refuse = (purpose = 'unknown') => {
      this.deps.metrics.publicLinks.inc({ event: 'refused', purpose });
      return gone();
    };
    if (!t) throw refuse();
    const docs = await this.deps.projects.docs(t.projectId).catch(() => null);
    const link = docs?.links[t.linkId];
    if (!link) throw refuse();
    const a = Buffer.from(sha256(t.secret));
    const b = Buffer.from(link.hash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw refuse(link.purpose);
    if (link.name !== name || !publicLinkActive(link)) throw refuse(link.purpose);
    return { projectId: t.projectId, link };
  }

  /** Counts a link served (the route answered with its file). */
  served(link: PublicLink): void {
    this.deps.metrics.publicLinks.inc({ event: 'served', purpose: link.purpose });
  }

  /** Counts a link whose file the storage no longer has (answered 404). */
  missing(link: PublicLink): void {
    this.deps.metrics.publicLinks.inc({ event: 'refused', purpose: link.purpose });
  }

  /**
   * How a job hands a stored video to a model (docs/design/public-links.md#videos-to-models): a model link that lasts
   * the job (24 h at most) when `RIDEO_MODEL_VIDEO_LINKS` is on, else the video inline. A `local` file (a video the job
   * prepared) is stored first; `target` names what it came from.
   */
  async modelVideoUri(
    ctx: Pick<JobContext, 'job' | 'actor'>,
    input: { target: PublicLinkTarget } & ({ media: MediaRef } | { local: string; name: string }),
  ): Promise<string> {
    const projectId = ctx.job.projectId;
    const config = this.deps.config;
    if (!modelVideoLinksOn(config.gateway.videoLinks, config.publicUrl)) {
      if ('media' in input) return this.deps.media.dataUri(projectId, input.media);
      return `data:video/mp4;base64,${(await readFile(input.local)).toString('base64')}`;
    }
    const stored =
      'media' in input
        ? null
        : {
            media: await this.deps.media.putFileBehind(projectId, input.local, {
              kind: 'links',
              name: input.name,
              mime: 'video/mp4',
            }),
            suffix: input.name,
          };
    const secret = randomToken(32);
    const h = await this.deps.projects.existing(projectId);
    const { result: link, commit } = await h.repo.transact(
      (tx) =>
        this.write(tx, {
          target: input.target,
          stored,
          purpose: 'model',
          jobId: ctx.job.id,
          actor: ctx.actor,
          secret,
          expiresAt: new Date(Date.now() + MODEL_LINK_HOURS * 3_600_000).toISOString(),
        }),
      {
        actor: ctx.actor,
        branch: ctx.job.branch,
        message: (l) => `Hand ${describe(l.target, l.name)} to the model as a public link`,
        meta: { jobId: ctx.job.id },
      },
    );
    if (commit) this.deps.hub.activity(projectId, ctx.actor, ctx.job.kind, commit.message);
    await this.created(projectId, link);
    return publicLinkUrl(config.publicUrl, projectId, link, secret);
  }

  /** A job ended (succeeded, failed or cancelled): its model links are revoked. */
  async jobEnded(job: Pick<Job, 'id' | 'projectId' | 'branch'>): Promise<void> {
    const docs = await this.deps.projects.docs(job.projectId, job.branch).catch(() => null);
    const open = Object.values(docs?.links ?? {}).filter(
      (l) => l.purpose === 'model' && l.jobId === job.id && !l.revokedAt,
    );
    if (!open.length) return;
    const h = await this.deps.projects.existing(job.projectId);
    const { result } = await h.repo.transact(
      (tx) => {
        const at = new Date().toISOString();
        const done: PublicLink[] = [];
        for (const l of open) {
          const cur = tx.get<PublicLink>(docPath.link(l.id));
          if (!cur || cur.revokedAt) continue;
          const next = { ...cur, revokedAt: at };
          tx.set(docPath.link(l.id), next);
          done.push(next);
        }
        return done;
      },
      {
        actor: SYSTEM_ACTOR,
        branch: job.branch,
        message: (done) =>
          `Revoke the job's public link${done.length === 1 ? '' : 's'} to the model (${job.id})`,
        meta: { jobId: job.id },
      },
    );
    await this.revoked(job.projectId, result);
  }

  /** A new link of a target's file, or of a file a job made from it and stored (`stored`, named with its suffix). */
  private write(
    tx: Tx,
    opts: {
      target: PublicLinkTarget;
      stored?: { media: MediaRef; suffix: string } | null;
      purpose: PublicLinkPurpose;
      jobId: string | null;
      actor: Actor;
      secret: string;
      expiresAt: string | null;
    },
  ): PublicLink {
    const docs: ProjectDocs = docsFromEntries(tx.entries());
    const file = publicLinkFile(docs, opts.target);
    if (!file) throw notFound(`a file of ${opts.target.kind} ${targetId(opts.target)}`);
    const media = opts.stored?.media ?? file.media;
    const name = opts.stored
      ? `${file.name.replace(/\.[a-z0-9]+$/, '').slice(0, 50)}-${slugWords(opts.stored.suffix, 20) || 'file'}.mp4`
      : file.name;
    const link = PublicLinkSchema.parse({
      id: newId('link'),
      target: opts.target,
      media,
      name,
      purpose: opts.purpose,
      jobId: opts.jobId,
      hash: sha256(opts.secret),
      expiresAt: opts.expiresAt,
      createdBy: authorOf(opts.actor),
      createdAt: new Date().toISOString(),
    });
    tx.set(docPath.link(link.id), link);
    return link;
  }

  private async created(projectId: string, link: PublicLink): Promise<void> {
    this.deps.metrics.publicLinks.inc({ event: 'created', purpose: link.purpose });
    this.deps.log.info(
      { projectId, linkId: link.id, purpose: link.purpose, jobId: link.jobId, expiresAt: link.expiresAt },
      'public link created',
    );
    await this.deps.accounts.record(currentPrincipal(), 'link.created', {
      projectId,
      detail: { linkId: link.id, target: link.target, purpose: link.purpose, expiresAt: link.expiresAt },
    });
  }

  private async revoked(projectId: string, links: PublicLink[]): Promise<void> {
    for (const link of links) {
      this.deps.metrics.publicLinks.inc({ event: 'revoked', purpose: link.purpose });
      this.deps.log.info({ projectId, linkId: link.id, purpose: link.purpose }, 'public link revoked');
      await this.deps.accounts.record(currentPrincipal(), 'link.revoked', {
        projectId,
        detail: { linkId: link.id, target: link.target, purpose: link.purpose },
      });
    }
  }
}

function targetId(t: PublicLinkTarget): string {
  return t.kind === 'take' ? t.takeId : t.kind === 'resource' ? t.resourceId : t.exportId;
}
