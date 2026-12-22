import { z } from 'zod';

/**
 * mm-gateway wire types (snake_case, exactly as the public contract / SDK serializes them).
 * Only the members Rideo sends or reads are modelled; responses are parsed leniently (additive contract).
 * The server checks the requests against the SDK's generated types (docs/design/ai-gateway.md#sdk-usage): the
 * roles a part may carry differ by modality, as in the contract.
 */
export type GatewayTextPart = { type: 'text'; text: string };
export type GatewayLyricsPart = { type: 'lyrics'; text: string };
/** An input image of an image request (no role: every image conditions the picture). */
export type GatewayImageInputPart = { type: 'image'; uri: string };
export type GatewayImagePart = {
  type: 'image';
  uri: string;
  role?: 'first_frame' | 'last_frame' | 'reference_image';
};
export type GatewayAudioPart = { type: 'audio'; uri: string; role?: 'reference_audio' };
export type GatewayMusicAudioPart = {
  type: 'audio';
  uri: string;
  role?: 'reference_audio' | 'continuation_audio';
};
export type GatewayMusicImagePart = { type: 'image'; uri: string; role?: 'reference_image' };
export type GatewayVideoPart = { type: 'video'; uri: string; role?: 'reference_video' };

export type Dimensions = { width: number; height: number };

export interface GatewayImageRequest {
  model?: string;
  input: (GatewayTextPart | GatewayImageInputPart)[];
  parameters?: {
    dimensions?: Dimensions;
    seed?: number;
    negative_prompt?: string;
    output_count?: number;
    quality?: string;
    style?: string;
    strength?: number;
    guidance_scale?: number;
    watermark?: boolean;
    delivery?: 'remote' | 'inline';
    file_format?: string;
  };
  routing?: { profile: string };
  metadata?: Record<string, unknown>;
}

export interface GatewayVideoRequest {
  model?: string;
  input: (GatewayTextPart | GatewayImagePart | GatewayAudioPart | GatewayVideoPart)[];
  parameters?: {
    duration_seconds?: number;
    dimensions?: Dimensions;
    fps?: number;
    seed?: number;
    negative_prompt?: string;
    camera_motion?: 'auto' | 'fixed';
    enhance_prompt?: boolean;
    include_audio?: boolean;
    include_last_frame?: boolean;
    watermark?: boolean;
    guidance_scale?: number;
    motion_intensity?: number;
  };
  routing?: { profile: string };
  metadata?: Record<string, unknown>;
}

export interface GatewayMusicRequest {
  model?: string;
  input: (GatewayTextPart | GatewayLyricsPart | GatewayMusicImagePart | GatewayMusicAudioPart)[];
  parameters?: {
    title?: string;
    duration_seconds?: number;
    instrumental?: boolean;
    file_format?: string;
    style?: string;
    bpm?: number;
    seed?: number;
  };
  routing?: { profile: string };
  metadata?: Record<string, unknown>;
}

/** Speech (`POST /v1/audio`, docs/design/dialogue.md#the-speech-model): one text spoken by one voice. */
export interface GatewaySpeechRequest {
  model?: string;
  input: GatewayTextPart[];
  parameters: {
    /** A gateway voice (`voice_…`), or the name of a preset. */
    voice: string;
    instructions?: string;
    language?: string;
    seed?: number;
    timestamps?: 'word';
  };
  routing?: { profile: string };
  metadata?: Record<string, unknown>;
}

/** A voice from its description (`POST /v1/voices/designs`). */
export interface GatewayVoiceDesignRequest {
  model?: string;
  input: GatewayTextPart[];
  parameters: { name: string; preview_text?: string };
  routing?: { profile: string };
  metadata?: Record<string, unknown>;
}

/** A voice from recordings of it (`POST /v1/voices`), made only with the speaker's consent. */
export interface GatewayVoiceCloneRequest {
  model?: string;
  input: { type: 'audio'; uri: string }[];
  parameters: { name: string };
  consent: { granted: true };
  routing?: { profile: string };
  metadata?: Record<string, unknown>;
}

export const GatewayTaskStatusSchema = z.enum([
  'pending',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'expired',
]);
export type GatewayTaskStatus = z.infer<typeof GatewayTaskStatusSchema>;

/** One output of a task; speech may say when each word is spoken (`timestamps: "word"`). */
export const GatewayOutputSchema = z.looseObject({
  uri: z.string(),
  mime_type: z.string().optional().nullable(),
  cover_uri: z.string().optional().nullable(),
  revised_prompt: z.string().optional().nullable(),
  duration_seconds: z.number().optional().nullable(),
  words: z
    .array(z.looseObject({ text: z.string(), start_seconds: z.number(), end_seconds: z.number() }))
    .optional()
    .nullable(),
});
export type GatewayOutput = z.infer<typeof GatewayOutputSchema>;

export const GatewayTaskSchema = z.looseObject({
  id: z.string(),
  object: z.string().optional(),
  model: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  status: GatewayTaskStatusSchema,
  outputs: z.array(GatewayOutputSchema).optional().nullable(),
  usage: z.record(z.string(), z.unknown()).optional().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional().nullable(),
  error: z.looseObject({ code: z.string(), message: z.string() }).optional().nullable(),
  lyrics: z.string().optional().nullable(),
  created_at: z.string().optional(),
  completed_at: z.string().optional().nullable(),
});
export type GatewayTask = z.infer<typeof GatewayTaskSchema>;

/**
 * A voice of the gateway: a preset (its id is its name, and it has no model), or one designed or cloned with this API
 * key, made when its status is `succeeded`. It is a task without outputs; a new one may carry a `preview`.
 */
export const GatewayVoiceSchema = GatewayTaskSchema.extend({
  kind: z.enum(['preset', 'cloned', 'designed']).catch('preset'),
  name: z.string(),
  preview: GatewayOutputSchema.optional().nullable(),
  /** The provider wants the speaker verified before the voice can be used. */
  verification_required: z.boolean().optional().default(false),
});
export type GatewayVoice = z.infer<typeof GatewayVoiceSchema>;

export const TERMINAL_TASK_STATUSES: GatewayTaskStatus[] = ['succeeded', 'failed', 'cancelled', 'expired'];

export const ModelLimitsSchema = z.looseObject({
  modality: z.string().optional(),
  input_modalities: z.array(z.string()).optional(),
  max_prompt_chars: z.number().optional(),
  max_input_images: z.number().optional(),
  max_output_count: z.number().optional(),
  max_duration_seconds: z.number().optional(),
  min_duration_seconds: z.number().optional(),
  supported_sizes: z.array(z.string()).optional(),
  aspect_ratios: z.array(z.string()).optional(),
  supports_image_to_image: z.boolean().optional(),
  supports_first_frame: z.boolean().optional(),
  supports_last_frame: z.boolean().optional(),
  supports_reference_image: z.boolean().optional(),
  supports_reference_audio: z.boolean().optional(),
  supports_reference_video: z.boolean().optional(),
  supports_audio_output: z.boolean().optional(),
  /** Multi-shot models (docs/design/multi-shot.md) and enhancement models (docs/design/finishing.md). */
  max_shots: z.number().optional(),
  max_fps: z.number().optional(),
  supports_upscale: z.boolean().optional(),
  supports_frame_interpolation: z.boolean().optional(),
  /** Segmentation models return a matte of the subject (docs/design/editor.md#segmentation-masks-remove-the-background). */
  supports_segmentation: z.boolean().optional(),
  /** Animates the first frame's characters with a driving performance video (docs/design/performance.md). */
  supports_performance: z.boolean().optional(),
  /** A first or last frame cannot be combined with references in one request (Wan 3.0). */
  exclusive_frames_and_references: z.boolean().optional(),
  /** `false`: no negative prompt field; exclusions go in the prompt text. */
  supports_negative_prompt: z.boolean().optional(),
  /** `retired`: still listed, so that settings naming it can be moved, but it serves nothing any more. */
  lifecycle: z.string().optional(),
  /** Speech models (docs/design/dialogue.md#the-speech-model): what they make and which controls they take. */
  supports_voice_design: z.boolean().optional(),
  supports_voice_cloning: z.boolean().optional(),
  supports_preview_text: z.boolean().optional(),
  supports_instructions: z.boolean().optional(),
  supports_seed: z.boolean().optional(),
  supports_language: z.boolean().optional(),
  supported_languages: z.array(z.string()).optional(),
  supports_word_timestamps: z.boolean().optional(),
  notes: z.string().optional(),
});
export type ModelLimits = z.infer<typeof ModelLimitsSchema>;

export const ModelLimitsEntrySchema = z.looseObject({
  id: z.string(),
  modality: z.string(),
  limits: ModelLimitsSchema.optional().nullable(),
});
export type ModelLimitsEntry = z.infer<typeof ModelLimitsEntrySchema>;
