import { expect, test } from '@playwright/test';
import { Api } from './support/api';

/**
 * A sequence whose split misses its cuts rendered again (docs/design/multi-shot.md#splitting-and-verification): on for
 * new projects, a toggle in the project settings, desktop and phone.
 */
test('the project settings render a sequence again when its split misses its cuts', async ({
  page,
  request,
}, testInfo) => {
  const api = new Api(request);
  const pid = await api.storyProject(`Missed cuts (${testInfo.project.name})`);
  const setting = async () =>
    (await api.call<any>('GET', `/projects/${pid}/state`)).docs.project.settings.generation
      .rerenderMissedCuts;
  await page.goto(`/p/${pid}/overview`);
  await page.getByTestId('open-settings').click();
  const rerender = page.locator('input[name="rerenderMissedCuts"]');
  await expect(rerender).toBeChecked();
  await rerender.uncheck();
  await page.getByTestId('settings-save').click();
  await expect.poll(setting).toBe(false);
  await page.getByTestId('open-settings').click();
  await expect(rerender).not.toBeChecked();
  await rerender.check();
  await page.getByTestId('settings-save').click();
  await expect.poll(setting).toBe(true);
});

/**
 * A scene from its references, rendered again while a shot fails (docs/design/multi-shot.md#reference-mode), and set
 * plates (docs/design/storyboard.md#set-plates): on for new projects, each changed in the project settings, desktop and
 * phone.
 */
test('the project settings start a scene from its references and draw each scene’s set first', async ({
  page,
  request,
}, testInfo) => {
  const api = new Api(request);
  const pid = await api.storyProject(`Scene from references (${testInfo.project.name})`);
  const settings = async () => {
    const s = (await api.call<any>('GET', `/projects/${pid}/state`)).docs.project.settings;
    return [s.generation.sequenceStart, s.generation.sequenceRenders, s.storyboard.plate];
  };
  await page.goto(`/p/${pid}/overview`);
  await page.getByTestId('open-settings').click();
  const start = page.locator('select[name="sequenceStart"]');
  const renders = page.locator('input[name="sequenceRenders"]');
  const plate = page.locator('input[name="storyboardPlate"]');
  await expect(start).toHaveValue('references');
  await expect(renders).toHaveValue('2');
  await expect(plate).toBeChecked();
  // the controls fit the dialog at every width
  await plate.scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
  await start.selectOption('frame');
  await renders.fill('1');
  await plate.uncheck();
  await page.getByTestId('settings-save').click();
  await expect.poll(settings).toEqual(['frame', 1, false]);
  await page.getByTestId('open-settings').click();
  await expect(start).toHaveValue('frame');
  await start.selectOption('references');
  await renders.fill('3');
  await plate.check();
  await page.getByTestId('settings-save').click();
  await expect.poll(settings).toEqual(['references', 3, true]);
});

/** Multi-shot generation (docs/design/multi-shot.md) through the clip review, desktop and phone. */
test('consecutive shots render in one request and come back as takes of their own shots', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(300_000);
  const api = new Api(request);
  // Three 10 s shots (planned on the 10 s model); the multi-shot model renders the first two together.
  const pid = await api.storyProject(`Multi-shot (${testInfo.project.name})`, {
    screenplay: true,
    // voiced and checked: the sequence carries its sound and each segment is checked like a single take
    // (docs/design/multi-shot.md#splitting-and-verification)
    settings: {
      storyboard: { enabled: false },
      targetDurationSec: 60,
      pilotDurationSec: 30,
      consistency: { qualityChecks: true },
      generation: { includeAudio: true },
      dialogue: { mode: 'off' },
    },
  });
  await api.readyForStoryboard(pid);
  const state = await api.call<any>('GET', `/projects/${pid}/state`);
  const plan = await api.call<any>('POST', `/projects/${pid}/clips/plan`, {
    sceneId: state.docs.screenplay.scenes[0].id,
  });
  await api.waitJob(pid, plan.id);
  await api.call('PATCH', `/projects/${pid}`, { settings: { models: { video: 'mock-multishot-v1' } } });
  const setting = async () =>
    (await api.call<any>('GET', `/projects/${pid}/state`)).docs.project.settings.generation.multiShot;

  // Multi-shot is a project setting (on by default)
  await page.goto(`/p/${pid}/overview`);
  await page.getByTestId('open-settings').click();
  await expect(page.locator('input[name="multiShot"]')).toBeChecked();
  await page.locator('input[name="multiShot"]').uncheck();
  await page.getByTestId('settings-save').click();
  await expect.poll(setting).toBe('off');
  await page.getByTestId('open-settings').click();
  await page.locator('input[name="multiShot"]').check();
  await page.getByTestId('settings-save').click();
  await expect.poll(setting).toBe('auto');

  await page.goto(`/p/${pid}/clips`);
  await page.getByTestId('generate-clip').click();
  const badges = page.getByTestId('take-multishot');
  await expect(badges).toHaveCount(2, { timeout: 180_000 });
  await expect(badges.filter({ hasText: 'shot 1 of 2' })).toBeVisible();
  await expect(badges.filter({ hasText: 'shot 2 of 2' })).toBeVisible();
  await api.waitIdle(pid, 180_000);
  // the third shot is generated on its own and has no badge
  const rows = page.locator('[data-entity^="shot:"]');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2).locator('[data-entity^="take:"]')).toHaveCount(1);
  await expect(rows.nth(2).getByTestId('take-multishot')).toHaveCount(0);
  const jobs = await api.call<any[]>('GET', `/projects/${pid}/jobs`);
  const groups = jobs.filter((j) => j.kind === 'shot.group');
  expect(groups).toHaveLength(1);
  // rendered once, every segment passing its checks
  expect(groups[0].result).toMatchObject({ shots: 2, passed: 2, remade: 0 });
});
