import { z } from 'zod';

/**
 * Freesound's licences (docs/design/freesound.md#licences): declared once, as data. The API answers a sound's licence
 * as its Creative Commons deed URL; its search filters by the licence's name.
 */

export const FREESOUND_LICENSE_IDS = ['cc0', 'by', 'by-nc', 'sampling+'] as const;
export const FreesoundLicenseIdSchema = z.enum(FREESOUND_LICENSE_IDS);
export type FreesoundLicenseId = z.infer<typeof FreesoundLicenseIdSchema>;

export interface FreesoundLicenseSpec {
  /** Freesound's name for it: what the search's `license:` filter takes, and the credit line's licence. */
  name: string;
  /** Freesound's abbreviation (`abbreviated_name_with_version` without the version). */
  short: string;
  /** The deed URL's path. */
  path: RegExp;
  /** The licence asks for credit. */
  attribution: boolean;
  /** Use in a film sold or monetized. */
  commercial: 'yes' | 'no' | 'limited';
}

export const FREESOUND_LICENSES: Record<FreesoundLicenseId, FreesoundLicenseSpec> = {
  cc0: {
    name: 'Creative Commons 0',
    short: 'CC0',
    path: /\/publicdomain\/zero\//,
    attribution: false,
    commercial: 'yes',
  },
  by: { name: 'Attribution', short: 'CC BY', path: /\/licenses\/by\//, attribution: true, commercial: 'yes' },
  'by-nc': {
    name: 'Attribution NonCommercial',
    short: 'CC BY-NC',
    path: /\/licenses\/by-nc\//,
    attribution: true,
    commercial: 'no',
  },
  'sampling+': {
    name: 'Sampling+',
    short: 'Sampling Plus',
    path: /\/licenses\/sampling\+\//,
    attribution: true,
    commercial: 'limited',
  },
};

/** What a project allows when its settings name nothing: the licences that allow commercial use. */
export const DEFAULT_FREESOUND_LICENSES: readonly FreesoundLicenseId[] = ['cc0', 'by'];

export const StockLicenseSchema = z.object({
  /** `other`: a licence this table does not know (never allowed). */
  id: z.enum([...FREESOUND_LICENSE_IDS, 'other']),
  version: z.string().max(10).nullable(),
  url: z.string().max(500),
});
export type StockLicense = z.infer<typeof StockLicenseSchema>;

/** Where a resource came from in a stock library, and the credit its licence asks for (docs/design/freesound.md#credits). */
export const StockCreditSchema = z.object({
  source: z.literal('freesound'),
  /** The sound's id there. */
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(300),
  author: z.string().min(1).max(200),
  /** The sound's page. */
  url: z.string().max(500),
  license: StockLicenseSchema,
});
export type StockCredit = z.infer<typeof StockCreditSchema>;

const BY_NAME: [RegExp, FreesoundLicenseId][] = [
  [/^creative commons 0$|^cc0\b/i, 'cc0'],
  [/noncommercial|by-nc/i, 'by-nc'],
  [/sampling/i, 'sampling+'],
  [/^attribution\b|^cc[ -]by\b/i, 'by'],
];

/**
 * A licence from what Freesound answers: its deed URL (`https://creativecommons.org/licenses/by/4.0/`), or a name
 * (`Attribution`); the version comes from the URL.
 */
export function parseFreesoundLicense(value: string): StockLicense {
  const raw = value.trim().slice(0, 500);
  let id: StockLicense['id'] = 'other';
  if (/^https?:\/\//i.test(raw)) {
    // by-nc before by: its path also starts with /licenses/by
    for (const key of ['cc0', 'by-nc', 'sampling+', 'by'] as const)
      if (FREESOUND_LICENSES[key].path.test(raw.toLowerCase())) {
        id = key;
        break;
      }
  } else {
    id = BY_NAME.find(([re]) => re.test(raw))?.[1] ?? 'other';
  }
  const version = /\/(\d+\.\d+)\/?$/.exec(raw)?.[1] ?? null;
  return { id, version, url: raw };
}

/** Freesound's `name_with_version`: `Attribution 4.0`, `Creative Commons 0` (its 1.0 left out, as Freesound does). */
export function licenseName(l: Pick<StockLicense, 'id' | 'version'>): string {
  if (l.id === 'other') return 'Unknown licence';
  const name = FREESOUND_LICENSES[l.id].name;
  return l.version && (l.version === '3.0' || l.version === '4.0') ? `${name} ${l.version}` : name;
}

/** The licence's badge: `CC BY 4.0`, `CC0`, `CC BY-NC 3.0`. */
export function licenseShort(l: Pick<StockLicense, 'id' | 'version'>): string {
  if (l.id === 'other') return 'Licence?';
  const short = FREESOUND_LICENSES[l.id].short;
  return l.version && l.id !== 'cc0' && l.id !== 'sampling+' ? `${short} ${l.version}` : short;
}

/** Whether a project's licences allow a sound's. */
export function licenseAllowed(l: Pick<StockLicense, 'id'>, allowed: readonly FreesoundLicenseId[]): boolean {
  return l.id !== 'other' && allowed.includes(l.id);
}
