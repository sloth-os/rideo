import { describe, expect, it } from 'vitest';
import {
  assembleStageReview,
  blockingFixes,
  blockingFromAnswer,
  blockingProblems,
  type Clip,
  checkRequirement,
  type DeskBrief,
  deskBrief,
  evaluateWorkflow,
  figureColourName,
  headingTo,
  movedBlocking,
  onLine,
  PREVIZ_BLOCKING_CHECKS,
  PREVIZ_CONTACT,
  PREVIZ_SET_CHANGED_NOTE,
  type ProjectDocs,
  ProjectSettingsPatchSchema,
  ProjectSettingsSchema,
  pastEnd,
  previzBlockNotes,
  previzEnabled,
  previzFramePhrase,
  previzKeptShots,
  previzNotedShots,
  previzProgress,
  previzReviewSubject,
  previzSetHash,
  previzShotPlan,
  previzState,
  previzSubject,
  type Resource,
  reviewEnabled,
  type Scene,
  STORY_WORKFLOW,
  type StageReviewOutput,
  stageSkipped,
  stagingWarnings,
  TRIP_HELD,
} from '../src';
import * as f from '../src/testing/fixtures';

/** The Director's desk stage (docs/design/previz.md). */

const scene = (index: number): Scene => ({
  id: `scn_00000000000000${index.toString().padStart(2, '0')}`,
  index,
  beatId: null,
  heading: `EXT. TRAIL ${index + 1} - DAY`,
  location: 'Trail',
  timeOfDay: 'morning',
  summary: '',
  action: '',
  dialogue: [],
  characterIds: [],
  locationId: null,
  elementIds: [],
  estDurationSec: 10,
  continuity: '',
});

const settings = (patch: Record<string, unknown> = {}) =>
  ProjectSettingsSchema.parse({
    targetDurationSec: 60,
    pilotDurationSec: 10,
    previz: { enabled: true },
    ...patch,
  });

/** Two storyboarded scenes; the first planned with two shots, each following a ready previz clip. */
function setup(opts: { previz?: boolean } = {}) {
  const rosie = f.character({ name: 'Rosie' });
  const sammy = f.character({ name: 'Sammy' });
  const clipVideo = (n: number): Resource => ({
    id: `res_previz0000000${n}`,
    kind: 'video',
    role: 'previz',
    name: `previz-${n}.mp4`,
    media: f.media(),
    createdAt: '2026-12-01T00:00:00.000Z',
    origin: 'generated',
    status: 'ready',
  });
  const r1 = clipVideo(1);
  const r2 = clipVideo(2);
  const s1 = f.shot({
    index: 0,
    durationSec: 4,
    description: 'Rosie and Sammy at the trailhead sign.',
    action: 'Rosie points up the trail.',
    characterIds: [rosie.id, sammy.id],
    layout: [
      { characterId: rosie.id, side: 'left', facing: 'right' },
      { characterId: sammy.id, side: 'right', facing: 'left' },
    ],
    motionReference: { resourceId: r1.id, mode: 'previz' },
  });
  const s2 = f.shot({
    index: 1,
    durationSec: 3,
    description: 'Sammy walks toward the bridge.',
    action: 'Sammy walks to the bridge.',
    characterIds: [sammy.id],
    continuity: 'continuous',
    layout: [{ characterId: sammy.id, side: 'centre', facing: 'away' }],
    motionReference: { resourceId: r2.id, mode: 'previz' },
  });
  const clip = f.clip({ index: 0, sceneId: scene(0).id, title: 'EXT. TRAIL 1 - DAY', shots: [s1, s2] });
  const docs: ProjectDocs = f.docs({
    project: f.project({
      settings: settings({ previz: { enabled: opts.previz ?? true }, storyboard: { scenes: 2 } }),
    }),
    screenplay: f.screenplay({ scenes: [scene(0), scene(1)] }),
    characters: f.byId([rosie, sammy]),
    clips: f.byId([clip]),
    resources: f.byId([r1, r2]),
  });
  const ready = (d: ProjectDocs, c: Clip = clip): ProjectDocs => {
    const state = f.media({ path: 'media/desk/trail-0123456789ab.bin', mime: 'application/octet-stream' });
    const staged: Clip = {
      ...c,
      deskState: {
        format: '3d-editor.desk-state',
        version: 1,
        media: state,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      previz: {
        status: 'ready',
        jobId: null,
        deskProject: `rideo-p-${c.id}`,
        source: 'brief',
        look: 'clay',
        subject: previzSubject(d, c.id)!,
        stateHash: state.hash,
        blocking: null,
        cast: [],
        shots: [],
        issues: [],
        warnings: [],
        notes: [],
        stagedAt: '2026-12-01T00:00:00.000Z',
        error: null,
      },
    };
    return { ...d, clips: { ...d.clips, [c.id]: staged } };
  };
  return { docs, clip, rosie, sammy, s1, s2, ready };
}

describe('the previz state of a scene', () => {
  it('is off with the previz off or outside a story project', () => {
    const { docs, clip } = setup({ previz: false });
    expect(previzEnabled(docs)).toBe(false);
    expect(previzState(docs, clip)).toBe('off');
    const edit = { ...docs, project: { ...docs.project, kind: 'edit' as const, settings: settings() } };
    expect(previzEnabled(edit)).toBe(false);
  });

  it('goes unplanned → missing → staging → ready, and failed', () => {
    const { docs, clip, ready } = setup();
    expect(previzState(docs, undefined)).toBe('unplanned');
    expect(previzState(docs, { ...clip, shots: [] })).toBe('unplanned');
    expect(previzState(docs, clip)).toBe('missing');
    const done = ready(docs);
    const staged = done.clips[clip.id]!;
    expect(previzState(done, staged)).toBe('ready');
    expect(previzState(done, { ...staged, previz: { ...staged.previz!, status: 'staging' } })).toBe(
      'staging',
    );
    expect(previzState(done, { ...staged, previz: { ...staged.previz!, status: 'failed' } })).toBe('failed');
  });

  it('is outdated when the plan changes, but not by the lens and move the staging writes back', () => {
    const { docs, clip, ready } = setup();
    const done = ready(docs);
    const staged = done.clips[clip.id]!;
    const withCamera: Clip = {
      ...staged,
      shots: staged.shots.map((s) => ({
        ...s,
        camera: { ...s.camera, lensMm: 50, move: 'push_in' as const },
      })),
    };
    const lensed = { ...done, clips: { [clip.id]: withCamera } };
    expect(previzState(lensed, withCamera)).toBe('ready');
    const reworded: Clip = {
      ...staged,
      shots: staged.shots.map((s, i) =>
        i === 0 ? { ...s, description: `${s.description} From the ridge.` } : s,
      ),
    };
    const changed = { ...done, clips: { [clip.id]: reworded } };
    expect(previzState(changed, reworded)).toBe('outdated');
  });

  it('shows a desk state a person stored since the previz as desk_changed', () => {
    const { docs, clip, ready } = setup();
    const done = ready(docs);
    const staged = done.clips[clip.id]!;
    const edited: Clip = {
      ...staged,
      deskState: { ...staged.deskState!, media: f.media({ mime: 'application/octet-stream' }) },
    };
    expect(previzState({ ...done, clips: { [clip.id]: edited } }, edited)).toBe('desk_changed');
  });
});

describe('the gate requirement previz.ready', () => {
  it('names the scenes to stage, then the shots off their previz, then holds', () => {
    const { docs, clip, ready, s2 } = setup();
    expect(checkRequirement('previz.ready', docs)).toMatchObject({ ok: false, message: '2 scenes to stage' });
    // the second scene planned and staged too
    const second = f.clip({
      index: 1,
      sceneId: scene(1).id,
      shots: [{ ...s2, id: 'shot_second00000001', motionReference: null }],
    });
    let d = ready(ready({ ...docs, clips: { ...docs.clips, [second.id]: second } }), second);
    const offShot = checkRequirement('previz.ready', d);
    expect(offShot.ok).toBe(false);
    expect(offShot.details).toEqual(['C2·S2 has no ready previz clip']);
    // following a motion reference instead of its previz
    const followed: Clip = {
      ...d.clips[second.id]!,
      shots: [
        {
          ...d.clips[second.id]!.shots[0]!,
          motionReference: { resourceId: s2.motionReference!.resourceId, mode: 'motion' },
        },
      ],
    };
    d = { ...d, clips: { ...d.clips, [second.id]: followed } };
    expect(checkRequirement('previz.ready', d).details).toEqual([
      'C2·S2 follows a motion reference, not its previz',
    ]);
    const fixed: Clip = {
      ...followed,
      shots: [
        {
          ...followed.shots[0]!,
          motionReference: { resourceId: s2.motionReference!.resourceId, mode: 'previz' },
        },
      ],
    };
    d = { ...d, clips: { ...d.clips, [second.id]: fixed } };
    expect(checkRequirement('previz.ready', d)).toMatchObject({
      ok: true,
      message: 'Every shot of 2 scenes follows its previz',
    });
    expect(previzProgress(d)).toMatchObject({ scenes: 2, planned: 2, ready: 2, pending: [] });
    expect(clip.id).toBeTruthy();
  });

  it('holds with the previz off', () => {
    const { docs } = setup({ previz: false });
    expect(checkRequirement('previz.ready', docs)).toEqual({
      id: 'previz.ready',
      ok: true,
      message: 'The previz is off',
    });
    expect(checkRequirement('previz.reviewPassed', docs).ok).toBe(true);
    expect(reviewEnabled(docs, 'previz')).toBe(false);
  });
});

describe('the workflow', () => {
  it('puts the Director’s desk between Resources and Storyboard, skipped while the previz is off', () => {
    const ids = STORY_WORKFLOW.stages.map((s) => s.id);
    expect(ids.slice(3, 6)).toEqual(['resources', 'desk', 'storyboard']);
    const desk = STORY_WORKFLOW.stages.find((s) => s.id === 'desk')!;
    expect(desk.gate).toMatchObject({
      id: 'previz_approved',
      requirements: ['previz.ready', 'previz.reviewPassed'],
    });
    expect(desk.autoOnEnter).toEqual(['previz.stage']);
    expect(stageSkipped(desk, setup({ previz: false }).docs)).toBe(true);
    expect(stageSkipped(desk, setup().docs)).toBe(false);
    const ev = evaluateWorkflow(setup({ previz: false }).docs);
    expect(ev.stages.find((s) => s.id === 'desk')!.skipped).toBe(true);
    expect(ev.stages.filter((s) => s.skipped).map((s) => s.id)).toEqual(['desk']);
  });
});

describe('the previz review', () => {
  it('has a subject of the previz and the plans, not of the frames', () => {
    const { docs, ready, clip } = setup();
    const done = ready(docs);
    const a = previzReviewSubject(done);
    const framed: Clip = {
      ...done.clips[clip.id]!,
      shots: done.clips[clip.id]!.shots.map((s) => ({ ...s, board: null })),
    };
    expect(previzReviewSubject({ ...done, clips: { [clip.id]: framed } })).toBe(a);
    const restaged: Clip = { ...framed, previz: { ...framed.previz!, stateHash: f.fakeHash('other') } };
    expect(previzReviewSubject({ ...done, clips: { [clip.id]: restaged } })).not.toBe(a);
  });

  it("points its fixes at the scene's clip and shots", () => {
    const { docs, clip, s1, s2 } = setup();
    const out: StageReviewOutput = {
      scores: {
        staging: 6,
        composition: 8,
        continuity: 8,
        coverage: 8,
        storytelling: 8,
        pacing: 8,
        feasibility: 8,
      },
      summary: '',
      strengths: [],
      issues: [],
      recommendations: [
        {
          scene: 1,
          shot: 1,
          dimension: 'staging',
          priority: 1,
          title: 'Sammy walks the wrong way',
          detail: '',
          action: { kind: 'restage_scene', instruction: 'Sammy walks away from the camera.' },
        },
        {
          scene: 1,
          shot: 0,
          dimension: 'composition',
          priority: 2,
          title: 'Wider',
          detail: '',
          action: { kind: 'revise_shot', framing: 'wide' },
        },
        {
          scene: 1,
          shot: 0,
          dimension: 'staging',
          priority: 2,
          title: 'Old kind',
          detail: '',
          action: { kind: 'redraw_board', description: 'Both at the sign.' },
        },
        {
          scene: 1,
          shot: 1,
          dimension: 'composition',
          priority: 2,
          title: 'A medium, not a wide',
          detail: '',
          action: { kind: 'revise_shot', description: 'Locked-off 35 mm medium of Sammy at the crown.' },
        },
        {
          scene: 1,
          shot: 1,
          dimension: 'staging',
          priority: 2,
          title: 'Turn Sammy left',
          detail: '',
          action: {
            kind: 'revise_shot',
            description: 'Sammy at frame right, three-quarters to frame left.',
            layout: [{ name: 'Sammy', side: 'right', facing: 'left' }],
          },
        },
        {
          scene: 1,
          dimension: 'coverage',
          priority: 2,
          title: 'Replan',
          detail: '',
          action: { kind: 'replan_scene', direction: 'Add a reverse shot.' },
        },
        {
          scene: 2,
          dimension: 'coverage',
          priority: 3,
          title: 'No such scene',
          detail: '',
          action: { kind: 'restage_scene', instruction: 'x' },
        },
      ],
    };
    const targets = {
      scenes: new Map([[1, scene(0).id]]),
      clips: new Map([
        [
          1,
          {
            clipId: clip.id,
            shots: [
              { shotId: s1.id, label: 'C1·S1' },
              { shotId: s2.id, label: 'C1·S2' },
            ],
          },
        ],
      ]),
    };
    const r = assembleStageReview('previz', out, targets, 8, 1, 8);
    expect(r.recommendations.map((x) => x.action)).toEqual([
      { kind: 'restage_scene', clipId: clip.id, instruction: 'C1·S2: Sammy walks away from the camera.' },
      { kind: 'revise_shot', clipId: clip.id, shotId: s1.id, framing: 'wide' },
      { kind: 'revise_shot', clipId: clip.id, shotId: s1.id, description: 'Both at the sign.' },
      // the framing its new description leads with
      {
        kind: 'revise_shot',
        clipId: clip.id,
        shotId: s2.id,
        description: 'Locked-off 35 mm medium of Sammy at the crown.',
        framing: 'medium',
      },
      // the layout the new words give, by name (docs/design/previz.md#the-review)
      {
        kind: 'revise_shot',
        clipId: clip.id,
        shotId: s2.id,
        description: 'Sammy at frame right, three-quarters to frame left.',
        layout: [{ name: 'Sammy', side: 'right', facing: 'left' }],
      },
      { kind: 'replan_scene', clipId: clip.id, direction: 'Add a reverse shot.' },
      { kind: 'note' },
    ]);
    expect(r.verdict).toMatchObject({ passed: false });
    expect(r.verdict!.blocking.join(' ')).toMatch(/staging 6\/10/);
    expect(docs.project.settings.review.previz).toBe(true);
  });
});

describe('the blocking from the text model', () => {
  const brief = (): { brief: DeskBrief; ids: { rosie: string; sammy: string; s1: string; s2: string } } => {
    const { docs, clip, rosie, sammy, s1, s2 } = setup();
    return {
      brief: deskBrief(docs, clip.id)!,
      ids: { rosie: rosie.id, sammy: sammy.id, s1: s1.id, s2: s2.id },
    };
  };
  const set = { width: 12, depth: 10 };

  it('maps shots by label and the cast by name, and opens everyone on their first mark', () => {
    const { brief: b, ids } = brief();
    const { blocking, marks, warnings } = blockingFromAnswer(
      {
        shots: [
          {
            shot: 'S1',
            marks: [
              { name: 'Rosie', x: -0.6, z: 0.4, facingDeg: 90, pose: 'point' },
              { name: 'sammy', x: 0.6, z: 0.4, facingDeg: -90, pose: 'stand' },
            ],
          },
          {
            shot: 'C1·S2',
            marks: [{ name: 'Sammy', x: 0.6, z: 0.4, facingDeg: 180, pose: 'walk', toX: 0.6, toZ: -2.5 }],
          },
        ],
      },
      b,
      set,
    );
    expect(warnings).toEqual([]);
    expect(blocking.actors).toEqual({
      [ids.rosie]: { x: -0.6, z: 0.4, facingDeg: 90, pose: 'point' },
      [ids.sammy]: { x: 0.6, z: 0.4, facingDeg: -90, pose: 'stand' },
    });
    expect(blocking.shots[ids.s2]).toEqual({
      [ids.sammy]: { x: 0.6, z: 0.4, facingDeg: 180, pose: 'walk', toX: 0.6, toZ: -2.5 },
    });
    expect(marks.map((m) => m.shotId)).toEqual([ids.s1, ids.s2]);
  });

  it('keeps marks inside the set, walks within the shot, a continuous shot where the one before ended', () => {
    const { brief: b, ids } = brief();
    const { blocking, warnings } = blockingFromAnswer(
      {
        shots: [
          {
            shot: 'S1',
            marks: [
              { name: 'Rosie', x: -40, z: 0, facingDeg: 90, pose: 'dance' },
              { name: 'Sammy', x: 0, z: 0, facingDeg: 0, pose: 'run', toX: 0, toZ: 4.5 },
            ],
          },
          // S2 is continuous: Sammy starts where S1 left him, his walk kept as given from there
          {
            shot: 'S2',
            marks: [
              { name: 'Sammy', x: 3, z: 3, facingDeg: 180, pose: 'walk', toX: 3, toZ: -1 },
              { name: 'Rosie', x: 0, z: 0, facingDeg: 0, pose: 'stand' },
            ],
          },
        ],
      },
      b,
      set,
    );
    expect(blocking.shots[ids.s1]![ids.rosie]).toMatchObject({ x: -5.7, pose: 'stand' });
    // a 4 s shot runs 14 m at most, so the run to the edge stays as given
    expect(blocking.shots[ids.s1]![ids.sammy]).toMatchObject({ toX: 0, toZ: 4.5 });
    // the 4 m walk is shortened to the 3 s shot's 3.9 m, then starts where S1 left him
    expect(blocking.shots[ids.s2]![ids.sammy]).toMatchObject({ x: 0, z: 4.5, toX: 0, toZ: 0.6 });
    expect(blocking.shots[ids.s2]![ids.rosie]).toBeUndefined();
    expect(warnings).toEqual(
      expect.arrayContaining([
        "S1: Rosie's mark was outside the set: moved inside",
        "S1: Rosie's pose 'dance' is not one the desk stages: stand",
        "S2: Sammy's walk was longer than the shot allows: shortened",
        'S2: a continuous shot: Sammy starts where the shot before left them',
        'S2: Rosie is not in the shot: their mark is left out',
      ]),
    );
  });

  it('shortens a walk the shot is too short for, and keeps an unmarked member where they were', () => {
    const { brief: b, ids } = brief();
    const { blocking, warnings } = blockingFromAnswer(
      {
        shots: [
          {
            shot: 'S1',
            marks: [
              { name: 'Rosie', x: -1, z: 0, facingDeg: 90, pose: 'walk', toX: -1, toZ: -20 },
              { name: 'Sammy', x: 1, z: 0, facingDeg: 0, pose: 'stand', toX: 1, toZ: -2 },
            ],
          },
        ],
      },
      b,
      set,
    );
    // inside the set (z ≥ −4.7), then 4 s at 1.3 m/s: 5.2 m at most
    expect(blocking.shots[ids.s1]![ids.rosie]!.toZ).toBe(-4.7);
    expect(blocking.shots[ids.s2]![ids.sammy]).toMatchObject({
      x: 1,
      z: -2,
      toX: null,
      toZ: null,
      pose: 'stand',
    });
    expect(warnings).toContain('S2: no mark for Sammy: kept where the shot before left them');
  });
});

describe('set pieces and beats from the text model', () => {
  const brief = () => {
    const { docs, clip, rosie, sammy, s1, s2 } = setup();
    return {
      brief: deskBrief(docs, clip.id)!,
      ids: { rosie: rosie.id, sammy: sammy.id, s1: s1.id, s2: s2.id },
    };
  };
  const set = { width: 12, depth: 10 };

  it('builds the pieces the story needs: known models, else boxes, inside the set', () => {
    const { brief: b } = brief();
    const { blocking, pieces, warnings } = blockingFromAnswer(
      {
        pieces: [
          { label: 'Pine tree', model: 'Pine Tree', x: 2, z: -3, width: 1.5, depth: 1.5, height: 9 },
          { label: 'tree root', model: 'gnarled_root', x: 0.5, z: -1, width: 1.2, depth: 0.3, height: 0.15 },
          { label: 'far rock', model: 'rock', x: 40, z: 0, width: 1, depth: 1, height: 0.8, rotationDeg: 30 },
          { label: '', x: 0, z: 0, width: 1, depth: 1, height: 1 },
        ],
        shots: [],
      },
      b,
      set,
    );
    expect(pieces).toEqual([
      {
        id: 'piece-1',
        label: 'Pine tree',
        model: 'pine_tree',
        x: 2,
        z: -3,
        width: 1.5,
        depth: 1.5,
        height: 9,
        rotationDeg: 0,
      },
      {
        id: 'piece-2',
        label: 'tree root',
        x: 0.5,
        z: -1,
        width: 1.2,
        depth: 0.3,
        height: 0.15,
        rotationDeg: 0,
      },
      {
        id: 'piece-3',
        label: 'far rock',
        model: 'rock',
        x: 5.7,
        z: 0,
        width: 1,
        depth: 1,
        height: 0.8,
        rotationDeg: 30,
      },
    ]);
    expect(blocking.pieces).toBe(pieces);
    expect(warnings).toEqual(
      expect.arrayContaining([
        "the set piece tree root's model 'gnarled_root' is not one the desk has: a box",
        'the set piece far rock was outside the set: moved inside',
      ]),
    );
  });

  it('keeps beats inside their shot, on known targets, with no turn while walking', () => {
    const { brief: b, ids } = brief();
    const { blocking, marks, warnings } = blockingFromAnswer(
      {
        pieces: [{ label: 'pine tree', model: 'pine_tree', x: 2, z: -3, width: 1.5, depth: 1.5, height: 9 }],
        shots: [
          {
            shot: 'S1',
            marks: [
              {
                name: 'Rosie',
                x: -0.6,
                z: 0.4,
                facingDeg: 90,
                pose: 'stand',
                beats: [
                  { atSec: 2.5, pose: 'raise paw', lookAt: 'Sammy' },
                  { atSec: 1, pose: 'look up', lookAt: 'pine tree' },
                  { atSec: 9, faceTo: 'Sammy' },
                  { atSec: 3, lookAt: 'the moon' },
                  { atSec: 3.5, lookAt: 'ahead' },
                ],
              },
              {
                name: 'Sammy',
                x: 0.6,
                z: 0.4,
                facingDeg: -90,
                pose: 'walk',
                toX: 2,
                toZ: 0.4,
                beats: [{ atSec: 2, faceTo: 'Rosie', pose: 'wave' }],
              },
            ],
          },
        ],
      },
      b,
      set,
    );
    expect(blocking.shots[ids.s1]![ids.rosie]!.beats).toEqual([
      { atSec: 1, pose: 'look_up', lookAt: 'piece-1' },
      { atSec: 2.5, lookAt: ids.sammy },
      { atSec: 3.5, lookAt: null },
      { atSec: 3.8, faceTo: ids.sammy },
    ]);
    // a walk faces its path: Sammy's turn is left out (he walks the whole shot), his wave kept
    expect(blocking.shots[ids.s1]![ids.sammy]!.beats).toEqual([{ atSec: 2, pose: 'wave' }]);
    expect(marks[0]!.marks.find((m) => m.castId === ids.rosie)!.beats).toHaveLength(4);
    expect(warnings).toEqual(
      expect.arrayContaining([
        "S1: Rosie's beat pose 'raise paw' is not one the desk stages",
        "S1: Rosie's beat at 9s was moved inside the shot",
        'S1: Rosie looks at someone or something not in the scene (the moon)',
        'S1: Sammy walks in the shot: the walk faces its path, a turn before it arrives is left out',
      ]),
    );
  });

  it('keeps the turns of one who walks at or after the walk arrives, a stumble arriving it', () => {
    // the hiking film's round 41, C3·S3: Rosie's pivot after her one step, left out with every walker's turn, "Rosie
    // never pivots to face frame left"
    const { brief: b, ids } = brief();
    const { blocking, warnings } = blockingFromAnswer(
      {
        shots: [
          {
            shot: 'S1',
            marks: [
              {
                name: 'Rosie',
                x: -0.6,
                z: 0.4,
                facingDeg: 90,
                pose: 'walk',
                toX: 0.4,
                toZ: 0.4,
                arriveSec: 1.2,
                beats: [
                  { atSec: 0.5, facingDeg: 30 },
                  { atSec: 1.4, faceTo: 'Sammy' },
                  { atSec: 2, facingDeg: -45, lookAt: 'Sammy' },
                ],
              },
              {
                name: 'Sammy',
                x: 0.6,
                z: 1.4,
                facingDeg: 90,
                pose: 'walk',
                toX: 2,
                toZ: 1.4,
                beats: [
                  { atSec: 1.2, pose: 'stumble' },
                  { atSec: 1.6, faceTo: 'Rosie', lookAt: 'Rosie' },
                ],
              },
            ],
          },
        ],
      },
      b,
      set,
    );
    // her turn as she walks is left out; the two after she arrives are hers
    expect(blocking.shots[ids.s1]![ids.rosie]!.beats).toEqual([
      { atSec: 1.4, faceTo: ids.sammy },
      { atSec: 2, facingDeg: -45, lookAt: ids.sammy },
    ]);
    expect(warnings).toContain(
      'S1: Rosie walks in the shot: the walk faces its path, a turn before it arrives is left out',
    );
    // his stumble ends his walk: the turn after it is his
    const sammy = blocking.shots[ids.s1]![ids.sammy]!;
    expect(sammy.arriveSec).toBe(1.2);
    expect(sammy.beats).toEqual(
      expect.arrayContaining([{ atSec: 1.6, faceTo: ids.rosie, lookAt: ids.rosie }]),
    );
    expect(warnings.filter((w) => w.startsWith('S1: Sammy walks'))).toEqual([]);
  });
  it('aims beats at the props the brief stages and the water of the set too, never at a place', () => {
    const { brief: b, ids } = brief();
    const withSign = {
      ...b,
      elements: [
        ...b.elements,
        {
          id: 'ele_000000000sign',
          name: 'Wooden Trail Sign',
          description: 'A plank on a post.',
          kind: 'prop' as const,
        },
        { id: 'ele_00000000mead', name: 'Meadow', description: 'Grass.', kind: 'location' as const },
      ],
    };
    const staged = {
      width: 12,
      depth: 10,
      landmarks: [
        { id: 'l1', label: 'stream' },
        { id: 'p:piece-1', label: 'old pine' },
      ],
    };
    const { blocking, warnings } = blockingFromAnswer(
      {
        shots: [
          {
            shot: 'S1',
            marks: [
              {
                name: 'Rosie',
                x: -0.6,
                z: 0.4,
                facingDeg: 90,
                pose: 'stand',
                beats: [
                  { atSec: 0.5, lookAt: 'Wooden trail sign' },
                  { atSec: 1, faceTo: 'Stream', lookAt: 'stream' },
                  { atSec: 1.5, lookAt: 'Meadow' },
                  { atSec: 2, lookAt: 'old pine' },
                ],
              },
            ],
          },
        ],
      },
      withSign,
      staged,
    );
    expect(blocking.shots[ids.s1]![ids.rosie]!.beats).toEqual([
      { atSec: 0.5, lookAt: 'ele_000000000sign' },
      { atSec: 1, faceTo: 'l1', lookAt: 'l1' },
    ]);
    // a place is the set itself; a piece of an earlier staging is this blocking's to build again
    expect(warnings).toEqual(
      expect.arrayContaining([
        'S1: Rosie looks at someone or something not in the scene (Meadow)',
        'S1: Rosie looks at someone or something not in the scene (old pine)',
      ]),
    );
  });
  it('turns a mark that faces someone or something exactly toward it, and leaves a walk its path', () => {
    expect([
      headingTo(0, 0, 1, 0),
      headingTo(0, 0, 0, 1),
      headingTo(0, 0, 0, -1),
      headingTo(0, 0, -1, 0),
    ]).toEqual([90, 0, 180, -90]);
    const { brief: b, ids } = brief();
    const { blocking, warnings } = blockingFromAnswer(
      {
        pieces: [{ label: 'pine tree', model: 'pine_tree', x: 2, z: -3, width: 1.5, depth: 1.5, height: 9 }],
        shots: [
          {
            shot: 'S1',
            marks: [
              { name: 'Rosie', x: -1, z: 0, facingDeg: 0, faceTo: 'Sammy', pose: 'talk' },
              { name: 'Sammy', x: 1, z: 1, facingDeg: 45, faceTo: 'Pine Tree', pose: 'stand' },
            ],
          },
          {
            shot: 'S2',
            marks: [
              { name: 'Sammy', x: 1, z: 1, facingDeg: 30, faceTo: 'the moon', pose: 'walk', toX: 2, toZ: 1 },
            ],
          },
        ],
      },
      b,
      set,
    );
    // Rosie toward Sammy at (1, 1); Sammy toward the pine at (2, −3)
    expect(blocking.shots[ids.s1]![ids.rosie]!.facingDeg).toBe(headingTo(-1, 0, 1, 1));
    expect(blocking.shots[ids.s1]![ids.sammy]!.facingDeg).toBe(headingTo(1, 1, 2, -3));
    // a walk faces its path: its mark keeps the answer's heading
    expect(blocking.shots[ids.s2]![ids.sammy]!.facingDeg).toBe(30);
    expect(warnings).toEqual(
      expect.arrayContaining(['S2: Sammy faces someone or something not in the scene (the moon)']),
    );
  });

  it('moves a hug to what it hugs and a helping hand into reach of whom it helps', () => {
    const { brief: b, ids } = brief();
    const { blocking, warnings } = blockingFromAnswer(
      {
        pieces: [{ label: 'pine tree', model: 'pine_tree', x: 2, z: -3, width: 1.5, depth: 1.5, height: 9 }],
        shots: [
          {
            shot: 'S1',
            marks: [
              { name: 'Sammy', x: 2, z: -1.8, facingDeg: 180, faceTo: 'pine tree', pose: 'hug' },
              { name: 'Rosie', x: -1, z: 0, facingDeg: 90, faceTo: 'Sammy', pose: 'offer_hand' },
            ],
          },
        ],
      },
      b,
      set,
    );
    const sammy = blocking.shots[ids.s1]![ids.sammy]!;
    expect(Math.hypot(sammy.x - 2, sammy.z - -3)).toBeCloseTo(PREVIZ_CONTACT.hug, 1);
    expect(sammy.facingDeg).toBe(180);
    const rosie = blocking.shots[ids.s1]![ids.rosie]!;
    expect(Math.hypot(rosie.x - sammy.x, rosie.z - sammy.z)).toBeCloseTo(PREVIZ_CONTACT.offer, 1);
    expect(rosie.facingDeg).toBe(headingTo(rosie.x, rosie.z, sammy.x, sammy.z));
    expect(warnings).toEqual(
      expect.arrayContaining([
        "S1: Sammy's mark moved to reach pine tree",
        "S1: Rosie's mark moved to reach Sammy",
      ]),
    );
  });
  it('holds a helping hand out where one who walks in ends the walk', () => {
    // the hiking film's round 61, C3·S7: Rosie's hand moved within reach of where Sammy's walk onto the far gravel
    // started, "Sammy walks past Rosie instead of settling to her left"
    const { brief: b, ids } = brief();
    const { blocking } = blockingFromAnswer(
      {
        shots: [
          {
            shot: 'S1',
            marks: [
              { name: 'Sammy', x: 0, z: 0, facingDeg: 90, pose: 'walk', toX: 2, toZ: 0 },
              { name: 'Rosie', x: 3.5, z: 0, facingDeg: -90, faceTo: 'Sammy', pose: 'offer_hand' },
            ],
          },
        ],
      },
      b,
      set,
    );
    const rosie = blocking.shots[ids.s1]![ids.rosie]!;
    expect(rosie.x).toBeCloseTo(2 + PREVIZ_CONTACT.offer, 2);
    expect(rosie.facingDeg).toBe(headingTo(rosie.x, rosie.z, 2, 0));
  });

  it("stands a helping hand a body's length off one the shot's words keep it clear of", () => {
    // the hiking film's round 64, C3·S7: "the open palm held a full head-width clear of his silhouette. The
    // silhouettes never touch or overlap", Rosie moved within reach of where Sammy's walk ends: "Offered palm meets
    // Sammy's hand — silhouettes touch"
    const offered = (rosieX: number, description: string) => {
      const { brief: b, ids } = brief();
      b.shots[0]!.description = description;
      const { blocking, warnings } = blockingFromAnswer(
        {
          shots: [
            {
              shot: 'S1',
              marks: [
                { name: 'Sammy', x: 0, z: 0, facingDeg: 90, pose: 'walk', toX: 2, toZ: 0 },
                { name: 'Rosie', x: rosieX, z: 0, facingDeg: -90, faceTo: 'Sammy', pose: 'offer_hand' },
              ],
            },
          ],
        },
        b,
        set,
      );
      return { rosie: blocking.shots[ids.s1]![ids.rosie]!, warnings };
    };
    const clear =
      'Rosie offers her paw, the open palm held a full head-width clear of his silhouette. The silhouettes never touch.';
    // from nearer, and from further, a body's length from where his walk ends, facing it
    for (const x of [2.4, 3.5]) {
      const { rosie, warnings } = offered(x, clear);
      expect(rosie.x).toBeCloseTo(2 + PREVIZ_CONTACT.offerClear, 2);
      expect(rosie.facingDeg).toBe(headingTo(rosie.x, rosie.z, 2, 0));
      expect(warnings.some((w) => w.includes("Rosie's mark moved"))).toBe(true);
    }
    expect(offered(2.4, clear).warnings).toContain(
      "S1: Rosie's mark moved a body's length from Sammy, its hand kept clear",
    );
    // words that do not keep it clear: into reach, and left there when nearer
    expect(offered(3.5, 'Rosie offers her paw.').rosie.x).toBeCloseTo(2 + PREVIZ_CONTACT.offer, 2);
    expect(offered(2.4, 'Rosie offers her paw.').rosie.x).toBeCloseTo(2.4, 2);
  });

  it("makes the desk's own moves: a mark, a walk's start or its end, and the marks beside it that stood there", () => {
    const { brief: b, ids } = brief();
    // Sammy stands at (1, 0) in S1, then walks from there to (3, 0) in S2; Rosie stands at (-1, 0) in S1
    const made = blockingFromAnswer(
      {
        shots: [
          {
            shot: 'S1',
            marks: [
              { name: 'Rosie', x: -1, z: 0, facingDeg: 90, pose: 'stand' },
              { name: 'Sammy', x: 1, z: 0, facingDeg: -90, pose: 'stand' },
            ],
          },
          { shot: 'S2', marks: [{ name: 'Sammy', x: 1, z: 0, facingDeg: 90, pose: 'walk', toX: 3, toZ: 0 }] },
        ],
      },
      b,
      set,
    );
    const at = (
      m: NonNullable<ReturnType<typeof movedBlocking>> | typeof made,
      shot: string,
      who: string,
    ) => {
      const mark = m.blocking.shots[shot]![who]!;
      const stored = m.marks.find((x) => x.shotId === shot)!.marks.find((x) => x.castId === who)!;
      // what the desk stages and what is stored move together
      expect([stored.x, stored.z, stored.toX, stored.toZ]).toEqual([mark.x, mark.z, mark.toX, mark.toZ]);
      return [mark.x, mark.z, mark.toX, mark.toZ];
    };
    // all of S1's mark: S2's walk, which started there, starts there now and ends where it did
    const all = movedBlocking(
      made,
      [{ shotId: ids.s1, fix: { castId: ids.sammy, dx: 0.5, dz: -0.2, part: 'all' } }],
      b,
    )!;
    expect(at(all, ids.s1, ids.sammy)).toEqual([1.5, -0.2, null, null]);
    expect(at(all, ids.s2, ids.sammy)).toEqual([1.5, -0.2, 3, 0]);
    expect(at(all, ids.s1, ids.rosie)).toEqual([-1, 0, null, null]);
    expect(all.blocking.actors[ids.sammy]).toMatchObject({ x: 1.5, z: -0.2 });
    expect(all.warnings).toContain("S1: Sammy moved 0.54 m as the desk's check of the staging asked");
    // S2's walk's start: S1's mark, where it started, with it; its end: the end alone
    const start = movedBlocking(
      made,
      [{ shotId: ids.s2, fix: { castId: ids.sammy, dx: -0.4, dz: 0, part: 'start' } }],
      b,
    )!;
    expect(at(start, ids.s2, ids.sammy)).toEqual([0.6, 0, 3, 0]);
    expect(at(start, ids.s1, ids.sammy)).toEqual([0.6, 0, null, null]);
    const end = movedBlocking(
      made,
      [{ shotId: ids.s2, fix: { castId: ids.sammy, dx: 0.5, dz: 0, part: 'end' } }],
      b,
    )!;
    expect(at(end, ids.s2, ids.sammy)).toEqual([1, 0, 3.5, 0]);
    expect(at(end, ids.s1, ids.sammy)).toEqual([1, 0, null, null]);
    // a shot kept as it was blocked stays, and the moves beside it stop at it; a move of no mark: none
    const kept = movedBlocking(
      { ...made, kept: [ids.s1] },
      [
        { shotId: ids.s1, fix: { castId: ids.rosie, dx: 1, dz: 0, part: 'all' } },
        { shotId: ids.s2, fix: { castId: ids.sammy, dx: -0.4, dz: 0, part: 'start' } },
      ],
      b,
    )!;
    expect(at(kept, ids.s1, ids.rosie)).toEqual([-1, 0, null, null]);
    expect(at(kept, ids.s1, ids.sammy)).toEqual([1, 0, null, null]);
    expect(at(kept, ids.s2, ids.sammy)).toEqual([0.6, 0, 3, 0]);
    expect(
      movedBlocking(made, [{ shotId: ids.s2, fix: { castId: ids.rosie, dx: 1, dz: 0, part: 'all' } }], b),
    ).toBeNull();
  });

  it("reads the moves of the desk's checks a blocking can answer", () => {
    const fix = { castId: 'chr_1', dx: 0.31, dz: 0, part: 'all' };
    expect(
      blockingFixes(
        [
          {
            shotId: 's1',
            issues: [
              { code: 'plan_mismatch', severity: 'warning', message: 'air', fix },
              { code: 'line_crossed', severity: 'error', message: 'line', fix: { ...fix, dz: 0.1 } },
              // a check the blocking does not answer, a move that does not read, a check without one
              { code: 'jump_cut', severity: 'warning', message: 'cut', fix },
              { code: 'plan_mismatch', severity: 'warning', message: 'odd', fix: { ...fix, part: 'middle' } },
              { code: 'plan_mismatch', severity: 'warning', message: 'none' },
            ],
          },
          { shotId: 's2', issues: [{ code: 'plan_mismatch', severity: 'warning', message: 'kept', fix }] },
        ],
        new Set(['s2']),
      ),
    ).toEqual([
      { shotId: 's1', fix },
      { shotId: 's1', fix: { ...fix, dz: 0.1 } },
    ]);
  });

  it("counts the desk's warnings a blocking does not fix, for a moved staging to bring no more of them", () => {
    expect(
      stagingWarnings([
        {
          issues: [
            { code: 'jump_cut', severity: 'warning' },
            { code: 'subject_hidden', severity: 'warning' },
            // what the blocking answers, an error (one too), and what only informs: not counted
            { code: 'plan_mismatch', severity: 'warning' },
            { code: 'actors_overlap', severity: 'warning' },
            { code: 'line_crossed', severity: 'error' },
            { code: 'duration_clamped', severity: 'info' },
          ],
        },
        { issues: [{ code: 'screen_direction', severity: 'warning' }] },
      ]),
    ).toBe(3);
    expect(stagingWarnings([])).toBe(0);
  });

  it('stands a helping hand off the lap of one who sits, in reach of the chest above it', () => {
    const { brief: b, ids } = brief();
    const offered = (x: number) =>
      blockingFromAnswer(
        {
          shots: [
            {
              shot: 'S1',
              marks: [
                { name: 'Sammy', x: 1, z: 0, facingDeg: -90, pose: 'sit' },
                { name: 'Rosie', x, z: 0, facingDeg: 90, faceTo: 'Sammy', pose: 'offer_hand' },
              ],
            },
          ],
        },
        b,
        set,
      );
    // from afar: as far as a seated one's lap and arm's reach; from nearer: pushed back there, their legs apart
    for (const x of [-1, 0.7]) {
      const { blocking, warnings } = offered(x);
      const rosie = blocking.shots[ids.s1]![ids.rosie]!;
      expect(Math.hypot(rosie.x - 1, rosie.z)).toBeCloseTo(PREVIZ_CONTACT.offerSeated, 2);
      expect(rosie.facingDeg).toBe(headingTo(rosie.x, rosie.z, 1, 0));
      expect(warnings).toContain(
        x < 0 ? "S1: Rosie's mark moved to reach Sammy" : "S1: Rosie's mark moved off the lap of Sammy",
      );
    }
    // where it stands already: as answered
    const there = offered(1 - PREVIZ_CONTACT.offerSeated);
    expect(there.blocking.shots[ids.s1]![ids.rosie]!.x).toBeCloseTo(1 - PREVIZ_CONTACT.offerSeated, 6);
    expect(there.warnings.join(' ')).not.toMatch(/moved/);
  });

  it('puts a mark and its walk on the middle line of what they stand on, and times a walk that stops', () => {
    // a footbridge prop stands unturned: its length along x; a piece turned 90° runs along z
    expect(onLine(3, 2, { cx: 1, cz: 0.5, long: 6, rotationDeg: 0 })).toEqual({ x: 3, z: 0.5 });
    expect(onLine(6, 0, { cx: 1, cz: 0.5, long: 6, rotationDeg: 0 })).toEqual({ x: 3.5, z: 0.5 });
    expect(onLine(1, 1, { cx: 0, cz: 0, long: 4, rotationDeg: 90 })).toEqual({ x: 0, z: 1 });
    const { brief: b, ids } = brief();
    const staged = {
      ...set,
      props: [{ label: 'Wooden Footbridge', elementId: null, x: 0, z: -1, size: 6, heldBy: null }],
    };
    const { blocking, warnings } = blockingFromAnswer(
      {
        shots: [
          {
            shot: 'S1',
            marks: [
              // walks over the bridge, stopping at its crown at 1.5 s
              {
                name: 'Sammy',
                x: -2.5,
                z: 0,
                facingDeg: 90,
                pose: 'walk',
                toX: 0,
                toZ: 0.2,
                on: 'wooden footbridge',
                arriveSec: 1.5,
              },
              // an arrival without a walk is dropped
              { name: 'Rosie', x: 2, z: 1, facingDeg: -90, pose: 'stand', arriveSec: 1 },
            ],
          },
        ],
      },
      b,
      staged,
    );
    expect(blocking.shots[ids.s1]![ids.sammy]).toMatchObject({
      x: -2.5,
      z: -1,
      toX: 0,
      toZ: -1,
      arriveSec: 1.5,
    });
    expect(blocking.shots[ids.s1]![ids.rosie]!.arriveSec).toBeUndefined();
    expect(warnings.filter((w) => w.startsWith('S1'))).toEqual([]);
  });
  it("lets a walk that ends past a footbridge's end step off it onto the bank (round 20: Rosie never left the deck)", () => {
    expect(pastEnd(3.2, 0, { cx: 0, cz: 0, long: 6, rotationDeg: 0 })).toBe(true);
    expect(pastEnd(2.9, 0.6, { cx: 0, cz: 0, long: 6, rotationDeg: 0 })).toBe(false);
    expect(pastEnd(0, -3.5, { cx: 0, cz: 0, long: 6, rotationDeg: 90 })).toBe(true);
    const { brief: b, ids } = brief();
    const staged = {
      ...set,
      props: [{ label: 'Wooden Footbridge', elementId: null, x: -1.2, z: 0.7, size: 6.12, heldBy: null }],
    };
    const { blocking } = blockingFromAnswer(
      {
        shots: [
          {
            shot: 'S1',
            marks: [
              // from the last boards onto the far bank, past the bridge's end at x 1.86
              {
                name: 'Rosie',
                x: 1.4,
                z: 0.7,
                facingDeg: 90,
                pose: 'walk',
                toX: 2.4,
                toZ: 0.7,
                on: 'Wooden Footbridge',
                arriveSec: 1.8,
              },
              // a walk that stays on the deck still ends on its middle line, inside its ends
              {
                name: 'Sammy',
                x: -3.5,
                z: 1,
                facingDeg: 90,
                pose: 'walk',
                toX: 1.8,
                toZ: 1.1,
                on: 'Wooden Footbridge',
              },
            ],
          },
        ],
      },
      b,
      staged,
    );
    expect(blocking.shots[ids.s1]![ids.rosie]).toMatchObject({ x: 1.36, z: 0.7, toX: 2.4, toZ: 0.7 });
    expect(blocking.shots[ids.s1]![ids.sammy]).toMatchObject({ x: -3.5, z: 0.7, toX: 1.36, toZ: 0.7 });
  });
  it("faces the people the plan's layout faces when the answer does not say, an over-the-shoulder's two each other", () => {
    const { brief: b, ids } = brief();
    const layout = [
      { castId: ids.sammy, side: 'left' as const, facing: 'right' as const },
      { castId: ids.rosie, side: 'right' as const, facing: 'left' as const },
    ];
    const shots = b.shots.map((sh, i) =>
      i === 0
        ? { ...sh, castIds: [ids.sammy, ids.rosie], layout }
        : {
            ...sh,
            castIds: [ids.sammy, ids.rosie],
            framing: 'over_shoulder' as const,
            layout: [
              { castId: ids.sammy, side: 'left' as const, facing: 'away' as const },
              { castId: ids.rosie, side: 'right' as const, facing: 'camera' as const },
            ],
          },
    );
    const marks = [
      { name: 'Sammy', x: -1, z: 0, facingDeg: 0, pose: 'stand' },
      { name: 'Rosie', x: 1, z: 0.5, facingDeg: 0, pose: 'talk' },
    ];
    const { blocking } = blockingFromAnswer(
      {
        shots: [
          { shot: 'S1', marks },
          { shot: 'S2', marks },
        ],
      },
      { ...b, shots },
      set,
    );
    for (const shot of [ids.s1, ids.s2]) {
      expect(blocking.shots[shot]![ids.sammy]!.facingDeg, shot).toBe(headingTo(-1, 0, 1, 0.5));
      expect(blocking.shots[shot]![ids.rosie]!.facingDeg, shot).toBe(headingTo(1, 0.5, -1, 0));
    }
  });
  it('corrects what the desk cannot show: a seatless sit, a gesture over a hug, a trip the middle frame misses', () => {
    const { brief: b, ids } = brief();
    const { blocking, warnings } = blockingFromAnswer(
      {
        pieces: [
          { label: 'pine tree', model: 'pine_tree', x: 2, z: -3, width: 1.5, depth: 1.5, height: 9 },
          { label: 'log seat', model: 'log', x: -1, z: 1.6, width: 1.2, depth: 0.4, height: 0.4 },
        ],
        shots: [
          {
            shot: 'S1',
            marks: [
              // walks, then trips at the middle (2 s of the shot's 4): too late for its middle frame, no fall
              {
                name: 'Sammy',
                x: -2,
                z: 0,
                facingDeg: 90,
                pose: 'walk',
                toX: 1,
                toZ: 0,
                beats: [{ atSec: 2.05, pose: 'stumble' }],
              },
              // sits on the log: a seat within reach
              { name: 'Rosie', x: -1, z: 1.2, facingDeg: 0, pose: 'sit' },
            ],
          },
          {
            shot: 'S2',
            marks: [
              // hugs the pine, then talks: the talk would let go
              {
                name: 'Sammy',
                x: 2,
                z: -2.5,
                facingDeg: 180,
                faceTo: 'pine tree',
                pose: 'hug',
                beats: [
                  { atSec: 1, pose: 'talk' },
                  { atSec: 1.5, lookAt: 'Rosie' },
                ],
              },
            ],
          },
        ],
      },
      b,
      set,
    );
    const s1 = blocking.shots[ids.s1]!;
    const duration = b.shots[0]!.durationSec;
    const stumble = s1[ids.sammy]!.beats!.find((x) => x.pose === 'stumble')!;
    expect(stumble.atSec).toBeLessThanOrEqual(duration / 2 - 0.4);
    expect(s1[ids.sammy]!.beats!.find((x) => x.pose === 'sit_ground')!.atSec).toBeCloseTo(
      stumble.atSec + 1,
      2,
    );
    expect(s1[ids.sammy]!.arriveSec).toBe(stumble.atSec);
    expect(s1[ids.rosie]!.pose).toBe('sit');
    const s2 = blocking.shots[ids.s2]!;
    expect(s2[ids.sammy]!.beats!.map((x) => x.pose ?? null)).toEqual([null]);
    // a sit with no seat within reach sits on the ground
    const alone = blockingFromAnswer(
      { shots: [{ shot: 'S1', marks: [{ name: 'Rosie', x: 3.5, z: 1, facingDeg: 0, pose: 'sit' }] }] },
      b,
      set,
    );
    expect(alone.blocking.shots[ids.s1]![ids.rosie]!.pose).toBe('sit_ground');
    expect(alone.warnings).toContain('S1: Rosie sits with no seat at their mark: sit_ground');
    expect(warnings).toEqual(
      expect.arrayContaining(['S2: Sammy hugs: the gestures that would let go are left out']),
    );
  });
});

describe('a trip held off balance (docs/design/previz.md#the-blocking)', () => {
  const set = { width: 12, depth: 10 };
  it('takes no fall after the stumble of a shot whose words hold it, and leaves out the one the answer gives', () => {
    const { docs, clip, sammy, s1 } = setup();
    const b = deskBrief(docs, clip.id)!;
    const shot = b.shots.find((x) => x.id === s1.id)!;
    shot.action =
      'His boot jams on the root; he pitches into the trunk and HOLDS this braced off-balance pose through the final frame, he never sits.';
    const trip = (beats: { atSec: number; pose?: string; lookAt?: string }[]) =>
      blockingFromAnswer(
        {
          shots: [
            {
              shot: 'S1',
              marks: [{ name: 'Sammy', x: -2, z: 0, facingDeg: 90, pose: 'walk', toX: 0, toZ: 0, beats }],
            },
          ],
        },
        b,
        set,
      );
    // none given: none added
    const none = trip([{ atSec: 1, pose: 'stumble' }]);
    expect(none.blocking.shots[s1.id]![sammy.id]!.beats!.map((x) => x.pose)).toEqual(['stumble']);
    // the answer's fall is left out; a look on the same beat stays
    const given = trip([
      { atSec: 1, pose: 'stumble' },
      { atSec: 2, pose: 'sit_ground', lookAt: 'Rosie' },
    ]);
    const beats = given.blocking.shots[s1.id]![sammy.id]!.beats!;
    expect(beats.map((x) => x.pose ?? null)).toEqual(['stumble', null]);
    expect(beats[1]!.lookAt).toBeDefined();
    expect(given.warnings).toContain(
      "S1: Sammy's trip is held to the shot's end: the fall after it is left out",
    );
    // words that do not hold it: the fall a second later, as before
    shot.action = 'His boot jams on the root and he goes sprawling.';
    expect(
      trip([{ atSec: 1, pose: 'stumble' }]).blocking.shots[s1.id]![sammy.id]!.beats!.map((x) => x.pose),
    ).toEqual(['stumble', 'sit_ground']);
  });
  it('reads braced, off-balance, caught and never-sitting words as a held trip, and not a fall or a held kite', () => {
    for (const held of [
      'Sammy stays braced against the bark',
      'he hangs off-balance over the root',
      'she catches herself on the rail',
      'he never sits or lowers his hips',
      'Rosie holds the pose to the end',
    ])
      expect(TRIP_HELD.test(held), held).toBe(true);
    for (const fall of [
      'Sammy falls flat on the dirt',
      'Mira trips while she holds the kite string',
      'he sits down hard',
    ])
      expect(TRIP_HELD.test(fall), fall).toBe(false);
  });
});

describe('shot-scoped re-blocking (docs/design/previz.md#shot-scoped-re-blocking)', () => {
  const setupBrief = () => {
    const { docs, clip, rosie, sammy, s1, s2 } = setup();
    return { brief: deskBrief(docs, clip.id)!, clip, rosie, sammy, s1, s2 };
  };
  const set = { width: 12, depth: 10 };

  it("reads the shots a restaging's notes name, or none when a note is about the whole scene", () => {
    const { brief, clip, s1, s2 } = setupBrief();
    const named = (notes: string[]) => previzNotedShots(notes, brief, clip.index);
    expect(named(['C1·S2: Sammy faces the bridge before he walks'])).toEqual(new Set([s2.id]));
    expect(named(['S1: Rosie points with her right arm', 'In shot 2 Sammy walks slower'])).toEqual(
      new Set([s1.id, s2.id]),
    );
    expect(named(['C1·S1–S2: keep the bridge on the right'])).toEqual(new Set([s1.id, s2.id]));
    expect(named(['S1-S2: keep the bridge on the right'])).toEqual(new Set([s1.id, s2.id]));
    // a note about the whole scene, another scene's shot, a shot the scene does not have
    expect(named(['C1·S1: Rosie points', 'Keep one screen direction'])).toBeNull();
    expect(named(['C2·S1: Rosie points'])).toBeNull();
    expect(named(['S9: Rosie points'])).toBeNull();
    expect(named([])).toBeNull();
    // a note about the whole scene that names shots as examples of it
    expect(named(['C1·S1: the pines behind the figures in all seven shots; fix C1·S2'])).toBeNull();
    expect(named(['S1: re-block the whole scene on one axis'])).toBeNull();
    expect(named(['S2: keep the bridge on the right in every shot'])).toBeNull();
    expect(named(['C1·S2: in all shots Rosie stays left'])).toBeNull();
  });

  it('hashes what of a shot its blocking answers', () => {
    const { brief } = setupBrief();
    const shot = brief.shots[0]!;
    expect(previzShotPlan(shot)).toMatch(/^[0-9a-f]{8}$/);
    expect(previzShotPlan(structuredClone(shot))).toBe(previzShotPlan(shot));
    expect(previzShotPlan({ ...shot, description: 'Rosie and Sammy at the bridge.' })).not.toBe(
      previzShotPlan(shot),
    );
    expect(previzShotPlan({ ...shot, durationSec: shot.durationSec + 1 })).not.toBe(previzShotPlan(shot));
    expect(previzShotPlan({ ...shot, layout: [...shot.layout].reverse() })).not.toBe(previzShotPlan(shot));
  });

  it('keeps the shots the notes do not name, when they were blocked on the plan they have now', () => {
    const { brief, clip, rosie, s1, s2 } = setupBrief();
    const mark = { castId: rosie.id, x: -1, z: 0.5, facingDeg: 90, pose: 'point', toX: null, toZ: null };
    const previous = {
      shots: [
        { shotId: s1.id, marks: [mark], plan: previzShotPlan(brief.shots[0]!) },
        { shotId: s2.id, marks: [], plan: previzShotPlan(brief.shots[1]!) },
      ],
      set: 'set-a',
    };
    const kept = previzKeptShots(brief, clip.index, ['C1·S2: Sammy walks slower'], previous, false, 'set-a');
    expect([...kept.keys()]).toEqual([s1.id]);
    expect(kept.get(s1.id)).toEqual([mark]);
    // S1 revised since it was blocked: blocked again too (so nothing is kept)
    const revised = structuredClone(brief);
    revised.shots[0]!.description = 'Rosie and Sammy at the bridge.';
    expect(
      previzKeptShots(revised, clip.index, ['C1·S2: Sammy walks slower'], previous, true, 'set-a').size,
    ).toBe(0);
    // a staging from before shots kept a plan: kept only while the scene's plan is unchanged
    const unplanned = { shots: previous.shots.map(({ plan: _plan, ...rest }) => rest), set: 'set-a' };
    expect([...previzKeptShots(brief, clip.index, ['S2: slower'], unplanned, true, 'set-a').keys()]).toEqual([
      s1.id,
    ]);
    expect(previzKeptShots(brief, clip.index, ['S2: slower'], unplanned, false, 'set-a').size).toBe(0);
    // a note about the whole scene, no notes, nothing blocked before, every shot kept: the whole scene again
    expect(
      previzKeptShots(brief, clip.index, ['Keep one screen direction'], previous, true, 'set-a').size,
    ).toBe(0);
    expect(previzKeptShots(brief, clip.index, [], previous, true, 'set-a').size).toBe(0);
    expect(previzKeptShots(brief, clip.index, ['S2: slower'], null, true, 'set-a').size).toBe(0);
    expect(previzKeptShots(brief, clip.index, ['C2·S2: slower', 'S9: x'], previous, true, 'set-a').size).toBe(
      0,
    );
    // blocked in another set (a stream laid elsewhere, a prop moved), or in one no staging recorded: nothing kept
    expect(previzKeptShots(brief, clip.index, ['S2: slower'], previous, true, 'set-b').size).toBe(0);
    const { set: _set, ...unknownSet } = previous;
    expect(previzKeptShots(brief, clip.index, ['S2: slower'], unknownSet, true, 'set-a').size).toBe(0);
  });

  it('tells the blocking when its notes change a blocking made in another set', () => {
    // round 58: the footbridge built 2.7 m long once its words gave its length, after 6.12 m, the marks on its old ends
    // on grass, the notes saying only what the review asked
    const notes = ['C3·S1: tighten to the planned medium two-shot'];
    expect(previzBlockNotes(notes, { set: 'set-a' }, 'set-b')).toEqual([PREVIZ_SET_CHANGED_NOTE, ...notes]);
    expect(PREVIZ_SET_CHANGED_NOTE).toMatch(/^The set changed since your previous blocking/);
    // the same set, no notes (blocked afresh), nothing blocked before, a blocking that recorded no set: the notes alone
    expect(previzBlockNotes(notes, { set: 'set-a' }, 'set-a')).toEqual(notes);
    expect(previzBlockNotes([], { set: 'set-a' }, 'set-b')).toEqual([]);
    expect(previzBlockNotes(notes, null, 'set-b')).toEqual(notes);
    expect(previzBlockNotes(notes, {}, 'set-b')).toEqual(notes);
  });

  it('hashes the set a scene is blocked in: its size, landmarks and standing props, to the centimetre', () => {
    const set = {
      width: 22,
      depth: 10,
      landmarks: [{ id: 'l1', shape: 'water', x: -0.97, z: -2.25, width: 16, depth: 1.5, height: 0.5 }],
      props: [
        { label: 'Wooden Footbridge', x: -4.7, z: 1.4, size: 6.12, heldBy: null },
        { label: 'Map', x: 0, z: 0, size: 0.3, heldBy: 'chr_x' },
      ],
    };
    const hash = previzSetHash(set);
    expect(hash).toMatch(/^[0-9a-f]{8}$/);
    // the same set, a held prop moved with its holder, a millimetre: the same
    expect(previzSetHash(structuredClone(set))).toBe(hash);
    expect(previzSetHash({ ...set, props: [set.props[0]!, { ...set.props[1]!, x: 3 }] })).toBe(hash);
    expect(previzSetHash({ ...set, landmarks: [{ ...set.landmarks[0]!, x: -0.971 }] })).toBe(hash);
    // the stream run under the bridge, the bridge moved: another set
    expect(previzSetHash({ ...set, landmarks: [{ ...set.landmarks[0]!, width: 1.5, depth: 16 }] })).not.toBe(
      hash,
    );
    expect(previzSetHash({ ...set, props: [{ ...set.props[0]!, x: -3 }, set.props[1]!] })).not.toBe(hash);
  });

  it("takes a kept shot's marks and the pieces they were blocked with, whatever the answer says of them", () => {
    const { brief, rosie, sammy, s1, s2 } = setupBrief();
    const first = blockingFromAnswer(
      {
        pieces: [{ label: 'pine', model: 'pine_tree', x: 3, z: -2, width: 1.5, depth: 1.5, height: 6 }],
        shots: [
          {
            shot: 'S1',
            marks: [
              {
                name: 'Rosie',
                x: -0.6,
                z: 0.4,
                facingDeg: 90,
                pose: 'point',
                beats: [{ atSec: 1, lookAt: 'pine' }],
              },
              { name: 'Sammy', x: 0.6, z: 0.4, facingDeg: -90, pose: 'stand' },
            ],
          },
          {
            shot: 'S2',
            marks: [{ name: 'Sammy', x: 0.6, z: 0.4, facingDeg: 180, pose: 'walk', toX: 0.6, toZ: -2 }],
          },
        ],
      },
      brief,
      set,
    );
    const held = first.marks.find((m) => m.shotId === s1.id)!.marks;
    const again = blockingFromAnswer(
      {
        // the answer moves the kept shot and adds a log (the kept pine it leaves out stays as it was)
        pieces: [{ label: 'log', model: 'log', x: 1, z: -3, width: 2, depth: 0.4, height: 0.4 }],
        shots: [
          { shot: 'S1', marks: [{ name: 'Rosie', x: 3, z: 3, facingDeg: 0, pose: 'wave' }] },
          {
            shot: 'S2',
            marks: [{ name: 'Sammy', x: 0.6, z: 0.4, facingDeg: 180, pose: 'walk', toX: 1, toZ: -2.5 }],
          },
        ],
      },
      brief,
      set,
      { shots: new Map([[s1.id, held]]), pieces: first.pieces },
    );
    expect(again.marks.find((m) => m.shotId === s1.id)!.marks).toEqual(held);
    expect(again.blocking.shots[s1.id]).toEqual(first.blocking.shots[s1.id]);
    expect(again.blocking.actors[rosie.id]).toEqual(first.blocking.actors[rosie.id]);
    // the kept pine where it was, with its id (the kept beat looks at it); the log the next free id
    expect(again.pieces).toEqual([
      first.pieces[0],
      {
        id: 'piece-2',
        label: 'log',
        model: 'log',
        x: 1,
        z: -3,
        width: 2,
        depth: 0.4,
        height: 0.4,
        rotationDeg: 0,
      },
    ]);
    expect(again.blocking.shots[s1.id]![rosie.id]!.beats).toEqual([{ atSec: 1, lookAt: 'piece-1' }]);
    // the shot blocked again follows the answer
    expect(again.blocking.shots[s2.id]![sammy.id]).toMatchObject({ toX: 1, toZ: -2.5 });
    expect(again.kept).toEqual([s1.id]);
  });

  it('blocks every shot from the answer when it changes a kept piece, the piece keeping its id', () => {
    const { brief, rosie, s1, s2 } = setupBrief();
    const first = blockingFromAnswer(
      {
        pieces: [{ label: 'pine', model: 'pine_tree', x: 3, z: -2, width: 0.8, depth: 0.8, height: 6 }],
        shots: [
          {
            shot: 'S1',
            marks: [
              {
                name: 'Rosie',
                x: -0.6,
                z: 0.4,
                facingDeg: 90,
                pose: 'point',
                beats: [{ atSec: 1, lookAt: 'pine' }],
              },
              { name: 'Sammy', x: 0.6, z: 0.4, facingDeg: -90, pose: 'stand' },
            ],
          },
        ],
      },
      brief,
      set,
    );
    const keep = {
      shots: new Map([[s1.id, first.marks.find((m) => m.shotId === s1.id)!.marks]]),
      pieces: first.pieces,
    };
    const shots = [
      { shot: 'S1', marks: [{ name: 'Rosie', x: 2, z: 0.4, facingDeg: 90, pose: 'point' }] },
      { shot: 'S2', marks: [{ name: 'Sammy', x: 0.6, z: 0.4, facingDeg: 180, pose: 'stand' }] },
    ];
    // listed again as it was: still kept
    const same = blockingFromAnswer(
      {
        pieces: [{ label: 'Pine', model: 'pine_tree', x: 3.04, z: -2, width: 0.8, depth: 0.8, height: 6 }],
        shots,
      },
      brief,
      set,
      keep,
    );
    expect(same.kept).toEqual([s1.id]);
    expect(same.pieces).toEqual(first.pieces);
    // a wider pine (a note asked for one): the answer blocks every shot round it
    const wider = blockingFromAnswer(
      {
        pieces: [{ label: 'pine', model: 'pine_tree', x: 3, z: -2, width: 1.6, depth: 1.6, height: 6 }],
        shots,
      },
      brief,
      set,
      keep,
    );
    expect(wider.kept).toEqual([]);
    expect(wider.pieces).toEqual([{ ...first.pieces[0]!, width: 1.6, depth: 1.6 }]);
    expect(wider.blocking.shots[s1.id]![rosie.id]).toMatchObject({ x: 2 });
    expect(wider.blocking.shots[s2.id]).toBeDefined();
    expect(wider.warnings.join(' ')).toContain('the set pieces pine changed: every shot is blocked again');
  });
});

describe('the pieces of a blocking blocked again (docs/design/previz.md#the-blocking)', () => {
  it('keeps the pieces of the blocking it changes unless the answer lists one again, with no shot kept', () => {
    const { docs, clip, sammy } = setup();
    const brief = deskBrief(docs, clip.id)!;
    const set = { width: 12, depth: 10 };
    const before = [
      {
        id: 'piece-1',
        label: 'tall pine',
        model: 'pine_tree' as const,
        x: 1.35,
        z: 0,
        width: 0.8,
        depth: 0.8,
        height: 6,
        rotationDeg: 0,
      },
      {
        id: 'piece-2',
        label: 'thick root',
        model: 'log' as const,
        x: 1.1,
        z: 0,
        width: 1.6,
        depth: 0.45,
        height: 0.45,
        rotationDeg: 0,
      },
    ];
    const shots = [
      {
        shot: 'S1',
        marks: [
          {
            name: 'Sammy',
            x: 0.4,
            z: 0,
            facingDeg: 90,
            pose: 'hug',
            beats: [{ atSec: 1, lookAt: 'tall pine' }],
          },
        ],
      },
    ];
    // the answer leaves the pieces out (they stay) and widens nothing
    const same = blockingFromAnswer({ shots }, brief, set, { shots: new Map(), pieces: before });
    expect(same.pieces).toEqual(before);
    expect(same.kept).toEqual([]);
    // the hug still has its pine to look at
    expect(same.blocking.shots[brief.shots[0]!.id]![sammy.id]!.beats).toEqual([
      { atSec: 1, lookAt: 'piece-1' },
    ]);
    // the answer widens the pine: changed, its id kept; the root stays
    const wider = blockingFromAnswer(
      {
        pieces: [
          { label: 'tall pine', model: 'pine_tree', x: 1.35, z: 0, width: 1.4, depth: 1.4, height: 6 },
        ],
        shots,
      },
      brief,
      set,
      { shots: new Map(), pieces: before },
    );
    expect(wider.pieces).toEqual([{ ...before[0]!, width: 1.4, depth: 1.4 }, before[1]]);
    expect(wider.warnings.join(' ')).not.toContain('every shot is blocked again');
  });

  it("leaves out a piece that is the set's own prop or landmark", () => {
    const { docs, clip } = setup();
    const brief = deskBrief(docs, clip.id)!;
    const set = {
      width: 12,
      depth: 10,
      landmarks: [{ id: 'l1', label: 'stream' }],
      props: [
        {
          label: 'Wooden Footbridge',
          elementId: 'ele_00000000bridge',
          x: -4.7,
          z: 1.4,
          size: 6.12,
          heldBy: null,
        },
      ],
    };
    const made = blockingFromAnswer(
      {
        pieces: [
          { label: 'Wooden footbridge', model: 'footbridge', x: 0, z: 0, width: 6, depth: 1.5, height: 1.9 },
          { label: 'Stream', x: 0, z: -3, width: 8, depth: 1.5, height: 0.1 },
          { label: 'near gravel bank', model: 'rock', x: -5, z: 0.7, width: 2, depth: 2, height: 0.2 },
        ],
        shots: [],
      },
      brief,
      set,
      // a kept piece of the bridge is left out too
      {
        shots: new Map(),
        pieces: [
          {
            id: 'piece-9',
            label: 'Wooden Footbridge',
            model: 'footbridge',
            x: 1,
            z: 1,
            width: 6,
            depth: 1.5,
            height: 1.9,
            rotationDeg: 0,
          },
        ],
      },
    );
    expect(made.pieces.map((p) => p.label)).toEqual(['near gravel bank']);
    expect(made.warnings.join(' ')).toContain("the set piece Wooden footbridge is the set's own");
  });
});

describe('the props the blocking pins (docs/design/previz.md#the-blocking)', () => {
  it('keeps every prop nobody holds where the model saw it', () => {
    const { docs, clip, sammy } = setup();
    const brief = deskBrief(docs, clip.id)!;
    const { blocking } = blockingFromAnswer({ shots: [] }, brief, {
      width: 12,
      depth: 10,
      props: [
        {
          label: 'Wooden Footbridge',
          elementId: 'ele_00000000bridge',
          x: -4.7123,
          z: 1.4,
          size: 6.12,
          heldBy: null,
        },
        { label: 'Trail map', elementId: 'ele_000000000map01', x: 0.3, z: 0.1, size: 0.4, heldBy: sammy.id },
        { label: 'Stone', elementId: null, x: 2, z: 2, size: 0.3, heldBy: null },
      ],
    });
    // the bridge stays put; a held prop goes with its holder; a prop of no element cannot be pinned
    expect(blocking.props).toEqual({ ele_00000000bridge: { x: -4.7123, z: 1.4 } });
  });

  it("points a trail sign the answer leaves alone the way the scene's walks go", () => {
    const { docs, clip } = setup();
    const brief = deskBrief(docs, clip.id)!;
    const sign = {
      label: 'Wooden Trail Sign',
      elementId: 'ele_000000000sign',
      x: 0.5,
      z: -1,
      size: 0.96,
      heldBy: null,
      model: 'trail_sign',
      rotationDeg: 0,
    };
    const walk = (toX: number) =>
      blockingFromAnswer(
        {
          shots: [
            {
              shot: 'S2',
              marks: [{ name: 'Sammy', x: 0, z: 0.4, facingDeg: 90, pose: 'walk', toX, toZ: 0.4 }],
            },
          ],
        },
        brief,
        { width: 12, depth: 10, props: [sign] },
      ).blocking.props.ele_000000000sign;
    // walking right (+x, heading 90): unturned, its plank already points right
    expect(walk(3)).toEqual({ x: 0.5, z: -1 });
    // walking left: turned 180° to point left
    expect(walk(-3)).toEqual({ x: 0.5, z: -1, rotationDeg: 180 });
    // no walk to speak of: as it stood
    expect(walk(0.4)).toEqual({ x: 0.5, z: -1 });
  });

  it('turns a prop the answer turns (a trail sign to point the way), never a footbridge', () => {
    const { docs, clip } = setup();
    const brief = deskBrief(docs, clip.id)!;
    const set = {
      width: 12,
      depth: 10,
      props: [
        {
          label: 'Wooden Footbridge',
          elementId: 'ele_00000000bridge',
          x: -4.7,
          z: 1.4,
          size: 6.12,
          heldBy: null,
          model: 'footbridge',
          rotationDeg: 0,
        },
        {
          label: 'Wooden Trail Sign',
          elementId: 'ele_000000000sign',
          x: 0.5,
          z: -1,
          size: 0.96,
          heldBy: null,
          model: 'trail_sign',
          rotationDeg: 0,
        },
        {
          label: 'Bench',
          elementId: 'ele_00000000bench',
          x: 3,
          z: -2,
          size: 1.6,
          heldBy: null,
          model: 'park_bench',
          rotationDeg: 30,
        },
      ],
    };
    const made = blockingFromAnswer(
      {
        props: [
          { label: 'wooden trail sign', rotationDeg: 180 },
          { label: 'Wooden Footbridge', rotationDeg: 90 },
        ],
        shots: [],
      },
      brief,
      set,
    );
    expect(made.blocking.props).toEqual({
      ele_00000000bridge: { x: -4.7, z: 1.4 },
      ele_000000000sign: { x: 0.5, z: -1, rotationDeg: 180 },
      // a turn the answer leaves alone stays
      ele_00000000bench: { x: 3, z: -2, rotationDeg: 30 },
    });
    expect(made.warnings).toContain('the Wooden Footbridge keeps its span along x: it is not turned');
  });
});

describe('the previz settings', () => {
  it('block with the text model and render in colour by default; a patch names a model or a look alone', () => {
    expect(ProjectSettingsSchema.parse({}).previz).toEqual({
      enabled: false,
      blocking: true,
      model: 'auto',
      look: 'colour',
      facts: false,
      frameGuide: 'exact',
      takes: 'previz',
      videoGuide: 'blueprint',
    });
    expect(ProjectSettingsSchema.parse({ previz: { enabled: true } }).previz.look).toBe('colour');
    expect(ProjectSettingsPatchSchema.parse({ previz: { model: 'kimi-k3.1-pro' } }).previz).toEqual({
      model: 'kimi-k3.1-pro',
    });
    expect(ProjectSettingsPatchSchema.parse({ previz: { look: 'clay' } }).previz).toEqual({ look: 'clay' });
    expect(ProjectSettingsPatchSchema.parse({ previz: { model: '  qwen4-max ' } }).previz).toEqual({
      model: 'qwen4-max',
    });
    for (const model of ['', 'kimi k3', 'a'.repeat(121), 'x;rm'])
      expect(() => ProjectSettingsPatchSchema.parse({ previz: { model } })).toThrow();
    expect(() => ProjectSettingsPatchSchema.parse({ previz: { look: 'solid' } })).toThrow();
  });

  it('carry what the previz gives frames and takes, each alone in a patch (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes)', () => {
    const all = { facts: true, frameGuide: 'loose', takes: 'route', videoGuide: 'motion' } as const;
    expect(ProjectSettingsPatchSchema.parse({ previz: all }).previz).toEqual(all);
    expect(ProjectSettingsPatchSchema.parse({ previz: { takes: 'frame' } }).previz).toEqual({
      takes: 'frame',
    });
    expect(ProjectSettingsSchema.parse({ previz: { frameGuide: 'off' } }).previz).toMatchObject({
      frameGuide: 'off',
      facts: false,
      takes: 'previz',
    });
    for (const bad of [{ frameGuide: 'tight' }, { takes: 'video' }, { videoGuide: 'all' }, { facts: 'yes' }])
      expect(() => ProjectSettingsPatchSchema.parse({ previz: bad })).toThrow();
  });
});

describe("the desk's checks a blocking can fix", () => {
  it('lists the errors, the plans the cameras could not show, the cast on one mark and merged figures, by shot label, once each', () => {
    const labels = new Map([
      ['shot_a', 'S1'],
      ['shot_b', 'S2'],
    ]);
    expect(
      blockingProblems(
        [
          {
            shotId: 'shot_a',
            issues: [
              { code: 'line_crossed', severity: 'error', message: 'The camera crossed the line' },
              { code: 'line_crossed', severity: 'error', message: 'The camera crossed the line' },
              { code: 'subject_near_edge', severity: 'warning', message: 'Rosie is near the edge' },
            ],
          },
          {
            shotId: 'shot_b',
            issues: [
              { code: 'plan_mismatch', severity: 'warning', message: 'Rosie faces left' },
              // round 34, C3·S7: "Sammy steps through Rosie — same mark, merged silhouettes"
              {
                code: 'actors_overlap',
                severity: 'warning',
                message: 'Sammy and Rosie stand in the same place',
              },
              // round 42, C1·S5: Sammy's walk ending in front of Rosie as the camera saw them
              {
                code: 'subjects_merged',
                severity: 'warning',
                message: 'Sammy stands in front of Rosie, their figures merged in the picture',
              },
            ],
          },
          {
            shotId: 'shot_c',
            issues: [{ code: 'camera_inside', severity: 'error', message: 'Inside the sign' }],
          },
        ],
        labels,
      ),
    ).toEqual([
      'S1: The camera crossed the line',
      'S2: Rosie faces left',
      'S2: Sammy and Rosie stand in the same place',
      'S2: Sammy stands in front of Rosie, their figures merged in the picture',
      'shot_c: Inside the sign',
    ]);
    expect(PREVIZ_BLOCKING_CHECKS).toBe(2);
  });
});

describe('the storyboard after the desk', () => {
  it('finishes a frame on its previz from prompt version 5, version 4 unchanged', () => {
    expect(previzFramePhrase(4)).toMatch(/^The first image is a white clay previz of this frame/);
    expect(previzFramePhrase(5)).toMatch(/approved previz, the rough sketch of its structure/);
    expect(previzFramePhrase(5)).toMatch(
      /clean line art, full colour, richer lighting, rendering and post-processing/,
    );
  });

  it('names a figure colour of the 3D-Editor’s palette', () => {
    expect(figureColourName('#ff8a3d')).toBe('orange');
    expect(figureColourName('#3D8BFF')).toBe('blue');
    expect(figureColourName('#3dbe6b')).toBe('green');
    expect(figureColourName('nonsense')).toBe('grey');
  });
});
