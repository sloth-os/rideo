# Game engines for the 3D-Editor desk: Unreal Engine 5.9 and Unity 6.7 (as of 2026-12-14)

Research note for [Game engines for the 3D-Editor desk](../../reports/Game%20engines%20for%20the%203D-Editor%20desk.md), written on 2026-12-14 against rideo `feb6949` and the 3D-Editor `6805509`. Facts are marked verified, likely or uncertain; each note says how it cites paths. The fact-check and the devil's advocate that tested the conclusions are in [challenges.md](challenges.md).

**Corrections from the fact-check and the report's checks.** Pixel Streaming needs a GPU-rendered app instance per stream. Epic's hosting guide recommends a new instance whenever a user connects, so cost grows with concurrent users; it does not say one GPU per user, nor whether instances share a GPU ([hosting guide](https://dev.epicgames.com/documentation/en-us/unreal-engine/hosting-and-networking-guide-for-pixel-streaming-in-unreal-engine)). The UE 5.9 web target is experimental and for C++ projects only. Epic's packaging guide accepts the Launcher (installed) build from Preview 1 on, or a source build, and requires cross-origin isolation headers on the page ([packaging guide](https://dev.epicgames.com/documentation/en-us/unreal-engine/packaging-your-project-for-webassembly)). The 4 GB heap comes from the default link mode (MEMORY64=2), the one Safari and iOS can run ([release notes](https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-engine-5-9-release-notes)). The fact-check's "hard cap" and "source build" were wrong. The EULA's GPL restriction targets combining or distributing engine code with copyleft code, not a separate process that reads exported files; Epic's EULA pages refused automated fetching, so the 5.9 terms come from a news report and search extracts. Unity's SaaS clause (§2.1) binds the Editor, and Recorder with it, not Player builds.
## What decides it

1. **Neither engine provides the desk's core.** The previz is judged on how well it stages the shot words and on continuity between shots. After 73 rounds the hiking film's previz review sat near 6/10 (rideo `docs/improvements.md:625-627`), and the clipping the desk misses is at the level of single limbs (rideo `docs/design/previz.md:470-471`). Engines keep bodies out of sets with capsules, navmeshes and IK. rideo's own research found that the desk lacks per-frame limb checks, contact solving and routing, not a physics engine (rideo `research_notes/Previz physics and clipping/physics_and_clipping.md:8`). Either engine means rewriting 54,206 lines of TypeScript (3D-Editor `packages/core/src/desk`, counted with `wc -l`) in C++/Blueprint or C#.
2. **The most desk-like new engine feature is experimental and wraps an open model.** UE 5.9's GaiA plugin (Experimental) generates Sequencer animation from a spline, a text style or key poses, using NVIDIA Kimodo [E1]. Kimodo's code is Apache-2.0 and some checkpoints use the NVIDIA Open Model License (likely) [E15], so it can be used without Unreal.
3. **Only Unity's web build is mature enough to embed.** WebGPU stopped being experimental in Unity 6.6 [U1]. Unreal's web target is experimental [E1]. Pixel Streaming needs a GPU per user, and you build the scaling yourself [E3][E16].
4. **Server rendering needs GPUs and runs into Editor-only parts.** Epic's Linux images use NVIDIA GPUs only [E2]. Unreal's object-ID (Cryptomatte) pass and its Python API run only in the Editor [E4][E6]. Unity Recorder is Editor-only [U4]. Unity's terms also forbid processing end users' data with the Editor through a SaaS without a separate grant from Unity [U9].
5. **The licences favour rendered video, not an interactive desk built on an engine.**
   - UE 5.9 needs no seat licence for rendered video at any company size (likely) [E12].
   - A desk served over a network counts as a "Product" that can owe royalties, and the EULA forbids combining engine code with GPL code (likely) [E11]. The 3D-Editor is GPL-3.0-only (3D-Editor `package.json:6`).
   - Unity's Asset Store EULA forbids using assets as inputs to AI models [U10].
6. **Both engines move to a new generation in 2027.** Unity 7 (on CoreCLR) is due early 2027 [U8]. UE6 early access is not expected before 2027 (rideo `research_notes/3D previz for AI video generation/consistency_editing_tools.md:182`).

## 1. Delivery into a web app

| Route | Status and limits | Cost, size and latency |
|---|---|---|
| UE Pixel Streaming 2 | Epic's signalling and web servers are a reference implementation. The matchmaker was deprecated in 5.5, and the SFU is experimental. Consumer NVIDIA GPUs allow 8 H.264 encoding sessions [E3]. Linux containers support NVIDIA only [E2]. It is built for one app per user (forum answer, likely) [E16]. | One GPU instance per concurrent user, e.g. AWS g6.xlarge (one L4) at about $0.805/h (likely) [E17], plus TURN relays for mobile and corporate networks [E3]. Epic publishes no latency figure; a vendor blog claims 70–140 ms within a region (uncertain) [E30]. |
| UE 5.9 Web (Wasm, WebGPU) | Experimental. Code-based projects only, on an engine built with Wasm support. Uses the "mobile deferred" renderer on desktop and "mobile forward" on phones. No Nanite, virtual shadow maps or hardware ray tracing. Heap of 4 GB by default; needs at least iOS 27 or Chromium 133 [E1]. Preview builds crashed past 2 GB (likely) [E19]. HTML5 export had been gone since 4.24 (likely) [E20]. | A shipped 5.9 web game: about 141 MB of Wasm plus 60 MB of data, 84 MB fetched on the first visit (likely) [E18]. |
| Unity 6.6+ Web | WebGPU is supported but opt-in; WebGL 2 stays the default and the fallback [U1]. The heap can grow to 16 GB; mobile needs a tuned initial size. Runs on iOS Safari 15+ and Android Chrome 58+ [U2]. | The default URP template builds to about 10.7 MB (Unity 6.0.23, likely) [U3]. It renders in the browser, as the desk's iframe contract does today (3D-Editor `docs/embedding.md:3-7`). |

## 2. Headless and server rendering

- **Unreal.**
  - Movie Render Queue (MRQ) runs from the command line as `UnrealEditor-Cmd … -game -LevelSequence … -MoviePipelineConfig …`. A single shot is the smallest unit that can be split across machines [E5].
  - Movie Render Graph is production-ready since 5.8 [E9], and 5.9's MCP server can start render jobs [E1].
  - World Depth and Motion Vectors come as post-process materials. Object IDs (Cryptomatte) are experimental and Editor-only, and there are no ambient-occlusion or subsurface passes [E4].
  - Packaged (runtime) builds can render, but without Object IDs [E7]. Normals would need a custom post-process material (my inference).
- **GPU.**
  - Epic's Linux runtime images support GPU acceleration on NVIDIA only [E2]. One user reports UE exiting on a CPU-only Vulkan driver (lavapipe) (uncertain) [E21]; I found no supported CPU-only path.
  - Epic staff recommend running the full Editor on render farms. They note a 2 min 34 s cold shader-compile stall that a warm shared cache (DDC) removes. The studio asking reported up to 121 film-quality frames a minute on a workstation [E8].
  - Development container images are about 22.6–24.9 GB compressed (third-party mirror, likely) [E22].
- **Unity.**
  - The `-nographics` flag starts no graphics device [U5].
  - The 6.7 Headless Editor in Docker "renders nothing" and needs a floating licence server. Personal and named-user licences don't work in containers [U6].
  - Recorder is Editor-only and the Editor can't be used for SaaS users [U4][U9]. A render service would therefore be a GPU Player build with its own frame capture (my inference).
- **Baseline.** The 3D-Editor renders a 2 s 720p draft shot in 16.2 s on 4 CPU cores (3D-Editor `docs/video-export.md:246,262`). rideo stages one scene at a time because the 3D-Editor renders one export at a time (rideo `docs/design/previz.md:78`). No public benchmark covers short clay shots on either engine, so it would have to be measured.

## 3. Automation

- **Unreal.**
  - Python runs only in the Editor: not in Play-in-Editor, standalone or packaged builds [E6].
  - Remote Control (Beta) serves HTTP and WebSocket. It is off in packaged and `-game` builds unless enabled with command-line flags [E10].
  - Unreal MCP (Experimental) runs inside the Editor on 127.0.0.1:8000, has no authentication and "isn't designed for remote use" [E13]. 5.9 adds production toolsets and Python/MCP support for Sequencer [E1].
  - These tools serve one developer's agent, not a multi-tenant service.
- **Unity.**
  - Batch mode runs static C# methods through `-executeMethod` [U5].
  - Unity deprecated the MCP server inside the Editor in favour of the Unity CLI (`unity mcp`, `unity command`, `unity eval`) [U7].
  - Headless automation, AI agents included, is covered by a separate Unity Build Server subscription, which the free Personal plan cannot use [U9].

## 4. Engine features against the desk's needs

- **Unreal.**
  - Sequencer with GaiA [E1].
  - Motion Matching with the Game Animation Sample; its 5.8 update added multi-character matching and physics (likely) [E14]. Motion matching is also rebuilt on the experimental Unreal Animation Framework [E1].
  - Mover is still Experimental; the Character Movement Component stays alongside it [E24].
  - 5.8 brought IK Retargeter foot definitions and override sets, Mesh to MetaHuman, and an experimental MetaHuman Crowd [E9].
  - MetaHumans may be used in other engines since June 2025 (likely) [E25].
- **Unity.**
  - Timeline, Cinemachine 3.1.8, Humanoid retargeting and Animation Rigging 1.4.1 (IK and aim constraints) [U11].
  - No first-party motion matching: Kinematica stopped at preview 0.8 (likely) [U12].
- **Neither** turns shot words into blocking, applies rules of camera grammar or checks limbs for clipping.

## 5. Licensing for a SaaS that renders on its servers

- **UE 5.9 EULA (10 Dec 2026, likely)** [E12]:
  - The company-revenue threshold for seat licences rose from $1M to $10M.
  - No seat is needed while a user only makes rendered video or images ("Linear Products").
  - Royalties are unchanged: 5% after a product's first $1M.
- **Earlier EULA text** [E11]:
  - "Distribute" includes making a Product's functionality available on a network.
  - Products that contain Engine Tools may go only to other licensees.
  - GPL code may not be combined with the engine.
  - So a desk that users edit would have to be a packaged runtime and may owe royalties. This needs a legal review.
- **AI-related clauses.**
  - Epic reportedly removed its generative-AI-input clause and its MetaHuman AI clause on 30 Oct 2026 (likely) [E12][E26].
  - Fab Standard-licensed content may be used in any engine (likely) [E27].
  - Assets tagged NoAI may not be used as AI "(training) inputs", and the exact wording is disputed (uncertain) [E28].
- **Unity.**
  - Personal is "for gaming and entertainment applications only" and limited to $200K of revenue or funding. Pro costs $2,310 per seat per year. The Industry plan is required outside games and entertainment above $1M [U13].
  - The Editor licence's SaaS clause (§2.1) applies [U9].
  - The Asset Store EULA (4 Dec 2024, §2.2.1.1 c and g) forbids, without authorization, monetizing assets in products whose main purpose is user-generated content, and using assets as inputs to AI models [U10].

## 6. Previz tools built on engines

- **Cine Tracer:** one cinematographer, tutored by Epic, used Blueprints and went from no engine knowledge to a commercial early release in under a year. It is a desktop app with game controls (WASD, gamepad) that a person drives [E23].
- **The Third Floor** added Unreal to its Maya-based previs (2019, likely) [E29].
- **What made them quick to build:** a person operates them interactively. None is a headless, LLM-driven, multi-tenant service like rideo's.

## 7. Effort for a TypeScript team (my estimates)

rideo uses nine desk calls (rideo `packages/server/src/desk/api.ts:217-297`), so swapping the backend is contained. The cost is the desk itself:
- 54k lines of TypeScript;
- an 8,504-line previz test file with 181 tests (3D-Editor `packages/core/test/desk-brief-previz.test.ts`);
- 280 of the 291 commits on main since 28 Nov touched desk code or docs (git log).

| Route | Main work | Estimate |
|---|---|---|
| Engine as renderer only (the TypeScript desk exports keyed poses and cameras) | Importer, GPU render workers, matching the current passes, NVIDIA Docker images | 2–4 engineer-months plus an engine specialist |
| Full desk in Unity | C# port, a Web build inside the iframe, a Player-based render service, Pro, Build Server and floating licences, the Unity 7 migration | 9–18 engineer-months |
| Full desk in Unreal | C++/Blueprint rewrite (the GPL code can't be linked in), an Editor render farm or a runtime build with Pixel Streaming, engine source builds, UE6 | 12–24 engineer-months |

**Verdict:** for quick use, neither engine beats continuing the TypeScript desk. Their strengths (lighting, MetaHumans, motion libraries) don't touch the gaps rideo measured: staging, limb contact and continuity. Two time-boxed tests are worth running:
- Kimodo-style motion from key poses inside the existing desk.
- Only if richer reference renders become a goal, one UE 5.9 runtime render worker on an L4 GPU, to measure latency and cost per shot.

## Sources (accessed 14 Dec 2026)

Epic docs are at https://dev.epicgames.com/documentation/en-us/unreal-engine/ plus the slug below (version 5.9 unless noted):
- E1 unreal-engine-5-9-release-notes (5.9 shipped 10 Dec 2026)
- E2 overview-of-containers-in-unreal-engine and known-limitations-of-containers-in-unreal-engine
- E3 hosting-and-networking-guide-for-pixel-streaming-in-unreal-engine
- E4 cinematic-render-passes-in-unreal-engine
- E5 using-command-line-rendering-with-move-render-queue-in-unreal-engine
- E6 scripting-the-unreal-editor-using-python
- E7 movie-render-queue-in-runtime-in-unreal-engine
- E9 unreal-engine-5-8-release-notes?application_version=5.8
- E10 remote-control-for-unreal-engine
- E13 unreal-mcp-in-unreal-editor
- E24 mover-in-unreal-engine

Other sources:
- E8 Epic Pro Support thread, Sep 2026: https://forums.unrealengine.com/t/the-significant-difference-in-rendering-efficiency-between-frontend-and-backend-as-well-as-issues-related-to-multi-gpu-rendering/2848007
- E11 pre-5.9 UE EULA PDF (undated): https://d7umqicpi7263.cloudfront.net/eula/product/81d9bbf0-e657-4e9a-851b-e36a23ebd8fb/a0096884-33fd-48d1-812d-fee466b31ead.pdf
- E12 GamingOnLinux, 11 Dec 2026: https://www.gamingonlinux.com/2026/12/epic-games-get-more-generous-with-the-new-unreal-engine-5-9-eula/ and Epic's change log https://www.unrealengine.com/eula-change-log/unreal (search extract only; the page blocks automated fetching)
- E14 https://www.unrealengine.com/tech-blog/download-the-latest-game-animation-sample-project-now-updated-for-ue-5-8 (12 Aug 2026, search extract)
- E15 https://huggingface.co/nvidia/Kimodo-SOMA-SEED-v1.1 (search extract)
- E16 https://forums.unrealengine.com/t/using-pixel-streaming-2-for-web-service-client-isolation-and-performance-questions/2496269 (May 2025)
- E17 https://instances.vantage.sh/aws/ec2/g6.xlarge?region=us-east-1
- E18 https://vbgnt.com/blog/unreal-engine-5-9-web-builds/ (12 Nov 2026)
- E19 https://indietooling.com/posts/unreal-5-9-preview-web-export (10 Nov 2026)
- E20 https://thenewstack.io/a-new-tool-for-unreal-engine-developers-to-export-to-the-web/
- E21 https://forums.unrealengine.com/t/running-unreal-editor-game-or-unreal-client-in-a-linux-container/2656254
- E22 https://hub.docker.com/r/wukakuki/unreal-engine/tags
- E23 https://beforesandafters.com/2019/06/14/cine-tracer-the-game-thats-also-a-tool-for-real-time-cinematography-simulation/
- E25 https://www.cgchannel.com/2025/06/you-can-now-sell-metahumans-or-use-them-in-unity-or-godot/
- E26 https://www.gamedeveloper.com/programming/epic-is-updating-the-eula-to-allow-ai-training-on-outputs-from-unreal-engine-and-metahuman (27 Oct 2026)
- E27 https://forums.unrealengine.com/t/megascans-update-march-2025/2419561
- E28 https://forums.unrealengine.com/t/noai-content-inputs-or-training-inputs/2838630
- E29 https://www.cgw.com/Press-Center/Web-Exclusives/2019/Third-Floor-At-the-Forefront-of-Real-Time-Vis.aspx
- E30 https://game-ace.com/blog/unreal-engine-pixel-streaming/
- U1 https://discussions.unity.com/t/webgpu-out-of-experimental-in-unity-6-6/1734694 (24 Aug 2026)
- U2 https://docs.unity3d.com/6000.6/Documentation/Manual/webgl-memory.html and webgl-browsercompatibility.html
- U3 https://gist.github.com/aras-p/740c2d4f9977ce92b7de72b1394dd365
- U4 https://docs.unity3d.com/Packages/com.unity.recorder@5.1/manual/index.html (Recorder 5.1.8)
- U5 https://docs.unity3d.com/6000.6/Documentation/Manual/EditorCommandLineArguments.html
- U6 https://docs.unity.com/en-us/engine/6000.7/manual/building-and-publishing/docker/introduction
- U7 https://docs.unity.com/en-us/unity-cli/replace-mcp-server-unity-cli (6 Nov 2026)
- U8 https://unity.com/blog/unity-6.7-lts-is-now-available (9 Dec 2026)
- U9 https://unity.com/legal/editor-terms-of-service/software (16 Nov 2026)
- U10 https://unity.com/legal/as-terms (4 Dec 2024)
- U11 https://docs.unity3d.com/Packages/com.unity.cinemachine@3.1/manual/index.html, com.unity.animation.rigging@1.4, and the 6000.7 manual page Retargeting.html
- U12 https://docs.unity3d.com/Packages/com.unity.kinematica@0.8/manual/index
- U13 https://unity.com/products

## Key facts

- [verified] UE 5.9 (shipped 10 Dec 2026) adds an experimental Web target (Wasm + WebGPU). Limits: code-based projects only, an engine built with Wasm platform support, 'mobile deferred' and 'mobile forward' renderers, no Nanite, virtual shadow maps or hardware ray tracing, a 4 GB heap by default, and a minimum of iOS 27 or Chromium 133. — https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes (UE 5.9 release notes)
- [verified] UE 5.9's GaiA plugin (Experimental) generates Sequencer animation from a spline, a text style or key poses at given frames. NVIDIA Kimodo is the first generator. — https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes (UE 5.9)
- [likely] Kimodo's code is Apache-2.0. The SOMA-SEED v1.1 and G1-RP checkpoints use the NVIDIA Open Model License (commercial use allowed); SMPLX-RP-v1 is under a research-only licence. — https://huggingface.co/nvidia/Kimodo-SOMA-SEED-v1.1 and https://huggingface.co/nvidia/Kimodo-SMPLX-RP-v1 (model cards, via search extract, 2026)
- [verified] Pixel Streaming's signalling and web servers are a reference implementation. The matchmaker was deprecated in UE 5.5, so scaling is self-built. The SFU is experimental. Consumer NVIDIA GPUs often allow only 8 hardware encoding sessions, and Pixel Streaming 2 moves streams beyond the 8th to software encoders. — https://dev.epicgames.com/documentation/en-us/unreal-engine/hosting-and-networking-guide-for-pixel-streaming-in-unreal-engine (5.9 docs)
- [verified] Epic's Linux runtime and Pixel Streaming container images support GPU acceleration only on NVIDIA GPUs. — https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-containers-in-unreal-engine and known-limitations-of-containers-in-unreal-engine (5.9 docs)
- [verified] The Movie Render Queue Object IDs (Cryptomatte) pass is experimental, Editor-only and unusable in shipping builds. World Depth and Motion Vectors are post-process materials. AO and SSS passes are unavailable. — https://dev.epicgames.com/documentation/en-us/unreal-engine/cinematic-render-passes-in-unreal-engine (5.9 docs)
- [verified] Movie Render Queue can render in packaged runtime builds, but Object ID passes are unavailable there. — https://dev.epicgames.com/documentation/en-us/unreal-engine/movie-render-queue-in-runtime-in-unreal-engine (5.9 docs)
- [verified] Unreal's Python environment is available only in the Unreal Editor: not in Play-in-Editor, standalone game or cooked builds. — https://dev.epicgames.com/documentation/en-us/unreal-engine/scripting-the-unreal-editor-using-python (5.9 docs)
- [verified] Unreal MCP (Experimental) is embedded in the Editor and auto-starts on http://127.0.0.1:8000/mcp. It has no authentication layer and is not designed for remote use. — https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-mcp-in-unreal-editor (5.9 docs)
- [verified] Epic staff recommend launching the full Editor for Movie Render Queue on render farms. A 2 min 34 s cold shader-compile stall (BlockOnAllShaderMapCompletion) disappears when shaders are already in a shared DDC. — https://forums.unrealengine.com/t/the-significant-difference-in-rendering-efficiency-between-frontend-and-backend-as-well-as-issues-related-to-multi-gpu-rendering/2848007 (Epic Pro Support, Sep 2026)
- [likely] The UE 5.9 EULA (10 Dec 2026) raises the company-revenue threshold for seat licences from $1M to $10M. No seat is needed for users who only make Linear Products (rendered video or images). Royalties are unchanged: 5% after a product's first $1M of lifetime gross revenue. — https://www.gamingonlinux.com/2026/12/epic-games-get-more-generous-with-the-new-unreal-engine-5-9-eula/ (11 Dec 2026) and Epic EULA change log (search extract; the page blocked automated fetching)
- [likely] In the pre-5.9 EULA text, 'Distribute' includes making a Product's functionality available on a network. Products that contain Engine Tools may go only to other licensees. Combining engine code with GPL code is prohibited. — https://d7umqicpi7263.cloudfront.net/eula/product/81d9bbf0-e657-4e9a-851b-e36a23ebd8fb/a0096884-33fd-48d1-812d-fee466b31ead.pdf (undated, pre-5.9 EULA PDF)
- [likely] Epic's EULA change log lists an update on 30 Oct 2026 that removes the restrictions on using the Licensed Technology as generative-AI training or prompt input, and on using MetaHuman characters with AI. — Epic EULA change log via search extract; https://www.gamedeveloper.com/programming/epic-is-updating-the-eula-to-allow-ai-training-on-outputs-from-unreal-engine-and-metahuman (27 Oct 2026, reports the plan)
- [verified] From Unity 6.6, WebGPU is a fully supported Web graphics API. It is opt-in: WebGL 2 stays the default and the fallback. — https://discussions.unity.com/t/webgpu-out-of-experimental-in-unity-6-6/1734694 (Unity Web Graphics team, 24 Aug 2026)
- [verified] The Unity Web heap can grow up to 16 GB, set by Maximum Memory Size. Supported mobile browsers are iOS Safari 15+ and Android Chrome 58+. — https://docs.unity3d.com/6000.6/Documentation/Manual/webgl-memory.html and webgl-browsercompatibility.html (Unity 6.6 manual)
- [verified] Unity Recorder works only in the Unity Editor in Play mode, not in standalone Players or builds. — https://docs.unity3d.com/Packages/com.unity.recorder@5.1/manual/index.html (Recorder 5.1.8)
- [verified] The Unity 6.7 Headless Editor in Docker uses a null graphics device and renders nothing. It needs a licence from a floating licence server; Personal, named-user and serial licences are not supported in containers. — https://docs.unity.com/en-us/engine/6000.7/manual/building-and-publishing/docker/introduction (Unity 6.7 manual)
- [verified] Unity Editor Software Terms §2.1 forbid making the Editor's functionality available, or processing data with the Editor, for End Users through SaaS or hosting without a separate grant from Unity. — https://unity.com/legal/editor-terms-of-service/software (last updated 16 Nov 2026)
- [verified] Unity Asset Store EULA §2.2.1.1 forbids, without authorization, monetizing an Asset in a product whose primary purpose is creating user-generated content (c). It also forbids using Assets as inputs for AI or machine-learning model programs without consent (g). — https://unity.com/legal/as-terms (last updated 4 Dec 2024)
- [verified] Unity's plans: Personal is free but 'for gaming and entertainment applications only'. Pro ($2,310 per seat per year) is required above $200K of revenue or funding, and Enterprise above $25M. Industry is required for applications outside games and entertainment when total finances exceed $1M. — https://unity.com/products (Dec 2026)
- [verified] Unity deprecated the MCP server in its in-Editor AI assistant package. The Unity CLI's 'unity mcp' replaces it, and 'unity command' and 'unity eval' drive the Editor directly. — https://docs.unity.com/en-us/unity-cli/replace-mcp-server-unity-cli (last updated 6 Nov 2026)
- [verified] Unity 6.7 LTS was released on 9 Dec 2026. Unity 7, on CoreCLR, arrives in early 2027. — https://unity.com/blog/unity-6.7-lts-is-now-available (9 Dec 2026)
- [verified] Mover is still Experimental in UE 5.9, and Epic will keep supporting the Character Movement Component. — https://dev.epicgames.com/documentation/en-us/unreal-engine/mover-in-unreal-engine (5.9 docs)
- [verified] Cine Tracer was built in Unreal by one cinematographer with Epic's one-on-one tutoring and Blueprints. It went from no engine knowledge to a commercial early release in under a year. — https://beforesandafters.com/2019/06/14/cine-tracer-the-game-thats-also-a-tool-for-real-time-cinematography-simulation/ (14 Jun 2019)
- [verified] The 3D-Editor is licensed GPL-3.0-only. — 3D-Editor/package.json:6
- [verified] The 3D-Editor's desk is 54,206 lines of TypeScript. Its previz test file has 8,504 lines and 181 tests. 280 of the 291 commits on main since 2026-11-28 touch desk code or the desk doc. — 3D-Editor/packages/core/src/desk (wc -l); 3D-Editor/packages/core/test/desk-brief-previz.test.ts; git log on main
- [verified] rideo talks to the desk through nine calls: create/delete project, desk_stage_brief, desk.export_rideo_blocking, desk_shot_results, desk_state_export/import, export_video and export_status. — packages/server/src/desk/api.ts:217-297
- [verified] The 3D-Editor's CPU rasterizer exports a 48-frame 1280x720 draft shot in 16.2 s using 4 render processes. — 3D-Editor/docs/video-export.md:246,262
- [verified] 73 rounds held the hiking film's previz review near 6/10. Takes re-rendered from the previz scored 4.7 against 5.8 in one review, and level in three watches. — docs/improvements.md:625-627
- [likely] AWS g6.xlarge (one NVIDIA L4) costs about $0.805/h on demand in us-east-1. — https://instances.vantage.sh/aws/ec2/g6.xlarge?region=us-east-1 (aggregator, via search)
- [likely] Unreal dev-slim container images are about 22.6 GB (5.7.3) and 24.9 GB (5.8.0) compressed. — https://hub.docker.com/r/wukakuki/unreal-engine/tags (third-party mirror, via search)
- [likely] A shipped UE 5.9 web game is about 141 MB of Wasm plus 60 MB of data; the browser fetched 84 MB on the first visit. — https://vbgnt.com/blog/unreal-engine-5-9-web-builds/ (updated 12 Nov 2026)

## Open questions

- Exact current wording of the UE 5.9 EULA: Epic's EULA, change-log and announcement pages blocked automated fetching, so the 'Linear Products' seat exception, any limits on running the Editor on our own servers for users, and whether a desk served to paying SaaS users is royalty-bearing (and on what revenue) need reading by a person and a legal review.
- Does Epic's reported 30 Oct 2026 removal of the generative-AI clauses cover sending renders of Fab, Megascans or MetaHuman content to third-party video models as references? How far do NoAI-tagged assets reach ('inputs' or 'training inputs')?
- Does Unity's Asset Store EULA §2.2.1.1(g), 'inputs for AI model programs', cover previz renders of Asset Store characters sent to video models? Would rideo count as 'entertainment' (Personal/Pro) or 'Industry' under Unity's plans?
- No public benchmark exists for latency and cost per short clay shot with a warm UE 5.9 runtime render worker or a Unity GPU Player on one L4, against the 3D-Editor's CPU renderer (16.2 s for a 2 s 720p draft shot). It would have to be measured.
- Is the UE 5.9 web target usable on iOS (iOS 27 minimum) for a light previz desk, and has the preview crash past 2 GB of memory been fixed in 5.9 stable?
- Can a Unity 6.7 Linux Player render on a GPU in a container without an X server (headless Vulkan or EGL), or is Xvfb still needed?
- Are UE's Physics Control (powered ragdoll) and the Game Animation Sample's 5.8 physics features production-ready, and how far does motion matching on the experimental Unreal Animation Framework go in 5.9?
- Can Kimodo, or GaiA-style generation, be wired into the existing TypeScript desk under the checkpoint licences, and through the gateway route that rideo's rules require for AI calls?
