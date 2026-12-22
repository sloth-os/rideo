import { z } from 'zod';
import { StockCreditSchema } from '../freesound/license';
import { ActorSchema, IdSchema, IsoDateSchema, MediaRefSchema } from './common';
import { ContentCredentialsStampSchema, DisclosureStampSchema } from './provenance';
import { UsageSchema } from './usage';

export const JOB_KINDS = [
  'screenplay.generate',
  'screenplay.extend',
  'character.describe',
  'character.refs',
  'element.refs',
  'voice.design',
  'storyboard.generate',
  'shot.board',
  'take.edit',
  'take.extend',
  /** A shot's take cut again from its scene's master take (docs/design/coverage.md#cutting-a-shot-again). */
  'shot.recut',
  'timeline.extend',
  'mask.generate',
  /** Audio editing (docs/design/audio-editing.md): clip gains that match loudness, a voice isolated. */
  'audio.match',
  'audio.isolate',
  /** Sound design (docs/design/sound-design.md#review-by-the-audio-visual-model-and-re-edit). */
  'sound.review',
  'sound.refine',
  'recipe.run',
  'voices.cast',
  'search.index',
  'clip.plan',
  'clip.generate',
  'shot.generate',
  'shot.group',
  'batch.generate',
  'music.generate',
  'score.generate',
  'sfx.generate',
  'localize.generate',
  'export.prepare',
  'media.process',
  'analysis.signals',
  'analysis.suggest',
  'edit.auto',
  'timeline.assemble',
  'export.render',
  'export.finish',
  'export.feedback',
  'consistency.recheck',
  'screenplay.review',
  'screenplay.revise',
  'storyboard.review',
  'clip.review',
  'clip.storyboard',
  'cast.review',
  'takes.watch',
  'cut.review',
  'clip.sheet',
  'clip.plate',
  'previz.generate',
  'previz.stage',
  'previz.review',
] as const;
export const JobKindSchema = z.enum(JOB_KINDS);
export type JobKind = z.infer<typeof JobKindSchema>;

/**
 * `client` jobs are editor jobs: run by studio tabs, never by the server (docs/design/editor.md#editor-jobs); `desk`
 * jobs stage and render on the 3D-Editor, which renders one export at a time (docs/design/previz.md#staging-a-scene).
 */
export const LANES = ['control', 'llm', 'image', 'video', 'music', 'media', 'desk', 'client'] as const;
export const LaneSchema = z.enum(LANES);
export type Lane = z.infer<typeof LaneSchema>;

export const JOB_LANES: Record<JobKind, Lane> = {
  'screenplay.generate': 'llm',
  'screenplay.extend': 'llm',
  'character.describe': 'llm',
  'character.refs': 'image',
  'element.refs': 'image',
  'voice.design': 'music',
  'storyboard.generate': 'control',
  'shot.board': 'image',
  'take.edit': 'video',
  'take.extend': 'video',
  'shot.recut': 'media',
  'timeline.extend': 'video',
  'mask.generate': 'video',
  'audio.match': 'media',
  'audio.isolate': 'music',
  'sound.review': 'llm',
  'sound.refine': 'llm',
  'recipe.run': 'control',
  'voices.cast': 'control',
  'search.index': 'llm',
  'clip.plan': 'llm',
  'clip.generate': 'control',
  'shot.generate': 'video',
  'shot.group': 'video',
  'batch.generate': 'control',
  'music.generate': 'music',
  'score.generate': 'music',
  'sfx.generate': 'music',
  'localize.generate': 'music',
  'export.prepare': 'llm',
  'media.process': 'client',
  'analysis.signals': 'client',
  'analysis.suggest': 'llm',
  'edit.auto': 'control',
  'timeline.assemble': 'control',
  'export.render': 'client',
  'export.finish': 'media',
  'export.feedback': 'llm',
  'consistency.recheck': 'llm',
  'screenplay.review': 'llm',
  'screenplay.revise': 'llm',
  // waits for the frames its fixes redraw
  'storyboard.review': 'control',
  'previz.generate': 'control',
  'previz.stage': 'desk',
  'previz.review': 'control',
  // waits for the shots its fixes generate again
  'clip.review': 'control',
  // waits for its frames and review
  'clip.storyboard': 'control',
  'cast.review': 'llm',
  'takes.watch': 'llm',
  // waits for the takes' watches, the scene reviews and their fixes
  'cut.review': 'control',
  'clip.sheet': 'image',
  'clip.plate': 'image',
};

/**
 * What a job kind needs from mm-gateway (docs/design/settings.md#without-mm-gateway): `required` kinds fail at once
 * with `gateway_not_configured` when the studio has no gateway; `optional` ones do less (rule-based suggestions,
 * evenly spaced thumbnails, centered reframing, ffmpeg instead of an enhancement model); `none` never call it.
 */
export const JOB_GATEWAY: Record<JobKind, 'required' | 'optional' | 'none'> = {
  'screenplay.generate': 'required',
  'screenplay.extend': 'required',
  'character.describe': 'required',
  'character.refs': 'required',
  'element.refs': 'required',
  'voice.design': 'required',
  'storyboard.generate': 'required',
  'shot.board': 'required',
  'take.edit': 'required',
  'take.extend': 'required',
  'shot.recut': 'none',
  'timeline.extend': 'required',
  'mask.generate': 'required',
  'audio.match': 'none',
  'audio.isolate': 'required',
  'sound.review': 'required',
  'sound.refine': 'required',
  'recipe.run': 'optional',
  'voices.cast': 'required',
  'search.index': 'required',
  'clip.plan': 'required',
  'clip.generate': 'required',
  'shot.generate': 'required',
  'shot.group': 'required',
  'batch.generate': 'required',
  'music.generate': 'required',
  'score.generate': 'required',
  'sfx.generate': 'required',
  'localize.generate': 'required',
  'export.prepare': 'optional',
  'media.process': 'none',
  'analysis.signals': 'none',
  'analysis.suggest': 'optional',
  'edit.auto': 'none',
  'timeline.assemble': 'none',
  'export.render': 'none',
  'export.finish': 'optional',
  'export.feedback': 'optional',
  'consistency.recheck': 'required',
  'screenplay.review': 'required',
  'screenplay.revise': 'required',
  'storyboard.review': 'required',
  'previz.generate': 'optional',
  'previz.stage': 'optional',
  'previz.review': 'required',
  'clip.review': 'required',
  'clip.storyboard': 'required',
  'cast.review': 'required',
  'takes.watch': 'required',
  'cut.review': 'required',
  'clip.sheet': 'required',
  'clip.plate': 'required',
};

export const EDITOR_JOB_KINDS = ['media.process', 'analysis.signals', 'export.render'] as const;
export const EditorJobKindSchema = z.enum(EDITOR_JOB_KINDS);
export type EditorJobKind = z.infer<typeof EditorJobKindSchema>;
export function isEditorJob(job: Pick<Job, 'kind'>): job is Job & { kind: EditorJobKind } {
  return (EDITOR_JOB_KINDS as readonly string[]).includes(job.kind);
}

export const JobLeaseSchema = z.object({
  sessionId: z.string().min(1).max(100),
  claimedAt: IsoDateSchema,
  expiresAt: IsoDateSchema,
});
export type JobLease = z.infer<typeof JobLeaseSchema>;

export const JobStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const JobSchema = z.object({
  id: IdSchema,
  projectId: IdSchema,
  kind: JobKindSchema,
  lane: LaneSchema,
  status: JobStatusSchema,
  params: z.record(z.string(), z.unknown()).default({}),
  result: z.unknown().optional(),
  error: z.object({ code: z.string(), message: z.string(), retryable: z.boolean() }).optional(),
  progress: z.object({ done: z.number(), total: z.number(), message: z.string().optional() }),
  attempts: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  dedupeKey: z.string().optional(),
  parentId: IdSchema.optional(),
  branch: z.string(),
  actor: ActorSchema,
  priority: z.number().int(),
  gatewayTasks: z
    .array(
      z.object({
        /** `audio`: speech; `voice`: a voice designed or cloned (docs/design/dialogue.md#the-speech-model). */
        modality: z.enum(['image', 'video', 'music', 'audio', 'voice']),
        id: z.string(),
        status: z.string(),
        idempotencyKey: z.string(),
        model: z.string().optional(),
      }),
    )
    .default([]),
  /** Editor jobs: the tab currently running it. */
  lease: JobLeaseSchema.nullable().default(null),
  /** Editor jobs: files uploaded so far (kept across leases so a render can resume). */
  staged: z.array(z.string()).default([]),
  /** Generations and model calls the job made (docs/design/observability.md#usage-ledger). */
  usage: UsageSchema.nullable().default(null),
  createdAt: IsoDateSchema,
  startedAt: IsoDateSchema.optional(),
  finishedAt: IsoDateSchema.optional(),
});
export type Job = z.infer<typeof JobSchema>;

export const TERMINAL_JOB_STATUSES: JobStatus[] = ['succeeded', 'failed', 'cancelled'];
export function isTerminalJob(job: Pick<Job, 'status'>): boolean {
  return TERMINAL_JOB_STATUSES.includes(job.status);
}

export const ExportQualitySchema = z.enum(['draft', 'standard', 'high']);
export type ExportQuality = z.infer<typeof ExportQualitySchema>;
/** Loudness targets of an export (docs/design/post-audio.md#loudness). */
export const LoudnessTargetSchema = z.enum(['streaming', 'broadcast', 'off']);
export type LoudnessTarget = z.infer<typeof LoudnessTargetSchema>;

/** The loudness of an export: the target, and what `export.finish` measured after normalizing. */
export const ExportLoudnessSchema = z.object({
  target: LoudnessTargetSchema,
  mode: z.enum(['pending', 'linear', 'dynamic', 'silent', 'off']).default('pending'),
  integratedLufs: z.number().nullable().default(null),
  truePeakDb: z.number().nullable().default(null),
  lra: z.number().nullable().default(null),
  inputLufs: z.number().nullable().default(null),
});
export type ExportLoudness = z.infer<typeof ExportLoudnessSchema>;

/** Dialogue, music and effects stems of an export (docs/design/post-audio.md#stems). */
export const ExportStemsSchema = z.object({
  dialogue: MediaRefSchema,
  music: MediaRefSchema,
  effects: MediaRefSchema,
});
export type ExportStems = z.infer<typeof ExportStemsSchema>;

/** Deliveries (docs/design/finishing.md#delivery-presets). */
export const DeliveryPresetIdSchema = z.enum([
  'web',
  'youtube',
  'broadcast',
  'vertical',
  'square',
  'master_prores',
  'master_frames',
]);
export type DeliveryPresetId = z.infer<typeof DeliveryPresetIdSchema>;
export const DeliveryFormatSchema = z.enum(['mp4', 'prores', 'frames']);
export type DeliveryFormat = z.infer<typeof DeliveryFormatSchema>;
export const DeliveryResolutionSchema = z.enum(['project', 'hd', 'uhd']);
export type DeliveryResolution = z.infer<typeof DeliveryResolutionSchema>;
export const DeliveryAspectSchema = z.enum(['source', '9:16', '1:1']);
export type DeliveryAspect = z.infer<typeof DeliveryAspectSchema>;
export const EnhanceMethodSchema = z.enum(['model', 'ffmpeg']).nullable();

export const DeliverySchema = z.object({
  preset: DeliveryPresetIdSchema,
  format: DeliveryFormatSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().int().min(12).max(120),
  aspect: DeliveryAspectSchema,
  maxDurationSec: z.number().positive().nullable().default(null),
  thumbnails: z.boolean().default(false),
  /** How the picture was enhanced, filled by `export.finish`. */
  enhance: z
    .object({ upscale: EnhanceMethodSchema, interpolate: EnhanceMethodSchema, model: z.string().nullable() })
    .nullable()
    .default(null),
});
export type Delivery = z.infer<typeof DeliverySchema>;

export const RenderEngineSchema = z.enum(['ffmpeg', 'webcodecs']);
export type RenderEngine = z.infer<typeof RenderEngineSchema>;
export const RenderEngineChoiceSchema = z.enum(['auto', 'ffmpeg', 'webcodecs']);
export type RenderEngineChoice = z.infer<typeof RenderEngineChoiceSchema>;

export const ExportSchema = z.object({
  id: IdSchema,
  createdAt: IsoDateSchema,
  /** `server` exports are from before rendering moved to the browser (kept readable). */
  method: z.enum(['server', 'browser']),
  engine: RenderEngineSchema.optional(),
  /** What composited a WebCodecs render (docs/design/engine-performance.md#webgpu-compositing). */
  compositor: z.enum(['webgpu', 'canvas']).optional(),
  status: z.enum(['queued', 'rendering', 'finishing', 'succeeded', 'failed']),
  quality: ExportQualitySchema.default('standard'),
  /** What was rendered: the cut, or the storyboard's animatic (docs/design/storyboard.md#animatic). */
  source: z.enum(['timeline', 'animatic']).default('timeline'),
  media: MediaRefSchema.nullable().default(null),
  /**
   * The file's way to the storage server: `pending` while it is written in the background (the export plays from
   * the server's cache meanwhile), then `done`; null on exports finished before (docs/design/storage-webdav.md#local-cache-and-staging).
   */
  upload: z.enum(['pending', 'done']).nullable().default(null),
  watermarkId: z.string().nullable().default(null),
  contentCredentials: ContentCredentialsStampSchema.nullable().default(null),
  disclosure: DisclosureStampSchema.nullable().default(null),
  timelineCommit: z.string().nullable().default(null),
  /** Null on exports from before post audio (docs/design/post-audio.md). */
  loudness: ExportLoudnessSchema.nullable().default(null),
  /** Asked for with `stems`; null until published. */
  stemsRequested: z.boolean().default(false),
  stems: ExportStemsSchema.nullable().default(null),
  /** A language variant (docs/design/localization.md#language-variants); null = the original. */
  language: z.string().max(20).nullable().default(null),
  dubbed: z.boolean().default(false),
  /** Captions burned into the picture, or only as SRT/VTT sidecars. */
  captions: z.enum(['burn', 'sidecar']).default('burn'),
  subtitles: z
    .object({ language: z.string().max(20).nullable(), srt: MediaRefSchema, vtt: MediaRefSchema })
    .nullable()
    .default(null),
  /** The resolved delivery (docs/design/finishing.md); null on exports from before deliveries. */
  delivery: DeliverySchema.nullable().default(null),
  thumbnails: z.array(MediaRefSchema).max(10).default([]),
  /** The stock sounds the rendered timeline plays, with their credits (docs/design/freesound.md#credits). */
  credits: z.array(StockCreditSchema).max(500).default([]),
  durationSec: z.number().nonnegative().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  codec: z.string().optional(),
  jobId: IdSchema.optional(),
  error: z.string().max(4000).optional(),
});
export type Export = z.infer<typeof ExportSchema>;
