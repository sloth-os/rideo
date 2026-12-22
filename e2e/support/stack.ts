// Playwright webServer: the mock mm-gateway plus the Rideo studios of the e2e suite, each in a temporary data dir,
// serving the built web app (packages/web/dist). The main studio starts last: its /api/ready means all are up.

import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startFakeDesk, startMockGateway, startMockIdp } from '@rideo/mock-gateway';
import { buildServer, loadConfig, type RideoServer } from '@rideo/server';
import { startDeskPage } from './desk-page';
import { startHostPage } from './host-page';
import { DESK_API_TOKEN, GATEWAY_ADMIN_KEY, PORTS } from './ports';
import { startPrefixProxy } from './prefix-proxy';
import { startSlowMediaProxy } from './slow-media-proxy';

// Runs that were killed leave their data behind: remove what earlier stacks left more than an hour ago.
for (const name of await readdir(tmpdir())) {
  if (!/^rideo-(e2e|mock-gateway)-/.test(name)) continue;
  const path = join(tmpdir(), name);
  const info = await stat(path).catch(() => null);
  if (info && Date.now() - info.mtimeMs > 3_600_000) await rm(path, { recursive: true, force: true });
}
// Its management API lets the settings spec register API keys (docs/design/settings.md#registration-in-mm-gateway).
const gateway = await startMockGateway({
  latencyMs: 30,
  port: PORTS.gateway,
  managementKey: GATEWAY_ADMIN_KEY,
});
const dirs: string[] = [];
const servers: RideoServer[] = [];
const env = async (port: number, extra: Record<string, string> = {}) => {
  const dir = await mkdtemp(join(tmpdir(), 'rideo-e2e-'));
  dirs.push(dir);
  return {
    RIDEO_HOST: '127.0.0.1',
    RIDEO_PORT: String(port),
    RIDEO_PUBLIC_URL: `http://127.0.0.1:${port}`,
    RIDEO_DATA_DIR: dir,
    // The built-in WebDAV server: specs set projects up over the API without a browser workspace.
    RIDEO_STORAGE: 'embedded',
    RIDEO_WEB_DIST: resolve(import.meta.dirname, '../../packages/web/dist'),
    MM_GATEWAY_URL: gateway.url,
    RIDEO_GATEWAY_POLL_MS: '50',
    RIDEO_WATERMARK_KEY: 'e2e-watermark-key',
    // Dialogue voices through the mock gateway's speech models (docs/design/dialogue.md), sound effects through its
    // ElevenLabs proxy (docs/design/post-audio.md).
    RIDEO_TTS_MODEL: 'auto',
    RIDEO_SFX_PROVIDER: 'elevenlabs',
    // Speech-to-text through the mock's proxy: transcripts with word timings (docs/design/editor.md#transcript-editing)
    RIDEO_STT_PROXY_DOMAIN: 'openai',
    RIDEO_WEBDAV_SYNC_INTERVAL_SEC: '0',
    RIDEO_LOG_LEVEL: 'warn',
    NODE_ENV: 'production',
    ...extra,
  };
};
const start = async (name: string, config: Record<string, string>) => {
  const server = await buildServer(loadConfig(config));
  await server.start();
  servers.push(server);
  console.log(`rideo e2e ${name} on ${server.url()} (data ${config.RIDEO_DATA_DIR})`);
  return server;
};

// A studio with accounts (docs/design/accounts.md), signing in through a mock provider.
const idp = await startMockIdp({
  users: [
    { sub: 'u-mira', email: 'mira@studio.test', name: 'Mira Keeper' },
    { sub: 'u-ben', email: 'ben@studio.test', name: 'Ben Editor' },
    { sub: 'u-cleo', email: 'cleo@studio.test', name: 'Cleo Reviewer' },
  ],
});
await start(
  `accounts studio (identity provider ${idp.url})`,
  await env(PORTS.accounts, {
    RIDEO_OIDC_ISSUER: idp.url,
    RIDEO_OIDC_CLIENT_ID: idp.clientId,
    RIDEO_OIDC_CLIENT_SECRET: idp.clientSecret,
    RIDEO_OIDC_NAME: 'Studio SSO',
    RIDEO_ADMINS: 'mira@studio.test',
  }),
);
// Projects in the browser, no gateway: the editor alone (docs/design/browser-storage.md).
await start(
  'browser-storage studio',
  await env(PORTS.browser, {
    RIDEO_STORAGE: 'browser',
    MM_GATEWAY_URL: '',
    RIDEO_TTS_MODEL: '',
    RIDEO_SFX_PROVIDER: '',
    RIDEO_STT_PROXY_DOMAIN: '',
    // the library's host page (another origin) uses this studio (docs/design/embedding.md)
    RIDEO_CORS_ORIGINS: `http://127.0.0.1:${PORTS.host}`,
  }),
);
// Under a subpath (docs/design/subpath.md): /studio directly, /rideo through a prefix-stripping proxy that rewrites Host
// to the studio's address and passes the browser's host and port in X-Forwarded-Host only, as Apache httpd does
// without ProxyPreserveHost, in front of the studio or of the nginx location
// (docs/design/subpath.md#the-browsers-host-and-port).
await start(
  'subpath studio',
  await env(PORTS.subpath, {
    RIDEO_BASE_PATH: '/studio',
    RIDEO_PUBLIC_URL: `http://127.0.0.1:${PORTS.subpath}/studio`,
  }),
);
const proxy: Server = await startPrefixProxy({
  port: PORTS.proxy,
  prefix: '/rideo',
  upstream: PORTS.subpath,
  rewriteHost: true,
});
console.log(`rideo e2e proxy: http://127.0.0.1:${PORTS.proxy}/rideo/ → :${PORTS.subpath}`);
// A stripping proxy under one of the studio's own paths (docs/design/subpath.md#the-base-path): only its header serves
// the studio there, since RIDEO_BASE_PATH cannot start with one. It passes the browser's Host on as it came, as the
// shipped nginx, Apache httpd and Caddy files do.
const ownPathProxy: Server = await startPrefixProxy({
  port: PORTS.ownPathProxy,
  prefix: '/mcp',
  upstream: PORTS.subpath,
});
console.log(`rideo e2e proxy: http://127.0.0.1:${PORTS.ownPathProxy}/mcp/ → :${PORTS.subpath}`);
// Settings changed in the UI (docs/design/settings.md): start without a gateway, left to the spec to connect.
for (const [name, port] of [
  ['settings studio', PORTS.settings],
  ['settings studio (mobile)', PORTS.settingsMobile],
] as const)
  await start(
    name,
    await env(port, {
      MM_GATEWAY_URL: '',
      RIDEO_TTS_MODEL: '',
      RIDEO_SFX_PROVIDER: '',
      RIDEO_STT_PROXY_DOMAIN: '',
    }),
  );
// A model that keeps failing is paused (docs/design/ai-gateway.md#outages): studios of their own, so a pause does not
// slow the other specs, with short pauses.
for (const [name, port] of [
  ['outage studio', PORTS.outage],
  ['outage studio (mobile)', PORTS.outageMobile],
] as const)
  await start(name, await env(port, { RIDEO_LLM_PAUSE_SEC: '5' }));
const host: Server = await startHostPage({ port: PORTS.host });
console.log(`rideo e2e library host page on http://127.0.0.1:${PORTS.host}/`);
const slowMedia: Server = await startSlowMediaProxy({
  port: PORTS.slowMedia,
  upstream: PORTS.main,
  delayMs: 20_000,
});
console.log(
  `rideo e2e slow media: http://127.0.0.1:${PORTS.slowMedia}/ → :${PORTS.main} (ranged media held 20 s)`,
);
// The fake 3D desk on its own origin: localhost against the studio's 127.0.0.1 (docs/design/director-desk.md#tests).
const deskPage: Server = await startDeskPage({
  port: PORTS.desk,
  frameAncestors: [PORTS.main, PORTS.units, PORTS.previz].flatMap((port) => [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
  ]),
});
console.log(`rideo e2e fake desk on http://localhost:${PORTS.desk}/desk.html`);
// Library units (docs/design/director-desk.md#library-units): a studio of its own whose desk is the fake desk in
// units mode, so the main studio keeps the desk of before.
await start(
  'units studio',
  await env(PORTS.units, { RIDEO_DESK_URL: `http://localhost:${PORTS.desk}/desk.html?units=1` }),
);
// The Director's desk stage (docs/design/previz.md#tests): a studio whose previz is staged on the fake 3D-Editor
const deskApi = await startFakeDesk({ port: PORTS.deskApi, token: DESK_API_TOKEN });
console.log(`rideo e2e fake 3D-Editor server on ${deskApi.url}`);
await start(
  'previz studio',
  await env(PORTS.previz, {
    RIDEO_DESK_URL: `http://localhost:${PORTS.desk}/desk.html`,
    RIDEO_DESK_API_URL: deskApi.url,
    RIDEO_DESK_API_TOKEN: DESK_API_TOKEN,
  }),
);
// Sound design (docs/design/sound-design.md#tests): a studio with the mock's audio-visual model to review sounds,
// and Freesound through the mock's emulation (docs/design/freesound.md#tests)
await start(
  'sounds studio',
  await env(PORTS.sounds, { RIDEO_OMNI_MODEL: 'mock-omni', RIDEO_SOUND_LIBRARY_PROVIDER: 'freesound' }),
);
// The main studio last.
await start(
  `main studio (gateway ${gateway.url})`,
  await env(PORTS.main, {
    // Cost estimates on the Insights view (docs/design/observability.md#usage-ledger).
    RIDEO_PRICES: JSON.stringify({ 'mock-video-v1': { videoSecond: 0.1 }, 'mock-image-v1': { image: 0.02 } }),
    // The director's desk in the Director's desk section (docs/design/director-desk.md#the-setting).
    RIDEO_DESK_URL: `http://localhost:${PORTS.desk}/desk.html`,
  }),
);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  for (const s of [...servers].reverse()) await s.stop().catch(() => undefined);
  await new Promise((r) => proxy.close(() => r(null)));
  await new Promise((r) => ownPathProxy.close(() => r(null)));
  await new Promise((r) => host.close(() => r(null)));
  await new Promise((r) => deskPage.close(() => r(null)));
  await deskApi.close().catch(() => undefined);
  slowMedia.closeAllConnections();
  await new Promise((r) => slowMedia.close(() => r(null)));
  await idp.close().catch(() => undefined);
  await gateway.close().catch(() => undefined);
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
