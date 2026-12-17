import { expect, test } from '@playwright/test';
import { Api, makeFootage } from './support/api';
import { at, PORTS } from './support/ports';

/**
 * Freesound (docs/design/freesound.md#in-the-studio): the Sounds view's Freesound tab on the mock gateway's Freesound:
 * a search by kind, a preview played through the studio, a result added to the cut with Fill on its kind's track, the
 * credits with Copy, More like this; Project settings' licences widening the search.
 */
test.use({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this parameter
  baseURL: async ({}, use) => use(at(PORTS.sounds)),
});

type Timeline = {
  tracks: { id: string; name: string; items: { start: number; in: number; out: number }[] }[];
};

test('Freesound: search, hear, add to the cut filled, credits, licences', async ({
  page,
  request,
  context,
}, testInfo) => {
  test.setTimeout(180_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const api = new Api(request);
  const pid = await api.editProjectWithClip(
    `Freesound (${testInfo.project.name})`,
    makeFootage(testInfo.outputPath('clip.mp4')),
  );
  const ambience = async () =>
    (await api.call<Timeline>('GET', `/projects/${pid}/timeline`)).tracks.find(
      (t) => t.id === 'trk_ambiencetrack01',
    )?.items ?? [];

  // Settings: the Sound library card, on, and its test answered through the proxy
  await page.goto('/settings');
  await page.getByTestId('settings-nav-audio').click();
  const card = page.getByTestId('settings-endpoint-soundLibrary');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('settings-endpoint-soundLibrary-calls')).toContainText(
    'https://freesound.org/apiv2/search/',
  );
  await card.getByTestId('settings-endpoint-soundLibrary-test').click();
  await expect(card.getByTestId('settings-endpoint-soundLibrary-result')).toHaveAttribute('data-ok', 'true');
  await expect(card.getByTestId('settings-endpoint-soundLibrary-result')).toContainText(
    'sounds match “rain”',
  );

  await page.goto(`/p/${pid}/sounds`);
  await page.getByTestId('sounds-tab-freesound').click();
  await expect(page).toHaveURL(/tab=freesound/);
  const panel = page.getByTestId('freesound-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('freesound-licenses')).toHaveAttribute('data-licenses', 'cc0,by');

  // A search by kind
  await page.getByTestId('freesound-query').fill('city street night');
  await page.getByTestId('freesound-kind').selectOption('ambience');
  await page.getByTestId('freesound-search').click();
  const result = page.getByTestId('freesound-result').first();
  await expect(result).toHaveAttribute('data-id', '100011');
  await expect(result.getByTestId('freesound-license')).toHaveText('CC0');
  await expect(page.getByTestId('freesound-count')).toHaveAttribute('data-count', '1');

  // Heard through the studio
  const preview = page.waitForResponse((r) => r.url().includes('/api/freesound/sounds/100011/preview'));
  await result.getByTestId('freesound-play').click();
  const heard = await preview;
  expect(heard.status()).toBe(200);
  expect(heard.headers()['content-type']).toBe('audio/mpeg');
  await expect(result.getByTestId('freesound-play')).toHaveAttribute('data-playing', 'true');
  await result.getByTestId('freesound-play').click();
  await expect(result.getByTestId('freesound-play')).toHaveAttribute('data-playing', 'false');

  // Added to the cut: an ambience bed filled to 150 s on the Ambience track
  await result.getByTestId('freesound-add').click();
  await expect(result.getByTestId('freesound-fill')).toBeChecked();
  await expect(result.getByTestId('freesound-gain')).toHaveValue('-18');
  await result.getByTestId('freesound-length').fill('150');
  await result.getByTestId('freesound-place').click();
  await expect(result.getByTestId('freesound-place-form')).toHaveCount(0);
  await expect.poll(async () => (await ambience()).length).toBe(2);
  const beds = await ambience();
  const last = beds.at(-1)!;
  expect(last.start + (last.out - last.in)).toBeCloseTo(150, 2);

  // Its credit, copied
  const line =
    'City street at night with rain by urbanrec -- https://freesound.org/s/100011/ -- License: Creative Commons 0';
  await expect(page.getByTestId('freesound-credit')).toHaveText([line]);
  await page.getByTestId('freesound-copy-credits').click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(`Sounds from Freesound (freesound.org):\n${line}`);

  // More like this
  await result.getByTestId('freesound-similar').click();
  await expect(page.getByTestId('freesound-count')).toContainText('Like “City street at night with rain”');
  await expect(page.getByTestId('freesound-result').first()).not.toHaveAttribute('data-id', '100011');

  // Project settings: allowing NonCommercial sounds widens the search
  await page.getByTestId('freesound-query').fill('cafe');
  await page.getByTestId('freesound-search').click();
  await expect(page.getByTestId('freesound-count')).toHaveAttribute('data-count', '0');
  await page.goto(`/p/${pid}/overview`);
  await page.getByTestId('open-settings').click();
  const nc = page.locator('input[name="freesound-license-by-nc"]');
  await expect(nc).not.toBeChecked();
  await nc.check();
  await page.getByTestId('settings-save').click();
  await expect
    .poll(
      async () =>
        (await api.call<any>('GET', `/projects/${pid}/state`)).docs.project.settings.freesound.licenses,
    )
    .toEqual(['cc0', 'by', 'by-nc']);
  await page.goto(`/p/${pid}/sounds?tab=freesound`);
  await expect(page.getByTestId('freesound-licenses')).toHaveAttribute('data-licenses', 'cc0,by,by-nc');
  await page.getByTestId('freesound-kind').selectOption('ambience');
  await page.getByTestId('freesound-query').fill('cafe');
  await page.getByTestId('freesound-search').click();
  await expect(page.getByTestId('freesound-result').first()).toHaveAttribute('data-id', '100015');
  await expect(page.getByTestId('freesound-license').first()).toHaveText('CC BY-NC 3.0');
});
