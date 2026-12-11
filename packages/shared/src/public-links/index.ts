import type { MediaRef } from '../schemas/common';
import type { ProjectDocs } from '../schemas/documents';
import type { ModelVideoLinks, PublicLink, PublicLinkTarget } from '../schemas/public-link';

/** How long a model link lasts: a provider's task lives as long (docs/design/public-links.md#lifetime-and-permissions). */
export const MODEL_LINK_HOURS = 24;

/** A public link's token: `<projectId>.<linkId>.<secret>` (docs/design/public-links.md#the-link). */
export function publicLinkToken(projectId: string, linkId: string, secret: string): string {
  return `${projectId}.${linkId}.${secret}`;
}

export function parsePublicLinkToken(
  token: string,
): { projectId: string; linkId: string; secret: string } | null {
  const m = /^(prj_[0-9a-z]{10,32})\.(lnk_[0-9a-z]{10,32})\.([A-Za-z0-9_-]{20,100})$/.exec(token);
  return m ? { projectId: m[1]!, linkId: m[2]!, secret: m[3]! } : null;
}

/** A link's URL: `<publicUrl>/api/links/<token>/<name>`. */
export function publicLinkUrl(
  publicUrl: string,
  projectId: string,
  link: Pick<PublicLink, 'id' | 'name'>,
  secret: string,
): string {
  return `${publicUrl.replace(/\/+$/, '')}/api/links/${publicLinkToken(projectId, link.id, secret)}/${link.name}`;
}

/** Lower-case words of a text joined by dashes, at most `max` characters (accents dropped). */
export function slugWords(text: string, max = 60): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
}

const MIME_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
};

/** The extension a file's URL ends in: its path's, else its type's. */
export function mediaExtension(media: Pick<MediaRef, 'path' | 'mime'>): string {
  const own = /\.([a-z0-9]{1,5})$/i.exec(media.path)?.[1]?.toLowerCase();
  return own ?? MIME_EXT[media.mime] ?? 'bin';
}

/**
 * The file a target has now and the name its link's URL ends in, or null when it has none (a take without its video,
 * an export that is not finished, a target that does not exist).
 */
export function publicLinkFile(
  docs: Pick<ProjectDocs, 'clips' | 'resources' | 'exports' | 'project'>,
  target: PublicLinkTarget,
): { media: MediaRef; name: string } | null {
  const named = (words: string, media: MediaRef) => ({
    media,
    name: `${slugWords(words) || 'file'}.${mediaExtension(media)}`,
  });
  if (target.kind === 'take') {
    const clip = docs.clips[target.clipId];
    const shot = clip?.shots.find((s) => s.id === target.shotId);
    const k = shot?.takes.findIndex((t) => t.id === target.takeId) ?? -1;
    const take = k >= 0 ? shot!.takes[k] : undefined;
    if (!clip || !shot || !take?.video) return null;
    return named(`scene ${clip.index + 1} shot ${shot.index + 1} take ${k + 1}`, take.video);
  }
  if (target.kind === 'resource') {
    const r = docs.resources[target.resourceId];
    if (!r?.media || r.status === 'failed') return null;
    return named(r.name.replace(/\.[a-z0-9]{1,5}$/i, ''), r.media);
  }
  const e = docs.exports[target.exportId];
  if (!e?.media || e.status !== 'succeeded') return null;
  return named(docs.project.title || 'export', e.media);
}

/** Whether a link still opens: not revoked, not expired. */
export function publicLinkActive(
  link: Pick<PublicLink, 'revokedAt' | 'expiresAt'>,
  now = Date.now(),
): boolean {
  return !link.revokedAt && (!link.expiresAt || Date.parse(link.expiresAt) > now);
}

/** Whether a host name is this machine or a private network's: a provider could not reach it. */
function privateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal'))
    return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (h.includes(':')) return h === '::' || h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h);
  return false;
}

/**
 * Whether jobs hand stored videos to models as public links (`RIDEO_MODEL_VIDEO_LINKS`,
 * docs/design/public-links.md#videos-to-models): `auto` when the public URL is https on a public host.
 */
export function modelVideoLinksOn(mode: ModelVideoLinks, publicUrl: string): boolean {
  if (mode !== 'auto') return mode === 'on';
  try {
    const u = new URL(publicUrl);
    return u.protocol === 'https:' && !privateHost(u.hostname);
  } catch {
    return false;
  }
}

/**
 * A request URL fit for the log: the secrets of review and public links and the value of `token=` cut to `…`
 * (docs/design/observability.md#logs).
 */
export function redactUrl(url: string): string {
  return url
    .replace(/(\/api\/(?:review|links)\/prj_[0-9a-z]{10,32}\.[a-z]{3}_[0-9a-z]{10,32}\.)[^/?#]+/g, '$1…')
    .replace(/([?&]token=)[^&#]*/g, '$1…');
}
