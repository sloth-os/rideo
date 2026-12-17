import type { MediaRef } from '../schemas/common';
import type { AudioItem } from '../schemas/timeline';
import { FREESOUND_MAX_COPIES } from './schema';

/**
 * Where a placed sound plays (docs/design/freesound.md#import-and-place): one item, a part of the sound, or copies of
 * the part laid end to end with equal-power crossfades to fill a length. Pure, so the service and the tests agree.
 */

export interface PlacementInput {
  /** Seconds on the cut. */
  at: number;
  /** The sound's length. */
  durationSec: number;
  in?: number;
  out?: number;
  lengthSec?: number;
  fill?: boolean;
  fadeIn?: number;
  fadeOut?: number;
}

export interface PlacementPiece {
  start: number;
  in: number;
  out: number;
  fadeIn?: number;
  fadeOut?: number;
  /** A crossfade between copies: equal-power fades. */
  crossfade: boolean;
}

export class PlacementError extends Error {}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
/** The shortest part worth placing. */
const MIN_PART = 0.05;

/** Fades that fit an item: each at most the item, the two together at most the item. */
function fitFades(len: number, fadeIn?: number, fadeOut?: number): { fadeIn?: number; fadeOut?: number } {
  let fi = fadeIn ? Math.min(fadeIn, len, 30) : 0;
  let fo = fadeOut ? Math.min(fadeOut, len, 30) : 0;
  if (fi + fo > len) {
    const k = len / (fi + fo);
    fi *= k;
    fo *= k;
  }
  return { ...(fi > 0 ? { fadeIn: r6(fi) } : {}), ...(fo > 0 ? { fadeOut: r6(fo) } : {}) };
}

export function placementPieces(p: PlacementInput): PlacementPiece[] {
  const start = Math.max(0, p.at);
  const inS = Math.min(Math.max(0, p.in ?? 0), p.durationSec);
  const outS = Math.min(p.out ?? p.durationSec, p.durationSec);
  const part = outS - inS;
  if (!(part >= MIN_PART)) throw new PlacementError('the part of the sound to place is empty');
  const one = (len: number): PlacementPiece[] => [
    {
      start: r6(start),
      in: r6(inS),
      out: r6(inS + len),
      ...fitFades(len, p.fadeIn, p.fadeOut),
      crossfade: false,
    },
  ];
  const length = p.lengthSec;
  if (length === undefined || length <= part + 1e-6) return one(length === undefined ? part : length);
  if (!p.fill) return one(part);
  const xf = Math.min(1, part / 4);
  const step = part - xf;
  const copies = 1 + Math.ceil((length - part) / step - 1e-9);
  if (copies > FREESOUND_MAX_COPIES)
    throw new PlacementError(
      `filling ${length.toFixed(1)} s with a ${part.toFixed(1)} s sound takes ${copies} copies; at most ${FREESOUND_MAX_COPIES}`,
    );
  const pieces: PlacementPiece[] = [];
  for (let k = 0; k < copies; k++) {
    const s = start + k * step;
    const last = k === copies - 1;
    const len = last ? start + length - s : part;
    const fades = fitFades(len, k === 0 ? p.fadeIn : xf, last ? p.fadeOut : xf);
    pieces.push({ start: r6(s), in: r6(inS), out: r6(inS + len), ...fades, crossfade: true });
  }
  return pieces;
}

/** The audio items of the pieces: the sound's media and resource, its name, the clip gain. */
export function placementItems(
  pieces: PlacementPiece[],
  source: { media: MediaRef; resourceId: string; label: string; gainDb?: number },
  newItemId: () => string,
): AudioItem[] {
  return pieces.map((piece) => {
    const audio = {
      ...(source.gainDb ? { gainDb: source.gainDb } : {}),
      ...(piece.crossfade ? { fadeCurve: 'equal_power' as const } : {}),
    };
    return {
      id: newItemId(),
      kind: 'audio' as const,
      source: { type: 'media' as const, media: source.media, resourceId: source.resourceId },
      start: piece.start,
      in: piece.in,
      out: piece.out,
      volume: 1,
      ...(piece.fadeIn ? { fadeIn: piece.fadeIn } : {}),
      ...(piece.fadeOut ? { fadeOut: piece.fadeOut } : {}),
      label: source.label.slice(0, 200),
      ...(Object.keys(audio).length ? { audio } : {}),
    };
  });
}
