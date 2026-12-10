import { z } from 'zod';

/**
 * Directing controls (docs/design/directing.md): the camera move library, lens presets and the prompt fragments
 * they compile to. Declarative tables shared by the prompt compiler, the studio and agents.
 */

export const CAMERA_MOVES = [
  { id: 'locked_off', label: 'Locked off', phrase: 'locked-off static camera', cameraMotion: 'fixed' },
  { id: 'push_in', label: 'Push in', phrase: 'slow push-in toward the subject', cameraMotion: 'auto' },
  { id: 'pull_out', label: 'Pull out', phrase: 'slow pull-out revealing the space', cameraMotion: 'auto' },
  { id: 'dolly_left', label: 'Dolly left', phrase: 'lateral dolly to the left', cameraMotion: 'auto' },
  { id: 'dolly_right', label: 'Dolly right', phrase: 'lateral dolly to the right', cameraMotion: 'auto' },
  { id: 'pan_left', label: 'Pan left', phrase: 'slow pan to the left', cameraMotion: 'auto' },
  { id: 'pan_right', label: 'Pan right', phrase: 'slow pan to the right', cameraMotion: 'auto' },
  { id: 'tilt_up', label: 'Tilt up', phrase: 'slow tilt up', cameraMotion: 'auto' },
  { id: 'tilt_down', label: 'Tilt down', phrase: 'slow tilt down', cameraMotion: 'auto' },
  {
    id: 'tracking_follow',
    label: 'Tracking',
    phrase: 'tracking shot following the subject',
    cameraMotion: 'auto',
  },
  {
    id: 'steadicam_walk',
    label: 'Steadicam walk',
    phrase: 'steadicam walking with the subject',
    cameraMotion: 'auto',
  },
  {
    id: 'orbit_left',
    label: 'Orbit left',
    phrase: 'orbit around the subject to the left',
    cameraMotion: 'auto',
  },
  {
    id: 'orbit_right',
    label: 'Orbit right',
    phrase: 'orbit around the subject to the right',
    cameraMotion: 'auto',
  },
  { id: 'crane_up', label: 'Crane up', phrase: 'crane rising above the scene', cameraMotion: 'auto' },
  { id: 'crane_down', label: 'Crane down', phrase: 'crane descending into the scene', cameraMotion: 'auto' },
  { id: 'whip_pan', label: 'Whip pan', phrase: 'fast whip pan', cameraMotion: 'auto' },
  { id: 'handheld', label: 'Handheld', phrase: 'handheld camera with a subtle shake', cameraMotion: 'auto' },
  {
    id: 'dolly_zoom',
    label: 'Dolly zoom',
    phrase: 'dolly zoom, the background stretching behind the subject',
    cameraMotion: 'auto',
  },
  { id: 'drone_flyover', label: 'Drone flyover', phrase: 'aerial drone flyover', cameraMotion: 'auto' },
  {
    id: 'rack_focus',
    label: 'Rack focus',
    phrase: 'rack focus from the foreground to the background',
    cameraMotion: 'fixed',
  },
] as const satisfies readonly { id: string; label: string; phrase: string; cameraMotion: 'auto' | 'fixed' }[];

export type CameraMoveId = (typeof CAMERA_MOVES)[number]['id'];
export const CameraMoveIdSchema = z.enum(CAMERA_MOVES.map((m) => m.id) as [CameraMoveId, ...CameraMoveId[]]);

export function cameraMove(id: string | null | undefined) {
  return CAMERA_MOVES.find((m) => m.id === id) ?? null;
}

/** Common focal lengths for the lens picker (any 8–800 mm value is valid). */
export const LENS_PRESETS = [
  { mm: 14, label: '14 mm ultra wide' },
  { mm: 24, label: '24 mm wide' },
  { mm: 35, label: '35 mm' },
  { mm: 50, label: '50 mm normal' },
  { mm: 85, label: '85 mm portrait' },
  { mm: 135, label: '135 mm telephoto' },
] as const;

export const APERTURE_PRESETS = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16] as const;

/** `85mm lens, f/1.8 shallow depth of field` (empty when neither is set). */
export function lensFragment(camera: { lensMm?: number | null; aperture?: number | null }): string {
  const parts: string[] = [];
  if (camera.lensMm) parts.push(`${camera.lensMm}mm lens`);
  if (camera.aperture) {
    const f = `f/${Number(camera.aperture.toFixed(1))}`;
    parts.push(
      camera.aperture <= 2.8 ? `${f} shallow depth of field` : camera.aperture >= 8 ? `${f} deep focus` : f,
    );
  }
  return parts.join(', ');
}

export const MOTION_REFERENCE_PHRASES = {
  motion: 'Reproduce the motion of the reference video.',
  pose: 'Match the body poses and blocking of the reference video.',
  camera: 'Reproduce the camera movement of the reference video.',
  performance:
    'Animate the characters of the first frame with the performance of the reference video: its facial expressions, lip movements, head and body motion and timing.',
  // Wan 3.0's clay re-render (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot)
  previz:
    "Video 1 is a white clay previz render of this shot: use it as the sole blueprint for the layout, the camera position and movement, the shot size, every object's position and the characters' paths, poses, motion and timing. Change nothing except materials and colors, and render it as the finished shot with the looks of the reference images.",
} as const;

/** A colour previz's reference video (docs/design/previz.md#the-render): its figures are mannequins of one colour each. */
export const PREVIZ_COLOUR_VIDEO_PHRASE =
  "Video 1 is a previz render of this shot, each figure a plain mannequin of one colour: use it as the sole blueprint for the layout, the camera position and movement, the shot size, every object's position and the characters' paths, poses, motion and timing. Change nothing except materials and colors, and render it as the finished shot with the looks of the reference images.";

/**
 * A previz take that keeps only its clip's camera, paths and timing (`settings.previz.videoGuide: 'motion'`,
 * docs/design/previz.md#what-the-previz-carries-into-frames-and-takes): ProxyGenBench's limit of a proxy video to motion,
 * camera placement and timing, in place of the clay re-render's "change nothing except materials and colors".
 */
export const PREVIZ_MOTION_VIDEO_PHRASE =
  "Video 1 is a rough previz of this shot with stand-in figures: use it only for the camera's placement and movement and the characters' paths and timing. Draw every character and place as the reference images show them, with natural faces, speech and gestures, and keep nothing of the previz's mannequins, flat colours or untextured surfaces.";

/**
 * The phrase of a shot's motion reference; a previz rendered in colour has its own (docs/design/previz.md#the-render),
 * and a previz followed for its motion alone another (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes).
 */
export function motionReferencePhrase(
  mode: keyof typeof MOTION_REFERENCE_PHRASES,
  colourPreviz = false,
  videoGuide: 'blueprint' | 'motion' = 'blueprint',
): string {
  if (mode === 'previz' && videoGuide === 'motion') return PREVIZ_MOTION_VIDEO_PHRASE;
  return mode === 'previz' && colourPreviz ? PREVIZ_COLOUR_VIDEO_PHRASE : MOTION_REFERENCE_PHRASES[mode];
}

/** What a previz take must not change (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot). */
export const PREVIZ_AVOID =
  "objects added or removed, positions changed from Video 1, a camera other than Video 1's, costume changes, scale drift, clay or untextured surfaces";
/** What a take of a colour previz must not keep of it either (docs/design/previz.md#the-render). */
export const PREVIZ_AVOID_COLOUR = `${PREVIZ_AVOID}, mannequins, a character in one flat colour`;

/**
 * A storyboard frame drawn from the previz poster, the first image of its request
 * (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot).
 */
export const PREVIZ_FRAME_PHRASE =
  "The first image is a white clay previz of this frame: keep its composition, camera angle, framing and every figure's and object's position, size, pose and facing exactly; change only the materials and colors, drawing every figure and place as the other reference images show them, with no clay or untextured surfaces.";

/** The label of the previz poster in a frame's list of reference images. */
export const PREVIZ_FRAME_LABEL = 'the clay previz of this frame (its layout only)';

/** Version 4's phrase and label for a previz rendered in colour (docs/design/previz.md#the-render). */
export const PREVIZ_FRAME_PHRASE_COLOUR =
  "The first image is a plain-colour previz of this frame: keep its composition, camera angle, framing and every figure's and object's position, size, pose and facing exactly; change only the materials and colors, drawing every figure and place as the other reference images show them, with no mannequin, flat-coloured or untextured surfaces.";
export const PREVIZ_FRAME_LABEL_COLOUR = 'the colour previz of this frame (its layout only)';

/**
 * Prompt version 5: a frame drawn on its approved previz as the finished keyframe
 * (docs/design/previz.md#the-storyboard-after-the-desk): the previz is the rough sketch and structure, the frame its
 * clean line art, colour, lighting, rendering and post-processing.
 */
export const PREVIZ_FRAME_PHRASE_V5 =
  "The first image is this shot's approved previz, the rough sketch of its structure: keep its composition, the camera's position, angle and lens, the framing, and every figure's and object's position, size, pose and facing exactly. Finish it as the keyframe: clean line art, full colour, richer lighting, rendering and post-processing in the film's look, every figure and place drawn as the other reference images show them; no clay, grey or untextured surface remains.";

/** Prompt version 5's label of the previz poster in a frame's list of reference images. */
export const PREVIZ_FRAME_LABEL_V5 = 'the approved previz of this frame (its structure only)';

/**
 * A frame drawn on its previz as a loose guide (`settings.previz.frameGuide: 'loose'`,
 * docs/design/previz.md#what-the-previz-carries-into-frames-and-takes): what the desk guarantees (sides, places,
 * facings, light) is kept, the framing, poses and drawing left free.
 */
export const PREVIZ_FRAME_PHRASE_LOOSE =
  "The first image is this shot's previz, a rough 3D blocking with stand-in figures: keep who is on which side of the frame, where each one stands, which way each one faces and where the light comes from; frame, pose and draw freely within that, as the finished keyframe in the film's look, every figure and place as the other reference images show them, with nothing of the previz's mannequins, flat colours or untextured surfaces.";
/** The loose previz poster's label in a frame's list of reference images. */
export const PREVIZ_FRAME_LABEL_LOOSE = 'the previz of this frame (its blocking only)';

/**
 * The previz frame's phrase at a prompt version, for a previz rendered in clay or in colour; `loose`, the poster as a
 * loose guide at any version.
 */
export function previzFramePhrase(version: number, colour = false, loose = false): string {
  if (loose) return PREVIZ_FRAME_PHRASE_LOOSE;
  return version >= 5 ? PREVIZ_FRAME_PHRASE_V5 : colour ? PREVIZ_FRAME_PHRASE_COLOUR : PREVIZ_FRAME_PHRASE;
}

/** The previz poster's label at a prompt version, for a previz rendered in clay or in colour, or as a loose guide. */
export function previzFrameLabel(version: number, colour = false, loose = false): string {
  if (loose) return PREVIZ_FRAME_LABEL_LOOSE;
  return version >= 5 ? PREVIZ_FRAME_LABEL_V5 : colour ? PREVIZ_FRAME_LABEL_COLOUR : PREVIZ_FRAME_LABEL;
}

/** Seeds of variation `k` are offset by a prime: variations differ and stay reproducible. */
export const VARIATION_SEED_STEP = 104_729;
