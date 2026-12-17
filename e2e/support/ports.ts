/** The studios of the e2e stack (e2e/support/stack.ts), by role. */
export const E2E_PORT = Number(process.env.RIDEO_E2E_PORT ?? 8797);

export const PORTS = {
  /** Built-in WebDAV storage, the mock gateway: most specs. */
  main: E2E_PORT,
  /** Accounts: OIDC sign-in through the mock provider (docs/design/accounts.md). */
  accounts: E2E_PORT + 1,
  /** Projects in the browser and no mm-gateway (docs/design/browser-storage.md, docs/design/settings.md). */
  browser: E2E_PORT + 2,
  /** Served under /studio (docs/design/subpath.md), reached with the prefix kept. */
  subpath: E2E_PORT + 3,
  /**
   * A reverse proxy that serves the subpath studio under /rideo and strips the prefix, like nginx; it rewrites `Host` to
   * the studio's address and adds the browser's to `X-Forwarded-Host`, as Apache httpd does without `ProxyPreserveHost`
   * (docs/design/subpath.md#the-browsers-host-and-port).
   */
  proxy: E2E_PORT + 4,
  /** Studios whose settings a spec changes (docs/design/settings.md): one per viewport, as they run at once. */
  settings: E2E_PORT + 5,
  settingsMobile: E2E_PORT + 7,
  /** The studio library embedded in a page on another origin (docs/design/embedding.md). */
  host: E2E_PORT + 6,
  /** The main studio behind slow media storage: ranged media reads are held (docs/design/engine-performance.md). */
  slowMedia: E2E_PORT + 8,
  /** The fake 3D desk the main studio embeds, on `localhost` (docs/design/director-desk.md#tests). */
  desk: E2E_PORT + 9,
  /** The mock mm-gateway. */
  gateway: E2E_PORT + 10,
  /** Studios whose model a spec overloads until it is paused (docs/design/ai-gateway.md#outages): one per viewport. */
  outage: E2E_PORT + 11,
  outageMobile: E2E_PORT + 12,
  /** The studio whose desk is the fake desk in units mode, `desk.html?units=1` (docs/design/director-desk.md#tests). */
  units: E2E_PORT + 13,
  /**
   * A reverse proxy that serves the subpath studio under /mcp, a path whose first segment is one of the studio's own,
   * and strips the prefix (docs/design/subpath.md#the-base-path); it passes the browser's `Host` on as it came, as the
   * shipped proxy files do.
   */
  ownPathProxy: E2E_PORT + 14,
  /**
   * The studio of the Director's desk stage (docs/design/previz.md#tests): its previz staged on the fake 3D-Editor
   * below, its desk the fake desk page; the other studios have no 3D-Editor server, so their projects skip the stage.
   */
  previz: E2E_PORT + 15,
  /** The fake 3D-Editor's server (MCP and export downloads) the previz studio stages its previz on. */
  deskApi: E2E_PORT + 16,
  /**
   * The studio of sound design (docs/design/sound-design.md#tests): it has the mock's audio-visual model, which reviews
   * sounds; the main studio has none, as the checks of its takes would otherwise call it.
   */
  sounds: E2E_PORT + 17,
} as const;

/** The fake 3D-Editor's token. */
export const DESK_API_TOKEN = 'e2e-desk-token';

export const at = (port: number, path = '') => `http://127.0.0.1:${port}${path}`;

/** The mock gateway's management token: the settings spec registers API keys with it (docs/design/settings.md). */
export const GATEWAY_ADMIN_KEY = 'e2e-gateway-admin';
