import { z } from 'zod';
import { ID_PATTERN } from '../ids';

export const IdSchema = z.string().regex(ID_PATTERN, 'invalid id');
export const IsoDateSchema = z.string().min(10);

export const ActorKindSchema = z.enum(['user', 'agent', 'system', 'webdav']);
export type ActorKind = z.infer<typeof ActorKindSchema>;

const ActorBase = z.object({
  kind: ActorKindSchema,
  id: z.string().min(1).max(128),
  name: z.string().max(200).optional(),
});
export const ActorSchema = ActorBase.extend({
  onBehalfOf: ActorBase.optional(),
});
export type Actor = z.infer<typeof ActorSchema>;

export const SYSTEM_ACTOR: Actor = { kind: 'system', id: 'rideo', name: 'Rideo' };

export function actorLabel(actor: Actor): string {
  const base = actor.name ?? actor.id;
  return actor.onBehalfOf ? `${base} (for ${actor.onBehalfOf.name ?? actor.onBehalfOf.id})` : base;
}

export function sameActor(a: Actor, b: Actor): boolean {
  return a.kind === b.kind && a.id === b.id;
}

export const MediaPathSchema = z
  .string()
  .min(1)
  .max(400)
  .regex(/^media\/[a-z0-9._/-]+$/i, 'media paths live under media/')
  .refine(
    (p) => !p.split('/').some((seg) => seg === '..' || seg === '.' || seg === ''),
    'invalid media path',
  );

export const MediaRefSchema = z.object({
  path: MediaPathSchema,
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  mime: z.string().min(3).max(100),
  size: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSec: z.number().nonnegative().optional(),
  hasAudio: z.boolean().optional(),
  fps: z.number().positive().optional(),
  videoCodec: z.string().max(50).optional(),
  audioCodec: z.string().max(50).optional(),
  poster: z.object({ path: MediaPathSchema, mime: z.string() }).optional(),
  /** The editor's waveform peaks and filmstrip, made by the server (docs/design/editor.md#waveforms-and-filmstrips). */
  lanes: z
    .object({
      peaks: z.object({ path: MediaPathSchema, perSec: z.number().positive() }).optional(),
      strip: z
        .object({
          path: MediaPathSchema,
          everySec: z.number().positive(),
          tiles: z.number().int().positive(),
          tileWidth: z.number().int().positive(),
          tileHeight: z.number().int().positive(),
        })
        .optional(),
    })
    .optional(),
});
export type MediaRef = z.infer<typeof MediaRefSchema>;

/** What a probe (ffprobe on the server, the ffmpeg banner in the browser) knows about a media file. */
export const ProbeSchema = z.object({
  formatName: z.string().max(200),
  durationSec: z.number().nonnegative(),
  hasVideo: z.boolean(),
  hasAudio: z.boolean(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  fps: z.number().positive().max(1000).optional(),
  videoCodec: z.string().max(50).optional(),
  audioCodec: z.string().max(50).optional(),
  sampleRate: z.number().int().positive().optional(),
  channels: z.number().int().positive().max(64).optional(),
  rotation: z.number().min(-360).max(360).optional(),
});
export type Probe = z.infer<typeof ProbeSchema>;

export const AspectRatioSchema = z.enum(['16:9', '9:16', '1:1', '4:3', '21:9']);
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

export const ASPECT_RESOLUTIONS: Record<AspectRatio, { width: number; height: number }> = {
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 },
  '1:1': { width: 1024, height: 1024 },
  '4:3': { width: 1024, height: 768 },
  '21:9': { width: 1680, height: 720 },
};

export const TimeRangeSchema = z.object({ start: z.number().nonnegative(), end: z.number().nonnegative() });
export type TimeRange = z.infer<typeof TimeRangeSchema>;

/** Stable error codes shared by REST problem details, MCP errors and job records. */
export const ERROR_CODES = [
  'validation_error',
  'not_found',
  'conflict',
  'character_not_locked',
  'character_locked',
  'element_not_locked',
  'element_locked',
  'consistency_gate',
  'gate_unmet',
  'timeline_op_invalid',
  'gateway_error',
  'llm_invalid_output',
  'llm_error',
  'storage_error',
  'media_error',
  'unauthorized',
  'forbidden',
  'cancelled',
  'lease_lost',
  'consent_required',
  'voice_not_locked',
  'voice_locked',
  /** docs/design/dialogue.md#the-speech-model: mm-gateway does not have the character's voice */
  'voice_missing',
  'tts_unavailable',
  'sfx_unavailable',
  /** docs/design/audio-editing.md#voice-isolation */
  'isolation_unavailable',
  /** docs/design/sound-design.md#review-by-the-audio-visual-model-and-re-edit */
  'omni_unavailable',
  /** docs/design/freesound.md#errors: the sound library is off, or Freesound refused the key */
  'freesound_unavailable',
  /** docs/design/freesound.md#budget-and-caches */
  'freesound_rate_limited',
  'segmentation_unavailable',
  'performance_unavailable',
  'localization_incomplete',
  'board_unapprovable',
  /** docs/design/feedback.md#actions */
  'feedback_stale',
  /** docs/design/ai-review.md#surfaces */
  'review_stale',
  /** docs/design/ai-gateway.md#refusals */
  'llm_refused',
  /** docs/design/settings.md */
  'setting_locked',
  'gateway_not_configured',
  /** docs/design/browser-storage.md */
  'storage_offline',
  /** docs/design/director-desk.md#when-rideo-stores-it */
  'desk_state_conflict',
  /** No 3D-Editor server for the previz, or it does not answer (docs/design/previz.md#observability). */
  'desk_unavailable',
  /** A 3D-Editor tool failed while staging or rendering a previz. */
  'desk_failed',
  /** docs/design/library.md#errors: an `If-Match` or `basedOn` that is not the item's */
  'library_conflict',
  /** docs/design/coverage.md#cutting-a-shot-again: the shot's take was not cut from a master take */
  'coverage_no_master',
  /** docs/design/coverage.md#cutting-a-shot-again: the window asked for cuts a figure */
  'coverage_cuts_a_figure',
  'internal_error',
] as const;
export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
