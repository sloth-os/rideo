import {
  cameraMove,
  lensFragment,
  motionReferencePhrase,
  PREVIZ_AVOID,
  PREVIZ_AVOID_COLOUR,
  previzFramePhrase,
  VARIATION_SEED_STEP,
} from '../directing';
import {
  approvedReferences,
  type Character,
  type CharacterReference,
  defaultWardrobe,
  REFERENCE_VIEW_PRIORITY,
  type ReferenceView,
  voiceOf,
} from '../schemas/character';
import type { EditKind, Shot } from '../schemas/clip';
import {
  approvedElementReferences,
  ELEMENT_VIEW_PRIORITY,
  type Element,
  type ElementReference,
  type ElementReferenceView,
} from '../schemas/element';
import type { GatewayImageRequest, GatewayVideoRequest, ModelLimits } from '../schemas/gateway';
import type { ProjectSettings, PromptVersion } from '../schemas/project';
import type { Scene, Screenplay } from '../schemas/screenplay';
import { fnv1a32 } from '../util/hash';

/**
 * Deterministic conditioning (rule R3, docs/design/character-consistency.md): every generation request is
 * compiled here from locked identities; the same inputs always produce byte-identical prompts.
 */
export const BASE_NEGATIVE =
  'different person, changed face, inconsistent outfit, age change, extra people, deformed anatomy, text, logo, watermark';

/**
 * Prompt version 2 (docs/design/continuity.md#prompts-version-2): motion artefacts too, and never more than the
 * 500 characters Wan models take.
 */
export const BASE_NEGATIVE_V2 = `${BASE_NEGATIVE}, morphing, warping, flicker, extra or missing limbs, floating objects, sliding feet, objects passing through each other, sudden lighting change, jump cut`;
export const NEGATIVE_PROMPT_MAX = 500;
/** Exclusions written at the end of version 2 prompts, for models without a negative prompt field. */
export const EXCLUSIONS_STILL =
  'extra or missing limbs, deformed hands or paws, duplicated characters, on-screen text, logos, watermark';
export const EXCLUSIONS_MOTION =
  'morphing faces or bodies, extra or missing limbs, floating objects, sliding feet, flicker, sudden cuts, on-screen text';
/**
 * Version 3: what a frame and a take avoid unless the shot asks for it
 * (docs/design/first-pass.md#nobody-looks-into-the-lens).
 */
export const LOOKING_INTO_CAMERA = 'anyone looking into the camera';
const ASKS_FOR_THE_LENS = /\b(?:into|at|toward|towards)\s+the\s+(?:camera|lens|viewer)\b|\bat us\b/i;
/** Whether a version 3 shot's frame and take avoid a look into the lens: unless its text asks for one. */
export function avoidsTheLens(ctx: Pick<ShotContext, 'shot' | 'settings'>): boolean {
  if (promptVersionOf(ctx.settings) < 3) return false;
  const { description, action, endState } = ctx.shot;
  return !ASKS_FOR_THE_LENS.test([description, action, endState ?? ''].join(' '));
}
export const PHYSICS_LINE =
  'Physics: real weight, gravity and momentum; bodies, feet and equipment keep contact with the ground; objects keep their shape and number.';
export const SCENE_REFERENCE_PHRASE =
  'The last image is the scene reference: match its place, light, weather and colours, not its composition or people.';
/**
 * Version 3: the scene's opening frame is the same place earlier in the scene
 * (docs/design/first-pass.md#frames-that-agree-with-each-other): its landmarks, the look of its props and its light are
 * kept; who is there, where, holding what, and every prop's state follow the shot.
 */
export const SCENE_REFERENCE_PHRASE_V3 =
  "The last image is this scene's opening frame, the same place earlier in the scene: keep its landmarks where they stand, the look of every prop (its shape, size, colour and material), the ground, the weather, the light and the time of day as in it. Who is in frame, where each one stands, what each holds and every prop's state and place follow the text above, not this image.";
/**
 * A storyboard frame's last image is its scene's set drawn empty (docs/design/storyboard.md#set-plates): its set pieces,
 * their sizes and places, the ground and the light are kept; who is in frame and what they do follow the text.
 */
export const PLATE_PHRASE =
  "The last image is this scene's set, empty: keep every set piece in it where it stands and as large as it is, the ground, the light and the time of day. Who is in frame, where each one stands and what each one does follow the text above, not this image.";
/**
 * The most words a frame's prompt has before it is told more briefly: Seedream's guide asks for at most 600 English
 * words, as a longer prompt "may scatter information" (docs/design/first-pass.md#storyboards-at-8-december-11-2026).
 */
export const KEYFRAME_WORDS = 600;
export const DEFAULT_VIDEO_LIMITS = { min: 4, max: 10 };
/**
 * The longest shot Rideo plans, whatever the model allows: a long take drifts and cuts itself
 * (docs/design/continuity.md#shot-planning).
 */
export const PLANNED_SHOT_MAX_SEC = 10;

/** The shot lengths to plan for a video model: its range, capped at `PLANNED_SHOT_MAX_SEC`. */
export function plannedShotRange(
  limits?: Pick<ModelLimits, 'min_duration_seconds' | 'max_duration_seconds'> | null,
): { min: number; max: number } {
  const max = Math.min(limits?.max_duration_seconds ?? DEFAULT_VIDEO_LIMITS.max, PLANNED_SHOT_MAX_SEC);
  const min = Math.min(limits?.min_duration_seconds ?? DEFAULT_VIDEO_LIMITS.min, max);
  return { min, max };
}
export const DEFAULT_MAX_INPUT_IMAGES = 4;

const MAX_SEED = 2147483647;

export function characterSeed(characterId: string): number {
  return fnv1a32(`character:${characterId}`) % MAX_SEED;
}

export function elementSeed(elementId: string): number {
  return fnv1a32(`element:${elementId}`) % MAX_SEED;
}

/**
 * R3: the seed of a shot generation: the shot's fixed seed, or one derived from the shot and its cast; attempts and
 * variations offset it (docs/design/directing.md#variations-and-comparison).
 */
export function shotSeed(
  shot: Pick<Shot, 'id'> & { seed?: number | null },
  characters: Pick<Character, 'seed'>[],
  attempt = 0,
  variation = 0,
): number {
  let s: number;
  if (shot.seed != null) s = shot.seed;
  else {
    s = fnv1a32(`shot:${shot.id}`);
    for (const c of characters) s = (s ^ c.seed) >>> 0;
  }
  return (s + attempt * 7919 + variation * VARIATION_SEED_STEP) % MAX_SEED;
}

function clean(s: string | undefined): string {
  return (s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.;,\s]+$/, '');
}

export function wardrobeFor(c: Character, shot?: Pick<Shot, 'wardrobe'>) {
  const id = shot?.wardrobe[c.id];
  return (id ? c.wardrobe.find((w) => w.id === id) : undefined) ?? defaultWardrobe(c);
}

/** The identity anchor text, in a fixed field order. */
export function identityFragment(c: Character, shot?: Pick<Shot, 'wardrobe'>): string {
  const i = c.identity;
  const who = [clean(`${i.age} ${i.gender}`), clean(i.ethnicity), clean(i.build), clean(i.height)].filter(
    Boolean,
  );
  const traits = [
    ['face', i.face],
    ['hair', i.hair],
    ['eyes', i.eyes],
    ['skin', i.skin],
    ['distinguishing marks', i.distinguishingMarks],
  ]
    .map(([k, v]) => [k, clean(v)] as const)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`);
  let text = `${c.name}: ${who.join(', ')}`;
  if (traits.length) text += `; ${traits.join('; ')}`;
  const w = wardrobeFor(c, shot);
  text += '.';
  if (w && clean(w.description)) text += ` Wearing: ${clean(w.description)}.`;
  return text;
}

export function styleHeader(
  screenplay: Pick<Screenplay, 'style'> | null,
  settings: Pick<ProjectSettings, 'aspectRatio'>,
  mode: 'still' | 'motion',
  /**
   * The style's camera line (a single shot's version 2 video prompt leaves it out: it lists several kinds of shot), and
   * its palette and lighting (a version 2 video that starts from a frame leaves them out: the frame shows them, and the
   * film's style may name other scenes' light).
   */
  opts: { camera?: boolean; light?: boolean } = {},
): string {
  const s = screenplay?.style;
  const parts = [
    mode === 'still'
      ? `Cinematic film frame, ${settings.aspectRatio}`
      : `Cinematic shot, ${settings.aspectRatio}`,
  ];
  if (clean(s?.visual)) parts.push(`visual style: ${clean(s?.visual)}`);
  if (opts.light !== false && clean(s?.palette)) parts.push(`palette: ${clean(s?.palette)}`);
  if (opts.light !== false && clean(s?.lighting)) parts.push(`lighting: ${clean(s?.lighting)}`);
  if (mode === 'motion' && opts.camera !== false && clean(s?.camera))
    parts.push(`camera style: ${clean(s?.camera)}`);
  return `${parts.join('; ')}.`;
}

const FRAMING: Record<Shot['camera']['framing'], string> = {
  extreme_wide: 'extreme wide shot',
  wide: 'wide shot',
  medium: 'medium shot',
  medium_close: 'medium close-up',
  close_up: 'close-up',
  extreme_close_up: 'extreme close-up',
  over_shoulder: 'over-the-shoulder shot',
  pov: 'point-of-view shot',
  insert: 'insert shot',
};

/** Framing words a shot description leads with, the more precise first (of two named at one place, the earlier). */
const FRAMING_WORDS: readonly (readonly [RegExp, Shot['camera']['framing']])[] = [
  [/\b(?:extreme close[- ]?up|extreme closeup|ecu)\b/, 'extreme_close_up'],
  // "Locked medium close, 80 mm" (the hiking film's round 23): a medium close-up, not a medium
  [/\b(?:medium close(?:[- ]?up)?|medium closeup|mcu|chest[- ]up)\b/, 'medium_close'],
  [/\b(?:close[- ]?up|closeup|tight shot)\b/, 'close_up'],
  [/\b(?:extreme wide|extreme long shot|aerial)\b/, 'extreme_wide'],
  [/\b(?:over[- ]the[- ]shoulder|over[- ]shoulder|ots)\b/, 'over_shoulder'],
  [/\b(?:pov|point[- ]of[- ]view)\b/, 'pov'],
  [/\binsert(?: shot)?\b/, 'insert'],
  // the whole figure: a medium, which the desk frames head to toe (a wide shows the place around it too)
  [/\b(?:full[- ](?:shot|figure|body|length)|medium[- ](?:full|wide)|head[- ]to[- ]toe)\b/, 'medium'],
  [/\b(?:wide|long shot)\b/, 'wide'],
  [/\b(?:medium|mid[- ]shot|cowboy shot)\b/, 'medium'],
];
/** Words before a framing that say the shot is not it ("not a wide"). */
const NOT_THIS = /\b(?:not|no|never|instead of|rather than)\s+(?:an?\s+|the\s+)?$/;
/** How many words a description leads with that may name its framing. */
const LEAD_WORDS = 5;

/**
 * The framing a shot description leads with: named within its first five words ("Wide establishing frame …",
 * "Locked-off 35 mm medium of …", "Full-figure medium …"), the one named first, not one it says the shot is not;
 * null when none is (docs/design/previz.md#the-review). Further on, "a wide grin" names nothing.
 */
export function framingLedWith(description: string): Shot['camera']['framing'] | null {
  const first =
    description
      .trim()
      .toLowerCase()
      .split(/[.!?:;\n]/)[0] ?? '';
  const lead = first.split(/\s+/).slice(0, LEAD_WORDS).join(' ');
  let best: { at: number; framing: Shot['camera']['framing'] } | null = null;
  for (const [re, framing] of FRAMING_WORDS) {
    const m = re.exec(lead);
    if (!m || NOT_THIS.test(lead.slice(0, m.index))) continue;
    if (!best || m.index < best.at) best = { at: m.index, framing };
  }
  return best?.framing ?? null;
}

/**
 * Version 3: what each framing keeps in the picture (docs/design/first-pass.md#framings-spelled-out). A frame drawn
 * from whole-figure references came out whole for a close-up when the prompt only said "close-up".
 */
const FRAMING_V3: Record<Shot['camera']['framing'], string> = {
  extreme_wide: 'extreme wide shot: the whole place, the characters small in it',
  wide: 'wide shot: the characters whole, from head to toe, with the place around them',
  medium: 'medium shot: the characters framed from the waist up',
  medium_close: 'medium close-up: the characters framed from the chest up',
  close_up: 'close-up: the face and the top of the shoulders fill the frame',
  extreme_close_up: 'extreme close-up: one detail fills the frame',
  over_shoulder:
    "over-the-shoulder shot: the near character's shoulder and back of the head in the foreground, the other character framed from the chest up",
  pov: "point-of-view shot: what the character sees, from the character's eye height",
  insert: 'insert shot: the object fills the frame',
};

/**
 * Framings a version 3 keyframe draws from the characters' head and shoulders: their whole-figure reference is cropped
 * to its top (`HEAD_CROP_SHARE`), since a whole figure drew a close-up whole (docs/design/first-pass.md#framings-spelled-out).
 */
export const CLOSE_FRAMINGS: readonly Shot['camera']['framing'][] = [
  'close_up',
  'extreme_close_up',
  'medium_close',
];
/** The share of a whole-figure reference, from its top, that shows the head and the shoulders. */
export const HEAD_CROP_SHARE = 0.42;

export function headCropped(ctx: Pick<ShotContext, 'shot' | 'settings'>): boolean {
  return promptVersionOf(ctx.settings) >= 3 && CLOSE_FRAMINGS.includes(ctx.shot.camera.framing);
}

/** The framing words of a prompt: spelled out in version 3 keyframes. */
function framingOf(ctx: Pick<ShotContext, 'shot' | 'settings'>, mode: 'keyframe' | 'video'): string {
  const framing = ctx.shot.camera.framing;
  return mode === 'keyframe' && promptVersionOf(ctx.settings) >= 3 ? FRAMING_V3[framing] : FRAMING[framing];
}

const MOVEMENT: Record<Shot['camera']['movement'], string> = {
  static: 'static camera',
  pan: 'slow pan',
  tilt: 'slow tilt',
  dolly_in: 'dolly in',
  dolly_out: 'dolly out',
  tracking: 'tracking shot',
  handheld: 'handheld camera',
  crane: 'crane move',
  zoom: 'slow zoom',
  orbit: 'orbiting camera',
};

/** Version 2: a camera that must not move, in Wan 3.0's guide's words. */
export const STATIC_CAMERA_V2 = 'fixed shot, camera static, position unchanged';
/**
 * Version 3: what a take's camera must not do, said with its movement at the start of the prompt
 * (docs/design/first-pass.md#the-take-holds-its-camera).
 */
export const CAMERA_HOLDS: Partial<Record<Shot['camera']['movement'], { says: string; avoid?: string }>> = {
  static: {
    says: 'it holds its framing from the first frame to the last, no zoom, no pull back, no drift',
    avoid: 'zoom out, camera pulling back',
  },
  dolly_in: { says: 'it only moves closer, never pulls back', avoid: 'zoom out, camera pulling back' },
  dolly_out: { says: 'it only moves back, never pushes in', avoid: 'zoom in, camera pushing in' },
  tracking: { says: 'it keeps the same distance and framing as it moves' },
  pan: { says: 'it turns slowly where it stands, no zoom' },
  tilt: { says: 'it turns slowly where it stands, no zoom' },
};

/** Version 3: whether a take says its camera first, and what it holds (none for a move of the camera library). */
function cameraHold(ctx: Pick<ShotContext, 'shot' | 'settings'>) {
  if (promptVersionOf(ctx.settings) < 3 || cameraMove(ctx.shot.camera.move)) return null;
  return CAMERA_HOLDS[ctx.shot.camera.movement] ?? null;
}

/** A shot's camera line: framing, the movement for a take (with what it holds, version 3) and the lens. */
function cameraLine(
  ctx: Pick<ShotContext, 'shot' | 'settings'>,
  mode: 'keyframe' | 'video',
  hold?: { says: string } | null,
): string {
  const { shot } = ctx;
  const move = cameraMove(shot.camera.move);
  const lens = lensFragment(shot.camera);
  const motion = move
    ? move.phrase
    : shot.camera.movement === 'static'
      ? STATIC_CAMERA_V2
      : MOVEMENT[shot.camera.movement];
  return `Camera: ${framingOf(ctx, mode)}${mode === 'video' ? `, ${motion}${hold ? `: ${hold.says}` : ''}` : ''}${lens ? `; ${lens}` : ''}.`;
}

export interface ShotContext {
  shot: Shot;
  /** Characters appearing in the shot, in shot.characterIds order. */
  characters: Character[];
  /** The shot's location, props and styles, in shot.elementIds order (docs/design/elements.md). */
  elements?: Element[];
  screenplay: Pick<Screenplay, 'style'> | null;
  settings: ProjectSettings;
  /** Version 2 (docs/design/continuity.md#prompts-version-2): the shot's scene. */
  scene?: Pick<Scene, 'heading' | 'location' | 'timeOfDay' | 'continuity'> | null;
  /** Version 2: the end state of the shot before it in its scene (a cut continues from it). */
  previousEndState?: string | null;
  /**
   * Version 2: the keyframe request ends with the scene reference frame, or with the scene's set drawn empty (`plate`,
   * docs/design/storyboard.md#set-plates).
   */
  sceneReference?: boolean | 'plate';
  /** Version 2: the clip's cast who are not in this shot, by name (docs/design/continuity.md#prompts-version-2). */
  offscreen?: string[];
  /**
   * Version 3: the project's props this shot does not show, by name; the scene line leaves out the continuity's
   * sentences that name one (docs/design/first-pass.md#what-a-frame-does-not-show-is-not-named).
   */
  hiddenProps?: string[];
  /**
   * Version 4: the project's characters, by name; the scene line keeps only what holds for the whole scene, without
   * the continuity's sentences that name one (docs/design/first-pass.md#where-a-scene-starts-is-not-where-every-shot-is).
   */
  castNames?: string[];
  /** A set plate (docs/design/storyboard.md#set-plates): what the cast is besides their names (`panda`, `pandas`). */
  castKinds?: string[];
  /**
   * Version 2: what each reference image of a keyframe request shows, in order (docs/design/continuity.md); a previz
   * take's images too (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot).
   */
  referenceLabels?: string[];
  /** A storyboard frame whose first image is the shot's previz poster (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot). */
  previzFrame?: boolean;
  /**
   * The colour of each of the shot's cast in its colour previz (docs/design/previz.md#the-render), for the prompts that
   * send the previz: a stand-in that tells the figures apart.
   */
  previzColours?: { name: string; colour: string }[];
  /**
   * Version 2, a video that starts from a frame: the shot's description and action as that frame shows them
   * (`frame.reconcile`, docs/design/first-pass.md#the-video-reads-its-first-frame), in place of the planned ones.
   */
  frameSeen?: { description: string; action: string } | null;
  /**
   * A keyframe drawn again after its staging check (docs/design/first-pass.md#frames-that-follow-their-shot): what the
   * last attempt got wrong, said as what the picture must show.
   */
  correction?: string | null;
  /**
   * The desk's facts for a shot its previz staged, with `settings.previz.facts` on
   * (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes): its blocking line ("Blocking: … Light: …")
   * and its moves sentence.
   */
  deskFacts?: { line: string; moves: string | null } | null;
}

/**
 * Version 2: who is in frame, when the shot shows only part of its clip's cast; null otherwise. A keyframe names who is
 * not there; a video prompt names nobody else, since Wan put a named absent character into the shot
 * (docs/design/continuity.md#prompts-version-2).
 */
export function inFrameLine(
  ctx: Pick<ShotContext, 'characters' | 'offscreen'>,
  mode: 'keyframe' | 'video' = 'keyframe',
): string | null {
  const away = ctx.offscreen ?? [];
  if (!away.length) return null;
  if (!ctx.characters.length) return 'No characters in frame.';
  const list = (names: string[]) =>
    names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  const here = list(ctx.characters.map((c) => c.name));
  if (mode === 'video') return `In frame: only ${here}; nobody else.`;
  return `In frame: only ${here}; ${list(away)} ${away.length === 1 ? 'is' : 'are'} out of frame.`;
}

/** A version 2 video starts from a frame (a keyframe or a storyboard frame) unless keyframes are off. */
export function startsFromFrame(settings: Pick<ProjectSettings, 'generation'>): boolean {
  return settings.generation?.keyframes !== false;
}

export function promptVersionOf(settings: Pick<ProjectSettings, 'generation'>): PromptVersion {
  return settings.generation?.promptVersion ?? 1;
}

export function orderedShotCharacters(
  shot: Pick<Shot, 'characterIds'>,
  all: Record<string, Character>,
): Character[] {
  return shot.characterIds.map((id) => all[id]).filter((c): c is Character => !!c);
}

/** The shot's elements: the location first, then props, then styles (each in shot.elementIds order). */
export function orderedShotElements(shot: Pick<Shot, 'elementIds'>, all: Record<string, Element>): Element[] {
  const list = (shot.elementIds ?? []).map((id) => all[id]).filter((e): e is Element => !!e);
  const rank = { location: 0, prop: 1, style: 2 } as const;
  return list
    .map((e, i) => ({ e, i }))
    .sort((a, b) => rank[a.e.kind] - rank[b.e.kind] || a.i - b.i)
    .map((x) => x.e);
}

/** An element's anchor text (rule E3): the same element always produces the same sentence. */
export function elementFragment(e: Pick<Element, 'name' | 'description'>): string {
  const d = clean(e.description);
  return d ? `${clean(e.name)} — ${d}.` : `${clean(e.name)}.`;
}

/** The element sentences of a shot prompt (location, props, styles). */
export function elementLines(elements: Element[]): string[] {
  const of = (kind: Element['kind']) => elements.filter((e) => e.kind === kind);
  const lines: string[] = [];
  const location = of('location')[0];
  if (location)
    lines.push(`Location (keep exactly as in the reference images): ${elementFragment(location)}`);
  const props = of('prop');
  if (props.length)
    lines.push(`Props (keep exactly as in the reference images): ${props.map(elementFragment).join(' ')}`);
  const styles = of('style');
  if (styles.length) lines.push(`Style reference: ${styles.map(elementFragment).join(' ')}`);
  return lines;
}

/**
 * The scene line of version 2: the same for every shot of a scene. `placeOnly` keeps the place and the time without the
 * continuity, which names every character (a video prompt of a shot without the whole cast).
 */
export function sceneLine(
  scene: ShotContext['scene'],
  location: Pick<Element, 'name'> | undefined,
  /**
   * `hidden` (version 3): props the shot does not show; a sentence of the continuity naming one is left out. `cast`
   * (version 4): the project's characters; the line keeps only what holds for the whole scene, without a sentence
   * naming one of them or going on about one, and with `a line` for a quoted line
   * (docs/design/first-pass.md#where-a-scene-starts-is-not-where-every-shot-is).
   */
  opts: { placeOnly?: boolean; hidden?: string[]; cast?: string[] } = {},
): string | null {
  if (!scene) return null;
  const place = clean(scene.location) || clean(location?.name) || clean(scene.heading);
  const where = [place, clean(scene.timeOfDay)].filter(Boolean).join(', ');
  const continuity = clean(scene.continuity);
  const state = opts.placeOnly
    ? ''
    : opts.cast
      ? withoutSentencesAbout(
          withoutSentencesNaming(withoutQuotedLines(continuity), opts.hidden ?? []),
          opts.cast,
        )
      : withoutSentencesNaming(continuity, opts.hidden ?? []);
  if (!where && !state) return null;
  return `Scene: ${[where, state].filter(Boolean).join('; ')}.`;
}

/** The pronouns that go on about someone the sentence before named. */
const GOES_ON = /^(he|she|they|his|her|their|him|them)\b/i;

/**
 * A text without its sentences that name any of these characters, by their whole names, in any case, and without a
 * sentence right after one of them that goes on about them with a pronoun ("He is mid-stride.")
 * (docs/design/first-pass.md#where-a-scene-starts-is-not-where-every-shot-is).
 */
export function withoutSentencesAbout(text: string, names: string[]): string {
  const patterns = namePatterns(names);
  if (!patterns.length || !text) return text;
  let dropped = false;
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => {
      dropped = patterns.some((p) => p.test(sentence)) || (dropped && GOES_ON.test(sentence));
      return !dropped;
    })
    .join(' ');
}

function namePatterns(names: string[]): RegExp[] {
  return names
    .map((n) => clean(n))
    .filter(Boolean)
    .map((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`, 'i'));
}

/**
 * A text with every quoted line of dialogue replaced by `a line` (version 4, docs/design/continuity.md#prompts-version-2):
 * a quote in the scene line is drawn as a subtitle and voiced in shots that are not its own. A quote opens after a space, a
 * bracket or a dash and closes before one or before punctuation, so `Let's` and `the pandas' boots` stay as they are.
 */
export function withoutQuotedLines(text: string): string {
  return text.replace(
    /(^|[\s([:—–-])(['‘"“])(.+?)(['’"”])(?=[\s.,!?;:)\]—–-]|$)/g,
    (whole, lead, open, inner, close) =>
      // The same kind of quote closes it, and a line has at least two words
      (open === '"' || open === '“') === (close === '"' || close === '”') && /\s/.test(inner.trim())
        ? `${lead}a line`
        : whole,
  );
}

/**
 * A text without its sentences that name any of these things, by their whole names, in any case
 * (docs/design/first-pass.md#what-a-frame-does-not-show-is-not-named).
 */
export function withoutSentencesNaming(text: string, names: string[]): string {
  const patterns = namePatterns(names);
  if (!patterns.length || !text) return text;
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !patterns.some((p) => p.test(sentence)))
    .join(' ');
}

/** Who a character is in a video prompt (version 2): the first frame shows the face, the text says who is who. */
export function compactIdentity(c: Character, shot?: Pick<Shot, 'wardrobe'>): string {
  const i = c.identity;
  const who = [clean(`${i.age} ${i.gender}`), clean(i.ethnicity), clean(i.build)].filter(Boolean).join(', ');
  const marks = clean(i.distinguishingMarks);
  const w = wardrobeFor(c, shot);
  return `${c.name}: ${who}${marks ? `; ${marks}` : ''}${w && clean(w.description) ? `; wearing ${clean(w.description)}` : ''}.`;
}

/** How a character sounds, in the same words every time (version 2). */
export function voicePhrase(c: Pick<Character, 'voice' | 'identity'>): string {
  const d = clean(voiceOf(c).description);
  const base = d
    ? /\bvoice\b/i.test(d)
      ? d
      : `${d} voice`
    : `${clean(`${c.identity.age} ${c.identity.gender}`) || 'natural'} voice`;
  return /^(a|an|the|his|her|their)\s/i.test(base) ? base : `${/^[aeiou]/i.test(base) ? 'an' : 'a'} ${base}`;
}

/**
 * A video prompt never names who is out of frame (docs/design/continuity.md#prompts-version-2): Wan brought the
 * character a single looks at into the shot. Their names, in the shot's own words, become "someone off-screen".
 */
export function withoutOffscreenNames(text: string, offscreen: string[]): string {
  let out = text;
  for (const name of offscreen.map((n) => n.trim()).filter(Boolean)) {
    const n = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out
      .replace(new RegExp(`\\b${n}(?:'s|’s)`, 'g'), "someone off-screen's")
      .replace(new RegExp(`\\b${n}\\b`, 'g'), 'someone off-screen');
  }
  return out;
}

/** Version 2: what one shot shows and does (also a segment of a multi-shot request). */
export function shotBodyV2(
  ctx: ShotContext,
  mode: 'keyframe' | 'video',
  /** `cameraSaid`: the take already said its camera at the start of the prompt (version 3). */
  opts: { motionReference?: boolean; cameraSaid?: boolean } = {},
): string[] {
  const { shot } = ctx;
  const lines: string[] = [];
  const override = shot.promptOverride && clean(shot.promptOverride);
  // A video names only who is in frame; a keyframe says who is out of frame instead (inFrameLine)
  const away = mode === 'video' ? (ctx.offscreen ?? []) : [];
  const text = (t: string) => withoutOffscreenNames(clean(t), away);
  // A video that starts from a frame describes that frame as it is: a text that contradicts it makes the model morph
  const seen = mode === 'video' && ctx.frameSeen && clean(ctx.frameSeen.description) ? ctx.frameSeen : null;
  const description = seen ? seen.description : shot.description;
  const action = seen && clean(seen.action) ? seen.action : shot.action;
  if (override) lines.push(`${clean(shot.promptOverride!)}.`);
  else {
    lines.push(`${text(description)}.`);
    // Version 3: the take knows where it ends, in the action's own sentence (docs/design/first-pass.md#the-take-knows-where-it-ends)
    const ends = promptVersionOf(ctx.settings) >= 3 ? clean(shot.endState ?? '') : '';
    if (mode === 'video' && clean(action))
      lines.push(`Action: ${text(action)}${ends ? `, ending with: ${text(ends)}` : ''}.`);
  }
  // Keyframes only: the video starts from that frame, and Wan played the line as a second shot
  const previous = clean(ctx.previousEndState ?? '');
  if (mode === 'keyframe' && previous && shot.continuity !== 'continuous')
    lines.push(`Continues from the previous shot: ${previous}.`);
  if (!opts.cameraSaid) lines.push(cameraLine(ctx, mode));
  if (mode === 'video' && opts.motionReference && shot.motionReference)
    lines.push(
      motionReferencePhrase(
        shot.motionReference.mode,
        !!ctx.previzColours?.length,
        ctx.settings.previz?.videoGuide ?? 'blueprint',
      ),
    );
  lines.push(...deskFactLines(ctx, mode, mode === 'video' && !!opts.motionReference && isPrevizShot(shot)));
  return lines;
}

/** The light of a desk blocking line: its "Light: …" sentence, or null (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes). */
export function deskLightSentence(line: string): string | null {
  const at = line.indexOf('Light:');
  if (at < 0) return null;
  const light = clean(line.slice(at));
  return light.length > 'Light:'.length ? asSentence(light) : null;
}

/** A text ending as a sentence ends. */
function asSentence(t: string): string {
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/**
 * The desk's facts a shot's prompt carries (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes): a frame
 * its blocking line (blocking and light), a take that re-renders its previz the line and its moves, any other take the
 * light and the moves (its first frame already shows the blocking).
 */
export function deskFactLines(
  ctx: Pick<ShotContext, 'deskFacts'>,
  mode: 'keyframe' | 'video',
  rerendered: boolean,
): string[] {
  const facts = ctx.deskFacts;
  const line = clean(facts?.line ?? '');
  if (!facts || !line) return [];
  const moves = clean(facts.moves ?? '');
  if (mode === 'keyframe') return [asSentence(line)];
  const light = rerendered ? asSentence(line) : deskLightSentence(line);
  return [...(light ? [light] : []), ...(moves ? [asSentence(moves)] : [])];
}

/**
 * Version 2: the shot's lines with each speaker's voice in the same words every time, or `No dialogue.` (models that
 * render sound invent speech otherwise); null when no sound or speech is asked for.
 */
export function dialogueBlockV2(ctx: Pick<ShotContext, 'shot' | 'characters' | 'settings'>): string | null {
  const { settings } = ctx;
  const spoken = settings.generation.includeAudio || (settings.dialogue?.mode ?? 'off') !== 'off';
  if (!spoken) return null;
  const said = ctx.shot.dialogue.filter((d) => clean(d.line));
  if (!said.length) return 'No dialogue.';
  const byId = new Map(ctx.characters.map((c) => [c.id, c]));
  const voiced = said.map((d) => {
    const c = d.characterId ? byId.get(d.characterId) : undefined;
    return c
      ? `${c.name} says, in ${voicePhrase(c)}: "${clean(d.line)}"`
      : `A narrator says: "${clean(d.line)}"`;
  });
  return `Dialogue: ${voiced.join(' ')} Lip sync.`;
}

/**
 * Version 2: the model's own sound (ambient and action; music only when the project lets it). A shot without lines
 * says nobody speaks: "the characters' voices" made Wan 3.0 invent speech in silent shots.
 */
export function soundBlockV2(
  settings: Pick<ProjectSettings, 'generation' | 'dialogue'>,
  opts: { lines?: boolean } = {},
): string | null {
  if (!settings.generation.includeAudio || settings.dialogue?.mode === 'tts') return null;
  // What the sound is, not only what it is not, and Wan 3.0's own words for no music ("No BGM")
  if (settings.generation.modelMusic)
    return opts.lines === false
      ? 'Sound: natural ambient sound of the place and the action; nobody speaks.'
      : 'Sound: natural ambient sound of the place and the action.';
  return opts.lines === false
    ? 'Sound: only the ambient and action sounds of the place; nobody speaks. No BGM, no music, no song, no humming.'
    : "Sound: the characters' voices and the ambient and action sounds of the place. No BGM, no music, no song, no humming.";
}

/** The first words of a single shot's version 2 video prompt. */
export const ONE_SHOT_LINE = 'One continuous shot, no cuts.';

/** The words of a prompt, as Seedream's guide counts them. */
export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** The first sentence of a description (a place or prop told briefly: its images show the rest). */
function firstSentence(text: string): string {
  const t = clean(text);
  const m = /^.*?[.!?](?=\s|$)/.exec(t);
  return (m ? m[0] : t).replace(/[.!?]$/, '');
}

/** The element sentences of a frame told briefly: each place and prop by its name and first sentence. */
function compactElementLines(elements: Element[]): string[] {
  return elementLines(
    elements.map((e) => ({ ...e, description: firstSentence(e.description ?? '') })) as Element[],
  );
}

function compileShotPromptV2(
  ctx: ShotContext,
  mode: 'keyframe' | 'video',
  opts: { motionReference?: boolean; compact?: boolean },
): string {
  const { shot, settings } = ctx;
  const video = mode === 'video';
  // A previz take re-renders the desk's clay render from references, with no first frame
  // (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot)
  const previz = video && !!opts.motionReference && isPrevizShot(shot);
  const location = (ctx.elements ?? []).find((e) => e.kind === 'location');
  // A video prompt describes this one shot: its structure first, as Wan reads the structure from the prompt, and
  // nothing a model could play as another shot (docs/design/continuity.md#what-the-video-model-reads)
  const lines: string[] = video ? [ONE_SHOT_LINE] : [];
  // Version 3: the take's camera first, with what it holds (docs/design/first-pass.md#the-take-holds-its-camera)
  const hold = video && !clean(shot.promptOverride ?? '') ? cameraHold(ctx) : null;
  if (hold) lines.push(cameraLine(ctx, 'video', hold));
  lines.push(
    styleHeader(ctx.screenplay, settings, video ? 'motion' : 'still', {
      camera: !video,
      light: !(video && startsFromFrame(settings) && !previz),
    }),
  );
  const sceneText = sceneLine(ctx.scene, location, {
    placeOnly: video && !!ctx.offscreen?.length,
    hidden: ctx.hiddenProps,
    cast: ctx.castNames,
  });
  if (sceneText) lines.push(sceneText);
  // A frame told briefly drops what continues from the shot before (docs/design/storyboard.md#set-plates)
  lines.push(
    ...shotBodyV2(opts.compact ? { ...ctx, previousEndState: null } : ctx, mode, {
      ...opts,
      cameraSaid: !!hold,
    }),
  );
  // Version 3: a take made again after its watch says what the last attempt got wrong
  // (docs/design/first-pass.md#a-take-that-fails-is-told-what-to-correct)
  if (video && promptVersionOf(settings) >= 3 && clean(ctx.correction ?? ''))
    lines.push(`Make sure: ${clean(ctx.correction!)}.`);
  if (ctx.characters.length) {
    lines.push(
      mode === 'keyframe'
        ? `Characters (keep identities exactly as described and as in the reference images): ${ctx.characters.map((c) => (opts.compact ? compactIdentity(c, shot) : identityFragment(c, shot))).join(' ')}`
        : previz
          ? `Characters (keep identities exactly as in their reference images): ${ctx.characters.map((c) => compactIdentity(c, shot)).join(' ')}`
          : `Characters (keep identities exactly as in the first frame and the reference images): ${ctx.characters.map((c) => compactIdentity(c, shot)).join(' ')}`,
    );
  }
  const inFrame = inFrameLine(ctx, mode);
  if (inFrame) lines.push(inFrame);
  lines.push(...(opts.compact ? compactElementLines(ctx.elements ?? []) : elementLines(ctx.elements ?? [])));
  if (previz) lines.push(...previzLines(ctx));
  if (mode === 'keyframe') {
    if (clean(ctx.correction ?? '')) lines.push(`Make sure: ${clean(ctx.correction!)}.`);
    if (ctx.previzFrame) {
      lines.push(
        previzFramePhrase(
          promptVersionOf(settings),
          !!ctx.previzColours?.length,
          settings.previz?.frameGuide === 'loose',
        ),
      );
      // a colour previz: who each figure is, and that its colours are stand-ins (docs/design/previz.md#the-render)
      const who = previzColoursWho(ctx.previzColours, 'the previz');
      if (who) lines.push(who, previzColoursNote('the previz'));
    }
    if (ctx.referenceLabels?.length)
      lines.push(
        `Reference images, in order: ${ctx.referenceLabels.map((l, i) => `${i + 1} ${l}`).join('; ')}.`,
      );
    if (ctx.sceneReference)
      lines.push(
        ctx.sceneReference === 'plate'
          ? PLATE_PHRASE
          : promptVersionOf(settings) >= 3
            ? SCENE_REFERENCE_PHRASE_V3
            : SCENE_REFERENCE_PHRASE,
      );
    lines.push(`Avoid: ${EXCLUSIONS_STILL}${avoidsTheLens(ctx) ? `, ${LOOKING_INTO_CAMERA}` : ''}.`);
    return lines.join(' ');
  }
  const dialogue = dialogueBlockV2(ctx);
  if (dialogue) lines.push(dialogue);
  const sound = soundBlockV2(settings, { lines: shot.dialogue.some((d) => clean(d.line)) });
  if (sound) lines.push(sound);
  lines.push(PHYSICS_LINE);
  lines.push(
    `Avoid: ${EXCLUSIONS_MOTION}${avoidsTheLens(ctx) ? `, ${LOOKING_INTO_CAMERA}` : ''}${previz ? `, ${ctx.previzColours?.length ? PREVIZ_AVOID_COLOUR : PREVIZ_AVOID}` : ''}.`,
  );
  return lines.join(' ');
}

/** A shot whose take re-renders the desk's clay previz (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot). */
export function isPrevizShot(shot: Pick<Shot, 'motionReference'>): boolean {
  return shot.motionReference?.mode === 'previz';
}

/**
 * A storyboard frame of a previz shot is drawn on its poster unless `settings.previz.frameGuide` is `off`
 * (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes).
 */
export function drawsOnPreviz(
  shot: Pick<Shot, 'motionReference'>,
  settings: Pick<ProjectSettings, 'previz'>,
): boolean {
  return isPrevizShot(shot) && settings.previz?.frameGuide !== 'off';
}

/** Framings a routed previz shot is never re-rendered in: close shots, over-the-shoulders and inserts. */
export const FRAME_ROUTED_FRAMINGS: readonly Shot['camera']['framing'][] = [
  ...CLOSE_FRAMINGS,
  'over_shoulder',
  'insert',
];

/**
 * Whether a take of a shot re-renders its previz clip (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes):
 * always with `settings.previz.takes` `previz`, never with `frame`; with `route`, only a shot without lines whose
 * staging moves someone (`moves`, the desk's moves sentence for it), framed outside FRAME_ROUTED_FRAMINGS. False for
 * a shot that does not follow its previz.
 */
export function rendersPreviz(
  shot: Pick<Shot, 'motionReference' | 'dialogue' | 'camera'>,
  settings: Pick<ProjectSettings, 'previz'>,
  moves: string | null | undefined,
): boolean {
  if (!isPrevizShot(shot)) return false;
  const takes = settings.previz?.takes ?? 'previz';
  if (takes === 'previz') return true;
  if (takes === 'frame') return false;
  const speaks = (shot.dialogue ?? []).some((d) => clean(d.line));
  return !speaks && !!clean(moves ?? '') && !FRAME_ROUTED_FRAMINGS.includes(shot.camera.framing);
}

const SIDE_WORDS = { left: 'on the left', centre: 'in the centre', right: 'on the right' } as const;

/**
 * A previz take's own lines: what each reference image shows, in Wan's "Image N" form, and which clay figure is whom
 * where the plan places them (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot).
 */
export function previzLines(
  ctx: Pick<ShotContext, 'shot' | 'characters' | 'referenceLabels' | 'previzColours'>,
): string[] {
  const lines: string[] = [];
  const labels = (ctx.referenceLabels ?? []).filter((l) => clean(l));
  if (labels.length)
    lines.push(
      `Reference images, for the looks only: ${labels.map((l, i) => `Image ${i + 1} is ${clean(l)}`).join('; ')}.`,
    );
  const names = new Map(ctx.characters.map((c) => [c.id, c.name]));
  const colours = new Map((ctx.previzColours ?? []).map((c) => [c.name, c.colour]));
  // a colour previz names each figure's colour (docs/design/previz.md#the-render)
  const figure = (name: string) => (colours.has(name) ? `the ${colours.get(name)} figure` : 'the figure');
  const placed = (ctx.shot.layout ?? []).filter((p) => names.has(p.characterId));
  if (placed.length)
    lines.push(
      `In Video 1, ${placed.map((p) => `${names.get(p.characterId)} is ${figure(names.get(p.characterId)!)} ${SIDE_WORDS[p.side]}`).join(', ')}.`,
    );
  if (!placed.length) {
    const who = previzColoursWho(ctx.previzColours, 'Video 1');
    if (who) lines.push(who);
  }
  if (colours.size) lines.push(previzColoursNote('Video 1'));
  return lines;
}

/** Who each figure of a colour previz is (docs/design/previz.md#the-render), or null without colours. */
export function previzColoursWho(
  colours: { name: string; colour: string }[] | undefined,
  what: 'the previz' | 'Video 1',
): string | null {
  const known = (colours ?? []).filter((c) => clean(c.name) && clean(c.colour));
  return known.length
    ? `In ${what}, ${known.map((c) => `${clean(c.name)} is the ${clean(c.colour)} figure`).join(', ')}.`
    : null;
}

/** What a colour previz's figure colours are: stand-ins that tell the figures apart. */
export function previzColoursNote(what: 'the previz' | 'Video 1'): string {
  return `${what === 'Video 1' ? "Video 1's" : "The previz's"} figure colours only tell the figures apart: draw each character as their reference images show them, never in their figure's colour.`;
}

/** What a frame corrected by an edit of itself keeps (docs/design/first-pass.md#frames-that-follow-their-shot). */
export const FRAME_EDIT_PHRASE =
  'Edit the first image: keep everything in it exactly as it is (the characters and how they look, the place, the light, the framing and the style) and change only this:';
/** The cast's references sent with a frame to edit, after the frame. */
export const FRAME_EDIT_MAX_REFERENCES = 3;

/** The image request of a frame corrected by an edit of itself: the frame first, what to change, and who is who. */
export function compileFrameEditRequest(
  ctx: ShotContext,
  opts: {
    /** The frame the reading asked to correct. */
    frameUri: string;
    /** What the reading found wrong, said as what the picture must show. */
    fix: string;
    /** Only those with a label go: a scene's opening frame beside the cast would have nothing to say what it is. */
    referenceUris: string[];
    referenceLabels: string[];
    attempt: number;
    model?: string;
    variation?: number;
  },
): GatewayImageRequest {
  const { shot, settings } = ctx;
  const labels = opts.referenceLabels.slice(
    0,
    Math.min(FRAME_EDIT_MAX_REFERENCES, opts.referenceUris.length),
  );
  const refs = opts.referenceUris.slice(0, labels.length);
  const text = [
    `${FRAME_EDIT_PHRASE} ${clean(opts.fix).replace(/[.;\s]+$/, '')}.`,
    labels.length
      ? `The next images show how they look: ${labels.map((l, i) => `${i + 2} ${l}`).join('; ')}.`
      : '',
    `Avoid: ${EXCLUSIONS_STILL}${avoidsTheLens(ctx) ? `, ${LOOKING_INTO_CAMERA}` : ''}.`,
  ]
    .filter(Boolean)
    .join(' ');
  return {
    ...(opts.model && opts.model !== 'auto' ? { model: opts.model } : {}),
    input: [
      { type: 'text', text },
      { type: 'image', uri: opts.frameUri },
      ...refs.map((uri) => ({ type: 'image' as const, uri })),
    ],
    parameters: {
      dimensions: { width: settings.resolution.width, height: settings.resolution.height },
      seed: shotSeed(shot, ctx.characters, opts.attempt, opts.variation),
      negative_prompt: negativePromptFor(ctx, { still: true }),
      output_count: 1,
    },
  };
}

/**
 * What a person typed for this shot, for a model without a negative prompt field: the gateway says it in the prompt,
 * whose own `Avoid:` line already has the rest (docs/design/ai-gateway.md#sdk-usage).
 */
export function ownNegativePrompt(ctx: Pick<ShotContext, 'shot'>): { negative_prompt?: string } {
  const own = clean(ctx.shot.negativePrompt ?? '');
  return own ? { negative_prompt: own } : {};
}

/** The negative prompt of a shot: version 2 adds motion artefacts and keeps to 500 characters. */
export function negativePromptFor(
  ctx: Pick<ShotContext, 'shot' | 'settings'>,
  opts: {
    /** `false`: a sequence, whose segments each have their own camera. */
    camera?: boolean;
    /** A still has no motion to spoil, and the gateway may say this in its prompt (docs/design/ai-gateway.md#sdk-usage). */
    still?: boolean;
  } = {},
): string {
  if (promptVersionOf(ctx.settings) < 2)
    return [BASE_NEGATIVE, clean(ctx.shot.negativePrompt ?? '')].filter(Boolean).join(', ');
  const text = [
    opts.still ? BASE_NEGATIVE : BASE_NEGATIVE_V2,
    avoidsTheLens(ctx) ? LOOKING_INTO_CAMERA.replace(/^anyone /, '') : '',
    opts.still || opts.camera === false ? '' : (cameraHold(ctx)?.avoid ?? ''),
    clean(ctx.shot.negativePrompt ?? ''),
  ]
    .filter(Boolean)
    .join(', ');
  if (text.length <= NEGATIVE_PROMPT_MAX) return text;
  const cut = text.slice(0, NEGATIVE_PROMPT_MAX);
  return cut.slice(0, Math.max(cut.lastIndexOf(','), BASE_NEGATIVE.length)).trim();
}

export function compileShotPrompt(
  ctx: ShotContext,
  mode: 'keyframe' | 'video',
  opts: { motionReference?: boolean } = {},
): string {
  if (promptVersionOf(ctx.settings) >= 2) {
    const full = compileShotPromptV2(ctx, mode, opts);
    // Version 6: a frame of more than KEYFRAME_WORDS words is told briefly: short identities, each place and prop by
    // its first sentence, nothing of the shot before (docs/design/storyboard.md#set-plates)
    return mode === 'keyframe' && promptVersionOf(ctx.settings) >= 6 && wordCount(full) > KEYFRAME_WORDS
      ? compileShotPromptV2(ctx, mode, { ...opts, compact: true })
      : full;
  }
  const { shot } = ctx;
  const lines: string[] = [
    styleHeader(ctx.screenplay, ctx.settings, mode === 'keyframe' ? 'still' : 'motion'),
  ];
  if (shot.promptOverride && clean(shot.promptOverride)) {
    lines.push(`${clean(shot.promptOverride)}.`);
  } else {
    lines.push(`${clean(shot.description)}.`);
    if (mode === 'video' && clean(shot.action)) lines.push(`Action: ${clean(shot.action)}.`);
  }
  // Directing controls (docs/design/directing.md): a move of the library replaces the movement; lens and aperture.
  const move = cameraMove(shot.camera.move);
  const lens = lensFragment(shot.camera);
  lines.push(
    `Camera: ${FRAMING[shot.camera.framing]}${mode === 'video' ? `, ${move ? move.phrase : MOVEMENT[shot.camera.movement]}` : ''}${lens ? `; ${lens}` : ''}.`,
  );
  if (mode === 'video' && opts.motionReference && shot.motionReference)
    lines.push(motionReferencePhrase(shot.motionReference.mode, !!ctx.previzColours?.length));
  if (ctx.characters.length) {
    lines.push(
      `Characters (keep identities exactly as described and as in the reference images): ${ctx.characters.map((c) => identityFragment(c, shot)).join(' ')}`,
    );
  }
  lines.push(...elementLines(ctx.elements ?? []));
  // Lines are written into the prompt whenever they are heard, so the speakers' lips move (docs/design/dialogue.md).
  const spoken = ctx.settings.generation.includeAudio || (ctx.settings.dialogue?.mode ?? 'off') !== 'off';
  const said = shot.dialogue.filter((d) => clean(d.line));
  if (mode === 'video' && spoken && said.length) {
    const names = new Map(ctx.characters.map((c) => [c.id, c.name]));
    lines.push(
      `Dialogue: ${said.map((d) => `${d.characterId ? (names.get(d.characterId) ?? 'Someone') : 'Narrator'} says "${clean(d.line)}"`).join(' ')}.`,
    );
  }
  return lines.join(' ');
}

export interface ReferenceSelection {
  perCharacter: { characterId: string; refs: CharacterReference[] }[];
  /** True when the cast needs more images than the model accepts: compose a single cast sheet. */
  needsSheet: boolean;
  /** One reference per element (location first; docs/design/elements.md#prompt-and-references). */
  perElement: { elementId: string; refs: ElementReference[] }[];
  /** True when the elements outnumber their slots: compose one element sheet. */
  elementSheet: boolean;
}

function elementRef(e: Element): ElementReference | undefined {
  return approvedElementReferences(e)
    .slice()
    .sort(
      (a, b) =>
        ELEMENT_VIEW_PRIORITY.indexOf(a.view) - ELEMENT_VIEW_PRIORITY.indexOf(b.view) ||
        a.createdAt.localeCompare(b.createdAt),
    )[0];
}

function refRank(r: CharacterReference, wardrobeId: string | undefined): number {
  const view = REFERENCE_VIEW_PRIORITY.indexOf(r.view);
  return (wardrobeId && r.wardrobeId && r.wardrobeId !== wardrobeId ? 100 : 0) + (view < 0 ? 50 : view);
}

/**
 * Approved references per character (matching wardrobe first, then view priority) and one per element, bounded
 * by the model. Elements get a quarter of the budget (at least one image) when the cast leaves room.
 */
/**
 * What each reference image of a keyframe request shows, in the order `prepareShotReferences` sends them: a
 * character's views (or one cast sheet), then the place and the props (or one sheet). The keyframe prompt names them,
 * so the image model knows which picture is whom (docs/design/continuity.md#prompts-version-2).
 */
export function referenceLabels(
  selection: Pick<ReferenceSelection, 'perCharacter' | 'needsSheet' | 'perElement' | 'elementSheet'>,
  characters: Pick<Character, 'id' | 'name'>[],
  elements: Pick<Element, 'id' | 'name' | 'kind'>[],
  opts: { headCrop?: boolean } = {},
): string[] {
  const nameOf = (id: string) => characters.find((c) => c.id === id)?.name ?? 'a character';
  const charRefs = selection.perCharacter.flatMap((pc) =>
    pc.refs.map((r) =>
      opts.headCrop && r.view === 'full_body'
        ? `${nameOf(pc.characterId)} (head and shoulders)`
        : `${nameOf(pc.characterId)} (${String(r.view).replace(/_/g, ' ')} view)`,
    ),
  );
  const labels =
    selection.needsSheet && charRefs.length > 1
      ? [`a cast sheet of ${selection.perCharacter.map((pc) => nameOf(pc.characterId)).join(', ')}`]
      : charRefs;
  const role = (kind: string) =>
    kind === 'location' ? 'the place' : kind === 'prop' ? 'a prop' : 'the style';
  const elementRefs = selection.perElement.flatMap((pe) => {
    const e = elements.find((x) => x.id === pe.elementId);
    return pe.refs.map(() => (e ? `${e.name}, ${role(e.kind)}` : 'a place or prop'));
  });
  if (selection.elementSheet && elementRefs.length > 1)
    labels.push(
      `a sheet of ${selection.perElement
        .map((pe) => elements.find((x) => x.id === pe.elementId)?.name ?? '')
        .filter(Boolean)
        .join(', ')}`,
    );
  else labels.push(...elementRefs);
  return labels;
}

export function selectReferences(
  characters: Character[],
  shot: Pick<Shot, 'wardrobe'>,
  maxInputImages: number | undefined,
  perCharacterMax = 2,
  elements: Element[] = [],
): ReferenceSelection {
  const total = Math.max(1, maxInputImages ?? DEFAULT_MAX_INPUT_IMAGES);
  const withRefs = elements.filter((e) => elementRef(e));
  // A request with no cast (a set plate, an empty shot) gives every slot to its places and props
  let elementSlots = withRefs.length
    ? Math.min(withRefs.length, characters.length ? Math.max(1, Math.floor(total / 4)) : total)
    : 0;
  if (characters.length + elementSlots > total)
    elementSlots = Math.max(0, total - Math.max(1, characters.length));
  // More elements than slots: all of them go into one sheet that takes a single slot.
  const elementSheet = elementSlots > 0 && withRefs.length > elementSlots;
  const perElement = (elementSlots > 0 ? withRefs : []).map((e) => ({
    elementId: e.id,
    refs: [elementRef(e)!],
  }));
  const budget = Math.max(1, total - (elementSheet ? 1 : perElement.length));
  const ranked = characters.map((c) => {
    const w = wardrobeFor(c, shot)?.id;
    const refs = approvedReferences(c)
      .slice()
      .sort((a, b) => refRank(a, w) - refRank(b, w) || a.createdAt.localeCompare(b.createdAt));
    return { characterId: c.id, refs };
  });
  if (characters.length > budget) {
    return {
      perCharacter: ranked.map((r) => ({ characterId: r.characterId, refs: r.refs.slice(0, 1) })),
      needsSheet: true,
      perElement,
      elementSheet,
    };
  }
  const each = Math.max(1, Math.min(perCharacterMax, Math.floor(budget / Math.max(1, characters.length))));
  return {
    perCharacter: ranked.map((r) => ({ characterId: r.characterId, refs: r.refs.slice(0, each) })),
    needsSheet: false,
    perElement,
    elementSheet,
  };
}

/** A reference is one picture: "sheet" and the like make image models paint grids of panels. */
const SINGLE_PICTURE = 'one single picture, not a collage or a grid of panels';
const REFERENCE_NEGATIVE = 'collage, grid of panels, split screen';

const ELEMENT_VIEW_PHRASE: Record<Element['kind'], Partial<Record<ElementReferenceView, string>>> = {
  location: {
    establishing:
      'establishing wide shot of the place, empty: no people, animals or characters, even natural light',
    angle: 'the reverse angle of the same place, empty: no people, animals or characters',
    detail: 'a characteristic detail of the place',
    custom: 'the place',
  },
  prop: {
    detail: 'the object alone on a neutral light-grey background, soft studio lighting, sharp focus',
    angle: 'the same object from another angle on a neutral light-grey background',
    establishing: 'the object in context',
    custom: 'the object',
  },
  style: {
    custom: 'a style frame that shows the look: medium, palette, texture and lighting',
    establishing: 'a wide style frame',
    angle: 'a second style frame',
    detail: 'a close-up style frame',
  },
};

/** A reference-sheet image of an element (`element.refs`); the first approved view anchors the next ones. */
export function compileElementReferenceRequest(
  e: Element,
  view: ElementReferenceView,
  ctx: {
    screenplay: Pick<Screenplay, 'style'> | null;
    settings: ProjectSettings;
    baseImageUri?: string;
    model?: string;
    /** What a redraw must fix (the cast review's instruction, docs/design/ai-review.md#how-a-review-runs). */
    direction?: string;
    /** A view drawn again after its check (docs/design/first-pass.md#references-that-match-their-subject): another seed. */
    attempt?: number;
    /** What the check found wrong in the last attempt, said as what the picture must show. */
    correction?: string;
  },
): GatewayImageRequest {
  const style = clean(ctx.screenplay?.style.visual);
  const direction = clean(ctx.direction);
  const correction = clean(ctx.correction);
  const text = [
    `Element reference image, ${e.kind}: ${ELEMENT_VIEW_PHRASE[e.kind][view] ?? 'reference'}; ${SINGLE_PICTURE}; no text.`,
    `${clean(e.name)}: ${clean(e.description) || clean(e.name)}.`,
    direction ? `Direction: ${direction}.` : '',
    // Places and objects alone: a figure in a reference walks into every keyframe made from it
    e.kind === 'style' ? '' : 'Nobody in the picture, even if the description mentions someone.',
    // The look is the light and the rendering: a plush style turned wooden supports into fur (docs/design/first-pass.md)
    style && e.kind !== 'style'
      ? `Visual style: ${style}; the style is the light and the rendering, and every material stays as described (wood looks like wood, metal like metal, hay like straw).`
      : '',
    ctx.baseImageUri ? 'Keep exactly the same design as in the reference image.' : '',
    correction ? `Make sure: ${correction}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    ...(ctx.model && ctx.model !== 'auto' ? { model: ctx.model } : {}),
    input: [
      { type: 'text', text },
      ...(ctx.baseImageUri ? [{ type: 'image' as const, uri: ctx.baseImageUri }] : []),
    ],
    parameters: {
      dimensions: referenceDimensions(ctx.settings),
      seed:
        (e.seed + ELEMENT_VIEW_PRIORITY.indexOf(view) + (ctx.attempt ?? 0) * ATTEMPT_SEED_STEP) % MAX_SEED,
      negative_prompt: `people, animals, characters, figures, ${REFERENCE_NEGATIVE}, text, logo, watermark, deformed`,
      output_count: 1,
    },
  };
}

export function clampDuration(
  sec: number,
  limits?: Pick<ModelLimits, 'min_duration_seconds' | 'max_duration_seconds'> | null,
): number {
  const min = limits?.min_duration_seconds ?? DEFAULT_VIDEO_LIMITS.min;
  const max = limits?.max_duration_seconds ?? DEFAULT_VIDEO_LIMITS.max;
  return Math.round(Math.min(max, Math.max(min, sec)) * 100) / 100;
}

export function compileKeyframeRequest(
  ctx: ShotContext,
  opts: { referenceUris: string[]; attempt: number; model?: string; variation?: number },
): GatewayImageRequest {
  const { shot, settings } = ctx;
  return {
    ...(opts.model && opts.model !== 'auto' ? { model: opts.model } : {}),
    input: [
      { type: 'text', text: compileShotPrompt(ctx, 'keyframe') },
      ...opts.referenceUris.map((uri) => ({ type: 'image' as const, uri })),
    ],
    parameters: {
      dimensions: { width: settings.resolution.width, height: settings.resolution.height },
      seed: shotSeed(shot, ctx.characters, opts.attempt, opts.variation),
      // A still has no camera movement to hold
      negative_prompt: negativePromptFor(ctx, { still: true }),
      output_count: 1,
    },
  };
}

export function compileVideoRequest(
  ctx: ShotContext,
  opts: {
    firstFrameUri?: string;
    referenceUris: string[];
    attempt: number;
    model?: string;
    limits?: ModelLimits | null;
    /** Dialogue (docs/design/dialogue.md): reference audio the model must accept, and whether it renders sound. */
    referenceAudioUris?: string[];
    includeAudio?: boolean;
    /** The shot's length when its dialogue needs more time than planned. */
    durationSec?: number;
    /** Directing controls (docs/design/directing.md): the end frame, the motion reference, the variation. */
    lastFrameUri?: string;
    referenceVideoUri?: string;
    variation?: number;
  },
): GatewayVideoRequest {
  const { shot, settings } = ctx;
  const referenceVideo =
    opts.referenceVideoUri && opts.limits?.supports_reference_video !== false
      ? opts.referenceVideoUri
      : undefined;
  // A previz take re-renders its clip from references alone: no first or last frame on any model
  // (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot)
  const previz = !!referenceVideo && isPrevizShot(shot);
  const firstFrameUri = previz ? undefined : opts.firstFrameUri;
  const lastFrameUri = previz ? undefined : opts.lastFrameUri;
  const framed =
    (!!firstFrameUri && opts.limits?.supports_first_frame !== false) ||
    (!!lastFrameUri && opts.limits?.supports_last_frame !== false);
  // A frame and references cannot travel together on some models (Wan 3.0): the frame wins, as the gateway would
  // decide, without carrying the reference images there (docs/design/continuity.md#prompts-version-2)
  const refs =
    opts.limits?.supports_reference_image === false ||
    (framed && opts.limits?.exclusive_frames_and_references)
      ? []
      : previz && opts.limits?.max_input_images !== undefined
        ? opts.referenceUris.slice(0, opts.limits.max_input_images)
        : opts.referenceUris;
  const input: GatewayVideoRequest['input'] = [
    { type: 'text', text: compileShotPrompt(ctx, 'video', { motionReference: !!referenceVideo }) },
  ];
  if (firstFrameUri && opts.limits?.supports_first_frame !== false) {
    input.push({ type: 'image', uri: firstFrameUri, role: 'first_frame' });
  }
  if (lastFrameUri && opts.limits?.supports_last_frame !== false)
    input.push({ type: 'image', uri: lastFrameUri, role: 'last_frame' });
  for (const uri of refs) input.push({ type: 'image', uri, role: 'reference_image' });
  if (referenceVideo) input.push({ type: 'video', uri: referenceVideo, role: 'reference_video' });
  for (const uri of opts.referenceAudioUris ?? [])
    input.push({ type: 'audio', uri, role: 'reference_audio' });
  return {
    ...(opts.model && opts.model !== 'auto' ? { model: opts.model } : {}),
    input,
    parameters: {
      duration_seconds: clampDuration(opts.durationSec ?? shot.durationSec, opts.limits),
      dimensions: { width: settings.resolution.width, height: settings.resolution.height },
      seed: shotSeed(shot, ctx.characters, opts.attempt, opts.variation),
      ...(opts.limits?.supports_negative_prompt === false
        ? ownNegativePrompt(ctx)
        : { negative_prompt: negativePromptFor(ctx) }),
      include_audio: opts.includeAudio ?? settings.generation.includeAudio,
      camera_motion:
        cameraMove(shot.camera.move)?.cameraMotion ?? (shot.camera.movement === 'static' ? 'fixed' : 'auto'),
      ...enhancePromptParam(settings),
    },
  };
}

/**
 * The provider's own prompt rewriting (docs/design/continuity.md#prompts-version-2): what the project says, else off
 * for version 2 prompts (long and structured; the rewriting invents detail and plans its own cuts) and the provider's
 * default for version 1.
 */
export function enhancePromptParam(settings: Pick<ProjectSettings, 'generation'>): {
  enhance_prompt?: boolean;
} {
  const chosen = settings.generation.enhancePrompt;
  if (typeof chosen === 'boolean') return { enhance_prompt: chosen };
  return promptVersionOf(settings) >= 2 ? { enhance_prompt: false } : {};
}

const EDIT_PHRASE: Record<EditKind, (instruction: string) => string> = {
  restyle: (i) =>
    `Restyle the video: ${i}. Keep the people, their faces, the action and the camera move unchanged.`,
  relight: (i) =>
    `Relight the video: ${i}. Keep the people, their faces, the action and the camera move unchanged.`,
  replace: (i) => `Replace ${i}. Keep the people, their faces, the action and the camera move unchanged.`,
  angle: (i) =>
    `Show the same moment from a new camera angle: ${i}. Keep the people, their faces and the action.`,
  remove: (i) =>
    `Remove ${i} from the video and fill the background naturally. Keep everything else unchanged.`,
};

/**
 * A video-to-video edit of a take (docs/design/take-editing.md#edits-takeedit): the take as `reference_video`, the
 * characters' references to keep the faces, and the instruction.
 */
export function compileEditRequest(
  ctx: ShotContext,
  opts: {
    kind: EditKind;
    instruction: string;
    takeUri: string;
    referenceUris: string[];
    durationSec: number;
    attempt: number;
    model?: string;
    limits?: ModelLimits | null;
  },
): GatewayVideoRequest {
  const { shot, settings } = ctx;
  const refs = opts.limits?.supports_reference_image === false ? [] : opts.referenceUris;
  return {
    ...(opts.model && opts.model !== 'auto' ? { model: opts.model } : {}),
    input: [
      { type: 'text', text: EDIT_PHRASE[opts.kind](clean(opts.instruction)) },
      { type: 'video', uri: opts.takeUri, role: 'reference_video' },
      ...refs.map((uri) => ({ type: 'image' as const, uri, role: 'reference_image' as const })),
    ],
    parameters: {
      duration_seconds: clampDuration(opts.durationSec, opts.limits),
      dimensions: { width: settings.resolution.width, height: settings.resolution.height },
      seed: shotSeed(shot, ctx.characters, opts.attempt, 0) ^ 0x5eed,
      negative_prompt: BASE_NEGATIVE,
      include_audio: false,
    },
  };
}

/** A continuation of a take or an item (docs/design/take-editing.md#extensions-takeextend). */
export function compileExtendRequest(
  ctx: ShotContext,
  opts: {
    seconds: number;
    prompt?: string;
    firstFrameUri?: string;
    lastFrameUri?: string;
    referenceUris: string[];
    attempt: number;
    model?: string;
    limits?: ModelLimits | null;
  },
): GatewayVideoRequest {
  const req = compileVideoRequest(ctx, {
    firstFrameUri: opts.firstFrameUri,
    lastFrameUri: opts.lastFrameUri,
    referenceUris: opts.referenceUris,
    attempt: opts.attempt,
    model: opts.model,
    limits: opts.limits,
    durationSec: opts.seconds,
    variation: 7,
    includeAudio: false,
  });
  const text = req.input[0] as { type: 'text'; text: string };
  const what = clean(opts.prompt ?? '');
  text.text = `${text.text} ${
    opts.lastFrameUri
      ? `Lead into the last frame seamlessly${what ? `: ${what}` : ''}.`
      : `Continue the action seamlessly from the first frame${what ? `: ${what}` : ''}.`
  }`;
  return req;
}

/** What each view shows (docs/design/first-pass.md#references-drawn-from-a-whole-figure): the drawn ones are whole figures. */
const VIEW_PHRASE: Record<ReferenceView, string> = {
  front: 'front view, facing the camera, head and shoulders',
  three_quarter: 'three-quarter view, standing, the whole figure from head to toe in frame',
  profile: 'side profile view, standing, the whole figure from head to toe in frame',
  full_body: 'full body, standing, facing the camera, the whole figure from head to toe in frame',
  expression: 'expressive close-up portrait',
  custom: 'portrait',
};

/** A view drawn from the anchor keeps every detail of it, part by part, so the views agree with each other. */
const sameCharacter = (images: number) =>
  `${images > 1 ? 'The reference images show' : 'The reference image shows'} this same character: keep exactly the same face, hair, build and outfit, every part of the outfit in the same colour, shape and place, and the same look; only the view changes.`;

/** The anchor first, then the views already drawn from it (docs/design/first-pass.md#references-drawn-from-a-whole-figure). */
function anchorUris(ctx: { baseImageUri?: string; baseImageUris?: string[] }): string[] {
  return [...new Set([...(ctx.baseImageUri ? [ctx.baseImageUri] : []), ...(ctx.baseImageUris ?? [])])].slice(
    0,
    MAX_ANCHOR_IMAGES,
  );
}

/** At most this many earlier views go with a new view: the anchor and the two drawn after it. */
export const MAX_ANCHOR_IMAGES = 3;

/** How far a reference drawn again moves its seed (a prime, so attempts never meet another view's seed). */
const ATTEMPT_SEED_STEP = 7919;

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
/** A count in words a prompt reads: "three panels", "one row". */
export const counted = (n: number, noun: string) => `${NUMBER_WORDS[n] ?? n} ${noun}${n === 1 ? '' : 's'}`;

/** How a character's turnaround sheet's prompt starts (the mock gateway reads its grid and its subject). */
export const TURNAROUND_PROMPT_PREFIX = 'Character reference sheet of';

/**
 * A character's views drawn together on one sheet, one row of square cells as large as `maxPixels` allows
 * (docs/design/first-pass.md#a-characters-views-drawn-on-one-sheet).
 */
export function turnaroundLayout(
  views: number,
  maxPixels: number,
): { columns: number; rows: 1; panels: number; width: number; height: number } {
  const n = Math.max(1, Math.floor(views));
  const width = Math.floor(Math.sqrt(maxPixels * n) / 16) * 16;
  return { columns: n, rows: 1, panels: n, width, height: Math.floor(width / n / 16) * 16 };
}

/**
 * The request of a character's turnaround sheet: its views in one row, each panel the same character part by part, with
 * the anchor as the reference views use it, and what the last sheet's failed panels must show.
 */
export function compileTurnaroundRequest(
  c: Character,
  views: ReferenceView[],
  ctx: {
    screenplay: Pick<Screenplay, 'style'> | null;
    settings: ProjectSettings;
    baseImageUri?: string;
    baseImageUris?: string[];
    model?: string;
    direction?: string;
    attempt?: number;
    correction?: string;
  },
): GatewayImageRequest {
  const layout = turnaroundLayout(views.length, ctx.settings.storyboard.sheetPixels);
  const style = clean(ctx.screenplay?.style.visual);
  const direction = clean(ctx.direction);
  const correction = clean(ctx.correction);
  const anchors = anchorUris(ctx);
  const panels = views.map((v, k) => `panel ${k + 1}, ${VIEW_PHRASE[v]}`).join('; ');
  const text = [
    `${TURNAROUND_PROMPT_PREFIX} ${counted(views.length, 'panel')} in ${counted(views.length, 'column')} and one row, with thin white gutters between the panels and around them: the same character once in each panel, ${panels}; the same neutral light-grey background in every panel, even soft studio lighting, sharp focus, no text.`,
    identityFragment(c),
    'Every panel shows exactly the same character: the same face, fur, markings and proportions, the same outfit with every part in the same colour, shape and place.',
    direction ? `Direction: ${direction}.` : '',
    style ? `Visual style: ${style}.` : '',
    anchors.length ? sameCharacter(anchors.length) : '',
    correction ? `Make sure: ${correction}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    ...(ctx.model && ctx.model !== 'auto' ? { model: ctx.model } : {}),
    input: [{ type: 'text', text }, ...anchors.map((uri) => ({ type: 'image' as const, uri }))],
    parameters: {
      dimensions: { width: layout.width, height: layout.height },
      seed: (c.seed + (ctx.attempt ?? 0) * ATTEMPT_SEED_STEP) % MAX_SEED,
      negative_prompt: BASE_NEGATIVE,
      output_count: 1,
    },
  };
}

export function referenceDimensions(settings: Pick<ProjectSettings, 'resolution'>): {
  width: number;
  height: number;
} {
  const side = Math.max(256, Math.min(1024, Math.max(settings.resolution.width, settings.resolution.height)));
  const even = side - (side % 16);
  return { width: even, height: even };
}

export function compileReferenceRequest(
  c: Character,
  view: ReferenceView,
  ctx: {
    screenplay: Pick<Screenplay, 'style'> | null;
    settings: ProjectSettings;
    /** The anchor: the first approved reference, else the first. */
    baseImageUri?: string;
    /** The views drawn from the anchor before this one, sent with it so every view agrees with all of them. */
    baseImageUris?: string[];
    model?: string;
    /** What a redraw must fix (the cast review's instruction, docs/design/ai-review.md#how-a-review-runs). */
    direction?: string;
    /** A view drawn again after its check (docs/design/first-pass.md#references-that-match-their-subject): another seed. */
    attempt?: number;
    /** What the check found wrong in the last attempt, said as what the picture must show. */
    correction?: string;
  },
): GatewayImageRequest {
  const style = clean(ctx.screenplay?.style.visual);
  const direction = clean(ctx.direction);
  const correction = clean(ctx.correction);
  const anchors = anchorUris(ctx);
  const text = [
    `Character reference image, ${VIEW_PHRASE[view]}; ${SINGLE_PICTURE}; neutral light-grey background, even soft studio lighting, sharp focus, no text.`,
    identityFragment(c),
    direction ? `Direction: ${direction}.` : '',
    style ? `Visual style: ${style}.` : '',
    anchors.length ? sameCharacter(anchors.length) : '',
    correction ? `Make sure: ${correction}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    ...(ctx.model && ctx.model !== 'auto' ? { model: ctx.model } : {}),
    input: [{ type: 'text', text }, ...anchors.map((uri) => ({ type: 'image' as const, uri }))],
    parameters: {
      dimensions: referenceDimensions(ctx.settings),
      seed:
        (c.seed + REFERENCE_VIEW_PRIORITY.indexOf(view) + (ctx.attempt ?? 0) * ATTEMPT_SEED_STEP) % MAX_SEED,
      negative_prompt: `${BASE_NEGATIVE}, ${REFERENCE_NEGATIVE}`,
      output_count: 1,
    },
  };
}
