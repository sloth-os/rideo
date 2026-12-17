/**
 * Sound design's parameters (docs/design/sound-design.md#the-sound-document): one table declares every parameter of
 * every source, of a layer's shaping and of the master. The zod schemas, the designer's controls, the Perform pad's
 * choices and the validation of the reviewer's edits are all made from it.
 */

export type ParamUnit = '' | 'Hz' | 's' | 'dB' | 'cents' | 'st' | '×' | '/s' | 'rpm' | 'oct' | 'dB/oct';

export interface NumberParam {
  key: string;
  label: string;
  kind: 'number';
  min: number;
  max: number;
  default: number;
  unit?: ParamUnit;
  /** Controls and the pad move it on a logarithmic scale (frequencies, rates). */
  scale?: 'linear' | 'log';
  integer?: boolean;
  /** It may be a curve over time (`{points}`), and so the pad may perform it. */
  automatable?: boolean;
  help?: string;
}

export interface EnumParam {
  key: string;
  label: string;
  kind: 'enum';
  options: readonly string[];
  default: string;
  help?: string;
}

export type ParamSpec = NumberParam | EnumParam;

export const SOURCE_KINDS = [
  'oscillator',
  'fm',
  'additive',
  'noise',
  'pluck',
  'sample',
  'wind',
  'rain',
  'fire',
  'footsteps',
  'impact',
  'whoosh',
  'engine',
  'water',
  'thunder',
  'creak',
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export type Approach = 'traditional' | 'procedural' | 'sample';

/** What each source is: its approach, whether notes play it (tonal) and whether triggers fire it (events). */
export const SOURCE_INFO: Record<
  SourceKind,
  { label: string; approach: Approach; tonal: boolean; events: boolean; description: string }
> = {
  oscillator: {
    label: 'Oscillator',
    approach: 'traditional',
    tonal: true,
    events: false,
    description: 'sine, square, saw or triangle, with unison voices',
  },
  fm: {
    label: 'FM',
    approach: 'traditional',
    tonal: true,
    events: false,
    description: 'a carrier whose phase a sine modulator moves',
  },
  additive: {
    label: 'Additive',
    approach: 'traditional',
    tonal: true,
    events: false,
    description: 'a sum of partials',
  },
  noise: {
    label: 'Noise',
    approach: 'traditional',
    tonal: false,
    events: false,
    description: 'white, pink or brown',
  },
  pluck: {
    label: 'Pluck',
    approach: 'traditional',
    tonal: true,
    events: false,
    description: 'a plucked string (Karplus–Strong)',
  },
  sample: {
    label: 'Sample',
    approach: 'sample',
    tonal: false,
    events: false,
    description: 'an audio resource of the project',
  },
  wind: {
    label: 'Wind',
    approach: 'procedural',
    tonal: false,
    events: false,
    description: 'gusts and a whistle',
  },
  rain: {
    label: 'Rain',
    approach: 'procedural',
    tonal: false,
    events: false,
    description: 'drops on a surface',
  },
  fire: {
    label: 'Fire',
    approach: 'procedural',
    tonal: false,
    events: false,
    description: 'lapping, hissing and crackling',
  },
  footsteps: {
    label: 'Footsteps',
    approach: 'procedural',
    tonal: false,
    events: true,
    description: 'steps on a surface, at a pace or at triggers',
  },
  impact: {
    label: 'Impact',
    approach: 'procedural',
    tonal: false,
    events: true,
    description: 'a hit on a material (modal)',
  },
  whoosh: {
    label: 'Whoosh',
    approach: 'procedural',
    tonal: false,
    events: false,
    description: 'something passing through the air',
  },
  engine: {
    label: 'Engine',
    approach: 'procedural',
    tonal: false,
    events: false,
    description: 'a combustion engine at an rpm',
  },
  water: {
    label: 'Water',
    approach: 'procedural',
    tonal: false,
    events: false,
    description: 'bubbles and a stream',
  },
  thunder: {
    label: 'Thunder',
    approach: 'procedural',
    tonal: false,
    events: false,
    description: 'a crack and a rumble',
  },
  creak: {
    label: 'Creak',
    approach: 'procedural',
    tonal: false,
    events: false,
    description: 'a door or a floorboard (stick–slip)',
  },
};

const freq = (def: number, label = 'Frequency'): NumberParam => ({
  key: 'frequency',
  label,
  kind: 'number',
  min: 20,
  max: 8000,
  default: def,
  unit: 'Hz',
  scale: 'log',
  automatable: true,
});
const unit = (key: string, label: string, def: number, opts: Partial<NumberParam> = {}): NumberParam => ({
  key,
  label,
  kind: 'number',
  min: 0,
  max: 1,
  default: def,
  ...opts,
});

/** Every source's parameters (a `sample` also names its resource, in and out). */
export const SOURCE_PARAMS: Record<SourceKind, ParamSpec[]> = {
  oscillator: [
    {
      key: 'waveform',
      label: 'Waveform',
      kind: 'enum',
      options: ['sine', 'square', 'saw', 'triangle'],
      default: 'saw',
    },
    freq(220),
    { key: 'detune', label: 'Detune', kind: 'number', min: -1200, max: 1200, default: 0, unit: 'cents' },
    { key: 'unison', label: 'Unison', kind: 'number', min: 1, max: 7, default: 1, integer: true },
    { key: 'spread', label: 'Spread', kind: 'number', min: 0, max: 100, default: 12, unit: 'cents' },
  ],
  fm: [
    freq(220),
    { key: 'ratio', label: 'Ratio', kind: 'number', min: 0.25, max: 16, default: 2, unit: '×' },
    { key: 'index', label: 'Index', kind: 'number', min: 0, max: 20, default: 4, automatable: true },
    { key: 'indexDecay', label: 'Index decay', kind: 'number', min: 0, max: 10, default: 0.4, unit: 's' },
  ],
  additive: [
    freq(110),
    { key: 'partials', label: 'Partials', kind: 'number', min: 2, max: 32, default: 12, integer: true },
    { key: 'tilt', label: 'Tilt', kind: 'number', min: -24, max: 6, default: -6, unit: 'dB/oct' },
    unit('odd', 'Odd only', 0),
    { key: 'inharmonicity', label: 'Inharmonicity', kind: 'number', min: 0, max: 0.01, default: 0 },
  ],
  noise: [
    { key: 'color', label: 'Colour', kind: 'enum', options: ['white', 'pink', 'brown'], default: 'white' },
  ],
  pluck: [freq(196), unit('damping', 'Damping', 0.3), unit('brightness', 'Brightness', 0.7)],
  sample: [
    {
      key: 'rate',
      label: 'Rate',
      kind: 'number',
      min: 0.25,
      max: 4,
      default: 1,
      unit: '×',
      automatable: true,
    },
  ],
  wind: [
    unit('speed', 'Speed', 0.5, { automatable: true }),
    unit('gustiness', 'Gustiness', 0.5),
    unit('whistle', 'Whistle', 0.2, { automatable: true }),
  ],
  rain: [
    {
      key: 'intensity',
      label: 'Intensity',
      kind: 'number',
      min: 1,
      max: 2000,
      default: 120,
      unit: '/s',
      scale: 'log',
      automatable: true,
      help: 'drops a second',
    },
    unit('dropSize', 'Drop size', 0.4),
    { key: 'surface', label: 'Surface', kind: 'enum', options: ['hard', 'soft', 'leaves'], default: 'hard' },
  ],
  fire: [
    unit('intensity', 'Intensity', 0.6, { automatable: true }),
    unit('crackling', 'Crackling', 0.5),
    unit('hissing', 'Hissing', 0.3),
    unit('lapping', 'Lapping', 0.6),
  ],
  footsteps: [
    {
      key: 'surface',
      label: 'Surface',
      kind: 'enum',
      options: ['wood', 'concrete', 'gravel', 'grass', 'snow', 'metal'],
      default: 'concrete',
    },
    {
      key: 'pace',
      label: 'Pace',
      kind: 'number',
      min: 0.3,
      max: 4,
      default: 1.8,
      unit: '/s',
      automatable: true,
      help: 'steps a second, when there are no triggers',
    },
    unit('weight', 'Weight', 0.5),
    { key: 'shoe', label: 'Shoe', kind: 'enum', options: ['hard', 'soft'], default: 'hard' },
  ],
  impact: [
    {
      key: 'material',
      label: 'Material',
      kind: 'enum',
      options: ['wood', 'metal', 'glass', 'stone', 'plastic'],
      default: 'wood',
    },
    unit('size', 'Size', 0.5),
    unit('hardness', 'Hardness', 0.6),
    { key: 'decay', label: 'Decay', kind: 'number', min: 0.2, max: 4, default: 1, unit: '×' },
  ],
  whoosh: [
    unit('size', 'Size', 0.4),
    unit('speed', 'Speed', 0.6, { automatable: true }),
    unit('brightness', 'Brightness', 0.5),
  ],
  engine: [
    {
      key: 'rpm',
      label: 'RPM',
      kind: 'number',
      min: 500,
      max: 9000,
      default: 900,
      unit: 'rpm',
      scale: 'log',
      automatable: true,
    },
    { key: 'cylinders', label: 'Cylinders', kind: 'number', min: 2, max: 12, default: 4, integer: true },
    unit('load', 'Load', 0.3, { automatable: true }),
    unit('exhaust', 'Exhaust', 0.5),
    unit('distance', 'Distance', 0.2, { automatable: true }),
  ],
  water: [
    {
      key: 'flow',
      label: 'Flow',
      kind: 'number',
      min: 1,
      max: 200,
      default: 25,
      unit: '/s',
      scale: 'log',
      automatable: true,
      help: 'bubbles a second',
    },
    unit('bubbleSize', 'Bubble size', 0.4),
    unit('stream', 'Stream', 0.4, { automatable: true }),
  ],
  thunder: [unit('distance', 'Distance', 0.4), unit('size', 'Size', 0.6), unit('rumble', 'Rumble', 0.6)],
  creak: [
    unit('pressure', 'Pressure', 0.6, { automatable: true }),
    unit('speed', 'Speed', 0.4, { automatable: true }),
    unit('pitch', 'Pitch', 0.4),
  ],
};

/** A layer's shaping, addressed by flat keys (the reviewer's edits and the pad use them). */
export const LAYER_PARAMS: NumberParam[] = [
  {
    key: 'gainDb',
    label: 'Gain',
    kind: 'number',
    min: -60,
    max: 12,
    default: 0,
    unit: 'dB',
    automatable: true,
  },
  { key: 'pan', label: 'Pan', kind: 'number', min: -1, max: 1, default: 0, automatable: true },
  {
    key: 'cutoff',
    label: 'Cutoff',
    kind: 'number',
    min: 20,
    max: 20000,
    default: 20000,
    unit: 'Hz',
    scale: 'log',
    automatable: true,
  },
  { key: 'resonance', label: 'Resonance', kind: 'number', min: 0.5, max: 20, default: 0.71 },
  { key: 'envAmount', label: 'Filter envelope', kind: 'number', min: -4, max: 4, default: 0, unit: 'oct' },
  { key: 'envDecay', label: 'Filter decay', kind: 'number', min: 0.005, max: 4, default: 0.3, unit: 's' },
  { key: 'drive', label: 'Drive', kind: 'number', min: 0, max: 1, default: 0 },
  { key: 'attack', label: 'Attack', kind: 'number', min: 0, max: 5, default: 0.005, unit: 's' },
  { key: 'decay', label: 'Decay', kind: 'number', min: 0, max: 5, default: 0.1, unit: 's' },
  { key: 'sustain', label: 'Sustain', kind: 'number', min: 0, max: 1, default: 1 },
  { key: 'release', label: 'Release', kind: 'number', min: 0, max: 5, default: 0.05, unit: 's' },
  { key: 'pitchFrom', label: 'Pitch from', kind: 'number', min: -48, max: 48, default: 0, unit: 'st' },
  { key: 'pitchTo', label: 'Pitch to', kind: 'number', min: -48, max: 48, default: 0, unit: 'st' },
];

/** The master's parameters. */
export const MASTER_PARAMS: NumberParam[] = [
  { key: 'gainDb', label: 'Master gain', kind: 'number', min: -40, max: 12, default: 0, unit: 'dB' },
  { key: 'reverbMix', label: 'Reverb', kind: 'number', min: 0, max: 1, default: 0 },
  { key: 'reverbSize', label: 'Room size', kind: 'number', min: 0, max: 1, default: 0.5 },
  { key: 'reverbDamping', label: 'Damping', kind: 'number', min: 0, max: 1, default: 0.5 },
];

/** A source's parameter by key. */
export function sourceParam(kind: SourceKind, key: string): ParamSpec | undefined {
  return SOURCE_PARAMS[kind].find((p) => p.key === key);
}

/** A layer parameter (its source's, then its shaping's) by key. */
export function layerParam(kind: SourceKind, key: string): ParamSpec | undefined {
  return sourceParam(kind, key) ?? LAYER_PARAMS.find((p) => p.key === key);
}

/** A value clamped (and rounded, for integers) to a number parameter's range. */
export function clampParam(spec: NumberParam, v: number): number {
  const c = Math.min(spec.max, Math.max(spec.min, v));
  return spec.integer ? Math.round(c) : c;
}

/** Where a control or the pad sits for a value (0–1), on the parameter's scale. */
export function toUnit(spec: NumberParam, v: number): number {
  if (spec.scale === 'log' && spec.min > 0) return Math.log(v / spec.min) / Math.log(spec.max / spec.min);
  return (v - spec.min) / (spec.max - spec.min);
}

/** The value for a position (0–1) of a control or the pad. */
export function fromUnit(spec: NumberParam, u: number): number {
  const x = Math.min(1, Math.max(0, u));
  const v =
    spec.scale === 'log' && spec.min > 0
      ? spec.min * (spec.max / spec.min) ** x
      : spec.min + x * (spec.max - spec.min);
  return clampParam(spec, v);
}
