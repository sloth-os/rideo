import { z } from 'zod';
import { IdSchema, IsoDateSchema, MediaRefSchema } from '../schemas/common';
import { EqBandSchema } from '../schemas/timeline';
import { canonicalJson } from '../util/canonical-json';
import { fnv1a32 } from '../util/hash';
import {
  LAYER_PARAMS,
  MASTER_PARAMS,
  type NumberParam,
  type ParamSpec,
  SOURCE_KINDS,
  SOURCE_PARAMS,
  type SourceKind,
} from './params';

/**
 * Sound designs (docs/design/sound-design.md#the-sound-document): `sounds/<id>.json`. The sources' schemas are made
 * from the parameter table, so the table is the one definition of what a source takes.
 */

/** The longest sound, and the most points a curve keeps. */
export const MAX_SOUND_SEC = 60;
export const MAX_AUTOMATION_POINTS = 4000;
export const MAX_LAYERS = 8;

/** A parameter as a curve: seconds from the layer's start (the master's: from the sound's), linear in between. */
export interface Automation {
  points: { t: number; v: number }[];
}
export type ParamValue = number | Automation;

const numberOf = (spec: NumberParam) => {
  const n = z.number().min(spec.min).max(spec.max);
  return spec.integer ? n.int() : n;
};

/** A number parameter's schema: a value, or a curve when it can be automated. */
export function paramSchema(spec: NumberParam): z.ZodType<ParamValue> {
  if (!spec.automatable) return numberOf(spec);
  const curve = z.object({
    points: z
      .array(z.object({ t: z.number().min(0).max(MAX_SOUND_SEC), v: z.number().min(spec.min).max(spec.max) }))
      .min(1)
      .max(MAX_AUTOMATION_POINTS),
  });
  return z.union([numberOf(spec), curve]);
}

function fieldSchema(spec: ParamSpec): z.ZodType {
  if (spec.kind === 'enum') return z.enum(spec.options as [string, ...string[]]).default(spec.default);
  return paramSchema(spec).default(spec.default);
}

function sourceObject(kind: SourceKind) {
  const shape: Record<string, z.ZodType> = { kind: z.literal(kind) };
  for (const spec of SOURCE_PARAMS[kind]) shape[spec.key] = fieldSchema(spec);
  if (kind === 'sample') {
    // A project audio resource, played from `in` to `out` (seconds of the file)
    shape.media = MediaRefSchema;
    shape.resourceId = IdSchema.optional();
    shape.in = z.number().min(0).default(0);
    shape.out = z.number().positive();
  }
  return z.object(shape);
}

/** What makes a layer's sound: one object per source kind, with that source's parameters. */
export const LayerSourceSchema = z.discriminatedUnion(
  'kind',
  SOURCE_KINDS.map(sourceObject) as unknown as [
    ReturnType<typeof sourceObject>,
    ReturnType<typeof sourceObject>,
    ...ReturnType<typeof sourceObject>[],
  ],
);
/** A source: its kind and its parameters by key (validated by `LayerSourceSchema`). */
export type LayerSource = { kind: SourceKind } & Record<string, unknown>;

const layerSpec = (key: string) => LAYER_PARAMS.find((p) => p.key === key)!;
const masterSpec = (key: string) => MASTER_PARAMS.find((p) => p.key === key)!;
const num = (key: string) => numberOf(layerSpec(key));

export const NoteSchema = z.object({
  at: z.number().min(0).max(MAX_SOUND_SEC),
  dur: z.number().positive().max(MAX_SOUND_SEC),
  /** MIDI pitch (69 = A4, 440 Hz). */
  pitch: z.number().min(12).max(120),
  velocity: z.number().min(0).max(1).default(0.8),
});
export type Note = z.infer<typeof NoteSchema>;

export const TriggerSchema = z.object({
  at: z.number().min(0).max(MAX_SOUND_SEC),
  velocity: z.number().min(0).max(1).default(1),
});
export type Trigger = z.infer<typeof TriggerSchema>;

export const LayerIdSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/);

export const SoundLayerSchema = z.object({
  id: LayerIdSchema,
  name: z.string().min(1).max(80),
  mute: z.boolean().optional(),
  solo: z.boolean().optional(),
  /** Seconds within the sound. */
  start: z.number().min(0).max(MAX_SOUND_SEC).default(0),
  duration: z.number().positive().max(MAX_SOUND_SEC),
  gainDb: paramSchema(layerSpec('gainDb')).default(0),
  pan: paramSchema(layerSpec('pan')).default(0),
  source: LayerSourceSchema,
  amp: z
    .object({ attack: num('attack'), decay: num('decay'), sustain: num('sustain'), release: num('release') })
    .default({ attack: 0.005, decay: 0.1, sustain: 1, release: 0.05 }),
  /** Semitones, glided over the layer. */
  pitch: z.object({ from: num('pitchFrom'), to: num('pitchTo') }).optional(),
  filter: z
    .object({
      type: z.enum(['lowpass', 'highpass', 'bandpass']),
      cutoff: paramSchema(layerSpec('cutoff')),
      resonance: num('resonance').default(0.71),
      envAmount: num('envAmount').default(0),
      envDecay: num('envDecay').default(0.3),
    })
    .optional(),
  drive: num('drive').optional(),
  /** Tonal sources: a sequence; seconds from the layer's start. */
  notes: z.array(NoteSchema).max(256).optional(),
  /** Event sources (footsteps, impacts): when they fire, from the layer's start. */
  triggers: z.array(TriggerSchema).max(2000).optional(),
});
export type SoundLayer = Omit<z.infer<typeof SoundLayerSchema>, 'source'> & { source: LayerSource };

export const SoundMasterSchema = z.object({
  gainDb: numberOf(masterSpec('gainDb')).default(0),
  eq: z.array(EqBandSchema).max(4).optional(),
  reverb: z
    .object({
      mix: numberOf(masterSpec('reverbMix')),
      size: numberOf(masterSpec('reverbSize')).default(0.5),
      damping: numberOf(masterSpec('reverbDamping')).default(0.5),
    })
    .optional(),
  /** A peak limiter at −1 dBFS. */
  limit: z.boolean().default(true),
});
export type SoundMaster = z.infer<typeof SoundMasterSchema>;

export const SOUND_SCORE_KEYS = ['fit', 'sync', 'realism', 'mix'] as const;
export type SoundScoreKey = (typeof SOUND_SCORE_KEYS)[number];

/** An edit the reviewer proposes: a layer's parameter (its source's or its shaping's) or the master's. */
export const SoundEditSchema = z.object({
  id: z.string().min(1).max(40),
  /** A layer's id, or `master`. */
  layer: z.string().min(1).max(40),
  param: z.string().min(1).max(40),
  value: z.number(),
  reason: z.string().max(500).default(''),
  applied: z.boolean().default(false),
});
export type SoundEdit = z.infer<typeof SoundEditSchema>;

/** The audio-visual model's review of a sound in its shot (docs/design/sound-design.md#review-by-the-audio-visual-model-and-re-edit). */
export const SoundReviewSchema = z.object({
  id: z.string().min(1).max(40),
  at: IsoDateSchema,
  model: z.string().max(200).nullable().default(null),
  /** The item it was heard as; null when the sound was heard alone. */
  itemId: IdSchema.nullable().default(null),
  /** The design it heard. */
  designHash: z.string().min(1).max(40),
  scores: z.object({
    fit: z.number().min(0).max(10),
    sync: z.number().min(0).max(10),
    realism: z.number().min(0).max(10),
    mix: z.number().min(0).max(10),
  }),
  overall: z.number().min(0).max(10),
  summary: z.string().max(2000).default(''),
  issues: z
    .array(
      z.object({
        at: z.number().nullable().default(null),
        title: z.string().max(200),
        detail: z.string().max(1000).default(''),
      }),
    )
    .max(20)
    .default([]),
  edits: z.array(SoundEditSchema).max(12).default([]),
});
export type SoundReview = z.infer<typeof SoundReviewSchema>;

export const SoundBounceSchema = z.object({
  resourceId: IdSchema,
  media: MediaRefSchema,
  designHash: z.string().min(1).max(40),
});
export type SoundBounce = z.infer<typeof SoundBounceSchema>;

export const SoundDesignSchema = z
  .object({
    id: IdSchema,
    name: z.string().min(1).max(120),
    /** What it should be: the reviewer's brief. */
    intent: z.string().max(500).optional(),
    durationSec: z.number().min(0.1).max(MAX_SOUND_SEC),
    seed: z.number().int().min(0).max(2_147_483_647).default(1),
    layers: z.array(SoundLayerSchema).min(1).max(MAX_LAYERS),
    master: SoundMasterSchema.default({ gainDb: 0, limit: true }),
    bounce: SoundBounceSchema.nullable().default(null),
    reviews: z.array(SoundReviewSchema).max(5).default([]),
    createdAt: IsoDateSchema,
    updatedAt: IsoDateSchema,
  })
  .refine((d) => new Set(d.layers.map((l) => l.id)).size === d.layers.length, {
    message: 'layer ids must be unique',
    path: ['layers'],
  });
export type SoundDesign = Omit<z.infer<typeof SoundDesignSchema>, 'layers'> & { layers: SoundLayer[] };

/** What a design sounds like, without its name, bounce and reviews: what a bounce and a review are of. */
export function soundContent(d: Pick<SoundDesign, 'durationSec' | 'seed' | 'layers' | 'master'>) {
  return { durationSec: d.durationSec, seed: d.seed, layers: d.layers, master: d.master };
}

/** The design's hash: a bounce or a review of another hash is of an older design. */
export function designHash(d: Pick<SoundDesign, 'durationSec' | 'seed' | 'layers' | 'master'>): string {
  const json = canonicalJson(soundContent(d));
  // Two FNV-1a passes (forward, and over the length-salted text) make a 64-bit name
  return `${fnv1a32(json).toString(16).padStart(8, '0')}${fnv1a32(`${json.length}:${json}`).toString(16).padStart(8, '0')}`;
}

/** Input of `POST …/sounds`: a preset, a full design, or nothing (a plain oscillator). */
export const SoundCreateInputSchema = z.object({
  id: IdSchema.optional(),
  name: z.string().min(1).max(120).optional(),
  preset: z.string().max(60).optional(),
  design: z.unknown().optional(),
});
export const SoundUpdateInputSchema = z.object({ design: z.unknown() });
export const SoundPlaceInputSchema = z.object({
  at: z.number().min(0).max(36_000),
  trackId: IdSchema.optional(),
});
export const SoundReviewInputSchema = z.object({ itemId: IdSchema.optional() });
export const SoundRefineInputSchema = z.object({
  itemId: IdSchema.optional(),
  rounds: z.number().int().min(1).max(3).optional(),
  target: z.number().min(5).max(10).optional(),
});
export const SoundEditsInputSchema = z.object({
  reviewId: z.string().min(1).max(40),
  editIds: z.array(z.string().min(1).max(40)).max(12).optional(),
});
