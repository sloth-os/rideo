import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildServer, type RideoServer } from '../../src/http/app';

/**
 * The line a studio logs once it serves (docs/design/observability.md#logs): the address to open in a browser, which
 * the studio's links, cookie and desk rule are made for, apart from the address it listens on.
 */
let server: RideoServer | undefined;
let dataDir: string | undefined;
afterAll(async () => {
  await server?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe('the ready log', () => {
  it('names the public address as url and the address it listens on as listen', async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'rideo-ready-'));
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        for (const line of String(chunk).split('\n')) if (line.trim()) lines.push(JSON.parse(line));
        done();
      },
    });
    const config = loadConfig({
      RIDEO_PORT: '0',
      RIDEO_HOST: '127.0.0.1',
      RIDEO_DATA_DIR: dataDir,
      RIDEO_STORAGE: 'embedded',
      RIDEO_PUBLIC_URL: 'https://studio.example.com/rideo',
      NODE_ENV: 'test',
      RIDEO_WATERMARK_KEY: 'integration-test-key',
      RIDEO_WEBDAV_SYNC_INTERVAL_SEC: '0',
      RIDEO_WEB_DIST: join(dataDir, 'no-web'),
    });
    server = await buildServer(config, { logger: { level: 'info', stream } });
    const listen = await server.start();

    expect(listen).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const ready = lines.filter((line) => line.msg === 'Rideo is ready');
    expect(ready).toHaveLength(1);
    expect(ready[0]).toMatchObject({
      url: 'https://studio.example.com/rideo',
      listen,
      basePath: '/rideo',
      storage: 'embedded',
      gateway: 'not configured',
    });
  });
});

describe('the path of RIDEO_PUBLIC_URL', () => {
  it('logs a warning at start that says why the path is not used as the base path, and what serves it there', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rideo-public-path-'));
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        for (const line of String(chunk).split('\n')) if (line.trim()) lines.push(JSON.parse(line));
        done();
      },
    });
    const config = loadConfig({
      RIDEO_PORT: '0',
      RIDEO_HOST: '127.0.0.1',
      RIDEO_DATA_DIR: dir,
      RIDEO_STORAGE: 'embedded',
      RIDEO_PUBLIC_URL: 'https://studio.example.com/api',
      NODE_ENV: 'test',
      RIDEO_WATERMARK_KEY: 'integration-test-key',
      RIDEO_WEBDAV_SYNC_INTERVAL_SEC: '0',
      RIDEO_WEB_DIST: join(dir, 'no-web'),
    });
    const studio = await buildServer(config, { logger: { level: 'info', stream } });
    try {
      // not refused: the studio starts and serves at the root
      await studio.start();
      const warning = lines.filter((line) => String(line.msg).startsWith('the path of RIDEO_PUBLIC_URL'));
      expect(warning).toHaveLength(1);
      expect(warning[0]).toMatchObject({ level: 40, path: '/api' });
      expect(String(warning[0]!.reason)).toMatch(
        /^its first segment is one of the studio's own paths \(\/api, /,
      );
      expect(String(warning[0]!.msg)).toContain('is not used as the base path: its first segment is one of');
      // only a stripping proxy that sends the header serves it under /api: RIDEO_BASE_PATH cannot be /api
      expect(String(warning[0]!.msg)).toContain(
        '; the studio serves at the root, and under /api only behind a stripping proxy that sends ' +
          "X-Forwarded-Prefix: /api, since RIDEO_BASE_PATH cannot start with one of the studio's own paths " +
          '(docs/design/subpath.md#the-base-path)',
      );
      expect(String(warning[0]!.msg)).not.toContain('set RIDEO_BASE_PATH');
      expect(lines.find((line) => line.msg === 'Rideo is ready')).toMatchObject({
        url: 'https://studio.example.com/api',
        basePath: '/',
      });
    } finally {
      await studio.stop();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('settings that are no longer read (docs/design/settings.md#the-settings-table)', () => {
  it('are named once at start with what took their place, never with their values', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rideo-retired-'));
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        for (const line of String(chunk).split('\n')) if (line.trim()) lines.push(JSON.parse(line));
        done();
      },
    });
    const values = {
      RIDEO_TTS_PROVIDER: 'elevenlabs',
      RIDEO_TTS_API_KEY: 'sk-retired',
      RIDEO_BRAND_NAME: 'Nine',
    };
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values }));
    const config = loadConfig({
      RIDEO_PORT: '0',
      RIDEO_HOST: '127.0.0.1',
      RIDEO_DATA_DIR: dir,
      RIDEO_STORAGE: 'embedded',
      RIDEO_TTS_PROVIDER: 'openai',
      RIDEO_VOICE_JUDGE_MODEL: 'gpt-4o-audio-preview',
      NODE_ENV: 'test',
      RIDEO_WATERMARK_KEY: 'integration-test-key',
      RIDEO_WEBDAV_SYNC_INTERVAL_SEC: '0',
      RIDEO_WEB_DIST: join(dir, 'no-web'),
    });
    const studio = await buildServer(config, { logger: { level: 'info', stream } });
    try {
      await studio.start();
      const said = lines.filter((line) => line.msg === 'setting no longer read');
      expect(said.map((l) => [l.level, l.setting, l.sources])).toEqual([
        [40, 'RIDEO_TTS_PROVIDER', ['env', 'settings']],
        [40, 'RIDEO_TTS_API_KEY', ['settings']],
        [40, 'RIDEO_VOICE_JUDGE_MODEL', ['env']],
      ]);
      expect(said[0]!.now).toMatch(/^RIDEO_TTS_MODEL: /);
      expect(said[2]!.now).toMatch(/^RIDEO_OMNI_MODEL: /);
      expect(JSON.stringify(lines)).not.toContain('sk-retired');
    } finally {
      await studio.stop();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
