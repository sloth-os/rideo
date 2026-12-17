import {
  effectiveKind,
  FREESOUND_KIND_SPECS,
  type FreesoundKind,
  type FreesoundPlaceInput,
  type FreesoundSort,
  type FreesoundSound,
} from '@rideo/shared';

/**
 * The Freesound tab's form and its requests (docs/design/freesound.md#in-the-studio): pure, so the unit tests check
 * what the tab sends.
 */

export interface FreesoundForm {
  query: string;
  kind: FreesoundKind;
  minSec: string;
  maxSec: string;
  sort: FreesoundSort;
  loopable: boolean;
}

export const EMPTY_FREESOUND_FORM: FreesoundForm = {
  query: '',
  kind: 'effect',
  minSec: '',
  maxSec: '',
  sort: 'relevance',
  loopable: false,
};

/** Results a page in the tab. */
export const FREESOUND_PAGE_SIZE = 12;

const number = (raw: string): number | null => {
  if (!raw.trim()) return null;
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** The search's query string: only what the form says, the project's licences applied by the server. */
export function freesoundSearchParams(
  form: FreesoundForm,
  projectId: string,
  page = 1,
): Record<string, string> {
  const out: Record<string, string> = {
    projectId,
    page: String(page),
    pageSize: String(FREESOUND_PAGE_SIZE),
  };
  if (form.query.trim()) out.query = form.query.trim();
  if (form.kind !== 'any') out.kind = form.kind;
  const min = number(form.minSec);
  const max = number(form.maxSec);
  if (min !== null && min >= 0) out.minSec = String(min);
  if (max !== null && max > 0) out.maxSec = String(max);
  if (form.sort !== 'relevance') out.sort = form.sort;
  if (form.loopable) out.loopable = 'true';
  return out;
}

export interface PlaceForm {
  at: string;
  length: string;
  fill: boolean;
  gainDb: string;
}

/** A level that sits a kind under dialogue: beds low, music under, effects as recorded. */
export const DEFAULT_GAIN_DB: Record<FreesoundKind, number> = {
  effect: 0,
  ambience: -18,
  music: -12,
  speech: -12,
  instrument: -6,
  any: 0,
};

export function placeFormFor(sound: FreesoundSound, kind: FreesoundKind, at = 0): PlaceForm {
  const k = effectiveKind(kind, sound.kind);
  const bed = k === 'ambience' || (k === 'music' && !!sound.loopable);
  return { at: String(at), length: bed ? '30' : '', fill: bed, gainDb: String(DEFAULT_GAIN_DB[k]) };
}

/** The place request of the form, or what is wrong with it. */
export function placeRequest(
  sound: FreesoundSound,
  kind: FreesoundKind,
  form: PlaceForm,
): { ok: true; body: FreesoundPlaceInput } | { ok: false; error: string } {
  const at = number(form.at);
  if (at === null || at < 0) return { ok: false, error: 'At: a time on the cut, in seconds' };
  const length = number(form.length);
  if (form.length.trim() && (length === null || length <= 0))
    return { ok: false, error: 'Length: seconds, more than 0' };
  if (form.fill && length === null) return { ok: false, error: 'Fill needs a length' };
  const gain = number(form.gainDb);
  if (form.gainDb.trim() && (gain === null || gain < -30 || gain > 30))
    return { ok: false, error: 'Gain: −30 to 30 dB' };
  const fill = form.fill && length !== null && length > sound.durationSec;
  return {
    ok: true,
    body: {
      soundId: sound.id,
      at,
      ...(kind !== 'any' ? { kind } : {}),
      ...(length !== null ? { lengthSec: length } : {}),
      ...(fill ? { fill: true, fadeIn: 1, fadeOut: 2 } : {}),
      ...(gain ? { gainDb: gain } : {}),
    },
  };
}

/** `0.4 s`, `16 s`, `1:35`. */
export function formatLength(sec: number): string {
  if (sec < 10) return `${Math.round(sec * 10) / 10} s`;
  if (sec < 60) return `${Math.round(sec)} s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec - m * 60);
  return s === 60 ? `${m + 1}:00` : `${m}:${String(s).padStart(2, '0')}`;
}

/** The track a sound of a kind goes on. */
export function trackFor(kind: FreesoundKind, sound: FreesoundSound): string {
  return FREESOUND_KIND_SPECS[effectiveKind(kind, sound.kind)].track.name;
}
