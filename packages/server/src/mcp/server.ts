import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import {
  type Actor,
  AnnotationSchema,
  APERTURE_PRESETS,
  AudioMatchInputSchema,
  BrandKitInputSchema,
  boardState,
  CAMERA_MOVES,
  CameraPatchSchema,
  CharacterInputSchema,
  CharacterUpdateInputSchema,
  CommentTargetSchema,
  ConsentInputSchema,
  CoverWindowSchema,
  CreateProjectInputSchema,
  clipBlockers,
  DeliveryAspectSchema,
  DeliveryFormatSchema,
  DeliveryPresetIdSchema,
  DeliveryResolutionSchema,
  EditKindSchema,
  ElementInputSchema,
  ElementReferenceViewSchema,
  EndFrameSchema,
  ExportQualitySchema,
  elementsInUse,
  FocusKindSchema,
  FREESOUND_KIND_SPECS,
  FreesoundKindSchema,
  FreesoundLicenseIdSchema,
  FreesoundPlaceInputSchema,
  FreesoundPlaceSearchSchema,
  FreesoundSearchInputSchema,
  FreesoundSortSchema,
  type FreesoundSound,
  isTerminalJob,
  LanguageCodeSchema,
  LENS_PRESETS,
  LibraryApplyInputSchema,
  LibraryDetachInputSchema,
  LibraryItemPatchSchema,
  LibraryListInputSchema,
  LibrarySaveInputSchema,
  LoudnessTargetSchema,
  licenseShort,
  MotionReferenceSchema,
  type Permission,
  ProjectSettingsPatchSchema,
  PublicLinkTargetSchema,
  previzEnabled,
  previzProgress,
  REVIEW_STAGES,
  RecipeInputSchema,
  ReferenceViewSchema,
  RenderEngineChoiceSchema,
  ResourceKindSchema,
  ResourceRoleSchema,
  ReviewTargetSchema,
  renderScreenplayMarkdown,
  SceneInputSchema,
  ScriptFormatSchema,
  SearchKindSchema,
  SearchQuerySchema,
  SettingsUpdateInputSchema,
  ShotRecutInputSchema,
  StartFrameSchema,
  slugify,
  sortedClips,
  storyboardProgress,
  TimelineOpSchema,
  timelineDuration,
  ViewSchema,
  voiceOf,
  voiceProblem,
  voiceStatus,
  WardrobeInputSchema,
} from '@rideo/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentPrincipal, type Principal } from '../auth/context';
import type { ProjectState } from '../domain/projects';
import { soundCatalog } from '../domain/sounds';
import type { Studio } from '../domain/studio';
import { AppError, invalid, toAppError } from '../errors';
import { VERSION } from '../http/app';
import type { AuthedRequest } from '../http/auth-routes';
import { IdParam } from '../http/routes';
import {
  castVoicesPrompt,
  directScenePrompt,
  dubPrompt,
  reviewNotesPrompt,
  soundTheFilmPrompt,
  variationsPrompt,
} from './prompts';
import type { ToolDef, ToolRegistry } from './registry';

const PROJECT = z.string().describe('Project id (prj_…)');

/**
 * A tool's `projectId` is checked as REST checks a route's (`IdParam`), before anyone is asked about the project or
 * anything reads it: a malformed one is `validation_error` for every caller (docs/design/mcp.md#transport-and-auth).
 * Tools that take no project leave it undefined.
 */
function checkProjectId(projectId: unknown): void {
  if (projectId === undefined || IdParam.safeParse({ id: projectId }).success) return;
  throw invalid('projectId is not a project id (prj_ and 10 to 32 lowercase letters or digits)', [
    { path: 'projectId', message: 'not a project id' },
  ]);
}

/** Compact, agent-friendly project snapshot (full documents via doc_get). */
export function summarizeState(state: ProjectState) {
  const d = state.docs;
  const characters = Object.values(d.characters);
  const mode = d.project.settings.dialogue.mode;
  return {
    project: {
      id: d.project.id,
      kind: d.project.kind,
      title: d.project.title,
      brief: d.project.brief,
      settings: d.project.settings,
    },
    head: state.head,
    workflow: {
      stage: state.workflow.stage,
      done: state.workflow.done,
      plannedDurationSec: state.workflow.plannedDurationSec,
      approvedDurationSec: state.workflow.approvedDurationSec,
      targetDurationSec: state.workflow.targetDurationSec,
      gates: state.workflow.stages
        .filter((s) => s.gate)
        .map((s) => ({
          stage: s.id,
          gate: s.gate!.id,
          status: s.status,
          approved: s.gate!.approved,
          unmet: s.gate!.requirements.filter((r) => !r.ok).map((r) => r.message),
        })),
    },
    screenplay: d.screenplay
      ? {
          title: d.screenplay.title,
          logline: d.screenplay.logline,
          outlineBeats: d.screenplay.outline.length,
          unwrittenBeats: d.screenplay.outline.filter((b) => !b.sceneId).length,
          scenes: d.screenplay.scenes.map((s) => ({
            id: s.id,
            index: s.index,
            heading: s.heading,
            estDurationSec: s.estDurationSec,
            characterIds: s.characterIds,
            locationId: s.locationId,
            elementIds: s.elementIds,
          })),
        }
      : null,
    characters: characters.map((c) => ({
      id: c.id,
      name: c.name,
      role: c.role,
      locked: c.lock.locked,
      lockVersion: c.lock.version,
      references: c.references.map((r) => ({
        id: r.id,
        view: r.view,
        approved: r.approved,
        source: r.source,
      })),
      voice: (() => {
        const v = voiceOf(c);
        return {
          status: voiceStatus(c),
          description: v.description,
          source: v.source,
          /** The speech model that made it (docs/design/dialogue.md#the-speech-model). */
          model: v.model,
          locked: v.lock.locked,
          lockVersion: v.lock.version,
          /** Why it cannot speak dialogue yet, when it cannot (rule V1). */
          problem: mode === 'off' ? null : voiceProblem(c, mode),
          candidates: v.candidates.map((x) => ({
            id: x.id,
            source: x.source,
            model: x.model,
            durationSec: x.sample.durationSec,
          })),
        };
      })(),
    })),
    elements: Object.values(d.elements).map((e) => ({
      id: e.id,
      kind: e.kind,
      name: e.name,
      locked: e.lock.locked,
      lockVersion: e.lock.version,
      inUse: elementsInUse(d).some((x) => x.id === e.id),
      references: e.references.map((r) => ({ id: r.id, view: r.view, approved: r.approved })),
    })),
    previz: { enabled: previzEnabled(d), ...previzProgress(d) },
    storyboard: (() => {
      const { pending: _pending, ...progress } = storyboardProgress(d);
      return { enabled: d.project.settings.storyboard.enabled, ...progress };
    })(),
    clips: sortedClips(d).map((c) => ({
      id: c.id,
      index: c.index,
      title: c.title,
      status: c.status,
      sceneId: c.sceneId,
      durationSec: c.shots.reduce((s, x) => s + x.durationSec, 0),
      shots: c.shots.map((s) => {
        const take = s.takes.find((t) => t.id === s.selectedTakeId);
        return {
          id: s.id,
          index: s.index,
          status: s.status,
          description: s.description.slice(0, 160),
          characterIds: s.characterIds,
          elementIds: s.elementIds,
          takes: s.takes.length,
          board: boardState(s, d),
          selectedTake: take
            ? {
                id: take.id,
                consistency: take.consistency.status,
                score: take.consistency.score,
                overridden: !!take.override,
              }
            : null,
          lastError: s.lastError,
        };
      }),
      blockers: clipBlockers(c, d.characters, d.elements).map((b) => b.message),
    })),
    timeline: d.timeline
      ? {
          durationSec: timelineDuration(d.timeline),
          tracks: d.timeline.tracks.map((t) => ({ id: t.id, kind: t.kind, items: t.items.length })),
        }
      : null,
    resources: Object.values(d.resources).map((r) => ({
      id: r.id,
      kind: r.kind,
      role: r.role,
      name: r.name,
      status: r.status,
      durationSec: r.media.durationSec,
    })),
    analyses: Object.values(d.analyses).map((a) => ({
      id: a.id,
      resourceId: a.resourceId,
      status: a.status,
      suggestions: a.suggestions.length,
      summary: a.summary.slice(0, 400),
    })),
    exports: Object.values(d.exports).map((e) => ({
      id: e.id,
      status: e.status,
      method: e.method,
      mediaPath: e.media?.path,
      watermarkId: e.watermarkId,
    })),
    activeJobs: state.jobs
      .filter((j) => !isTerminalJob(j))
      .map((j) => ({ id: j.id, kind: j.kind, status: j.status, progress: j.progress })),
    syncIssues: state.syncIssues,
  };
}

type ToolArgs<S extends z.ZodRawShape> = z.infer<z.ZodObject<S>>;

function buildServer(studio: Studio): McpServer {
  const server = new McpServer(
    { name: 'rideo', version: VERSION },
    {
      instructions:
        'Rideo AI film studio. Start with project_list or project_create, read workflow_status for the next gate, and use ui_* tools to show the user what you are doing. Long-running tools return a job; use job_wait.',
    },
  );
  const actorOf = (): Actor => {
    const info = server.server.getClientVersion();
    const name = info?.name ?? 'MCP client';
    const agent: Actor = { kind: 'agent', id: slugify(name, 64) || 'mcp-client', name };
    // An agent token (or a signed-in person) acts for its owner (docs/design/accounts.md#agent-tokens).
    const p = currentPrincipal();
    return p && p.kind !== 'studio'
      ? { ...agent, onBehalfOf: { kind: 'user', id: p.user.id, name: p.user.name } }
      : agent;
  };
  // One registry for MCP clients and recipes (docs/design/agents.md#recipes)
  const registry = new Map<string, ToolDef>();
  const tool = <S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    run: (args: ToolArgs<S>, actor: Actor) => Promise<unknown>,
    annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } = {},
  ) => {
    const readOnly = !!annotations.readOnlyHint;
    const permission = TOOL_PERMISSIONS[name] ?? (readOnly ? 'project.read' : 'project.edit');
    registry.set(name, {
      name,
      description,
      shape,
      readOnly,
      permission,
      // A recipe's step: the same project id check, activity and approval audit as a call from a client
      run: (async (args: ToolArgs<S>, actor: Actor) => {
        const projectId = (args as { projectId?: string }).projectId;
        checkProjectId(projectId);
        if (projectId && !readOnly)
          studio.deps.hub.activity(projectId, actor, `tool:${name}`, `${actor.name} → ${name}`);
        const result = await run(args, actor);
        if (projectId && permission === 'project.approve')
          await studio.deps.accounts.record(currentPrincipal(), 'project.approval', {
            projectId,
            detail: { tool: name, via: 'recipe' },
          });
        return result;
      }) as ToolDef['run'],
    });
    server.registerTool(name, { description, inputSchema: shape, annotations }, (async (
      args: ToolArgs<S>,
    ) => {
      const actor = actorOf();
      const projectId = (args as { projectId?: string }).projectId;
      try {
        // A call has a caller: outside auth mode none the app refuses /mcp without one. One that reaches a tool
        // without one all the same is refused, not run as the studio (docs/design/mcp.md#transport-and-auth).
        const principal = currentPrincipal();
        if (!principal && studio.deps.accounts.mode !== 'none')
          throw new AppError(
            'unauthorized',
            studio.deps.accounts.mode === 'oidc'
              ? 'Sign in, or send an agent token'
              : 'Missing or invalid bearer token',
          );
        // A malformed project id is refused before anyone is asked about the project, as over REST
        checkProjectId(projectId);
        if (projectId && !annotations.readOnlyHint)
          studio.deps.hub.activity(projectId, actor, `tool:${name}`, `${actor.name} → ${name}`);
        // The same permissions as REST (docs/design/accounts.md#users-roles-and-projects).
        if (projectId)
          await studio.deps.accounts.authorize(
            principal ?? studio.deps.accounts.studioPrincipal(),
            projectId,
            TOOL_PERMISSIONS[name] ?? (annotations.readOnlyHint ? 'project.read' : 'project.edit'),
          );
        const result = await run(args, actor);
        if (projectId && TOOL_PERMISSIONS[name] === 'project.approve')
          await studio.deps.accounts.record(currentPrincipal(), 'project.approval', {
            projectId,
            detail: { tool: name },
          });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result ?? { ok: true }, null, 2) }],
        };
      } catch (err) {
        const e = toAppError(err);
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify({ code: e.code, message: e.message, errors: e.errors }, null, 2),
            },
          ],
          isError: true,
        };
      }
    }) as never);
  };
  const ro = { readOnlyHint: true };

  // Projects, documents, workflow
  tool(
    'project_access',
    'Read or set who may work on a project: visibility (private or studio) and members by email with a role (director, editor, reviewer); people who never signed in are invited (docs/design/accounts.md).',
    {
      projectId: PROJECT,
      visibility: z.enum(['private', 'studio']).optional(),
      members: z
        .array(z.object({ email: z.string().email(), role: z.enum(['reviewer', 'editor', 'director']) }))
        .optional(),
    },
    (a, actor) =>
      a.visibility || a.members
        ? studio.projects.setAccess(actor, a.projectId, { visibility: a.visibility, members: a.members })
        : studio.projects.access(a.projectId),
  );
  tool(
    'project_list',
    'List projects with kind, workflow stage and planned/approved length.',
    {},
    () => studio.projects.list(),
    ro,
  );
  tool(
    'project_create',
    'Create a story (generated movie) or edit (footage edit) project.',
    {
      kind: CreateProjectInputSchema.shape.kind,
      title: z.string().min(1).max(200),
      prompt: z.string().max(20000).optional().describe('Story idea (story projects)'),
      targetDurationSec: z
        .number()
        .min(10)
        .max(10800)
        .optional()
        .describe('Full film length (default 2700 = 45 min)'),
      pilotDurationSec: z.number().min(10).max(180).optional(),
      aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', '21:9']).optional(),
      language: z.string().optional(),
      autopilot: z.boolean().optional(),
    },
    (a, actor) =>
      studio.projects.create(actor, {
        kind: a.kind,
        title: a.title,
        brief: a.prompt ? { prompt: a.prompt } : undefined,
        settings: {
          ...(a.targetDurationSec ? { targetDurationSec: a.targetDurationSec } : {}),
          ...(a.pilotDurationSec ? { pilotDurationSec: a.pilotDurationSec } : {}),
          ...(a.aspectRatio ? { aspectRatio: a.aspectRatio } : {}),
          ...(a.language ? { language: a.language } : {}),
          ...(a.autopilot !== undefined ? { autopilot: a.autopilot } : {}),
        },
      }),
  );
  tool(
    'project_get',
    'Compact project snapshot: workflow gates, screenplay, cast, clips/shots with consistency, timeline, resources, jobs.',
    { projectId: PROJECT },
    async (a) => summarizeState(await studio.projects.state(a.projectId)),
    ro,
  );
  tool(
    'project_update',
    'Update title, brief or settings (settings are deep-merged).',
    {
      projectId: PROJECT,
      title: z.string().min(1).max(200).optional(),
      prompt: z.string().max(20000).optional(),
      settings: ProjectSettingsPatchSchema.optional(),
    },
    (a, actor) =>
      studio.projects.update(actor, a.projectId, {
        title: a.title,
        brief: a.prompt !== undefined ? { prompt: a.prompt } : undefined,
        settings: a.settings,
      }),
  );
  tool(
    'project_sync',
    'Apply external WebDAV edits and import the WebDAV inbox now.',
    { projectId: PROJECT, discardInvalid: z.boolean().optional() },
    (a) => studio.projects.sync(a.projectId, { discardInvalid: a.discardInvalid }),
  );
  tool(
    'doc_get',
    'Read a versioned document (project.json, screenplay.json, characters/<id>.json, clips/<id>.json, timeline.json, …), optionally at a commit.',
    { projectId: PROJECT, path: z.string(), at: z.string().optional() },
    (a) => studio.projects.getDoc(a.projectId, a.path, a.at),
    ro,
  );
  tool(
    'workflow_status',
    'Current stage, gates and unmet requirements.',
    { projectId: PROJECT },
    (a) => studio.workflow.evaluate(a.projectId),
    ro,
  );
  tool(
    'workflow_approve',
    'Approve the current stage gate (fails with gate_unmet listing what is missing).',
    { projectId: PROJECT, gate: z.string() },
    (a, actor) => studio.workflow.approve(actor, a.projectId, a.gate),
  );
  tool(
    'workflow_reopen',
    'Move back to an earlier stage.',
    { projectId: PROJECT, stage: z.string() },
    (a, actor) => studio.workflow.reopen(actor, a.projectId, a.stage),
  );

  // Story, cast, resources
  tool(
    'screenplay_generate',
    'Write the screenplay, full-length outline and draft cast from the brief (job).',
    {
      projectId: PROJECT,
      prompt: z.string().max(20000).optional(),
      attachmentResourceIds: z.array(z.string()).optional(),
    },
    (a, actor) => studio.story.generateScreenplay(actor, a.projectId, a),
  );
  tool(
    'screenplay_update',
    'Edit screenplay fields, upsert scenes (by id) or remove scenes, or replace the outline.',
    {
      projectId: PROJECT,
      fields: z
        .object({
          title: z.string(),
          logline: z.string(),
          synopsis: z.string(),
          genre: z.string(),
          tone: z.string(),
          style: z
            .object({ visual: z.string(), palette: z.string(), camera: z.string(), lighting: z.string() })
            .partial(),
          ended: z.boolean(),
        })
        .partial()
        .optional(),
      upsertScenes: z.array(SceneInputSchema).optional(),
      removeSceneIds: z.array(z.string()).optional(),
      outline: z
        .array(
          z.object({
            id: z.string().optional(),
            title: z.string().optional(),
            summary: z.string(),
            estDurationSec: z.number().positive(),
          }),
        )
        .optional(),
    },
    (a, actor) => studio.story.patchScreenplay(actor, a.projectId, a),
  );
  tool(
    'screenplay_extend',
    'Write the next outline beats as full scenes (job).',
    { projectId: PROJECT, beats: z.number().int().min(1).max(20).optional() },
    (a, actor) => studio.story.extendScreenplay(actor, a.projectId, a.beats),
  );
  tool(
    'screenplay_import',
    'Import a Fountain, Final Draft (.fdx) or PDF screenplay from an https/data URI, or Fountain/FDX text; scenes, draft characters and locations are created (docs/design/storyboard.md#screenplay-import).',
    {
      projectId: PROJECT,
      uri: z.string().optional(),
      text: z.string().optional(),
      format: ScriptFormatSchema.optional(),
      replace: z.boolean().optional().describe('Replace an existing (unapproved) screenplay and its clips'),
    },
    (a, actor) => {
      const source = a.uri ? { uri: a.uri } : a.text ? { text: a.text, format: a.format } : null;
      if (!source) throw new Error('pass uri or text');
      return studio.storyboard.importScreenplay(actor, a.projectId, source, { replace: a.replace });
    },
  );
  // Storyboard and animatic (docs/design/storyboard.md)
  tool(
    'storyboard_generate',
    'Plan the storyboarded scenes (settings.storyboard.scenes, default the first 3) and draw a verified frame for every shot that needs one (job).',
    { projectId: PROJECT, sceneIds: z.array(z.string()).optional() },
    (a, actor) => studio.storyboard.generate(actor, a.projectId, a.sceneIds),
  );
  tool(
    'shot_board_generate',
    'Draw (or redraw) the storyboard frame of one shot (job).',
    { projectId: PROJECT, clipId: z.string(), shotId: z.string() },
    (a, actor) => studio.storyboard.generateBoard(actor, a.projectId, a.clipId, a.shotId),
  );
  tool(
    'shot_board_approve',
    'Approve or unapprove a storyboard frame (only current frames that passed can be approved; approved frames become the first frames of the video pass).',
    { projectId: PROJECT, clipId: z.string(), shotId: z.string(), approved: z.boolean() },
    (a, actor) => studio.storyboard.approve(actor, a.projectId, a.clipId, a.shotId, a.approved),
  );
  tool(
    'storyboard_approve_all',
    'Approve every current, unapproved storyboard frame.',
    { projectId: PROJECT },
    (a, actor) => studio.storyboard.approveAll(actor, a.projectId),
  );
  tool(
    'shot_reorder',
    'Reorder the shots of a clip (every shot id once). Moved continuous shots become cuts.',
    { projectId: PROJECT, clipId: z.string(), shotIds: z.array(z.string()) },
    (a, actor) => studio.storyboard.reorder(actor, a.projectId, a.clipId, a.shotIds),
  );
  tool(
    'animatic_build',
    'Build the animatic (storyboard frames, their TTS dialogue, optional temp music, captions) into animatic.json; export it with export_render source "animatic".',
    { projectId: PROJECT, musicResourceId: z.string().optional(), captions: z.boolean().optional() },
    async (a, actor) => {
      const t = await studio.storyboard.buildAnimatic(actor, a.projectId, a);
      return {
        frames: t.tracks.find((x) => x.kind === 'video')?.items.length ?? 0,
        durationSec: timelineDuration(t),
      };
    },
  );
  tool(
    'shotlist_get',
    'The shot list as CSV (scene, clip, shot, length, camera, characters, location, props, description, dialogue, board and take state). A PDF is at GET /api/projects/:id/shotlist.pdf.',
    { projectId: PROJECT },
    // Without the BOM the download carries for spreadsheet apps.
    async (a) => ({ csv: (await studio.storyboard.shotListCsv(a.projectId)).replace(/^\uFEFF/, '') }),
    ro,
  );
  tool(
    'character_create',
    'Add a character with a visual identity.',
    { projectId: PROJECT, ...CharacterInputSchema.shape },
    (a, actor) => studio.story.createCharacter(actor, a.projectId, a),
  );
  tool(
    'character_update',
    'Update a character (identity, name and wardrobe are frozen while locked).',
    {
      projectId: PROJECT,
      characterId: z.string(),
      name: z.string().optional(),
      role: CharacterInputSchema.shape.role,
      summary: z.string().optional(),
      identity: CharacterUpdateInputSchema.shape.identity,
      wardrobe: z.array(WardrobeInputSchema).optional(),
      personality: z.string().optional(),
      voice: z
        .object({ description: z.string().max(1000) })
        .optional()
        .describe('The voice description used to design voices (frozen while the voice is locked)'),
    },
    (a, actor) => studio.story.updateCharacter(actor, a.projectId, a.characterId, a),
  );
  tool(
    'character_generate_refs',
    'Generate reference sheet images for a character (job).',
    { projectId: PROJECT, characterId: z.string(), views: z.array(ReferenceViewSchema).optional() },
    (a, actor) => studio.story.generateReferences(actor, a.projectId, a.characterId, a.views),
  );
  tool(
    'character_add_reference',
    'Add a reference image from an https or data URI. consent states whether it shows a real person (then subject, grantedBy and grantedAt are required, docs/design/provenance.md#consent-records).',
    {
      projectId: PROJECT,
      characterId: z.string(),
      uri: z.string(),
      view: ReferenceViewSchema.optional(),
      consent: ConsentInputSchema,
    },
    (a, actor) =>
      studio.story.addReference(
        actor,
        a.projectId,
        a.characterId,
        { uri: a.uri },
        { view: a.view, consent: a.consent },
      ),
  );
  tool(
    'character_set_reference_approval',
    'Approve or unapprove a reference image.',
    { projectId: PROJECT, characterId: z.string(), referenceId: z.string(), approved: z.boolean() },
    (a, actor) =>
      studio.story.setReferenceApproval(actor, a.projectId, a.characterId, a.referenceId, a.approved),
  );
  tool(
    'character_describe_from_image',
    'Fill identity fields from an image resource; the photo becomes a reference, so consent states whether it shows a real person (job).',
    { projectId: PROJECT, characterId: z.string(), resourceId: z.string(), consent: ConsentInputSchema },
    (a, actor) => studio.story.describeCharacter(actor, a.projectId, a.characterId, a.resourceId, a.consent),
  );
  tool(
    'character_lock',
    'Lock a character (needs an approved reference) — required before generating shots with it.',
    { projectId: PROJECT, characterId: z.string() },
    (a, actor) => studio.story.lockCharacter(actor, a.projectId, a.characterId),
  );
  tool(
    'character_unlock',
    'Unlock a character to edit its identity (relocking with changes marks older takes stale).',
    { projectId: PROJECT, characterId: z.string() },
    (a, actor) => studio.story.unlockCharacter(actor, a.projectId, a.characterId),
  );
  // Voices (docs/design/dialogue.md)
  tool(
    'character_voice_design',
    'Design voices for a character from its voice description (job): candidates speaking its lines (three unless the studio settings say otherwise), to pick with character_voice_select.',
    { projectId: PROJECT, characterId: z.string() },
    (a, actor) => studio.voices.design(actor, a.projectId, a.characterId),
  );
  tool(
    'character_voice_select',
    'Use one of the offered voices (a candidate of the last design) as the character voice.',
    { projectId: PROJECT, characterId: z.string(), candidateId: z.string() },
    (a, actor) => studio.voices.select(actor, a.projectId, a.characterId, a.candidateId),
  );
  tool(
    'character_voice_clone',
    'Clone a voice from a recording (https or data URI). consent states whether it is a real person (then subject, grantedBy and grantedAt are required, docs/design/provenance.md#consent-records).',
    { projectId: PROJECT, characterId: z.string(), uri: z.string(), consent: ConsentInputSchema },
    (a, actor) => studio.voices.clone(actor, a.projectId, a.characterId, { uri: a.uri }, a.consent),
  );
  tool(
    'character_voice_lock',
    'Lock a character voice — required before generating shots where the character speaks (rule V1).',
    { projectId: PROJECT, characterId: z.string() },
    (a, actor) => studio.voices.lock(actor, a.projectId, a.characterId),
  );
  tool(
    'character_voice_unlock',
    'Unlock a character voice to change it (relocking with changes marks takes where it speaks stale).',
    { projectId: PROJECT, characterId: z.string() },
    (a, actor) => studio.voices.unlock(actor, a.projectId, a.characterId),
  );
  // Elements: locations, props, styles (docs/design/elements.md)
  tool(
    'element_list',
    'List locations, props and styles with lock state, references and whether a scene or shot uses them.',
    { projectId: PROJECT },
    async (a) => summarizeState(await studio.projects.state(a.projectId)).elements,
    ro,
  );
  tool(
    'element_create',
    'Add a location, prop or style element (a recurring place or object kept consistent like a character).',
    { projectId: PROJECT, ...ElementInputSchema.shape },
    (a, actor) => studio.elements.create(actor, a.projectId, a),
  );
  tool(
    'element_update',
    'Edit an element (name and description are frozen while locked; aliases are not).',
    {
      projectId: PROJECT,
      elementId: z.string(),
      name: z.string().optional(),
      description: z.string().optional(),
      aliases: z.array(z.string()).optional(),
    },
    (a, actor) => studio.elements.update(actor, a.projectId, a.elementId, a),
  );
  tool(
    'element_delete',
    'Remove an unlocked element (scenes using it are unlinked).',
    { projectId: PROJECT, elementId: z.string() },
    async (a, actor) => {
      await studio.elements.remove(actor, a.projectId, a.elementId);
      return { ok: true };
    },
    { destructiveHint: true },
  );
  tool(
    'element_generate_refs',
    'Generate reference images for an element (job): establishing/angle for locations, detail/angle for props.',
    { projectId: PROJECT, elementId: z.string(), views: z.array(ElementReferenceViewSchema).optional() },
    (a, actor) => studio.elements.generateReferences(actor, a.projectId, a.elementId, a.views),
  );
  tool(
    'element_add_reference',
    'Add a reference image of an element from an https or data URI.',
    {
      projectId: PROJECT,
      elementId: z.string(),
      uri: z.string(),
      view: ElementReferenceViewSchema.optional(),
    },
    (a, actor) =>
      studio.elements.addReference(actor, a.projectId, a.elementId, { uri: a.uri }, { view: a.view }),
  );
  tool(
    'element_set_reference_approval',
    'Approve or unapprove an element reference image.',
    { projectId: PROJECT, elementId: z.string(), referenceId: z.string(), approved: z.boolean() },
    (a, actor) =>
      studio.elements.setReferenceApproval(actor, a.projectId, a.elementId, a.referenceId, a.approved),
  );
  tool(
    'element_lock',
    'Lock an element (needs an approved reference) — required before generating shots that use it (rule E1).',
    { projectId: PROJECT, elementId: z.string() },
    (a, actor) => studio.elements.lock(actor, a.projectId, a.elementId),
  );
  tool(
    'element_unlock',
    'Unlock an element to edit it (relocking with changes marks older takes stale).',
    { projectId: PROJECT, elementId: z.string() },
    (a, actor) => studio.elements.unlock(actor, a.projectId, a.elementId),
  );
  tool(
    'resource_add',
    'Add an image, video or audio resource from an https or data URI. Audio and video are probed by an open studio tab of the project (editor job).',
    {
      projectId: PROJECT,
      uri: z.string(),
      kind: ResourceKindSchema.optional(),
      role: ResourceRoleSchema.optional(),
      name: z.string().optional(),
    },
    async (a, actor) => {
      const resource = await studio.story.addResource(actor, a.projectId, { uri: a.uri }, a);
      return resource.status === 'processing'
        ? { resource, ...studio.editor.editorHint(a.projectId) }
        : { resource };
    },
  );
  tool(
    'resource_list',
    'List project resources.',
    { projectId: PROJECT },
    async (a) => Object.values((await studio.projects.state(a.projectId)).docs.resources),
    ro,
  );
  tool(
    'music_generate',
    'Generate music through mm-gateway (job).',
    {
      projectId: PROJECT,
      prompt: z.string().min(3),
      durationSec: z.number().min(5).max(600).optional(),
      instrumental: z.boolean().optional(),
    },
    (a, actor) => studio.story.generateMusic(actor, a.projectId, a),
  );

  // Clips, shots, takes
  tool(
    'clip_plan',
    'Break a scene into model-sized shots (job). generate=true then generates the clip.',
    { projectId: PROJECT, sceneId: z.string(), generate: z.boolean().optional() },
    (a, actor) => studio.clips.planClip(actor, a.projectId, a.sceneId, { thenGenerate: a.generate }),
  );
  tool(
    'clip_generate',
    'Generate every shot of a clip through the consistency gate (job).',
    { projectId: PROJECT, clipId: z.string() },
    (a, actor) => studio.clips.generateClip(actor, a.projectId, a.clipId),
  );
  tool(
    'clip_review',
    "Watch a scene's takes before the edit as the export feedback will, and generate again the shots that break it (job; fix=false only watches). The scores, issues and fixes land on the clip's `review` (docs/design/ai-review.md#scenes-before-the-edit).",
    { projectId: PROJECT, clipId: z.string(), fix: z.boolean().optional() },
    (a, actor) =>
      studio.clips.reviewClip(actor, a.projectId, a.clipId, a.fix === undefined ? {} : { fix: a.fix }),
  );
  tool(
    'shot_update',
    'Edit a shot: description, action, camera (framing, movement, lensMm, aperture, move from camera_moves), characters, duration, continuity, prompt override, start/end frames, motion reference, seed (docs/design/directing.md).',
    {
      projectId: PROJECT,
      clipId: z.string(),
      shotId: z.string(),
      description: z.string().optional(),
      action: z.string().optional(),
      camera: CameraPatchSchema.optional().describe(
        'Only the camera fields given change: the shot keeps the others (framing and movement too)',
      ),
      characterIds: z.array(z.string()).optional(),
      elementIds: z.array(z.string()).optional().describe('The location and the props/styles in the shot'),
      durationSec: z.number().positive().max(60).optional(),
      continuity: z.enum(['cut', 'continuous']).optional(),
      promptOverride: z.string().nullable().optional(),
      negativePrompt: z.string().nullable().optional(),
      startFrame: StartFrameSchema.optional().describe(
        '{mode: auto | resource, resourceId}: an image resource',
      ),
      endFrame: EndFrameSchema.optional().describe(
        '{mode: none | generate | resource, description, resourceId}: the last frame',
      ),
      motionReference: MotionReferenceSchema.nullable()
        .optional()
        .describe(
          "{resourceId, mode: motion | pose | camera | performance | previz}: a video resource to follow; previz: the desk's clay render of the shot, which the take re-renders (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot)",
        ),
      seed: z.number().int().min(0).nullable().optional().describe('A fixed seed (null: derived)'),
    },
    (a, actor) => {
      const { projectId, clipId, shotId, ...fields } = a;
      return studio.clips.updateShot(actor, projectId, clipId, shotId, fields);
    },
  );
  tool(
    'desk_brief',
    "The SceneBrief of a clip for the 3D-Editor's director's desk (docs/design/director-desk.md#agents): the scene, its cast and props, and every shot with its framing, lens, move and planned layout. Stage it with the 3D-Editor's desk_stage_brief, render the shots there, then attach each clip with resource_add and shot_update {motionReference, camera}. The desk's state has no tool: it is the browser desk's opaque bytes.",
    { projectId: PROJECT, clipId: z.string().describe('Clip id (clp_…), a scene with planned shots') },
    (a) => studio.desk.brief(a.projectId, a.clipId),
    ro,
  );
  // The Director's desk stage (docs/design/previz.md#surfaces): the same PrevizService as REST
  tool(
    'previz_generate',
    "Stage the previz of every storyboarded scene (job previz.generate, docs/design/previz.md): scenes without shots are planned, each scene is staged in 3D on the 3D-Editor (the text model blocks it: marks, poses and walks per shot; cameras solved), a clay clip per shot is rendered and attached as the shot's previz (motionReference mode 'previz'), the desk state is stored, then the previz is reviewed. Needs the project's previz on and a 3D-Editor server.",
    { projectId: PROJECT },
    (a, actor) => studio.previz.generate(actor, a.projectId),
  );
  tool(
    'previz_stage',
    "Stage one scene's previz (job previz.stage, docs/design/previz.md#staging-a-scene): source 'brief' (default) blocks and stages it anew from its shot plan, with notes for the blocking (what must change: shots, people, where they stand, face or walk); source 'desk' renders the desk state a person stored on the director's desk as it is.",
    {
      projectId: PROJECT,
      clipId: z.string().describe('Clip id (clp_…), a scene with planned shots'),
      source: z.enum(['brief', 'desk']).optional().describe("'brief' (default) or 'desk'"),
      notes: z
        .array(z.string().min(1).max(2000))
        .max(20)
        .optional()
        .describe('What the blocking must change'),
    },
    (a, actor) => studio.previz.stage(actor, a.projectId, a.clipId, { source: a.source, notes: a.notes }),
  );
  tool(
    'shot_recut',
    "Cut a shot's take again from its scene's master take, without a generation (job): give `subjects` (character ids: the window is fitted to them again), or `window` (fractions of the take's frame; null for the whole frame), and optionally other seconds of the take (`in`, `out`). A window that cuts a figure is refused (`coverage_cuts_a_figure`) unless `force` is true.",
    {
      projectId: PROJECT,
      clipId: z.string(),
      shotId: z.string(),
      subjects: z.array(z.string()).min(1).max(12).optional(),
      window: CoverWindowSchema.nullable().optional(),
      in: z.number().nonnegative().optional().describe('Seconds of the master take where the shot starts'),
      out: z.number().positive().optional().describe('Seconds of the master take where the shot ends'),
      force: z.boolean().optional(),
    },
    (a, actor) =>
      studio.clips.recutShot(
        actor,
        a.projectId,
        a.clipId,
        a.shotId,
        ShotRecutInputSchema.parse({
          ...(a.subjects ? { subjects: a.subjects } : {}),
          ...(a.window !== undefined ? { window: a.window } : {}),
          ...(a.in !== undefined ? { in: a.in } : {}),
          ...(a.out !== undefined ? { out: a.out } : {}),
          ...(a.force ? { force: true } : {}),
        }),
      ),
  );
  // Take edits and extensions (docs/design/take-editing.md)
  tool(
    'take_edit',
    'Edit a take with a video-to-video model (job): restyle, relight, replace an object, a new angle, or remove an object. The result is a derived take, verified by the judge.',
    {
      projectId: PROJECT,
      clipId: z.string(),
      shotId: z.string(),
      takeId: z.string(),
      kind: EditKindSchema,
      instruction: z.string().min(2).max(1000),
    },
    (a, actor) =>
      studio.clips.editTake(actor, a.projectId, a.clipId, a.shotId, a.takeId, {
        kind: a.kind,
        instruction: a.instruction,
      }),
  );
  tool(
    'take_extend',
    'Extend a take by 1–10 s continuing from its last frame (job); the derived take is the take followed by the continuation.',
    {
      projectId: PROJECT,
      clipId: z.string(),
      shotId: z.string(),
      takeId: z.string(),
      seconds: z.number().min(1).max(10),
      prompt: z.string().max(1000).optional().describe('What happens next'),
    },
    (a, actor) =>
      studio.clips.extendTake(actor, a.projectId, a.clipId, a.shotId, a.takeId, {
        seconds: a.seconds,
        prompt: a.prompt,
      }),
  );
  tool(
    'timeline_extend',
    'Generative extend: generate 1–5 s before (start) or after (end) a video item of the cut from its edge frame and insert it next to the item (job).',
    {
      projectId: PROJECT,
      itemId: z.string(),
      edge: z.enum(['start', 'end']),
      seconds: z.number().min(1).max(5),
      prompt: z.string().max(1000).optional(),
    },
    (a, actor) =>
      studio.edit.extendItem(actor, a.projectId, a.itemId, {
        edge: a.edge,
        seconds: a.seconds,
        prompt: a.prompt,
      }),
  );
  tool(
    'timeline_remove_background',
    'Remove the background of a video item of the cut: a segmentation model returns a matte of the subject (default "the person"), used as the item\'s alpha; on an overlay track the tracks below show around the subject (job; segmentation_unavailable without a capable model).',
    {
      projectId: PROJECT,
      itemId: z.string(),
      subject: z.string().max(200).optional(),
      invert: z.boolean().optional(),
    },
    (a, actor) =>
      studio.edit.removeBackground(actor, a.projectId, a.itemId, { subject: a.subject, invert: a.invert }),
  );
  tool(
    'shot_variations',
    'Generate 2–4 takes of a shot with different seeds, to compare and pick (jobs).',
    { projectId: PROJECT, clipId: z.string(), shotId: z.string(), count: z.number().int().min(2).max(4) },
    (a, actor) => studio.clips.variations(actor, a.projectId, a.clipId, a.shotId, a.count),
  );
  tool(
    'camera_moves',
    'The camera move library (ids for camera.move), lens and aperture presets.',
    {},
    async () => ({ moves: CAMERA_MOVES, lenses: LENS_PRESETS, apertures: APERTURE_PRESETS }),
    ro,
  );
  tool(
    'shot_regenerate',
    'Generate a new take for a shot (job).',
    { projectId: PROJECT, clipId: z.string(), shotId: z.string() },
    (a, actor) => studio.clips.regenerateShot(actor, a.projectId, a.clipId, a.shotId),
  );
  tool(
    'take_select',
    'Select a take for a shot; inCut also puts it in the cut in place of the shot (a fix that did not pass its checks).',
    {
      projectId: PROJECT,
      clipId: z.string(),
      shotId: z.string(),
      takeId: z.string(),
      inCut: z.boolean().optional(),
    },
    (a, actor) =>
      studio.clips.selectTake(actor, a.projectId, a.clipId, a.shotId, a.takeId, { inCut: a.inCut }),
  );
  tool(
    'take_override',
    'Accept a take that failed or was not verified, with an audited reason (agents need settings.approvals.allowAgentOverrides).',
    {
      projectId: PROJECT,
      clipId: z.string(),
      shotId: z.string(),
      takeId: z.string(),
      reason: z.string().min(3),
    },
    (a, actor) => studio.clips.overrideTake(actor, a.projectId, a.clipId, a.shotId, a.takeId, a.reason),
  );
  tool(
    'takes_override',
    'Accept many takes in one commit, with one audited reason (docs/design/version-control.md#commit-protocol); agents need settings.approvals.allowAgentOverrides.',
    {
      projectId: PROJECT,
      takes: z
        .array(z.object({ clipId: z.string(), shotId: z.string(), takeId: z.string() }))
        .min(1)
        .max(500),
      reason: z.string().min(3),
    },
    (a, actor) => studio.clips.overrideTakes(actor, a.projectId, a.takes, a.reason),
  );
  tool(
    'clip_approve',
    'Approve a clip (every selected take must pass the consistency gate).',
    { projectId: PROJECT, clipId: z.string() },
    (a, actor) => studio.clips.approveClip(actor, a.projectId, a.clipId),
  );
  tool(
    'batch_generate',
    'Generate the remaining clips up to the target length (job).',
    { projectId: PROJECT, maxGenerations: z.number().int().min(1).optional() },
    (a, actor) => studio.clips.startBatch(actor, a.projectId, a),
  );
  tool('batch_pause', 'Stop the batch (in-flight shots finish).', { projectId: PROJECT }, (a, actor) =>
    studio.clips.pauseBatch(actor, a.projectId),
  );

  // Editing, analysis, export
  tool(
    'timeline_get',
    'The editing timeline.',
    { projectId: PROJECT },
    (a) => studio.edit.timeline(a.projectId),
    ro,
  );
  tool(
    'timeline_apply',
    'Apply timeline operations atomically (insert, remove, move (also to another track: trackId), trim, split, duplicate, set_transition (crossfade, wipe, dip_to_black, dip_to_white, slide_left/right/up/down, circle_open), set_speed, set_volume, set_fades, set_effects (brightness, contrast, saturation, exposure, temperature, tint, hue, shadows, highlights, vignette), freeze_frame, set_freeze, detach_audio, set_flip, set_key (chroma key), add_marker, update_marker, remove_marker, add_text, update_text, add_track, remove_track, set_track (name, mute, volume, stem role, locked, hidden), set_mix (ducking), set_caption_style (animate: none, build or pop for word-level captions), replace_source, set_output). A locked track refuses changes to its items.',
    { projectId: PROJECT, ops: z.array(TimelineOpSchema).min(1) },
    (a, actor) => studio.edit.applyOps(actor, a.projectId, a.ops),
  );
  tool(
    'timeline_assemble',
    'Build the timeline from approved clips (optional captions and music bed).',
    { projectId: PROJECT, captions: z.boolean().optional(), musicResourceId: z.string().optional() },
    (a, actor) => studio.edit.assemble(actor, a.projectId, a),
  );
  tool(
    'localize',
    'Translate the cut’s dialogue into a language (BCP 47 code like es or pt-BR); with dub, speak it with the characters’ locked voices; with lipSync, re-render close-ups to the dub (job).',
    {
      projectId: PROJECT,
      language: LanguageCodeSchema,
      dub: z.boolean().optional(),
      lipSync: z.boolean().optional(),
    },
    (a, actor) => studio.localization.localize(actor, a.projectId, a),
  );
  tool(
    'localization_get',
    'The languages of the project: translated lines, dubs and how far each is for the current cut.',
    { projectId: PROJECT },
    (a) => studio.localization.list(a.projectId),
    ro,
  );
  tool(
    'translation_update',
    'Correct the translation of one line (kept when the cut is translated again).',
    {
      projectId: PROJECT,
      language: LanguageCodeSchema,
      shotId: z.string(),
      index: z.number().int().nonnegative(),
      text: z.string().min(1).max(2000),
    },
    (a, actor) =>
      studio.localization.updateLine(actor, a.projectId, a.language, {
        shotId: a.shotId,
        index: a.index,
        text: a.text,
      }),
  );
  tool(
    'subtitles_get',
    'The cut’s subtitles as SRT or WebVTT text, in the original or a translated language.',
    { projectId: PROJECT, format: z.enum(['srt', 'vtt']), language: LanguageCodeSchema.optional() },
    async (a) => ({ format: a.format, text: await studio.localization.subtitles(a.projectId, a) }),
    ro,
  );
  tool(
    'score_generate',
    'Score the cut: one generated music cue per scene, laid on the Music track with crossfades; an optional direction steers the whole score (job).',
    { projectId: PROJECT, direction: z.string().max(300).optional() },
    (a, actor) => studio.edit.scoreCut(actor, a.projectId, { direction: a.direction }),
  );
  tool(
    'effects_generate',
    'Add sound effects planned from the shots’ action lines to the Effects track (job; needs a sound-effects provider).',
    { projectId: PROJECT },
    (a, actor) => studio.edit.effectsForCut(actor, a.projectId),
  );
  // Sound design (docs/design/sound-design.md#surfaces): the same service as REST
  const SOUND = z.string().describe('a sound design id (snd_…)');
  tool(
    'sound_catalog',
    'The synthesis catalog: every source (traditional: oscillator, fm, additive, noise, pluck; sample; procedural models: wind, rain, fire, footsteps, impact, whoosh, engine, water, thunder, creak) with its parameters (range, unit, scale, automatable), the layer and master parameters, and the presets to start from.',
    {},
    async () => soundCatalog(),
    ro,
  );
  tool(
    'sound_list',
    'The project’s sound designs.',
    { projectId: PROJECT },
    (a) => studio.sounds.list(a.projectId),
    ro,
  );
  tool(
    'sound_get',
    'One sound design: its layers, master, bounce and the audio-visual model’s reviews.',
    { projectId: PROJECT, soundId: SOUND },
    (a) => studio.sounds.get(a.projectId, a.soundId),
    ro,
  );
  tool(
    'sound_create',
    'Create a sound design from a preset (see sound_catalog) or a full design {name, intent, durationSec, seed, layers, master}; it renders in the browser or with sound_bounce.',
    {
      projectId: PROJECT,
      name: z.string().max(120).optional(),
      preset: z.string().max(60).optional(),
      design: z.record(z.string(), z.unknown()).optional(),
    },
    (a, actor) =>
      studio.sounds.create(actor, a.projectId, { name: a.name, preset: a.preset, design: a.design }),
  );
  tool(
    'sound_update',
    'Replace a sound design’s content (name, intent, durationSec, seed, layers, master); its bounce and reviews stay. A parameter may be a number or a curve {points:[{t,v}]} (seconds from the layer’s start).',
    { projectId: PROJECT, soundId: SOUND, design: z.record(z.string(), z.unknown()) },
    (a, actor) => studio.sounds.update(actor, a.projectId, a.soundId, a.design),
  );
  tool(
    'sound_delete',
    'Delete a sound design (its bounce stays in the cut).',
    { projectId: PROJECT, soundId: SOUND },
    async (a, actor) => {
      await studio.sounds.remove(actor, a.projectId, a.soundId);
      return { deleted: a.soundId };
    },
  );
  tool(
    'sound_bounce',
    'Render a sound design on the server (the same engine as the browser) and keep it as the sound’s audio resource; every placement in the cut plays the new render.',
    { projectId: PROJECT, soundId: SOUND },
    (a, actor) => studio.sounds.bounce(actor, a.projectId, a.soundId),
  );
  tool(
    'sound_place',
    'Place a sound design in the cut: an audio item of its bounce at `at` seconds on the Effects track (or trackId), bounced first when needed.',
    { projectId: PROJECT, soundId: SOUND, at: z.number().min(0), trackId: z.string().optional() },
    (a, actor) => studio.sounds.place(actor, a.projectId, a.soundId, { at: a.at, trackId: a.trackId }),
  );
  tool(
    'sound_review',
    'Have the audio-visual model watch and hear the sound where it plays (or alone): scores (fit, sync, realism, mix), issues and parameter edits, kept in the sound (job).',
    { projectId: PROJECT, soundId: SOUND, itemId: z.string().optional() },
    (a, actor) => studio.sounds.review(actor, a.projectId, a.soundId, { itemId: a.itemId }),
  );
  tool(
    'sound_refine',
    'Review, apply every edit and bounce again, until the mean score reaches the target (default 8) or after the rounds (default 2, at most 3) (job).',
    {
      projectId: PROJECT,
      soundId: SOUND,
      itemId: z.string().optional(),
      rounds: z.number().int().min(1).max(3).optional(),
      target: z.number().min(5).max(10).optional(),
    },
    (a, actor) =>
      studio.sounds.refine(actor, a.projectId, a.soundId, {
        itemId: a.itemId,
        rounds: a.rounds,
        target: a.target,
      }),
  );
  tool(
    'sound_apply_edits',
    'Apply a review’s edits (all, or the ids named) to the sound design as one new version.',
    {
      projectId: PROJECT,
      soundId: SOUND,
      reviewId: z.string(),
      editIds: z.array(z.string()).max(12).optional(),
    },
    (a, actor) =>
      studio.sounds.applyEdits(actor, a.projectId, a.soundId, { reviewId: a.reviewId, editIds: a.editIds }),
  );
  // Audio editing (docs/design/audio-editing.md#surfaces); the clip sound itself is `set_audio` in timeline_apply
  tool(
    'audio_match',
    'Match loudness: measure each item’s sound and set its clip gain so it plays at the target (default −23 LUFS for dialogue, −26 for music and effects). Without itemIds, every item on the role’s stem (default dialogue). Returns the job; its result lists each item’s measured LUFS and gain, and the items skipped with why.',
    { projectId: PROJECT, ...AudioMatchInputSchema.shape },
    (a, actor) =>
      studio.edit.matchLoudness(actor, a.projectId, {
        itemIds: a.itemIds,
        role: a.role,
        targetLufs: a.targetLufs,
      }),
  );
  tool(
    'audio_isolate',
    'Isolate the voice of an item’s sound (ElevenLabs Voice Isolator through the gateway): the voice alone plays in place of the item’s sound, aligned with it; set_audio {isolated: null} brings the original back (job; isolation_unavailable without a sound-effects provider).',
    { projectId: PROJECT, itemId: z.string() },
    (a, actor) => studio.edit.isolateVoice(actor, a.projectId, a.itemId),
  );
  // Freesound (docs/design/freesound.md#agents-tools-a-resource-and-a-prompt): recorded sounds found, judged without
  // listening (licence, length, tags, tempo, loopability) and placed in one call
  const forAgent = (s: FreesoundSound) => {
    const { previews: _previews, ...rest } = s;
    return {
      ...rest,
      licenseLabel: licenseShort(s.license),
      previewUrl: `${studio.deps.config.publicUrl}/api/freesound/sounds/${s.id}/preview`,
    };
  };
  const KIND = FreesoundKindSchema.describe(
    `What the sound is for: ${Object.entries(FREESOUND_KIND_SPECS)
      .map(([k, v]) => `${k} (${v.help})`)
      .join('; ')}`,
  );
  const PAGE = {
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(50).optional().describe('Results a page (default 15, at most 50)'),
  };
  tool(
    'freesound_search',
    'Search Freesound’s recorded sounds (Creative Commons). Results carry licence, length, tags, tempo (bpm), loopability, Freesound’s rating and downloads, and a studio preview URL. With projectId the project’s allowed licences apply and results it already imported carry inProject. Freesound allows 60 calls a minute: search once with good words and filters rather than many times.',
    {
      query: z
        .string()
        .max(200)
        .optional()
        .describe(
          'Words (“wooden door creak”), "phrases", +must, -not; empty with filters: everything they allow',
        ),
      kind: KIND.optional(),
      minSec: z.number().min(0).optional(),
      maxSec: z.number().min(0).optional(),
      licenses: z
        .array(FreesoundLicenseIdSchema)
        .optional()
        .describe('cc0, by, by-nc, sampling+; default: the project’s (CC0 and Attribution)'),
      sort: FreesoundSortSchema.optional(),
      loopable: z.boolean().optional().describe('Only sounds Freesound found loopable (beds, music loops)'),
      bpmMin: z.number().optional(),
      bpmMax: z.number().optional(),
      ...PAGE,
      projectId: PROJECT.optional(),
    },
    async (a) => {
      const out = await studio.freesound.search(FreesoundSearchInputSchema.parse(a));
      return { ...out, results: out.results.map(forAgent) };
    },
    ro,
  );
  tool(
    'freesound_get',
    'One Freesound sound with everything the API says about it: description, tags, category, licence, length, channels, tempo, key, loopability, its pack.',
    { soundId: z.number().int().positive() },
    async (a) => forAgent(await studio.freesound.get(a.soundId)),
    ro,
  );
  tool(
    'freesound_similar',
    'Freesound sounds that sound like this one (its similarity search): alternatives when a sound is close but not right.',
    { soundId: z.number().int().positive(), ...PAGE },
    async (a) => {
      const out = await studio.freesound.similar(a.soundId, a);
      return { ...out, results: out.results.map(forAgent) };
    },
    ro,
  );
  tool(
    'freesound_pack',
    'The sounds of a Freesound pack (a recording session: variations of one footstep, door or hit), from a sound’s pack.id.',
    { packId: z.number().int().positive(), ...PAGE },
    async (a) => {
      const out = await studio.freesound.pack(a.packId, a);
      return { ...out, results: out.results.map(forAgent) };
    },
    ro,
  );
  tool(
    'freesound_import',
    'Import a Freesound sound into the project’s resources (its HQ preview, credited with author and licence); once per project. Refused when the project does not allow its licence.',
    { projectId: PROJECT, soundId: z.number().int().positive(), kind: KIND.optional() },
    async (a, actor) => {
      const out = await studio.freesound.import(actor, a.projectId, a);
      return { ...out, sound: forAgent(out.sound) };
    },
  );
  tool(
    'freesound_place',
    'Put a Freesound sound on the cut in one call: soundId, or query (+ search filters) for the best match the project may use. kind picks the track (effect → Effects, ambience → Ambience, music → Music); at is seconds on the cut; lengthSec how long it plays; fill repeats it with crossfades to fill lengthSec (ambiences, music loops); in/out take a part; gainDb is clip gain (ambience beds about -18, effects about -6); fades in seconds. Imports it first (credited).',
    {
      projectId: PROJECT,
      soundId: z.number().int().positive().optional(),
      query: z.string().max(200).optional(),
      search: FreesoundPlaceSearchSchema.optional(),
      at: z.number().min(0),
      kind: KIND.optional(),
      trackId: z.string().optional(),
      in: z.number().min(0).optional(),
      out: z.number().positive().optional(),
      lengthSec: z.number().positive().optional(),
      fill: z.boolean().optional(),
      gainDb: z.number().min(-30).max(30).optional(),
      fadeIn: z.number().min(0).max(30).optional(),
      fadeOut: z.number().min(0).max(30).optional(),
    },
    async (a, actor) => {
      const { projectId, ...rest } = a;
      const parsed = FreesoundPlaceInputSchema.safeParse(rest);
      if (!parsed.success) throw invalid(parsed.error.issues.map((i) => i.message).join('; '));
      const out = await studio.freesound.place(actor, projectId, parsed.data);
      return { ...out, sound: forAgent(out.sound) };
    },
  );
  tool(
    'audio_credits',
    'The credits of the stock sounds the cut plays (Freesound’s attribution: name, author, link, licence), as a list and as text to put in the film’s description or end titles.',
    { projectId: PROJECT },
    (a) => studio.freesound.credits(a.projectId),
    ro,
  );
  tool(
    'soundtrack_get',
    'The soundtrack as one summary: every audio item with its stem (dialogue, effects, music), times on the cut, source (take, dialogue, generated, stock, synthesized, upload…) and credit; each scene’s span and how many dialogue, effects, ambience and music items sound in it; the gaps (stretches without music, scenes without effects or ambience); the ducking.',
    { projectId: PROJECT },
    (a) => studio.freesound.soundtrack(a.projectId),
    ro,
  );
  tool(
    'footage_analyze',
    'Analyze an uploaded video and propose edit suggestions. The signals are computed by an open studio tab of the project (editor job), then the AI suggestions run on the server.',
    { projectId: PROJECT, resourceId: z.string() },
    async (a, actor) => ({
      ...(await studio.edit.analyze(actor, a.projectId, a.resourceId)),
      ...studio.editor.editorHint(a.projectId),
    }),
  );
  tool(
    'suggestions_review',
    'Accept or reject edit suggestions.',
    {
      projectId: PROJECT,
      analysisId: z.string(),
      decisions: z
        .array(z.object({ id: z.string(), status: z.enum(['pending', 'accepted', 'rejected']) }))
        .min(1),
    },
    (a, actor) => studio.edit.reviewSuggestions(actor, a.projectId, a.analysisId, a.decisions),
  );
  tool(
    'edit_auto',
    'Build the timeline from the accepted suggestions.',
    { projectId: PROJECT, analysisId: z.string() },
    (a, actor) => studio.edit.autoEdit(actor, a.projectId, a.analysisId),
  );
  tool(
    'export_render',
    'Export the timeline (or, with source "animatic", the storyboard animatic): an open studio tab of the project renders it (ffmpeg.wasm or WebCodecs, editor job), then the server adds the invisible watermark. Returns {export, job}; use job_wait.',
    {
      projectId: PROJECT,
      quality: ExportQualitySchema.optional(),
      engine: RenderEngineChoiceSchema.optional(),
      source: z.enum(['timeline', 'animatic']).optional(),
      loudness: LoudnessTargetSchema.optional().describe(
        'streaming (−14 LUFS, default), broadcast (EBU R128, −23 LUFS) or off',
      ),
      stems: z.boolean().optional().describe('also deliver dialogue, music and effects stems (WAV)'),
      language: LanguageCodeSchema.optional().describe(
        'a language variant: translated captions (see localize)',
      ),
      dubbed: z.boolean().optional().describe('with language: the dubbed voices and lip-synced close-ups'),
      captions: z
        .enum(['burn', 'sidecar'])
        .optional()
        .describe('captions burned in (default) or only as SRT/VTT'),
      preset: DeliveryPresetIdSchema.optional().describe(
        'delivery preset: web (default), youtube (4K, thumbnails), broadcast (ProRes HD, EBU R128), vertical/square (auto-reframed 60 s cut-downs), master_prores, master_frames',
      ),
      format: DeliveryFormatSchema.optional().describe(
        'mp4, prores (MOV) or frames (PNG sequence + WAV in a TAR)',
      ),
      resolution: DeliveryResolutionSchema.optional().describe(
        'project, hd (1080) or uhd (2160): upscaled by a gateway model when one can',
      ),
      fps: z.number().int().min(12).max(120).optional().describe('a higher rate is interpolated'),
      aspect: DeliveryAspectSchema.optional().describe(
        'source, 9:16 or 1:1 (auto-reframed around the subject)',
      ),
      maxDurationSec: z.number().min(5).max(3600).optional().describe('a cut-down to this length'),
      thumbnails: z.boolean().optional(),
      /** The brand bug (docs/design/brand-kits.md); default: the project's brand says. */
      bug: z.boolean().optional(),
    },
    async (a, actor) => ({
      ...(await studio.edit.createExport(actor, a.projectId, a)),
      ...studio.editor.editorHint(a.projectId),
    }),
  );
  tool('export_list', 'List exports.', { projectId: PROJECT }, (a) => studio.edit.exports(a.projectId), ro);
  tool(
    'consistency_recheck',
    'Judge unverified takes again from their evidence frames, once the vision judge is back (nothing is generated). Returns the job; use job_wait.',
    { projectId: PROJECT, clipIds: z.array(z.string()).optional() },
    (a, actor) => studio.clips.recheck(actor, a.projectId, a.clipIds),
  );
  // Feedback on the finished film (docs/design/feedback.md#surfaces)
  tool(
    'export_feedback',
    'Watch an export with the vision model, with the project in hand: scores per dimension (storytelling, continuity, characters, temporal consistency, physics, sense of reality, cinematography, editing, sound), issues pinned to shots and times, recommendations with actions to apply, and the retrospective of the run. Returns {feedback, job}; use job_wait, then feedback_get.',
    { projectId: PROJECT, exportId: z.string() },
    (a, actor) => studio.feedback.request(actor, a.projectId, a.exportId),
  );
  tool(
    'feedback_get',
    "An export's feedback (the newest when no export is given): scores, summary, issues, recommendations with their status, retrospective and the report's media path.",
    { projectId: PROJECT, exportId: z.string().optional() },
    async (a) => (await studio.feedback.get(a.projectId, a.exportId)) ?? { feedback: null },
    ro,
  );
  tool(
    'feedback_apply',
    "Apply a feedback recommendation's action: regenerate_shot (revises the shot and regenerates it), replan_scene (plans the scene again and generates it), settings (changes project settings) or note (marks it done). Returns {feedback, job}.",
    { projectId: PROJECT, feedbackId: z.string(), recommendationId: z.string() },
    (a, actor) => studio.feedback.apply(actor, a.projectId, a.feedbackId, a.recommendationId),
  );
  tool(
    'feedback_dismiss',
    'Dismiss a feedback recommendation.',
    { projectId: PROJECT, feedbackId: z.string(), recommendationId: z.string() },
    (a, actor) => studio.feedback.dismiss(actor, a.projectId, a.feedbackId, a.recommendationId),
  );
  // AI review of every step (docs/design/ai-review.md#surfaces)
  const STAGE = z.enum(REVIEW_STAGES);
  tool(
    'ai_review_get',
    "The AI reviews of the screenplay, the cast, the storyboard and the cut: each stage's verdict (passed, score against the threshold, what blocks it), scores per dimension, issues pinned to scenes and shots, recommendations with their actions and status, the rounds so far and any 'continue anyway'.",
    { projectId: PROJECT },
    (a) => studio.aiReviews.list(a.projectId),
    ro,
  );
  tool(
    'ai_review_run',
    "Review the screenplay (before the cast is made), the cast's references (before they are locked), the storyboard (before any video) or the cut (every take watched whole, every scene's review, before export) with the AI reviewer; with settings.review.autoRevise it applies its own fixes and reviews again up to settings.review.maxRounds, and on autopilot a pass approves the stage gate. Returns {job}; use job_wait, then ai_review_get.",
    { projectId: PROJECT, stage: STAGE },
    (a, actor) => studio.aiReviews.run(actor, a.projectId, a.stage),
  );
  tool(
    'ai_review_apply',
    "Apply an AI review recommendation's action: revise_scene / revise_outline (the writer rewrites it), redraw_board (revises the shot and draws its frame again), replan_scene (plans the scene again and draws its frames), regenerate_refs (draws a character's or element's references again) or regenerate_shot (generates a shot of the cut again; its take replaces the old one only when it passes every check). Returns {review, job}; review again afterwards.",
    { projectId: PROJECT, stage: STAGE, recommendationId: z.string() },
    (a, actor) => studio.aiReviews.apply(actor, a.projectId, a.stage, a.recommendationId),
  );
  tool(
    'ai_review_dismiss',
    'Dismiss an AI review recommendation.',
    { projectId: PROJECT, stage: STAGE, recommendationId: z.string() },
    (a, actor) => studio.aiReviews.dismiss(actor, a.projectId, a.stage, a.recommendationId),
  );
  tool(
    'ai_review_override',
    "Continue anyway: the stage's gate accepts a review that did not pass, for the screenplay or frames as they are now (an approval; agents need settings.approvals.allowAgents).",
    { projectId: PROJECT, stage: STAGE, note: z.string().max(1000).default('') },
    (a, actor) => studio.aiReviews.override(actor, a.projectId, a.stage, a.note),
  );
  tool(
    'clip_storyboard',
    "Storyboard one production scene before its video (job clip.storyboard): its frames drawn, reviewed by the vision model (fixes and rounds), and approved when the review passes. The review is the clip's `boardReview`.",
    { projectId: PROJECT, clipId: z.string() },
    (a, actor) => studio.storyboard.storyboardClip(actor, a.projectId, a.clipId),
  );
  tool(
    'clip_board_review_override',
    "Continue anyway: a production scene's storyboard review that did not pass is accepted for the frames as they are now (an approval); resume the batch afterwards.",
    { projectId: PROJECT, clipId: z.string(), note: z.string().max(1000).default('') },
    (a, actor) => studio.storyboard.overrideBoardReview(actor, a.projectId, a.clipId, a.note),
  );
  tool(
    'takes_watch',
    'Watch takes whole from their stored videos (job takes.watch): the vision model watches each from its first frame to its last and scores motion, physics, action, camera and identity; a take watched already is left alone. Without takes, every take of the cut.',
    {
      projectId: PROJECT,
      takes: z.array(z.object({ clipId: z.string(), shotId: z.string(), takeId: z.string() })).optional(),
    },
    (a, actor) => studio.aiReviews.watchTakes(actor, a.projectId, a.takes),
  );
  tool(
    'project_insights',
    "The project's run at a glance (docs/design/observability.md#insights): usage and estimated cost by model and job kind, job times, queue waits and failures, take quality (first-try pass rate, attempts, unverified, overridden, quality failures), the characters who fail most, feedback scores and the latest retrospective.",
    { projectId: PROJECT },
    (a) => studio.insights.insights(a.projectId),
    ro,
  );
  tool(
    'watermark_detect',
    'Detect the invisible watermark and read the C2PA Content Credentials of a video (https/data URI, or a project media path).',
    { uri: z.string().optional(), projectId: z.string().optional(), mediaPath: z.string().optional() },
    async (a) => {
      const tmp = studio.deps.media.tmp('mp4');
      try {
        if (a.uri) await studio.deps.media.downloadTo(a.uri, tmp);
        else if (a.projectId && a.mediaPath) {
          const res = await studio.deps.media.stream(a.projectId, a.mediaPath);
          if (!res) throw new Error('media not found');
          const { createWriteStream } = await import('node:fs');
          const { pipeline } = await import('node:stream/promises');
          await pipeline(res.stream, createWriteStream(tmp));
        } else throw new Error('pass uri, or projectId and mediaPath');
        return await studio.detectWatermark(tmp);
      } finally {
        await rm(tmp, { force: true });
      }
    },
    ro,
  );

  // History and jobs
  tool(
    'history_log',
    'Commit history (optionally for one document path).',
    {
      projectId: PROJECT,
      path: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional(),
      before: z.string().optional(),
    },
    (a) => studio.history.log(a.projectId, a),
    ro,
  );
  tool(
    'history_show',
    'One commit.',
    { projectId: PROJECT, commit: z.string() },
    (a) => studio.history.show(a.projectId, a.commit),
    ro,
  );
  tool(
    'history_diff',
    'Diff two commits (JSON-pointer operations per document).',
    { projectId: PROJECT, from: z.string().optional(), to: z.string() },
    (a) => studio.history.diff(a.projectId, a.from ?? null, a.to),
    ro,
  );
  tool(
    'history_restore',
    'Restore the project or some documents from a commit (creates a new commit).',
    { projectId: PROJECT, commit: z.string(), paths: z.array(z.string()).optional() },
    (a, actor) => studio.history.restore(actor, a.projectId, a.commit, a.paths),
  );
  tool(
    'branch_list',
    'List branches.',
    { projectId: PROJECT },
    (a) => studio.history.branches(a.projectId),
    ro,
  );
  tool(
    'branch_create',
    'Create a branch (from HEAD or a commit).',
    { projectId: PROJECT, name: z.string(), from: z.string().optional() },
    (a, actor) => studio.history.createBranch(actor, a.projectId, a.name, a.from),
  );
  tool(
    'branch_switch',
    'Switch the checked-out branch.',
    { projectId: PROJECT, name: z.string() },
    (a, actor) => studio.history.switchBranch(actor, a.projectId, a.name),
  );
  tool(
    'tag_create',
    'Tag a commit as a milestone.',
    { projectId: PROJECT, name: z.string(), commit: z.string().optional(), message: z.string().optional() },
    (a, actor) => studio.history.createTag(actor, a.projectId, a.name, a.commit, a.message),
  );
  tool(
    'job_list',
    'List jobs.',
    {
      projectId: PROJECT,
      status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']).optional(),
    },
    async (a) => studio.deps.jobs.list(a.projectId, { status: a.status }),
    ro,
  );
  tool(
    'job_get',
    'One job.',
    { projectId: PROJECT, jobId: z.string() },
    async (a) => studio.deps.jobs.get(a.projectId, a.jobId),
    ro,
  );
  tool('job_cancel', 'Cancel a job and its children.', { projectId: PROJECT, jobId: z.string() }, (a) =>
    studio.deps.jobs.cancel(a.projectId, a.jobId),
  );
  tool(
    'job_wait',
    'Wait until a job finishes (or the timeout passes) and return it.',
    { projectId: PROJECT, jobId: z.string(), timeoutSec: z.number().min(1).max(120).optional() },
    async (a) => {
      studio.deps.jobs.get(a.projectId, a.jobId);
      return studio.deps.jobs.wait(a.jobId, (a.timeoutSec ?? 60) * 1000);
    },
    ro,
  );

  // Frontend control
  tool(
    'ui_sessions',
    'Open browser tabs you may see (your own, and those on projects you may read, showing only those projects), with what each user is looking at.',
    { projectId: z.string().optional() },
    async (a) => studio.ui.sessions(a.projectId),
    ro,
  );
  tool(
    'ui_navigate',
    "Navigate the user's browser to a project view.",
    {
      projectId: PROJECT,
      view: ViewSchema,
      params: z.record(z.string(), z.string()).optional(),
      sessionId: z.string().optional(),
    },
    (a, actor) => studio.ui.navigate(actor, a.projectId, a.view, a.params, a.sessionId),
  );
  tool(
    'ui_focus',
    'Scroll to and highlight an entity in the browser.',
    { projectId: PROJECT, kind: FocusKindSchema, id: z.string(), sessionId: z.string().optional() },
    (a, actor) => studio.ui.focus(actor, a.projectId, { kind: a.kind, id: a.id }, a.sessionId),
  );
  tool(
    'ui_notify',
    'Show a toast in the browser: in the tabs on projectId, or without one in your own tabs.',
    {
      message: z.string().max(2000),
      level: z.enum(['info', 'success', 'warning', 'error']).optional(),
      projectId: z.string().optional(),
      sessionId: z.string().optional(),
    },
    (a, actor) => studio.ui.notify(actor, a.message, a.level, a.projectId, a.sessionId),
  );
  tool(
    'ui_player',
    'Control the editor preview player.',
    {
      projectId: PROJECT,
      action: z.enum(['play', 'pause', 'seek']),
      time: z.number().min(0).optional(),
      sessionId: z.string().optional(),
    },
    (a, actor) => studio.ui.player(actor, a.projectId, a.action, a.time, a.sessionId),
  );

  // Resources
  // Performance-driven animation (docs/design/performance.md)
  tool(
    'performance_model',
    "The model performance takes use, if the gateway has one: a shot whose motionReference has mode 'performance' (a video of a person acting, set with shot_update) is acted by the characters on it.",
    { projectId: PROJECT },
    (a) => studio.performance.model(a.projectId),
    ro,
  );

  // Semantic media search (docs/design/search.md)
  tool(
    'media_search',
    'Find takes, footage, stills and references by what they show ("close-ups of Mira at night"): the best frame of each file with its time, caption and source. Index the project first (search_index).',
    {
      projectId: PROJECT,
      query: z.string().min(1).max(500),
      kinds: z.array(SearchKindSchema).min(1).optional().describe('take, resource, reference; default all'),
      limit: z.number().int().min(1).max(100).optional(),
    },
    (a) =>
      studio.search.search(
        a.projectId,
        SearchQuerySchema.parse({ q: a.query, kinds: a.kinds, limit: a.limit }),
      ),
    ro,
  );
  tool(
    'search_index',
    "Index the project's new takes, footage, stills and references for search (frames described by the vision model); returns the job.",
    { projectId: PROJECT },
    (a, actor) => studio.search.index(actor, a.projectId),
  );
  tool(
    'search_status',
    'The search index: frames indexed and waiting, the mode (semantic or words) and the running index job.',
    { projectId: PROJECT },
    (a) => studio.search.status(a.projectId),
    ro,
  );

  // Studio settings (docs/design/settings.md#surfaces): administrators only, the same service as the Settings page
  const settingsService = () => {
    if (!studio.settings) throw new Error('settings are not available');
    return studio.settings;
  };
  tool(
    'settings_get',
    "The studio's settings (docs/design/settings.md): every setting by its environment variable with its value (secrets masked), where it comes from (env, settings, default) and whether the environment locks it; where projects are stored and whether mm-gateway is connected. Administrators only.",
    {},
    async () => settingsService().view(currentPrincipal()),
    ro,
  );
  tool(
    'settings_update',
    'Change studio settings by environment variable name (a string sets, null clears back to the default; omitted keys keep their value). Validated like the environment; applied at once by reloading the studio (running jobs resume). Settings set in the environment cannot be changed (setting_locked). Administrators only.',
    { values: z.record(z.string(), z.string().nullable()) },
    async (a) => settingsService().update(currentPrincipal(), SettingsUpdateInputSchema.parse(a)),
  );

  // Project files (docs/design/browser-storage.md#project-files-export-and-import)
  tool(
    'project_export',
    'A download URL of the project as a project file (.rideo: a tar of its documents, history and media) to keep a copy or move it to another studio or browser. Fetch it with your token.',
    { projectId: PROJECT },
    async (a) => {
      await studio.deps.projects.existing(a.projectId);
      return {
        url: `${studio.config.publicUrl}/api/projects/${a.projectId}/export`,
        format: 'rideo-project (POSIX tar)',
      };
    },
    ro,
  );
  tool(
    'project_import',
    'Import a project file (.rideo) from an http(s) URL the server can download. mode: new (default; fails with conflict when the project is already here), replace (the existing one goes to the trash), copy (a new id and a copied history). Returns {id, title, kind, mode, files, skipped}.',
    {
      url: z.string().url().describe('http(s) URL of the .rideo file'),
      mode: z.enum(['new', 'replace', 'copy']).optional(),
    },
    async (a, actor) => {
      if (!/^https?:\/\//i.test(a.url)) throw invalid('an http:// or https:// URL');
      const tmp = studio.deps.media.tmp('tar');
      try {
        await studio.deps.media.downloadTo(a.url, tmp);
        return await studio.bundles.import(actor, tmp, a.mode ?? 'new');
      } finally {
        await rm(tmp, { force: true });
      }
    },
  );

  // The studio library (docs/design/library.md#surfaces): the LibraryService REST calls too; no tool uploads bytes
  tool(
    'library_list',
    "The studio library: characters, elements (places, props, styles), resources and the director's desk's 3D sets, props and figures that the studio's projects share, in versions. Summaries with their current version (3D units: its unit file's sha256, size, actor kind and height). Filter by kinds, kind, tag or words (q); archived: true lists archived items too; pages of limit items, the next one from cursor (the answer's next).",
    LibraryListInputSchema.shape,
    async (a) => studio.library.list(LibraryListInputSchema.parse(a)),
    ro,
  );
  tool(
    'library_get',
    "A library item with its history (every version: number, digest, note, who made it and when, its rev for library_update's expectedRev); with version, also that version's manifest (its snapshot and files).",
    {
      itemId: z.string().describe('Library item id (lib_…)'),
      version: z.number().int().min(1).max(1000).optional(),
    },
    async (a) => ({
      item: await studio.library.get(a.itemId),
      ...(a.version ? { version: await studio.library.version(a.itemId, a.version) } : {}),
    }),
    ro,
  );
  tool(
    'library_update',
    "Change a library item (its owner or an admin): name, description, tags, the current version (the one Use in project takes; projects keep theirs), archived (hidden from pickers, still served). expectedRev: the item's rev as you read it (library_conflict when it changed meanwhile).",
    {
      itemId: z.string().describe('Library item id (lib_…)'),
      expectedRev: z.number().int().min(1).optional(),
      ...LibraryItemPatchSchema.shape,
    },
    (a, actor) => {
      const { itemId, expectedRev, ...patch } = a;
      return studio.library.update(actor, itemId, LibraryItemPatchSchema.parse(patch), expectedRev);
    },
  );
  tool(
    'library_uses',
    "Where a library item is used: the projects you may read, each with its uses (library links, 3D pins, what the clips' stored desk states use) and the version each uses. incomplete: a project could not be read, or projects live in browsers.",
    { itemId: z.string().describe('Library item id (lib_…)') },
    async (a) => studio.library.uses(a.itemId),
    ro,
  );
  tool(
    'library_save',
    'Save a character, element or resource of the project to the studio library: a new item, or a new version of the item it is linked to (itemId for another; newItem for a new one, whatever itemId says). Its approved references and files are copied into the library and the entity is linked (one commit). A real person needs acknowledgeConsent (consent_required otherwise); basedOn: the version it was made from (library_conflict when the item has a later one); unchanged when nothing changed since the current version. A resource is kept under the type an upload of it would get: an image as the PNG, JPEG, WebP, GIF, BMP or TIFF its bytes are (its project resource takes that type too), a video or a sound under one type of its kind; anything else, an SVG among them, is a validation_error.',
    { projectId: PROJECT, ...LibrarySaveInputSchema.shape },
    (a, actor) => {
      const { projectId, ...input } = a;
      return studio.library.save(actor, projectId, LibrarySaveInputSchema.parse(input));
    },
  );
  tool(
    'library_apply',
    "Apply a library version to the project (one commit): without target, Use in project (a new character or element keeping the library's id and seed, or a new resource); with a target, update or link it (its lock relocked: the version kept when its identity is unchanged, else raised, takes made with the old identity go stale), or pin a 3D unit on it (a set on a location, a prop on a prop, a figure on a character). replacePin: false refuses to re-point another item's pin, whether by a pin or by a version that carries one. dryRun answers the plan only. conflict (exists, name, pinned, archived), forbidden when the plan lists approved clips and you are no director, consent_required for a real person without acknowledgeConsent.",
    { projectId: PROJECT, ...LibraryApplyInputSchema.shape },
    (a, actor) => {
      const { projectId, ...input } = a;
      return studio.library.apply(actor, projectId, LibraryApplyInputSchema.parse(input));
    },
  );
  tool(
    'library_detach',
    "Unlink an entity from the library (what: library; it stays as it is, the project's own) or remove its 3D pin (what: deskUnit; its scenes go back to the words at their next Update shots). One commit.",
    { projectId: PROJECT, ...LibraryDetachInputSchema.shape },
    (a, actor) => {
      const { projectId, ...input } = a;
      return studio.library.detach(actor, projectId, LibraryDetachInputSchema.parse(input));
    },
  );
  tool(
    'library_status',
    "The project's library links and 3D pins, each current, behind (a newer version is current), ahead or missing (not in this studio's library), and whether a linked entity was edited here since its version.",
    { projectId: PROJECT },
    async (a) => studio.library.status(a.projectId),
    ro,
  );

  // Brand kits (docs/design/brand-kits.md)
  tool(
    'brand_kits_list',
    "The studio's brand kits: colors, fonts, logo, bumpers, the brand bug and lower-third templates (files are added in the studio).",
    {},
    async () => studio.brand.list(),
    ro,
  );
  tool(
    'brand_kit_create',
    'Create a brand kit: a name, colors ({text, accent, box, boxOpacity}), the bug ({enabled, corner, size, opacity, margin}) and lower-third templates.',
    BrandKitInputSchema.shape,
    (a, actor) => studio.brand.create(actor, BrandKitInputSchema.parse(a)),
  );
  tool(
    'brand_kit_update',
    'Change a brand kit (its author or an admin): name, colors, bug, lower-third templates.',
    { kitId: z.string(), ...BrandKitInputSchema.partial().shape },
    (a, actor) => {
      const { kitId, ...rest } = a;
      return studio.brand.update(actor, kitId, BrandKitInputSchema.partial().parse(rest));
    },
  );
  tool(
    'project_brand',
    "Apply a brand kit to a project (its files are copied into the project's media; null removes the brand); returns the project's brand.",
    { projectId: PROJECT, kitId: z.string().nullable() },
    (a, actor) => studio.brand.apply(actor, a.projectId, a.kitId),
  );

  // Agents: recipes and many things at once (docs/design/agents.md)
  tool(
    'batch_variations',
    'Variations of every shot of a clip (or of the listed shots): 2–4 new takes per shot to compare and pick from (jobs).',
    {
      projectId: PROJECT,
      clipId: z.string(),
      shotIds: z.array(z.string()).max(100).optional(),
      count: z.number().int().min(2).max(4).default(2),
    },
    (a, actor) =>
      studio.clips.batchVariations(actor, a.projectId, a.clipId, { shotIds: a.shotIds, count: a.count }),
  );
  tool(
    'voices_cast',
    'Cast every speaking character without a voice: voice candidates are designed; with pick the first is chosen, with lock the voice is locked (job; tts_unavailable without a speech model).',
    {
      projectId: PROJECT,
      characterIds: z.array(z.string()).max(100).optional(),
      pick: z.boolean().optional(),
      lock: z.boolean().optional(),
    },
    (a, actor) =>
      studio.voices.cast(actor, a.projectId, { characterIds: a.characterIds, pick: a.pick, lock: a.lock }),
  );
  tool(
    'recipes_list',
    "The studio's recipes, built-in ones first: named sequences of tool calls with parameters (docs/design/agents.md#recipes).",
    {},
    async () => studio.recipes.list(),
    ro,
  );
  tool(
    'recipe_create',
    "Save a recipe for the studio: a name, parameters ({name, type: string|number|boolean|id|ids, required?, default?}) and steps ({tool, args with {{param}}, {{item}} or {{steps.N.path}} placeholders, forEach?: \"{{listParam}}\", wait?: true to wait for the jobs a step starts}). A recipe acts only on the project it runs in: every step's tool takes a projectId and the step gives it {{projectId}}; a tool that takes none (project_list, project_create, settings_update, recipe_delete, …) may not be a step, and a projectId left out, written out, or filled in with another project by a parameter or an earlier step's result is refused (validation_error naming the step) when the recipe is saved, run or reaches that step. A step may not be recipe_run, nor a library tool but library_status (not library_list, library_get, library_uses, library_save, library_update, library_apply or library_detach): a recipe's job runs without its caller's library permissions and would read and change the library as the studio, so call those directly; library_status, which reads only the run's project, may be a step.",
    RecipeInputSchema.shape,
    (a, actor) => studio.recipes.create(actor, RecipeInputSchema.parse(a)),
  );
  tool(
    'recipe_delete',
    'Delete a recipe of the studio (its author or an admin).',
    { recipeId: z.string() },
    async (a, actor) => {
      await studio.recipes.remove(actor, a.recipeId);
      return { ok: true };
    },
    { destructiveHint: true },
  );
  tool(
    'recipe_run',
    'Run a recipe on a project with its parameters: a recipe.run job that runs the steps in order on that project alone (job_wait for the outcome of every step).',
    { projectId: PROJECT, recipeId: z.string(), params: z.record(z.string(), z.unknown()).optional() },
    (a, actor) => studio.recipes.run(actor, a.projectId, a.recipeId, a.params ?? {}),
  );

  // NLE interchange (docs/design/interchange.md)
  tool(
    'interchange_export',
    'The cut (or the animatic) as an NLE file whose clips point at the originals on WebDAV: otio (OpenTimelineIO), fcpxml (Final Cut Pro), xml (Final Cut Pro 7 XML for Premiere and Resolve) or edl (CMX 3600). mediaBase is where the WebDAV root is on the editing machine (e.g. file:///Volumes/dav/rideo); the default is its URL.',
    {
      projectId: PROJECT,
      format: z.enum(['otio', 'fcpxml', 'xml', 'edl']),
      mediaBase: z.string().max(1000).optional(),
      source: z.enum(['timeline', 'animatic']).optional(),
    },
    (a) => studio.interchange.export(a.projectId, a.format, { mediaBase: a.mediaBase, source: a.source }),
    ro,
  );
  tool(
    'interchange_import',
    'Replace the cut with an OpenTimelineIO timeline (the JSON object or its text), e.g. one re-edited in an NLE: clips find their media by Rideo metadata, URL or file name; returns what could not be placed.',
    { projectId: PROJECT, otio: z.union([z.string().max(50_000_000), z.record(z.string(), z.unknown())]) },
    (a, actor) => {
      let doc: unknown = a.otio;
      if (typeof doc === 'string') {
        try {
          doc = JSON.parse(doc);
        } catch {
          throw invalid('otio is not JSON');
        }
      }
      return studio.interchange.import(actor, a.projectId, doc);
    },
  );

  // Review and approvals (docs/design/review.md)
  tool(
    'comments_list',
    'Review comments of a project: timecoded notes and drawings on takes and exports, with replies; filter by status (open, resolved) and target (docs/design/review.md#comments).',
    {
      projectId: PROJECT,
      status: z.enum(['open', 'resolved']).optional(),
      target: CommentTargetSchema.optional(),
    },
    (a) => studio.review.comments(a.projectId, { status: a.status, target: a.target }),
    ro,
  );
  tool(
    'comment_create',
    'Comment on a take or an export, optionally at a time (seconds) and with a drawing (shapes in 0–1 frame coordinates); @name mentions notify members.',
    {
      projectId: PROJECT,
      target: CommentTargetSchema,
      at: z.number().nonnegative().nullable().optional(),
      annotation: AnnotationSchema.nullable().optional(),
      body: z.string().min(1).max(4000),
    },
    (a, actor) =>
      studio.review.createComment(actor, a.projectId, {
        target: a.target,
        at: a.at,
        annotation: a.annotation,
        body: a.body,
      }),
  );
  tool(
    'comment_reply',
    'Reply to a review comment (e.g. to say how a note was addressed).',
    { projectId: PROJECT, commentId: z.string(), body: z.string().min(1).max(4000) },
    (a, actor) => studio.review.reply(actor, a.projectId, a.commentId, a.body),
  );
  tool(
    'comment_resolve',
    'Resolve a review comment once it is addressed (or reopen it with status "open").',
    { projectId: PROJECT, commentId: z.string(), status: z.enum(['open', 'resolved']).default('resolved') },
    (a, actor) => studio.review.setStatus(actor, a.projectId, a.commentId, a.status),
  );
  tool(
    'reviews_list',
    'Reviews of a project: what they ask about, the gate they decide, decisions and status.',
    { projectId: PROJECT },
    async (a) =>
      (await studio.review.reviews(a.projectId)).map(({ link, ...r }) => ({ ...r, hasLink: !!link })),
    ro,
  );
  tool(
    'review_create',
    'Ask for a review of an export or a clip (its selected takes), optionally deciding a workflow gate and with a share link for outside reviewers (the URL is returned once).',
    {
      projectId: PROJECT,
      title: z.string().min(1).max(200),
      target: ReviewTargetSchema,
      gate: z.string().max(100).nullable().optional(),
      required: z.number().int().min(1).max(50).optional(),
      link: z
        .object({ expiresInDays: z.number().int().min(1).max(365).optional() })
        .nullable()
        .optional(),
    },
    async (a, actor) => {
      const r = await studio.review.createReview(actor, a.projectId, a);
      const { link, ...review } = r.review;
      return { review: { ...review, hasLink: !!link }, url: r.url };
    },
  );
  tool(
    'review_decide',
    'Approve a review or ask for changes, with a note.',
    {
      projectId: PROJECT,
      reviewId: z.string(),
      decision: z.enum(['approve', 'changes']),
      note: z.string().max(2000).optional(),
    },
    (a, actor) =>
      studio.review.decide(actor, a.projectId, a.reviewId, { decision: a.decision, note: a.note }),
  );
  // Public links (docs/design/public-links.md)
  tool(
    'links_list',
    "Public links of a project: what each shows (a take, a resource, an export), a person's share or a job's link to a model, who made it, when it expires or was revoked; never the secret.",
    { projectId: PROJECT },
    (a) => studio.links.list(a.projectId),
    ro,
  );
  tool(
    'link_create',
    "A public link to one file of the project: a take's video, a resource or an export, for someone or something outside the studio (a reference video for a model that reads videos from a URL, as HappyWan does). Anyone with the URL can download the file until it expires (expiresInDays, 1 to 365) or is revoked; the URL is returned once.",
    {
      projectId: PROJECT,
      target: PublicLinkTargetSchema,
      expiresInDays: z.number().int().min(1).max(365).optional(),
    },
    (a, actor) =>
      studio.links.create(actor, a.projectId, { target: a.target, expiresInDays: a.expiresInDays }),
  );
  tool(
    'link_revoke',
    'Revoke a public link: its URL opens nothing from then on.',
    { projectId: PROJECT, linkId: z.string() },
    (a, actor) => studio.links.revoke(actor, a.projectId, a.linkId),
    { destructiveHint: true },
  );
  tool(
    'notifications_list',
    'Notifications of the person the agent acts for: mentions, replies, decisions and gates approved through reviews.',
    { limit: z.number().int().min(1).max(500).optional() },
    async (a) =>
      studio.deps.notifications.list(currentPrincipal()?.user.id ?? studio.config.user.id, a.limit ?? 50),
    ro,
  );

  // Prompts for common jobs, filled with the project's material (docs/design/agents.md#prompts)
  const readable = async (projectId: string) => {
    checkProjectId(projectId);
    await studio.deps.accounts.authorize(
      currentPrincipal() ?? studio.deps.accounts.studioPrincipal(),
      projectId,
      'project.read',
    );
    return (await studio.projects.state(projectId)).docs;
  };
  const prompt = <A extends Record<string, z.ZodString>>(
    name: string,
    title: string,
    description: string,
    argsSchema: A,
    text: (docs: Awaited<ReturnType<typeof readable>>, args: { [K in keyof A]: string }) => string,
  ) =>
    server.registerPrompt(name, { title, description, argsSchema }, (async (
      args: { [K in keyof A]: string },
    ) => {
      const docs = await readable((args as unknown as { projectId: string }).projectId);
      return {
        messages: [{ role: 'user' as const, content: { type: 'text' as const, text: text(docs, args) } }],
      };
    }) as never);
  const P = { projectId: z.string().describe('The project, prj_…') };
  prompt(
    'direct_scene',
    'Direct this scene',
    'Plan, generate and refine the shots of a scene with the directing controls.',
    { ...P, sceneId: z.string().describe('The scene, sc_… (screenplay)') },
    (docs, a) => directScenePrompt(docs, a.sceneId),
  );
  prompt(
    'address_review_notes',
    'Address the review notes',
    'Answer every open review note: change what it asks for, reply and resolve.',
    { ...P, reviewId: z.string().optional().describe('Only the notes of one review') } as never,
    (docs, a) => reviewNotesPrompt(docs, (a as { reviewId?: string }).reviewId || undefined),
  );
  prompt('cast_voices', 'Cast the voices', 'Give every speaking character a locked voice.', P, (docs) =>
    castVoicesPrompt(docs),
  );
  prompt(
    'dub_film',
    'Dub the film',
    'Translate, dub and export a language variant of the cut.',
    { ...P, language: z.string().describe('BCP 47, e.g. es or pt-BR') },
    (docs, a) => dubPrompt(docs, a.language),
  );
  prompt(
    'sound_the_film',
    'Sound the film',
    'Ambiences, effects and music from Freesound and the studio’s audio tools, levelled, listened to and credited.',
    { ...P, sceneId: z.string().optional().describe('Only this scene, sc_…') } as never,
    (docs, a) => soundTheFilmPrompt(docs, (a as { sceneId?: string }).sceneId || undefined),
  );
  prompt(
    'make_variations',
    'Make variations',
    'Generate variations of the shots of a clip, compare them and pick.',
    { ...P, clipId: z.string().describe('The clip, clp_…') },
    (docs, a) => variationsPrompt(docs, a.clipId),
  );

  const json = (uri: URL, value: unknown) => ({
    contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(value, null, 2) }],
  });
  server.registerResource(
    'recipes',
    'rideo://recipes',
    { mimeType: 'application/json', description: "The studio's recipes, built-in ones first" },
    async (uri) => json(uri, await studio.recipes.list()),
  );
  server.registerResource(
    'review-notes',
    new ResourceTemplate('rideo://projects/{projectId}/review-notes', { list: undefined }),
    { mimeType: 'application/json', description: 'Open review threads, by take and export' },
    async (uri, vars) => {
      const docs = await readable(String(vars.projectId));
      const open = Object.values(docs.comments).filter((c) => c.status === 'open');
      const groups = new Map<string, unknown[]>();
      for (const c of open.sort((a, b) => (a.at ?? -1) - (b.at ?? -1))) {
        const key = c.target.kind === 'export' ? `export:${c.target.exportId}` : `take:${c.target.takeId}`;
        groups.set(key, [...(groups.get(key) ?? []), c]);
      }
      return json(
        uri,
        [...groups.entries()].map(([target, threads]) => ({ target, threads })),
      );
    },
  );
  server.registerResource(
    'scene',
    new ResourceTemplate('rideo://projects/{projectId}/scenes/{sceneId}', { list: undefined }),
    {
      mimeType: 'application/json',
      description: 'A scene with its clips, shots, selected takes and their consistency',
    },
    async (uri, vars) => {
      const docs = await readable(String(vars.projectId));
      const scene = docs.screenplay?.scenes.find((s) => s.id === String(vars.sceneId));
      if (!scene) throw new Error(`scene ${String(vars.sceneId)} not found`);
      const clips = sortedClips(docs)
        .filter((c) => c.sceneId === scene.id)
        .map((c) => ({
          id: c.id,
          index: c.index,
          status: c.status,
          shots: [...c.shots]
            .sort((a, b) => a.index - b.index)
            .map((s) => {
              const take = s.takes.find((t) => t.id === s.selectedTakeId);
              return {
                id: s.id,
                index: s.index,
                description: s.description,
                camera: s.camera,
                durationSec: s.durationSec,
                takes: s.takes.length,
                selected: take
                  ? { id: take.id, consistency: take.consistency.status, video: take.video?.path }
                  : null,
              };
            }),
        }));
      return json(uri, { scene, clips });
    },
  );
  server.registerResource(
    'timeline',
    new ResourceTemplate('rideo://projects/{projectId}/timeline', { list: undefined }),
    { mimeType: 'application/json', description: 'The cut: tracks and their items' },
    async (uri, vars) => json(uri, (await readable(String(vars.projectId))).timeline),
  );
  server.registerResource(
    'soundtrack',
    new ResourceTemplate('rideo://projects/{projectId}/soundtrack', { list: undefined }),
    {
      mimeType: 'application/json',
      description:
        'The soundtrack: items with stems, times, sources and credits; scenes; gaps (docs/design/freesound.md)',
    },
    async (uri, vars) => {
      await readable(String(vars.projectId));
      return json(uri, await studio.freesound.soundtrack(String(vars.projectId)));
    },
  );
  server.registerResource(
    'projects',
    'rideo://projects',
    { mimeType: 'application/json', description: 'All projects' },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(await studio.projects.list(), null, 2),
        },
      ],
    }),
  );
  server.registerResource(
    'project-state',
    new ResourceTemplate('rideo://projects/{projectId}/state', { list: undefined }),
    { mimeType: 'application/json', description: 'Project snapshot' },
    async (uri, vars) => {
      await readable(String(vars.projectId));
      return json(uri, summarizeState(await studio.projects.state(String(vars.projectId))));
    },
  );
  server.registerResource(
    'screenplay',
    new ResourceTemplate('rideo://projects/{projectId}/screenplay.md', { list: undefined }),
    { mimeType: 'text/markdown', description: 'Screenplay as Markdown' },
    async (uri, vars) => {
      const docs = await readable(String(vars.projectId));
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: docs.screenplay
              ? renderScreenplayMarkdown(docs.screenplay, docs.characters)
              : '# (no screenplay yet)\n',
          },
        ],
      };
    },
  );
  if (!registries.has(studio)) registries.set(studio, registry);
  return server;
}

const registries = new WeakMap<Studio, Map<string, ToolDef>>();

/** The MCP tools of a studio, for recipes (docs/design/agents.md#recipes). */
export function toolRegistry(studio: Studio): ToolRegistry {
  if (!registries.has(studio)) buildServer(studio);
  return registries.get(studio)!;
}

interface Session {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  lastSeen: number;
  /** Who opened it: later requests must come from the same caller. */
  owner: string;
}

const ownerOf = (p: Principal | null) => (p ? `${p.kind}:${p.token?.id ?? p.user.id}` : 'anonymous');

/** Tools that need more than reading (read-only tools) or editing (the rest). */
const TOOL_PERMISSIONS: Record<string, Permission> = {
  workflow_approve: 'project.approve',
  workflow_reopen: 'project.approve',
  shot_board_approve: 'project.approve',
  storyboard_approve_all: 'project.approve',
  clip_board_review_override: 'project.approve',
  take_override: 'project.approve',
  clip_approve: 'project.approve',
  project_update: 'project.manage',
  project_delete: 'project.manage',
  branch_create: 'project.manage',
  branch_switch: 'project.manage',
  project_access: 'project.manage',
  project_brand: 'project.manage',
  comment_create: 'project.comment',
  comment_reply: 'project.comment',
  comment_resolve: 'project.comment',
  review_decide: 'project.comment',
  review_create: 'project.approve',
  // Making the project's media public is choosing who sees it (docs/design/public-links.md#lifetime-and-permissions)
  link_create: 'project.manage',
  link_revoke: 'project.manage',
};

/** Streamable HTTP MCP endpoint at /mcp with stateful sessions (docs/design/mcp.md). */
export function registerMcp(app: FastifyInstance, studio: Studio): void {
  const sessions = new Map<string, Session>();
  const reaper = setInterval(() => {
    const cutoff = Date.now() - 30 * 60_000;
    for (const [id, s] of sessions) {
      if (s.lastSeen < cutoff) {
        void s.transport.close();
        sessions.delete(id);
      }
    }
  }, 60_000);
  reaper.unref();
  app.addHook('onClose', async () => {
    clearInterval(reaper);
    for (const s of sessions.values()) await s.transport.close().catch(() => undefined);
    sessions.clear();
  });

  const jsonRpcError = (code: number, message: string) => ({
    jsonrpc: '2.0',
    error: { code, message },
    id: null,
  });

  app.post('/mcp', async (req, reply) => {
    const sid = req.headers['mcp-session-id'];
    let session = typeof sid === 'string' ? sessions.get(sid) : undefined;
    if (!session) {
      if (typeof sid === 'string') return reply.code(404).send(jsonRpcError(-32001, 'Unknown MCP session'));
      if (!isInitializeRequest(req.body))
        return reply.code(400).send(jsonRpcError(-32000, 'Send an initialize request first'));
      const server = buildServer(studio);
      const created: Session = {
        server,
        owner: ownerOf((req as AuthedRequest).principal ?? null),
        lastSeen: Date.now(),
        transport: new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            sessions.set(id, created);
          },
        }),
      };
      created.transport.onclose = () => {
        if (created.transport.sessionId) sessions.delete(created.transport.sessionId);
      };
      await server.connect(created.transport);
      session = created;
    }
    if (session.owner !== ownerOf((req as AuthedRequest).principal ?? null))
      return reply.code(403).send(jsonRpcError(-32003, 'This MCP session belongs to another caller'));
    session.lastSeen = Date.now();
    reply.hijack();
    await session.transport.handleRequest(req.raw, reply.raw, req.body);
  });

  const streamOrEnd = async (
    req: import('fastify').FastifyRequest,
    reply: import('fastify').FastifyReply,
  ) => {
    const sid = req.headers['mcp-session-id'];
    const session = typeof sid === 'string' ? sessions.get(sid) : undefined;
    if (!session) return reply.code(404).send(jsonRpcError(-32001, 'Unknown MCP session'));
    if (session.owner !== ownerOf((req as AuthedRequest).principal ?? null))
      return reply.code(403).send(jsonRpcError(-32003, 'This MCP session belongs to another caller'));
    session.lastSeen = Date.now();
    reply.hijack();
    await session.transport.handleRequest(req.raw, reply.raw);
  };
  app.get('/mcp', streamOrEnd);
  app.delete('/mcp', streamOrEnd);
}
