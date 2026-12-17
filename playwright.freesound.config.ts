import { defineConfig } from '@playwright/test';
import { FREESOUND_PORTS } from './e2e/real/ports';

const baseURL = `http://127.0.0.1:${FREESOUND_PORTS.studio}`;

/**
 * The real Freesound suite (docs/testing.md#the-real-freesound-api-e2erealfreesound): a real mm-gateway with the
 * FREESOUND_API_KEY in its Freesound proxy, and a studio whose sound library is on.
 */
export default defineConfig({
  testDir: 'e2e/real/freesound',
  testMatch: /\.spec\.ts$/,
  outputDir: 'test-results/freesound',
  timeout: 10 * 60_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  // A failure is reported, not asked of Freesound twice
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report-freesound' }], ['list']]
    : [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: 'npx tsx e2e/real/freesound/stack.ts',
    url: `${baseURL}/api/ready`,
    reuseExistingServer: !process.env.CI,
    // Pulling the gateway image comes first.
    timeout: 300_000,
    stdout: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 30_000 },
  },
});
