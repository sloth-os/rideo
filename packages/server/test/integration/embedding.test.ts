import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sameSiteOrAllowed } from '../../src/http/app';
import { type Stack, startStack } from '../helpers/stack';

/** A studio used by pages on other origins through the library (docs/design/embedding.md). */
let stack: Stack;
const HOST = 'https://host.example';
beforeAll(async () => {
  stack = await startStack({ env: { RIDEO_CORS_ORIGINS: `${HOST}, http://localhost:3000` } });
});
afterAll(async () => {
  await stack?.stop();
});

/** The first message (or the close) of a live connection opened from an origin. */
function live(origin: string): Promise<{ type: string } | { closed: number }> {
  return new Promise((resolve) => {
    const ws = new (WebSocket as unknown as new (url: string, init: unknown) => WebSocket)(
      `${stack.url.replace(/^http/, 'ws')}/api/live`,
      { headers: { origin } },
    );
    ws.onmessage = (e) => {
      resolve(JSON.parse(String(e.data)));
      ws.close();
    };
    ws.onclose = (e) => resolve({ closed: e.code });
  });
}

describe('embedding origins (docs/design/embedding.md#talking-to-a-server-on-another-origin)', () => {
  it('answers preflights and calls of allowed origins, and nothing for others', async () => {
    const pre = await fetch(`${stack.url}/api/projects`, {
      method: 'OPTIONS',
      headers: {
        origin: HOST,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization, content-type, x-rideo-workspace',
      },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe(HOST);
    expect(pre.headers.get('access-control-allow-headers')).toContain('x-rideo-workspace');
    expect(pre.headers.get('access-control-allow-methods')).toContain('PATCH');
    // a desk state's write names the state it replaces (docs/design/director-desk.md#when-rideo-stores-it)
    const desk = (pre.headers.get('access-control-allow-headers') ?? '').split(/,\s*/);
    expect(desk).toEqual(
      expect.arrayContaining([
        'x-desk-state-format',
        'x-desk-state-version',
        'x-desk-state-replace',
        // what the state uses of the library (docs/design/director-desk.md#what-a-stored-state-uses)
        'x-desk-state-units',
        'if-match',
        'if-none-match',
      ]),
    );
    expect(pre.headers.get('access-control-allow-methods')).toContain('PUT');

    const config = await fetch(`${stack.url}/api/config`, { headers: { origin: HOST } });
    expect(config.status).toBe(200);
    expect(config.headers.get('access-control-allow-origin')).toBe(HOST);
    expect(config.headers.get('access-control-expose-headers')).toContain('content-range');
    expect(config.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(config.headers.get('vary')).toContain('Origin');

    const other = await fetch(`${stack.url}/api/config`, { headers: { origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('opens the live channel for the studio itself and allowed origins only', async () => {
    expect(await live(HOST)).toMatchObject({ type: 'hello' });
    expect(await live(stack.url)).toMatchObject({ type: 'hello' });
    expect(await live('https://evil.example')).toEqual({ closed: 4003 });
  });

  it('tells the studio’s own origin from others behind proxies', () => {
    const req = (origin: string | undefined, host: string, forwarded?: string) => ({
      headers: { origin, host, ...(forwarded ? { 'x-forwarded-host': forwarded } : {}) },
    });
    expect(sameSiteOrAllowed(req(undefined, 'a.example'), [])).toBe(true);
    expect(sameSiteOrAllowed(req('https://a.example', 'a.example'), [])).toBe(true);
    expect(sameSiteOrAllowed(req('https://studio.example', '127.0.0.1:8787', 'studio.example'), [])).toBe(
      true,
    );
    // the studio on 8443 (docs/design/subpath.md#the-browsers-host-and-port)
    const page = 'https://studio.example:8443';
    // the browser's Host as it came, port included, as the shipped nginx, Apache httpd and Caddy files pass it: the
    // studio's own page is accepted, the pages of the same host on the default ports are not
    expect(sameSiteOrAllowed(req(page, 'studio.example:8443'), [])).toBe(true);
    expect(sameSiteOrAllowed(req('https://studio.example', 'studio.example:8443'), [])).toBe(false);
    expect(sameSiteOrAllowed(req('http://studio.example', 'studio.example:8443'), [])).toBe(false);
    // a proxy that rewrites Host to its upstream's address and adds the browser's host and port to X-Forwarded-Host
    // (Apache httpd without ProxyPreserveHost, in front of the studio or of the nginx location), after any value the
    // client sent: the studio's own page is accepted, a page of the same host on a default port is not
    expect(sameSiteOrAllowed(req(page, '127.0.0.1:8080', 'studio.example:8443'), [])).toBe(true);
    expect(sameSiteOrAllowed(req(page, '127.0.0.1:8080', 'evil.example, studio.example:8443'), [])).toBe(
      true,
    );
    expect(
      sameSiteOrAllowed(req('https://studio.example', '127.0.0.1:8080', 'studio.example:8443'), []),
    ).toBe(false);
    // a proxy that sends Host without the port and the browser's host and port in X-Forwarded-Host (nginx with
    // `Host $host` and `X-Forwarded-Host $http_host`): the studio's own page is accepted; the port-less Host alone
    // refuses it, and another host behind the same X-Forwarded-Host is refused
    expect(sameSiteOrAllowed(req(page, 'studio.example', 'studio.example:8443'), [])).toBe(true);
    expect(sameSiteOrAllowed(req(page, 'studio.example'), [])).toBe(false);
    expect(
      sameSiteOrAllowed(req('https://b.example:8443', 'studio.example', 'studio.example:8443'), []),
    ).toBe(false);
    // a match with either header is enough: the browser's Host as it came, beside an X-Forwarded-Host that names
    // another host (a client's, or a proxy's in front, which nginx passes on)
    expect(sameSiteOrAllowed(req(page, 'studio.example:8443', 'other.example'), [])).toBe(true);
    // every value of the list is read: two proxies that rewrite Host in a row, the first adding the browser's host and
    // port, the second the address the first one reached it at
    expect(sameSiteOrAllowed(req(page, '127.0.0.1:8080', 'studio.example:8443, 10.0.0.2:8080'), [])).toBe(
      true,
    );
    // letter case is ignored: a Host as a client may send it, which nginx passes on as it came
    expect(sameSiteOrAllowed(req(page, 'STUDIO.Example:8443'), [])).toBe(true);
    expect(sameSiteOrAllowed(req('https://b.example', 'a.example'), [])).toBe(false);
    expect(sameSiteOrAllowed(req('https://b.example', 'a.example'), ['https://b.example'])).toBe(true);
    expect(sameSiteOrAllowed(req('https://b.example', 'a.example'), ['*'])).toBe(true);
    expect(sameSiteOrAllowed(req('not a url', 'a.example'), [])).toBe(false);
  });
});
