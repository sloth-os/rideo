import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { type RunningMockIdp, startMockIdp } from '@rideo/mock-gateway';
import type { AuditEvent, Clip, Job, PublicLink, PublicLinkInfo, Resource, Shot, Take } from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient } from 'webdav';
import { startEditorWorker } from '../helpers/editor-worker';
import { makeFootage, uploadReady } from '../helpers/media';
import { ApiError, expectSucceeded, readyStoryProject, type Stack, startStack } from '../helpers/stack';

/** Public links (docs/design/public-links.md): shares, the public route, permissions, MCP and model links. */

/** A port free now, so that the studio's public URL can name it before the studio listens. */
async function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const srv = createServer();
    srv.once('error', fail);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => ok(port));
    });
  });
}

/** A project whose first scene has a generated, passing take per shot: its first shot and that shot's take. */
async function generated(stack: Stack) {
  const { projectId: pid, state } = await readyStoryProject(stack, { storyboard: { enabled: false } });
  const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, {
    sceneId: state.docs.screenplay.scenes[0].id,
    generate: true,
  });
  expectSucceeded(await stack.waitJob(pid, plan.id));
  await stack.waitIdle(pid);
  const clip = Object.values<Clip>((await stack.api<any>('GET', `/projects/${pid}/state`)).docs.clips)[0]!;
  const shot = [...clip.shots].sort((a, b) => a.index - b.index)[0]!;
  const take = shot.takes.find((t) => t.id === shot.selectedTakeId)!;
  expect(take.consistency.status).toBe('passed');
  return { pid, clip, shot, take };
}

const takeTarget = (clip: Clip, shot: Shot, take: Take) => ({
  kind: 'take' as const,
  clipId: clip.id,
  shotId: shot.id,
  takeId: take.id,
});

/** The public route, as anyone without an account calls it. */
const open = (url: string, init: RequestInit = {}) => fetch(url, { redirect: 'manual', ...init });

describe('public links in a studio with accounts', () => {
  let idp: RunningMockIdp;
  let stack: Stack;
  let base: string;
  let pid: string;
  let clip: Clip;
  let shot: Shot;
  let take: Take;
  type Call = <T = any>(method: string, path: string, body?: unknown) => Promise<T>;
  let mira: Call;
  let ben: Call;
  let cleo: Call;

  const client =
    (headers: Record<string, string>): Call =>
    async (method, path, body) => {
      const res = await fetch(`${stack.url}/api${path}`, {
        method,
        headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      const json = text ? JSON.parse(text) : null;
      if (!res.ok) throw new ApiError(res.status, json);
      return json;
    };
  async function signIn(email: string): Promise<Call> {
    let res = await fetch(`${stack.url}/api/auth/login?login_hint=${encodeURIComponent(email)}`, {
      redirect: 'manual',
    });
    res = await fetch(res.headers.get('location')!, { redirect: 'manual' });
    const callback = new URL(res.headers.get('location')!);
    res = await fetch(`${stack.url}${callback.pathname}${callback.search}`, { redirect: 'manual' });
    return client({ cookie: res.headers.get('set-cookie')!.split(';')[0]! });
  }
  const code = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (err: ApiError) => `${err.status} ${err.body?.code}`,
    );

  beforeAll(async () => {
    idp = await startMockIdp({
      users: [
        { sub: 'u-mira', email: 'mira@studio.test', name: 'Mira Okafor' },
        { sub: 'u-ben', email: 'ben@studio.test', name: 'Ben' },
        { sub: 'u-cleo', email: 'cleo@studio.test', name: 'Cleo' },
      ],
    });
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    stack = await startStack({
      env: {
        RIDEO_PORT: String(port),
        RIDEO_PUBLIC_URL: base,
        RIDEO_OIDC_ISSUER: idp.url,
        RIDEO_OIDC_CLIENT_ID: idp.clientId,
        RIDEO_OIDC_CLIENT_SECRET: idp.clientSecret,
        RIDEO_OIDC_ALLOWED_DOMAINS: 'studio.test',
        RIDEO_API_TOKEN: 'studio-token',
      },
    });
    [mira, ben, cleo] = (await Promise.all(
      ['mira', 'ben', 'cleo'].map((n) => signIn(`${n}@studio.test`)),
    )) as [Call, Call, Call];
    ({ pid, clip, shot, take } = await generated(stack));
    await stack.api('PUT', `/projects/${pid}/access`, {
      members: [
        { email: 'mira@studio.test', role: 'director' },
        { email: 'ben@studio.test', role: 'editor' },
        { email: 'cleo@studio.test', role: 'reviewer' },
      ],
    });
  }, 300_000);
  afterAll(async () => {
    await stack?.stop();
    await idp?.close();
  });

  it('serves a take by its link whole, by range and by HEAD, to anyone, never cached', async () => {
    const made = await mira<{ link: PublicLinkInfo; url: string }>('POST', `/projects/${pid}/links`, {
      target: takeTarget(clip, shot, take),
      expiresInDays: 7,
    });
    expect(made.link).toMatchObject({
      target: takeTarget(clip, shot, take),
      media: take.video,
      name: 'scene-1-shot-1-take-1.mp4',
      purpose: 'share',
      jobId: null,
      revokedAt: null,
      createdBy: { kind: 'user', name: 'Mira Okafor' },
    });
    expect(made.link).not.toHaveProperty('hash');
    expect(Date.parse(made.link.expiresAt!) - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(made.url).toMatch(
      new RegExp(
        `^${base}/api/links/${pid}\\.${made.link.id}\\.[A-Za-z0-9_-]{43}/scene-1-shot-1-take-1\\.mp4$`,
      ),
    );

    const whole = await open(made.url);
    expect(whole.status).toBe(200);
    const bytes = Buffer.from(await whole.arrayBuffer());
    expect(bytes.length).toBe(take.video!.size);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(whole.headers.get('cache-control')).toBe('no-store');
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(whole.headers.get('content-disposition')).toBe('inline; filename="scene-1-shot-1-take-1.mp4"');
    expect(whole.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(whole.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(whole.headers.get('referrer-policy')).toBe('no-referrer');

    const part = await open(made.url, { headers: { range: 'bytes=0-99' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 0-99/${take.video!.size}`);
    expect(Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(0, 100))).toBe(true);

    const head = await open(made.url, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe(String(take.video!.size));
    // the project's own media route answers HEAD with the length too
    const own = await fetch(`${stack.url}/api/projects/${pid}/media/${take.video!.path}`, {
      method: 'HEAD',
      headers: { authorization: 'Bearer studio-token' },
    });
    expect(own.status).toBe(200);
    expect(own.headers.get('content-length')).toBe(String(take.video!.size));
  });

  it('refuses another name, a wrong secret, a malformed token and a revoked link with the same plain 404', async () => {
    const made = await mira<{ link: PublicLinkInfo; url: string }>('POST', `/projects/${pid}/links`, {
      target: takeTarget(clip, shot, take),
    });
    expect(made.link.expiresAt).toBeNull();
    const url = new URL(made.url);
    const [, , , token] = url.pathname.split('/');
    const secret = token!.split('.')[2]!;
    const wrong = made.url.replace(secret, `${secret.slice(0, -1)}${secret.endsWith('A') ? 'B' : 'A'}`);
    const refusals = [
      made.url.replace(/[^/]+$/, 'other.mp4'),
      wrong,
      `${base}/api/links/not-a-token/scene-1-shot-1-take-1.mp4`,
      made.url.replace(pid, 'prj_0000000000000000'),
    ];
    const bodies = new Set<string>();
    for (const u of refusals) {
      const res = await open(u);
      expect(res.status, u).toBe(404);
      const body = (await res.json()) as { code: string; detail?: string; title?: string };
      expect(body.code).toBe('not_found');
      bodies.add(body.detail ?? body.title ?? '');
    }
    // never says which
    expect(bodies.size).toBe(1);

    const revoked = await mira<PublicLinkInfo>('DELETE', `/projects/${pid}/links/${made.link.id}`);
    expect(revoked.revokedAt).not.toBeNull();
    expect((await open(made.url)).status).toBe(404);
    // revoking again keeps the first revocation
    expect((await mira<PublicLinkInfo>('DELETE', `/projects/${pid}/links/${made.link.id}`)).revokedAt).toBe(
      revoked.revokedAt,
    );
  });

  it('lets directors make and revoke links, not editors or reviewers; readers list them without the hash', async () => {
    const target = takeTarget(clip, shot, take);
    expect(await code(ben('POST', `/projects/${pid}/links`, { target }))).toBe('403 forbidden');
    expect(await code(cleo('POST', `/projects/${pid}/links`, { target }))).toBe('403 forbidden');
    const made = await mira<{ link: PublicLinkInfo; url: string }>('POST', `/projects/${pid}/links`, {
      target,
    });
    expect(await code(ben('DELETE', `/projects/${pid}/links/${made.link.id}`))).toBe('403 forbidden');
    const listed = await cleo<PublicLinkInfo[]>('GET', `/projects/${pid}/links`);
    expect(listed[0]!.id).toBe(made.link.id);
    for (const l of listed) expect(l).not.toHaveProperty('hash');
    // a target without a file, and input out of range
    expect(
      await code(
        mira('POST', `/projects/${pid}/links`, { target: { ...target, takeId: 'tak_0000000000000000' } }),
      ),
    ).toBe('404 not_found');
    expect(await code(mira('POST', `/projects/${pid}/links`, { target, expiresInDays: 400 }))).toBe(
      '422 validation_error',
    );
    await mira('DELETE', `/projects/${pid}/links/${made.link.id}`);
    const audit = await stack.api<AuditEvent[]>('GET', `/audit?projectId=${pid}&limit=200`);
    const created = audit.filter((e) => e.type === 'link.created' && e.detail.linkId === made.link.id);
    const revoked = audit.filter((e) => e.type === 'link.revoked' && e.detail.linkId === made.link.id);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      actor: { name: 'Mira Okafor' },
      detail: { purpose: 'share', target },
    });
    expect(revoked).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/api\/links\/prj_[^"]*\.lnk_[^".]*\.[A-Za-z0-9_-]{43}/);
  });

  it('serves a resource by its own name and extension', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rideo-links-'));
    try {
      const resource: Resource = await uploadReady(stack, pid, await makeFootage(dir), {
        mime: 'video/mp4',
        name: 'Sammy walks the trail.mp4',
      });
      const made = await mira<{ link: PublicLinkInfo; url: string }>('POST', `/projects/${pid}/links`, {
        target: { kind: 'resource', resourceId: resource.id },
      });
      expect(made.link.name).toBe('sammy-walks-the-trail.mp4');
      const res = await open(made.url);
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer()).length).toBe(resource.media.size);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('sends a model that takes videos only by URL the video inline when links are off, and the model refuses it', async () => {
    // auto on an http public URL: inline (docs/design/public-links.md#videos-to-models)
    await stack.api('PATCH', `/projects/${pid}`, { settings: { models: { edit: 'mock-happywan-v1' } } });
    const job = await stack.api<Job>(
      'POST',
      `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/takes/${take.id}/edit`,
      { kind: 'relight', instruction: 'warm golden-hour light from the window' },
    );
    const done = await stack.waitJob(pid, job.id);
    expect(done.status).toBe('failed');
    expect(done.error?.message).toMatch(/only as an http\(s\) URL/);
    const state = await stack.api<any>('GET', `/projects/${pid}/state`);
    expect(Object.values<PublicLink>(state.docs.links).filter((l) => l.purpose === 'model')).toEqual([]);
  });
});

describe('public links to models, exports and agents', () => {
  let stack: Stack;
  let base: string;
  beforeAll(async () => {
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    stack = await startStack({
      env: { RIDEO_PORT: String(port), RIDEO_PUBLIC_URL: base, RIDEO_MODEL_VIDEO_LINKS: 'on' },
    });
  }, 60_000);
  afterAll(async () => stack?.stop());

  it('hands the take an edit changes to the model as a link it fetches, revoked when the job ends', async () => {
    const { pid, clip, shot, take } = await generated(stack);
    await stack.api('PATCH', `/projects/${pid}`, { settings: { models: { edit: 'mock-happywan-v1' } } });
    const job = await stack.api<Job>(
      'POST',
      `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/takes/${take.id}/edit`,
      { kind: 'relight', instruction: 'warm golden-hour light from the window' },
    );
    expectSucceeded(await stack.waitJob(pid, job.id));
    const state = await stack.api<any>('GET', `/projects/${pid}/state`);
    const after = (state.docs.clips[clip.id] as Clip).shots.find((s) => s.id === shot.id)!;
    const derived = after.takes.at(-1)!;
    expect(derived.derivedFrom).toMatchObject({ takeId: take.id, op: 'edit', kind: 'relight' });
    // the request carried the link, not the video
    const request = stack.gw.store.requests.get(derived.gatewayTaskIds[0]!) as any;
    const video = request.input.find((p: any) => p.type === 'video');
    expect(video.uri).toMatch(new RegExp(`^${base}/api/links/${pid}\\.lnk_[0-9a-z]+\\.[A-Za-z0-9_-]{43}/`));
    expect(video.uri.endsWith('/scene-1-shot-1-take-1.mp4')).toBe(true);
    // the job's link, revoked when it ended (the revocation follows the job's end)
    await expect
      .poll(
        async () =>
          Object.values<PublicLink>(
            (await stack.api<any>('GET', `/projects/${pid}/state`)).docs.links,
          ).filter((l) => l.purpose === 'model' && l.jobId === job.id),
        { timeout: 20_000 },
      )
      .toEqual([
        expect.objectContaining({
          purpose: 'model',
          jobId: job.id,
          target: takeTarget(clip, shot, take),
          media: take.video,
          revokedAt: expect.any(String),
        }),
      ]);
    expect((await open(video.uri)).status).toBe(404);
    const metrics = await (await fetch(`${stack.url}/metrics`)).text();
    expect(metrics).toMatch(/rideo_public_links_total\{event="served",purpose="model"\} [1-9]/);
    expect(metrics).toMatch(/rideo_public_links_total\{event="revoked",purpose="model"\} [1-9]/);
  });

  it('serves an export, and refuses a link once it has expired', async () => {
    const { pid, clip } = await generated(stack);
    await stack.api('POST', `/projects/${pid}/clips/${clip.id}/approve`);
    await stack.api('POST', `/projects/${pid}/timeline/assemble`, {});
    const editor = await startEditorWorker(stack, pid);
    let exportId: string;
    try {
      const exp = await stack.api<any>('POST', `/projects/${pid}/exports`, { quality: 'draft' });
      const done = await stack.waitExport(pid, exp.export.id);
      expect(done.status).toBe('succeeded');
      exportId = done.id;
    } finally {
      await editor.stop();
    }
    const made = await stack.api<{ link: PublicLinkInfo; url: string }>('POST', `/projects/${pid}/links`, {
      target: { kind: 'export', exportId },
      expiresInDays: 1,
    });
    expect(made.link.name).toBe('the-keeper.mp4');
    const res = await open(made.url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    await res.arrayBuffer();

    // a day later, as an edit of the link's document over WebDAV says
    const dav = createClient(`${stack.url}/dav`);
    const path = `/rideo/projects/${pid}/links/${made.link.id}.json`;
    await expect.poll(() => dav.exists(path), { timeout: 20_000 }).toBe(true);
    const doc = JSON.parse((await dav.getFileContents(path, { format: 'text' })) as string) as PublicLink;
    await dav.putFileContents(
      path,
      JSON.stringify({ ...doc, expiresAt: new Date(Date.now() - 1000).toISOString() }, null, 2),
    );
    const report = await stack.api<any>('POST', `/projects/${pid}/sync`, {});
    expect(report.changed).toEqual([`links/${made.link.id}.json`]);
    expect((await open(made.url)).status).toBe(404);
  });

  it('agents make, list and revoke links over MCP', async () => {
    const { pid, clip, shot, take } = await generated(stack);
    const mcp = new Client({ name: 'Claude Code', version: '1.0.0' });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`${stack.url}/mcp`)));
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await mcp.callTool({ name, arguments: args });
        return { error: !!r.isError, body: JSON.parse((r.content as { text: string }[])[0]!.text) };
      };
      const made = await call('link_create', { projectId: pid, target: takeTarget(clip, shot, take) });
      expect(made.error).toBe(false);
      expect(made.body.url).toMatch(/\/api\/links\/prj_/);
      expect((await open(made.body.url)).status).toBe(200);
      const listed = await call('links_list', { projectId: pid });
      expect(listed.body.map((l: PublicLinkInfo) => l.id)).toContain(made.body.link.id);
      for (const l of listed.body) expect(l).not.toHaveProperty('hash');
      const revoked = await call('link_revoke', { projectId: pid, linkId: made.body.link.id });
      expect(revoked.body.revokedAt).toEqual(expect.any(String));
      expect((await open(made.body.url)).status).toBe(404);
      const none = await call('link_create', {
        projectId: pid,
        target: { kind: 'resource', resourceId: 'res_0000000000000000' },
      });
      expect(none).toMatchObject({ error: true, body: { code: 'not_found' } });
    } finally {
      await mcp.close();
    }
  });
});
