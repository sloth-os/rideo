import { describe, expect, it } from 'vitest';
import {
  assembleAnimatic,
  audioSegments,
  boardApprovable,
  boardNeedsGeneration,
  boardPromptHash,
  boardState,
  type Clip,
  castKinds,
  checkRequirement,
  chunkGraph,
  compilePlateRequest,
  compileShotPrompt,
  detectScriptFormat,
  fountainFromPdfLines,
  importedToScreenplayOutput,
  KEYFRAME_WORDS,
  PLATE_AVOID,
  PLATE_PHRASE,
  ProjectSettingsSchema,
  parseFdx,
  parseFountain,
  parseHeading,
  plateContextOf,
  plateCurrent,
  platePrompt,
  platePromptHash,
  renderInputs,
  type Scene,
  type Shot,
  type ShotBoard,
  sceneSeconds,
  shotContextOf,
  shotListCsv,
  storyboardProgress,
  storyboardScenes,
  wordCount,
} from '../src';
import * as f from '../src/testing/fixtures';

const scene = (index: number): Scene => ({
  id: `scn_00000000000000${index.toString().padStart(2, '0')}`,
  index,
  beatId: null,
  heading: `INT. ROOM ${index + 1} - NIGHT`,
  location: '',
  timeOfDay: '',
  summary: '',
  action: '',
  dialogue: [],
  characterIds: [],
  locationId: null,
  elementIds: [],
  estDurationSec: 10,
  continuity: '',
});

function setup(settings: Record<string, unknown> = {}) {
  const mira = f.character({ name: 'Mira' });
  const docs = f.docs({
    project: f.project({ settings: ProjectSettingsSchema.parse({ storyboard: { scenes: 2 }, ...settings }) }),
    screenplay: f.screenplay({ scenes: [scene(0), scene(1), scene(2)] }),
    characters: f.byId([mira]),
  });
  const board = (shot: Shot, overrides: Partial<ShotBoard> = {}): ShotBoard => ({
    keyframe: f.imageMedia({ path: `media/keyframes/${shot.id}.png` }),
    createdAt: '2026-10-01T00:00:00.000Z',
    request: { prompt: 'p', seed: 1, referenceCount: 1 },
    sheet: null,
    promptHash: boardPromptHash(shotContextOf(shot, docs)),
    consistency: f.report(),
    characterLocks: Object.fromEntries(
      shot.characterIds.map((id) => [id, docs.characters[id]!.lock.version]),
    ),
    elementLocks: {},
    audio: null,
    gatewayTaskIds: [],
    approved: false,
    approvedAt: null,
    approvedBy: null,
    seen: null,
    ...overrides,
  });
  return { docs, mira, board };
}

describe('board frames (docs/design/storyboard.md#board-frames)', () => {
  it('moves through missing → unapproved → approved, and back when the shot or a lock changes', () => {
    const { docs, mira, board } = setup();
    const shot = f.shot({ characterIds: [mira.id] });
    expect(boardState(shot, docs)).toBe('missing');
    const drawn = { ...shot, board: board(shot) };
    expect(boardState(drawn, docs)).toBe('unapproved');
    expect(boardApprovable('unapproved')).toBe(true);
    const approved = { ...drawn, board: { ...drawn.board!, approved: true } };
    expect(boardState(approved, docs)).toBe('approved');
    // editing the shot changes its keyframe prompt
    expect(boardState({ ...approved, description: 'Something else entirely.' }, docs)).toBe('outdated');
    expect(boardState({ ...approved, negativePrompt: 'no rain' }, docs)).toBe('outdated');
    // relocking the character with changes
    const relocked = { ...docs, characters: { [mira.id]: { ...mira, lock: { ...mira.lock, version: 2 } } } };
    expect(boardState(approved, relocked)).toBe('stale');
    const failed = { ...shot, board: board(shot, { consistency: f.report({ status: 'failed' }) }) };
    expect(boardState(failed, docs)).toBe('failed');
    expect(boardApprovable('failed')).toBe(false);
    for (const s of ['missing', 'failed', 'stale', 'outdated'] as const)
      expect(boardNeedsGeneration(s)).toBe(true);
    expect(boardNeedsGeneration('unapproved')).toBe(false);
  });

  it('counts one storyboard scene and one frame in the singular (docs/brand.md#voice)', () => {
    const { docs, board } = setup({ storyboard: { scenes: 1 } });
    expect(checkRequirement('storyboard.approved', docs)).toMatchObject({
      message: '1 storyboard scene to plan and draw',
    });
    const shot = f.shot({ index: 0 });
    const planned = {
      ...docs,
      clips: f.byId([f.clip({ index: 0, sceneId: scene(0).id, shots: [{ ...shot, board: board(shot) }] })]),
    };
    expect(checkRequirement('storyboard.approved', planned)).toMatchObject({
      message: '0 of 1 storyboard frame approved',
    });
  });

  it('gates the pilot on the approved frames of the first scenes', () => {
    const { docs, board } = setup();
    expect(storyboardScenes(docs).map((s) => s.index)).toEqual([0, 1]);
    expect(checkRequirement('storyboard.approved', docs)).toMatchObject({
      ok: false,
      message: '2 storyboard scenes to plan and draw',
    });
    const shots = [f.shot({ index: 0 }), f.shot({ index: 1 })];
    const clips: Clip[] = [
      f.clip({ index: 0, sceneId: scene(0).id, shots: [{ ...shots[0]!, board: board(shots[0]!) }] }),
      f.clip({ index: 1, sceneId: scene(1).id, shots: [{ ...shots[1]!, board: null }] }),
      f.clip({ index: 2, sceneId: scene(2).id, shots: [f.shot()] }),
    ];
    const planned = { ...docs, clips: f.byId(clips) };
    const p = storyboardProgress(planned);
    expect(p).toMatchObject({ scenes: 2, planned: 2, shots: 2, approved: 0 });
    expect(p.pending).toEqual(['c1-s1 (unapproved)', 'c2-s2 (missing)']);
    expect(checkRequirement('storyboard.approved', planned)).toMatchObject({
      ok: false,
      message: '0 of 2 storyboard frames approved',
    });
    const done = {
      ...planned,
      clips: f.byId(
        clips.map((c) => ({
          ...c,
          shots: c.shots.map((s) => ({ ...s, board: { ...board(s), approved: true } })),
        })),
      ),
    };
    expect(checkRequirement('storyboard.approved', done)).toMatchObject({ ok: true });
    const off = {
      ...docs,
      project: f.project({ settings: ProjectSettingsSchema.parse({ storyboard: { enabled: false } }) }),
    };
    expect(checkRequirement('storyboard.approved', off)).toEqual({
      ok: true,
      message: 'The storyboard is off',
      id: 'storyboard.approved',
    });
  });
});

describe('animatic (docs/design/storyboard.md#animatic)', () => {
  it('lays the frames as stills for their shot or dialogue length, with dialogue and captions', () => {
    const { docs, mira, board } = setup();
    const a = f.shot({
      index: 0,
      durationSec: 4,
      dialogue: [{ characterId: mira.id, line: 'Who keeps sending these?' }],
    });
    const b = f.shot({ index: 1, durationSec: 3 });
    const mix = f.media({ mime: 'audio/wav', path: 'media/dialogue/a.wav', durationSec: 5.2 });
    const clip = f.clip({
      sceneId: scene(0).id,
      shots: [
        {
          ...a,
          board: board(a, {
            audio: {
              mode: 'tts',
              dialogue: mix,
              lines: [
                {
                  index: 0,
                  characterId: mira.id,
                  text: 'Who keeps sending these?',
                  start: 0.4,
                  end: 2.6,
                  media: null,
                },
              ],
              voiceLocks: {},
              lipSync: 'none',
            },
          }),
        },
        { ...b, board: board(b) },
        f.shot({ index: 2 }),
      ],
    });
    const t = assembleAnimatic({
      clips: [clip],
      fps: 24,
      width: 320,
      height: 180,
      captions: true,
      characters: docs.characters,
    });
    const [video, , dialogue, titles] = t.tracks;
    expect(t.tracks.map((x) => x.name)).toEqual(['Video', 'Music', 'Dialogue', 'Titles']);
    expect(video!.items.map((i) => [(i as { out: number }).out, (i as { start: number }).start])).toEqual([
      [5.2, 0],
      [3, 5.2],
    ]);
    expect(video!.items.every((i) => (i as { transitionIn?: unknown }).transitionIn == null)).toBe(true);
    expect(dialogue!.items).toEqual([
      expect.objectContaining({ start: 0, out: 5.2, source: { type: 'media', media: mix } }),
    ]);
    expect(titles!.items).toEqual([
      expect.objectContaining({ start: 0.4, text: 'Mira: Who keeps sending these?' }),
    ]);
    // stills are pictures only
    expect(audioSegments(t).map((s) => s.media.path)).toEqual(['media/dialogue/a.wav']);
    expect(
      renderInputs(t)
        .map((m) => m.mime)
        .sort(),
    ).toEqual(['audio/wav', 'image/png', 'image/png']);
  });

  it('renders stills by looping the image in the chunk graph', () => {
    const { board } = setup();
    const shot = f.shot({ durationSec: 2 });
    const t = assembleAnimatic({
      clips: [f.clip({ shots: [{ ...shot, board: board(shot) }] })],
      fps: 24,
      width: 320,
      height: 180,
    });
    const g = chunkGraph(
      t,
      { index: 0, start: 0, end: 2, frames: 48 },
      {
        quality: 'draft',
        inputPath: (m) => `/in/${m.hash}`,
        textPath: (i) => `/t/${i}`,
      },
    );
    const i = g.args.indexOf('-loop');
    expect(g.args.slice(i, i + 6)).toEqual(['-loop', '1', '-framerate', '24', '-t', '2.25']);
    expect(g.args).not.toContain('-ss');
    expect(g.args.join(' ')).toContain('[0:v]trim=start=0:end=2,setpts=PTS-STARTPTS,scale=320:180');
  });
});

describe('screenplay import (docs/design/storyboard.md#screenplay-import)', () => {
  const FOUNTAIN = `Title: The Night Ferry
Author: A. Writer

/* a boneyard note */
INT. FERRY CABIN - NIGHT

= Ada finds the ticket.

Rain on the porthole. [[a note]] ADA (40s) counts coins.

ADA
(to herself)
One more crossing.
Just one.

ELI (O.S.)
Last call!

CUT TO:

.FLASHBACK - THE PIER

@McGREGOR
Tide's turning.

>THE END<
`;

  it('reads Fountain: headings, synopses, cues, parentheticals, extensions and forced elements', () => {
    const s = parseFountain(FOUNTAIN);
    expect(s.title).toBe('The Night Ferry');
    expect(s.scenes.map((x) => x.heading)).toEqual(['INT. FERRY CABIN - NIGHT', 'FLASHBACK - THE PIER']);
    const [cabin, pier] = s.scenes;
    expect(cabin).toMatchObject({
      location: 'Ferry Cabin',
      timeOfDay: 'night',
      summary: 'Ada finds the ticket.',
    });
    expect(cabin!.action).toBe('Rain on the porthole.  ADA (40s) counts coins.');
    expect(cabin!.dialogue).toEqual([
      { character: 'ADA', line: 'One more crossing. Just one.', parenthetical: 'to herself' },
      { character: 'ELI', line: 'Last call!' },
    ]);
    expect(cabin!.characters).toEqual(['ADA', 'ELI']);
    expect(pier!.dialogue).toEqual([{ character: 'McGREGOR', line: "Tide's turning." }]);
    expect(sceneSeconds(cabin!)).toBeGreaterThanOrEqual(10);
  });

  it('reads Final Draft paragraphs and entities, and rebuilds Fountain from PDF lines', () => {
    const fdx = parseFdx(
      '<FinalDraft><Content><Paragraph Type="Scene Heading"><Text>EXT. ROAD - DAY</Text></Paragraph>' +
        '<Paragraph Type="Action"><Text>Fish &amp; chips.</Text></Paragraph>' +
        '<Paragraph Type="Character"><Text>TOM</Text></Paragraph>' +
        '<Paragraph Type="Parenthetical"><Text>(quietly)</Text></Paragraph>' +
        '<Paragraph Type="Dialogue"><Text>Hi </Text><Text Style="Italic">there</Text></Paragraph>' +
        '</Content><TitlePage><Content><Paragraph><Text>Road Story</Text></Paragraph></Content></TitlePage></FinalDraft>',
    );
    expect(fdx).toEqual({
      title: 'Road Story',
      scenes: [
        expect.objectContaining({
          heading: 'EXT. ROAD - DAY',
          action: 'Fish & chips.',
          dialogue: [{ character: 'TOM', line: 'Hi there', parenthetical: 'quietly' }],
        }),
      ],
    });
    expect(() => parseFdx('<xml/>')).toThrow();
    const text = fountainFromPdfLines([
      { page: 1, x: 108, y: 72, text: '1   INT. ROOM - DAY   1' },
      { page: 1, x: 108, y: 96, text: 'A door opens.' },
      { page: 1, x: 266, y: 120, text: 'ANNA' },
      { page: 1, x: 180, y: 132, text: 'Hello.' },
      { page: 2, x: 540, y: 60, text: '2.' },
      { page: 2, x: 266, y: 84, text: "ANNA (CONT'D)" },
      { page: 2, x: 180, y: 96, text: 'Again.' },
      { page: 2, x: 400, y: 120, text: '(MORE)' },
    ]);
    expect(text).toBe("INT. ROOM - DAY\n\nA door opens.\n\nANNA\nHello.\n\nANNA (CONT'D)\nAgain.\n");
    expect(parseFountain(text).scenes[0]!.dialogue).toEqual([
      { character: 'ANNA', line: 'Hello.' },
      { character: 'ANNA', line: 'Again.' },
    ]);
  });

  it('detects formats, parses headings and maps the script to the screenwriter shape', () => {
    expect(detectScriptFormat('a.pdf', '', '')).toBe('pdf');
    expect(detectScriptFormat('x', '', '%PDF-1.7')).toBe('pdf');
    expect(detectScriptFormat('a.fdx', '', '')).toBe('fdx');
    expect(detectScriptFormat('x', '', '<?xml?><FinalDraft>')).toBe('fdx');
    expect(detectScriptFormat('a.fountain', 'text/plain', 'INT.')).toBe('fountain');
    expect(parseHeading('INT./EXT. CAR - MOVING - NIGHT')).toEqual({
      location: 'Car - Moving',
      timeOfDay: 'night',
    });
    expect(parseHeading('EXT. HARBOUR ROAD #12#')).toEqual({ location: 'Harbour Road', timeOfDay: '' });
    const out = importedToScreenplayOutput(parseFountain(FOUNTAIN), 'Fallback');
    expect(out.characters.map((c) => [c.name, c.role])).toEqual([
      ['Ada', 'protagonist'],
      ['Eli', 'minor'],
      ['Mcgregor', 'minor'],
    ]);
    expect(out.locations.map((l) => l.name)).toEqual(['Ferry Cabin', 'Flashback - The Pier']);
    expect(parseHeading('INT. ROOM - LATER')).toEqual({ location: 'Room', timeOfDay: 'later' });
    expect(out.scenes[0]!.dialogue[0]).toMatchObject({ character: 'Ada', parenthetical: 'to herself' });
    expect(out.outline.map((b) => b.estDurationSec)).toEqual(out.scenes.map((s) => s.estDurationSec));
    expect(() => importedToScreenplayOutput({ title: '', scenes: [] }, 'x')).toThrow('no scene found');
  });
});

describe('shot list (docs/design/storyboard.md#shot-list)', () => {
  it('writes one CSV row per shot, quoting commas, quotes and line breaks', () => {
    const { docs, mira } = setup();
    const lamp = f.element({ name: 'Lamp room' });
    const clip = f.clip({
      sceneId: scene(0).id,
      shots: [
        f.shot({
          characterIds: [mira.id],
          elementIds: [lamp.id],
          description: 'She says "go", then runs',
          action: 'Line one\nline two',
          dialogue: [{ characterId: mira.id, line: 'Go, now!' }],
        }),
      ],
    });
    const csv = shotListCsv({ ...docs, elements: f.byId([lamp]), clips: f.byId([clip]) });
    expect(csv.startsWith('﻿scene,clip,shot,duration_sec')).toBe(true);
    const row = csv.split('\r\n')[1]!;
    expect(row).toBe(
      '1. INT. ROOM 1 - NIGHT,1,1,5.0,medium,tracking,cut,Mira,Lamp room,,"She says ""go"", then runs","Line one\nline two","Mira: Go, now!",missing,none',
    );
  });
});

describe('set plates (docs/design/storyboard.md#set-plates)', () => {
  const plateSetup = () => {
    const sammy = f.character({ name: 'Sammy' });
    const rosie = f.character({ name: 'Rosie' });
    const meadow = f.element({
      name: 'Trailhead Meadow',
      kind: 'location',
      description: 'A sunny meadow before a wall of pines. Daisies everywhere.',
    });
    const sign = f.element({
      name: 'Wooden Trail Sign',
      kind: 'prop',
      description: 'One round post with one blank plank. Weathered wood.',
    });
    const sc: Scene = {
      ...scene(0),
      location: 'Trailhead Meadow',
      timeOfDay: 'early morning',
      continuity:
        'The low sun is behind the camera. The dirt trail leaves the sign toward frame right. Sammy wears his blue T-shirt.',
    };
    const a = f.shot({ index: 0, characterIds: [sammy.id, rosie.id], elementIds: [meadow.id] });
    const b = f.shot({ index: 1, characterIds: [sammy.id], elementIds: [meadow.id, sign.id] });
    const clip = f.clip({ sceneId: sc.id, shots: [a, b] });
    const docs = f.docs({
      project: f.project({
        settings: ProjectSettingsSchema.parse({
          generation: { promptVersion: 6 },
          storyboard: { plate: true },
        }),
      }),
      screenplay: f.screenplay({ scenes: [sc] }),
      characters: f.byId([sammy, rosie]),
      elements: f.byId([meadow, sign]),
      clips: f.byId([clip]),
    });
    return { docs, clip, sc, meadow, sign };
  };

  it("draws the scene's set from every shot's place and props, with nobody and no sentence about anybody", () => {
    const { docs, clip } = plateSetup();
    const ctx = plateContextOf(clip, docs)!;
    expect(ctx.characters).toEqual([]);
    expect((ctx.elements ?? []).map((e) => e.name)).toEqual(['Trailhead Meadow', 'Wooden Trail Sign']);
    const text = platePrompt(ctx, ['Trailhead Meadow, the place', 'Wooden Trail Sign, a prop']);
    expect(text).toContain("The scene's set alone, empty");
    expect(text).toContain('The dirt trail leaves the sign toward frame right');
    expect(text).not.toMatch(/Sammy|Rosie/);
    expect(text).toContain(
      'Reference images, in order: 1 Trailhead Meadow, the place; 2 Wooden Trail Sign, a prop.',
    );
    const req = compilePlateRequest(ctx, {
      referenceUris: ['data:m', 'data:s'],
      referenceLabels: [],
      model: 'img',
    });
    expect(req.model).toBe('img');
    expect(req.input.slice(1)).toEqual([
      { type: 'image', uri: 'data:m' },
      { type: 'image', uri: 'data:s' },
    ]);
    expect(req.parameters).toMatchObject({ dimensions: { width: 1280, height: 720 }, output_count: 1 });
    // a scene with no place or prop has no set to draw
    expect(plateContextOf(f.clip({ shots: [f.shot()] }), docs)).toBeNull();
  });

  it('names no one, by name or by kind, and draws no body: a scene about "the pandas\' boots" drew two pandas', () => {
    const { docs, clip } = plateSetup();
    const panda = (c: (typeof docs.characters)[string]) => ({
      ...c,
      identity: {
        ...c.identity,
        gender: '',
        ethnicity: 'giant panda (stylised plush cartoon, no human features)',
      },
    });
    const pandas = {
      ...docs,
      characters: Object.fromEntries(Object.entries(docs.characters).map(([id, c]) => [id, panda(c)])),
      screenplay: f.screenplay({
        style: {
          visual:
            'High-end animated-feature 3D render with a premium plush-toy finish: dense velvety short fur with soft edges, subtle subsurface scattering in ears and cheeks, rounded shapes, no text anywhere',
          palette: 'warm cream-white and deep charcoal panda fur, sky blue and khaki, pine green',
          camera: '',
          lighting:
            'soft global illumination, warm skin-and-fur subsurface glow, believable single sun direction',
        },
        scenes: [
          {
            ...docs.screenplay!.scenes[0]!,
            continuity:
              "The sun is low behind the camera. The meadow grass reaches just above the pandas' boots. One trail sign stands where the grass meets the pines. In every walking shot the pandas travel from left to right. The log and the boulders are far apart, so when all four are in the clearing they are small and widely separated.",
          },
        ],
      }),
    };
    const ctx = plateContextOf(clip, pandas)!;
    expect(ctx.castKinds).toEqual(['panda', 'pandas']);
    // people give no kind: "no people" covers them, and an ethnicity's words colour a set too (white daisies)
    expect(plateContextOf(clip, docs)!.castKinds).toEqual([]);
    expect(castKinds([{ identity: { ...f.character().identity, gender: '', ethnicity: 'White' } }])).toEqual(
      [],
    );
    const text = platePrompt(ctx);
    expect(text).not.toMatch(/panda|Sammy|Rosie|\bfur\b|\bears\b/i);
    // what holds for the place stays: the light, the sign, the look and the palette's other colours
    expect(text).toContain('The sun is low behind the camera.');
    expect(text).toContain('One trail sign stands where the grass meets the pines.');
    expect(text).toContain('High-end animated-feature 3D render with a premium plush-toy finish');
    // no sentence that speaks of someone, and no palette, whose costume colours dyed a set's pines pink
    expect(text).not.toMatch(/all four|small and widely separated|palette|sky blue/);
    expect(text).toContain(`Avoid: ${PLATE_AVOID}.`);
  });

  it('is current while its scene is as it was drawn, and drawn again when the scene or a place changes', () => {
    const { docs, clip, sc, meadow } = plateSetup();
    const hash = platePromptHash(plateContextOf(clip, docs)!);
    const drawn = {
      ...clip,
      plate: {
        keyframe: f.imageMedia(),
        promptHash: hash,
        prompt: 'p',
        taskIds: [],
        createdAt: '2026-12-11T00:00:00.000Z',
      },
    };
    expect(plateCurrent(drawn, docs)).toBe(true);
    expect(plateCurrent(clip, docs)).toBe(false);
    const relit = {
      ...docs,
      screenplay: f.screenplay({ scenes: [{ ...sc, continuity: 'Sunset light from the left.' }] }),
    };
    expect(plateCurrent(drawn, relit)).toBe(false);
    const moved = {
      ...docs,
      elements: { ...docs.elements, [meadow.id]: { ...meadow, description: 'A rocky meadow.' } },
    };
    expect(plateCurrent(drawn, moved)).toBe(false);
  });

  it("names the plate as the scene's set in a frame's prompt", () => {
    const { docs, clip } = plateSetup();
    const shot = clip.shots[1]!;
    const ctx = { ...shotContextOf(shot, docs, clip), sceneReference: 'plate' as const };
    expect(compileShotPrompt(ctx, 'keyframe')).toContain(PLATE_PHRASE);
    expect(compileShotPrompt({ ...ctx, sceneReference: true }, 'keyframe')).not.toContain(PLATE_PHRASE);
  });

  it('tells a frame of more than 600 words briefly from version 6, and leaves version 5 as it was', () => {
    const { docs, clip } = plateSetup();
    const long =
      'The meadow grass reaches just above the boots, a band of grass below both pairs of boots. '.repeat(40);
    const shot = { ...clip.shots[1]!, description: 'Sammy stands at the start of the trail.' };
    const heavy = {
      ...docs,
      characters: Object.fromEntries(
        Object.entries(docs.characters).map(([id, c]) => [
          id,
          { ...c, identity: { ...c.identity, face: long } },
        ]),
      ),
    };
    const v6 = shotContextOf(shot, heavy, clip);
    const told = compileShotPrompt(v6, 'keyframe');
    expect(wordCount(told)).toBeLessThan(wordCount(long));
    expect(told).not.toContain(long.trim());
    const v5 = { ...v6, settings: ProjectSettingsSchema.parse({ generation: { promptVersion: 5 } }) };
    expect(wordCount(compileShotPrompt(v5, 'keyframe'))).toBeGreaterThan(KEYFRAME_WORDS);
    // a short frame is not changed
    const short = shotContextOf(shot, docs, clip);
    expect(compileShotPrompt(short, 'keyframe')).toBe(
      compileShotPrompt(
        {
          ...short,
          settings: { ...short.settings, generation: { ...short.settings.generation, promptVersion: 5 } },
        },
        'keyframe',
      ),
    );
  });
});
