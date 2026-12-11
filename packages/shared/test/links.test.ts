import { describe, expect, it } from 'vitest';
import {
  ExportSchema,
  MODEL_LINK_HOURS,
  modelVideoLinksOn,
  newId,
  PublicLinkCreateInputSchema,
  PublicLinkSchema,
  parsePublicLinkToken,
  publicLinkActive,
  publicLinkFile,
  publicLinkToken,
  publicLinkUrl,
  type Resource,
  redactUrl,
  routePermission,
  slugWords,
} from '../src';
import * as f from '../src/testing/fixtures';

/** Public links (docs/design/public-links.md). */
describe('public link tokens and URLs (docs/design/public-links.md#the-link)', () => {
  it('makes a token of the project, the link and the secret, and reads it back', () => {
    const projectId = newId('project');
    const linkId = newId('link');
    const secret = 'A'.repeat(43);
    const token = publicLinkToken(projectId, linkId, secret);
    expect(parsePublicLinkToken(token)).toEqual({ projectId, linkId, secret });
    expect(
      publicLinkUrl('https://studio.example.com/rideo/', projectId, { id: linkId, name: 'a.mp4' }, secret),
    ).toBe(`https://studio.example.com/rideo/api/links/${token}/a.mp4`);
  });

  it('refuses malformed tokens: another id kind, a short secret, odd characters, extra parts', () => {
    const projectId = newId('project');
    const linkId = newId('link');
    const reviewId = newId('review');
    for (const bad of [
      `${projectId}.${reviewId}.${'A'.repeat(43)}`,
      `${projectId}.${linkId}.short`,
      `${projectId}.${linkId}.${'A'.repeat(40)}/..`,
      `${projectId}.${linkId}`,
      `${projectId}.${linkId}.${'A'.repeat(43)}.x`,
      '',
    ])
      expect(parsePublicLinkToken(bad), bad).toBeNull();
  });
});

describe('the file of a target and its name', () => {
  const t1 = f.take();
  const t2 = f.take({ video: f.media({ path: 'media/takes/edit-0123456789ab.mp4' }) });
  const noVideo = f.take({ video: null });
  const s = f.shot({ index: 1, takes: [t1, t2, noVideo] });
  const c = f.clip({ index: 2, shots: [s] });
  const resource: Resource = {
    id: newId('resource'),
    kind: 'video',
    role: 'reference',
    name: 'Sammy’s Walk (take 2).MOV',
    media: f.media({ path: 'media/uploads/sammy-0123456789ab.mov', mime: 'video/quicktime' }),
    createdAt: '2026-12-11T00:00:00.000Z',
    origin: 'upload',
    status: 'ready',
  };
  const exp = ExportSchema.parse({
    id: newId('export'),
    createdAt: '2026-12-11T00:00:00.000Z',
    method: 'browser',
    status: 'succeeded',
    media: f.media({ path: 'media/exports/exp-0123456789ab.mp4' }),
  });
  const queued = ExportSchema.parse({ ...exp, id: newId('export'), status: 'rendering', media: null });
  const docs = f.docs({
    project: f.project({ title: 'Sammy & Rosie Go Hiking!' }),
    clips: { [c.id]: c },
    resources: { [resource.id]: resource },
    exports: { [exp.id]: exp, [queued.id]: queued },
  });

  it('names a take by its scene, shot and place among the takes', () => {
    expect(publicLinkFile(docs, { kind: 'take', clipId: c.id, shotId: s.id, takeId: t2.id })).toEqual({
      media: t2.video,
      name: 'scene-3-shot-2-take-2.mp4',
    });
  });

  it('names a resource by its name, an export by the film, with their own extension', () => {
    expect(publicLinkFile(docs, { kind: 'resource', resourceId: resource.id })).toEqual({
      media: resource.media,
      name: 'sammy-s-walk-take-2.mov',
    });
    expect(publicLinkFile(docs, { kind: 'export', exportId: exp.id })?.name).toBe(
      'sammy-rosie-go-hiking.mp4',
    );
  });

  it('has no file for a take without its video, an unfinished export, a failed resource or a missing target', () => {
    expect(publicLinkFile(docs, { kind: 'take', clipId: c.id, shotId: s.id, takeId: noVideo.id })).toBeNull();
    expect(publicLinkFile(docs, { kind: 'export', exportId: queued.id })).toBeNull();
    expect(
      publicLinkFile(
        { ...docs, resources: { [resource.id]: { ...resource, status: 'failed' } } },
        { kind: 'resource', resourceId: resource.id },
      ),
    ).toBeNull();
    expect(
      publicLinkFile(docs, { kind: 'take', clipId: c.id, shotId: s.id, takeId: newId('take') }),
    ).toBeNull();
    expect(publicLinkFile(docs, { kind: 'resource', resourceId: newId('resource') })).toBeNull();
  });

  it('keeps names within the schema: lower-case words, never empty, at most 80 characters before the extension', () => {
    expect(slugWords('Été à la plage — 2026!')).toBe('ete-a-la-plage-2026');
    expect(slugWords('***')).toBe('');
    expect(slugWords('a'.repeat(100), 60)).toHaveLength(60);
    const odd = { ...resource, name: '!!!.mp4' };
    const file = publicLinkFile(
      { ...docs, resources: { [odd.id]: odd } },
      { kind: 'resource', resourceId: odd.id },
    );
    expect(file?.name).toBe('file.mov');
  });
});

describe('a link that opens, and its input', () => {
  const link = PublicLinkSchema.parse({
    id: newId('link'),
    target: { kind: 'resource', resourceId: newId('resource') },
    media: f.media(),
    name: 'walk.mp4',
    purpose: 'share',
    hash: 'a'.repeat(64),
    createdBy: { kind: 'user', id: 'local', name: 'You' },
    createdAt: '2026-12-11T00:00:00.000Z',
  });

  it('opens until revoked or expired', () => {
    const now = Date.parse('2026-12-12T00:00:00.000Z');
    expect(publicLinkActive(link, now)).toBe(true);
    expect(publicLinkActive({ ...link, revokedAt: '2026-12-11T01:00:00.000Z' }, now)).toBe(false);
    expect(publicLinkActive({ ...link, expiresAt: '2026-12-11T23:59:59.000Z' }, now)).toBe(false);
    expect(publicLinkActive({ ...link, expiresAt: '2026-12-12T00:00:01.000Z' }, now)).toBe(true);
  });

  it('stores no secret, only a hash, and a model link names its job; inputs keep 1 to 365 days', () => {
    expect(() => PublicLinkSchema.parse({ ...link, hash: 'secret' })).toThrow();
    expect(() => PublicLinkSchema.parse({ ...link, name: '../a.mp4' })).toThrow();
    expect(() => PublicLinkSchema.parse({ ...link, name: 'a' })).toThrow();
    expect(PublicLinkSchema.parse({ ...link, purpose: 'model', jobId: newId('job') }).purpose).toBe('model');
    expect(() => PublicLinkCreateInputSchema.parse({ target: link.target, expiresInDays: 0 })).toThrow();
    expect(() => PublicLinkCreateInputSchema.parse({ target: link.target, expiresInDays: 366 })).toThrow();
    expect(PublicLinkCreateInputSchema.parse({ target: link.target })).toEqual({ target: link.target });
    expect(MODEL_LINK_HOURS).toBe(24);
  });

  it('is made and revoked by directors (project.manage), listed by readers', () => {
    expect(routePermission('POST', '/links')).toBe('project.manage');
    expect(routePermission('DELETE', `/links/${link.id}`)).toBe('project.manage');
    expect(routePermission('GET', '/links')).toBe('project.read');
  });
});

describe('videos to models (docs/design/public-links.md#videos-to-models)', () => {
  it('on and off are what they say', () => {
    expect(modelVideoLinksOn('on', 'http://localhost:8787')).toBe(true);
    expect(modelVideoLinksOn('off', 'https://studio.example.com')).toBe(false);
  });

  it('auto: links only when the public URL is https on a host a provider can reach', () => {
    for (const url of [
      'https://studio.example.com',
      'https://test.example.org:3389/rideo',
      'https://203.0.113.7',
      'https://[2001:db8::1]/rideo',
    ])
      expect(modelVideoLinksOn('auto', url), url).toBe(true);
    for (const url of [
      'http://studio.example.com',
      'https://localhost:8787',
      'https://studio.localhost',
      'https://nas.local',
      'https://127.0.0.1',
      'https://10.1.2.3',
      'https://172.20.0.1',
      'https://192.168.1.5',
      'https://169.254.0.1',
      'https://100.64.0.1',
      'https://[::1]',
      'https://[fd00::1]',
      'not a url',
    ])
      expect(modelVideoLinksOn('auto', url), url).toBe(false);
  });
});

describe('the request log (docs/design/observability.md#logs)', () => {
  it('cuts the secrets of public and review links and token values, keeping the project and the id', () => {
    const projectId = newId('project');
    const linkId = newId('link');
    const reviewId = newId('review');
    const secret = 'S3cr3t_-'.repeat(5);
    expect(redactUrl(`/api/links/${projectId}.${linkId}.${secret}/walk.mp4`)).toBe(
      `/api/links/${projectId}.${linkId}.…/walk.mp4`,
    );
    expect(
      redactUrl(`/rideo/api/review/${projectId}.${reviewId}.${secret}/media/media/takes/a.mp4?x=1`),
    ).toBe(`/rideo/api/review/${projectId}.${reviewId}.…/media/media/takes/a.mp4?x=1`);
    expect(redactUrl(`/api/projects/${projectId}/media/a.mp4?ws=1&token=rdo_abc&b=2`)).toBe(
      `/api/projects/${projectId}/media/a.mp4?ws=1&token=…&b=2`,
    );
    expect(redactUrl(`/api/projects/${projectId}/state`)).toBe(`/api/projects/${projectId}/state`);
  });
});
