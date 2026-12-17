# Rideo documentation

| Document | What it covers |
|---|---|
| [architecture.md](architecture.md) | System overview, components, data flow, repository layout, technology choices |
| [design/settings.md](design/settings.md) | Studio settings in the web UI: the settings table, environment over settings over defaults, applying a change by reloading the studio, running without mm-gateway |
| [design/browser-storage.md](design/browser-storage.md) | Projects kept in the browser (IndexedDB) when no WebDAV is configured: workspaces, the storage protocol over the live channel, routing, project files (export and import) |
| [design/subpath.md](design/subpath.md) | Serving under a subpath behind Caddy, nginx or Apache httpd: the base path, both proxy styles, what the server writes, proxy configurations |
| [design/embedding.md](design/embedding.md) | The studio as a library: `RideoStudio` and `mountRideo`, options, a server on another origin, themes, styles scoped to the container |
| [design/workflows.md](design/workflows.md) | Declarative stage machines for the story → movie and footage → edit workflows |
| [design/storage-webdav.md](design/storage-webdav.md) | WebDAV asset layout, storage backends, embedded `/dav` server, external edits and the inbox |
| [design/version-control.md](design/version-control.md) | Content-addressed objects, commits, branches, tags, coalescing, diff, restore |
| [design/elements.md](design/elements.md) | Locations, props and styles as locked references, with the same lock and verification rules as characters |
| [design/take-editing.md](design/take-editing.md) | Derived takes: video-to-video edits (restyle, relight, replace, angle, remove), extensions, generative extend in the cut |
| [design/accounts.md](design/accounts.md) | Accounts: OIDC sign-in, project members and roles, permissions on every surface, scoped agent tokens, the audit log |
| [design/interchange.md](design/interchange.md) | NLE interchange: the cut as OpenTimelineIO, FCPXML, Final Cut Pro 7 XML and CMX 3600 EDL with its clips on WebDAV, and a re-edited cut back from OTIO |
| [design/pwa.md](design/pwa.md) | The installable app: manifest and service worker (an app shell that starts offline), the Inbox of approvals, reviews, jobs and agents' work across projects, and Web Push to people's devices |
| [design/engine-performance.md](design/engine-performance.md) | Editor engine performance: multi-threaded ffmpeg.wasm under cross-origin isolation, WebGPU compositing, renders that survive a hidden tab, local proxies made with WebCodecs |
| [design/performance.md](design/performance.md) | Performance-driven animation: a performance recorded in the studio (or footage) acted by the locked cast on a gateway performance model |
| [design/search.md](design/search.md) | Semantic media search: frames of takes, footage, stills and references captioned by the vision model, searched by meaning (embeddings) or words |
| [design/brand-kits.md](design/brand-kits.md) | Brand kits: fonts, colors, logo, intro and outro bumpers, lower-third templates and the brand bug, applied to projects |
| [design/library.md](design/library.md) | The studio library: characters, elements, resources and the desk's 3D sets, props and figures kept once for all the studio's projects, in versions; Save to library, Use in project (the same ids and seeds), Update with its plan, 3D pins, where-used, permissions, reusing them across episodes, and why rideo does not call the 3D-Editor's server |
| [design/agents.md](design/agents.md) | Agents: MCP prompts for common jobs, resources, studio recipes run on the server, variations of many shots and casting every voice |
| [design/review.md](design/review.md) | Review and approvals: timecoded comments and drawings on takes and exports, share links for outside reviewers, reviews that approve gates, mentions and notifications |
| [design/public-links.md](design/public-links.md) | Public links: a URL to one take, resource or export that works without an account until it expires or is revoked; the videos jobs hand to models (HappyWan reads a reference video only from a URL) |
| [design/finishing.md](design/finishing.md) | Deliveries: presets, 4K upscale and frame interpolation through gateway models, ProRes and image-sequence masters, auto-reframed 9:16 and 1:1 cut-downs, thumbnails |
| [design/localization.md](design/localization.md) | Subtitles (SRT, WebVTT), word-level animated captions, translation, dubbing with the characters' voices, lip-synced close-ups, language-variant exports |
| [design/post-audio.md](design/post-audio.md) | Post audio: dialogue, music and effects stems, ducking, EBU R128 loudness, a score of one cue per scene, sound effects from action lines |
| [design/sound-design.md](design/sound-design.md) | Sound design in the browser: traditional synthesis, ten procedural models, performing them to picture, layering in a small DAW; one deterministic engine live, offline and on the server; offline drafts and the Sound lab; the audio-visual model's review and its edits |
| [design/audio-editing.md](design/audio-editing.md) | Audio editing: each clip's gain, pan, channels, EQ, volume keyframes and fade curves in one plan for the preview and the export; loudness matching; AI voice isolation; solo and the output meter |
| [design/freesound.md](design/freesound.md) | Freesound in the studio: recorded effects, ambiences and music searched, heard and placed (filled with crossfades) through mm-gateway; licences per project, credits in every export; agent tools, the soundtrack resource and the `sound_the_film` prompt |
| [design/multi-shot.md](design/multi-shot.md) | Multi-shot generation: consecutive shots in one request for models that render several shots, split at the cuts and verified shot by shot |
| [design/coverage.md](design/coverage.md) | Master takes and coverage: a scene as one continuous take from a locked camera, read for where everyone is and where it speaks, every shot cut from it through a window that frames its characters, cut again without a generation |
| [design/directing.md](design/directing.md) | Directing controls: camera moves, lens and aperture, start and end frames, motion references, seeds, variations and A/B comparison |
| [design/previz.md](design/previz.md) | The Director's desk stage and section: every storyboarded scene staged in 3D by rideo on the 3D-Editor (the text model's blocking, cameras solved), its clay previz rendered, attached and reviewed (`previz.review`), the desk state stored so the desk opens that staging; the storyboard then draws each frame on its previz as the finished keyframe |
| [design/storyboard.md](design/storyboard.md) | The storyboard stage, board frames reused by the video pass, the animatic, screenplay import (Fountain, FDX, PDF), shot lists |
| [design/director-desk.md](design/director-desk.md) | The 3D director's desk: the 3D-Editor's desk embedded in the Director's desk section (`RIDEO_DESK_URL`, its own origin and headers), the embed protocol, the brief made from rideo's documents, reference clips attached as motion references with the staged camera, the desk state stored per clip, library units (pins in the brief, unit bytes in `open`, publishing from the desk, the units a stored state uses, the Storyboard's 3D badge), what happened to rideo's own blocking |
| [design/dialogue.md](design/dialogue.md) | Character voices (designed or cloned, locked), TTS or native dialogue, lip sync, the speaker check, the Dialogue track |
| [design/character-consistency.md](design/character-consistency.md) | How consistency is guaranteed: identity lock, deterministic conditioning, judge gate, continuity, drift |
| [design/continuity.md](design/continuity.md) | Continuity, storytelling and realism: prompt version 2 (scene lines, video prompt blocks, voices, exclusions), story structure, dialogue levels, film grammar in shot planning, the scene reference frame, temporal and physics checks |
| [design/ai-review.md](design/ai-review.md) | AI review of every step: the screenplay, the cast, the storyboard (and every production scene's), each take watched whole, each scene watched as one video and heard, and the cut before export; autopilot approves a gate only when its review passed |
| [design/first-pass.md](design/first-pass.md) | Right the first time: what each step's first result scored on real models, the gate that holds every score at 8, one rubric for the maker and the reviewer, lines that fit their shots, references drawn from a whole figure, a cast that agrees across its views, storyboards drawn from a previz, measuring the first pass |
| [design/feedback.md](design/feedback.md) | Feedback on the finished film: the vision model watches each export with the project in hand, scores it on a yardstick anchored on finished films, pins issues to shots, recommends actions Rideo can apply, and writes the retrospective of every project |
| [design/observability.md](design/observability.md) | Logs, metrics, the usage and cost ledger of each project, the Insights view and telemetry from the studio |
| [design/generation-pipeline.md](design/generation-pipeline.md) | Job queue, shot pipeline, batch generation to target length, retries, idempotency |
| [design/ai-gateway.md](design/ai-gateway.md) | mm-gateway SDK usage, the LLM/vision/STT proxy, prompts and structured output, the mock gateway |
| [design/mcp.md](design/mcp.md) | MCP server, transport, tool catalogue, UI control, agent attribution |
| [design/realtime-sync.md](design/realtime-sync.md) | Live WebSocket protocol, events, sequence/replay, presence, UI commands |
| [design/watermark.md](design/watermark.md) | Invisible watermark algorithm, payload, registry, detection, robustness |
| [design/provenance.md](design/provenance.md) | C2PA Content Credentials, the public detection tool, the disclosure label, consent records (EU AI Act Article 50) |
| [design/editor.md](design/editor.md) | Timeline model and ops, the browser media engine (ffmpeg.wasm + WebCodecs), local proxies, analysis, chunked rendering, editor jobs |
| [design/editing-tools.md](design/editing-tools.md) | Premiere Pro and CapCut tools: undo and redo, markers, snapping, moving items between tracks, copy and paste, shortcuts, track controls, the context menu, freeze frames, detached audio, mirror, slide/circle/dip-to-white transitions, color adjustments, chroma key |
| [api/rest.md](api/rest.md) | REST API reference |
| [testing.md](testing.md) | Test pyramid, suites, fixtures, the real-model suite, CI jobs |
| [deployment.md](deployment.md) | Configuration, Docker, connecting mm-gateway and an external WebDAV server |
| [brand.md](brand.md) | Brand and UI design tokens |
| [roadmap.md](roadmap.md) | Market research (Sept 2026) and the prioritized list of features to build next |
| [improvements.md](improvements.md) | What the ten-minute demo on slow remote storage taught us: measurements, and what can still improve in storage, the editor, AI calls and observability |

## Research

Deep-research reports behind the design, each with its sources' notes in `research_notes/<report title>/`. They cite
the web as it read on the day; the design docs say what the measurements kept of them.

| Report | What it answers |
|---|---|
| [Raising AI film first pass scores](../reports/Raising%20AI%20film%20first%20pass%20scores.md) (November 2026) | What lifts each step's first result toward the gate of 8: judge noise and sampling, scenes drawn together, Wan's fragile props, the screenplay and cast sheets; measured in [design/first-pass.md](design/first-pass.md) |
| [3D previz for AI video generation](../reports/3D%20previz%20for%20AI%20video%20generation.md) (December 2026) | What a 3D previz solves for video models and how to carry it (signals, models, clipping and physics), with the tests on the hiking film; measured in [design/previz.md](design/previz.md#tests-of-the-methods) |
| [Game engines for the 3D-Editor desk](../reports/Game%20engines%20for%20the%203D-Editor%20desk.md) (December 2026) | Whether the 3D-Editor should grow its own game engine or the desk should move onto a popular one (Unreal, Unity, Godot, Babylon.js), and the quickest use of the desk on the master-take route: keep the desk's engine, borrow small libraries only where a test asks, and test a whole-scene previz as the take's reference video; the evidence in [design/previz.md](design/previz.md#tests-of-the-methods) and [design/first-pass.md](design/first-pass.md) |

## Glossary

| Term | Meaning |
|---|---|
| Project | One production. `kind: story` (generated movie) or `kind: edit` (footage edit). |
| Screenplay | Title, style bible, full-length outline, and fully written scenes. |
| Outline beat | One planned scene of the full-length story; it becomes a written scene on demand. |
| Character | A cast member with a locked identity and approved reference images. |
| Clip | 10 s–3 min of the movie, usually one scene. The unit of user review and approval. |
| Shot | One generation unit inside a clip (a model-sized duration, e.g. 4–10 s). |
| Take | One generated attempt of a shot: keyframe, watermarked video, poster, consistency report, watermark id. |
| Timeline | Tracks of items that reference takes or media, edited with pure operations. |
| Gate | An approval that moves a workflow to its next stage. |
| Desk | The 3D-Editor's director's desk embedded in the studio: a scene staged in 3D, each shot's reference clip rendered in the browser ([director's desk](design/director-desk.md)). |
| Previz | A shot's clay render from its 3D staging: the rough sketch and structure the storyboard finishes and the take re-renders ([the Director's desk stage](design/previz.md)). |
| Brief | What rideo tells the desk about a scene: its place, cast, props and shots with their cameras and planned layouts ([the brief](design/director-desk.md#the-brief)). |
| Desk state | The desk's opaque save of a staged scene, stored per clip and given back when the desk opens ([the desk state](design/director-desk.md#the-desk-state)). |
| Library item | Something the studio's projects share, kept once in versions (v1, v2, …): a character, an element, a resource, or a 3D set, prop or figure ([the studio library](design/library.md)). |
| 3D unit | A set, prop or figure saved from the desk as one file; the library keeps it, the desk stages scenes with it ([library units](design/director-desk.md#library-units)). |
| Pin | The 3D unit version a location, prop or character uses; it moves only when someone moves it, and is not part of the identity ([pins](design/library.md#pins-on-entities)). |
| Clip gate | What a clip must pass before autopilot approves it: every take's checks (watched whole), the scene's review, its frames ([AI review](design/ai-review.md#the-clip-gate)). |
| Actor | Who made a change: `user`, `agent` (MCP client), `system` (jobs), or `webdav` (external edit). |
| Workspace | A browser's project store (IndexedDB) when projects are kept in browsers. |
| Project file | A project as one `.rideo` file (documents, history, media) to export and import. |
| Setting | A value the studio reads from the environment or, when the environment leaves it unset, from Settings. |
| Marker | A named, colored point on the cut's time, a snap target ([editing tools](design/editing-tools.md#markers)). |
| Feedback | The vision model's review of an export: scores, issues pinned to shots, recommendations with actions ([feedback](design/feedback.md)). |
| Audio-visual model | A model that watches video with its sound (`omni`): the sound check of takes and feedback that listens ([continuity](design/continuity.md#quality-checks-in-the-gate)). |
| Retrospective | What to improve in how a project was made, written with its feedback from the run's own numbers. |
| Usage | Generations and model calls a job made, with their estimated cost, summed per project ([observability](design/observability.md#usage-ledger)). |
| Prompt version | `1` (projects from before) or `2` (continuity-aware prompts, [continuity](design/continuity.md#prompt-version)). |
