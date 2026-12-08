import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { DeskBrief, DeskBriefBlocking } from '@rideo/shared';
import type { Logger } from '../domain/deps';
import { AppError } from '../errors';
import type { Metrics } from '../metrics';
import { VERSION } from '../version';

/*
 * rideo's server as an agent of the 3D-Editor (docs/design/previz.md#staging-a-scene): one MCP session (Streamable
 * HTTP, `<url>/mcp`, the 3D-Editor's token) per job, its tools called by name, every call counted and timed by tool;
 * a 3D-Editor that is not configured or does not answer is `desk_unavailable`, a tool that fails `desk_failed`.
 */

/** A call that waits on a render may take this long (an export waits in `export_status` slices). */
const CALL_TIMEOUT_MS = 10 * 60_000;
/** How long `export_status` waits per call (the 3D-Editor's maximum is longer). */
const EXPORT_WAIT_S = 50;
/** The longest a scene's render may take before rideo gives up on it. */
const RENDER_TIMEOUT_MS = 60 * 60_000;
/** A file of an export is at most this large (a draft reference clip is a few MB). */
const MAX_FILE_BYTES = 512 * 1024 * 1024;

export interface DeskApiConfig {
  url: string;
  token: string | null;
}

/** A SceneBlocking v1 document as `desk.export_rideo_blocking` returns it (what rideo reads of it). */
export interface StagedBlocking {
  set: {
    width: number;
    depth: number;
    ground: string;
    interior: boolean;
    landmarks: {
      id: string;
      label: string;
      shape: string;
      x: number;
      z: number;
      width: number;
      depth: number;
      height: number;
      elementId: string | null;
    }[];
  };
  actors: {
    characterId: string;
    color: string;
    heightM: number;
    x: number;
    z: number;
    facingDeg: number;
    pose: string;
  }[];
  props: {
    label: string;
    elementId: string | null;
    x: number;
    z: number;
    size: number;
    heldBy: string | null;
    /** How far it is turned about its foot (as a heading turns; a 3D-Editor before 3805cb0 gives none). */
    rotationDeg?: number;
    /** The 3D-Editor's built-in model it is (null: a box). */
    model?: string | null;
  }[];
}

/** One staged shot as `desk_shot_results` reports it. */
export interface DeskShotResult {
  shotId: string;
  deskShotId: string;
  frames: number;
  durationSec: number;
  camera: { lensMm: number; move: string | null };
  /** Where everyone stands and faces, in words, through the camera at the shot's first frame. */
  line: string;
  /** Who walks where (null: nobody moves). */
  moves: string | null;
  planAgrees: boolean | null;
  /** The desk's checks; one measured on the floor may carry the move that answers it (read with DeskIssueFixSchema). */
  issues: { code: string; severity: 'error' | 'warning'; message: string; fix?: unknown }[];
}

/** What `desk_stage_brief` answers (the parts rideo keeps). */
export interface StagedBrief {
  project: { id: string; name: string };
  action: 'staged' | 'updated';
  cast: unknown;
  warnings: string[];
  issues: { shot?: string; code: string; severity: 'error' | 'warning'; message: string }[];
}

/** A file of a finished export. */
export interface ExportedFile {
  name: string;
  kind: 'sequence' | 'clip' | 'poster' | 'manifest' | 'contact_sheet' | 'pass';
  pass?: string;
  /** The desk's shot id. */
  shot?: string;
  /** rideo's shot id, on clips. */
  external_shot?: string;
  frames?: number;
  duration_s?: number;
  url: string;
  bytes: number;
}

/** A desk state as the 3D-Editor's tools carry it (the data base64). */
export interface DeskStatePayload {
  format: string;
  version: number;
  data: string;
}

export class DeskApi {
  constructor(
    private readonly config: DeskApiConfig | null,
    private readonly deps: { log: Logger; metrics: Metrics },
  ) {}

  get configured(): boolean {
    return !!this.config;
  }

  /** Opens a session for `work` and closes it after; `agent` names rideo's calls in the 3D-Editor's logs. */
  async session<T>(agent: string, work: (s: DeskSession) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const config = this.config;
    if (!config)
      throw new AppError(
        'desk_unavailable',
        'no 3D-Editor server is configured for the previz (RIDEO_DESK_API_URL)',
      );
    const headers: Record<string, string> = { 'x-mcp-agent-id': agent };
    if (config.token) headers.authorization = `Bearer ${config.token}`;
    const transport = new StreamableHTTPClientTransport(new URL(`${config.url}/mcp`), {
      requestInit: { headers },
    });
    const client = new Client({ name: 'rideo-previz', version: VERSION });
    try {
      await client.connect(transport, { signal });
    } catch (err) {
      await client.close().catch(() => undefined);
      throw new AppError(
        'desk_unavailable',
        `the 3D-Editor at ${config.url} does not answer: ${(err as Error).message.slice(0, 300)}`,
        [],
        true,
      );
    }
    try {
      return await work(new DeskSession(client, config, this.deps, signal));
    } finally {
      await client.close().catch(() => undefined);
    }
  }
}

export class DeskSession {
  constructor(
    private readonly client: Client,
    private readonly config: DeskApiConfig,
    private readonly deps: { log: Logger; metrics: Metrics },
    private readonly signal?: AbortSignal,
  ) {}

  /** Calls a tool; its JSON answer, or `desk_failed` with the tool's first line. */
  async call<T>(tool: string, args: Record<string, unknown>, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
    const started = performance.now();
    let outcome = 'error';
    try {
      const r = await this.client.callTool({ name: tool, arguments: args }, undefined, {
        timeout: timeoutMs,
        signal: this.signal,
      });
      const content = (r.content ?? []) as { type: string; text?: string }[];
      const text = content.find((c) => c.type === 'text')?.text ?? '';
      if (r.isError)
        throw new AppError(
          'desk_failed',
          `the 3D-Editor's ${tool} failed: ${text.split('\n')[0]!.slice(0, 600)}`,
        );
      outcome = 'ok';
      try {
        return JSON.parse(text) as T;
      } catch {
        return text as T;
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (this.signal?.aborted) throw err;
      throw new AppError(
        'desk_failed',
        `the 3D-Editor's ${tool} failed: ${(err as Error).message.slice(0, 600)}`,
        [],
        true,
      );
    } finally {
      this.deps.metrics.deskApiCalls.inc({ tool, outcome });
      this.deps.metrics.deskApiCallSeconds.observe({ tool }, (performance.now() - started) / 1000);
    }
  }

  /** The id of the project of that name, or null. */
  async findProject(name: string): Promise<string | null> {
    const out = await this.call<{ projects?: { id: string; name: string }[] }>('list_projects', {});
    const lower = name.toLowerCase();
    return out.projects?.find((p) => p.name.toLowerCase() === lower)?.id ?? null;
  }

  /** Deletes the project of that name when it is there. */
  async deleteProject(name: string): Promise<boolean> {
    const id = await this.findProject(name);
    if (!id) return false;
    await this.call('delete_project', { project: id, confirm: true });
    return true;
  }

  /** A new empty project of that name. */
  async createProject(name: string): Promise<{ id: string; name: string }> {
    return this.call('create_project', { name, empty: true });
  }

  /** Stages the brief in the project (with rideo's blocking, when given). */
  stageBrief(project: string, brief: DeskBrief, blocking?: DeskBriefBlocking): Promise<StagedBrief> {
    return this.call('desk_stage_brief', { project, brief, ...(blocking ? { blocking } : {}) });
  }

  /** Runs one operator; its `result`. */
  async operator<T>(project: string, operator: string, params: Record<string, unknown> = {}): Promise<T> {
    const out = await this.call<{ result?: T }>('run_operator', { project, operator, params });
    return out.result as T;
  }

  /** The staging as SceneBlocking v1 (set, landmarks, actors, props). */
  async stagedBlocking(project: string): Promise<StagedBlocking> {
    const r = await this.operator<{ blocking: StagedBlocking }>(project, 'desk.export_rideo_blocking');
    return r.blocking;
  }

  async shotResults(project: string): Promise<DeskShotResult[]> {
    const out = await this.call<{ shots: DeskShotResult[] }>('desk_shot_results', { project });
    return out.shots ?? [];
  }

  /** The project as a desk state's bytes (the format the embedded desk opens). */
  async exportState(project: string): Promise<{ format: string; version: number; bytes: Buffer }> {
    const out = await this.call<{ state: DeskStatePayload }>('desk_state_export', { project });
    return {
      format: out.state.format,
      version: out.state.version,
      bytes: Buffer.from(out.state.data, 'base64'),
    };
  }

  /** Makes the project of that name hold exactly this desk state (replacing one staged from the same scene). */
  importState(project: string, state: { format: string; version: number; bytes: Buffer }) {
    return this.call<{
      project: { id: string; name: string };
      scene_id: string;
      lineage: string;
      shots: number;
    }>('desk_state_import', {
      project,
      state: { format: state.format, version: state.version, data: state.bytes.toString('base64') },
    });
  }

  /**
   * Renders every shot's clay reference clip and poster (`export_video {preset: 'reference'}`) and waits for it;
   * `onProgress` gets the frames done of the frames to render.
   */
  async render(
    project: string,
    opts: { width: number; height: number; quality?: 'draft' | 'standard'; look?: 'colour' | 'clay' },
    onProgress?: (done: number, total: number) => void,
  ): Promise<ExportedFile[]> {
    const job = await this.call<{ export: string }>('export_video', {
      project,
      preset: 'reference',
      width: opts.width,
      height: opts.height,
      quality: opts.quality ?? 'draft',
      look: opts.look ?? 'clay',
      passes: ['beauty'],
      outputs: { clips: true, posters: true, contact_sheet: false, sequence: false },
    });
    const until = Date.now() + RENDER_TIMEOUT_MS;
    for (;;) {
      const s = await this.call<{
        status: string;
        error?: unknown;
        progress?: { frames_done: number; frames_total: number };
        files?: ExportedFile[];
      }>('export_status', { export: job.export, wait_s: EXPORT_WAIT_S });
      if (s.progress) onProgress?.(s.progress.frames_done, s.progress.frames_total);
      if (s.status === 'done') return s.files ?? [];
      if (s.status === 'failed' || s.status === 'cancelled')
        throw new AppError(
          'desk_failed',
          `the 3D-Editor's export ${s.status}: ${JSON.stringify(s.error ?? null).slice(0, 400)}`,
          [],
          s.status === 'failed',
        );
      if (Date.now() > until) {
        await this.call('cancel_export', { export: job.export }).catch(() => undefined);
        throw new AppError(
          'desk_failed',
          `the 3D-Editor's export took over ${RENDER_TIMEOUT_MS / 60_000} minutes`,
        );
      }
    }
  }

  /** Downloads a file of an export (its link's path on the configured server, with the token). */
  async download(url: string): Promise<Buffer> {
    const base = new URL(`${this.config.url}/`);
    const link = new URL(url, base);
    const target = new URL(`${link.pathname}${link.search}`, base.origin);
    const started = performance.now();
    let outcome = 'error';
    try {
      const res = await fetch(target, {
        headers: this.config.token ? { authorization: `Bearer ${this.config.token}` } : {},
        signal: this.signal,
      });
      if (!res.ok)
        throw new AppError(
          'desk_failed',
          `the 3D-Editor answered ${res.status} for ${link.pathname}`,
          [],
          res.status >= 500,
        );
      const size = Number(res.headers.get('content-length') ?? 0);
      if (size > MAX_FILE_BYTES)
        throw new AppError('desk_failed', `a previz file is ${size} bytes, over the limit`);
      const bytes = Buffer.from(await res.arrayBuffer());
      outcome = 'ok';
      return bytes;
    } catch (err) {
      if (err instanceof AppError || this.signal?.aborted) throw err;
      throw new AppError(
        'desk_failed',
        `downloading ${link.pathname} failed: ${(err as Error).message}`,
        [],
        true,
      );
    } finally {
      this.deps.metrics.deskApiCalls.inc({ tool: 'download', outcome });
      this.deps.metrics.deskApiCallSeconds.observe(
        { tool: 'download' },
        (performance.now() - started) / 1000,
      );
    }
  }
}
