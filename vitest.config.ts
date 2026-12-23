import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'shared',
          root: './packages/shared',
          include: ['test/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'server-unit',
          root: './packages/server',
          include: ['test/unit/**/*.test.ts'],
          environment: 'node',
          // CI's unit job has no ffmpeg: what needs one is an integration test, here too (docs/testing.md#unit)
          env: { RIDEO_FFMPEG_PATH: 'no-ffmpeg-in-unit-tests' },
        },
      },
      {
        test: {
          name: 'server-integration',
          root: './packages/server',
          include: ['test/integration/**/*.test.ts'],
          environment: 'node',
          testTimeout: 180_000,
          hookTimeout: 120_000,
          fileParallelism: false,
        },
      },
      {
        test: {
          name: 'mock-gateway',
          root: './packages/mock-gateway',
          include: ['test/**/*.test.ts'],
          environment: 'node',
          testTimeout: 60_000,
        },
      },
      './packages/web/vitest.config.ts',
      {
        test: {
          // The real-model suite's configuration (docs/testing.md#real-models-e2ereal); its specs run in Playwright.
          name: 'e2e-harness',
          root: './e2e',
          include: ['real/**/*.test.ts'],
          environment: 'node',
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**'],
      reporter: ['text-summary', 'lcov'],
    },
  },
});
