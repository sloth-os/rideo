# Game engines for the 3D-Editor desk: options and scores (as of 2026-12-14)

Research note for [Game engines for the 3D-Editor desk](../../reports/Game%20engines%20for%20the%203D-Editor%20desk.md), written on 2026-12-14 against rideo `feb6949` and the 3D-Editor `6805509`. Facts are marked verified, likely or uncertain; each note says how it cites paths. The fact-check and the devil's advocate that tested the conclusions are in [challenges.md](challenges.md).

The judges and challengers cite the five research notes by their working names: **rideo-needs** is [rideo_needs.md](rideo_needs.md), **3de-inventory** [desk_engine_inventory.md](desk_engine_inventory.md), **native-engines** [unreal_and_unity.md](unreal_and_unity.md), **web-engines-motion** [web_engines_and_motion.md](web_engines_and_motion.md) and **ai-previz-practice** [ai_previz_practice.md](ai_previz_practice.md). Benchmarks and spikes are in [benchmarks.md](benchmarks.md).
Two judges scored the same options independently from the five research notes: one through the product lens (how fast rideo gets measured value), one through the engineering lens (integration, independence, runtime, licences, risk). Each criterion is scored 1–5; a total is the sum of weight × score divided by 100. The options they were given:

- **O1** Keep the 3D-Editor's own engine and keep adding hand-written desk rules (the baseline).
- **O2** Grow the 3D-Editor into a game engine in-house: character controller, per-bone capsules, routing, joints and ragdolls, clips with blending.
- **O3** Hybrid: keep the desk, protocol v1 and the LLM blocking, and adopt proven engine parts inside it (Rapier or Jolt, recast-navigation, skinned glTF/VRM humanoids, mocap clips with retargeting, text-to-motion). The engineering judge split it into **O3a** (collision and routing) and **O3b** (motion data).
- **O4** Port the desk to a popular web engine (Babylon.js, PlayCanvas, Godot web or Unity Web).
- **O5** Unreal Engine or Unity as rideo's server-side stager and renderer, with Pixel Streaming for edits.
- **O6** Need less 3D: layout, true sizes, light and cameras only; motion left to the video model.
- **O7** Added by both judges: O6 now plus O3's collision parts, with motion data gated on an A/B.

**Read with [challenges.md](challenges.md).** Both judges rank the engine options last under every weighting they tried, and both challengers agree. The devil's advocate showed that the judges' plans target faults from the per-shot route rideo left on 13 December, with success bars on the old judge's scale, and that the product judge's O7 beats O6 only because O7 is scored as cheap and as safe as O6 (scored 4 and 3 there, O7 totals 4.40 against O6's 4.45). The fact-check found that new limb-check issues reach rideo unchanged only at severity `error` with no fix or the existing `{castId, dx, dz, part}` fix, and that the 13–37 min staging baseline comes from a log in neither repository.

## The product judge

Lens: the quickest route to a gain that shows in rideo's films, measured by rideo's paired A/B.

### Criteria

| Criterion | Weight | Why |
|---|---|---|
| Continuity and structure leverage | 20 | Continuity is the largest issue category in every route rideo tested (163 of 544 issues, 3.3-4.2/10; rideo docs/design/previz.md:514-517). It is still the lowest score in the 11 Dec studio build (4-6; 42 of 155 issues), and its faults there are metric: set pieces at the wrong distances, a sun on the same side in a shot and its reverse, characters at the wrong scale (rideo docs/design/first-pass.md:1885-1890). Layout is the only desk output with a measured gain (boards 6.43 vs 6.00; previz.md:503-505), and a line-up of the cast at true sizes raised still-stage continuity from 5.0 to 7.0 (first-pass.md:1987-1990). Anchors: 5 = measured gain on scene continuity; 4 = aims at the measured faults through a channel rideo's current route already uses; 2 = no new channel into the films. |
| Previz cleanliness (clipping, contact, stiffness) | 10 | The task names clipping, motion stiffness and the previz review. The desk never reported 48 runs of a limb inside something (previz.md:466-472); contact made up 21 of 644 previz issues and 8 of 102 criticals (previz.md:474-479); re-rendered takes had the lowest physics score, 5.11 (previz.md:509-511). Weighted only 10 because these reach rideo's films only where a previz clip or still drives a frame or take, and new projects avoid that (rideo packages/server/src/domain/projects.ts:114). |
| Time to value | 20 | The user asked for quick use. A gain counts once it reaches rideo's pipeline and shows in rideo's paired A/B, three watches an arm (previz.md:481-522). Anchors: 5 = main gain measurable within about two weeks; 4 = first gain in days, main gain in weeks; 3 = first gain in days or weeks, main gain in months; 2 = deployable now but no measured gain; 1 = months before any gain. |
| Runtime fit for the automated pipeline | 15 | One previz.stage job can stage a scene up to 11 times before it renders once (rideo packages/server/src/jobs/handlers/previz.ts:381-567). rideo allows 10 min per call and 60 min per scene render, on desk lane 1, against a 3D-Editor container with no GPU (rideo packages/server/src/desk/api.ts:15-22; docker-compose.yml:45-61). Today staging takes 0.1-8 s (3D-Editor docs/director-desk.md:2874-2876) and a draft render takes 8-10 min per scene (first-pass.md:1626-1627). Anchors: 5 = seconds to a few minutes per scene on a CPU; 1 = needs a GPU fleet or the engine's Editor. |
| Build and run cost | 10 | Engineer time, infrastructure, seats and upkeep. Anchors: 5 = about one engineer-month or less, no new infrastructure; 4 = 1-2 engineer-months or one small paid service; 3 = 2-4 months, or heavy ongoing churn; 2 = 4-9 months or a second runtime to maintain; 1 = more than 9 months, or a GPU fleet with seat licences. |
| Protocol continuity and independence | 10 | The user required the two projects to stay independent for parallel development. rideo's side is an 11-tool MCP contract, protocol v1, a 484-line fake 3D-Editor and mirrored fixtures (rideo packages/server/src/desk/api.ts:129-357; packages/mock-gateway/src/desk.ts; docs/design/director-desk.md:15-16). Anchors: 5 = no change in rideo; 4 = rideo adds an existing 3D-Editor tool; 3 = endpoints rebuilt behind the same protocol; 2 = a new backend or a third runtime. |
| Evidence and delivery risk | 5 | How well the evidence supports the payoff and how mature the parts are: experimental engine features, untested A/Bs, constants tuned over 73 rounds. The weight is low because the leverage and time scores already carry most of this. |
| Browser desk fit | 5 | A person editing the desk has no measured effect on scores (previz.md:380-383). When it is used, the contract is hard: a COEP iframe on another host, no SharedArrayBuffer, phones and the PWA (3D-Editor docs/embedding.md:30-36; rideo docs/design/director-desk.md:66-99, 202). |
| Licence fit | 5 | The 3D-Editor is GPL-3.0-only and rideo is MIT (3D-Editor package.json:6). Engine EULAs and motion-data licences can rule out a SaaS use whatever the quality. |

### Scores (1–5) and weighted totals

| Criterion (weight) | O1 | O2 | O3 | O4 | O5 | O6 | O7 |
|---|---|---|---|---|---|---|---|
| Continuity and structure leverage (20) | 2 | 2 | 2 | 2 | 2 | 4 | 4 |
| Previz cleanliness (clipping, contact, stiffness) (10) | 1 | 3 | 4 | 3 | 3 | 3 | 4 |
| Time to value (20) | 2 | 3 | 4 | 1 | 1 | 5 | 5 |
| Runtime fit for the automated pipeline (15) | 4 | 4 | 4 | 2 | 2 | 5 | 5 |
| Build and run cost (10) | 3 | 2 | 3 | 2 | 1 | 5 | 5 |
| Protocol continuity and independence (10) | 5 | 5 | 5 | 3 | 2 | 4 | 4 |
| Evidence and delivery risk (5) | 3 | 2 | 3 | 2 | 1 | 4 | 4 |
| Browser desk fit (5) | 5 | 5 | 4 | 3 | 1 | 5 | 5 |
| Licence fit (5) | 5 | 5 | 4 | 4 | 1 | 5 | 5 |
| **Total** | **2.95** | **3.20** | **3.55** | **2.15** | **1.65** | **4.45** | **4.55** |

### O1: Keep the 3D-Editor's own engine and keep adding hand-written desk rules (baseline) (2.95)

The path of the last two weeks: 284 commits on the 3D-Editor's main (1-10 Dec 2026). By one reader's labels, 56% are direction rules, 26% body and contact mechanics and 10% new wording, each answering a review round of one film (3de-inventory report). The engine, the protocol and rideo's route stay as they are.

- **Continuity and structure leverage: 2.** Direction rules improve the previz's own continuity, but new projects draw frames without the previz (frameGuide off), animate takes from frames and send no desk facts (rideo projects.ts:114). No previz route moved the scene review (previz.md:500-502).
- **Previz cleanliness (clipping, contact, stiffness): 1.** Rounds 23-73 held the previz review at 5.6-6.3 (rideo docs/improvements.md:625-627; report :123). Limbs are never checked and walks are not routed (3D-Editor director-desk.md:2826-2834), so the 48 runs stay unreported.
- **Time to value: 2.** A rule reaches rideo the day the 3D-Editor's image is updated (rideo docker-compose.yml:46), but two weeks and 284 commits moved no rideo film metric.
- **Runtime fit for the automated pipeline: 4.** Headless, deterministic and CPU-only: staging takes 0.1-8 s and draft clips render at about 3 fps at 720p on 4 cores (3D-Editor docs/video-export.md:255-268), so a scene takes 8-10 min. The real cost is the LLM loop and 2-2.5 h review rounds.
- **Build and run cost: 3.** No new infrastructure, but heavy churn: in ten days the desk grew from 38.8k to 54.2k lines, plus 16.8k test lines, and words.ts from 769 to 2,785 lines (3de-inventory). Upkeep grows with every film.
- **Protocol continuity and independence: 5.** No change.
- **Evidence and delivery risk: 3.** Technically safe, but 149 commit messages cite the hiking film and 312 lines of desk code cite a review round, so the rules risk fitting one film.
- **Browser desk fit: 5.** Works today in the COEP iframe without SharedArrayBuffer (3D-Editor docs/embedding.md:35-36).
- **Licence fit: 5.** No new dependencies.

- **Time to first value:** None measured: two weeks and 284 commits moved no rideo film metric.
- **Effort:** Ongoing: about 28 commits a day in the 3D-Editor (+20.7k source and +16.8k test lines in ten days), and 2-2.5 h per review round in rideo.
- **Biggest risks:**
  - Rules fit one film: 149 of 284 commit messages cite the hiking film.
  - The regex layer keeps growing (73 parsers in words.ts) and repeats what rideo's blocking model already reads.
  - Poses, gestures and clip motion do not reach new projects' frames or takes, so the work cannot show in rideo's film scores.

### O2: Grow the 3D-Editor into a game engine in-house (3.20)

Write a kinematic character controller, capsules per bone with per-frame limb checks, walk routing, joints and ragdolls, and animation clips with blending, all in the 3D-Editor's own TypeScript core.

- **Continuity and structure leverage: 2.** Layout is unchanged, and nothing new reaches rideo's films.
- **Previz cleanliness (clipping, contact, stiffness): 3.** Capsules, per-frame checks and routing would close the 48 limb runs and the walks through rocks. Without motion data, hand-keyed clips and blending stay as stiff as the keyed mannequins.
- **Time to value: 3.** Per-frame limb checks can arrive in days from rideo's existing probe method (stand.ts pointInside, 18 s of CPU for 11 scenes; previz.md:466-472). A controller, navmesh, joints, ragdolls and blending written from scratch take months.
- **Runtime fit for the automated pipeline: 4.** Stays headless and deterministic in TypeScript; in-house checks add seconds per film.
- **Build and run cost: 2.** 3-6 engineer-months to re-implement what MIT and Apache libraries already ship (Rapier's controller and joints, Jolt's CharacterVirtual and Ragdoll, recast-navigation), on top of 54k desk lines and 7.9k lines of the editor's own physics.
- **Protocol continuity and independence: 5.** No change to the protocol.
- **Evidence and delivery risk: 2.** Re-solves solved problems at lower maturity, reopens constants tuned to the mannequins, and nothing shows that previz motion helps rideo's takes.
- **Browser desk fit: 5.** Stays plain TypeScript and needs no SharedArrayBuffer.
- **Licence fit: 5.** The editor's own code only.

- **Time to first value:** Days for per-frame limb checks; months for the controller, routing, ragdolls and blending.
- **Effort:** 3-6 engineer-months.
- **Biggest risks:**
  - Re-implements mature libraries at lower quality.
  - The stiffness that hurt re-rendered takes remains without motion data.
  - Months of work with nothing new reaching rideo's master-take route.

### O3: Hybrid: keep the desk, adopt proven engine components and motion data inside it (3.55)

Keep the desk, protocol v1 and the LLM-driven blocking. Add Rapier or Jolt (wasm) for collision queries and character control, recast-navigation for routes, glTF/VRM humanoids, a mocap clip library with retargeting, or a text-to-motion service. No change on rideo's side.

- **Continuity and structure leverage: 2.** It improves the previz itself, which new projects' frames and takes do not use. Nothing new reaches the films' continuity.
- **Previz cleanliness (clipping, contact, stiffness): 4.** Library capsule checks ran 40,320 limb tests in 42-80 ms in Node ([benchmarks.md](benchmarks.md)). Rapier's controller and recast routes stop walks through rocks. Clips or text-to-motion could reduce stiffness, but their effect on takes is unmeasured, and no off-the-shelf tool stages two-person contact.
- **Time to value: 4.** Checks can land in days and reach rideo with no rideo change: issue codes are plain strings, and every desk error already goes to rideo's blocking model (rideo packages/server/src/desk/api.ts:84; packages/shared/src/previz/index.ts:302-320). Routes, clips and a motion service take 1-3 weeks each.
- **Runtime fit for the automated pipeline: 4.** The wasm and JS libraries run in Node and the browser and start in 62-80 ms. A text-to-motion step adds a GPU host (Kimodo needs about 17 GB of VRAM) or per-second fees ($0.075-0.10/s, uthana.com/pricing).
- **Build and run cost: 3.** About 6-11 engineer-weeks across the parts: adapters into F-curves, a skin importer and retargeting (today glTF skins are dropped, per the 3de-inventory report), retuning, plus a GPU host or a paid motion API.
- **Protocol continuity and independence: 5.** No change on rideo's side, by definition.
- **Evidence and delivery risk: 3.** The checks are low-risk. The motion parts are unproven: the motion-guided take walked 'two humanoid mannequins' through the trail and cost 0.8 points (previz.md:512-513). JoltPhysics.js determinism depends on a build flag.
- **Browser desk fit: 4.** Single-threaded wasm builds need no SharedArrayBuffer (likely), but each library adds about 0.75-1.2 MB gzipped to the desk page.
- **Licence fit: 4.** The libraries are MIT or Apache-2.0 and so GPL-compatible. Motion data has traps: Mixamo's AI/ML clause, AMASS/SMPL non-commercial terms, HY-Motion's excluded territories. Kimodo's weights, CMU and Quaternius CC0 are usable.

- **Time to first value:** Days for library limb checks, which reach rideo's blocking loop with no rideo change; weeks for routes, clips and a motion service, whose effect on takes is unmeasured.
- **Effort:** About 6-11 engineer-weeks, plus a GPU host or a paid motion API.
- **Biggest risks:**
  - Motion parts may not help takes at all, given rideo's motion-guided result.
  - Clips need a skin importer and a retarget onto segmented mannequins, which reopens tuned constants.
  - Motion-data licences and the determinism of some builds are unverified.

### O4: Replace the desk's runtime with a popular web engine (2.15)

Port the desk's logic to Babylon.js, PlayCanvas, Godot web or Unity Web, and serve the desk page from that engine.

- **Continuity and structure leverage: 2.** At best it matches today's layout, months later; nothing new reaches rideo's films.
- **Previz cleanliness (clipping, contact, stiffness): 3.** After the port, Babylon 9 offers a character controller, Havok constraints, 2-bone IK and AnimatorAvatar retargeting: the same mechanics O3 gets as libraries.
- **Time to value: 1.** Months: about 41k desk lines tied to the SceneDoc model must be re-pointed and 42.6k test lines rebaselined (3de-inventory). Godot and Unity take longer.
- **Runtime fit for the automated pipeline: 2.** Babylon's NullEngine renders nothing in Node, and Godot has no Node runtime (web-engines-motion). Server renders would need a headless browser with software GL, a GPU, or the current CPU renderer kept anyway.
- **Build and run cost: 2.** 4-9+ engineer-months, with two runtimes during the transition.
- **Protocol continuity and independence: 3.** Protocol v1 could stay, but the embed page, MCP tools and exports would be rebuilt, so rideo's fake and fixtures must be re-verified.
- **Evidence and delivery risk: 2.** A big-bang port of rules tuned over 73 rounds to the mannequins' proportions. Godot's web export is WebGL 2 only, and its threads need cross-origin isolation (Godot 4.8 docs).
- **Browser desk fit: 3.** Babylon and PlayCanvas run in the iframe without SharedArrayBuffer; Godot and Unity Web downloads are heavier on phones.
- **Licence fit: 4.** Babylon is Apache-2.0, PlayCanvas and Godot MIT; Havok ships as a binary wasm, and Unity Web is proprietary.

- **Time to first value:** Months; nothing new reaches rideo before parity.
- **Effort:** 4-9+ engineer-months.
- **Biggest risks:**
  - Headless staging and renders on the server need a second path.
  - Regressions in the rules tuned to the mannequins.
  - Two runtimes during the transition, and rebuilt embed and MCP surfaces under rideo's fake and fixtures.

### O5: Unreal Engine or Unity as a server-side previz stager and renderer (1.65)

rideo drives a native engine on GPU servers (through Python, Remote Control or the Unity CLI), with Pixel Streaming when a person edits. The cheapest form keeps the TypeScript desk and uses the engine only as a renderer; it still scores low because better renders meet no measured need.

- **Continuity and structure leverage: 2.** Hosted models take only whole RGB images and videos. Coarse primitives captured nearly all the structural gain, and richer proxies cut 'Complete' by 4.8-7.9 points (rideo report :7-9, :21). Better renders buy no continuity, and a port only reaches today's layout.
- **Previz cleanliness (clipping, contact, stiffness): 3.** It has the best motion tooling (motion matching, IK Retargeter, GaiA with Kimodo), but GaiA and Mover are experimental (UE 5.9 release notes), and rideo's route does not use previz motion.
- **Time to value: 1.** 2-4 engineer-months for a renderer-only worker plus an engine specialist; 9-24 for a full desk (native-engines report).
- **Runtime fit for the automated pipeline: 2.** Fast once warm on a GPU, but container images are NVIDIA-only and 22-25 GB, a cold start stalls 2.5 min compiling shaders without a warm cache, and Python and object-ID passes run only in the Editor (UE 5.9 docs). rideo's desk container has no GPU.
- **Build and run cost: 1.** GPU servers (about $0.80/h per L4), engine specialists, Unity Pro/Industry seats with Build Server and floating licences, and the UE6 and Unity 7 migrations due in 2027.
- **Protocol continuity and independence: 2.** rideo would drive a new backend or a shim, and a third runtime cuts across the two projects' independence. UE's MCP server listens on localhost without authentication.
- **Evidence and delivery risk: 1.** It rests on experimental features and Editor-only parts. The research found no AI previz product built on a popular engine (ai-previz-practice), and Cine Tracer 2 has 34% positive reviews on Steam.
- **Browser desk fit: 1.** A person's desk needs Pixel Streaming with a GPU per user, or UE's experimental web target (about 141 MB of wasm). There is no phone or offline parity.
- **Licence fit: 1.** Unity's Editor terms (§2.1) forbid processing end users' data through SaaS without a separate grant (unity.com/legal/editor-terms-of-service/software, 16 Nov 2026). The UE EULA forbids combining engine code with GPL code and may charge royalties on products served over a network (pre-5.9 EULA, likely).

- **Time to first value:** Quarters: 2-4 engineer-months even for a renderer-only worker.
- **Effort:** 2-24 engineer-months, plus specialists, NVIDIA GPU servers, seats and licences.
- **Biggest risks:**
  - Licence conflicts: Unity's SaaS clause and the UE EULA's GPL ban.
  - Experimental or Editor-only parts on the critical path.
  - Better renders buy no measured gain on hosted models, and a third runtime breaks the independence the user asked for.

### O6: Need less 3D: layout and cameras only, motion left to the video model (4.45)

rideo uses the desk only for layout: marks in metres relative to the set, true heights with the coarsest proxies, the set with its world-fixed sun, and camera facts, all rendered as stills. Motion stays with the video model's master take in reference mode. Clip renders and pose rules leave rideo's path. All the work is in rideo, using existing 3D-Editor tools.

- **Continuity and structure leverage: 4.** It targets the faults left in the build made with the previz off (distances, scale, sun side; first-pass.md:1885-1890) through the channel rideo now uses. The master take starts from one still sent as a reference (rideo docs/design/coverage.md:69-77), and improvement 81 asks for a true-size line-up of the cast among the references (improvements.md:788-792). Not yet tested against image-model set plates, which already kept one sign in place in 20 of 21 frames (storyboard.md:99).
- **Previz cleanliness (clipping, contact, stiffness): 3.** It takes the previz's stiffness and clipping out of the take path (takes animated from frames showed no clipping; previz.md:477-478) and keeps poses coarse. Any pose it does stage is still checked only for bodies, at three frames.
- **Time to value: 5.** Existing tools are enough: desk_stage_brief, desk_shot_results, and render_image with any view, the path tracer and the sun (3D-Editor docs/mcp.md:1304-1336). A paired A/B is possible in about two weeks.
- **Runtime fit for the automated pipeline: 5.** Staging in 0.1-8 s and a still per view (the path tracer's default limit is 30 s) replace an 8-10 min clip render per scene, with fewer LLM passes.
- **Build and run cost: 5.** About 2-3 engineer-weeks in rideo and no new infrastructure; rideo stops depending on the pose churn.
- **Protocol continuity and independence: 4.** rideo adds one existing 3D-Editor tool, render_image, to its client and its fake; protocol v1 is unchanged.
- **Evidence and delivery risk: 4.** Low technical risk. The payoff depends on the desk's stills beating today's cut-out line-up and image-model plate.
- **Browser desk fit: 5.** The desk page is unchanged.
- **Licence fit: 5.** No new dependencies.

- **Time to first value:** About two weeks to a paired A/B on scenes 1-3.
- **Effort:** About 2-3 engineer-weeks in rideo; no 3D-Editor work required.
- **Biggest risks:**
  - The desk's stills may not beat the cut-out line-up (5.0 to 7.0) or the image-model plate (one sign kept in 20 of 21 frames).
  - A staged pose is still checked only for bodies at three frames, so a limb inside a rock can reach a still.
  - The light gate is untested; the light sentence alone did not stop the light flipping between shots.

### O7: Layout-first hybrid: O6 now, O3's collision parts, motion gated (added option) (4.55)

Added because the evidence splits O3: its collision parts answer a measured need (improvement 70) at small cost, while its motion parts do not yet. The 3D-Editor keeps its own engine. rideo uses the desk's layout, true sizes, world-fixed sun and per-shot facts now, as in O6, and also uses the facts as an answer key for its review and as a light gate. In parallel, the 3D-Editor replaces hand-written contact work with per-frame checks of a capsule per bone, on a proven library (Rapier) or its own BVH. It also adds a lit set plate and each character's body plan, and pauses pose rules written for one film. Clip libraries or text-to-motion come only after an A/B earns them.

- **Continuity and structure leverage: 4.** The same channel as O6, plus the key-light side of each shot as a binary answer key and a light gate (rideo improvements.md:638-643; report conclusion).
- **Previz cleanliness (clipping, contact, stiffness): 4.** As O6, plus checks that find the 48 limb runs (library tests took 42-80 ms for 40,320 capsules). Any stills or clips the desk still renders are clean, and contact criticals (8 of 102) are resolved before review instead of blocking the gate.
- **Time to value: 5.** rideo's first paired A/B comes in about two weeks, as in O6. The checks land in days and reach rideo's blocking loop with no rideo change.
- **Runtime fit for the automated pipeline: 5.** As O6; the checks add well under a second per scene.
- **Build and run cost: 5.** About one engineer-month across both teams (2-3 weeks in rideo, 1-2 weeks in the 3D-Editor in parallel), with one Apache-2.0 library or none.
- **Protocol continuity and independence: 4.** As O6; new check codes need no protocol change.
- **Evidence and delivery risk: 4.** As O6. Whether the check library stays deterministic under the desk's golden tests is untested; the fallback is the in-house pointInside method (18 s of CPU per film).
- **Browser desk fit: 5.** Single-threaded Rapier, or no library at all: no SharedArrayBuffer needed (likely).
- **Licence fit: 5.** Apache-2.0 or MIT code only, and no motion data.

- **Time to first value:** About two weeks to rideo's first paired A/B. The limb checks reach rideo's blocking loop within days, with no rideo change.
- **Effort:** About one engineer-month across both teams, in parallel. A 2-3 week motion pilot follows only if earned.
- **Biggest risks:**
  - As in O6, the desk's stills may not beat today's cut-outs and image-model plates.
  - The library's determinism under the golden-fingerprint tests is untested.
  - More reported errors could lengthen rideo's blocking loop unless each one carries fix data.

### Recommendation

Answer: keep the 3D-Editor's own engine. Do not use a popular game engine, and do not grow the 3D-Editor into a game engine in-house either. Keep its TypeScript engine as the desk's runtime and use it layout-first. Borrow proven open-source engine parts only where rideo has measured a need (O7, 4.55 of 5). Totals on a 1-5 scale: O7 4.55, O6 4.45, O3 3.55, O2 3.20, O1 2.95, O4 2.15, O5 1.65.

Why this is the quickest route to value:
- After the pull (rideo feb6949, 13 Dec; 3D-Editor 6805509, 10 Dec), rideo's best route films each scene as one master take from references, with a locked camera. It draws frames without the previz and sends no desk facts (rideo packages/server/src/domain/projects.ts:96-114).
- No previz route moved the scene review (docs/design/previz.md:500-502), and 51 staging rounds held the previz review at 5.6-6.3.
- What rideo's films still lack is metric: distances between set pieces, true sizes, and which side the sun is on in each shot (docs/design/first-pass.md:1885-1890).
- The desk already computes all of this in seconds on a CPU. rideo can get it today through existing MCP tools: desk_stage_brief, desk_shot_results and render_image.
- A game engine adds GPU rendering, physics and animation. rideo has measured no need for any of them, and they would cost months of porting, GPU servers and licence conflicts (Unity's SaaS clause, the UE EULA's ban on GPL code).
- Building game-engine mechanics in-house spends months on what Rapier, Jolt and recast already ship.

So "quick use" means:
- In the next two weeks, rideo feeds the desk's true-size cast line-up, its layout of the opening marks and each shot's light into its master-frame and review steps, and makes the desk stage fast and pass/fail.
- In parallel, the 3D-Editor replaces hand-written contact rules with per-frame limb checks on a collision library (item 70; rideo needs no change) and adds a lit set plate (item 71).
- Mocap or text-to-motion waits for an A/B showing that previz motion helps takes.

O6 alone is a near-tie, 0.10 lower. Choose it if the 3D-Editor team cannot spare a week. The arithmetic is at the end of this note.

### Plan

| # | Step | Repository | Effort | Success measure |
|---|---|---|---|---|
| 1 | Docs first, then desk stills for the master frame (improvement 81). Stage each scene's brief, then use the 3D-Editor's existing render_image (server path tracer, the set's world-fixed sun) to render a line-up of the cast at true heights and a wide of the opening marks. Send both as references wherever the master frame and the take's start frame are drawn. Add render_image to rideo's desk client, its fake 3D-Editor and the mirrored fixtures, with unit, integration and e2e tests. | rideo | 3-5 days | A paired A/B on the hiking film's scenes 1-3, three watches per arm, against today's cut-out line-up and image-model plate: still-stage continuity of at least 7.0 with no hand work, scale and set-distance issues per watch at least halved, and a scene review no lower. |
| 2 | Desk facts as the review's answer key, plus a light gate (improvement 69). Turn desk_shot_results (who stands left or right, the side of the line, the key-light side, adjusted for reverse angles) into pass/fail checklist items in the scene review. Make a take again when its key light disagrees. | rideo | 3-5 days | Light flips at a cut fall to at most 0.3 per watch (from 0.9-1.8 with the light sentence and 1.0-1.3 without), and the continuity score rises by at least 0.5 on scenes 1-3, paired, three watches. Repeated watches of one cut agree more closely than item 68's one-point spread. |
| 3 | A fast, pass/fail desk stage for projects whose frames and takes do not use previz clips: stills and facts only (no clip export); a staging accepted once the desk's checks pass and the plan agrees; one LLM blocking pass plus the desk's own moves; no 1-10 previz review loop. | rideo | 1-3 days | Median rideo_previz_stage_seconds under 3 min per scene (from 13-37 min of staging plus an 8-10 min render), no previz review rounds, and a storyboard review no lower than the current set-plate route. |
| 4 | Per-frame limb checks (improvement 70): a capsule per bone against set-piece solids and the other actors, every frame or every second frame, reported as desk issues with fix data. Use Rapier (Apache-2.0, deterministic wasm) or the core's own BVH and pointInside; three-mesh-bvh would add three.js to the core. No protocol change is needed: rideo already passes every desk error to its blocking model. | 3D-Editor | 3-5 days, in parallel with steps 1-3 | rideo's probe finds no unreported limb runs on the 11 staged scenes (48 today). Contact and clipping issues in previz reviews fall to at most 0.3 per watch (from 0.6-1.7). Checks take under 1 s per scene, and the golden tests stay stable. |
| 5 | Layout outputs that rideo uses, instead of more pose rules: a lit plate of the set without the cast (improvement 71); each cast member built with its own body plan at true height (a primate kind, no humanoid stand-ins); and the key-light side in each shot's results. Pause hand-written pose and wording rules written for one film. | 3D-Editor | 1-2 weeks, in parallel | In rideo's paired plate A/B, set pieces changing size or place (0.7-1.2 per watch today) and light flips (0.9-1.8 per watch) are lower than with the image-model plate, with no criticals for a wrong species or a mannequin. |
| 6 | Decision checkpoint at week 3. Keep the desk stage and its gate on for new projects only if steps 1, 2 and 5 lift scene continuity by at least 0.5 (paired, three watches). Otherwise keep the desk for facts only and turn its renders off. Start no engine port either way. | rideo | 0.5 day | The decision and its numbers are recorded in docs/improvements.md, and desk compute stays under 10 CPU-minutes per film. |
| 7 | A gated motion pilot, run only if a route that re-renders previz motion comes back. Wordless choreography shots (13 of the hiking film's 85) get their motion from CC0 clips (Quaternius) retargeted onto the mannequins in the 3D-Editor, or from text-to-motion (Kimodo's commercially usable weights). If rideo makes the call, it goes through mm-gateway's proxy. | both | 2-3 weeks | Routed shots' take scores are at least the master take's on three scenes, physics is at least 5.44 (the frame routes' score), and no mannequin criticals appear. |

### What would change the answer

- rideo moves to open-weight video models on its own GPUs (roadmap item 21, not done: rideo docs/roadmap.md:230-231). Depth, pose, camera and track inputs would then carry the 3D scene precisely. That would raise the value of O3's motion parts, the desk's extra passes and GPU rendering, and a timed test of a GPU render worker (O5's cheapest form) would become worth running.
- A paired A/B (three watches per arm) shows that previz-driven motion, from mocap clips or text-to-motion, beats the master take on wordless choreography shots. O3's motion parts would then move from gated to next.
- The desk's true-size line-up and lit plate fail to beat today's cut-outs and image-model plates on continuity. The desk's value to rideo would then shrink to facts used as the review's answer key: turn the desk stage off for master-take projects and still invest nothing in engines.
- The user makes a desk that a person edits (browser, phones, offline) a first-class product, or asks for game-like interaction. Web-engine parts would then matter more (O3, perhaps O4 for Babylon tooling); a native engine would still fail the iframe and phone contract.
- A hosted video model starts taking numeric 3D input (a camera path, 3D boxes, tracks). The desk's metric layout would get a direct channel, which raises O6 and O7 further.
- Measured timings (rideo_previz_stage_seconds, rideo_desk_api_call_seconds) show that the desk, not the LLM or the clip render, dominates staging time. Runtime work in the 3D-Editor would then rise in priority; a GPU pays off only if renders stay on the path.
- The check library cannot be made deterministic under the desk's golden tests. The in-house probe method (O2's first piece, 18 s of CPU per film) would replace it, and the answer would still be the own engine.
- Engine licences change (for example, Unity allowing Editor SaaS) or GPUs arrive in rideo's deployment. O5's cost would fall, but the measured need it lacks would still be missing.

## The engineering judge

Lens: integration size, the two projects' independence, the headless runtime, browser and phone fit, automation, licences, team skills and the chance of a stall. O3 is split into O3a and O3b; O4 and O5 are scored on their most favourable variants.

### Criteria

| Criterion | Weight | Why |
|---|---|---|
| C1 Integration size and time to first value | 15 | The user asked for 'quick use'. Moving the desk to another host means moving 54,206 lines of desk code and 42,638 lines of desk tests (3D-Editor packages/core/src/desk and packages/core/test/desk*.test.ts, wc -l, verified). rideo's side of the contract is about 3.5k lines of server and shared code plus 2.7k lines of web code (rideo packages/server/src/desk/api.ts 358, jobs/handlers/previz.ts 778, previz-review.ts 372, packages/mock-gateway/src/desk.ts 484, packages/shared/src/previz 1,506, packages/web/src/features/desk 2,675; wc -l, verified). |
| C2 Independence of the two projects | 15 | The user requires it explicitly ('as independent as possible ... to support parallel development'). Today the two projects share no code and no server, and talk only through the frozen desk protocol v1 and MCP (3D-Editor docs/embedding.md:3-13; rideo docs/design/director-desk.md:15-16, verified). rideo reads issue codes as plain strings, so a check the desk adds needs no rideo change (rideo packages/server/src/desk/api.ts:84,93; packages/server/src/jobs/handlers/previz.ts:712, verified). |
| C3 Headless server runtime: CPU speed, determinism, cost | 15 | This is the 'fast enough at runtime' half of 'quick use'. One previz.stage job can stage a scene up to 11 times before it renders (rideo packages/server/src/jobs/handlers/previz.ts:381-567; packages/shared/src/previz/index.ts:287-293, verified). The 3D-Editor runs CPU-only in a node:22-alpine image built for amd64, arm64 and arm/v7 (3D-Editor Dockerfile; .github/workflows/docker.yml:28; rideo docker-compose.yml:45-58, verified). Golden tests freeze staging fingerprints (3D-Editor packages/core/test/desk-brief-golden.test.ts, verified). |
| C4 Browser, offline and mobile fit | 10 | The desk is a cross-origin COEP iframe that 'never needs SharedArrayBuffer', and rideo gives it no cross-origin-isolated permission (3D-Editor docs/embedding.md:32-36; rideo packages/web/src/features/desk/DeskPanel.tsx:27, verified). It is tested at desktop and phone sizes (3D-Editor docs/embedding.md:1208), and rideo requires mobile e2e (rideo AGENTS.md:9), both verified. Weighted 10, not 15: for rideo a person editing in the desk is optional. What a person stages is rendered as-is and never restaged (rideo docs/design/previz.md:122-124, 380-383), and its effect on scores is unmeasured. |
| C5 Automation by agents (MCP/REST) | 10 | rideo's server is an MCP client calling 11 of the 3D-Editor's tools (rideo packages/server/src/desk/api.ts:129-357), tested against a 484-line fake (packages/mock-gateway/src/desk.ts). REST and MCP must call the same service (rideo AGENTS.md:16-17). All verified. Every TypeScript option keeps this surface; only the engine options have to rebuild it. |
| C6 Licensing and asset rights | 10 | The 3D-Editor is GPL-3.0-only and rideo is MIT (3D-Editor package.json:6; rideo package.json:7, verified). Previz renders go to commercial video models as inputs, so engine EULAs, asset terms and AI-input clauses decide whether an option can be used in a SaaS at all. |
| C7 Team skills and maintenance | 10 | Both teams write TypeScript (Node 22 and 24). The baseline's churn is itself a maintenance risk. Between 1cac5ac (2026-11-28) and 6805509 (2026-12-10), words.ts grew from 769 to 2,785 lines and the desk from 38,765 to 54,206 lines (git show and wc -l, verified). The last commit fixed lint 'which kept main's CI red' (6805509 subject, verified). |
| C8 Chance of failure or stall | 15 | This scores the chance that an option fails or stalls, or leaves open the engine-related gaps rideo measured. The history shows stalls: rounds r23-r73, 2-2.5 h each, stayed at 5.6-6.3 (rideo reports/3D previz for AI video generation.md:123; durations from a log outside the repo, likely), and no previz route moved the scene review (rideo docs/design/previz.md:500-503, verified). The engine-related gaps are 48 limb runs and unrouted walks (rideo docs/improvements.md:645-654) and an 8-10 min CPU clip render per scene (rideo docs/design/first-pass.md:1626), both verified. Continuity between shots (163 of 544 issues, rideo docs/design/previz.md:514) is not an engine question, and no option closes it. |

### Scores (1–5) and weighted totals

| Criterion (weight) | O7 | O6 | O3a | O1 | O2 | O3b | O4 | O5 |
|---|---|---|---|---|---|---|---|---|
| C1 Integration size and time to first value (15) | 4 | 5 | 4 | 5 | 2 | 2 | 2 | 1 |
| C2 Independence of the two projects (15) | 5 | 5 | 5 | 5 | 5 | 5 | 4 | 1 |
| C3 Headless server runtime: CPU speed, determinism, cost (15) | 5 | 5 | 5 | 4 | 4 | 4 | 3 | 1 |
| C4 Browser, offline and mobile fit (10) | 5 | 5 | 5 | 5 | 5 | 4 | 4 | 1 |
| C5 Automation by agents (MCP/REST) (10) | 5 | 5 | 5 | 5 | 5 | 4 | 3 | 2 |
| C6 Licensing and asset rights (10) | 5 | 5 | 5 | 5 | 4 | 4 | 4 | 2 |
| C7 Team skills and maintenance (10) | 4 | 5 | 3 | 2 | 2 | 3 | 3 | 1 |
| C8 Chance of failure or stall (15) | 5 | 3 | 4 | 1 | 2 | 2 | 2 | 1 |
| **Total** | **4.75** | **4.70** | **4.50** | **3.95** | **3.55** | **3.45** | **3.05** | **1.20** |

### O7: O6 + O3a: a thin metric layout service with two narrow mechanics (4.75)

A merged option. O6 decides what rideo asks of the desk and O3a decides how the desk builds the few mechanics left in scope, so they complement each other rather than compete. In rideo: render only the frames the review reads, and accept a staging once its binary checks pass. In the 3D-Editor's core: per-frame limb capsules and routed walks, built first on the editor's own GJK/EPA and BVH, with Rapier, Jolt or recast-navigation wasm behind a query interface where they are faster. Protocol v1 and the 11 MCP calls stay unchanged.

- **C1 Integration size and time to first value: 4.** O6 takes days in rideo and O3a takes days to two weeks in the 3D-Editor. The two run in parallel, and neither requires a port.
- **C2 Independence of the two projects: 5.** No protocol change. The new check codes are additive, and rideo reads codes as strings (rideo packages/server/src/desk/api.ts:84,93, verified). Each repository ships on its own.
- **C3 Headless server runtime: CPU speed, determinism, cost: 5.** Combines O3a's queries, verified deterministic across Node and Chrome in this session (or the in-house GJK/EPA), with O6's removal of the 8-10 min whole-clip render per scene (rideo docs/design/first-pass.md:1626, verified). Stays CPU-only.
- **C4 Browser, offline and mobile fit: 5.** Same desk page. The wasm ran without SharedArrayBuffer under COEP require-corp in a page and in a module worker (verified, spike).
- **C5 Automation by agents (MCP/REST): 5.** Same MCP surface, with fewer render calls.
- **C6 Licensing and asset rights: 5.** Adds only GPL-3-compatible MIT or Apache-2.0 code, or none at all if the checks use the in-house GJK/EPA (https://www.gnu.org/licenses/license-list.html, verified).
- **C7 Team skills and maintenance: 4.** rideo stops feeding pose fixes into the desk's rules, so the rule layer stops growing on rideo's account. Adds one small dependency, or none.
- **C8 Chance of failure or stall: 5.** Closes the engine-related gaps rideo measured: item 70's limb checks and routed walks (rideo docs/improvements.md:645-654) and the render time. It has the lowest failure risk of any option that closes anything. Continuity between shots stays with item 71 (rideo docs/improvements.md:656-662), not with an engine.

- **Time to first value:** Days for the first gains (fewer renders, limb checks); 2-3 weeks to complete
- **Effort:** About 2-4 engineer-weeks across both repositories, in parallel, with no protocol change
- **Biggest risks:**
  - Gains may not show in the scene review. Contact was about 21 of 644 previz issues (rideo docs/design/previz.md:474-476), and no previz route moved the scene review (previz.md:500-503).
  - Rapier 0.21 and recast-navigation 0.44 are 0.x releases whose APIs can change. Determinism was verified only in Node 22.23 and Chrome 158 on x86-64, not in Safari, Firefox or on arm.
  - Accepting a staging on binary checks could pass work the review would have caught. Watch rideo_previz_stagings_total and run the paired A/B.
  - Continuity between shots (163 of 544 issues) stays open. It needs a shared plate and an answer key, not an engine.

### O6: Need less 3D: layout, true sizes, light and cameras only (4.70)

rideo uses the desk only for what it has measured value from: metric marks, true sizes, set pieces, the world-fixed sun, lens and move, and checks with fixes. It renders only the frames its review reads instead of whole clips, accepts a staging once binary checks pass, and leaves motion to the video model (frame-animated master takes, as new projects already do). Scored without adding new motion services, which would bring O3b's costs.

- **C1 Integration size and time to first value: 5.** Mostly rideo configuration. New projects already draw frames without the previz and animate takes from frames (rideo packages/server/src/domain/projects.ts:114, verified). What remains is rendering stills instead of clips and accepting stagings on binary checks: days of work.
- **C2 Independence of the two projects: 5.** rideo makes fewer desk calls, the protocol does not change, and the 3D-Editor's own roadmap is untouched.
- **C3 Headless server runtime: CPU speed, determinism, cost: 5.** Staging stays in seconds (3D-Editor docs/director-desk.md:2874-2876, verified). Dropping whole-clip renders removes the 8-10 min CPU render per scene (rideo docs/design/first-pass.md:1626, verified). render_image can render chosen frames on the server with renderer 'software' (3D-Editor apps/server/src/mcp/rendering.ts:193, likely; selecting each shot's camera is untested).
- **C4 Browser, offline and mobile fit: 5.** The desk page is unchanged for anyone who still edits.
- **C5 Automation by agents (MCP/REST): 5.** Fewer and simpler MCP calls, so the fake and the tests get simpler too.
- **C6 Licensing and asset rights: 5.** No new assets, engines or providers.
- **C7 Team skills and maintenance: 5.** Less code on rideo's side and no new dependency. rideo stops feeding pose fixes into the 3D-Editor's rule layer.
- **C8 Chance of failure or stall: 3.** Keeps the only previz gain rideo has measured (layout on storyboards, 6.43 vs 6.00: rideo docs/design/previz.md:503, verified) and cuts time. But it leaves item 70's limb clipping in the frames the gating previz review still watches (the gate: rideo docs/design/previz.md:31-36, verified).

- **Time to first value:** Days
- **Effort:** About 1 engineer-week in rideo; none in the 3D-Editor
- **Biggest risks:**
  - Item 70 stays open: 48 limb runs in 8 of 11 scenes (rideo docs/improvements.md:645-654).
  - Nobody has tested whether the previz stage helps master-take projects at all. It may be dead weight, or it may carry more than it seems.
  - If a later route re-renders clips (such as routed motion-only takes), limb clipping and unrouted walks come back.

### O3a: Hybrid, narrow: proven collision and routing components inside the desk (4.50)

Split from O3, because its cost, licences and runtime needs differ sharply from motion data. Keeps the desk, protocol v1 and the LLM-driven blocking, and adds per-frame limb capsules with swept checks, routed walks and, only where needed, a capsule controller. Built on the in-house GJK/EPA and BVH, or on Rapier 0.21 (Apache-2.0), Jolt 1.1.2, three-mesh-bvh 0.10.1 or recast-navigation 0.44 (all MIT) inside packages/core, in Node and in the browser. The review-round loop is unchanged.

- **C1 Integration size and time to first value: 4.** Days for the limb checks: rideo's probe already did most of the work in 18 s of CPU for 11 scenes (rideo docs/improvements.md:645-654; reports/3D previz for AI video generation.md:70, verified). One to two weeks for routes or a controller (web-engines-motion estimate, uncertain). The costs are mesh adapters, keying into F-curves and re-baselining the golden tests.
- **C2 Independence of the two projects: 5.** All work stays inside the 3D-Editor. New codes are additive: rideo reads codes as strings (packages/server/src/desk/api.ts:84,93) and parses fixes with safeParse (packages/shared/src/previz/index.ts:343), verified.
- **C3 Headless server runtime: CPU speed, determinism, cost: 5.** Verified in this session: Rapier 0.21 and Jolt 1.1.2 gave bit-identical hashes in Node 22.23 and Chrome 158, in a page and in a module worker, under COEP require-corp and without SharedArrayBuffer. Rapier's KinematicCharacterController moved 4 walkers through 720 frames in 70-151 ms, and 40 dynamic bodies took 12-36 ms for 240 steps ([benchmarks.md](benchmarks.md)). The earlier bench checked 40,320 limb capsules in 42-80 ms. Wasm runs on every architecture the amd64/arm64/armv7 image targets (3D-Editor .github/workflows/docker.yml:28); speed on arm is untested.
- **C4 Browser, offline and mobile fit: 5.** No SharedArrayBuffer needed. The desk's CSP is frame-ancestors only, so wasm compiles (3D-Editor apps/server/src/desk-embed.ts:163, verified). Each library adds 0.75-1.17 MB gzipped (web-engines-motion, verified there). Phone speed is untested.
- **C5 Automation by agents (MCP/REST): 5.** Same operators; results flow through desk_shot_results as they do today.
- **C6 Licensing and asset rights: 5.** The FSF lists Apache-2.0 as 'compatible with version 3 of the GNU GPL' and Expat (MIT) as 'compatible with the GNU GPL' (https://www.gnu.org/licenses/license-list.html, read 2026-12-14, page undated, verified). Avoid Havok, which ships only a binary wasm.
- **C7 Team skills and maintenance: 3.** The wrappers are small and in TypeScript, but 0.x APIs can break. The direction and text rules, about two-thirds of recent commits (3de-inventory, likely), keep growing unless rideo's scope is cut (see O7).
- **C8 Chance of failure or stall: 4.** Closes item 70 as rideo specified it, including 'no physics simulation of the figures' (rideo docs/improvements.md:645-654, verified), at low technical risk. But contact was only about 21 of 644 previz issues (rideo docs/design/previz.md:474-476, verified), and the round-chasing loop that stalled is unchanged.

- **Time to first value:** Days for the limb checks; 1-2 weeks for routed walks
- **Effort:** About 1-3 engineer-weeks in the 3D-Editor; none in rideo
- **Biggest risks:**
  - The review rounds and the rule growth continue unless the scope is cut.
  - 0.x wasm APIs. Jolt's start-up took 0.7-0.9 s in Node in this session's runs (16-69 ms in Chrome), a one-off cost per process.
  - three-mesh-bvh tests triangles only and missed limbs lying wholly inside solids (417 vs 539 hits in the earlier bench), so the checks need solid queries.

### O1: Keep own engine + hand-written desk rules (baseline) (3.95)

The baseline of the last two weeks: the 3D-Editor's own TypeScript engine (three.js 0.187 viewport, its own rigid bodies, a CPU rasterizer and path tracer) gets more hand-written desk rules after each previz review round, and no new mechanics.

- **C1 Integration size and time to first value: 5.** Nothing to build or port: the desk already serves all 11 MCP calls rideo makes (rideo packages/server/src/desk/api.ts:129-357, verified).
- **C2 Independence of the two projects: 5.** Protocol v1 and MCP stay untouched, and new rule codes reach rideo as plain strings (rideo packages/server/src/desk/api.ts:84,93; jobs/handlers/previz.ts:712, verified).
- **C3 Headless server runtime: CPU speed, determinism, cost: 4.** CPU-only and deterministic. Staging takes 0.1-0.4 s for 2 shots and 8 s for 60 (3D-Editor docs/director-desk.md:2874-2876, verified). But the clip render costs 8-10 min a scene, one scene at a time (rideo docs/design/first-pass.md:1626, verified).
- **C4 Browser, offline and mobile fit: 5.** The existing COEP iframe without SharedArrayBuffer, tested at desktop and phone sizes (3D-Editor docs/embedding.md:32-36, 1208, verified).
- **C5 Automation by agents (MCP/REST): 5.** Thirty zod-checked desk operators, each one undo step (3D-Editor docs/director-desk.md:35-38), already automated end to end by rideo's previz job (rideo packages/server/src/jobs/handlers/previz.ts:381-567), verified.
- **C6 Licensing and asset rights: 5.** Its own GPL-3.0-only code (3D-Editor package.json:6, verified), plus store assets recorded with their licences (3D-Editor docs/director-desk.md:131-136, per 3de-inventory, likely).
- **C7 Team skills and maintenance: 2.** TypeScript fits the team, but the rule layer is the risk. words.ts grew from 769 to 2,785 lines and the desk from 38,765 to 54,206 in twelve days (git, verified). 312 lines of desk code cite review rounds (3de-inventory, verified there), and main's CI was red until 6805509 (verified).
- **C8 Chance of failure or stall: 1.** Already stalled: rounds r23-r73 stayed at 5.6-6.3 (rideo reports/3D previz for AI video generation.md:123, likely). 149 of 284 commit messages cite one film (3de-inventory, verified there). Item 70's 48 limb runs stay unreported (rideo docs/improvements.md:645-654, verified).

- **Time to first value:** Nothing new: the previz review has sat at 5.6-6.3 since round 23 (likely)
- **Effort:** Ongoing, about 28 commits a day (284 commits from 2026-12-01 to 12-10, verified)
- **Biggest risks:**
  - The plateau continues: 51 rounds of 2-2.5 h each brought no gain.
  - Overfitting to the hiking film, and a regex layer for reading words that keeps growing.
  - Limb clipping and straight-line walks stay (3D-Editor docs/director-desk.md:2826-2834).

### O2: Grow the 3D-Editor into a game engine in-house (3.55)

Write the game-engine mechanics in-house in TypeScript on the existing physics (GJK/EPA, capsules, BVH): a kinematic character controller, limb capsules with per-frame checks, routing or a navmesh, joints and ragdolls, animation clips and blending.

- **C1 Integration size and time to first value: 2.** The limb-check slice is cheap on the existing GJK/EPA, capsules and BVH (3D-Editor packages/core/src/physics/gjk.ts:4-8, narrowphase.ts:20-24, verified). But the editor has no constraints (docs/features.md:260), no skin import (packages/core/src/io/gltf-import.ts:46) and no routing or controller (docs/director-desk.md:2826-2834), all verified. A controller, a navmesh, a constraint solver and clip blending together are months of engine work (uncertain).
- **C2 Independence of the two projects: 5.** All work stays inside the 3D-Editor, and protocol v1 does not change.
- **C3 Headless server runtime: CPU speed, determinism, cost: 4.** Stays CPU-only and deterministic, like the existing simulation (3D-Editor docs/features.md:257, verified). Ragdoll stepping and TypeScript queries add CPU time to each staging (inference).
- **C4 Browser, offline and mobile fit: 5.** Same page and runtime.
- **C5 Automation by agents (MCP/REST): 5.** Same operators and MCP tools.
- **C6 Licensing and asset rights: 4.** All its own code, but the clips for blending need a licensed motion source unless they are hand-authored (see O3b).
- **C7 Team skills and maintenance: 2.** The team would own a general physics and animation engine (7,858 lines of physics today, packages/core/src/physics, wc, verified) for needs rideo scoped as 'no physics simulation of the figures' (rideo docs/improvements.md:652-654, verified).
- **C8 Chance of failure or stall: 2.** Only the limb-check slice targets a measured gap. Active ragdolls take 'weeks of tuning' by practitioners' reports (rideo reports/3D previz for AI video generation.md:62, likely): a long build with no measured payoff.

- **Time to first value:** Days for the limb-check slice; months for the controller, navmesh, joints and blending (uncertain)
- **Effort:** Several engineer-months (uncertain; the team's recent ~3.7k lines a day does not shorten the tuning of solvers and blending), then permanent upkeep
- **Biggest risks:**
  - Scope creeps into a general engine that rideo's measured needs exclude.
  - Constraint solvers and ragdolls take long to tune.
  - Clips for blending reopen the motion-licence questions of O3b.

### O3b: Hybrid, motion: skinned humanoids, mocap clips or text-to-motion inside the desk (3.45)

Split from O3. Import skinned glTF/VRM humanoids and drive the desk's figures from a mocap clip library with retargeting, or from a text-to-motion service. Scored on its most favourable variant, a bundled CC0/CMU clip library retargeted onto the mannequins. The text-to-motion service variant scores about 2.80 (C2 3, C3 3, C4 3, C6 3).

- **C1 Integration size and time to first value: 2.** Needs a skin importer first, since glTF skins are dropped today (3D-Editor packages/core/src/io/gltf-import.ts:46, verified), and retargeting onto 17 figure kinds. A first clip takes 1-2 weeks (web-engines-motion estimate, uncertain), and then constants tuned over 73 rounds reopen (3de-inventory, likely).
- **C2 Independence of the two projects: 5.** A bundled library stays inside the 3D-Editor. The text-to-motion variant scores 3: the 3D-Editor container 'calls nothing' (rideo docker-compose.yml:58), and rideo's AI calls must go through mm-gateway (rideo AGENTS.md:13-15), both verified.
- **C3 Headless server runtime: CPU speed, determinism, cost: 4.** Clip playback is cheap CPU work and deterministic. The text-to-motion variant needs about 17 GB of VRAM for Kimodo (https://github.com/nv-tlabs/kimodo, v1.2 2026-10-15) or a paid API at $0.075-0.10 per second (https://uthana.com/pricing), both verified by web-engines-motion.
- **C4 Browser, offline and mobile fit: 4.** Clips add megabytes to the desk download; offline works once they are cached (inference). A generation service would not work offline.
- **C5 Automation by agents (MCP/REST): 4.** Operators need clip parameters; otherwise the MCP surface is unchanged.
- **C6 Licensing and asset rights: 4.** Quaternius (CC0, https://quaternius.com/packs/universalanimationlibrary.html) and CMU ('free for all uses', no resale, http://mocap.cs.cmu.edu/) are clean. The common sources are out: Mixamo's AI/ML clause (Additional Terms of 2021-06-23), the non-commercial terms of AMASS and SMPL, and HY-Motion's territory exclusions (all verified by web-engines-motion).
- **C7 Team skills and maintenance: 3.** Curating and retargeting clips for humanoid and animal kinds is ongoing content work for a team that writes code.
- **C8 Chance of failure or stall: 2.** Unproven for rideo. New projects animate takes from frames (rideo packages/server/src/domain/projects.ts:114), and re-rendered takes had the lowest physics score, 5.11 (rideo docs/design/previz.md:509), both verified. No commercially licensed model stages two-person contact (web-engines-motion, verified there).

- **Time to first value:** 1-2 weeks to a first retargeted clip; value unproven until an A/B
- **Effort:** About 1-2 engineer-months including skin import, retargeting and re-tuning (uncertain); a text-to-motion service adds GPU operations
- **Biggest risks:**
  - Licence traps in the common motion sources.
  - Humanoid clips do not fit animal kinds, and no source covers two-person contact.
  - It reopens constants tuned for the mannequins.

### O4: Replace the desk runtime with a popular web engine (3.05)

Port the desk's runtime and logic to Babylon.js, PlayCanvas, Godot web or Unity Web. Scored on its most favourable variant, Babylon.js 9 (TypeScript, Apache-2.0, a Havok character controller and constraints). By the same weights Godot 4.8 web scores about 2.05 and Unity Web about 1.65.

- **C1 Integration size and time to first value: 2.** The desk's document-model code must be re-pointed (54 of 90 desk files reference SceneDoc, grep, verified; about 41k lines per 3de-inventory), and 42,638 lines of tests re-baselined. That takes weeks to months (3de-inventory, uncertain). Godot or Unity would mean a rewrite (score 1).
- **C2 Independence of the two projects: 4.** Protocol v1 can survive the port, but staging behaviour shifts for rideo during and after it, and the 3D-Editor's desk work stalls meanwhile.
- **C3 Headless server runtime: CPU speed, determinism, cost: 3.** In Node, Babylon runs only under NullEngine, which 'does not produce any rendering' (https://doc.babylonjs.com/setup/support/serverSide, Babylon 9, verified by web-engines-motion). The CPU rasterizer would have to stay as a second renderer. Godot's --headless renders nothing (likely).
- **C4 Browser, offline and mobile fit: 4.** Babylon runs in the same browsers without SharedArrayBuffer. Godot 4.8 web is WebGL 2 only, cannot export C#, and needs COOP and COEP for threads (https://docs.godotengine.org/en/4.8/tutorials/export/exporting_for_web.html, 4.8, verified).
- **C5 Automation by agents (MCP/REST): 3.** The 30 desk operators, each one undo step in the scene document (3D-Editor docs/director-desk.md:35-38, verified), must be rebuilt on another scene model.
- **C6 Licensing and asset rights: 4.** Babylon is Apache-2.0, which is GPL-3-compatible. @babylonjs/havok 1.3.14 is MIT but ships only a prebuilt wasm with no source (npm tarball, verified by web-engines-motion). Unity Web brings plan tiers and Editor terms (score 1).
- **C7 Team skills and maintenance: 3.** Still TypeScript, but the team must own two scene models or one large port. Godot and Unity need GDScript, C++ or C#.
- **C8 Chance of failure or stall: 2.** An engine would replace only about 50-60 of the last 284 commits' worth of mechanics; direction rules and text reading move unchanged (3de-inventory, likely). That is months of porting that close none of rideo's measured gaps.

- **Time to first value:** Months (uncertain); longer for Godot or Unity
- **Effort:** Several engineer-months for Babylon (3de-inventory says weeks at its recent pace; uncertain); a rewrite for Godot or Unity
- **Biggest risks:**
  - A long port with no measured gain.
  - Server rendering splits in two: NullEngine renders nothing.
  - Behaviour drifts for rideo while the golden baselines are reset.

### O5: Native engine (Unreal/Unity) as rideo's server-side stager and renderer (1.20)

Unreal Engine 5.9 or Unity 6.7 on GPU servers stages and renders the previz for rideo, automated through Python, Remote Control or a CLI, with Pixel Streaming when a person edits. Scored on its most favourable variant: an Unreal packaged runtime with a stager written from scratch, since the GPL desk cannot be combined with UE code. A renderer-only variant that keeps the TypeScript desk and renders its keyed output on a UE GPU worker scores about 2.15.

- **C1 Integration size and time to first value: 1.** 9-24 engineer-months for a full stager, or 2-4 for renderer-only (native-engines estimates, uncertain). rideo would also replace its 358-line client, 778-line job and 484-line fake (wc, verified).
- **C2 Independence of the two projects: 1.** rideo would drive a third runtime directly, or the desk would be rebuilt inside an engine. UE's licence bars combining engine code with GPL code (Epic FAQ and EULA excerpts via search, https://www.unrealengine.com/en-US/faq, likely), so the GPL desk cannot be reused inside UE.
- **C3 Headless server runtime: CPU speed, determinism, cost: 1.** Needs NVIDIA GPU servers: 'Linux images only support NVIDIA GPUs' (https://dev.epicgames.com/documentation/en-us/unreal-engine/known-limitations-of-containers-in-unreal-engine, UE 5.9, read 2026-12-14, verified). Images run 22.6-24.9 GB (Docker Hub mirror, likely). A cold shader compile without a warm cache stalls 2 min 34 s (Epic forum, Sep 2026, verified by native-engines). Today's image is CPU-only and multi-arch.
- **C4 Browser, offline and mobile fit: 1.** Editing needs Pixel Streaming, with a GPU per user and scaling you build yourself (https://dev.epicgames.com/documentation/en-us/unreal-engine/hosting-and-networking-guide-for-pixel-streaming-in-unreal-engine, 5.9, verified by native-engines). Nothing works offline, and UE's web target is experimental (UE 5.9 release notes, verified there).
- **C5 Automation by agents (MCP/REST): 2.** Unreal's Python is Editor-only, and Unreal MCP listens on 127.0.0.1 without authentication (5.9 docs, verified by native-engines). Unity's Editor may not 'process data ... for End Users ... through any ... software-as-a-service (SaaS)' without a separate grant (https://unity.com/legal/editor-terms-of-service/software section 2.1, updated 2026-11-16, verified).
- **C6 Licensing and asset rights: 2.** UE 5.9 needs no seat for rendered video and images (https://gamefromscratch.com/unreal-engine-5-9-released-eula-changes/, 2026-12-10, likely), but royalties on functionality served over a network need legal review (uncertain). Unity's Asset Store EULA forbids using assets as AI inputs (https://unity.com/legal/as-terms section 2.2.1.1(g), 2024-12-04, verified by native-engines).
- **C7 Team skills and maintenance: 1.** C++/Blueprint or C# for a TypeScript team, across a generation change: Unity 7 on CoreCLR arrives in early 2027 (https://unity.com/blog/unity-6.7-lts-is-now-available, 2026-12-09, verified by native-engines), and UE6 not before 2027 (likely).
- **C8 Chance of failure or stall: 1.** Neither engine turns shot words into blocking, applies camera grammar or checks limbs (native-engines). The only engine-native previz tool found, Cine Tracer 2, has 34% positive of 101 Steam reviews after more than three years in Early Access (https://store.steampowered.com/app/1774380, read 2026-12-14, verified by ai-previz-practice).

- **Time to first value:** Months before rideo can stage anything (uncertain)
- **Effort:** 9-24 engineer-months for a full stager, 2-4 for renderer-only, plus GPU operations (native-engines estimates, uncertain)
- **Biggest risks:**
  - NVIDIA-only GPU infrastructure, a GPU per editing user, and large images.
  - EULA conflicts: UE against the GPL; Unity's SaaS ban (section 2.1) and its ban on assets as AI inputs.
  - A rewrite of 54k lines plus tests in C++ or C# by a TypeScript team, while independence breaks.

### Recommendation

Answer: keep the 3D-Editor's own engine. Do not move the desk onto a popular game engine, and do not grow the 3D-Editor into a general game engine. Use the desk as rideo's thin, metric layout service (O6), and have the 3D-Editor add only the two game-engine mechanics rideo has measured a need for, per-frame limb capsules and routed walks (item 70), inside its own TypeScript core (O3a). Together that is O7.

Weighted totals on a 1-5 scale (sum of weight times score, divided by 100): O7 4.75, O6 4.70, O3a 4.50, O1 3.95, O2 3.55, O3b 3.45, O4 3.05 (Babylon; Godot web about 2.05, Unity Web about 1.65), O5 1.20 (renderer-only about 2.15). The top three are within scoring noise: moving 10 points between C1 and C8 swaps O6 and O7. The decisive gap is down to O4 and O5, which stay last under every weighting I tried.

The form:
- rideo renders only the frames its review reads, instead of 8-10 min CPU clips per scene (rideo docs/design/first-pass.md:1626).
- rideo accepts a staging once its binary checks pass, instead of chasing the 1-10 review (rounds r23-r73 stayed at 5.6-6.3: rideo reports/3D previz for AI video generation.md:123, likely).
- The 3D-Editor builds the limb checks first on its existing GJK/EPA and BVH (packages/core/src/physics/gjk.ts:4-8), and puts Rapier (Apache-2.0), Jolt or recast-navigation (MIT) wasm behind a query interface where they are faster.

Why, through the engineering and risk lens:
1. rideo's measured needs are layout and checks, not engine features. New projects draw frames without the previz and animate takes from frames (rideo packages/server/src/domain/projects.ts:114). No previz route moved the scene review (docs/design/previz.md:500-503). Item 70 asks for limb checks, routed walks and 'no physics simulation of the figures' (docs/improvements.md:645-654). All three verified.
2. The mechanics are safe inside the current engine. In this session, Rapier 0.21 and Jolt 1.1.2 gave bit-identical results in Node 22.23 and Chrome 158 (in a page and in a module worker, under COEP require-corp, without SharedArrayBuffer). Rapier's character controller moved 4 walkers through 720 frames in 70-151 ms ([benchmarks.md](benchmarks.md)). Their licences are GPL-3-compatible (gnu.org licence list). The desk's CSP lets wasm run (3D-Editor apps/server/src/desk-embed.ts:163). rideo reads check codes as strings, so it needs no change (rideo packages/server/src/desk/api.ts:84,93).
3. Popular engines break the hard constraints all at once:
   - Independence: rideo would drive a third runtime, and UE's licence bars combining its code with the GPL desk (likely).
   - The CPU-only multi-arch container: Epic's Linux images support only NVIDIA GPUs (verified), and Unity's Editor may not process end users' data in a SaaS (section 2.1, verified).
   - The phone-friendly COEP iframe: Pixel Streaming needs a GPU per user, and Godot web needs COOP and COEP for threads (verified).
   Meanwhile about four-fifths of the desk's recent work (direction rules, reading words, checks with fixes) would still have to be ported unchanged (3de-inventory, likely).
4. The runtime cost rideo actually pays is the CPU clip render, and rendering stills removes it without buying GPUs.

Defer motion data (O3b) until a paired A/B shows previz-driven motion beating frame-animated takes, and keep Mixamo- or AMASS-derived motion out of this SaaS.

How I changed the options:
- I split O3 into O3a (collision and routing) and O3b (motion data), because their cost, licences and runtime needs differ.
- I scored O4 and O5 on their most favourable variants.
- I added O7, because O6 sets the scope and O3a builds what remains inside it.

### Plan

| # | Step | Repository | Effort | Success measure |
|---|---|---|---|---|
| 1 | Measure where previz time goes before changing anything. Stage hiking-film scenes 1-3 and read rideo_previz_stage_seconds{source} and rideo_desk_api_call_seconds{tool} (rideo packages/server/src/metrics.ts:336-348). | rideo | S: under a day | A per-tool time table for desk_stage_brief, export_video and the LLM passes. I expect export_video at about 8-10 min a scene and desk_stage_brief at seconds. This table is the input for step 2. |
| 2 | Render only what rideo reads (O6). Update docs/design/previz.md first. For projects with takes 'frame' and frameGuide 'off', stop rendering whole clips: render the first, middle and last frame per shot that the review cuts, using the existing 3D-Editor tools (render_image with renderer 'software', or posters), and render a clip only when a person opens it. Update packages/mock-gateway/src/desk.ts and the integration and e2e tests at desktop and mobile sizes. | rideo | S-M: 2-4 days | Render time per scene, read from rideo_previz_stage_seconds and rideo_desk_api_call_seconds{tool='export_video'}, falls from 8-10 min to 2 min or less. The previz review on scenes 1-3 stays within ±0.3 of today's ~6/10 over three watches. No protocol change. |
| 3 | Accept stagings on binary checks (O6). A staging is accepted when no error-severity check remains after the desk's own moves. The previz review becomes advisory and is no longer chased in rounds, and any change is kept only after a paired three-watch review (item 68). | rideo | S: 1-2 days | Stagings per scene drop to 3 or fewer (from up to 11 plus review rounds), counted by rideo_previz_stagings_total{source,outcome}. The scene review mean on scenes 1-3 stays at 5.75 or above (paired, three watches). |
| 4 | Per-frame limb checks (item 70). Update the 'Limits and known gaps' in docs/director-desk.md first. Check a capsule per bone against set pieces and other actors on every frame, plus a swept test between frames. Report each hit with the limb, frames, depth and a fix as data, under new additive issue codes. Build on packages/core/src/physics (GJK/EPA, capsules, BVH). Adopt Rapier or Jolt wasm behind a query interface only if staging a 60-shot brief becomes slower than its current 8 s. | 3D-Editor | S: 3-5 days | Re-running rideo's probe on the 11 staged hiking scenes, the desk reports at least 45 of the 48 limb runs, including the 13 that fell between its old samples. Staging a 2-shot brief stays under 0.5 s. rideo's client code is unchanged. |
| 5 | Routed walks (item 70). Route walks round set pieces and each other before keying them, with a grid A* or recast-navigation 0.44 (MIT). Add Rapier's KinematicCharacterController only for decks, steps and slopes the probe still flags. Re-baseline the golden fixtures once. | 3D-Editor | M: 1-2 weeks | The probe finds no walk through a set piece or another actor in the 11 scenes. On routes that re-render clips, contact and clipping issues in previz reviews fall from 0.6-1.7 per watch to under 0.5. Staging time stays in seconds. |
| 6 | Guard the contract. The 3D-Editor, which owns protocol v1, documents the new check codes and adds them to its fixtures. rideo mirrors one fixture of each in its fake and tests. Protocol v1 and the 11 MCP calls stay as they are. | both (3D-Editor owns the contract; rideo mirrors fixtures) | S: about a day each | rideo's desk-api and previz integration tests pass against both the fake and a real 3D-Editor build, with no client change. |
| 7 | Decide with a paired A/B on scenes 1-3, three watches per arm: today's previz stage, against steps 2-5, against the previz stage switched off for master-take projects. | rideo | M: about a week, plus roughly $40-45 per arm that redraws frames (rideo docs/design/previz.md:492-498) | The chosen arm has a scene review mean of at least 5.75 and keeps continuity in or above today's 3.3-4.2 band. If 'previz off' ties, make the stage optional and off for master-take projects. |
| 8 | Optional: stop the regex layer growing on rideo's account. Add optional, additive structured fields to the blocking (step limits, stances, contacts held to the cut, look targets), so rideo's LLM states what words.ts now infers. | 3D-Editor first (schema), then rideo (emit the fields) | M: 1-2 weeks across both | words.ts gains no lines for rideo-driven fixes, and the previz review does not drop. |

### What would change the answer

- A paired A/B (at least 3 scenes, 3 watches per arm) in which takes driven by previz motion beat frame-animated takes by 0.5 or more on the scene review. Motion quality would then pay, and O3b (CC0/CMU clips, or Kimodo through mm-gateway, retargeted inside the 3D-Editor) would move ahead of O6. That still argues for motion data, not for a game-engine port.
- rideo running self-hosted open-weight video models with depth, pose or camera conditioning on its own GPUs (roadmap item 21, rideo docs/roadmap.md:231, not done). Richer passes and GPU throughput would then start to count. Even then, the first move is a time-boxed test of a UE 5.9 runtime render worker on one L4 (about $0.805/h, likely) against the CPU rasterizer.
- Step 1 showing that, after the render change, desk time rather than the LLM passes dominates staging at production volume. GPU or more CPU render workers would then become a question to cost out.
- A product decision that people must edit previz in real time, at high fidelity, on phones, as a first-class feature. A WebGPU viewport for the page (three.js's WebGPU renderer or Babylon) would then be worth a spike, but the desk logic would stay where it is.
- Evidence that Rapier or Jolt give different results in Safari, Firefox, or on the arm64/armv7 images (I tested only Node 22.23 and Chrome 158 on x86-64). The checks would then be built only on the in-house GJK/EPA, the limb-check slice of O2.
- A legal reading of the UE 5.9 EULA, or a Unity SaaS grant, that allows a server-side render worker for SaaS users without royalties and with the GPL desk kept separate. That would lift the renderer-only variant of O5 somewhat, but not past the GPU cost and the third runtime.
- If steps 4-5 do not cut contact and clipping issues on routes that re-render clips: stop the mechanics work and keep pure O6.
- If the 3D-Editor's owners want a general game engine for the editor's own users. Parts of O2 could then be justified on the 3D-Editor's own roadmap, but not on rideo's measurements.

## The product judge's arithmetic

Weights in criteria order, and each option's scores in the same order (Node.js):

```js
const w = [20,10,20,15,10,10,5,5,5];
const s = {
  O1:[2,1,2,4,3,5,3,5,5], O2:[2,3,3,4,2,5,2,5,5], O3:[2,4,4,4,3,5,3,4,4],
  O4:[2,3,1,2,2,3,2,3,4], O5:[2,3,1,2,1,2,1,1,1], O6:[4,3,5,5,5,4,4,5,5], O7:[4,4,5,5,5,4,4,5,5],
};
console.log('weights sum', w.reduce((a,b)=>a+b));
for (const [k,v] of Object.entries(s)) console.log(k, (v.reduce((a,x,i)=>a+x*w[i],0)/100).toFixed(2));
```
