import type { Approach } from './params';
import { type SoundDesign, SoundDesignSchema, type SoundLayer, type SoundMaster } from './schema';

/**
 * Starting points for a new sound (docs/design/sound-design.md#the-sound-document): one per procedural model, and
 * traditional and layered ones. Each is a whole design; `soundFromPreset` names it and stamps it.
 */
export interface SoundPreset {
  id: string;
  label: string;
  approach: Approach | 'layered';
  intent: string;
  durationSec: number;
  layers: SoundLayer[];
  master: SoundMaster;
}

const env = (attack: number, decay: number, sustain: number, release: number) => ({
  attack,
  decay,
  sustain,
  release,
});
const flat = env(0.02, 0.1, 1, 0.3);
const curve = (...pts: [number, number][]) => ({ points: pts.map(([t, v]) => ({ t, v })) });
const master = (gainDb = 0, reverb?: number): SoundMaster => ({
  gainDb,
  limit: true,
  ...(reverb ? { reverb: { mix: reverb, size: 0.55, damping: 0.5 } } : {}),
});

export const SOUND_PRESETS: SoundPreset[] = [
  {
    id: 'breeze',
    label: 'A breeze',
    approach: 'procedural',
    intent: 'wind through trees, rising then settling',
    durationSec: 8,
    layers: [
      {
        id: 'wind',
        name: 'Wind',
        start: 0,
        duration: 8,
        gainDb: 0,
        pan: 0,
        amp: env(0.8, 0.1, 1, 1.2),
        source: { kind: 'wind', speed: curve([0, 0.3], [4, 0.65], [8, 0.4]), gustiness: 0.6, whistle: 0.15 },
      },
    ],
    master: master(0, 0.15),
  },
  {
    id: 'rain_roof',
    label: 'Rain on a roof',
    approach: 'procedural',
    intent: 'steady rain on a hard roof',
    durationSec: 8,
    layers: [
      {
        id: 'drops',
        name: 'Drops',
        start: 0,
        duration: 8,
        gainDb: 0,
        pan: 0,
        amp: flat,
        source: { kind: 'rain', intensity: 300, dropSize: 0.5, surface: 'hard' },
      },
      {
        id: 'drum',
        name: 'Roof',
        start: 0,
        duration: 8,
        gainDb: -16,
        pan: 0,
        amp: flat,
        source: { kind: 'noise', color: 'brown' },
        filter: { type: 'lowpass', cutoff: 280, resonance: 0.71, envAmount: 0, envDecay: 0.3 },
      },
    ],
    master: master(),
  },
  {
    id: 'campfire',
    label: 'A campfire',
    approach: 'procedural',
    intent: 'a crackling campfire at night',
    durationSec: 8,
    layers: [
      {
        id: 'fire',
        name: 'Fire',
        start: 0,
        duration: 8,
        gainDb: 0,
        pan: 0,
        amp: env(0.4, 0.1, 1, 0.8),
        source: { kind: 'fire', intensity: 0.6, crackling: 0.55, hissing: 0.3, lapping: 0.6 },
      },
    ],
    master: master(0, 0.08),
  },
  {
    id: 'gravel_steps',
    label: 'Footsteps on gravel',
    approach: 'procedural',
    intent: 'someone walking on a gravel path',
    durationSec: 6,
    layers: [
      {
        id: 'steps',
        name: 'Steps',
        start: 0,
        duration: 6,
        gainDb: 0,
        pan: 0,
        amp: env(0, 0.1, 1, 0.1),
        source: { kind: 'footsteps', surface: 'gravel', pace: 1.8, weight: 0.5, shoe: 'hard' },
      },
    ],
    master: master(),
  },
  {
    id: 'wood_hit',
    label: 'A wooden hit',
    approach: 'procedural',
    intent: 'a wooden object knocked on a table',
    durationSec: 1.5,
    layers: [
      {
        id: 'hit',
        name: 'Hit',
        start: 0,
        duration: 1.5,
        gainDb: 0,
        pan: 0,
        amp: env(0, 0.1, 1, 0.05),
        source: { kind: 'impact', material: 'wood', size: 0.5, hardness: 0.7, decay: 1 },
      },
    ],
    master: master(),
  },
  {
    id: 'sword_whoosh',
    label: 'A sword whoosh',
    approach: 'procedural',
    intent: 'a sword swung fast past the camera',
    durationSec: 0.8,
    layers: [
      {
        id: 'air',
        name: 'Air',
        start: 0,
        duration: 0.8,
        gainDb: 0,
        pan: 0,
        amp: env(0, 0.1, 1, 0.05),
        source: { kind: 'whoosh', size: 0.3, speed: 0.8, brightness: 0.7 },
      },
    ],
    master: master(),
  },
  {
    id: 'car_idle',
    label: 'A car idling',
    approach: 'procedural',
    intent: 'a four-cylinder car idling, then revving',
    durationSec: 6,
    layers: [
      {
        id: 'engine',
        name: 'Engine',
        start: 0,
        duration: 6,
        gainDb: 0,
        pan: 0,
        amp: env(0.3, 0.1, 1, 0.5),
        source: {
          kind: 'engine',
          rpm: curve([0, 850], [3, 850], [4, 2600], [5, 1200], [6, 900]),
          cylinders: 4,
          load: curve([0, 0.25], [3, 0.25], [4, 0.8], [5, 0.3]),
          exhaust: 0.5,
          distance: 0.2,
        },
      },
    ],
    master: master(),
  },
  {
    id: 'stream',
    label: 'A stream',
    approach: 'procedural',
    intent: 'a small stream over stones',
    durationSec: 8,
    layers: [
      {
        id: 'water',
        name: 'Water',
        start: 0,
        duration: 8,
        gainDb: 0,
        pan: 0,
        amp: env(0.5, 0.1, 1, 0.8),
        source: { kind: 'water', flow: 40, bubbleSize: 0.35, stream: 0.5 },
      },
    ],
    master: master(0, 0.1),
  },
  {
    id: 'distant_thunder',
    label: 'Distant thunder',
    approach: 'procedural',
    intent: 'thunder rolling far away',
    durationSec: 6,
    layers: [
      {
        id: 'thunder',
        name: 'Thunder',
        start: 0,
        duration: 6,
        gainDb: 0,
        pan: 0,
        amp: env(0, 0.1, 1, 1),
        source: { kind: 'thunder', distance: 0.6, size: 0.7, rumble: 0.7 },
      },
    ],
    master: master(0, 0.25),
  },
  {
    id: 'door_creak',
    label: 'A door creak',
    approach: 'procedural',
    intent: 'an old wooden door creaking open slowly',
    durationSec: 2.5,
    layers: [
      {
        id: 'creak',
        name: 'Creak',
        start: 0,
        duration: 2.5,
        gainDb: 0,
        pan: 0,
        amp: env(0.05, 0.1, 1, 0.2),
        source: { kind: 'creak', pressure: curve([0, 0.3], [1, 0.8], [2.5, 0.4]), speed: 0.4, pitch: 0.35 },
      },
    ],
    master: master(0, 0.12),
  },
  {
    id: 'ui_beep',
    label: 'An interface beep',
    approach: 'traditional',
    intent: 'a short clean confirmation beep',
    durationSec: 0.3,
    layers: [
      {
        id: 'tone',
        name: 'Tone',
        start: 0,
        duration: 0.3,
        gainDb: -3,
        pan: 0,
        amp: env(0.002, 0.08, 0.6, 0.05),
        source: { kind: 'oscillator', waveform: 'sine', frequency: 880, detune: 0, unison: 1, spread: 0 },
      },
    ],
    master: master(),
  },
  {
    id: 'scifi_zap',
    label: 'A sci-fi zap',
    approach: 'traditional',
    intent: 'a laser zap from a ray gun',
    durationSec: 0.6,
    layers: [
      {
        id: 'zap',
        name: 'Zap',
        start: 0,
        duration: 0.6,
        gainDb: 0,
        pan: 0,
        amp: env(0.001, 0.25, 0.2, 0.15),
        pitch: { from: 12, to: -24 },
        source: { kind: 'fm', frequency: 600, ratio: 3.5, index: 8, indexDecay: 0.2 },
        filter: { type: 'lowpass', cutoff: 6000, resonance: 1.5, envAmount: 1, envDecay: 0.15 },
      },
    ],
    master: master(0, 0.1),
  },
  {
    id: 'pluck_melody',
    label: 'A plucked melody',
    approach: 'traditional',
    intent: 'a short plucked arpeggio',
    durationSec: 2.5,
    layers: [
      {
        id: 'pluck',
        name: 'Pluck',
        start: 0,
        duration: 2.5,
        gainDb: 0,
        pan: 0,
        amp: env(0, 0.1, 1, 0.3),
        source: { kind: 'pluck', frequency: 262, damping: 0.25, brightness: 0.7 },
        notes: [
          { at: 0, dur: 0.5, pitch: 60, velocity: 0.9 },
          { at: 0.4, dur: 0.5, pitch: 64, velocity: 0.8 },
          { at: 0.8, dur: 0.5, pitch: 67, velocity: 0.8 },
          { at: 1.2, dur: 1, pitch: 72, velocity: 0.9 },
        ],
      },
    ],
    master: master(0, 0.2),
  },
  {
    id: 'drone_pad',
    label: 'A drone of partials',
    approach: 'traditional',
    intent: 'a low, slowly swelling drone for tension',
    durationSec: 8,
    layers: [
      {
        id: 'drone',
        name: 'Drone',
        start: 0,
        duration: 8,
        gainDb: -2,
        pan: 0,
        amp: env(1.5, 0.5, 0.9, 2),
        source: { kind: 'additive', frequency: 110, partials: 16, tilt: -4, odd: 0.3, inharmonicity: 0.0005 },
        filter: {
          type: 'lowpass',
          cutoff: curve([0, 600], [5, 3000], [8, 1200]),
          resonance: 1.2,
          envAmount: 0,
          envDecay: 0.3,
        },
      },
    ],
    master: master(0, 0.3),
  },
  {
    id: 'layered_punch',
    label: 'A layered punch',
    approach: 'layered',
    intent: 'a heavy punch landing',
    durationSec: 0.7,
    layers: [
      {
        id: 'sub',
        name: 'Sub',
        start: 0,
        duration: 0.7,
        gainDb: 0,
        pan: 0,
        amp: env(0, 0.25, 0, 0.05),
        pitch: { from: 12, to: 0 },
        source: { kind: 'oscillator', waveform: 'sine', frequency: 55, detune: 0, unison: 1, spread: 0 },
      },
      {
        id: 'click',
        name: 'Click',
        start: 0,
        duration: 0.05,
        gainDb: -6,
        pan: 0,
        amp: env(0, 0.012, 0, 0.005),
        source: { kind: 'noise', color: 'white' },
        filter: { type: 'highpass', cutoff: 2000, resonance: 0.71, envAmount: 0, envDecay: 0.3 },
      },
      {
        id: 'tail',
        name: 'Tail',
        start: 0,
        duration: 0.7,
        gainDb: -8,
        pan: 0,
        amp: env(0, 0.35, 0, 0.05),
        source: { kind: 'noise', color: 'pink' },
        filter: { type: 'lowpass', cutoff: 1200, resonance: 0.71, envAmount: 0, envDecay: 0.3 },
      },
    ],
    master: master(),
  },
];

/** A new design from a preset (a plain oscillator for an unknown id), named and stamped. */
export function soundFromPreset(
  presetId: string | undefined,
  opts: { id: string; name?: string; now: string; seed?: number },
): SoundDesign {
  const p = SOUND_PRESETS.find((x) => x.id === presetId) ?? SOUND_PRESETS.find((x) => x.id === 'ui_beep')!;
  return SoundDesignSchema.parse({
    id: opts.id,
    name: opts.name ?? p.label,
    intent: p.intent,
    durationSec: p.durationSec,
    seed: opts.seed ?? 1,
    layers: structuredClone(p.layers),
    master: structuredClone(p.master),
    createdAt: opts.now,
    updatedAt: opts.now,
  }) as SoundDesign;
}
