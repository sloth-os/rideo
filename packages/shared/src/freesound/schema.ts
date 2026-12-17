import { z } from 'zod';
import { IdSchema } from '../schemas/common';
import { FreesoundKindSchema, kindOfCategory } from './kinds';
import { FreesoundLicenseIdSchema, parseFreesoundLicense, StockLicenseSchema } from './license';

/**
 * Freesound's answers and Rideo's inputs (docs/design/freesound.md): the API's shapes parsed leniently at the
 * boundary, normalized to `FreesoundSound`; the search, import and place inputs shared by REST and MCP.
 */

export const FREESOUND_MAX_PAGE_SIZE = 50;
/** Longer sounds are not imported (docs/design/freesound.md#import-and-place). */
export const FREESOUND_MAX_SEC = 1800;
/** Copies at most in a fill. */
export const FREESOUND_MAX_COPIES = 50;

export const FREESOUND_SORTS = ['relevance', 'downloads', 'rating', 'newest', 'shortest', 'longest'] as const;
export const FreesoundSortSchema = z.enum(FREESOUND_SORTS);
export type FreesoundSort = z.infer<typeof FreesoundSortSchema>;

// ---- The API's answers (only the fields Rideo reads; unknown keys dropped, nulls allowed) ----

const opt = <T extends z.ZodType>(t: T) => t.nullable().optional();

export const FreesoundApiSoundSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().catch(''),
  tags: opt(z.array(z.string())),
  description: opt(z.string()),
  username: opt(z.string()),
  license: opt(z.string()),
  duration: opt(z.number()),
  previews: opt(z.record(z.string(), z.string().nullable())),
  avg_rating: opt(z.number()),
  num_ratings: opt(z.number()),
  num_downloads: opt(z.number()),
  category: opt(z.string()),
  subcategory: opt(z.string()),
  type: opt(z.string()),
  channels: opt(z.number()),
  samplerate: opt(z.number()),
  pack: opt(z.string()),
  pack_name: opt(z.string()),
  created: opt(z.string()),
  url: opt(z.string()),
  bpm: opt(z.number()),
  loopable: opt(z.boolean()),
  tonality: opt(z.string()),
  single_event: opt(z.boolean()),
});
export type FreesoundApiSound = z.infer<typeof FreesoundApiSoundSchema>;

export const FreesoundApiPageSchema = z.object({
  count: z.number().int().nonnegative(),
  next: opt(z.string()),
  previous: opt(z.string()),
  results: z.array(z.unknown()),
});

// ---- Rideo's sound ----

export const FreesoundSoundSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1).max(300),
  author: z.string().max(200),
  url: z.string().max(500),
  durationSec: z.number().nonnegative(),
  tags: z.array(z.string().max(80)).max(30),
  description: z.string().max(600),
  license: StockLicenseSchema,
  kind: FreesoundKindSchema.nullable(),
  category: z.string().max(100).nullable(),
  subcategory: z.string().max(100).nullable(),
  previews: z.object({ hq: z.string().max(1000).nullable(), lq: z.string().max(1000).nullable() }),
  rating: z.number().nullable(),
  ratings: z.number().int().nonnegative(),
  downloads: z.number().int().nonnegative(),
  channels: z.number().int().nullable(),
  sampleRate: z.number().nullable(),
  format: z.string().max(20).nullable(),
  pack: z.object({ id: z.number().int().positive(), name: z.string().max(300).nullable() }).nullable(),
  bpm: z.number().nullable(),
  loopable: z.boolean().nullable(),
  tonality: z.string().max(40).nullable(),
  oneShot: z.boolean().nullable(),
  /** The project's resource of it, when a project asked (search results). */
  inProject: IdSchema.optional(),
});
export type FreesoundSound = z.infer<typeof FreesoundSoundSchema>;

export interface FreesoundPage {
  count: number;
  page: number;
  pages: number;
  results: FreesoundSound[];
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const num = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Freesound's sound page (its short link, as its attribution texts give it). */
export function freesoundSoundUrl(id: number): string {
  return `https://freesound.org/s/${id}/`;
}

/** A pack id from the pack's API URI (`https://freesound.org/apiv2/packs/12345/`). */
export function packIdOf(uri: string | null | undefined): number | null {
  const m = uri ? /\/packs\/(\d+)\/?/.exec(uri) : null;
  return m ? Number(m[1]) : null;
}

/** One sound of the API, normalized. */
export function normalizeFreesoundSound(raw: FreesoundApiSound): FreesoundSound {
  const description = (raw.description ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const packId = packIdOf(raw.pack);
  const name = (raw.name || `Sound ${raw.id}`).trim();
  return {
    id: raw.id,
    name: clip(name, 300),
    author: clip(raw.username ?? 'unknown', 200),
    url: freesoundSoundUrl(raw.id),
    durationSec: Math.max(0, num(raw.duration) ?? 0),
    tags: (raw.tags ?? []).slice(0, 30).map((t) => clip(t, 80)),
    description: clip(description, 600),
    license: parseFreesoundLicense(raw.license ?? ''),
    kind: kindOfCategory(raw.category),
    category: raw.category ? clip(raw.category, 100) : null,
    subcategory: raw.subcategory ? clip(raw.subcategory, 100) : null,
    previews: {
      hq: raw.previews?.['preview-hq-mp3'] ?? null,
      lq: raw.previews?.['preview-lq-mp3'] ?? null,
    },
    rating: num(raw.avg_rating),
    ratings: Math.max(0, Math.round(num(raw.num_ratings) ?? 0)),
    downloads: Math.max(0, Math.round(num(raw.num_downloads) ?? 0)),
    channels: num(raw.channels) === null ? null : Math.round(raw.channels!),
    sampleRate: num(raw.samplerate),
    format: raw.type ? clip(raw.type, 20) : null,
    pack: packId ? { id: packId, name: raw.pack_name ? clip(raw.pack_name, 300) : null } : null,
    bpm: num(raw.bpm),
    loopable: typeof raw.loopable === 'boolean' ? raw.loopable : null,
    tonality: raw.tonality ? clip(raw.tonality, 40) : null,
    oneShot: typeof raw.single_event === 'boolean' ? raw.single_event : null,
  };
}

/** A page of the API, normalized: entries that are not sounds are dropped (the API's shape is checked, not trusted). */
export function normalizeFreesoundPage(raw: unknown, page: number, pageSize: number): FreesoundPage {
  const parsed = FreesoundApiPageSchema.parse(raw);
  const results = parsed.results.flatMap((r) => {
    const s = FreesoundApiSoundSchema.safeParse(r);
    return s.success ? [normalizeFreesoundSound(s.data)] : [];
  });
  return {
    count: parsed.count,
    page,
    pages: Math.max(1, Math.ceil(parsed.count / pageSize)),
    results,
  };
}

// ---- Inputs ----

const pageFields = {
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(FREESOUND_MAX_PAGE_SIZE).optional(),
};

const searchFields = {
  kind: FreesoundKindSchema.optional(),
  minSec: z.number().min(0).max(36_000).optional(),
  maxSec: z.number().min(0).max(36_000).optional(),
  licenses: z.array(FreesoundLicenseIdSchema).min(1).max(4).optional(),
  sort: FreesoundSortSchema.optional(),
  loopable: z.boolean().optional(),
  bpmMin: z.number().min(20).max(400).optional(),
  bpmMax: z.number().min(20).max(400).optional(),
};

export const FreesoundSearchInputSchema = z.object({
  query: z.string().trim().max(200).optional(),
  ...searchFields,
  ...pageFields,
  projectId: IdSchema.optional(),
});
export type FreesoundSearchInput = z.infer<typeof FreesoundSearchInputSchema>;

export const FreesoundPageInputSchema = z.object(pageFields);

/** The search of a place by query: the search's filters without the query, paging or project. */
export const FreesoundPlaceSearchSchema = z.object(searchFields);

export const FreesoundImportInputSchema = z.object({ soundId: z.number().int().positive() });
export type FreesoundImportInput = z.infer<typeof FreesoundImportInputSchema>;

export const FreesoundPlaceInputSchema = z
  .object({
    soundId: z.number().int().positive().optional(),
    query: z.string().trim().min(1).max(200).optional(),
    search: FreesoundPlaceSearchSchema.optional(),
    at: z.number().min(0).max(36_000),
    kind: FreesoundKindSchema.optional(),
    trackId: IdSchema.optional(),
    in: z.number().min(0).optional(),
    out: z.number().positive().optional(),
    lengthSec: z.number().positive().max(36_000).optional(),
    fill: z.boolean().optional(),
    gainDb: z.number().min(-30).max(30).optional(),
    fadeIn: z.number().min(0).max(30).optional(),
    fadeOut: z.number().min(0).max(30).optional(),
  })
  .refine((v) => (v.soundId === undefined) !== (v.query === undefined), {
    message: 'give soundId or query, one of them',
    path: ['soundId'],
  })
  .refine((v) => v.in === undefined || v.out === undefined || v.out > v.in, {
    message: 'out must be after in',
    path: ['out'],
  })
  .refine((v) => !v.fill || v.lengthSec !== undefined, {
    message: 'fill needs lengthSec',
    path: ['lengthSec'],
  });
export type FreesoundPlaceInput = z.infer<typeof FreesoundPlaceInputSchema>;
