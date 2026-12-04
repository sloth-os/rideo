import { describe, expect, it } from 'vitest';
import {
  BASE_NEGATIVE,
  clampDuration,
  compileKeyframeRequest,
  compileReferenceRequest,
  compileShotPrompt,
  compileVideoRequest,
  framingLedWith,
  identityFragment,
  ProjectSettingsSchema,
  sceneLine,
  selectReferences,
  shotSeed,
  withoutQuotedLines,
} from '../src';
import * as f from '../src/testing/fixtures';

const settings = ProjectSettingsSchema.parse({ resolution: { width: 320, height: 180 } });

describe('prompt compiler (R3)', () => {
  it('renders identities in a fixed field order', () => {
    const mira = f.character();
    const text = identityFragment(mira);
    expect(text).toBe(
      'Mira: early 30s woman, East Asian, slender athletic build; face: oval face, high cheekbones, small scar through left eyebrow; hair: jet-black straight bob with blunt fringe; eyes: dark brown almond eyes; skin: light olive. Wearing: charcoal field jacket over a white t-shirt.',
    );
    expect(identityFragment(structuredClone(mira))).toBe(text);
  });

  it('is deterministic and embeds every character in shot order', () => {
    const mira = f.character();
    const jonah = f.character({ name: 'Jonah' });
    const shot = f.shot({ characterIds: [jonah.id, mira.id] });
    const ctx = { shot, characters: [jonah, mira], screenplay: f.screenplay(), settings };
    const p1 = compileShotPrompt(ctx, 'video');
    expect(p1).toBe(compileShotPrompt(ctx, 'video'));
    expect(p1.indexOf('Jonah:')).toBeLessThan(p1.indexOf('Mira:'));
    expect(p1).toContain('visual style: neo-noir, 35mm film grain');
    expect(p1).toContain('Action: She climbs, breathing hard.');
    expect(compileShotPrompt(ctx, 'keyframe')).not.toContain('Action:');
  });

  it('keeps identities when the prompt is overridden', () => {
    const mira = f.character();
    const shot = f.shot({ characterIds: [mira.id], promptOverride: 'Mira reads the letter by candlelight' });
    const p = compileShotPrompt({ shot, characters: [mira], screenplay: null, settings }, 'keyframe');
    expect(p).toContain('Mira reads the letter by candlelight.');
    expect(p).toContain('Mira: early 30s woman');
  });

  it('selects references by wardrobe then view, within the model budget', () => {
    const mira = f.character();
    const w2 = { id: mira.wardrobe[0]!.id.replace('wdr', 'wdr'), name: 'x', description: 'x' };
    mira.references = [
      f.reference({ view: 'profile' }),
      f.reference({ view: 'front', approved: false }),
      f.reference({ view: 'three_quarter' }),
      f.reference({ view: 'front', wardrobeId: 'wdr_0000000000other' }),
    ];
    void w2;
    const sel = selectReferences([mira], f.shot(), 4);
    expect(sel.needsSheet).toBe(false);
    expect(sel.perCharacter[0]!.refs.map((r) => r.view)).toEqual(['three_quarter', 'profile']);
    const crowd = [f.character(), f.character(), f.character()];
    expect(selectReferences(crowd, f.shot(), 2).needsSheet).toBe(true);
    expect(selectReferences(crowd, f.shot(), 6).perCharacter.every((p) => p.refs.length === 1)).toBe(true);
  });

  it('compiles keyframe and video requests with stable seeds and model limits', () => {
    const mira = f.character();
    const shot = f.shot({ characterIds: [mira.id], durationSec: 14 });
    const ctx = { shot, characters: [mira], screenplay: f.screenplay(), settings };
    const kf = compileKeyframeRequest(ctx, { referenceUris: ['data:a', 'data:b'], attempt: 0 });
    expect(kf.model).toBeUndefined();
    expect(kf.input).toHaveLength(3);
    expect(kf.parameters?.negative_prompt).toBe(BASE_NEGATIVE);
    expect(kf.parameters?.seed).toBe(shotSeed(shot, [mira], 0));
    expect(compileKeyframeRequest(ctx, { referenceUris: [], attempt: 1 }).parameters?.seed).not.toBe(
      kf.parameters?.seed,
    );
    const video = compileVideoRequest(ctx, {
      firstFrameUri: 'data:kf',
      referenceUris: ['data:a'],
      attempt: 0,
      model: 'mock-video-v1',
      limits: { max_duration_seconds: 10, min_duration_seconds: 2, supports_reference_image: false },
    });
    expect(video.model).toBe('mock-video-v1');
    expect(video.parameters?.duration_seconds).toBe(10);
    expect(video.input.map((p) => ('role' in p ? p.role : p.type))).toEqual(['text', 'first_frame']);
    expect(clampDuration(1, null)).toBe(4);
  });

  it('builds reference sheet requests', () => {
    const mira = f.character();
    const req = compileReferenceRequest(mira, 'profile', {
      screenplay: f.screenplay(),
      settings,
      baseImageUri: 'data:x',
    });
    expect((req.input[0] as { text: string }).text).toContain('side profile view');
    expect(req.input).toHaveLength(2);
    expect(req.parameters?.dimensions).toEqual({ width: 320, height: 320 });
  });

  it("adds a redraw's direction to a reference sheet request, and nothing without one", () => {
    const mira = f.character();
    const ctx = { screenplay: f.screenplay(), settings };
    const text = (direction?: string) =>
      (compileReferenceRequest(mira, 'front', { ...ctx, direction }).input[0] as { text: string }).text;
    expect(text('one matte black chin strap in every view')).toContain(
      'Direction: one matte black chin strap in every view.',
    );
    expect(text()).not.toContain('Direction:');
    expect(text('  ')).toBe(text());
  });
});

describe('the scene line quotes no dialogue (docs/design/continuity.md#prompts-version-2)', () => {
  it('says "a line" for a quoted line and keeps how it is said', () => {
    expect(
      withoutQuotedLines("Rosie says 'I want to see the sunset with you.' warmly, looking at Sammy."),
    ).toBe('Rosie says a line warmly, looking at Sammy.');
    expect(
      withoutQuotedLines("Rosie calls, 'Slow down! Let's be at the top by sunset.' and follows him."),
    ).toBe('Rosie calls, a line and follows him.');
    expect(withoutQuotedLines('He says "One step. Then one more step." under his breath.')).toBe(
      'He says a line under his breath.',
    );
    expect(withoutQuotedLines('She whispers “Monkeys over there!” and points.')).toBe(
      'She whispers a line and points.',
    );
  });

  it('leaves contractions, possessives and one-word names alone', () => {
    const text =
      "The pandas' boots stay dry; Rosie's hat is pink. Let's go, it's late. The sign reads 'blank'.";
    expect(withoutQuotedLines(text)).toBe(text);
  });

  it('quotes no line in a version 4 scene line, and leaves version 3 lines as they were', () => {
    const scene = {
      heading: 'EXT. MEADOW - MORNING',
      location: 'Trailhead Meadow',
      timeOfDay: 'morning',
      continuity: "Clear sky. A voice calls 'Wait for me!' from the pines.",
    };
    const v4 = sceneLine(scene, undefined, { cast: ['Sammy', 'Rosie'] });
    expect(v4).toBe('Scene: Trailhead Meadow, morning; Clear sky. A voice calls a line from the pines.');
    expect(sceneLine(scene, undefined)).toBe(
      "Scene: Trailhead Meadow, morning; Clear sky. A voice calls 'Wait for me!' from the pines.",
    );
  });
});

describe('the framing a shot description leads with', () => {
  it('is named within its first five words, the one named first, not one it says the shot is not', () => {
    expect(framingLedWith('Wide establishing frame from downstream, 24 mm.')).toBe('wide');
    expect(framingLedWith('Locked-off 35 mm medium of Sammy frozen at the crown.')).toBe('medium');
    expect(framingLedWith('Full-figure medium from the fern-bank side.')).toBe('medium');
    expect(framingLedWith('Medium full at panda eye height.')).toBe('medium');
    expect(framingLedWith('Chest-up single of Sammy on the deck.')).toBe('medium_close');
    expect(framingLedWith('Over-the-shoulder on Rosie from behind Sammy.')).toBe('over_shoulder');
    expect(framingLedWith('Medium close-up on Rosie.')).toBe('medium_close');
    expect(framingLedWith('Locked medium close, 80 mm, panda eye height.')).toBe('medium_close');
    expect(framingLedWith('Medium closer on the two.')).toBe('medium');
    expect(framingLedWith('Not a wide: a medium of the two.')).toBeNull();
    expect(framingLedWith('Not a wide, a medium of the two.')).toBe('medium');
    // further on, a word names nothing
    expect(framingLedWith('Rosie waits on the bank, a wide grin on her face.')).toBeNull();
    expect(framingLedWith('Sammy and Rosie at the sign.')).toBeNull();
  });
});
