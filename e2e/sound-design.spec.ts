import { expect, test } from '@playwright/test';
import { Api, makeFootage } from './support/api';
import { at, PORTS } from './support/ports';

/**
 * Sound design (docs/design/sound-design.md): a sound from a preset in the Sounds view, a parameter changed and the
 * render following, Play, a performance recorded with the pad, Bounce and place (the tab's bounce is the server's
 * render), the audio-visual model's review and Apply all, Update in cut; an edit made offline saved when the
 * connection returns; the Sound lab opened with no connection. On a studio with the mock's audio-visual model.
 */
test.use({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this parameter
  baseURL: async ({}, use) => use(at(PORTS.sounds)),
});

type Sound = {
  id: string;
  name: string;
  master: { gainDb: number };
  layers: { id: string; source: Record<string, unknown>; triggers?: unknown[]; gainDb: unknown }[];
  bounce: { media: { hash: string } } | null;
  reviews: { overall: number }[];
};

test('sound design: presets, parameters, play, perform, bounce and place, review and re-edit, offline', async ({
  page,
  request,
  context,
}, testInfo) => {
  test.setTimeout(300_000);
  const api = new Api(request);
  const pid = await api.editProjectWithClip(
    `Sounds (${testInfo.project.name})`,
    makeFootage(testInfo.outputPath('clip.mp4')),
  );
  const sounds = () => api.call<Sound[]>('GET', `/projects/${pid}/sounds`);
  const sound = async () => (await sounds())[0]!;
  const effects = async () =>
    (
      await api.call<{
        tracks: { name: string; items: { start: number; source: { media: { hash: string } } }[] }[];
      }>('GET', `/projects/${pid}/timeline`)
    ).tracks.find((t) => t.name === 'Effects')?.items ?? [];

  await page.goto(`/p/${pid}/sounds`);
  // A procedural sound from a preset: kept in the browser, then saved to the project
  await page.getByTestId('sound-new').selectOption('campfire');
  const designer = page.getByTestId('sound-designer');
  await expect(designer).toBeVisible();
  await expect.poll(async () => (await sounds()).map((s) => s.name)).toEqual(['A campfire']);
  await expect(page.getByTestId('sound-save-state')).toHaveText('Saved');
  // the render (in the worker) follows a parameter: no intensity, no fire
  const waveform = page.getByTestId('sound-waveform');
  await expect(waveform).toHaveAttribute('data-rms-db', /^-\d/);
  // the mono check: a fire's two sides do not cancel
  await expect(waveform).toHaveAttribute('data-correlation', /^-?\d/);
  await expect(page.getByTestId('sound-mono-warning')).toHaveCount(0);
  const before = Number(await waveform.getAttribute('data-rms-db'));
  await page.getByTestId('param-intensity-range').press('Home');
  await expect(page.getByTestId('param-intensity-value')).toHaveText('0.00');
  await expect.poll(async () => Number(await waveform.getAttribute('data-rms-db'))).toBeLessThan(before - 20);
  await expect.poll(async () => (await sound()).layers[0]!.source.intensity).toBe(0);
  await page.getByTestId('param-intensity-range').press('End');

  // Play: the live engine in an AudioWorklet
  await page.getByTestId('sound-play').click();
  await expect(page.getByTestId('sound-stop')).toBeVisible();
  await page.getByTestId('sound-stop').click();

  // Layering: an impact, performed with the pad (its gain on X) and two triggers
  await page.getByTestId('sound-add-layer').selectOption('impact');
  await expect(page.getByTestId('layer-inspector')).toHaveAttribute('data-kind', 'impact');
  await expect(page.getByTestId('sound-layer')).toHaveCount(2);
  await page.getByTestId('perform-record').click();
  await expect(page.getByTestId('perform-pad')).toHaveAttribute('data-recording', 'true');
  const pad = (await page.getByTestId('perform-pad').boundingBox())!;
  await page.mouse.move(pad.x + pad.width * 0.3, pad.y + pad.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(pad.x + pad.width * 0.9, pad.y + pad.height * 0.4, { steps: 12 });
  await page.mouse.up();
  await page.getByTestId('perform-trigger').click();
  await page.waitForTimeout(300);
  await page.getByTestId('perform-trigger').click();
  await page.waitForTimeout(200);
  await page.getByTestId('perform-stop').click();
  await expect.poll(async () => (await sound()).layers[1]?.triggers?.length).toBe(2);
  expect((await sound()).layers[1]!.gainDb).toMatchObject({ points: expect.any(Array) });

  // Bounce and place at 1 s: the tab renders, the server keeps it; the server's render of it is the same file
  await page.getByTestId('sound-place-at').fill('1');
  await page.getByTestId('sound-bounce-place').click();
  await expect.poll(async () => (await effects()).map((i) => i.start)).toEqual([1]);
  const tabHash = (await sound()).bounce!.media.hash;
  const server = await api.call<{ resource: { media: { hash: string } } }>(
    'POST',
    `/projects/${pid}/sounds/${(await sound()).id}/bounce`,
  );
  expect(server.resource.media.hash).toBe(tabHash);
  await expect(page.getByTestId('sound-placements')).toContainText('at 1.00 s');

  // The audio-visual model's review: a master turned right down is buried in the scene; Apply all re-edits it
  await page.getByTestId('sound-master').getByTestId('param-gainDb-range').press('Home');
  await expect.poll(async () => (await sound()).master.gainDb).toBe(-40);
  await page.getByTestId('sound-review-start').click();
  const result = page.getByTestId('sound-review-result');
  await expect(result).toHaveAttribute('data-overall', '6', { timeout: 60_000 });
  await expect(page.getByTestId('sound-edit')).toHaveCount(1);
  await page.getByTestId('sound-edits-apply-all').click();
  await expect.poll(async () => (await sound()).master.gainDb).toBe(-3);
  await expect(page.getByTestId('sound-edit')).toHaveAttribute('data-applied', 'true');
  // the cut still plays the old render: Update in cut
  await page.getByTestId('sound-update-cut').click();
  await expect.poll(async () => (await effects())[0]!.source.media.hash).not.toBe(tabHash);

  // Offline: the edit stays in the browser, and is saved when the connection returns
  await context.setOffline(true);
  await page.getByTestId('sound-name').fill('Campfire at night');
  await expect(page.getByTestId('sound-save-state')).toContainText('Saved in this browser', {
    timeout: 15_000,
  });
  await context.setOffline(false);
  await expect(page.getByTestId('sound-save-state')).toHaveText('Saved', { timeout: 30_000 });
  expect((await sound()).name).toBe('Campfire at night');
});

test('the Sound lab opens and renders with no connection', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  // the service worker controls the app, and the lab's code is fetched once the page is idle
  await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL);
  await page.waitForTimeout(6000);
  await context.setOffline(true);
  await page.goto('/lab');
  await expect(page.getByTestId('sound-lab')).toBeVisible();
  await page.getByTestId('lab-new').selectOption('ui_beep');
  await expect(page.getByTestId('sound-waveform')).toHaveAttribute('data-rms-db', /^-\d/);
  await expect(page.getByTestId('sound-save-state')).toHaveText('Kept in this browser');
  await context.setOffline(false);
});
