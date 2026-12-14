# Game engines for the 3D-Editor desk: the desk's engine and where its effort goes (as of 2026-12-14)

Research note for [Game engines for the 3D-Editor desk](../../reports/Game%20engines%20for%20the%203D-Editor%20desk.md), written on 2026-12-14 against rideo `feb6949` and the 3D-Editor `6805509`. Facts are marked verified, likely or uncertain; each note says how it cites paths. The fact-check and the devil's advocate that tested the conclusions are in [challenges.md](challenges.md).

**Corrections from the fact-check.** Finding 1, section 3 and the key facts mix net and gross line counts. The net diff 1cac5ac..6805509 is +36,881/−802: source +18,354/−618, tests +16,477/−48, docs +2,050/−136. The figures 20,705, 16,829 and 3,494 are the commits' gross additions, which total +41,028/−4,949.
Paths are in the 3D-Editor repository (main @ 6805509), where `desk/…` means `packages/core/src/desk/…`; paths starting `rideo/` are in the rideo repository. Commit figures come from `git log 1cac5ac..HEAD` (284 commits, 2026-12-01 to 12-10). My label for each commit is in [3d_editor_commit_labels.md](3d_editor_commit_labels.md).

## Findings that matter most for the engine choice

1. **About two-thirds of the desk's recent work is something no game engine provides.** I labelled all 284 commits by hand:

   | Category | Commits | Share |
   |---|---|---|
   | Direction rules (cameras, framing, facings, stage cheats, continuity, feedback) | 159 | 56% |
   | Body and contact mechanics | 75 | 26% |
   | Teaching the desk new English wording only | 28 | 10% |
   | Infrastructure | 16 | 6% |
   | Assets and render look | 6 | 2% |

   124 commits (44%) add to or change how shot text is read. By source lines added (+20,705, tests and docs excluded), direction files took 47%, `desk/brief/words.ts` 10%, the mixed `desk/brief/stage.ts` 10% and mechanics files 21%.
2. **The work reacts to reviews of a single film.** 245 of the 284 commit messages cite a review round and 149 cite "the hiking film"; 312 lines of desk code cite a round. Over these ten days `words.ts` grew from 769 to 2,785 lines and the desk from 38,765 to 54,206 lines (`git show 1cac5ac:…`).
3. **The gaps an engine would fill are real but narrow.** The desk has no skinned characters, no retargeting and no motion capture. It does not check limbs for collisions and has no joints, no ragdolls and no path routing. It renders only on the CPU. In rideo's count, contact and clipping problems were about 21 of 644 previz review issues and 8 of 102 criticals (`rideo/docs/design/previz.md:474-476`).
4. **Most of those gaps can be filled without leaving the 3D-Editor.** Joints, a character controller, shape casts, a navmesh, skinned clips and retargeting all exist as JS/WASM libraries that could run inside the existing isomorphic TypeScript core (see the matrix). This is likely but untested in the core's Node and worker setup. GPU rendering on the server is the exception.
5. **Porting is expensive because the domain logic is written against a document model shaped like Blender's** (objects, pose bones, F-curves, frame evaluation). Yjs itself is a thin dependency.

Context:
- rideo already turns desk facts and previz posters off for new projects (`rideo/docs/improvements.md:708`).
- Whether the references improve video takes has not been measured (`docs/director-desk.md:2895-2898`).
- In one review, takes re-rendered from the previz scored 4.7 against 5.8 for takes made without it (`rideo/docs/improvements.md:625-627`).

## 1. Capability matrix

| Area | 3D-Editor today | Typical engine (examples checked) |
|---|---|---|
| Viewport | three.js 0.187 on WebGL 2, mirroring the evaluated scene (`docs/architecture.md:251-257`) | GPU real-time rendering is what engines are built for |
| Offline render and passes | CPU rasterizer and CPU path tracer (`docs/architecture.md:274-299`). Passes: depth, normal, mask, edges, OpenPose-18/AP-10K skeletons (`docs/video-export.md:295-304`) | GPU rendering. Skeleton and mask passes would be custom work (likely) |
| Headless speed | CPU rasterizer on the server and in browser workers (`docs/video-export.md:40-44,246`): 2.4 fps at 720p `standard` with 4 processes, 0.6 fps at 1080p with all passes (`:263,268`) | Real time with a GPU. Unreal reaches a browser only through Pixel Streaming from GPU hardware ([Epic](https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-engine-pixel-streaming-reference)) |
| Characters | 17 kinds (`desk/characters/kinds.ts:26`) of segmented mannequins: one rigid part per bone, 3.3–4.1k triangles (`docs/director-desk.md:57-74`) | Skinned glTF and VRM characters: three 0.187 `GLTFLoader.loadSkin`, @pixiv/three-vrm 3.6.1, Babylon loaders 9.18 `_loadSkinAsync` |
| Poses and animation | 28 hand-tuned joint-angle poses (`desk/characters/poses.ts:9-19,60`). F-curve keys only, 6-frame blends, no actions or NLA (`docs/features.md:40,320`) | Clip playback and cross-fades (three `AnimationAction.crossFadeTo`, Babylon `AnimationGroup`) |
| IK | The editor has FABRIK/DLS (`docs/features.md:224`), but the desk keys forward kinematics: arms found by coordinate descent (`desk/brief/reach.ts:686-756`), legs by two-bone IK solved per key (`desk/characters/gait.ts:1-14`) | Live IK: Godot [TwoBoneIK3D/FABRIK3D](https://docs.godotengine.org/en/stable/classes/class_twoboneik3d.html) (4.6+), three CCDIKSolver, Babylon BoneIKController. Unity Two Bone IK and Unreal Full Body IK (likely) |
| Retargeting and mocap | None. glTF skins are not imported (`packages/core/src/io/gltf-import.ts:46-48`) | three `SkeletonUtils.retargetClip`, Babylon `AnimatorAvatar`, Godot SkeletonProfileHumanoid, [Unreal IK Retargeter](https://dev.epicgames.com/documentation/en-us/unreal-engine/ik-rig-animation-retargeting-in-unreal-engine) (5.9 docs) |
| Physics | Its own deterministic rigid bodies with baking (`packages/core/src/physics/world.ts:16-31`). No constraints (`docs/features.md:260`). Actors are keyed, never simulated (`docs/director-desk.md:2833-2834`) | Babylon 9.18 Havok constraints (BallAndSocket, Hinge, 6DoF, Spring); Godot [PhysicalBoneSimulator3D](https://docs.godotengine.org/en/stable/classes/class_physicalbonesimulator3d.html) ragdolls |
| Character controller | None. Feet are placed with downward rays, with special cases for plank gaps and deck edges (`docs/director-desk.md:1127-1139`) | Babylon `PhysicsCharacterController`: `maxSlopeCosine`, `maxStepHeight`, `checkSupport` |
| Collision queries | BVH ray caster (`packages/core/src/generate/spatial.ts:281`). Checks test bodies, not limbs, at three frames per shot (`docs/director-desk.md:2826-2830`) | Ray and shape casts (Babylon `havokPlugin.d.ts:926,947`), per-bone colliders |
| Navigation | None: walks go straight between their points (`docs/director-desk.md:2831-2833`) | Navmesh: Godot NavigationAgent3D; recast-navigation 0.44.0 (MIT) for JS |
| Assets | 173 procedural models; Khronos, Poly Haven, Sketchfab and Poly Pizza with licences (`docs/director-desk.md:131-136`); glTF/OBJ/STL/PLY only (`docs/features.md:42`) | Engine asset pipelines with skinned glTF |
| Cameras | Shot solver: 10 framings, angles, heights, 20 moves, the 180° line, plan fitting, occlusion steps (`docs/director-desk.md:166-275`) | Building blocks only, e.g. Cinemachine 3.1 Group Framing, Position Composer, Deoccluder (likely) |
| Automation | About 260 zod-checked operators. MCP: `desk_stage_brief`, `desk_shot_results`, `export_video`, state import/export. REST (`docs/architecture.md:104-134`; `docs/embedding.md:600-627`) | Not researched |
| Web, offline, mobile | PWA with iframe protocol v1. Chromium at desktop and phone sizes. WebCodecs export (`docs/embedding.md:1208-1218`) | Babylon and three: the same platform. Unreal: streamed only |
| Staging speed | 0.1–0.4 s for 2 shots, 8 s for 60, 34 s for 200 (`docs/director-desk.md:2874-2876`) | Not applicable: this is domain logic |

The Babylon and three facts come from their published typings and sources on unpkg (versions as shown), read on 2026-12-14. Physics libraries available as WASM: @babylonjs/havok 1.3.14 (MIT), @dimforge/rapier3d-compat 0.21.0 (Apache-2.0), jolt-physics 1.1.2 (MIT).

## 2. What the desk does that no engine provides

- **The protocol.** The frozen desk embed protocol v1, the desk state with its lineage, and library units with negotiation and hashes (`docs/embedding.md:1-72,260-300`). Also SceneBlocking v1 and the manifest's per-frame camera and subject tracks (`docs/video-export.md:314-337`).
- **Words to blocking.** 73 regex parsers in `words.ts` for cues such as a fear freeze, a checked stride, a kneel or "one step only" (`words.ts:524-680`).
- **Direction rules.** The agreement principle (`docs/director-desk.md:2467-2478`), the 180° line carried across cuts, fitting cameras to the plan, over-the-shoulder composition, and stage cheats. For example, two people facing each other turn 25° toward the audience, or 40° when the words ask (`desk/brief/open.ts:1-19`).
- **Checks that return fixes as data.** 23 codes (`docs/director-desk.md:279-285`), whose messages hand the blocking model coordinates such as "stand Sammy at its bark, about (x 1.25, z -0.05)" (`:386-395`).
- **Film physics presets.** Kites, balloons, floating bodies and vehicles (`docs/director-desk.md:503-576`).

## 3. The churn

The 284 commits add 36,881 lines and remove 802: 20,705 of source, 16,829 of tests and 3,494 of docs. The shares are my reading of the commit subjects; another reader could move them by about 5 points. Examples:

| Category | Example commits |
|---|---|
| Mechanics | e6ae683 "a trip lands chest to the bark, its legs out of what it falls against"; 66569b5 "a clasp meets halfway between the two chests, both elbows bent"; 59e98bb "a jump hops upright on near-straight legs" |
| Direction | c1745cc "a composed over-the-shoulder puts the far subject on the third away from the near shoulder"; 551bb2d "an over-the-shoulder's far eyeline is cheated 25° off the lens" |
| Text | 9e56325 "'back over the LEFT shoulder' is a look over the shoulder too"; 77862e6 "a push or pull its words say barely moves is a very shallow one" |

An engine would absorb part of the mechanics share:

| Mechanics commits | About | What would replace them |
|---|---|---|
| Hand-tuned pose shapes | 19 | Motion clips |
| Contact, clearance and footing | 41 | Mostly IK, per-bone colliders, shape casts and a character controller; the rules for what to touch stay |
| Head-turn mechanics | 10 | Aim constraints |
| Locomotion | 6 | Blend trees |

That comes to about 50–60 commits, roughly a fifth of the churn. Direction rules and text reading would move to any engine unchanged.

The text layer also repeats work: rideo's blocking model reads the same words but returns only pose, beats, `faceTo` and `lookAt` (`docs/director-desk.md:905-921`). Adding structured fields to that output would cut more churn than switching engines.

## 4. Ceilings an engine would lift

1. **Stiff keyed mannequins.** No skins, mocap or retargeting, and gaits key about 17 keys per channel per cycle (`docs/director-desk.md:2835-2836`).
2. **No limb collision.** rideo's probe found 48 runs of a limb inside a set piece or another body across 8 of 11 scenes. The desk reported none of them, and 13 fell between the frames it checks (`rideo/docs/improvements.md:648-651`).
3. **No joints or ragdolls** for falls, braces and holds.
4. **No routing** around set pieces or other actors.
5. **No character controller** for steps and slopes.
6. **CPU-only rendering.** A GPU engine helps only if the servers have GPUs.

An engine would not lift the limits in text reading, direction rules, the protocol or the review loop.

## 5. Porting estimate

| Component | Lines |
|---|---|
| Desk core (90 files) | 54,206 |
| Desk operators (`packages/core/src/operators/desk-*.ts`) | 4,353 |
| Embed page (`apps/web/src/embed`) | 7,735 |
| Export (`packages/core/src/export`) | 3,290 |
| Server desk tools (`apps/server/src/mcp/brief-tools.ts`, `state-tools.ts`, `desk-embed.ts`) | 737 |
| Desk tests (67 files) | 42,638 |

How tightly the desk is tied to the document model (from grep):
- 54 of the 90 desk files take a `SceneDoc` (517 references).
- 23 files touch F-curves and 21 evaluate `FrameState`.
- Only 2 files import yjs (`desk/state.ts`, `desk/units/list.ts`).
- The algorithms work in a loop: key, evaluate, measure, key again (`desk/brief/reach.ts:686-756`; `desk/layout.ts:405-430`).
- Every feature is one of 30 operators. Each runs as one Yjs transaction with zod-checked parameters, undo and a memory estimate (`docs/director-desk.md:35-38`; `docs/architecture.md:881-891`).
- About 12.8k lines in 36 files never touch the document model (`desk/brief/words.ts`, `desk/rideo/rules.ts`, the brief's plan and schema, the pose and gait maths).

Two ways to port:
- **(a) A JS engine.** Build an adapter for objects, pose bones, keyed channels, evaluating a frame and casting rays or shapes. About 41k lines would be re-pointed to it, and the golden tests would need new baselines.
- **(b) Unity, Unreal or Godot.** Rewrite about 54k lines plus 42.6k lines of tests, and rebuild MCP, REST and the iframe desk. Alternatively, keep the TypeScript desk as a sidecar that exports keyed glTF; the editor already exports bone hierarchies with per-frame animation (`docs/features.md:337`). Either way, engine IK and physics could affect staging only through a round trip.

Hidden cost: constants tuned over 73 rounds assume the mannequins' proportions and poses (for example the 15°/20° lean caps and the 25°/40° audience turns), so skinned bodies would reopen many of them.

Time (uncertain): (a) weeks at the recent pace of about 3.7k lines a day including tests; (b) months.

Web sources, read 2026-12-14:
- Babylon.js 9.18.0 typings on unpkg: `@babylonjs/core@9.18.0/Physics/v2/characterController.d.ts`, `physicsConstraint.d.ts`, `Plugins/havokPlugin.d.ts`, `Animations/animatorAvatar.d.ts`, and `@babylonjs/loaders@9.18.0/glTF/2.0/glTFLoader.pure.d.ts`.
- three.js 0.187.0 on unpkg: `examples/jsm/animation/CCDIKSolver.js`, `utils/SkeletonUtils.js`, `loaders/GLTFLoader.js`, `src/animation/AnimationAction.js`.
- Godot stable class reference: https://docs.godotengine.org/en/stable/classes/ (`class_twoboneik3d`, `class_fabrik3d`, `class_physicalbonesimulator3d`, `class_navigationagent3d`).
- Cinemachine 3.1 manual: https://docs.unity3d.com/Packages/com.unity.cinemachine@3.1/manual/CinemachineGroupFraming.html (search result only).

## Key facts

- [verified] The 284 commits on 3D-Editor main since 1cac5ac (2026-12-01 to 12-10) add 36,881 lines and remove 802: 20,705 source, 16,829 tests, 3,494 docs. — git log/diff --numstat 1cac5ac..HEAD in the 3D-Editor repository
- [likely] Hand labels of the 284 commits: direction rules 159 (56%), body/contact mechanics 75 (26%), wording-only text reading 28 (10%), infrastructure 16 (6%), assets/look 6 (2%). 124 commits (44%) add to or change how shot words are read. — [3d_editor_commit_labels.md](3d_editor_commit_labels.md) (one reader's judgment, about ±5 points)
- [verified] Source lines added, by file group: direction files 47%, mechanics files 21%, words.ts 10%, stage.ts (mixed) 10%, protocol files 7%, assets/render 1%. — git numstat 1cac5ac..HEAD; file grouping is my judgment
- [verified] 245 of the 284 commit messages cite a review round and 149 cite 'the hiking film'; 312 lines of desk code cite a round. — git log --format=%B 1cac5ac..HEAD; grep 'round [0-9]' in packages/core/src/desk
- [verified] desk/brief/words.ts grew from 769 to 2,785 lines (73 exported regex parsers); the desk core grew from 38,765 to 54,206 lines in ten days. — git show 1cac5ac:… | wc -l; packages/core/src/desk/brief/words.ts
- [verified] glTF skins are not imported (bind pose kept, joints become empties), so there is no route for mocap, retargeting or VRM characters. — packages/core/src/io/gltf-import.ts:46-48; docs/features.md:337
- [verified] There are no rigid-body constraints or joints. Actors are keyed, never simulated, and have no ragdoll joints. — docs/features.md:260; docs/director-desk.md:2833-2834
- [verified] The desk's checks test bodies, not limbs, at a shot's first, middle and last frames. Nothing routes walks around set pieces or other actors. — docs/director-desk.md:2826-2833
- [verified] rideo's probe found 48 runs of a limb inside set pieces or other bodies in 8 of 11 scenes, none reported by the desk. Contact and clipping were about 21 of 644 previz review issues (8 of 102 criticals). — rideo/docs/improvements.md:648-651; rideo/docs/design/previz.md:474-476
- [verified] Exports render on the CPU rasterizer, in server processes and browser workers alike: 2.4 fps at 1280x720 standard with 4 processes, 0.6 fps at 1080p with all six passes on 2 processes. — docs/video-export.md:40-44, 246, 263, 268
- [verified] The desk keys forward kinematics: arms come from a coordinate-descent search over 4 angles, legs from two-bone IK solved per key. Poses are 28 hand-authored joint-angle tables. — packages/core/src/desk/brief/reach.ts:686-756; desk/characters/gait.ts:1-14; desk/characters/poses.ts:60
- [verified] Coupling: 54 of 90 desk files reference SceneDoc (517 references), 23 read or write F-curves, 21 evaluate FrameState, and only 2 import yjs directly. About 12.8k lines in 36 desk files are free of the document model. — grep over 3D-Editor/packages/core/src/desk
- [verified] The desk tests total 42,638 lines in 67 files, almost the size of the desk code itself. — wc -l packages/core/test/desk*.test.ts
- [verified] Babylon.js 9.18.0 has: PhysicsCharacterController (maxSlopeCosine, maxStepHeight, checkSupport); Havok constraints (BallAndSocket, Hinge, 6DoF, Spring, ...); raycast and shapeCast; BoneIKController; AnimatorAvatar retargeting; glTF skins and AnimationGroups in the loader. — https://unpkg.com/@babylonjs/core@9.18.0/ typings (Physics/v2/characterController.d.ts, physicsConstraint.d.ts, Plugins/havokPlugin.d.ts:926,947, Animations/animatorAvatar.d.ts); @babylonjs/loaders@9.18.0 glTFLoader.pure.d.ts:220,242
- [verified] three.js 0.187.0 ships CCDIKSolver, SkeletonUtils.retarget/retargetClip, GLTFLoader.loadSkin and AnimationAction.crossFadeTo; @pixiv/three-vrm is at 3.6.1. — https://unpkg.com/three@0.187.0/ (examples/jsm/animation/CCDIKSolver.js, utils/SkeletonUtils.js:226, loaders/GLTFLoader.js:4133, src/animation/AnimationAction.js:369)
- [verified] Godot stable has TwoBoneIK3D, FABRIK3D and CCDIK3D (IKModifier3D, returned in 4.6), PhysicalBoneSimulator3D for ragdolls, and NavigationAgent3D. — https://docs.godotengine.org/en/stable/classes/class_twoboneik3d.html and sibling class pages, read 2026-12-14
- [likely] Unreal 5.9 docs: IK Rig retargeting works between skeletons with different bone counts and names. Pixel Streaming needs a machine with supported GPU hardware. — https://dev.epicgames.com/documentation/en-us/unreal-engine/ik-rig-animation-retargeting-in-unreal-engine (fetched); https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-engine-pixel-streaming-reference (search snippet)
- [verified] WASM physics and navmesh libraries exist: @babylonjs/havok 1.3.14 (MIT), @dimforge/rapier3d-compat 0.21.0 (Apache-2.0), jolt-physics 1.1.2 (MIT), recast-navigation 0.44.0 (MIT). — unpkg package.json of each, read 2026-12-14
- [verified] rideo turned desk facts and previz posters off for new projects on 2026-12-11. — rideo/docs/improvements.md:708
- [verified] Staging a brief takes 0.1–0.4 s for 2 shots, 8 s for 60 and 34 s for 200, most of it in the camera solve and the checks. — docs/director-desk.md:2874-2878

## Open questions

- Do the servers that render rideo's previz have GPUs? Without one, a GPU engine's speed advantage over the CPU rasterizer is uncertain (software GL).
- Is the previz still on rideo's critical path, now that desk facts and previz posters are off for new projects and reference mode keeps continuity across cuts? If not, a big engine migration pays back weakly.
- Would skinned or mocap characters, or physically plausible contact, improve the video model's takes? The 3D-Editor's own doc says the effect of references is not measured (docs/director-desk.md:2895-2898).
- Could rideo's blocking model emit structured fields (step limits, stances, contacts held to the cut, look targets) so the regex layer in words.ts stops growing? That needs new BriefBlocking fields.
- Do the JS/WASM libraries (Havok, Rapier, Jolt, recast-navigation) run deterministically inside the core's Node render processes and web workers, given the desk's golden-fingerprint tests?
- How much of the ~41k coupled lines would survive an adapter-based port to Babylon.js or three.js unchanged? This needs a spike on one module, e.g. reach.ts and DeskScene.
- The commit classification is one reader's judgment (about ±5 points); a second rater or a file-based rule would tighten the shares.
