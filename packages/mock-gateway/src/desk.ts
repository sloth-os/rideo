import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runFfmpeg, synthesizeVideo } from './media';

/*
 * A fake 3D-Editor for tests (docs/design/previz.md#tests): the MCP tools rideo's server calls to stage and render a
 * previz, over the Streamable HTTP transport's JSON answers (no sessions, no event stream), and the export downloads.
 * It stages nothing: it keeps each project's brief and blocking, reports every shot as staged, renders each shot as a
 * short grey clip with its poster (ffmpeg), and its desk state is JSON of what it keeps.
 */

interface FakeDeskBrief {
  id: string;
  name: string;
  fps: number;
  cast: { id: string; name: string; heightM: number | null }[];
  /** The scene's elements (its props among them). */
  elements?: { id: string; name: string; kind: string }[];
  shots: {
    id: string;
    index: number;
    durationSec: number;
    castIds: string[];
    lensMm: number | null;
    move: string | null;
  }[];
}

export interface FakeDeskProject {
  id: string;
  name: string;
  brief: FakeDeskBrief | null;
  /** The blocking `desk_stage_brief` was given (marks by shot and cast id). */
  blocking: { shots?: Record<string, Record<string, { x: number; z: number; toX?: number | null }>> } | null;
  lineage: string;
}

interface FakeExport {
  id: string;
  project: string;
  dir: string;
  files: {
    name: string;
    kind: 'clip' | 'poster';
    shot: string;
    external_shot?: string;
    frames?: number;
    duration_s?: number;
    bytes: number;
    url: string;
    sha256: string;
    pass?: string;
  }[];
}

export interface FakeDeskOptions {
  port?: number;
  host?: string;
  /** The token `/mcp` and the downloads ask for (none: open). */
  token?: string;
}

export interface RunningFakeDesk {
  url: string;
  port: number;
  /** Every tool call, in order. */
  calls: { tool: string; args: Record<string, unknown> }[];
  projects: Map<string, FakeDeskProject>;
  /** Tools that fail with this message, for tests of failures. */
  failing: Map<string, string>;
  /**
   * The desk's checks of a staged shot from its blocking marks (by cast id), for tests of the checked blocking
   * (docs/design/previz.md#staging-a-scene); null: every shot passes.
   */
  checks: ((shotId: string, marks: Record<string, { x: number; z: number }>) => FakeDeskIssue[]) | null;
  /** While set, `desk_stage_brief` waits for it: a staging held running, for tests of what queues behind it. */
  hold: Promise<void> | null;
  /**
   * How far (m) the stream of the set the desk exports lies off where it lies otherwise: a set staged otherwise than
   * before, for tests of a blocking made in another set (docs/design/previz.md#shot-scoped-re-blocking).
   */
  setShift: number;
  close(): Promise<void>;
}

export interface FakeDeskIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  /** The move that answers it (docs/design/previz.md#the-desks-own-moves). */
  fix?: { castId: string; dx: number; dz: number; part: 'all' | 'start' | 'end' };
}

const PALETTE = ['#ff8a3d', '#3d8bff', '#3dbe6b', '#a35bff', '#f2c230', '#ff5fa2', '#2ec4c4', '#e5484d'];
const GREY = { width: 160, height: 90 };

class ToolFailure extends Error {}

export async function startFakeDesk(opts: FakeDeskOptions = {}): Promise<RunningFakeDesk> {
  const dir = await mkdtemp(join(tmpdir(), 'rideo-fake-desk-'));
  const calls: RunningFakeDesk['calls'] = [];
  const projects = new Map<string, FakeDeskProject>();
  const exports = new Map<string, FakeExport>();
  const failing = new Map<string, string>();
  const running = {
    checks: null as RunningFakeDesk['checks'],
    hold: null as Promise<void> | null,
    setShift: 0,
  };
  let seq = 0;

  const find = (ref: unknown): FakeDeskProject => {
    const key = String(ref ?? '').toLowerCase();
    const p = [...projects.values()].find((x) => x.id === ref || x.name.toLowerCase() === key);
    if (!p) throw new ToolFailure(`no project '${String(ref)}'`);
    return p;
  };
  const create = (name: string): FakeDeskProject => {
    if ([...projects.values()].some((p) => p.name.toLowerCase() === name.toLowerCase()))
      throw new ToolFailure(`a project named '${name}' exists`);
    const p: FakeDeskProject = {
      id: `p${++seq}`,
      name,
      brief: null,
      blocking: null,
      lineage: randomBytes(8).toString('hex'),
    };
    projects.set(p.id, p);
    return p;
  };
  const staged = (p: FakeDeskProject): FakeDeskBrief => {
    if (!p.brief) throw new ToolFailure(`project '${p.name}' is not staged from a brief`);
    return p.brief;
  };

  async function render(p: FakeDeskProject): Promise<FakeExport> {
    const brief = staged(p);
    const id = `e${++seq}`;
    const out = join(dir, id);
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    const files: FakeExport['files'] = [];
    for (const [i, s] of [...brief.shots].sort((a, b) => a.index - b.index).entries()) {
      const name = `shot-${String(i + 1).padStart(2, '0')}`;
      const durationSec = Math.min(2, s.durationSec);
      const clip = await synthesizeVideo({
        dir: out,
        name,
        ...GREY,
        durationSec,
        fps: 12,
        frame: { ...GREY, data: Buffer.alloc(GREY.width * GREY.height * 4, 0xb4) },
      });
      const poster = join(out, `${name}.jpg`);
      await runFfmpeg(['-i', clip, '-frames:v', '1', poster]);
      for (const [file, kind] of [
        [clip, 'clip'],
        [poster, 'poster'],
      ] as const) {
        const bytes = await readFile(file);
        const fileName = file.split('/').pop()!;
        files.push({
          name: fileName,
          kind,
          shot: `d-${s.id}`,
          ...(kind === 'clip'
            ? {
                external_shot: s.id,
                pass: 'beauty',
                frames: Math.round(durationSec * 12),
                duration_s: durationSec,
              }
            : {}),
          bytes: (await stat(file)).size,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          url: `/api/projects/${p.id}/video-exports/${id}/files/${fileName}`,
        });
      }
    }
    const e: FakeExport = { id, project: p.id, dir: out, files };
    exports.set(id, e);
    return e;
  }

  async function tool(name: string, a: Record<string, unknown>): Promise<unknown> {
    calls.push({ tool: name, args: a });
    const fail = failing.get(name);
    if (fail) throw new ToolFailure(fail);
    switch (name) {
      case 'list_projects':
        return { projects: [...projects.values()].map((p) => ({ id: p.id, name: p.name })) };
      case 'create_project': {
        const p = create(String(a.name));
        return { id: p.id, name: p.name };
      }
      case 'delete_project': {
        const p = find(a.project);
        projects.delete(p.id);
        return { deleted: p.id };
      }
      case 'desk_stage_brief': {
        if (running.hold) await running.hold;
        const p = find(a.project);
        const brief = a.brief as FakeDeskBrief;
        if (p.brief && p.brief.id !== brief.id)
          throw new ToolFailure(
            `project '${p.name}' is staged from scene '${p.brief.id}', not '${brief.id}'`,
          );
        if (p.brief && a.blocking) throw new ToolFailure('stage the blocking in a new project');
        const action = p.brief ? 'updated' : 'staged';
        p.brief = brief;
        if (a.blocking) p.blocking = a.blocking as FakeDeskProject['blocking'];
        return {
          project: { id: p.id, name: p.name },
          action,
          scene_id: brief.id,
          cast: brief.cast.map((c) => ({ castId: c.id, kind: 'person' })),
          warnings: [],
          issues: [],
        };
      }
      case 'run_operator': {
        const p = find(a.project);
        if (a.operator !== 'desk.export_rideo_blocking')
          throw new ToolFailure(`unknown operator ${String(a.operator)}`);
        const brief = staged(p);
        return {
          ok: true,
          operator: a.operator,
          result: {
            blocking: {
              version: 1,
              set: {
                width: 12,
                depth: 10,
                ground: 'grass',
                interior: false,
                landmarks: [
                  {
                    id: 'l1',
                    label: 'stream',
                    shape: 'water',
                    x: running.setShift,
                    z: -3,
                    width: 8,
                    depth: 2,
                    height: 0.05,
                    elementId: null,
                  },
                ],
              },
              actors: brief.cast.map((c, i) => ({
                id: `a${i + 1}`,
                characterId: c.id,
                color: PALETTE[i % PALETTE.length],
                heightM: c.heightM ?? 1.7,
                x: (i - (brief.cast.length - 1) / 2) * 1.2,
                z: 0,
                facingDeg: 0,
                pose: 'stand',
              })),
              // each prop of the brief stands at the back of the set, 1.5 m apart, nobody holding it
              props: (brief.elements ?? [])
                .filter((e) => e.kind === 'prop')
                .map((e, i) => ({
                  id: `p${i + 1}`,
                  elementId: e.id,
                  label: e.name,
                  x: -2 + i * 1.5,
                  z: -1.5,
                  size: 0.6,
                  heldBy: null,
                })),
            },
            shots: [],
            warnings: [],
          },
          reports: [],
        };
      }
      case 'desk_shot_results': {
        const p = find(a.project);
        const brief = staged(p);
        const names = new Map(brief.cast.map((c) => [c.id, c.name]));
        return {
          project: { id: p.id, name: p.name },
          shots: brief.shots.map((s) => {
            const marks = p.blocking?.shots?.[s.id] ?? {};
            const walkers = Object.entries(marks).filter(([, m]) => typeof m.toX === 'number');
            return {
              shotId: s.id,
              deskShotId: `d-${s.id}`,
              frames: Math.max(1, Math.round(s.durationSec * brief.fps)),
              durationSec: s.durationSec,
              sceneFrames: Math.max(1, Math.round(s.durationSec * brief.fps)),
              sceneFps: brief.fps,
              // the desk solves every camera to a 40 mm lens, so tests see the staged lens written back
              camera: { lensMm: 40, move: s.move ?? null },
              line: s.castIds.map((id) => `${names.get(id) ?? id} stands in frame`).join('; '),
              moves: walkers.length
                ? walkers.map(([id]) => `${names.get(id) ?? id} walks right`).join('; ')
                : null,
              planAgrees: true,
              issues: running.checks ? running.checks(s.id, marks) : [],
            };
          }),
        };
      }
      case 'export_video': {
        const e = await render(find(a.project));
        return { export: e.id, status: 'queued', frames_total: e.files.length, estimate_s: 1 };
      }
      case 'export_status': {
        const e = exports.get(String(a.export));
        if (!e) throw new ToolFailure(`no export '${String(a.export)}'`);
        return { id: e.id, status: 'done', progress: { frames_done: 1, frames_total: 1 }, files: e.files };
      }
      case 'cancel_export':
        return { status: 'cancelled' };
      case 'desk_state_export': {
        const p = find(a.project);
        const brief = staged(p);
        const data = Buffer.from(
          JSON.stringify({
            fake: '3d-editor',
            sceneId: brief.id,
            lineage: p.lineage,
            brief,
            blocking: p.blocking,
          }),
        );
        return {
          project: { id: p.id, name: p.name },
          scene_id: brief.id,
          lineage: p.lineage,
          shots: brief.shots.length,
          bytes: data.length,
          state: { format: '3d-editor.desk-state', version: 1, data: data.toString('base64') },
        };
      }
      case 'desk_state_import': {
        const name = String(a.project);
        const state = a.state as { format: string; version: number; data: string };
        if (state.format !== '3d-editor.desk-state' || state.version !== 1)
          throw new ToolFailure('not a desk state');
        const text = Buffer.from(state.data, 'base64').toString('utf8');
        let parsed: { brief?: FakeDeskBrief; blocking?: FakeDeskProject['blocking']; lineage?: string } = {};
        try {
          parsed = JSON.parse(text);
        } catch {
          // a state the fake did not write (the mock desk page's): the project keeps the brief it had
        }
        const old = [...projects.values()].find((p) => p.name.toLowerCase() === name.toLowerCase());
        const brief = parsed.brief ?? old?.brief ?? null;
        if (!brief) throw new ToolFailure('the desk state holds no staging of a scene');
        if (old) projects.delete(old.id);
        const p = create(name);
        p.brief = brief;
        p.blocking = parsed.blocking ?? old?.blocking ?? null;
        p.lineage = parsed.lineage ?? old?.lineage ?? p.lineage;
        return {
          project: { id: p.id, name: p.name },
          scene_id: brief.id,
          lineage: p.lineage,
          shots: brief.shots.length,
          replaced: !!old,
        };
      }
      default:
        throw new ToolFailure(`unknown tool ${name}`);
    }
  }

  const authorized = (req: IncomingMessage) =>
    !opts.token || req.headers.authorization === `Bearer ${opts.token}`;
  const send = (res: ServerResponse, status: number, body?: unknown) => {
    if (body === undefined) {
      res.writeHead(status).end();
      return;
    }
    const text = JSON.stringify(body);
    res
      .writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) })
      .end(text);
  };

  async function onMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'GET') return send(res, 405);
    if (req.method === 'DELETE') return send(res, 200, {});
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const msg = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      id?: number | string;
      method: string;
      params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string };
    };
    if (msg.id === undefined) return send(res, 202);
    const reply = (result: unknown) => send(res, 200, { jsonrpc: '2.0', id: msg.id, result });
    switch (msg.method) {
      case 'initialize':
        return reply({
          protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'fake-3d-editor', version: '0.0.0' },
        });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: [] });
      case 'tools/call': {
        try {
          const out = await tool(msg.params?.name ?? '', msg.params?.arguments ?? {});
          return reply({ content: [{ type: 'text', text: JSON.stringify(out) }] });
        } catch (err) {
          return reply({ content: [{ type: 'text', text: (err as Error).message }], isError: true });
        }
      }
      default:
        return send(res, 200, {
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: `no method ${msg.method}` },
        });
    }
  }

  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (!authorized(req)) return send(res, 401, { error: 'unauthorized' });
    if (path === '/mcp') {
      onMcp(req, res).catch((err) => send(res, 500, { error: (err as Error).message }));
      return;
    }
    const m = /^\/api\/projects\/([^/]+)\/video-exports\/([^/]+)\/files\/([^/]+)$/.exec(path);
    const e = m ? exports.get(m[2]!) : undefined;
    const file = e?.files.find((f) => f.name === m![3]);
    if (!e || !file) return send(res, 404, { error: 'not found' });
    readFile(join(e.dir, file.name))
      .then((bytes) =>
        res
          .writeHead(200, {
            'content-type': file.kind === 'clip' ? 'video/mp4' : 'image/jpeg',
            'content-length': bytes.length,
          })
          .end(bytes),
      )
      .catch(() => send(res, 404, { error: 'gone' }));
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://${opts.host && opts.host !== '0.0.0.0' ? opts.host : '127.0.0.1'}:${port}`,
    port,
    calls,
    projects,
    failing,
    get checks() {
      return running.checks;
    },
    set checks(fn) {
      running.checks = fn;
    },
    get hold() {
      return running.hold;
    },
    set hold(p) {
      running.hold = p;
    },
    get setShift() {
      return running.setShift;
    },
    set setShift(m) {
      running.setShift = m;
    },
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    },
  };
}
