import { expect, test } from '@playwright/test';
import { Api } from './support/api';
import { exportInThisTab } from './support/ui';

/** Feedback on the finished film (docs/design/feedback.md#surfaces) and the continuity settings, desktop and phone. */
test('a story export is watched by itself: scores, issues, recommendations applied and dismissed, improvements, the report', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(480_000);
  const api = new Api(request);
  const pid = await api.storyProject(`Feedback (${testInfo.project.name})`, {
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
  const clip = Object.values<any>((await api.call<any>('GET', `/projects/${pid}/state`)).docs.clips)[0];
  await api.call('POST', `/projects/${pid}/clips/${clip.id}/approve`);
  await api.call('POST', `/projects/${pid}/timeline/assemble`, {});

  // The continuity settings: a language level, version 2 prompts, quality checks and feedback after each export.
  await page.goto(`/p/${pid}/overview`);
  await page.getByTestId('open-settings').click();
  const continuity = page.getByTestId('continuity-settings');
  await expect(continuity.locator('input[name="promptVersion"]')).toBeChecked();
  await expect(continuity.locator('input[name="qualityChecks"]')).toBeChecked();
  await expect(continuity.locator('input[name="feedbackAuto"]')).toBeChecked();
  // A film with only its cast (docs/design/continuity.md#quality-checks-in-the-gate): off until asked for
  const castOnly = continuity.locator('input[name="castOnly"]');
  await expect(castOnly).not.toBeChecked();
  await castOnly.check();
  // Takes with music generated again (docs/design/continuity.md#quality-checks-in-the-gate): off until asked for
  const rejectMusic = continuity.locator('input[name="rejectMusic"]');
  await expect(rejectMusic).not.toBeChecked();
  await rejectMusic.check();
  await page.getByTestId('dialogue-level').selectOption('B1');
  await page.getByTestId('settings-save').click();
  await expect
    .poll(async () => {
      const settings = (await api.call<any>('GET', `/projects/${pid}/state`)).docs.project.settings;
      return [settings.dialogue.level, settings.consistency.castOnly, settings.consistency.rejectMusic];
    })
    .toEqual(['B1', true, true]);

  // On a wide screen the lanes draw from the takes' lane files, not the takes
  // (docs/design/editor.md#waveforms-and-filmstrips); a phone lists the items without lanes
  const wide = (page.viewportSize()?.width ?? 1280) >= 768;
  const laneFile = wide
    ? page.waitForRequest(
        (r) => /\/media\/media\/lanes\/[0-9a-f]{12}-(peaks\.json|strip\.jpg)$/.test(r.url()),
        {
          timeout: 60_000,
        },
      )
    : null;
  await page.goto(`/p/${pid}/editor`);
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  if (laneFile) await laneFile;
  await exportInThisTab(page, { quality: 'draft', engine: 'ffmpeg' });
  await page.goto(`/p/${pid}/exports`);
  const card = page.locator('[data-entity^="export:"]').first();
  const feedback = card.getByTestId('export-feedback');
  await expect(feedback.getByTestId('feedback-overall')).toHaveText(/\/10$/, { timeout: 120_000 });
  // Ready before its upload to storage; the card says so only while it lasts
  await expect(card.getByTestId('export-uploading')).toHaveCount(0, { timeout: 60_000 });
  await expect(feedback.getByTestId('feedback-score-storytelling')).toContainText('8.0');
  // Without an audio-visual model the film is watched, not heard; a new project's scenes are watched as video, three
  // times each, on the anchored rubric (docs/design/feedback.md#the-yardstick)
  await expect(feedback.getByTestId('feedback-heard')).toHaveText(/^Watched by .* as video/);
  await expect(feedback.getByTestId('feedback-yardstick')).toHaveText(
    ' · anchored rubric · each scene watched 3 times',
  );
  await feedback.getByTestId('show-feedback').click();
  const dialog = page.getByTestId('feedback-dialog');
  await expect(dialog.getByTestId('feedback-video')).toBeVisible();

  // Apply the shot regeneration (it says who will be in frame); dismiss the note.
  const regenerate = dialog
    .locator('[data-testid="feedback-recommendation"][data-kind="regenerate_shot"]')
    .first();
  await expect(regenerate.getByTestId('recommendation-cast')).toContainText('In frame:');
  // What the fix costs, and the priority 1 fixes together (docs/design/feedback.md#what-a-fix-costs)
  await expect(regenerate.getByTestId('recommendation-estimate')).toHaveText(
    /^≈ \$\d+\.\d\d · \d+ s of video$/,
  );
  await expect(dialog.getByTestId('priority-fixes')).toContainText(/priority 1 fix(es)? · ≈ \$\d+\.\d\d/);
  await expect(dialog.getByTestId('apply-priority-fixes')).toBeEnabled();
  await regenerate.getByTestId('apply-recommendation').click();
  await expect(regenerate).toHaveAttribute('data-status', 'applied');
  // The fix's take passed its checks and replaced the old one in the cut (docs/design/feedback.md#when-a-fix-does-not-pass)
  await expect(regenerate).toHaveAttribute('data-outcome', 'fixed', { timeout: 120_000 });
  await expect(regenerate.getByTestId('fix-outcome')).toHaveText(
    'Fixed: the new take passed its checks and is in the cut.',
  );
  const note = dialog.locator('[data-testid="feedback-recommendation"][data-kind="note"]').first();
  await note.getByTestId('dismiss-recommendation').click();
  await expect(note).toHaveAttribute('data-status', 'dismissed');

  // Issues play the export from their time.
  await dialog.getByTestId('feedback-tab-issues').click();
  const issues = dialog.getByTestId('feedback-issue');
  if ((await issues.count()) > 0) {
    await issues.first().getByTestId('play-from-here').click();
    await expect
      .poll(() => dialog.getByTestId('feedback-video').evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThanOrEqual(0);
  }
  await dialog.getByTestId('feedback-tab-retrospective').click();
  await expect(dialog.getByTestId('feedback-retrospective')).toContainText('Fewer discarded generations');
  await expect(page.getByTestId('download-feedback-report')).toHaveAttribute(
    'href',
    /media\/reports\/.+\.md/,
  );
  // Phones: the dialog is a sheet and nothing scrolls sideways.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // The next export's feedback says what the fixed shot's new take changed
  // (docs/design/feedback.md#what-changed-since-the-last-feedback)
  await page.goto(`/p/${pid}/editor`);
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
  await exportInThisTab(page, { quality: 'draft', engine: 'ffmpeg' });
  await page.goto(`/p/${pid}/exports`);
  const next = page.locator('[data-entity^="export:"]').first().getByTestId('export-feedback');
  // Which way it went is not fixed: a frozen stretch of the mock's video, read from the export, varies from run to run
  // around the 3 s at which its issue turns major (compareRetakes has unit tests for each outcome)
  await expect(next.getByTestId('feedback-retakes')).toHaveText(
    /^1 shot has a new take since the last feedback: \d better · \d same · \d worse$/,
    { timeout: 120_000 },
  );
  await next.getByTestId('show-feedback').click();
  await expect(page.getByTestId('feedback-retake')).toHaveAttribute('data-outcome', /^(better|same|worse)$/);
  await expect(page.getByTestId('feedback-retake')).toHaveText(/^C1·S\d+ \d+ → \d+$/);
});

/** A brief that allows only its cast (docs/design/continuity.md#quality-checks-in-the-gate), desktop and phone. */
test('a brief that allows only its cast turns the cast-only check on with the screenplay', async ({
  page,
  request,
}, testInfo) => {
  const api = new Api(request);
  const pid = await api.storyProject(`Cast only (${testInfo.project.name})`, {
    screenplay: true,
    brief: 'Sammy and Rosie swim across a lake. Only these two characters appear.',
  });
  await page.goto(`/p/${pid}/overview`);
  await page.getByTestId('open-settings').click();
  await expect(page.getByTestId('continuity-settings').locator('input[name="castOnly"]')).toBeChecked();
});
