import { describe, expect, it } from 'vitest';
import {
  AMBIENCE_TRACK_ID,
  applyOps,
  creditLine,
  creditsText,
  DEFAULT_TRACK_IDS,
  EFFECTS_TRACK_ID,
  effectiveKind,
  emptyTimeline,
  FREESOUND_FIELDS,
  FREESOUND_KIND_SPECS,
  FREESOUND_KINDS,
  FREESOUND_MAX_COPIES,
  FreesoundPlaceInputSchema,
  freesoundQuery,
  kindOfCategory,
  licenseAllowed,
  licenseName,
  licenseShort,
  newId,
  normalizeFreesoundPage,
  normalizeFreesoundSound,
  PlacementError,
  parseFreesoundLicense,
  placementItems,
  placementPieces,
  queryString,
  type Resource,
  SceneSchema,
  type SoundDesign,
  SoundDesignSchema,
  type StockCredit,
  soundtrackSummary,
  stockCredits,
  type Timeline,
  type TimelineOp,
} from '../src';
import * as f from '../src/testing/fixtures';

const filterOf = (
  input: Parameters<typeof freesoundQuery>[0],
  defaults?: Parameters<typeof freesoundQuery>[1],
) => freesoundQuery(input, defaults).filter;

describe('Freesound search query', () => {
  it('maps every kind to its Freesound category', () => {
    expect(filterOf({ kind: 'effect' })).toContain('category:"Sound effects"');
    expect(filterOf({ kind: 'ambience' })).toContain('category:Soundscapes');
    expect(filterOf({ kind: 'music' })).toContain('category:Music');
    expect(filterOf({ kind: 'speech' })).toContain('category:Speech');
    expect(filterOf({ kind: 'instrument' })).toContain('category:"Instrument samples"');
    expect(filterOf({ kind: 'any' })).not.toContain('category:');
    expect(FREESOUND_KINDS.every((k) => FREESOUND_KIND_SPECS[k])).toBe(true);
  });

  it('asks for the project’s licences, all of them meaning no filter', () => {
    expect(filterOf({})).toBe('license:("Creative Commons 0" OR Attribution)');
    expect(filterOf({}, { licenses: ['by-nc', 'cc0'] })).toBe(
      'license:("Creative Commons 0" OR "Attribution NonCommercial")',
    );
    expect(filterOf({ licenses: ['cc0'] }, { licenses: ['by'] })).toBe('license:"Creative Commons 0"');
    expect(filterOf({ licenses: ['cc0', 'by', 'by-nc', 'sampling+'] })).toBe('');
    expect(freesoundQuery({ licenses: ['by', 'cc0', 'by'] }).licenses).toEqual(['cc0', 'by']);
  });

  it('builds duration, loopable and tempo filters, sorts and pages', () => {
    const q = freesoundQuery({
      query: 'rain roof',
      kind: 'ambience',
      minSec: 10,
      loopable: true,
      bpmMax: 100,
      sort: 'downloads',
      page: 2,
      pageSize: 30,
      licenses: ['cc0'],
    });
    expect(q.filter).toBe(
      'category:Soundscapes duration:[10 TO *] license:"Creative Commons 0" loopable:true bpm:[* TO 100]',
    );
    expect(Object.fromEntries(q.params)).toEqual({
      query: 'rain roof',
      filter: q.filter,
      sort: 'downloads_desc',
      fields: FREESOUND_FIELDS,
      page: '2',
      page_size: '30',
    });
    expect(filterOf({ maxSec: 2.5, licenses: ['cc0', 'by', 'by-nc', 'sampling+'] })).toBe(
      'duration:[* TO 2.5]',
    );
    expect(freesoundQuery({}).params.find(([k]) => k === 'sort')?.[1]).toBe('score');
    expect(freesoundQuery({ sort: 'shortest' }).params.find(([k]) => k === 'sort')?.[1]).toBe('duration_asc');
    // No filter parameter at all when there is none: Freesound answers an empty one with 400
    expect(
      freesoundQuery({ licenses: ['cc0', 'by', 'by-nc', 'sampling+'] }).params.map(([k]) => k),
    ).not.toContain('filter');
    expect(queryString([['filter', 'a:"b c"']])).toBe('filter=a%3A%22b%20c%22');
  });

  it('asks for the fields a FreesoundSound is made of', () => {
    for (const field of ['license', 'previews', 'duration', 'category', 'pack_name', 'bpm', 'loopable'])
      expect(FREESOUND_FIELDS.split(',')).toContain(field);
  });
});

describe('Freesound licences', () => {
  it('reads deed URLs as the API gives them, and names', () => {
    expect(parseFreesoundLicense('http://creativecommons.org/publicdomain/zero/1.0/')).toEqual({
      id: 'cc0',
      version: '1.0',
      url: 'http://creativecommons.org/publicdomain/zero/1.0/',
    });
    expect(parseFreesoundLicense('https://creativecommons.org/licenses/by/4.0/')).toMatchObject({
      id: 'by',
      version: '4.0',
    });
    expect(parseFreesoundLicense('http://creativecommons.org/licenses/by-nc/3.0/')).toMatchObject({
      id: 'by-nc',
      version: '3.0',
    });
    expect(parseFreesoundLicense('http://creativecommons.org/licenses/sampling+/1.0/')).toMatchObject({
      id: 'sampling+',
    });
    expect(parseFreesoundLicense('Attribution NonCommercial').id).toBe('by-nc');
    expect(parseFreesoundLicense('Creative Commons 0').id).toBe('cc0');
    expect(parseFreesoundLicense('Attribution').id).toBe('by');
    expect(parseFreesoundLicense('https://example.com/my-licence').id).toBe('other');
    expect(parseFreesoundLicense('').id).toBe('other');
  });

  it('names licences as Freesound does', () => {
    expect(licenseName({ id: 'by', version: '4.0' })).toBe('Attribution 4.0');
    expect(licenseName({ id: 'cc0', version: '1.0' })).toBe('Creative Commons 0');
    expect(licenseName({ id: 'by-nc', version: '3.0' })).toBe('Attribution NonCommercial 3.0');
    expect(licenseShort({ id: 'by', version: '4.0' })).toBe('CC BY 4.0');
    expect(licenseShort({ id: 'cc0', version: '1.0' })).toBe('CC0');
    expect(licenseShort({ id: 'by-nc', version: '4.0' })).toBe('CC BY-NC 4.0');
  });

  it('allows only the licences named, and never an unknown one', () => {
    expect(licenseAllowed({ id: 'cc0' }, ['cc0', 'by'])).toBe(true);
    expect(licenseAllowed({ id: 'by-nc' }, ['cc0', 'by'])).toBe(false);
    expect(licenseAllowed({ id: 'other' }, ['cc0', 'by', 'by-nc', 'sampling+'])).toBe(false);
  });
});

const apiSound = (over: Record<string, unknown> = {}) => ({
  id: 4242,
  name: 'Door creak.wav',
  tags: ['door', 'creak'],
  description: 'An <b>old</b> door,\n slowly.',
  username: 'jdoe',
  license: 'https://creativecommons.org/licenses/by/4.0/',
  duration: 2.5,
  previews: {
    'preview-hq-mp3': 'https://cdn.freesound.org/previews/4/4242_77-hq.mp3',
    'preview-lq-mp3': 'https://cdn.freesound.org/previews/4/4242_77-lq.mp3',
    'preview-hq-ogg': 'https://cdn.freesound.org/previews/4/4242_77-hq.ogg',
  },
  avg_rating: 4.25,
  num_ratings: 8,
  num_downloads: 1234,
  category: 'Sound effects',
  subcategory: 'Objects / House appliances',
  type: 'wav',
  channels: 2,
  samplerate: 44100,
  pack: 'https://freesound.org/apiv2/packs/321/',
  pack_name: 'Doors',
  bpm: null,
  loopable: false,
  tonality: null,
  single_event: true,
  ...over,
});

describe('Freesound answers normalized', () => {
  it('normalizes a sound', () => {
    const s = normalizeFreesoundSound(apiSound() as never);
    expect(s).toMatchObject({
      id: 4242,
      name: 'Door creak.wav',
      author: 'jdoe',
      url: 'https://freesound.org/s/4242/',
      durationSec: 2.5,
      description: 'An old door, slowly.',
      license: { id: 'by', version: '4.0' },
      kind: 'effect',
      previews: {
        hq: 'https://cdn.freesound.org/previews/4/4242_77-hq.mp3',
        lq: 'https://cdn.freesound.org/previews/4/4242_77-lq.mp3',
      },
      rating: 4.25,
      ratings: 8,
      downloads: 1234,
      pack: { id: 321, name: 'Doors' },
      oneShot: true,
      bpm: null,
    });
    const bare = normalizeFreesoundSound({ id: 7, name: '' } as never);
    expect(bare).toMatchObject({
      name: 'Sound 7',
      author: 'unknown',
      license: { id: 'other' },
      kind: null,
      pack: null,
    });
  });

  it('keeps the sounds of a page and drops what is not one', () => {
    const page = normalizeFreesoundPage(
      { count: 31, next: 'x', previous: null, results: [apiSound(), { nope: true }, apiSound({ id: 4243 })] },
      2,
      15,
    );
    expect(page).toMatchObject({ count: 31, page: 2, pages: 3 });
    expect(page.results.map((s) => s.id)).toEqual([4242, 4243]);
    expect(() => normalizeFreesoundPage({ results: 'no' }, 1, 15)).toThrow();
  });

  it('knows kinds from categories', () => {
    expect(kindOfCategory('Soundscapes')).toBe('ambience');
    expect(kindOfCategory('music')).toBe('music');
    expect(kindOfCategory('Unknown')).toBeNull();
    expect(effectiveKind(undefined, 'music')).toBe('music');
    expect(effectiveKind('any', null)).toBe('effect');
    expect(effectiveKind('ambience', 'effect')).toBe('ambience');
  });
});

describe('placing a sound', () => {
  it('places the whole sound, a part, or cuts it to a length', () => {
    expect(placementPieces({ at: 3, durationSec: 2.5 })).toEqual([
      { start: 3, in: 0, out: 2.5, crossfade: false },
    ]);
    expect(placementPieces({ at: 0, durationSec: 10, in: 2, out: 6, fadeIn: 0.5 })).toEqual([
      { start: 0, in: 2, out: 6, fadeIn: 0.5, crossfade: false },
    ]);
    expect(placementPieces({ at: 1, durationSec: 10, lengthSec: 4, fadeOut: 1 })).toEqual([
      { start: 1, in: 0, out: 4, fadeOut: 1, crossfade: false },
    ]);
    // Longer than the sound without fill: the sound once
    expect(placementPieces({ at: 0, durationSec: 3, lengthSec: 10 })).toEqual([
      { start: 0, in: 0, out: 3, crossfade: false },
    ]);
    // Fades never longer than the item
    expect(placementPieces({ at: 0, durationSec: 1, fadeIn: 2, fadeOut: 2 })[0]).toMatchObject({
      fadeIn: 0.5,
      fadeOut: 0.5,
    });
  });

  it('fills a length with copies that crossfade, the last cut to end on time', () => {
    const pieces = placementPieces({
      at: 10,
      durationSec: 16,
      lengthSec: 40,
      fill: true,
      fadeIn: 2,
      fadeOut: 3,
    });
    // A 16 s part overlaps by 1 s: copies at 10, 25, 40; the last plays 10 s
    expect(pieces.map((p) => [p.start, p.out])).toEqual([
      [10, 16],
      [25, 16],
      [40, 10],
    ]);
    expect(pieces.every((p) => p.crossfade)).toBe(true);
    expect(pieces[0]).toMatchObject({ fadeIn: 2, fadeOut: 1 });
    expect(pieces[1]).toMatchObject({ fadeIn: 1, fadeOut: 1 });
    expect(pieces[2]).toMatchObject({ fadeIn: 1, fadeOut: 3 });
    const end = pieces.at(-1)!.start + pieces.at(-1)!.out - pieces.at(-1)!.in;
    expect(end).toBeCloseTo(50, 6);
    // A short part: the crossfade is a quarter of it
    const short = placementPieces({ at: 0, durationSec: 2, lengthSec: 5, fill: true });
    expect(short[1]!.start).toBeCloseTo(1.5, 6);
    expect(short.at(-1)!.start + short.at(-1)!.out).toBeCloseTo(5, 6);
  });

  it('refuses an empty part and too many copies', () => {
    expect(() => placementPieces({ at: 0, durationSec: 2, in: 2 })).toThrow(PlacementError);
    expect(() => placementPieces({ at: 0, durationSec: 0.5, lengthSec: 600, fill: true })).toThrow(
      new RegExp(`at most ${FREESOUND_MAX_COPIES}`),
    );
  });

  it('makes audio items with the clip gain and equal-power crossfades', () => {
    const media = f.media({ mime: 'audio/mpeg', path: 'media/freesound/x.mp3', durationSec: 4 });
    const items = placementItems(
      placementPieces({ at: 0, durationSec: 4, lengthSec: 7, fill: true }),
      { media, resourceId: 'res_fsnd00000001', label: 'Loop', gainDb: -18 },
      () => newId('item'),
    );
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item).toMatchObject({
        kind: 'audio',
        label: 'Loop',
        audio: { gainDb: -18, fadeCurve: 'equal_power' },
      });
      expect(item.source).toEqual({ type: 'media', media, resourceId: 'res_fsnd00000001' });
    }
    const one = placementItems(
      placementPieces({ at: 2, durationSec: 4 }),
      { media, resourceId: 'res_fsnd00000001', label: 'Hit' },
      () => newId('item'),
    );
    expect(one[0]!.audio).toBeUndefined();
    // The items go on a track as they are
    const t = applyOps(emptyTimeline({ fps: 24, width: 1280, height: 720 }), [
      { op: 'add_track', track: { id: EFFECTS_TRACK_ID, kind: 'audio', name: 'Effects', role: 'effects' } },
      ...items.map((item) => ({ op: 'insert' as const, trackId: EFFECTS_TRACK_ID, item })),
    ]);
    expect(t.tracks.find((x) => x.id === EFFECTS_TRACK_ID)!.items).toHaveLength(2);
  });

  it('validates a place: a sound or a query, fill with a length, out after in', () => {
    expect(FreesoundPlaceInputSchema.safeParse({ soundId: 1, at: 0 }).success).toBe(true);
    expect(FreesoundPlaceInputSchema.safeParse({ query: 'rain', at: 0 }).success).toBe(true);
    expect(FreesoundPlaceInputSchema.safeParse({ at: 0 }).success).toBe(false);
    expect(FreesoundPlaceInputSchema.safeParse({ soundId: 1, query: 'rain', at: 0 }).success).toBe(false);
    expect(FreesoundPlaceInputSchema.safeParse({ soundId: 1, at: 0, fill: true }).success).toBe(false);
    expect(FreesoundPlaceInputSchema.safeParse({ soundId: 1, at: 0, in: 3, out: 2 }).success).toBe(false);
  });
});

const credit = (
  id: string,
  name: string,
  license = 'https://creativecommons.org/licenses/by/4.0/',
): StockCredit => ({
  source: 'freesound',
  id,
  name,
  author: `author${id}`,
  url: `https://freesound.org/s/${id}/`,
  license: parseFreesoundLicense(license),
});

function stockResource(id: string, c: StockCredit): Resource {
  return {
    id,
    kind: 'audio',
    role: 'sfx',
    name: c.name,
    media: f.media({ mime: 'audio/mpeg', path: `media/freesound/${id}.mp3`, durationSec: 30 }),
    createdAt: '2026-12-17T00:00:00.000Z',
    origin: 'stock',
    status: 'ready',
    credit: c,
  };
}

const audioItem = (resource: Resource, start: number, len = 2) => ({
  id: newId('item'),
  kind: 'audio' as const,
  source: { type: 'media' as const, media: resource.media, resourceId: resource.id },
  start,
  in: 0,
  out: len,
});

describe('credits', () => {
  it('lists the cut’s stock sounds once each, in the order they first play, in Freesound’s format', () => {
    const a = stockResource('res_fsnd0000000a', credit('10', 'Rain.wav'));
    const b = stockResource(
      'res_fsnd0000000b',
      credit('11', 'Door', 'http://creativecommons.org/publicdomain/zero/1.0/'),
    );
    const unused = stockResource('res_fsnd0000000c', credit('12', 'Unused'));
    const t = applyOps(emptyTimeline({ fps: 24, width: 1280, height: 720 }), [
      { op: 'add_track', track: { id: EFFECTS_TRACK_ID, kind: 'audio', name: 'Effects', role: 'effects' } },
      { op: 'insert', trackId: EFFECTS_TRACK_ID, item: audioItem(a, 12) },
      { op: 'insert', trackId: EFFECTS_TRACK_ID, item: audioItem(b, 4) },
      { op: 'insert', trackId: DEFAULT_TRACK_IDS.audio, item: audioItem(a, 1) },
    ]);
    const credits = stockCredits(t, { [a.id]: a, [b.id]: b, [unused.id]: unused });
    expect(credits.map((c) => [c.id, c.firstAt])).toEqual([
      ['10', 1],
      ['11', 4],
    ]);
    expect(credits[0]!.line).toBe(
      'Rain.wav by author10 -- https://freesound.org/s/10/ -- License: Attribution 4.0',
    );
    expect(creditLine(credits[1]!)).toBe(
      'Door by author11 -- https://freesound.org/s/11/ -- License: Creative Commons 0',
    );
    expect(creditsText(credits).split('\n')).toEqual([
      'Sounds from Freesound (freesound.org):',
      credits[0]!.line,
      credits[1]!.line,
    ]);
    expect(creditsText([])).toBe('');
    expect(stockCredits(null, {})).toEqual([]);
  });

  it('credits the stock sounds a bounced sound design plays', () => {
    const sample = stockResource('res_fsnd0000000d', credit('13', 'Gravel'));
    const design = SoundDesignSchema.parse({
      id: 'snd_0000000001',
      name: 'Steps',
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:00:00.000Z',
      durationSec: 2,
      seed: 1,
      layers: [
        {
          id: 'l1',
          name: 'Sample',
          duration: 2,
          source: { kind: 'sample', media: sample.media, resourceId: sample.id, out: 2 },
        },
      ],
    }) as SoundDesign;
    const bounce: Resource = {
      ...stockResource('res_bounce000001', credit('x', 'x')),
      origin: 'synthesized',
      credit: undefined,
      synthesis: { soundId: design.id, designHash: 'abc' },
    };
    const t = applyOps(emptyTimeline({ fps: 24, width: 1280, height: 720 }), [
      { op: 'insert', trackId: DEFAULT_TRACK_IDS.audio, item: audioItem(bounce, 3) },
    ]);
    expect(
      stockCredits(t, { [sample.id]: sample, [bounce.id]: bounce }, { [design.id]: design }).map((c) => c.id),
    ).toEqual(['13']);
  });
});

describe('the soundtrack summary', () => {
  it('gives each scene’s span and sound, and the gaps', () => {
    const scenes = [0, 1].map((index) =>
      SceneSchema.parse({ id: newId('scene'), index, heading: `SCENE ${index + 1}`, estDurationSec: 10 }),
    );
    const clips = scenes.map((s, i) => f.clip({ sceneId: s.id, index: i }));
    const take = (clipId: string, start: number) => ({
      id: newId('item'),
      kind: 'video' as const,
      source: {
        type: 'take' as const,
        clipId,
        shotId: newId('shot'),
        takeId: newId('take'),
        media: f.media({ durationSec: 10 }),
      },
      start,
      in: 0,
      out: 10,
      speed: 1,
      volume: 1,
    });
    const rain = stockResource('res_fsnd0000000e', credit('20', 'Rain'));
    const music = stockResource('res_fsnd0000000f', credit('21', 'Piano'));
    const ops: TimelineOp[] = [
      { op: 'insert', trackId: DEFAULT_TRACK_IDS.video, item: take(clips[0]!.id, 0) },
      { op: 'insert', trackId: DEFAULT_TRACK_IDS.video, item: take(clips[1]!.id, 10) },
      { op: 'add_track', track: { id: AMBIENCE_TRACK_ID, kind: 'audio', name: 'Ambience', role: 'effects' } },
      { op: 'insert', trackId: AMBIENCE_TRACK_ID, item: audioItem(rain, 0, 10) },
      { op: 'insert', trackId: DEFAULT_TRACK_IDS.audio, item: audioItem(music, 0, 4) },
    ];
    const t: Timeline = applyOps(emptyTimeline({ fps: 24, width: 1280, height: 720 }), ops);
    const summary = soundtrackSummary(
      f.docs({
        timeline: t,
        resources: { [rain.id]: rain, [music.id]: music },
        clips: Object.fromEntries(clips.map((c) => [c.id, c])),
        screenplay: f.screenplay({ scenes }),
      }),
    );
    expect(summary.durationSec).toBe(20);
    expect(summary.scenes.map((s) => [s.heading, s.start, s.end, s.ambience, s.music, s.effects])).toEqual([
      ['SCENE 1', 0, 10, 1, 1, 0],
      ['SCENE 2', 10, 20, 0, 0, 0],
    ]);
    expect(summary.gaps).toEqual([
      { kind: 'music', start: 4, end: 20, sceneId: null },
      { kind: 'effects', start: 10, end: 20, sceneId: scenes[1]!.id },
    ]);
    const ambience = summary.items.find((i) => i.trackId === AMBIENCE_TRACK_ID)!;
    expect(ambience).toMatchObject({
      stem: 'effects',
      ambience: true,
      source: 'stock',
      credit: 'Rain by author20 (CC BY 4.0)',
    });
    expect(summary.items.filter((i) => i.source === 'take')).toHaveLength(2);
    expect(soundtrackSummary(f.docs()).items).toEqual([]);
  });
});
