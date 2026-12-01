import { describe, expect, it } from 'vitest';
import {
  boardPromptHash,
  CAMERA_MOVES,
  CameraMoveIdSchema,
  compileKeyframeRequest,
  compileShotPrompt,
  compileVideoRequest,
  isPrevizShot,
  lensFragment,
  MotionReferenceSchema,
  needsOwnRequest,
  PREVIZ_COLOUR_VIDEO_PHRASE,
  PREVIZ_FRAME_LABEL,
  PREVIZ_FRAME_LABEL_COLOUR,
  PREVIZ_FRAME_LABEL_V5,
  PREVIZ_FRAME_PHRASE,
  PREVIZ_FRAME_PHRASE_COLOUR,
  PREVIZ_FRAME_PHRASE_V5,
  ProjectSettingsSchema,
  previzFrameLabel,
  ShotSchema,
  shotContextOf,
  shotSeed,
  VARIATION_SEED_STEP,
} from '../src';
import * as f from '../src/testing/fixtures';

const settings = ProjectSettingsSchema.parse({});
const ctx = (shot = f.shot()) => ({ shot, characters: [], screenplay: null, settings });

describe('camera controls (docs/design/directing.md)', () => {
  it('writes the lens and aperture', () => {
    expect(lensFragment({})).toBe('');
    expect(lensFragment({ lensMm: 85, aperture: 1.8 })).toBe('85mm lens, f/1.8 shallow depth of field');
    expect(lensFragment({ lensMm: 24, aperture: 11 })).toBe('24mm lens, f/11 deep focus');
    expect(lensFragment({ aperture: 4 })).toBe('f/4');
  });

  it('replaces the movement with the move phrase in videos, keeps the lens in keyframes', () => {
    const shot = f.shot({
      camera: { framing: 'close_up', movement: 'pan', move: 'push_in', lensMm: 85, aperture: 2 },
    });
    expect(compileShotPrompt(ctx(shot), 'video')).toContain(
      'Camera: close-up, slow push-in toward the subject; 85mm lens, f/2 shallow depth of field.',
    );
    expect(compileShotPrompt(ctx(shot), 'keyframe')).toContain(
      'Camera: close-up; 85mm lens, f/2 shallow depth of field.',
    );
    // without directing controls the prompt is unchanged
    expect(
      compileShotPrompt(ctx(f.shot({ camera: { framing: 'medium', movement: 'tracking' } })), 'video'),
    ).toContain('Camera: medium shot, tracking shot.');
    const locked = compileVideoRequest(
      ctx(f.shot({ camera: { framing: 'wide', movement: 'pan', move: 'locked_off' } })),
      {
        referenceUris: [],
        attempt: 0,
      },
    );
    expect(locked.parameters?.camera_motion).toBe('fixed');
    expect(CameraMoveIdSchema.safeParse('moonwalk').success).toBe(false);
    expect(new Set(CAMERA_MOVES.map((m) => m.id)).size).toBe(CAMERA_MOVES.length);
  });

  it('acts a performance: the first frame and the performance, for its length, on the performance model', () => {
    // docs/design/performance.md#a-performance-on-a-shot
    const shot = f.shot({
      durationSec: 6,
      motionReference: { resourceId: 'res_0000000000aaaaaa', mode: 'performance' },
    });
    const req = compileVideoRequest(ctx(shot), {
      referenceUris: [],
      attempt: 0,
      model: 'act-model',
      limits: {
        modality: 'video',
        supports_performance: true,
        min_duration_seconds: 1,
        max_duration_seconds: 10,
      },
      firstFrameUri: 'data:keyframe',
      referenceVideoUri: 'data:performance',
      includeAudio: false,
      durationSec: 3.5,
    });
    expect(req.model).toBe('act-model');
    expect(req.input.slice(1)).toEqual([
      { type: 'image', uri: 'data:keyframe', role: 'first_frame' },
      { type: 'video', uri: 'data:performance', role: 'reference_video' },
    ]);
    expect((req.input[0] as { text: string }).text).toContain(
      'Animate the characters of the first frame with the performance of the reference video',
    );
    expect(req.parameters).toMatchObject({ duration_seconds: 3.5, include_audio: false });
    // a performance renders alone, never in a multi-shot group
    expect(needsOwnRequest(shot)).toBe(true);
    expect(ShotSchema.parse({ ...shot }).motionReference?.mode).toBe('performance');
  });

  it('adds the last frame and the reference video only when the model takes them', () => {
    const shot = f.shot({ motionReference: { resourceId: 'res_0000000000aaaaaa', mode: 'camera' } });
    const full = compileVideoRequest(ctx(shot), {
      referenceUris: [],
      attempt: 0,
      firstFrameUri: 'data:first',
      lastFrameUri: 'data:last',
      referenceVideoUri: 'data:video',
    });
    expect(full.input.slice(1)).toEqual([
      { type: 'image', uri: 'data:first', role: 'first_frame' },
      { type: 'image', uri: 'data:last', role: 'last_frame' },
      { type: 'video', uri: 'data:video', role: 'reference_video' },
    ]);
    expect((full.input[0] as { text: string }).text).toContain(
      'Reproduce the camera movement of the reference video.',
    );
    const lite = compileVideoRequest(ctx(shot), {
      referenceUris: [],
      attempt: 0,
      lastFrameUri: 'data:last',
      referenceVideoUri: 'data:video',
      limits: { supports_last_frame: false, supports_reference_video: false },
    });
    expect(lite.input).toHaveLength(1);
    expect((lite.input[0] as { text: string }).text).not.toContain('reference video');
  });
});

describe('previz (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot)', () => {
  const v3 = ProjectSettingsSchema.parse({ generation: { promptVersion: 3 } });
  const sammy = f.character({ id: 'chr_00000000000000s1', name: 'Sammy' });
  const rosie = f.character({ id: 'chr_00000000000000r1', name: 'Rosie' });
  const previz = f.shot({
    characterIds: [sammy.id, rosie.id],
    motionReference: { resourceId: 'res_0000000000aaaaaa', mode: 'previz' },
    layout: [
      { characterId: sammy.id, side: 'left', facing: 'camera' },
      { characterId: rosie.id, side: 'right', facing: 'left' },
    ],
  });
  const vctx = (shot = previz) => ({
    shot,
    characters: [sammy, rosie],
    screenplay: null,
    settings: v3,
    referenceLabels: ['Sammy (front view)', 'Rosie (front view)', 'the forest trail (establishing view)'],
  });
  // Wan 3.0's limits: a frame or references, at most 10 images
  const wan = {
    modality: 'video' as const,
    supports_first_frame: true,
    supports_last_frame: true,
    supports_reference_image: true,
    supports_reference_video: true,
    exclusive_frames_and_references: true,
    max_input_images: 2,
  };

  it('re-renders the clip from references alone, never from a frame', () => {
    const req = compileVideoRequest(vctx(), {
      referenceUris: ['data:sammy', 'data:rosie', 'data:trail'],
      attempt: 0,
      limits: wan,
      firstFrameUri: 'data:board',
      lastFrameUri: 'data:end',
      referenceVideoUri: 'data:previz',
    });
    expect(req.input.slice(1)).toEqual([
      { type: 'image', uri: 'data:sammy', role: 'reference_image' },
      { type: 'image', uri: 'data:rosie', role: 'reference_image' },
      { type: 'video', uri: 'data:previz', role: 'reference_video' },
    ]);
    const text = (req.input[0] as { text: string }).text;
    expect(text).toContain('Video 1 is a white clay previz render of this shot');
    expect(text).toContain('Change nothing except materials and colors');
    expect(text).toContain(
      'Reference images, for the looks only: Image 1 is Sammy (front view); Image 2 is Rosie (front view); Image 3 is the forest trail (establishing view).',
    );
    expect(text).toContain('In Video 1, Sammy is the figure on the left, Rosie is the figure on the right.');
    expect(text).toContain('keep identities exactly as in their reference images');
    expect(text).not.toContain('first frame');
    expect(text).toContain('positions changed from Video 1');
    expect(needsOwnRequest(previz)).toBe(true);
    expect(isPrevizShot(previz)).toBe(true);
  });

  it('keeps a model that takes no reference video on its frames, without the previz line', () => {
    const req = compileVideoRequest(vctx(), {
      referenceUris: ['data:sammy'],
      attempt: 0,
      limits: { ...wan, supports_reference_video: false },
      firstFrameUri: 'data:board',
      referenceVideoUri: 'data:previz',
    });
    expect(req.input.slice(1)).toEqual([{ type: 'image', uri: 'data:board', role: 'first_frame' }]);
    expect((req.input[0] as { text: string }).text).not.toContain('Video 1');
  });

  it('names each figure of a colour previz as a stand-in, in the take and the frame (docs/design/previz.md#the-render)', () => {
    const colours = [
      { name: 'Sammy', colour: 'orange' },
      { name: 'Rosie', colour: 'blue' },
    ];
    const req = compileVideoRequest(
      { ...vctx(), previzColours: colours },
      {
        referenceUris: ['data:sammy', 'data:rosie'],
        attempt: 0,
        limits: wan,
        referenceVideoUri: 'data:previz',
      },
    );
    const text = (req.input[0] as { text: string }).text;
    expect(text).toContain(PREVIZ_COLOUR_VIDEO_PHRASE);
    expect(text).not.toContain('white clay');
    expect(text).toContain(
      'In Video 1, Sammy is the orange figure on the left, Rosie is the blue figure on the right.',
    );
    expect(text).toContain(
      "Video 1's figure colours only tell the figures apart: draw each character as their reference images show them, never in their figure's colour.",
    );
    expect(text).toContain('mannequins, a character in one flat colour');
    // without a planned layout: who each colour is, on its own
    const unplaced = compileVideoRequest(
      { ...vctx({ ...previz, layout: [] }), previzColours: colours },
      { referenceUris: ['data:sammy'], attempt: 0, limits: wan, referenceVideoUri: 'data:previz' },
    );
    expect((unplaced.input[0] as { text: string }).text).toContain(
      'In Video 1, Sammy is the orange figure, Rosie is the blue figure.',
    );
    // a frame drawn on it: version 4's colour phrase and label, version 5's phrase, each with who is which colour
    const v4 = compileShotPrompt({ ...vctx(), previzFrame: true, previzColours: colours }, 'keyframe');
    expect(v4).toContain(PREVIZ_FRAME_PHRASE_COLOUR);
    expect(v4).not.toContain(PREVIZ_FRAME_PHRASE);
    expect(v4).toContain('In the previz, Sammy is the orange figure, Rosie is the blue figure.');
    expect(v4).toContain("The previz's figure colours only tell the figures apart");
    const v5 = compileShotPrompt(
      {
        ...vctx(),
        settings: ProjectSettingsSchema.parse({ generation: { promptVersion: 5 } }),
        previzFrame: true,
        previzColours: colours,
      },
      'keyframe',
    );
    expect(v5).toContain(
      `${PREVIZ_FRAME_PHRASE_V5} In the previz, Sammy is the orange figure, Rosie is the blue figure.`,
    );
    expect([previzFrameLabel(4), previzFrameLabel(4, true), previzFrameLabel(5, true)]).toEqual([
      PREVIZ_FRAME_LABEL,
      PREVIZ_FRAME_LABEL_COLOUR,
      PREVIZ_FRAME_LABEL_V5,
    ]);
    // a clay previz: the prompts as before
    const clay = compileShotPrompt({ ...vctx(), previzFrame: true }, 'keyframe');
    expect(clay).toContain(PREVIZ_FRAME_PHRASE);
    expect(clay).not.toContain('figure colours');
  });

  it("gives a shot its clip's colour previz figures, none for a clay one", () => {
    const shot = f.shot({ characterIds: [sammy.id, rosie.id] });
    const previzOf = (look: 'colour' | 'clay', status: 'ready' | 'staging' = 'ready') =>
      f.clip({
        shots: [shot],
        previz: {
          status,
          jobId: null,
          deskProject: 'p',
          source: 'brief',
          look,
          subject: 's',
          stateHash: null,
          blocking: null,
          cast: [
            { castId: rosie.id, color: '#3d8bff', kind: 'person' },
            { castId: sammy.id, color: '#ff8a3d', kind: 'person' },
          ],
          shots: [],
          issues: [],
          warnings: [],
          notes: [],
          stagedAt: null,
          error: null,
        },
      });
    const docs = (clip: ReturnType<typeof f.clip>) =>
      f.docs({ characters: f.byId([sammy, rosie]), clips: f.byId([clip]) });
    const colour = previzOf('colour');
    expect(shotContextOf(shot, docs(colour), colour).previzColours).toEqual([
      { name: 'Sammy', colour: 'orange' },
      { name: 'Rosie', colour: 'blue' },
    ]);
    for (const clip of [previzOf('clay'), previzOf('colour', 'staging')])
      expect(shotContextOf(shot, docs(clip), clip)).not.toHaveProperty('previzColours');
  });

  it('draws the storyboard frame from the previz, and outdates it when the previz changes', () => {
    const frame = compileShotPrompt(
      { ...vctx(), previzFrame: true, referenceLabels: [PREVIZ_FRAME_LABEL, 'Sammy (front view)'] },
      'keyframe',
    );
    expect(frame).toContain(PREVIZ_FRAME_PHRASE);
    expect(frame).toContain(`1 ${PREVIZ_FRAME_LABEL}; 2 Sammy (front view)`);
    const plain = f.shot({ characterIds: previz.characterIds, layout: previz.layout });
    const hash = (shot: typeof previz) => boardPromptHash({ ...vctx(shot), referenceLabels: [] });
    expect(hash(previz)).not.toBe(hash(plain));
    expect(
      hash({ ...previz, motionReference: { resourceId: 'res_0000000000bbbbbb', mode: 'previz' } }),
    ).not.toBe(hash(previz));
    // any other reference leaves the frame current, as before
    expect(hash({ ...plain, motionReference: { resourceId: 'res_0000000000bbbbbb', mode: 'camera' } })).toBe(
      hash(plain),
    );
    expect(MotionReferenceSchema.parse({ resourceId: 'res_0000000000aaaaaa', mode: 'previz' }).mode).toBe(
      'previz',
    );
  });
});

describe('seeds and variations', () => {
  it('uses the fixed seed, offset by attempts and variations', () => {
    const shot = f.shot();
    const derived = shotSeed(shot, []);
    expect(shotSeed({ ...shot, seed: 4242 }, [])).toBe(4242);
    expect(shotSeed({ ...shot, seed: 4242 }, [], 1)).toBe(4242 + 7919);
    expect(shotSeed(shot, [], 0, 2)).toBe((derived + 2 * VARIATION_SEED_STEP) % 2147483647);
    const kf = compileKeyframeRequest(ctx({ ...shot, seed: 7 }), {
      referenceUris: [],
      attempt: 0,
      variation: 1,
    });
    expect(kf.parameters?.seed).toBe(7 + VARIATION_SEED_STEP);
  });
});

describe('shot documents', () => {
  it('read shots saved before the directing controls', () => {
    const { startFrame: _s, endFrame: _e, motionReference: _m, seed: _seed, ...legacy } = f.shot();
    const shot = ShotSchema.parse(legacy);
    expect(shot).toMatchObject({
      startFrame: { mode: 'auto', resourceId: null },
      endFrame: { mode: 'none', description: '', resourceId: null },
      motionReference: null,
      seed: null,
    });
  });

  it('marks storyboard frames outdated when the lens changes (the keyframe prompt)', () => {
    const docs = f.docs();
    const shot = f.shot();
    const before = boardPromptHash(shotContextOf(shot, docs));
    expect(
      boardPromptHash(shotContextOf({ ...shot, camera: { ...shot.camera, lensMm: 35 } }, docs)),
    ).not.toBe(before);
    // the move only affects the video
    expect(
      boardPromptHash(shotContextOf({ ...shot, camera: { ...shot.camera, move: 'whip_pan' } }, docs)),
    ).toBe(before);
  });
});
