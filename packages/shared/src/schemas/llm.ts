import { z } from 'zod';
import { REVIEW_DIMENSIONS } from './ai-review';
import {
  FeedbackFramingSchema,
  FeedbackMovementSchema,
  FeedbackSettingsPatchSchema,
  HEARD_DIMENSION_IDS,
  RetrospectiveAreaSchema,
  VISION_DIMENSION_IDS,
} from './feedback';
import { SCENE_CONTINUITY_MAX } from './screenplay';

/**
 * Structured LLM task outputs (docs/design/ai-gateway.md#structured-tasks). Lenient by design: real models
 * drift, so numbers are coerced, enums fall back and optional members default. The server normalizes
 * these into documents; the mock gateway validates its fixtures against the same schemas.
 */
const str = (max = 4000) => z.string().max(max).catch('').default('');
/** A text cut at `max` rather than lost when the model writes more. */
const clipped = (max: number) =>
  z
    .string()
    .catch('')
    .transform((s) => s.slice(0, max));
const num = (fallback: number) => z.coerce.number().catch(fallback).default(fallback);

export const LlmIdentitySchema = z.object({
  age: str(100),
  gender: str(100),
  ethnicity: str(200),
  build: str(200),
  height: str(100),
  face: str(1000),
  hair: str(500),
  eyes: str(300),
  skin: str(300),
  distinguishingMarks: str(1000),
});
export type LlmIdentity = z.infer<typeof LlmIdentitySchema>;

export const LlmWardrobeSchema = z.object({ name: z.string().min(1).max(120), description: str(1000) });

export const LlmCharacterSchema = z.object({
  name: z.string().min(1).max(120),
  role: z
    .enum(['protagonist', 'antagonist', 'supporting', 'minor'])
    .catch('supporting')
    .default('supporting'),
  summary: str(),
  identity: LlmIdentitySchema.catch(LlmIdentitySchema.parse({})).default(LlmIdentitySchema.parse({})),
  wardrobe: z.array(LlmWardrobeSchema).catch([]).default([]),
  personality: str(2000),
  voice: str(1000),
});
export type LlmCharacter = z.infer<typeof LlmCharacterSchema>;

/** A location or prop the writer introduces (docs/design/elements.md). */
export const LlmElementSchema = z.object({ name: z.string().min(1).max(120), description: str(2000) });
export type LlmElement = z.infer<typeof LlmElementSchema>;

export const LlmDialogueSchema = z.object({
  character: z.string().max(200),
  line: z.string().max(4000),
  parenthetical: z.string().max(400).optional().catch(undefined),
});

export const LlmSceneSchema = z.object({
  beatIndex: z.coerce.number().int().nonnegative().optional().catch(undefined),
  heading: z.string().min(1).max(300),
  location: str(300),
  timeOfDay: str(60),
  summary: str(),
  action: str(20000),
  dialogue: z.array(LlmDialogueSchema).catch([]).default([]),
  characters: z.array(z.string().max(120)).catch([]).default([]),
  /** Names of the props in the scene (the location is `location`). */
  props: z.array(z.string().max(120)).catch([]).default([]),
  estDurationSec: num(60),
  /** Prompt version 2: the state at the scene's start (docs/design/continuity.md#storytelling). */
  continuity: clipped(SCENE_CONTINUITY_MAX),
});
export type LlmScene = z.infer<typeof LlmSceneSchema>;

export const LlmStyleSchema = z.object({
  visual: str(2000),
  palette: str(1000),
  camera: str(1000),
  lighting: str(1000),
});

export const ScreenplayGenerateOutputSchema = z.object({
  title: z.string().min(1).max(200),
  logline: str(1000),
  synopsis: str(20000),
  genre: str(200),
  tone: str(200),
  style: LlmStyleSchema.catch(LlmStyleSchema.parse({})).default(LlmStyleSchema.parse({})),
  characters: z.array(LlmCharacterSchema).min(1).max(20),
  locations: z.array(LlmElementSchema).max(60).catch([]).default([]),
  props: z.array(LlmElementSchema).max(60).catch([]).default([]),
  outline: z
    .array(
      z.object({
        title: str(200),
        summary: z.string().min(1).max(4000),
        estDurationSec: num(90),
        /** Prompt version 2: setup, inciting, complication, midpoint, crisis, climax or resolution. */
        purpose: str(60),
      }),
    )
    .min(1)
    .max(400),
  scenes: z.array(LlmSceneSchema).min(1).max(60),
  ended: z.boolean().catch(true).default(true),
  /** The brief allows nobody on screen but the cast (docs/design/continuity.md#quality-checks-in-the-gate). */
  castOnly: z.boolean().catch(false).default(false),
});
export type ScreenplayGenerateOutput = z.infer<typeof ScreenplayGenerateOutputSchema>;

export const ScreenplayExtendOutputSchema = z.object({
  scenes: z.array(LlmSceneSchema).min(1).max(30),
  /** Locations and props that first appear in these scenes. */
  locations: z.array(LlmElementSchema).max(30).catch([]).default([]),
  props: z.array(LlmElementSchema).max(30).catch([]).default([]),
});
export type ScreenplayExtendOutput = z.infer<typeof ScreenplayExtendOutputSchema>;

const FRAMINGS = [
  'extreme_wide',
  'wide',
  'medium',
  'medium_close',
  'close_up',
  'extreme_close_up',
  'over_shoulder',
  'pov',
  'insert',
] as const;
const MOVEMENTS = [
  'static',
  'pan',
  'tilt',
  'dolly_in',
  'dolly_out',
  'tracking',
  'handheld',
  'crane',
  'zoom',
  'orbit',
] as const;

/** One character's place in a shot's first frame, by name: its side of the frame and the way it faces. */
export const LlmPlacementSchema = z.object({
  name: z.string().min(1).max(120),
  side: z.preprocess(
    (v) => (typeof v === 'string' ? v.toLowerCase().replace(/^center$/, 'centre') : v),
    z.enum(['left', 'centre', 'right']),
  ),
  facing: z.preprocess(
    (v) => (typeof v === 'string' ? v.toLowerCase() : v),
    z.enum(['left', 'right', 'camera', 'away']),
  ),
});

export const LlmShotSchema = z.object({
  description: z.string().min(1).max(4000),
  action: str(4000),
  camera: z
    .object({
      framing: z.enum(FRAMINGS).catch('medium').default('medium'),
      movement: z.enum(MOVEMENTS).catch('static').default('static'),
    })
    .catch({ framing: 'medium', movement: 'static' })
    .default({ framing: 'medium', movement: 'static' }),
  characters: z.array(z.string().max(120)).catch([]).default([]),
  durationSec: num(6),
  continuity: z.enum(['cut', 'continuous']).catch('cut').default('cut'),
  dialogue: z
    .array(z.object({ character: z.string().max(200), line: z.string().max(2000) }))
    .catch([])
    .default([]),
  /** Names of the scene's props visible in this shot. */
  props: z.array(z.string().max(120)).catch([]).default([]),
  /** Prompt version 2: a real focal length and what the last frame shows (docs/design/continuity.md#shot-planning). */
  lensMm: z.coerce.number().int().min(8).max(800).optional().catch(undefined),
  endState: str(1000),
  /** Who is on which side of the first frame, facing which way (docs/design/director-desk.md#following-the-shot-plan). */
  layout: lenientArray(LlmPlacementSchema, 8).optional(),
});
export type LlmShot = z.infer<typeof LlmShotSchema>;

export const ClipPlanOutputSchema = z.object({ shots: z.array(LlmShotSchema).min(1).max(60) });
export type ClipPlanOutput = z.infer<typeof ClipPlanOutputSchema>;

export const MediaDescribeOutputSchema = z.object({
  summary: str(4000),
  style: str(1000),
  setting: str(1000),
  people: z
    .array(
      z.object({
        label: str(120),
        description: str(2000),
        identity: LlmIdentitySchema.partial().catch({}).default({}),
      }),
    )
    .catch([])
    .default([]),
});
export type MediaDescribeOutput = z.infer<typeof MediaDescribeOutputSchema>;

export const CharacterDescribeOutputSchema = z.object({
  summary: str(4000),
  identity: LlmIdentitySchema,
  wardrobe: z.array(LlmWardrobeSchema).catch([]).default([]),
});
export type CharacterDescribeOutput = z.infer<typeof CharacterDescribeOutputSchema>;

const JudgeScoreSchema = z.object({
  score: z.coerce.number().min(0).max(1).catch(0),
  issues: z.array(z.string().max(500)).catch([]).default([]),
});

/** The objects of a list a model filled with strays too ("Sammy is absent"): the strays dropped. */
const objectsOnly = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : v);

/**
 * A judged frame numbered `frameIndex` is read by that number, and a frame with no number by its place in the list:
 * qwen4-max numbered its frames so on December 11, 2026 (docs/design/ai-gateway.md#structured-tasks).
 */
const numberedFrames = (v: unknown) =>
  Array.isArray(v)
    ? v.map((f, i) => {
        if (!f || typeof f !== 'object' || Array.isArray(f)) return f;
        const frame = f as Record<string, unknown>;
        if (frame.index !== undefined && frame.index !== null) return frame;
        return { ...frame, index: frame.frameIndex ?? i };
      })
    : v;

export const JudgeOutputSchema = z.object({
  frames: z.preprocess(
    numberedFrames,
    z
      .array(
        z.object({
          index: z.coerce.number().int().nonnegative(),
          characters: z.preprocess(
            objectsOnly,
            z.array(
              z.object({
                /** Models sometimes name the character instead; the server maps a name to its id. */
                characterId: z.string().optional().catch(undefined),
                name: z.string().max(200).optional().catch(undefined),
                present: z.boolean().catch(false),
                identityScore: z.coerce.number().min(0).max(1).catch(0),
                outfitScore: z.coerce.number().min(0).max(1).optional().catch(undefined),
                issues: z.array(z.string().max(500)).catch([]).default([]),
              }),
            ),
          ),
          /** Present when the request listed elements (rule E4). */
          elements: z
            .preprocess(
              objectsOnly,
              z.array(
                z.object({
                  elementId: z.string().optional().catch(undefined),
                  name: z.string().max(200).optional().catch(undefined),
                  present: z.boolean().catch(false),
                  score: z.coerce.number().min(0).max(1).catch(0),
                  issues: z.array(z.string().max(500)).catch([]).default([]),
                }),
              ),
            )
            .catch([])
            .default([]),
          /** Quality checks (docs/design/continuity.md#quality-checks-in-the-gate): asked with `qualityChecks`. */
          physics: JudgeScoreSchema.optional().catch(undefined),
          /** Against the scene reference frame, when one was sent. */
          continuity: JudgeScoreSchema.optional().catch(undefined),
          /** Cast members of `absent` seen in the frame (quality checks). */
          extras: z.array(z.string().max(80)).max(10).catch([]).default([]),
          /** Any other person or animal in the frame, briefly (quality checks). */
          others: z.array(z.string().max(200)).max(10).catch([]).default([]),
          /** Anyone or anything shown twice that should appear once, a ghost included (quality checks). */
          duplicates: z.array(z.string().max(200)).max(10).catch([]).default([]),
        }),
      )
      .min(1),
  ),
});
export type JudgeOutput = z.infer<typeof JudgeOutputSchema>;

/** Footage suggestions arrive flat ({kind, description, ...params}); the server maps them to EditSuggestion. */
export const LlmSuggestionSchema = z.looseObject({
  kind: z.string(),
  description: str(1000),
  rationale: str(2000),
  confidence: z.coerce.number().min(0).max(1).catch(0.5).default(0.5),
});
export const FootageAnalyzeOutputSchema = z.object({
  summary: str(8000),
  suggestions: z.array(LlmSuggestionSchema).catch([]).default([]),
});
export type FootageAnalyzeOutput = z.infer<typeof FootageAnalyzeOutputSchema>;

/** A composition per cue of the score (docs/design/post-audio.md#score-one-cue-per-scene). */
export const ScorePlanOutputSchema = z.object({
  cues: z
    .array(
      z.object({
        index: z.coerce.number().int().nonnegative(),
        prompt: z.string().min(3).max(800),
        bpm: z.coerce.number().int().min(40).max(220).optional().catch(undefined),
      }),
    )
    .min(1)
    .max(200),
});
export type ScorePlanOutput = z.infer<typeof ScorePlanOutputSchema>;

/** Sound effects planned from the shots' action lines (docs/design/post-audio.md#effects-from-action-lines). */
export const SfxPlanOutputSchema = z.object({
  effects: z
    .array(
      z.object({
        shot: z.coerce.number().int().nonnegative(),
        description: z.string().min(3).max(300),
        at: z.coerce.number().nonnegative().catch(0).default(0),
        durationSec: z.coerce.number().min(0.5).max(22).catch(2).default(2),
        kind: z.enum(['spot', 'ambience']).catch('spot').default('spot'),
      }),
    )
    .max(600)
    .catch([])
    .default([]),
});
export type SfxPlanOutput = z.infer<typeof SfxPlanOutputSchema>;

/** Translated dialogue lines (docs/design/localization.md#translation). */
export const TranslateOutputSchema = z.object({
  lines: z.array(z.object({ key: z.string().max(100), text: z.string().min(1).max(2000) })).max(2000),
});
export type TranslateOutput = z.infer<typeof TranslateOutputSchema>;

/** Where the main subject is in each frame (docs/design/finishing.md#auto-reframe-and-cut-downs). */
export const FocusOutputSchema = z.object({
  frames: z
    .array(
      z.object({
        index: z.coerce.number().int().nonnegative(),
        x: z.coerce.number().min(0).max(1).catch(0.5),
        y: z.coerce.number().min(0).max(1).catch(0.5),
      }),
    )
    .max(20),
});
export type FocusOutput = z.infer<typeof FocusOutputSchema>;

/**
 * Where each character is in one frame of a master take (docs/design/coverage.md#where-everyone-is): boxes in pixels
 * of the square picture the frame is sent in (`LOCATE_PICTURE` on a side), left, top, right, bottom.
 */
const PictureBox = z.tuple([z.coerce.number(), z.coerce.number(), z.coerce.number(), z.coerce.number()]);
export const CoverageLocateOutputSchema = z.object({
  characters: z
    .array(
      z.object({
        name: z.string().max(200),
        body: PictureBox,
        head: PictureBox.nullish().catch(null),
      }),
    )
    .max(30)
    .catch([]),
});
export type CoverageLocateOutput = z.infer<typeof CoverageLocateOutputSchema>;
/** The side of the square picture a frame is located in: pixels and thousandths are the same numbers. */
export const LOCATE_PICTURE = 1000;
export const LOCATE_FRAME_LABEL = 'Frame';

/** What is heard in a master take, with times (docs/design/coverage.md#what-is-heard). */
const Seconds = z.coerce.number().min(0).max(3600).catch(0);
export const CoverageHearOutputSchema = z.object({
  lines: z
    .array(
      z.object({
        who: z.string().max(200).catch(''),
        text: z.string().max(2000),
        start: Seconds,
        end: Seconds,
      }),
    )
    .max(200)
    .catch([]),
  music: z
    .object({
      present: z.boolean().catch(false),
      stretches: z
        .array(z.object({ start: Seconds, end: Seconds, what: z.string().max(300).catch('') }))
        .max(100)
        .catch([]),
    })
    .catch({ present: false, stretches: [] }),
});
export type CoverageHearOutput = z.infer<typeof CoverageHearOutputSchema>;

/** The best thumbnails among candidate frames, best first (docs/design/finishing.md#thumbnails). */
export const ThumbnailPickOutputSchema = z.object({
  picks: z
    .array(z.object({ index: z.coerce.number().int().nonnegative(), reason: str(300) }))
    .min(1)
    .max(10),
});
export type ThumbnailPickOutput = z.infer<typeof ThumbnailPickOutputSchema>;

/**
 * `frame.reconcile` (docs/design/first-pass.md#the-video-reads-its-first-frame): the shot's text as its first frame
 * shows it, so the video model's prompt never contradicts the picture it starts from.
 */
export interface FrameReconcileInput {
  /** The scene's opening frame follows the frame ("Opening frame:"): the place, its props and light must agree with it. */
  opening?: boolean;
  shot: {
    description: string;
    action: string;
    endState: string;
    framing: string;
    movement: string;
    durationSec: number;
    /** Who is in it, with how they look. */
    cast: { name: string; look: string }[];
  };
}

export const FrameReconcileOutputSchema = z.object({
  description: str(3000),
  action: str(2000),
  conflicts: lenientArray(str(400), 20),
  /**
   * Each person, prop or landmark the shot names that the frame does not show at all: a frame that leaves one out is
   * kept last (docs/design/first-pass.md#frames-that-follow-their-shot).
   */
  missing: lenientArray(str(200), 10),
  /** The frame contradicts what the shot needs (who, where, facing, what is held, a duplicate, the framing). */
  redraw: z.boolean().catch(false).default(false),
  /** With `redraw`: what the next drawing must show, said positively, for the frame drawn again. */
  fix: clipped(1500),
});
export type FrameReconcileOutput = z.infer<typeof FrameReconcileOutputSchema>;

/**
 * `reference.check` (docs/design/first-pass.md#references-that-match-their-subject): a reference as it is drawn, against
 * its subject's description and the views drawn before it.
 */
export interface ReferenceCheckInput {
  subject: {
    kind: 'character' | 'location' | 'prop' | 'style';
    name: string;
    /** A character's identity and outfit, a place's or prop's description. */
    description: string;
  };
  /** The view drawn (`full_body`, `establishing`…). */
  view: string;
  /** How many earlier views of the subject come before the new one. */
  earlier: number;
}

export const ReferenceCheckOutputSchema = z.object({
  matches: z.boolean().catch(true).default(true),
  issues: lenientArray(str(400), 20),
  /** When it does not match: what the next drawing must show, said positively. */
  fix: clipped(1500),
});
export type ReferenceCheckOutput = z.infer<typeof ReferenceCheckOutputSchema>;

/** `brief.adapt` (docs/design/first-pass.md#the-brief-adapted-for-the-video-model). */
export interface BriefAdaptInput {
  prompt: string;
  targetDurationSec: number;
  video: VideoModelFacts;
}

export const BriefAdaptOutputSchema = z.object({
  moments: lenientArray(z.object({ asked: str(400), why: str(400), filmed: str(600) }), 20),
  prompt: str(20000),
});
export type BriefAdaptOutput = z.infer<typeof BriefAdaptOutputSchema>;

export const LLM_TASKS = [
  'media.describe',
  'screenplay.generate',
  'screenplay.extend',
  'clip.plan',
  'character.describe',
  'consistency.judge',
  'voice.judge',
  'sound.check',
  'footage.analyze',
  'score.plan',
  'sfx.plan',
  'dialogue.translate',
  'reframe.focus',
  'thumbnail.pick',
  'frame.caption',
  'feedback.scene',
  'feedback.listen',
  'feedback.film',
  'screenplay.review',
  'screenplay.revise',
  'storyboard.review',
  'take.watch',
  'cast.review',
  'frame.reconcile',
  'reference.check',
  'brief.adapt',
  'previz.block',
  'previz.review',
  'coverage.locate',
  'coverage.hear',
  /** docs/design/sound-design.md#review-by-the-audio-visual-model-and-re-edit */
  'sound.review',
] as const;
export type LlmTaskId = (typeof LLM_TASKS)[number];

/**
 * The scores an answer must give, by task (docs/design/ai-gateway.md#structured-tasks). The schemas keep the scores
 * they can read and drop the rest, so an answer without one of these is invalid and repaired, never judged on what is
 * left: a scene whose picture scores were dropped was scored on its sound alone (fp56).
 */
export const REQUIRED_SCORES: Partial<Record<LlmTaskId, readonly string[]>> = {
  'feedback.scene': VISION_DIMENSION_IDS,
  'feedback.film': VISION_DIMENSION_IDS,
  'screenplay.review': REVIEW_DIMENSIONS.screenplay,
  'cast.review': REVIEW_DIMENSIONS.cast,
  'storyboard.review': REVIEW_DIMENSIONS.storyboard,
  'previz.review': REVIEW_DIMENSIONS.previz,
  'sound.review': ['fit', 'sync', 'realism', 'mix'],
};

/** The scores of `REQUIRED_SCORES[task]` a parsed answer lacks: empty when it gives them all or the task needs none. */
export function missingScores(task: LlmTaskId, answer: unknown): string[] {
  const required = REQUIRED_SCORES[task];
  if (!required) return [];
  const scores = (answer as { scores?: Record<string, unknown> } | null | undefined)?.scores ?? {};
  return required.filter((d) => typeof scores[d] !== 'number' || !Number.isFinite(scores[d]));
}

export const TASK_MARKER_PATTERN = /rideo-task:\s*([a-z.]+)/;

/**
 * Task inputs: the server sends `INPUT:\n<json>` as the first user text, followed by labelled images.
 * The shapes are part of the server ↔ LLM contract (the mock gateway reads them).
 */
/** What prompt version 2 adds to the writing tasks (docs/design/continuity.md#storytelling). */
export interface DialogueDirection {
  /** A CEFR level and what it means for the writer; absent when the project sets none. */
  dialogueLevel?: string;
  dialogueGuidance?: string;
  /** The longest line, in words, that a shot of the video model can speak. */
  maxWordsPerLine?: number;
}

/**
 * What version 2 tells a writer or a planner about the video model and the cast, as their reviewers are told
 * (docs/design/first-pass.md#one-rubric-for-the-maker-and-the-reviewer).
 */
export interface MakerFacts {
  video?: VideoModelFacts;
  /** Nobody but the cast may appear on screen. */
  castOnly?: boolean;
}

/**
 * The project's characters, places and props, whose exact names the writer keeps for the ones its film has
 * (docs/design/continuity.md#storytelling), built by `existingNames`: absent from an input when the project has none.
 */
export interface ExistingNames {
  /** Each character's name, role and look in one line. */
  characters: { name: string; role: string; identity: string }[];
  /** Locations and props (no scene names a style): kind, name and aliases. */
  elements: { kind: 'location' | 'prop'; name: string; aliases: string[] }[];
}

export interface ScreenplayGenerateInput extends DialogueDirection, MakerFacts {
  prompt: string;
  targetDurationSec: number;
  pilotDurationSec: number;
  language: string;
  aspectRatio: string;
  attachments: { kind: 'image' | 'video'; description: string }[];
  /** The project's characters and places before the screenplay is written (a library's cast, say). */
  existing?: ExistingNames;
}

export interface ScreenplayExtendInput extends DialogueDirection, MakerFacts {
  title: string;
  logline: string;
  synopsis: string;
  language: string;
  characters: { name: string; summary: string }[];
  /** Existing locations and props: reuse these names. */
  locations: { name: string; description: string }[];
  props: { name: string; description: string }[];
  /** The project's characters and places with their roles, looks and aliases: their names are kept. */
  existing?: ExistingNames;
  previousScenes: { index: number; heading: string; summary: string }[];
  beats: { index: number; title: string; summary: string; estDurationSec: number; purpose?: string }[];
  /** Version 2: the user's brief, the last written scene in full and the beats after the requested ones. */
  brief?: string;
  lastScene?: {
    heading: string;
    timeOfDay: string;
    continuity: string;
    summary: string;
    action: string;
    dialogue: { character: string; line: string }[];
  };
  upcomingBeats?: { index: number; title: string; summary: string; purpose?: string }[];
}

export interface ClipPlanInput extends DialogueDirection, MakerFacts {
  scene: {
    heading: string;
    summary: string;
    action: string;
    dialogue: { character: string; line: string }[];
    estDurationSec: number;
    location: { name: string; description: string } | null;
    props: { name: string; description: string }[];
    /** Version 2. */
    timeOfDay?: string;
    continuity?: string;
  };
  characters: { name: string; summary: string }[];
  style: string;
  limits: { minDurationSec: number; maxDurationSec: number };
  targetDurationSec: number;
  /** Version 2: the brief, the words a shot can hold and the last shot of the previous scene. */
  brief?: string;
  maxWordsPerShot?: number;
  previousShot?: { description: string; endState: string } | null;
  /** What a new plan must do (a feedback recommendation, docs/design/feedback.md#actions). */
  direction?: string;
  /**
   * Version 2: the video model renders consecutive shots together from the first one's frame
   * (docs/design/multi-shot.md#planning-for-sequences).
   */
  sequence?: { maxShots: number; maxDurationSec: number };
  /**
   * The scene is filmed as one master take and its shots cut from it (docs/design/coverage.md#the-request): the plan
   * is made of framings of one continuous action, within the model's longest take.
   */
  masterTake?: { maxDurationSec: number };
}

export interface MediaDescribeInput {
  imageCount: number;
  videoFrameCount: number;
  prompt: string;
}

export interface CharacterDescribeInput {
  name: string;
}

export interface JudgeInput {
  characters: { id: string; name: string; identity: string; referenceCount: number }[];
  /** Locations and props to verify too (rule E4); omitted when the project does not judge elements. */
  elements?: { id: string; kind: string; name: string; description: string; referenceCount: number }[];
  frameCount: number;
  shotDescription: string;
  /** Score physics (and continuity against the scene reference frame) too. */
  qualityChecks?: boolean;
  sceneReference?: boolean;
  /** Cast members who must not be in the frame, with how they look (quality checks). */
  absent?: { name: string; look: string }[];
}

export interface FootageAnalyzeInput {
  durationSec: number;
  scenes: { start: number; end: number }[];
  silences: { start: number; end: number }[];
  blackSegments: { start: number; end: number }[];
  loudnessLufs: number | null;
  transcript: { start: number; end: number; text: string }[];
  thumbnailCount: number;
}

/** Speaker check of a native-audio take (rule V4, docs/design/dialogue.md#rules). */
export const VoiceJudgeOutputSchema = z.object({
  speakers: z.array(
    z.object({
      characterId: z.string(),
      present: z.boolean().catch(false),
      score: z.coerce.number().min(0).max(1).catch(0),
      issues: z.array(z.string().max(500)).catch([]).default([]),
    }),
  ),
});
export type VoiceJudgeOutput = z.infer<typeof VoiceJudgeOutputSchema>;

export interface VoiceJudgeInput {
  speakers: { characterId: string; name: string; description: string }[];
  lines: { speaker: string; text: string }[];
}

export interface ScorePlanInput {
  film: { title: string; logline: string; genre: string; tone: string; style: string };
  /** The user's direction for the whole score ('' when none). */
  direction: string;
  cues: {
    index: number;
    durationSec: number;
    heading: string;
    summary: string;
    action: string;
    /** People speak in the scene: keep the cue under the dialogue. */
    dialogue: boolean;
  }[];
}

export interface SfxPlanInput {
  maxPerShot: number;
  shots: { index: number; durationSec: number; description: string; action: string; location: string }[];
}

export interface TranslateInput {
  /** BCP 47 code and English name of the target language. */
  language: string;
  languageName: string;
  film: { title: string; logline: string; tone: string };
  /** Names stay as they are. */
  characters: { name: string; summary: string }[];
  scene: string;
  lines: { key: string; speaker: string; text: string }[];
}

export interface FocusInput {
  shot: string;
  characters: string[];
  frames: { index: number; t: number }[];
}

export interface CoverageLocateInput {
  /** The characters to look for: each one's name and what it looks like. */
  cast: { name: string; look: string }[];
  /** The side of the square picture, in pixels. */
  picture: number;
}

export interface CoverageHearInput {
  /** The characters, each with its voice (or that it has no words). */
  cast: { name: string; voice: string }[];
  durationSec: number;
}

export interface ThumbnailPickInput {
  title: string;
  count: number;
  frames: { index: number; t: number }[];
}

/** Labels of the frames sent to the reframe and thumbnail tasks. */
export const FOCUS_FRAME_LABEL = 'Frame';
/** The labels of `reference.check`'s images: the earlier views, then the new one. */
export const REFERENCE_CHECK_EARLIER_LABEL = 'Earlier view';
export const REFERENCE_CHECK_NEW_LABEL = 'New view:';
/** The first frame a take starts from, as `frame.reconcile` sees it (docs/design/first-pass.md#the-video-reads-its-first-frame). */
export const RECONCILE_FRAME_LABEL = 'First frame:';
/** The scene's opening frame beside a frame read against its shot. */
export const RECONCILE_OPENING_LABEL = 'Opening frame:';

export const INPUT_PREFIX = 'INPUT:\n';
export const JUDGE_SCENE_REFERENCE_LABEL = 'Scene reference frame';
export const FEEDBACK_STRIP_LABEL = 'Shot strip';
export const VOICE_REFERENCE_LABEL = 'Reference voice for character';
export const TAKE_AUDIO_LABEL = 'Take audio';
/** The take or the scene as a video with its sound, for the audio-visual model. */
export const TAKE_VIDEO_LABEL = 'Take video with sound';
export const SCENE_VIDEO_LABEL = 'Scene video with sound';
/** A designed sound where it plays (docs/design/sound-design.md#review-by-the-audio-visual-model-and-re-edit). */
export const SOUND_VIDEO_LABEL = 'Sound in its scene';
export const JUDGE_REFERENCE_LABEL = 'Reference images for character';
export const JUDGE_ELEMENT_REFERENCE_LABEL = 'Reference images for element';
export const JUDGE_FRAME_LABEL = 'Candidate frame';

/** A yes or no from a model, which may write it as a string. */
const flag = z
  .preprocess((v) => (typeof v === 'string' ? /^\s*(true|yes|1)\s*$/i.test(v) : Boolean(v)), z.boolean())
  .catch(false);

/**
 * A sound check answered as a list (omni models do not always keep to JSON mode): the whole answer as its only item,
 * or just the utterances.
 */
function soundAnswer(v: unknown): unknown {
  if (!Array.isArray(v)) return v;
  const first = v[0] as Record<string, unknown> | undefined;
  if (v.length === 1 && first && typeof first === 'object' && ('speech' in first || 'music' in first))
    return first;
  return { speech: v };
}

/**
 * What the audio-visual model heard in a take (`sound.check`, docs/design/continuity.md#quality-checks-in-the-gate):
 * lenient, `soundVerdict` judges it.
 */
const SoundCheckObjectSchema = z.object({
  speech: z
    .array(
      z.object({
        text: z.string().max(1000).catch(''),
        /** The cast name of who speaks, null when it is unclear. */
        speaker: z.string().max(80).nullable().optional().catch(null),
        voice: z.string().max(120).optional().catch(undefined),
        lipSync: z.coerce.number().min(0).max(1).optional().catch(undefined),
      }),
    )
    .max(30)
    .catch([])
    .default([]),
  music: flag.default(false),
  sounds: z.array(z.string().max(120)).max(12).catch([]).default([]),
  score: z.coerce.number().min(0).max(1).optional().catch(undefined),
  issues: z.array(z.string().max(300)).max(10).catch([]).default([]),
});
export const SoundCheckOutputSchema = z.preprocess(soundAnswer, SoundCheckObjectSchema);
export type SoundCheckOutput = z.infer<typeof SoundCheckObjectSchema>;

export interface SoundCheckInput {
  shot: { description: string; action: string; place: string; durationSec: number };
  /** The shot's lines, each with its speaker's voice; empty for a shot without lines. */
  lines: { character: string; voice: string; line: string }[];
  /** Every character's voice, so a line in an off-frame character's voice is named; `inFrame`: in the shot. */
  cast: { name: string; voice: string; inFrame: boolean }[];
  /** Takes may carry music (otherwise the film's score comes later). */
  music: boolean;
}

/** Feedback tasks (docs/design/feedback.md#how-a-film-is-watched): lenient, the server assembles the document. */
/** A 0–10 score; null, '' or anything unreadable is no score, never a 0 (docs/design/ai-gateway.md#structured-tasks). */
const score10 = z
  .preprocess((v) => (v === null || v === '' ? undefined : v), z.coerce.number().min(0).max(10).optional())
  .catch(undefined);
export const VisionScoresSchema = z
  .object({
    storytelling: score10,
    continuity: score10,
    character: score10,
    temporal: score10,
    physics: score10,
    realism: score10,
    cinematography: score10,
    editing: score10,
    /** Scored only by the audio-visual model, which hears the scene. */
    dialogue: score10,
    sound: score10,
  })
  .catch({})
  .default({});
export type VisionScores = z.infer<typeof VisionScoresSchema>;
const visionDimension = z.enum(HEARD_DIMENSION_IDS).catch('cinematography');
const optionalText = (max: number) => z.string().max(max).optional().catch(undefined);

export const LlmFeedbackActionSchema = z
  .object({
    kind: z.enum(['regenerate_shot', 'replan_scene', 'settings', 'note']).catch('note'),
    description: optionalText(4000),
    action: optionalText(4000),
    negativePrompt: optionalText(2000),
    framing: FeedbackFramingSchema.optional().catch(undefined),
    movement: FeedbackMovementSchema.optional().catch(undefined),
    /** Who is in frame after a shot's change, by name. */
    characters: z.array(z.string().min(1).max(100)).max(10).optional().catch(undefined),
    direction: optionalText(2000),
    /** The film call names a scene by its number. */
    scene: z.coerce.number().int().nonnegative().optional().catch(undefined),
    settings: FeedbackSettingsPatchSchema.optional().catch(undefined),
  })
  .catch({ kind: 'note' });
export type LlmFeedbackAction = z.infer<typeof LlmFeedbackActionSchema>;

export const FeedbackSceneOutputSchema = z.object({
  scores: VisionScoresSchema,
  summary: str(3000),
  strengths: z.array(z.string().max(400)).max(10).catch([]).default([]),
  issues: z
    .array(
      z.object({
        shot: z.coerce.number().int().nonnegative().optional().catch(undefined),
        dimension: visionDimension,
        severity: z.enum(['critical', 'major', 'minor']).catch('minor').default('minor'),
        title: z.string().min(1).max(200),
        detail: str(1500),
        at: z.coerce.number().min(0).max(1).optional().catch(undefined),
        /** Seconds from the start of the scene's video, when the model watched one. */
        time: z.coerce.number().min(0).optional().catch(undefined),
      }),
    )
    .max(40)
    .catch([])
    .default([]),
  recommendations: z
    .array(
      z.object({
        shot: z.coerce.number().int().nonnegative().optional().catch(undefined),
        dimension: visionDimension,
        priority: z.coerce.number().int().min(1).max(3).catch(2).default(2),
        title: z.string().min(1).max(200),
        detail: str(2000),
        action: LlmFeedbackActionSchema.optional().catch(undefined),
      }),
    )
    .max(30)
    .catch([])
    .default([]),
  /** Every line heard in the scene's video: seconds from its start, the speaker, the words. */
  transcript: z
    .array(
      z.object({
        time: z.coerce.number().min(0).catch(0),
        speaker: z.string().max(80).catch(''),
        text: z.string().max(1000).catch(''),
      }),
    )
    .max(200)
    .catch([])
    .default([]),
});
export type FeedbackSceneOutput = z.infer<typeof FeedbackSceneOutputSchema>;

export const FeedbackFilmOutputSchema = z.object({
  scores: VisionScoresSchema,
  summary: str(6000),
  strengths: z.array(z.string().max(400)).max(12).catch([]).default([]),
  recommendations: z
    .array(
      z.object({
        dimension: visionDimension,
        priority: z.coerce.number().int().min(1).max(3).catch(2).default(2),
        title: z.string().min(1).max(200),
        detail: str(3000),
        scenes: z.array(z.coerce.number().int().nonnegative()).max(100).catch([]).default([]),
        action: LlmFeedbackActionSchema.optional().catch(undefined),
      }),
    )
    .max(20)
    .catch([])
    .default([]),
  lessons: z
    .array(
      z.object({
        area: RetrospectiveAreaSchema.catch('quality'),
        title: z.string().min(1).max(200),
        detail: str(2000),
      }),
    )
    .max(12)
    .catch([])
    .default([]),
});
export type FeedbackFilmOutput = z.infer<typeof FeedbackFilmOutputSchema>;

export interface FeedbackFilmBrief {
  title: string;
  logline: string;
  genre: string;
  tone: string;
  style: string;
  dialogueLevel: string | null;
}

export interface FeedbackSceneInput {
  film: FeedbackFilmBrief;
  scene: {
    number: number;
    heading: string;
    location: string;
    timeOfDay: string;
    continuity: string;
    summary: string;
    action: string;
    dialogue: { character: string; line: string }[];
    start: number;
    end: number;
  };
  previousScene: { heading: string; summary: string } | null;
  nextScene: { heading: string; summary: string } | null;
  /** The cast in the scene; with their voices when the scene is heard (`feedback.listen`). */
  cast: { name: string; look: string; voice?: string }[];
  shots: {
    index: number;
    label: string;
    start: number;
    end: number;
    description: string;
    action: string;
    camera: string;
    dialogue: { character: string; line: string }[];
    characters: string[];
    /** Where the shot is in the scene's video (seconds from its start), when the model watches one. */
    video?: { from: number; to: number };
    take: {
      consistency: string;
      score: number | null;
      quality: { passed: boolean; physics: number | null; continuity: number | null; jumps: number } | null;
    } | null;
  }[];
  /** Measured inside the scene, in seconds of the export. */
  signals: {
    unexpectedCuts: number[];
    frozen: { start: number; end: number }[];
    black: { start: number; end: number }[];
    /**
     * Measured on the full-size picture, for the anchored rubric (docs/design/feedback.md#the-yardstick): the shots
     * (by index) that are blow-ups, with the rows of the take behind the frame, and the figures a frame cuts.
     */
    soft?: { shot: number; rows: number }[];
    cutOff?: { shot: number; who: string; what: string; share: number }[];
  };
  stripCount: number;
  /** The model hears the scene as a video with its sound (`feedback.listen`). */
  listening: boolean;
  /**
   * `takes`: the selected takes before the edit, a strip per whole take (docs/design/ai-review.md#scenes-before-the-edit);
   * absent: the export's scene.
   */
  stage?: 'takes';
  /** The picture is watched as the scene's video too (with its strips as anchors): docs/design/ai-review.md. */
  watching?: boolean;
}

export interface FeedbackFilmInput {
  film: FeedbackFilmBrief & { synopsis: string; targetDurationSec: number | null; durationSec: number };
  outline: { title: string; purpose: string; summary: string }[];
  scenes: {
    number: number;
    heading: string;
    start: number;
    end: number;
    scores: VisionScores;
    summary: string;
    issues: { severity: string; dimension: string; title: string }[];
  }[];
  signals: {
    unexpectedCuts: number;
    frozen: number;
    black: number;
    silences: number;
    rushedLines: number;
    framingRuns: number;
    /** Lines heard against the script's (listening feedback); null when the film was not heard. */
    dialogue: { lines: number; heard: number } | null;
    loudness: { target: string; integratedLufs: number | null } | null;
  };
  run: {
    shots: number;
    takes: { passed: number; unverified: number; overridden: number; qualityFailed: number };
    costUsd: number | null;
    videoSeconds: number;
    discardedVideoSeconds: number;
    llmRetries: number;
    failedJobs: number;
  };
}

// --------------------------------------------------------------------------------------------------------------------
// AI review of the screenplay and the storyboard (docs/design/ai-review.md)

/** An array that keeps the items that parse and drops the rest (one malformed item does not empty the list). */
function lenientArray<T extends z.ZodType>(item: T, max: number) {
  return z.preprocess(
    (v) => (Array.isArray(v) ? v.filter((x) => item.safeParse(x).success).slice(0, max) : []),
    z.array(item).max(max),
  );
}

export const LlmStageActionSchema = z
  .object({
    kind: z
      .enum([
        'revise_scene',
        'revise_outline',
        'redraw_board',
        'replan_scene',
        'regenerate_refs',
        'restage_scene',
        'revise_shot',
        'note',
      ])
      .catch('note'),
    instruction: optionalText(2000),
    description: optionalText(4000),
    action: optionalText(4000),
    framing: FeedbackFramingSchema.optional().catch(undefined),
    movement: FeedbackMovementSchema.optional().catch(undefined),
    characters: z.array(z.string().min(1).max(100)).max(10).optional().catch(undefined),
    durationSec: z.coerce.number().min(1).max(60).optional().catch(undefined),
    /** A revise_shot's planned first frame after the change, by name (docs/design/previz.md#the-review). */
    layout: lenientArray(LlmPlacementSchema, 8).optional().catch(undefined),
    direction: optionalText(2000),
  })
  .catch({ kind: 'note' });
export type LlmStageAction = z.infer<typeof LlmStageActionSchema>;

const stageIssue = z.object({
  /** The scene's number (1-based). */
  scene: z.coerce.number().int().positive().optional().catch(undefined),
  /** The character or the place or prop it is about, by name (cast). */
  character: optionalText(100),
  element: optionalText(100),
  /** The shot's index in its scene (storyboard). */
  shot: z.coerce.number().int().nonnegative().optional().catch(undefined),
  dimension: z.string().max(40).catch(''),
  severity: z.enum(['critical', 'major', 'minor']).catch('minor'),
  title: z.string().min(1).max(200),
  detail: str(2000),
});
const stageRecommendation = z.object({
  scene: z.coerce.number().int().positive().optional().catch(undefined),
  character: optionalText(100),
  element: optionalText(100),
  shot: z.coerce.number().int().nonnegative().optional().catch(undefined),
  dimension: z.string().max(40).catch(''),
  priority: z.coerce.number().int().min(1).max(3).catch(2),
  title: z.string().min(1).max(200),
  detail: str(2000),
  action: LlmStageActionSchema.optional().catch(undefined),
});

/** What `screenplay.review` and `storyboard.review` answer (scores by dimension, 0–10). */
export const StageReviewOutputSchema = z.object({
  scores: z.record(z.string(), score10).catch({}).default({}),
  summary: str(3000),
  strengths: lenientArray(z.string().min(1).max(400), 10),
  issues: lenientArray(stageIssue, 60),
  recommendations: lenientArray(stageRecommendation, 40),
});
export type StageReviewOutput = z.infer<typeof StageReviewOutputSchema>;

/** `screenplay.revise`: the revised scenes by number, beats of the outline by index, new places and props. */
export const ScreenplayReviseOutputSchema = z.object({
  scenes: lenientArray(LlmSceneSchema.extend({ number: z.coerce.number().int().positive() }), 50),
  outline: lenientArray(
    z.object({
      index: z.coerce.number().int().nonnegative(),
      title: optionalText(200),
      summary: optionalText(4000),
      purpose: optionalText(40),
      estDurationSec: z.coerce.number().min(1).max(36000).optional().catch(undefined),
    }),
    200,
  ),
  locations: lenientArray(LlmElementSchema, 30),
  props: lenientArray(LlmElementSchema, 30),
});
export type ScreenplayReviseOutput = z.infer<typeof ScreenplayReviseOutputSchema>;

/** What the AI video model does well and badly, for the screenplay reviewer (docs/design/ai-review.md). */
export interface VideoModelFacts {
  shotSeconds: { min: number; max: number };
  strengths: string[];
  weaknesses: string[];
}

export interface ScreenplayReviewInput {
  brief: { prompt: string; targetDurationSec: number; dialogueLevel: string | null; castOnly: boolean };
  /** Production: review only these scenes (by number); the rest of the screenplay is their context. */
  focus?: number[];
  screenplay: {
    title: string;
    logline: string;
    synopsis: string;
    genre: string;
    tone: string;
    style: string;
    /** `written`: the beat's scene is written; production writes the others from their beats later. */
    outline: {
      index: number;
      title: string;
      summary: string;
      purpose: string;
      estDurationSec: number;
      written: boolean;
    }[];
    scenes: {
      number: number;
      heading: string;
      location: string;
      timeOfDay: string;
      continuity: string;
      summary: string;
      action: string;
      dialogue: { character: string; line: string }[];
      characters: string[];
      props: string[];
      estDurationSec: number;
    }[];
  };
  cast: { name: string; role: string; summary: string; look: string; voice: string }[];
  places: string[];
  props: string[];
  video: VideoModelFacts;
}

export interface ScreenplayReviseInput extends Omit<ScreenplayReviewInput, 'video'> {
  /** What to change: per scene (by number) or the outline. */
  instructions: { scene?: number; outline?: boolean; instruction: string }[];
}

/** `cast.review`: one character or one element and its references (docs/design/ai-review.md#how-a-review-runs). */
export interface CastReviewInput {
  film: { title: string; style: string; tone: string };
  subject:
    | {
        kind: 'character';
        name: string;
        role: string;
        identity: string;
        wardrobe: string;
        references: { index: number; view: string; approved: boolean }[];
      }
    | {
        kind: 'element';
        elementKind: string;
        name: string;
        description: string;
        references: { index: number; view: string; approved: boolean }[];
      };
  /** The rest of the cast, by look: the character must be told apart from them. */
  others: { name: string; look: string }[];
}

/** The label before each reference image of `cast.review`. */
export const CAST_REFERENCE_LABEL = 'Reference';

/** `take.watch`: one take as planned, watched whole by the vision model (docs/design/ai-review.md#takes-watched-whole). */
export interface TakeWatchInput {
  shot: {
    description: string;
    action: string;
    camera: string;
    durationSec: number;
    place: string;
    /** What the take should end on. */
    endState: string;
  };
  /** Who is in the shot, with how they look. */
  cast: { name: string; look: string }[];
  /** Who must not be in it: the scene's cast who are not, with how they look. */
  absent: { name: string; look: string }[];
  /** A film with only its cast: anyone else is a failure. */
  castOnly: boolean;
  /** How the take is attached: a video, or frames in order when the model takes no video. */
  watching: 'video' | 'frames';
  durationSec: number;
}

const unit = z.coerce.number().min(0).max(1).catch(0.5).default(0.5);
/** A score the verdict holds a take to: null when the watcher gave none, so a missing score never fails a take. */
const judged = z
  .preprocess(
    (v) => (v === null || v === undefined || v === '' ? null : v),
    z.coerce.number().min(0).max(1).nullable(),
  )
  .catch(null);
/** What the watcher answers about a whole take. */
export const TakeWatchOutputSchema = z.object({
  /** When the take fails: what the next take must show instead, said positively (prompt version 3 says it). */
  fix: clipped(1000),
  overall: z.coerce.number().min(0).max(10).catch(5).default(5),
  motion: unit,
  physics: unit,
  action: judged,
  camera: judged,
  identity: unit,
  others: lenientArray(z.string().min(1).max(200), 10),
  issues: lenientArray(
    z.object({
      time: z.coerce.number().min(0).max(600).catch(0).default(0),
      severity: z.enum(['critical', 'major', 'minor']).catch('minor').default('minor'),
      title: z.string().min(1).max(200),
      detail: str(1000),
    }),
    20,
  ),
});
export type TakeWatchOutput = z.infer<typeof TakeWatchOutputSchema>;
/** The label before the take of `take.watch`. */
export const TAKE_WATCH_LABEL = 'Take video';
/** The label before the cast's references of `take.watch`. */
export const WATCH_REFERENCE_LABEL = 'Reference of';
/** The label before a scene's video of `feedback.scene` (the picture: its sound is listened to separately). */
export const SCENE_WATCH_LABEL = 'Scene video';

/** One scene as `previz.block` blocks it (docs/design/previz.md#the-blocking): coordinates in metres. */
export interface PrevizBlockInput {
  film: { title: string; tone: string; style: string };
  scene: { number: number; heading: string; timeOfDay: string; continuity: string; summary: string };
  /** The set the 3D-Editor built from the brief: x from -width/2 (left) to width/2, z from -depth/2 (back) to depth/2 (front). */
  set: {
    width: number;
    depth: number;
    ground: string;
    interior: boolean;
    landmarks: {
      label: string;
      shape: string;
      x: number;
      z: number;
      width: number;
      depth: number;
      height: number;
    }[];
    /** `size`: the prop's largest side (m), its footprint centred on x, z. */
    props: {
      label: string;
      x: number;
      z: number;
      size: number;
      heldBy: string | null;
      /** The 3D-Editor's built-in model it is (null: a box). */
      model: string | null;
      /** How far it is turned about its foot (as a heading turns). */
      rotationDeg: number;
      /** A trail sign: the heading its plank points along (90 + rotationDeg). */
      points?: number;
    }[];
  };
  cast: {
    name: string;
    kind: string;
    heightM: number;
    opening: { x: number; z: number; facingDeg: number };
  }[];
  shots: {
    label: string;
    durationSec: number;
    continuity: 'cut' | 'continuous';
    framing: string;
    movement: string;
    description: string;
    action: string;
    characters: string[];
    layout: { name: string; side: string; facing: string }[];
    /** Kept as "previous" blocked it (docs/design/previz.md#shot-scoped-re-blocking): not blocked again. */
    locked?: boolean;
  }[];
  /** The 3D-Editor's built-in models a set piece may be. */
  models: string[];
  /** The blocking staged last time, when the scene is blocked again: its set pieces and every shot's marks. */
  previous: {
    pieces: {
      label: string;
      model: string | null;
      x: number;
      z: number;
      width: number;
      depth: number;
      height: number;
      rotationDeg: number;
    }[];
    shots: {
      shot: string;
      marks: {
        name: string;
        x: number;
        z: number;
        facingDeg: number;
        pose: string;
        toX: number | null;
        toZ: number | null;
        arriveSec?: number;
        beats: { atSec: number; pose?: string; facingDeg?: number; faceTo?: string; lookAt?: string }[];
      }[];
    }[];
  } | null;
  /** What the blocking must change (a review's fixes, a person's notes). */
  notes: string[];
}

const blockBeat = z.object({
  atSec: z.coerce.number().min(0).max(600),
  pose: optionalText(30),
  facingDeg: z.coerce.number().min(-3600).max(3600).nullable().optional().catch(null),
  faceTo: z.string().max(120).nullable().optional().catch(null),
  lookAt: z.string().max(120).nullable().optional().catch(undefined),
});

const blockPiece = z.object({
  label: z.string().min(1).max(120),
  model: z.string().max(60).nullable().optional().catch(null),
  x: z.coerce.number().min(-500).max(500),
  z: z.coerce.number().min(-500).max(500),
  width: z.coerce.number().min(0.01).max(500),
  depth: z.coerce.number().min(0.01).max(500),
  height: z.coerce.number().min(0.01).max(500),
  rotationDeg: z.coerce.number().min(-3600).max(3600).nullable().optional().catch(0),
});

const blockMark = z.object({
  name: z.string().min(1).max(120),
  x: z.coerce.number().min(-500).max(500),
  z: z.coerce.number().min(-500).max(500),
  facingDeg: z.coerce.number().min(-3600).max(3600).catch(0),
  /** Someone's name or a thing's label the mark faces: its heading is computed from where that is. */
  faceTo: z.string().max(120).nullable().optional().catch(null),
  /** A footbridge's, a pier's or a flat piece's label the mark (and its walk) stands on. */
  on: z.string().max(120).nullable().optional().catch(null),
  /** When the walk arrives (s after the shot starts), before the shot ends: it holds there after. */
  arriveSec: z.coerce.number().min(0).max(600).nullable().optional().catch(null),
  pose: z.string().max(30).catch('stand'),
  toX: z.coerce.number().min(-500).max(500).nullable().optional().catch(null),
  toZ: z.coerce.number().min(-500).max(500).nullable().optional().catch(null),
  beats: lenientArray(blockBeat, 6),
});

/** What `previz.block` answers: the set pieces, and every shot's marks by the shot's label and the cast's names. */
export const PrevizBlockOutputSchema = z.object({
  pieces: lenientArray(blockPiece, 24),
  /** Props of the set turned about their foot (docs/design/previz.md#the-blocking). */
  props: lenientArray(
    z.object({
      label: z.string().min(1).max(120),
      rotationDeg: z.coerce.number().min(-3600).max(3600),
    }),
    64,
  ),
  shots: lenientArray(
    z.object({ shot: z.coerce.string().min(1).max(40), marks: lenientArray(blockMark, 16) }),
    200,
  ),
  notes: str(2000),
});
export type PrevizBlockOutput = z.infer<typeof PrevizBlockOutputSchema>;

/** One scene's previz as `previz.review` sees it (docs/design/previz.md#the-review), each shot's strip attached in order. */
export interface PrevizSceneReviewInput {
  film: { title: string; tone: string; style: string };
  scene: { number: number; heading: string; timeOfDay: string; continuity: string; summary: string };
  previousScene: { heading: string; summary: string } | null;
  nextScene: { heading: string; summary: string } | null;
  /** Each member's clay figure: its kind (the figures look alike; `staged` says who stands where). */
  cast: { name: string; figure: string }[];
  shots: {
    index: number;
    label: string;
    durationSec: number;
    camera: string;
    description: string;
    action: string;
    characters: string[];
    /** Where the desk put everyone, and who walks where. */
    staged: string[];
    /** The desk's checks of the shot. */
    issues: string[];
    strip: 'attached' | 'missing';
  }[];
  /** What the staging was asked to address. */
  notes: string[];
  video: VideoModelFacts;
}

export interface StoryboardSceneReviewInput {
  film: { title: string; tone: string; style: string; dialogueLevel: string | null; castOnly: boolean };
  scene: { number: number; heading: string; continuity: string; summary: string };
  previousScene: { heading: string; summary: string } | null;
  nextScene: { heading: string; summary: string } | null;
  cast: { name: string; look: string }[];
  shots: {
    index: number;
    label: string;
    durationSec: number;
    camera: string;
    description: string;
    action: string;
    characters: string[];
    dialogue: { character: string; line: string }[];
    frame: 'attached' | 'missing';
  }[];
  video: VideoModelFacts;
}
