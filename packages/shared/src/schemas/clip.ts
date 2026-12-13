import { z } from 'zod';
import { CameraMoveIdSchema } from '../directing';
import { StageReviewSchema, StageVerdictSchema } from './ai-review';
import { ActorSchema, IdSchema, IsoDateSchema, MediaRefSchema } from './common';
import { TakeCastSchema, TakeCoverSchema, TakeSoundSchema } from './coverage';
import { DESK_UNIT_LIMITS, DeskStateUnitUseSchema } from './desk';
import {
  FeedbackIssueSchema,
  FeedbackRecommendationSchema,
  FeedbackScoresSchema,
  ReviewRubricSchema,
} from './feedback';
import { ContentCredentialsStampSchema } from './provenance';
import { FocusPointSchema } from './timeline';

/**
 * The longest request a take keeps: a whole scene in one request runs past 20,000 characters (the hiking film's 11-shot
 * scene: 21,460; HappyWan takes 25,000, the gateway 32,000), and a take that could not be saved threw its render away
 * (docs/design/multi-shot.md#reference-mode).
 */
export const TAKE_PROMPT_MAX = 40_000;

export const ConsistencyStatusSchema = z.enum(['passed', 'failed', 'unverified']);
export type ConsistencyStatus = z.infer<typeof ConsistencyStatusSchema>;

export const CharacterVerdictSchema = z.object({
  characterId: IdSchema,
  present: z.boolean(),
  score: z.number().min(0).max(1),
  issues: z.array(z.string().max(500)).default([]),
});
export type CharacterVerdict = z.infer<typeof CharacterVerdictSchema>;

export const ElementVerdictSchema = z.object({
  elementId: IdSchema,
  present: z.boolean(),
  score: z.number().min(0).max(1),
  issues: z.array(z.string().max(500)).default([]),
});
export type ElementVerdict = z.infer<typeof ElementVerdictSchema>;

/** Speaker check of a native-audio take (rule V4, docs/design/dialogue.md#rules). */
export const VoiceVerdictSchema = z.object({
  characterId: IdSchema,
  present: z.boolean(),
  score: z.number().min(0).max(1),
  issues: z.array(z.string().max(500)).default([]),
});
export type VoiceVerdict = z.infer<typeof VoiceVerdictSchema>;

/** The temporal and physics checks of a take (docs/design/continuity.md#quality-checks-in-the-gate). */
/** What the sound check heard in a take (docs/design/continuity.md#quality-checks-in-the-gate). */
export const SoundReportSchema = z.object({
  /** The shot's lines: the share of each line's words heard, and who the model heard say it. */
  lines: z
    .array(
      z.object({
        character: z.string().max(200),
        line: z.string().max(2000),
        heard: z.number().min(0).max(1),
        speaker: z.string().max(200).nullable().default(null),
      }),
    )
    .max(30)
    .default([]),
  /** Everything said, as heard. */
  transcript: z.string().max(4000).default(''),
  music: z.boolean().default(false),
  /** Speech in a shot without lines. */
  unexpectedSpeech: z.boolean().default(false),
  /** The model's 0–1 for the sound as a whole. */
  score: z.number().min(0).max(1).nullable().default(null),
});
export type SoundReport = z.infer<typeof SoundReportSchema>;

/** The whole take watched by the vision model (docs/design/ai-review.md#takes-watched-whole). */
export const TakeWatchSchema = z.object({
  model: z.string().max(200).default(''),
  /** The model that watched: the vision model, or the audio-visual model when the vision model takes no video. */
  via: z.enum(['vision', 'omni']).default('vision'),
  overall: z.number().min(0).max(10),
  motion: z.number().min(0).max(1),
  physics: z.number().min(0).max(1),
  /** What the next take must show instead, when this one fails (docs/design/first-pass.md#a-take-that-fails-is-told-what-to-correct). */
  fix: z.string().max(1000).default(''),
  /** Null when the watcher gave none (docs/design/ai-review.md#takes-watched-whole). */
  action: z.number().min(0).max(1).nullable(),
  camera: z.number().min(0).max(1).nullable(),
  identity: z.number().min(0).max(1),
  /** People seen who should not be there. */
  others: z.array(z.string().max(200)).max(10).default([]),
  issues: z
    .array(
      z.object({
        time: z.number().min(0).max(600),
        severity: z.enum(['critical', 'major', 'minor']),
        title: z.string().max(200),
        detail: z.string().max(1000).default(''),
      }),
    )
    .max(20)
    .default([]),
  passed: z.boolean(),
  checkedAt: IsoDateSchema.optional(),
});
export type TakeWatch = z.infer<typeof TakeWatchSchema>;

export const QualityVerdictSchema = z.object({
  /** Temporal, physics and sound passed (continuity is advisory). */
  passed: z.boolean(),
  /** Scene changes inside the take: when (seconds of the take) and the highest score; null when not measured. */
  temporal: z
    .object({ jumps: z.array(z.number().nonnegative()).max(50).default([]), maxScore: z.number().min(0) })
    .nullable()
    .default(null),
  /** The lowest frame score for physical plausibility (0–1). */
  physics: z.number().min(0).max(1).nullable().default(null),
  /** The mean frame score against the scene reference frame (0–1). */
  continuity: z.number().min(0).max(1).nullable().default(null),
  /** Cast members seen in the frames though the shot is not theirs. */
  extras: z.array(z.string().max(200)).max(10).default([]),
  /** Other people or animals seen in the frames. */
  others: z.array(z.string().max(200)).max(10).default([]),
  /** Anyone or anything shown twice that should appear once, a ghost included. */
  duplicates: z.array(z.string().max(200)).max(10).default([]),
  /** What the audio-visual model heard; null when the take was not listened to. */
  sound: SoundReportSchema.nullable().default(null),
  /** The whole take watched (docs/design/ai-review.md#takes-watched-whole); null when it was not. */
  watch: TakeWatchSchema.nullable().default(null),
  issues: z.array(z.string().max(500)).max(20).default([]),
});
export type QualityVerdict = z.infer<typeof QualityVerdictSchema>;

export const ConsistencyReportSchema = z.object({
  status: ConsistencyStatusSchema,
  judge: z.string(),
  threshold: z.number().min(0).max(1),
  score: z.number().min(0).max(1),
  attempts: z.number().int().nonnegative(),
  checkedAt: IsoDateSchema,
  characters: z.array(CharacterVerdictSchema).default([]),
  /** Locations and props, when the project judges elements (rule E4, docs/design/elements.md). */
  elements: z.array(ElementVerdictSchema).default([]),
  /** Speakers, when a native-audio take is checked against the voice locks (rule V4). */
  voices: z.array(VoiceVerdictSchema).default([]),
  frames: z.array(MediaRefSchema).default([]),
  note: z.string().max(1000).optional(),
  /** Temporal, physics and continuity checks; null when they are off or for takes from before them. */
  quality: QualityVerdictSchema.nullable().default(null),
});
export type ConsistencyReport = z.infer<typeof ConsistencyReportSchema>;

export const CameraSchema = z.object({
  framing: z
    .enum([
      'extreme_wide',
      'wide',
      'medium',
      'medium_close',
      'close_up',
      'extreme_close_up',
      'over_shoulder',
      'pov',
      'insert',
    ])
    .default('medium'),
  movement: z
    .enum([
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
    ])
    .default('static'),
  /** Directing controls (docs/design/directing.md): focal length, f-number and a move of the library. */
  lensMm: z.number().int().min(8).max(800).nullish(),
  aperture: z.number().min(0.7).max(32).nullish(),
  move: CameraMoveIdSchema.nullish(),
});
export type Camera = z.infer<typeof CameraSchema>;

/** The frame a shot starts on: the keyframe, board or previous shot (`auto`) or an image resource. */
export const StartFrameSchema = z.object({
  mode: z.enum(['auto', 'resource']).default('auto'),
  resourceId: IdSchema.nullable().default(null),
});
export type StartFrame = z.infer<typeof StartFrameSchema>;

/** The frame a shot ends on (`last_frame`): none, a generated and verified keyframe, or an image resource. */
export const EndFrameSchema = z.object({
  mode: z.enum(['none', 'generate', 'resource']).default('none'),
  description: z.string().max(2000).default(''),
  resourceId: IdSchema.nullable().default(null),
});
export type EndFrame = z.infer<typeof EndFrameSchema>;

/**
 * A video resource whose motion, poses or camera movement the shot follows (`reference_video`), a performance the
 * characters act on a performance model (docs/design/performance.md), or the desk's clay previz of the shot, which the
 * take re-renders (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot).
 */
export const MotionReferenceSchema = z.object({
  resourceId: IdSchema,
  mode: z.enum(['motion', 'pose', 'camera', 'performance', 'previz']).default('motion'),
});
export type MotionReference = z.infer<typeof MotionReferenceSchema>;

/** One spoken line of a take, placed on the take's own clock (seconds). */
export const TakeLineSchema = z.object({
  index: z.number().int().nonnegative(),
  characterId: IdSchema.nullable(),
  text: z.string().max(2000),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  media: MediaRefSchema.nullable().default(null),
  /** The spoken words (seconds in the mix) when the speech was aligned (docs/design/localization.md). */
  words: z
    .array(
      z.object({ text: z.string().max(200), start: z.number().nonnegative(), end: z.number().nonnegative() }),
    )
    .max(400)
    .optional(),
});
export type TakeLine = z.infer<typeof TakeLineSchema>;

/** The dialogue of a take (docs/design/dialogue.md#take-audio). */
export const TakeAudioSchema = z.object({
  mode: z.enum(['tts', 'native']),
  /** The TTS mix of the shot's lines (tts mode): the Dialogue track plays it. */
  dialogue: MediaRefSchema.nullable().default(null),
  lines: z.array(TakeLineSchema).default([]),
  /** Voice lock versions of the speakers at generation time (rule V6). */
  voiceLocks: z.record(z.string(), z.number().int().nonnegative()).default({}),
  /** How the lips follow the TTS mix: conditioned on it, a lip-sync pass, or not at all. */
  lipSync: z.enum(['conditioned', 'pass', 'none']).default('none'),
});
export type TakeAudio = z.infer<typeof TakeAudioSchema>;

/** Video-to-video edits of a take (docs/design/take-editing.md#edits-takeedit). */
export const EditKindSchema = z.enum(['restyle', 'relight', 'replace', 'angle', 'remove']);
export type EditKind = z.infer<typeof EditKindSchema>;

/**
 * The parent of a derived take: an edit or an extension of another take of the shot, or the take it was cut again in
 * place of (`recut`, docs/design/coverage.md#cutting-a-shot-again).
 */
export const TakeDerivationSchema = z.object({
  takeId: IdSchema,
  op: z.enum(['edit', 'extend', 'recut']),
  kind: EditKindSchema.optional(),
  instruction: z.string().max(1000).optional(),
  seconds: z.number().positive().max(10).optional(),
});
export type TakeDerivation = z.infer<typeof TakeDerivationSchema>;

export const TakeSchema = z.object({
  id: IdSchema,
  createdAt: IsoDateSchema,
  jobId: IdSchema.optional(),
  keyframe: MediaRefSchema.nullable().default(null),
  video: MediaRefSchema.nullable().default(null),
  lastFrame: MediaRefSchema.nullable().default(null),
  request: z.object({
    imageModel: z.string().optional(),
    videoModel: z.string().optional(),
    prompt: z.string().max(TAKE_PROMPT_MAX),
    seed: z.number().int(),
    durationSec: z.number().positive(),
    /** `storyboard`: the shot's approved board frame (docs/design/storyboard.md#video-pass). */
    /** `sequence`: a remake from its failed segment's first frame (docs/design/multi-shot.md#splitting-and-verification). */
    firstFrameSource: z.enum(['keyframe', 'previous_shot', 'storyboard', 'resource', 'sequence', 'none']),
    referenceCount: z.number().int().nonnegative(),
    /** What the model was given as the last frame and as the reference video (docs/design/directing.md). */
    lastFrameSource: z.enum(['generated', 'resource']).nullable().default(null),
    motionReference: MotionReferenceSchema.nullable().default(null),
    /** A segment of a multi-shot render (docs/design/multi-shot.md#splitting-and-verification). */
    multiShot: z
      .object({
        index: z.number().int().nonnegative(),
        of: z.number().int().min(2),
        /**
         * `aligned`: some cuts were found and the others kept their planned times (docs/design/multi-shot.md#splitting-and-verification);
         * `master`: the shot was cut from a master take (docs/design/coverage.md).
         */
        cut: z.enum(['detected', 'aligned', 'planned', 'master']),
      })
      .nullable()
      .default(null),
  }),
  gatewayTaskIds: z.array(z.string()).default([]),
  /** The generated end frame (`endFrame.mode: generate`). */
  endKeyframe: MediaRefSchema.nullable().default(null),
  /** 0 for a single take; 1… for the takes of a variations request. */
  variation: z.number().int().nonnegative().default(0),
  derivedFrom: TakeDerivationSchema.nullable().default(null),
  consistency: ConsistencyReportSchema,
  characterLocks: z.record(z.string(), z.number().int().nonnegative()).default({}),
  /** Lock versions of the shot's elements at generation time (rule E6). */
  elementLocks: z.record(z.string(), z.number().int().nonnegative()).default({}),
  audio: TakeAudioSchema.nullable().default(null),
  watermarkId: z.string().nullable().default(null),
  /** C2PA manifest embedded in the take's video (docs/design/provenance.md#takes). */
  contentCredentials: ContentCredentialsStampSchema.nullable().default(null),
  override: z
    .object({ actor: ActorSchema, reason: z.string().min(3).max(1000), at: IsoDateSchema })
    .nullable()
    .default(null),
  durationSec: z.number().nonnegative().optional(),
  error: z.string().max(2000).optional(),
  /** Where the subject is over the take, for auto-reframe (docs/design/finishing.md#auto-reframe-and-cut-downs). */
  focus: z.array(FocusPointSchema).max(20).nullable().default(null),
  /** How the take was cut from its scene's master take (docs/design/coverage.md); null: it is a render of its own. */
  cover: TakeCoverSchema.nullable().default(null),
});
export type Take = z.infer<typeof TakeSchema>;

/** The storyboard frame of a shot (docs/design/storyboard.md#board-frames). */
/** What the vision model saw in a first frame, reconciled with the shot's text (docs/design/first-pass.md). */
export const FrameSeenSchema = z.object({
  keyframeHash: z.string(),
  description: z.string().max(3000),
  action: z.string().max(2000),
  conflicts: z.array(z.string().max(400)).max(20).default([]),
  /** What the shot names that the frame does not show (docs/design/first-pass.md#frames-that-follow-their-shot). */
  missing: z.array(z.string().max(200)).max(10).default([]),
  model: z.string().max(200).nullable().default(null),
  at: IsoDateSchema,
});
export type FrameSeen = z.infer<typeof FrameSeenSchema>;

export const ShotBoardSchema = z.object({
  keyframe: MediaRefSchema,
  createdAt: IsoDateSchema,
  jobId: IdSchema.optional(),
  request: z.object({
    imageModel: z.string().optional(),
    prompt: z.string().max(20000),
    seed: z.number().int(),
    referenceCount: z.number().int().nonnegative(),
  }),
  /** Hash of the keyframe prompt it was generated from: editing the shot makes it outdated. */
  promptHash: z.string(),
  consistency: ConsistencyReportSchema,
  characterLocks: z.record(z.string(), z.number().int().nonnegative()).default({}),
  elementLocks: z.record(z.string(), z.number().int().nonnegative()).default({}),
  /** The shot's TTS dialogue, for the animatic and the video pass. */
  audio: TakeAudioSchema.nullable().default(null),
  /** The scene sheet the frame was cut from (docs/design/storyboard.md#scene-sheets): its image and which panel. */
  sheet: z
    .object({
      keyframe: MediaRefSchema,
      panel: z.number().int().min(1),
      panels: z.number().int().min(1),
    })
    .nullable()
    .default(null),
  gatewayTaskIds: z.array(z.string()).default([]),
  approved: z.boolean().default(false),
  approvedAt: IsoDateSchema.nullable().default(null),
  approvedBy: ActorSchema.nullable().default(null),
  /**
   * The shot's text as this frame shows it (`frame.reconcile`, docs/design/first-pass.md#the-video-reads-its-first-frame):
   * what the video prompt says when a take starts from the frame. Made once per frame (`keyframeHash`).
   */
  seen: FrameSeenSchema.nullable().default(null),
});
export type ShotBoard = z.infer<typeof ShotBoardSchema>;

export const ShotStatusSchema = z.enum([
  'planned',
  'queued',
  'generating',
  'ready',
  'needs_review',
  'failed',
]);
export type ShotStatus = z.infer<typeof ShotStatusSchema>;

/** Where the shot planner puts a character in the frame (docs/design/director-desk.md#following-the-shot-plan). */
export const PlannedPlacementSchema = z.object({
  characterId: IdSchema,
  side: z.enum(['left', 'centre', 'right']),
  facing: z.enum(['left', 'right', 'camera', 'away']),
});
export type PlannedPlacement = z.infer<typeof PlannedPlacementSchema>;

export const ShotSchema = z.object({
  id: IdSchema,
  index: z.number().int().nonnegative(),
  description: z.string().max(4000),
  action: z.string().max(4000).default(''),
  camera: CameraSchema.default({ framing: 'medium', movement: 'static' }),
  characterIds: z.array(IdSchema).default([]),
  /** The location and the props/styles in the shot (docs/design/elements.md). */
  elementIds: z.array(IdSchema).default([]),
  wardrobe: z.record(z.string(), IdSchema).default({}),
  dialogue: z.array(z.object({ characterId: IdSchema.nullable(), line: z.string().max(2000) })).default([]),
  durationSec: z.number().positive().max(60),
  continuity: z.enum(['cut', 'continuous']).default('cut'),
  /** What the last frame shows: positions, poses, what is in hand (docs/design/continuity.md#shot-planning). */
  endState: z.string().max(1000).default(''),
  /** The planned layout of the first frame: who is on which side, facing which way (empty: not planned). */
  layout: z.array(PlannedPlacementSchema).max(8).default([]),
  promptOverride: z.string().max(8000).nullable().default(null),
  negativePrompt: z.string().max(2000).nullable().default(null),
  startFrame: StartFrameSchema.default({ mode: 'auto', resourceId: null }),
  endFrame: EndFrameSchema.default({ mode: 'none', description: '', resourceId: null }),
  motionReference: MotionReferenceSchema.nullable().default(null),
  /** A fixed seed for the keyframes and the video (null: derived from the shot and the cast, R3). */
  seed: z.number().int().min(0).max(4294967295).nullable().default(null),
  status: ShotStatusSchema.default('planned'),
  takes: z.array(TakeSchema).default([]),
  selectedTakeId: IdSchema.nullable().default(null),
  board: ShotBoardSchema.nullable().default(null),
  lastError: z.string().max(2000).nullable().default(null),
});
export type Shot = z.infer<typeof ShotSchema>;

export const ClipStatusSchema = z.enum(['planned', 'generating', 'review', 'approved']);
export type ClipStatus = z.infer<typeof ClipStatusSchema>;

const SceneScoresSchema = FeedbackScoresSchema.partial();

/** A scene's takes watched before the edit (docs/design/ai-review.md#scenes-before-the-edit). */
export const ClipReviewSchema = z.object({
  status: z.enum(['running', 'succeeded', 'failed']),
  jobId: IdSchema.nullable().default(null),
  model: z.string().max(200).nullable().default(null),
  /** The selected takes it watched (`clipReviewSubject`). */
  subject: z.string().max(64).default(''),
  /** 1: watched; 2: watched again after its fixes. */
  round: z.number().int().min(1).max(2).default(1),
  overall: z.number().min(0).max(10).nullable().default(null),
  scores: SceneScoresSchema.default({}),
  /** The scene watched as one video (and its strips), or only its strips. */
  watched: z.enum(['video', 'frames']).default('frames'),
  /** The audio-visual model listened to the scene. */
  heard: z.boolean().default(false),
  /** The yardstick that scored it, the export feedback's own (docs/design/feedback.md#the-yardstick). */
  rubric: ReviewRubricSchema.default('stock'),
  /** `clipReviewVerdict` (docs/design/ai-review.md#the-clip-gate); null for reviews from before it. */
  verdict: StageVerdictSchema.nullable().default(null),
  summary: z.string().max(3000).default(''),
  /** Times in the scene, the takes one after another. */
  issues: z.array(FeedbackIssueSchema).max(60).default([]),
  recommendations: z.array(FeedbackRecommendationSchema).max(40).default([]),
  /** The first round's applied regenerations, each with its job. */
  fixes: z.array(FeedbackRecommendationSchema).max(6).default([]),
  /** The first round, when the scene was watched again after its fixes. */
  before: z
    .object({
      overall: z.number().min(0).max(10).nullable(),
      scores: SceneScoresSchema.default({}),
      issues: z.number().int().nonnegative(),
    })
    .nullable()
    .default(null),
  error: z.string().max(2000).optional(),
  checkedAt: IsoDateSchema,
});
export type ClipReview = z.infer<typeof ClipReviewSchema>;

/**
 * The desk's state of the clip's scene (docs/design/director-desk.md#the-desk-state): the 3D-Editor desk's opaque
 * bytes, stored as an immutable media file (`media/desk/<scene-slug>-<hash12>.bin`) that rideo never reads.
 */
export const ClipDeskStateSchema = z.object({
  /** As the desk gave it: `3d-editor.desk-state`. */
  format: z.string().min(1).max(100),
  version: z.number().int().nonnegative(),
  media: MediaRefSchema,
  updatedAt: IsoDateSchema,
  /**
   * What the state uses of the studio library, slot by slot, as the desk said when it was stored
   * (docs/design/director-desk.md#what-a-stored-state-uses): absent or null when not known.
   */
  units: z.array(DeskStateUnitUseSchema).max(DESK_UNIT_LIMITS.stateUnits).nullable().optional(),
});
export type ClipDeskState = z.infer<typeof ClipDeskStateSchema>;

/** A check the 3D-Editor's desk made of a staged shot (docs/design/previz.md#staging-a-scene). */
export const PrevizIssueSchema = z.object({
  /** The shot it is about (rideo's id), null for the scene. */
  shotId: IdSchema.nullable().default(null),
  severity: z.enum(['error', 'warning']),
  code: z.string().max(60),
  message: z.string().max(1000),
});
export type PrevizIssue = z.infer<typeof PrevizIssueSchema>;

/** A cast member's or a set piece's id as a beat names it (`piece-3`, `chr_…`). */
const IdLikeSchema = z.string().min(1).max(100);

/** A cast member's mark in one shot, in the 3D-Editor's coordinates (docs/design/previz.md#the-blocking). */
export const PrevizMarkSchema = z.object({
  castId: IdSchema,
  x: z.number().min(-500).max(500),
  z: z.number().min(-500).max(500),
  facingDeg: z.number().min(-3600).max(3600),
  pose: z.string().max(30),
  toX: z.number().min(-500).max(500).nullable().default(null),
  toZ: z.number().min(-500).max(500).nullable().default(null),
  /** When the walk arrives (s after the shot's start), before its end (docs/design/previz.md#the-blocking). */
  arriveSec: z.number().min(0).max(600).optional(),
  /** Moments of the shot: a pose, a turn or a look (docs/design/previz.md#the-blocking). */
  beats: z
    .array(
      z.object({
        atSec: z.number().min(0).max(600),
        pose: z.string().max(30).optional(),
        facingDeg: z.number().min(-3600).max(3600).optional(),
        faceTo: IdLikeSchema.optional(),
        lookAt: IdLikeSchema.nullable().optional(),
      }),
    )
    .max(6)
    .optional(),
});
export type PrevizMark = z.infer<typeof PrevizMarkSchema>;

/** An object of the previz set the story needs (docs/design/previz.md#the-blocking). */
export const PrevizPieceSchema = z.object({
  id: IdLikeSchema,
  label: z.string().min(1).max(80),
  model: z.string().max(40).optional(),
  x: z.number().min(-500).max(500),
  z: z.number().min(-500).max(500),
  width: z.number().min(0.05).max(50),
  depth: z.number().min(0.05).max(50),
  height: z.number().min(0.05).max(40),
  rotationDeg: z.number().min(-3600).max(3600).default(0),
});
export type PrevizPiece = z.infer<typeof PrevizPieceSchema>;

/**
 * The scene's previz on the Director's desk (docs/design/previz.md#staging-a-scene): staged and rendered by rideo on the
 * 3D-Editor; each shot follows its clip (`motionReference.mode: 'previz'`).
 */
export const ClipPrevizSchema = z.object({
  status: z.enum(['staging', 'ready', 'failed']),
  jobId: IdSchema.nullable().default(null),
  /** The 3D-Editor project it is staged in (`rideo-<projectId>-<clipId>`). */
  deskProject: z.string().max(200),
  /** Blocked and staged from the plan, or rendered from the desk state a person stored. */
  source: z.enum(['brief', 'desk']),
  /** How its clips were rendered (settings.previz.look): `colour` figures say who is who by their colour. */
  look: z.enum(['colour', 'clay']).default('clay'),
  /** `previzSubject` of the plan it was staged from: a plan changed since makes it outdated. */
  subject: z.string().max(40),
  /** The media hash of the desk state it stored (and rendered): another stored state means a person changed it. */
  stateHash: z.string().max(80).nullable().default(null),
  /** The marks the text model staged, by shot (null: the 3D-Editor's brief staging alone). */
  blocking: z
    .object({
      model: z.string().max(200),
      shots: z
        .array(
          z.object({
            shotId: IdSchema,
            marks: z.array(PrevizMarkSchema).max(16),
            /** previzShotPlan of the plan it was blocked on (docs/design/previz.md#shot-scoped-re-blocking). */
            plan: z.string().max(40).optional(),
            /** Kept from the blocking before it by a shot-scoped restaging. */
            kept: z.boolean().optional(),
          }),
        )
        .max(200),
      pieces: z.array(PrevizPieceSchema).max(24).default([]),
      /** previzSetHash of the set it was blocked in (docs/design/previz.md#shot-scoped-re-blocking). */
      set: z.string().max(40).optional(),
    })
    .nullable()
    .default(null),
  /** Each staged member's figure: its colour (#rrggbb) and kind, as the reviewer is told. */
  cast: z
    .array(z.object({ castId: IdSchema, color: z.string().max(20), kind: z.string().max(40) }))
    .max(16)
    .default([]),
  /** Each staged shot as the desk reports it: where everyone stands and faces, who walks where, the plan shown. */
  shots: z
    .array(
      z.object({
        shotId: IdSchema,
        line: z.string().max(2000),
        moves: z.string().max(2000).nullable(),
        planAgrees: z.boolean().nullable(),
      }),
    )
    .max(200)
    .default([]),
  issues: z.array(PrevizIssueSchema).max(200).default([]),
  warnings: z.array(z.string().max(1000)).max(100).default([]),
  /** What the staging was asked to address (a review's fixes, a person's notes). */
  notes: z.array(z.string().max(2000)).max(20).default([]),
  stagedAt: IsoDateSchema.nullable().default(null),
  error: z
    .object({ code: z.string().max(60), message: z.string().max(2000) })
    .nullable()
    .default(null),
});
export type ClipPreviz = z.infer<typeof ClipPrevizSchema>;

/**
 * The scene's set drawn empty, once: the last image of every storyboard frame of the scene, so the frames keep one set
 * and one light (docs/design/storyboard.md#set-plates).
 */
export const ClipPlateSchema = z.object({
  keyframe: MediaRefSchema,
  /** Hash of the plate's prompt (`platePromptHash`): a scene or a place edited since draws it again. */
  promptHash: z.string().max(64),
  prompt: z.string().max(20000),
  imageModel: z.string().max(200).optional(),
  taskIds: z.array(z.string().max(200)).max(20).default([]),
  jobId: IdSchema.optional(),
  createdAt: IsoDateSchema,
});
export type ClipPlate = z.infer<typeof ClipPlateSchema>;

/**
 * A master take of a scene (docs/design/coverage.md): one continuous take of a group of its shots, kept as the model
 * made it, with what was read from it. The shots' takes are cut from it.
 */
export const ClipMasterSchema = z.object({
  id: IdSchema,
  video: MediaRefSchema,
  /** The shots it plays, in order. */
  shotIds: z.array(IdSchema).min(1).max(60),
  jobId: IdSchema.optional(),
  createdAt: IsoDateSchema,
  request: z.object({
    videoModel: z.string().max(200).optional(),
    prompt: z.string().max(TAKE_PROMPT_MAX),
    seed: z.number().int(),
    durationSec: z.number().positive(),
    referenceCount: z.number().int().nonnegative(),
  }),
  gatewayTaskIds: z.array(z.string().max(200)).max(20).default([]),
  /** Where the cast is over the take; null: not located. */
  cast: TakeCastSchema.nullable().default(null),
  /** Where the take is loud and what is heard in it; null: not read. */
  sound: TakeSoundSchema.nullable().default(null),
});
export type ClipMaster = z.infer<typeof ClipMasterSchema>;
/** The masters a clip keeps: the newest of each group of shots, and those a take still names. */
export const CLIP_MASTERS_MAX = 12;

export const ClipSchema = z.object({
  id: IdSchema,
  index: z.number().int().nonnegative(),
  sceneId: IdSchema.nullable(),
  title: z.string().max(300),
  status: ClipStatusSchema.default('planned'),
  shots: z.array(ShotSchema).default([]),
  approvedAt: IsoDateSchema.nullable().default(null),
  approvedBy: ActorSchema.nullable().default(null),
  notes: z.string().max(4000).default(''),
  /** Its scene's takes watched before the edit (docs/design/ai-review.md#scenes-before-the-edit). */
  review: ClipReviewSchema.nullable().default(null),
  /** A production scene's storyboard review (docs/design/ai-review.md#production-storyboards). */
  boardReview: StageReviewSchema.nullable().default(null),
  /** The 3D-Editor desk's state of the scene (docs/design/director-desk.md#the-desk-state); null: none stored. */
  deskState: ClipDeskStateSchema.nullable().default(null),
  /** The scene's previz on the Director's desk (docs/design/previz.md); null: not staged. */
  previz: ClipPrevizSchema.nullable().default(null),
  /** The scene's set drawn empty for its storyboard frames (docs/design/storyboard.md#set-plates); null: none. */
  plate: ClipPlateSchema.nullable().default(null),
  /** The scene's master takes (docs/design/coverage.md). */
  masters: z.array(ClipMasterSchema).max(CLIP_MASTERS_MAX).default([]),
});
export type Clip = z.infer<typeof ClipSchema>;

export function clipPlannedDuration(clip: Pick<Clip, 'shots'>): number {
  return clip.shots.reduce((sum, s) => sum + s.durationSec, 0);
}

export function selectedTake(shot: Shot): Take | undefined {
  return shot.takes.find((t) => t.id === shot.selectedTakeId);
}
