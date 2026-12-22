import type { Character, Voice } from '../schemas/character';
import { voiceSpeakable } from '../schemas/character';
import type { GatewaySpeechRequest, ModelLimits, ModelLimitsEntry } from '../schemas/gateway';

/**
 * What the studio asks of mm-gateway's speech models (docs/design/dialogue.md#the-speech-model): which of them a
 * setting may use, what they can do, and the fields a line is sent with. The gateway refuses a control its model does
 * not take, so all of it follows from the limits it lists.
 */

/** The listed speech models a setting may use: every one with `auto`, else the model it names; never a retired one. */
export function speechModels(entries: readonly ModelLimitsEntry[], model: string): ModelLimitsEntry[] {
  return entries.filter((e) => (model === 'auto' || e.id === model) && e.limits?.lifecycle !== 'retired');
}

/** What a speech model does beside speaking. */
export interface SpeechAbilities {
  design: boolean;
  clone: boolean;
  words: boolean;
}

/** What at least one of the models does. */
export function speechAbilities(entries: readonly ModelLimitsEntry[]): SpeechAbilities {
  const any = (k: 'supports_voice_design' | 'supports_voice_cloning' | 'supports_word_timestamps') =>
    entries.some((e) => e.limits?.[k] === true);
  return {
    design: any('supports_voice_design'),
    clone: any('supports_voice_cloning'),
    words: any('supports_word_timestamps'),
  };
}

/** Seeds every provider takes (DashScope's end at 65,535). */
const SEED_RANGE = 65_536;

/** The controls of a spoken line its model takes; unknown limits get none, since a refused one fails the line. */
export function speechControls(
  limits: ModelLimits | null | undefined,
  line: {
    seed: number;
    /** The project's language (`en`, `en-GB`). */
    language?: string;
    /** How the voice sounds: only a preset is steered with it (a designed voice already is it). */
    instructions?: string;
  },
): Omit<GatewaySpeechRequest['parameters'], 'voice'> {
  const language = line.language?.split('-')[0]?.toLowerCase() ?? '';
  const languages = limits?.supported_languages ?? [];
  const speaks = /^[a-z]{2,3}$/.test(language) && (!languages.length || languages.includes(language));
  const instructions = line.instructions?.trim().slice(0, 1000);
  return {
    ...(limits?.supports_seed ? { seed: line.seed % SEED_RANGE } : {}),
    ...(limits?.supports_language && speaks ? { language } : {}),
    ...(limits?.supports_word_timestamps ? { timestamps: 'word' as const } : {}),
    ...(limits?.supports_instructions && instructions ? { instructions } : {}),
  };
}

/** What a voice is designed from: 20 to 500 characters fit every provider. */
export function voiceDesignText(description: string): string {
  const said = description.trim().replace(/\s+/g, ' ');
  const text = [...said].length >= 20 ? said : `${said || 'A natural'} speaking voice, clear and expressive`;
  return [...text].slice(0, 500).join('').trim();
}

/** What a voice reads in its preview has a length every provider takes. */
export const VOICE_PREVIEW_CHARS = { min: 100, max: 150 } as const;

/**
 * The text a designed voice speaks in its previews: the character's own lines first, padded to the shortest and cut
 * to the longest text every provider takes, at the end of a sentence or a word when one is there.
 */
export function voiceSampleText(c: Pick<Character, 'name'>, lines: readonly string[]): string {
  const { min, max } = VOICE_PREVIEW_CHARS;
  const parts = [
    ...lines.map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean),
    `My name is ${c.name}.`,
    'I have waited a long time to tell this story, and tonight I will tell it the way it happened.',
    'Listen closely; every word matters.',
  ];
  // Counted in characters, as the providers do, not in UTF-16 units
  let text: string[] = [];
  for (const part of parts) {
    if (text.length >= min) break;
    text = [...text, ...(text.length ? [' '] : []), ...part];
  }
  if (text.length <= max) return text.join('');
  const cut = text.slice(0, max);
  const ends = (test: (ch: string, next: string | undefined) => boolean) => {
    for (let i = cut.length - 1; i >= min - 1; i--) if (test(cut[i]!, text[i + 1])) return i + 1;
    return 0;
  };
  const end =
    ends((ch, next) => /[。！？]/.test(ch) || (/[.!?…]/.test(ch) && (next === undefined || next === ' '))) ||
    ends((_ch, next) => next === ' ') ||
    max;
  return cut.slice(0, end).join('');
}

/** Whether a chosen or offered voice can be used: TTS dialogue takes the gateway's own, other projects any. */
export function voiceUsable(v: Pick<Voice, 'provider' | 'voiceId'>, tts: boolean): boolean {
  return !tts || voiceSpeakable(v);
}

/** Whether a character has a voice chosen that can be used. */
export function voiceChosen(v: Voice, tts: boolean): boolean {
  return !!(v.voiceId || v.sample) && voiceUsable(v, tts);
}

/** Whether a character still needs voices designed: none chosen that can be used, and none to choose from. */
export function voiceWanted(v: Voice, tts: boolean): boolean {
  return !voiceChosen(v, tts) && !v.candidates.some((x) => voiceUsable(x, tts));
}
