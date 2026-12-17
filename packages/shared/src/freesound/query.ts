import { FREESOUND_KIND_SPECS } from './kinds';
import {
  DEFAULT_FREESOUND_LICENSES,
  FREESOUND_LICENSE_IDS,
  FREESOUND_LICENSES,
  type FreesoundLicenseId,
} from './license';
import type { FreesoundSearchInput, FreesoundSort } from './schema';

/**
 * A search as the API's parameters (docs/design/freesound.md#search): one pure function, so the REST route, the MCP
 * tool, a place by query and the tests build the same request.
 */

/** Every call asks for these: what `FreesoundSound` is made of (unknown names are ignored by the API). */
export const FREESOUND_FIELDS = [
  'id',
  'name',
  'tags',
  'description',
  'username',
  'license',
  'duration',
  'previews',
  'avg_rating',
  'num_ratings',
  'num_downloads',
  'category',
  'subcategory',
  'type',
  'channels',
  'samplerate',
  'pack',
  'pack_name',
  'created',
  'bpm',
  'loopable',
  'tonality',
  'single_event',
].join(',');

export const FREESOUND_SORT_PARAMS: Record<FreesoundSort, string> = {
  relevance: 'score',
  downloads: 'downloads_desc',
  rating: 'rating_desc',
  newest: 'created_desc',
  shortest: 'duration_asc',
  longest: 'duration_desc',
};

export const FREESOUND_DEFAULT_PAGE_SIZE = 15;

/** A filter value: bare when it is one word, else quoted (Freesound's search syntax). */
function value(v: string): string {
  return /^[\w.+-]+$/.test(v) ? v : `"${v.replace(/["\\]/g, '')}"`;
}

const bound = (n: number | undefined) => (n === undefined ? '*' : String(Math.round(n * 1000) / 1000));

export interface FreesoundQuery {
  /** `search/` parameters, in a stable order (the cache key). */
  params: [string, string][];
  /** The filter as sent, for the agent that wonders what was asked. */
  filter: string;
  licenses: FreesoundLicenseId[];
  page: number;
  pageSize: number;
}

/** The search's API parameters; `licenses` default to the project's (else CC0 and Attribution). */
export function freesoundQuery(
  input: Omit<FreesoundSearchInput, 'projectId'>,
  defaults: { licenses?: readonly FreesoundLicenseId[] } = {},
): FreesoundQuery {
  const filters: string[] = [];
  const category = FREESOUND_KIND_SPECS[input.kind ?? 'any'].category;
  if (category) filters.push(`category:${value(category)}`);
  if (input.minSec !== undefined || input.maxSec !== undefined)
    filters.push(`duration:[${bound(input.minSec)} TO ${bound(input.maxSec)}]`);
  const licenses = [...new Set(input.licenses ?? defaults.licenses ?? DEFAULT_FREESOUND_LICENSES)].sort(
    (a, b) => FREESOUND_LICENSE_IDS.indexOf(a) - FREESOUND_LICENSE_IDS.indexOf(b),
  ) as FreesoundLicenseId[];
  if (licenses.length < FREESOUND_LICENSE_IDS.length)
    filters.push(
      licenses.length === 1
        ? `license:${value(FREESOUND_LICENSES[licenses[0]!].name)}`
        : `license:(${licenses.map((l) => value(FREESOUND_LICENSES[l].name)).join(' OR ')})`,
    );
  if (input.loopable) filters.push('loopable:true');
  if (input.bpmMin !== undefined || input.bpmMax !== undefined)
    filters.push(`bpm:[${bound(input.bpmMin)} TO ${bound(input.bpmMax)}]`);
  const filter = filters.join(' ');
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? FREESOUND_DEFAULT_PAGE_SIZE;
  const params: [string, string][] = [['query', input.query ?? '']];
  if (filter) params.push(['filter', filter]);
  params.push(
    ['sort', FREESOUND_SORT_PARAMS[input.sort ?? 'relevance']],
    ['fields', FREESOUND_FIELDS],
    ['page', String(page)],
    ['page_size', String(pageSize)],
  );
  return { params, filter, licenses, page, pageSize };
}

/** `name=value&…`, encoded. */
export function queryString(params: [string, string][]): string {
  return params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}
