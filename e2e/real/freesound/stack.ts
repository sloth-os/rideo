// Playwright webServer of the real Freesound suite (docs/testing.md#the-real-freesound-api-e2erealfreesound):
// mm-gateway with a Freesound proxy carrying FREESOUND_API_KEY, then one studio whose sound library is on.

import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildServer, loadConfig } from '@rideo/server';
import { startGatewayContainer } from '../gateway';
import { FREESOUND_PORTS } from '../ports';
import { freesoundGatewayConfig, freesoundSecrets, freesoundStudioEnv, readFreesoundEnv } from './env';

const log = (line: string) => console.log(`rideo freesound: ${line}`);
const env = readFreesoundEnv(process.env);
const dir = await mkdtemp(join(tmpdir(), 'rideo-freesound-'));
const results = resolve(import.meta.dirname, '../../../test-results/freesound');
await mkdir(results, { recursive: true });

const gateway = await startGatewayContainer({
  image: env.MM_GATEWAY_IMAGE,
  config: freesoundGatewayConfig(),
  secrets: freesoundSecrets(env),
  keys: [env.FREESOUND_API_KEY],
  existing: env.MM_GATEWAY_URL
    ? { url: env.MM_GATEWAY_URL, apiKey: env.MM_GATEWAY_API_KEY ?? '' }
    : undefined,
  port: FREESOUND_PORTS.gateway,
  dir,
  logFile: join(results, 'mm-gateway.log'),
  log,
});

const server = await buildServer(
  loadConfig({
    RIDEO_HOST: '127.0.0.1',
    RIDEO_PORT: String(FREESOUND_PORTS.studio),
    RIDEO_PUBLIC_URL: `http://127.0.0.1:${FREESOUND_PORTS.studio}`,
    RIDEO_DATA_DIR: join(dir, 'studio'),
    RIDEO_STORAGE: 'embedded',
    RIDEO_WEB_DIST: resolve(import.meta.dirname, '../../../packages/web/dist'),
    RIDEO_WATERMARK_KEY: 'e2e-freesound-watermark-key',
    RIDEO_WEBDAV_SYNC_INTERVAL_SEC: '0',
    NODE_ENV: 'production',
    ...freesoundStudioEnv(gateway),
  }),
  { logger: { level: 'info', file: join(results, 'studio.log') } },
);
await server.start();
log(`studio on ${server.url()} (data ${dir}, log ${join(results, 'studio.log')})`);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await server.stop().catch(() => undefined);
  await gateway.stop().catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
