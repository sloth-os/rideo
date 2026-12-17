import { z } from 'zod';
import type { Recording } from './engine';
import {
  clampParam,
  LAYER_PARAMS,
  MASTER_PARAMS,
  type NumberParam,
  SOURCE_INFO,
  SOURCE_PARAMS,
  type SourceKind,
  sourceParam,
} from './params';
import type { Automation, ParamValue, SoundDesign, SoundEdit, SoundLayer } from './schema';

/**
 * Reading and changing a design by flat parameter keys (docs/design/sound-design.md): the designer's controls, the
 * Perform pad and the reviewer's edits all address a layer's parameter (its source's, or its shaping's: gain, pan,
 * cutoff, resonance, envelope, drive, pitch) or the master's by key.
 */

const isCurve = (v: unknown): v is Automation =>
  !!v && typeof v === 'object' && Array.isArray((v as Automation).points);

/** A curve's mean value over its points' span (its only value when it has one point). */
export function curveMean(c: Automation): number {
  const p = c.points;
  if (p.length === 1) return p[0]!.v;
  let area = 0;
  let span = 0;
  for (let i = 1; i < p.length; i++) {
    const dt = p[i]!.t - p[i - 1]!.t;
    area += ((p[i]!.v + p[i - 1]!.v) / 2) * dt;
    span += dt;
  }
  return span > 0 ? area / span : p[0]!.v;
}

/** The number parameter a layer key names: its source's, or one of the shaping's. */
export function layerSpec(kind: SourceKind, key: string): NumberParam | undefined {
  const s = sourceParam(kind, key);
  if (s) return s.kind === 'number' ? s : undefined;
  return LAYER_PARAMS.find((p) => p.key === key);
}

/** A layer's parameter by key: a number, a curve, or undefined when the layer has none (no filter). */
export function getLayerParam(layer: SoundLayer, key: string): ParamValue | string | undefined {
  const kind = layer.source.kind as SourceKind;
  if (sourceParam(kind, key)) return layer.source[key] as ParamValue | string | undefined;
  switch (key) {
    case 'gainDb':
      return layer.gainDb;
    case 'pan':
      return layer.pan;
    case 'cutoff':
      return layer.filter?.cutoff;
    case 'resonance':
    case 'envAmount':
    case 'envDecay':
      return layer.filter?.[key];
    case 'drive':
      return layer.drive;
    case 'attack':
    case 'decay':
    case 'sustain':
    case 'release':
      return layer.amp?.[key];
    case 'pitchFrom':
      return layer.pitch?.from;
    case 'pitchTo':
      return layer.pitch?.to;
  }
  return undefined;
}

/** A layer with one parameter set (a number, a curve, or an option); the filter or pitch is made when missing. */
export function setLayerParam(layer: SoundLayer, key: string, value: ParamValue | string): SoundLayer {
  const kind = layer.source.kind as SourceKind;
  if (sourceParam(kind, key)) return { ...layer, source: { ...layer.source, [key]: value } };
  const n = value as number;
  const filter = layer.filter ?? {
    type: 'lowpass' as const,
    cutoff: 20000,
    resonance: 0.71,
    envAmount: 0,
    envDecay: 0.3,
  };
  const amp = layer.amp ?? { attack: 0.005, decay: 0.1, sustain: 1, release: 0.05 };
  switch (key) {
    case 'gainDb':
      return { ...layer, gainDb: value as ParamValue };
    case 'pan':
      return { ...layer, pan: value as ParamValue };
    case 'cutoff':
      return { ...layer, filter: { ...filter, cutoff: value as ParamValue } };
    case 'resonance':
    case 'envAmount':
    case 'envDecay':
      return { ...layer, filter: { ...filter, [key]: n } };
    case 'drive':
      return { ...layer, drive: n };
    case 'attack':
    case 'decay':
    case 'sustain':
    case 'release':
      return { ...layer, amp: { ...amp, [key]: n } };
    case 'pitchFrom':
      return { ...layer, pitch: { from: n, to: layer.pitch?.to ?? 0 } };
    case 'pitchTo':
      return { ...layer, pitch: { from: layer.pitch?.from ?? 0, to: n } };
  }
  return layer;
}

/** The master's parameter by key. */
export function getMasterParam(d: Pick<SoundDesign, 'master'>, key: string): number | undefined {
  switch (key) {
    case 'gainDb':
      return d.master.gainDb;
    case 'reverbMix':
      return d.master.reverb?.mix ?? 0;
    case 'reverbSize':
      return d.master.reverb?.size ?? 0.5;
    case 'reverbDamping':
      return d.master.reverb?.damping ?? 0.5;
  }
  return undefined;
}

export function setMasterParam<D extends Pick<SoundDesign, 'master'>>(d: D, key: string, value: number): D {
  const reverb = d.master.reverb ?? { mix: 0, size: 0.5, damping: 0.5 };
  switch (key) {
    case 'gainDb':
      return { ...d, master: { ...d.master, gainDb: value } };
    case 'reverbMix':
      return { ...d, master: { ...d.master, reverb: { ...reverb, mix: value } } };
    case 'reverbSize':
      return { ...d, master: { ...d.master, reverb: { ...reverb, size: value } } };
    case 'reverbDamping':
      return { ...d, master: { ...d.master, reverb: { ...reverb, damping: value } } };
  }
  return d;
}

/** A number edit of a parameter: a constant is replaced; a curve moves by the difference from its mean. */
function edited(current: ParamValue | string | undefined, value: number, spec: NumberParam): ParamValue {
  if (isCurve(current)) {
    const delta = value - curveMean(current);
    return {
      points: current.points.map((p) => ({
        t: p.t,
        v: Math.round(clampParam(spec, p.v + delta) * 1e6) / 1e6,
      })),
    };
  }
  return clampParam(spec, value);
}

// ---------------------------------------------------------------------------------------------- the review

/** The audio-visual model's answer, read leniently: what is readable is kept, then checked against the design. */
export const SoundReviewOutputSchema = z.object({
  scores: z
    .object({
      fit: z.coerce.number(),
      sync: z.coerce.number(),
      realism: z.coerce.number(),
      mix: z.coerce.number(),
    })
    .partial()
    .default({}),
  summary: z.string().default(''),
  issues: z
    .array(
      z
        .object({
          at: z.coerce.number().nullable().optional(),
          title: z.string().default(''),
          detail: z.string().default(''),
        })
        .passthrough(),
    )
    .catch([])
    .default([]),
  edits: z
    .array(
      z
        .object({
          layer: z.string(),
          param: z.string(),
          value: z.coerce.number(),
          reason: z.string().default(''),
        })
        .passthrough(),
    )
    .catch([])
    .default([]),
});
export type SoundReviewOutput = z.infer<typeof SoundReviewOutputSchema>;

/** The edits that address a real layer (or the master) and parameter, clamped to the parameter's range. */
export function sanitizeEdits(
  design: Pick<SoundDesign, 'layers' | 'master'>,
  edits: SoundReviewOutput['edits'],
): SoundEdit[] {
  const out: SoundEdit[] = [];
  for (const e of edits) {
    if (!Number.isFinite(e.value)) continue;
    let spec: NumberParam | undefined;
    if (e.layer === 'master') spec = MASTER_PARAMS.find((p) => p.key === e.param);
    else {
      const layer = design.layers.find((l) => l.id === e.layer);
      if (layer) spec = layerSpec(layer.source.kind as SourceKind, e.param);
    }
    if (!spec) continue;
    out.push({
      id: `e${out.length + 1}`,
      layer: e.layer,
      param: e.param,
      value: Math.round(clampParam(spec, e.value) * 1e4) / 1e4,
      reason: e.reason.slice(0, 500),
      applied: false,
    });
    if (out.length >= 12) break;
  }
  return out;
}

/** The design with edits applied (each on what the previous left). */
export function applySoundEdits<D extends Pick<SoundDesign, 'layers' | 'master'>>(
  design: D,
  edits: SoundEdit[],
): D {
  let d = design;
  for (const e of edits) {
    if (e.layer === 'master') {
      const spec = MASTER_PARAMS.find((p) => p.key === e.param);
      if (spec) d = setMasterParam(d, e.param, clampParam(spec, e.value));
      continue;
    }
    d = {
      ...d,
      layers: d.layers.map((l) => {
        if (l.id !== e.layer) return l;
        const spec = layerSpec(l.source.kind as SourceKind, e.param);
        return spec ? setLayerParam(l, e.param, edited(getLayerParam(l, e.param), e.value, spec)) : l;
      }),
    };
  }
  return d;
}

/** The mean of the four scores. */
export function soundOverall(s: { fit: number; sync: number; realism: number; mix: number }): number {
  return Math.round(((s.fit + s.sync + s.realism + s.mix) / 4) * 10) / 10;
}

// ---------------------------------------------------------------------------------------------- performance

/** Points thinned by Ramer–Douglas–Peucker to within `epsilon` of the line through what is kept. */
export function thinPoints(points: { t: number; v: number }[], epsilon: number): { t: number; v: number }[] {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const pa = points[a]!;
    const pb = points[b]!;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const p = points[i]!;
      const v = pb.t - pa.t < 1e-12 ? pa.v : pa.v + ((pb.v - pa.v) * (p.t - pa.t)) / (pb.t - pa.t);
      const d = Math.abs(p.v - v);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > epsilon && at > 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * A performance kept in the design: every performed parameter becomes its curve (thinned to within 0.5 % of its
 * range), and a layer's fired triggers become its triggers.
 */
export function applyRecording<D extends Pick<SoundDesign, 'layers'>>(
  design: D,
  rec: Recording,
  tolerance = 0.005,
): D {
  return {
    ...design,
    layers: design.layers.map((layer) => {
      let l = layer;
      for (const p of rec.params.filter((x) => x.layer === layer.id)) {
        const spec = layerSpec(layer.source.kind as SourceKind, p.key);
        if (!spec?.automatable || !p.points.length) continue;
        // Times stay exact (block edges), so the curve meets the live ramps where they were applied
        const pts = thinPoints(p.points, (spec.max - spec.min) * tolerance).map((x) => ({
          t: x.t,
          v: clampParam(spec, x.v),
        }));
        l = setLayerParam(l, p.key, { points: pts.slice(0, 4000) });
      }
      const fired = rec.triggers.filter((x) => x.layer === layer.id);
      if (fired.length && SOURCE_INFO[layer.source.kind as SourceKind].events)
        l = {
          ...l,
          triggers: fired.map((x) => ({ at: Math.round(x.at * 1e6) / 1e6, velocity: x.velocity })),
        };
      return l;
    }),
  };
}

/** Every parameter that the pad can perform on a layer: its source's automatable ones, gain, pan and cutoff. */
export function performableParams(layer: SoundLayer): NumberParam[] {
  const kind = layer.source.kind as SourceKind;
  return [
    ...SOURCE_PARAMS[kind].filter((p): p is NumberParam => p.kind === 'number' && !!p.automatable),
    ...LAYER_PARAMS.filter((p) => p.automatable && (p.key !== 'cutoff' || !!layer.filter)),
  ];
}
