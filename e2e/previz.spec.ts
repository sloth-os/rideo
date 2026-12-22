import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { Api } from './support/api';
import { at, PORTS } from './support/ports';

/**
 * The Director's desk stage (docs/design/previz.md): the section between Resources and Storyboard, every storyboarded
 * scene staged on the previz studio's fake 3D-Editor, its previz reviewed, the gate, and the embedded desk opened on
 * the staging that rendered the clips; desktop and phone.
 */
test.use({ baseURL: at(PORTS.previz) });

const desk = (page: Page) => page.frameLocator('[data-testid="desk-frame"]');

/** A story project at the Director's desk stage with its first scene storyboarded. */
async function atTheDesk(api: Api, title: string, settings: Record<string, unknown> = {}) {
  const pid = await api.storyProject(title, {
    screenplay: true,
    settings: { previz: { enabled: true }, storyboard: { scenes: 1 }, ...settings },
  });
  await api.readyForStoryboard(pid);
  const state = await api.call<any>('GET', `/projects/${pid}/state`);
  expect(state.docs.project.workflow.stage).toBe('desk');
  return pid;
}

/** The section reached from the project's overview, as a person goes there. */
async function deskFromOverview(page: Page, pid: string, mobile: boolean) {
  await page.goto(`/p/${pid}`);
  await expect(page.getByTestId('view-overview')).toBeVisible();
  if (mobile) {
    await page.getByTestId('mnav-more').click();
    await page.getByTestId('mnav-desk').click();
  } else await page.getByTestId('nav-desk').click();
  await expect(page.getByTestId('view-desk')).toBeVisible();
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function storedState(request: APIRequestContext, pid: string, clipId: string) {
  const res = await request.get(`/api/projects/${pid}/clips/${clipId}/desk-state`);
  expect(res.status()).toBe(200);
  return res.text();
}

test('stages every storyboarded scene, reviews the previz and approves it for the storyboard', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(300_000);
  const mobile = testInfo.project.name === 'mobile';
  const api = new Api(request);
  const pid = await atTheDesk(api, `Previz (${testInfo.project.name})`, { review: { previz: true } });
  await deskFromOverview(page, pid, mobile);
  const scene = page.getByTestId('desk-scene').first();
  await expect(scene).toHaveAttribute('data-state', 'unplanned');
  await expect(page.getByTestId('approve-previz')).toBeDisabled();
  await noSidewaysScroll(page);

  await page.getByTestId('generate-previz').click();
  await expect(scene).toHaveAttribute('data-state', 'ready', { timeout: 180_000 });
  const shots = (await api.call<any>('GET', `/projects/${pid}/state`)).docs.clips;
  const clip = Object.values<any>(shots)[0];
  await expect(scene.getByTestId('previz-shot')).toHaveCount(clip.shots.length);
  await expect(scene.getByTestId('previz-shot').first()).toHaveAttribute('data-shot', 'C1·S1');
  await expect(page.getByTestId('previz-progress')).toHaveText('1 of 1 scene staged');
  // the review followed the staging and passed (the mock scores 8 a scene staged as planned)
  await expect(page.getByTestId('ai-review-previz').getByTestId('ai-review-state')).toHaveText('Passed', {
    timeout: 120_000,
  });
  await noSidewaysScroll(page);

  await expect(page.getByTestId('approve-previz')).toBeEnabled();
  await page.getByTestId('approve-previz').click();
  await expect(page.getByTestId('view-storyboard')).toBeVisible();
  const after = await api.call<any>('GET', `/projects/${pid}/state`);
  expect(after.docs.project.workflow.stage).toBe('storyboard');
  // every shot follows its clay previz, which the storyboard draws its frame on
  for (const shot of after.docs.clips[clip.id].shots)
    expect(shot.motionReference).toMatchObject({ mode: 'previz' });
});

test("sets the previz's blocking model and look in the project settings, and stages with them", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(300_000);
  const mobile = testInfo.project.name === 'mobile';
  const api = new Api(request);
  const pid = await atTheDesk(api, `Previz settings (${testInfo.project.name})`);
  const previz = async () =>
    (await api.call<any>('GET', `/projects/${pid}/state`)).docs.project.settings.previz;
  await page.goto(`/p/${pid}/overview`);
  await page.getByTestId('open-settings').click();
  const model = page.getByTestId('previz-model');
  const look = page.getByTestId('previz-look');
  // the defaults: the studio's model for the 3D-Editor (Settings; the text model until one is set), in colour
  await expect(page.getByLabel('Blocking model (auto: the studio’s 3D-Editor model)')).toBeVisible();
  await expect(model).toHaveValue('auto');
  await expect(look).toHaveValue('colour');
  await model.scrollIntoViewIfNeeded();
  await noSidewaysScroll(page);
  await model.fill('kimi-k3.1-pro');
  await look.selectOption('clay');
  await page.getByTestId('settings-save').click();
  await expect.poll(previz).toMatchObject({ model: 'kimi-k3.1-pro', look: 'clay' });
  // the model needs the blocking on; an emptied model is the studio's
  await page.getByTestId('open-settings').click();
  await expect(model).toHaveValue('kimi-k3.1-pro');
  await page.locator('input[name="previzBlocking"]').uncheck();
  await expect(model).toBeDisabled();
  await page.locator('input[name="previzBlocking"]').check();
  await model.fill('');
  await look.selectOption('colour');
  await page.getByTestId('settings-save').click();
  await expect.poll(previz).toMatchObject({ blocking: true, model: 'auto', look: 'colour' });
  // what the previz carries into frames and takes (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes):
  // new projects draw their frames and film their takes from the shots (docs/design/previz.md#tests-of-the-methods),
  // each changed from the dialog
  await page.getByTestId('open-settings').click();
  const facts = page.locator('input[name="previzFacts"]');
  const frameGuide = page.getByTestId('previz-frame-guide');
  const takes = page.getByTestId('previz-takes');
  const videoGuide = page.getByTestId('previz-video-guide');
  await expect(facts).not.toBeChecked();
  await expect(frameGuide).toHaveValue('off');
  await expect(takes).toHaveValue('frame');
  await expect(videoGuide).toHaveValue('blueprint');
  await videoGuide.scrollIntoViewIfNeeded();
  await noSidewaysScroll(page);
  await facts.check();
  await frameGuide.selectOption('loose');
  await takes.selectOption('route');
  await videoGuide.selectOption('motion');
  await page.getByTestId('settings-save').click();
  await expect.poll(previz).toMatchObject({
    facts: true,
    frameGuide: 'loose',
    takes: 'route',
    videoGuide: 'motion',
    look: 'colour',
  });
  // a staging renders in the look the settings give
  await deskFromOverview(page, pid, mobile);
  await page.getByTestId('generate-previz').click();
  const scene = page.getByTestId('desk-scene').first();
  await expect(scene).toHaveAttribute('data-state', 'ready', { timeout: 180_000 });
  const clips = (await api.call<any>('GET', `/projects/${pid}/state`)).docs.clips;
  expect(Object.values<any>(clips)[0].previz).toMatchObject({ status: 'ready', look: 'colour' });
});

test('the desk opens on the staging that rendered the previz, and renders a change made on it', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(300_000);
  const api = new Api(request);
  const pid = await atTheDesk(api, `Previz desk (${testInfo.project.name})`);
  const job = await api.call<any>('POST', `/projects/${pid}/previz`);
  await api.waitJob(pid, job.id, 180_000);
  await api.waitIdle(pid);
  const clip = Object.values<any>((await api.call<any>('GET', `/projects/${pid}/state`)).docs.clips)[0];
  const rendered = await storedState(request, pid, clip.id);
  expect(JSON.parse(rendered)).toMatchObject({ fake: '3d-editor', sceneId: clip.id });

  await page.goto(`/p/${pid}/desk`);
  const scene = page.getByTestId('desk-scene').first();
  await expect(scene).toHaveAttribute('data-state', 'ready');
  await scene.getByTestId('open-desk').click();
  await expect(page.getByTestId('desk-panel')).toBeVisible();
  // the desk is given the state the previz stored: the staging that rendered the clips
  await expect(desk(page).getByTestId('desk-given')).toHaveText(rendered);
  await desk(page).getByTestId('desk-edit').click();
  const edited = (await desk(page).getByTestId('desk-current').textContent())!;
  await page.getByTestId('desk-close').click();
  await expect(page.getByTestId('desk-panel')).toBeHidden();
  // closed after a change: the section renders what was staged on the desk
  await expect(scene.getByText('staged on the desk')).toBeVisible({ timeout: 120_000 });
  await expect(scene).toHaveAttribute('data-state', 'ready', { timeout: 120_000 });
  const done = (await api.call<any>('GET', `/projects/${pid}/state`)).docs.clips[clip.id];
  expect(done.previz).toMatchObject({
    status: 'ready',
    source: 'desk',
    stateHash: done.deskState.media.hash,
  });
  // the render loaded the desk's own state into the 3D-Editor, and the state it gave back is stored
  expect(await storedState(request, pid, clip.id)).not.toBe(edited);
  await noSidewaysScroll(page);
});
