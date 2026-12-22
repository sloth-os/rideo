import type {
  Analysis,
  Annotation,
  AudioRole,
  AuditEvent,
  AuthMe,
  BranchInfo,
  BrandKit,
  BrandSlot,
  Character,
  Clip,
  ClipDeskState,
  CommentTarget,
  CommentThread,
  CommitSummary,
  ConsentInput,
  CreditEntry,
  DeliveryInput,
  DeskState,
  Diff,
  EditKind,
  EditorJobKind,
  Element,
  ElementKind,
  ElementReferenceView,
  Export,
  ExportQuality,
  Feedback,
  FreesoundKind,
  FreesoundLicenseId,
  FreesoundPage,
  FreesoundPlaceInput,
  FreesoundSound,
  Inbox,
  Insights,
  Job,
  LoudnessTarget,
  Notification,
  NumberParam,
  ParamSpec,
  Probe,
  Project,
  ProjectBrand,
  ProjectDocs,
  ProjectRole,
  ProjectSummary,
  PublicLinkInfo,
  PublicLinkTarget,
  PublicUser,
  Recipe,
  RenderEngineChoice,
  Resource,
  ResourceRole,
  Review,
  ReviewItem,
  ReviewStage,
  ReviewTarget,
  Screenplay,
  SearchKind,
  SearchResponse,
  SearchStatus,
  SettingsTestResult,
  SettingsTestTarget,
  SettingsView,
  ShotRecutInput,
  SOURCE_INFO,
  SoundDesign,
  SoundtrackSummary,
  SourceKind,
  StageReview,
  TagInfo,
  Theme,
  Timeline,
  TimelineOp,
  TokenInfo,
  WorkflowEvaluation,
} from '@rideo/shared';

import { workspaceEnabled, workspaceId } from '../workspace/id';
import { apiUrl, getRuntime } from './runtime';

/** What the synthesis catalog lists (docs/design/sound-design.md#surfaces). */
export interface SoundCatalog {
  sources: ({ kind: SourceKind; params: ParamSpec[] } & (typeof SOURCE_INFO)[SourceKind])[];
  layerParams: NumberParam[];
  masterParams: NumberParam[];
  presets: {
    id: string;
    label: string;
    approach: string;
    intent: string;
    durationSec: number;
    layers: string[];
  }[];
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  errors?: unknown[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly problem: ProblemDetails,
    /** The answer's headers, when it had some (a desk state's `412` names the stored state's `ETag`). */
    readonly headers: Headers | null = null,
  ) {
    super(problem.detail || problem.title || `HTTP ${status}`);
    this.name = 'ApiError';
  }
  get code(): string {
    return this.problem.code;
  }
}

export interface ProjectState {
  seq: number;
  head: { branch: string; commit: string | null };
  docs: ProjectDocs;
  jobs: Job[];
  workflow: WorkflowEvaluation;
  syncIssues: { path: string; error: string }[];
}

/** A project's members as people (docs/design/accounts.md#surfaces). */
export interface ProjectAccessView {
  visibility: 'private' | 'studio';
  members: { userId: string; role: ProjectRole; name: string; email: string }[];
  invites: { email: string; role: ProjectRole; invitedBy: string; at: string }[];
  /** No access settings yet: open to everyone. */
  open: boolean;
  role: ProjectRole | null;
}

export interface PublicConfig {
  version: string;
  brand: { name: string; owner: string; url: string };
  user: { id: string; name: string };
  /** The base path the studio is served under (docs/design/subpath.md). */
  basePath?: string;
  /** The studio theme (docs/design/embedding.md#themes). */
  theme?: Theme | null;
  features: {
    mcp: boolean;
    /** mm-gateway is configured: AI features are on (docs/design/settings.md#without-mm-gateway). */
    gateway?: boolean;
    ai?: boolean;
    /** Where projects are stored (docs/design/browser-storage.md). */
    storage?: 'browser' | 'webdav' | 'embedded';
    embeddedDav: boolean;
    davUrl: string | null;
    webdavRoot: string;
    judge: string;
    stt: boolean;
    auth: boolean;
    /** Dialogue voices (docs/design/dialogue.md#surfaces): the model set, whether voices can be designed and cloned. */
    tts: { model: string; design: boolean; clone: boolean } | null;
    /** The speaker check, on the audio-visual model. */
    voiceJudge: boolean;
    /** The audio-visual model (docs/design/continuity.md#quality-checks-in-the-gate), null when none is set. */
    omni?: string | null;
    /** Generated sound effects (docs/design/post-audio.md). */
    sfx?: { provider: string } | null;
    /** Voice isolation (docs/design/audio-editing.md#voice-isolation). */
    isolation?: { provider: string } | null;
    /** Freesound's recorded sounds (docs/design/freesound.md#in-the-studio). */
    freesound?: { provider: 'freesound' } | null;
    /** NLE hand-off: the WebDAV root as clients reach it (docs/design/interchange.md). */
    interchange?: { mediaBase: string };
    /** Telemetry from the studio (docs/design/observability.md#telemetry-from-the-studio). */
    telemetry?: boolean;
    /** The 3D-Editor's desk page (docs/design/director-desk.md#the-setting); null or absent: no desk. */
    desk?: { url: string } | null;
    /** The previz is staged on a 3D-Editor server (docs/design/previz.md#configuration). */
    previz?: boolean;
  };
  llm: { provider: string; model: string; vision: string } | null;
  models: Record<'image' | 'video' | 'music', { id: string; limits?: Record<string, unknown> | null }[]>;
}

const TOKEN_KEY = 'rideo.token';

export function getToken(): string | null {
  // A host page embedding the studio may pass its own token (docs/design/embedding.md#options).
  const given = getRuntime().token;
  if (given !== undefined) return typeof given === 'function' ? given() : given;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Query of URLs elements load (they send no headers): the token, and the workspace in browser storage. */
function access(q = new URLSearchParams()): string {
  const token = getToken();
  if (token) q.set('token', token);
  if (workspaceEnabled()) q.set('ws', workspaceId());
  const qs = q.toString();
  return qs ? `?${qs}` : '';
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable (private mode): token lives for this page only
  }
}

/** Called on every 5xx answer (telemetry, docs/design/observability.md#telemetry-from-the-studio). */
let onServerError: (() => void) | null = null;
export function setServerErrorHandler(fn: (() => void) | null): void {
  onServerError = fn;
}

/** Called when the server says the caller is not signed in (docs/design/accounts.md). */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

/**
 * The bytes of one upload request: a body of bytes is copied whole into the DevTools protocol's request event, and one
 * over a few hundred MB kills an automation driver (docs/design/editor.md#memory).
 */
export const UPLOAD_SLICE_BYTES = 8 * 1024 * 1024;

/** A staged editor output, or how much of it has arrived. */
interface StagedFile {
  name: string;
  size: number;
  complete?: boolean;
}

/** A request with the token and the workspace; the answer as it comes. */
async function send(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<Response> {
  const token = getToken();
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const isBlob = (typeof Blob !== 'undefined' && body instanceof Blob) || body instanceof Uint8Array;
  return fetch(apiUrl(path), {
    method,
    headers: {
      ...(body !== undefined && !isForm
        ? { 'content-type': isBlob ? 'application/octet-stream' : 'application/json' }
        : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      // Browser storage (docs/design/browser-storage.md#routing-on-the-server): which browser asks
      'x-rideo-workspace': workspaceId(),
      ...headers,
    },
    body:
      body === undefined
        ? undefined
        : isForm || isBlob
          ? (body as FormData | Blob | Uint8Array<ArrayBuffer>)
          : JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
}

/** The problem of a failed answer, after the 401 and 5xx hooks. */
function problemOf(res: Response, json: unknown): ApiError {
  const problem = (json ?? {}) as Partial<ProblemDetails>;
  return new ApiError(
    res.status,
    {
      type: problem.type ?? 'about:blank',
      title: problem.title ?? res.statusText,
      status: res.status,
      detail: problem.detail ?? res.statusText,
      code: problem.code ?? 'internal_error',
      errors: problem.errors,
    },
    res.headers ?? null,
  );
}

/** The sha256 an `ETag` names, without a weak prefix and the quotes; null for none. */
export function etagValue(etag: string | null | undefined): string | null {
  const value = (etag ?? '').trim().replace(/^W\//, '').replace(/"/g, '');
  return value || null;
}

/**
 * Reads an answer's body to its end and drops it, an empty one too (a `204`'s). Chromium reports a fetch whose body is
 * never read as cancelled (`net::ERR_ABORTED`, a failed request in DevTools and to anything on the DevTools protocol),
 * though the server answered, and cancelling the body instead does the same. A body that does not arrive changes
 * nothing: the status is the answer.
 */
export async function drain(res: Response): Promise<void> {
  try {
    await res.arrayBuffer();
  } catch {
    // the status is the answer
  }
}

function observe(res: Response, path: string): void {
  if (res.status === 401 && !path.startsWith('/auth/')) onUnauthorized?.();
  if (res.status >= 500 && path !== '/telemetry') onServerError?.();
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<T> {
  const res = await send(method, path, body, headers, signal);
  if (res.status === 204) {
    await drain(res);
    return undefined as T;
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { detail: text };
  }
  observe(res, path);
  if (!res.ok) throw problemOf(res, json);
  return json as T;
}

/**
 * The desk's stored state of a clip (docs/design/director-desk.md#the-routes): its bytes, format, version and sha256
 * (the ETag); null when none is stored (`204`, its empty body read to the end). Any other answer that is not the state,
 * a `404` for a clip or project that is not there included, is the failure it says.
 */
async function deskState(
  id: string,
  clipId: string,
): Promise<{ format: string; version: number; sha256: string; data: ArrayBuffer } | null> {
  const path = `/projects/${id}/clips/${clipId}/desk-state`;
  const res = await send('GET', path);
  observe(res, path);
  if (res.status === 204) {
    await drain(res);
    return null;
  }
  if (!res.ok) {
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { detail: text };
    }
    throw problemOf(res, json);
  }
  return {
    format: res.headers.get('x-desk-state-format') ?? '',
    version: Number(res.headers.get('x-desk-state-version') ?? 0),
    sha256: etagValue(res.headers.get('etag')) ?? '',
    data: await res.arrayBuffer(),
  };
}

/**
 * The state a desk state write replaces (docs/design/director-desk.md#when-rideo-stores-it): `If-Match` with its
 * sha256 (`*` for whatever is stored), or `If-None-Match: *` when none is stored; `replace` when the person chose to
 * replace it (`X-Desk-State-Replace: 1`: a commit of its own, so the project's history keeps the state it replaces).
 */
export type DeskStatePrecondition = ({ ifMatch: string } | { ifNoneMatch: '*' }) & { replace?: true };

/**
 * Stores a clip's desk state (`PUT …/desk-state`) over the state the precondition names. A `412`
 * `desk_state_conflict` (another session stored or restored another state, or cleared it) is an ApiError whose headers
 * carry the stored state's `ETag`. `signal` aborts the upload (closing the desk waits for it at most 10 seconds).
 * `units` is the `X-Desk-State-Units` value (docs/design/director-desk.md#what-a-stored-state-uses); none: not known.
 */
function saveDeskState(
  id: string,
  clipId: string,
  state: DeskState,
  precondition: DeskStatePrecondition,
  signal?: AbortSignal,
  units?: string,
): Promise<{ deskState: ClipDeskState }> {
  const named: Record<string, string> = {
    ...('ifMatch' in precondition
      ? { 'if-match': precondition.ifMatch === '*' ? '*' : `"${precondition.ifMatch}"` }
      : { 'if-none-match': '*' }),
    ...(precondition.replace ? { 'x-desk-state-replace': '1' } : {}),
    ...(units !== undefined ? { 'x-desk-state-units': units } : {}),
  };
  return request<{ deskState: ClipDeskState }>(
    'PUT',
    `/projects/${id}/clips/${clipId}/desk-state`,
    new Uint8Array(state.data),
    { 'x-desk-state-format': state.format, 'x-desk-state-version': String(state.version), ...named },
    signal,
  );
}

/** A download of the shot list (the token rides in the query like media URLs). */
export function shotListUrl(projectId: string, format: 'csv' | 'pdf'): string {
  return apiUrl(`/projects/${projectId}/shotlist.${format}${access()}`);
}

/** A Freesound sound's preview, streamed through the studio (docs/design/freesound.md#in-the-studio). */
export function freesoundPreviewUrl(soundId: number): string {
  return apiUrl(`/freesound/sounds/${soundId}/preview${access()}`);
}

/** A search's answer: a page of sounds, the filter sent and the licences asked for. */
export type FreesoundSearchResult = FreesoundPage & { filter: string; licenses: FreesoundLicenseId[] };

export function mediaUrl(projectId: string, path: string): string {
  return apiUrl(`/projects/${projectId}/media/${path}${access()}`);
}

/** A brand kit's file (the Brand kits page); the token rides in the query like media URLs. */
export function brandFileUrl(kitId: string, file: string): string {
  return apiUrl(`/brand-kits/${kitId}/files/${file}${access()}`);
}

/** The cut as an NLE file (docs/design/interchange.md#surfaces); the token rides in the query like media URLs. */
export function interchangeUrl(
  projectId: string,
  format: 'otio' | 'fcpxml' | 'xml' | 'edl',
  opts: { mediaBase?: string; source?: 'timeline' | 'animatic' } = {},
): string {
  const q = new URLSearchParams();
  if (opts.mediaBase?.trim()) q.set('mediaBase', opts.mediaBase.trim());
  if (opts.source && opts.source !== 'timeline') q.set('source', opts.source);
  return apiUrl(`/projects/${projectId}/interchange.${format}${access(q)}`);
}

/** The cut's subtitles, in a language when given (docs/design/localization.md#subtitle-files). */
export function subtitlesUrl(projectId: string, format: 'srt' | 'vtt', language?: string): string {
  const q = new URLSearchParams();
  if (language) q.set('language', language);
  return apiUrl(`/projects/${projectId}/subtitles.${format}${access(q)}`);
}

/** The project as a project file, built by the server (docs/design/browser-storage.md#project-files-export-and-import). */
export function projectExportUrl(projectId: string): string {
  return apiUrl(`/projects/${projectId}/export${access()}`);
}

const p = (id: string) => `/projects/${id}`;

/** Typed REST client (docs/api/rest.md). */
export const api = {
  config: () => request<PublicConfig>('GET', '/config'),
  // Studio settings (docs/design/settings.md#surfaces)
  settings: () => request<SettingsView>('GET', '/settings'),
  updateSettings: (values: Record<string, string | null>) =>
    request<SettingsView & { applied: boolean; changed: string[] }>('PUT', '/settings', { values }),
  testSettings: (target: SettingsTestTarget, values: Record<string, string | null> = {}) =>
    request<SettingsTestResult>('POST', '/settings/test', { target, values }),
  // Project files (docs/design/browser-storage.md#project-files-export-and-import)
  importProject: (file: Blob, mode: 'new' | 'replace' | 'copy' = 'new') =>
    request<{
      id: string;
      title: string;
      kind: 'story' | 'edit';
      mode: string;
      files: number;
      skipped: string[];
    }>('POST', `/projects/import?mode=${mode}`, file),
  /** Before importing by itself: whether the id is taken by a project the server knows in another browser. */
  projectIdTaken: (projectId: string) =>
    request<{ elsewhere: boolean }>('GET', `/workspace/projects/${projectId}`),
  projects: () => request<ProjectSummary[]>('GET', '/projects'),
  createProject: (body: {
    kind: 'story' | 'edit';
    title: string;
    brief?: { prompt?: string };
    settings?: Record<string, unknown>;
  }) => request<Project>('POST', '/projects', body),
  deleteProject: (id: string) => request<void>('DELETE', p(id)),
  state: (id: string) => request<ProjectState>('GET', `${p(id)}/state`),
  updateProject: (
    id: string,
    body: {
      title?: string;
      brief?: { prompt?: string; attachmentResourceIds?: string[] };
      settings?: Record<string, unknown>;
    },
  ) => request<Project>('PATCH', p(id), body),
  sync: (id: string, discardInvalid = false) =>
    request<{ changed: string[]; issues: unknown[]; imported: string[] }>('POST', `${p(id)}/sync`, {
      discardInvalid,
    }),
  approve: (id: string, gate: string) =>
    request<WorkflowEvaluation>('POST', `${p(id)}/workflow/approve`, { gate }),
  reopen: (id: string, stage: string) =>
    request<WorkflowEvaluation>('POST', `${p(id)}/workflow/reopen`, { stage }),
  /** Uploads a file with the browser's probe and poster (docs/design/editor.md#media-preparation-uploads). */
  upload: (
    id: string,
    file: File,
    opts: { role?: ResourceRole; probe?: Probe | null; poster?: Blob | null } = {},
  ) => {
    const form = new FormData();
    form.set(
      'meta',
      JSON.stringify({
        ...(opts.role ? { role: opts.role } : {}),
        ...(opts.probe ? { probe: opts.probe } : {}),
      }),
    );
    form.set('file', file, file.name);
    if (opts.poster) form.set('poster', opts.poster, 'poster.jpg');
    return request<Resource>('POST', `${p(id)}/uploads`, form);
  },
  doc: <T>(id: string, path: string, at?: string) =>
    request<T>('GET', `${p(id)}/docs/${path}${at ? `?at=${encodeURIComponent(at)}` : ''}`),
  generateScreenplay: (id: string, body: { prompt?: string; attachmentResourceIds?: string[] } = {}) =>
    request<Job>('POST', `${p(id)}/screenplay/generate`, body),
  patchScreenplay: (id: string, body: Record<string, unknown>, coalesce?: string) =>
    request<Screenplay>(
      'PATCH',
      `${p(id)}/screenplay`,
      body,
      coalesce ? { 'x-rideo-coalesce': coalesce } : {},
    ),
  extendScreenplay: (id: string, beats = 3) => request<Job>('POST', `${p(id)}/screenplay/extend`, { beats }),
  createCharacter: (id: string, body: { name: string; role?: string; summary?: string }) =>
    request<Character>('POST', `${p(id)}/characters`, body),
  updateCharacter: (id: string, cid: string, body: Record<string, unknown>, coalesce?: string) =>
    request<Character>(
      'PATCH',
      `${p(id)}/characters/${cid}`,
      body,
      coalesce ? { 'x-rideo-coalesce': coalesce } : {},
    ),
  deleteCharacter: (id: string, cid: string) => request<void>('DELETE', `${p(id)}/characters/${cid}`),
  generateRefs: (id: string, cid: string, views?: string[]) =>
    request<Job>('POST', `${p(id)}/characters/${cid}/references/generate`, views ? { views } : {}),
  /** `consent` states whether the image shows a real person (docs/design/provenance.md#consent-records). */
  uploadReference: (id: string, cid: string, file: File, view: string, consent: ConsentInput) => {
    const form = new FormData();
    form.set('view', view);
    form.set('consent', JSON.stringify(consent));
    form.set('file', file, file.name);
    return request<Character>('POST', `${p(id)}/characters/${cid}/references`, form);
  },
  approveReference: (id: string, cid: string, rid: string, approved: boolean) =>
    request<Character>('PATCH', `${p(id)}/characters/${cid}/references/${rid}`, { approved }),
  deleteReference: (id: string, cid: string, rid: string) =>
    request<Character>('DELETE', `${p(id)}/characters/${cid}/references/${rid}`),
  describeCharacter: (id: string, cid: string, resourceId: string, consent: ConsentInput) =>
    request<Job>('POST', `${p(id)}/characters/${cid}/describe`, { resourceId, consent }),
  lock: (id: string, cid: string) => request<Character>('POST', `${p(id)}/characters/${cid}/lock`),
  unlock: (id: string, cid: string) => request<Character>('POST', `${p(id)}/characters/${cid}/unlock`),
  // Voices (docs/design/dialogue.md#surfaces)
  designVoice: (id: string, cid: string) =>
    request<Job>('POST', `${p(id)}/characters/${cid}/voice/design`, {}),
  selectVoice: (id: string, cid: string, candidateId: string) =>
    request<Character>('POST', `${p(id)}/characters/${cid}/voice/select`, { candidateId }),
  /** `consent` states whether the recording is a real person (docs/design/provenance.md#consent-records). */
  cloneVoice: (id: string, cid: string, file: File, consent: ConsentInput) => {
    const form = new FormData();
    form.set('consent', JSON.stringify(consent));
    form.set('file', file, file.name);
    return request<Character>('POST', `${p(id)}/characters/${cid}/voice/clone`, form);
  },
  lockVoice: (id: string, cid: string) => request<Character>('POST', `${p(id)}/characters/${cid}/voice/lock`),
  unlockVoice: (id: string, cid: string) =>
    request<Character>('POST', `${p(id)}/characters/${cid}/voice/unlock`),
  // Elements: locations, props, styles (docs/design/elements.md)
  createElement: (id: string, body: { kind: ElementKind; name: string; description?: string }) =>
    request<Element>('POST', `${p(id)}/elements`, body),
  updateElement: (
    id: string,
    eid: string,
    body: { name?: string; description?: string; aliases?: string[] },
    coalesce?: string,
  ) =>
    request<Element>(
      'PATCH',
      `${p(id)}/elements/${eid}`,
      body,
      coalesce ? { 'x-rideo-coalesce': coalesce } : {},
    ),
  deleteElement: (id: string, eid: string) => request<void>('DELETE', `${p(id)}/elements/${eid}`),
  generateElementRefs: (id: string, eid: string, views?: ElementReferenceView[]) =>
    request<Job>('POST', `${p(id)}/elements/${eid}/references/generate`, views ? { views } : {}),
  uploadElementReference: (id: string, eid: string, file: File, view: ElementReferenceView) => {
    const form = new FormData();
    form.set('view', view);
    form.set('file', file, file.name);
    return request<Element>('POST', `${p(id)}/elements/${eid}/references`, form);
  },
  approveElementReference: (id: string, eid: string, rid: string, approved: boolean) =>
    request<Element>('PATCH', `${p(id)}/elements/${eid}/references/${rid}`, { approved }),
  deleteElementReference: (id: string, eid: string, rid: string) =>
    request<Element>('DELETE', `${p(id)}/elements/${eid}/references/${rid}`),
  lockElement: (id: string, eid: string) => request<Element>('POST', `${p(id)}/elements/${eid}/lock`),
  unlockElement: (id: string, eid: string) => request<Element>('POST', `${p(id)}/elements/${eid}/unlock`),
  generateMusic: (id: string, body: { prompt: string; durationSec?: number; instrumental?: boolean }) =>
    request<Job>('POST', `${p(id)}/music`, body),
  planClip: (id: string, sceneId: string, generate = false) =>
    request<Job>('POST', `${p(id)}/clips/plan`, { sceneId, generate }),
  generateClip: (id: string, clipId: string) => request<Job>('POST', `${p(id)}/clips/${clipId}/generate`),
  /** The scene's takes watched before the edit (docs/design/ai-review.md#scenes-before-the-edit). */
  reviewClip: (id: string, clipId: string, body: { fix?: boolean } = {}) =>
    request<Job>('POST', `${p(id)}/clips/${clipId}/review`, body),
  updateShot: (id: string, clipId: string, shotId: string, body: Record<string, unknown>) =>
    request<Clip>('PATCH', `${p(id)}/clips/${clipId}/shots/${shotId}`, body),
  // The 3D-Editor's director's desk (docs/design/director-desk.md#the-routes)
  deskState,
  saveDeskState,
  /** The clip names no desk state any more (the desk panel's Start over). */
  clearDeskState: (id: string, clipId: string) =>
    request<void>('DELETE', `${p(id)}/clips/${clipId}/desk-state`),
  /** A shot cut again from its master take, without a generation (docs/design/coverage.md#cutting-a-shot-again). */
  recutShot: (id: string, clipId: string, shotId: string, body: ShotRecutInput) =>
    request<Job>('POST', `${p(id)}/clips/${clipId}/shots/${shotId}/recut`, body),
  // Take edits and extensions (docs/design/take-editing.md)
  editTake: (
    id: string,
    clipId: string,
    shotId: string,
    takeId: string,
    body: { kind: EditKind; instruction: string },
  ) => request<Job>('POST', `${p(id)}/clips/${clipId}/shots/${shotId}/takes/${takeId}/edit`, body),
  extendTake: (
    id: string,
    clipId: string,
    shotId: string,
    takeId: string,
    body: { seconds: number; prompt?: string },
  ) => request<Job>('POST', `${p(id)}/clips/${clipId}/shots/${shotId}/takes/${takeId}/extend`, body),
  extendItem: (
    id: string,
    itemId: string,
    body: { edge: 'start' | 'end'; seconds: number; prompt?: string },
  ) => request<Job>('POST', `${p(id)}/timeline/items/${itemId}/extend`, body),
  /** N takes with offset seeds (docs/design/directing.md#variations-and-comparison). */
  variations: (id: string, clipId: string, shotId: string, count: number) =>
    request<Job[]>('POST', `${p(id)}/clips/${clipId}/shots/${shotId}/variations`, { count }),
  regenerateShot: (id: string, clipId: string, shotId: string) =>
    request<Job>('POST', `${p(id)}/clips/${clipId}/shots/${shotId}/regenerate`),
  selectTake: (id: string, clipId: string, shotId: string, takeId: string, opts: { inCut?: boolean } = {}) =>
    request<Clip>('POST', `${p(id)}/clips/${clipId}/shots/${shotId}/takes/${takeId}/select`, opts),
  overrideTake: (id: string, clipId: string, shotId: string, takeId: string, reason: string) =>
    request<Clip>('POST', `${p(id)}/clips/${clipId}/shots/${shotId}/takes/${takeId}/override`, { reason }),
  approveClip: (id: string, clipId: string) => request<Clip>('POST', `${p(id)}/clips/${clipId}/approve`),
  unapproveClip: (id: string, clipId: string) => request<Clip>('POST', `${p(id)}/clips/${clipId}/unapprove`),
  startBatch: (id: string) => request<Job>('POST', `${p(id)}/batch`, {}),
  pauseBatch: (id: string) => request<{ cancelled: string | null }>('DELETE', `${p(id)}/batch`),
  timeline: (id: string) => request<Timeline>('GET', `${p(id)}/timeline`),
  applyOps: (id: string, ops: TimelineOp[], coalesce?: string) =>
    request<{ timeline: Timeline; commit: CommitSummary | null }>(
      'POST',
      `${p(id)}/timeline/ops`,
      { ops },
      coalesce ? { 'x-rideo-coalesce': coalesce } : {},
    ),
  /** Waiting edits in one request: each batch its own commit, written together (docs/design/editor.md#operations). */
  applyOpBatches: (id: string, batches: TimelineOp[][]) =>
    request<{
      timeline: Timeline;
      results: ({ commit: CommitSummary | null } | { error: { code: string; message: string } })[];
    }>('POST', `${p(id)}/timeline/ops`, { batches }),
  assemble: (id: string, body: { captions?: boolean; musicResourceId?: string }) =>
    request<{ timeline: Timeline }>('POST', `${p(id)}/timeline/assemble`, body),
  /** Accounts (docs/design/accounts.md#surfaces). */
  me: () => request<AuthMe>('GET', '/auth/me'),
  logout: () => request<{ ok: true }>('POST', '/auth/logout', {}),
  projectAccess: (id: string) => request<ProjectAccessView>('GET', `${p(id)}/access`),
  setProjectAccess: (
    id: string,
    body: { visibility?: 'private' | 'studio'; members?: { email: string; role: ProjectRole }[] },
  ) => request<ProjectAccessView>('PUT', `${p(id)}/access`, body),
  tokens: () => request<TokenInfo[]>('GET', '/tokens'),
  createToken: (body: { name: string; role: ProjectRole; projectIds?: string[]; expiresInDays?: number }) =>
    request<{ token: TokenInfo; secret: string }>('POST', '/tokens', body),
  revokeToken: (id: string) => request<TokenInfo>('DELETE', `/tokens/${id}`),
  users: () => request<PublicUser[]>('GET', '/users'),
  updateUser: (id: string, body: { studioRole?: 'admin' | 'member'; disabled?: boolean }) =>
    request<PublicUser>('PATCH', `/users/${id}`, body),
  audit: (q: { projectId?: string; type?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams(
      Object.entries(q).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])),
    );
    return request<AuditEvent[]>('GET', `/audit${qs.size ? `?${qs}` : ''}`);
  },
  /** Post audio (docs/design/post-audio.md#surfaces): a cue per scene, effects from the action lines. */
  scoreCut: (id: string, body: { direction?: string }) =>
    request<Job>('POST', `${p(id)}/timeline/score`, body),
  generateEffects: (id: string) => request<Job>('POST', `${p(id)}/timeline/effects`, {}),
  /** Sound design (docs/design/sound-design.md#surfaces). */
  soundCatalog: () => request<SoundCatalog>('GET', '/sounds/catalog'),
  listSounds: (id: string) => request<SoundDesign[]>('GET', `${p(id)}/sounds`),
  createSound: (id: string, body: { id?: string; name?: string; preset?: string; design?: unknown }) =>
    request<SoundDesign>('POST', `${p(id)}/sounds`, body),
  updateSound: (id: string, soundId: string, design: unknown) =>
    request<SoundDesign>('PUT', `${p(id)}/sounds/${soundId}`, { design }),
  deleteSound: (id: string, soundId: string) => request<void>('DELETE', `${p(id)}/sounds/${soundId}`),
  /** The tab's bounce (a WAV and the design's hash), or none: rendered on the server. */
  bounceSound: (id: string, soundId: string, upload?: { wav: Blob; designHash: string }) => {
    if (!upload)
      return request<{ sound: SoundDesign; resource: Resource }>(
        'POST',
        `${p(id)}/sounds/${soundId}/bounce`,
        {},
      );
    const form = new FormData();
    form.set('designHash', upload.designHash);
    form.set('file', upload.wav, 'bounce.wav');
    return request<{ sound: SoundDesign; resource: Resource }>(
      'POST',
      `${p(id)}/sounds/${soundId}/bounce`,
      form,
    );
  },
  placeSound: (id: string, soundId: string, body: { at: number; trackId?: string }) =>
    request<{ sound: SoundDesign; itemId: string }>('POST', `${p(id)}/sounds/${soundId}/place`, body),
  reviewSound: (id: string, soundId: string, body: { itemId?: string } = {}) =>
    request<Job>('POST', `${p(id)}/sounds/${soundId}/review`, body),
  refineSound: (
    id: string,
    soundId: string,
    body: { itemId?: string; rounds?: number; target?: number } = {},
  ) => request<Job>('POST', `${p(id)}/sounds/${soundId}/refine`, body),
  applySoundEdits: (id: string, soundId: string, body: { reviewId: string; editIds?: string[] }) =>
    request<SoundDesign>('POST', `${p(id)}/sounds/${soundId}/edits`, body),
  /** Freesound (docs/design/freesound.md#surfaces): searches, sounds, imports, places, credits, the soundtrack. */
  freesoundSearch: (params: Record<string, string>, signal?: AbortSignal) =>
    request<FreesoundSearchResult>(
      'GET',
      `/freesound/search?${new URLSearchParams(params)}`,
      undefined,
      {},
      signal,
    ),
  freesoundSound: (soundId: number) => request<FreesoundSound>('GET', `/freesound/sounds/${soundId}`),
  freesoundSimilar: (soundId: number, page = 1, pageSize = 12) =>
    request<FreesoundPage>('GET', `/freesound/sounds/${soundId}/similar?page=${page}&pageSize=${pageSize}`),
  freesoundPack: (packId: number, page = 1, pageSize = 12) =>
    request<FreesoundPage>('GET', `/freesound/packs/${packId}/sounds?page=${page}&pageSize=${pageSize}`),
  freesoundImport: (id: string, body: { soundId: number; kind?: FreesoundKind }) =>
    request<{ sound: FreesoundSound; resource: Resource; created: boolean }>(
      'POST',
      `${p(id)}/freesound/import`,
      body,
    ),
  freesoundPlace: (id: string, body: FreesoundPlaceInput) =>
    request<{
      sound: FreesoundSound;
      resource: Resource;
      created: boolean;
      trackId: string;
      itemIds: string[];
    }>('POST', `${p(id)}/freesound/place`, body),
  credits: (id: string) => request<{ credits: CreditEntry[]; text: string }>('GET', `${p(id)}/credits`),
  soundtrack: (id: string) => request<SoundtrackSummary>('GET', `${p(id)}/soundtrack`),
  /** Audio editing (docs/design/audio-editing.md#surfaces): loudness matching and voice isolation. */
  matchLoudness: (id: string, body: { itemIds?: string[]; role?: AudioRole; targetLufs?: number }) =>
    request<Job>('POST', `${p(id)}/timeline/audio/match`, body),
  isolateVoice: (id: string, itemId: string) =>
    request<Job>('POST', `${p(id)}/timeline/items/${itemId}/isolate`, {}),
  /** Localization (docs/design/localization.md#surfaces). */
  localize: (id: string, body: { language: string; dub?: boolean; lipSync?: boolean }) =>
    request<Job>('POST', `${p(id)}/localizations`, body),
  updateTranslation: (id: string, language: string, body: { shotId: string; index: number; text: string }) =>
    request<unknown>('PATCH', `${p(id)}/localizations/${language}/lines`, body),
  removeLocalization: (id: string, language: string) =>
    request<void>('DELETE', `${p(id)}/localizations/${language}`),
  analyze: (id: string, resourceId: string) =>
    request<{ analysis: Analysis; job: Job }>('POST', `${p(id)}/analyses`, { resourceId }),
  reviewSuggestions: (
    id: string,
    aid: string,
    decisions: { id: string; status: 'pending' | 'accepted' | 'rejected' }[],
  ) => request<Analysis>('PATCH', `${p(id)}/analyses/${aid}/suggestions`, { decisions }),
  autoEdit: (id: string, aid: string) =>
    request<{ timeline: Timeline }>('POST', `${p(id)}/analyses/${aid}/auto-edit`),
  /** Queues an export; an editor tab renders it and the server watermarks it. */
  createExport: (
    id: string,
    body: {
      quality: ExportQuality;
      engine: RenderEngineChoice;
      source?: 'timeline' | 'animatic';
      loudness?: LoudnessTarget;
      stems?: boolean;
      language?: string;
      dubbed?: boolean;
      captions?: 'burn' | 'sidecar';
      /** The brand bug (docs/design/brand-kits.md#a-projects-brand). */
      bug?: boolean;
    } & Omit<DeliveryInput, 'loudness' | 'captions' | 'stems'>,
  ) => request<{ export: Export; job: Job }>('POST', `${p(id)}/exports`, body),
  // AI review of the screenplay and the storyboard (docs/design/ai-review.md#surfaces)
  runAiReview: (id: string, stage: ReviewStage) =>
    request<{ job: Job }>('POST', `${p(id)}/ai-reviews/${stage}/run`),
  applyAiReview: (id: string, stage: ReviewStage, recommendationId: string) =>
    request<{ review: StageReview; job: Job | null }>(
      'POST',
      `${p(id)}/ai-reviews/${stage}/recommendations/${recommendationId}/apply`,
    ),
  dismissAiReview: (id: string, stage: ReviewStage, recommendationId: string) =>
    request<StageReview>('POST', `${p(id)}/ai-reviews/${stage}/recommendations/${recommendationId}/dismiss`),
  overrideAiReview: (id: string, stage: ReviewStage, note: string) =>
    request<StageReview>('POST', `${p(id)}/ai-reviews/${stage}/override`, { note }),
  // Feedback on exports (docs/design/feedback.md#surfaces)
  requestFeedback: (id: string, exportId: string) =>
    request<{ feedback: Feedback; job: Job }>('POST', `${p(id)}/exports/${exportId}/feedback`),
  applyRecommendation: (id: string, feedbackId: string, recommendationId: string) =>
    request<{ feedback: Feedback; job: Job | null }>(
      'POST',
      `${p(id)}/feedback/${feedbackId}/recommendations/${recommendationId}/apply`,
    ),
  dismissRecommendation: (id: string, feedbackId: string, recommendationId: string) =>
    request<Feedback>('POST', `${p(id)}/feedback/${feedbackId}/recommendations/${recommendationId}/dismiss`),
  // Insights (docs/design/observability.md#insights)
  insights: (id: string) => request<Insights>('GET', `${p(id)}/insights`),
  // Storyboard and animatic (docs/design/storyboard.md#surfaces)
  generateStoryboard: (id: string, sceneIds?: string[]) =>
    request<Job>('POST', `${p(id)}/storyboard/generate`, sceneIds?.length ? { sceneIds } : {}),
  /** The Director's desk stage (docs/design/previz.md#surfaces): every storyboarded scene's previz. */
  generatePreviz: (id: string) => request<Job>('POST', `${p(id)}/previz`),
  /** One scene's previz: from its plan (`brief`), or the desk state a person stored (`desk`). */
  stagePreviz: (id: string, clipId: string, input: { source?: 'brief' | 'desk'; notes?: string[] } = {}) =>
    request<Job>('POST', `${p(id)}/clips/${clipId}/previz`, input),
  storyboardClip: (id: string, clipId: string) =>
    request<Job>('POST', `${p(id)}/clips/${clipId}/storyboard`, {}),
  overrideBoardReview: (id: string, clipId: string, note: string) =>
    request<Clip>('POST', `${p(id)}/clips/${clipId}/board-review/override`, { note }),
  watchTakes: (id: string, takes?: { clipId: string; shotId: string; takeId: string }[]) =>
    request<Job>('POST', `${p(id)}/takes/watch`, takes ? { takes } : {}),
  generateBoard: (id: string, clipId: string, shotId: string) =>
    request<Job>('POST', `${p(id)}/clips/${clipId}/shots/${shotId}/board/generate`, {}),
  approveBoard: (id: string, clipId: string, shotId: string, approved: boolean) =>
    request<Clip>('POST', `${p(id)}/clips/${clipId}/shots/${shotId}/board/approve`, { approved }),
  approveAllBoards: (id: string) =>
    request<{ approved: number }>('POST', `${p(id)}/storyboard/approve-all`, {}),
  reorderShots: (id: string, clipId: string, shotIds: string[]) =>
    request<Clip>('POST', `${p(id)}/clips/${clipId}/shots/reorder`, { shotIds }),
  buildAnimatic: (id: string, body: { musicResourceId?: string; captions?: boolean }) =>
    request<{ animatic: Timeline }>('POST', `${p(id)}/storyboard/animatic`, body),
  /** Fountain, Final Draft (.fdx) or PDF (docs/design/storyboard.md#screenplay-import). */
  importScreenplay: (id: string, file: File, replace: boolean) => {
    const form = new FormData();
    form.set('replace', String(replace));
    form.set('file', file, file.name);
    return request<{
      title: string;
      scenes: number;
      characters: number;
      elements: number;
      durationSec: number;
    }>('POST', `${p(id)}/screenplay/import`, form);
  },
  history: (id: string, q: { path?: string; limit?: number; before?: string } = {}) => {
    const qs = new URLSearchParams(
      Object.entries(q)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, String(v)]),
    );
    return request<CommitSummary[]>('GET', `${p(id)}/history${qs.size ? `?${qs}` : ''}`);
  },
  diff: (id: string, from: string | null, to: string) =>
    request<Diff>('GET', `${p(id)}/history/diff?${from ? `from=${from}&` : ''}to=${to}`),
  restore: (id: string, commit: string, paths?: string[]) =>
    request<CommitSummary | null>('POST', `${p(id)}/history/restore`, { commit, paths }),
  branches: (id: string) => request<BranchInfo[]>('GET', `${p(id)}/branches`),
  createBranch: (id: string, name: string, from?: string) =>
    request<BranchInfo>('POST', `${p(id)}/branches`, { name, from }),
  switchBranch: (id: string, name: string) =>
    request<{ branch: string }>('POST', `${p(id)}/branches/${name}/switch`),
  tags: (id: string) => request<TagInfo[]>('GET', `${p(id)}/tags`),
  createTag: (id: string, name: string, commit?: string, message?: string) =>
    request<TagInfo>('POST', `${p(id)}/tags`, { name, commit, message }),
  cancelJob: (id: string, jobId: string) => request<Job>('POST', `${p(id)}/jobs/${jobId}/cancel`),
  // Editor jobs (docs/api/rest.md#editor-jobs)
  editorClaim: (sessionId: string, projectId: string, kinds?: EditorJobKind[]) =>
    request<{ job: Job | null }>('POST', '/editor/claim', {
      sessionId,
      projectId,
      ...(kinds ? { kinds } : {}),
    }),
  editorJob: (jobId: string) => request<Job>('GET', `/editor/jobs/${jobId}`),
  editorHeartbeatRequest: (jobId: string) => {
    const token = getToken();
    return {
      url: apiUrl(`/editor/jobs/${jobId}/heartbeat`),
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'x-rideo-workspace': workspaceId(),
      },
    };
  },
  editorHeartbeat: (jobId: string, sessionId: string, progress?: Job['progress']) =>
    request<{ cancelled: boolean; leaseExpiresAt: string | null }>(
      'POST',
      `/editor/jobs/${jobId}/heartbeat`,
      {
        sessionId,
        ...(progress ? { progress } : {}),
      },
    ),
  /**
   * Stages an output of the tab's job: a Blob whole, bytes in slices of `UPLOAD_SLICE_BYTES`
   * (docs/design/editor.md#memory).
   */
  editorUpload: async (jobId: string, sessionId: string, name: string, data: Blob | Uint8Array) => {
    const path = `/editor/jobs/${jobId}/files/${name}?sessionId=${encodeURIComponent(sessionId)}`;
    if (!(data instanceof Uint8Array)) return request<StagedFile>('PUT', path, data);
    let staged: StagedFile | null = null;
    for (let offset = 0; offset === 0 || offset < data.length; offset += UPLOAD_SLICE_BYTES)
      staged = await request<StagedFile>(
        'PUT',
        `${path}&offset=${offset}&total=${data.length}`,
        data.subarray(offset, offset + UPLOAD_SLICE_BYTES),
      );
    return staged!;
  },
  editorComplete: (jobId: string, sessionId: string, result: unknown) =>
    request<Job>('POST', `/editor/jobs/${jobId}/complete`, { sessionId, result }),
  editorFail: (jobId: string, sessionId: string, error: { code: string; message: string }) =>
    request<Job>('POST', `/editor/jobs/${jobId}/fail`, { sessionId, error }),
  detectMedia: (projectId: string, mediaPath: string) =>
    request<WatermarkDetection>('POST', '/watermark/detect', { projectId, mediaPath }),
  detectWatermark: (file: File) => {
    const form = new FormData();
    form.set('file', file, file.name);
    return request<WatermarkDetection>('POST', '/watermark/detect', form);
  },
  /** Remove the background of a video item: a matte job (docs/design/editor.md#segmentation-masks-remove-the-background). */
  removeBackground: (id: string, itemId: string, body: { subject?: string; invert?: boolean } = {}) =>
    request<Job>('POST', `${p(id)}/timeline/items/${itemId}/mask`, body),
  /** Replaces the cut with an OpenTimelineIO file (docs/design/interchange.md#import-opentimelineio). */
  importOtio: (id: string, file: File) => {
    const form = new FormData();
    form.set('file', file, file.name);
    return request<{
      clips: number;
      unresolved: { name: string; url: string | null }[];
      skipped: string[];
      commit: CommitSummary | null;
    }>('POST', `${p(id)}/interchange/import`, form);
  },
  /** Variations of every shot of a clip (docs/design/agents.md#many-things-at-once). */
  batchVariations: (id: string, clipId: string, body: { shotIds?: string[]; count?: number } = {}) =>
    request<Job[]>('POST', `${p(id)}/clips/${clipId}/variations`, body),
  /** Voices for every speaking character without one: a `voices.cast` job. */
  castVoices: (id: string, body: { characterIds?: string[]; pick?: boolean; lock?: boolean } = {}) =>
    request<Job>('POST', `${p(id)}/voices/cast`, body),
  // Brand kits (docs/design/brand-kits.md#surfaces)
  brandKits: () => request<BrandKit[]>('GET', '/brand-kits'),
  createBrandKit: (body: { name: string }) => request<BrandKit>('POST', '/brand-kits', body),
  updateBrandKit: (
    kitId: string,
    body: {
      name?: string;
      colors?: Partial<BrandKit['colors']>;
      bug?: Partial<BrandKit['bug']>;
      lowerThirds?: BrandKit['lowerThirds'];
    },
  ) => request<BrandKit>('PATCH', `/brand-kits/${kitId}`, body),
  deleteBrandKit: (kitId: string) => request<void>('DELETE', `/brand-kits/${kitId}`),
  uploadBrandFile: (kitId: string, slot: BrandSlot, file: File) => {
    const form = new FormData();
    form.set('file', file, file.name);
    return request<BrandKit>('PUT', `/brand-kits/${kitId}/files/${slot}`, form);
  },
  applyBrand: (id: string, kitId: string | null) =>
    request<{ brand: ProjectBrand | null }>('PUT', `${p(id)}/brand`, { kitId }),
  // The Inbox and notifications on this device (docs/design/pwa.md)
  /** `fresh` after an action; the header's badge may get a few seconds old Inbox. */
  inbox: (fresh = false) => request<Inbox>('GET', fresh ? '/inbox?fresh=1' : '/inbox'),
  pushKey: () => request<{ publicKey: string }>('GET', '/push/key'),
  pushSubscribe: (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    request<void>('POST', '/push/subscriptions', subscription),
  pushUnsubscribe: (endpoint: string) => request<void>('DELETE', '/push/subscriptions', { endpoint }),
  // Performance-driven animation (docs/design/performance.md#surfaces)
  performanceModel: (id: string) =>
    request<{ model: string | null; available: boolean }>('GET', `${p(id)}/performance`),
  // Semantic media search (docs/design/search.md#searching)
  search: (id: string, q: string, opts: { kinds?: SearchKind[]; limit?: number } = {}) => {
    const qs = new URLSearchParams({ q });
    if (opts.kinds?.length) qs.set('kinds', opts.kinds.join(','));
    if (opts.limit) qs.set('limit', String(opts.limit));
    return request<SearchResponse>('GET', `${p(id)}/search?${qs}`);
  },
  searchStatus: (id: string) => request<SearchStatus>('GET', `${p(id)}/search/status`),
  searchIndex: (id: string) => request<{ job: Job }>('POST', `${p(id)}/search/index`),
  // Recipes (docs/design/agents.md#recipes)
  recipes: () => request<Recipe[]>('GET', '/recipes'),
  deleteRecipe: (recipeId: string) => request<void>('DELETE', `/recipes/${encodeURIComponent(recipeId)}`),
  runRecipe: (id: string, recipeId: string, params: Record<string, unknown>) =>
    request<Job>('POST', `${p(id)}/recipes/${encodeURIComponent(recipeId)}/run`, { params }),
  // Review and approvals (docs/design/review.md#surfaces)
  createComment: (id: string, body: CommentInput) =>
    request<CommentThread>('POST', `${p(id)}/comments`, body),
  replyComment: (id: string, commentId: string, body: string) =>
    request<CommentThread>('POST', `${p(id)}/comments/${commentId}/replies`, { body }),
  setCommentStatus: (id: string, commentId: string, status: 'open' | 'resolved') =>
    request<CommentThread>('PATCH', `${p(id)}/comments/${commentId}`, { status }),
  createReview: (
    id: string,
    body: {
      title: string;
      target: ReviewTarget;
      gate?: string | null;
      required?: number;
      link?: { expiresInDays?: number } | null;
    },
  ) => request<{ review: Review; url: string | null }>('POST', `${p(id)}/reviews`, body),
  decideReview: (id: string, reviewId: string, decision: 'approve' | 'changes', note?: string) =>
    request<Review>('POST', `${p(id)}/reviews/${reviewId}/decisions`, { decision, note }),
  revokeReviewLink: (id: string, reviewId: string) =>
    request<Review>('DELETE', `${p(id)}/reviews/${reviewId}/link`),
  // Public links (docs/design/public-links.md#surfaces)
  links: (id: string) => request<PublicLinkInfo[]>('GET', `${p(id)}/links`),
  createLink: (id: string, body: { target: PublicLinkTarget; expiresInDays?: number }) =>
    request<{ link: PublicLinkInfo; url: string }>('POST', `${p(id)}/links`, body),
  revokeLink: (id: string, linkId: string) => request<PublicLinkInfo>('DELETE', `${p(id)}/links/${linkId}`),
  notifications: (limit = 50) =>
    request<{ notifications: Notification[]; unread: number }>('GET', `/notifications?limit=${limit}`),
  markNotificationsRead: (ids?: string[]) =>
    request<{ unread: number }>('POST', '/notifications/read', ids ? { ids } : {}),
  // Guests of a share link: the token is the access
  guestReview: (token: string) => request<GuestReview>('GET', `/review/${token}`),
  guestComment: (token: string, name: string, body: CommentInput) =>
    request<CommentThread>('POST', `/review/${token}/comments`, { ...body, name }),
  guestReply: (token: string, name: string, commentId: string, body: string) =>
    request<CommentThread>('POST', `/review/${token}/comments/${commentId}/replies`, { name, body }),
  guestDecide: (token: string, name: string, decision: 'approve' | 'changes', note?: string) =>
    request<GuestReview['review']>('POST', `/review/${token}/decisions`, { name, decision, note }),
};

export interface CommentInput {
  target: CommentTarget;
  at?: number | null;
  annotation?: Annotation | null;
  body: string;
}

/** What a share link shows (docs/design/review.md#reviews-and-share-links). */
export interface GuestReview {
  projectId: string;
  project: { title: string };
  review: Omit<Review, 'link'>;
  items: ReviewItem[];
  comments: CommentThread[];
}

export function guestMediaUrl(token: string, path: string): string {
  return apiUrl(`/review/${token}/media/${path}`);
}

export interface WatermarkDetection {
  found: boolean;
  id?: string;
  corrected?: number;
  confidence: number;
  meanMargin: number;
  framesAnalyzed: number;
  /** Public callers (no token) get the brand, asset kind and creation time only. */
  provenance?: {
    id?: string;
    brand: { name: string; owner: string; url: string };
    projectId?: string;
    asset: { kind: string; id?: string; clipId?: string; shotId?: string };
    createdAt: string;
  } | null;
  metadata: { comment?: string; copyright?: string; description?: string };
  /** C2PA Content Credentials read from the file (docs/design/provenance.md#verification). */
  contentCredentials?: ContentCredentials;
}

export interface ContentCredentials {
  present: boolean;
  state?: 'invalid' | 'valid' | 'trusted';
  issues?: string[];
  signer?: { commonName?: string; issuer?: string };
  signedByThisStudio?: boolean;
  claimGenerator?: string;
  title?: string;
  aiGenerated?: boolean;
  digitalSourceType?: string;
  actions?: string[];
  ingredients?: number;
  watermarkId?: string | null;
  bound?: boolean;
  disclosure?: { label: boolean; text?: string; reason?: string | null } | null;
}
