# Game engines for the 3D-Editor desk: web engines, wasm physics and motion sources (as of 2026-12-14)

Research note for [Game engines for the 3D-Editor desk](../../reports/Game%20engines%20for%20the%203D-Editor%20desk.md), written on 2026-12-14 against rideo `feb6949` and the 3D-Editor `6805509`. Facts are marked verified, likely or uncertain; each note says how it cites paths. The fact-check and the devil's advocate that tested the conclusions are in [challenges.md](challenges.md).
Web pages were read on 2026-12-14 unless a date is given. Package versions and dates come from the npm registry. "Likely" marks a secondary source or a search extract.

## Findings that decide the engine choice

**My recommendation from this research: keep the desk's own TypeScript engine and add MIT or Apache-2.0 wasm libraries for the game mechanics it lacks. Do not switch to Godot or Babylon.**

1. **The missing mechanics are available as small libraries that run in both of the desk's runtimes.** The desk's documented gaps are:
   - limbs clipping into set pieces;
   - walks that are not routed around obstacles;
   - actors that are keyed rather than simulated, with no ragdoll joints;
   - no reach before a grab (`3D-Editor/docs/director-desk.md:2824-2834`).

   Rapier, Jolt, three-mesh-bvh and recast-navigation cover these, under licences compatible with GPL-3.0-only (`3D-Editor/package.json:6`). rideo's own plan for these gaps asks for the same things: a capsule per bone, routed walks, and "no physics simulation of the figures" (`docs/improvements.md:645-652`).

2. **Measured: checking every limb on every frame of a scene takes about 0.1 s.** I ran this in Node 22.23 on this 4-core 2.3 GHz VM, four to five runs each, with 40,320 limb capsules (720 frames × 4 actors × 14 limbs) against a synthetic set of 41 pieces and 14,552 triangles. The script is in [benchmarks.md](benchmarks.md).

| Library | wasm raw / gzip | Init | Build | 40,320 overlap tests |
|---|---|---|---|---|
| Rapier 0.21.0 (compat) | 3.08 / 1.17 MB | 62–79 ms | 67–80 ms | 74–80 ms; 40,264 swept casts 63–71 ms |
| Jolt 1.1.2 (wasm-compat) | 2.03 / 0.75 MB | 70–80 ms | 64–71 ms | 42–53 ms |
| three-mesh-bvh 0.10.1 | none (JS) | 6–8 ms | 14–16 ms | 44–49 ms |

   - Rapier and Jolt both found 539 hits, because they treat convex hulls as solid.
   - three-mesh-bvh tests triangles only and found 417: it misses a limb that sits entirely inside a rock.
   - For comparison, rideo's probe used 18 s of CPU for 11 scenes.

3. **A full engine breaks the desk's contract.**
   - The desk page "never needs `SharedArrayBuffer`" (`3D-Editor/docs/embedding.md:32-36`).
   - Core is isomorphic TypeScript with its own physics, CPU rasterizer and path tracer, which the server uses to render (`3D-Editor/docs/architecture.md:32,276-277`).
   - Godot's web export needs "WebAssembly and WebGL 2.0 in the user's browser". It has no C#, and it has no threads unless the page is cross-origin isolated.
   - Babylon runs in Node only as a NullEngine, which renders nothing.
   - Either engine would replace the three.js viewport and mean porting the desk (54,206 lines by `wc` of `packages/core/src/desk`).

4. **For motion, the licence decides before quality does.**
   - Clean: Quaternius (CC0), CMU, NVIDIA's Kimodo weights (commercially usable, with keyframe, hand/foot and path constraints), and Uthana's paid API.
   - Encumbered:
     - Mixamo, because of an AI/ML clause.
     - AMASS, SMPL, SMPL-X and models trained on HumanML3D, all non-commercial.
     - HY-Motion, which has no licence in the EU, UK or South Korea.
     - The Unreal sample, which is UE-only (likely).

5. **Nothing off the shelf stages two-person contact such as hugs or trips.** HY-Motion excludes multi-person scenes and objects, Kimodo is single-character, and InterGen is non-commercial. Turning words into poses stays the desk's job; libraries can verify the poses and route the walks.

## 1. Godot 4.8 (stable 2026-12-10, MIT)

- **Web export**
  - "Godot 4 can only target WebGL 2.0 (using the Compatibility rendering method)… currently does not support WebGPU" ([4.8 docs](https://docs.godotengine.org/en/4.8/tutorials/export/exporting_for_web.html); [release](https://godotengine.org/releases/4.8/); [licence](https://godotengine.org/license/)).
  - C# projects "cannot be exported to the web".
  - WebGPU exists only in a fork (likely), and web C# only as a prototype (likely).
- **Threads:** single-threaded export has been the default since 4.3. Threads need `SharedArrayBuffer` and "complete cross-origin isolation (meaning no ads, nor third-party integrations)".
- **Size and loading:** a community test measured 6.33 MB compressed for 4.6.2 and called loading "really long" (likely) ([test](https://github.com/JohannesDeml/Godot-Web-LoadingTest)). The docs say native mobile builds perform better than web builds.
- **Server**
  - `--headless` selects the headless display driver ([CLI 4.8](https://docs.godotengine.org/en/4.8/tutorials/editor/command_line_tutorial.html)), and a user reports it renders nothing (likely) ([forum](https://ask.godotengine.org/150510/godot-headless-not-same-godot-window-cant-render-the-backend)).
  - Movie Maker's window "is clamped by your display's resolution" ([docs](https://docs.godotengine.org/en/stable/tutorials/animation/creating_movies.html)).
- **Mechanics**
  - Jolt is the default for new projects since 4.6; it arrived in 4.4.
  - 4.6 added `IKModifier3D` on `SkeletonModifier3D`: TwoBoneIK3D, SplineIK3D, FABRIK3D, CCDIK3D and JacobianIK3D ([4.6](https://godotengine.org/releases/4.6/)).
  - Retargeting uses `BoneMap` with `SkeletonProfileHumanoid` at import ([docs](https://docs.godotengine.org/en/4.8/tutorials/assets_pipeline/retargeting_3d_skeletons.html)), or `RetargetModifier3D` at runtime ([class](https://docs.godotengine.org/en/4.8/classes/class_retargetmodifier3d.html)).

## 2. Babylon.js 9 and PlayCanvas

- **Babylon version:** 9.0 was released on 2026-03-26 ([blog](https://blogs.windows.com/windowsdeveloper/2026/03/26/announcing-babylon-js-9-0/)), with Inspector v2 ([part 2](https://blogs.windows.com/windowsdeveloper/2026/03/30/part-2-babylon-js-9-0-tooling-updates-and-new-geospatial-features/)). The latest is 9.39.0 (2026-12-08, Apache-2.0).
- **Havok:** `@babylonjs/havok` 1.3.14 is MIT, but it is a prebuilt 2.09 MB wasm (0.66 MB gzip) with no source in the package (tarball inspected).
- **Mechanics**
  - `PhysicsCharacterController` moves a capsule through collisions ([docs](https://doc.babylonjs.com/features/featuresDeepDive/physics/characterController)).
  - `BoneIKController` "is currently limited to 2 bones" ([docs](https://doc.babylonjs.com/features/featuresDeepDive/mesh/bonesSkeletons)).
  - New in 9.0, `AnimatorAvatar.retargetAnimationGroup` maps bones by name, compensates rest poses, and rescales and grounds the root ([docs](https://doc.babylonjs.com/features/featuresDeepDive/animation/animationRetargeting/)).
  - WebGPU has been supported since 5.0 ([docs](https://doc.babylonjs.com/setup/support/webGPU)).
- **Node:** the NullEngine "does not produce any rendering" but can run glTF loaders ([docs](https://doc.babylonjs.com/setup/support/serverSide)). Rendering images on a server needs a headless browser (likely).
- **PlayCanvas:** the engine is MIT (2.24.4). The Editor frontend has been MIT since 2025-07-30, but it connects to PlayCanvas's backend ([blog](https://blog.playcanvas.com/playcanvas-editor-frontend-is-now-open-source)). Physics is ammo.js, a port of Bullet ([docs](https://developer.playcanvas.com/user-manual/physics/)).

## 3. three.js ecosystem and wasm physics

- **three.js in the editor:** three 0.187.0 is used only in the web app (`3D-Editor/apps/web/package.json:23`). Core has no three dependency (`packages/core/package.json:17-25`).
- **three-mesh-bvh 0.10.1** (2026-12-09):
  - shapecasts and a capsule "Player movement" example;
  - SkinnedMeshBVH is "recently added";
  - parallel BVH builds need `SharedArrayBuffer` (README).
- **Rapier 0.21.0** (2026-09-25):
  - a character controller that stops at obstacles, slides on slopes and climbs stairs ([docs](https://rapier.rs/docs/user_guides/javascript/character_controller));
  - multibody joints, and a spherical joint "typically used to simulate shoulders of a ragdoll" ([docs](https://rapier.rs/docs/user_guides/javascript/joints));
  - its wasm build is "fully cross-platform deterministic" ([docs](https://rapier.rs/docs/user_guides/javascript/determinism)).
- **JoltPhysics.js 1.1.2** (2026-11-21):
  - `CharacterVirtual` with WalkStairs and StickToFloor;
  - character-vs-character collision;
  - `Ragdoll` with `DriveToPoseUsingKinematics` and `DriveToPoseUsingMotors` (`types.d.ts`).

  The multithread builds need `SharedArrayBuffer`. Cross-platform determinism is a build flag, and I could not confirm the npm build sets it.
- **recast-navigation 0.44.0** (MIT): navmesh, crowds and obstacles, with "Web and Node support".
- **Retargeting:** three's `SkeletonUtils.retargetClip` (r187) maps bones by name. three-vrm 3.6.1 normalizes humanoid bones and has a Mixamo example (likely).
- **pmndrs:** the character tools (`@react-three/rapier`, `ecctrl`) need React and react-three-fiber, but the editor UI is Preact (`apps/web/package.json:22`).

## 4. Motion content

- **Mixamo**
  - Royalty-free for commercial projects, per the FAQ (search extract, likely; the page returned 403).
  - The Additional Terms (2021-06-23) §1 bar using content or "output… to directly or indirectly create, train, test, or otherwise improve any machine learning algorithms or artificial intelligence systems" ([PDF](https://wwwimages2.adobe.com/content/dam/cc/en/legal/servicetou/Mixamo-Addl-Terms-en_US-20210623.pdf)). rideo's take-scoring loops sit close to "test".
  - Raw files may not go to people outside the team (forum, likely).
  - Mixamo clips are FBX, which the desk does not import (`3D-Editor/docs/features.md:341`).
- **CMU:** "free for all uses". It may go into products that are sold, but you "may not resell this data directly, even in converted form" ([site](http://mocap.cs.cmu.edu/)).
- **AMASS, SMPL, SMPL-X:** non-commercial only, and they bar training networks "for commercial use" ([AMASS](https://amass.is.tue.mpg.de/license.html); [SMPL](https://smpl.is.tue.mpg.de/modellicense.html); [SMPL-X](https://smpl-x.is.tue.mpg.de/modellicense.html)). SMPL-Body, with a fixed shape, is CC-BY 4.0 ([licence](https://smpl.is.tue.mpg.de/bodylicense.html)). HumanML3D comes from AMASS ([README](https://github.com/EricGuo5513/HumanML3D)).
- **Unreal Game Animation Sample:** a "UE-Only" label is quoted on Epic's forum (likely) ([forum](https://forums.unrealengine.com/t/what-can-i-do-with-game-animation-sample-that-recently-was-at-100-off/1903980)).
- **Quaternius Universal Animation Library 1 and 2:** CC0, 120+ and 130+ clips in GLB/FBX ([UAL](https://quaternius.com/packs/universalanimationlibrary.html); [UAL2](https://quaternius.com/packs/universalanimationlibrary2.html)).
- **Other datasets:** LaFAN1 is CC BY-NC-ND, and Bandai Namco's set is CC BY-NC. BONES-SEED (142,220 BVH motions) is limited to academics and startups under $1M revenue, with no redistribution ([licence](https://bones.studio/info/seed-license)).
- **Uthana:** $0.075–0.10 per second of motion. Paid usage "includes commercial use of generated outputs" ([pricing](https://uthana.com/pricing)).
- **Importer gap:** the desk's glTF import drops skins (`docs/features.md:337`). Any clip library therefore needs a skin importer and a retarget onto the mannequin's bones (`docs/director-desk.md:66`).

## 5. Text-to-motion

- **HY-Motion 1.0** (Tencent, 2025-12-30)
  - 1.0B parameters (26 GB VRAM), or a 0.46B Lite version (24 GB) ([card](https://huggingface.co/tencent/HY-Motion-1.0)).
  - Outputs rotations on the 22-joint SMPL-H skeleton.
  - Human ratings beat MoMask on instruction-following (3.24 vs 2.31) and quality (3.43 vs 2.79) ([paper](https://arxiv.org/html/2512.23464v1)).
  - Not supported: multi-person motion, objects, scenes, non-humanoids.
  - Licence: excludes the EU, UK and South Korea; needs a separate licence above 1M monthly active users; outputs may not improve other models ([LICENSE](https://huggingface.co/tencent/HY-Motion-1.0/blob/main/LICENSE.txt)).
  - fal hosts it at $0.08 per generation, output as FBX ([fal](https://fal.ai/models/fal-ai/hunyuan-motion/llms.txt)).
- **Kimodo** (NVIDIA, 2026-03-16; v1.2 2026-10-15)
  - Trained on 700 h of "commercially-friendly" mocap.
  - Inputs: text plus full-body keyframes, hand/foot targets, and 2D paths and waypoints.
  - Outputs: local rotations and foot contacts on SOMA's 77-joint skeleton. SOMA-X is Apache-2.0.
  - Limits: about 17 GB VRAM, 10 s per prompt, and fewer than 20 constrained frames per type ([README](https://github.com/nv-tlabs/kimodo); [limits](https://research.nvidia.com/labs/sil/projects/kimodo/docs/key_concepts/limitations.html)).
  - Licence: "Models are commercially usable" ([NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/)). The SMPL-X variant is R&D-only.
- **MDM/DiP, MoMask, MotionGPT:** the code is MIT, but the models are trained on HumanML3D.
  - MDM takes about 0.4 s per sample. DiP adds conditioning on a goal location.
  - MoMask's foot IK "sometimes will fail".
  - MotionLCM runs in real time, but its code is non-commercial (READMEs).
- **Interaction and scene models:** InterGen is CC BY-NC-SA. TeSMo is limited to "non-commercial scientific research projects only".
- **Retargeting onto the mannequin:** rotation outputs map onto the mannequin after an axis change; the editor is Z-up with the front facing −Y (`director-desk.md:2795`). Outputs that give positions only need IK fitting first (MDM uses SMPLify on a GPU).

## 6. Integration speed (browser + Node, my estimates)

| Option | Effort | Main cost |
|---|---|---|
| Limb checks with three-mesh-bvh or Rapier | days | adapter from core meshes |
| Rapier controller + recast routes | 1–2 weeks | keying results into F-curves |
| Jolt powered ragdolls | 2–3 weeks | C++-style API, manual `destroy` |
| CC0/CMU clips | 1–2 weeks | skin import + retarget |
| Kimodo service | 2–3 weeks | Python GPU host; calls from rideo go through mm-gateway (`AGENTS.md:13-14`) |
| Babylon | months | swap the viewport, port the desk |
| Godot | months+ | second runtime, none in Node |

## Key facts

- [verified] Godot 4.8 (stable 2026-12-10) web export can only target WebGL 2.0 via the Compatibility renderer, does not support WebGPU, and cannot export C# projects to the web. — https://docs.godotengine.org/en/4.8/tutorials/export/exporting_for_web.html (4.8 docs); https://godotengine.org/releases/4.8/
- [verified] Godot web exports default to single-threaded since 4.3. Threaded exports need SharedArrayBuffer and complete cross-origin isolation. The desk page's contract says it never needs SharedArrayBuffer. — Godot 4.8 exporting_for_web docs; 3D-Editor/docs/embedding.md:32-36
- [verified] Godot 4.6 made Jolt the default physics engine for new projects (it has been built in since 4.4). It also added an IK framework: IKModifier3D on SkeletonModifier3D, with TwoBoneIK3D, SplineIK3D, FABRIK3D, CCDIK3D and JacobianIK3D. — https://godotengine.org/releases/4.6/
- [verified] Godot retargets with BoneMap and SkeletonProfileHumanoid at import, and with RetargetModifier3D at runtime. --headless uses the headless display driver. Movie Maker's window is clamped by the display resolution. — Godot 4.8 docs: retargeting_3d_skeletons, class_retargetmodifier3d, command_line_tutorial, creating_movies
- [likely] Godot --headless renders nothing (Dummy rendering server), so server-side Movie Maker needs a GPU or a virtual display. — https://ask.godotengine.org/150510/godot-headless-not-same-godot-window-cant-render-the-backend (community)
- [verified] Babylon.js 9.0 (2026-03-26) added AnimatorAvatar.retargetAnimationGroup and Inspector v2. The latest version is 9.39.0 (2026-12-08, Apache-2.0). BoneIKController is limited to 2 bones. NullEngine produces no rendering in Node. — blogs.windows.com 2026-03-26 and 2026-03-30; doc.babylonjs.com animationRetargeting, bonesSkeletons, serverSide; npm registry
- [verified] @babylonjs/havok 1.3.14 carries an MIT LICENSE but ships only a prebuilt 2.09 MB wasm (0.66 MB gzip) plus JS glue, with no engine source. — npm tarball @babylonjs/havok@1.3.14, inspected 2026-12-14
- [verified] The PlayCanvas engine is MIT (2.24.4). The Editor frontend was open-sourced under MIT on 2025-07-30 but connects to PlayCanvas's backend. PlayCanvas physics is ammo.js (Bullet). — https://blog.playcanvas.com/playcanvas-editor-frontend-is-now-open-source; https://developer.playcanvas.com/user-manual/physics/; npm registry
- [verified] Benchmark in Node 22.23 on a 4-core VM: 40,320 limb-capsule overlap tests against a 14,552-triangle set took 74-80 ms with Rapier 0.21, 42-53 ms with Jolt 1.1.2 and 44-49 ms with three-mesh-bvh 0.10.1. Wasm start-up took 62-80 ms. three-mesh-bvh missed limbs wholly inside solids (417 hits against 539). — [benchmarks.md](benchmarks.md)
- [verified] Rapier JS 0.21.0 (Apache-2.0) has a KinematicCharacterController (stops at obstacles, slides on slopes, climbs stairs), multibody joints, and a spherical joint for ragdoll shoulders. Its docs state the wasm version is fully cross-platform deterministic. — rapier.rs docs (character_controller, joints, determinism); npm @dimforge/rapier3d-compat 0.21.0
- [verified] JoltPhysics.js 1.1.2 (MIT) exposes CharacterVirtual (WalkStairs, StickToFloor), CharacterVsCharacterCollisionSimple, and Ragdoll with DriveToPoseUsingKinematics and DriveToPoseUsingMotors. Cross-platform determinism is a compile flag. — npm jolt-physics@1.1.2 dist/types.d.ts and README
- [verified] The 3D-Editor's core package has no three.js dependency. The web app uses three 0.187.0 and Preact. The desk's glTF import drops skins, and FBX is not supported. — 3D-Editor/packages/core/package.json:17-25; apps/web/package.json:22-23; docs/features.md:337,341
- [verified] Mixamo's Additional Terms (effective 2021-06-23) §1 forbid using the services or any output to directly or indirectly create, train, test or otherwise improve any ML or AI system. — https://wwwimages2.adobe.com/content/dam/cc/en/legal/servicetou/Mixamo-Addl-Terms-en_US-20210623.pdf
- [likely] Mixamo characters and animations are royalty-free for commercial projects. Raw files may not be distributed outside the team. — helpx.adobe.com Mixamo FAQ via search extract (page returned 403); Adobe community forum
- [verified] CMU MoCap is free for all uses and may be included in commercially sold products, but may not be resold directly, even in converted form. — http://mocap.cs.cmu.edu/ and /faqs.php
- [verified] AMASS, SMPL and SMPL-X are licensed for non-commercial research only and prohibit training networks for commercial use (commercial licences via Meshcapade). SMPL-Body (fixed shape) is CC-BY 4.0. HumanML3D is derived from AMASS. — amass.is.tue.mpg.de/license.html; smpl.is.tue.mpg.de/modellicense.html and bodylicense.html; smpl-x.is.tue.mpg.de/modellicense.html; github.com/EricGuo5513/HumanML3D
- [likely] The Unreal Game Animation Sample is labelled UE-Only Content. — forums.unrealengine.com thread 1903980 (user quote); Epic Content License via search extract
- [verified] Quaternius Universal Animation Library 1 and 2 are CC0, with 120+ and 130+ humanoid clips in GLB and FBX. LaFAN1 is CC BY-NC-ND 4.0. Bandai Namco's dataset is CC BY-NC 4.0. BONES-SEED is limited to academics and startups under $1M revenue, with no redistribution. — quaternius.com pack pages; ubisoft-laforge-animation-dataset README; Bandai-Namco-Research-Motiondataset README; bones.studio/info/seed-license
- [verified] HY-Motion 1.0 (2025-12-30) is 1.0B (26 GB VRAM) or Lite 0.46B (24 GB). It outputs SMPL-H 22-joint motion and beat MoMask in human ratings (3.24 vs 2.31 instruction-following, 3.43 vs 2.79 quality). It does not support multi-person, objects or scenes. Its licence excludes the EU, UK and South Korea. It is hosted on fal at $0.08 per generation. — huggingface.co/tencent/HY-Motion-1.0 (card and LICENSE.txt); arxiv.org/html/2512.23464v1; fal.ai/models/fal-ai/hunyuan-motion/llms.txt
- [verified] NVIDIA Kimodo (first release 2026-03-16, v1.2 2026-10-15) generates motion from text plus full-body keyframes, hand/foot end-effectors and 2D paths or waypoints. It outputs local rotations and foot contacts on the SOMA 77-joint skeleton. Its weights are under the NVIDIA Open Model License ('Models are commercially usable'). It needs about 17 GB VRAM, and each prompt is limited to 10 s. — github.com/nv-tlabs/kimodo README; research.nvidia.com Kimodo limitations page; nvidia.com NVIDIA Open Model License (modified 2025-10-24)
- [verified] MDM, MoMask and MotionGPT code is MIT but trained on HumanML3D. MotionLCM's code licence is non-commercial. InterGen (two-person) is CC BY-NC-SA 4.0. TeSMo (scene-aware) is limited to non-commercial research. — GitHub READMEs and LICENSE files of each repository
- [verified] Uthana text-to-motion costs $0.075-0.10 per second of output, and paid usage includes commercial use of outputs. — https://uthana.com/pricing
- [verified] The desk documents that its clipping checks look at bodies, not limbs, and only at some frames; that walks are not routed; and that actors are keyed, not simulated, with no ragdoll joints. — 3D-Editor/docs/director-desk.md:2826-2834

## Open questions

- Does Mixamo's AI/ML clause ('test, or otherwise improve') cover using Mixamo-driven previz renders as conditioning inputs to video models, or in rideo's take-scoring loops? This needs legal review.
- Does the npm JoltPhysics.js build give identical results in the browser and in Node? Cross-platform determinism is a build flag, and I did not test it.
- The benchmark used synthetic geometry. I did not test it on the desk's real scenes, per-bone mannequin parts or contact checks.
- How long does Kimodo (or its real-time sibling ARDY) take to generate a clip on the GPUs rideo can rent? Does retargeting from SOMA to the mannequin keep hand and foot contacts within a few centimetres?
- Do HY-Motion's territory exclusions (EU, UK, South Korea) and its 1M-MAU clause rule it out for rideo's users?
- I could not retrieve the exact Fab or Epic licence text for the Unreal Game Animation Sample (403).
- I did not test Godot Movie Maker on a GPU-less server under a virtual display.
- Would text-to-motion clips raise the previz review score at all? Neither project has measured this.
