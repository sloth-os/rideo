import { rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { runFfmpeg } from './media';

/**
 * Mock Freesound (docs/design/freesound.md#mock-gateway): APIv2's search, sound, similar and pack resources over a
 * catalogue of 24 sounds, answered as the real API answers (licences as deed URLs, previews on a CDN path, the Broad
 * Sound Taxonomy's categories), and MP3 previews made with ffmpeg. A query with `rate-limit` answers 429 and one with
 * `bad-key` 401, like Freesound.
 */

type LicenseKey = 'cc0' | 'by3' | 'by4' | 'bync3' | 'bync4' | 'sampling';

export const MOCK_LICENSES: Record<LicenseKey, { url: string; name: string }> = {
  cc0: { url: 'http://creativecommons.org/publicdomain/zero/1.0/', name: 'Creative Commons 0' },
  by3: { url: 'http://creativecommons.org/licenses/by/3.0/', name: 'Attribution' },
  by4: { url: 'https://creativecommons.org/licenses/by/4.0/', name: 'Attribution' },
  bync3: { url: 'http://creativecommons.org/licenses/by-nc/3.0/', name: 'Attribution NonCommercial' },
  bync4: { url: 'https://creativecommons.org/licenses/by-nc/4.0/', name: 'Attribution NonCommercial' },
  sampling: { url: 'http://creativecommons.org/licenses/sampling+/1.0/', name: 'Sampling+' },
};

export interface MockFreesoundSound {
  id: number;
  name: string;
  tags: string[];
  description: string;
  username: string;
  license: LicenseKey;
  duration: number;
  category: 'Sound effects' | 'Soundscapes' | 'Music' | 'Speech' | 'Instrument samples';
  subcategory: string;
  rating: number;
  ratings: number;
  downloads: number;
  created: string;
  pack?: { id: number; name: string };
  bpm?: number;
  loopable?: boolean;
  tonality?: string;
  oneShot?: boolean;
}

const fx = 'Sound effects';
export const FREESOUND_CATALOGUE: MockFreesoundSound[] = [
  {
    id: 100001,
    name: 'Wooden door creak.wav',
    tags: ['door', 'creak', 'wood', 'squeak', 'old'],
    description: 'An old <b>wooden</b> door opening slowly, creaking.',
    username: 'foleyfan',
    license: 'cc0',
    duration: 2.4,
    category: fx,
    subcategory: 'Objects / House appliances',
    rating: 4.2,
    ratings: 31,
    downloads: 5300,
    created: '2019-04-02T10:00:00',
    oneShot: true,
  },
  {
    id: 100002,
    name: 'Door slam heavy',
    tags: ['door', 'slam', 'impact', 'heavy'],
    description: 'A heavy door slammed shut.',
    username: 'doorman',
    license: 'by4',
    duration: 1.1,
    category: fx,
    subcategory: 'Objects / House appliances',
    rating: 4.0,
    ratings: 12,
    downloads: 2100,
    created: '2021-06-11T09:00:00',
    pack: { id: 9001, name: 'Doors session' },
    oneShot: true,
  },
  {
    id: 100003,
    name: 'Door knock three times',
    tags: ['door', 'knock', 'wood', 'knocking'],
    description: 'Three knocks on a wooden door.',
    username: 'doorman',
    license: 'by3',
    duration: 1.8,
    category: fx,
    subcategory: 'Objects / House appliances',
    rating: 3.8,
    ratings: 9,
    downloads: 1800,
    created: '2021-06-11T09:05:00',
    pack: { id: 9001, name: 'Doors session' },
  },
  {
    id: 100004,
    name: 'Footsteps on gravel',
    tags: ['footsteps', 'gravel', 'walking', 'steps'],
    description: 'Walking at a steady pace on gravel.',
    username: 'walker',
    license: 'cc0',
    duration: 8.5,
    category: fx,
    subcategory: 'Human sounds and actions',
    rating: 4.4,
    ratings: 40,
    downloads: 9100,
    created: '2018-09-20T12:00:00',
    pack: { id: 9002, name: 'Footsteps' },
    loopable: true,
  },
  {
    id: 100005,
    name: 'Footstep gravel single',
    tags: ['footstep', 'gravel', 'step'],
    description: 'One footstep on gravel.',
    username: 'walker',
    license: 'cc0',
    duration: 0.4,
    category: fx,
    subcategory: 'Human sounds and actions',
    rating: 3.9,
    ratings: 6,
    downloads: 700,
    created: '2018-09-20T12:10:00',
    pack: { id: 9002, name: 'Footsteps' },
    oneShot: true,
  },
  {
    id: 100006,
    name: 'Glass breaking',
    tags: ['glass', 'break', 'shatter', 'impact'],
    description: 'A bottle smashed on concrete.',
    username: 'smasher',
    license: 'bync4',
    duration: 1.6,
    category: fx,
    subcategory: 'Objects / House appliances',
    rating: 4.6,
    ratings: 55,
    downloads: 12000,
    created: '2020-01-15T15:00:00',
    oneShot: true,
  },
  {
    id: 100007,
    name: 'Car passing by',
    tags: ['car', 'vehicle', 'pass', 'traffic', 'whoosh'],
    description: 'A car passing from left to right.',
    username: 'roadside',
    license: 'by4',
    duration: 6.2,
    category: fx,
    subcategory: 'Vehicles',
    rating: 4.1,
    ratings: 22,
    downloads: 4300,
    created: '2022-03-03T08:00:00',
  },
  {
    id: 100008,
    name: 'Dog barking',
    tags: ['dog', 'bark', 'animal'],
    description: 'A medium dog barking twice.',
    username: 'petsounds',
    license: 'cc0',
    duration: 3,
    category: fx,
    subcategory: 'Animals',
    rating: 3.7,
    ratings: 14,
    downloads: 3900,
    created: '2017-07-07T07:00:00',
  },
  {
    id: 100009,
    name: 'UI click soft',
    tags: ['ui', 'click', 'interface', 'button'],
    description: 'A soft interface click.',
    username: 'pixelbeep',
    license: 'cc0',
    duration: 0.4,
    category: fx,
    subcategory: 'Electronic / Design',
    rating: 4.3,
    ratings: 18,
    downloads: 15000,
    created: '2023-02-02T02:00:00',
    oneShot: true,
  },
  {
    id: 100010,
    name: 'Thunder clap',
    tags: ['thunder', 'storm', 'weather'],
    description: 'A close thunder clap with a long rumble.',
    username: 'stormchaser',
    license: 'sampling',
    duration: 7.5,
    category: fx,
    subcategory: 'Natural elements and explosions',
    rating: 4.5,
    ratings: 33,
    downloads: 8800,
    created: '2009-05-05T05:00:00',
  },
  {
    id: 100011,
    name: 'City street at night with rain',
    tags: ['city', 'street', 'night', 'rain', 'traffic', 'ambience'],
    description: 'Wet street at night: passing cars, rain, distant voices.',
    username: 'urbanrec',
    license: 'cc0',
    duration: 95,
    category: 'Soundscapes',
    subcategory: 'Urban',
    rating: 4.5,
    ratings: 27,
    downloads: 6100,
    created: '2020-11-11T23:00:00',
    loopable: true,
  },
  {
    id: 100012,
    name: 'Forest birds morning',
    tags: ['forest', 'birds', 'morning', 'nature', 'ambience'],
    description: 'Birdsong in a forest at dawn.',
    username: 'fieldrec',
    license: 'by4',
    duration: 120,
    category: 'Soundscapes',
    subcategory: 'Nature',
    rating: 4.7,
    ratings: 61,
    downloads: 14000,
    created: '2021-04-21T05:30:00',
    loopable: true,
  },
  {
    id: 100013,
    name: 'Kitchen room tone',
    tags: ['kitchen', 'room tone', 'indoor', 'fridge hum', 'ambience'],
    description: 'A quiet kitchen: fridge hum, a clock.',
    username: 'foleyfan',
    license: 'cc0',
    duration: 45,
    category: 'Soundscapes',
    subcategory: 'Indoors',
    rating: 3.9,
    ratings: 8,
    downloads: 1200,
    created: '2019-04-03T10:00:00',
    loopable: true,
  },
  {
    id: 100014,
    name: 'Rain on a tin roof',
    tags: ['rain', 'roof', 'tin', 'weather', 'ambience'],
    description: 'Steady rain on a metal roof.',
    username: 'stormchaser',
    license: 'by3',
    duration: 60,
    category: 'Soundscapes',
    subcategory: 'Nature',
    rating: 4.4,
    ratings: 29,
    downloads: 7700,
    created: '2012-08-08T18:00:00',
  },
  {
    id: 100015,
    name: 'Busy cafe ambience',
    tags: ['cafe', 'crowd', 'chatter', 'dishes', 'ambience'],
    description: 'A busy cafe at lunch.',
    username: 'urbanrec',
    license: 'bync3',
    duration: 75,
    category: 'Soundscapes',
    subcategory: 'Indoors',
    rating: 4.2,
    ratings: 19,
    downloads: 5200,
    created: '2016-10-10T12:30:00',
  },
  {
    id: 100016,
    name: 'Ocean waves on the beach',
    tags: ['ocean', 'waves', 'beach', 'sea'],
    description: 'Waves breaking on a sandy beach.',
    username: 'fieldrec',
    license: 'cc0',
    duration: 180,
    category: 'Soundscapes',
    subcategory: 'Nature',
    rating: 4.8,
    ratings: 88,
    downloads: 21000,
    created: '2015-07-15T16:00:00',
    loopable: true,
  },
  {
    id: 100017,
    name: 'Calm piano loop',
    tags: ['piano', 'calm', 'loop', 'music', 'ambient'],
    description: 'A calm four-bar piano loop.',
    username: 'keysmith',
    license: 'cc0',
    duration: 16,
    category: 'Music',
    subcategory: 'Solo instrument',
    rating: 4.5,
    ratings: 36,
    downloads: 9800,
    created: '2022-12-12T12:00:00',
    loopable: true,
    bpm: 90,
    tonality: 'C major',
  },
  {
    id: 100018,
    name: 'Upbeat acoustic guitar',
    tags: ['guitar', 'acoustic', 'upbeat', 'music'],
    description: 'A cheerful acoustic guitar piece.',
    username: 'strummer',
    license: 'by4',
    duration: 42,
    category: 'Music',
    subcategory: 'Solo instrument',
    rating: 4.3,
    ratings: 21,
    downloads: 6600,
    created: '2023-05-05T10:00:00',
    bpm: 120,
    tonality: 'G major',
  },
  {
    id: 100019,
    name: 'Dark ambient drone',
    tags: ['drone', 'dark', 'ambient', 'tension', 'music'],
    description: 'A slow, dark drone for tense scenes.',
    username: 'soundsmith',
    license: 'by4',
    duration: 64,
    category: 'Music',
    subcategory: 'Other',
    rating: 4.1,
    ratings: 17,
    downloads: 4100,
    created: '2021-01-01T00:00:00',
    loopable: true,
    tonality: 'D minor',
  },
  {
    id: 100020,
    name: 'Epic orchestral rise',
    tags: ['orchestral', 'epic', 'cinematic', 'music', 'strings'],
    description: 'Strings and brass rising to a hit.',
    username: 'maestro',
    license: 'bync4',
    duration: 30,
    category: 'Music',
    subcategory: 'Multiple instruments',
    rating: 4.6,
    ratings: 44,
    downloads: 11000,
    created: '2020-09-09T09:00:00',
    bpm: 100,
    tonality: 'A minor',
  },
  {
    id: 100021,
    name: 'Lo-fi beat loop',
    tags: ['lofi', 'beat', 'drums', 'loop', 'music', 'chill'],
    description: 'A dusty lo-fi drum and keys loop.',
    username: 'beatcrate',
    license: 'cc0',
    duration: 8,
    category: 'Music',
    subcategory: 'Multiple instruments',
    rating: 4.0,
    ratings: 25,
    downloads: 7300,
    created: '2024-02-02T20:00:00',
    loopable: true,
    bpm: 85,
    tonality: 'F major',
  },
  {
    id: 100022,
    name: 'Crowd walla indoor',
    tags: ['walla', 'crowd', 'murmur', 'people', 'voices'],
    description: 'Indistinct crowd murmur in a hall.',
    username: 'urbanrec',
    license: 'cc0',
    duration: 30,
    category: 'Speech',
    subcategory: 'Conversation / Crowd',
    rating: 4.0,
    ratings: 11,
    downloads: 3300,
    created: '2019-12-12T19:00:00',
    loopable: true,
  },
  {
    id: 100023,
    name: 'Radio voice announcement',
    tags: ['radio', 'voice', 'announcement', 'processed'],
    description: 'A voice through a small radio speaker.',
    username: 'airwaves',
    license: 'by4',
    duration: 5,
    category: 'Speech',
    subcategory: 'Processed / Synthetic',
    rating: 3.6,
    ratings: 5,
    downloads: 900,
    created: '2018-03-03T03:00:00',
  },
  {
    id: 100024,
    name: 'Brass stinger hit',
    tags: ['brass', 'stinger', 'hit', 'orchestra'],
    description: 'A short brass stab.',
    username: 'maestro',
    license: 'cc0',
    duration: 2.2,
    category: 'Instrument samples',
    subcategory: 'Wind',
    rating: 4.2,
    ratings: 13,
    downloads: 2600,
    created: '2020-09-10T09:00:00',
    oneShot: true,
  },
];

const BY_ID = new Map(FREESOUND_CATALOGUE.map((s) => [s.id, s]));

export interface FreesoundAnswer {
  status: number;
  body: unknown;
}

/** One sound as the API answers it. */
export function apiSound(s: MockFreesoundSound, base: string): Record<string, unknown> {
  const preview = (q: string, ext: string) => `${base}/freesound-cdn/previews/${s.id}-${q}.${ext}`;
  return {
    id: s.id,
    url: `https://freesound.org/people/${s.username}/sounds/${s.id}/`,
    name: s.name,
    tags: s.tags,
    description: s.description,
    username: s.username,
    license: MOCK_LICENSES[s.license].url,
    duration: s.duration,
    category: s.category,
    subcategory: s.subcategory,
    type: s.name.endsWith('.wav') ? 'wav' : 'flac',
    channels: s.category === 'Soundscapes' || s.category === 'Music' ? 2 : 1,
    samplerate: 44100,
    pack: s.pack ? `https://freesound.org/apiv2/packs/${s.pack.id}/` : null,
    pack_name: s.pack?.name ?? null,
    created: s.created,
    avg_rating: s.rating,
    num_ratings: s.ratings,
    num_downloads: s.downloads,
    previews: {
      'preview-hq-mp3': preview('hq', 'mp3'),
      'preview-lq-mp3': preview('lq', 'mp3'),
      'preview-hq-ogg': preview('hq', 'ogg'),
      'preview-lq-ogg': preview('lq', 'ogg'),
    },
    bpm: s.bpm ?? null,
    loopable: s.loopable ?? false,
    tonality: s.tonality ?? null,
    single_event: s.oneShot ?? false,
  };
}

/** `field:value` filters: quoted, bracketed ranges, parenthesized ORs or one word. */
export function parseFilter(filter: string): { field: string; value: string }[] {
  const out: { field: string; value: string }[] = [];
  const re = /(\w+):(\[[^\]]*\]|\([^)]*\)|"[^"]*"|\S+)/g;
  for (const m of filter.matchAll(re)) out.push({ field: m[1]!, value: m[2]! });
  return out;
}

const unquote = (v: string) => v.replace(/^"|"$/g, '');

function inRange(value: number | undefined, range: string): boolean {
  const m = /^\[\s*(\S+)\s+TO\s+(\S+)\s*\]$/.exec(range);
  if (!m || value === undefined) return false;
  const lo = m[1] === '*' ? Number.NEGATIVE_INFINITY : Number(m[1]);
  const hi = m[2] === '*' ? Number.POSITIVE_INFINITY : Number(m[2]);
  return value >= lo && value <= hi;
}

function matchesFilter(s: MockFreesoundSound, f: { field: string; value: string }): boolean | 'bad' {
  switch (f.field) {
    case 'category':
      return unquote(f.value) === s.category;
    case 'subcategory':
      return unquote(f.value) === s.subcategory;
    case 'license': {
      const names = f.value.startsWith('(')
        ? f.value
            .slice(1, -1)
            .split(/\s+OR\s+/)
            .map(unquote)
        : [unquote(f.value)];
      return names.includes(MOCK_LICENSES[s.license].name);
    }
    case 'duration':
      return inRange(s.duration, f.value);
    case 'bpm':
      return inRange(s.bpm, f.value);
    case 'loopable':
      return (f.value === 'true') === !!s.loopable;
    case 'tag':
      return s.tags.includes(unquote(f.value));
    default:
      return 'bad';
  }
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^>]*>/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Whether a phrase's words appear in order among a text's words; a plural `s` matches as Freesound's stemming does. */
function has(text: string, phrase: string): boolean {
  const hay = words(text);
  const needle = words(phrase);
  if (!needle.length) return true;
  const same = (a: string, b: string) => a === b || a === `${b}s` || b === `${a}s`;
  return hay.some((_, i) => needle.every((w, k) => !!hay[i + k] && same(hay[i + k]!, w)));
}

/** Words that must all match (Freesound's default), `-word` that must not; the score weighs name, tags, description. */
function scoreOf(s: MockFreesoundSound, query: string): number | null {
  const terms = [...query.matchAll(/([+-]?)("([^"]+)"|\S+)/g)].map((m) => ({
    not: m[1] === '-',
    text: (m[3] ?? m[2]!).replace(/^[+]/, '').toLowerCase(),
  }));
  let score = 0;
  for (const t of terms) {
    if (!words(t.text).length) continue;
    const name = has(s.name, t.text);
    const tag = s.tags.some((x) => has(x, t.text));
    const desc = has(s.description, t.text);
    const hit = name || tag || desc;
    if (t.not ? hit : !hit) return null;
    if (!t.not) score += (name ? 3 : 0) + (tag ? 2 : 0) + (desc ? 1 : 0);
  }
  return score;
}

const SORTS: Record<
  string,
  (a: MockFreesoundSound & { score: number }, b: MockFreesoundSound & { score: number }) => number
> = {
  score: (a, b) => b.score - a.score || b.downloads - a.downloads,
  downloads_desc: (a, b) => b.downloads - a.downloads,
  downloads_asc: (a, b) => a.downloads - b.downloads,
  rating_desc: (a, b) => b.rating - a.rating,
  rating_asc: (a, b) => a.rating - b.rating,
  created_desc: (a, b) => b.created.localeCompare(a.created),
  created_asc: (a, b) => a.created.localeCompare(b.created),
  duration_asc: (a, b) => a.duration - b.duration,
  duration_desc: (a, b) => b.duration - a.duration,
};

function page(
  all: MockFreesoundSound[],
  query: Record<string, string>,
  base: string,
  path: string,
): FreesoundAnswer {
  const pageNo = Math.max(1, Number(query.page ?? 1) || 1);
  const size = Math.min(150, Math.max(1, Number(query.page_size ?? 15) || 15));
  if (pageNo > 1 && (pageNo - 1) * size >= all.length)
    return { status: 404, body: { detail: 'Invalid page.' } };
  const link = (n: number) => {
    const q = new URLSearchParams({ ...query, page: String(n) });
    return `${base}/proxy/freesound.org/${path}?${q}`;
  };
  return {
    status: 200,
    body: {
      count: all.length,
      next: pageNo * size < all.length ? link(pageNo + 1) : null,
      previous: pageNo > 1 ? link(pageNo - 1) : null,
      results: all.slice((pageNo - 1) * size, pageNo * size).map((s) => apiSound(s, base)),
    },
  };
}

/** The answer to `/proxy/freesound.org/{path}`, or null when the path is not Freesound's API. */
export function handleFreesound(
  path: string,
  query: Record<string, string>,
  base: string,
): FreesoundAnswer | null {
  const clean = path.replace(/^\/+/, '');
  if (!clean.startsWith('apiv2/')) return null;
  const text = `${query.query ?? ''} ${query.filter ?? ''}`;
  if (text.includes('bad-key')) return { status: 401, body: { detail: 'Invalid token' } };
  if (text.includes('rate-limit'))
    return { status: 429, body: { detail: 'Request was throttled. Expected available in 60 seconds.' } };
  if (/^apiv2\/search\/?$/.test(clean)) {
    const filters = parseFilter(query.filter ?? '');
    const scored: (MockFreesoundSound & { score: number })[] = [];
    for (const s of FREESOUND_CATALOGUE) {
      let ok = true;
      for (const f of filters) {
        const m = matchesFilter(s, f);
        if (m === 'bad') return { status: 400, body: { detail: `Invalid filter field: ${f.field}` } };
        if (!m) ok = false;
      }
      const score = ok ? scoreOf(s, query.query ?? '') : null;
      if (score !== null) scored.push({ ...s, score });
    }
    const sort = SORTS[query.sort ?? 'score'];
    if (!sort) return { status: 400, body: { detail: `Invalid sort: ${query.sort}` } };
    return page(scored.sort(sort), query, base, clean);
  }
  let m = /^apiv2\/sounds\/(\d+)\/?$/.exec(clean);
  if (m) {
    const s = BY_ID.get(Number(m[1]));
    return s ? { status: 200, body: apiSound(s, base) } : { status: 404, body: { detail: 'Not found.' } };
  }
  m = /^apiv2\/sounds\/(\d+)\/similar\/?$/.exec(clean);
  if (m) {
    const s = BY_ID.get(Number(m[1]));
    if (!s) return { status: 404, body: { detail: 'Not found.' } };
    const like = FREESOUND_CATALOGUE.filter((x) => x.id !== s.id && x.category === s.category).sort(
      (a, b) => b.downloads - a.downloads,
    );
    return page(like, query, base, clean);
  }
  m = /^apiv2\/packs\/(\d+)\/sounds\/?$/.exec(clean);
  if (m) {
    const id = Number(m[1]);
    const sounds = FREESOUND_CATALOGUE.filter((x) => x.pack?.id === id);
    return sounds.length ? page(sounds, query, base, clean) : { status: 404, body: { detail: 'Not found.' } };
  }
  return { status: 404, body: { detail: 'Not found.' } };
}

/** The sound each kind makes in the mock: a struck tone, filtered noise, a chord, a murmur. */
function previewSource(s: MockFreesoundSound): string {
  const d = s.duration;
  const f = 180 + (s.id % 17) * 23;
  switch (s.category) {
    case 'Soundscapes':
      return `anoisesrc=d=${d}:c=pink:r=44100:a=0.25`;
    case 'Music':
      return `aevalsrc='0.18*(sin(2*PI*${f}*t)+sin(2*PI*${f * 1.25}*t)+sin(2*PI*${f * 1.5}*t))*(0.7+0.3*sin(2*PI*${(s.bpm ?? 90) / 60}*t))':s=44100:d=${d}`;
    case 'Speech':
      return `aevalsrc='0.35*sin(2*PI*${f}*t)*(0.5+0.5*sin(2*PI*4*t))':s=44100:d=${d}`;
    default:
      return `aevalsrc='0.6*sin(2*PI*${f * 2}*t)*exp(-3*t/${Math.max(0.2, d)})':s=44100:d=${d}`;
  }
}

/** A preview file (`<id>-hq.mp3`, `<id>-lq.mp3`), made once into the mock's directory; null when there is none. */
export async function freesoundPreview(name: string, dir: string): Promise<string | null> {
  const m = /^(\d+)-(hq|lq)\.mp3$/.exec(name);
  const s = m ? BY_ID.get(Number(m[1])) : undefined;
  if (!m || !s) return null;
  const path = join(dir, `freesound-${s.id}-${m[2]}.mp3`);
  if (await stat(path).catch(() => null)) return path;
  const tmp = `${path}.${process.pid}.${Date.now()}.mp3`;
  await runFfmpeg([
    '-y',
    '-f',
    'lavfi',
    '-i',
    previewSource(s),
    '-ac',
    s.category === 'Soundscapes' || s.category === 'Music' ? '2' : '1',
    '-c:a',
    'libmp3lame',
    '-b:a',
    m[2] === 'hq' ? '128k' : '64k',
    tmp,
  ]);
  await rename(tmp, path);
  return path;
}
