# Deployment and configuration

Rideo needs almost nothing to start: with no configuration at all it serves the studio on port 8787, keeps
projects in each person's browser ([browser storage](design/browser-storage.md)) and works as an editor without AI.
Everything else (WebDAV, mm-gateway, models, voices, accounts, brand, provenance, limits, the theme) is set by an
administrator in **Settings** ([settings](design/settings.md)) and applied at once. The environment remains for what
the process needs before it can serve a page, and it can pin any setting (the UI then shows it locked).

## Docker Compose

```bash
cp .env.example .env                                 # needed (may stay as it is): only what must be fixed before start
cp deploy/mm-gateway.example.yaml mm-gateway.yaml    # gateway backends, proxies and keys
docker compose up -d        # rideo on :8787 (UI, API, /mcp, /dav) + mm-gateway + the 3D-Editor's desk
```

`docker-compose.yml` reads `.env` for its services, so the file must exist (copied from `.env.example`, it changes
nothing); the one-command start without any file is the demo, `docker compose -f docker-compose.demo.yml up`.

Then open the studio at http://localhost:8787, go to Settings (the gear in the header) and choose where projects are
stored and which models to use. `docker-compose.yml` sets `MM_GATEWAY_URL` to the compose service, so the gateway
shows as set by the environment, and `RIDEO_DESK_URL` to the 3D-Editor it runs, so the Storyboard view's
**Director's desk** works with nothing to set up ([the director's desk](#the-directors-desk)).

`docker-compose.yml` runs `ghcr.io/sloth-os/rideo` next to `ghcr.io/sloth-os/mm-gateway` (config mounted at
`/etc/mm-gateway/config.yaml`) and `ghcr.io/sloth-os/3d-editor` (the `3d-editor` service). For a fully offline demo,
`docker compose -f docker-compose.demo.yml up` swaps mm-gateway for the mock gateway, which ships in rideo's image
(`node packages/mock-gateway/dist/main.js`), and runs the 3D-Editor too. The rideo and mock gateway services build
from the `Dockerfile` when the image is not available locally or on GHCR; the 3D-Editor's image comes from GHCR.

The image runs as the `node` user under `tini`, keeps its data on the `/data` volume, logs JSON (pino) and
reports health through `/api/health`. CI publishes `ghcr.io/sloth-os/rideo:latest` and `:<sha>` from
`main`.

The image contains ffmpeg (used by the server only for generated takes and the watermark) and the built web
app, including the ffmpeg.wasm core (31 MB, served from `/assets/` with immutable caching; no cross-origin
isolation headers are needed for the single-threaded core). Projects live where `RIDEO_STORAGE` says: on the
WebDAV store, in the built-in one, or in people's browsers. `RIDEO_DATA_DIR` (`/data`) holds the settings file
(`settings.json`, secrets included: keep the volume private), the embedded WebDAV root (studio-wide data such as
accounts and brand kits when projects live in browsers), the media cache, the editor-job staging area and, without a
configured certificate, the development C2PA signer.

### The director's desk

Both compose files run one 3D-Editor beside the studio for two uses: browsers load its desk page inside the studio's
**Director's desk** section ([director's desk](design/director-desk.md)), and rideo's server calls its MCP endpoint to
stage every scene's previz and render its clay clips ([the Director's desk stage](design/previz.md)). Each image is
updated on its own.

| | Studio | 3D-Editor (`3d-editor`) |
|---|---|---|
| Opened at | http://localhost:8787 | http://127.0.0.1:8788/desk.html, inside the studio's Director's desk section |
| Published on | port 8787 | port 8788 of 127.0.0.1 only |
| Set by the compose file | `RIDEO_DESK_URL=http://127.0.0.1:8788/desk.html`, `RIDEO_DESK_API_URL=http://3d-editor:8080`, `RIDEO_DESK_API_TOKEN=${DESK_AUTH_TOKEN}` | `DESK_EMBED_ORIGINS=http://localhost:8787`, `MCP_ENABLED=true`, `AUTH_TOKEN=${DESK_AUTH_TOKEN}` |
| Networks | the default one and `desk` | `desk` |

- **Two host names.** The desk is on `127.0.0.1` and the studio on `localhost`. Browsers keep cookies per host name,
  not per port, so the studio's session cookie and storage never reach the desk, and both addresses are secure
  contexts, which the desk's video export needs ([topology and headers](design/director-desk.md#topology-and-headers)).
  Open the studio on `localhost`: opened on http://127.0.0.1:8787 it shares the desk's host name, and the desk, which
  only the origins of `DESK_EMBED_ORIGINS` may frame, does not load in it.
- **On a server**, give each its own HTTPS host name behind your proxy (for example `studio.example.com`, and
  `desk.example.com` proxied to `127.0.0.1:8788`) and set both in `.env`: `RIDEO_DESK_URL=https://desk.example.com/desk.html`
  and `DESK_EMBED_ORIGINS=https://studio.example.com`. `DESK_EMBED_ORIGINS` is comma-separated: list every origin the
  studio is opened on, and the pages that embed the studio ([embedding](design/embedding.md)).
- **The desk page wins over Settings.** The compose files set `RIDEO_DESK_URL`, which takes the place of a desk page
  saved in Settings and locks that field ([settings](design/settings.md)). An empty `RIDEO_DESK_URL=` in `.env` hands
  the setting back to Settings: the studio then has the desk page saved there, or no desk when none is.
- **Other machines.** `127.0.0.1:8788` is the browser's own machine, so the default serves a browser on the Docker
  host. A browser elsewhere (the studio opened by the host's LAN address, or through an SSH tunnel of port 8787 only)
  needs a desk page it can reach: publish the 3D-Editor for it and set `RIDEO_DESK_URL` and `DESK_EMBED_ORIGINS` as
  on a server.
- **The studio's server calls the 3D-Editor.** `RIDEO_DESK_API_URL` is the 3D-Editor's server as the studio's
  container reaches it (`http://3d-editor:8080` on the `desk` network the two share; the 3D-Editor answers without its
  `BASE_PATH` too), and `RIDEO_DESK_API_TOKEN` its `AUTH_TOKEN`: set `DESK_AUTH_TOKEN` in `.env` on any server, so the
  3D-Editor's MCP endpoint, API, live sync and WebDAV answer only with that token, while the desk page and its files
  stay public. Each scene's previz is a 3D-Editor project named `rideo-<project>-<clip>` on the `3d-editor-data`
  volume. `RIDEO_DESK_API_URL=` (empty) turns the previz off: new projects skip the Director's desk stage. The
  3D-Editor reaches neither mm-gateway nor anything else: rideo's server calls it, never the reverse.
- **Versions.** The image is `ghcr.io/sloth-os/3d-editor:latest`; `DESK_IMAGE` in `.env` pins another one (a tag of
  the 3D-Editor's CI such as `:sha-cd51694`, the first seven characters of a commit on its `main`, or an image you
  built). Compose keeps an image it already has: `docker compose pull 3d-editor && docker compose up -d 3d-editor`
  takes the latest. The studio and the desk share only the versioned [protocol](design/director-desk.md#the-protocol).
- **The demo reads `.env` too.** Compose fills the `${…}` values of `docker-compose.demo.yml` from `.env` as well, so
  values set there for a server (`DESK_EMBED_ORIGINS=https://studio.example.com`) apply to the demo; start the demo
  from a checkout without them.
- **Without the desk**, set `RIDEO_DESK_URL=` and `RIDEO_DESK_API_URL=` (empty) in `.env` with no desk page in
  Settings, and start only the
  studio and its gateway: `docker compose up -d rideo mm-gateway` (`docker compose -f docker-compose.demo.yml up
  rideo mock-gateway` for the demo). `docker compose stop 3d-editor` stops a 3D-Editor an earlier `up` started.
- **The 3D Editor itself** is at http://127.0.0.1:8788/ as well. It keeps its projects on the `3d-editor-data`
  volume, the previz projects too; the desk page needs none of them (rideo keeps each clip's
  [desk state](design/director-desk.md#the-desk-state), the one of the staging that rendered its previz).

## Behind a reverse proxy, under a subpath

Rideo can be served under a path of another site (`https://example.com/rideo/`) behind Caddy, nginx or Apache
httpd, with the prefix stripped by the proxy or kept:

- **A proxy that strips the prefix must send `X-Forwarded-Prefix`**, replacing what the client sent, and deliver it
  whatever the client sends, including the headers a client names in `Connection` (a request that arrives without it
  has the configured base path removed again). Tested with the shipped configurations: nginx 1.24 and Caddy v2.11.9 do;
  Apache httpd 2.4.58 drops the headers a client names in `Connection` and does only with the configuration's
  `RequestHeader unset Connection "expr=…"` line ([a stripping proxy delivers its
  header](design/subpath.md#a-stripping-proxy-delivers-its-header)).
- **A proxy that keeps the prefix must not send `X-Forwarded-Prefix`, must drop a client's, and needs
  `RIDEO_BASE_PATH=/rideo`** (or a `RIDEO_PUBLIC_URL` with the path). It drops the header with
  `proxy_set_header X-Forwarded-Prefix "";` (nginx, in the `location` beside its other `proxy_set_header` lines),
  `header_up -X-Forwarded-Prefix` (Caddy) or `RequestHeader unset X-Forwarded-Prefix` (Apache httpd).
- **Either style, and a proxy at the root too, must pass the browser's host and port** in `Host` or in
  `X-Forwarded-Host`: the studio opens the live channel only to pages whose origin is one of `RIDEO_CORS_ORIGINS` or
  has a host and port that one of these two headers names (a default port left out, the scheme not compared), and
  closes it for others with `4003`, leaving the page offline. The shipped configurations pass the browser's `Host` as
  it came. nginx's `proxy_set_header Host $host;` drops the port: on a port other than 80 and 443 the studio's own page
  is then refused, and the pages of the same host on 80 and 443 are let in. `deploy/nginx/rideo.conf` sends
  `$http_host` through a `map` that sends the `server_name` for a request without a `Host`. A proxy in front of nginx
  must keep the browser's `Host` or send it in `X-Forwarded-Host`. One that sends its upstream's address as `Host`
  (Apache httpd with its default `ProxyPreserveHost Off`), in front of nginx or of the studio, has the studio take that
  address for its own as well, so the pages of that origin are let in too (`http://127.0.0.1:8080` when it reaches
  nginx there); one that keeps the browser's `Host` lets in no such page ([the browser's host and
  port](design/subpath.md#the-browsers-host-and-port)).

**Upgrading:** earlier versions also removed the base path from requests that carried `X-Forwarded-Prefix`, so a
keeping proxy that sent the header worked. Now such a request is routed as it came and reaches no route (the API
answers with the app's page); the studio logs a warning, at most once every 10 minutes, when a request with the header
has a path under its configured base path or under the header's own (unless that one starts with one of the studio's
own paths) ([upgrading](design/subpath.md#upgrading-from-an-earlier-version)).

Set `RIDEO_PUBLIC_URL=https://example.com/rideo` with either style, so links that leave the browser carry the subpath.
The first segment of `RIDEO_BASE_PATH` is none of the studio's own paths (`/api`, `/mcp`, `/metrics`, `/dav`,
`/assets`, …); only a stripping proxy serves the studio under such a path (`/mcp/`), with its `X-Forwarded-Prefix`.
Ready-made configurations (all of them stripping) are in `deploy/caddy/Caddyfile`, `deploy/nginx/rideo.conf` and
`deploy/httpd/rideo.conf`; see [serving under a subpath](design/subpath.md).

**Serve it over HTTPS with HTTP/2** when people edit long cuts. Over HTTP/1.1 a browser opens at most six connections
to a host, and the editor's media reads can take five of them, so the API, the heartbeats of a running export and an
export's inputs share the last; HTTP/2 carries them all over one connection. Caddy speaks HTTP/2 over HTTPS by default;
nginx needs `listen 443 ssl; http2 on;` (1.25.1 and later), Apache httpd `Protocols h2 http/1.1` with `mod_http2`
([engine performance](design/engine-performance.md)).

## Environment

Every variable below is read from the environment (and `.env`). Those that also appear in the
[settings table](design/settings.md#the-settings-table) (most of them) can be set in **Settings** instead: a variable
that is set in the environment wins and shows locked there; one that is not can be changed in the UI and is kept in
`<RIDEO_DATA_DIR>/settings.json`. Variables marked *environment only* cannot be set in the UI.

### Server

| Variable | Default | Meaning |
|---|---|---|
| `RIDEO_HOST` / `RIDEO_PORT` | `0.0.0.0` / `8787` | listen address (*environment only*) |
| `RIDEO_PUBLIC_URL` | `http://localhost:8787` + the base path | external base URL, with the subpath (links in MCP results, share links, the OIDC redirect URI); a path that cannot be a base path (over 256 characters, other characters, or a first segment that is one of the studio's own) is not used as the base path, and the studio says why in a warning at start: one whose first segment is one of the studio's own is served under that path only behind a stripping proxy that sends it in `X-Forwarded-Prefix`, any other by nothing (*environment only*) |
| `RIDEO_BASE_PATH` | the path of `RIDEO_PUBLIC_URL` | serve under a subpath, e.g. `/rideo`, at most 256 characters, whose first segment is none of the studio's own (`api`, `mcp`, `metrics`, `dav`, the app's files; otherwise the server does not start) ([subpath](design/subpath.md#the-base-path)): removed from the front of request paths that come without `X-Forwarded-Prefix` (a proxy that keeps the prefix); a stripping proxy's `X-Forwarded-Prefix` overrides it in pages and links (*environment only*) |
| `RIDEO_CORS_ORIGINS` | – | comma-separated origins (or `*`) whose pages may use this server through the studio library ([embedding](design/embedding.md#talking-to-a-server-on-another-origin)) |
| `RIDEO_DESK_URL` | – | the 3D-Editor's desk page the Director's desk section embeds (`https://…/desk.html`, or `http://` on `localhost` or `127.0.0.1`; on its own host, never another port of rideo's host, since browsers send rideo's session cookie to every port of it: with `RIDEO_OIDC_ISSUER` set, a desk whose host name is the one of `RIDEO_PUBLIC_URL` is refused; served with `Cross-Origin-Embedder-Policy: require-corp`, `Cross-Origin-Resource-Policy: cross-origin` and a `Content-Security-Policy: frame-ancestors` naming rideo's origins); empty: no desk ([director's desk](design/director-desk.md#topology-and-headers)). The compose files set it to the 3D-Editor they run ([the director's desk](#the-directors-desk)) |
| `RIDEO_DESK_API_URL` | – | the 3D-Editor's server as rideo's server reaches it (`http://3d-editor:8080` in the compose files), for the [previz](design/previz.md#configuration); empty: no previz staging (`features.previz` false) |
| `RIDEO_DESK_API_TOKEN` | – | the 3D-Editor's `AUTH_TOKEN` (the compose files pass `DESK_AUTH_TOKEN`) |
| `RIDEO_THEME` | – | the studio theme as JSON: default mode, colors, fonts, radii, brand ([themes](design/embedding.md#themes)) |
| `RIDEO_API_TOKEN` | – | bearer token for `/api`, `/api/live`, `/mcp` (unset = open, for local use); with accounts it stays a studio token acting as the configured user with admin rights (*environment only*) |
| `RIDEO_OIDC_ISSUER` | – | accounts ([accounts](design/accounts.md)): the OpenID Connect issuer; people sign in through it and the redirect URI is `RIDEO_PUBLIC_URL/api/auth/callback` |
| `RIDEO_OIDC_CLIENT_ID` / `RIDEO_OIDC_CLIENT_SECRET` | – | the client registered at the issuer (no secret: a public client with PKCE) |
| `RIDEO_OIDC_SCOPES` / `RIDEO_OIDC_NAME` | `openid profile email` / `your identity provider` | requested scopes; the provider's name on the sign-in button |
| `RIDEO_ADMINS` | – | comma-separated emails of administrators |
| `RIDEO_OIDC_ALLOWED_DOMAINS` | – | comma-separated email domains that may join (empty: anyone the provider signs in) |
| `RIDEO_SESSION_DAYS` | `14` | sign-in session lifetime (renewed on use) |
| `RIDEO_USER_ID` / `RIDEO_USER_NAME` | `local` / `You` | actor for REST calls (the id is *environment only*) |
| `RIDEO_DATA_DIR` | `./data` | settings, embedded WebDAV root (studio data in browser mode) and caches (*environment only*) |
| `RIDEO_CACHE_MAX_BYTES` | `5368709120` | local media cache cap |
| `RIDEO_WEB_DIST` | `packages/web/dist` | built UI served at the base path (*environment only*) |
| `RIDEO_VAPID_PUBLIC_KEY` / `RIDEO_VAPID_PRIVATE_KEY` | – (made once, `<dataDir>/push/vapid.json`) | the Web Push key pair (P-256, base64url) of [the installable app](design/pwa.md); set both to keep it across data dirs (*environment only*) |
| `RIDEO_VAPID_SUBJECT` | `mailto:rideo@localhost` | the contact push services see (`mailto:` or `https:`) |
| `RIDEO_CROSS_ORIGIN_ISOLATION` | `require-corp` | the studio's `Cross-Origin-Embedder-Policy` (with `Cross-Origin-Opener-Policy: same-origin`): cross-origin isolation, so ffmpeg.wasm runs multi-threaded ([engine performance](design/engine-performance.md)); `credentialless`, or `off` to send neither |
| `RIDEO_LOG_LEVEL` | `info` | pino level (*environment only*) |

### Storage

| Variable | Default | Meaning |
|---|---|---|
| `RIDEO_STORAGE` | `auto` | where projects live: `browser` (each person's browser, [browser storage](design/browser-storage.md)), `webdav` (`RIDEO_WEBDAV_URL`), `embedded` (the built-in server at `/dav`, files in `RIDEO_DATA_DIR/dav`); `auto` = `webdav` with a URL, `embedded` when the built-in store already holds projects, else `browser` |
| `RIDEO_WEBDAV_URL` | – | external WebDAV base URL |
| `RIDEO_WEBDAV_USERNAME` / `RIDEO_WEBDAV_PASSWORD` | – | credentials for the external server |
| `RIDEO_WEBDAV_ROOT` | `/rideo` | root folder inside the share |
| `RIDEO_EMBEDDED_DAV` | `auto` | mount the built-in server at `/dav`: `auto` (with `embedded` storage) / `true` (also beside other storage) / `false` (*environment only*) |
| `RIDEO_DAV_USERNAME` / `RIDEO_DAV_PASSWORD` | – | Basic auth for the embedded `/dav` |
| `RIDEO_WEBDAV_SYNC_INTERVAL_SEC` | `15` | external-edit sync period for watched projects (0 = off) |
| `RIDEO_COALESCE_WINDOW_SEC` | `30` | commit coalescing window |

### mm-gateway

| Variable | Default | Meaning |
|---|---|---|
| `MM_GATEWAY_URL` | – | gateway base URL; unset: no AI, the editor works ([without mm-gateway](design/settings.md#without-mm-gateway)) |
| `MM_GATEWAY_API_KEY` | – | gateway bearer key |
| `MM_GATEWAY_ADMIN_KEY` | – (the gateway key is tried) | the gateway's management token (`MANAGEMENT_API_KEY`), used only to register the API keys set below as gateway proxies ([provider API keys](design/settings.md#provider-endpoints-and-api-keys)) |
| `MM_GATEWAY_ROUTING_PROFILE` | – | optional `routing.profile` |
| `RIDEO_IMAGE_MODEL` / `RIDEO_VIDEO_MODEL` / `RIDEO_MUSIC_MODEL` | `auto` | default models (projects can override; the pilot pins them) |
| `RIDEO_GATEWAY_POLL_MS` | `2000` | poll interval when there is no `Retry-After` |
| `RIDEO_GATEWAY_TIMEOUT_IMAGE_SEC` / `_VIDEO_SEC` / `_MUSIC_SEC` / `_AUDIO_SEC` | `300` / `3600` / `600` / `600` | task timeouts (a whole scene on HappyWan took 20 minutes with four at once); `_AUDIO_SEC` covers speech and making a voice |
| `RIDEO_MODEL_VIDEO_LINKS` | `auto` | how a job hands a stored video to a model: `on`, a [public link](design/public-links.md#videos-to-models) the provider fetches (HappyWan takes reference videos only by URL; `RIDEO_PUBLIC_URL` must reach the studio from the provider, `/api/links/*` included); `off`, inline; `auto`, links when `RIDEO_PUBLIC_URL` is `https` on a public host |
| `RIDEO_LLM_PROVIDER` | `openai` | `openai` (or compatible), `gemini`, `anthropic` |
| `RIDEO_LLM_PROXY_DOMAIN` | provider default | the LLM's API base URL (`https://ai.example.com/v1`) or just its domain; the host is the gateway proxy ([API base URL](design/settings.md#api-base-url)) |
| `RIDEO_LLM_API_KEY` | – | the LLM's API key: registered in mm-gateway as a proxy account; empty: the gateway's own account for the domain |
| `RIDEO_LLM_MODEL` | `gpt-4.1-mini` | text model |
| `RIDEO_LLM_TIMEOUT_SEC` | `600` | how long a text or vision model call may go without receiving anything; streamed answers (every provider) may take four times that in all, since the screenplay of a long film takes minutes on slower models |
| `RIDEO_LLM_MAX_OUTPUT_TOKENS` | `32000` | the most a text or vision model call may write, its reasoning included: a call that may reason asks for its answer's limit plus room for its reasoning, up to this ([reasoning](design/ai-gateway.md#reasoning)) |
| `RIDEO_CHECK_REASONING` | `off` | `model` lets checks and captions reason as the model does by default ([reasoning](design/ai-gateway.md#reasoning)) |
| `RIDEO_LLM_PAUSE_SEC` | `30` | the first pause of a model that fails 6 calls in a row; it doubles after each new failure, up to 5 min, and its jobs wait instead of failing; `0` never pauses ([outages](design/ai-gateway.md#outages)) |
| `RIDEO_VISION_PROVIDER` / `_PROXY_DOMAIN` / `_API_KEY` / `_MODEL` | LLM values (the key of an endpoint with the same origin) | vision model for the judge and descriptions |
| `RIDEO_STT_PROXY_DOMAIN` / `_API_KEY` / `RIDEO_STT_MODEL` | – / – / `whisper-1` | optional speech-to-text (OpenAI-style) |
| `RIDEO_EMBEDDINGS_PROXY_DOMAIN` / `_API_KEY` / `RIDEO_EMBEDDINGS_MODEL` | – / – / `text-embedding-3-small` | optional caption embeddings: media search by meaning ([search](design/search.md)); without them it ranks by words |
| `RIDEO_TTS_MODEL` | `off` | dialogue voices ([dialogue](design/dialogue.md#the-speech-model)): a speech model of mm-gateway (`minimax-speech-2.8-hd`), `auto` (the gateway chooses) or `off`; new projects speak their dialogue when set. The gateway needs a speech backend (`models.audio`) |
| `RIDEO_TTS_PREVIEWS` | `3` | voices a design offers to choose from (1–4); each is made in the provider's account |
| `RIDEO_SFX_PROVIDER` | `off` | generated sound effects ([post audio](design/post-audio.md)): `elevenlabs` (sound generation through the proxy) or `off` (`sfx_unavailable`) |
| `RIDEO_SFX_PROXY_DOMAIN` / `_API_KEY` / `RIDEO_SFX_MODEL` | `api.elevenlabs.io` / – / `eleven_text_to_sound_v2` | sound-effects endpoint behind the gateway proxy |
| `RIDEO_EDIT_MODEL` | `auto` | video-to-video model of take edits ([take editing](design/take-editing.md)); projects can override `models.edit` |
| `RIDEO_PERFORMANCE_MODEL` | `auto` | model of performance takes ([performance](design/performance.md)): `auto` picks the first gateway model with `supports_performance`, `off` disables them; projects can override `models.performance` |
| `RIDEO_ENHANCE_MODEL` | `auto` | upscale and frame-interpolation model of exports ([finishing](design/finishing.md)): `auto` picks the first gateway model with the capabilities, `off` uses ffmpeg; projects can override `models.enhance` |
| `RIDEO_LIPSYNC_MODEL` | `auto` | video model of the lip-sync pass (projects can override `models.lipSync`) |
| `RIDEO_OMNI_PROVIDER` / `_PROXY_DOMAIN` / `_API_KEY` / `_MODEL` | the vision provider (none for Anthropic) / the vision base URL for the same provider / the key of an endpoint with the same origin / none | audio-visual model that watches video with its sound (`qwen3.8-omni-flash`, `gemini-2.5-flash`): the [sound check](design/continuity.md#quality-checks-in-the-gate) of takes, the [speaker check](design/dialogue.md#rules) (rule V4) and [feedback](design/feedback.md#how-a-film-is-watched) that listens; off until a model is set, or with `off` |
| `RIDEO_DESK_LLM_PROVIDER` / `_PROXY_DOMAIN` / `_API_KEY` / `_MODEL` | the text model's / its base URL for the same provider / the key of an endpoint with the same origin / the text model | the model that directs the 3D-Editor: it blocks every scene staged for the [previz](design/previz.md#the-blocking); projects can name another model of the same endpoint |

### Consistency, jobs, watermark

| Variable | Default | Meaning |
|---|---|---|
| `RIDEO_CONSISTENCY_JUDGE` | `vision-llm` | `vision-llm` or `off` (fail closed: takes become `unverified`) |
| `RIDEO_CONSISTENCY_THRESHOLD` | `0.75` | default threshold for new projects |
| `RIDEO_CONSISTENCY_MAX_ATTEMPTS` | `3` | default attempts per step |
| `RIDEO_LANES` | `control=16,llm=2,image=2,video=2,music=1,media=1` | job lane concurrency |
| `RIDEO_WATERMARK_KEY` | – (set it in production; otherwise one is generated once and kept in `RIDEO_DATA_DIR`) | secret key for the invisible watermark (*environment only*) |
| `RIDEO_WATERMARK_KEYS_OLD` | – | comma-separated retired keys still tried by detection (*environment only*) |
| `RIDEO_WATERMARK_STRENGTH` | `16` | embedding strength `T` |
| `RIDEO_BRAND_NAME` / `RIDEO_BRAND_OWNER` / `RIDEO_BRAND_URL` | `Rideo` / – / – | brand written into provenance and metadata |
| `RIDEO_FFMPEG_PATH` / `RIDEO_FFPROBE_PATH` | `ffmpeg` / `ffprobe` | binaries (generation and watermark) (*environment only*) |

### Provenance (C2PA)

| Variable | Default | Meaning |
|---|---|---|
| `RIDEO_C2PA` | `on` | sign takes and exports with C2PA Content Credentials ([provenance](design/provenance.md)) |
| `RIDEO_C2PA_CERT` / `RIDEO_C2PA_KEY` | – (development signer generated in `RIDEO_DATA_DIR/c2pa/`) | PEM certificate chain (leaf first) and private key, as file paths or PEM text |
| `RIDEO_C2PA_TSA_URL` | – | RFC 3161 time-stamp authority for signatures |
| `RIDEO_C2PA_TRUST_ANCHORS` | – | PEM bundle of CAs whose signatures the Verify page reports as `trusted` |
| `RIDEO_PUBLIC_DETECT_MAX_BYTES` | `536870912` | largest file the public detection endpoint accepts |

### Editor jobs

| Variable | Default | Meaning |
|---|---|---|
| `RIDEO_EDITOR_LEASE_SEC` | `60` | how long a tab holds an editor job without a heartbeat |
| `RIDEO_EDITOR_FILE_MAX_BYTES` | `4294967296` | largest file an editor job may stage (a render part, the soundtrack) |

An export waits in `queued` until a studio tab of its project claims it
([editor jobs](design/editor.md#editor-jobs)). A studio that agents drive, with nobody's browser open, needs a tab
of its own, and that tab belongs next to the server: a tab uploads its parts (about 100 MB for every 30 s of 1080p),
so across a slow link the export is mostly upload. The hiking film (304 s, 1080p, December 11, 2026) would have
taken about two hours from a tab across a 1 Mbit/s link; a headless Chromium on the server rendered it in 12 minutes,
and the server finished it (encoding, watermark, Content Credentials) in 11 more:

```sh
# the studio's public URL, subpath included (the studio's router starts at it); no port is published
docker run -d --name rideo-export-tab --add-host studio.example.com:host-gateway --shm-size 2g \
  --entrypoint /headless-shell/headless-shell chromedp/headless-shell:<version> \
  --no-sandbox --use-gl=angle --use-angle=swiftshader --remote-debugging-port=9223 \
  https://studio.example.com/p/<projectId>/exports
```

With `RIDEO_API_TOKEN` set the tab needs the token in its storage (`rideo.token`) before the studio loads, so
drive it with a script instead (Playwright's `addInitScript`). Remove the container when the export is done: it
claims the project's other editor jobs too.

## Connecting mm-gateway

Rideo needs image and video backends, plus a **proxy** entry for the LLM domain, in the gateway config:

```yaml
backends:
  - { name: vertex, type: vertex, tags: [prod] }            # Imagen / Veo / Lyria via ADC
proxies:
  - base_url: https://generativelanguage.googleapis.com     # RIDEO_LLM_PROVIDER=gemini
    tags: [prod]
    accounts: [ { id: main, headers: { x-goog-api-key: "${GOOGLE_API_KEY}" } } ]
keys:
  - { id: rideo, key: "${GATEWAY_API_KEY}", allow_tags: [prod] }
```

For OpenAI-compatible LLMs add `base_url: https://api.openai.com` with an `authorization: Bearer …` account
and set `RIDEO_LLM_PROXY_DOMAIN=api.openai.com`. Proxies are registered at the API's origin: an API documented with a
base URL like `https://ai.example.com/v1` is proxied at `base_url: https://ai.example.com`, with
`RIDEO_LLM_PROXY_DOMAIN=https://ai.example.com/v1` (or `ai.example.com`; the same for `RIDEO_VISION_*`).

### Or set the API keys in Settings

Instead of writing provider credentials into the gateway's configuration, give Rideo the gateway's management token
(`MM_GATEWAY_ADMIN_KEY`, the gateway's `MANAGEMENT_API_KEY`) and set each provider's API base URL and API key in
**Settings → Language, vision and speech** (and **Voices and sound**). Rideo registers them in the gateway as proxies
tagged `rideo-<instance>`, with a gateway key of its own to use them, and removes them again when the keys are cleared
([registration in mm-gateway](design/settings.md#registration-in-mm-gateway)). The gateway needs its management API
(`MANAGEMENT_API_KEY` set; mm-gateway's Docker Compose setup has it) and, to keep the registrations across restarts,
`MANAGEMENT_CONFIG_PATH`; Rideo registers them again at every start in any case.

A model the gateway does not know yet is pinned on its backend and described in the gateway's catalog, so the
gateway lists it and Rideo plans shots it can render:

```yaml
backends:
  - { name: video, type: dashscope, base_url: "https://…", api_key: "${VIDEO_API_KEY}", tags: [prod],
      extra: { video_model: my-video-model } }
catalog:
  models:
    my-video-model: { modality: video, min_duration_seconds: 5, max_duration_seconds: 5 }
```

Then pin it in Settings (`RIDEO_VIDEO_MODEL`). The [real-model suite](testing.md#real-models-e2ereal) builds this
configuration from its variables.

## External WebDAV examples

| Server | `RIDEO_WEBDAV_URL` |
|---|---|
| OpenList / AList | `https://files.example.com/dav` |
| Nextcloud | `https://cloud.example.com/remote.php/dav/files/<user>` |
| Apache mod_dav | `https://dav.example.com/` |
| rclone | `http://host:8080/` (`rclone serve webdav remote: --addr :8080`) |

## Operations

- **Health**: `/api/health` (liveness) and `/api/ready` (storage, gateway, ffmpeg and LLM checks).
- **Metrics**: `/metrics`. Jobs and lane waits, gateway tasks and their output, LLM calls, tokens and retries,
  estimated cost, shot steps and attempts, consistency and quality checks, feedback scores, REST and WebDAV latency,
  the studio's web vitals and errors, live sessions ([observability](design/observability.md#metrics)).
- **Costs**: set `RIDEO_PRICES` (Settings → Limits) to the prices of your models; the Insights view of each project
  and `rideo_cost_usd_total` then show what films cost, and usage of models without a price stays visible as unpriced.
- **Logs**: JSON (pino) with `reqId`, `projectId`, `jobId` and `gatewayTaskId`; requests slower than 2 s log their
  storage operations.
- **Backups**: back up the WebDAV share. Everything, including version history, lives there.
- **Watermark key**: keep it secret and stable. After rotating, list the old key in
  `RIDEO_WATERMARK_KEYS_OLD` so earlier media still verifies.
- **C2PA certificate**: use a certificate from a CA on the C2PA trust list in production and set a
  time-stamp authority, so signatures stay valid after the certificate expires. The development signer in
  `RIDEO_DATA_DIR/c2pa/` is for local use only.
