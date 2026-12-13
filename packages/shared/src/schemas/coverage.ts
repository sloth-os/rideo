import { z } from 'zod';
import { IdSchema, IsoDateSchema } from './common';

/**
 * Coverage (docs/design/coverage.md): a scene shot as one master take, its shots cut as windows of the take. These are
 * the documents that pass between the take, the editor step, the render and the feedback.
 */

const Fraction = z.number().min(0).max(1);

/** A rectangle of a picture in fractions of its width and height: left, top, right, bottom. */
export const NormBoxSchema = z.tuple([Fraction, Fraction, Fraction, Fraction]);
export type NormBox = z.infer<typeof NormBoxSchema>;

/** Where one character is in a frame: everything of it that is visible, and its head (null: not given). */
export const CastBoxSchema = z.object({
  body: NormBoxSchema,
  head: NormBoxSchema.nullable().default(null),
});
export type CastBox = z.infer<typeof CastBoxSchema>;

/** One located frame of a take: who is where, by character id (docs/design/coverage.md#where-everyone-is). */
export const CastFrameSchema = z.object({
  /** Seconds of the take. */
  t: z.number().nonnegative().max(3600),
  cast: z.record(IdSchema, CastBoxSchema).default({}),
});
export type CastFrame = z.infer<typeof CastFrameSchema>;

/** Where the cast is over a take, a frame every `stepSec` (docs/design/coverage.md#where-everyone-is). */
export const TakeCastSchema = z.object({
  stepSec: z.number().positive().max(10),
  frames: z.array(CastFrameSchema).max(1000),
  /** The take's own cuts, seconds: positions are never read across one. */
  cuts: z.array(z.number().nonnegative().max(3600)).max(200).default([]),
  /** Frames the locating model could not answer for. */
  failed: z.number().int().nonnegative().default(0),
  model: z.string().max(200).nullable().default(null),
  at: IsoDateSchema,
});
export type TakeCast = z.infer<typeof TakeCastSchema>;

/** A stretch of a take with sound above its ambience, seconds (docs/design/coverage.md#cuts-in-the-silences). */
export const SoundIslandSchema = z.tuple([z.number().nonnegative(), z.number().nonnegative()]);
export type SoundIsland = z.infer<typeof SoundIslandSchema>;

/** A line heard in a take, with its times (docs/design/coverage.md#what-is-heard). */
export const HeardLineSchema = z.object({
  /** The speaker, when the listener named one of the cast. */
  characterId: IdSchema.nullable().default(null),
  text: z.string().max(2000),
  start: z.number().nonnegative().max(3600),
  end: z.number().nonnegative().max(3600),
});
export type HeardLine = z.infer<typeof HeardLineSchema>;

/** The sound of a take: where it is loud, what is said and when, and where music is heard. */
export const TakeSoundSchema = z.object({
  /** Sound above the ambience, to 50 ms, in time order. */
  islands: z.array(SoundIslandSchema).max(2000).default([]),
  /** The level between the islands, dB (null: not measured, or the take is all sound). */
  floorDb: z.number().min(-120).max(0).nullable().default(null),
  lines: z.array(HeardLineSchema).max(200).default([]),
  /** Stretches where at least a third of the hearings name music. */
  music: z.array(SoundIslandSchema).max(200).default([]),
  /** How many times the take was heard. */
  hearings: z.number().int().nonnegative().default(0),
  model: z.string().max(200).nullable().default(null),
  at: IsoDateSchema,
});
export type TakeSound = z.infer<typeof TakeSoundSchema>;

/**
 * A window of a picture shown full frame, in fractions of the picture's width and height
 * (docs/design/coverage.md#windows).
 */
export const FrameWindowSchema = z
  .object({
    x: Fraction,
    y: Fraction,
    w: z.number().min(0.05).max(1),
    h: z.number().min(0.05).max(1),
  })
  .refine((v) => v.x + v.w <= 1 + 1e-6 && v.y + v.h <= 1 + 1e-6, 'the window leaves the picture');
export type FrameWindow = z.infer<typeof FrameWindowSchema>;

/** How a window moves from `from` to `to` over its item. */
export const WindowEaseSchema = z.enum(['linear', 'inOut']);
export type WindowEase = z.infer<typeof WindowEaseSchema>;

/**
 * How a shot looks into its master take: a punch-in, and a push, a pull or a pan when `to` is set
 * (docs/design/coverage.md#windows).
 */
export const CoverWindowSchema = z.object({
  from: FrameWindowSchema,
  to: FrameWindowSchema.optional(),
  ease: WindowEaseSchema.default('inOut'),
});
export type CoverWindow = z.infer<typeof CoverWindowSchema>;

/** A figure the frame cuts in a shot (docs/design/coverage.md#the-checks). */
export const FramingIssueSchema = z.object({
  characterId: IdSchema.nullable(),
  what: z.enum(['headcut', 'sliced', 'clipped', 'headroom']),
  detail: z.string().max(200).default(''),
  /** The part of the shot it lasts, 0–1. */
  share: z.number().min(0).max(1),
  /** Seconds of the take where it is first seen. */
  at: z.number().nonnegative(),
});
export type FramingIssue = z.infer<typeof FramingIssueSchema>;

/** A shot's cut from its scene's master take (docs/design/coverage.md#the-editor-step). */
export const TakeCoverSchema = z.object({
  /** The master it was cut from (`clip.masters[].id`). */
  masterId: IdSchema,
  /** Seconds of the master the shot plays. */
  in: z.number().nonnegative().max(3600),
  out: z.number().positive().max(3600),
  /** Null: the whole frame. */
  window: CoverWindowSchema.nullable().default(null),
  /** The characters the window was fitted to. */
  subjects: z.array(IdSchema).max(12).default([]),
  /** The rows of the master behind the frame, on the scale of a 1080-row film (docs/design/coverage.md#the-checks). */
  rows: z.number().int().min(1).max(1080).default(1080),
  /** The figures the frame cuts. */
  framing: z.array(FramingIssueSchema).max(20).default([]),
  /** What the editor step decided, and what it could not do, for people and for the feedback. */
  notes: z.array(z.string().max(300)).max(12).default([]),
});
export type TakeCover = z.infer<typeof TakeCoverSchema>;
