import { expect, type Page, test } from '@playwright/test';
import { Api, makeFootage } from './support/api';
import { exportInThisTab } from './support/ui';

/**
 * Audio editing (docs/design/audio-editing.md): the inspector's Sound section on a clip's sound (clip gain, pan, an EQ
 * preset, volume keyframes at the playhead, the equal-power curve), *Match loudness* for the item and for its stem,
 * *Isolate voice* through the mock's Voice Isolator and *Use the original*, solo, and the cut exported in this tab with
 * ffmpeg.wasm, whose soundtrack runs the new filters. On phones the same section from the inspector, solo from the Mix
 * card, and the detached sound picked from the list of audio items.
 */

type Item = {
  id: string;
  kind: string;
  start: number;
  in: number;
  out: number;
  audio?: any;
  muted?: boolean;
};
type Timeline = { tracks: { id: string; name: string; kind: string; items: Item[] }[] };

async function seekTo(page: Page, t: number) {
  const seek = page.getByLabel('Seek');
  await seek.fill(String(t));
  await seek.blur();
}

test('audio editing: clip sound, keyframes, matching, isolation, solo and the export', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(300_000);
  const api = new Api(request);
  const pid = await api.editProjectWithClip(
    `Sound (${testInfo.project.name})`,
    makeFootage(testInfo.outputPath('clip.mp4')),
  );
  const timeline = () => api.call<Timeline>('GET', `/projects/${pid}/timeline`);
  const clip = async () => (await timeline()).tracks[0]!.items[0]!;
  const phone = (page.viewportSize()?.width ?? 1280) < 768;
  // ffmpeg.wasm plans its threads for 8 cores, as on a big machine (docs/design/engine-performance.md)
  await page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: () => 8 }),
  );
  await page.goto(`/p/${pid}/editor`);
  const selectClip = async () => {
    if (phone) await page.getByTestId('timeline-list').locator('button').first().click();
    else await page.locator('[data-track-name="Video"]').getByTestId('timeline-item').first().click();
  };
  await selectClip();
  const sound = page.getByTestId('sound-section');
  await expect(sound).toBeVisible();

  // Clip gain, pan, a preset EQ, the fade curve
  await sound.getByTestId('sound-gain').fill('-3');
  await sound.getByTestId('sound-gain').blur();
  await expect.poll(async () => (await clip()).audio?.gainDb).toBe(-3);
  await sound.getByTestId('sound-pan').fill('-50');
  await sound.getByTestId('sound-pan').blur();
  await expect.poll(async () => (await clip()).audio?.pan).toBe(-0.5);
  await sound.getByTestId('sound-eq-preset').selectOption('voice_clarity');
  await expect.poll(async () => (await clip()).audio?.eq?.length).toBe(4);
  await expect(sound.getByTestId('sound-eq-band')).toHaveCount(4);
  await sound.getByTestId('sound-curve').selectOption('equal_power');
  await expect.poll(async () => (await clip()).audio?.fadeCurve).toBe('equal_power');

  // Volume keyframes at the playhead: −6 dB at 1 s, silence at 3 s
  await seekTo(page, 1);
  await sound.getByTestId('sound-keyframe-level').fill('-6');
  await sound.getByTestId('sound-keyframe-set').click();
  await expect.poll(async () => (await clip()).audio?.envelope?.points?.length).toBe(1);
  await seekTo(page, 3);
  await sound.getByTestId('sound-keyframe-level').fill('-80');
  await sound.getByTestId('sound-keyframe-set').click();
  await expect
    .poll(async () => (await clip()).audio?.envelope?.points)
    .toEqual([
      { at: 1, gain: expect.closeTo(0.5012, 3) },
      { at: 3, gain: 0 },
    ]);
  await expect(sound.getByTestId('sound-keyframe-row')).toHaveCount(2);
  if (!phone) {
    const block = page.locator('[data-track-name="Video"]').getByTestId('timeline-item').first();
    await expect(block.getByTestId('envelope-line')).toHaveAttribute('data-points', '2');
    await expect(block).toHaveAttribute('data-sound', /eq.*envelope.*panned.*gain/);
  }

  // Match loudness: the clip gain becomes the target minus what was measured
  await sound.getByTestId('sound-match').click();
  await expect.poll(async () => (await clip()).audio?.match?.targetLufs, { timeout: 60_000 }).toBe(-23);
  const matched = (await clip()).audio!;
  expect(matched.gainDb).toBeCloseTo(-23 - matched.match.lufs, 0);
  await expect(sound.getByTestId('sound-match-note')).toContainText('matched to -23 LUFS');

  // Isolate voice through the gateway: the voice plays instead, aligned
  await sound.getByTestId('sound-isolate').click();
  await expect
    .poll(async () => (await clip()).audio?.isolated?.media?.path, { timeout: 60_000 })
    .toMatch(/^media\/isolated\//);
  await expect(sound.getByTestId('sound-isolated-badge')).toHaveText('voice isolated');
  expect(Math.abs((await clip()).audio.isolated.offset + 0.025)).toBeLessThan(0.002);
  if (!phone)
    await expect(
      page.locator('[data-track-name="Video"]').getByTestId('timeline-item').first(),
    ).toHaveAttribute('data-sound', /isolated/);

  // Solo the Music track for listening: it is the tab's, never the cut's
  if (phone) {
    const solo = page
      .getByTestId('mix-panel')
      .locator('[data-track-id="trk_musicbed000001"]')
      .getByTestId('mix-solo');
    await solo.click();
    await expect(solo).toHaveAttribute('aria-pressed', 'true');
    await solo.click();
    await expect(solo).toHaveAttribute('aria-pressed', 'false');
  } else {
    const solo = page
      .locator('[data-testid="track-header"][data-track-id="trk_musicbed000001"]')
      .getByTestId('track-solo');
    await solo.click();
    await expect(solo).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByTestId('mix-panel').locator('[data-track-id="trk_musicbed000001"]').getByTestId('mix-solo'),
    ).toHaveAttribute('aria-pressed', 'true');
    await solo.click();
    await expect(solo).toHaveAttribute('aria-pressed', 'false');
  }
  expect((await timeline()).tracks.some((t) => (t as { muted?: boolean }).muted)).toBe(false);
  // the output meter is on the transport, and moves while the cut plays
  const meter = page.getByTestId('output-meter');
  await expect(meter).toBeVisible();
  await seekTo(page, 0);
  await page.getByTestId('play-toggle').click();
  await expect
    .poll(async () => Number(await meter.getAttribute('data-peak-left')), { timeout: 15_000 })
    .toBeGreaterThan(-60);
  await page.getByTestId('play-toggle').click();

  // The cut with all of it, rendered in this tab by ffmpeg.wasm (EQ biquads, pan, the curve, keyframes, the voice)
  await exportInThisTab(page, { quality: 'draft', engine: 'ffmpeg' });
  const exp = (
    await api.call<{ status: string; loudness: { integratedLufs: number | null } }[]>(
      'GET',
      `/projects/${pid}/exports`,
    )
  )[0]!;
  expect(exp.status).toBe('succeeded');

  // Use the original, then detach the sound and edit it as an audio item (on phones from the list of audio items)
  await selectClip();
  await sound.getByTestId('sound-original').click();
  await expect.poll(async () => (await clip()).audio?.isolated).toBeUndefined();
  await page.getByTestId('detach-audio').click();
  await expect
    .poll(async () => (await timeline()).tracks.find((t) => t.name === 'Sound')?.items[0]?.audio?.eq?.length)
    .toBe(4);
  if (phone) await page.getByTestId('timeline-list-audio').getByTestId('audio-item').first().click();
  else await page.locator('[data-track-name="Sound"]').getByTestId('timeline-item').first().click();
  await expect(sound.getByTestId('sound-channels')).toBeVisible();
  await sound.getByTestId('sound-channels').selectOption('left');
  await expect
    .poll(async () => (await timeline()).tracks.find((t) => t.name === 'Sound')?.items[0]?.audio?.channels)
    .toBe('left');
  await sound.getByTestId('sound-reset').click();
  await expect
    .poll(async () => (await timeline()).tracks.find((t) => t.name === 'Sound')?.items[0]?.audio)
    .toBeUndefined();

  // Match a whole stem from the Mix card
  const mix = page.getByTestId('mix-panel');
  await mix.getByTestId('mix-match-role').selectOption('dialogue');
  await mix.getByTestId('mix-match-target').fill('-20');
  await mix.getByTestId('mix-match-start').click();
  await expect
    .poll(
      async () =>
        (await timeline()).tracks.find((t) => t.name === 'Sound')?.items[0]?.audio?.match?.targetLufs,
      {
        timeout: 60_000,
      },
    )
    .toBe(-20);
});
