import { expect, test } from '@playwright/test';
import { Api } from './support/api';

/**
 * Public links (docs/design/public-links.md#surfaces): made from a take tile's Link, opened without a session, listed
 * and revoked on the Overview's Public links card; desktop and phone.
 */
test('a public link to a take opens without a session until it is revoked from the Overview', async ({
  page,
  request,
  playwright,
}, testInfo) => {
  test.setTimeout(240_000);
  const api = new Api(request);
  const pid = await api.storyProject(`Public links (${testInfo.project.name})`, {
    screenplay: true,
    settings: { storyboard: { enabled: false } },
  });
  await api.readyForStoryboard(pid);
  const state = await api.call<any>('GET', `/projects/${pid}/state`);
  const plan = await api.call<any>('POST', `/projects/${pid}/clips/plan`, {
    sceneId: state.docs.screenplay.scenes[0].id,
    generate: true,
  });
  await api.waitJob(pid, plan.id);
  await api.waitIdle(pid, 120_000);

  await page.goto(`/p/${pid}/clips`);
  const tile = page.locator('[data-entity^="shot:"]').first().locator('[data-entity^="take:"]').first();
  await tile.getByTestId('link-open').click();
  await expect(page.getByTestId('link-expiry')).toHaveValue('7');
  await page.getByTestId('link-create').click();
  const box = page.getByTestId('link-url');
  await expect(box).toHaveValue(
    /\/api\/links\/prj_[0-9a-z]+\.lnk_[0-9a-z]+\.[A-Za-z0-9_-]{43}\/scene-1-shot-1-take-1\.mp4$/,
  );
  const url = await box.inputValue();
  // the dialog fits the screen at every width
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
  await page.getByTestId('link-done').click();

  // anyone, without a session: the video, and a byte range of it
  const anyone = await playwright.request.newContext();
  try {
    const whole = await anyone.get(url);
    expect(whole.status()).toBe(200);
    expect(whole.headers()['content-type']).toBe('video/mp4');
    expect(whole.headers()['cache-control']).toBe('no-store');
    const part = await anyone.get(url, { headers: { range: 'bytes=0-9' } });
    expect(part.status()).toBe(206);
    expect((await part.body()).length).toBe(10);

    // the take's dialog lists the link that still opens
    await tile.getByTestId('link-open').click();
    await expect(page.getByTestId('link-existing')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // the Overview's card lists it and revokes it
    await page.goto(`/p/${pid}/overview`);
    const card = page.getByTestId('public-links-card');
    await expect(card.getByTestId('public-link-row')).toHaveCount(1);
    await expect(card.getByTestId('public-link-row')).toContainText('scene-1-shot-1-take-1.mp4');
    await card.getByTestId('public-link-row').getByTestId('link-revoke').click();
    await expect(card.getByTestId('public-link-row')).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    ).toBeLessThanOrEqual(0);
    expect((await anyone.get(url)).status()).toBe(404);
  } finally {
    await anyone.dispose();
  }
});
