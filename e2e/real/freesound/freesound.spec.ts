import { expect, test } from '@playwright/test';
import { FREESOUND_KIND_SPECS, type FreesoundKind } from '@rideo/shared';

/**
 * The real Freesound API through a real mm-gateway (docs/testing.md#the-real-freesound-api-e2erealfreesound): what the
 * mock assumes, asked of Freesound itself. Results change as people upload, so the checks hold for any answer:
 * categories, licences, ranges, previews, imports, places and credits. About twenty of the key's 2,000 calls a day.
 */

type Sound = {
  id: number;
  name: string;
  durationSec: number;
  category: string | null;
  license: { id: string; version: string | null; url: string };
  previews: { hq: string | null };
  pack: { id: number } | null;
  loopable: boolean | null;
  bpm: number | null;
};
type Page = {
  count: number;
  page: number;
  pages: number;
  results: Sound[];
  licenses: string[];
  filter: string;
};

test('the real Freesound: search by kind and licence, a sound, similar, a pack, a preview, import, place, credits, the tab', async ({
  page,
  request,
}) => {
  test.setTimeout(10 * 60_000);
  const api = async <T = any>(method: string, path: string, data?: unknown): Promise<T> => {
    const res = await request.fetch(`/api${path}`, { method, data });
    const text = await res.text();
    if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${text.slice(0, 500)}`);
    return (text ? JSON.parse(text) : null) as T;
  };
  const search = (q: Record<string, string>) =>
    api<Page>('GET', `/freesound/search?${new URLSearchParams(q)}`);

  // The Settings test: one search through the gateway's proxy, the key in its account
  expect(await api('POST', '/settings/test', { target: 'soundLibrary' })).toMatchObject({
    ok: true,
    detail: expect.stringMatching(/sounds match “rain”/),
  });

  // Each kind is one of Freesound's categories; a project-less search asks for CC0 and Attribution
  const queries: Record<Exclude<FreesoundKind, 'any'>, string> = {
    effect: 'door',
    ambience: 'rain',
    music: 'piano',
    speech: 'crowd',
    instrument: 'piano',
  };
  for (const [kind, query] of Object.entries(queries) as [Exclude<FreesoundKind, 'any'>, string][]) {
    const found = await search({ query, kind, pageSize: '10' });
    expect(found.count, kind).toBeGreaterThan(0);
    expect(found.licenses).toEqual(['cc0', 'by']);
    for (const s of found.results) {
      expect(s.category, `${kind}: ${s.id}`).toBe(FREESOUND_KIND_SPECS[kind].category);
      expect(['cc0', 'by'], `${s.id}: ${s.license.url}`).toContain(s.license.id);
      expect(s.license.url).toMatch(/^https?:\/\/creativecommons\.org\/(publicdomain\/zero|licenses\/by)\//);
      expect(s.previews.hq).toMatch(/^https:\/\/cdn\.freesound\.org\/previews\//);
    }
  }
  // A duration range, NonCommercial asked for, loopable music in a tempo range (accepted by Freesound's parser)
  const short = await search({ query: 'door', kind: 'effect', minSec: '1', maxSec: '3', pageSize: '10' });
  expect(short.count).toBeGreaterThan(0);
  for (const s of short.results) expect(s.durationSec, String(s.id)).toBeGreaterThanOrEqual(0.95);
  for (const s of short.results) expect(s.durationSec, String(s.id)).toBeLessThanOrEqual(3.05);
  const nc = await search({ query: 'rain', licenses: 'by-nc', pageSize: '10' });
  for (const s of nc.results) expect(s.license.id, String(s.id)).toBe('by-nc');
  const loops = await search({
    kind: 'music',
    loopable: 'true',
    bpmMin: '80',
    bpmMax: '140',
    pageSize: '10',
  });
  for (const s of loops.results) {
    if (s.loopable !== null) expect(s.loopable, String(s.id)).toBe(true);
    if (s.bpm !== null) expect(s.bpm, String(s.id)).toBeGreaterThanOrEqual(79.5);
  }

  // A well-known effect: its details, sounds like it, a pack, the preview streamed through the studio
  const popular = (
    await search({ query: 'door', kind: 'effect', sort: 'downloads', licenses: 'cc0', maxSec: '20' })
  ).results[0]!;
  expect(popular).toBeTruthy();
  expect(await api<Sound>('GET', `/freesound/sounds/${popular.id}`)).toMatchObject({
    id: popular.id,
    name: popular.name,
    license: { id: 'cc0' },
  });
  const like = await api<Page>('GET', `/freesound/sounds/${popular.id}/similar?pageSize=5`);
  expect(Array.isArray(like.results)).toBe(true);
  const packed = [
    ...short.results,
    ...(await search({ query: 'footsteps', kind: 'effect', pageSize: '15' })).results,
  ].find((s) => s.pack);
  if (packed) {
    const pack = await api<Page>('GET', `/freesound/packs/${packed.pack!.id}/sounds?pageSize=50`);
    expect(pack.count).toBeGreaterThan(0);
  }
  const preview = await request.get(`/api/freesound/sounds/${popular.id}/preview`);
  expect(preview.status()).toBe(200);
  expect(preview.headers()['content-type']).toBe('audio/mpeg');
  expect((await preview.body()).length).toBeGreaterThan(1000);

  // Imported: the HQ preview, credited with its deed URL, as long as the sound
  const project = await api<{ id: string }>('POST', '/projects', { kind: 'edit', title: 'Freesound (real)' });
  const imported = await api<any>('POST', `/projects/${project.id}/freesound/import`, {
    soundId: popular.id,
  });
  expect(imported.resource).toMatchObject({
    origin: 'stock',
    credit: {
      source: 'freesound',
      id: String(popular.id),
      url: `https://freesound.org/s/${popular.id}/`,
      license: { id: 'cc0', url: popular.license.url },
    },
    media: { mime: 'audio/mpeg' },
  });
  expect(Math.abs(imported.resource.media.durationSec - popular.durationSec)).toBeLessThan(1);

  // Placed: an ambience bed from a query, filled to 30 s on the Ambience track
  const bed = await api<any>('POST', `/projects/${project.id}/freesound/place`, {
    query: 'rain',
    kind: 'ambience',
    search: { maxSec: 120 },
    at: 0,
    lengthSec: 30,
    fill: true,
    gainDb: -18,
  });
  expect(bed.trackId).toBe('trk_ambiencetrack01');
  const timeline = await api<any>('GET', `/projects/${project.id}/timeline`);
  const beds = timeline.tracks.find((t: { id: string }) => t.id === 'trk_ambiencetrack01').items;
  const last = beds.at(-1);
  expect(last.start + last.out - last.in).toBeCloseTo(30, 2);
  const credits = await api<{ text: string }>('GET', `/projects/${project.id}/credits`);
  expect(credits.text).toContain(`https://freesound.org/s/${bed.sound.id}/ -- License: `);

  // The Freesound tab: a search, a preview heard, a result placed
  await page.goto(`/p/${project.id}/sounds?tab=freesound`);
  await page.getByTestId('freesound-query').fill('door creak');
  await page.getByTestId('freesound-search').click();
  const first = page.getByTestId('freesound-result').first();
  await expect(first).toBeVisible();
  const heard = page.waitForResponse((r) => r.url().includes('/preview'));
  await first.getByTestId('freesound-play').click();
  expect((await heard).status()).toBe(200);
  await first.getByTestId('freesound-play').click();
  await first.getByTestId('freesound-add').click();
  await first.getByTestId('freesound-at').fill('2');
  await first.getByTestId('freesound-place').click();
  await expect(first.getByTestId('freesound-place-form')).toHaveCount(0);
  await expect.poll(async () => page.getByTestId('freesound-credit').count()).toBeGreaterThanOrEqual(1);

  // The studio counted its calls
  const metrics = await (await request.get('/metrics')).text();
  expect(metrics).toMatch(/rideo_freesound_total\{op="search",outcome="ok"\} \d+/);
});
