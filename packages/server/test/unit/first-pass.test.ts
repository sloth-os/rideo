import { rubricLines } from '@rideo/shared';
import { describe, expect, it } from 'vitest';
import { CAST_ANGLES, SYSTEM_PROMPTS, SYSTEM_PROMPTS_V2 } from '../../src/ai/tasks';
import { betterReading } from '../../src/jobs/handlers/keyframe';

/** One rubric for the maker and the reviewer (docs/design/first-pass.md#one-rubric-for-the-maker-and-the-reviewer). */
describe('makers aim at what their reviewers score', () => {
  it('writes every reviewer prompt from the rubric', () => {
    expect(SYSTEM_PROMPTS['screenplay.review']).toContain(rubricLines('screenplay'));
    expect(SYSTEM_PROMPTS['storyboard.review']).toContain(rubricLines('storyboard'));
    expect(SYSTEM_PROMPTS['cast.review']).toContain(rubricLines('cast'));
  });

  it('asks the cast reviewer for the same design across the angles, not the same picture', () => {
    const prompt = SYSTEM_PROMPTS['cast.review'];
    expect(prompt).toContain(CAST_ANGLES);
    expect(prompt).toContain('the same design seen from another camera');
    // Real drift is still drift, and a duplicate is still no second view
    expect(prompt).toContain('another colour, marking, garment or number of parts');
    expect(prompt).toContain('The same picture twice is not a second view.');
  });

  it("gives the writer the screenplay reviewer's rubric, the bar and what the video model cannot film", () => {
    for (const task of ['screenplay.generate', 'screenplay.extend'] as const) {
      const prompt = SYSTEM_PROMPTS_V2[task]!;
      expect(prompt).toContain('a script editor reviews it');
      expect(prompt).toContain('every dimension scores 8 or more');
      expect(prompt).toContain(rubricLines('screenplay', ['feasibility', 'continuity']).split('\n')[0]);
      expect(prompt).toContain('a rider and the animal ridden count as two');
      // The brief first: a hard moment is made filmable, never dropped
      expect(prompt).toContain('The brief comes first');
      expect(prompt).toContain('happens across a cut, with a visible before and after');
      // The writer's own fragile details (docs/design/first-pass.md#one-rubric-for-the-maker-and-the-reviewer)
      expect(prompt).toContain(
        'Thin, loose parts (a string, a strap, a tail, a loop) are never wrapped round',
      );
      expect(prompt).toContain('who carries each one, in which hand, or where it rests');
      expect(prompt).toContain('"video" is your input "video"');
    }
    // A written scene is reviewed on all eight; the extension's scenes on the seven that judge scenes
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain(rubricLines('screenplay'));
    expect(SYSTEM_PROMPTS_V2['screenplay.extend']).not.toContain('- pacing: the beats fit');
  });

  it("gives the shot planner the storyboard reviewer's rubric, without what only a drawing decides", () => {
    const prompt = SYSTEM_PROMPTS_V2['clip.plan']!;
    expect(prompt).toContain(
      rubricLines('storyboard', [
        'composition',
        'continuity',
        'coverage',
        'storytelling',
        'feasibility',
        'pacing',
      ]),
    );
    expect(prompt).not.toContain('- character: the cast looks like');
    expect(prompt).toContain('which way each one faces, and who holds which prop in which hand');
    expect(prompt).toContain('a line of six words needs a shot of four seconds');
  });

  it('asks the planner for one geography and the writer for a last pass over the weaknesses', () => {
    expect(SYSTEM_PROMPTS_V2['clip.plan']).toContain("Fix the scene's geography before the shots");
    expect(SYSTEM_PROMPTS_V2['clip.plan']).toContain('a reverse shot shows what was behind the first camera');
    expect(SYSTEM_PROMPTS_V2['clip.plan']).toContain('The video model moves one thing well at a time');
    expect(SYSTEM_PROMPTS_V2['clip.plan']).toContain('never plays as a row of locked-off pictures');
    expect(SYSTEM_PROMPTS_V2['clip.plan']).toContain(
      'its "description" already shows that pose, clear in a still picture',
    );
    expect(SYSTEM_PROMPTS_V2['clip.plan']).toContain('The shot before it ends with that pose begun');
    // The layout as data, which the desk's brief carries (docs/design/director-desk.md#following-the-shot-plan)
    expect(SYSTEM_PROMPTS_V2['clip.plan']).toContain('"layout": the first frame\'s layout as data');
    expect(SYSTEM_PROMPTS_V2['clip.plan']).toContain(
      'a shot in which someone walks somewhere lasts at least four seconds',
    );
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain('go through your screenplay moment by moment');
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain(
      'A prop that changes place or state between beats',
    );
    // A repeated event the brief asks for is shown more than once (fp17, fp20: "only one failed run")
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain('A repeated event the brief asks for');
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain('goes wrong in a new way');
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain('Every object a scene uses is in "props"');
    // Actions keep to the wind they state (fp21: a tail trailing against it, a walker pushed back by a tailwind)
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).toContain(
      'Every action keeps to the forces the continuity states',
    );
    expect(SYSTEM_PROMPTS_V2['screenplay.generate']).not.toContain('one attempt shown instead of several');
  });

  it('checks a reference against its subject and the views before it', () => {
    expect(SYSTEM_PROMPTS['reference.check']).toMatch(/^rideo-task: reference\.check/);
    expect(SYSTEM_PROMPTS['reference.check']).toContain('nothing added');
  });

  it("reads a frame beside the scene's opening frame for the place and the look only", () => {
    const reconcile = SYSTEM_PROMPTS['frame.reconcile']!;
    expect(reconcile).toContain('Compare only the place and the look of things');
    expect(reconcile).toContain('a landmark that moved, changed or is new to the place');
    expect(reconcile).toContain("a prop's state or place follow the shot, never the opening frame");
    // A landmark or the wind on the other side than the shot says is a reason to draw the frame again
    expect(reconcile).toContain('a landmark on the other side of the frame than the shot puts it');
    expect(reconcile).toContain('blowing against the wind the shot gives');
    expect(reconcile).toContain('the gesture the shot turns on missing or aimed elsewhere');
    expect(reconcile).toContain('a character missing a piece of their outfit');
    // What a string or strap joins (fp57: a kite string drawn into empty sky while the kite lay on the grass)
    expect(reconcile).toContain('what each string, rope or strap runs between');
    expect(reconcile).toContain(
      'a string, rope, lead or strap that does not join what it should or is one too many',
    );
    expect(reconcile).toContain('any letters or words in the picture');
  });

  it('leaves version 1 prompts as they were', () => {
    expect(SYSTEM_PROMPTS['screenplay.generate']).not.toContain('reviews it on these dimensions');
    expect(SYSTEM_PROMPTS['clip.plan']).not.toContain('reviews it on these dimensions');
  });
});

describe('the frame kept from its readings (docs/design/first-pass.md#frames-that-follow-their-shot)', () => {
  const reading = (conflicts: number, missing: number, redraw = true) => ({
    conflicts: Array.from({ length: conflicts }, (_, i) => `conflict ${i}`),
    missing: Array.from({ length: missing }, (_, i) => `thing ${i}`),
    redraw,
  });

  it('keeps a frame that draws a landmark imperfectly over one that leaves it out', () => {
    // The hiking film's opening wide: two conflicts about the mountain's look beat the one of a missing mountain
    expect(betterReading(reading(2, 0), reading(1, 1))).toBe(true);
    expect(betterReading(reading(1, 1), reading(2, 0))).toBe(false);
  });

  it('then a frame that needs no redraw, then the fewest conflicts; a tie keeps the earlier', () => {
    expect(betterReading(reading(3, 0, false), reading(1, 0, true))).toBe(true);
    expect(betterReading(reading(1, 0), reading(2, 0))).toBe(true);
    expect(betterReading(reading(2, 0), reading(2, 0))).toBe(false);
    // A reading from before the list existed counts as leaving nothing out
    expect(betterReading({ conflicts: ['a'], redraw: true } as never, reading(1, 1))).toBe(true);
  });

  it('asks the reading for what the frame leaves out', () => {
    expect(SYSTEM_PROMPTS['frame.reconcile']).toContain(
      '"missing": each person, prop or landmark the shot names',
    );
    expect(SYSTEM_PROMPTS['frame.reconcile']).toContain('"missing":[]');
  });
});
