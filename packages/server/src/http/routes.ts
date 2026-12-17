import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  AddElementReferenceInputSchema,
  AddReferenceInputSchema,
  AnimaticInputSchema,
  ApproveInputSchema,
  AssembleInputSchema,
  AudioMatchInputSchema,
  BatchVariationsInputSchema,
  BoardApproveInputSchema,
  BUNDLE_MIME,
  BundleImportModeSchema,
  CharacterInputSchema,
  CharacterUpdateInputSchema,
  ClipReviewInputSchema,
  CloneVoiceInputSchema,
  ConsentInputSchema,
  CreateProjectInputSchema,
  DESK_STATE_MAX_BYTES,
  DescribeCharacterInputSchema,
  ElementInputSchema,
  ElementReferenceViewSchema,
  ElementUpdateInputSchema,
  ExportInputSchema,
  FreesoundImportInputSchema,
  FreesoundKindSchema,
  FreesoundPageInputSchema,
  FreesoundPlaceInputSchema,
  FreesoundSearchInputSchema,
  GenerateElementRefsInputSchema,
  GenerateRefsInputSchema,
  ImportScreenplayInputSchema,
  INTERCHANGE_FORMAT_IDS,
  JobStatusSchema,
  LanguageCodeSchema,
  LocalizeInputSchema,
  MaskInputSchema,
  MusicInputSchema,
  OverrideInputSchema,
  OverrideNoteSchema,
  PrevizStageInputSchema,
  RecipeInputSchema,
  RecipeRunInputSchema,
  ReferenceViewSchema,
  ReopenInputSchema,
  ReorderShotsInputSchema,
  ResourceInputSchema,
  RestoreInputSchema,
  ScoreInputSchema,
  ScreenplayPatchInputSchema,
  SelectTakeInputSchema,
  SelectVoiceInputSchema,
  ShotRecutInputSchema,
  ShotUpdateInputSchema,
  SoundCreateInputSchema,
  SoundEditsInputSchema,
  SoundPlaceInputSchema,
  SoundRefineInputSchema,
  SoundReviewInputSchema,
  SoundUpdateInputSchema,
  StoryboardGenerateInputSchema,
  SuggestionDecisionsInputSchema,
  TakeEditInputSchema,
  TakeExtendInputSchema,
  TakesOverrideInputSchema,
  TakesWatchInputSchema,
  TelemetryInputSchema,
  TimelineExtendInputSchema,
  TimelineOpBatchesInputSchema,
  TimelineOpsInputSchema,
  TranslationUpdateInputSchema,
  UpdateProjectInputSchema,
  UploadMetaSchema,
  VariationsInputSchema,
  VoicesCastInputSchema,
} from '@rideo/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AiReviewService } from '../domain/ai-review';
import { DeskStateConflictError } from '../domain/desk';
import { soundCatalog } from '../domain/sounds';
import type { Detection, Studio } from '../domain/studio';
import { AppError, invalid } from '../errors';
import type { AuthedRequest } from './auth-routes';

/** A project route's `:id`, as the handlers read it (the app's permission hook checks it first, with this). */
export const IdParam = z.object({ id: z.string().regex(/^prj_[0-9a-z]{10,32}$/) });

/** Query-string numbers as numbers (the schemas validate them). */
function numbers(query: unknown, keys: string[]): Record<string, unknown> {
  const q = { ...((query ?? {}) as Record<string, unknown>) };
  for (const k of keys) if (typeof q[k] === 'string' && q[k] !== '') q[k] = Number(q[k]);
  return q;
}

/** `GET /api/freesound/search`'s query as the search input (docs/design/freesound.md#surfaces). */
export function freesoundSearchQuery(query: unknown): Record<string, unknown> {
  const q = numbers(query, ['minSec', 'maxSec', 'bpmMin', 'bpmMax', 'page', 'pageSize']);
  if (typeof q.licenses === 'string')
    q.licenses = q.licenses
      .split(',')
      .map((l) => l.trim())
      .filter(Boolean);
  if (q.loopable === 'true' || q.loopable === 'false') q.loopable = q.loopable === 'true';
  for (const k of Object.keys(q)) if (q[k] === '') delete q[k];
  return q;
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  return schema.parse(value ?? {});
}

interface UploadedFile {
  path: string;
  filename: string;
  mime: string;
}

/** Multipart upload: file parts by field name (first one wins) and text fields. Callers remove the files. */
async function receiveUpload(
  studio: Studio,
  req: FastifyRequest,
  limits?: { fileSize: number },
): Promise<{
  file: UploadedFile | null;
  files: Record<string, UploadedFile>;
  fields: Record<string, string>;
}> {
  if (!req.isMultipart()) return { file: null, files: {}, fields: {} };
  const fields: Record<string, string> = {};
  const files: Record<string, UploadedFile> = {};
  try {
    for await (const part of req.parts(limits ? { limits } : undefined)) {
      if (part.type === 'file') {
        if (files[part.fieldname]) {
          part.file.resume();
          continue;
        }
        const path = studio.deps.media.tmp(extname(part.filename).slice(1) || 'bin');
        files[part.fieldname] = { path, filename: part.filename, mime: part.mimetype };
        await pipeline(part.file, createWriteStream(path));
        if (part.file.truncated) throw invalid('upload exceeds the size limit');
      } else {
        fields[part.fieldname] = String(part.value);
      }
    }
  } catch (err) {
    await Promise.all(Object.values(files).map((f) => rm(f.path, { force: true })));
    throw err;
  }
  return { file: files.file ?? null, files, fields };
}

/** What a caller without the API token learns from a detection: no project ids, asset ids or media paths. */
function publicDetection(d: Detection) {
  const { provenance, ...rest } = d;
  return {
    ...rest,
    provenance: provenance
      ? { brand: provenance.brand, asset: { kind: provenance.asset.kind }, createdAt: provenance.createdAt }
      : null,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw invalid('the file is not JSON (OpenTimelineIO files are)');
  }
}

function coalesceHeader(req: FastifyRequest): string | undefined {
  const v = req.headers['x-rideo-coalesce'];
  return typeof v === 'string' && /^[\w:.#/-]{1,120}$/.test(v) ? v : undefined;
}

/**
 * A stored file served as it is (a project's media, a library file): its type is never sniffed into another one, and
 * a browser that opens it as a page runs nothing of it (docs/api/rest.md#projects-and-documents).
 */
export function inertFile(reply: FastifyReply): FastifyReply {
  return reply
    .header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "default-src 'none'; sandbox");
}

/**
 * Streams a project's media file with range support (the studio's player, the guest page of a review, a public link).
 * `headers` replace the defaults (a public link is never cached: docs/design/public-links.md#serving).
 */
export async function sendMedia(
  studio: Studio,
  req: FastifyRequest,
  reply: FastifyReply,
  projectId: string,
  path: string,
  headers: Record<string, string> = {},
) {
  if (!path.startsWith('media/')) throw invalid('not a media path');
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  let r = range
    ? { start: range[1] ? Number(range[1]) : 0, end: range[2] ? Number(range[2]) : undefined }
    : undefined;
  if (range && !range[1] && range[2]) {
    const probe = await studio.deps.media.stream(projectId, path);
    if (!probe) throw new AppError('not_found', `media ${path} not found`);
    probe.stream.destroy();
    r = { start: Math.max(0, probe.size - Number(range[2])), end: probe.size - 1 };
  }
  const res = await studio.deps.media.stream(projectId, path, r);
  if (!res) throw new AppError('not_found', `media ${path} not found`);
  inertFile(reply)
    .header('accept-ranges', 'bytes')
    .header('cache-control', 'private, max-age=31536000, immutable')
    .type(res.mime);
  for (const [k, v] of Object.entries(headers)) reply.header(k, v);
  reply.header('content-length', res.end - res.start + 1);
  if (r) reply.code(206).header('content-range', `bytes ${res.start}-${res.end}/${res.size}`);
  if (req.method === 'HEAD') {
    res.stream.destroy();
    return reply.send();
  }
  return reply.send(res.stream);
}

export function registerRoutes(app: FastifyInstance, studio: Studio): void {
  const actor = () => studio.userActor();
  const pid = (req: FastifyRequest) => parse(IdParam, req.params).id;
  const p = <T>(req: FastifyRequest, key: string): T => (req.params as Record<string, T>)[key]!;

  // Projects and documents
  app.get('/api/projects', async () => studio.projects.list());
  app.post('/api/projects', async (req, reply) =>
    reply.code(201).send(await studio.projects.create(actor(), parse(CreateProjectInputSchema, req.body))),
  );
  app.get('/api/projects/:id/state', async (req) => studio.projects.state(pid(req)));
  app.patch('/api/projects/:id', async (req) =>
    studio.projects.update(actor(), pid(req), parse(UpdateProjectInputSchema, req.body)),
  );
  app.delete('/api/projects/:id', async (req, reply) => {
    await studio.projects.remove(actor(), pid(req));
    return reply.code(204).send();
  });
  app.post('/api/projects/:id/sync', async (req) =>
    studio.projects.sync(pid(req), parse(z.object({ discardInvalid: z.boolean().optional() }), req.body)),
  );
  app.get('/api/projects/:id/docs/*', async (req) => {
    const at = (req.query as { at?: string }).at;
    return studio.projects.getDoc(pid(req), p<string>(req, '*'), at);
  });

  const serveMedia = async (req: FastifyRequest, reply: FastifyReply) =>
    sendMedia(studio, req, reply, pid(req), p<string>(req, '*'));
  // HEAD declared, not derived from GET: a derived HEAD route answers `content-length: 0` for a reply without a body
  app.route({ method: ['GET', 'HEAD'], url: '/api/projects/:id/media/*', handler: serveMedia });

  app.post('/api/projects/:id/uploads', async (req, reply) => {
    const { file, files, fields } = await receiveUpload(studio, req);
    try {
      if (!file) throw invalid('multipart field "file" is required');
      // `meta` is the browser's probe (docs/design/editor.md#media-preparation-uploads); plain fields still work.
      const meta = parse(UploadMetaSchema, {
        ...(fields.kind ? { kind: fields.kind } : {}),
        ...(fields.role ? { role: fields.role } : {}),
        ...(fields.name ? { name: fields.name } : {}),
        ...(fields.meta ? JSON.parse(fields.meta) : {}),
      });
      const resource = await studio.story.addResource(
        actor(),
        pid(req),
        { file: file.path, filename: file.filename, mime: file.mime },
        { kind: meta.kind, role: meta.role, name: meta.name || file.filename },
        { probe: meta.probe, poster: files.poster?.path },
      );
      return reply.code(201).send(resource);
    } finally {
      await Promise.all(Object.values(files).map((f) => rm(f.path, { force: true })));
    }
  });
  app.post('/api/projects/:id/resources', async (req, reply) => {
    const body = parse(ResourceInputSchema, req.body);
    return reply.code(201).send(await studio.story.addResource(actor(), pid(req), { uri: body.uri }, body));
  });

  // Workflow
  app.get('/api/projects/:id/workflow', async (req) => studio.workflow.evaluate(pid(req)));
  app.post('/api/projects/:id/workflow/approve', async (req) =>
    studio.workflow.approve(actor(), pid(req), parse(ApproveInputSchema, req.body).gate),
  );
  app.post('/api/projects/:id/workflow/reopen', async (req) =>
    studio.workflow.reopen(actor(), pid(req), parse(ReopenInputSchema, req.body).stage),
  );

  // Story and cast
  app.post('/api/projects/:id/screenplay/generate', async (req, reply) =>
    reply.code(202).send(
      await studio.story.generateScreenplay(
        actor(),
        pid(req),
        parse(
          z.object({
            prompt: z.string().max(20000).optional(),
            attachmentResourceIds: z.array(z.string()).optional(),
          }),
          req.body,
        ),
      ),
    ),
  );
  app.patch('/api/projects/:id/screenplay', async (req) =>
    studio.story.patchScreenplay(
      actor(),
      pid(req),
      parse(ScreenplayPatchInputSchema, req.body),
      coalesceHeader(req),
    ),
  );
  app.post('/api/projects/:id/screenplay/extend', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.story.extendScreenplay(
          actor(),
          pid(req),
          parse(z.object({ beats: z.number().int().min(1).max(20).optional() }), req.body).beats,
        ),
      ),
  );
  // Screenplay import: Fountain, Final Draft, PDF (docs/design/storyboard.md#screenplay-import)
  app.post('/api/projects/:id/screenplay/import', async (req, reply) => {
    if (req.isMultipart()) {
      const { file, fields } = await receiveUpload(studio, req, { fileSize: 20 * 1024 * 1024 });
      if (!file) throw invalid('multipart field "file" is required');
      try {
        return reply
          .code(201)
          .send(
            await studio.storyboard.importScreenplay(
              actor(),
              pid(req),
              { file: file.path, filename: file.filename, mime: file.mime },
              { replace: fields.replace === 'true' },
            ),
          );
      } finally {
        await rm(file.path, { force: true });
      }
    }
    const body = parse(ImportScreenplayInputSchema, req.body);
    return reply
      .code(201)
      .send(await studio.storyboard.importScreenplay(actor(), pid(req), body, { replace: body.replace }));
  });
  // Storyboard and animatic (docs/design/storyboard.md#surfaces)
  app.post('/api/projects/:id/storyboard/generate', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.storyboard.generate(
          actor(),
          pid(req),
          parse(StoryboardGenerateInputSchema, req.body ?? {}).sceneIds,
        ),
      ),
  );
  app.post('/api/projects/:id/storyboard/approve-all', async (req) =>
    studio.storyboard.approveAll(actor(), pid(req)),
  );
  app.post('/api/projects/:id/storyboard/animatic', async (req) => ({
    animatic: await studio.storyboard.buildAnimatic(
      actor(),
      pid(req),
      parse(AnimaticInputSchema, req.body ?? {}),
    ),
  }));
  // NLE interchange (docs/design/interchange.md#surfaces)
  for (const format of INTERCHANGE_FORMAT_IDS)
    app.get(`/api/projects/:id/interchange.${format}`, async (req, reply) => {
      const q = parse(
        z.object({
          mediaBase: z.string().max(1000).optional(),
          source: z.enum(['timeline', 'animatic']).optional(),
        }),
        req.query,
      );
      const file = await studio.interchange.export(pid(req), format, q);
      return reply
        .type(`${file.mime}; charset=utf-8`)
        .header('content-disposition', `attachment; filename="${file.filename}"`)
        .send(file.content);
    });
  app.post('/api/projects/:id/interchange/import', async (req) => {
    if (req.isMultipart()) {
      const part = await req.file();
      if (!part) throw invalid('send an .otio file');
      const text = (await part.toBuffer()).toString('utf8');
      return studio.interchange.import(actor(), pid(req), parseJson(text));
    }
    return studio.interchange.import(actor(), pid(req), req.body);
  });
  app.get('/api/projects/:id/shotlist.csv', async (req, reply) =>
    reply
      .type('text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="shot-list.csv"')
      .send(await studio.storyboard.shotListCsv(pid(req))),
  );
  app.get('/api/projects/:id/shotlist.pdf', async (req, reply) =>
    reply
      .type('application/pdf')
      .header('content-disposition', 'attachment; filename="shot-list.pdf"')
      .send(await studio.storyboard.shotListPdf(pid(req))),
  );
  app.post('/api/projects/:id/characters', async (req, reply) =>
    reply
      .code(201)
      .send(await studio.story.createCharacter(actor(), pid(req), parse(CharacterInputSchema, req.body))),
  );
  app.patch('/api/projects/:id/characters/:cid', async (req) =>
    studio.story.updateCharacter(
      actor(),
      pid(req),
      p(req, 'cid'),
      parse(CharacterUpdateInputSchema, req.body),
      coalesceHeader(req),
    ),
  );
  app.delete('/api/projects/:id/characters/:cid', async (req, reply) => {
    await studio.story.deleteCharacter(actor(), pid(req), p(req, 'cid'));
    return reply.code(204).send();
  });
  app.post('/api/projects/:id/characters/:cid/references/generate', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.story.generateReferences(
          actor(),
          pid(req),
          p(req, 'cid'),
          parse(GenerateRefsInputSchema, req.body).views,
        ),
      ),
  );
  app.post('/api/projects/:id/characters/:cid/references', async (req, reply) => {
    if (req.isMultipart()) {
      const { file, fields } = await receiveUpload(studio, req);
      if (!file) throw invalid('multipart field "file" is required');
      try {
        const view = fields.view ? ReferenceViewSchema.parse(fields.view) : undefined;
        const consent = fields.consent ? ConsentInputSchema.parse(JSON.parse(fields.consent)) : undefined;
        return reply
          .code(201)
          .send(
            await studio.story.addReference(
              actor(),
              pid(req),
              p(req, 'cid'),
              { file: file.path, filename: file.filename, mime: file.mime },
              { view, consent },
            ),
          );
      } finally {
        await rm(file.path, { force: true });
      }
    }
    const body = parse(AddReferenceInputSchema, req.body);
    return reply
      .code(201)
      .send(await studio.story.addReference(actor(), pid(req), p(req, 'cid'), { uri: body.uri }, body));
  });
  app.patch('/api/projects/:id/characters/:cid/references/:rid', async (req) =>
    studio.story.setReferenceApproval(
      actor(),
      pid(req),
      p(req, 'cid'),
      p(req, 'rid'),
      parse(z.object({ approved: z.boolean() }), req.body).approved,
    ),
  );
  app.delete('/api/projects/:id/characters/:cid/references/:rid', async (req) =>
    studio.story.deleteReference(actor(), pid(req), p(req, 'cid'), p(req, 'rid')),
  );
  app.post('/api/projects/:id/characters/:cid/describe', async (req, reply) => {
    const body = parse(DescribeCharacterInputSchema, req.body);
    return reply
      .code(202)
      .send(
        await studio.story.describeCharacter(actor(), pid(req), p(req, 'cid'), body.resourceId, body.consent),
      );
  });
  app.post('/api/projects/:id/characters/:cid/lock', async (req) =>
    studio.story.lockCharacter(actor(), pid(req), p(req, 'cid')),
  );
  app.post('/api/projects/:id/characters/:cid/unlock', async (req) =>
    studio.story.unlockCharacter(actor(), pid(req), p(req, 'cid')),
  );
  // Voices (docs/design/dialogue.md#surfaces)
  app.post('/api/projects/:id/voices/cast', async (req, reply) =>
    reply.code(202).send(await studio.voices.cast(actor(), pid(req), parse(VoicesCastInputSchema, req.body))),
  );
  // Recipes (docs/design/agents.md#recipes)
  app.get('/api/recipes', async () => studio.recipes.list());
  app.post('/api/recipes', async (req, reply) =>
    reply.code(201).send(await studio.recipes.create(actor(), parse(RecipeInputSchema, req.body))),
  );
  app.delete('/api/recipes/:recipeId', async (req, reply) => {
    await studio.recipes.remove(actor(), p<string>(req, 'recipeId'));
    return reply.code(204).send();
  });
  app.post('/api/projects/:id/recipes/:recipeId/run', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.recipes.run(
          actor(),
          pid(req),
          p<string>(req, 'recipeId'),
          parse(RecipeRunInputSchema, req.body).params,
        ),
      ),
  );
  app.post('/api/projects/:id/characters/:cid/voice/design', async (req, reply) =>
    reply.code(202).send(await studio.voices.design(actor(), pid(req), p(req, 'cid'))),
  );
  app.post('/api/projects/:id/characters/:cid/voice/select', async (req) =>
    studio.voices.select(
      actor(),
      pid(req),
      p(req, 'cid'),
      parse(SelectVoiceInputSchema, req.body).candidateId,
    ),
  );
  app.post('/api/projects/:id/characters/:cid/voice/clone', async (req, reply) => {
    if (req.isMultipart()) {
      const { file, fields } = await receiveUpload(studio, req);
      if (!file) throw invalid('multipart field "file" is required');
      try {
        const consent = fields.consent ? ConsentInputSchema.parse(JSON.parse(fields.consent)) : undefined;
        return reply
          .code(201)
          .send(
            await studio.voices.clone(
              actor(),
              pid(req),
              p(req, 'cid'),
              { file: file.path, filename: file.filename, mime: file.mime },
              consent,
            ),
          );
      } finally {
        await rm(file.path, { force: true });
      }
    }
    const body = parse(CloneVoiceInputSchema, req.body);
    return reply
      .code(201)
      .send(await studio.voices.clone(actor(), pid(req), p(req, 'cid'), { uri: body.uri }, body.consent));
  });
  app.post('/api/projects/:id/characters/:cid/voice/lock', async (req) =>
    studio.voices.lock(actor(), pid(req), p(req, 'cid')),
  );
  app.post('/api/projects/:id/characters/:cid/voice/unlock', async (req) =>
    studio.voices.unlock(actor(), pid(req), p(req, 'cid')),
  );
  // Elements: locations, props and styles (docs/design/elements.md)
  app.post('/api/projects/:id/elements', async (req, reply) =>
    reply
      .code(201)
      .send(await studio.elements.create(actor(), pid(req), parse(ElementInputSchema, req.body))),
  );
  app.patch('/api/projects/:id/elements/:eid', async (req) =>
    studio.elements.update(
      actor(),
      pid(req),
      p(req, 'eid'),
      parse(ElementUpdateInputSchema, req.body),
      coalesceHeader(req),
    ),
  );
  app.delete('/api/projects/:id/elements/:eid', async (req, reply) => {
    await studio.elements.remove(actor(), pid(req), p(req, 'eid'));
    return reply.code(204).send();
  });
  app.post('/api/projects/:id/elements/:eid/references/generate', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.elements.generateReferences(
          actor(),
          pid(req),
          p(req, 'eid'),
          parse(GenerateElementRefsInputSchema, req.body).views,
        ),
      ),
  );
  app.post('/api/projects/:id/elements/:eid/references', async (req, reply) => {
    if (req.isMultipart()) {
      const { file, fields } = await receiveUpload(studio, req);
      if (!file) throw invalid('multipart field "file" is required');
      try {
        const view = fields.view ? ElementReferenceViewSchema.parse(fields.view) : undefined;
        return reply
          .code(201)
          .send(
            await studio.elements.addReference(
              actor(),
              pid(req),
              p(req, 'eid'),
              { file: file.path, filename: file.filename, mime: file.mime },
              { view },
            ),
          );
      } finally {
        await rm(file.path, { force: true });
      }
    }
    const body = parse(AddElementReferenceInputSchema, req.body);
    return reply
      .code(201)
      .send(await studio.elements.addReference(actor(), pid(req), p(req, 'eid'), { uri: body.uri }, body));
  });
  app.patch('/api/projects/:id/elements/:eid/references/:rid', async (req) =>
    studio.elements.setReferenceApproval(
      actor(),
      pid(req),
      p(req, 'eid'),
      p(req, 'rid'),
      parse(z.object({ approved: z.boolean() }), req.body).approved,
    ),
  );
  app.delete('/api/projects/:id/elements/:eid/references/:rid', async (req) =>
    studio.elements.deleteReference(actor(), pid(req), p(req, 'eid'), p(req, 'rid')),
  );
  app.post('/api/projects/:id/elements/:eid/lock', async (req) =>
    studio.elements.lock(actor(), pid(req), p(req, 'eid')),
  );
  app.post('/api/projects/:id/elements/:eid/unlock', async (req) =>
    studio.elements.unlock(actor(), pid(req), p(req, 'eid')),
  );
  app.post('/api/projects/:id/music', async (req, reply) =>
    reply
      .code(202)
      .send(await studio.story.generateMusic(actor(), pid(req), parse(MusicInputSchema, req.body))),
  );

  // Clips, shots, takes
  app.post('/api/projects/:id/clips/plan', async (req, reply) =>
    reply.code(202).send(
      await studio.clips.planClip(
        actor(),
        pid(req),
        parse(z.object({ sceneId: z.string(), generate: z.boolean().optional() }), req.body).sceneId,
        {
          thenGenerate: parse(z.object({ generate: z.boolean().optional() }).passthrough(), req.body)
            .generate,
        },
      ),
    ),
  );
  app.post('/api/projects/:id/clips/:clipId/generate', async (req, reply) =>
    reply.code(202).send(await studio.clips.generateClip(actor(), pid(req), p(req, 'clipId'))),
  );
  // A production scene's storyboard and its review (docs/design/ai-review.md#production-storyboards)
  app.post('/api/projects/:id/clips/:clipId/storyboard', async (req, reply) =>
    reply.code(202).send(await studio.storyboard.storyboardClip(actor(), pid(req), p(req, 'clipId'))),
  );
  app.post('/api/projects/:id/clips/:clipId/board-review/override', async (req) =>
    studio.storyboard.overrideBoardReview(
      actor(),
      pid(req),
      p(req, 'clipId'),
      parse(OverrideNoteSchema, req.body ?? {}).note,
    ),
  );
  // Takes watched whole (docs/design/ai-review.md#takes-watched-whole)
  app.post('/api/projects/:id/takes/watch', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.aiReviews.watchTakes(
          actor(),
          pid(req),
          parse(TakesWatchInputSchema, req.body ?? {}).takes,
        ),
      ),
  );
  app.post('/api/projects/:id/clips/:clipId/review', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.clips.reviewClip(
          actor(),
          pid(req),
          p(req, 'clipId'),
          parse(ClipReviewInputSchema, req.body ?? {}),
        ),
      ),
  );
  app.patch('/api/projects/:id/clips/:clipId/shots/:shotId', async (req) =>
    studio.clips.updateShot(
      actor(),
      pid(req),
      p(req, 'clipId'),
      p(req, 'shotId'),
      parse(ShotUpdateInputSchema, req.body),
    ),
  );
  // The Director's desk stage (docs/design/previz.md#surfaces): every storyboarded scene's previz, or one scene's
  app.post('/api/projects/:id/previz', async (req, reply) =>
    reply.code(202).send(await studio.previz.generate(actor(), pid(req))),
  );
  app.post('/api/projects/:id/clips/:clipId/previz', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.previz.stage(
          actor(),
          pid(req),
          p(req, 'clipId'),
          parse(PrevizStageInputSchema, req.body ?? {}),
        ),
      ),
  );
  // The 3D-Editor's director's desk (docs/design/director-desk.md#surfaces): a clip's brief and the desk's state
  app.get('/api/projects/:id/clips/:clipId/desk-brief', async (req) =>
    studio.desk.brief(pid(req), p(req, 'clipId')),
  );
  app.get('/api/projects/:id/clips/:clipId/desk-state', async (req, reply) => {
    const stored = await studio.desk.state(pid(req), p(req, 'clipId'));
    // none stored: 204, no body, no ETag (a 404 would be an error in the browser's console on every first open)
    if (!stored) return reply.code(204).header('cache-control', 'no-store').send();
    const { deskState, file } = stored;
    return reply
      .type('application/octet-stream')
      .header('content-length', deskState.media.size)
      .header('x-desk-state-format', deskState.format)
      .header('x-desk-state-version', String(deskState.version))
      .header('etag', `"${deskState.media.hash}"`)
      .header('cache-control', 'no-store')
      .send(createReadStream(file));
  });
  app.delete('/api/projects/:id/clips/:clipId/desk-state', async (req, reply) => {
    await studio.desk.clearState(actor(), pid(req), p(req, 'clipId'));
    return reply.code(204).send();
  });
  // A state is bytes: every body reaches the service as a stream, whatever its type, counted there and never parsed
  // or held in memory. The route has no JSON or text parser (it would read and parse a body the service refuses, answer
  // malformed JSON with a 400 and a long one with a 413 of its own, none of them counted or logged): the service
  // refuses any other type with a counted, logged 422 and lets the rest of the body through unread.
  app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_req, payload, done) => done(null, payload));
    scope.put(
      '/api/projects/:id/clips/:clipId/desk-state',
      { bodyLimit: DESK_STATE_MAX_BYTES },
      async (req, reply) => {
        const header = (name: string) => {
          const v = req.headers[name];
          return typeof v === 'string' ? v : undefined;
        };
        const length = header('content-length');
        const body = req.body as NodeJS.ReadableStream | undefined;
        const stream = body && typeof (body as { pipe?: unknown }).pipe === 'function' ? body : req.raw;
        try {
          const deskState = await studio.desk.saveState(actor(), pid(req), p(req, 'clipId'), {
            format: header('x-desk-state-format'),
            version: header('x-desk-state-version'),
            contentType: header('content-type'),
            contentLength: length !== undefined && /^\d+$/.test(length) ? Number(length) : undefined,
            ifMatch: header('if-match'),
            ifNoneMatch: header('if-none-match'),
            replace: header('x-desk-state-replace')?.trim() === '1',
            units: header('x-desk-state-units'),
            body: stream as Readable,
          });
          // the bytes are stored as they came: the state's ETag, which the next write names in If-Match
          reply.header('etag', `"${deskState.media.hash}"`);
          return { deskState };
        } catch (err) {
          // the state that is stored instead, for the client to replace on purpose (none when the clip names none)
          if (err instanceof DeskStateConflictError && err.stored) reply.header('etag', `"${err.stored}"`);
          throw err;
        }
      },
    );
  });
  // A shot cut again from its scene's master take (docs/design/coverage.md#cutting-a-shot-again)
  app.post('/api/projects/:id/clips/:clipId/shots/:shotId/recut', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.clips.recutShot(
          actor(),
          pid(req),
          p(req, 'clipId'),
          p(req, 'shotId'),
          parse(ShotRecutInputSchema, req.body),
        ),
      ),
  );
  // Take edits and extensions (docs/design/take-editing.md)
  app.post('/api/projects/:id/clips/:clipId/shots/:shotId/takes/:takeId/edit', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.clips.editTake(
          actor(),
          pid(req),
          p(req, 'clipId'),
          p(req, 'shotId'),
          p(req, 'takeId'),
          parse(TakeEditInputSchema, req.body),
        ),
      ),
  );
  app.post('/api/projects/:id/clips/:clipId/shots/:shotId/takes/:takeId/extend', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.clips.extendTake(
          actor(),
          pid(req),
          p(req, 'clipId'),
          p(req, 'shotId'),
          p(req, 'takeId'),
          parse(TakeExtendInputSchema, req.body),
        ),
      ),
  );
  app.post('/api/projects/:id/timeline/items/:itemId/mask', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.edit.removeBackground(
          actor(),
          pid(req),
          p<string>(req, 'itemId'),
          parse(MaskInputSchema, req.body),
        ),
      ),
  );
  app.post('/api/projects/:id/timeline/items/:itemId/extend', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.edit.extendItem(
          actor(),
          pid(req),
          p(req, 'itemId'),
          parse(TimelineExtendInputSchema, req.body),
        ),
      ),
  );
  app.post('/api/projects/:id/clips/:clipId/variations', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.clips.batchVariations(
          actor(),
          pid(req),
          p(req, 'clipId'),
          parse(BatchVariationsInputSchema, req.body),
        ),
      ),
  );
  app.post('/api/projects/:id/clips/:clipId/shots/:shotId/variations', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.clips.variations(
          actor(),
          pid(req),
          p(req, 'clipId'),
          p(req, 'shotId'),
          parse(VariationsInputSchema, req.body).count,
        ),
      ),
  );
  app.post('/api/projects/:id/clips/:clipId/shots/reorder', async (req) =>
    studio.storyboard.reorder(
      actor(),
      pid(req),
      p(req, 'clipId'),
      parse(ReorderShotsInputSchema, req.body).shotIds,
    ),
  );
  app.post('/api/projects/:id/clips/:clipId/shots/:shotId/board/generate', async (req, reply) =>
    reply
      .code(202)
      .send(await studio.storyboard.generateBoard(actor(), pid(req), p(req, 'clipId'), p(req, 'shotId'))),
  );
  app.post('/api/projects/:id/clips/:clipId/shots/:shotId/board/approve', async (req) =>
    studio.storyboard.approve(
      actor(),
      pid(req),
      p(req, 'clipId'),
      p(req, 'shotId'),
      parse(BoardApproveInputSchema, req.body).approved,
    ),
  );
  app.post('/api/projects/:id/clips/:clipId/shots/:shotId/regenerate', async (req, reply) =>
    reply
      .code(202)
      .send(await studio.clips.regenerateShot(actor(), pid(req), p(req, 'clipId'), p(req, 'shotId'))),
  );
  app.post('/api/projects/:id/clips/:clipId/shots/:shotId/takes/:takeId/select', async (req) =>
    studio.clips.selectTake(
      actor(),
      pid(req),
      p(req, 'clipId'),
      p(req, 'shotId'),
      p(req, 'takeId'),
      parse(SelectTakeInputSchema, req.body ?? {}),
    ),
  );
  app.post('/api/projects/:id/clips/:clipId/shots/:shotId/takes/:takeId/override', async (req) =>
    studio.clips.overrideTake(
      actor(),
      pid(req),
      p(req, 'clipId'),
      p(req, 'shotId'),
      p(req, 'takeId'),
      parse(OverrideInputSchema, req.body).reason,
    ),
  );
  app.post('/api/projects/:id/takes/override', async (req) => {
    const body = parse(TakesOverrideInputSchema, req.body);
    return studio.clips.overrideTakes(actor(), pid(req), body.takes, body.reason);
  });
  app.post('/api/projects/:id/clips/:clipId/approve', async (req) =>
    studio.clips.approveClip(actor(), pid(req), p(req, 'clipId')),
  );
  app.post('/api/projects/:id/clips/:clipId/unapprove', async (req) =>
    studio.clips.unapproveClip(actor(), pid(req), p(req, 'clipId')),
  );
  app.post('/api/projects/:id/batch', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.clips.startBatch(
          actor(),
          pid(req),
          parse(z.object({ maxGenerations: z.number().int().min(1).optional() }), req.body),
        ),
      ),
  );
  app.delete('/api/projects/:id/batch', async (req) => studio.clips.pauseBatch(actor(), pid(req)));

  // Timeline, analysis, export
  app.get('/api/projects/:id/timeline', async (req) => studio.edit.timeline(pid(req)));
  app.post('/api/projects/:id/timeline/ops', async (req) =>
    req.body && typeof req.body === 'object' && 'batches' in req.body
      ? studio.edit.applyOpsBatches(actor(), pid(req), parse(TimelineOpBatchesInputSchema, req.body).batches)
      : studio.edit.applyOps(
          actor(),
          pid(req),
          parse(TimelineOpsInputSchema, req.body).ops,
          coalesceHeader(req),
        ),
  );
  app.post('/api/projects/:id/timeline/assemble', async (req) =>
    studio.edit.assemble(actor(), pid(req), parse(AssembleInputSchema, req.body)),
  );
  // Subtitles and localization (docs/design/localization.md#surfaces)
  const lang = (v: unknown) => parse(LanguageCodeSchema, v);
  for (const format of ['srt', 'vtt'] as const)
    app.get(`/api/projects/:id/subtitles.${format}`, async (req, reply) => {
      const q = parse(z.object({ language: LanguageCodeSchema.optional() }), req.query ?? {});
      const text = await studio.localization.subtitles(pid(req), { language: q.language, format });
      return reply
        .type(format === 'srt' ? 'application/x-subrip; charset=utf-8' : 'text/vtt; charset=utf-8')
        .header(
          'content-disposition',
          `attachment; filename="subtitles${q.language ? `.${q.language}` : ''}.${format}"`,
        )
        .send(text);
    });
  app.get('/api/projects/:id/localizations', async (req) => studio.localization.list(pid(req)));
  app.post('/api/projects/:id/localizations', async (req, reply) =>
    reply
      .code(202)
      .send(await studio.localization.localize(actor(), pid(req), parse(LocalizeInputSchema, req.body))),
  );
  app.patch('/api/projects/:id/localizations/:lang/lines', async (req) =>
    studio.localization.updateLine(
      actor(),
      pid(req),
      lang(p(req, 'lang')),
      parse(TranslationUpdateInputSchema, req.body),
    ),
  );
  app.delete('/api/projects/:id/localizations/:lang', async (req, reply) => {
    await studio.localization.remove(actor(), pid(req), lang(p(req, 'lang')));
    return reply.code(204).send();
  });
  // Post audio (docs/design/post-audio.md#surfaces)
  app.post('/api/projects/:id/timeline/score', async (req, reply) =>
    reply
      .code(202)
      .send(await studio.edit.scoreCut(actor(), pid(req), parse(ScoreInputSchema, req.body ?? {}))),
  );
  app.post('/api/projects/:id/timeline/effects', async (req, reply) =>
    reply.code(202).send(await studio.edit.effectsForCut(actor(), pid(req))),
  );
  // Sound design (docs/design/sound-design.md#surfaces)
  app.get('/api/sounds/catalog', async () => soundCatalog());
  app.get('/api/projects/:id/sounds', async (req) => studio.sounds.list(pid(req)));
  app.post('/api/projects/:id/sounds', async (req, reply) =>
    reply
      .code(201)
      .send(await studio.sounds.create(actor(), pid(req), parse(SoundCreateInputSchema, req.body ?? {}))),
  );
  app.get('/api/projects/:id/sounds/:soundId', async (req) => studio.sounds.get(pid(req), p(req, 'soundId')));
  app.put('/api/projects/:id/sounds/:soundId', async (req) =>
    studio.sounds.update(
      actor(),
      pid(req),
      p(req, 'soundId'),
      parse(SoundUpdateInputSchema, req.body).design,
    ),
  );
  app.delete('/api/projects/:id/sounds/:soundId', async (req, reply) => {
    await studio.sounds.remove(actor(), pid(req), p(req, 'soundId'));
    return reply.code(204).send();
  });
  // The tab's bounce (multipart: the WAV and the design's hash), or none: rendered on the server
  app.post('/api/projects/:id/sounds/:soundId/bounce', async (req) => {
    const up = await receiveUpload(studio, req, { fileSize: 64 * 1024 * 1024 });
    try {
      if (!up.file) return await studio.sounds.bounce(actor(), pid(req), p(req, 'soundId'));
      const designHash = up.fields.designHash;
      if (!designHash) throw invalid('a bounce names the hash of the design it rendered (designHash)');
      return await studio.sounds.bounce(actor(), pid(req), p(req, 'soundId'), {
        bytes: await readFile(up.file.path),
        designHash,
      });
    } finally {
      await Promise.all(Object.values(up.files).map((f) => rm(f.path, { force: true })));
    }
  });
  app.post('/api/projects/:id/sounds/:soundId/place', async (req) =>
    studio.sounds.place(actor(), pid(req), p(req, 'soundId'), parse(SoundPlaceInputSchema, req.body)),
  );
  app.post('/api/projects/:id/sounds/:soundId/review', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.sounds.review(
          actor(),
          pid(req),
          p(req, 'soundId'),
          parse(SoundReviewInputSchema, req.body ?? {}),
        ),
      ),
  );
  app.post('/api/projects/:id/sounds/:soundId/refine', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.sounds.refine(
          actor(),
          pid(req),
          p(req, 'soundId'),
          parse(SoundRefineInputSchema, req.body ?? {}),
        ),
      ),
  );
  app.post('/api/projects/:id/sounds/:soundId/edits', async (req) =>
    studio.sounds.applyEdits(actor(), pid(req), p(req, 'soundId'), parse(SoundEditsInputSchema, req.body)),
  );
  // Freesound (docs/design/freesound.md#surfaces): searches and sounds for any member; a project's need its read
  const soundIdOf = (req: FastifyRequest) =>
    parse(z.object({ soundId: z.coerce.number().int().positive() }), req.params).soundId;
  const pageOf = (req: FastifyRequest) =>
    parse(FreesoundPageInputSchema, numbers(req.query, ['page', 'pageSize']));
  app.get('/api/freesound/search', async (req) => {
    const input = parse(FreesoundSearchInputSchema, freesoundSearchQuery(req.query));
    if (input.projectId)
      await studio.deps.accounts.authorize(
        (req as AuthedRequest).principal ?? studio.deps.accounts.studioPrincipal(),
        input.projectId,
        'project.read',
      );
    return studio.freesound.search(input);
  });
  app.get('/api/freesound/sounds/:soundId', async (req) => studio.freesound.get(soundIdOf(req)));
  app.get('/api/freesound/sounds/:soundId/similar', async (req) =>
    studio.freesound.similar(soundIdOf(req), pageOf(req)),
  );
  app.get('/api/freesound/packs/:packId/sounds', async (req) =>
    studio.freesound.pack(
      parse(z.object({ packId: z.coerce.number().int().positive() }), req.params).packId,
      pageOf(req),
    ),
  );
  app.get('/api/freesound/sounds/:soundId/preview', async (req, reply) => {
    const quality = (req.query as { quality?: string }).quality === 'lq' ? 'lq' : 'hq';
    const ac = new AbortController();
    req.raw.on('close', () => ac.abort());
    const res = await studio.freesound.preview(soundIdOf(req), quality, ac.signal);
    reply.header('content-type', res.headers.get('content-type')?.split(';')[0] || 'audio/mpeg');
    const length = res.headers.get('content-length');
    if (length) reply.header('content-length', length);
    reply.header('cache-control', 'private, max-age=86400');
    return reply.send(Readable.fromWeb(res.body as never));
  });
  app.post('/api/projects/:id/freesound/import', async (req) =>
    studio.freesound.import(
      actor(),
      pid(req),
      parse(FreesoundImportInputSchema.extend({ kind: FreesoundKindSchema.optional() }), req.body),
    ),
  );
  app.post('/api/projects/:id/freesound/place', async (req) =>
    studio.freesound.place(actor(), pid(req), parse(FreesoundPlaceInputSchema, req.body)),
  );
  app.get('/api/projects/:id/credits', async (req) => studio.freesound.credits(pid(req)));
  app.get('/api/projects/:id/soundtrack', async (req) => studio.freesound.soundtrack(pid(req)));
  // Audio editing (docs/design/audio-editing.md#surfaces)
  app.post('/api/projects/:id/timeline/audio/match', async (req, reply) =>
    reply
      .code(202)
      .send(await studio.edit.matchLoudness(actor(), pid(req), parse(AudioMatchInputSchema, req.body ?? {}))),
  );
  app.post('/api/projects/:id/timeline/items/:itemId/isolate', async (req, reply) =>
    reply.code(202).send(await studio.edit.isolateVoice(actor(), pid(req), p<string>(req, 'itemId'))),
  );
  app.post('/api/projects/:id/analyses', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.edit.analyze(
          actor(),
          pid(req),
          parse(z.object({ resourceId: z.string() }), req.body).resourceId,
        ),
      ),
  );
  app.patch('/api/projects/:id/analyses/:aid/suggestions', async (req) =>
    studio.edit.reviewSuggestions(
      actor(),
      pid(req),
      p(req, 'aid'),
      parse(SuggestionDecisionsInputSchema, req.body).decisions,
    ),
  );
  app.post('/api/projects/:id/analyses/:aid/auto-edit', async (req) =>
    studio.edit.autoEdit(actor(), pid(req), p(req, 'aid')),
  );
  app.post('/api/projects/:id/exports', async (req, reply) =>
    reply
      .code(202)
      .send(await studio.edit.createExport(actor(), pid(req), parse(ExportInputSchema, req.body ?? {}))),
  );
  app.get('/api/projects/:id/exports', async (req) => studio.edit.exports(pid(req)));
  // Re-checking unverified takes (docs/design/character-consistency.md#re-checking-unverified-takes)
  app.post('/api/projects/:id/consistency/recheck', async (req, reply) =>
    reply
      .code(202)
      .send(
        await studio.clips.recheck(
          actor(),
          pid(req),
          parse(z.object({ clipIds: z.array(z.string()).max(500).optional() }), req.body).clipIds,
        ),
      ),
  );
  // Feedback on exports (docs/design/feedback.md#surfaces)
  app.post('/api/projects/:id/exports/:eid/feedback', async (req, reply) =>
    reply.code(202).send(await studio.feedback.request(actor(), pid(req), p(req, 'eid'))),
  );
  app.get('/api/projects/:id/feedback', async (req) => studio.feedback.list(pid(req)));
  app.post('/api/projects/:id/feedback/:fid/recommendations/:rid/apply', async (req) =>
    studio.feedback.apply(actor(), pid(req), p(req, 'fid'), p(req, 'rid')),
  );
  app.post('/api/projects/:id/feedback/:fid/recommendations/:rid/dismiss', async (req) =>
    studio.feedback.dismiss(actor(), pid(req), p(req, 'fid'), p(req, 'rid')),
  );
  // AI review of the screenplay and the storyboard (docs/design/ai-review.md#surfaces)
  const stageOf = (req: FastifyRequest) => AiReviewService.stage(p<string>(req, 'stage'));
  app.get('/api/projects/:id/ai-reviews', async (req) => studio.aiReviews.list(pid(req)));
  app.post('/api/projects/:id/ai-reviews/:stage/run', async (req, reply) =>
    reply.code(202).send(await studio.aiReviews.run(actor(), pid(req), stageOf(req))),
  );
  app.post('/api/projects/:id/ai-reviews/:stage/recommendations/:rid/apply', async (req) =>
    studio.aiReviews.apply(actor(), pid(req), stageOf(req), p(req, 'rid')),
  );
  app.post('/api/projects/:id/ai-reviews/:stage/recommendations/:rid/dismiss', async (req) =>
    studio.aiReviews.dismiss(actor(), pid(req), stageOf(req), p(req, 'rid')),
  );
  app.post('/api/projects/:id/ai-reviews/:stage/override', async (req) =>
    studio.aiReviews.override(
      actor(),
      pid(req),
      stageOf(req),
      parse(z.object({ note: z.string().max(1000).default('') }), req.body ?? {}).note,
    ),
  );
  // Insights and telemetry (docs/design/observability.md)
  app.get('/api/projects/:id/insights', async (req) => studio.insights.insights(pid(req)));
  app.post('/api/telemetry', async (req, reply) => {
    if (!studio.config.telemetry) throw new AppError('not_found', 'telemetry is off (RIDEO_TELEMETRY)');
    const { events } = parse(TelemetryInputSchema, req.body);
    const m = studio.deps.metrics;
    for (const e of events) {
      if (e.kind === 'vital') {
        if (e.name === 'cls') m.webCls.observe({}, e.value);
        else m.webVitals.observe({ metric: e.name }, e.value);
      } else if (e.kind === 'timing') m.webTiming.observe({ op: e.name }, e.value);
      else m.webErrors.inc({ kind: e.name }, Math.max(1, Math.round(e.value)));
    }
    studio.deps.log.debug({ events: events.length }, 'telemetry from the studio');
    return reply.code(204).send();
  });

  // Editor jobs (docs/design/editor.md#editor-jobs)
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));

  // Project files (docs/design/browser-storage.md#project-files-export-and-import)
  app.get('/api/projects/:id/export', async (req, reply) => {
    const out = await studio.bundles.export(pid(req));
    return reply
      .type(BUNDLE_MIME)
      .header('content-length', out.size)
      .header('cache-control', 'no-store')
      .header(
        'content-disposition',
        `attachment; filename="${out.filename.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(out.filename)}`,
      )
      .send(out.stream);
  });
  app.post('/api/projects/import', { bodyLimit: 64 * 1024 ** 3 }, async (req, reply) => {
    const q = parse(z.object({ mode: BundleImportModeSchema.optional() }), req.query);
    const body = req.body as NodeJS.ReadableStream | undefined;
    if (!body || typeof (body as { pipe?: unknown }).pipe !== 'function')
      throw invalid('send the project file as application/octet-stream');
    const tmp = studio.deps.media.tmp('tar');
    try {
      await pipeline(body, createWriteStream(tmp));
      return reply.code(201).send(await studio.bundles.import(actor(), tmp, q.mode ?? 'new'));
    } finally {
      await rm(tmp, { force: true });
    }
  });
  const jobId = (req: FastifyRequest) =>
    parse(z.object({ jobId: z.string().regex(/^job_[0-9a-z]+$/) }), req.params).jobId;
  // Editor jobs edit their project (docs/design/accounts.md): the project is in the body or the job.
  const mayEdit = (req: FastifyRequest, projectId: string) =>
    studio.deps.accounts.authorize(
      (req as AuthedRequest).principal ?? studio.deps.accounts.studioPrincipal(),
      projectId,
      'project.edit',
    );
  const editorJob = async (req: FastifyRequest) => {
    const job = await studio.editor.job(jobId(req));
    await mayEdit(req, job.projectId);
    return job;
  };
  app.post('/api/editor/claim', async (req) => {
    const body = parse(z.object({ projectId: z.string() }).passthrough(), req.body);
    await mayEdit(req, body.projectId);
    return { job: await studio.editor.claim(body.projectId, body) };
  });
  app.get('/api/editor/jobs/:jobId', async (req) => editorJob(req));
  app.post('/api/editor/jobs/:jobId/heartbeat', async (req) => {
    await editorJob(req);
    return studio.editor.heartbeat(jobId(req), req.body);
  });
  app.put(
    '/api/editor/jobs/:jobId/files/:name',
    { bodyLimit: studio.config.editor.fileMaxBytes },
    async (req) => {
      const q = parse(
        z
          .object({
            sessionId: z.string().min(1).max(100),
            // a slice of a larger file (docs/design/editor.md#editor-jobs)
            offset: z.coerce.number().int().nonnegative().optional(),
            total: z.coerce.number().int().nonnegative().optional(),
          })
          .refine(
            (v) => (v.offset === undefined) === (v.total === undefined),
            'offset and total go together',
          ),
        req.query,
      );
      const body = req.body as NodeJS.ReadableStream | undefined;
      if (!body || typeof (body as { pipe?: unknown }).pipe !== 'function')
        throw invalid('send the file as application/octet-stream');
      await editorJob(req);
      return studio.editor.stageFile(
        jobId(req),
        q.sessionId,
        p<string>(req, 'name'),
        body,
        q.offset !== undefined && q.total !== undefined ? { offset: q.offset, total: q.total } : undefined,
      );
    },
  );
  app.post('/api/editor/jobs/:jobId/complete', async (req) => {
    await editorJob(req);
    return studio.editor.complete(jobId(req), req.body);
  });
  app.post('/api/editor/jobs/:jobId/fail', async (req) => {
    await editorJob(req);
    return studio.editor.fail(jobId(req), req.body);
  });

  // History
  app.get('/api/projects/:id/history', async (req) => {
    const q = parse(
      z.object({
        path: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(500).optional(),
        before: z.string().optional(),
        branch: z.string().optional(),
      }),
      req.query,
    );
    return studio.history.log(pid(req), q);
  });
  app.get('/api/projects/:id/history/diff', async (req) => {
    const q = parse(z.object({ from: z.string().optional(), to: z.string() }), req.query);
    return studio.history.diff(pid(req), q.from ?? null, q.to);
  });
  app.get('/api/projects/:id/history/:commit', async (req) =>
    studio.history.show(pid(req), p(req, 'commit')),
  );
  app.post('/api/projects/:id/history/restore', async (req) => {
    const b = parse(RestoreInputSchema, req.body);
    return studio.history.restore(actor(), pid(req), b.commit, b.paths);
  });
  app.get('/api/projects/:id/branches', async (req) => studio.history.branches(pid(req)));
  app.post('/api/projects/:id/branches', async (req, reply) => {
    const b = parse(z.object({ name: z.string(), from: z.string().optional() }), req.body);
    return reply.code(201).send(await studio.history.createBranch(actor(), pid(req), b.name, b.from));
  });
  app.post('/api/projects/:id/branches/:name/switch', async (req) =>
    studio.history.switchBranch(actor(), pid(req), p(req, 'name')),
  );
  app.delete('/api/projects/:id/branches/:name', async (req, reply) => {
    await studio.history.deleteBranch(actor(), pid(req), p(req, 'name'));
    return reply.code(204).send();
  });
  app.get('/api/projects/:id/tags', async (req) => studio.history.tags(pid(req)));
  app.post('/api/projects/:id/tags', async (req, reply) => {
    const b = parse(
      z.object({ name: z.string(), commit: z.string().optional(), message: z.string().max(500).optional() }),
      req.body,
    );
    return reply
      .code(201)
      .send(await studio.history.createTag(actor(), pid(req), b.name, b.commit, b.message));
  });

  // Jobs
  app.get('/api/projects/:id/jobs', async (req) => {
    const q = parse(z.object({ status: JobStatusSchema.optional() }), req.query);
    await studio.deps.projects.existing(pid(req));
    return studio.deps.jobs.list(pid(req), q);
  });
  app.get('/api/projects/:id/jobs/:jobId', async (req) => studio.deps.jobs.get(pid(req), p(req, 'jobId')));
  app.post('/api/projects/:id/jobs/:jobId/cancel', async (req) =>
    studio.deps.jobs.cancel(pid(req), p(req, 'jobId')),
  );

  // Watermark and Content Credentials (docs/design/provenance.md#verification)
  app.post('/api/watermark/detect', async (req) => {
    const isPublic = (req as { publicCaller?: boolean }).publicCaller === true;
    if (req.isMultipart()) {
      const { file } = await receiveUpload(
        studio,
        req,
        isPublic ? { fileSize: studio.config.publicDetectMaxBytes } : undefined,
      );
      if (!file) throw invalid('multipart field "file" is required');
      try {
        const detection = await studio.detectWatermark(file.path);
        return isPublic ? publicDetection(detection) : detection;
      } finally {
        await rm(file.path, { force: true });
      }
    }
    if (isPublic) throw new AppError('unauthorized', 'Upload the file; fetching media needs the API token');
    const b = parse(
      z.union([z.object({ uri: z.string() }), z.object({ projectId: z.string(), mediaPath: z.string() })]),
      req.body,
    );
    if ('uri' in b) {
      const tmp = studio.deps.media.tmp('mp4');
      try {
        await studio.deps.media.downloadTo(b.uri, tmp);
        return await studio.detectWatermark(tmp);
      } finally {
        await rm(tmp, { force: true });
      }
    }
    const res = await studio.deps.media.stream(b.projectId, b.mediaPath);
    if (!res) throw new AppError('not_found', 'media not found');
    const tmp = studio.deps.media.tmp(extname(b.mediaPath).slice(1) || 'mp4');
    try {
      await pipeline(res.stream, createWriteStream(tmp));
      return await studio.detectWatermark(tmp);
    } finally {
      await rm(tmp, { force: true });
    }
  });
  app.get('/api/watermark/:wmId', async (req) => {
    const rec = await studio.deps.watermark.lookup(p(req, 'wmId'));
    if (!rec) throw new AppError('not_found', 'watermark not registered');
    return rec;
  });
}
