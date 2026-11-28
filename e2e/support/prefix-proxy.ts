import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  request,
  type Server,
} from 'node:http';
import { connect } from 'node:net';

/**
 * A reverse proxy like `location /rideo/ { proxy_pass http://upstream/; }` in nginx (docs/design/subpath.md#proxy-configurations):
 * it serves the upstream under a prefix, strips the prefix, says it with X-Forwarded-Prefix, redirects the bare prefix
 * to its slash, and forwards WebSocket upgrades. It passes the browser's `Host` on as it came, and a client's
 * `X-Forwarded-Host` too, as deploy/nginx/rideo.conf does (docs/design/subpath.md#the-browsers-host-and-port).
 *
 * `rewriteHost`: send the upstream's address as `Host` and add the browser's `Host` to `X-Forwarded-Host`, after any
 * value the client sent, as Apache httpd does without `ProxyPreserveHost`, whether it is in front of the studio or of
 * the nginx location.
 */
export function startPrefixProxy(opts: {
  port: number;
  prefix: string;
  upstream: number;
  rewriteHost?: boolean;
}): Promise<Server> {
  const { prefix, upstream } = opts;
  const strip = (url: string) => url.slice(prefix.length) || '/';
  /** The headers the upstream gets: the client's, with the proxy's own. */
  const forwarded = (req: IncomingMessage): IncomingHttpHeaders => {
    const headers: IncomingHttpHeaders = { ...req.headers, 'x-forwarded-prefix': prefix };
    if (opts.rewriteHost) {
      headers.host = `127.0.0.1:${upstream}`;
      const browser = req.headers.host;
      const client = req.headers['x-forwarded-host'];
      if (browser) headers['x-forwarded-host'] = [client ?? []].flat().concat(browser).join(', ');
    }
    return headers;
  };
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url === prefix) {
      res.writeHead(308, { location: `${prefix}/` }).end();
      return;
    }
    if (!url.startsWith(`${prefix}/`)) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not under the prefix');
      return;
    }
    const up = request(
      {
        host: '127.0.0.1',
        port: upstream,
        method: req.method,
        path: strip(url),
        headers: { ...forwarded(req), 'x-forwarded-proto': 'http' },
      },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(up);
  });
  server.on('upgrade', (req, socket, head) => {
    const url = req.url ?? '/';
    if (!url.startsWith(`${prefix}/`)) return socket.destroy();
    const target = connect(upstream, '127.0.0.1', () => {
      const headers = forwarded(req);
      const lines = [`${req.method} ${strip(url)} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers))
        for (const value of Array.isArray(v) ? v : [v]) if (value !== undefined) lines.push(`${k}: ${value}`);
      target.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) target.write(head);
      target.pipe(socket);
      socket.pipe(target);
    });
    const close = () => {
      target.destroy();
      socket.destroy();
    };
    target.on('error', close);
    socket.on('error', close);
  });
  return new Promise((resolve) => server.listen(opts.port, '127.0.0.1', () => resolve(server)));
}
