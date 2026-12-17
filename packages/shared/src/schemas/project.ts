import { z } from 'zod';
import { ProjectBrandSchema } from '../brand/schema';
import { DEFAULT_FREESOUND_LICENSES, FreesoundLicenseIdSchema } from '../freesound/license';
import { fnv1a32 } from '../util/hash';
import { ProjectAccessSchema } from './accounts';
import { DEFAULT_REVIEW_SETTINGS, ReviewSettingsSchema } from './ai-review';
import { ActorSchema, AspectRatioSchema, IdSchema, IsoDateSchema } from './common';

export const ProjectKindSchema = z.enum(['story', 'edit']);
export type ProjectKind = z.infer<typeof ProjectKindSchema>;

export const ConsistencySettingsSchema = z.object({
  threshold: z.number().min(0).max(1).default(0.75),
  maxAttempts: z.number().int().min(1).max(8).default(3),
  judge: z.enum(['vision-llm', 'off']).default('vision-llm'),
  /** Also judge locations and props against their references (rule E4). */
  judgeElements: z.boolean().default(false),
  /** Check the speakers of native-audio takes against their voice locks (rule V4). */
  judgeVoices: z.boolean().default(true),
  /** Temporal and physics checks of every video attempt (docs/design/continuity.md#quality-checks-in-the-gate). */
  qualityChecks: z.boolean().default(false),
  /** The lowest physics score an attempt may have (0–1). */
  qualityThreshold: z.number().min(0).max(1).default(0.5),
  /** A film with only its cast: another person or animal in a frame fails the quality checks. */
  castOnly: z.boolean().default(false),
  /** Music heard in a take fails its sound check, so it is generated again (docs/design/continuity.md). */
  rejectMusic: z.boolean().default(false),
  /** Draw a character's views together on one sheet (docs/design/first-pass.md#a-characters-views-drawn-on-one-sheet). */
  turnaround: z.boolean().default(false),
  /** Correct a frame by an edit of itself rather than a new drawing (docs/design/first-pass.md#frames-that-follow-their-shot). */
  frameEdits: z.boolean().default(false),
  /**
   * How long the staging check reasons before it reads a frame against its shot (`frame.reconcile`): `short` caps its
   * reasoning at STAGING_SHORT_REASONING_TOKENS, about three times faster with the same decisions
   * (docs/design/first-pass.md#the-staging-checks-reasoning-capped).
   */
  stagingReasoning: z.enum(['full', 'short']).default('full'),
});
export type ConsistencySettings = z.infer<typeof ConsistencySettingsSchema>;

/** The staging check's reasoning when `consistency.stagingReasoning` is `short` (fp63: 2,048 tokens). */
export const STAGING_SHORT_REASONING_TOKENS = 2048;

/** The reasoning budget of a project's staging check: none (the model's own) when it reasons in full. */
export function stagingReasoningBudget(
  settings: Pick<ConsistencySettings, 'stagingReasoning'>,
): number | undefined {
  return settings.stagingReasoning === 'short' ? STAGING_SHORT_REASONING_TOKENS : undefined;
}

/** How screenplay lines become audio (docs/design/dialogue.md#from-lines-to-audio). */
export const DialogueModeSchema = z.enum(['tts', 'native', 'off']);
export type DialogueMode = z.infer<typeof DialogueModeSchema>;
/** The CEFR level every written line keeps to (docs/design/continuity.md#storytelling); `any` sets none. */
export const DIALOGUE_LEVEL_IDS = ['any', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export const DialogueLevelSchema = z.enum(DIALOGUE_LEVEL_IDS);
export type DialogueLevel = z.infer<typeof DialogueLevelSchema>;
export const DialogueSettingsSchema = z.object({
  mode: DialogueModeSchema.default('off'),
  /** Re-render TTS takes whose model could not take the dialogue as reference audio. */
  lipSync: z.boolean().default(true),
  level: DialogueLevelSchema.default('any'),
});
export type DialogueSettings = z.infer<typeof DialogueSettingsSchema>;

/** The visible "AI-generated" label (docs/design/provenance.md#disclosure-label). */
export const DisclosurePositionSchema = z.enum(['top_left', 'top_right', 'bottom_left', 'bottom_right']);
export type DisclosurePosition = z.infer<typeof DisclosurePositionSchema>;
export const DisclosureSettingsSchema = z.object({
  label: z.enum(['auto', 'always', 'off']).default('auto'),
  text: z.string().trim().min(1).max(60).default('AI-generated'),
  position: DisclosurePositionSchema.default('top_right'),
});
export type DisclosureSettings = z.infer<typeof DisclosureSettingsSchema>;
export const DEFAULT_DISCLOSURE: DisclosureSettings = {
  label: 'auto',
  text: 'AI-generated',
  position: 'top_right',
};

/** The storyboard stage (docs/design/storyboard.md#stage-and-gate). */
export const StoryboardSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  /** How many scenes (from the first) are storyboarded before the pilot. */
  scenes: z.number().int().min(1).max(50).default(3),
  /** Storyboard every production scene before its video (docs/design/ai-review.md#production-storyboards). */
  production: z.boolean().default(false),
  /** Draw a scene's frames together on one sheet and cut it into panels (docs/design/storyboard.md#scene-sheets). */
  sheet: z.boolean().default(false),
  /** The largest canvas the image model draws a sheet on, in pixels (Seedream 5.0 Pro: 4,624,220). */
  sheetPixels: z.number().int().min(1_000_000).max(16_777_216).default(4_600_000),
  /**
   * Each scene's set drawn empty once and given to every frame of the scene as its last image, in place of the scene's
   * first frame (docs/design/storyboard.md#set-plates). Off in the schema, on for new projects.
   */
  plate: z.boolean().default(false),
});
export type StoryboardSettings = z.infer<typeof StoryboardSettingsSchema>;

/**
 * How a sequence starts on a model that takes a first frame or reference images, never both
 * (`exclusive_frames_and_references`, docs/design/multi-shot.md#reference-mode): from its first shot's frame, or from
 * every character's and place's reference images with no frame.
 */
export const SequenceStartSchema = z.enum(['frame', 'references']);
export type SequenceStart = z.infer<typeof SequenceStartSchema>;

/**
 * How a group of a scene's shots is asked of a model that plays a scene from references
 * (docs/design/coverage.md): `cuts`, a sequence with hard cuts, split where they fall; `master`, one continuous take
 * from a locked camera, its shots cut from it as windows.
 */
export const SceneTakeSchema = z.enum(['cuts', 'master']);
export type SceneTake = z.infer<typeof SceneTakeSchema>;

/** How shots are cut from a master take (docs/design/coverage.md#settings). */
export const CoverageSettingsSchema = z.object({
  /** The largest enlargement of a window: 2 leaves half the take's rows behind the frame. */
  maxPunch: z.number().min(1).max(3).default(2),
  /** The unsharp amount of a window enlarged twice; less in proportion below it, none on a whole frame. */
  sharpen: z.number().min(0).max(1.5).default(0.7),
  /** A long whole-frame shot becomes a slow push toward everyone in it. */
  push: z.boolean().default(true),
});
export type CoverageSettings = z.infer<typeof CoverageSettingsSchema>;
export const DEFAULT_COVERAGE_SETTINGS: CoverageSettings = CoverageSettingsSchema.parse({});

/** The Director's desk stage (docs/design/previz.md#the-stage). */
/** A model id on the text endpoint (`auto`: the text model). */
export const PrevizModelIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9._:/-]+$/, 'a model id: letters, digits and . _ : / -');
/** The look of the previz clips (docs/design/previz.md#the-render). */
export const PrevizLookSchema = z.enum(['colour', 'clay']);
export type PrevizLook = z.infer<typeof PrevizLookSchema>;
/**
 * How a frame whose shot follows its previz uses the poster (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes):
 * `exact` keeps everything of it, `loose` its sides, places, facings and light, `off` sends none.
 */
export const PrevizFrameGuideSchema = z.enum(['exact', 'loose', 'off']);
export type PrevizFrameGuide = z.infer<typeof PrevizFrameGuideSchema>;
/**
 * How a take of a shot that follows its previz is made: re-rendered from the clip (`previz`), animated from its frame
 * (`frame`), or by the shot (`route`: wordless shots in which someone moves are re-rendered).
 */
export const PrevizTakesSchema = z.enum(['previz', 'frame', 'route']);
export type PrevizTakes = z.infer<typeof PrevizTakesSchema>;
/** What a re-rendered take keeps of its clip: all of it but the looks (`blueprint`), or its camera, paths and timing (`motion`). */
export const PrevizVideoGuideSchema = z.enum(['blueprint', 'motion']);
export type PrevizVideoGuide = z.infer<typeof PrevizVideoGuideSchema>;

export const PrevizSettingsSchema = z.object({
  /** Stage every storyboarded scene in 3D and review its previz before the storyboard: off in the schema, on for new projects with a 3D-Editor. */
  enabled: z.boolean().default(false),
  /** The text model blocks each scene (marks, poses, walks per shot); off: the 3D-Editor's brief staging alone. */
  blocking: z.boolean().default(true),
  /**
   * The model that blocks the scenes, on the text model's endpoint (docs/design/previz.md#the-setting): `auto`, the
   * text model itself.
   */
  model: PrevizModelIdSchema.default('auto'),
  /** How the previz clips are rendered: `colour`, each cast member and thing in its own plain colour; `clay`, grey. */
  look: PrevizLookSchema.default('colour'),
  /** Frames and takes of a staged shot are told the desk's facts: its blocking, light and moves. */
  facts: z.boolean().default(false),
  frameGuide: PrevizFrameGuideSchema.default('exact'),
  takes: PrevizTakesSchema.default('previz'),
  videoGuide: PrevizVideoGuideSchema.default('blueprint'),
});
export type PrevizSettings = z.infer<typeof PrevizSettingsSchema>;

export const PromptVersionSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);
/** The prompt version new projects are created with (docs/design/continuity.md#prompt-version). */
export const LATEST_PROMPT_VERSION = 6 as const;
export type PromptVersion = z.infer<typeof PromptVersionSchema>;

export const ProjectSettingsSchema = z.object({
  aspectRatio: AspectRatioSchema.default('16:9'),
  resolution: z
    .object({ width: z.number().int().min(64).max(4096), height: z.number().int().min(64).max(4096) })
    .default({ width: 1280, height: 720 }),
  fps: z.number().int().min(12).max(60).default(24),
  targetDurationSec: z.number().min(10).max(10800).default(2700),
  pilotDurationSec: z.number().min(10).max(180).default(30),
  language: z.string().min(2).max(16).default('en'),
  models: z
    .object({
      image: z.string().min(1).default('auto'),
      video: z.string().min(1).default('auto'),
      music: z.string().min(1).default('auto'),
      /** The video model of the lip-sync pass (docs/design/dialogue.md#from-lines-to-audio). */
      lipSync: z.string().min(1).default('auto'),
      /** The video-to-video model of take edits (docs/design/take-editing.md). */
      edit: z.string().min(1).default('auto'),
      /** Upscale and frame interpolation of exports (docs/design/finishing.md); `off` uses ffmpeg. */
      enhance: z.string().min(1).default('auto'),
      /** The segmentation model of Remove the background (docs/design/editor.md); `off` disables it. */
      segment: z.string().min(1).default('auto'),
      /** The model of performance takes (docs/design/performance.md); `off` disables them. */
      performance: z.string().min(1).default('auto'),
    })
    .default({
      image: 'auto',
      video: 'auto',
      music: 'auto',
      lipSync: 'auto',
      edit: 'auto',
      enhance: 'auto',
      segment: 'auto',
      performance: 'auto',
    }),
  consistency: ConsistencySettingsSchema.default({
    threshold: 0.75,
    maxAttempts: 3,
    judge: 'vision-llm',
    judgeElements: false,
    judgeVoices: true,
    qualityChecks: false,
    qualityThreshold: 0.5,
    castOnly: false,
    rejectMusic: false,
    turnaround: false,
    frameEdits: false,
    stagingReasoning: 'full',
  }),
  dialogue: DialogueSettingsSchema.default({ mode: 'off', lipSync: true, level: 'any' }),
  storyboard: StoryboardSettingsSchema.default({
    enabled: true,
    scenes: 3,
    production: false,
    sheet: false,
    sheetPixels: 4_600_000,
    plate: false,
  }),
  previz: PrevizSettingsSchema.default({
    enabled: false,
    blocking: true,
    model: 'auto',
    look: 'colour',
    facts: false,
    frameGuide: 'exact',
    takes: 'previz',
    videoGuide: 'blueprint',
  }),
  generation: z
    .object({
      includeAudio: z.boolean().default(false),
      keyframes: z.boolean().default(true),
      /** Groups of shots in one request on multi-shot models (docs/design/multi-shot.md). */
      multiShot: z.enum(['auto', 'off']).default('auto'),
      /**
       * A sequence whose split missed most of its cuts rendered again, within `consistency.maxAttempts`
       * (docs/design/multi-shot.md#splitting-and-verification). Off in the schema, on for new projects.
       */
      rerenderMissedCuts: z.boolean().default(false),
      /**
       * How a sequence starts on a model that takes a frame or references, never both: `frame` in the schema,
       * `references` for new projects (docs/design/multi-shot.md#reference-mode).
       */
      sequenceStart: SequenceStartSchema.default('frame'),
      /**
       * Renders of a sequence started from references while one of its shots fails its checks; each shot keeps its
       * best segment (docs/design/multi-shot.md#reference-mode). 1: the render is kept whole.
       */
      sequenceRenders: z.number().int().min(1).max(3).default(1),
      /**
       * A scene started from references as a sequence with hard cuts, or as one master take its shots are cut from
       * (docs/design/coverage.md): `cuts` in the schema, `master` for new projects.
       */
      sceneTake: SceneTakeSchema.default('cuts'),
      /**
       * 1: prompts as before; 2: continuity-aware prompts (docs/design/continuity.md#prompt-version); 3: and every frame's
       * framing spelled out (docs/design/first-pass.md#framings-spelled-out).
       */
      promptVersion: PromptVersionSchema.default(1),
      /** The provider's own prompt rewriting (`enhance_prompt`); null leaves the provider's default. */
      enhancePrompt: z.boolean().nullable().default(null),
      /** Version 2: let the video model add music to its shots (else the sound line asks for no music). */
      modelMusic: z.boolean().default(false),
    })
    .default({
      includeAudio: false,
      keyframes: true,
      multiShot: 'auto',
      rerenderMissedCuts: false,
      sequenceStart: 'frame',
      sequenceRenders: 1,
      sceneTake: 'cuts',
      promptVersion: 1,
      enhancePrompt: null,
      modelMusic: false,
    }),
  /** How shots are cut from a master take (docs/design/coverage.md#settings). */
  coverage: CoverageSettingsSchema.default(DEFAULT_COVERAGE_SETTINGS),
  /** Feedback on exports (docs/design/feedback.md#when-it-runs). */
  feedback: z.object({ auto: z.boolean().default(true) }).default({ auto: true }),
  /** AI review of the screenplay and the storyboard (docs/design/ai-review.md#the-gates). */
  review: ReviewSettingsSchema.default(DEFAULT_REVIEW_SETTINGS),
  batch: z
    .object({
      maxGenerations: z.number().int().min(1).max(100000).default(2000),
      /** Clips in flight (docs/design/generation-pipeline.md#batch-generation). */
      lookahead: z.number().int().min(1).max(8).default(3),
      /** Unattended runs: approve and lock a new place or prop's first reference instead of stopping. */
      approveNewElements: z.boolean().default(false),
    })
    .default({ maxGenerations: 2000, lookahead: 3, approveNewElements: false }),
  watermark: z.object({ enabled: z.boolean().default(true) }).default({ enabled: true }),
  disclosure: DisclosureSettingsSchema.default(DEFAULT_DISCLOSURE),
  /**
   * The brief adapted for the video model before it is written (docs/design/first-pass.md#the-brief-adapted-for-the-video-model):
   * off unless a person turns it on (measured: it helps a brief that asks for what the model renders badly, not others).
   */
  brief: z.object({ adapt: z.boolean().default(false) }).default({ adapt: false }),
  autopilot: z.boolean().default(false),
  approvals: z
    .object({ allowAgents: z.boolean().default(true), allowAgentOverrides: z.boolean().default(false) })
    .default({ allowAgents: true, allowAgentOverrides: false }),
  /** The brand kit applied to the project, resolved onto its media (docs/design/brand-kits.md). */
  brand: ProjectBrandSchema.nullable().default(null),
  /** The licences of Freesound sounds the project may use (docs/design/freesound.md#licences). */
  freesound: z
    .object({
      licenses: z
        .array(FreesoundLicenseIdSchema)
        .min(1)
        .max(4)
        .default([...DEFAULT_FREESOUND_LICENSES]),
    })
    .default({ licenses: [...DEFAULT_FREESOUND_LICENSES] }),
});
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;

/**
 * An older project's settings with the defaults of what was added since: documents are read as they were written
 * (docs/design/version-control.md#objects). Settings that do not validate are returned as they are.
 */
export function withSettingsDefaults(settings: ProjectSettings): ProjectSettings {
  const parsed = ProjectSettingsSchema.safeParse(settings);
  return parsed.success ? parsed.data : settings;
}

/** A moment of the brief the video model renders badly, and how it is filmed instead. */
export const BriefMomentSchema = z.object({
  asked: z.string().max(400),
  why: z.string().max(400),
  filmed: z.string().max(600),
});
export type BriefMoment = z.infer<typeof BriefMomentSchema>;

/** The brief adapted for the video model (docs/design/first-pass.md#the-brief-adapted-for-the-video-model). */
export const AdaptedBriefSchema = z.object({
  /** Hash of the brief's prompt it adapts (`briefHash`): a brief edited since is adapted again. */
  of: z.string().max(40),
  prompt: z.string().max(20000),
  moments: z.array(BriefMomentSchema).max(20).default([]),
  model: z.string().max(200).nullable().default(null),
  at: IsoDateSchema,
});
export type AdaptedBrief = z.infer<typeof AdaptedBriefSchema>;

/** Hash of a brief's prompt, which its adaptation is of. */
export function briefHash(prompt: string): string {
  return fnv1a32(prompt.trim()).toString(16);
}

/** The adaptation of the brief as it is now, or null (none, or the brief was edited since). */
export function briefAdaptation(project: Pick<Project, 'brief'>): AdaptedBrief | null {
  const a = project.brief.adapted;
  return a && a.of === briefHash(project.brief.prompt) ? a : null;
}

/** The brief the writer, the planner and the reviewers work from: its current adaptation, else the brief. */
export function workingBrief(project: Pick<Project, 'brief'>): string {
  return briefAdaptation(project)?.prompt ?? project.brief.prompt;
}

export const ApprovalSchema = z.object({
  at: IsoDateSchema,
  actor: ActorSchema,
  tag: z.string().optional(),
  /** The stage was passed over, not approved (docs/design/workflows.md#skipped-stages). */
  skipped: z.literal(true).optional(),
});
export type Approval = z.infer<typeof ApprovalSchema>;

export const ProjectSchema = z.object({
  schemaVersion: z.literal(1),
  id: IdSchema,
  kind: ProjectKindSchema,
  title: z.string().min(1).max(200),
  createdAt: IsoDateSchema,
  brief: z.object({
    prompt: z.string().max(20000).default(''),
    attachmentResourceIds: z.array(IdSchema).default([]),
    /** The brief as the writer and the reviewers read it, when `settings.brief.adapt` adapted it (`briefAdaptation`). */
    adapted: AdaptedBriefSchema.nullable().default(null),
  }),
  settings: ProjectSettingsSchema,
  workflow: z.object({
    stage: z.string().min(1),
    approvals: z.record(z.string(), ApprovalSchema).default({}),
  }),
  /** Members and visibility (docs/design/accounts.md); null on projects from before accounts: open. */
  access: ProjectAccessSchema.nullable().default(null),
});
export type Project = z.infer<typeof ProjectSchema>;

export const ProjectSummarySchema = z.object({
  id: IdSchema,
  kind: ProjectKindSchema,
  title: z.string(),
  stage: z.string(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  targetDurationSec: z.number().optional(),
  plannedDurationSec: z.number().optional(),
  approvedDurationSec: z.number().optional(),
  posterPath: z.string().optional(),
  /** The caller's role (docs/design/accounts.md). */
  role: z.enum(['reviewer', 'editor', 'director']).optional(),
});
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;
