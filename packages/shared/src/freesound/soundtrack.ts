import type { ProjectDocs } from '../schemas/documents';
import type { Resource } from '../schemas/resource';
import type { AudioRole, Ducking, Item, Timeline, Track } from '../schemas/timeline';
import { AMBIENCE_TRACK_ID, DIALOGUE_TRACK_ID, itemEnd, primaryTrack, trackRole } from '../timeline/ops';
import { licenseShort } from './license';

/**
 * The soundtrack of a cut as an agent reads it (docs/design/freesound.md#agents-tools-a-resource-and-a-prompt): every
 * sounding item with its stem, times, source and credit; each scene's span and what sounds in it; the gaps.
 */

export type SoundSource =
  | 'take'
  | 'dialogue'
  | 'generated'
  | 'stock'
  | 'synthesized'
  | 'upload'
  | 'library'
  | 'url'
  | 'inbox'
  | 'media';

export interface SoundtrackItem {
  id: string;
  trackId: string;
  stem: AudioRole;
  /** Ambience items: the Ambience track's (an effects stem). */
  ambience: boolean;
  start: number;
  end: number;
  label: string | null;
  source: SoundSource;
  resourceId: string | null;
  /** `<name> by <author> (CC BY 4.0)` for a stock sound. */
  credit: string | null;
  gainDb: number | null;
  volume: number;
  /** Its track is muted or silent, or the item is. */
  silent: boolean;
}

export interface SoundtrackScene {
  id: string;
  index: number;
  heading: string;
  start: number;
  end: number;
  dialogue: number;
  effects: number;
  ambience: number;
  music: number;
}

export interface SoundtrackGap {
  kind: 'music' | 'effects';
  start: number;
  end: number;
  sceneId: string | null;
}

export interface SoundtrackSummary {
  durationSec: number;
  tracks: {
    id: string;
    name: string;
    kind: Track['kind'];
    stem: AudioRole | null;
    items: number;
    muted: boolean;
  }[];
  items: SoundtrackItem[];
  scenes: SoundtrackScene[];
  gaps: SoundtrackGap[];
  ducking: Ducking | null;
}

/** Stretches without music shorter than this are not gaps. */
export const SOUNDTRACK_GAP_SEC = 2;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

function sourceOf(item: Exclude<Item, { kind: 'text' }>, track: Track, resources: Record<string, Resource>) {
  if (item.source.type === 'take') return 'take' as const;
  if (track.id === DIALOGUE_TRACK_ID || item.source.media.path.startsWith('media/dialogue/'))
    return 'dialogue' as const;
  const resource = item.source.resourceId ? resources[item.source.resourceId] : undefined;
  if (!resource) return 'media' as const;
  if (resource.credit || resource.origin === 'stock') return 'stock' as const;
  return resource.origin;
}

/** Overlap of two spans. */
const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

export function soundtrackSummary(
  docs: Pick<ProjectDocs, 'timeline' | 'resources' | 'clips' | 'screenplay'>,
): SoundtrackSummary {
  const t: Timeline | null | undefined = docs.timeline;
  if (!t) return { durationSec: 0, tracks: [], items: [], scenes: [], gaps: [], ducking: null };
  const primary = primaryTrack(t);
  const items: SoundtrackItem[] = [];
  let duration = 0;
  for (const track of t.tracks) {
    if (track.kind === 'text') continue;
    const stem = trackRole(track);
    if (!stem) continue;
    for (const item of track.items) {
      if (item.kind === 'text') continue;
      duration = Math.max(duration, itemEnd(item));
      // Overlays' own sound plays too; the primary track's is the production sound
      const source = sourceOf(item, track, docs.resources);
      const resource =
        item.source.type === 'media' && item.source.resourceId
          ? docs.resources[item.source.resourceId]
          : undefined;
      const credit = resource?.credit
        ? `${resource.credit.name} by ${resource.credit.author} (${licenseShort(resource.credit.license)})`
        : null;
      items.push({
        id: item.id,
        trackId: track.id,
        stem,
        ambience: track.id === AMBIENCE_TRACK_ID,
        start: r3(item.start),
        end: r3(itemEnd(item)),
        label: item.label ?? null,
        source,
        resourceId: item.source.type === 'media' ? (item.source.resourceId ?? null) : null,
        credit,
        gainDb: item.audio?.gainDb ?? null,
        volume: item.volume ?? 1,
        silent: !!track.muted || track.volume === 0 || (item.volume ?? 1) === 0,
      });
    }
  }
  items.sort((a, b) => a.start - b.start || a.trackId.localeCompare(b.trackId));

  // Scenes: the span of each scene's takes on the primary track
  const spans = new Map<string, { start: number; end: number }>();
  for (const item of primary.items) {
    if (item.kind !== 'video' || item.source.type !== 'take') continue;
    const sceneId = docs.clips[item.source.clipId]?.sceneId;
    if (!sceneId) continue;
    const s = spans.get(sceneId);
    spans.set(sceneId, {
      start: Math.min(s?.start ?? Number.POSITIVE_INFINITY, item.start),
      end: Math.max(s?.end ?? 0, itemEnd(item)),
    });
  }
  const sceneInfo = new Map((docs.screenplay?.scenes ?? []).map((s) => [s.id, s]));
  const sounding = items.filter((i) => !i.silent);
  const scenes: SoundtrackScene[] = [...spans.entries()]
    .map(([id, span]) => {
      const inside = sounding.filter((i) => overlap(i.start, i.end, span.start, span.end) >= 0.25);
      const info = sceneInfo.get(id);
      return {
        id,
        index: info?.index ?? -1,
        heading: info?.heading ?? '',
        start: r3(span.start),
        end: r3(span.end),
        dialogue: inside.filter((i) => i.stem === 'dialogue' && i.trackId !== primary.id).length,
        effects: inside.filter((i) => i.stem === 'effects' && !i.ambience).length,
        ambience: inside.filter((i) => i.ambience).length,
        music: inside.filter((i) => i.stem === 'music').length,
      };
    })
    .sort((a, b) => a.start - b.start);

  // Gaps: stretches without music, and scenes without effects or ambience
  const gaps: SoundtrackGap[] = [];
  const music = sounding
    .filter((i) => i.stem === 'music')
    .map((i) => [i.start, i.end] as const)
    .sort((a, b) => a[0] - b[0]);
  let cursor = 0;
  for (const [s, e] of music) {
    if (s - cursor >= SOUNDTRACK_GAP_SEC)
      gaps.push({ kind: 'music', start: r3(cursor), end: r3(s), sceneId: null });
    cursor = Math.max(cursor, e);
  }
  if (duration - cursor >= SOUNDTRACK_GAP_SEC)
    gaps.push({ kind: 'music', start: r3(cursor), end: r3(duration), sceneId: null });
  for (const scene of scenes)
    if (!scene.effects && !scene.ambience)
      gaps.push({ kind: 'effects', start: scene.start, end: scene.end, sceneId: scene.id });
  gaps.sort((a, b) => a.start - b.start || a.kind.localeCompare(b.kind));

  return {
    durationSec: r3(duration),
    tracks: t.tracks
      .filter((tr) => tr.kind !== 'text')
      .map((tr) => ({
        id: tr.id,
        name: tr.name,
        kind: tr.kind,
        stem: trackRole(tr),
        items: tr.items.length,
        muted: !!tr.muted,
      })),
    items,
    scenes,
    gaps,
    ducking: t.mix?.ducking ?? null,
  };
}
