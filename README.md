# Rideo

Rideo is a web-based, all-in-one AI video generation and editing studio. You can
turn a short idea (plus optional reference images and videos) into a screenplay,
a locked cast of characters, and a movie of 40–60 minutes built clip by clip. You
can also upload existing footage and let the AI suggest and apply an edit.

| Capability | How Rideo does it |
|---|---|
| Asset management | Every project asset (screenplay, characters, clips, timeline, media) lives on a **WebDAV** store: an external server (OpenList, Nextcloud, Apache, rclone…) or the embedded `/dav` server. You can mount it in Finder or Explorer and edit it there. |
| 3D staging | The **3D-Editor's director's desk**, embedded in the Storyboard view (an iframe on its own origin, set in Settings; the Docker Compose files run one beside the studio): a person stages a scene in 3D from a brief rideo makes of its shots, cast and props, and each shot gets the desk's reference clip, rendered in the browser, as its motion reference with the staged lens and camera move. See [docs/design/director-desk.md](docs/design/director-desk.md). |
| Character consistency | A hard **consistency gate**. Characters are identity-locked with approved reference images, every generation is conditioned on those references, and every keyframe and clip is judged against them before it can enter the cut. See [docs/design/character-consistency.md](docs/design/character-consistency.md). |
| Version control | A git-like, content-addressed history (commits, branches, tags, diff, restore) stored next to the assets on WebDAV. |
| Generation | Images, video, music and dialogue voices go through the [`@sloth-os/mm-gateway-ts`](https://github.com/sloth-os/mm-gateway-ts) SDK for [mm-gateway](https://github.com/sloth-os/mm-gateway). All other AI calls (LLM, vision, speech-to-text) go through the gateway's `/proxy/{domain}/{path}` reverse proxy. |
| Agent control | A built-in **MCP** server (`/mcp`) lets Claude Code or any MCP client drive the backend and the open browser UI. Every change appears live in the frontend. |
| Copyright | Every generated clip and export carries an **invisible watermark** (keyed DCT-domain payload) and provenance metadata. A detector recovers the brand and asset record. |
| Review and teams | People sign in with the studio's identity provider (OIDC) and work on projects by role; agents act through scoped tokens. Reviewers leave **timecoded notes and drawings** on takes and cuts, clients review through **share links** without an account, and a review can approve a workflow gate. See [docs/design/review.md](docs/design/review.md). |
| App | Installs on phones and desktops as an app (PWA): an **Inbox** of gates to approve, reviews to decide, jobs and agents' work across projects, and **Web Push** notifications. See [docs/design/pwa.md](docs/design/pwa.md). |
| Settings | Almost everything is configured in the studio's **Settings** page (storage, mm-gateway, models, the language, vision and speech providers with their **API keys**, the model that directs the 3D-Editor, voices, accounts, brand, provenance, limits, the theme) and applied at once; API keys are registered in mm-gateway, so every AI call still goes through it. The environment can still pin any value. See [docs/design/settings.md](docs/design/settings.md). |
| Storage anywhere | Without a WebDAV server, projects live **in each person's browser** (IndexedDB) and travel as **project files** (`.rideo`) that export and import anywhere. See [docs/design/browser-storage.md](docs/design/browser-storage.md). |
| Editor without AI | Without mm-gateway the studio is a complete browser video editor: footage analysis by rules, the timeline, exports. AI features appear when a gateway is connected in Settings. |
| Deployment | Serves at the root or **under a subpath** behind Caddy, nginx or Apache httpd. See [docs/design/subpath.md](docs/design/subpath.md). |
| Library | The studio is also a **package** other apps embed (`RideoStudio`, `mountRideo`), on their own routes, with their **theme**. See [docs/design/embedding.md](docs/design/embedding.md). |
| Engine | The browser engine runs ffmpeg.wasm on every core (cross-origin isolated), composites on the GPU (WebGPU, the canvas as fallback), keeps rendering in a hidden tab and makes local proxies with the hardware codecs. See [docs/design/engine-performance.md](docs/design/engine-performance.md). |
| Performance | **Performance-driven animation**: act a shot into a webcam or phone and the locked characters perform it (expressions, lips, motion, timing, your voice) on a gateway performance model. See [docs/design/performance.md](docs/design/performance.md). |
| Search | **Semantic media search**: takes, footage, stills and references found by what they show ("close-ups of Mira at night"), by meaning with an embeddings model or by words; in the studio, the editor's overlay picker and over MCP. See [docs/design/search.md](docs/design/search.md). |
| Brand | Studio **brand kits** (fonts, colors, logo, intro and outro bumpers, lower-third templates, a visible brand bug) applied to projects. See [docs/design/brand-kits.md](docs/design/brand-kits.md). |
| NLE hand-off | The cut goes to Premiere, Resolve, Final Cut Pro or Avid as **OTIO, FCPXML, XML or EDL** whose clips are the originals on WebDAV, and a re-edited cut comes back from OTIO. See [docs/design/interchange.md](docs/design/interchange.md). |
| Editing | The editor runs **in the browser**: [ffmpeg.wasm](https://ffmpegwasm.netlify.app) probes, analyzes, transcodes and renders, and **WebCodecs** (via [mediabunny](https://mediabunny.dev)) plays back and encodes in hardware. Overlay tracks with keyframed transforms, speed ramps, `.cube` LUTs, background removal through a segmentation model, and editing by transcript. The server only watermarks and publishes the result. |

## Workflows

1. **Story → movie**: prompt (+image/+video) → screenplay and characters →
   fine-tune and approve → add resources (audio, music) → pilot clip
   (10 s–3 min) → fine-tune and approve → automatic generation of the remaining
   clips up to the target length (default 45 min, range 40–60 min) → review
   (regenerate clips) → edit → export.
2. **Footage → edit**: upload a video → AI analysis (scenes, silences, black
   frames, loudness, transcript, visual summary) → edit suggestions → auto edit →
   review → export.

Both workflows are declarative stage machines with approval gates. The UI, the
REST API and MCP tools all drive them. See [docs/design/workflows.md](docs/design/workflows.md).
On autopilot every step is reviewed by the AI before the next one starts: the screenplay, the cast, each scene's
storyboard (before any of its video), every take watched whole and heard, every scene watched as one video, and the
cut before export. See [docs/design/ai-review.md](docs/design/ai-review.md).

## Quick start

Requirements: Node.js 24+, npm 11+, ffmpeg/ffprobe 4.4+ with libx264 (server side: generation and
watermarking), and a Chromium-, Firefox- or Safari-based browser with WebAssembly (the editor engine).

```bash
npm install
npm run dev:demo      # server + web + mock mm-gateway (fully offline demo)
# open http://localhost:5173
```

To use a real mm-gateway, run `npm run dev` (server on :8787, web on :5173), open the studio and set the gateway in
**Settings**, or pin it in `.env` (`cp .env.example .env`). With no configuration at all, projects are kept in your
browser and the studio works as an editor without AI.

Connect Claude Code to the running studio:

```bash
claude mcp add --transport http rideo http://localhost:8787/mcp
```

When projects are kept in browsers, copy the command from a project's Overview instead: it names your browser
(`?workspace=…`), whose projects the agent works on while a studio tab is open.

## Repository layout

```
packages/shared        domain schemas, timeline ops, workflow definitions, prompt compiler, watermark core
packages/server        Fastify API, WebDAV storage, version control, jobs, gateway + LLM clients, MCP, live sync
packages/web           React + Vite studio UI, WebCodecs preview/export; also the embeddable library (dist-lib)
packages/mock-gateway  mm-gateway contract mock (REST + proxy LLM) for tests and the offline demo
e2e                    Playwright end-to-end tests
docs                   architecture and design documents (start here)
```

## Documentation

Start at [docs/README.md](docs/README.md).

## Development

```bash
npm run lint          # biome
npm run typecheck     # tsc --noEmit for every package and the e2e suite
npm run test:unit     # vitest unit suites
npm run test:integration   # server + embedded WebDAV + mock gateway + ffmpeg
npx playwright install chromium && npm run test:e2e   # Playwright (desktop + mobile viewports)
npm run test:e2e:real # on real models: mm-gateway in Docker + your image, video and vision models (docs/testing.md)
npm run build         # web app + bundled server and mock gateway (scripts/bundle.mjs)
```

Docker: `docker compose -f docker-compose.demo.yml up` runs the offline demo on http://localhost:8787, with the
3D-Editor's director's desk beside it; see [docs/deployment.md](docs/deployment.md) for production with mm-gateway.

CI runs the same stages on GitHub Actions (`.github/workflows/ci.yml`).

## License

MIT
