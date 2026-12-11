import type { Shot } from '../schemas/clip';
import type { GatewayVideoRequest, ModelLimits } from '../schemas/gateway';
import type { ProjectSettings, SequenceStart } from '../schemas/project';
import {
  avoidsTheLens,
  BASE_NEGATIVE,
  clampDuration,
  compileShotPrompt,
  dialogueBlockV2,
  elementLines,
  enhancePromptParam,
  identityFragment,
  inFrameLine,
  LOOKING_INTO_CAMERA,
  negativePromptFor,
  ownNegativePrompt,
  PHYSICS_LINE,
  plannedShotRange,
  promptVersionOf,
  type ShotContext,
  sceneLine,
  shotBodyV2,
  shotSeed,
  soundBlockV2,
  startsFromFrame,
  styleHeader,
} from './index';

/** Version 2 exclusions of a multi-shot request: its cuts are wanted. */
const EXCLUSIONS_MULTI =
  'morphing faces or bodies, extra or missing limbs, floating objects, sliding feet, flicker, on-screen text';

/**
 * A sequence started from references: one grade for every scene of the film, made apart
 * (docs/design/multi-shot.md#a-film-longer-than-45-s-measured): without it each scene drifted to its own golden cast.
 */
export const FILM_LOOK_LINE =
  "Colour: true, natural colours with a neutral white balance in every shot, the same in every scene of the film; no golden or orange haze and no visible light rays unless the scene's light calls for them.";

/** A sequence started from references and voiced by the model: nobody speaks another's line or a line out of its shot. */
export const ONLY_SPEAKERS_LINE = 'Only a character who has a line in a shot speaks, and only in that shot.';

/**
 * The images of a sequence started from references, named as HappyWan's guide names them (`Image 1`, `Image 2`, …):
 * `Reference images: Image 1 is Sammy (full body view); …`.
 */
export function referenceImagesLine(labels: readonly string[]): string | null {
  if (!labels.length) return null;
  return `Reference images: ${labels.map((l, i) => `Image ${i + 1} is ${l}`).join('; ')}. Keep every character, place and prop exactly as its images show it.`;
}

/**
 * Multi-shot generation (docs/design/multi-shot.md): which shots render together, the request, and where the
 * result is split.
 */

/**
 * Shots that need a request of their own: directing controls bound to one shot's start, end or motion. A sequence started
 * from references re-renders no previz clip, so a previz motion reference does not hold a shot out of it
 * (`previz: false`, docs/design/multi-shot.md#reference-mode).
 */
export function needsOwnRequest(
  shot: Pick<Shot, 'startFrame' | 'endFrame' | 'motionReference'>,
  opts: { previz?: boolean } = {},
): boolean {
  const motion = !!shot.motionReference && (opts.previz !== false || shot.motionReference.mode !== 'previz');
  return shot.startFrame.mode === 'resource' || shot.endFrame.mode !== 'none' || motion;
}

/**
 * How a sequence starts (docs/design/multi-shot.md#reference-mode): from every character's and place's reference images
 * and no frame when the project asks for it and the model takes a frame or references, never both, and takes
 * references; otherwise from its first shot's frame, as before.
 */
export function sequenceStartOf(
  settings: Pick<ProjectSettings, 'generation'>,
  limits?: Pick<ModelLimits, 'exclusive_frames_and_references' | 'supports_reference_image'> | null,
): SequenceStart {
  return settings.generation.sequenceStart === 'references' &&
    limits?.exclusive_frames_and_references === true &&
    limits.supports_reference_image !== false
    ? 'references'
    : 'frame';
}

/**
 * Consecutive shots (by index) grouped while a group has at most `maxShots` shots and its planned length fits
 * `maxDurationSec`. A group starts at a cut and only holds shots that `eligible` accepts; other shots are alone.
 */
export function planShotGroups<T extends Pick<Shot, 'id' | 'index' | 'durationSec' | 'continuity'>>(
  shots: T[],
  opts: {
    maxShots: number;
    maxDurationSec: number;
    eligible: (id: string) => boolean;
    /** Whether `next` may join the group that `first` opens (docs/design/multi-shot.md#when). */
    joins?: (first: T, next: T) => boolean;
  },
): string[][] {
  const groups: string[][] = [];
  let current: T[] = [];
  let length = 0;
  const flush = () => {
    if (current.length) groups.push(current.map((s) => s.id));
    current = [];
    length = 0;
  };
  for (const shot of [...shots].sort((a, b) => a.index - b.index)) {
    if (!opts.eligible(shot.id)) {
      flush();
      groups.push([shot.id]);
      continue;
    }
    // only the next shot of the film joins a group (a shot that already has a take may sit in between)
    const next = current.length > 0 && current[current.length - 1]!.index + 1 === shot.index;
    if (
      next &&
      current.length < opts.maxShots &&
      length + shot.durationSec <= opts.maxDurationSec &&
      (opts.joins?.(current[0]!, shot) ?? true)
    ) {
      current.push(shot);
      length += shot.durationSec;
      continue;
    }
    flush();
    // A continuation that cannot join its predecessor's group needs that shot's last frame: it goes alone.
    if (shot.continuity === 'continuous' && shot.index > 0) {
      groups.push([shot.id]);
      continue;
    }
    current.push(shot);
    length = shot.durationSec;
  }
  flush();
  return groups;
}

/**
 * Wan 3.0 and models like it take a group's first frame and no references (`exclusive_frames_and_references`): a shot
 * joins only when it shows no one the first frame does not, and lasts the guide's 2-5 s
 * (docs/design/multi-shot.md#when).
 */
export const MULTI_SHOT_SEGMENT_MAX_SEC = 5;
export function framedGroupJoins(
  first: Pick<Shot, 'characterIds' | 'durationSec'>,
  next: Pick<Shot, 'characterIds' | 'durationSec'>,
): boolean {
  return (
    first.durationSec <= MULTI_SHOT_SEGMENT_MAX_SEC &&
    next.durationSec <= MULTI_SHOT_SEGMENT_MAX_SEC &&
    next.characterIds.every((id) => first.characterIds.includes(id))
  );
}

/**
 * Whether the plan is made for sequences (docs/design/multi-shot.md#planning-for-sequences): the model renders them
 * from a first frame only (Wan 3.0), multi-shot is on and the dialogue is not native.
 */
export function plansForSequences(
  settings: Pick<ProjectSettings, 'generation' | 'dialogue'>,
  limits?: Pick<
    ModelLimits,
    'max_shots' | 'exclusive_frames_and_references' | 'supports_reference_image'
  > | null,
): boolean {
  return (
    (limits?.max_shots ?? 0) >= 2 &&
    limits?.exclusive_frames_and_references === true &&
    // A sequence started from references knows every face from its images: no plan for a first frame
    sequenceStartOf(settings, limits) === 'frame' &&
    settings.generation.multiShot !== 'off' &&
    (settings.dialogue?.mode ?? 'off') !== 'native'
  );
}

/** The planned shot range (`plannedShotRange`), at most `MULTI_SHOT_SEGMENT_MAX_SEC` a shot when it is made for sequences. */
export function shotRangeFor(
  settings: Pick<ProjectSettings, 'generation' | 'dialogue'>,
  limits?: Pick<
    ModelLimits,
    | 'min_duration_seconds'
    | 'max_duration_seconds'
    | 'max_shots'
    | 'exclusive_frames_and_references'
    | 'supports_reference_image'
  > | null,
): { min: number; max: number; sequences: boolean } {
  const range = plannedShotRange(limits);
  if (!plansForSequences(settings, limits)) return { ...range, sequences: false };
  const max = Math.min(range.max, MULTI_SHOT_SEGMENT_MAX_SEC);
  return { min: Math.min(range.min, max), max, sequences: true };
}

/** Seconds as a shot label writes them: whole seconds when exact, one decimal otherwise. */
const secs = (n: number) => String(Math.round(n * 10) / 10);

function shotLine(ctx: ShotContext, k: number, startSec: number, last: boolean): string {
  if (promptVersionOf(ctx.settings) >= 2) {
    // Wan 3.0's guide: a shot number, its time in the sequence and its content, then the transition
    const label = `Shot ${k + 1} [${secs(startSec)}-${secs(startSec + ctx.shot.durationSec)}s]:`;
    const dialogue = dialogueBlockV2(ctx);
    const inFrame = inFrameLine(ctx, 'video');
    return [
      label,
      ...shotBodyV2(ctx, 'video'),
      ...(inFrame ? [inFrame] : []),
      ...(dialogue ? [dialogue] : []),
      ...(last ? [] : ['Hard cut.']),
    ].join(' ');
  }
  const label = `Shot ${k + 1} (${Number(ctx.shot.durationSec.toFixed(1))} s):`;
  // The shot's own prompt without the style header, the cast and the elements (those are said once).
  const full = compileShotPrompt({ ...ctx, characters: [], elements: [] }, 'video');
  const body = full.replace(/^[^.]*\.\s*/, '');
  return `${label} ${body}`;
}

/** One request for a group of shots (docs/design/multi-shot.md#request). */
export function compileMultiShotRequest(
  ctxs: ShotContext[],
  opts: {
    firstFrameUri?: string;
    referenceUris: string[];
    attempt: number;
    model?: string;
    limits?: ModelLimits | null;
    /** The takes carry the model's own voices: the sequence is rendered with its sound (docs/design/multi-shot.md#request). */
    includeAudio?: boolean;
    /**
     * `references` (docs/design/multi-shot.md#reference-mode): no first frame, every reference image named in the
     * prompt by `referenceLabels`, one grade for the film and only speakers speaking.
     */
    start?: SequenceStart;
    referenceLabels?: string[];
  },
): GatewayVideoRequest {
  const first = ctxs[0]!;
  const v2 = promptVersionOf(first.settings) >= 2;
  const fromReferences = opts.start === 'references';
  const header = v2
    ? [
        styleHeader(first.screenplay, first.settings, 'motion', {
          light: fromReferences || !startsFromFrame(first.settings),
        }),
        sceneLine(
          first.scene,
          (first.elements ?? []).find((e) => e.kind === 'location'),
          // The props none of the sequence's shots show (docs/design/first-pass.md#what-a-frame-does-not-show-is-not-named)
          {
            hidden: (first.hiddenProps ?? []).filter((n) => ctxs.every((c) => c.hiddenProps?.includes(n))),
            cast: first.castNames,
          },
        ),
      ]
        .filter(Boolean)
        .join(' ')
    : `${compileShotPrompt({ ...first, characters: [], elements: [] }, 'video').split('. ')[0]!}.`;
  const characters = [...new Map(ctxs.flatMap((c) => c.characters).map((c) => [c.id, c])).values()];
  const elements = [...new Map(ctxs.flatMap((c) => c.elements ?? []).map((e) => [e.id, e])).values()];
  const named = fromReferences ? referenceImagesLine(opts.referenceLabels ?? []) : null;
  const lines = [
    header,
    ...(fromReferences ? [FILM_LOOK_LINE] : []),
    ...(named ? [named] : []),
    `A multi-shot sequence of ${ctxs.length} shots separated by hard cuts.`,
    ...ctxs.map((c, k) =>
      shotLine(
        c,
        k,
        ctxs.slice(0, k).reduce((n, p) => n + p.shot.durationSec, 0),
        k === ctxs.length - 1,
      ),
    ),
  ];
  if (characters.length)
    lines.push(
      `Characters (keep identities exactly as described and as in the reference images): ${characters.map((c) => identityFragment(c)).join(' ')}`,
    );
  lines.push(...elementLines(elements));
  // Version 3: nobody looks into the lens unless a shot asks to (docs/design/first-pass.md#nobody-looks-into-the-lens)
  const lens = ctxs.every((c) => avoidsTheLens(c));
  if (v2) {
    const spoken = ctxs.some((c) => c.shot.dialogue.some((d) => d.line.trim()));
    const sound = soundBlockV2(first.settings, { lines: spoken });
    if (fromReferences && spoken && opts.includeAudio) lines.push(ONLY_SPEAKERS_LINE);
    if (sound) lines.push(sound);
    lines.push(PHYSICS_LINE, `Avoid: ${EXCLUSIONS_MULTI}${lens ? `, ${LOOKING_INTO_CAMERA}` : ''}.`);
  }
  const total = ctxs.reduce((n, c) => n + c.shot.durationSec, 0);
  // A sequence started from references carries no frame (docs/design/multi-shot.md#reference-mode)
  const framed = !fromReferences && !!opts.firstFrameUri && opts.limits?.supports_first_frame !== false;
  // A start frame and references cannot travel together on some models (Wan 3.0); the frame wins
  const refs =
    opts.limits?.supports_reference_image === false ||
    (framed && opts.limits?.exclusive_frames_and_references)
      ? []
      : opts.referenceUris;
  const input: GatewayVideoRequest['input'] = [{ type: 'text', text: lines.join(' ') }];
  if (framed) input.push({ type: 'image', uri: opts.firstFrameUri!, role: 'first_frame' });
  for (const uri of refs) input.push({ type: 'image', uri, role: 'reference_image' });
  return {
    ...(opts.model && opts.model !== 'auto' ? { model: opts.model } : {}),
    input,
    parameters: {
      duration_seconds: clampDuration(total, opts.limits),
      dimensions: { width: first.settings.resolution.width, height: first.settings.resolution.height },
      seed: shotSeed(first.shot, first.characters, opts.attempt),
      ...(opts.limits?.supports_negative_prompt === false
        ? ownNegativePrompt(first)
        : {
            negative_prompt: v2
              ? negativePromptFor(first, { camera: false })
                  .replace(/,\s*jump cut/, '')
                  .replace(lens ? /(?!)/ : /,\s*looking into the camera/, '')
              : BASE_NEGATIVE,
          }),
      include_audio: opts.includeAudio === true,
      camera_motion: 'auto',
      ...enhancePromptParam(first.settings),
    },
  };
}

/**
 * Whether a render's split missed its cuts: it found at most half of those its plan expects, so most of its segments
 * would hold parts of two shots (a dissolve, which the scene filter does not see, or shots left out). Such a render is
 * rendered again when `generation.rerenderMissedCuts` is on (docs/design/multi-shot.md#splitting-and-verification).
 */
export function missedCuts(found: number, expected: number): boolean {
  return expected > 0 && found * 2 <= expected;
}

/** How far a found cut may be from its expected time: this share of the shorter of its two shots, up to the cap. */
export const CUT_TOLERANCE_SHARE = 0.45;
export const CUT_TOLERANCE_MAX_SEC = 1.5;

/**
 * Where to split a multi-shot render (docs/design/multi-shot.md#splitting-and-verification): each cut the plan expects
 * (the planned durations scaled to the render's length) takes the nearest cut found within its tolerance, in order,
 * choosing the most cuts and then the closest; one that finds none keeps its expected time. `found` counts the cuts
 * taken from the render. Returns the `planned.length + 1` boundaries.
 */
export function multiShotBoundaries(
  detected: readonly number[],
  planned: readonly number[],
  total: number,
): { boundaries: number[]; cut: 'detected' | 'aligned' | 'planned'; found: number } {
  const cuts = [...detected].filter((t) => t > 0.2 && t < total - 0.2).sort((a, b) => a - b);
  const sum = planned.reduce((n, d) => n + d, 0) || 1;
  const lengths = planned.map((d) => (d / sum) * total);
  const expected: number[] = [];
  let at = 0;
  for (const d of lengths.slice(0, -1)) {
    at += d;
    expected.push(at);
  }
  const tolerance = expected.map((_, i) =>
    Math.min(CUT_TOLERANCE_MAX_SEC, CUT_TOLERANCE_SHARE * Math.min(lengths[i]!, lengths[i + 1]!)),
  );
  // best[i][j]: the first i expected cuts matched among the first j found ones, the most matches and then the closest
  const n = expected.length;
  const m = cuts.length;
  type Cell = { found: number; distance: number; step: 'skip' | 'keep' | 'match' | null };
  const best: Cell[][] = Array.from({ length: n + 1 }, (_, i) =>
    Array.from({ length: m + 1 }, (_, j) => ({
      found: 0,
      distance: 0,
      step: i ? 'keep' : j ? 'skip' : null,
    })),
  );
  const better = (a: Cell, b: Cell) => a.found > b.found || (a.found === b.found && a.distance < b.distance);
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) {
      const keep = best[i - 1]![j]!;
      const skip = best[i]![j - 1]!;
      let cell: Cell = better(skip, keep) ? { ...skip, step: 'skip' } : { ...keep, step: 'keep' };
      const gap = Math.abs(cuts[j - 1]! - expected[i - 1]!);
      if (gap <= tolerance[i - 1]!) {
        const prev = best[i - 1]![j - 1]!;
        const match: Cell = { found: prev.found + 1, distance: prev.distance + gap, step: 'match' };
        if (better(match, cell)) cell = match;
      }
      best[i]![j] = cell;
    }
  const placed = expected.map((t) => Math.round(t * 1000) / 1000);
  for (let i = n, j = m; i > 0; ) {
    const step = best[i]![j]!.step;
    if (step === 'match') placed[--i] = cuts[--j]!;
    else if (step === 'skip') j--;
    else i--;
  }
  const found = best[n]![m]!.found;
  return {
    boundaries: [0, ...placed, total],
    cut: found === n ? 'detected' : found ? 'aligned' : 'planned',
    found,
  };
}
