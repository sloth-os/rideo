import { getLayerParam, getMasterParam, layerSpec } from './edit';
import { MASTER_PARAMS, type NumberParam, SOURCE_INFO, SOURCE_PARAMS, type SourceKind } from './params';
import type { SoundDesign } from './schema';

/**
 * What the audio-visual model gets to review a sound (docs/design/sound-design.md#review-by-the-audio-visual-model-and-re-edit):
 * the sound (its intent, its layers with their values), where it plays, and the parameters it may change.
 */
export interface SoundReviewInput {
  sound: {
    name: string;
    intent: string;
    durationSec: number;
    layers: {
      id: string;
      name: string;
      source: string;
      approach: string;
      start: number;
      duration: number;
      /** Values by parameter key; a curve as `{curve: [min, max]}`. */
      values: Record<string, number | string | { curve: [number, number] }>;
    }[];
    master: Record<string, number>;
  };
  /** Where it plays: the time in the cut and the video, and the shot under it; null when heard alone. */
  placement: {
    at: number;
    /** Seconds into the review video where the sound starts. */
    videoAt: number;
    shot: { description: string; action: string } | null;
  } | null;
  /** What an edit may change: `{layer, param}` with the range (a layer's id, or `master`). */
  parameters: { layer: string; param: string; label: string; min: number; max: number; unit: string }[];
}

const summaryOf = (v: unknown): number | string | { curve: [number, number] } | undefined => {
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (v && typeof v === 'object' && Array.isArray((v as { points?: unknown }).points)) {
    const vs = (v as { points: { v: number }[] }).points.map((p) => p.v);
    return { curve: [Math.min(...vs), Math.max(...vs)] };
  }
  return undefined;
};

/** The parameters of a layer an edit may change: its source's numbers and its shaping's (cutoff only with a filter). */
function editable(kind: SourceKind, hasFilter: boolean): NumberParam[] {
  const own = SOURCE_PARAMS[kind].filter((p): p is NumberParam => p.kind === 'number');
  const shaping = ['gainDb', 'pan', 'cutoff', 'resonance', 'drive', 'attack', 'release']
    .filter((k) => hasFilter || (k !== 'cutoff' && k !== 'resonance'))
    .map((k) => layerSpec(kind, k)!)
    .filter(Boolean);
  return [...own, ...shaping];
}

/** The reviewer's brief for a design and where it plays. */
export function soundReviewInput(
  design: Pick<SoundDesign, 'name' | 'intent' | 'durationSec' | 'layers' | 'master'>,
  placement: SoundReviewInput['placement'],
): SoundReviewInput {
  const parameters: SoundReviewInput['parameters'] = [];
  const layers = design.layers.map((l) => {
    const kind = l.source.kind as SourceKind;
    const values: SoundReviewInput['sound']['layers'][number]['values'] = {};
    for (const spec of SOURCE_PARAMS[kind]) {
      const v = summaryOf(l.source[spec.key] ?? spec.default);
      if (v !== undefined) values[spec.key] = v;
    }
    for (const spec of editable(kind, !!l.filter)) {
      if (!(spec.key in values)) {
        const v = summaryOf(getLayerParam(l, spec.key) ?? spec.default);
        if (v !== undefined) values[spec.key] = v;
      }
      parameters.push({
        layer: l.id,
        param: spec.key,
        label: spec.label,
        min: spec.min,
        max: spec.max,
        unit: spec.unit ?? '',
      });
    }
    return {
      id: l.id,
      name: l.name,
      source: SOURCE_INFO[kind].label,
      approach: SOURCE_INFO[kind].approach,
      start: l.start,
      duration: l.duration,
      values,
    };
  });
  const master: Record<string, number> = {};
  for (const spec of MASTER_PARAMS) {
    master[spec.key] = getMasterParam(design, spec.key) ?? spec.default;
    parameters.push({
      layer: 'master',
      param: spec.key,
      label: spec.label,
      min: spec.min,
      max: spec.max,
      unit: spec.unit ?? '',
    });
  }
  return {
    sound: {
      name: design.name,
      intent: design.intent ?? '',
      durationSec: design.durationSec,
      layers,
      master,
    },
    placement,
    parameters,
  };
}
