import { expect, test } from '@playwright/test';
import { Api } from './support/api';

/**
 * Master takes and coverage (docs/design/coverage.md#settings) and the review's yardstick
 * (docs/design/feedback.md#the-yardstick): on for new projects, each changed in the project settings, desktop and phone.
 */
test('the project settings film a scene as one master take and score it on the anchored yardstick', async ({
  page,
  request,
}, testInfo) => {
  const api = new Api(request);
  const pid = await api.storyProject(`Coverage settings (${testInfo.project.name})`);
  const settings = async () => {
    const s = (await api.call<any>('GET', `/projects/${pid}/state`)).docs.project.settings;
    return [
      s.generation.sceneTake,
      s.coverage.maxPunch,
      s.coverage.sharpen,
      s.coverage.push,
      s.review.rubric,
      s.review.watchScenes,
      s.review.judgeSamples,
    ];
  };
  await page.goto(`/p/${pid}/overview`);
  await page.getByTestId('open-settings').click();
  const take = page.getByTestId('scene-take');
  const punch = page.getByTestId('coverage-max-punch');
  const sharpen = page.getByTestId('coverage-sharpen');
  const push = page.locator('input[name="coveragePush"]');
  const rubric = page.getByTestId('review-rubric');
  const watch = page.locator('input[name="reviewWatchScenes"]');
  const samples = page.getByTestId('review-judge-samples');
  await expect(take).toHaveValue('master');
  await expect(punch).toHaveValue('2');
  await expect(sharpen).toHaveValue('0.7');
  await expect(push).toBeChecked();
  await expect(rubric).toHaveValue('anchored');
  await expect(watch).toBeChecked();
  await expect(samples).toHaveValue('3');
  // the controls fit the dialog at every width
  await watch.scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
  await punch.fill('1.6');
  await sharpen.fill('0.5');
  await push.uncheck();
  await rubric.selectOption('stock');
  await watch.uncheck();
  await samples.fill('2');
  await page.getByTestId('settings-save').click();
  await expect.poll(settings).toEqual(['master', 1.6, 0.5, false, 'stock', false, 2]);
  await page.getByTestId('open-settings').click();
  await expect(punch).toHaveValue('1.6');
  await expect(rubric).toHaveValue('stock');
  // Shots one after another: the window's controls have nothing to frame
  await take.selectOption('cuts');
  await expect(punch).toBeDisabled();
  await expect(sharpen).toBeDisabled();
  await page.getByTestId('settings-save').click();
  await expect.poll(settings).toEqual(['cuts', 1.6, 0.5, false, 'stock', false, 2]);
  await page.getByTestId('open-settings').click();
  await take.selectOption('master');
  await rubric.selectOption('anchored');
  await watch.check();
  await page.getByTestId('settings-save').click();
  await expect.poll(settings).toEqual(['master', 1.6, 0.5, false, 'anchored', true, 2]);
});

/**
 * A scene made as one master take on the mock's HappyWan (docs/design/coverage.md): every shot's take is cut from it,
 * its card says how it is framed, and *Frame again* cuts it again from the master without a generation; desktop and
 * phone.
 */
test('a scene made as one master take: its shots cut from it, and one framed again without a generation', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(360_000);
  const api = new Api(request);
  const pid = await api.storyProject(`Master take (${testInfo.project.name})`, {
    screenplay: true,
    settings: {
      storyboard: { enabled: false },
      targetDurationSec: 60,
      pilotDurationSec: 30,
      models: { video: 'mock-happywan-v1' },
      consistency: { qualityChecks: false },
      generation: { includeAudio: true, sequenceStart: 'references', sceneTake: 'master' },
      dialogue: { mode: 'off' },
      review: { scenes: false },
    },
  });
  await api.readyForStoryboard(pid);
  let state = await api.call<any>('GET', `/projects/${pid}/state`);
  const plan = await api.call<any>('POST', `/projects/${pid}/clips/plan`, {
    sceneId: state.docs.screenplay.scenes[0].id,
  });
  await api.waitJob(pid, plan.id);
  state = await api.call<any>('GET', `/projects/${pid}/state`);
  const clip = Object.values<any>(state.docs.clips)[0];
  const shots = [...clip.shots].sort((a: any, b: any) => a.index - b.index);
  // The second shot a close shot of one of the two: a window of the take
  const [a, b] = shots[0].characterIds;
  await api.call('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shots[0].id}`, {
    camera: { framing: 'wide', movement: 'static' },
    characterIds: [a, b],
  });
  await api.call('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shots[1].id}`, {
    camera: { framing: 'close_up', movement: 'static' },
    characterIds: [b],
  });

  await page.goto(`/p/${pid}/clips`);
  await page.getByTestId('generate-clip').click();
  const covers = page.getByTestId('take-cover');
  await expect(covers).toHaveCount(shots.length, { timeout: 240_000 });
  await expect(page.getByTestId('take-multishot').first()).toHaveAttribute('title', /master take/);
  // The close shot's take: a window on its character, a blow-up of part of the take
  const framed = page.locator(`[data-entity="shot:${shots[1].id}"] [data-entity^="take:"]`);
  await expect(framed).toHaveCount(1);
  await expect(framed.getByTestId('take-cover')).toHaveText(/^window · \d+ rows$/);
  const generations = async () =>
    (await api.call<any[]>('GET', `/projects/${pid}/jobs`)).filter((j) => j.kind === 'shot.group').length;
  const before = await generations();

  // Frame it again: the whole frame of the take
  await framed.getByTestId('recut-take').click();
  const dialog = page.getByRole('dialog', { name: 'Frame this shot again' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId(`recut-subject-${b}`)).toBeChecked();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
  await dialog.getByTestId('recut-whole').check();
  await dialog.getByTestId('recut-submit').click();
  const recut = page
    .locator(`[data-entity="shot:${shots[1].id}"] [data-entity^="take:"]`)
    .filter({ has: page.getByTestId('take-lineage').filter({ hasText: 'cut again' }) });
  await expect(recut).toHaveCount(1, { timeout: 120_000 });
  await expect(recut.getByTestId('take-cover')).toHaveText('whole frame');
  await expect(recut.getByText('selected', { exact: true })).toBeVisible();
  // Nothing was generated for it
  expect(await generations()).toBe(before);
  const job = (await api.call<any[]>('GET', `/projects/${pid}/jobs`)).find((j) => j.kind === 'shot.recut');
  expect(job?.status).toBe('succeeded');
});
