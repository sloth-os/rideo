import { deskBrief } from '../desk/brief';
import { shotLabel } from '../feedback';
import type { Clip, PrevizMark, Shot } from '../schemas/clip';
import type { DeskBrief } from '../schemas/desk';
import { type ProjectDocs, sortedClips } from '../schemas/documents';
import { storyboardClips, storyboardScenes } from '../storyboard';
import { fnv1a32 } from '../util/hash';
import { plural } from '../util/text';

/*
 * The Director's desk stage (docs/design/previz.md): every storyboarded scene staged in 3D on the 3D-Editor and
 * rendered as a clay previz per shot, before the storyboard draws each frame on it.
 */

/** The poses a blocking may give (SceneBlocking v1's, which the 3D-Editor stages for any figure). */
export const PREVIZ_POSES = [
  'stand',
  'walk',
  'run',
  'sit',
  'crouch',
  'kneel',
  'lie',
  'reach',
  'point',
  'wave',
] as const;
export type PrevizPose = (typeof PREVIZ_POSES)[number];

/** Walking and running speeds the 3D-Editor keys a move at (m/s). */
export const PREVIZ_WALK_MPS = 1.3;
export const PREVIZ_RUN_MPS = 3.5;
/** Margin kept between a mark and the set's edge (m). */
const EDGE_M = 0.3;
/** A continuous shot's mark this far (m) from where the shot before left someone is moved back there. */
const CONTINUOUS_JUMP_M = 0.25;

/** The 3D-Editor project of a scene's previz. */
export function previzProjectName(projectId: string, clipId: string): string {
  return `rideo-${projectId}-${clipId}`;
}

/** The previz is staged for this project (a story project with `settings.previz.enabled`). */
export function previzEnabled(docs: Pick<ProjectDocs, 'project'>): boolean {
  return docs.project.kind === 'story' && docs.project.settings.previz?.enabled === true;
}

/**
 * Hash of the plan a scene's previz is staged from: its brief without the lens and move of its shots, which the
 * staging writes back (docs/design/previz.md#outdated). Null for a clip without shots.
 */
export function previzSubject(
  docs: Pick<ProjectDocs, 'project' | 'screenplay' | 'characters' | 'elements' | 'clips'>,
  clipId: string,
): string | null {
  const brief = deskBrief(docs, clipId);
  if (!brief) return null;
  const shots = brief.shots.map(({ lensMm: _lens, move: _move, ...s }) => s);
  return fnv1a32(JSON.stringify({ ...brief, shots })).toString(16);
}

export type PrevizState =
  | 'off'
  | 'unplanned'
  | 'missing'
  | 'staging'
  | 'failed'
  | 'outdated'
  | 'desk_changed'
  | 'ready';

/** Where a scene's previz stands against the documents as they are now. */
export function previzState(docs: ProjectDocs, clip: Clip | undefined): PrevizState {
  if (!previzEnabled(docs)) return 'off';
  if (!clip?.shots.length) return 'unplanned';
  const p = clip.previz;
  if (!p) return 'missing';
  if (p.status === 'staging') return 'staging';
  if (p.status === 'failed') return 'failed';
  if (p.subject !== previzSubject(docs, clip.id)) return 'outdated';
  if (clip.deskState && p.stateHash && clip.deskState.media.hash !== p.stateHash) return 'desk_changed';
  return 'ready';
}

/** States `previz.generate` stages a scene in again. */
export function previzNeedsStaging(state: PrevizState): boolean {
  return state === 'unplanned' || state === 'missing' || state === 'failed' || state === 'outdated';
}

/** The shots of a clip that do not follow a ready previz clip, with why. */
export function shotsOffPreviz(
  docs: Pick<ProjectDocs, 'resources'>,
  clip: Clip,
): { shot: Shot; why: 'none' | 'other' | 'unready' }[] {
  const out: { shot: Shot; why: 'none' | 'other' | 'unready' }[] = [];
  for (const shot of [...clip.shots].sort((a, b) => a.index - b.index)) {
    const ref = shot.motionReference;
    if (!ref) out.push({ shot, why: 'none' });
    else if (ref.mode !== 'previz') out.push({ shot, why: 'other' });
    else {
      const r = Object.hasOwn(docs.resources, ref.resourceId) ? docs.resources[ref.resourceId] : undefined;
      if (r?.kind !== 'video' || r.status !== 'ready') out.push({ shot, why: 'unready' });
    }
  }
  return out;
}

export interface PrevizProgress {
  /** The storyboarded scenes. */
  scenes: number;
  /** Of them, planned (a clip with shots). */
  planned: number;
  /** Of them, with a ready, current previz every shot follows. */
  ready: number;
  states: Record<PrevizState, number>;
  /** What is left, scene by scene ("Scene 2: outdated"). */
  pending: string[];
}

/** The previz of the storyboarded scenes (docs/design/previz.md#the-stage). */
export function previzProgress(docs: ProjectDocs): PrevizProgress {
  const scenes = storyboardScenes(docs);
  const byScene = new Map(sortedClips(docs).map((c) => [c.sceneId, c]));
  const states: Record<PrevizState, number> = {
    off: 0,
    unplanned: 0,
    missing: 0,
    staging: 0,
    failed: 0,
    outdated: 0,
    desk_changed: 0,
    ready: 0,
  };
  const pending: string[] = [];
  let planned = 0;
  let ready = 0;
  scenes.forEach((scene, i) => {
    const clip = byScene.get(scene.id);
    if (clip?.shots.length) planned++;
    const state = previzState(docs, clip);
    states[state]++;
    const off = state === 'ready' && clip ? shotsOffPreviz(docs, clip) : [];
    if (state === 'ready' && !off.length) ready++;
    else if (state !== 'off')
      pending.push(`Scene ${i + 1}: ${off.length ? 'shots off their previz' : state}`);
  });
  return { scenes: scenes.length, planned, ready, states, pending };
}

/** The gate requirement `previz.ready` (docs/design/previz.md#the-stage). */
export function previzRequirement(docs: ProjectDocs): { ok: boolean; message: string; details?: string[] } {
  if (!previzEnabled(docs)) return { ok: true, message: 'The previz is off' };
  const scenes = storyboardScenes(docs);
  if (!scenes.length) return { ok: false, message: 'Write the screenplay first' };
  const byScene = new Map(sortedClips(docs).map((c) => [c.sceneId, c]));
  const toStage: number[] = [];
  const staging: number[] = [];
  const problems: string[] = [];
  scenes.forEach((scene, i) => {
    const n = i + 1;
    const clip = byScene.get(scene.id);
    switch (previzState(docs, clip)) {
      case 'unplanned':
      case 'missing':
        toStage.push(n);
        break;
      case 'staging':
        staging.push(n);
        break;
      case 'failed':
        problems.push(`Scene ${n}'s previz failed: stage it again`);
        break;
      case 'outdated':
        problems.push(`Scene ${n}'s plan changed since its previz: stage it again`);
        break;
      case 'desk_changed':
        problems.push(`Scene ${n}'s staging changed on the desk: render it`);
        break;
      case 'ready':
        for (const { shot, why } of shotsOffPreviz(docs, clip!))
          problems.push(
            why === 'other'
              ? `${shotLabel(clip!.index, shot.index)} follows a ${shot.motionReference!.mode} reference, not its previz`
              : `${shotLabel(clip!.index, shot.index)} has no ready previz clip`,
          );
        break;
      default:
        break;
    }
  });
  if (!toStage.length && !staging.length && !problems.length)
    return { ok: true, message: `Every shot of ${plural(scenes.length, 'scene')} follows its previz` };
  const message = toStage.length
    ? `${plural(toStage.length, 'scene')} to stage`
    : staging.length
      ? `${plural(staging.length, 'scene')} being staged`
      : problems[0]!;
  return { ok: false, message, details: problems.slice(0, 10) };
}

/** Hash of what the previz review sees (docs/design/previz.md#the-review): every storyboarded scene's previz and plan. */
export function previzReviewSubject(docs: Pick<ProjectDocs, 'screenplay' | 'project' | 'clips'>): string {
  return fnv1a32(
    JSON.stringify(
      storyboardClips(docs).map((c) => [
        c.id,
        c.previz?.subject ?? null,
        c.previz?.stateHash ?? null,
        [...c.shots]
          .sort((a, b) => a.index - b.index)
          .map((s) => [
            s.id,
            s.durationSec,
            s.description,
            s.action,
            s.camera.framing,
            s.camera.movement,
            s.characterIds,
            s.motionReference?.mode === 'previz' ? s.motionReference.resourceId : null,
          ]),
      ]),
    ),
  ).toString(16);
}

/**
 * How often a scene is blocked again from the desk's checks of its staging before it renders
 * (docs/design/previz.md#staging-a-scene).
 */
export const PREVIZ_BLOCKING_CHECKS = 2;

/** The desk's warnings a blocking can fix (its errors all can). */
const BLOCKING_WARNINGS = new Set(['plan_mismatch']);

/**
 * The desk's checks of a staging that the blocking can fix, as notes for the text model: every error, and the plans
 * the cameras could not show ("S5: The camera of shot 'Shot 5' crossed the line…"), each once, in shot order.
 */
export function blockingProblems(
  results: readonly {
    shotId: string;
    issues: readonly { code: string; severity: string; message: string }[];
  }[],
  labels: ReadonlyMap<string, string>,
): string[] {
  const out: string[] = [];
  for (const r of results)
    for (const i of r.issues)
      if (i.severity === 'error' || BLOCKING_WARNINGS.has(i.code)) {
        const note = `${labels.get(r.shotId) ?? r.shotId}: ${i.message}`;
        if (!out.includes(note)) out.push(note);
      }
  return out;
}

/** The 3D-Editor's cast palette, in order, named for the reviewer (its figures are clay mannequins of one colour each). */
const FIGURE_COLOURS: [string, [number, number, number]][] = [
  ['orange', [0xff, 0x8a, 0x3d]],
  ['blue', [0x3d, 0x8b, 0xff]],
  ['green', [0x3d, 0xbe, 0x6b]],
  ['purple', [0xa3, 0x5b, 0xff]],
  ['yellow', [0xf2, 0xc2, 0x30]],
  ['pink', [0xff, 0x5f, 0xa2]],
  ['teal', [0x2e, 0xc4, 0xc4]],
  ['red', [0xe5, 0x48, 0x4d]],
  ['white', [0xf0, 0xf0, 0xf0]],
  ['grey', [0x8a, 0x8f, 0x98]],
  ['black', [0x20, 0x20, 0x20]],
  ['brown', [0x8b, 0x5a, 0x2b]],
];

/** The nearest colour name of a figure's `#rrggbb` colour. */
export function figureColourName(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return 'grey';
  const rgb = [m[1], m[2], m[3]].map((h) => Number.parseInt(h!, 16));
  let best = 'grey';
  let dist = Number.POSITIVE_INFINITY;
  for (const [name, c] of FIGURE_COLOURS) {
    const d = c.reduce((sum, v, i) => sum + (v - rgb[i]!) ** 2, 0);
    if (d < dist) {
      dist = d;
      best = name;
    }
  }
  return best;
}

/** A mark as the 3D-Editor stages it with a brief (`desk_stage_brief {blocking}`). */
export interface DeskBlockingMark {
  x: number;
  z: number;
  facingDeg: number;
  pose: PrevizPose;
  toX: number | null;
  toZ: number | null;
}

/** The blocking the 3D-Editor stages with a brief: opening marks and every shot's marks, by rideo's ids. */
export interface DeskBriefBlocking {
  actors: Record<string, Omit<DeskBlockingMark, 'toX' | 'toZ'>>;
  shots: Record<string, Record<string, DeskBlockingMark>>;
}

/** The text model's answer to `previz.block`, as its schema reads it (`PrevizBlockOutputSchema`). */
export interface PrevizBlockAnswer {
  shots: {
    shot: string;
    marks: {
      name: string;
      x: number;
      z: number;
      facingDeg: number;
      pose: string;
      toX?: number | null;
      toZ?: number | null;
    }[];
  }[];
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const shotKey = (label: string) =>
  label
    .trim()
    .toUpperCase()
    .replace(/^C\d+\s*[·.-]\s*/, '');

/**
 * The 3D-Editor's blocking from the text model's answer (docs/design/previz.md#the-blocking): shots by their label
 * ("S3") and the cast by name; marks kept inside the set, walks no longer than the shot allows, a continuous shot
 * starting where the shot before left everyone, a member without a mark left where the shot before left them. Marks for
 * a member the shot does not cast are dropped. Returns the blocking, the marks as the clip keeps them and what changed.
 */
export function blockingFromAnswer(
  answer: PrevizBlockAnswer,
  brief: DeskBrief,
  set: { width: number; depth: number },
): { blocking: DeskBriefBlocking; marks: { shotId: string; marks: PrevizMark[] }[]; warnings: string[] } {
  const warnings: string[] = [];
  const castByName = new Map<string, string>();
  for (const c of brief.cast) {
    castByName.set(c.name.trim().toLowerCase(), c.id);
    castByName.set(c.id.toLowerCase(), c.id);
  }
  const shotsByKey = new Map<string, DeskBrief['shots'][number]>();
  brief.shots.forEach((s, i) => {
    shotsByKey.set(`S${i + 1}`, s);
    shotsByKey.set(String(i + 1), s);
    shotsByKey.set(s.id.toUpperCase(), s);
  });
  const halfW = Math.max(0.5, set.width / 2 - EDGE_M);
  const halfD = Math.max(0.5, set.depth / 2 - EDGE_M);
  const clamp = (v: number, h: number) => Math.min(h, Math.max(-h, v));
  const given = new Map<string, Map<string, PrevizBlockAnswer['shots'][number]['marks'][number]>>();
  for (const s of answer.shots) {
    const shot = shotsByKey.get(shotKey(s.shot));
    if (!shot) {
      warnings.push(`the blocking names a shot the scene does not have (${s.shot.slice(0, 20)})`);
      continue;
    }
    const marks = given.get(shot.id) ?? new Map();
    for (const m of s.marks) {
      const castId = castByName.get(m.name.trim().toLowerCase());
      if (!castId) {
        warnings.push(`the blocking names someone not in the cast (${m.name.slice(0, 40)})`);
        continue;
      }
      marks.set(castId, m);
    }
    given.set(shot.id, marks);
  }
  const blocking: DeskBriefBlocking = { actors: {}, shots: {} };
  const kept: { shotId: string; marks: PrevizMark[] }[] = [];
  const nameOf = new Map(brief.cast.map((c) => [c.id, c.name]));
  /** Where each member stands at the end of the shots so far. */
  const last = new Map<string, DeskBlockingMark>();
  brief.shots.forEach((shot, i) => {
    const label = `S${i + 1}`;
    const inShot = [...new Set([...shot.castIds, ...shot.layout.map((l) => l.castId)])];
    const marks: Record<string, DeskBlockingMark> = {};
    const out: PrevizMark[] = [];
    for (const [castId] of given.get(shot.id) ?? new Map())
      if (!inShot.includes(castId))
        warnings.push(`${label}: ${nameOf.get(castId)} is not in the shot: their mark is left out`);
    for (const castId of inShot) {
      const who = nameOf.get(castId) ?? castId;
      const m = given.get(shot.id)?.get(castId);
      const before = last.get(castId);
      let mark: DeskBlockingMark;
      if (!m) {
        if (!before) {
          warnings.push(`${label}: no mark for ${who}: the desk places them from the planned layout`);
          continue;
        }
        warnings.push(`${label}: no mark for ${who}: kept where the shot before left them`);
        mark = {
          x: before.toX ?? before.x,
          z: before.toZ ?? before.z,
          facingDeg: before.facingDeg,
          pose: 'stand',
          toX: null,
          toZ: null,
        };
      } else {
        const pose = (PREVIZ_POSES as readonly string[]).includes(m.pose.trim().toLowerCase())
          ? (m.pose.trim().toLowerCase() as PrevizPose)
          : 'stand';
        if (pose === 'stand' && m.pose.trim().toLowerCase() !== 'stand')
          warnings.push(`${label}: ${who}'s pose '${m.pose.slice(0, 20)}' is not one the desk stages: stand`);
        const x = clamp(m.x, halfW);
        const z = clamp(m.z, halfD);
        if (x !== m.x || z !== m.z)
          warnings.push(`${label}: ${who}'s mark was outside the set: moved inside`);
        mark = { x: round2(x), z: round2(z), facingDeg: round2(m.facingDeg), pose, toX: null, toZ: null };
        if (typeof m.toX === 'number' && typeof m.toZ === 'number') {
          let tx = clamp(m.toX, halfW);
          let tz = clamp(m.toZ, halfD);
          const speed = pose === 'run' ? PREVIZ_RUN_MPS : PREVIZ_WALK_MPS;
          const reach = speed * shot.durationSec;
          const d = Math.hypot(tx - mark.x, tz - mark.z);
          if (d > reach) {
            tx = mark.x + ((tx - mark.x) * reach) / d;
            tz = mark.z + ((tz - mark.z) * reach) / d;
            warnings.push(`${label}: ${who}'s walk was longer than the shot allows: shortened`);
          }
          if (Math.hypot(tx - mark.x, tz - mark.z) >= 0.05) {
            mark.toX = round2(tx);
            mark.toZ = round2(tz);
          }
        }
      }
      if (shot.continuity === 'continuous' && before) {
        const ex = before.toX ?? before.x;
        const ez = before.toZ ?? before.z;
        if (Math.hypot(mark.x - ex, mark.z - ez) > CONTINUOUS_JUMP_M) {
          warnings.push(`${label}: a continuous shot: ${who} starts where the shot before left them`);
          const dx = (mark.toX ?? mark.x) - mark.x;
          const dz = (mark.toZ ?? mark.z) - mark.z;
          mark = { ...mark, x: round2(ex), z: round2(ez) };
          if (mark.toX !== null && mark.toZ !== null)
            mark = { ...mark, toX: round2(ex + dx), toZ: round2(ez + dz) };
        }
      }
      marks[castId] = mark;
      out.push({ castId, ...mark });
      last.set(castId, mark);
      if (!blocking.actors[castId])
        blocking.actors[castId] = { x: mark.x, z: mark.z, facingDeg: mark.facingDeg, pose: mark.pose };
    }
    if (Object.keys(marks).length) {
      blocking.shots[shot.id] = marks;
      kept.push({ shotId: shot.id, marks: out });
    }
  });
  return { blocking, marks: kept, warnings: [...new Set(warnings)] };
}
