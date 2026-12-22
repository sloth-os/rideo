import { z } from 'zod';
import { ActorSchema, IdSchema, IsoDateSchema, MediaRefSchema } from './common';
import { DeskUnitPinSchema, LibraryOriginSchema } from './library-link';

export const CharacterRoleSchema = z.enum(['protagonist', 'antagonist', 'supporting', 'minor']);

export const IdentitySchema = z.object({
  age: z.string().max(100).default(''),
  gender: z.string().max(100).default(''),
  ethnicity: z.string().max(200).optional(),
  build: z.string().max(200).default(''),
  height: z.string().max(100).optional(),
  face: z.string().max(1000).default(''),
  hair: z.string().max(500).default(''),
  eyes: z.string().max(300).default(''),
  skin: z.string().max(300).default(''),
  distinguishingMarks: z.string().max(1000).optional(),
});
export type Identity = z.infer<typeof IdentitySchema>;

export const WardrobeSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(120),
  description: z.string().max(1000),
  default: z.boolean().optional(),
});
export type Wardrobe = z.infer<typeof WardrobeSchema>;

export const ReferenceViewSchema = z.enum([
  'front',
  'three_quarter',
  'profile',
  'full_body',
  'expression',
  'custom',
]);
export type ReferenceView = z.infer<typeof ReferenceViewSchema>;

/**
 * The views drawn for a character, in order (docs/design/first-pass.md#references-drawn-from-a-whole-figure): the whole
 * figure first, which carries the whole outfit and anchors the other views, then every other view whole too.
 */
export const CHARACTER_VIEWS: ReferenceView[] = ['full_body', 'three_quarter', 'profile'];

/** Reference priority for keyframes: the whole outfit with the face first, then the turned view. */
export const REFERENCE_VIEW_PRIORITY: ReferenceView[] = [
  'full_body',
  'three_quarter',
  'front',
  'profile',
  'expression',
  'custom',
];

/**
 * Consent for media that may show a real person (docs/design/provenance.md#consent-records). Recorded on every
 * uploaded reference and voice sample; never copied into C2PA manifests.
 */
export const ConsentSchema = z.object({
  depictsRealPerson: z.boolean(),
  subject: z.string().trim().min(1).max(200).optional(),
  grantedBy: z.string().trim().min(1).max(200).optional(),
  grantedAt: IsoDateSchema.optional(),
  scope: z.string().max(1000).optional(),
  evidence: z.string().max(1000).optional(),
  recordedBy: ActorSchema,
  recordedAt: IsoDateSchema,
});
export type Consent = z.infer<typeof ConsentSchema>;

/** What a client states when it uploads a likeness or a voice (the server stamps who recorded it and when). */
export const ConsentInputSchema = ConsentSchema.omit({ recordedBy: true, recordedAt: true });
export type ConsentInput = z.infer<typeof ConsentInputSchema>;

/** Missing fields of a consent record that depicts a real person (empty when complete). */
export function missingConsentFields(
  c: Pick<ConsentInput, 'depictsRealPerson' | 'subject' | 'grantedBy' | 'grantedAt'>,
): string[] {
  if (!c.depictsRealPerson) return [];
  return (['subject', 'grantedBy', 'grantedAt'] as const).filter((k) => !c[k]?.trim());
}

export const CharacterReferenceSchema = z.object({
  id: IdSchema,
  view: ReferenceViewSchema,
  media: MediaRefSchema,
  source: z.enum(['generated', 'uploaded']),
  approved: z.boolean(),
  wardrobeId: IdSchema.optional(),
  createdAt: IsoDateSchema,
  consent: ConsentSchema.optional(),
});
export type CharacterReference = z.infer<typeof CharacterReferenceSchema>;

export const CharacterLockSchema = z.object({
  locked: z.boolean(),
  version: z.number().int().nonnegative(),
  lockedAt: IsoDateSchema.optional(),
  lockedBy: ActorSchema.optional(),
  identityHash: z.string().optional(),
});

export const VoiceSourceSchema = z.enum(['designed', 'cloned', 'preset']);
export type VoiceSource = z.infer<typeof VoiceSourceSchema>;

/** The `provider` of a voice of mm-gateway's speech API (docs/design/dialogue.md#the-speech-model). */
export const GATEWAY_VOICES = 'mm-gateway';

/** A voice the user can pick (docs/design/dialogue.md#voice-of-a-character): a finished voice with its preview. */
export const VoiceCandidateSchema = z.object({
  id: IdSchema,
  /** `mm-gateway`; null on previews made before voices came from its speech API. */
  provider: z.string().max(40).nullable().default(null),
  voiceId: z.string().min(1).max(200),
  /** The speech model that made it. */
  model: z.string().max(200).nullable().default(null),
  source: z.enum(['designed', 'preset']).default('designed'),
  sample: MediaRefSchema,
  createdAt: IsoDateSchema,
});
export type VoiceCandidate = z.infer<typeof VoiceCandidateSchema>;

/**
 * A character's voice: designed or cloned once, approved and locked like the face (rules V1–V6). `sample` is the
 * reference audio of native-audio generation and of the speaker check.
 */
export const VoiceSchema = z.object({
  description: z.string().max(1000).default(''),
  /** Who owns `voiceId`: mm-gateway (elevenlabs or openai on voices made before December 2026). */
  provider: z.string().max(40).nullable().default(null),
  voiceId: z.string().max(200).nullable().default(null),
  /** The gateway speech model that made it: it speaks the voice when the studio's own model cannot. */
  model: z.string().max(200).nullable().default(null),
  source: VoiceSourceSchema.nullable().default(null),
  sample: MediaRefSchema.nullable().default(null),
  candidates: z.array(VoiceCandidateSchema).max(8).default([]),
  /** Cloned voices are real people (docs/design/provenance.md#consent-records). */
  consent: ConsentSchema.optional(),
  lock: CharacterLockSchema.default({ locked: false, version: 0 }),
});
export type Voice = z.infer<typeof VoiceSchema>;

export function newVoice(description = ''): Voice {
  return {
    description,
    provider: null,
    voiceId: null,
    model: null,
    source: null,
    sample: null,
    candidates: [],
    lock: { locked: false, version: 0 },
  };
}

/** The character's voice (characters saved before voices existed have none). */
export function voiceOf(c: Pick<Character, 'voice'>): Voice {
  return c.voice ?? newVoice();
}

/** Whether mm-gateway's speech API can speak a voice: one with an id of the gateway's. */
export function voiceSpeakable(v: Pick<Voice, 'provider' | 'voiceId'>): boolean {
  return v.provider === GATEWAY_VOICES && !!v.voiceId;
}

/**
 * What keeps a voice from speaking in a shot (rule V1), or null when it can: native audio needs a locked sample, TTS
 * also a voice of the gateway's. `outdated`: made before voices came from mm-gateway's speech API, which does not
 * know its id (docs/design/dialogue.md#the-speech-model).
 */
export function voiceGap(
  c: Pick<Character, 'voice'>,
  mode: 'tts' | 'native',
): 'not_locked' | 'outdated' | null {
  const v = voiceOf(c);
  if (mode === 'tts' && v.voiceId && !voiceSpeakable(v)) return 'outdated';
  return v.lock.locked && v.sample && (mode === 'native' || v.voiceId) ? null : 'not_locked';
}

/** Can this voice speak in a shot (rule V1)? */
export function voiceReady(c: Pick<Character, 'voice'>, mode: 'tts' | 'native'): boolean {
  return voiceGap(c, mode) === null;
}

export const CharacterSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(120),
  role: CharacterRoleSchema.default('supporting'),
  summary: z.string().max(4000).default(''),
  identity: IdentitySchema,
  wardrobe: z.array(WardrobeSchema).default([]),
  personality: z.string().max(2000).optional(),
  voice: VoiceSchema.optional(),
  references: z.array(CharacterReferenceSchema).default([]),
  seed: z.number().int().nonnegative().max(0xffffffff),
  lock: CharacterLockSchema,
  /** The library version it came from or was saved as (docs/design/library.md#copy-on-apply); not identity. */
  library: LibraryOriginSchema.nullable().optional(),
  /** Its 3D figure from the library (docs/design/library.md#pins-on-entities); not identity. */
  deskUnit: DeskUnitPinSchema.nullable().optional(),
});
export type Character = z.infer<typeof CharacterSchema>;

export function approvedReferences(c: Character): CharacterReference[] {
  return c.references.filter((r) => r.approved);
}

/**
 * A character whose approved likeness or cloned voice is a real person: exports with it carry the disclosure label.
 */
export function isRealPersonCharacter(
  c: Pick<Character, 'references'> & Partial<Pick<Character, 'voice'>>,
): boolean {
  return (
    c.references.some((r) => r.approved && r.consent?.depictsRealPerson === true) ||
    (c.voice?.source === 'cloned' && c.voice.consent?.depictsRealPerson === true)
  );
}

export function defaultWardrobe(c: Character): Wardrobe | undefined {
  return c.wardrobe.find((w) => w.default) ?? c.wardrobe[0];
}

/** Fields that define identity; they are frozen while the character is locked (rule R2). */
export const IDENTITY_FIELDS = ['name', 'identity', 'wardrobe', 'references'] as const;
