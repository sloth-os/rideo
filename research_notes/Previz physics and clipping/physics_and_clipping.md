# Previz physics and clipping: engine mechanics, physics-based character animation, sim-to-video, and what a physically valid previz buys in AI video (2023–2026)

Scope note: these notes build on the earlier notes in `research_notes/3D previz for AI video generation/` (which previz signals hosted models take, clay-look leakage, PAM/Uni3C error propagation, ClayBench transfer rates) and do not repeat them. "Preprint" means arXiv without a confirmed peer-reviewed venue. Internal sources are rideo's and the 3D-Editor's own design docs.

## 1. How game engines and previs tools keep animated characters out of the set and each other, and in contact

### Takeaway
Engines do not stop characters clipping by simulating bodies. They move a simple kinematic proxy (a capsule) with swept collision queries (collide-and-slide, step-up, snap-to-ground), route it on a navmesh with local avoidance, and then fix the visible skeleton with IK (foot placement, stride/pose warping, root warping to a seat or ledge). Animation tools (Cascadeur, DeepMotion, MotionBuilder) add post-hoc foot locking, floor-contact and penetration-cleaning passes. All of these are cheap per frame. Headless options in Node/WASM exist for every layer (Rapier, Jolt and recast-navigation-js as WASM; three-mesh-bvh as pure JS, though its README does not state Node use), and the 3D-Editor's own GJK/EPA engine and FABRIK IK already cover most of the primitives. What the desk lacks is not a physics engine but per-frame, limb-level checks, contact solving and path routing.

### Cited Findings

#### Kinematic character controllers (capsule sweeps, collide-and-slide, step-up, ground snapping)
- **Rapier `KinematicCharacterController` (JS/WASM):**
  - Created with `world.createCharacterController(offset)`. Movement is computed with `computeColliderMovement(collider, desiredTranslation)` and read with `computedMovement()`. The core operation is move-and-slide, and one controller can drive several colliders.
  - The `offset` is a small clearance kept from surroundings for numerical stability (examples use 0.01). The up vector defaults to +Y.
  - `setMaxSlopeClimbAngle` and `setMinSlopeSlideAngle` take radians (examples: 45° and 30°).
  - `enableAutostep(maxHeight, minWidth, includeDynamic)` (example 0.5, 0.2, true) climbs a step only with ground contact just before it. `enableSnapToGround(distance)` (example 0.5) keeps the character grounded going downhill or downstairs.
  - Collisions can be filtered, and each collision is reported in order (`numComputedCollisions()`, `computedCollision(i)`).
  - Limits: translation only ("does not support rotational movement"), no built-in gravity, and cuboid, ball or capsule shapes are recommended. Dynamic bodies are not pushed unless `setApplyImpulsesToDynamicBodies(true)` is set.
  - — [Rapier character controller docs](https://rapier.rs/docs/user_guides/javascript/character_controller)
- **Jolt `CharacterVirtual`:**
  - It is not a body in the simulation. It moves through collision queries when `Update` is called, and rigid bodies only feel it through impulses. An optional inner rigid body lets the rest of the simulation see it.
  - `ExtendedUpdate` chains `Update`, `StickToFloor` and `WalkStairs`. `WalkStairs` casts up by the step height, forward, then down. `CanWalkStairs` tells when the character has run into a too-steep surface.
  - `SetPenetrationRecoverySpeed` sets the share of an overlap resolved per update (0 resolves none, 1 resolves all).
  - `SetShape` refuses a new shape (e.g. crouch to stand) if it would penetrate beyond a limit.
  - `CharacterVsCharacterCollision` handles one virtual character against another. `CancelVelocityTowardsSteepSlopes` keeps the character from pushing onto steep ground.
  - — [Jolt CharacterVirtual API](https://jrouwe.github.io/JoltPhysics/class_character_virtual.html)
  - The cheaper `Character` is a rotation-locked rigid body, suited to simple AI. `CharacterVirtual` updates can run concurrently. A known artifact comes from the different update schedule: the character can hover slightly above a descending elevator. — [Jolt docs](https://jrouwe.github.io/JoltPhysics/index.html)
- **Unity `CharacterController`:**
  - A capsule moved by script and "constrained by collisions": it slides along walls, climbs steps lower than Step Offset (0.1–0.4 m advised for a 2 m human) and walks slopes within Slope Limit.
  - Skin Width is the value the manual singles out as most important to tune: colliders may interpenetrate up to it. Advice: more than 0.01 and about 10% of the radius, or the character gets stuck.
  - It applies no gravity, does not react to forces and does not push rigidbodies (pushing must be scripted in `OnControllerColliderHit`). Its capsule-based queries can miss in corner cases.
  - — [Unity manual](https://docs.unity.com/en-us/engine/current/manual/physics-section/physics-overview/character-control-section/class-character-controller)
- **Unreal Engine:**
  - Epic's comparison guide names Mover as the planned successor to the Character Movement Component (CMC). — [Epic: Mover vs CMC](https://dev.epicgames.com/documentation/en-us/unreal-engine/comparing-mover-and-character-movement-component-in-unreal-engine)
  - The UE 5.7 Game Animation Sample (Dec 2025) adds a Mover-driven character, with Mover still labelled Experimental. — [Epic tech blog, UE 5.7 GASP](https://www.unrealengine.com/en-US/tech-blog/explore-the-updates-to-the-game-animation-sample-project-in-ue-5-7)
  - A 2026 Mover tutorial targets UE 5.8 or later. — [Epic Mover tutorial](https://dev.epicgames.com/documentation/unreal-engine/mover-00-build-a-platformer-course-with-mover)

#### Navmesh pathfinding and local avoidance
- **recast-navigation-js** (MIT; README examples show v0.35.0) is a WebAssembly build of Recast (navmesh building) and Detour (queries):
  - Builders: solo and tiled navmeshes. `NavMeshQuery` gives paths and nearest points.
  - `Crowd` agents have tunable separation. `TileCache` takes temporary box and cylinder obstacles added at runtime; its queue holds 64 requests, after which additions fail with `DT_BUFFER_TOO_SMALL`. Off-mesh links cover jumps and ladders.
  - It runs in Node and browsers, with `@recast-navigation/three` helpers.
  - Caveats: runtime generation can be too slow for big environments. Variable time steps are non-deterministic, while fixed steps with interpolation suit deterministic needs.
  - — [recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js)
- **ORCA / RVO2** (UNC, Apache 2.0):
  - Collision-free motion is guaranteed only under sufficient conditions, by splitting avoidance 50/50 between each agent pair.
  - The authors report actions for thousands of agents within a few milliseconds.
  - Global routing is left to the host program, and static obstacles must be non-crossing polygons loaded before the run.
  - — [RVO2 library](https://gamma.cs.unc.edu/RVO2/); [ORCA](https://gamma.cs.unc.edu/ORCA/)
  - A 2014 thesis reports that ORCA can get stuck when agents are polygons rather than circles. — [Giese thesis, TAMU 2014](https://oaktrust.library.tamu.edu/bitstream/1969.1/152671/1/GIESE-THESIS-2014.pdf)

#### IK foot placement, stride and root warping, contact with seats and surfaces
- **Unreal's AnimationWarping plugin:**
  - Stride Warping scales step length to the capsule's speed, with a clamp so the IK foot cannot reach past what the FK leg allows. It needs a foot definition per leg (IK foot, FK foot, thigh). — [Epic: Pose Warping](https://dev.epicgames.com/documentation/en-us/unreal-engine/pose-warping-in-unreal-engine)
  - There is a separate `FootPlacement` node. — [FAnimNode_FootPlacement](https://dev.epicgames.com/documentation/unreal-engine/API/Plugins/AnimationWarpingRuntime/FAnimNode_FootPlacement)
- **Unreal Motion Warping:**
  - It reshapes root motion at runtime so the character lands on a named warp target within authored warp windows. Skew Warp bends root motion so location and rotation match the target by the window's end.
  - `bWarpToFeetLocation` moves the feet, rather than the actor origin, onto the target.
  - This is the engine's mechanism for "arrive exactly at the seat or ledge".
  - — [Epic: Motion Warping](https://dev.epicgames.com/documentation/en-us/unreal-engine/motion-warping-in-unreal-engine)
- **Motion Matching:** the Game Animation Sample (UE 5.4, released free on 12 June 2024) ships 500+ animations built around Motion Matching. Epic frames it as a learning and early-development base. — [Epic blog](https://www.unrealengine.com/en-US/blog/game-animation-sample); [Unreal Fest 2024 talk](https://forums.unrealengine.com/t/talks-and-demos-motion-matching-and-the-game-animation-sample-in-ue-5-4-unreal-fest-2024/1992933)
- **Autodesk MotionBuilder/HumanIK** floor contact has per-part switches (feet, hands, toes, fingers) that stop penetration into the floor. Contact stiffness sets how rigid a foot becomes on contact, and Feet Stabilization unlocks a foot by radius and angle tolerances. — [MotionBuilder 2026 Floor Contact](https://help.autodesk.com/cloudhelp/2026/ENU/MotionBuilder-Character-Animation/files/Character-Animation/Character-setup/Floor-Contact/GUID-BA4129D7-3A54-45A6-869A-30E161DA6FDE.html) (search excerpt)

#### Self-collision, penetration clean-up and physics correction in animation tools
- **Cascadeur Collision Penetration Cleaning:**
  - It finds the frame of greatest overlap and spreads the fix across the selected range, with falloff from that peak.
  - Switches: "Clean Floor Collisions", and a second that includes rigid-body colliders (including the character's own parts).
  - Settings: per-controller "Muscle Stiffness", a "Penetration Offset", a minimum-depth threshold, and Max Cleaning Iterations (default 1000).
  - — [Cascadeur help: Collision Penetration Cleaning](https://cascadeur.com/help/category/310) (search excerpt)
- **Cascadeur AutoPhysics:**
  - It proposes a physically corrected copy of the animation as a "Physical Assistant" ghost and needs a main center of mass.
  - Frames are marked ballistic (no fulcrum points) or weak or strong support. Red frames are ones where the physics cannot produce a physically accurate result, and they need manual pose or timing changes.
  - Priority frames keep a pose but add cost. — [Cascadeur help: AutoPhysics](https://cascadeur.com/help/tools/autophysics)
  - Fulcrum points are body parts touching the floor, a collider or another character. A pose is balanced when the center of mass projects onto or between fulcrums.
  - Sliding feet are not recognized as contacts and can turn a squat into an unintended jump. — [Cascadeur help: fulcrum points](https://cascadeur.com/help/tools/physics_tools/autophysics/fulcrum_points); [center of mass](https://cascadeur.com/help/center_of_mass) (search excerpts)
- **DeepMotion Animate 3D Physics Filter:** enforces joint limits, "attempts" to resolve limb overlaps, and limits clipping into objects or other body parts. It is an attempt, not a guarantee. — [DeepMotion Physics Filter](https://deepmotion.com/article/physics-filter)
- **DeepMotion foot locking modes:**
  - Auto (alternates locked and gliding), Always, Never (airborne or underwater) and Grounding (keeps the body on the ground plane while allowing glides).
  - Multi-level ground support handles climbs and changes in ground level. — [DeepMotion Foot Locking](https://deepmotion.com/article/foot-locking)
- **Cartwheel:**
  - Text-to-motion gives rigged 3–8 s clips (up to 240 fps), exported as GLB, FBX, MA or MB.
  - Options cover in-place movement, looping, hand poses and facial expressions.
  - No prop, set or contact handling was found in its documentation. — [Scenario: Cartwheel essentials](https://help.scenario.com/articles/7811597894-cartwheel-the-essentials); [Scenario docs](https://docs.scenario.com/get-started/generation/3d-model-generation/3d-model-generation-cartwheel); [TechCrunch, Jun 2024](https://techcrunch.com/2024/06/05/cartwheel-generates-3d-animations-from-scratch-to-power-up-creators)
- **Blender rigid bodies:** Convex Hull collision shapes are fast and stable for low-vertex meshes. Triangle-mesh shapes capture concave contact but are "slow and unstable". Compound parents can build concave bodies from primitive children. — [Blender manual: rigid body collisions](https://www.blender.org/manual/en/physics/rigid_body/properties/collisions.html) (search excerpt of localized copies)

#### Libraries that run headless in Node/WASM: queries useful for clipping checks
- **Rapier scene queries:**
  - `castShape(shapePos, shapeRot, shapeVel, shape, targetDistance, maxToi, stopAtPenetration, …)` is a swept test. A time of impact of 0.0 signals an overlap already present at the start.
  - `intersectionsWithShape` is an exact overlap test. `projectPoint(point, solid)` returns an `isInside` flag, and `intersectionsWithPoint` lists the colliders containing a point.
  - — [Rapier scene queries](https://rapier.rs/docs/user_guides/javascript/scene_queries)
- **Rapier determinism** is contradictory across sources. The JS guide asserts cross-platform identical results, but README copies promise only local determinism for the default builds. — [Rapier JS determinism](https://rapier.rs/docs/user_guides/javascript/determinism); [rapier.js README copy](https://github.com/gmh5225/rapier.js)
- **Rapier performance** has only informal, undated evidence: 4,500 bodies at 120 fps against Matter.js's 38. — [DEV post](https://dev.to/jerzakm/this-little-known-javascript-physics-library-blew-my-mind-57oo)
- **Jolt determinism and WASM:** a cross-platform determinism option costs about 8%. 32- and 64-bit WASM builds running under Node.js are on its verified list. Broadphase queries are not deterministic. — [Jolt docs](https://jrouwe.github.io/JoltPhysics/index.html)
- **three-mesh-bvh** (pure JS; Node use not stated):
  - Queries: `raycast` and `raycastFirst`, `shapecast` (generic traversal), `intersectsBox`, `intersectsSphere`, `intersectsGeometry` (mesh against mesh, much faster if both have BVHs), `closestPointToPoint` and `closestPointToGeometry` (with min and max distance thresholds), and `refit`.
  - For posed characters, `SkinnedMeshBVH` (recent; API may change) and `StaticGeometryGenerator` (bakes skinned or morphed meshes to static geometry).
  - It has no signed-distance or point-in-mesh query.
  - Its one performance figure: "500 rays against an 80,000 polygon model at 60fps".
  - — [three-mesh-bvh README](https://github.com/gkjohnson/three-mesh-bvh); [API.md](https://github.com/gkjohnson/three-mesh-bvh/blob/master/API.md)
- **cannon-es:** the docs warn that some pairwise collision routines are missing. Trimesh pairings are limited (older cannon.js docs list Trimesh only against sphere and plane), and users report spheres sometimes passing through Trimesh terrain. — [cannon-es docs](https://pmndrs.github.io/cannon-es/docs); [cannon.js 0.6.2 README](https://cdn.jsdelivr.net/npm/cannon@0.6.2/README.markdown); [three.js forum](https://discourse.threejs.org/t/cannon-js-not-detecting-collision-between-trimesh-and-sphere/62696)

#### The 3D-Editor and the desk today (internal)
- **The 3D-Editor's rigid-body engine:**
  - A sequential-impulse solver with a sweep-and-prune broad phase, a GJK/EPA narrow phase, persistent contact manifolds and sleeping. It is deterministic and cached.
  - Shapes: Box, Sphere, Capsule, Cylinder, Cone, Convex Hull, Mesh.
  - Missing: constraints (hinge, slider, spring), cloth and soft body. Collision shapes come from the base mesh at the start frame (no deforming shapes). — [features.md](https://github.com/sloth-os/3D-Editor/blob/main/docs/features.md)
  - Armature IK is FABRIK with pole targets. — [architecture.md](https://github.com/sloth-os/3D-Editor/blob/main/docs/architecture.md)
- **Mannequins:** rigged, with "one low-poly mesh part per bone". The quadrupeds are horse, pony, donkey, cow, dog, small dog, cat, sheep, pig, deer and bear. No primate kind is listed. — [director-desk.md](https://github.com/sloth-os/3D-Editor/blob/main/docs/director-desk.md)
- **The desk's limits:**
  - `stands_inside` reads only a shot's first, middle and last frames, along upright lines through the feet and round the hips and chest. `actors_overlap` reads the feet at the first frame only.
  - "An arm through a trunk, legs through another actor's, or a walk through a rock or another walker between the samples goes unreported."
  - Walks go straight between points, and nothing routes them around pieces or actors.
  - "Actors are keyed, not simulated: the rigid body world moves props only, and has no joints for a ragdoll."
  - Gaits key about 17 keys per channel per cycle ("fewer keys let planted feet slide"), and planted feet drift 1–2 cm.
  - There is no reach before a grab: a prop glides into the hand over 6 frames.
  - — [director-desk.md, Limits and known gaps](https://github.com/sloth-os/3D-Editor/blob/main/docs/director-desk.md)
- **Measured on the hiking film:** 25 previz review rounds (49–73) raised about 21 contact problems among 644 issues (8 of 102 criticals).
  - A third were bodies in set pieces or in each other ("sunk through the deck", "the far arm passes through the bark", "legs inside Sammy's").
  - Two thirds were missing contact (floating braces, seats on air, clasps that never happen).
  - Scene 1's takes animated from frames showed no clipping: their physics issues were the video model's own.
  - — [rideo previz.md, Clipping and contact](../../docs/design/previz.md)

### Inferences
- The industry pattern separates three layers that rideo's desk currently merges into "keyed poses plus three sampled checks":
  - **Locomotion proxy:** a capsule with swept collide-and-slide and step and snap.
  - **Route:** a navmesh path plus local avoidance.
  - **Visible skeleton:** IK foot placement, root and pose warping, contact targets.
  The pieces cheapest to add to the desk are the third layer's contact solving and the checks, because the editor already has IK, GJK/EPA and per-bone rigid parts.
- Rough engineering cost for a TypeScript/three.js stack. These are estimates from the APIs above, not measurements.

  | Mechanic | Rough cost | Note |
  |---|---|---|
  | Per-frame limb-level overlap and distance audit | Low (reuse GJK/EPA on per-bone convex parts) | Microseconds per pair; a 10 s shot with 3 actors × 20 parts × a dozen pieces is roughly 10⁵–10⁶ pair tests per shot before broadphase culling, trivial in Node |
  | Swept checks between samples (castShape-style) | Low to medium | Needs conservative advancement on the existing GJK, or Rapier's `castShape` |
  | Ground snap and foot lock | Low | Downward ray per foot per frame, plus IK |
  | Contact targets (seat, brace, hold) solved by IK | Medium | FABRIK exists; needs target authoring and stance windows |
  | Navmesh or grid path routing | Medium | recast-navigation-js is a WASM dependency; a TS grid A* over dilated footprints is enough for a 12 × 10 m set |
  | Multi-walker avoidance | Medium | Detour Crowd or ORCA; simple time-space reservation suffices for 2–4 walkers |
  | Kinematic capsule controller | Medium | Rapier KCC parameters are a good template |
  | Physics-based character control | High | See Q2 |
- Determinism matters for a cached, re-renderable previz. The editor's engine is deterministic. Of the external options, Jolt documents a cross-platform deterministic mode (~8% cost) and verified WASM builds under Node, Rapier's JS claims conflict, and recast's crowd is deterministic only with fixed steps.

### Gaps
- No primary documentation was found for Move AI's handling of foot contact, floor penetration or physics in its Gen 2 models: searches returned only unrelated Autodesk and forum pages.
- Unreal's Control Rig foot IK setup, Smart Objects and Contextual Animation, Unity's NavMesh agents and obstacle avoidance, and Detour Crowd's avoidance algorithm were not verified from primary docs in this pass.
- Autodesk Flow Studio (Wonder Studio) and Intangible were not researched here. Earlier notes cover Flow Studio and Cartwheel only as motion-transfer tools.
- No measured per-query timings were found for Rapier's KCC, Jolt's CharacterVirtual or recast navmesh builds at desk scale. Only the three-mesh-bvh demo figure and the ORCA "thousands of agents in milliseconds" claim exist.
- The JoltPhysics.js package (npm and API surface) was not fetched. Only the core docs' WASM and Node determinism note was verified.

## 2. Physics-based character animation for staging (ragdolls, physics projection, PHC/PULSE, contact-aware generation)

### Takeaway
Physics in the loop removes most ground penetration and cuts floating and foot skating by large factors on text-to-motion benchmarks:
- **Ground penetration:** Morph and ReinDiffuse drive it to 0, and PhysDiff cuts it about 11×.
- **Foot skating:** Morph and CLoSD cut it about 100–200×, and PhysDiff and ReinDiffuse about 3–4×.
- **CLoSD:** closed-loop control makes sitting, getting up and striking succeed 88–98% of the time.

These methods are practical for neither the desk's mannequins nor its quadrupeds:
- They require GPU RL simulators (Isaac Gym, MuJoCo), SMPL humanoids and days of policy training.
- They have no priors for monkeys.
- Most of the error they remove in benchmarks (ground penetration, floating, skating) is the kind a kinematic ground clamp plus foot lock removes for keyed poses.
- The scene-contact cases (sitting, interaction) are exactly the ones the motion-refinement methods filter out rather than fix.

### Cited Findings

#### Physics projection or refinement of kinematic motion
- **PhysDiff** (ICCV 2023 oral; arXiv Dec 2022): it projects each denoised motion into a physically valid one with motion imitation in a physics simulator, and uses that to guide the next diffusion steps. It targets "floating, foot sliding, and ground penetration" and claims a ">78%" improvement in physical plausibility on all datasets. — [arXiv 2212.02500](https://arxiv.org/abs/2212.02500)
- **PhysDiff numbers on HumanML3D, as reported by later papers using PhysDiff's metrics:**
  - PhysDiff with MDM: Penetrate 0.998, Float 2.601, Skate 0.512.
  - MDM alone: 11.291, 18.876 and 1.406.
  - ReinDiffuse (WACV 2025; RL fine-tuning with no simulator at inference): 0.000, 1.126 and 0.363.
  - — [ReinDiffuse supplement](https://openaccess.thecvf.com/content/WACV2025/supplemental/Han_ReinDiffuse_Crafting_Physically_WACV_2025_supplemental.pdf) (search excerpt); [ReinDiffuse arXiv 2410.07296](https://arxiv.org/abs/2410.07296)
  - Morph's table lists the same PhysDiff-with-MDM values (0.998, 2.601, 0.512). — [Morph](https://arxiv.org/html/2411.14951)
- **Morph** (arXiv 2411.14951, v4 March 2026; venue unconfirmed, a figure filename hints ICCV 2025):
  - Method: a PPO-trained imitator in Isaac Gym refines generated motions, and the generator is fine-tuned on the refined set. It was trained on 8× V100; no wall-clock time is reported.
  - HumanML3D results (Penetrate / Float / Skate):

    | Base generator | Base | With Morph |
    |---|---|---|
    | MDM | 17.384 / 17.502 / 3.540 | 0.000 / 2.258 / 0.016 |
    | T2M-GPT | 72.250 / 8.918 / 7.801 | 0.000 / 2.700 / 0.039 |
    | MoMask | 23.152 / 10.660 / 5.262 | 0.000 / 2.141 / 0.010 (FID 0.045 → 0.041) |

  - AIST++ dance with EDGE: 76.490 / 60.982 / 7.906 → 0.000 / 3.519 / 0.009.
  - User study: physical-plausibility win rates of 94.4–97.5% against the base generators.
  - Imitation failure rate: 0.55–2.05%.
  - Caveats:
    - Interaction motions (sitting, swimming, stair climbing) are filtered out by the imitation-selection threshold, not fixed.
    - Morph's MDM baseline (17.384 / 17.502 / 3.540) differs from ReinDiffuse's (11.291 / 18.876 / 1.406), so the evaluation runs differ.
  - — [Morph](https://arxiv.org/html/2411.14951)

#### Physics-based controllers (tracking policies that act in a simulator)
- **PHC** (ICCV 2023) imitates 98.9% of AMASS without residual (non-physical) root forces. The UHC baseline reaches about 97% but relies on residual force control. — [PHC paper](https://openaccess.thecvf.com/content/ICCV2023/papers/Luo_Perpetual_Humanoid_Control_for_Real-time_Simulated_Avatars_ICCV_2023_paper.pdf)
- PHC+ reaches 100% on a cleaned 11,313-sequence AMASS set and is the imitator PULSE distills (ICLR 2024 spotlight, a "universal" physics-based motion latent space). — [PHC repo](https://www.github.com/ZhengyiLuo/PHC); [PULSE arXiv 2310.04582](https://arxiv.org/html/2310.04582v2); [PULSE repo](https://github.com/ZhengyiLuo/PULSE)
- **MaskedMimic** (NVIDIA, SIGGRAPH Asia 2024) is one controller for many control inputs, built on motion inpainting plus RL. Object-conditioned motions fit the object, and the controller reportedly carries over to unseen objects on uneven terrain though it was trained on flat ground. No sitting success rate was found. — [MaskedMimic project](https://research.nvidia.com/labs/par/maskedmimic/); [arXiv 2409.14393](https://arxiv.org/html/2409.14393v1)
- **CLoSD** (arXiv Oct 2024; venue not on the arXiv page): a text-conditioned diffusion planner (DiP) re-plans every ~2 s for a PHC-based tracker in Isaac Gym.
  - Success rates:

    | Task | CLoSD | Comparison |
    |---|---|---|
    | Reach | 1.00 | – |
    | Strike | 0.90 | single-task AMP 1.00 |
    | Sit | 0.88 | UniHSI 0.85; InterPhys 0.76 |
    | Get up | 0.98 | UniHSI 0.08 |
    | Sit, open loop | 0.19 | – |

  - Physical metrics (CLoSD / MDM / ground truth):

    | Metric | CLoSD | MDM | Ground truth |
    |---|---|---|---|
    | Penetration | 0.022 | 0.147 | 0.0 |
    | Floating | 20.0 | 28.6 | 22.9 |
    | Skating (×10⁻³) | 2 | 330 | 206 |

  - The open-loop variant has the best physics metrics (0.007 / 19.9 / 1) yet sits successfully only 19% of the time: the physics metrics do not measure interaction success.
  - Cost:
    - DiP takes 11.4 ms per ~2 s plan on an RTX 3090.
    - The tracker was trained with 3,072 Isaac Gym environments on one A100, for 62K PPO epochs plus 4K of closed-loop fine-tuning.
    - The text-to-motion distribution metric is worse than kinematic MDM (FID 1.80 vs 0.42).
  - — [CLoSD arXiv 2410.03441](https://arxiv.org/html/2410.03441)

#### Active ragdolls in engines, and the desk's engine
- **Unreal Physics Control** (`UPhysicsControlComponent`) drives bodies toward targets with spring and damper controls. `FAnimNode_RigidBodyWithControl` simulates from the skeletal mesh's Physics Asset. — [Epic API](https://dev.epicgames.com/documentation/unreal-engine/API/Plugins/PhysicsControl/UPhysicsControlComponent?lang=en-US)
- Practitioner reports describe weeks of tuning for a GTA- or RDR2-style active ragdoll, and controls that "seemed to have no effect". This is anecdotal. — [UE forum write-up, Nov 2026](https://forums.unrealengine.com/t/how-i-spent-weeks-fighting-ue5-physics-to-create-a-gta-4-rdr2-style-active-ragdoll-and-the-exact-blueprint-to-do-it/2851065); [UE forum thread](https://forums.unrealengine.com/t/physics-control-component-goes-fully-into-ragdoll/2660026)
- The 3D-Editor's rigid-body world "has no joints for a ragdoll", and actors are keyed, not simulated. — [director-desk.md](https://github.com/sloth-os/3D-Editor/blob/main/docs/director-desk.md)

#### Physics as a judge or reward for generated human video
- **PhyMotion** (arXiv 2605.14269, v2 20 Nov 2026; preprint) lifts generated clips to SMPL-X (GVHMR), retargets them to a MuJoCo humanoid and scores three axes:
  - **Kinematic:** joint speed, self-penetration, joint limits.
  - **Contact:** foot sliding, ground penetration, foot floating, balance.
  - **Dynamic:** torques, ground forces, effort.
- Contact is the lowest axis for every base model (0.702–0.739):

  | Model | Contact | Overall |
  |---|---|---|
  | Wan 2.1 1.3B | 0.705 | 0.824 |
  | Wan 2.2 14B | 0.733 | 0.842 |
- RL post-training with the reward on two distilled Wan 1.3B models:
  - PhyMotion overall rose 3.5% and 7.0%.
  - VideoPhy physical commonsense rose 5.7% and 12.6%.
  - VBench dynamic degree fell 34.9% and 54.7%: motion was suppressed.
  - Human Elo rose by 68.
- Agreement with humans (Spearman): PhyMotion 0.376, against 0.262 for the best existing metric (VBench-2.0 human anatomy).
- It does not model human–object interaction.
- — [PhyMotion](https://arxiv.org/html/2605.14269)

#### Quadrupeds and primates
- Physics-based quadruped control from reference motion exists for dog-like gaits: CARL (2020) and Peng et al. (2020), who imitate animal motion capture on legged robots. Jumps and fast runs learn more slowly than standing and walking. — [CARL arXiv 2005.03288](https://arxiv.org/pdf/2005.03288); [arXiv 2004.00784](https://arxiv.org/pdf/2004.00784v2) (both pre-2023, search excerpts)
- No physics-based controller or motion prior for monkeys or other primates turned up.

### Inferences
- **For staging keyed mannequins, physics-based controllers are poor value:**
  - They need a GPU simulator and RL training (A100 or V100 class, Isaac Gym or MuJoCo), SMPL bodies and mocap priors.
  - Morph excludes, and CLoSD needs dedicated training for, exactly the contact-rich cases that matter in a scene (sitting, holding, hugging).
  - Their benchmark gains (penetration to 0, floating and skating down) are measured on dataset motions with a flat floor, where a kinematic ground clamp, foot locking and IK give most of the same visual benefit for keyed poses.
- **Monkeys and other quadrupeds have no usable physics priors.** Training a primate controller is a research project. Four-limb IK foot planting is the practical substitute.
- **Active ragdolls** would need joints the editor lacks, plus heavy tuning (UE practitioners report weeks). Their main use, reactive falls and pushes, is rare in previz and is better keyed.
- **Where physics does pay is as a check, not a generator.** A PhyMotion-style audit catches sliding, sinking, floating and self-penetration that 2D and VLM scorers miss, either on the previz (cheap: the desk knows the true 3D pose) or, more expensively, on the output video via 3D lifting.

### Gaps
- PhysDiff's own full tables (per dataset, and the projection-schedule runtime trade-off) were not retrieved; the PDF exceeded the fetch limit. Its numbers here come from ReinDiffuse and Morph.
- No paper measured human–scene penetration (limbs in furniture, bodies in props) for physics-based controllers in arbitrary previz sets. Reported metrics are ground penetration, floating and skating against a floor.
- MaskedMimic's quantitative interaction results and PHC's training wall-clock were not found.
- No contact-aware motion-generation numbers for scene penetration (e.g. TRUMANS, LINGO, CHOIS) were gathered in this pass.

## 3. Sim-to-video: running a simulation and conditioning a video model on it

### Takeaway
Research methods run a rigid or continuum simulation (Pymunk, MPM, Genesis, Blender) and pass its output to a video model:
- warped noise from flow (MotionCraft, WonderPlay, VLIPP);
- point tracks (PhysCtrl via Diffusion-as-Shader);
- velocity or force maps through a ControlNet (KineMask, Force Prompting);
- a coarse render refined SDEdit-style (PhysGen, WonderPlay, PhysMotion).

They report large human-preference gains in physical plausibility (77–81% preference, or 4.1 vs ≤2.1 on a 5-point scale). Only VLIPP reports standard benchmarks: +4.9 Physics-IQ and +0.06 PhyGenBench over the best I2V baseline.

All of this is on open CogVideoX- or Wan-family models, mostly with objects rather than people, and on 12–15-item test sets. No hosted model accepts simulation signals beyond Kling's sparse motion-brush trajectories (via API wrappers) and reference video.

Video models also add interpenetration on their own, at substantial rates:
- penetration violations in 8–40% of videos (WorldModelBench, 2024-era models);
- 11–40% of frames with anatomy anomalies (VBench-2.0);
- 74–98% of physics-critical clips with a human-visible glitch (Physion-Eval);
- a 74% average physical-violation rate in obstacle tests across six open video world models (NoPeBench).

A physically valid previz therefore removes errors the previz would import, but cannot by itself bound the model's own.

### Cited Findings

#### Methods, signals, base models and measured gains (chronological)
- **PhysGen** (ECCV 2024):
  - Simulation: 2D rigid-body simulation in image space (Pymunk) on objects segmented from one image, with properties estimated by GPT-4V. Foreground layers are warped by the simulated transforms, relit, then refined with SEINE in an SDEdit-like way (noise strength 0.5; background and shadows regenerated).
  - Human study (15 videos, 14 raters, 1–5):

    | Method | Physical realism | Photorealism |
    |---|---|---|
    | PhysGen | 4.14 | 3.86 |
    | SEINE | 1.39 | – |
    | DynamiCrafter | 1.68 | – |
    | I2VGen-XL | 2.11 | – |

  - Motion-FID 30.20 vs 38.76–109.61, but Image-FID ranks third of four (one scene).
  - Cost: about 3 min per video on an A40.
  - Limits: 2D, in-plane, rigid only. One failure class is hallucination from the diffusion refinement.
  - — [PhysGen arXiv 2409.18964](https://arxiv.org/html/2409.18964)
- **PhysDreamer** (ECCV 2024) goes the other way: it distils a video generator's motion prior into material properties so static 3D objects respond to new forces (elastic objects, user-study evaluation). — [arXiv 2404.13026](https://arxiv.org/abs/2404.13026)
  - Against it, Force Prompting was preferred for adherence (58.3%), at parity on realism (48.3%) and behind on visual quality (36.7%), over 6 scenes. — [Force Prompting](https://arxiv.org/html/2505.19386v2)
- **MotionCraft** (NeurIPS 2024): optical flow from a physics simulation warps the noise latents of an image diffusion model (Stable Diffusion as the example), zero-shot. It reports improvements over Text2Video-Zero; the numbers are not on the abstract page. — [arXiv 2405.13557](https://arxiv.org/abs/2405.13557)
- **PhysMotion** (arXiv Nov 2024; preprint): image → 3D Gaussians → differentiable MPM → coarse result refined by a text-to-image diffusion model with cross-frame attention. No numbers appear on the abstract page. — [arXiv 2411.17189](https://arxiv.org/abs/2411.17189)
- **PhysAnimator** (CVPR 2025): image-space deformable-body simulation on anime art. Sketches extracted from the simulation guide a sketch-conditioned video diffusion model. Claims are qualitative only. — [arXiv 2501.16550](https://arxiv.org/abs/2501.16550)
- **Force Prompting** (NeurIPS 2025):
  - CogVideoX-5B-I2V with a ControlNet (6 of 42 blocks copied) on a 3-channel force video: a wind field, or a moving Gaussian blob for a point poke.
  - Trained on about 15k (wind) and 23k (point) synthetic Blender and PhysDreamer videos for about a day on 4× A100. No simulator runs at inference.
  - 2AFC with 10 raters: adherence wins of 57–97% over text-only. Physics realism is at near parity with text-only (47–58%, one cell 70%).
  - Without distractor objects in training, poking one object moved others.
  - — [arXiv 2505.19386v2](https://arxiv.org/html/2505.19386v2)
- **WonderPlay** (arXiv 2505.18151, v2 Nov 2025; venue not named in the text):
  - Simulation: Genesis solvers (rigid, MPM elastic/liquid/granular, PBD cloth/smoke) on a reconstructed scene.
  - Signals to Go-with-the-Flow (CogVideoX-based): flow-warped noise, the coarse RGB render blended in SDEdit-style (start step 21 of 25), and masks, with the background re-anchored to the render at step 18.
  - User study (200 participants, 15 scenes): physics-plausibility preference of 77.0–80.2% against PhysGen, PhysGaussian, Tora and CogVideoX-I2V.
  - GPT-4o PhysReal score: WonderPlay 0.700, CogVideoX-I2V 0.670, PhysGen 0.545.

    | Ablation | PhysReal |
    |---|---|
    | Full | 0.700 |
    | Without RGB | 0.670 |
    | Without flow | 0.650 |
    | Coarse simulation alone | 0.500 |

  - The generator may add "ghost objects".
  - — [arXiv 2505.18151](https://arxiv.org/html/2505.18151)
- **PhysCtrl** (NeurIPS 2025):
  - A diffusion transformer generates 2,048-point 3D trajectories (24 frames) for elastic, sand, plasticine and rigid materials. It was trained on 550K simulated animations, with a floor-penetration loss.
  - The trajectories are projected to a tracking video that conditions Diffusion-as-Shader (DaS).
  - GPT-4o judge on 12 inputs (1–5): physical commonsense 4.5 against 3.7 for Wan2.1-I2V-14B and 3.2 for CogVideoX.
  - User study (35 responses × 12): picked best for physics 81.0% of the time, against 10.2% for Wan2.1.
  - Trajectory sampling takes 0.13–3 s.
  - Limits: the video model "may ignore tracks that clash with appearance cues" and "invent content in hidden areas (e.g., extra limbs)". The method is mostly single-object.
  - — [arXiv 2509.20358v2](https://arxiv.org/html/2509.20358v2)
- **VLIPP** (ICCV 2025):
  - GPT-4o predicts bounding-box trajectories with physics chain-of-thought. A synthetic motion video → RAFT flow → structured noise for Go-with-the-Flow (CogVideoX), with noise injection (γ = 0.4 and 0.6) so the model can depart from the coarse plan.
  - PhyGenBench average 0.60 (GPT-4o judged), against 0.54 for SG-I2V, 0.52 for CogVideoX-I2V-5B and 0.52 for PhyT2V.
  - Physics-IQ average 34.6 (the paper's own Table 3 says 34.9), against 29.7 for SG-I2V and 27.1 for CogVideoX-I2V-5B. Without the planner it scores 16.2.
  - Limits: image-space boxes only, no 3D spatial relations, and capped by the base model.
  - — [arXiv 2503.23368v3](https://arxiv.org/html/2503.23368v3); [ICCV 2025](https://openaccess.thecvf.com/content/ICCV2025/html/Yang_VLIPP_Towards_Physically_Plausible_Video_Generation_with_Vision_and_Language_ICCV_2025_paper.html)
- **KineMask** (arXiv 2510.02284, v2 Nov 2025; listed at ECCV 2026):
  - Per-pixel xyz velocity masks inside object segments, through a ControlNet on CogVideoX-I2V-5B (first 8 layers) or Wan2.2-I2V-5B. Only frame 1's mask is given at inference.
  - Trained on 10K synthetic Blender box and cylinder clips per set.

    | Synthetic collisions | MSE | FVD |
    |---|---|---|
    | CogVideoX zero-shot | 344.6 | 807.3 |
    | KineMask (CogVideoX) | 158.7–160.9 | 231.3–250.7 |
    | Wan2.2 zero-shot | 431.4 | 977.7 |
    | KineMask on Wan2.2 | 211.0 | 475.6 |

  - No penetration or collision metric is reported.
  - Failures: low objects may ignore others "so no collision forms", and crowded scenes duplicate or erase objects.
  - — [arXiv 2510.02284v2](https://arxiv.org/html/2510.02284v2); [ECCV 2026 poster](https://eccv.ecva.net/virtual/2026/poster/3697)
- **Wan-Move** (NeurIPS 2025): dense point trajectories condition Wan-I2V-14B by moving first-frame latent features along the paths. In user studies its motion control matches Kling 1.5 Pro's Motion Brush. Code and the 14B 480p weights are public. It is the most direct open route for feeding simulated point tracks into a Wan-family model. — [arXiv 2512.08765](https://arxiv.org/html/2512.08765v1); [repo](https://github.com/ali-vilab/wan-move)
- **RigidBench** (arXiv Aug 2026; preprint):
  - Scores 8 video models against simulator rollouts on 10 measures, and "no model leads on all ten".
  - SSIM and 3D trajectory error rise together across models (r = 0.89): looking right did not mean moving right.
  - Full fine-tuning of Wan 2.2 TI2V-5B on 5,000 clips with exact simulator state cut 3D trajectory error by about a fifth, with SSIM nearly unchanged.
  - — [arXiv 2608.15555](https://arxiv.org/abs/2608.15555)
- **MotionCore** (arXiv Nov 2026; preprint): a learned latent rigid-body simulator whose per-object forecasts become spatial controls for a video diffusion model (MOVi-Spheres and Billiards data). Seen only in search excerpts; its claims changed between revisions. — [arXiv 2611.08904](https://arxiv.org/abs/2611.08904)

#### Do hosted models accept simulation signals?
- **Kling Motion Brush via API wrappers:**
  - `dynamic_masks` (up to 6), each pairing a painted mask with a list of x/y trajectory points, plus a `static_mask`.
  - They cannot be combined with `camera_control` or `image_tail`.
  - Field names differ by wrapper (`trajectories` or `points`), and PiAPI limits motion brush to Kling v1.0.
  - None of this is Kling's own API reference.
  - — [CometAPI Kling image2video](https://apidoc.cometapi.com/image-generation-video-api-14578164); [PiAPI motion brush](https://piapi.ai/docs/kling-api/motion-brush-examples); [Kling Motion Brush guide](https://kling.ai/quickstart/how-to-animate-image-parts)
- No hosted model was found that accepts force fields, velocity masks, dense point tracks or flow-warped noise.
- Wan 3.0's video input is a reference video whose use (camera and choreography) the model decides (earlier notes).

#### Errors in the conditioning signal: carried, ignored or repaired (new evidence beyond ClayBench, PAM, Uni3C)
- **Carried:**
  - rideo's own design notes state that a take re-rendered from the previz "re-renders the clip's collisions with it". — [rideo previz.md](../../docs/design/previz.md)
  - PhysCtrl's model follows the tracks but may ignore those that clash with appearance cues. — [PhysCtrl](https://arxiv.org/html/2509.20358v2)
- **Dropped:** KineMask conditions only on initial velocity and leaves collisions to the model. It reports that low objects may ignore others "so no collision forms": contact the signal does not spell out is not reliably produced. — [KineMask](https://arxiv.org/html/2510.02284v2)
- **Repaired:**
  - WonderPlay's RGB appearance signal "corrects reconstruction and lighting artifacts", and the generator raised GPT-4o PhysReal from 0.500 (coarse simulation alone) to 0.700. — [WonderPlay](https://arxiv.org/html/2505.18151)
  - VLIPP and WonderPlay deliberately inject noise (γ 0.4/0.6; SDEdit start step 21 of 25) so the model can depart from a coarse plan. — [VLIPP](https://arxiv.org/html/2503.23368v3)
- **Added by the generator:**
  - ghost objects (WonderPlay);
  - extra limbs in hidden areas (PhysCtrl);
  - hallucinations from refinement (PhysGen);
  - duplicated or erased objects in crowded scenes (KineMask);
  - force spreading to untouched objects (Force Prompting). — sources as above
- **Models know more than they show:** NoPeWorld finds that a frozen DiT's hidden states predict penetration. A small head on those states, which swaps unsafe actions for safe ones, cut the average "physical violation rate" of six video world models from 74% to 16% on NoPeBench (arXiv Nov 2026; preprint, abstract only). — [arXiv 2611.27963](https://arxiv.org/abs/2611.27963)

#### How often video models create interpenetration on their own
- **WorldModelBench** (arXiv Feb 2025; models accessed Nov 2024; 14 models, ~67K human labels, 65 raters): share of videos violating impenetrability (human labels):

  | Model | Penetration violations |
  |---|---|
  | Mochi-official | 8% |
  | KLING 1.5 | 11% |
  | Minimax | 14% |
  | Runway Gen-3 | 18% |
  | Luma 1.6 | 23% |
  | CogVideoX-I2V | 34% |
  | OpenSora | 40% |

  - Unweighted means of the paper's per-law scores (my arithmetic): about 24% across all 14 models and about 15% for the five closed models.
  - By my reading of the per-law tables, penetration is the second-most-violated law after mass and deformation, for every model.
  - — [arXiv 2502.20694](https://arxiv.org/html/2502.20694)
- **VBench-2.0 Human Anatomy** (share of frames not flagged by ViT body, hand and face anomaly detectors):

  | Model | Not flagged | Anomalous frames |
  |---|---|---|
  | HunyuanVideo | 88.58% | 11.4% |
  | Kling 1.6 | 86.99% | 13.0% |
  | Sora-480p | 86.45% | 13.6% |
  | CogVideoX-1.5 | 59.72% | 40.3% |

  The paper names a "thousand-hand yoga" failure but gives no hand-specific rate. — [arXiv 2503.21755v2](https://arxiv.org/html/2503.21755v2)
- **Physion-Eval** (arXiv Mar 2026; preprint): in physics-critical scenarios, share of clips with at least one human-visible glitch (exocentric / egocentric):

  | Model | Exocentric | Egocentric |
  |---|---|---|
  | Kling 2.5 | 73.8% | 96.4% |
  | Veo 3.1 Fast | 79.4% | 97.5% |
  | Sora 2 | 79.2% | 96.6% |
  | Hailuo 2.3 | 93.1% | 92.0% |
  | Wan 2.2 | 90.3% | 83.5% |

  - Interpenetration falls under a "Geometric / Collision Violation" category, whose share is not given in the text.
  - Gemini 3.0 Pro missed more than 74.4% (exocentric) and 90.1% (egocentric) of glitchy clips.
  - — [arXiv 2603.19607](https://arxiv.org/html/2603.19607)
- **PhyMotion** shows a hand passing through the hip that VideoPhy still scored highly. Contact (sliding, sinking, floating, balance) is the weakest axis for all six Wan-family models tested. — [PhyMotion](https://arxiv.org/html/2605.14269)
- **New 2026 benchmarks add interpenetration checks:** CodeV's "Body Integrity" (limbs keep shape; bodies do not pass through objects) and FORGE-Bench deductions for interpenetration and floating objects. — [CodeV arXiv 2612.07890](https://arxiv.org/html/2612.07890); [FORGE-Bench arXiv 2612.13637](https://arxiv.org/pdf/2612.13637) (search excerpts)
- **In rideo's hiking film,** takes animated from frames showed no clipping. Their physics faults were the model's own: "a weightless walk, a mushy paw, a hop with a jump in scale". — [rideo previz.md](../../docs/design/previz.md)

### Inferences
- The evidence that a physically valid simulation improves plausibility is real but narrow. It comes from:
  - open models with a trained adapter or noise control (CogVideoX, Wan2.1/2.2);
  - mostly rigid or deformable objects pushed by forces, not people touching sets;
  - tiny test sets (12–15 inputs) judged by humans or GPT-4o;
  - comparisons against unconditioned I2V, not against an invalid simulation.
  No study compares a physically valid against an invalid human previz under the same conditioning, so the size of the "validity" effect is unmeasured.
- The generator matters as much as the simulation. Coarse simulation alone scored worst in WonderPlay's ablation, and every method leaves the model freedom (noise strength, step thresholds) that both repairs and re-breaks. A valid previz shifts the odds; it does not guarantee a valid output.
- Hosted Wan 3.0 offers no channel for tracks, flow or forces, only a reference video or a first frame. Sim-to-video methods are therefore not directly usable. The only adjacent open route is Wan-Move on a self-hosted Wan-I2V-14B, fed with the desk's own 3D point tracks.
- Since models produce penetration on their own in roughly 8–40% of videos, and VLM judges miss most physical glitches, output-side checks need targeted, frame-level questions. A 3D lift (PhyMotion-style) is better than a general "is it plausible?" VLM verdict.

### Gaps
- No paper conditions a video model on human motion from a physically simulated or validated previz and measures interpenetration or contact against unvalidated motion. This extends the earlier gap noted for PAM, Uni3C and ClayBench.
- No hand-merging or limb-through-body rate specific to hands was found. VBench-2.0 gives anatomy anomalies overall, and Physion-Eval does not break out its collision category.
- No VideoPhy-2, PhyGenBench, Physics-IQ or WorldModelBench scores were found for any sim-conditioned method except VLIPP (PhyGenBench and Physics-IQ). WorldModelBench's models are 2024-era; no 2026 hosted-model penetration rates were found.
- HumanScore (arXiv 2604.20157, 13 models) was not readable: its HTML returned 404 and the abstract gives no rates.
- MotionCraft's, PhysMotion's and PhysAnimator's quantitative results were not retrieved (abstract pages only).
- "The invisible hand of physics: When video diffusion models know more than they show" (cited as NeurIPS 2026 in NoPeWorld's references) was not checked.

## 4. Practical recommendation for the desk (three.js editor, own rigid-body engine, mannequins and primitives, Wan 3.0 Prime by reference video or still then I2V)

### Takeaway
Add cheap kinematic mechanics and full-shot checks, not physics-based characters. In order:
1. Audit every frame (and the motion between frames) for limb-level overlap and penetration depth, using the editor's GJK/EPA on each mannequin's per-bone parts.
2. Solve declared contacts (planted feet, seats, braces, holds) with IK, and verify contact distance per frame. Missing contact was two thirds of rideo's contact issues.
3. Route walks around pieces and other walkers on a navmesh or grid.
4. Optionally, add a capsule collide-and-slide controller with step and snap.

These keep the previz from exporting its own errors into re-rendered takes, which do re-render them. They cannot stop Wan from adding penetration, weightless motion or merged hands on its own, and they do nothing for motion in still-to-I2V takes beyond the first frame. Contact issues were about 3% of previz review issues and 8% of criticals, so expect modest review gains and keep output-side checks.

### Cited Findings
- **What the desk misses today:**
  - Penetration checks at only three frames and only for bodies (not limbs).
  - Overlap of actors only at the first frame.
  - Straight-line walks with no routing.
  - Keyed, unsimulated actors.
  - 1–2 cm planted-foot drift.
  - Props that glide into hands. — [director-desk.md](https://github.com/sloth-os/3D-Editor/blob/main/docs/director-desk.md)
- **What the editor already has:** GJK/EPA, sweep-and-prune, convex-hull and capsule shapes, deterministic simulation, FABRIK IK with pole targets, and rigged mannequins with one mesh part per bone. — [features.md](https://github.com/sloth-os/3D-Editor/blob/main/docs/features.md); [architecture.md](https://github.com/sloth-os/3D-Editor/blob/main/docs/architecture.md); [director-desk.md](https://github.com/sloth-os/3D-Editor/blob/main/docs/director-desk.md)
- **Measured on the hiking film:** about 21 contact issues among 644 previz review issues (8 of 102 criticals), a third penetration and two thirds missing contact. Takes from frames showed no clipping, while re-rendered takes carry the clip's collisions. — [rideo previz.md](../../docs/design/previz.md)
- **Off-the-shelf primitives that could serve:**
  - swept-shape TOI with start-overlap detection (Rapier `castShape`, TOI 0 = already penetrating);
  - point-inside tests (Rapier `projectPoint` `isInside`);
  - mesh–mesh intersection and closest distance (three-mesh-bvh `intersectsGeometry`, `closestPointToGeometry`);
  - stairs and floor sticking (Jolt `WalkStairs`, `StickToFloor`);
  - navmesh and crowd in Node (recast-navigation-js). — sources in Q1
- **Engines get contact from warping and IK, not simulation:** Stride Warping, FootPlacement, Motion Warping to a seat or ledge transform with `bWarpToFeetLocation`, and floor-contact switches in MotionBuilder and DeepMotion. — sources in Q1
- **Physics-based character methods** need GPU RL in Isaac Gym (CLoSD: one A100, 3,072 environments; Morph: 8× V100) and filter out or specially train scene contact. — [CLoSD](https://arxiv.org/html/2410.03441); [Morph](https://arxiv.org/html/2411.14951)
- **Video models add penetration themselves:** 8–40% of videos in WorldModelBench, 74–98% glitchy clips in physics-critical prompts in Physion-Eval. Gemini 3.0 Pro misses more than 74% of glitches. — [WorldModelBench](https://arxiv.org/html/2502.20694); [Physion-Eval](https://arxiv.org/html/2603.19607)
- **2D and VLM metrics correlate weakly with human judgments of motion physics** (best Spearman 0.262), and a 3D-lift physics score does better (0.376). — [PhyMotion](https://arxiv.org/html/2605.14269)

### Inferences
**Ranked additions**

1. **A full-shot, limb-level clipping audit.** Cost is low: it reuses the engine.
   - Make `stands_inside` and `actors_overlap` run at every rendered frame. Add a swept test between consecutive frames for fast-moving parts (a GJK shape cast or conservative advancement) to catch "a walk through a rock … between the samples".
   - Test each mannequin's per-bone mesh part, as a convex hull, against set pieces, props and other actors' parts. Report the part, the frame span and the EPA penetration depth, and skip parts that are meant to touch (seat, hold).
   - This covers the third of issues that are penetrations ("far arm through the bark", "legs inside Sammy's"). Message the blocking model in exactly those terms (who, which limb, which frames, how deep).
2. **Declared contacts solved and verified.** Cost is medium. This targets the two-thirds class.
   - The blocking already says hug, brace, sit and hold. Give each contact a target frame on a surface (a seat's top, a trunk's surface point, a partner's back) and solve it after the keyed pose with FABRIK and pole targets:
     - feet: ground snap by a downward ray per frame, plus a stance-phase foot lock that removes the 1–2 cm drift;
     - pelvis: to the seat;
     - hands: to the surface, with the existing "hand's thickness" offset.
   - Verify per frame that contact distance lies in [0, ε], with ε of a few cm, and is never negative.
   - Add a reach before a grab instead of the 6-frame glide.
   - Root alignment to a seat is the Motion Warping pattern (warp the feet or root onto the target over a window).
   - For four-legged kinds, the same per-leg planting applies. A monkey kind would need its own rig before any of this.
3. **Path routing.** Cost is medium.
   - Replace straight walks between marks with a path on a 2D grid or navmesh of set-piece footprints, dilated by the walker's radius (recast-navigation-js in Node, or a small TypeScript A*).
   - Add pairwise time-space separation, or ORCA or Detour Crowd, when several actors walk.
   - Keep straight lines when they are clear, so staging intent is not lost.
4. **A capsule collide-and-slide controller with step-up and snap-to-ground** for walks over decks, rocks and steps. Cost is medium. It is needed only if marks and walks leave flat tops, which the desk already handles for marks. Use Rapier's documented example values (offset 0.01, autostep 0.5 m high / 0.2 m wide, snap 0.5 m) or Jolt's `ExtendedUpdate` as templates.
5. **Output-side checks, kept in proportion.**
   - Ask the take review frame-level, object-specific questions ("does any hand pass into the trunk between 2 s and 4 s?") rather than general plausibility.
   - For human shots, a PhyMotion-style 3D lift (GVHMR or SMPL with sliding, sinking, floating and self-penetration terms) would be a stronger gate than a VLM, at the cost of a GPU pose-estimation step.

**Not worth adding now**
- Physics-based characters (PHC, CLoSD, MaskedMimic, PhysDiff-style projection) and active ragdolls. They need GPU RL, SMPL priors and joints the engine lacks, and they have no primate priors. Their benchmark wins are mostly ground contact that items 2 and 4 deliver kinematically.
- Sim-to-video conditioning. Hosted Wan 3.0 has no channel for it. It would mean self-hosting a track-conditioned model (Wan-Move on Wan-I2V-14B), and the published gains are for objects, not people.

**What these mechanics cannot fix**
- **The model's own physics:** penetration in roughly 8–40% of videos, anatomy anomalies in 11–40% of frames, weightless walks, mushy paws. A valid previz does not bound them.
- **In still-to-I2V takes,** only the first frame's configuration carries. Contacts that form or break during the motion (a clasp, a sit-down, a hand on a rail) are the model's own. A valid poster helps only the starting pose.
- **In reference-video takes,** the model may still break correct contact or repair wrong contact (ClayBench transfer rates in the earlier notes). It may also ignore geometry that clashes with appearance, or add limbs and objects (PhysCtrl, WonderPlay, KineMask).
- **Dynamics and contact quality:** weight shift, momentum, grip pressure, cloth and hair. Keyed mannequins carry none of these, and none of the 2023–2026 sim-to-video work covers human–object contact.
- **Expected review gains are bounded.** Contact was about 3% of previz review issues in rideo's 25 rounds. Perfect contact removes those and protects re-rendered takes, but will not move scores the way framing, speech or finish do.

**Suggested measurement**
- Run the existing agile-loop arms with and without items 1–2 on the same scenes.
- Count contact and clipping issues in the previz review and in re-rendered takes' reviews, since no published study measures this effect for hosted models.

### Gaps
- There is no external measurement of how much a contact-valid previz reduces clipping in Wan 3.0 R2V or I2V output. The estimate rests on PAM, Uni3C and ClayBench (earlier notes), the object-level sim-to-video studies above, and rideo's own counts.
- Per-frame cost of the audit in the editor's engine (GJK pairs per shot, EPA depth accuracy on low-poly hulls) is not measured.
- How a monkey kind would be rigged (biped or quadruped gait, hand contacts) is undetermined; no primate motion priors were found.
