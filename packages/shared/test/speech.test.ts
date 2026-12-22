import { describe, expect, it } from 'vitest';
import {
  type ModelLimits,
  type ModelLimitsEntry,
  ModelLimitsEntrySchema,
  speechAbilities,
  speechControls,
  speechModels,
  VOICE_PREVIEW_CHARS,
  voiceDesignText,
  voiceSampleText,
} from '../src';

const model = (id: string, limits: Record<string, unknown> = {}): ModelLimitsEntry =>
  ModelLimitsEntrySchema.parse({
    id,
    object: 'model',
    modality: 'audio',
    limits: { modality: 'audio', ...limits },
  });

describe('the speech models of a setting (docs/design/dialogue.md#the-speech-model)', () => {
  const maker = model('maker', {
    supports_voice_design: true,
    supports_voice_cloning: true,
    supports_word_timestamps: true,
  });
  const reader = model('reader', { supports_instructions: true });
  const gone = model('gone', { supports_voice_design: true, lifecycle: 'retired' });

  it('are every model with auto, else the one named, and never a retired one', () => {
    const ids = (setting: string) => speechModels([maker, reader, gone], setting).map((m) => m.id);
    expect(ids('auto')).toEqual(['maker', 'reader']);
    expect(ids('reader')).toEqual(['reader']);
    expect(ids('gone')).toEqual([]);
    expect(ids('unknown')).toEqual([]);
  });

  it('can do what one of them can', () => {
    expect(speechAbilities([maker, reader])).toEqual({ design: true, clone: true, words: true });
    expect(speechAbilities([reader])).toEqual({ design: false, clone: false, words: false });
    expect(speechAbilities([])).toEqual({ design: false, clone: false, words: false });
  });
});

describe('what a line is sent with (docs/design/dialogue.md#the-speech-model)', () => {
  const line = { seed: 70_000, language: 'en-GB', instructions: '  warm alto ' };
  const limits = (l: Partial<ModelLimits>) => model('m', l).limits;

  it('is only what its model declares, since the gateway refuses the rest', () => {
    expect(speechControls(limits({}), line)).toEqual({});
    // limits the gateway does not list: nothing it could refuse
    expect(speechControls(null, line)).toEqual({});
    expect(speechControls(undefined, line)).toEqual({});
    expect(
      speechControls(
        limits({
          supports_seed: true,
          supports_language: true,
          supports_word_timestamps: true,
          supports_instructions: true,
        }),
        line,
      ),
    ).toEqual({ seed: 70_000 - 65_536, language: 'en', timestamps: 'word', instructions: 'warm alto' });
  });

  it('names the language by its code, when the model speaks it', () => {
    const at = (language: string | undefined, supported_languages?: string[]) =>
      speechControls(limits({ supports_language: true, supported_languages }), { seed: 1, language })
        .language;
    expect(at('pt-BR')).toBe('pt');
    expect(at('ZH')).toBe('zh');
    expect(at('de', ['en', 'de'])).toBe('de');
    // a language it does not list is left for the model to hear in the text
    expect(at('fi', ['en', 'de'])).toBeUndefined();
    expect(at('English')).toBeUndefined();
    expect(at(undefined)).toBeUndefined();
  });

  it('steers with a description only when there is one, and not with a whole page', () => {
    const at = (instructions?: string) =>
      speechControls(limits({ supports_instructions: true }), { seed: 1, instructions }).instructions;
    expect(at()).toBeUndefined();
    expect(at('   ')).toBeUndefined();
    expect(at('x'.repeat(3000))).toHaveLength(1000);
  });
});

describe('what a voice is designed from (docs/design/dialogue.md#voice-of-a-character)', () => {
  const count = (text: string) => [...text].length;

  it('is the description, as long as every provider takes it: 20 to 500 characters', () => {
    expect(voiceDesignText('  A gravelly bass,\n worn by   salt and pipes.  ')).toBe(
      'A gravelly bass, worn by salt and pipes.',
    );
    expect(voiceDesignText('warm alto')).toBe('warm alto speaking voice, clear and expressive');
    expect(count(voiceDesignText(''))).toBeGreaterThanOrEqual(20);
    expect(count(voiceDesignText('x'.repeat(900)))).toBe(500);
    // characters, not UTF-16 units: a pair is never cut in half
    expect(voiceDesignText('🎙'.repeat(900))).toBe('🎙'.repeat(500));
  });

  it('is heard reading the character’s own lines, in a length every provider takes', () => {
    const { min, max } = VOICE_PREVIEW_CHARS;
    const said = (...lines: string[]) => voiceSampleText({ name: 'Mira' }, lines);
    const short = said('Who keeps sending these?');
    expect(short.startsWith('Who keeps sending these? My name is Mira.')).toBe(true);
    const cases = [
      said(),
      short,
      said('   ', 'Hm.'),
      said('x'.repeat(2000)),
      said('One day the sea will take the lamp, the stairs and me with them. '.repeat(20)),
      said('灯塔会一直亮着，直到最后一封信寄到。'.repeat(30)),
      said('🎙'.repeat(400)),
    ];
    for (const text of cases) {
      expect(count(text), text).toBeGreaterThanOrEqual(min);
      expect(count(text), text).toBeLessThanOrEqual(max);
    }
  });

  it('ends at the end of a sentence, else of a word', () => {
    const at = (line: string) => voiceSampleText({ name: 'Mira' }, [line]);
    // the first sentence ends within the range, the second after it
    const first = `${'The lamp turns and turns over the water, '.repeat(3)}and nobody comes.`;
    expect(count(first)).toBeLessThan(150);
    expect(at(`${first} Then one night a letter was lying on the stairs.`)).toBe(first);
    const words = at('lantern '.repeat(60));
    expect(words.endsWith('lantern')).toBe(true);
    // a point inside a number does not end a sentence
    const number = at(`${'a'.repeat(108)} 3.14 ${'b'.repeat(80)}`);
    expect(number.endsWith('3.')).toBe(false);
    expect(at('灯塔会一直亮着，直到最后一封信寄到。'.repeat(30)).endsWith('。')).toBe(true);
  });
});
