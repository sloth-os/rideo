import { z } from 'zod';
import { FreesoundLicenseIdSchema } from '../freesound/license';
import { AuditEventTypeSchema } from './accounts';
import { EditSuggestionSchema } from './analysis';
import {
  CharacterRoleSchema,
  ConsentInputSchema,
  type IdentitySchema,
  ReferenceViewSchema,
} from './character';
import {
  CameraSchema,
  EditKindSchema,
  EndFrameSchema,
  MotionReferenceSchema,
  PlannedPlacementSchema,
  StartFrameSchema,
} from './clip';
import { AspectRatioSchema, IdSchema } from './common';
import { CoverWindowSchema } from './coverage';
import { ElementKindSchema, ElementReferenceViewSchema } from './element';
import { ReviewRubricSchema } from './feedback';
import {
  DeliveryAspectSchema,
  DeliveryFormatSchema,
  DeliveryPresetIdSchema,
  DeliveryResolutionSchema,
  ExportQualitySchema,
  LoudnessTargetSchema,
  RenderEngineChoiceSchema,
} from './job';
import { LanguageCodeSchema } from './localization';
import {
  DialogueLevelSchema,
  DialogueModeSchema,
  DisclosurePositionSchema,
  PrevizFrameGuideSchema,
  PrevizLookSchema,
  PrevizModelIdSchema,
  PrevizTakesSchema,
  PrevizVideoGuideSchema,
  ProjectKindSchema,
  PromptVersionSchema,
  SceneTakeSchema,
  SequenceStartSchema,
} from './project';
import { ResourceKindSchema, ResourceRoleSchema } from './resource';
import { AnnotationSchema, CommentTargetSchema, ReviewTargetSchema } from './review';
import { DialogueLineSchema, SCENE_CONTINUITY_MAX, StyleBibleSchema } from './screenplay';
import { TimelineOpSchema } from './timeline';

/** Deep-partial settings patch (every nested object optional); merged over current settings. */
export const ProjectSettingsPatchSchema = z
  .object({
    aspectRatio: AspectRatioSchema,
    resolution: z.object({
      width: z.number().int().min(64).max(4096),
      height: z.number().int().min(64).max(4096),
    }),
    fps: z.number().int().min(12).max(60),
    targetDurationSec: z.number().min(10).max(10800),
    pilotDurationSec: z.number().min(10).max(180),
    language: z.string().min(2).max(16),
    models: z
      .object({
        image: z.string().min(1),
        video: z.string().min(1),
        music: z.string().min(1),
        lipSync: z.string().min(1),
        edit: z.string().min(1),
        enhance: z.string().min(1),
        /** Remove the background (docs/design/editor.md#segmentation-masks-remove-the-background). */
        segment: z.string().min(1),
        /** Performance takes (docs/design/performance.md). */
        performance: z.string().min(1),
      })
      .partial(),
    consistency: z
      .object({
        threshold: z.number().min(0).max(1),
        maxAttempts: z.number().int().min(1).max(8),
        judge: z.enum(['vision-llm', 'off']),
        judgeElements: z.boolean(),
        judgeVoices: z.boolean(),
        /** docs/design/continuity.md#quality-checks-in-the-gate */
        qualityChecks: z.boolean(),
        qualityThreshold: z.number().min(0).max(1),
        castOnly: z.boolean(),
        rejectMusic: z.boolean(),
        /** docs/design/first-pass.md#a-characters-views-drawn-on-one-sheet */
        turnaround: z.boolean(),
        frameEdits: z.boolean(),
        /** docs/design/first-pass.md#the-staging-checks-reasoning-capped */
        stagingReasoning: z.enum(['full', 'short']),
      })
      .partial(),
    /** Dialogue audio (docs/design/dialogue.md#from-lines-to-audio) and its level (docs/design/continuity.md). */
    dialogue: z
      .object({ mode: DialogueModeSchema, lipSync: z.boolean(), level: DialogueLevelSchema })
      .partial(),
    /** The Director's desk stage (docs/design/previz.md#the-stage). */
    previz: z
      .object({
        enabled: z.boolean(),
        blocking: z.boolean(),
        model: PrevizModelIdSchema,
        look: PrevizLookSchema,
        /** docs/design/previz.md#what-the-previz-carries-into-frames-and-takes */
        facts: z.boolean(),
        frameGuide: PrevizFrameGuideSchema,
        takes: PrevizTakesSchema,
        videoGuide: PrevizVideoGuideSchema,
      })
      .partial(),
    /** The storyboard stage (docs/design/storyboard.md). */
    storyboard: z
      .object({
        enabled: z.boolean(),
        scenes: z.number().int().min(1).max(50),
        production: z.boolean(),
        /** docs/design/storyboard.md#scene-sheets */
        sheet: z.boolean(),
        sheetPixels: z.number().int().min(1_000_000).max(16_777_216),
        /** docs/design/storyboard.md#set-plates */
        plate: z.boolean(),
      })
      .partial(),
    generation: z
      .object({
        includeAudio: z.boolean(),
        keyframes: z.boolean(),
        multiShot: z.enum(['auto', 'off']),
        /** docs/design/multi-shot.md#splitting-and-verification */
        rerenderMissedCuts: z.boolean(),
        /** docs/design/multi-shot.md#reference-mode */
        sequenceStart: SequenceStartSchema,
        sequenceRenders: z.number().int().min(1).max(3),
        /** docs/design/coverage.md */
        sceneTake: SceneTakeSchema,
        /** docs/design/continuity.md#prompt-version */
        promptVersion: PromptVersionSchema,
        enhancePrompt: z.boolean().nullable(),
        modelMusic: z.boolean(),
      })
      .partial(),
    /** docs/design/coverage.md#settings */
    coverage: z
      .object({
        maxPunch: z.number().min(1).max(3),
        sharpen: z.number().min(0).max(1.5),
        push: z.boolean(),
      })
      .partial(),
    batch: z
      .object({
        maxGenerations: z.number().int().min(1).max(100000),
        lookahead: z.number().int().min(1).max(8),
        approveNewElements: z.boolean(),
      })
      .partial(),
    /** docs/design/feedback.md#when-it-runs */
    feedback: z.object({ auto: z.boolean() }).partial(),
    /** docs/design/ai-review.md#the-gates */
    review: z
      .object({
        screenplay: z.boolean(),
        previz: z.boolean(),
        storyboard: z.boolean(),
        threshold: z.number().min(5).max(9.5),
        maxRounds: z.number().int().min(0).max(3),
        autoRevise: z.boolean(),
        scenes: z.boolean(),
        sceneFixes: z.number().int().min(0).max(6),
        cast: z.boolean(),
        cut: z.boolean(),
        sceneThreshold: z.number().min(4).max(9.5),
        minDimension: z.number().min(0).max(10),
        watchTakes: z.boolean(),
        extensions: z.boolean(),
        /** docs/design/ai-review.md#the-verdict */
        judgeSamples: z.number().int().min(1).max(5),
        /** docs/design/first-pass.md#two-drafts-the-better-kept */
        screenplayDrafts: z.number().int().min(1).max(3),
        /** docs/design/feedback.md#the-yardstick */
        rubric: ReviewRubricSchema,
        /** docs/design/feedback.md#how-a-film-is-watched */
        watchScenes: z.boolean(),
      })
      .partial(),
    watermark: z.object({ enabled: z.boolean() }).partial(),
    disclosure: z
      .object({
        label: z.enum(['auto', 'always', 'off']),
        text: z.string().trim().min(1).max(60),
        position: DisclosurePositionSchema,
      })
      .partial(),
    autopilot: z.boolean(),
    /** docs/design/first-pass.md#the-brief-adapted-for-the-video-model */
    brief: z.object({ adapt: z.boolean() }).partial(),
    approvals: z.object({ allowAgents: z.boolean(), allowAgentOverrides: z.boolean() }).partial(),
    /** docs/design/freesound.md#licences */
    freesound: z.object({ licenses: z.array(FreesoundLicenseIdSchema).min(1).max(4) }).partial(),
  })
  .partial();
export type ProjectSettingsPatch = z.infer<typeof ProjectSettingsPatchSchema>;

/** `POST /api/projects/:id/clips/:clipId/previz` and MCP `previz_stage` (docs/design/previz.md#surfaces). */
export const PrevizStageInputSchema = z.object({
  source: z.enum(['brief', 'desk']).optional(),
  notes: z.array(z.string().trim().min(1).max(2000)).max(20).optional(),
});
export type PrevizStageInput = z.infer<typeof PrevizStageInputSchema>;

export const BriefPatchSchema = z
  .object({ prompt: z.string().max(20000), attachmentResourceIds: z.array(IdSchema) })
  .partial();

export const CreateProjectInputSchema = z.object({
  kind: ProjectKindSchema,
  title: z.string().min(1).max(200),
  brief: BriefPatchSchema.optional(),
  settings: ProjectSettingsPatchSchema.optional(),
});
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>;

export const UpdateProjectInputSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  brief: BriefPatchSchema.optional(),
  settings: ProjectSettingsPatchSchema.optional(),
});
export type UpdateProjectInput = z.infer<typeof UpdateProjectInputSchema>;

export const SceneInputSchema = z.object({
  id: IdSchema.optional(),
  index: z.number().int().nonnegative().optional(),
  heading: z.string().max(300),
  location: z.string().max(300).optional(),
  timeOfDay: z.string().max(60).optional(),
  summary: z.string().max(4000).optional(),
  action: z.string().max(20000).optional(),
  dialogue: z.array(DialogueLineSchema.partial({ characterId: true })).optional(),
  characterIds: z.array(IdSchema).optional(),
  locationId: IdSchema.nullable().optional(),
  elementIds: z.array(IdSchema).optional(),
  estDurationSec: z.number().positive().max(3600).optional(),
  beatId: IdSchema.nullable().optional(),
  /** The state at the scene's start (docs/design/continuity.md#storytelling). */
  continuity: z.string().max(SCENE_CONTINUITY_MAX).optional(),
});
export type SceneInput = z.infer<typeof SceneInputSchema>;

export const OutlineBeatInputSchema = z.object({
  id: IdSchema.optional(),
  title: z.string().max(200).optional(),
  summary: z.string().max(4000),
  estDurationSec: z.number().positive().max(3600),
  sceneId: IdSchema.nullable().optional(),
  purpose: z.string().max(60).optional(),
});

export const ScreenplayPatchInputSchema = z.object({
  fields: z
    .object({
      title: z.string().max(200),
      logline: z.string().max(1000),
      synopsis: z.string().max(20000),
      genre: z.string().max(200),
      tone: z.string().max(200),
      style: StyleBibleSchema.partial(),
      ended: z.boolean(),
    })
    .partial()
    .optional(),
  upsertScenes: z.array(SceneInputSchema).optional(),
  removeSceneIds: z.array(IdSchema).optional(),
  outline: z.array(OutlineBeatInputSchema).optional(),
});
export type ScreenplayPatchInput = z.infer<typeof ScreenplayPatchInputSchema>;

export const WardrobeInputSchema = z.object({
  id: IdSchema.optional(),
  name: z.string().min(1).max(120),
  description: z.string().max(1000),
  default: z.boolean().optional(),
});

/**
 * An identity as a create or an update sends it: only the fields it names. `IdentitySchema.partial()` kept the stored
 * schema's `default('')`, which zod 4 applies inside `.partial()`, so `{identity: {hair}}` came back with the build,
 * the face and the rest as '' and the update's merge erased them (docs/design/character-consistency.md, R2).
 */
export const IdentityInputSchema = z.object({
  age: z.string().max(100).optional(),
  gender: z.string().max(100).optional(),
  ethnicity: z.string().max(200).optional(),
  build: z.string().max(200).optional(),
  height: z.string().max(100).optional(),
  face: z.string().max(1000).optional(),
  hair: z.string().max(500).optional(),
  eyes: z.string().max(300).optional(),
  skin: z.string().max(300).optional(),
  distinguishingMarks: z.string().max(1000).optional(),
}) satisfies z.ZodType<Partial<z.infer<typeof IdentitySchema>>>;

export const CharacterInputSchema = z.object({
  name: z.string().min(1).max(120),
  role: CharacterRoleSchema.optional(),
  summary: z.string().max(4000).optional(),
  identity: IdentityInputSchema.optional(),
  wardrobe: z.array(WardrobeInputSchema).optional(),
  personality: z.string().max(2000).optional(),
  voice: z.object({ description: z.string().max(1000) }).optional(),
});
export type CharacterInput = z.infer<typeof CharacterInputSchema>;

export const CharacterUpdateInputSchema = CharacterInputSchema.partial();
export type CharacterUpdateInput = z.infer<typeof CharacterUpdateInputSchema>;

export const AddReferenceInputSchema = z.object({
  uri: z.string().min(1).max(50_000_000),
  view: ReferenceViewSchema.optional(),
  approved: z.boolean().optional(),
  /** Required for uploads: does the image show a real person, and who consented (docs/design/provenance.md). */
  consent: ConsentInputSchema.optional(),
});

/** Pick a designed voice preview (docs/design/dialogue.md#surfaces). */
export const SelectVoiceInputSchema = z.object({ candidateId: IdSchema });

/** Clone a voice from a recording (JSON form; uploads use multipart `file` + `consent`). */
export const CloneVoiceInputSchema = z.object({
  uri: z.string().min(1).max(100_000_000),
  consent: ConsentInputSchema.optional(),
});

export const DescribeCharacterInputSchema = z.object({
  resourceId: IdSchema,
  consent: ConsentInputSchema.optional(),
});

export const GenerateRefsInputSchema = z.object({
  views: z.array(ReferenceViewSchema).min(1).max(6).optional(),
});

export const ElementInputSchema = z.object({
  kind: ElementKindSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
  aliases: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
});
export type ElementInput = z.infer<typeof ElementInputSchema>;

export const ElementUpdateInputSchema = ElementInputSchema.omit({ kind: true }).partial();
export type ElementUpdateInput = z.infer<typeof ElementUpdateInputSchema>;

export const AddElementReferenceInputSchema = z.object({
  uri: z.string().min(1).max(50_000_000),
  view: ElementReferenceViewSchema.optional(),
  approved: z.boolean().optional(),
});

export const GenerateElementRefsInputSchema = z.object({
  views: z.array(ElementReferenceViewSchema).min(1).max(4).optional(),
});

export const ResourceInputSchema = z.object({
  uri: z.string().min(1).max(200_000_000),
  kind: ResourceKindSchema.optional(),
  role: ResourceRoleSchema.optional(),
  name: z.string().min(1).max(300).optional(),
});
export type ResourceInput = z.infer<typeof ResourceInputSchema>;

export const MusicInputSchema = z.object({
  prompt: z.string().min(3).max(4000),
  durationSec: z.number().min(5).max(600).optional(),
  instrumental: z.boolean().optional(),
});

/** `POST /clips/:clipId/review` (docs/design/ai-review.md#scenes-before-the-edit): `fix: false` only watches. */
export const ClipReviewInputSchema = z.object({ fix: z.boolean().optional() });

/** `POST /takes/watch`: the takes to watch whole (the cut's when empty). */
export const TakesWatchInputSchema = z.object({
  takes: z
    .array(z.object({ clipId: z.string(), shotId: z.string(), takeId: z.string() }))
    .max(500)
    .optional(),
});

export const OverrideNoteSchema = z.object({ note: z.string().max(1000).default('') });

/**
 * A camera in a shot update (REST `PATCH …/shots/:shotId` and MCP `shot_update`): only the fields it names change
 * (docs/design/directing.md#surfaces). `CameraSchema.partial()` would still fill an absent framing or movement with
 * its default, and the update would overwrite the shot's planned ones (the desk's `{lensMm, move}` did, on every shot).
 */
export const CameraPatchSchema = CameraSchema.extend({
  framing: CameraSchema.shape.framing.removeDefault(),
  movement: CameraSchema.shape.movement.removeDefault(),
}).partial();
export type CameraPatch = z.infer<typeof CameraPatchSchema>;

export const ShotUpdateInputSchema = z
  .object({
    description: z.string().max(4000),
    action: z.string().max(4000),
    camera: CameraPatchSchema,
    characterIds: z.array(IdSchema),
    elementIds: z.array(IdSchema),
    wardrobe: z.record(z.string(), IdSchema),
    dialogue: z.array(z.object({ characterId: IdSchema.nullable(), line: z.string().max(2000) })),
    durationSec: z.number().positive().max(60),
    continuity: z.enum(['cut', 'continuous']),
    /** What the last frame shows (docs/design/continuity.md#shot-planning). */
    endState: z.string().max(1000),
    promptOverride: z.string().max(8000).nullable(),
    negativePrompt: z.string().max(2000).nullable(),
    /** Directing controls (docs/design/directing.md). */
    startFrame: StartFrameSchema,
    endFrame: EndFrameSchema,
    motionReference: MotionReferenceSchema.nullable(),
    seed: z.number().int().min(0).max(4294967295).nullable(),
    /** The planned first frame (docs/design/directing.md#surfaces): each character's side and facing. */
    layout: z.array(PlannedPlacementSchema).max(8),
  })
  .partial();
export type ShotUpdateInput = z.infer<typeof ShotUpdateInputSchema>;

/**
 * `POST …/shots/:shotId/recut` and MCP `shot_recut` (docs/design/coverage.md#cutting-a-shot-again): who the shot is of
 * (the window is solved again), or an explicit window (null: the whole frame), and other seconds of the master.
 */
export const ShotRecutInputSchema = z
  .object({
    subjects: z.array(IdSchema).min(1).max(12).optional(),
    window: CoverWindowSchema.nullable().optional(),
    in: z.number().nonnegative().max(3600).optional(),
    out: z.number().positive().max(3600).optional(),
    /** Cut it even though the frame cuts a figure. */
    force: z.boolean().optional(),
  })
  .refine((v) => !(v.subjects && v.window !== undefined), 'give the subjects or a window, not both')
  .refine(
    (v) => v.subjects !== undefined || v.window !== undefined || v.in !== undefined || v.out !== undefined,
    'say what changes: the subjects, the window, or the seconds',
  );
export type ShotRecutInput = z.infer<typeof ShotRecutInputSchema>;

/** Take edits and extensions (docs/design/take-editing.md). */
export const TakeEditInputSchema = z.object({
  kind: EditKindSchema,
  instruction: z.string().trim().min(2).max(1000),
});
export const TakeExtendInputSchema = z.object({
  seconds: z.number().min(1).max(10),
  prompt: z.string().max(1000).optional(),
});
export const TimelineExtendInputSchema = z.object({
  edge: z.enum(['start', 'end']),
  seconds: z.number().min(1).max(5),
  prompt: z.string().max(1000).optional(),
});

/** Runs a recipe on a project (docs/design/agents.md#recipes). */
export const RecipeRunInputSchema = z.object({ params: z.record(z.string(), z.unknown()).default({}) });

/** Variations of every shot of a clip, or of the listed ones (docs/design/agents.md#many-things-at-once). */
export const BatchVariationsInputSchema = z.object({
  shotIds: z.array(IdSchema).min(1).max(100).optional(),
  count: z.number().int().min(2).max(4).default(2),
});

/** Voices for every speaking character without one (docs/design/agents.md#many-things-at-once). */
export const VoicesCastInputSchema = z.object({
  characterIds: z.array(IdSchema).min(1).max(100).optional(),
  pick: z.boolean().default(false),
  lock: z.boolean().default(false),
});

/** Remove the background of a video item (docs/design/editor.md#segmentation-masks-remove-the-background). */
export const MaskInputSchema = z.object({
  subject: z.string().trim().min(1).max(200).optional(),
  invert: z.boolean().optional(),
});

/** N takes of one shot with offset seeds, to compare (docs/design/directing.md#variations-and-comparison). */
export const VariationsInputSchema = z.object({ count: z.number().int().min(2).max(4) });

export const TimelineOpsInputSchema = z.object({ ops: z.array(TimelineOpSchema).min(1).max(500) });
/** The editor's waiting edits, each its own commit, written together (docs/design/editor.md#operations). */
export const TimelineOpBatchesInputSchema = z.object({
  batches: z.array(z.array(TimelineOpSchema).min(1).max(500)).min(1).max(50),
});

export const AssembleInputSchema = z.object({
  captions: z.boolean().optional(),
  musicResourceId: IdSchema.optional(),
});

export const SuggestionDecisionsInputSchema = z.object({
  decisions: z.array(z.object({ id: IdSchema, status: EditSuggestionSchema.shape.status })).min(1),
});

export const ExportInputSchema = z.object({
  quality: ExportQualitySchema.optional(),
  engine: RenderEngineChoiceSchema.optional(),
  /** `animatic` renders the storyboard's animatic (docs/design/storyboard.md#animatic). */
  source: z.enum(['timeline', 'animatic']).optional(),
  /** Loudness target (docs/design/post-audio.md#loudness); default `streaming`. */
  loudness: LoudnessTargetSchema.optional(),
  /** Also deliver the dialogue, music and effects stems. */
  stems: z.boolean().optional(),
  /** A language variant (docs/design/localization.md#language-variants). */
  language: LanguageCodeSchema.optional(),
  dubbed: z.boolean().optional(),
  captions: z.enum(['burn', 'sidecar']).optional(),
  /** A delivery (docs/design/finishing.md): a preset, then explicit options. */
  preset: DeliveryPresetIdSchema.optional(),
  format: DeliveryFormatSchema.optional(),
  resolution: DeliveryResolutionSchema.optional(),
  fps: z.number().int().min(12).max(120).optional(),
  aspect: DeliveryAspectSchema.optional(),
  maxDurationSec: z.number().min(5).max(3600).optional(),
  thumbnails: z.boolean().optional(),
  /** The brand bug (docs/design/brand-kits.md#a-projects-brand); default: the project's brand says. */
  bug: z.boolean().optional(),
});

/** Localization (docs/design/localization.md#surfaces). */
export const LocalizeInputSchema = z.object({
  language: LanguageCodeSchema,
  dub: z.boolean().optional(),
  lipSync: z.boolean().optional(),
});
export const TranslationUpdateInputSchema = z.object({
  shotId: IdSchema,
  index: z.number().int().nonnegative(),
  text: z.string().min(1).max(2000),
});

/** Post audio (docs/design/post-audio.md#surfaces). */
export const ScoreInputSchema = z.object({ direction: z.string().max(300).optional() });

/** Storyboard (docs/design/storyboard.md#surfaces). */
export const StoryboardGenerateInputSchema = z.object({ sceneIds: z.array(IdSchema).max(50).optional() });
export const BoardApproveInputSchema = z.object({ approved: z.boolean() });
export const ReorderShotsInputSchema = z.object({ shotIds: z.array(IdSchema).min(1).max(200) });
export const AnimaticInputSchema = z.object({
  musicResourceId: IdSchema.optional(),
  captions: z.boolean().optional(),
});
export const ScriptFormatSchema = z.enum(['fountain', 'fdx', 'pdf']);
/** A screenplay file by URI (https or data) or as text (uploads use multipart `file`). */
export const ImportScreenplayInputSchema = z.union([
  z.object({ uri: z.string().min(1).max(30_000_000), replace: z.boolean().optional() }),
  z.object({
    text: z.string().min(1).max(5_000_000),
    format: ScriptFormatSchema.optional(),
    filename: z.string().max(300).optional(),
    replace: z.boolean().optional(),
  }),
]);

export const RestoreInputSchema = z.object({
  commit: z.string().min(4),
  paths: z.array(z.string()).optional(),
});

export const ApproveInputSchema = z.object({ gate: z.string().min(1) });
export const ReopenInputSchema = z.object({ stage: z.string().min(1) });
export const OverrideInputSchema = z.object({ reason: z.string().min(3).max(1000) });
/** Many takes overridden in one commit (docs/design/version-control.md#commit-protocol). */
export const TakesOverrideInputSchema = z.object({
  takes: z
    .array(z.object({ clipId: IdSchema, shotId: IdSchema, takeId: IdSchema }))
    .min(1)
    .max(500),
  reason: z.string().min(3).max(1000),
});
/** Select a take, and put it in the cut too (docs/design/feedback.md#when-a-fix-does-not-pass). */
export const SelectTakeInputSchema = z.object({ inCut: z.boolean().optional() }).default({});

/** Accounts (docs/design/accounts.md#surfaces). */
export const ProjectAccessInputSchema = z.object({
  visibility: z.enum(['private', 'studio']).optional(),
  members: z
    .array(z.object({ email: z.string().email().max(320), role: z.enum(['reviewer', 'editor', 'director']) }))
    .max(500)
    .optional(),
});
export const TokenCreateInputSchema = z.object({
  name: z.string().min(1).max(100),
  role: z.enum(['reviewer', 'editor', 'director']),
  projectIds: z.array(IdSchema).max(200).optional(),
  expiresInDays: z.number().int().min(1).max(3650).optional(),
});
export const UserUpdateInputSchema = z.object({
  studioRole: z.enum(['admin', 'member']).optional(),
  disabled: z.boolean().optional(),
});
export const AuditQueryInputSchema = z.object({
  since: z.string().max(40).optional(),
  until: z.string().max(40).optional(),
  projectId: IdSchema.optional(),
  actor: z.string().max(128).optional(),
  type: AuditEventTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});

/** Review (docs/design/review.md#surfaces). */
export const CommentCreateInputSchema = z.object({
  target: CommentTargetSchema,
  at: z.number().nonnegative().nullable().optional(),
  annotation: AnnotationSchema.nullable().optional(),
  body: z.string().trim().min(1).max(4000),
});
export const CommentReplyInputSchema = z.object({ body: z.string().trim().min(1).max(4000) });
export const CommentStatusInputSchema = z.object({ status: z.enum(['open', 'resolved']) });
export const ReviewCreateInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  target: ReviewTargetSchema,
  gate: z.string().max(100).nullable().optional(),
  required: z.number().int().min(1).max(50).optional(),
  link: z
    .object({ expiresInDays: z.number().int().min(1).max(365).optional() })
    .nullable()
    .optional(),
});
export const ReviewDecisionInputSchema = z.object({
  decision: z.enum(['approve', 'changes']),
  note: z.string().max(2000).optional(),
});
/** Guests name themselves on every call. */
export const GuestInputSchema = z.object({ name: z.string().trim().min(1).max(80) });
