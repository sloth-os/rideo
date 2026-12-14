# Game engines for the 3D-Editor desk: benchmarks (as of 2026-12-14)

Research note for [Game engines for the 3D-Editor desk](../../reports/Game%20engines%20for%20the%203D-Editor%20desk.md), written on 2026-12-14 against rideo `feb6949` and the 3D-Editor `6805509`. Facts are marked verified, likely or uncertain; each note says how it cites paths. The fact-check and the devil's advocate that tested the conclusions are in [challenges.md](challenges.md).
Two small benchmarks stand behind the report's numbers for collision libraries. Both ran on 2026-12-14 on a 4-core 2.3 GHz x86-64 VM, with three 0.187.0, three-mesh-bvh 0.10.1 (MIT), @dimforge/rapier3d-compat 0.21.0 (Apache-2.0) and jolt-physics 1.1.2 (MIT) installed from npm into a scratch folder. Nothing was added to either repository. The geometry is synthetic, not the desk's scenes.

## Limb checks against a set

Per-frame limb checks for a whole scene, as improvement 70 asks: one capsule per limb (720 frames × 4 actors × 14 limbs = 40,320 capsules), tested against a static set of 41 pieces (a terrain grid, 30 rocks and 10 logs; 14,552 triangles). Four to five runs gave Rapier 74–80 ms, Jolt 42–53 ms and three-mesh-bvh 44–49 ms for the 40,320 tests, with wasm start-up of 62–80 ms. The fact-check's re-run gave Rapier 76 ms (539 hits), Jolt 51 ms (539) and three-mesh-bvh 42 ms (417). Rapier and Jolt treat the rocks as solid convex hulls; three-mesh-bvh tests triangles only and misses a limb that lies wholly inside a rock, hence its lower count. One run:

```text
scene: 41 pieces, 14552 triangles; 40320 capsule tests (720 frames x 4 actors x 14 limbs)
rapier 0.21 (compat): init 79 ms, build 68 ms, 40320 capsule overlaps 80 ms (2.0 us each, 539 hit), 40264 swept casts 63 ms (478 hit)
three-mesh-bvh 0.10.1: import 7 ms, BVH build 16 ms, 40320 capsule-vs-triangle tests 46 ms (1.1 us each, 417 touch a surface)
jolt-physics 1.1.2 (wasm-compat): init 73 ms, build 69 ms, 40320 capsule overlaps 49 ms (1.2 us each, 539 hit)
```

Run it with the four packages installed: `node --preserve-symlinks limbs.mjs <node_modules folder>`.

```js
// Micro-benchmark: per-frame limb-capsule checks against a static set, in Node.
// Usage: node --preserve-symlinks limbs.mjs <runtime node_modules dir>
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
const NM = process.argv[2];
const imp = (p) => import(pathToFileURL(`${NM}/${p}`).href);

// ---------- deterministic scene ----------
let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const THREE = await imp('three/build/three.module.js');
const pieces = []; // {geom (world-space BufferGeometry), kind}
// terrain 64x64 grid over 40x40 m (z up)
{
  const g = new THREE.PlaneGeometry(40, 40, 64, 64);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, 0.15 * Math.sin(p.getX(i) * 0.3) * Math.cos(p.getY(i) * 0.25));
  pieces.push({ geom: g.toNonIndexed(), kind: 'terrain' });
}
for (let i = 0; i < 30; i++) { // rocks
  const g = new THREE.IcosahedronGeometry(1, 2);
  g.scale(0.5 + rnd(), 0.5 + rnd(), 0.4 + 0.8 * rnd());
  g.translate((rnd() - 0.5) * 30, (rnd() - 0.5) * 30, 0.3);
  pieces.push({ geom: g, kind: 'rock' });
}
for (let i = 0; i < 10; i++) { // logs / trunks
  const g = new THREE.CylinderGeometry(0.3, 0.3, 6, 24);
  if (i % 2) g.rotateX(Math.PI / 2); else g.rotateZ(Math.PI / 2 * rnd());
  g.translate((rnd() - 0.5) * 30, (rnd() - 0.5) * 30, i % 2 ? 3 : 0.3);
  pieces.push({ geom: g, kind: 'log' });
}
const triCount = pieces.reduce((n, p) => n + (p.geom.index ? p.geom.index.count : p.geom.attributes.position.count) / 3, 0);

// actors: 4 actors x 14 limb capsules, 720 frames; capsule = segment a-b + radius
const FR = 720, ACT = 4, LIMBS = 14;
const caps = new Float32Array(FR * ACT * LIMBS * 7); // ax ay az bx by bz r
for (let a = 0; a < ACT; a++) {
  const x0 = (rnd() - 0.5) * 30, y0 = (rnd() - 0.5) * 30, dir = rnd() * Math.PI * 2;
  for (let f = 0; f < FR; f++) {
    const t = f / 24, px = x0 + Math.cos(dir) * t * 1.2, py = y0 + Math.sin(dir) * t * 1.2, ph = Math.sin(t * 6);
    for (let l = 0; l < LIMBS; l++) {
      const side = l % 2 ? 1 : -1, h = 0.2 + 0.11 * l, sw = 0.35 * ph * side;
      const o = ((f * ACT + a) * LIMBS + l) * 7;
      caps[o] = px + side * 0.18; caps[o + 1] = py; caps[o + 2] = h;
      caps[o + 3] = px + side * 0.18 + sw * Math.cos(dir); caps[o + 4] = py + sw * Math.sin(dir); caps[o + 5] = h + 0.35;
      caps[o + 6] = 0.06;
    }
  }
}
const N = FR * ACT * LIMBS;
console.log(`scene: ${pieces.length} pieces, ${triCount} triangles; ${N} capsule tests (${FR} frames x ${ACT} actors x ${LIMBS} limbs)`);

// ---------- Rapier ----------
{
  let t0 = performance.now();
  const RAPIER = (await imp('rapier/dist/rapier.mjs')).default;
  await RAPIER.init();
  const tInit = performance.now() - t0;
  t0 = performance.now();
  const world = new RAPIER.World({ x: 0, y: 0, z: -9.81 });
  for (const p of pieces) {
    const pos = p.geom.attributes.position.array;
    let desc;
    if (p.kind === 'terrain') {
      const idx = new Uint32Array(pos.length / 3).map((_, i) => i);
      desc = RAPIER.ColliderDesc.trimesh(new Float32Array(pos), idx);
    } else desc = RAPIER.ColliderDesc.convexHull(new Float32Array(pos));
    world.createCollider(desc);
  }
  world.step(); // update the query structures
  const tBuild = performance.now() - t0;
  const rot = { w: 1, x: 0, y: 0, z: 0 }, q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3();
  const shapeCache = new Map();
  let hits = 0; t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const o = i * 7;
    d.set(caps[o + 3] - caps[o], caps[o + 4] - caps[o + 1], caps[o + 5] - caps[o + 2]);
    const len = d.length(); q.setFromUnitVectors(up, d.normalize());
    const key = Math.round(len * 1000) + ':' + caps[o + 6];
    let shape = shapeCache.get(key);
    if (!shape) { shape = new RAPIER.Capsule(len / 2, caps[o + 6]); shapeCache.set(key, shape); }
    const c = { x: (caps[o] + caps[o + 3]) / 2, y: (caps[o + 1] + caps[o + 4]) / 2, z: (caps[o + 2] + caps[o + 5]) / 2 };
    rot.x = q.x; rot.y = q.y; rot.z = q.z; rot.w = q.w;
    if (world.intersectionWithShape(c, rot, shape)) hits++;
  }
  const tQuery = performance.now() - t0;
  // swept: move each capsule from its previous-frame centre to this frame's
  let sweptHits = 0; t0 = performance.now();
  const capsule = new RAPIER.Capsule(0.18, 0.06);
  for (let f = 1; f < FR; f++) for (let k = 0; k < ACT * LIMBS; k++) {
    const o = ((f - 1) * ACT * LIMBS + k) * 7, n = (f * ACT * LIMBS + k) * 7;
    const c0 = { x: (caps[o] + caps[o + 3]) / 2, y: (caps[o + 1] + caps[o + 4]) / 2, z: (caps[o + 2] + caps[o + 5]) / 2 };
    const vel = { x: (caps[n] + caps[n + 3]) / 2 - c0.x, y: (caps[n + 1] + caps[n + 4]) / 2 - c0.y, z: (caps[n + 2] + caps[n + 5]) / 2 - c0.z };
    if (world.castShape(c0, { w: 1, x: 0, y: 0, z: 0 }, vel, capsule, 0, 1, true)) sweptHits++;
  }
  const tSwept = performance.now() - t0;
  console.log(`rapier 0.21 (compat): init ${tInit.toFixed(0)} ms, build ${tBuild.toFixed(0)} ms, ${N} capsule overlaps ${tQuery.toFixed(0)} ms (${(tQuery * 1000 / N).toFixed(1)} us each, ${hits} hit), ${(FR - 1) * ACT * LIMBS} swept casts ${tSwept.toFixed(0)} ms (${sweptHits} hit)`);
}

// ---------- three-mesh-bvh ----------
{
  let t0 = performance.now();
  const { MeshBVH } = await imp('three-mesh-bvh/build/index.module.js');
  const { mergeGeometries } = await imp('three/examples/jsm/utils/BufferGeometryUtils.js');
  const tInit = performance.now() - t0;
  t0 = performance.now();
  const merged = mergeGeometries(pieces.map((p) => { const g = p.geom.index ? p.geom.toNonIndexed() : p.geom; const h = new THREE.BufferGeometry(); h.setAttribute('position', g.attributes.position); return h; }));
  const bvh = new MeshBVH(merged);
  const tBuild = performance.now() - t0;
  const seg = new THREE.Line3(), box = new THREE.Box3(), tp = new THREE.Vector3(), cp = new THREE.Vector3();
  let hits = 0; t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const o = i * 7, r = caps[o + 6];
    seg.start.set(caps[o], caps[o + 1], caps[o + 2]); seg.end.set(caps[o + 3], caps[o + 4], caps[o + 5]);
    box.makeEmpty(); box.expandByPoint(seg.start); box.expandByPoint(seg.end); box.expandByScalar(r);
    const hit = bvh.shapecast({
      intersectsBounds: (b) => b.intersectsBox(box),
      intersectsTriangle: (tri) => tri.closestPointToSegment(seg, tp, cp) < r,
    });
    if (hit) hits++;
  }
  const tQuery = performance.now() - t0;
  console.log(`three-mesh-bvh 0.10.1: import ${tInit.toFixed(0)} ms, BVH build ${tBuild.toFixed(0)} ms, ${N} capsule-vs-triangle tests ${tQuery.toFixed(0)} ms (${(tQuery * 1000 / N).toFixed(1)} us each, ${hits} touch a surface)`);
}

// ---------- Jolt (JoltPhysics.js) ----------
{
  let t0 = performance.now();
  const initJolt = (await imp('jolt/dist/jolt-physics.wasm-compat.js')).default;
  const Jolt = await initJolt();
  const tInit = performance.now() - t0;
  t0 = performance.now();
  const settings = new Jolt.JoltSettings();
  const objFilter = new Jolt.ObjectLayerPairFilterTable(2);
  objFilter.EnableCollision(0, 1); objFilter.EnableCollision(1, 1);
  const bpi = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  bpi.MapObjectToBroadPhaseLayer(0, new Jolt.BroadPhaseLayer(0));
  bpi.MapObjectToBroadPhaseLayer(1, new Jolt.BroadPhaseLayer(1));
  settings.mObjectLayerPairFilter = objFilter;
  settings.mBroadPhaseLayerInterface = bpi;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, 2);
  const ji = new Jolt.JoltInterface(settings);
  const ps = ji.GetPhysicsSystem(), bi = ps.GetBodyInterface();
  for (const p of pieces) {
    const g = p.geom.index ? p.geom.toNonIndexed() : p.geom, a = g.attributes.position.array;
    let ss;
    if (p.kind === 'terrain') {
      const tl = new Jolt.TriangleList();
      for (let i = 0; i < a.length; i += 9) tl.push_back(new Jolt.Triangle(new Jolt.Vec3(a[i], a[i + 1], a[i + 2]), new Jolt.Vec3(a[i + 3], a[i + 4], a[i + 5]), new Jolt.Vec3(a[i + 6], a[i + 7], a[i + 8])));
      ss = new Jolt.MeshShapeSettings(tl);
    } else {
      ss = new Jolt.ConvexHullShapeSettings();
      for (let i = 0; i < a.length; i += 3) ss.mPoints.push_back(new Jolt.Vec3(a[i], a[i + 1], a[i + 2]));
    }
    const res = ss.Create();
    if (res.HasError()) throw new Error('shape error');
    const bcs = new Jolt.BodyCreationSettings(res.Get(), new Jolt.RVec3(0, 0, 0), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Static, 0);
    bi.CreateAndAddBody(bcs, Jolt.EActivation_DontActivate);
  }
  ps.OptimizeBroadPhase();
  const tBuild = performance.now() - t0;
  const npq = ps.GetNarrowPhaseQuery(), css = new Jolt.CollideShapeSettings();
  const bpFilter = new Jolt.DefaultBroadPhaseLayerFilter(ji.GetObjectVsBroadPhaseLayerFilter(), 1);
  const olFilter = new Jolt.DefaultObjectLayerFilter(ji.GetObjectLayerPairFilter(), 1);
  const bodyFilter = new Jolt.BodyFilter(), shapeFilter = new Jolt.ShapeFilter();
  const collector = new Jolt.CollideShapeAnyHitCollisionCollector();
  const scale = new Jolt.Vec3(1, 1, 1), base = new Jolt.RVec3(0, 0, 0), qj = new Jolt.Quat(0, 0, 0, 1), pj = new Jolt.RVec3(0, 0, 0);
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3();
  const shapeCache = new Map();
  let hits = 0; t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const o = i * 7;
    d.set(caps[o + 3] - caps[o], caps[o + 4] - caps[o + 1], caps[o + 5] - caps[o + 2]);
    const len = d.length(); q.setFromUnitVectors(up, d.normalize());
    const key = Math.round(len * 1000) + ':' + caps[o + 6];
    let shape = shapeCache.get(key);
    if (!shape) { shape = new Jolt.CapsuleShape(len / 2, caps[o + 6]); shape.AddRef(); shapeCache.set(key, shape); }
    qj.Set(q.x, q.y, q.z, q.w);
    pj.SetX((caps[o] + caps[o + 3]) / 2); pj.SetY((caps[o + 1] + caps[o + 4]) / 2); pj.SetZ((caps[o + 2] + caps[o + 5]) / 2);
    const m = Jolt.RMat44.prototype.sRotationTranslation(qj, pj);
    collector.Reset();
    npq.CollideShape(shape, scale, m, css, base, collector, bpFilter, olFilter, bodyFilter, shapeFilter);
    if (collector.HadHit()) hits++;
  }
  const tQuery = performance.now() - t0;
  console.log(`jolt-physics 1.1.2 (wasm-compat): init ${tInit.toFixed(0)} ms, build ${tBuild.toFixed(0)} ms, ${N} capsule overlaps ${tQuery.toFixed(0)} ms (${(tQuery * 1000 / N).toFixed(1)} us each, ${hits} hit)`);
}
```

## Determinism and a character controller, Node against Chrome

The engineering judge's spike ran the same Rapier and Jolt scenarios in Node and in headless Chrome (in a page and in a module worker). Rapier's KinematicCharacterController walks 4 capsules 1.8 m tall through 5 waypoints each for 720 frames at 24 fps, among 30 convex-hull rocks; then 40 balls and boxes drop onto the rocks for 240 steps, in Rapier and in Jolt. The inputs come from an LCG with only + − × ÷ and sqrt, so they are bit-identical everywhere, and each final state is hashed (FNV-1a over the Float64 bytes). The judge served the page with `Cross-Origin-Embedder-Policy: require-corp` and `Cross-Origin-Resource-Policy: cross-origin` (the driver's `coep` mode), the headers the desk page is served with; every browser run recorded `crossOriginIsolated` false and no SharedArrayBuffer.

| Where | Runtime | Rapier init (ms) | Controller 4×720 (ms) | Controller hash | Rapier 240 steps (ms) | Rapier hash | Snapshot hash | Jolt init (ms) | Jolt 240 steps (ms) | Jolt hash |
|---|---|---|---|---|---|---|---|---|---|---|
| Node | node v22.23.5 | 52.7 | 119.8 | `42c17c8c` | 20.2 | `e494c75b` | `a303f73f` | 879.4 | 21.4 | `5c17f0d5` |
| Node | node v22.23.5 | 45.1 | 132.5 | `42c17c8c` | 28.3 | `e494c75b` | `a303f73f` | 695.4 | 21 | `5c17f0d5` |
| Node | node v22.23.5 | 40.9 | 114.3 | `42c17c8c` | 19.8 | `e494c75b` | `a303f73f` | 853.9 | 23.8 | `5c17f0d5` |
| Chrome page | HeadlessChrome/158.0.0.0 | 35.6 | 144 | `42c17c8c` | 28.9 | `e494c75b` | `a303f73f` | 57.8 | 21.6 | `5c17f0d5` |
| Chrome page | HeadlessChrome/158.0.0.0 | 18.3 | 70 | `42c17c8c` | 12.8 | `e494c75b` | `a303f73f` | 15.9 | 11.5 | `5c17f0d5` |
| Chrome page | HeadlessChrome/158.0.0.0 | 30.5 | 125.2 | `42c17c8c` | 31.8 | `e494c75b` | `a303f73f` | 54.5 | 36.1 | `5c17f0d5` |
| Chrome worker | HeadlessChrome/158.0.0.0 | 26.8 | 150.8 | `42c17c8c` | 23.3 | `e494c75b` | `a303f73f` | 69.2 | 30.6 | `5c17f0d5` |

Every hash is the same in Node and in Chrome. Jolt's start-up is the outlier: 0.7–0.9 s in Node against 16–69 ms in Chrome, a one-off cost per process. The runs cover V8 on x86-64 only; Safari (JavaScriptCore), Firefox and arm64 were not tested, and whether the npm Jolt build sets its cross-platform determinism flag is unknown.

The scenarios (`scenario.mjs`):

```js
// Determinism + speed spike: the same Rapier and Jolt scenarios in Node and in headless Chromium.
// Inputs use only an LCG and + - * / sqrt (no Math.sin/cos), so they are bit-identical everywhere.
// load(name) must return the module namespace for 'rapier' or 'jolt'.

function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// FNV-1a 32-bit over the bytes of a Float64Array (or Uint8Array)
function fnv(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
const hashF64 = (arr) => fnv(new Uint8Array(new Float64Array(arr).buffer));

function rockPoints(rnd) {
  const pts = [];
  const sx = 0.5 + rnd(), sy = 0.4 + rnd(), sz = 0.5 + rnd();
  for (let i = 0; i < 20; i++) pts.push((rnd() - 0.5) * sx, (rnd() - 0.5) * sy, (rnd() - 0.5) * sz);
  return pts;
}

function sceneSpec() {
  const rnd = lcg(12345);
  const rocks = [];
  for (let i = 0; i < 30; i++) rocks.push({ pts: rockPoints(rnd), x: (rnd() - 0.5) * 24, y: 0.2, z: (rnd() - 0.5) * 24 });
  const drops = [];
  for (let i = 0; i < 40; i++) drops.push({ ball: i % 2 === 0, x: (rnd() - 0.5) * 20, y: 2 + rnd() * 4, z: (rnd() - 0.5) * 20, s: 0.15 + rnd() * 0.25 });
  const walkers = [];
  for (let a = 0; a < 4; a++) {
    const wps = [];
    for (let k = 0; k < 5; k++) wps.push([(rnd() - 0.5) * 22, (rnd() - 0.5) * 22]);
    walkers.push(wps);
  }
  return { rocks, drops, walkers };
}

export async function runAll(load, now) {
  const spec = sceneSpec();
  const out = {};

  // ---------------- Rapier ----------------
  {
    const RAPIER = (await load('rapier')).default;
    let t0 = now();
    await RAPIER.init();
    out.rapierInitMs = +(now() - t0).toFixed(1);
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.createCollider(RAPIER.ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
    for (const r of spec.rocks) world.createCollider(RAPIER.ColliderDesc.convexHull(new Float32Array(r.pts)).setTranslation(r.x, r.y, r.z));
    // 4 walkers with a kinematic character controller (capsule 1.8 m tall), 720 frames at 24 fps
    const cc = world.createCharacterController(0.01);
    cc.setUp({ x: 0, y: 1, z: 0 });
    cc.enableAutostep(0.35, 0.2, false);
    cc.enableSnapToGround(0.3);
    cc.setMaxSlopeClimbAngle(0.7853981633974483);
    cc.setSlideEnabled(true);
    const ws = spec.walkers.map((wps) => {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(wps[0][0], 1.0, wps[0][1]));
      const col = world.createCollider(RAPIER.ColliderDesc.capsule(0.6, 0.3), body);
      return { wps, body, col, next: 1 };
    });
    world.step();
    const track = [];
    t0 = now();
    for (let f = 0; f < 720; f++) {
      for (const w of ws) {
        const p = w.body.translation();
        const tgt = w.wps[w.next % w.wps.length];
        let dx = tgt[0] - p.x, dz = tgt[1] - p.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d < 0.3) w.next++;
        const step = 1.3 / 24;
        if (d > 1e-9) { dx = (dx / d) * step; dz = (dz / d) * step; }
        cc.computeColliderMovement(w.col, { x: dx, y: -0.05, z: dz });
        const m = cc.computedMovement();
        w.body.setNextKinematicTranslation({ x: p.x + m.x, y: p.y + m.y, z: p.z + m.z });
        track.push(p.x + m.x, p.y + m.y, p.z + m.z);
      }
      world.step();
    }
    out.rapierKcc4x720Ms = +(now() - t0).toFixed(1);
    out.rapierKccHash = hashF64(track);
    out.rapierKccEnd = track.slice(-3).map((v) => +v.toFixed(4));
    // 40 dynamic bodies dropped onto the rocks, 240 steps
    const dyn = spec.drops.map((d) => {
      const b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(d.x, d.y, d.z));
      world.createCollider(d.ball ? RAPIER.ColliderDesc.ball(d.s) : RAPIER.ColliderDesc.cuboid(d.s, d.s * 0.7, d.s * 1.3), b);
      return b;
    });
    t0 = now();
    for (let i = 0; i < 240; i++) world.step();
    out.rapierDyn240Ms = +(now() - t0).toFixed(1);
    const st = [];
    for (const b of dyn) {
      const t = b.translation(), q = b.rotation();
      st.push(t.x, t.y, t.z, q.x, q.y, q.z, q.w);
    }
    out.rapierDynHash = hashF64(st);
    out.rapierSnapshotHash = fnv(world.takeSnapshot());
  }

  // ---------------- Jolt ----------------
  {
    const initJolt = (await load('jolt')).default;
    let t0 = now();
    const Jolt = await initJolt();
    out.joltInitMs = +(now() - t0).toFixed(1);
    const settings = new Jolt.JoltSettings();
    const objFilter = new Jolt.ObjectLayerPairFilterTable(2);
    objFilter.EnableCollision(0, 1);
    objFilter.EnableCollision(1, 1);
    const bpi = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
    bpi.MapObjectToBroadPhaseLayer(0, new Jolt.BroadPhaseLayer(0));
    bpi.MapObjectToBroadPhaseLayer(1, new Jolt.BroadPhaseLayer(1));
    settings.mObjectLayerPairFilter = objFilter;
    settings.mBroadPhaseLayerInterface = bpi;
    settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, 2);
    const ji = new Jolt.JoltInterface(settings);
    const ps = ji.GetPhysicsSystem(), bi = ps.GetBodyInterface();
    const addStatic = (shapeSettings, x, y, z) => {
      const res = shapeSettings.Create();
      if (res.HasError()) throw new Error('jolt shape error');
      const bcs = new Jolt.BodyCreationSettings(res.Get(), new Jolt.RVec3(x, y, z), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Static, 0);
      bi.CreateAndAddBody(bcs, Jolt.EActivation_DontActivate);
    };
    addStatic(new Jolt.BoxShapeSettings(new Jolt.Vec3(20, 0.1, 20), 0.05), 0, -0.1, 0);
    for (const r of spec.rocks) {
      const ss = new Jolt.ConvexHullShapeSettings();
      for (let i = 0; i < r.pts.length; i += 3) ss.mPoints.push_back(new Jolt.Vec3(r.pts[i], r.pts[i + 1], r.pts[i + 2]));
      addStatic(ss, r.x, r.y, r.z);
    }
    const ids = spec.drops.map((d) => {
      const shape = d.ball ? new Jolt.SphereShape(d.s) : new Jolt.BoxShape(new Jolt.Vec3(d.s, d.s * 0.7, d.s * 1.3), 0.02);
      const bcs = new Jolt.BodyCreationSettings(shape, new Jolt.RVec3(d.x, d.y, d.z), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Dynamic, 1);
      return bi.CreateAndAddBody(bcs, Jolt.EActivation_Activate);
    });
    ps.OptimizeBroadPhase();
    t0 = now();
    for (let i = 0; i < 240; i++) ji.Step(1 / 60, 1);
    out.joltDyn240Ms = +(now() - t0).toFixed(1);
    const st = [];
    for (const id of ids) {
      const p = bi.GetPosition(id), q = bi.GetRotation(id);
      st.push(p.GetX(), p.GetY(), p.GetZ(), q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    }
    out.joltDynHash = hashF64(st);
    out.joltDynFirst = st.slice(0, 3).map((v) => +v.toFixed(4));
  }
  return out;
}
```

In Node (`node node-run.mjs <node_modules folder>`):

```js
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { runAll } from './scenario.mjs';
const NM = process.argv[2];
const paths = { rapier: 'rapier/dist/rapier.mjs', jolt: 'jolt/dist/jolt-physics.wasm-compat.js' };
const load = (n) => import(pathToFileURL(`${NM}/${paths[n]}`).href);
const r = await runAll(load, () => performance.now());
console.log(JSON.stringify({ runtime: `node ${process.version}`, ...r }));
```

In Chrome, a page and a worker load the same scenarios (`browser-entry.mjs`, `worker.mjs`, and a `page.html` that is an empty document). `drive-chrome.mjs <node_modules folder> coep <runs>` serves them with the headers above, starts headless Chrome and reads the results over the DevTools protocol; `IN_WORKER=1` runs the worker:

```js
// browser-entry.mjs
import { runAll } from './scenario.mjs';
const paths = { rapier: '/nm/rapier/dist/rapier.mjs', jolt: '/nm/jolt/dist/jolt-physics.wasm-compat.js' };
export async function main() {
  const r = await runAll((n) => import(paths[n]), () => performance.now());
  return { runtime: navigator.userAgent.match(/(Headless)?Chrome\/[\d.]+/)?.[0], crossOriginIsolated: self.crossOriginIsolated, sab: typeof SharedArrayBuffer, ...r };
}

// worker.mjs
import { main } from './browser-entry.mjs';
main().then((r) => postMessage({ inWorker: true, ...r }), (e) => postMessage({ error: String(e) }));
```

```js
// drive-chrome.mjs
// Serves the spike folder and the runtime node_modules (read-only) on 127.0.0.1, drives headless Chrome over CDP.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const ROOT = path.dirname(new URL(import.meta.url).pathname);
const NM = process.argv[2];
const COEP = process.argv[3] === 'coep';
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = u.startsWith('/nm/') ? path.join(NM, u.slice(4)) : path.join(ROOT, u);
  if (!file.startsWith(NM) && !file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end(); return; }
    const h = { 'content-type': types[path.extname(file)] || 'application/octet-stream' };
    if (COEP) { h['cross-origin-embedder-policy'] = 'require-corp'; h['cross-origin-resource-policy'] = 'cross-origin'; }
    res.writeHead(200, h).end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const prof = path.join(ROOT, 'chrome-profile');
const chrome = spawn('/usr/bin/google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', `--user-data-dir=${prof}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) resolve(m[1]); });
  setTimeout(() => reject(new Error('chrome did not start: ' + buf)), 20000);
});
const browserWs = new WebSocket(wsUrl);
await new Promise((r) => browserWs.addEventListener('open', r));
let id = 0; const pending = new Map();
browserWs.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}, sessionId) => new Promise((r) => { const i = ++id; pending.set(i, r); browserWs.send(JSON.stringify({ id: i, method, params, sessionId })); });
const { result: { targetId } } = await send('Target.createTarget', { url: `http://127.0.0.1:${port}/page.html` });
const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
await new Promise((r) => setTimeout(r, 1500));
const runs = Number(process.argv[4] || 1);
for (let k = 0; k < runs; k++) {
  const ev = await send("Runtime.evaluate", { expression: process.env.IN_WORKER ? `new Promise((res) => { const w = new Worker("/worker.mjs", { type: "module" }); w.onmessage = (e) => res(JSON.stringify(e.data)); w.onerror = (e) => res("worker error " + e.message); })` : `import("/browser-entry.mjs").then(m => m.main()).then(r => JSON.stringify(r))`, awaitPromise: true, returnByValue: true }, sessionId);
  console.log(ev.result?.result?.value ?? JSON.stringify(ev.result ?? ev.error));
  if (k + 1 < runs) { await send('Page.reload', {}, sessionId); await new Promise((r) => setTimeout(r, 1500)); }
}
browserWs.close(); chrome.kill('SIGKILL'); server.close();
```
