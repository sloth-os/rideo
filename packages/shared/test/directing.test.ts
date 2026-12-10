import { describe, expect, it } from 'vitest';
import {
  boardPromptHash,
  CAMERA_MOVES,
  CameraMoveIdSchema,
  compileKeyframeRequest,
  compileShotPrompt,
  compileVideoRequest,
  deskFactLines,
  deskFactsOf,
  deskLightSentence,
  deskMovesOf,
  drawsOnPreviz,
  isPrevizShot,
  lensFragment,
  MotionReferenceSchema,
  needsOwnRequest,
  PREVIZ_COLOUR_VIDEO_PHRASE,
  PREVIZ_FRAME_LABEL,
  PREVIZ_FRAME_LABEL_COLOUR,
  PREVIZ_FRAME_LABEL_LOOSE,
  PREVIZ_FRAME_LABEL_V5,
  PREVIZ_FRAME_PHRASE,
  PREVIZ_FRAME_PHRASE_COLOUR,
  PREVIZ_FRAME_PHRASE_LOOSE,
  PREVIZ_FRAME_PHRASE_V5,
  PREVIZ_MOTION_VIDEO_PHRASE,
  ProjectSettingsSchema,
  previzFrameLabel,
  rendersPreviz,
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

describe('what the previz carries (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes)', () => {
  const sammy = f.character({ id: 'chr_00000000000000s1', name: 'Sammy' });
  const rosie = f.character({ id: 'chr_00000000000000r1', name: 'Rosie' });
  const ref = { resourceId: 'res_0000000000aaaaaa', mode: 'previz' as const };
  const previz = f.shot({ characterIds: [sammy.id, rosie.id], motionReference: ref });
  const with_ = (previzSettings: Record<string, unknown> = {}) =>
    ProjectSettingsSchema.parse({ generation: { promptVersion: 5 }, previz: previzSettings });
  const vctx = (shot = previz, settings = with_()) => ({
    shot,
    characters: [sammy, rosie],
    screenplay: null,
    settings,
  });
  const wan = {
    modality: 'video' as const,
    supports_first_frame: true,
    supports_last_frame: true,
    supports_reference_image: true,
    supports_reference_video: true,
    exclusive_frames_and_references: true,
    max_input_images: 2,
  };
  const line =
    'Blocking: Sammy is left of frame in the foreground, facing right; Rosie is right of frame, facing the camera. Behind them: pine wall. Light: the sun comes from the right.';
  const moves = 'Sammy walks from left of frame to the centre.';
  const textOf = (req: { input: unknown[] }) => (req.input[0] as { text: string }).text;

  it("tells a frame the desk's blocking and light, a take from a frame its light and moves, a re-render all of them", () => {
    expect(deskLightSentence(line)).toBe('Light: the sun comes from the right.');
    expect(deskLightSentence('Blocking: Sammy is left of frame.')).toBeNull();
    expect(deskFactLines({ deskFacts: null }, 'keyframe', false)).toEqual([]);
    expect(deskFactLines({ deskFacts: { line, moves: null } }, 'video', false)).toEqual([
      'Light: the sun comes from the right.',
    ]);
    const plain = f.shot({ characterIds: [sammy.id, rosie.id] });
    const frame = compileShotPrompt({ ...vctx(plain), deskFacts: { line, moves } }, 'keyframe');
    expect(frame).toContain(line);
    expect(frame).not.toContain(moves);
    const take = textOf(
      compileVideoRequest(
        { ...vctx(plain), deskFacts: { line, moves } },
        { referenceUris: [], attempt: 0, limits: wan, firstFrameUri: 'data:board' },
      ),
    );
    expect(take).toContain(`Light: the sun comes from the right. ${moves}`);
    expect(take).not.toContain('Blocking:');
    const rerendered = textOf(
      compileVideoRequest(
        { ...vctx(), deskFacts: { line, moves } },
        { referenceUris: ['data:sammy'], attempt: 0, limits: wan, referenceVideoUri: 'data:previz' },
      ),
    );
    expect(rerendered).toContain(`${line} ${moves}`);
    // without facts the prompts are as before
    expect(compileShotPrompt(vctx(plain), 'keyframe')).not.toContain('Blocking:');
  });

  it('draws a loose frame on the poster, or none, and outdates frames drawn under another guide', () => {
    const loose = compileShotPrompt(
      { ...vctx(previz, with_({ frameGuide: 'loose' })), previzFrame: true },
      'keyframe',
    );
    expect(loose).toContain(PREVIZ_FRAME_PHRASE_LOOSE);
    expect(loose).not.toContain(PREVIZ_FRAME_PHRASE_V5);
    expect(previzFrameLabel(5, true, true)).toBe(PREVIZ_FRAME_LABEL_LOOSE);
    expect(previzFrameLabel(5, true)).toBe(PREVIZ_FRAME_LABEL_V5);
    expect(drawsOnPreviz(previz, with_())).toBe(true);
    expect(drawsOnPreviz(previz, with_({ frameGuide: 'loose' }))).toBe(true);
    expect(drawsOnPreviz(previz, with_({ frameGuide: 'off' }))).toBe(false);
    expect(drawsOnPreviz(f.shot(), with_())).toBe(false);
    const hash = (shot: typeof previz, settings = with_()) =>
      boardPromptHash({ ...vctx(shot, settings), referenceLabels: [] });
    const plain = { ...previz, motionReference: null };
    // exact keeps the frames drawn before current; loose and off do not; off is drawn as a shot without a previz
    expect(hash(previz, with_({ frameGuide: 'loose' }))).not.toBe(hash(previz));
    expect(hash(previz, with_({ frameGuide: 'off' }))).toBe(hash(plain));
    expect(hash(previz)).not.toBe(hash(plain));
  });

  it("keeps only a clip's camera, paths and timing when a re-render follows it for its motion", () => {
    const colours = [
      { name: 'Sammy', colour: 'orange' },
      { name: 'Rosie', colour: 'blue' },
    ];
    const text = textOf(
      compileVideoRequest(
        { ...vctx(previz, with_({ videoGuide: 'motion' })), previzColours: colours },
        { referenceUris: ['data:sammy'], attempt: 0, limits: wan, referenceVideoUri: 'data:previz' },
      ),
    );
    expect(text).toContain(PREVIZ_MOTION_VIDEO_PHRASE);
    expect(text).not.toContain(PREVIZ_COLOUR_VIDEO_PHRASE);
    expect(text).not.toContain('Change nothing except materials and colors');
    // who each figure is still holds
    expect(text).toContain("Video 1's figure colours only tell the figures apart");
  });

  it('re-renders a previz shot, animates its frame, or routes it: wordless moves re-render, the rest animate', () => {
    const wide = f.shot({
      motionReference: ref,
      camera: { framing: 'wide', movement: 'static' },
      dialogue: [],
    });
    const speaks = { ...wide, dialogue: [{ characterId: sammy.id, line: 'Look, the trail!' }] };
    const close = { ...wide, camera: { ...wide.camera, framing: 'close_up' as const } };
    const ots = { ...wide, camera: { ...wide.camera, framing: 'over_shoulder' as const } };
    for (const [takes, expected] of [
      ['previz', true],
      ['frame', false],
      ['route', true],
    ] as const)
      expect(rendersPreviz(wide, with_({ takes }), moves)).toBe(expected);
    const route = with_({ takes: 'route' });
    expect(rendersPreviz(wide, route, null)).toBe(false);
    expect(rendersPreviz(wide, route, '  ')).toBe(false);
    expect(rendersPreviz(speaks, route, moves)).toBe(false);
    expect(rendersPreviz(close, route, moves)).toBe(false);
    expect(rendersPreviz(ots, route, moves)).toBe(false);
    expect(rendersPreviz({ ...wide, motionReference: null }, with_(), moves)).toBe(false);
  });

  it("gives a shot its staged facts only with the setting on and its clip's previz ready", () => {
    const shot = f.shot({ characterIds: [sammy.id, rosie.id] });
    const clipOf = (status: 'ready' | 'staging', staged = [shot.id]) =>
      f.clip({
        shots: [shot],
        previz: {
          status,
          jobId: null,
          deskProject: 'p',
          source: 'brief',
          look: 'colour',
          subject: 's',
          stateHash: null,
          blocking: null,
          cast: [],
          shots: staged.map((shotId) => ({ shotId, line, moves, planAgrees: true })),
          issues: [],
          warnings: [],
          notes: [],
          stagedAt: null,
          error: null,
        },
      });
    const docs = (clip: ReturnType<typeof f.clip>, previzSettings: Record<string, unknown>) =>
      f.docs({
        characters: f.byId([sammy, rosie]),
        clips: f.byId([clip]),
        project: f.project({ settings: with_(previzSettings) }),
      });
    const ready = clipOf('ready');
    expect(shotContextOf(shot, docs(ready, { facts: true }), ready).deskFacts).toEqual({ line, moves });
    expect(shotContextOf(shot, docs(ready, {}), ready)).not.toHaveProperty('deskFacts');
    expect(deskFactsOf(shot, clipOf('staging'), with_({ facts: true }))).toBeNull();
    expect(deskFactsOf(shot, clipOf('ready', []), with_({ facts: true }))).toBeNull();
    expect(deskMovesOf(shot, ready)).toBe(moves);
    expect(deskMovesOf(shot, clipOf('staging'))).toBeNull();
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
