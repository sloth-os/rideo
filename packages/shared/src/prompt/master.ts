import type { GatewayVideoRequest, ModelLimits } from '../schemas/gateway';
import type { ProjectSettings } from '../schemas/project';
import {
  avoidsTheLens,
  BASE_NEGATIVE,
  clampDuration,
  elementLines,
  enhancePromptParam,
  identityFragment,
  LOOKING_INTO_CAMERA,
  negativePromptFor,
  ownNegativePrompt,
  PHYSICS_LINE,
  promptVersionOf,
  type ShotContext,
  sceneLine,
  shotSeed,
  soundBlockV2,
  styleHeader,
  voicePhrase,
  withoutOffscreenNames,
} from './index';
import { FILM_LOOK_LINE, referenceImagesLine, sequenceStartOf } from './multishot';

/**
 * A scene as one master take (docs/design/coverage.md#the-request): one continuous take of a group of shots from a
 * locked camera, each shot a beat with its time; the shots are cut from it afterwards as windows.
 */

/** A master take has no cuts, so the model's `max_shots` does not bound its group; the clip's schema does. */
export const MASTER_GROUP_MAX_SHOTS = 60;

/** What a master take must not have: a cut, a camera that moves. */
const EXCLUSIONS_MASTER =
  'a cut or a change of angle inside the take, camera movement, zooming, morphing faces or bodies, extra or missing limbs, floating objects, sliding feet, flicker, on-screen text';

/** A master take voiced by the model: nobody speaks another's line or a line out of its beat. */
export const ONLY_SPEAKERS_BEAT_LINE = 'Only a character who has a line in a beat speaks, and only then.';

/** What the start frame is called among the reference images. */
export const MASTER_START_LABEL = 'the first frame of the take';

/**
 * Whether a group of a scene's shots is asked for as one master take (docs/design/coverage.md#the-end-state): the
 * project asks for it and the model plays a scene from reference images.
 */
export function masterTakeOf(
  settings: Pick<ProjectSettings, 'generation'>,
  limits?: Pick<ModelLimits, 'exclusive_frames_and_references' | 'supports_reference_image'> | null,
): boolean {
  return settings.generation.sceneTake === 'master' && sequenceStartOf(settings, limits) === 'references';
}

/** Whether the plan is made for master takes: they are on, and groups form at all (docs/design/coverage.md#the-request). */
export function plansForMasterTake(
  settings: Pick<ProjectSettings, 'generation' | 'dialogue'>,
  limits?: Pick<ModelLimits, 'exclusive_frames_and_references' | 'supports_reference_image'> | null,
): boolean {
  return (
    masterTakeOf(settings, limits) &&
    settings.generation.multiShot !== 'off' &&
    (settings.dialogue?.mode ?? 'off') !== 'native'
  );
}

/** What `clip.plan` is told when the scenes are master takes. */
export const MASTER_PLAN_GUIDANCE =
  'The scene is filmed as ONE continuous take from one fixed camera position that sees the whole set, and its shots are cut from that take afterwards as windows of it. So: (1) the shots of the scene are consecutive moments of one continuous action, in order, with no jump in time and nobody changing place between two shots; (2) no shot needs another camera position: no reverse angle, no point of view, no insert of a detail, no over-the-shoulder; a shot is a wide of everyone or a closer framing of some of them as they stand; (3) the first shot is a wide that shows every character of the scene where they start; (4) characters who are framed alone or in pairs stand a clear step apart from the others, side by side across the frame, and nobody crosses in front of anyone; (5) every shot is static: the camera never moves; (6) each shot says in its action what happens in that moment and each line is in the shot of its speaker.';

/** A time of the take as a beat writes it: 0:04, 0:07.5. */
function clock(sec: number): string {
  const s = Math.round(sec * 10) / 10;
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return Number.isInteger(rest)
    ? `${m}:${String(rest).padStart(2, '0')}`
    : `${m}:${rest.toFixed(1).padStart(4, '0')}`;
}

/** A line as it is written: its own punctuation kept. */
const tidy = (s: string | undefined | null) => (s ?? '').replace(/\s+/g, ' ').trim();
/** A sentence without its full stop, to be given one. */
const clean = (s: string | undefined | null) => tidy(s).replace(/[.\s]+$/, '');

/** One beat: what happens in a shot's moment of the take, and its lines. */
function beatLine(ctx: ShotContext, k: number, startSec: number, voiced: boolean): string {
  const { shot } = ctx;
  const away = ctx.offscreen ?? [];
  const text = (t: string) => withoutOffscreenNames(clean(t), away);
  const parts: string[] = [];
  const override = clean(shot.promptOverride);
  if (override) parts.push(`${override}.`);
  else {
    // The first beat sets the stage; the others say what happens (their framing is the editor step's)
    const description = clean(shot.description);
    const action = clean(shot.action);
    if (k === 0 && description) parts.push(`${text(description)}.`);
    if (action) parts.push(`${text(action)}.`);
    else if (k > 0 && description) parts.push(`${text(description)}.`);
  }
  if (voiced) {
    const byId = new Map(ctx.characters.map((c) => [c.id, c]));
    for (const d of shot.dialogue.filter((x) => tidy(x.line))) {
      const c = d.characterId ? byId.get(d.characterId) : undefined;
      parts.push(
        c ? `${c.name} says, in ${voicePhrase(c)}: "${tidy(d.line)}"` : `A narrator says: "${tidy(d.line)}"`,
      );
    }
  }
  return `${clock(startSec)}–${clock(startSec + shot.durationSec)}: ${parts.join(' ')}`;
}

/** One request for a group of shots as a master take (docs/design/coverage.md#the-request). */
export function compileMasterTakeRequest(
  ctxs: ShotContext[],
  opts: {
    referenceUris: string[];
    referenceLabels?: string[];
    /** The first shot's frame, sent as the last reference image and named as where the take starts. */
    startFrameUri?: string;
    attempt: number;
    model?: string;
    limits?: ModelLimits | null;
    /** The take carries the model's own voices. */
    includeAudio?: boolean;
  },
): GatewayVideoRequest {
  const first = ctxs[0]!;
  const v2 = promptVersionOf(first.settings) >= 2;
  const total = ctxs.reduce((n, c) => n + c.shot.durationSec, 0);
  const duration = clampDuration(total, opts.limits);
  const header = [
    styleHeader(first.screenplay, first.settings, 'motion', { light: true }),
    sceneLine(
      first.scene,
      (first.elements ?? []).find((e) => e.kind === 'location'),
      {
        hidden: (first.hiddenProps ?? []).filter((n) => ctxs.every((c) => c.hiddenProps?.includes(n))),
        cast: first.castNames,
      },
    ),
  ]
    .filter(Boolean)
    .join(' ');
  const characters = [...new Map(ctxs.flatMap((c) => c.characters).map((c) => [c.id, c])).values()];
  const elements = [...new Map(ctxs.flatMap((c) => c.elements ?? []).map((e) => [e.id, e])).values()];
  const refs = opts.limits?.supports_reference_image === false ? [] : opts.referenceUris;
  const labels = (opts.referenceLabels ?? []).slice(0, refs.length);
  const start =
    refs.length || opts.limits?.supports_reference_image !== false ? opts.startFrameUri : undefined;
  const named = referenceImagesLine(start ? [...labels, MASTER_START_LABEL] : labels);
  const spoken = ctxs.some((c) => c.shot.dialogue.some((d) => tidy(d.line)));
  const voiced = opts.includeAudio === true;
  const lines = [
    header,
    FILM_LOOK_LINE,
    ...(named ? [named] : []),
    `One continuous take of ${Math.round(duration)} seconds with no cut inside it. The camera is locked off on a tripod for the whole take: it never moves, pans, tilts, zooms or reframes.${start ? ` The take starts as Image ${labels.length + 1}.` : ''} The action, in order:`,
    ...ctxs.map((c, k) =>
      beatLine(
        c,
        k,
        ctxs.slice(0, k).reduce((n, p) => n + p.shot.durationSec, 0),
        voiced || (first.settings.dialogue?.mode ?? 'off') !== 'off',
      ),
    ),
  ];
  if (characters.length)
    lines.push(
      `Characters (keep identities exactly as described and as in the reference images): ${characters.map((c) => identityFragment(c)).join(' ')}`,
    );
  lines.push(...elementLines(elements));
  const lens = ctxs.every((c) => avoidsTheLens(c));
  if (spoken && voiced) lines.push(ONLY_SPEAKERS_BEAT_LINE);
  const sound = soundBlockV2(first.settings, { lines: spoken });
  if (sound) lines.push(sound);
  lines.push(PHYSICS_LINE, `Avoid: ${EXCLUSIONS_MASTER}${lens ? `, ${LOOKING_INTO_CAMERA}` : ''}.`);
  const input: GatewayVideoRequest['input'] = [{ type: 'text', text: lines.join(' ') }];
  for (const uri of refs) input.push({ type: 'image', uri, role: 'reference_image' });
  if (start) input.push({ type: 'image', uri: start, role: 'reference_image' });
  return {
    ...(opts.model && opts.model !== 'auto' ? { model: opts.model } : {}),
    input,
    parameters: {
      duration_seconds: duration,
      dimensions: { width: first.settings.resolution.width, height: first.settings.resolution.height },
      seed: shotSeed(first.shot, first.characters, opts.attempt),
      ...(opts.limits?.supports_negative_prompt === false
        ? ownNegativePrompt(first)
        : {
            negative_prompt: v2
              ? negativePromptFor(first, { camera: false }).replace(
                  lens ? /(?!)/ : /,\s*looking into the camera/,
                  '',
                )
              : BASE_NEGATIVE,
          }),
      include_audio: voiced,
      // The camera never moves: a window can only be fitted to figures a moving camera does not carry out of it
      camera_motion: 'fixed',
      ...enhancePromptParam(first.settings),
    },
  };
}
