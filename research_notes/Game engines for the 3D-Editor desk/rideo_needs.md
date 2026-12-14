# Game engines for the 3D-Editor desk: what rideo uses and needs from the desk (as of 2026-12-14)

Research note for [Game engines for the 3D-Editor desk](../../reports/Game%20engines%20for%20the%203D-Editor%20desk.md), written on 2026-12-14 against rideo `feb6949` and the 3D-Editor `6805509`. Facts are marked verified, likely or uncertain; each note says how it cites paths. The fact-check and the devil's advocate that tested the conclusions are in [challenges.md](challenges.md).
**Sources** (rideo `main` @ feb6949 unless marked): R = `reports/3D previz for AI video generation.md`; PZ = `docs/design/previz.md`; DD = `docs/design/director-desk.md`; IM = `docs/improvements.md`; FP = `docs/design/first-pass.md`; CV = `docs/design/coverage.md`; MS = `docs/design/multi-shot.md`; PC = `research_notes/Previz physics and clipping/physics_and_clipping.md`; API = `packages/server/src/desk/api.ts`; PS = `packages/server/src/jobs/handlers/previz.ts`; PJ = `packages/server/src/domain/projects.ts`; SP = `packages/shared/src/previz/index.ts`.

## Lead findings for the engine choice

1. **Today's default pipeline barely uses the previz.** When a 3D-Editor is configured, new projects still run the desk stage and its review gate (PZ:31-36). But they draw frames without the previz (`frameGuide: 'off'`), animate takes from frames (`takes: 'frame'`) and send no desk facts (PJ:114; `packages/shared/src/schemas/project.ts:167`). Each scene is one master take from a locked camera, and its shots are cut from it as windows: "a beat says what happens, not how it is framed". In reference mode a previz clip is never re-rendered (PJ:99-104; CV:69-71; MS:75-76). Only three things reach the shots: the gate, the review's shot revisions, and the staged lens and move (PZ:363-379; PS:674-690). The film that scored 8+ on every score under rubric 4 (6.2 on the judge as built) was made by hand this way. The Dec 11 studio build ran with the previz stage off (IM:777-781; FP:1855-1857, 2062-2083). None of the 16 rideo commits since Dec 11 touches previz or the desk (`git log`).
2. **No previz route moved the scene review.** Across three scenes, three watches each: re-render 5.79, desk facts 5.75, loose previz frames 5.80, routed motion-only re-renders 5.57. Loose frames won the storyboard review (6.43 vs 6.00) but tied on takes (PZ:492-505). The gap is between shots: continuity accounts for 163 of 544 issues and scores 3.3–4.2/10 (PZ:514-517).
3. **Nothing in rideo uses better render quality.** Hosted APIs accept "almost only whole RGB images and videos" (R:21). Wan 3.0 and HappyWan take text, frames, or reference images, videos and audio, and frames and references are mutually exclusive (`docs/design/ai-gateway.md:111-114`). Coarse primitives captured nearly all of the structural gain; cleaner jointed proxies cut "Complete" by 4.8–7.9 points on all five models (R:7-9). Depth, pose, camera and track inputs exist only in open-weight models, and self-hosted GPU backends are still an unfinished roadmap item (R:21-38; `docs/roadmap.md:230-231`). rideo asks only for `passes:['beauty']`, `quality:'draft'`, in colour or clay (API:280-289).
4. **The remaining failures need metric layout, true sizes and the sun, not physics or pixels.** In the previz-off build, continuity issues include set pieces "a few metres apart that the plan puts twenty steps apart" and a sun on the same side in a shot and its reverse. Character issues are "mostly scale (a small monkey reaching a panda's chest)" (FP:1885-1890). A master frame with the cast lined up at true sizes, built from 2D cut-outs, raised still-stage continuity from 5.0 to 7.0 (FP:1987-1990). A metric 3D layout gets these right by construction.
5. **Automation needs fast, deterministic, headless staging with structured checks.** One `previz.stage` job can call `desk_stage_brief` up to 11 times before it renders once: the brief alone, three LLM blocking passes (each staged and checked), up to two self-applied fix moves per pass, and a final restage (PS:381-567; SP:287-293). The checks must return moves rideo can apply (`fix: {dx, dz}`) (PZ:104-121; API:83-85).
6. **rideo already built its own desk and removed it.** It lowered storyboard scores (5.6–6.9 with it on, 7.1–7.3 off) and needed about ten minutes of reasoning per scene. It was removed on Nov 14, 2026 in favour of the 3D-Editor's desk behind a protocol (DD:20-34, 734-755).

## 1. Call surfaces

**In the browser, for a person (optional).** The 3D-Editor's desk page runs in a sandboxed iframe on another host, "in the browser, with no server of its own needed" (DD:38-46). It speaks protocol `3d-desk` v1 over a MessageChannel, validated with zod in both directions (DD:106-146):
- The desk sends `hello, ready, opened, state, progress, result, error, close, unit-publish`.
- rideo sends `connect, open {scene: brief, state, options: hostName, modes [motion, pose, camera], defaultMode, readOnly, units}, save, result-ack, unit-ack`.

When the person presses Send, the desk encodes motion, pose or camera clips in the browser with WebCodecs. The studio uploads each clip with a JPEG poster and PATCHes the shot with `{motionReference:{resourceId, mode}, camera:{lensMm, move}}` (DD:96-98, 269-309). The desk state is opaque bytes of at most 64 MiB, stored through `GET/PUT/DELETE …/clips/:clipId/desk-state` with ETag preconditions. Library units are capped at 48 MiB per open (DD:391-412, 476-482, 547-565).

**On rideo's server (automated previz).** The jobs are `previz.generate` and `previz.stage`, reached through REST (`POST /api/projects/:id/previz`, `…/clips/:clipId/previz {source, notes}`) and MCP (`previz_generate`, `previz_stage`). They run on lane `desk`=1 (PZ:536-542; `packages/server/src/config.ts:614-615`). The server is an MCP client of the 3D-Editor over Streamable HTTP at `<url>/mcp` with a bearer token (API:129-158). It calls (API:207-357):
- `list_projects`, `delete_project`, and `create_project {name:'rideo-<project>-<clip>', empty:true}`;
- `desk_stage_brief {project, brief, blocking?}`;
- `run_operator 'desk.export_rideo_blocking'`, which returns the set, landmarks and props in metres;
- `desk_shot_results`: lens, move, blocking `line`, `moves`, `planAgrees`, and issues with fixes;
- `export_video {preset:'reference', look, passes:['beauty'], quality:'draft', outputs:{clips, posters}}`, polled with `export_status {wait_s:50}`;
- HTTP downloads of the exported files;
- `desk_state_export` and `desk_state_import`.

The blocking payload holds opening marks, per-shot marks (x, z, facing, pose, walk target, arrival time, up to 6 beats), up to 24 set pieces and pinned props (SP:700-710; PZ:171-226). The text model writes it. The vision model reviews each shot as a strip of its first, middle and last frames, cut from the clip (PZ:353-358; `packages/server/src/jobs/handlers/previz-review.ts:146-156`). rideo's fake 3D-Editor implements this whole contract in 484 lines, rendering with ffmpeg (`packages/mock-gateway/src/desk.ts`).

**For agents.** rideo exposes the read-only MCP tool `desk_brief`. Agents stage with the 3D-Editor's own `desk_stage_brief` and attach results with `resource_add` and `shot_update` (DD:694-704).

**The brief** carries fps (12–60), an even size up to 4096, the set as words (up to 4000 characters), interior or exterior, and time of day. It lists up to 16 cast members (words and height) and up to 64 elements. Each shot has its framing, movement, move, lens and planned layout. It carries no images (DD:152-186).

## 2. Desk functions ranked by importance to the film scores

1. **Layout and true sizes**: marks in metres relative to set pieces, facing, and side of the line. This is the only output with a measured gain on rideo (storyboards +0.43) and with external support (cross-shot spatial consistency 0.833→0.952) (PZ:503-505; R:7). It targets lead finding 4.
2. **Light**: a sun fixed in the world, and each shot's key-light side. Only the desk knows it, but the light sentence did not stop the sun flipping (0.9–1.8 flips per watch with it, 1.0–1.3 without). A light reference and a light gate are untested (R:88-96; PZ:506-508; IM:638-643).
3. **Exported facts** (`line`, `moves`, checks) used as the review's answer key: recommended, not built (R:197).
4. **Set geometry for a shared plate**: improvement 71 asks for "the desk's set rendered lit, restyled once". Plates drawn by the image model already kept one sign in place in 20 of 21 frames (IM:656-662; FP:1818-1821).
5. **Cameras**: hosted models take a camera only as words or a reference video, and master takes lock it (R:104; CV:71). The old desk's camera views lowered storyboard scores (6.1/6.6 vs 7.2/6.8) (FP:1739-1741).
6. **Contact** and 7. **clipping checks**: 21 of 644 previz issues (8 of 102 criticals), two-thirds of them missing contact. They matter only for takes that re-render the clip (PZ:474-479).
8. **Poses and gestures**: most of the desk's effort goes here (268 of 291 3D-Editor commit subjects since Nov 28 name the desk, per `git log`), for little return. 51 rounds of about 2–2.5 h each stayed at 5.6–6.3, crude mannequin motion becomes crude acting, and re-renders had the lowest physics score, 5.11 (R:102, 123; PZ:509-511).
9. **Renders beyond RGB draft** and 10. **a person editing in the desk**: no measured effect on scores. A person's staging is rendered as-is (`source:'desk'`) and is never restaged by a review (PZ:122-124, 380-383).

## 3. What the previz must and need not do

**It must:**
- Get positions, heights, screen direction and gross collisions right; these "cost CPU time, not review rounds" (R:50).
- Build figures from words alone, giving each the body plan of its character, or stay abstract. Humanoid toddler proxies came out as monkeys, and the desk has no primate kind (R:13, 48; PC:109).
- Keep a sun fixed in the world, with cast shadows (R:96).
- Check limbs on every frame, solve declared contacts with IK, and route walks (R:68-76; IM:645-654).

**It need not:**
- Render in detail or photorealistically (R:7-9), or produce extra passes.
- Produce full clips for new projects. Their only consumers are the review's three-frame strips and the clip tiles shown in the Director's desk section (inference from PZ:353-358 and PJ:114).
- Simulate characters. That needs GPU reinforcement learning and does nothing about the video model's own clipping, which appears in 8–40% of videos (R:62-66; PC:513-516).

Stiff mannequin motion carries over wherever a clip drives a take (R:102; PZ:509-513).

## 4. Current pain

- **Rounds:** 73 staging rounds of the hiking film kept the previz review near 6/10. Rounds 23–73, about 2–2.5 h each, stayed at 5.6–6.3 (IM:625-627; R:123).
- **Time:** a desk render takes 8–10 min per scene, one scene at a time, so a round of three scenes takes 45–60 min (FP:1626-1627). Staging a scene took 13–37 min (R:123, citing a log that is not in the repo), about as long as a whole HappyWan scene request (19–21 min, FP:1866).
- **Take quality and cost:** re-rendered takes scored 4.7 vs 5.8 in one review, and 5.17 vs 5.77 over three watches (R:17). Takes cost $0.28 per second (PZ:518).
- **Blocking model:** the LLM leaves checks unresolved; round 59's re-blockings left 2,2,3; 5,5,5; and 6,7,7 (PZ:118-120). One model reasoned past 32,000 tokens per pass (PZ:248).
- **Clipping the desk misses:** a probe found 48 runs of a limb inside a set piece or another body, in 8 of 11 scenes. The desk reported none of them, and 13 fell between the frames it samples. The probe took 18 s of CPU (PZ:466-472).
- **Review errors:** the reviewer confuses strips from the same camera, and one routed take showed "two humanoid mannequins" (PZ:359-362, 512-513).
- **Open asks of the 3D-Editor:**
  - item 70: per-frame limb checks, a capsule per bone, routed walks, and "no physics simulation of the figures";
  - item 71: a lit plate of the set;
  - the report: proxies with each character's body plan, accepting a staging once binary checks pass, and per-shot facts including the key-light side (IM:645-662; R:145).

  The 3D-Editor's `main` ends on 2026-12-10 with only a docs commit about clipping (`a5043a2`). Its limits section still lists sampled, body-only checks (3D-Editor `docs/director-desk.md:2826`).

## 5. Hard constraints

- **Browser:** the desk is served from another host with COEP `require-corp`, CORP `cross-origin` and CSP `frame-ancestors`. It needs a secure context for WebCodecs and OPFS. The sandbox forbids top-level navigation. The iframe gets `allow="fullscreen; clipboard-write; screen-wake-lock"` and no `cross-origin-isolated` permission, since "the desk needs no SharedArrayBuffer" (DD:66-99; `packages/web/src/features/desk/DeskPanel.tsx:24-27`). A runtime that needs threads would need a change on rideo's side (inference).
- **Mobile and offline:** phones get the same full-screen panel, and the desk's e2e tests run at desktop and mobile viewports (DD:202, 880; AGENTS.md:9). The studio is a PWA. Library units that cannot load offline are marked pending and never block the desk (`docs/design/pwa.md:4`; DD:562-565).
- **Server:** in rideo's compose file the 3D-Editor has no GPU. It renders on the CPU, one export at a time (`docker-compose.yml:45-61`; 3D-Editor `docs/mcp.md:1113-1125, 1955`).
- **Latency:** rideo allows 10 min per tool call and 60 min per scene render, and polls export status in 50 s slices (API:15-22). The desk must say hello within 15 s, and closing waits 5 s for the state plus 10 s for its write (DD:211, 253-258).
- **Automation:** zod validates every boundary, LLM output included, and REST and MCP call the same service (AGENTS.md:11-17). An invalid blocking is repaired once (PZ:234-237).
- **Licensing:** rideo is MIT. The 3D-Editor is GPL-3.0-only and is reached only through the protocol and MCP (`README.md:104-106`; 3D-Editor `README.md:270-272`).
- **Independence:** the two "share no code and no server". The 3D-Editor owns protocol v1, and rideo's tests mirror its fixtures (DD:15-16, 147-150).

**Implication (inference).** rideo's measured need is a metric, deterministic layout service: marks, sizes, set pieces, the sun, camera facts, and checks with fixes. It must be callable headlessly over MCP on a CPU server, in seconds per staging. Beside it rideo needs an optional browser page that works inside a COEP iframe without SharedArrayBuffer, on desktop and phones. No measurement asks for game-engine rendering, simulated characters or a GPU. Whatever engine is chosen must keep the protocol v1 and MCP contract that rideo's fake 3D-Editor encodes; otherwise rideo must change its client, its fake and its fixtures.

## Key facts

- [verified] New projects with a 3D-Editor configured run the previz stage and gate, but draw frames without it (frameGuide 'off'), animate takes from frames (takes 'frame'), and send no desk facts (facts defaults to false). — packages/server/src/domain/projects.ts:114; packages/shared/src/schemas/project.ts:167; docs/design/previz.md:31-36
- [verified] New projects make each scene as one master take from a locked camera, with shots cut as windows whose beats do not say how they are framed; previz clips are never re-rendered in reference mode. — packages/server/src/domain/projects.ts:99-104; docs/design/coverage.md:69-71; docs/design/multi-shot.md:75-76
- [verified] The hiking film that scored 8 or more on all ten scores under rubric 4 (6.2 on the judge as built) was made by hand with master takes; the 11 December studio build ran with the previz stage off; none of the 16 rideo commits since 11 December touches previz or the desk. — docs/improvements.md:777-781; docs/design/first-pass.md:1855-1857, 2062-2083; rideo git log
- [verified] On scenes 1-3 with three watches each, no previz route moved the scene review: re-render 5.79, desk facts 5.75, loose previz frames 5.80, routed motion-only re-renders 5.57. Loose previz frames won the storyboard review 6.43 vs 6.00 but tied on takes. — docs/design/previz.md:492-505
- [verified] Continuity between shots accounts for 163 of 544 issues and scores 3.3-4.2/10 in every route tested; no per-shot method reaches it. — docs/design/previz.md:514-517
- [likely] Hosted video APIs accept almost only whole RGB images and videos; depth, pose, camera and track conditioning exist only in open-weight models. rideo has no self-hosted GPU backend: roadmap item 21 is not done. — reports/3D previz for AI video generation.md:21-38; docs/roadmap.md:230-231; docs/design/ai-gateway.md:111-114
- [likely] Coarse primitives captured nearly all the structural gain (Seedance 79.8 with coarse clay vs 80.8 with detailed clay); cleaner jointed proxies cut 'Complete' by 4.8-7.9 points on all five benchmarked models. — reports/3D previz for AI video generation.md:7-9 (citing ProxyGenBench and ClayBench preprints)
- [verified] rideo requests only the beauty pass at draft quality, in the colour or clay look. — packages/server/src/desk/api.ts:280-289; packages/server/src/jobs/handlers/previz.ts:611-617
- [verified] rideo's server calls 11 MCP tools on the 3D-Editor: list_projects, delete_project, create_project, desk_stage_brief, run_operator (desk.export_rideo_blocking), desk_shot_results, export_video, export_status, cancel_export, desk_state_export and desk_state_import. It also downloads the exported files over authenticated HTTP. rideo's 484-line fake 3D-Editor implements this contract. — packages/server/src/desk/api.ts:129-357; packages/mock-gateway/src/desk.ts
- [verified] One previz.stage job can stage a scene up to 11 times before it renders once: the brief alone, 3 LLM blocking passes each with up to 2 of the desk's own moves, and a final restage. — packages/server/src/jobs/handlers/previz.ts:381-567; packages/shared/src/previz/index.ts:287-293
- [verified] 73 staging rounds of the hiking film kept the previz review near 6/10. Rounds 23-73 stayed at 5.6-6.3; each took about 2-2.5 h, a duration taken from a log outside the repo. — docs/improvements.md:625-627; reports/3D previz for AI video generation.md:123
- [verified] A desk render took 8-10 minutes per scene, one scene at a time; a round of three scenes took 45-60 minutes (measured 30 November 2026). — docs/design/first-pass.md:1626-1627
- [likely] Staging one scene took 13-37 minutes, about as long as one HappyWan scene request (19-21 minutes). — reports/3D previz for AI video generation.md:123 (citing a measurement log not in the repo); docs/design/first-pass.md:1866
- [verified] A per-frame probe found 48 runs of a limb inside a set piece or another body, in 8 of 11 scenes. The desk's checks reported none of them, and 13 fell between the frames the desk samples. The probe took 18 s of CPU. — docs/design/previz.md:466-472; docs/improvements.md:645-654
- [verified] About 21 of 644 previz review issues (8 of 102 criticals) were contact problems: a third were bodies inside things, two thirds missing contact. Takes animated from frames showed no clipping. — docs/design/previz.md:474-479
- [verified] Putting the desk's light sentence in the prompts did not stop the light flipping between shots: 0.9-1.8 flips per watch with it, 1.0-1.3 without. — docs/design/previz.md:506-508
- [verified] The build made with the previz off still has continuity problems a metric layout knows by construction: set pieces at the wrong distances, and a sun on the same side in a shot and its reverse. Its character issues are mostly scale. — docs/design/first-pass.md:1885-1890
- [verified] A master frame with the cast lined up at true sizes, built from 2D cut-outs, raised still-stage continuity from 5.0 to 7.0. — docs/design/first-pass.md:1987-1990
- [verified] The desk iframe is served from another host with COEP require-corp, CORP cross-origin and CSP frame-ancestors. It needs WebCodecs and OPFS in a secure context, and gets no cross-origin-isolated permission, so no SharedArrayBuffer. — docs/design/director-desk.md:66-99; packages/web/src/features/desk/DeskPanel.tsx:24-27
- [verified] On phones the desk opens in the same full-screen panel; the desk's e2e tests run at desktop and mobile viewports, as AGENTS.md requires. — docs/design/director-desk.md:202, 880; AGENTS.md:9
- [verified] In rideo's compose file the 3D-Editor container has no GPU. Its server renders on the CPU (a software rasterizer or a CPU path tracer), one export at a time, and rideo's desk lane is 1. — docker-compose.yml:45-61; 3D-Editor docs/mcp.md:1113-1125, 1955; packages/server/src/config.ts:614-615
- [verified] rideo is MIT-licensed and the 3D-Editor is GPL-3.0-only. They share no code and no server, and talk only through desk protocol v1 and MCP. — README.md:104-106; 3D-Editor README.md:270-272; docs/design/director-desk.md:15-16
- [verified] rideo's own earlier desk lowered storyboard scores (5.6-6.9 with it on, 7.1-7.3 off), needed about ten minutes of reasoning per scene, and was removed on 14 November 2026. — docs/design/director-desk.md:20-27, 734-755
- [verified] Improvement 70 asks the 3D-Editor for per-frame limb checks, a capsule per bone and walks routed round set pieces, with no physics simulation of the figures. The 3D-Editor's main branch ends on 2026-12-10 with only a docs commit about clipping (a5043a2); its limits section still lists sampled, body-only checks and straight walks. — docs/improvements.md:645-654; 3D-Editor git log a5043a2; 3D-Editor docs/director-desk.md:2826
- [verified] 268 of 291 3D-Editor commit subjects since 2026-11-28 mention the desk. — 3D-Editor git log (main @ 6805509)

## Open questions

- New projects now film each scene as a locked-camera master take, and neither their frames nor their takes use the previz. Should the previz stage still run and gate the storyboard for them? This has not been tested against the master-take route; it needs a paired A/B with three watches per arm.
- Would a layout made by the desk (a true-size master frame, a lit plate of the desk's set) beat the 2D cut-out line-up and the plates the image model draws today? Untested (docs/improvements.md:656-662; docs/design/first-pass.md:1987-1990).
- The repo does not record per-tool timings for desk_stage_brief and export_video on the demo server, and the 13-37 min staging figure comes from a log outside the repo. The rideo_desk_api_call_seconds and rideo_previz_stage_seconds metrics would show whether staging time goes to the LLM, the desk or the render.
- Does the user still need a desk a person edits (in the browser, on phones, offline, with library units) as a first-class requirement, or only automated server staging?
- Can any popular game engine's web runtime run inside rideo's iframe without cross-origin isolation (no SharedArrayBuffer) and export clips with WebCodecs, including on phones? This is for the engine-side agents.
- Would a light-only reference frame plus a light gate stop the sun flipping between shots? Both are untested (reports/3D previz for AI video generation.md:96; docs/improvements.md:638-643).
- How would a third-party engine's licence fit if it were bundled into the GPL-3.0-only 3D-Editor or the MIT-licensed rideo? This is for the engine-side agents.
