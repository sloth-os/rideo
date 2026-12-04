import { deskBrief, type ProjectDocs, ProjectSettingsSchema, type Scene } from '@rideo/shared';
import * as f from '@rideo/shared/testing';
import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPTS } from '../../src/ai/tasks';
import type { StagedBlocking } from '../../src/desk/api';
import { previzBlockInput } from '../../src/jobs/handlers/previz';

/** What the text model is given to block a scene (docs/design/previz.md#the-blocking). */
const scene: Scene = {
  id: 'scn_0000000000000001',
  index: 0,
  beatId: null,
  heading: 'EXT. STREAM FOOTBRIDGE - LATE MORNING',
  location: 'Stream footbridge',
  timeOfDay: 'late morning',
  summary: 'Sammy and Rosie cross the footbridge.',
  action: '',
  dialogue: [],
  characterIds: [],
  locationId: null,
  elementIds: [],
  estDurationSec: 10,
  continuity: 'Late morning sun.',
};

function setup() {
  const sammy = f.character({ name: 'Sammy' });
  const rosie = f.character({ name: 'Rosie' });
  const s1 = f.shot({
    index: 0,
    durationSec: 4,
    description: 'Sammy and Rosie reach the footbridge.',
    action: 'They walk up to the bridge.',
    characterIds: [sammy.id, rosie.id],
    layout: [
      { characterId: sammy.id, side: 'left', facing: 'right' },
      { characterId: rosie.id, side: 'right', facing: 'left' },
    ],
  });
  const clip = f.clip({ index: 0, sceneId: scene.id, shots: [s1] });
  const docs: ProjectDocs = f.docs({
    project: f.project({ settings: ProjectSettingsSchema.parse({ previz: { enabled: true } }) }),
    screenplay: f.screenplay({ scenes: [scene] }),
    characters: f.byId([sammy, rosie]),
    clips: f.byId([clip]),
  });
  const staged: StagedBlocking = {
    set: { width: 14, depth: 10, ground: 'grass', interior: false, landmarks: [] },
    actors: [
      { characterId: sammy.id, color: '#ff8a3d', heightM: 1.1, x: -1.2, z: 0, facingDeg: 90, pose: 'stand' },
      { characterId: rosie.id, color: '#3d8bff', heightM: 1.0, x: 1.2, z: 0, facingDeg: -90, pose: 'stand' },
    ],
    props: [
      {
        label: 'Wooden Footbridge',
        elementId: null,
        x: 0.5,
        z: -2.25,
        size: 6.123,
        heldBy: null,
        model: 'footbridge',
      },
      {
        label: 'Wooden Trail Sign',
        elementId: null,
        x: -2,
        z: -1,
        size: 0.96,
        heldBy: null,
        model: 'trail_sign',
        rotationDeg: 200,
      },
    ],
  };
  return { docs, clip, sammy, rosie, s1, staged, brief: deskBrief(docs, clip.id)! };
}

describe('the blocking input', () => {
  it('gives the set with each prop’s size, the cast on their opening marks and the shots by label', () => {
    const { docs, clip, staged, brief } = setup();
    const input = previzBlockInput(docs, clip, brief, staged, new Map(), []);
    expect(input.scene).toMatchObject({ number: 1, heading: scene.heading, timeOfDay: 'late morning' });
    // a prop's footprint, so the model keeps everyone off it (docs/design/previz.md#the-blocking)
    expect(input.set.props).toEqual([
      {
        label: 'Wooden Footbridge',
        x: 0.5,
        z: -2.25,
        size: 6.12,
        heldBy: null,
        model: 'footbridge',
        rotationDeg: 0,
      },
      // a trail sign: the heading its plank points along (90 + its turn, in (−180, 180])
      {
        label: 'Wooden Trail Sign',
        x: -2,
        z: -1,
        size: 0.96,
        heldBy: null,
        model: 'trail_sign',
        rotationDeg: 200,
        points: -70,
      },
    ]);
    expect(input.cast.map((c) => [c.name, c.kind, c.opening.x])).toEqual([
      ['Sammy', 'person', -1.2],
      ['Rosie', 'person', 1.2],
    ]);
    expect(input.shots[0]).toMatchObject({
      label: 'S1',
      characters: ['Sammy', 'Rosie'],
      layout: [
        { name: 'Sammy', side: 'left', facing: 'right' },
        { name: 'Rosie', side: 'right', facing: 'left' },
      ],
    });
    expect(input.previous).toBeNull();
  });

  it('gives the marks to change: the pass’s own, or the clip’s previz when notes ask for a change', () => {
    const { docs, clip, staged, brief, sammy, s1 } = setup();
    const marks = [
      {
        shotId: s1.id,
        marks: [{ castId: sammy.id, x: -1, z: 0.5, facingDeg: 90, pose: 'walk', toX: 0, toZ: 0.5 }],
      },
    ];
    const pass = previzBlockInput(docs, clip, brief, staged, new Map(), ['S1: crossed the line'], {
      shots: marks,
      pieces: [],
    });
    expect(pass.previous).toEqual({
      pieces: [],
      shots: [
        {
          shot: 'S1',
          marks: [{ name: 'Sammy', x: -1, z: 0.5, facingDeg: 90, pose: 'walk', toX: 0, toZ: 0.5, beats: [] }],
        },
      ],
    });
    // the 3D-Editor's built-in models a set piece may be
    expect(pass.models).toContain('pine_tree');
    expect(pass.notes).toEqual(['S1: crossed the line']);
    const withPreviz = {
      ...clip,
      previz: {
        status: 'ready' as const,
        jobId: null,
        deskProject: 'rideo-p-c',
        source: 'brief' as const,
        look: 'clay' as const,
        subject: 'x',
        stateHash: null,
        blocking: { model: 'm', shots: marks, pieces: [] },
        cast: [],
        shots: [],
        issues: [],
        warnings: [],
        notes: [],
        stagedAt: null,
        error: null,
      },
    };
    expect(previzBlockInput(docs, withPreviz, brief, staged, new Map(), []).previous).toBeNull();
    expect(
      previzBlockInput(docs, withPreviz, brief, staged, new Map(), ['Keep them apart.']).previous,
    ).toEqual(pass.previous);
  });

  it('marks the shots a shot-scoped restaging keeps as locked (docs/design/previz.md#shot-scoped-re-blocking)', () => {
    const { docs, clip, staged, brief, s1 } = setup();
    const locked = previzBlockInput(docs, clip, brief, staged, new Map(), ['S2: x'], null, new Set([s1.id]));
    expect(locked.shots[0]).toMatchObject({ label: 'S1', locked: true });
    const open = previzBlockInput(docs, clip, brief, staged, new Map(), ['S1: x'], null, new Set());
    expect(open.shots[0]).not.toHaveProperty('locked');
  });
});

describe('the blocking prompt', () => {
  it('has one helped up rise where they are, holding on, when the shot says they get up (docs/design/previz.md)', () => {
    const prompt = SYSTEM_PROMPTS['previz.block'];
    // round 21: told they stand up by the next shot, the model kept Sammy seated through the shot that says he rises
    expect(prompt).toContain('rises there: a "stand" beat after their "reach"');
    expect(prompt).toContain('never a walk');
    expect(prompt).not.toContain('they are up by the next shot');
  });
});
