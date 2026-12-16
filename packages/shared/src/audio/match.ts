import { z } from 'zod';
import { IdSchema } from '../schemas/common';
import {
  type AudioItem,
  type AudioRole,
  AudioRoleSchema,
  type Timeline,
  type VideoItem,
} from '../schemas/timeline';
import { isOverlayTrack, primaryTrack, trackRole } from '../timeline/ops';
import { channelMatrix, eqFilters, fixed, panFilter, soundOf } from './clip';

/**
 * Loudness matching (docs/design/audio-editing.md#loudness-matching): each item's clip gain becomes the target minus
 * its measured loudness. The measurement reads the item's sound as the soundtrack hears it before its gain.
 */

/** Default targets per stem: dialogue at EBU R128's reference, music and effects a few LU under it. */
export const MATCH_TARGET_LUFS: Record<AudioRole, number> = { dialogue: -23, music: -26, effects: -26 };
/** The clip gain stays within ±30 dB. */
export const MATCH_MAX_DB = 30;
/** Quieter than this an item is silence: it is skipped. */
export const MATCH_SILENT_LUFS = -70;

export const AudioMatchInputSchema = z.object({
  /** The items to match; without them, every item whose sound is on `role`'s stem. */
  itemIds: z.array(IdSchema).min(1).max(500).optional(),
  role: AudioRoleSchema.optional(),
  targetLufs: z.number().min(-40).max(-5).optional(),
});
export type AudioMatchInput = z.infer<typeof AudioMatchInputSchema>;

export type MatchSkipReason = 'not_found' | 'no_sound' | 'muted' | 'locked' | 'silent';

export interface MatchPlan {
  items: { item: VideoItem | AudioItem; role: AudioRole; targetLufs: number }[];
  skipped: { itemId: string; reason: MatchSkipReason }[];
}

/** The clip gain that brings a measured loudness to the target, rounded to 0.1 dB within ±30 dB. */
export function matchGainDb(lufs: number, targetLufs: number): number {
  return Math.round(Math.min(MATCH_MAX_DB, Math.max(-MATCH_MAX_DB, targetLufs - lufs)) * 10) / 10;
}

/** Every item with a sound slot (video and audio items), with its track and the stem its sound is on. */
function soundItems(t: Timeline) {
  const out: { item: VideoItem | AudioItem; role: AudioRole; muted: boolean; locked: boolean }[] = [];
  const primary = primaryTrack(t);
  for (const track of t.tracks) {
    if (track.kind === 'text') continue;
    const role: AudioRole =
      track.id === primary.id
        ? (trackRole(track) ?? 'dialogue')
        : isOverlayTrack(t, track)
          ? (track.role ?? 'effects')
          : (trackRole(track) ?? 'effects');
    for (const item of track.items as (VideoItem | AudioItem)[])
      out.push({ item, role, muted: !!track.muted || (track.volume ?? 1) <= 0, locked: !!track.locked });
  }
  return out;
}

/** Whether an item has a sound of its own that plays. */
function hasSound(item: VideoItem | AudioItem): boolean {
  if (item.source.media.hasAudio === false || item.source.media.mime.startsWith('image/')) return false;
  if (item.kind === 'video' && (item.freeze || item.ramp)) return false;
  return true;
}

/** Which items a match measures, and which it skips with why. */
export function matchPlan(t: Timeline, input: AudioMatchInput): MatchPlan {
  const all = soundItems(t);
  const role = input.role ?? 'dialogue';
  const plan: MatchPlan = { items: [], skipped: [] };
  const chosen = input.itemIds
    ? input.itemIds.map((id) => all.find((x) => x.item.id === id) ?? id)
    : all.filter((x) => x.role === role && hasSound(x.item));
  for (const c of chosen) {
    if (typeof c === 'string') {
      plan.skipped.push({ itemId: c, reason: 'not_found' });
      continue;
    }
    const { item } = c;
    if (!hasSound(item)) plan.skipped.push({ itemId: item.id, reason: 'no_sound' });
    else if (c.locked) plan.skipped.push({ itemId: item.id, reason: 'locked' });
    else if (c.muted || item.volume <= 0 || (item.kind === 'video' && item.muted))
      plan.skipped.push({ itemId: item.id, reason: 'muted' });
    else plan.items.push({ item, role: c.role, targetLufs: input.targetLufs ?? MATCH_TARGET_LUFS[c.role] });
  }
  return plan;
}

/**
 * ffmpeg arguments that measure an item's sound before its gain (append nothing; read the log with
 * `parseIntegratedLoudness`): its range of the file it plays, at 48 kHz in stereo, through its EQ and matrix.
 */
export function loudnessMeasureArgs(item: VideoItem | AudioItem, inputPath: string): string[] {
  const sound = soundOf(item);
  const matrix = channelMatrix(item.audio);
  const filters = [
    'aresample=48000',
    'aformat=channel_layouts=stereo',
    ...eqFilters(item.audio?.eq),
    ...(matrix ? [panFilter(matrix)] : []),
    'ebur128',
  ];
  return [
    '-hide_banner',
    '-nostats',
    '-ss',
    fixed(sound.in, 6),
    '-t',
    fixed(Math.max(0.01, sound.out - sound.in), 6),
    '-i',
    inputPath,
    '-vn',
    '-af',
    filters.join(','),
    '-f',
    'null',
    '-',
  ];
}

/** The integrated loudness of `ebur128`'s last summary, or null when the log has none. */
export function parseIntegratedLoudness(log: string): number | null {
  const at = log.lastIndexOf('Integrated loudness:');
  if (at < 0) return null;
  const m = /I:\s+(-?(?:\d+(?:\.\d+)?|inf))\s+LUFS/.exec(log.slice(at));
  if (!m) return null;
  const v = m[1] === '-inf' ? Number.NEGATIVE_INFINITY : Number(m[1]);
  return Number.isNaN(v) ? null : v;
}
