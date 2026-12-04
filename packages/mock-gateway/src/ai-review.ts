import type {
  CastReviewInput,
  PrevizBlockInput,
  PrevizBlockOutput,
  PrevizSceneReviewInput,
  ScreenplayReviewInput,
  ScreenplayReviseInput,
  ScreenplayReviseOutput,
  StageReviewOutput,
  StoryboardSceneReviewInput,
  TakeWatchInput,
  TakeWatchOutput,
} from '@rideo/shared';
import { plural } from '@rideo/shared';

/**
 * AI review tasks of the mock (docs/design/ai-review.md#mock-gateway): deterministic answers from the input, so tests
 * follow generate → review → revise → review → gate, a take watched whole and the cast reviewed.
 */

/** Words that put a crowd in a scene, which an AI video model cannot keep. */
export const CROWD = /\b(crowds?|tourists|onlookers|spectators|bystanders)\b/gi;
/** A frame the reviewer cannot read. */
const BLURRY = /\bblurry\b/i;
/** A take whose motion breaks, so tests see the whole-take watch retry it. */
const MOTION_GLITCH = /\bmotion glitch\b/i;
/** A character whose references do not match each other, so tests see the cast review draw them again. */
const INCONSISTENT = /\binconsistent\b/i;
/** A shot staged against its plan, so tests see the previz review restage it (docs/design/previz.md#the-review). */
const MISSTAGED = /\bmisstaged\b/i;
/** A previz shot whose plan says "misframed" and whose camera is not a medium is revised to one, in words only. */
const MISFRAMED = /\bmisframed\b/i;
/** A previz shot whose plan says "misfaced" is revised to its cast at the right facing left, words and layout. */
const MISFACED = /\bmisfaced\b/i;
/** A shot by the pine: the mock's blocking adds the pine as a set piece and a look up at it. */
const BY_THE_PINE = /\bby the pine\b/i;
/** Words of an action that move someone during the shot. */
const MOVING = /\b(walks?|walking|runs?|running|steps?|crosses|heads?)\b/i;

const SCREENPLAY_DIMENSIONS = [
  'story',
  'character',
  'dialogue',
  'pacing',
  'visual',
  'continuity',
  'feasibility',
  'brief',
];
const STORYBOARD_DIMENSIONS = [
  'composition',
  'continuity',
  'character',
  'coverage',
  'storytelling',
  'feasibility',
  'pacing',
];

const PREVIZ_DIMENSIONS = [
  'staging',
  'composition',
  'continuity',
  'coverage',
  'storytelling',
  'pacing',
  'feasibility',
];

const scoresOf = (dims: string[], value: number) => Object.fromEntries(dims.map((d) => [d, value]));

/** `screenplay.review`: a scene with a crowd or more than three characters cannot be filmed (critical). */
export function screenplayReview(input: ScreenplayReviewInput): StageReviewOutput {
  const scores = scoresOf(SCREENPLAY_DIMENSIONS, 8);
  const issues: StageReviewOutput['issues'] = [];
  const recommendations: StageReviewOutput['recommendations'] = [];
  for (const s of input.screenplay.scenes) {
    const crowd = `${s.action} ${s.summary}`.match(CROWD);
    if (!crowd && s.characters.length <= 3) continue;
    scores.feasibility = 3;
    const title = crowd
      ? `Scene ${s.number} needs a crowd`
      : `Scene ${s.number} has ${s.characters.length} characters`;
    issues.push({
      scene: s.number,
      dimension: 'feasibility',
      severity: 'critical',
      title,
      detail: 'An AI video model cannot keep many people in a shot.',
    });
    recommendations.push({
      scene: s.number,
      dimension: 'feasibility',
      priority: 1,
      title: `Keep scene ${s.number} to its cast`,
      detail: 'Tell the scene with the named characters only.',
      action: {
        kind: 'revise_scene',
        instruction: `Remove the ${crowd ? crowd[0].toLowerCase() : 'extra characters'}: the scene plays with the cast only.`,
      },
    });
  }
  return {
    scores,
    summary: `${input.screenplay.title}: ${plural(input.screenplay.scenes.length, 'scene')} reviewed, ${plural(issues.length, 'problem')}.`,
    strengths: ['A clear premise.'],
    issues,
    recommendations: [
      ...recommendations,
      {
        dimension: 'story',
        priority: 3,
        title: 'Plant the ending earlier',
        detail: 'Show the object that resolves the story in the first scene.',
        action: { kind: 'note' },
      },
    ],
  };
}

/** `screenplay.revise`: the named scenes without their crowd, three characters at most. */
export function screenplayRevise(input: ScreenplayReviseInput): ScreenplayReviseOutput {
  const scenes: ScreenplayReviseOutput['scenes'] = [];
  for (const i of input.instructions) {
    if (!i.scene) continue;
    const s = input.screenplay.scenes[i.scene - 1];
    if (!s) continue;
    scenes.push({
      number: i.scene,
      beatIndex: undefined,
      heading: s.heading,
      location: s.location,
      timeOfDay: s.timeOfDay,
      continuity: s.continuity || 'Morning, clear sky; everyone wears their usual clothes.',
      summary: s.summary.replace(CROWD, 'the quiet').trim(),
      action: s.action.replace(CROWD, 'the quiet').trim(),
      dialogue: s.dialogue.map((d) => ({ ...d, parenthetical: undefined })),
      characters: s.characters.slice(0, 3),
      props: s.props,
      estDurationSec: s.estDurationSec,
    });
  }
  return { scenes, outline: [], locations: [], props: [] };
}

/** `storyboard.review`: a missing or blurry frame is redrawn; the rest scores 8. */
export function storyboardReview(input: StoryboardSceneReviewInput, frames: number): StageReviewOutput {
  const scores = scoresOf(STORYBOARD_DIMENSIONS, 8);
  const issues: StageReviewOutput['issues'] = [];
  const recommendations: StageReviewOutput['recommendations'] = [];
  for (const s of input.shots) {
    const blurry = BLURRY.test(s.description);
    if (s.frame === 'attached' && !blurry) continue;
    scores.composition = 3;
    issues.push({
      shot: s.index,
      dimension: 'composition',
      severity: 'major',
      title: blurry ? `${s.label} is blurry` : `${s.label} has no frame`,
      detail: 'The frame does not show the shot.',
    });
    recommendations.push({
      shot: s.index,
      dimension: 'composition',
      priority: 1,
      title: `Draw ${s.label} again`,
      detail: 'A sharp frame of the shot as described.',
      action: {
        kind: 'redraw_board',
        description: s.description.replace(BLURRY, 'sharp').trim(),
      },
    });
  }
  return {
    scores,
    summary: `Scene ${input.scene.number}: ${plural(input.shots.length, 'shot')}, ${plural(frames, 'frame')}.`,
    strengths: ['Readable staging.'],
    issues,
    recommendations,
  };
}

/** `take.watch`: a take passes unless its shot says "motion glitch" (a critical morph). */
export function takeWatch(input: TakeWatchInput, watched: boolean): TakeWatchOutput {
  const glitch = MOTION_GLITCH.test(`${input.shot.description} ${input.shot.action}`);
  return {
    fix: glitch ? 'every figure keeps its shape and size from the first frame to the last' : '',
    overall: glitch ? 3 : 8,
    motion: glitch ? 0.2 : 0.9,
    physics: 0.85,
    action: watched ? 0.9 : 0.6,
    camera: 0.85,
    identity: 0.9,
    others: [],
    issues: glitch
      ? [
          {
            time: Math.min(input.durationSec, 2),
            severity: 'critical',
            title: 'The figure morphs mid-shot',
            detail: 'Watched whole: the body melts and reforms between the frames.',
          },
        ]
      : [],
  };
}

/** `cast.review`: a cast passes; a character whose identity says "inconsistent" gets its references drawn again. */
export function castReview(input: CastReviewInput, references: number): StageReviewOutput {
  const subject = input.subject;
  const text = subject.kind === 'character' ? `${subject.identity} ${subject.wardrobe}` : subject.description;
  const bad = INCONSISTENT.test(text) && subject.kind === 'character';
  const who = subject.kind === 'character' ? { character: subject.name } : { element: subject.name };
  return {
    scores: {
      likeness: references ? 8 : 3,
      consistency: bad ? 3 : 8,
      distinct: 8,
      clarity: 8,
      style: 8,
    },
    summary: `${subject.name}: ${plural(references, 'reference')} reviewed.`,
    strengths: references ? [`${subject.name} reads clearly.`] : [],
    issues: bad
      ? [
          {
            ...who,
            dimension: 'consistency',
            severity: 'critical',
            title: `${subject.name}'s views do not match`,
            detail: 'The face and the outfit change from view to view.',
          },
        ]
      : [],
    recommendations: bad
      ? [
          {
            ...who,
            dimension: 'consistency',
            priority: 1,
            title: `Draw ${subject.name} again`,
            detail: 'One face and one outfit in every view.',
            action: { kind: 'regenerate_refs', instruction: 'the same face and outfit in every view' },
          },
        ]
      : [],
  };
}

const SIDE_X: Record<string, number> = { left: -1.2, centre: 0, right: 1.2 };
const FACING_DEG: Record<string, number> = { left: -90, right: 90, camera: 0, away: 180 };

/**
 * `previz.block`: everyone on the mark their planned layout gives (left −1.2 m, centre 0, right 1.2 m, facing as
 * planned); someone whose shot's action walks, runs or crosses walks 1 m to the right. A shot a note names (a review's
 * fix, the desk's check of the last blocking) is staged 0.5 m further right.
 */
export function previzBlock(input: PrevizBlockInput): PrevizBlockOutput {
  // a shot "by the pine" gets the pine as a set piece, and its first member looks up at it after a second
  const pine = input.shots.some((s) => BY_THE_PINE.test(s.description));
  return {
    pieces: pine
      ? [
          {
            label: 'pine tree',
            model: 'pine_tree',
            x: 2,
            z: -2,
            width: 1.5,
            depth: 1.5,
            height: 8,
            rotationDeg: 0,
          },
        ]
      : [],
    shots: input.shots.map((s) => ({
      shot: s.label,
      marks: s.characters.map((name, i) => {
        const planned = s.layout.find((l) => l.name === name);
        const named = input.notes.some((n) => new RegExp(`\\b${s.label}\\b`).test(n));
        const x =
          (planned ? (SIDE_X[planned.side] ?? 0) : (i - (s.characters.length - 1) / 2) * 1.2) +
          (named ? 0.5 : 0);
        const moving = MOVING.test(s.action);
        return {
          name,
          x,
          z: 0,
          facingDeg: planned ? (FACING_DEG[planned.facing] ?? 0) : 0,
          pose: moving ? 'walk' : 'stand',
          toX: moving ? x + 1 : null,
          toZ: moving ? 0 : null,
          beats:
            i === 0 && BY_THE_PINE.test(s.description)
              ? [{ atSec: 1, pose: 'look_up', facingDeg: null, faceTo: null, lookAt: 'pine tree' }]
              : [],
        };
      }),
    })),
    props: [],
    notes: `Scene ${input.scene.number}: everyone where the plan puts them.`,
  };
}

/** `previz.review`: a shot whose plan says "misstaged" is restaged until a note names it; the rest scores 8. */
export function previzReview(input: PrevizSceneReviewInput, strips: number): StageReviewOutput {
  const scores = scoresOf(PREVIZ_DIMENSIONS, 8);
  const issues: StageReviewOutput['issues'] = [];
  const recommendations: StageReviewOutput['recommendations'] = [];
  for (const s of input.shots) {
    const missing = s.strip !== 'attached';
    const misstaged = MISSTAGED.test(s.description) && !input.notes.some((n) => n.includes(s.label));
    if (!missing && !misstaged && MISFRAMED.test(s.description) && !/^medium\b/.test(s.camera)) {
      scores.composition = 4;
      issues.push({
        shot: s.index,
        dimension: 'composition',
        severity: 'major',
        title: `${s.label} is not the planned medium`,
        detail: 'The plan asks for a medium.',
      });
      // the new words lead with the framing and the action gives none; a plan whose words already lead with it
      // gets a revision that leaves them
      const led = /^locked-off 35 mm medium\b/i.test(s.description);
      recommendations.push({
        shot: s.index,
        dimension: 'composition',
        priority: 1,
        title: `Frame ${s.label} as a medium`,
        detail: 'A medium, as planned.',
        action: led
          ? { kind: 'revise_shot' }
          : {
              kind: 'revise_shot',
              description: `Locked-off 35 mm medium of ${s.label}, as planned (misframed).`,
            },
      });
      continue;
    }
    if (!missing && !misstaged && MISFACED.test(s.description) && s.characters.length) {
      scores.staging = 5;
      issues.push({
        shot: s.index,
        dimension: 'staging',
        severity: 'major',
        title: `${s.label} faces the wrong way`,
        detail: 'The plan turns them to the left.',
      });
      // the new words and the layout they give (docs/design/previz.md#the-review)
      recommendations.push({
        shot: s.index,
        dimension: 'staging',
        priority: 1,
        title: `Turn ${s.label} to face left`,
        detail: 'At frame right, facing left.',
        action: {
          kind: 'revise_shot',
          description: `${s.description.replace(MISFACED, 'turned')} At frame right, facing frame left.`,
          layout: s.characters.map((name) => ({ name, side: 'right' as const, facing: 'left' as const })),
        },
      });
      continue;
    }
    if (!missing && !misstaged) continue;
    scores.staging = 3;
    issues.push({
      shot: s.index,
      dimension: 'staging',
      severity: 'major',
      title: missing ? `${s.label} has no previz` : `${s.label} is not staged as planned`,
      detail: 'The clay figures do not stand where the plan puts them.',
    });
    recommendations.push({
      shot: s.index,
      dimension: 'staging',
      priority: 1,
      title: `Stage ${s.label} again`,
      detail: 'Everyone where the plan puts them.',
      action: { kind: 'restage_scene', instruction: `Stage ${s.label} as its plan says.` },
    });
  }
  return {
    scores,
    summary: `Scene ${input.scene.number}: ${plural(input.shots.length, 'shot')}, ${plural(strips, 'strip')}.`,
    strengths: ['Readable geography.'],
    issues,
    recommendations,
  };
}
