import type { Resource } from '../schemas/resource';
import type { Timeline } from '../schemas/timeline';
import type { SoundDesign } from '../synth/schema';
import { licenseName, type StockCredit } from './license';

/**
 * The credits of a cut's stock sounds (docs/design/freesound.md#credits): every credited resource the cut plays, in
 * the order it first plays, once each, in Freesound's own attribution format. A sound design's bounce credits the
 * stock sounds its sample layers play.
 */

export interface CreditEntry extends StockCredit {
  /** Freesound's attribution text for it. */
  line: string;
  /** When it first plays on the cut. */
  firstAt: number;
}

/** `<name> by <author> -- <url> -- License: <licence with version>` (Freesound's `attribution_texts`). */
export function creditLine(c: StockCredit): string {
  return `${c.name} by ${c.author} -- ${c.url} -- License: ${licenseName(c.license)}`;
}

const keyOf = (c: StockCredit) => `${c.source}:${c.id}`;

/** The credits a resource carries: its own, or those of the stock sounds a bounced sound design plays. */
function creditsOf(
  resource: Resource | undefined,
  resources: Record<string, Resource>,
  sounds: Record<string, SoundDesign>,
): StockCredit[] {
  if (!resource) return [];
  if (resource.credit) return [resource.credit];
  const design = resource.synthesis ? sounds[resource.synthesis.soundId] : undefined;
  if (!design) return [];
  return design.layers.flatMap((layer) => {
    const src = layer.source as { kind: string; resourceId?: string };
    if (src.kind !== 'sample' || !src.resourceId) return [];
    const credit = resources[src.resourceId]?.credit;
    return credit ? [credit] : [];
  });
}

export function stockCredits(
  timeline: Timeline | null | undefined,
  resources: Record<string, Resource>,
  sounds: Record<string, SoundDesign> = {},
): CreditEntry[] {
  if (!timeline) return [];
  const first = new Map<string, { credit: StockCredit; at: number }>();
  for (const track of timeline.tracks)
    for (const item of track.items) {
      if (item.kind === 'text' || item.source.type !== 'media' || !item.source.resourceId) continue;
      for (const credit of creditsOf(resources[item.source.resourceId], resources, sounds)) {
        const key = keyOf(credit);
        const seen = first.get(key);
        if (!seen || item.start < seen.at) first.set(key, { credit, at: item.start });
      }
    }
  return [...first.values()]
    .sort((a, b) => a.at - b.at || a.credit.name.localeCompare(b.credit.name))
    .map(({ credit, at }) => ({
      ...credit,
      line: creditLine(credit),
      firstAt: Math.round(at * 1000) / 1000,
    }));
}

/** The credits as text to paste: a heading per source, then one line each; empty when there are none. */
export function creditsText(credits: readonly StockCredit[]): string {
  if (!credits.length) return '';
  return ['Sounds from Freesound (freesound.org):', ...credits.map(creditLine)].join('\n');
}
