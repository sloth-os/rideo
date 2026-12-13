import type {
  CharacterDescribeInput,
  CharacterDescribeOutput,
  ClipPlanInput,
  ClipPlanOutput,
  CoverageHearInput,
  CoverageHearOutput,
  CoverageLocateInput,
  CoverageLocateOutput,
  ExistingNames,
  FocusInput,
  FocusOutput,
  FootageAnalyzeInput,
  FootageAnalyzeOutput,
  JudgeInput,
  JudgeOutput,
  LlmCharacter,
  LlmScene,
  MediaDescribeInput,
  MediaDescribeOutput,
  ScorePlanInput,
  ScorePlanOutput,
  ScreenplayExtendInput,
  ScreenplayExtendOutput,
  ScreenplayGenerateInput,
  ScreenplayGenerateOutput,
  SfxPlanInput,
  SfxPlanOutput,
  ThumbnailPickInput,
  ThumbnailPickOutput,
  TranslateInput,
  TranslateOutput,
} from '@rideo/shared';
import { plural } from '@rideo/shared';
import { decodePng, isPng } from './png';
import { allSignatures, colorDistance, presenceRatio, type Rgb } from './signature';

/** Deterministic stand-ins for the LLM tasks (same input → same output). */

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

const CAST: Omit<LlmCharacter, 'role'>[] = [
  {
    name: 'Mira Vale',
    summary: 'A solitary lighthouse keeper who distrusts easy answers.',
    identity: {
      age: 'early 30s',
      gender: 'woman',
      ethnicity: 'East Asian',
      build: 'slender athletic build',
      height: '170 cm',
      face: 'oval face, high cheekbones, small scar through left eyebrow',
      hair: 'jet-black straight bob with a blunt fringe',
      eyes: 'dark brown almond eyes',
      skin: 'light olive',
      distinguishingMarks: 'silver cuff on right ear',
    },
    wardrobe: [
      { name: 'Keeper coat', description: 'charcoal wool coat over a cream knit sweater, dark trousers' },
    ],
    personality: 'dry, observant, stubborn',
    voice: 'low and measured',
  },
  {
    name: 'Jonah Reed',
    summary: 'A postman with a secret who keeps delivering letters no one sent.',
    identity: {
      age: 'late 40s',
      gender: 'man',
      ethnicity: 'Black British',
      build: 'broad, stocky build',
      height: '182 cm',
      face: 'square jaw, close-cropped grey beard, laugh lines',
      hair: 'short salt-and-pepper curls',
      eyes: 'hazel eyes',
      skin: 'deep brown',
      distinguishingMarks: 'round wire glasses',
    },
    wardrobe: [
      {
        name: 'Post uniform',
        description: 'navy postal jacket with brass buttons, grey scarf, leather satchel',
      },
    ],
    personality: 'warm, evasive',
    voice: 'gravelly, gentle',
  },
  {
    name: 'Ada Quinn',
    summary: 'A marine engineer chasing a signal from the storm.',
    identity: {
      age: 'mid 20s',
      gender: 'woman',
      ethnicity: 'Irish',
      build: 'wiry build',
      height: '165 cm',
      face: 'freckled heart-shaped face, sharp chin',
      hair: 'copper-red hair in a messy braid',
      eyes: 'green eyes',
      skin: 'fair with freckles',
      distinguishingMarks: 'grease smudge on left cheek',
    },
    wardrobe: [{ name: 'Work gear', description: 'yellow oilskin jacket, olive overalls, rubber boots' }],
    personality: 'impatient, brilliant',
    voice: 'quick and bright',
  },
];

function titleCase(words: string[]): string {
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

const STOP = new Set([
  'a',
  'an',
  'the',
  'of',
  'and',
  'who',
  'about',
  'from',
  'with',
  'in',
  'on',
  'to',
  'for',
  'at',
  'by',
  'is',
  'that',
]);

const PLACES = ['LIGHTHOUSE LAMP ROOM', 'HARBOUR ROAD', 'POST OFFICE', 'ROCKY SHORE', 'KEEPER COTTAGE'];
const PLACE_LOOKS: Record<string, string> = {
  'lighthouse lamp room':
    'circular brass-framed lantern room, salt-crusted windows, a huge Fresnel lens at the centre',
  'harbour road': 'wet cobbled road along a stone harbour wall, iron bollards, gas lamps',
  'post office': 'cramped wooden post office counter, pigeonholes full of letters, green banker lamp',
  'rocky shore': 'black basalt rocks, white surf, the lighthouse on the headland behind',
  'keeper cottage': 'low whitewashed stone cottage, peat stove, oilskins on hooks',
};
const PROPS = ['brass key', 'storm lantern', 'sealed letter'];
const PROP_LOOKS: Record<string, string> = {
  'brass key': 'long antique brass key with a lighthouse-shaped bow',
  'storm lantern': 'battered red hurricane lantern with a cracked glass chimney',
  'sealed letter': 'cream envelope sealed with dark green wax and a tide-mark stain',
};

/** The places and props the mock writer sets its scenes in, in turn, and the names it must not introduce again. */
interface World {
  places: string[];
  props: string[];
  known: Set<string>;
}

const STOCK: World = { places: PLACES.map((p) => p.toLowerCase()), props: PROPS, known: new Set() };

/**
 * The project's own locations and props first, under their exact names (docs/design/continuity.md#storytelling), then
 * the stock ones none of them is called (by name or alias).
 */
function worldOf(existing: ExistingNames | undefined): World {
  if (!existing?.elements.length) return STOCK;
  const known = new Set(
    existing.elements.flatMap((e) => [e.name, ...e.aliases]).map((n) => n.trim().toLowerCase()),
  );
  const own = (kind: 'location' | 'prop') =>
    existing.elements.filter((e) => e.kind === kind).map((e) => e.name);
  const stock = (names: string[]) => names.filter((n) => !known.has(n));
  const places = [...own('location'), ...stock(STOCK.places)];
  const props = [...own('prop'), ...stock(PROPS)];
  return { places: places.length ? places : STOCK.places, props: props.length ? props : PROPS, known };
}

function sceneFor(
  index: number,
  beat: { title: string; summary: string; estDurationSec: number },
  names: string[],
  world: World = STOCK,
): LlmScene {
  const a = names[index % names.length]!;
  const b = names[(index + 1) % names.length]!;
  const place = world.places[index % world.places.length]!;
  const time = index % 2 === 0 ? 'NIGHT' : 'DAY';
  return {
    beatIndex: index,
    heading: `${index % 3 === 1 ? 'EXT.' : 'INT.'} ${place.toUpperCase()} - ${time}`,
    location: place,
    timeOfDay: time.toLowerCase(),
    summary: beat.summary,
    action: `${a} and ${b} face each other as ${beat.summary.charAt(0).toLowerCase()}${beat.summary.slice(1)}`,
    dialogue: [
      { character: a, line: index === 0 ? 'Who keeps sending these?' : 'We are running out of time.' },
      {
        character: b,
        line: index === 0 ? 'Someone who already knows how this ends.' : 'Then read the next one.',
      },
    ],
    characters: [a, b],
    props: [world.props[index % world.props.length]!],
    estDurationSec: beat.estDurationSec,
    continuity: `${time.toLowerCase()}, ${index % 2 === 0 ? 'rain on the windows, lamplight from the left' : 'grey overcast daylight'}; ${a} and ${b} in their usual clothes`,
  };
}

const PURPOSES = ['setup', 'inciting', 'complication', 'midpoint', 'crisis', 'climax', 'resolution'];

/** The locations and props of `scenes` with their looks (docs/design/elements.md). */
function elementsOf(scenes: LlmScene[]) {
  const locations = [...new Set(scenes.map((s) => s.location))].map((name) => ({
    name,
    description: PLACE_LOOKS[name] ?? name,
  }));
  const props = [...new Set(scenes.flatMap((s) => s.props))].map((name) => ({
    name,
    description: PROP_LOOKS[name] ?? name,
  }));
  return { locations, props };
}

const ROLES: readonly string[] = ['protagonist', 'antagonist', 'supporting', 'minor'];
const firstName = (name: string) => name.trim().split(/\s+/)[0]!;

/**
 * Two leads picked by the prompt, under their first names. The project's characters come first, under their exact
 * names and roles, as the writer is told (docs/design/continuity.md#storytelling); stock ones fill the cast to two,
 * none with a first name of theirs.
 */
function castOf(input: ScreenplayGenerateInput): LlmCharacter[] {
  const pick = hash(input.prompt) % CAST.length;
  const own = input.existing?.characters ?? [];
  const taken = new Set(own.map((c) => firstName(c.name).toLowerCase()));
  const kept = own.slice(0, 2).map((c) => {
    // The look stands in as character.describe's does: the stock character of that first name, else one by name.
    const look =
      CAST.find((s) => firstName(s.name).toLowerCase() === firstName(c.name).toLowerCase()) ??
      CAST[hash(c.name) % CAST.length]!;
    return {
      ...look,
      name: c.name,
      role: (ROLES.includes(c.role) ? c.role : 'supporting') as LlmCharacter['role'],
    };
  });
  const stock = [0, 1, 2]
    .map((k) => CAST[(pick + k) % CAST.length]!)
    .filter((c) => !taken.has(firstName(c.name).toLowerCase()))
    .slice(0, 2 - kept.length)
    .map((c, i) => ({
      ...c,
      name: firstName(c.name),
      role: (kept.length + i === 0 ? 'protagonist' : 'supporting') as LlmCharacter['role'],
    }));
  return [...kept, ...stock];
}

export function screenplayGenerate(input: ScreenplayGenerateInput): ScreenplayGenerateOutput {
  const words = input.prompt
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w.toLowerCase()));
  const title = words.length ? `The ${titleCase(words.slice(0, 2))}` : 'Untitled';
  const target = Math.max(10, input.targetDurationSec);
  const beatDur = target <= 180 ? Math.min(20, target) : 90;
  const count = Math.max(1, Math.round(target / beatDur));
  const outline = Array.from({ length: count }, (_, i) => ({
    title: i === 0 ? 'The first letter' : i === count - 1 ? 'The last letter' : `Letter ${i + 1}`,
    summary: `${i === 0 ? 'A letter from the future arrives' : i === count - 1 ? 'The final letter reveals its author' : `Letter ${i + 1} predicts the next storm`}.`,
    estDurationSec: i === count - 1 ? target - beatDur * (count - 1) : beatDur,
    purpose:
      i === 0
        ? 'setup'
        : i === count - 1
          ? 'resolution'
          : PURPOSES[1 + Math.floor(((i - 1) / Math.max(1, count - 2)) * 5)]!,
  }));
  const cast = castOf(input);
  const names = cast.map((c) => c.name);
  const world = worldOf(input.existing);
  const scenes: LlmScene[] = [];
  let covered = 0;
  for (let i = 0; i < outline.length && (covered < input.pilotDurationSec || scenes.length === 0); i++) {
    scenes.push(sceneFor(i, outline[i]!, names, world));
    covered += outline[i]!.estDurationSec;
  }
  // The element library covers the whole outline, not only the written scenes; the project's own are not introduced.
  const library = elementsOf(outline.map((b, i) => sceneFor(i, b, names, world)));
  return {
    title,
    logline: `${names[0]} receives letters that describe tomorrow — ${input.prompt.slice(0, 120)}`,
    synopsis: outline.map((b) => b.summary).join(' '),
    genre: 'mystery drama',
    tone: 'moody, hopeful',
    style: {
      visual: 'neo-noir realism, 35mm film grain, shallow depth of field',
      palette: 'teal shadows, amber practical lights',
      camera: 'slow deliberate moves, locked-off wides',
      lighting: 'low-key with warm practicals',
    },
    characters: cast,
    locations: library.locations.filter((e) => !world.known.has(e.name.toLowerCase())),
    props: library.props.filter((e) => !world.known.has(e.name.toLowerCase())),
    outline,
    scenes,
    ended: true,
    // "Only these two characters appear": nobody but the cast on screen
    castOnly: /\bonly\b[^.!?]{0,60}\b(appears?|on screen)\b/i.test(input.prompt),
  };
}

export function screenplayExtend(input: ScreenplayExtendInput): ScreenplayExtendOutput {
  const names = input.characters.map((c) => c.name);
  const scenes = input.beats.map((b) => sceneFor(b.index, b, names.length ? names : ['Someone']));
  // Only introduce the places and props the story does not know yet, by name or (the project's own) alias.
  const known = new Set(
    [
      ...[...(input.locations ?? []), ...(input.props ?? [])].map((e) => e.name),
      ...(input.existing?.elements ?? []).flatMap((e) => [e.name, ...e.aliases]),
    ].map((n) => n.trim().toLowerCase()),
  );
  const fresh = elementsOf(scenes);
  return {
    scenes,
    locations: fresh.locations.filter((e) => !known.has(e.name.toLowerCase())),
    props: fresh.props.filter((e) => !known.has(e.name.toLowerCase())),
  };
}

export function clipPlan(input: ClipPlanInput): ClipPlanOutput {
  const { minDurationSec: min, maxDurationSec: max } = input.limits;
  const est = Math.max(min, input.targetDurationSec || input.scene.estDurationSec);
  let n = Math.max(1, Math.ceil(est / max));
  while (n > 1 && est / n < min) n--;
  const each = Math.round((est / n) * 100) / 100;
  const names = input.characters.map((c) => c.name);
  const framings = ['wide', 'medium', 'close_up', 'over_shoulder'] as const;
  const movements = ['static', 'dolly_in', 'tracking', 'pan'] as const;
  return {
    shots: Array.from({ length: n }, (_, i) => ({
      description:
        i === 0
          ? `Establishing: ${input.scene.heading.toLowerCase()}, ${input.scene.summary}`
          : `${names[i % Math.max(1, names.length)] ?? 'The room'} reacts — ${input.scene.summary}`,
      action: i === 0 ? 'Wind moves through the space; figures hold still.' : 'A slow turn toward camera.',
      camera: { framing: framings[i % framings.length]!, movement: movements[i % movements.length]! },
      characters: i === 0 ? names : names.length ? [names[i % names.length]!] : [],
      // The first frame's layout: a pair face each other, one character faces the camera
      // (docs/design/director-desk.md#following-the-shot-plan)
      layout: (i === 0 ? names : names.length ? [names[i % names.length]!] : []).map((name, k, inFrame) =>
        inFrame.length === 1
          ? { name, side: 'centre' as const, facing: 'camera' as const }
          : k === 0
            ? { name, side: 'left' as const, facing: 'right' as const }
            : k === inFrame.length - 1
              ? { name, side: 'right' as const, facing: 'left' as const }
              : { name, side: 'centre' as const, facing: 'camera' as const },
      ),
      durationSec: each,
      continuity: i > 0 && i % 2 === 1 ? ('continuous' as const) : ('cut' as const),
      dialogue: input.scene.dialogue[i] ? [input.scene.dialogue[i]!] : [],
      // The establishing shot shows the scene's props; later shots the first one.
      props: (input.scene.props ?? []).slice(0, i === 0 ? undefined : 1).map((p) => p.name),
      endState: i === 0 ? 'Everyone in place, the camera settled wide.' : 'Turned toward the camera, still.',
      // Prompt version 2 asks for a lens (docs/design/continuity.md#shot-planning).
      ...(input.maxWordsPerShot !== undefined ? { lensMm: [24, 50, 85, 35][i % 4]! } : {}),
    })),
  };
}

export function mediaDescribe(input: MediaDescribeInput): MediaDescribeOutput {
  return {
    summary: `${plural(input.imageCount, 'image')} and ${plural(input.videoFrameCount, 'video frame')} of a stormy coastline at dusk.`,
    style: 'overcast, desaturated, handheld documentary feel',
    setting: 'windswept coast with a white lighthouse',
    people: Array.from({ length: Math.min(3, input.imageCount) }, (_, i) => ({
      label: `Person ${i + 1}`,
      description: 'a figure in a dark coat looking out to sea',
      identity: { age: 'adult', build: 'average build', hair: 'dark hair' },
    })),
  };
}

export function characterDescribe(input: CharacterDescribeInput): CharacterDescribeOutput {
  const base = CAST[hash(input.name) % CAST.length]!;
  return {
    summary: `${input.name}, as seen in the uploaded photo.`,
    identity: base.identity,
    wardrobe: base.wardrobe,
  };
}

export interface LabelledImages {
  references: Map<string, Buffer[]>;
  frames: Map<number, Buffer>;
}

/** The judge: signature colours of each character's references must be visible in each frame. */
export function consistencyJudge(input: JudgeInput, images: LabelledImages): JudgeOutput {
  const sigs = new Map<string, Rgb[]>();
  for (const c of [...input.characters, ...(input.elements ?? [])]) {
    const colours: Rgb[] = [];
    for (const buf of images.references.get(c.id) ?? []) {
      if (!isPng(buf)) continue;
      for (const s of allSignatures(decodePng(buf)))
        if (!colours.some((x) => colorDistance(x, s) < 40)) colours.push(s);
    }
    sigs.set(c.id, colours.slice(0, 1));
  }
  const frames = [...images.frames.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, buf]) => {
      const img = isPng(buf) ? decodePng(buf) : null;
      return {
        index,
        characters: input.characters.map((c) => {
          const colours = sigs.get(c.id) ?? [];
          const ratio =
            img && colours.length ? Math.max(...colours.map((s) => presenceRatio(img, s, 55))) : 0;
          const present = ratio > 0.002;
          return {
            characterId: c.id,
            present,
            identityScore: present ? 0.93 : 0.1,
            outfitScore: present ? 0.9 : 0.1,
            issues: present ? [] : [`${c.name} does not match the reference (identity drift)`],
          };
        }),
        elements: (input.elements ?? []).map((e) => {
          const colours = sigs.get(e.id) ?? [];
          const ratio =
            img && colours.length ? Math.max(...colours.map((s) => presenceRatio(img, s, 55))) : 0;
          const present = ratio > 0.002;
          return {
            elementId: e.id,
            present,
            score: present ? 0.9 : 0.1,
            issues: present ? [] : [`${e.name} does not match its reference`],
          };
        }),
        // Quality checks (docs/design/continuity.md#quality-checks-in-the-gate): a shot about floating fails physics,
        // and a cast member who walks into a shot that is not theirs ("photobombs") is seen.
        ...(input.qualityChecks
          ? {
              physics: /floating|floats/i.test(input.shotDescription)
                ? { score: 0.2, issues: ['the character floats above the ground'] }
                : { score: 0.95, issues: [] },
              ...(input.sceneReference ? { continuity: { score: 0.9, issues: [] } } : {}),
            }
          : {}),
        extras:
          input.qualityChecks && /photobomb/i.test(input.shotDescription) && input.absent?.length
            ? [input.absent[0]!.name]
            : [],
        others: [],
        // A shot that says something appears twice is seen with a duplicate
        duplicates:
          input.qualityChecks && /\btwice\b/i.test(input.shotDescription) ? ['a second beach ball'] : [],
      };
    });
  return {
    frames: frames.length
      ? frames
      : [{ index: 0, characters: [], elements: [], extras: [], others: [], duplicates: [] }],
  };
}

export function footageAnalyze(input: FootageAnalyzeInput): FootageAnalyzeOutput {
  const suggestions: FootageAnalyzeOutput['suggestions'] = [
    {
      kind: 'title',
      text: 'Chapter One',
      start: 0,
      duration: Math.min(2.5, input.durationSec / 3),
      description: 'Open with a title card',
      rationale: 'Sets context in the first seconds.',
      confidence: 0.7,
    },
    {
      kind: 'color',
      saturation: 1.1,
      contrast: 1.05,
      description: 'Warm up the grade slightly',
      rationale: 'The footage reads flat.',
      confidence: 0.6,
    },
  ];
  for (const s of input.scenes.slice(1, 4)) {
    suggestions.push({
      kind: 'transition',
      at: s.start,
      type: 'crossfade',
      duration: 0.5,
      description: `Soften the cut at ${s.start.toFixed(1)}s`,
      rationale: 'Hard scene change.',
      confidence: 0.55,
    });
  }
  for (const seg of input.transcript.slice(0, 5)) {
    suggestions.push({
      kind: 'caption',
      start: seg.start,
      end: seg.end,
      text: seg.text,
      description: 'Caption the line',
      rationale: 'Accessibility.',
      confidence: 0.8,
    });
  }
  return {
    summary: `${Math.round(input.durationSec)}s of footage in ${plural(input.scenes.length, 'scene')} with ${plural(input.silences.length, 'silence')} and ${plural(input.blackSegments.length, 'black segment')}.`,
    suggestions,
  };
}

/** Score plan (docs/design/post-audio.md#mock-gateway): a cue prompt from the scene heading and the film's tone. */
export function scorePlan(input: ScorePlanInput): ScorePlanOutput {
  const tone = input.film.tone || 'cinematic';
  return {
    cues: input.cues.map((c) => ({
      index: c.index,
      prompt:
        `Instrumental underscore for “${c.heading}”: ${tone}, warm strings and soft piano` +
        `${c.dialogue ? ', sparse and low under the dialogue' : ', a gentle melody'}` +
        `${input.direction ? `; ${input.direction}` : ''}. Opens quietly, swells, resolves into the next scene.`,
      bpm: 70 + ((c.index * 7) % 40),
    })),
  };
}

/** Sound effects plan: one spot effect per shot at 30% of it, named after the action's first words. */
export function sfxPlan(input: SfxPlanInput): SfxPlanOutput {
  return {
    effects: input.shots.map((s) => {
      const words = (s.action || s.description)
        .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
        .split(/\s+/)
        .filter(Boolean);
      const what = words.slice(0, 6).join(' ').toLowerCase() || 'a footstep';
      return {
        shot: s.index,
        description: `the sound of ${what}`,
        at: Math.round(s.durationSec * 0.3 * 10) / 10,
        durationSec: Math.round(Math.min(2, Math.max(0.5, s.durationSec / 2)) * 10) / 10,
        kind: 'spot' as const,
      };
    }),
  };
}

/** Translation (docs/design/localization.md#mock-gateway): `«<lang>» <line>`, so tests hear which language speaks. */
export function translate(input: TranslateInput): TranslateOutput {
  return { lines: input.lines.map((l) => ({ key: l.key, text: `«${input.language}» ${l.text}` })) };
}

/** Saturation of every pixel (the mock's characters are its most saturated pixels). */
function saturationMap(png: Buffer): { width: number; height: number; sat: Float32Array } | null {
  if (!isPng(png)) return null;
  const img = decodePng(png);
  const sat = new Float32Array(img.width * img.height);
  for (let i = 0; i < img.width * img.height; i++) {
    const r = img.data[i * 4]!;
    const g = img.data[i * 4 + 1]!;
    const b = img.data[i * 4 + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    sat[i] = max === 0 ? 0 : (max - min) / max;
  }
  return { width: img.width, height: img.height, sat };
}

/** Reframe focus (docs/design/finishing.md#mock-gateway): the saturation-weighted centre of every frame. */
export function reframeFocus(input: FocusInput, images: Buffer[]): FocusOutput {
  return {
    frames: input.frames.map((f, i) => {
      const map = images[i] ? saturationMap(images[i]!) : null;
      if (!map) return { index: f.index, x: 0.5, y: 0.5 };
      let sx = 0;
      let sy = 0;
      let total = 0;
      for (let y = 0; y < map.height; y++)
        for (let x = 0; x < map.width; x++) {
          const w = map.sat[y * map.width + x]! ** 2;
          sx += w * x;
          sy += w * y;
          total += w;
        }
      const r2 = (v: number) => Math.round(v * 100) / 100;
      return total > 0
        ? { index: f.index, x: r2(sx / total / map.width), y: r2(sy / total / map.height) }
        : { index: f.index, x: 0.5, y: 0.5 };
    }),
  };
}

/**
 * Where the cast is in a frame of a master take (docs/design/coverage.md#where-everyone-is): the mock's figures are a
 * head circle on a torso block in one saturated colour each, drawn left to right in the order of the request's
 * references, so the figures found, from the left, are the cast in its order. Boxes are in pixels of the picture.
 */
export function coverageLocate(input: CoverageLocateInput, images: Buffer[]): CoverageLocateOutput {
  const png = images[0];
  if (!png || !isPng(png)) return { characters: [] };
  const img = decodePng(png);
  // One blob per hue: every strongly saturated pixel, in buckets of 30 degrees
  const blobs = new Map<number, { x0: number; y0: number; x1: number; y1: number; n: number }>();
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const [r, g, b] = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max < 70 || (max - min) / max < 0.55) continue;
      const d = max - min;
      const hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      const key = Math.floor((hue * 60) / 30) % 12;
      const blob = blobs.get(key) ?? { x0: x, y0: y, x1: x, y1: y, n: 0 };
      blob.x0 = Math.min(blob.x0, x);
      blob.y0 = Math.min(blob.y0, y);
      blob.x1 = Math.max(blob.x1, x);
      blob.y1 = Math.max(blob.y1, y);
      blob.n++;
      blobs.set(key, blob);
    }
  const figures = [...blobs.values()].filter((f) => f.n >= 60).sort((a, b) => a.x0 + a.x1 - (b.x0 + b.x1));
  return {
    characters: input.cast.flatMap((c, k) => {
      const f = figures[k];
      if (!f) return [];
      // The torso is 2.6 units wide and the head a circle of one unit's radius on top of it
      const unit = (f.x1 - f.x0 + 1) / 2.6;
      const cx = (f.x0 + f.x1 + 1) / 2;
      return [
        {
          name: c.name,
          body: [f.x0, f.y0, f.x1 + 1, f.y1 + 1] as [number, number, number, number],
          head: [Math.round(cx - unit), f.y0, Math.round(cx + unit), Math.round(f.y0 + 2 * unit)] as [
            number,
            number,
            number,
            number,
          ],
        },
      ];
    }),
  };
}

/**
 * What is heard in a master take (docs/design/coverage.md#what-is-heard): the mock's takes carry a tone, not speech,
 * so nothing is heard unless a test says what is (`heardLines`).
 */
export function coverageHear(
  _input: CoverageHearInput,
  heard: CoverageHearOutput | null,
): CoverageHearOutput {
  return heard ?? { lines: [], music: { present: false, stretches: [] } };
}

/** Thumbnail picks: the most saturated frames first. */
export function thumbnailPick(input: ThumbnailPickInput, images: Buffer[]): ThumbnailPickOutput {
  const scored = input.frames.map((f, i) => {
    const map = images[i] ? saturationMap(images[i]!) : null;
    const mean = map ? map.sat.reduce((a, b) => a + b, 0) / map.sat.length : 0;
    return { index: f.index, mean };
  });
  return {
    picks: scored
      .sort((a, b) => b.mean - a.mean || a.index - b.index)
      .slice(0, Math.max(1, input.count))
      .map((s) => ({ index: s.index, reason: `saturation ${s.mean.toFixed(2)}` })),
  };
}
