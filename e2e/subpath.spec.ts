import { expect, test } from '@playwright/test';
import { at, PORTS } from './support/ports';

/**
 * Serving under a subpath (docs/design/subpath.md): the same build of the app under /studio (the proxy keeps the
 * prefix, RIDEO_BASE_PATH says it), under /rideo (a proxy strips it and sends X-Forwarded-Prefix, like nginx, and
 * rewrites Host to the studio's address, passing the browser's host and port in X-Forwarded-Host only, as Apache httpd
 * does without ProxyPreserveHost) and under /mcp, a path whose first segment is one of the studio's own, which only such
 * a proxy serves (this one passes the browser's Host on as it came, as the shipped proxy files do). `host` is the Host
 * the studio receives in each case.
 */
const CASES = [
  {
    name: 'the prefix kept, set by RIDEO_BASE_PATH',
    base: at(PORTS.subpath, '/studio/'),
    // no proxy: the browser's
    host: `127.0.0.1:${PORTS.subpath}`,
  },
  {
    name: 'the prefix stripped by a reverse proxy that rewrites Host and sends the browser’s in X-Forwarded-Host',
    base: at(PORTS.proxy, '/rideo/'),
    // the studio's own address, in place of the browser's
    host: `127.0.0.1:${PORTS.subpath}`,
  },
  {
    name: 'the prefix /mcp, one of the studio’s own paths, stripped by a reverse proxy that passes the browser’s Host',
    base: at(PORTS.ownPathProxy, '/mcp/'),
    // the browser's, as it came
    host: `127.0.0.1:${PORTS.ownPathProxy}`,
  },
];

// Routing follows the proxy and the studio's own base path, never a client's X-Forwarded-Prefix
// (docs/design/subpath.md#both-proxy-styles).
test('a client’s X-Forwarded-Prefix never re-roots the studio, and a stripped path is not stripped again', async ({
  request,
}) => {
  const reached = async (url: string, headers: Record<string, string> = {}) => {
    const res = await request.get(url, { headers });
    return `${res.status()} ${(res.headers()['content-type'] ?? '').split(';')[0]}`;
  };
  // the studio under /studio with the prefix kept: its API, and none under a prefix the client names
  expect(await reached(at(PORTS.subpath, '/studio/api/health'))).toBe('200 application/json');
  expect(await reached(at(PORTS.subpath, '/x/api/health'), { 'x-forwarded-prefix': '/x' })).toBe(
    '200 text/html',
  );
  expect(
    await reached(at(PORTS.subpath, '/studio/x/api/health'), { 'x-forwarded-prefix': '/studio/x' }),
  ).toBe('200 text/html');
  // through the stripping proxy at /rideo: its API, and /rideo/studio/… arrives as /studio/… and stays there
  expect(await reached(at(PORTS.proxy, '/rideo/api/health'))).toBe('200 application/json');
  expect(await reached(at(PORTS.proxy, '/rideo/studio/api/health'))).toBe('200 text/html');
  // through the stripping proxy at /mcp: its API, and /mcp/mcp/… arrives as /mcp/… and stays there
  expect(await reached(at(PORTS.ownPathProxy, '/mcp/api/health'))).toBe('200 application/json');
  expect(await reached(at(PORTS.ownPathProxy, '/mcp/mcp/api/health'))).toBe('200 text/html');
});

/** The live channel's first message type, or its close code, for a handshake from `origin` to `url`. */
function liveAnswer(url: string, origin: string): Promise<string> {
  return new Promise((resolve) => {
    const ws = new (WebSocket as unknown as new (url: string, init: unknown) => WebSocket)(url, {
      headers: { origin },
    });
    ws.onmessage = (e) => {
      resolve(JSON.parse(String(e.data)).type);
      ws.close();
    };
    ws.onclose = (e) => resolve(String(e.code));
  });
}

// The proxies treat Host on the live channel's upgrade as on their other requests
// (docs/design/subpath.md#the-browsers-host-and-port): through /rideo, which rewrites it to the studio's own address, a
// handshake whose Origin is that address is let in; through /mcp, which passes the browser's Host on, it is refused.
test('the /rideo proxy rewrites Host on the live channel too, the /mcp one passes it on', async () => {
  const studio = `http://127.0.0.1:${PORTS.subpath}`;
  expect(await liveAnswer(`ws://127.0.0.1:${PORTS.proxy}/rideo/api/live`, studio)).toBe('hello');
  expect(await liveAnswer(`ws://127.0.0.1:${PORTS.ownPathProxy}/mcp/api/live`, studio)).toBe('4003');
});

for (const { name, base, host } of CASES) {
  test(`the studio works under a subpath: ${name}`, async ({ page }) => {
    const prefix = new URL(base).pathname;
    const outside: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      // (the bare prefix is where this test starts)
      if (u.origin === new URL(base).origin && !u.pathname.startsWith(prefix) && `${u.pathname}/` !== prefix)
        outside.push(u.pathname);
    });
    // the bare prefix lands in the studio too
    await page.goto(base.replace(/\/$/, ''));
    await expect(page.getByTestId('new-edit')).toBeVisible();
    expect(await page.locator('base').getAttribute('href')).toBe(prefix);
    // the live channel opens to the studio's own page: its origin's host and port reach the studio in Host (/studio,
    // /mcp) or in X-Forwarded-Host only (/rideo) (docs/design/subpath.md#the-browsers-host-and-port)
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'live');
    // ...and the Host the studio receives is the case's: the embedded WebDAV server writes it into its hrefs, so the
    // /rideo proxy is seen to rewrite it and the /mcp one to pass the browser's on
    const dav = await page.request.fetch(new URL('dav/', base).href, {
      method: 'PROPFIND',
      headers: { depth: '0' },
    });
    expect(dav.status()).toBe(207);
    expect(/<(?:\w+:)?href>([^<]*)</.exec(await dav.text())?.[1]).toBe(`http://${host}${prefix}dav/`);

    await page.getByTestId('new-edit').click();
    await page.getByLabel('Title').fill(`Under ${prefix}`);
    await page.getByTestId('create-project-submit').click();
    await expect(page).toHaveURL(new RegExp(`^${base}p/prj_[0-9a-z]+/resources$`));
    // a deep link reloads under the prefix
    await page.reload();
    await expect(page.getByTestId('view-resources')).toBeVisible();
    await page.getByTestId(test.info().project.name === 'mobile' ? 'mnav-overview' : 'nav-overview').click();
    await expect(page.getByTestId('mcp-command')).toContainText(`${prefix}mcp`);

    // the installable app: manifest, icons and the service worker live under the prefix too
    const manifest = await page.request.get(new URL('manifest.webmanifest', base).href);
    expect(manifest.ok()).toBe(true);
    expect((await manifest.json()).start_url).toBe('./');
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    expect(scope).toBe(base);
    // the API, the live channel and every asset went through the prefix
    expect(outside).toEqual([]);
    // an unknown API route is a problem, not the app
    const missing = await page.request.get(new URL('api/nothing-here', base).href);
    expect(missing.status()).toBe(404);
    expect(missing.headers()['content-type']).toContain('application/problem+json');
  });
}
