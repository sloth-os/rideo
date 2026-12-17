import { z } from 'zod';
import type { AudioRole } from '../schemas/timeline';
import { AMBIENCE_TRACK_ID, DEFAULT_TRACK_IDS, EFFECTS_TRACK_ID } from '../timeline/ops';

/**
 * What a sound is for (docs/design/freesound.md#kinds): one of Freesound's top-level categories of the Broad Sound
 * Taxonomy. A kind sets the search's category, the resource's role and the track a placed sound goes on.
 */

export const FREESOUND_KINDS = ['effect', 'ambience', 'music', 'speech', 'instrument', 'any'] as const;
export const FreesoundKindSchema = z.enum(FREESOUND_KINDS);
export type FreesoundKind = z.infer<typeof FreesoundKindSchema>;

export interface FreesoundTrack {
  id: string;
  name: string;
  role: AudioRole;
}

const EFFECTS: FreesoundTrack = { id: EFFECTS_TRACK_ID, name: 'Effects', role: 'effects' };
const AMBIENCE: FreesoundTrack = { id: AMBIENCE_TRACK_ID, name: 'Ambience', role: 'effects' };
const MUSIC: FreesoundTrack = { id: DEFAULT_TRACK_IDS.audio, name: 'Music', role: 'music' };

export interface FreesoundKindSpec {
  label: string;
  /** Freesound's top-level category; null: any. */
  category: string | null;
  /** The resource's role. */
  role: 'sfx' | 'music';
  track: FreesoundTrack;
  /** For agents and the kind select. */
  help: string;
}

export const FREESOUND_KIND_SPECS: Record<FreesoundKind, FreesoundKindSpec> = {
  effect: {
    label: 'Effects',
    category: 'Sound effects',
    role: 'sfx',
    track: EFFECTS,
    help: 'one sound event at a time: doors, steps, hits, vehicles, animals, machines, interface sounds',
  },
  ambience: {
    label: 'Ambiences',
    category: 'Soundscapes',
    role: 'sfx',
    track: AMBIENCE,
    help: 'beds of a place: nature, rooms, streets, crowds far off; long, often loopable',
  },
  music: {
    label: 'Music',
    category: 'Music',
    role: 'music',
    track: MUSIC,
    help: 'melodies, loops, drones and pieces; a tempo where Freesound measured one',
  },
  speech: {
    label: 'Voices',
    category: 'Speech',
    role: 'sfx',
    track: EFFECTS,
    help: 'walla, crowds, conversations, voices on a radio or processed',
  },
  instrument: {
    label: 'Instrument samples',
    category: 'Instrument samples',
    role: 'music',
    track: MUSIC,
    help: 'single notes and phrases of instruments: stingers, hits, pads',
  },
  any: { label: 'Any', category: null, role: 'sfx', track: EFFECTS, help: 'every category' },
};

/** The kind of a sound from Freesound's category name; null when it has none Rideo knows. */
export function kindOfCategory(category: string | null | undefined): FreesoundKind | null {
  if (!category) return null;
  const found = (Object.entries(FREESOUND_KIND_SPECS) as [FreesoundKind, FreesoundKindSpec][]).find(
    ([, spec]) => spec.category?.toLowerCase() === category.trim().toLowerCase(),
  );
  return found ? found[0] : null;
}

/** The kind a placed or imported sound is treated as: the one asked for, else its own category's, else an effect. */
export function effectiveKind(asked: FreesoundKind | undefined, own: FreesoundKind | null): FreesoundKind {
  if (asked && asked !== 'any') return asked;
  return own ?? 'effect';
}
