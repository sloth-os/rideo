import { expect, type Page, test } from '@playwright/test';
import { Api } from './support/api';
import { at, GATEWAY_ADMIN_KEY, PORTS } from './support/ports';

/** Studio settings in the UI (docs/design/settings.md), on a studio of its own per viewport. */
test.use({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this parameter
  baseURL: async ({}, use, testInfo) =>
    use(at(testInfo.project.name === 'mobile' ? PORTS.settingsMobile : PORTS.settings)),
});

async function noHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

const section = (page: Page, group: string) => page.getByTestId(`settings-nav-${group}`).click();

async function save(page: Page) {
  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-savebar')).toHaveCount(0, { timeout: 30_000 });
}

test('administrators connect mm-gateway in Settings, AI features appear at once, and go away again', async ({
  page,
}) => {
  await page.goto('/');
  // Without a gateway the studio is an editor
  await expect(page.getByTestId('ai-off')).toBeVisible();
  await expect(page.getByTestId('new-story')).toBeDisabled();
  await expect(page.getByTestId('new-edit')).toBeEnabled();

  await page.getByTestId('settings-link').click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId('settings-status-gateway-value')).toContainText('Not connected');
  await expect(page.getByTestId('settings-status-storage-value')).toHaveText('Built-in WebDAV server');
  await expect(page.getByTestId('settings-status-ai-value')).toContainText('Off until mm-gateway');
  // set by the environment of the e2e stack: shown, locked
  const storage = page.getByTestId('setting-RIDEO_STORAGE');
  await expect(storage).toHaveAttribute('data-locked', 'true');
  await expect(storage.getByRole('combobox')).toBeDisabled();
  await noHorizontalScroll(page);

  // a setting found by searching, from any section
  await page.getByTestId('settings-search').fill('gateway url');
  await expect(page.getByTestId('settings-results').getByTestId('setting-MM_GATEWAY_URL')).toBeVisible();
  await section(page, 'gateway');
  await expect(page).toHaveURL(/\/settings#gateway$/);
  await expect(page.getByTestId('settings-search')).toHaveValue('');

  const url = page.locator('input[name="MM_GATEWAY_URL"]');
  await url.fill(at(PORTS.gateway));
  await expect(page.getByTestId('settings-savebar')).toContainText('1 unsaved change');
  await expect(page.getByTestId('settings-nav-gateway-changes')).toHaveText('1');
  await page.getByTestId('settings-test-gateway').click();
  await expect(page.getByTestId('settings-test-result')).toHaveAttribute('data-ok', 'true');
  await expect(page.getByTestId('settings-test-result')).toContainText('model');
  // an invalid value is flagged as it is typed, refused under its field, and its section opened
  await section(page, 'consistency');
  const threshold = page.locator('input[name="RIDEO_CONSISTENCY_THRESHOLD"]');
  await threshold.fill('high');
  await expect(
    page.getByTestId('setting-RIDEO_CONSISTENCY_THRESHOLD').getByTestId('setting-check'),
  ).toBeVisible();
  await section(page, 'storage');
  await page.getByTestId('settings-save').click();
  await expect(
    page.getByTestId('setting-RIDEO_CONSISTENCY_THRESHOLD').getByTestId('setting-error'),
  ).toBeVisible();
  await expect(page.getByTestId('settings-nav-consistency')).toHaveAttribute('data-attention', 'true');
  await threshold.fill('');
  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-status-gateway-value')).toContainText('Connected', {
    timeout: 30_000,
  });
  await expect(page.getByTestId('settings-savebar')).toHaveCount(0);
  await section(page, 'gateway');
  await expect(page.getByTestId('setting-MM_GATEWAY_URL')).toHaveAttribute('data-source', 'settings');

  // The rest of the studio follows without a reload; the live channel reconnects to the new services
  await page.goBack();
  await expect(page.getByTestId('new-story')).toBeEnabled();
  await expect(page.getByTestId('ai-off')).toHaveCount(0);
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'live', { timeout: 30_000 });

  // A new film's screenplay is written by the gateway now
  await page.getByTestId('new-story').click();
  await page.getByLabel('Title').fill('Settings e2e');
  await page.locator('textarea[name="prompt"]').fill('A lighthouse keeper receives letters from the future');
  await page.getByTestId('create-project-submit').click();
  await expect(page).toHaveURL(/\/story$/);

  // Back to no gateway: the default comes back, AI goes away
  await page.goto('/settings#gateway');
  await page.getByTestId('setting-MM_GATEWAY_URL').getByTestId('setting-reset').click();
  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-status-gateway-value')).toContainText('Not connected', {
    timeout: 30_000,
  });
  await page.goto('/');
  await expect(page.getByTestId('ai-off')).toBeVisible();
});

test('the text model’s API base URL and key are set in Settings and registered in mm-gateway', async ({
  page,
}, testInfo) => {
  // one domain per viewport: both studios use the same mock gateway at once
  const domain = `ai-${testInfo.project.name}.example.com`;
  await page.goto('/settings#gateway');
  await page.locator('input[name="MM_GATEWAY_URL"]').fill(at(PORTS.gateway));
  await page.locator('input[name="MM_GATEWAY_ADMIN_KEY"]').fill(GATEWAY_ADMIN_KEY);
  await section(page, 'ai');
  const llm = page.getByTestId('settings-endpoint-llm');
  await llm.locator('input[name="RIDEO_LLM_PROXY_DOMAIN"]').fill(`https://${domain}/v1`);
  await llm.locator('input[name="RIDEO_LLM_MODEL"]').fill('mock-llm');
  await llm.locator('input[name="RIDEO_LLM_API_KEY"]').fill('sk-e2e-first');
  // what it will call follows the typing; the test waits for a save
  await expect(llm.getByTestId('settings-endpoint-llm-calls')).toContainText(
    `https://${domain}/v1/chat/completions`,
  );
  await expect(llm.getByTestId('settings-endpoint-llm-status')).toHaveAttribute('data-status', 'unsaved');
  await expect(llm.getByTestId('settings-endpoint-llm-test')).toBeDisabled();
  await expect(page.getByTestId('settings-nav-ai-changes')).toHaveText('3');
  await expect(page.getByTestId('settings-savebar')).toContainText('5 unsaved changes');
  await noHorizontalScroll(page);

  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-savebar')).toHaveCount(0, { timeout: 30_000 });
  await expect(llm).toHaveAttribute('data-status', 'registered');
  await expect(llm.getByTestId('settings-endpoint-llm-status')).toContainText('registered in mm-gateway');
  // the key is never shown again; the vision model shares it (same API)
  await expect(llm.getByTestId('setting-RIDEO_LLM_API_KEY').getByTestId('setting-secret-set')).toContainText(
    'Set',
  );
  const vision = page.getByTestId('settings-endpoint-vision');
  await expect(vision).toHaveAttribute('data-status', 'registered');
  await expect(vision.getByTestId('settings-endpoint-vision-shared')).toContainText('text model’s key');
  await expect(page.getByTestId('settings-status-ai')).toHaveAttribute('data-tone', 'success');
  // a real call through the registered proxy
  await llm.getByTestId('settings-endpoint-llm-test').click();
  await expect(llm.getByTestId('settings-endpoint-llm-result')).toHaveAttribute('data-ok', 'true');
  await expect(llm.getByTestId('settings-endpoint-llm-result')).toContainText('OK');

  // the audio-visual model is off until a model is named; then it follows vision, with the same key
  const omni = page.getByTestId('settings-endpoint-omni');
  await expect(omni).toHaveAttribute('data-status', 'off');
  await omni.locator('input[name="RIDEO_OMNI_MODEL"]').fill('mock-omni');
  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-savebar')).toHaveCount(0, { timeout: 30_000 });
  await expect(omni).toHaveAttribute('data-status', 'registered');
  await expect(omni.getByTestId('settings-endpoint-omni-shared')).toContainText('text model’s key');
  await omni.getByTestId('settings-endpoint-omni-test').click();
  await expect(omni.getByTestId('settings-endpoint-omni-result')).toHaveAttribute('data-ok', 'true');
  await noHorizontalScroll(page);

  // a fallback on another provider: off until it has a base URL and a model, then vision's follows it with its key
  // (docs/design/ai-gateway.md#outages)
  const fallback = page.getByTestId('settings-endpoint-llmFallback');
  await expect(fallback).toHaveAttribute('data-status', 'off');
  await fallback
    .locator('input[name="RIDEO_LLM_FALLBACK_PROXY_DOMAIN"]')
    .fill(`https://fallback-${testInfo.project.name}.example.com/v1`);
  await fallback.locator('input[name="RIDEO_LLM_FALLBACK_MODEL"]').fill('mock-fallback');
  await fallback.locator('input[name="RIDEO_LLM_FALLBACK_API_KEY"]').fill('sk-e2e-fallback');
  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-savebar')).toHaveCount(0, { timeout: 30_000 });
  await expect(fallback).toHaveAttribute('data-status', 'registered');
  const visionFallback = page.getByTestId('settings-endpoint-visionFallback');
  await expect(visionFallback).toHaveAttribute('data-status', 'registered');
  await expect(visionFallback.getByTestId('settings-endpoint-visionFallback-shared')).toContainText(
    'Uses the text fallback’s key',
  );
  await fallback.getByTestId('settings-endpoint-llmFallback-test').click();
  await expect(fallback.getByTestId('settings-endpoint-llmFallback-result')).toHaveAttribute(
    'data-ok',
    'true',
  );
  await noHorizontalScroll(page);

  // a new key replaces the old one in the gateway
  await llm.getByTestId('setting-RIDEO_LLM_API_KEY').getByTestId('setting-secret-replace').click();
  await llm.locator('input[name="RIDEO_LLM_API_KEY"]').fill('sk-e2e-second');
  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-savebar')).toHaveCount(0, { timeout: 30_000 });
  await expect(llm).toHaveAttribute('data-status', 'registered');
  await section(page, 'gateway');
  await expect(page.getByTestId('settings-proxy-sync')).toHaveAttribute('data-status', 'ok');

  // removed: the gateway's proxy goes away, and the card says the API is not reachable without one
  await section(page, 'ai');
  await llm.getByTestId('setting-RIDEO_LLM_API_KEY').getByTestId('setting-secret-remove').click();
  await expect(
    llm.getByTestId('setting-RIDEO_LLM_API_KEY').getByTestId('setting-secret-removing'),
  ).toBeVisible();
  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-savebar')).toHaveCount(0, { timeout: 30_000 });
  await expect(llm).toHaveAttribute('data-status', 'missing');
  await expect(llm.getByTestId('settings-endpoint-llm-detail')).toContainText(`no proxy for ${domain}`);
  await expect(page.getByTestId('settings-nav-ai')).toHaveAttribute('data-attention', 'true');
  await noHorizontalScroll(page);

  // leave the studio as it was
  const reset = await page.request.put('/api/settings', {
    data: {
      values: {
        MM_GATEWAY_URL: null,
        MM_GATEWAY_ADMIN_KEY: null,
        RIDEO_LLM_PROXY_DOMAIN: null,
        RIDEO_LLM_MODEL: null,
        RIDEO_OMNI_MODEL: null,
      },
    },
  });
  expect(reset.ok()).toBe(true);
});

test('the 3D-Editor, the dialogue voices and the speaker check get their models in Settings', async ({
  page,
  request,
}, testInfo) => {
  const api = new Api(request);
  // connected, with a text model that has a key (the specs above fill that form in); one domain per viewport
  const connected = {
    MM_GATEWAY_URL: at(PORTS.gateway),
    MM_GATEWAY_ADMIN_KEY: GATEWAY_ADMIN_KEY,
    RIDEO_LLM_PROXY_DOMAIN: `https://models-${testInfo.project.name}.example.com/v1`,
    RIDEO_LLM_MODEL: 'mock-llm',
    RIDEO_LLM_API_KEY: 'sk-e2e-models',
  };
  await api.call('PUT', '/settings', { values: connected });
  const pid = await api.storyProject(`Voices from Settings (${testInfo.project.name})`);
  await api.call('POST', `/projects/${pid}/characters`, {
    name: 'Mira',
    voice: { description: 'low and measured, a warm alto with a coastal accent' },
  });

  // a character cannot get a voice yet: the Cast says why, and leads to the card that changes it
  await page.goto(`/p/${pid}/cast`);
  const voice = page.getByTestId('voice-panel').first();
  await expect(voice.getByTestId('design-voice')).toBeDisabled();
  await expect(voice.getByTestId('voice-needs-model')).toContainText('Voices need a speech model');
  await voice.getByRole('link', { name: 'Set one in Settings' }).click();
  await expect(page).toHaveURL(/\/settings#audio$/);

  // Dialogue voices: a model of mm-gateway's, picked from those it serves; no provider, address or key
  const voices = page.getByTestId('settings-model-tts');
  await expect(voices).toHaveAttribute('data-status', 'off');
  await expect(voices.getByRole('heading')).toHaveText('Dialogue voices');
  await expect(voices.locator('input[type="password"], select')).toHaveCount(0);
  await expect(voices.getByTestId('settings-model-tts-calls')).toContainText('mm-gateway’s own /v1/audio');
  const model = voices.locator('input[name="RIDEO_TTS_MODEL"]');
  await model.fill('tts-1');
  await expect(voices.getByTestId('settings-model-tts-detail')).toContainText('no speech model “tts-1”');
  await expect(voices.getByTestId('settings-model-tts-test')).toBeDisabled();
  await voices
    .getByTestId('setting-RIDEO_TTS_MODEL-suggestions')
    .getByRole('button', { name: 'mock-speech-v1' })
    .click();
  await expect(model).toHaveValue('mock-speech-v1');
  await expect(voices.getByTestId('settings-model-tts-status')).toHaveAttribute('data-status', 'unsaved');
  await noHorizontalScroll(page);
  await save(page);
  await expect(voices).toHaveAttribute('data-status', 'served');
  await expect(voices.getByTestId('settings-model-tts-status')).toHaveText('Served by mm-gateway');
  await voices.getByTestId('settings-model-tts-test').click();
  await expect(voices.getByTestId('settings-model-tts-result')).toHaveAttribute('data-ok', 'true');
  await expect(voices.getByTestId('settings-model-tts-result')).toContainText(
    /mock-speech-v1 spoke in .*designs voices, clones voices, times words/,
  );

  // Speaker check: nothing to set here, it runs on the audio-visual model; its button leads to that card
  const check = page.getByTestId('settings-shared-voiceJudge');
  await expect(check).toHaveAttribute('data-status', 'off');
  await expect(check.getByTestId('settings-shared-voiceJudge-model')).toHaveText(
    'Off until the audio-visual model is set.',
  );
  await expect(check.locator('input, select')).toHaveCount(0);
  await check.getByTestId('settings-shared-voiceJudge-open').click();
  await expect(page).toHaveURL(/\/settings#ai$/);
  const omni = page.getByTestId('settings-endpoint-omni');
  await expect(omni).toBeFocused();
  await expect(omni).toBeInViewport();
  await omni.locator('input[name="RIDEO_OMNI_MODEL"]').fill('mock-omni');

  // The 3D-Editor's model: the text model's settings where it has none of its own
  const desk = page.getByTestId('settings-endpoint-desk');
  await expect(desk.getByRole('heading')).toContainText('3D-Editor');
  await expect(desk).toHaveAttribute('data-status', 'registered');
  await expect(desk.getByTestId('settings-endpoint-desk-shared')).toContainText('text model’s key');
  await desk.locator('input[name="RIDEO_DESK_LLM_MODEL"]').fill('mock-desk-llm');
  await expect(page.getByTestId('settings-savebar')).toContainText('2 unsaved changes');
  await noHorizontalScroll(page);
  await save(page);
  await expect(desk).toHaveAttribute('data-status', 'registered');
  await desk.getByTestId('settings-endpoint-desk-test').click();
  await expect(desk.getByTestId('settings-endpoint-desk-result')).toHaveAttribute('data-ok', 'true');
  await expect(desk.getByTestId('settings-endpoint-desk-result')).toContainText('mock-desk-llm answered');
  await section(page, 'audio');
  await expect(check).toHaveAttribute('data-status', 'registered');
  await expect(check.getByTestId('settings-shared-voiceJudge-model')).toHaveText(
    'Uses the audio-visual model: mock-omni',
  );
  await noHorizontalScroll(page);

  // searched for by name, the speaker check finds the settings it runs on
  await page.getByTestId('settings-search').fill('speaker check');
  await expect(page.getByTestId('settings-results').getByTestId('setting-RIDEO_OMNI_MODEL')).toBeVisible();

  // the studio has them all, and the character gets a voice
  const { features } = await api.call('GET', '/config');
  expect(features).toMatchObject({
    tts: { model: 'mock-speech-v1', design: true, clone: true },
    omni: 'mock-omni',
    voiceJudge: true,
  });
  await page.goto(`/p/${pid}/cast`);
  await expect(voice.getByTestId('voice-needs-model')).toHaveCount(0);
  await voice.getByTestId('design-voice').click();
  await expect(voice.getByTestId('voice-candidate')).toHaveCount(3, { timeout: 60_000 });
  await voice.getByTestId('select-voice').first().click();
  await voice.getByTestId('lock-voice').click();
  await expect(voice.getByTestId('voice-locked')).toContainText('voice v1');
  await noHorizontalScroll(page);

  // leave the studio as it was
  const names = [...Object.keys(connected), 'RIDEO_TTS_MODEL', 'RIDEO_OMNI_MODEL', 'RIDEO_DESK_LLM_MODEL'];
  await api.call('PUT', '/settings', { values: Object.fromEntries(names.map((k) => [k, null])) });
});
