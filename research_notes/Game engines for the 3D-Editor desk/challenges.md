# Game engines for the 3D-Editor desk: challenges (as of 2026-12-14)

Research note for [Game engines for the 3D-Editor desk](../../reports/Game%20engines%20for%20the%203D-Editor%20desk.md), written on 2026-12-14 against rideo `feb6949` and the 3D-Editor `6805509`. Facts are marked verified, likely or uncertain; each note says how it cites paths. The fact-check and the devil's advocate that tested the conclusions are in [challenges.md](challenges.md).

The judges and challengers cite the five research notes by their working names: **rideo-needs** is [rideo_needs.md](rideo_needs.md), **3de-inventory** [desk_engine_inventory.md](desk_engine_inventory.md), **native-engines** [unreal_and_unity.md](unreal_and_unity.md), **web-engines-motion** [web_engines_and_motion.md](web_engines_and_motion.md) and **ai-previz-practice** [ai_previz_practice.md](ai_previz_practice.md). Benchmarks and spikes are in [benchmarks.md](benchmarks.md).

**Corrections from the report's checks.** The report's own checks, against Epic's pages and rideo's code on 2026-12-14, found that some corrections below were themselves wrong. The fact-check's issue 9 and its correction of the UE 5.9 web target ("a hard 4 GB cap", "needs a source build") do not hold: Epic's packaging guide accepts the Launcher (installed) build from Preview 1 on, or a source build, and the release notes put the 4 GB heap on the default link mode (MEMORY64=2), the one Safari and iOS can run. The same guide requires cross-origin isolation headers on the page ([packaging guide](https://dev.epicgames.com/documentation/en-us/unreal-engine/packaging-your-project-for-webassembly); [release notes](https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-engine-5-9-release-notes)). Epic's hosting guide recommends a new Pixel Streaming instance whenever a user connects and does not say whether instances share a GPU. In the devil's advocate's plan, the $45-60 for the A/B was not derived: at rideo's prices (HappyWan $0.20 a second at 1080P, an input video's seconds too), 12 takes of 20-30 s cost about $72-108 with arm B's reference video ([ai-gateway.md](../../docs/design/ai-gateway.md#video-models)). The dash played as a stroll is not placed in scenes 8-10; the signpost is in scene 1. Its "frames, takes and prompts already ignore the previz" holds for the clips only: the review's shot rewrites and the staged lens and move reach the prompts (rideo packages/server/src/jobs/handlers/previz.ts:674-690).
Two agents attacked the judges' recommendation (see [options_and_scores.md](options_and_scores.md)). The fact-check re-checked every number against the repositories and the web; the devil's advocate built the strongest case against the plan. The report takes the engine verdict from the judges and the plan from the devil's advocate, whose premises were checked again against rideo's code before the report was written.

## The fact-check

Task: verify each load-bearing claim; mark it correct, wrong, partly correct or unverifiable, with the correction and the source.

**Does the judges' recommendation survive?** Yes.

### Strongest counterargument

Several of the arguments against game engines are weaker than the judges say.
- UE's GPL restriction covers combining or distributing engine code with copyleft code. A UE 5.9 render worker that only reads glTF exported by the separate GPL desk is arguably not "combined", and the 3D-Editor's owners chose its licence themselves.
- UE 5.9 reportedly needs no seat licence for linear renders, with the company threshold for seats raised to $10M (secondary source only).
- Pixel Streaming instances can share a GPU.
- Unity's SaaS clause (§2.1) binds the Editor, not a Player build.
- Babylon.js 9.39 (Apache-2.0) already ships the mechanics the desk is writing by hand: a character controller, Havok constraints, glTF skins and retargeting.
- "No measured need" rests on 3 scenes with 3 watches each. One cut's watches differ by up to 1.0, and paired arm differences changed sign from scene to scene (rideo docs/design/previz.md:500-502). That is too noisy to prove that better motion or renders cannot help.

None of this creates a measured need for an engine, though:
- Babylon has no server renderer: NullEngine "does not produce any rendering". The CPU render path and the ~41k lines coupled to the document model would still have to be ported.
- The renderer-only Unreal worker would still need NVIDIA-only Linux GPU images and an engine specialist. It would buy richer renders that hosted, RGB-only video models have not been shown to use.

So the counterargument supports better measurement and borrowing libraries, which O7 already does. It does not support switching engines.

### Issues

#### 1. Weakens

The plan says per-frame limb checks reach rideo's blocking loop with no rideo change. That holds only under two conditions. First, the new issues must be severity 'error': rideo tells the blocking model every error but only three named warnings. Second, their fix must be omitted or keep rideo's {castId, dx, dz, part} shape. The engineering plan's fix data carrying 'limb, frames, depth' would be dropped silently on the MCP path. On the iframe path, rideo's zod schema for the desk's result message would reject it.

**Evidence.** rideo packages/shared/src/previz/index.ts:302 (BLOCKING_WARNINGS = plan_mismatch, actors_overlap, subjects_merged), :319 and :342 (severity === 'error' || BLOCKING_WARNINGS), :343 (DeskIssueFixSchema.safeParse, failures skipped); packages/shared/src/schemas/desk.ts:376-381 (fix = {castId, dx, dz, part}), :400-406 (issues[].fix: DeskIssueFixSchema.optional()), :591-600 (DeskResultMessageSchema.shots uses DeskShotResultSchema).

#### 2. Weakens

Several staging-loop figures have no primary source in either repository: the 13-37 min staging per scene, 2-2.5 h per round, and rounds r23-r73 staying at 5.6-6.3. They appear only in rideo's research report, which cites 'director-desk-stage' and a 'measurement log' that are not in the repo. The product judge's step 3 uses '13-37 min of staging' as its success baseline. The 8-10 min render per scene and 'near 6/10 over 73 rounds' are documented.

**Evidence.** rideo reports/3D previz for AI video generation.md:123 (only occurrence); a grep of research_notes, reports and docs finds no such log; documented figures at docs/design/first-pass.md:1626 and docs/improvements.md:625-627. The metrics to measure it exist at packages/server/src/metrics.ts:330,336,348.

#### 3. Minor

The commit-volume figures mix gross and net counts. The 3de-inventory gives '+36,881/-802' (net diff) but splits it as '20,705 source, 16,829 tests, 3,494 docs', which sums to 41,028: the per-commit gross additions. The product judge's '+20.7k source' is gross; net source growth is about +17.7k.

**Evidence.** the 3D-Editor repository: git diff --numstat 1cac5ac HEAD gives +36,881/-802 (source +18,354/-618, tests +16,477/-48, docs +2,050/-136); git log --numstat 1cac5ac..HEAD gives +41,028/-4,949 (source 20,705, tests 16,829, docs 3,494).

#### 4. Minor

The shared context says '284 commits since 2026-11-28'. The 284 commits are 1cac5ac..HEAD, which runs from 2026-12-01 to 2026-12-10. Counting from 2026-11-28 gives 291.

**Evidence.** git rev-list --count 1cac5ac..HEAD = 284; git rev-list --count --since=2026-11-28 HEAD = 291; 1cac5ac is dated 2026-11-28 23:38 +0000.

#### 5. Minor

'Pixel Streaming needs a GPU per user' is overstated. Epic's 5.9 hosting guide does not say it. Each stream needs a GPU-rendered app instance, and instances can share a GPU within VRAM and encoder limits; Pixel Streaming 2 moves streams past the 8th to software encoders. Cost still scales with concurrent users.

**Evidence.** https://dev.epicgames.com/documentation/en-us/unreal-engine/hosting-and-networking-guide-for-pixel-streaming-in-unreal-engine (UE 5.9 docs, read 2026-12-14).

#### 6. Minor

The licence objections to engines are partly overstated.
- UE's restriction targets combining the Licensed Technology with GPL-type code, not separate processes that exchange files. The 3D-Editor's GPL-3.0-only licence is its owners' choice.
- Unity §2.1 bars the Editor (and so Recorder) for SaaS end users, not a Player build.
The engine options still lose on verified grounds: NVIDIA-only Linux images, no measured need, and the port size.

**Evidence.** Search extracts of Epic's EULA pages and the publishing EULA v15 PDF (GPL listed as a non-compatible licence); https://unity.com/legal/editor-terms-of-service/software §2.1 (16 Nov 2026). Epic's EULA page itself could not be fetched in this session.

#### 7. Minor

'Godot web needs COOP and COEP' applies only to threaded exports. Single-threaded export is the default since 4.3 and runs without cross-origin isolation.

**Evidence.** https://docs.godotengine.org/en/4.8/tutorials/export/exporting_for_web.html (Godot 4.8 docs).

#### 8. Minor

The determinism evidence for Rapier and Jolt covers V8 only (Node 22.23.5 and HeadlessChrome 158), on x86-64. Safari (JavaScriptCore), Firefox and arm64 are untested, and whether the npm Jolt build sets its cross-platform-determinism flag is unknown. Server staging and the golden tests run in Node, where the hashes reproduce.

**Evidence.** My re-run of the engineering judge's spike ([benchmarks.md](benchmarks.md)) gave the same hashes 42c17c8c, e494c75b, a303f73f and 5c17f0d5 as its saved Chrome page and worker results (crossOriginIsolated false). https://rapier.rs/docs/user_guides/javascript/determinism: same version and inputs, Math.sin/cos excluded.

#### 9. Minor

The UE 5.9 web heap is a hard 4 GB cap (32-bit memory layout), not a 4 GB default. The web target also needs a source build and a C++ project.

**Evidence.** https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-engine-5-9-release-notes ('capping the heap at 4 GB'); Epic's 5.9 announcement (search extract).

#### 10. Minor

Per the product judge, rideo can get each shot's sun side today. It can, but only as text: the 'Light: …' sentence in desk_shot_results' line, which rideo already parses. It is not a structured field. Also, render_image's server rasterizer draws no shadows, so a still that shows the sun's side needs the CPU path tracer.

**Evidence.** 3D-Editor packages/core/src/desk/checks.ts:251 (parts.push(`Light: ${light}.`)); rideo packages/shared/src/prompt/index.ts:629-634; 3D-Editor docs/mcp.md render engines section ('The server's software rasterizer draws no shadows').

### Fact checks

- **Partly:** The 3D-Editor got 284 commits on main since 2026-11-28, about 28 a day.
  **Correction:** 284 commits are in 1cac5ac..HEAD, which runs from 2026-12-01 to 2026-12-10 (28.4 a day). Counting from 2026-11-28 gives 291.
  **Source:** the 3D-Editor repository @ 6805509: git rev-list --count 1cac5ac..HEAD = 284; git rev-list --count --since=2026-11-28 HEAD = 291 (verified)

- **Partly:** The 284 commits add 36,881 lines and remove 802: 20,705 source, 16,829 tests, 3,494 docs ('+20.7k source and +16.8k test lines in ten days').
  **Correction:** The net diff is +36,881/-802, split as source +18,354/-618, tests +16,477/-48, docs +2,050/-136. The 20,705/16,829/3,494 split is the gross per-commit additions, which total +41,028/-4,949.
  **Source:** git diff --numstat 1cac5ac HEAD and git log --numstat 1cac5ac..HEAD in the 3D-Editor repository (verified)

- **Correct:** The desk core is 54,206 lines in 90 files, up from 38,765 in ten days. words.ts grew from 769 to 2,785 lines and has 73 regex parsers.
  **Correction:** All counts verified. words.ts has 84 exports: 73 functions (most read words with regexes) and 11 constants.
  **Source:** wc -l packages/core/src/desk/**/*.ts; git show 1cac5ac:packages/core/src/desk/...; packages/core/src/desk/brief/words.ts (verified)

- **Correct:** 149 of 284 commit messages cite the hiking film and 245 cite a review round. 268 of the 291 commit subjects since 28 Nov name the desk, and 280 of 291 commits touch desk code or its doc.
  **Correction:** None.
  **Source:** git log --format=%B 1cac5ac..HEAD; git log --since=2026-11-28 -- packages/core/src/desk docs/director-desk.md (verified)

- **Correct:** The desk tests total 42,638 lines in 67 files. desk-brief-previz.test.ts has 8,504 lines and 181 tests.
  **Correction:** None.
  **Source:** wc -l 3D-Editor/packages/core/test/desk*.test.ts; grep of it( and test( in desk-brief-previz.test.ts (verified)

- **Correct:** The 3D-Editor is GPL-3.0-only and rideo is MIT. The core has no three.js dependency, so three-mesh-bvh would add three to it.
  **Correction:** None. three-mesh-bvh 0.10.1 lists three >=0.159.0 as a peer dependency.
  **Source:** 3D-Editor/package.json:6; packages/core/package.json:6,17-25; README.md:104-106; registry.npmjs.org/three-mesh-bvh/latest (read 2026-12-14) (verified)

- **Correct:** New rideo projects run the desk stage, but draw frames without the previz (frameGuide 'off'), animate takes from frames (takes 'frame') and send no desk facts. Each scene is one master take from a locked camera.
  **Correction:** None. Desk facts and previz posters were turned off for new projects on 2026-12-11.
  **Source:** rideo packages/server/src/domain/projects.ts:94-104,114; packages/shared/src/schemas/project.ts:167; docs/improvements.md:708 (verified)

- **Correct:** No previz route moved the scene review: V 5.79, B 5.75, C 5.80, D 5.57. Loose frames won the storyboard review 6.43 vs 6.00. Continuity accounts for 163 of 544 issues. The light flipped 0.9-1.8 times per watch with the light sentence and 1.0-1.3 without.
  **Correction:** None.
  **Source:** rideo docs/design/previz.md:492-508,514 (verified)

- **Correct:** 73 staging rounds held the previz review near 6/10. Re-rendered takes scored 4.7 against 5.8 in one review.
  **Correction:** Same document: the gap was level over three watches on three scenes.
  **Source:** rideo docs/improvements.md:625-627 (verified)

- **Unverifiable:** Rounds r23-r73 took 2-2.5 h each and stayed at 5.6-6.3. Staging one scene took 13-37 min.
  **Correction:** These figures appear only in rideo's report, which cites 'director-desk-stage' and a 'measurement log' that are not in either repo. Read rideo_previz_stage_seconds and rideo_desk_api_call_seconds before using them as baselines.
  **Source:** rideo reports/3D previz for AI video generation.md:123; no matching file in research_notes, reports or docs; metrics at packages/server/src/metrics.ts:330,336,348

- **Correct:** A probe found 48 runs of a limb inside a set piece or another body, in 8 of 11 scenes. The desk reported none, 13 fell between its samples, and the probe used 18 s of CPU. Contact problems were about 21 of 644 previz issues (8 of 102 criticals).
  **Correction:** None. The probe is dated 2026-12-10.
  **Source:** rideo docs/design/previz.md:466-476; docs/improvements.md:645-654 (verified)

- **Correct:** The desk checks bodies, not limbs, at a shot's first, middle and last frames. Walks go straight and actors are keyed, with no joints. Staging takes 0.1-0.4 s for 2 shots, 8 s for 60 and 34 s for 200.
  **Correction:** None. 20 shots took 1.3 s, on a shared 4-core machine.
  **Source:** 3D-Editor docs/director-desk.md:2826-2834, 2874-2876 (verified)

- **Correct:** A desk render takes 8-10 min per scene. The CPU rasterizer exports a 48-frame 720p draft shot in 16.2 s on 4 processes, one export at a time. The 3D-Editor container has no GPU, and rideo's desk lane is 1.
  **Correction:** None.
  **Source:** rideo docs/design/first-pass.md:1626; 3D-Editor docs/video-export.md:262 and docs/mcp.md (export_video limits row); rideo docker-compose.yml:45-61; packages/server/src/config.ts:614-615 (verified)

- **Partly:** rideo reads check codes as strings and passes every desk error to its blocking model, so new limb-check codes need no rideo or protocol change.
  **Correction:** This holds only if the new issues are severity 'error'; rideo forwards just three named warnings. Their fix must be omitted or keep the {castId, dx, dz, part} shape. Any other fix shape is dropped on the MCP path and fails rideo's DeskResultMessageSchema on the iframe path.
  **Source:** rideo packages/shared/src/previz/index.ts:302,319,342-344; packages/shared/src/schemas/desk.ts:376-381,400-406,591-600; packages/server/src/desk/api.ts:84,93 (verified)

- **Correct:** The desk's CSP lets wasm run, and the desk never needs SharedArrayBuffer. Rapier 0.21 and Jolt 1.1.2 gave bit-identical results in Node 22.23 and Chrome 158, in a page and a worker, without isolation.
  **Correction:** Correct within scope. The CSP is only frame-ancestors, with no script-src. My Node re-run reproduced the hashes saved from Chrome. Both runtimes are V8 on x86-64; Safari, Firefox and arm64 are untested.
  **Source:** 3D-Editor apps/server/src/desk-embed.ts:163; docs/embedding.md:32-36; [benchmarks.md](benchmarks.md) and my re-run; https://rapier.rs/docs/user_guides/javascript/determinism (read 2026-12-14)

- **Correct:** Library versions and licences: Rapier compat 0.21.0 (Apache-2.0), Jolt 1.1.2 (MIT), recast-navigation 0.44.0 (MIT), three-mesh-bvh 0.10.1 (MIT), @babylonjs/havok 1.3.14 (MIT). All are GPL-3-compatible.
  **Correction:** None. The latest @babylonjs/core is 9.39.0 (Apache-2.0); the inventory read the 9.18.0 typings. Apache-2.0 is GPLv3-compatible but not GPLv2-compatible.
  **Source:** registry.npmjs.org/<pkg>/latest (read 2026-12-14); gnu.org licence list and apache.org/licenses/GPL-compatibility (via search, 2026-12-14)

- **Correct:** 40,320 limb-capsule tests take 42-80 ms. three-mesh-bvh finds 417 hits against 539 because it misses limbs wholly inside solids.
  **Correction:** My re-run gave Rapier 76 ms/539 hits, Jolt 51 ms/539 and three-mesh-bvh 42 ms/417. The geometry is synthetic, not the desk's scenes.
  **Source:** [benchmarks.md](benchmarks.md), re-run in Node 22.23.5 on 2026-12-14

- **Correct:** Unity Editor Terms §2.1 forbid making the Editor available, or processing data with it, for end users through SaaS. Personal is limited to under $200K; Pro costs $2,310 a year; Industry is needed outside games above $1M.
  **Correction:** The clause covers the Editor (and Recorder with it), not Player builds. Pro is listed 'from $2,310/yr'.
  **Source:** https://unity.com/legal/editor-terms-of-service/software (last updated 16 Nov 2026); https://unity.com/products (read 2026-12-14)

- **Partly:** The UE EULA bans combining engine code with GPL code, which conflicts with the GPL desk. The 5.9 EULA raises the seat threshold to $10M and needs no seat for linear renders.
  **Correction:** Search extracts of Epic's EULA support a non-compatible-licence restriction (likely), but it targets combining or distributing engine code with copyleft code, not a separate render process. Epic's EULA page refused automated fetching here, so the current wording was not read. The $10M threshold, the linear exception and unchanged 5% royalties come from a secondary source only. Epic's change log does show an EULA update on 2026-12-10.
  **Source:** Search extracts of unrealengine.com/eula/unreal and the publishing EULA v15 PDF; https://www.gamingonlinux.com/2026/12/epic-games-get-more-generous-with-the-new-unreal-engine-5-9-eula/ (11 Dec 2026)

- **Partly:** Epic's Linux container images support only NVIDIA GPUs. The Pixel Streaming matchmaker was deprecated in 5.5, the SFU is experimental, consumer GPUs allow about 8 encode sessions, and Pixel Streaming needs a GPU per user.
  **Correction:** All of this is in the 5.9 docs except 'a GPU per user'. Each stream needs a GPU-rendered app instance, and instances can share a GPU. The signalling and web servers are a reference implementation.
  **Source:** dev.epicgames.com known-limitations-of-containers-in-unreal-engine and hosting-and-networking-guide-for-pixel-streaming-in-unreal-engine (UE 5.9 docs, read 2026-12-14)

- **Unverifiable:** AWS g6.xlarge (one NVIDIA L4) costs about $0.805/h on demand.
  **Correction:** An aggregator lists $0.8048/h for 1x L4, 4 vCPU and 16 GiB. AWS's own price page was not found.
  **Source:** https://instances.vantage.sh/aws/ec2/g6.xlarge?region=us-east-1 (secondary, read 2026-12-14); docs.aws.amazon.com accelerated-computing instance specs (no price)

- **Correct:** Unity Recorder works only in the Editor in Play mode. The Unity 6.7 Headless Editor in Docker renders nothing and needs a floating licence server; Personal is not supported.
  **Correction:** None.
  **Source:** https://docs.unity3d.com/Packages/com.unity.recorder@5.1/manual/index.html (5.1.8); https://docs.unity.com/en-us/engine/6000.7/manual/building-and-publishing/docker/introduction (6.7 LTS manual)

- **Partly:** UE 5.9 (10 Dec 2026) adds an experimental web target (Wasm and WebGPU): mobile deferred and forward renderers, no Nanite, VSM or hardware ray tracing, a 4 GB heap 'by default', iOS 27 / Chromium 133. The GaiA plugin (Experimental) uses Kimodo.
  **Correction:** All confirmed, except that the heap is a hard 4 GB cap from the 32-bit layout, not a default. The web target also needs a source build and a C++ project.
  **Source:** https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-engine-5-9-release-notes (read 2026-12-14)

- **Partly:** Godot's web export needs COOP and COEP, which breaks the desk's iframe contract. Godot 4.8 web supports only WebGL 2, with no WebGPU and no C#.
  **Correction:** COOP, COEP and SharedArrayBuffer are needed only for threaded exports. Single-threaded export is the default since 4.3. WebGL 2 only, no WebGPU and no C# web export are correct.
  **Source:** https://docs.godotengine.org/en/4.8/tutorials/export/exporting_for_web.html (Godot 4.8 docs)

- **Correct:** Motion licences: Kimodo's weights are commercially usable; Quaternius clips are CC0; Mixamo bars AI/ML use; AMASS and SMPL are non-commercial; HY-Motion excludes the EU, UK and South Korea.
  **Correction:** Kimodo's code is Apache-2.0. Its SOMA and G1 checkpoints use the NVIDIA Open Model License ('Models are commercially usable', modified 2025-10-24); Kimodo-SMPLX-RP-v1 is R&D-only. It needs about 17 GB VRAM, or under 3 GB with the text encoder on CPU. Mixamo's §1 'Restriction on AI/ML' (effective 2021-06-23) bars using its output to 'create, train, test, or otherwise improve' AI. HY-Motion also needs a separate licence above 1M MAU.
  **Source:** github.com/nv-tlabs/kimodo; nvidia.com NVIDIA Open Model License; Mixamo-Addl-Terms-en_US-20210623.pdf (text extracted); quaternius.com UAL page; amass.is.tue.mpg.de/license.html; huggingface.co/tencent/HY-Motion-1.0 LICENSE.txt (all read 2026-12-14)

### Revised recommendation

The answer stands: keep the 3D-Editor's own TypeScript engine as the desk's runtime and go layout-first (O7). Do not port the desk to Unreal, Unity, Godot or Babylon, and do not grow the 3D-Editor into a general engine.

The steps:
- rideo uses the desk's metric layout, true sizes and per-shot light now: stills plus facts, pass/fail staging, and a light gate.
- In parallel, the 3D-Editor adds per-frame limb checks inside its core. Start with its own GJK/EPA, BVH and pointInside. Put Rapier or Jolt wasm behind a query interface only where they measure faster.
- Motion data waits for a paired A/B.

Four amendments from the fact-check:
1. Emit the new limb-check issues at severity 'error', and either omit `fix` or keep rideo's {castId, dx, dz, part} shape, with limb, frames and depth in the message text. Otherwise rideo's MCP path drops the fix and its iframe result schema rejects it, and "no rideo change" is false. A richer fix shape needs an additive protocol change owned by the 3D-Editor, mirrored in rideo's schema, fake and fixtures.
2. Measure staging time with rideo_previz_stage_seconds and rideo_desk_api_call_seconds before adopting "13-37 min" as a baseline. Only the 8-10 min render per scene is documented.
3. Rest the case against engines on the verified facts, not mainly on licences:
   - no measured need for GPU rendering or simulation with RGB-only hosted video models;
   - Linux container images that support NVIDIA GPUs only;
   - an Editor-only Recorder and the Editor SaaS ban in Unity;
   - experimental UE web, Pixel Streaming scaling and MCP;
   - porting 54,206 desk lines plus 42,638 test lines.
   UE's GPL restriction applies only when code is combined, and a Pixel Streaming instance does not strictly need its own GPU.
4. Wasm determinism is verified in Node, where server staging and the golden tests run. Test Safari, Firefox and arm64 only if the browser desk is to run the checks itself.

## The devil's advocate

Task: find the strongest argument that the recommendation is wrong, and say what should replace it.

**Does the judges' recommendation survive?** No.

### Strongest counterargument

The engine half of the judges' answer is right: rideo should not drive a popular engine, and it should not grow the 3D-Editor into one. The rest of their plan is built for a pipeline rideo left on 13 December.

**What changed on 13 December**
- New projects now film each scene as one master take from a locked camera, then cut it into windows (packages/server/src/domain/projects.ts:102-104, verified).
- The planner is told to plan no reverse angle, no over-the-shoulder and no camera move (packages/shared/src/prompt/master.ts:67-68, verified).
- So set, light and positions hook up at every cut by construction (docs/design/first-pass.md:1997).
- A film was made this way by hand with no desk or previz input. On rideo's anchored yardstick it reached 8.39 overall and 8.35 on continuity (first-pass.md:2290). The method section at first-pass.md:2062-2400 never mentions the desk, previz or 3D (verified).

**The gaps the judges target are already closed**
- Their layout-first plan aims at set-piece distances, a sun that flips at a reverse, and a true-size line-up.
- Those gaps come from the 11 December export and the 10 December per-shot test arms (first-pass.md:1885-1890; docs/design/previz.md:481-517).
- The true-size line-up already exists as a 2D cut-out composite. It lifted still-stage continuity from 5.0 to 7.0 (first-pass.md:1987-1990).

**The desk stage costs time and feeds nothing**
- It still runs by default (docker-compose.yml:18; projects.ts:114).
- It holds the storyboard behind a review gate at 8 that 51 rounds never lifted past 6.3. After two automatic rounds it stops and waits for a person (reports/3D previz for AI video generation.md:123; docs/design/ai-review.md:257-259).
- Its clips and facts reach no frame, take or prompt.

**What still goes wrong is inside the takes**
- Momo stands nearly as tall as the pandas in scenes 9 and 10.
- A dash plays as a stroll.
- An apology is played standing.
- A head never rests on an arm.
- (All from first-pass.md:2334-2338.)

**The one 3D channel aimed at those faults is untested**
- Sizes, timing, paths and poses through a take can only travel in a reference video.
- HappyWan takes reference videos alongside reference images (docs/design/ai-gateway.md:111-117).
- On five hosted models, a proxy video raised action transitions from 0.894 to 1.000 (ProxyGenBench, arXiv 2611.34457, verified).
- rideo's only tests of this channel were per shot, with humanoid stand-ins, and mostly judged from stills (likely) by a judge that gives professional shorts 5.0 (docs/improvements.md:634; first-pass.md:2026-2032).
- Neither judge's plan ever runs the test that would open their own motion gate.

**So the quick path is the reverse of theirs**
- Switch the desk stage off for master-take projects now.
- Test a whole-scene previz video in the master-take request by hand.
- Spend nothing on layout stills, light gates, limb checks or engine parts for rideo until that test wins.

### Issues

#### 1. Changes the answer

Both judges plan for the per-shot pipeline rideo left on 13 December.
- New projects now film each scene as one master take from a locked camera, cut into windows.
- The planner allows no reverse angle, no over-the-shoulder and no camera move.
- Reviews use the anchored rubric.
- The film made this way by hand, with no desk or previz, reached 8.39 overall and 8.35 on continuity.

The layout and light gaps the plan targets come from the 11 December export and the 10 December per-shot arms:
- set-piece distances
- a sun that flips at a reverse angle
- sizes in the line-up

What the reviews still name is inside the takes:
- sizes in two scenes
- a backlit summit
- timing
- a pose
- a contact
- paws and teeth

**Evidence.** - rideo packages/server/src/domain/projects.ts:102-104 and :127 (sceneTake 'master', rubric 'anchored'; commit 5a834d4, 13 Dec).
- packages/shared/src/prompt/master.ts:67-68: no reverse, POV, insert or over-the-shoulder; every shot static.
- docs/design/first-pass.md:1997: light and positions hook up at every cut by construction.
- first-pass.md:2290: eighth cut 8.39, continuity 8.35.
- first-pass.md:2062-2400: no mention of desk, previz or 3D (grep).
- first-pass.md:2334-2338: the residual faults.
- The product judge's premise cites first-pass.md:1885-1890, which is the 11 Dec export.

All verified.

#### 2. Changes the answer

Today the desk stage is a stall that nothing downstream uses, so switching it off is quicker than making it a fast pass/fail stage.
- Compose configures the 3D-Editor by default, and master-take projects are not exempt.
- The previz review holds the storyboard behind a bar of 8. Rounds 23-73 never got past 6.3.
- After two automatic rounds it stops and waits for a person.
- Its clips and facts reach no frame, take or prompt. Only the review's shot rewrites and the staged lens and move are written back, with an unmeasured effect.

The judges keep the stage. They build faster versions of it and new consumers for it before measuring anything on the current route.

**Evidence.** Verified:
- rideo docker-compose.yml:18
- packages/server/src/domain/projects.ts:114
- packages/shared/src/previz/index.ts:101-103
- packages/shared/src/schemas/ai-review.ts:36, 43 (review.previz on; maxRounds 2)
- packages/shared/src/ai-review/rubric.ts:11 (bar 8)
- docs/design/previz.md:384-386
- docs/design/ai-review.md:257-259
- packages/shared/src/schemas/project.ts:167 (facts off)
- reports/3D previz for AI video generation.md:123 (rounds 23-73 at 5.6-6.3)
- first-pass.md:1626 (render 8-10 min a scene)
- packages/server/src/config.ts:615 (desk lane 1)

Likely: staging takes 13-37 min a scene (from a log outside the repo).

#### 3. Changes the answer

The one 3D channel aimed at the remaining faults is never tested, and under the judges' own plans their motion gate cannot open.
- Sizes, timing, paths, poses and contact through a take travel only in a reference video.
- HappyWan takes reference videos alongside reference images.
- On five hosted models, Wan-3.0 among them, a proxy video lifted action transitions from 0.894 to 1.000 and cross-shot spatial consistency from 0.833 to 0.952. Strict scores fall once character images are added, and identity swaps occur.

rideo's only tests of this channel were biased against it:
- They were per shot, with humanoid stand-ins for pandas and monkeys.
- They were judged mostly from three-frame strips, by the judge that scores professional shorts 5.0-5.46.
- That set-up sees mannequin leaks but not timing or paths.

Neither plan runs the test:
- The product judge gates its motion pilot on a re-render route 'coming back'.
- The engineering judge's A/B has no previz-motion arm.

rideo's own stated reason for the 3D-Editor desk was motion through a reference video. The test needs no new code: export_video renders a frame range through one fixed camera.

**Evidence.** Verified:
- rideo first-pass.md:2334-2338
- docs/design/ai-gateway.md:111-117 (up to 10 reference videos)
- https://arxiv.org/html/2611.34457v1 (ProxyGenBench, 25 Nov 2026), Tables 2a and 5b
- docs/design/previz.md:492-498 and 512-513 (arm D 5.57; 'two humanoid mannequins')
- docs/improvements.md:634 (`watched: frames`)
- first-pass.md:2026-2032 (the judge scores professional shorts 5.0-5.46)
- docs/design/director-desk.md:29-30
- 3D-Editor docs/video-export.md:223-224

Likely: the 10 Dec arms were judged from strips in the same way.

#### 4. Weakens

Product step 1 repeats an experiment rideo already lost, and replaces improvement 81's measured method with an unmeasured one.
- rideo's earlier desk added a flat mannequin render as one more reference image. Storyboards scored lower with it: 5.6-6.9 against 7.1-7.3 without, and 7.00 against 7.27 once the reference images were delivered.
- Improvement 81 specifies a line-up 'composed from cut-outs'. That is the 2D route, drawn from the characters' own art, which lifted still-stage continuity from 5.0 to 7.0.
- The desk has no panda, monkey or primate kind, so until step 5 lands the line-up would use humanoid stand-ins. The research says a proxy's silhouette overrides the character's design.
- A start frame with the line-up, plus a sentence on sizes, did not keep Momo small in scenes 9 and 10. A still does not reach that fault.

**Evidence.** Verified:
- rideo docs/design/director-desk.md:20-27
- docs/improvements.md:788-792
- first-pass.md:1987-1990, 2334-2335
- reports/3D previz for AI video generation.md:3, 13
- 3D-Editor packages/core/src/desk/characters/kinds.ts:26-44 (17 kinds, no primate)

Likely: scenes 9-10 started from a line-up frame (first-pass.md:2070, 2229).

#### 5. Weakens

Limb checks and routed walks are presented as a need rideo measured. They only protect takes that re-render a previz clip, and new projects never make those.

The fix data does not cover limbs either:
- In protocol v1 a fix is only a floor move {castId, dx, dz, part}, and v1 is frozen.
- A limb hit that no sideways move cures, such as a shin through a curved deck mid-step, reaches rideo's blocking model as text it cannot act on.
- The engineering judge accepts a staging only when no error is left. Under that rule, such errors would stall stagings rather than speed them.

**Evidence.** All verified:
- rideo docs/design/previz.md:476-479 ('A clean previz helps the takes that re-render it')
- reports/3D previz for AI video generation.md:50
- packages/server/src/domain/projects.ts:102-104, 114
- packages/shared/src/schemas/desk.ts:376-405
- 3D-Editor apps/web/src/embed/protocol.ts:139-151
- docs/embedding.md:11
- rideo docs/improvements.md:650-651 (the deck case)

#### 6. Weakens

The plans' success thresholds sit on an old scale and an old route.
- The engineering judge's bars (scene review at least 5.75; continuity in or above 3.3-4.2) and the product judge's light-flip baseline (0.9-1.8 a watch) are 10 December per-shot numbers on the old judge.
- New projects review on rubric 'anchored', where the master-take film reads 8.39 overall and 8.35 on continuity.
- Master takes plan no reverse angles, so light flips at cuts inside a scene are structurally rare.

As written, the A/Bs could clear their bars without saying anything about the route rideo actually uses.

**Evidence.** Verified:
- rideo docs/design/previz.md:481-508
- packages/server/src/domain/projects.ts:125-128 (commit 5a834d4)
- first-pass.md:2290
- packages/shared/src/prompt/master.ts:67-68

#### 7. Weakens

The desk's camera model does not match master takes.
- desk_shot_results gives each shot its own solved lens, move and line. A master-take shot is a window of one locked camera, and the desk has no master-take mode.
- Product step 2 would build an 'answer key' from per-shot desk cameras. It would judge windows against cameras that are never shot.
- About 30 of the 284 desk commits since 1 December tune over-the-shoulders (19) and camera pushes, pulls, pans and dollies (about 12). The master-take planner now rules out both kinds of shot.

**Evidence.** Verified:
- 3D-Editor docs/mcp.md:1716
- Grep finds no 'master take' or 'masterTake' in packages/core/src/desk or docs/director-desk.md.
- rideo master.ts:67-68

Likely (my reading of the commit subjects): the commit counts, from git log 1cac5ac..HEAD. The list is in the appendix below.

#### 8. Weakens

Both plans add coupling between the two projects, which the user asked to avoid.
- The product judge adds render_image to rideo's client, fake and fixtures, keys the scene review to desk facts, and asks the 3D-Editor for new kinds and a light field for rideo.
- The engineering judge adds structured blocking fields to both schemas.
- Meanwhile rideo's default pipeline already depends on a desk that merged about 28 commits a day.

Switching the stage off for master-take projects removes the automated dependency. The iframe desk stays one setting away.

**Evidence.** Verified:
- rideo packages/server/src/desk/api.ts:129-357 (the current MCP calls)
- 3D-Editor git log 1cac5ac..HEAD: 284 commits from 1 to 10 Dec

The independence requirement is quoted in the task context.

#### 9. Minor

The product judge's O7 beats O6 by 0.10 only because O7 is scored as cheap and as low-risk as O6.
- Only 'previz cleanliness' differs, and new projects have no use for that criterion.
- O7 adds 3D-Editor work and a wasm library whose determinism is untested, yet keeps build cost at 5 and delivery risk at 4.
- Scoring those 4 and 3 gives O7 4.40 against O6's 4.45. On the judge's own sheet, less 3D wins.

**Evidence.** options_and_scores.md (the arithmetic): O6 [4,3,5,5,5,4,4,5,5], O7 [4,4,5,5,5,4,4,5,5]. I re-ran the arithmetic (verified).

#### 10. Minor

The product judge's compute target clashes with the renderer it chose.
- Path-traced stills default to a 30 s limit and use every render process (one per core, up to 8).
- Two stills for each of 11 scenes then take about 11 min of wall clock, roughly 44-88 CPU-minutes, against the 10 CPU-minute target.
- The cheap alternative, the server rasterizer, draws no shadows, so it loses the sun cue that step 1 relies on.

**Evidence.** 3D-Editor docs/mcp.md:1114-1116, 1213-1217 and 1316 (verified). The CPU-minute figure is my arithmetic.

#### 11. Minor

Neither judge names Blender. It is the popular 3D host that AI-previz vendors actually ship plug-ins for; no engine-based AI previz was found.
- It is GPL-licensed, like the 3D-Editor, and scriptable headless.
- It has the rigging, retargeting and mocap tooling the desk lacks.

It changes nothing now. If the motion test wins and the mannequins turn out to be the ceiling, Blender, not Unreal or Unity, is the fallback host, and still behind motion data inside the 3D-Editor.

**Evidence.** - The ai-previz-practice report lists Morphic, Higgsfield and Dreamina Blender plug-ins (vendor pages read 2026-12-14; verified there).
- The 3D-Editor's document model is shaped like Blender's (3de-inventory, section 5).
- Blender's licence and headless use: likely, from general knowledge, not re-verified this session.

### Fact checks

- **Partly:** Product: rideo can get set-piece distances, true sizes and the sun side today through desk_stage_brief, desk_shot_results and render_image.
  **Correction:** render_image exists, but:
  - The sun side comes only inside the `line` sentence.
  - The hiking cast has no matching kinds: no panda, monkey or primate.
  - The server rasterizer draws no shadows.
  - Path-traced stills default to 30 s on every render process.
  **Source:** 3D-Editor docs/mcp.md:1114-1116, 1213-1217, 1304-1320; packages/core/src/desk/checks.ts:288; packages/core/src/desk/plan.ts:124, 307; packages/core/src/desk/characters/kinds.ts:26-44

- **Partly:** Product: what rideo's films still lack is metric (set-piece distances, true sizes, the sun side), citing first-pass.md:1885-1890.
  **Correction:** Out of date:
  - Those lines review the 11 Dec export.
  - The 12 Dec hand-made master-take film used no desk and scored 8.39 overall, 8.35 on continuity, on rubric 5.
  - What its reviews still name is inside the takes: sizes in scenes 9-10, a backlit summit, timing, a pose, a contact, paws and teeth.
  **Source:** rideo docs/design/first-pass.md:1853-1890, 2290, 2334-2338

- **Correct:** Both judges: no previz route moved the scene review.
  **Correction:** Correct as measured: paired differences of -0.04, +0.01 and -0.22. But:
  - It was measured on 10 Dec per-shot routes.
  - The judging was likely from strips (`watched: frames`).
  - That judge was later shown to give professional shorts 5.0-5.46.
  - It says nothing about a previz video in today's master-take route.
  **Source:** rideo docs/design/previz.md:481-501; docs/improvements.md:631-634; docs/design/first-pass.md:2026-2032

- **Partly:** Task context: takes re-rendered from the previz scored 4.7 against 5.8.
  **Correction:** That is one review.
  - Three watches gave 5.17 against 5.77 on that scene.
  - Over three scenes the re-render route averaged 5.79, level with the frame routes (5.75-5.80).
  **Source:** rideo docs/improvements.md:625-627; docs/design/previz.md:492-500

- **Partly:** Engineering: rideo reads check codes as strings, so it needs no change (api.ts:84,93).
  **Correction:** Codes are free strings on both sides. But:
  - Fix data is only a floor move {castId, dx, dz, part}.
  - Protocol v1 is frozen.
  - A limb fix that is not a move needs a protocol addition, and rideo's schema, fake and blocking model would all have to learn it.
  **Source:** rideo packages/server/src/desk/api.ts:83-84; packages/shared/src/schemas/desk.ts:376-405; 3D-Editor apps/web/src/embed/protocol.ts:139-151; docs/embedding.md:11

- **Correct:** Engineering: the desk's CSP lets wasm run.
  **Correction:** The page's CSP sets only frame-ancestors, so it places no script-src limit on WebAssembly.
  **Source:** 3D-Editor apps/server/src/desk-embed.ts:159-164

- **Correct:** Engineering: Rapier 0.21 and Jolt 1.1.2 gave bit-identical results in Node 22.23 and Chrome 158.
  **Correction:** The judge's scenario gave the same hashes in three Node runs, three page runs and one worker run. Safari, Firefox and arm are untested, as the judge says.
  **Source:** [benchmarks.md](benchmarks.md)

- **Partly:** Both judges: limb checks and routed walks (item 70) answer a need rideo measured.
  **Correction:** rideo asked for them, but its own docs say a clean previz helps only takes that re-render it. New projects never re-render a previz clip: their takes come from frames, and their scenes are master takes made from references.
  **Source:** rideo docs/improvements.md:645-654; docs/design/previz.md:476-479; packages/server/src/domain/projects.ts:102-104, 114

- **Partly:** Product: the light-flip baseline is 0.9-1.8 a watch with the light sentence and 1.0-1.3 without.
  **Correction:** The numbers are right, but they come from the 10 Dec per-shot arms on the old judge.
  - Master-take plans forbid reverse angles.
  - Light hooks up at every cut by construction.
  - So the baseline for new projects is unmeasured, and likely near zero within a scene.
  **Source:** rideo docs/design/previz.md:506-508; packages/shared/src/prompt/master.ts:67-68; docs/design/first-pass.md:1995-1998

- **Wrong:** Engineering: A/B success means a scene review of at least 5.75 and continuity in or above 3.3-4.2.
  **Correction:** Those are old-judge numbers. Since 13 Dec new projects are reviewed on rubric 'anchored', where the master-take film reads 8.39 overall and 8.35 on continuity.
  **Source:** rideo packages/server/src/domain/projects.ts:125-128 (commit 5a834d4); docs/design/first-pass.md:2290

- **Partly:** Product: desk stills keep desk compute under 10 CPU-minutes per film.
  **Correction:** At default settings (30 s per path-traced still, on every render process, up to 8), two stills for each of 11 scenes cost roughly 44-88 CPU-minutes. Meeting the target needs a limit near 5 s, or raster stills, which draw no shadows.
  **Source:** 3D-Editor docs/mcp.md:1114-1116, 1213-1217, 1316

- **Partly:** Product: step 1 is improvement 81.
  **Correction:** Improvement 81 specifies a line-up 'composed from cut-outs', the measured route from 5.0 to 7.0. The plan swaps in desk renders of mannequins, the kind of reference that lowered storyboards when rideo's earlier desk sent it (5.6-6.9 against 7.1-7.3).
  **Source:** rideo docs/improvements.md:788-792; docs/design/first-pass.md:1987-1990; docs/design/director-desk.md:20-27

- **Correct:** The desk has no primate kind.
  **Correction:** There are 17 built kinds: six humanoid and eleven animal, including a bear. None is a panda, monkey or primate.
  **Source:** 3D-Editor packages/core/src/desk/characters/kinds.ts:26-44

- **Correct:** New projects run the desk stage and its review gate when a 3D-Editor is configured.
  **Correction:** Also:
  - Compose configures one by default.
  - Master-take projects are not exempt.
  - The review is on with a bar of 8 and two rounds, then waits for a person.
  **Source:** rideo docker-compose.yml:18; packages/server/src/domain/projects.ts:114; packages/shared/src/previz/index.ts:101-103; packages/shared/src/schemas/ai-review.ts:36, 43; docs/design/ai-review.md:257-259

- **Partly:** Product: the desk computes all of this in seconds on a CPU.
  **Correction:** The desk's own staging takes 0.1-0.4 s for 2 shots and 8 s for 60. But staging one scene in rideo, with its LLM blocking passes, took 13-37 min (likely, from a log outside the repo), plus an 8-10 min render.
  **Source:** 3D-Editor docs/director-desk.md:2874-2876; rideo reports/3D previz for AI video generation.md:123; docs/design/first-pass.md:1626

- **Correct:** Unity's Editor terms forbid processing end users' data with the Editor through SaaS without a separate grant.
  **Correction:** Confirmed in section 2.1 of the Unity Editor Software Terms, last updated 16 Nov 2026.
  **Source:** https://unity.com/legal/editor-terms-of-service/software (copy cached at a copy of that page saved on 2026-12-14)

- **Correct:** On hosted models, proxies raised cross-shot spatial consistency from 0.833 to 0.952, and adding character images lowered Wan 3.0's strict score from 0.438 to 0.352 (rideo report, relied on by the judges).
  **Correction:** Confirmed in ProxyGenBench (25 Nov 2026), which tested Seedance-2.5, Kling-4.0, Wan-3.0, Seedance-2.0 and MiniMax-H3. The paper also reports action transitions rising from 0.894 to 1.000, identity swaps, and that 'greater proxy detail can coincide with poorer completion'.
  **Source:** https://arxiv.org/abs/2611.34457 and https://arxiv.org/html/2611.34457v1, Tables 2a and 5b

### Revised recommendation

The engine half of the judges' answer survives; their plan does not.

**The engine question, as asked: neither.**
- Do not drive Unreal or Unity, and do not move the desk onto Babylon.js or Godot.
- Do not grow the 3D-Editor into a game engine for rideo.
- No engine changes what rideo's measured route needs.
- Coarse proxies carry nearly all of the structural gain on hosted models ("greater proxy detail can coincide with poorer completion", ProxyGenBench).
- The licence, GPU and independence costs stand.

**For rideo today, the quickest use of the director's desk:** take it off rideo's critical path, and test by hand the one desk output aimed at what rideo's films still get wrong.

1. **[rideo, about a day with docs and tests] Turn the desk stage off for master-take projects.**
   - Skip the Director's desk stage by default for master-take projects (previz.enabled false when generation.sceneTake is 'master').
   - Keep the iframe desk one setting away.
   - Success: no new project stops at previz_approved, whose review has never passed 6.3. Storyboard and scene scores are unchanged, because frames, takes and prompts already ignore the previz.
2. **[rideo, by hand on the demo server through mm-gateway, 1-2 days, about $45-60 of HappyWan] One decisive A/B on the current route and yardstick.**
   - Scenes: hiking-film scenes 8-10 (sizes, a dash played as a stroll, a turn not played).
   - Arm A: the master-take request as built.
   - Arm B: the same request plus the scene's previz as one reference video through the master camera.
     - Stage the master-take plan, then export_video without shots through one fixed camera.
     - Use coarse colour or blurred figures.
     - Tell the model: "use it only for where each one walks, when each action starts and ends, and how tall each one stands; draw everyone as the reference images show them".
     - Draw the start frame loosely on the previz's first frame.
   - Two takes per arm, six watches on rubric 5 with the video watched. Also count size, timing and pose faults, and any mannequin seen.
   - Success: arm B is at least 0.3 higher on the picture score, with fewer of those faults and no new criticals.
3. **Act on the result.**
   - If arm B wins:
     - Build it in as a master-take option.
     - Ask the 3D-Editor for two additive features: staging and exporting a scene through one fixed master camera, and each character's own body plan (primates first).
     - Then run a 2-3 week motion-data pilot inside the 3D-Editor: CC0 clips, or Kimodo through mm-gateway, retargeted onto the mannequins. Video models copy a proxy's stiffness, so motion quality would matter.
     - Still no game engine.
   - If arm B ties or loses: 3D leaves rideo's automated pipeline, and the desk stays an optional tool for people.
4. **[rideo, independent of 3D] Build improvement 81's true-size line-up as a 2D cut-out composite.** That is the measured route from 5.0 to 7.0, not desk renders of mannequins.
5. **[3D-Editor, its own roadmap] Limb checks, routed walks and new kinds are sound editor work, but rideo's current route cannot see them.**
   - Stop the per-film pose and wording rules either way.
   - If a desk path survives step 2, put rideo's words into structured blocking fields instead of regexes.
6. **Judge every 3D decision on rubric 5 with the video watched.** Compare against the master-take baseline (8.39 overall, 8.35 on continuity), not the 10 December per-shot numbers.

**What would change this:**
- Arm B wins. Motion then becomes the desk's job for rideo, still inside the 3D-Editor.
- Scenes outrun one master take, or a project's video model can only film shot by shot. Continuity between takes then returns, and the judges' layout stills and light gate earn their A/B there.
- rideo moves to open-weight models with depth, pose or track inputs (roadmap item 21). That revives the judges' O3 and O7.
- The user makes the person-facing desk a product goal in its own right.

## Appendix: desk commits that tune over-the-shoulders and camera moves

The devil's advocate's list behind "about 30 of the 284 desk commits since 1 December tune over-the-shoulders (19) and camera pushes, pulls, pans and dollies (about 12)", taken from `git log 1cac5ac..6805509` in the 3D-Editor:

```text
fix(desk): an over-the-shoulder that cuts its near head tilts down to the far one
fix(desk): frame a prop the words pull the camera back for
feat(desk): an over-the-shoulder its words cut the near head out of
fix(desk): an over-the-shoulder whose words keep its near head whole stands back until it is
feat(desk): a still group a pan leaves far from its words' shares stands where it meets them
fix(desk): an over-the-shoulder whose plan puts its far one in the centre looks at it there
fix(desk): an over-the-shoulder says where its near one would stand only when it stands nearer the camera
fix(desk): a cut out of a push or a pull is not varied from where the move starts
feat(desk): an over-the-shoulder says where its near one would stand to read as a shoulder
fix(desk): a camera tilted where it stands keeps the room above each crown
fix(desk): a composed push-in takes none of the room its first frame gave away
fix(desk): a kept-out prop is seen by sight lines, and swung out after the single's pan
fix(desk): a long lens's over-the-shoulder raised for room over the near head
desk: an over-the-shoulder's far one who sits there turns three-quarters before its seat is found
desk: a camera keeping a rail below the feet tilts no more than 10° past its words to clear it
desk: an over-the-shoulder's far one turns three-quarters until the blocking turns it
desk: an over-the-shoulder's far one, square to the lens, turns three-quarters to its planned side
desk: a push or pull its words say barely pulls goes a very shallow way
desk: a push or pull its words say barely moves is a very shallow one
desk: a push-in tight on the head and shoulders keeps the shoulders' joints in frame, not the mid-chest
desk: a camera whose words keep a rail below the feet tilts further down until no piece hides them
desk: a lateral dolly goes no further than keeps its people in frame, no faster than one who walks its way
desk: a push or pull said to be shallow ("the pull-out is very shallow") goes so far
desk: a push or pull its words make shallow goes that far
desk: an over-the-shoulder's plan_mismatch names the piece in the way of its camera
desk: a composed push-in tilts up onto the head it would push out of the frame
desk: a composed over-the-shoulder puts the far subject on the third away from the near shoulder
desk: a tilt raising the camera would block is made where the camera stands
desk: an over-the-shoulder's far eyeline is cheated 25° off the lens
desk: a tilt down the words give no amount tilts a camera 10°, so its no-sky words count
desk: a composed push-in pushes no further than its people keep their room
desk: a composed over-the-shoulder steps back until a far subject's whole settle fits the frame
desk: a previz camera its shot's words tilt is tilted so ("tilted down 15° so no sky band")
desk: a previz's sits rest on a seat, and an over-the-shoulder frames one who settles whole
desk: a previz's cameras see its beats; looks end at the cut; over-the-shoulders stay ones
desk: a composed over-the-shoulder a piece blocks steps in toward the near shoulder
desk: a composed over-the-shoulder keeps the near subject to a third of the frame
core: an over-the-shoulder shot stays one; water shows in the clay look
```
