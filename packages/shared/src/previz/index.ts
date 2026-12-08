import { deskBrief } from '../desk/brief';
import { shotLabel } from '../feedback';
import type { Clip, PrevizMark, Shot } from '../schemas/clip';
import { type DeskBrief, type DeskIssueFix, DeskIssueFixSchema } from '../schemas/desk';
import { type ProjectDocs, sortedClips } from '../schemas/documents';
import { storyboardClips, storyboardScenes } from '../storyboard';
import { fnv1a32 } from '../util/hash';
import { plural } from '../util/text';

export { figureColourName } from './colours';

/*
 * The Director's desk stage (docs/design/previz.md): every storyboarded scene staged in 3D on the 3D-Editor and
 * rendered as a clay previz per shot, before the storyboard draws each frame on it.
 */

/** The poses a blocking may give (SceneBlocking v1's, which the 3D-Editor stages for any figure). */
/** The poses a blocking may give: the desk's poses for people (SceneBlocking's ten first). */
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
  'idle',
  'talk',
  'arms_crossed',
  'hands_on_hips',
  'carry',
  'throw',
  'kick',
  'jump',
  'look_up',
  'sit_ground',
  'hug',
  'offer_hand',
  'stumble',
] as const;
export type PrevizPose = (typeof PREVIZ_POSES)[number];

/**
 * The 3D-Editor's built-in models a set piece may be (its model store's ids): the outdoor, nature, street and furniture
 * ones a previz set needs. A piece without one is a box of its size.
 */
export const PREVIZ_MODELS = [
  'pine_tree',
  'tall_pine',
  'oak_tree',
  'palm_tree',
  'bush',
  'rock',
  'boulder',
  'grass_tuft',
  'log',
  'tree_root',
  'tree_stump',
  'reeds',
  'hill',
  'footbridge',
  'pier',
  'signpost',
  'park_bench',
  'picnic_table',
  'tent',
  'campfire',
  'stone_wall',
  'rail_fence',
  'picket_fence',
  'gate',
  'stairs',
  'log_cabin',
  'cottage',
  'backpack',
  'cardboard_box',
  'wooden_crate',
] as const;
export type PrevizModel = (typeof PREVIZ_MODELS)[number];

/** Most beats a mark has, and set pieces a scene. */
export const PREVIZ_LIMITS = { beats: 6, pieces: 24 } as const;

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

/**
 * How many times a pass's blocking is moved as the desk's checks of its staging say, each staged and taken when its
 * checks then say less (docs/design/previz.md#the-desks-own-moves): a move can leave part of its check to a next one.
 */
export const PREVIZ_OWN_MOVES = 2;

/**
 * The desk's warnings a blocking can fix (its errors all can): a plan the cameras could not show, two of the cast on
 * one mark (the hiking film's round 34, C3·S7: "Sammy steps through Rosie — same mark, merged silhouettes", the
 * desk's actors_overlap never told to the blocking), and one of them in front of another in a shot's picture, their
 * figures merged (subjects_merged: round 42, C1·S5 and S7, Sammy's walks ending in front of Rosie as the camera off to
 * one side saw them, "a visible band of grass between their silhouettes in every frame" asked).
 */
const BLOCKING_WARNINGS = new Set(['plan_mismatch', 'actors_overlap', 'subjects_merged']);

/**
 * The desk's checks of a staging that the blocking can fix, as notes for the text model: every error, the plans the
 * cameras could not show, the cast standing on one mark and the figures merged in a picture ("S5: The camera of shot
 * 'Shot 5' crossed the line…"), each once, in shot order.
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

/**
 * The moves the desk's checks of a staging give as data (DeskIssueFix: docs/design/previz.md#the-desks-own-moves), of
 * the checks a blocking can fix (blockingProblems'), by rideo's shot id, those of the shots in `skip` (kept as they
 * were blocked) left out; a move that does not read is left out.
 */
export function blockingFixes(
  results: readonly {
    shotId: string;
    issues: readonly { code: string; severity: string; message: string; fix?: unknown }[];
  }[],
  skip: ReadonlySet<string> = new Set(),
): { shotId: string; fix: DeskIssueFix }[] {
  const out: { shotId: string; fix: DeskIssueFix }[] = [];
  for (const r of results) {
    if (skip.has(r.shotId)) continue;
    for (const i of r.issues) {
      if (i.fix === undefined || !(i.severity === 'error' || BLOCKING_WARNINGS.has(i.code))) continue;
      const fix = DeskIssueFixSchema.safeParse(i.fix);
      if (fix.success) out.push({ shotId: r.shotId, fix: fix.data });
    }
  }
  return out;
}

/**
 * How many of the desk's checks of a staging say what its blocking does not fix (its warnings blockingProblems leaves
 * out: a jump cut, a figure hidden, the line crossed …): a staging the desk's own moves make is taken only when it says
 * no more of them (docs/design/previz.md#the-desks-own-moves).
 */
export function stagingWarnings(
  results: readonly { issues: readonly { code: string; severity: string }[] }[],
): number {
  let n = 0;
  for (const r of results)
    for (const i of r.issues) if (i.severity === 'warning' && !BLOCKING_WARNINGS.has(i.code)) n++;
  return n;
}

/** How near (m) a mark of the shots beside a moved one stands to where the moved part stood, to move with it. */
export const PREVIZ_SAME_MARK_M = 0.05;

/**
 * A blocking (blockingFromAnswer's) with the desk's own moves made (docs/design/previz.md#the-desks-own-moves): each
 * fix shifts its cast member's mark in its shot by its dx and dz, all of it (its mark and where its walk ends), its
 * walk's start or its end (a mark that does not walk moves whole); the member's marks in the shots before it that
 * ended where the moved start stood (within PREVIZ_SAME_MARK_M) end where it starts now, and those after it that stood
 * where the moved end stood stand where it ends now, each way to the first that walks; the shots kept as they were
 * blocked (`made.kept`) stay. Its warnings say who moved where. Null when no fix names a mark the blocking has.
 */
export function movedBlocking<
  M extends {
    blocking: DeskBriefBlocking;
    marks: { shotId: string; marks: PrevizMark[] }[];
    kept: string[];
    warnings: string[];
  },
>(
  made: M,
  fixes: readonly { shotId: string; fix: DeskIssueFix }[],
  brief: Pick<DeskBrief, 'shots' | 'cast'>,
): M | null {
  const order = brief.shots.map((s) => s.id);
  const kept = new Set(made.kept);
  const names = new Map(brief.cast.map((c) => [c.id, c.name]));
  const shots: DeskBriefBlocking['shots'] = Object.fromEntries(
    Object.entries(made.blocking.shots).map(([id, marks]) => [
      id,
      Object.fromEntries(Object.entries(marks).map(([c, m]) => [c, { ...m }])),
    ]),
  );
  const touched = new Set<string>();
  const warnings: string[] = [];
  const near = (x: number, z: number, px: number, pz: number) =>
    Math.hypot(x - px, z - pz) <= PREVIZ_SAME_MARK_M;
  for (const { shotId, fix } of fixes) {
    const m = shots[shotId]?.[fix.castId];
    const at = order.indexOf(shotId);
    if (!m || at < 0 || kept.has(shotId)) continue;
    const walks = m.toX !== null && m.toZ !== null;
    const start = fix.part !== 'end' || !walks;
    const end = walks && fix.part !== 'start';
    const [sx, sz] = [m.x, m.z];
    const [ex, ez] = walks ? [m.toX!, m.toZ!] : [sx, sz];
    const [nsx, nsz] = start ? [round2(sx + fix.dx), round2(sz + fix.dz)] : [sx, sz];
    const [nex, nez] = walks ? (end ? [round2(ex + fix.dx), round2(ez + fix.dz)] : [ex, ez]) : [nsx, nsz];
    if (nsx === sx && nsz === sz && nex === ex && nez === ez) continue;
    m.x = nsx;
    m.z = nsz;
    if (walks) {
      m.toX = nex;
      m.toZ = nez;
    }
    touched.add(shotId);
    // the shots before it that ended where it started, ending where it starts now, back to the first that walks
    if (nsx !== sx || nsz !== sz)
      for (let i = at - 1; i >= 0; i--) {
        const id = order[i]!;
        const o = shots[id]?.[fix.castId];
        if (!o) continue;
        const ow = o.toX !== null && o.toZ !== null;
        if (kept.has(id) || !near(ow ? o.toX! : o.x, ow ? o.toZ! : o.z, sx, sz)) break;
        if (ow) {
          o.toX = nsx;
          o.toZ = nsz;
        } else {
          o.x = nsx;
          o.z = nsz;
        }
        touched.add(id);
        if (ow) break;
      }
    // the shots after it that stood where it ended, standing where it ends now, on to the first that walks
    if (nex !== ex || nez !== ez)
      for (let i = at + 1; i < order.length; i++) {
        const id = order[i]!;
        const o = shots[id]?.[fix.castId];
        if (!o) continue;
        if (kept.has(id) || !near(o.x, o.z, ex, ez)) break;
        o.x = nex;
        o.z = nez;
        touched.add(id);
        if (o.toX !== null && o.toZ !== null) break;
      }
    const label = `S${at + 1}`;
    const name = names.get(fix.castId) ?? fix.castId;
    warnings.push(
      `${label}: ${name} moved ${Math.hypot(fix.dx, fix.dz).toFixed(2)} m as the desk's check of the staging asked`,
    );
  }
  if (!touched.size) return null;
  // the opening marks: where each first stands
  const actors = { ...made.blocking.actors };
  for (const castId of Object.keys(actors)) {
    const first = order.map((id) => shots[id]?.[castId]).find((x) => !!x);
    if (first) actors[castId] = { ...actors[castId]!, x: first.x, z: first.z };
  }
  return {
    ...made,
    blocking: { ...made.blocking, actors, shots },
    marks: made.marks.map((s) =>
      touched.has(s.shotId)
        ? {
            ...s,
            marks: s.marks.map((m) => {
              const o = shots[s.shotId]?.[m.castId];
              return o ? { ...m, x: o.x, z: o.z, toX: o.toX, toZ: o.toZ } : m;
            }),
          }
        : s,
    ),
    warnings: [...made.warnings, ...warnings],
  };
}

/** A stored mark as the desk takes it again: a pose it does not know stands. */
function heldMark(m: Omit<PrevizMark, 'castId'>): DeskBlockingMark {
  const asPose = (p: string | undefined): PrevizPose | undefined =>
    p && (PREVIZ_POSES as readonly string[]).includes(p) ? (p as PrevizPose) : undefined;
  return {
    ...m,
    pose: asPose(m.pose) ?? 'stand',
    ...(m.beats
      ? {
          beats: m.beats.map(({ pose, ...b }) => {
            const known = asPose(pose);
            return known ? { ...b, pose: known } : b;
          }),
        }
      : {}),
  };
}

/**
 * What of a shot's plan its blocking answers, hashed (docs/design/previz.md#shot-scoped-re-blocking): a shot blocked on
 * another plan is blocked again.
 */
export function previzShotPlan(shot: DeskBrief['shots'][number]): string {
  return fnv1a32(
    JSON.stringify([
      shot.durationSec,
      shot.continuity,
      shot.framing ?? null,
      shot.movement ?? null,
      shot.description,
      shot.action,
      shot.castIds,
      shot.layout.map((l) => [l.castId, l.side, l.facing]),
    ]),
  )
    .toString(16)
    .padStart(8, '0');
}

/** Words that make a restaging note one about the whole scene, whatever shots it names. */
const WHOLE_SCENE =
  /\b(?:whole|entire) scene\b|\bthroughout the scene\b|\b(?:every|each) shot\b|\ball (?:the |of the )?(?:\w+ )?shots\b/i;

/** Whether a set piece listed again moved, turned, changed size or model (beyond the rounding of an answer). */
function pieceMoved(a: DeskBlockingPiece, b: DeskBlockingPiece): boolean {
  const off = (u: number, v: number, by: number) => Math.abs(u - v) > by;
  return (
    off(a.x, b.x, 0.1) ||
    off(a.z, b.z, 0.1) ||
    off(a.width, b.width, 0.1) ||
    off(a.depth, b.depth, 0.1) ||
    off(a.height, b.height, 0.1) ||
    off(a.rotationDeg, b.rotationDeg, 5) ||
    (a.model ?? null) !== (b.model ?? null)
  );
}

/**
 * The set a scene is blocked in, hashed (docs/design/previz.md#shot-scoped-re-blocking): its size, its landmarks and the
 * props nobody holds, to the centimetre. Marks blocked in another set (a stream laid elsewhere, a prop moved) are
 * blocked again.
 */
export function previzSetHash(set: {
  width: number;
  depth: number;
  landmarks: readonly {
    id: string;
    shape: string;
    x: number;
    z: number;
    width: number;
    depth: number;
    height: number;
  }[];
  props?: readonly { label: string; x: number; z: number; size?: number; heldBy: string | null }[];
}): string {
  const cm = (v: number) => Math.round(v * 100);
  return fnv1a32(
    JSON.stringify([
      cm(set.width),
      cm(set.depth),
      [...set.landmarks]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((l) => [l.id, l.shape, cm(l.x), cm(l.z), cm(l.width), cm(l.depth), cm(l.height)]),
      (set.props ?? [])
        .filter((p) => !p.heldBy)
        .map((p) => [p.label, cm(p.x), cm(p.z), cm(p.size ?? 0)])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ]),
  )
    .toString(16)
    .padStart(8, '0');
}

/**
 * The shots of a scene that restaging notes name (`C1·S3`, `S3`, `S2–S4`, `shot 3`), or null when a note names none of
 * them: a note about the whole scene (docs/design/previz.md#shot-scoped-re-blocking).
 */
export function previzNotedShots(
  notes: readonly string[],
  brief: DeskBrief,
  clipIndex: number,
): Set<string> | null {
  if (!notes.length) return null;
  const named = new Set<string>();
  for (const note of notes) {
    // a note about the whole scene names shots as examples of it
    if (WHOLE_SCENE.test(note)) return null;
    const found = new Set<number>();
    const range = (a: number, b: number) => {
      for (let n = Math.min(a, b); n <= Math.max(a, b) && n - Math.min(a, b) < 60; n++) found.add(n);
    };
    // this scene's labels (C1·S3, C1·S2–S4); another scene's say nothing of this one
    const rest = note
      .replace(/\bC(\d+)\s*[·.]\s*S(\d+)(?:\s*[–-]\s*(?:C\d+\s*[·.]\s*)?S?(\d+)\b)?/gi, (_, c, a, b) => {
        if (Number(c) === clipIndex + 1) range(Number(a), Number(b ?? a));
        return ' ';
      })
      .replace(/\bS(\d+)\s*[–-]\s*S?(\d+)\b/g, (_, a, b) => {
        range(Number(a), Number(b));
        return ' ';
      });
    for (const m of rest.matchAll(/\b(?:S|shot\s*#?\s*)(\d+)\b/gi)) found.add(Number(m[1]));
    const ids = [...found].map((n) => brief.shots[n - 1]?.id).filter((id): id is string => !!id);
    if (!ids.length) return null;
    for (const id of ids) named.add(id);
  }
  return named;
}

/**
 * The shots a restaging keeps as they were blocked (docs/design/previz.md#shot-scoped-re-blocking): when every note
 * names shots of the scene, each other shot blocked before on the plan it has now (its `plan`; a staging that kept
 * none, `samePlan`: the scene's plan unchanged since). None when that would keep every shot.
 */
export function previzKeptShots(
  brief: DeskBrief,
  clipIndex: number,
  notes: readonly string[],
  previous:
    | { shots: readonly { shotId: string; marks: PrevizMark[]; plan?: string }[]; set?: string }
    | null
    | undefined,
  samePlan: boolean,
  /** previzSetHash of the set staged now: shots blocked in another set (or an unknown one) are not kept. */
  set: string,
): Map<string, PrevizMark[]> {
  const kept = new Map<string, PrevizMark[]>();
  const named = previzNotedShots(notes, brief, clipIndex);
  if (!named || !previous || previous.set !== set) return kept;
  const before = new Map(previous.shots.map((s) => [s.shotId, s]));
  for (const s of brief.shots) {
    const b = before.get(s.id);
    if (named.has(s.id) || !b) continue;
    if (b.plan !== undefined ? b.plan === previzShotPlan(s) : samePlan) kept.set(s.id, b.marks);
  }
  return kept.size >= brief.shots.length ? new Map() : kept;
}

/**
 * The note a blocking's notes lead with when they change a blocking made in another set than the one staged now
 * (previzBlockNotes): its marks, walks and pieces were placed round the set as it was.
 */
export const PREVIZ_SET_CHANGED_NOTE =
  "The set changed since your previous blocking (a prop or a landmark moved or changed size; a footbridge's ends are " +
  'half its "size" either side of its x): put every mark, walk and piece against the set as it is now, and keep what ' +
  'the other notes do not ask to change only where it still fits the set.';

/**
 * The notes a scene is blocked with (docs/design/previz.md#shot-scoped-re-blocking): `notes`, led by
 * PREVIZ_SET_CHANGED_NOTE when they change a blocking whose recorded set (`previous.set`, previzSetHash) is not the set
 * staged now (`set`). Without notes the scene is blocked afresh, and a blocking that recorded no set says nothing of it.
 */
export function previzBlockNotes(
  notes: readonly string[],
  previous: { set?: string } | null | undefined,
  set: string,
): string[] {
  return notes.length && previous?.set && previous.set !== set
    ? [PREVIZ_SET_CHANGED_NOTE, ...notes]
    : [...notes];
}

/** A moment of a shot: a new pose, a turn or a look, `atSec` after the shot starts. */
export interface DeskBlockingBeat {
  atSec: number;
  pose?: PrevizPose;
  /** A turn to a heading, or toward a cast member or a set piece (by id). */
  facingDeg?: number;
  faceTo?: string;
  /** The head turns toward a cast member or a set piece (by id); null: looks ahead again. */
  lookAt?: string | null;
}

/** A mark as the 3D-Editor stages it with a brief (`desk_stage_brief {blocking}`). */
export interface DeskBlockingMark {
  x: number;
  z: number;
  facingDeg: number;
  pose: PrevizPose;
  toX: number | null;
  toZ: number | null;
  /** When the walk arrives (s after the shot's start), before its end: it holds there after. */
  arriveSec?: number;
  beats?: DeskBlockingBeat[];
}

/** An object of the set the story needs (the 3D-Editor builds it as a landmark: its model, else a box). */
export interface DeskBlockingPiece {
  id: string;
  label: string;
  model?: PrevizModel;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotationDeg: number;
}

/** The blocking the 3D-Editor stages with a brief: opening marks, every shot's marks and the set pieces. */
export interface DeskBriefBlocking {
  actors: Record<string, Omit<DeskBlockingMark, 'toX' | 'toZ' | 'beats'>>;
  shots: Record<string, Record<string, DeskBlockingMark>>;
  pieces: DeskBlockingPiece[];
  /**
   * Where each prop nobody holds stands, by element id: where the staging the model blocked round put it, so the 3D-Editor
   * keeps it there (docs/design/previz.md#the-blocking).
   */
  props: Record<string, { x: number; z: number; rotationDeg?: number }>;
}

interface AnswerBeat {
  atSec: number;
  pose?: string;
  facingDeg?: number | null;
  faceTo?: string | null;
  lookAt?: string | null;
}

/** The text model's answer to `previz.block`, as its schema reads it (`PrevizBlockOutputSchema`). */
export interface PrevizBlockAnswer {
  /** Props of the set turned about their foot, by label. */
  props?: { label: string; rotationDeg: number }[];
  pieces?: {
    label: string;
    model?: string | null;
    x: number;
    z: number;
    width: number;
    depth: number;
    height: number;
    rotationDeg?: number | null;
  }[];
  shots: {
    shot: string;
    marks: {
      name: string;
      x: number;
      z: number;
      facingDeg: number;
      faceTo?: string | null;
      on?: string | null;
      arriveSec?: number | null;
      pose: string;
      toX?: number | null;
      toZ?: number | null;
      beats?: AnswerBeat[];
    }[];
  }[];
}

/**
 * How far from what they hug, or from whom they help up, a mark is moved (m): a trunk's side, arm's reach; from one who
 * sits, past the knees its lap puts before it too, and pushed back there when nearer, so the legs of the two stay apart
 * (the hiking film's round 59, C2·S5: Rosie's helping hand moved 0.55 m from Sammy seated on the root, "her legs merge
 * into Sammy's"); a body's length from one the shot's words keep the hand clear of (OFFER_KEPT_CLEAR), pushed back there
 * when nearer too.
 */
export const PREVIZ_CONTACT = {
  hug: 0.35,
  hugPerson: 0.45,
  offer: 0.55,
  offerSeated: 0.85,
  offerClear: 1.2,
} as const;

/**
 * Words keeping an offered hand clear of whom it is offered to (as the 3D-Editor's desk reads them, words.ts
 * offerKeptClear, where nobody takes it): the hand, palm or paw a head-, hand- or body-width clear of them, short of
 * them or of clear space from them; silhouettes that never touch; hands that never meet; an offer not yet taken. The
 * hiking film's round 64, C3·S7: "the open palm held a full head-width clear of his silhouette. The silhouettes never
 * touch or overlap", Rosie moved within reach of where Sammy's walk ends: "Offered palm meets Sammy's hand —
 * silhouettes touch".
 */
export const OFFER_KEPT_CLEAR: readonly RegExp[] = [
  /\b(?:hand|palm|paw)s?\b[^.;:!?]{0,30}?\b(?:a|one|half a|two)\s+(?:full\s+)?(?:head|hand|body)['\u2019]?s?[\s-]?widths?\s+(?:clear\s+of|short\s+of|of\s+(?:clear\s+|open\s+|empty\s+)?(?:space|air|gap)\s+(?:from|between))\b/i,
  /\bsilhouettes?\s+(?:never|do\s+not|don['\u2019]t|must\s+not|will\s+not|won['\u2019]t)\s+(?:touch|overlap|meet)\b/i,
  /\b(?:hands?|palms?|paws?)\s+(?:never|do\s+not|don['\u2019]t)\s+(?:touch|meet|join|clasp)\b/i,
  /\b(?:not\s+(?:yet\s+)?taken|untaken)\b/i,
];

/** The poses that seat someone: a helping hand stands off their lap (PREVIZ_CONTACT.offerSeated). */
const SEATED_POSES: ReadonlySet<string> = new Set(['sit', 'sit_ground']);

/** The gestures that take a person's arms (a hug's arms would let go of what they hold). */
const ARM_GESTURES: ReadonlySet<string> = new Set([
  'talk',
  'wave',
  'point',
  'reach',
  'offer_hand',
  'carry',
  'arms_crossed',
  'hands_on_hips',
  'throw',
]);

/**
 * A shot's words that hold a trip off balance to its end (docs/design/previz.md#the-blocking): braced, off balance,
 * caught or steadied, never sitting or falling, the pose held. Its stumble takes no fall after it (the hiking film's
 * round 18 sat Sammy down on the root the action says he braces against the trunk over).
 */
export const TRIP_HELD =
  /\b(?:brac(?:e|es|ed|ing)|off[- ]balance|catch(?:es|ing)? (?:him|her|them)sel(?:f|ves)|steadies|never (?:sits|falls|lands|goes down|lowers)|without (?:falling|sitting)|does ?n[o'’]t (?:fall|sit)|stays? on (?:his|her|their) feet|hold(?:s|ing)? (?:this|the|that|his|her|their) (?:\w+ ){0,2}(?:pose|position|balance))/i;

/** A seat's height (m) and how far from a mark (m) its middle may be. */
const SEAT_HEIGHT = { min: 0.25, max: 0.7 } as const;
const SEAT_REACH_M = 0.9;

/** Whether a piece or a prop nobody holds, of seat height, stands within reach of a mark. */
export function seatNear(
  mark: { x: number; z: number },
  pieces: readonly { x: number; z: number; height: number }[],
  props: readonly { x: number; z: number; size?: number; heldBy: string | null }[],
): boolean {
  const near = (o: { x: number; z: number }) => Math.hypot(o.x - mark.x, o.z - mark.z) <= SEAT_REACH_M;
  return (
    pieces.some((p) => p.height >= SEAT_HEIGHT.min && p.height <= SEAT_HEIGHT.max && near(p)) ||
    props.some((p) => !p.heldBy && (p.size ?? 0) >= SEAT_HEIGHT.min && near(p))
  );
}

/** How far inside a footbridge's or a piece's ends a mark on it stays (m). */
const ON_END_MARGIN_M = 0.5;

/**
 * Point (x, z) placed on the long middle line of an object a person stands on (a footbridge, a pier, a flat
 * piece): its centre (cx, cz), its length `long` along its heading `rotationDeg` (0: along x, as a prop
 * stands unturned), within ON_END_MARGIN_M of its ends.
 */
export function onLine(
  x: number,
  z: number,
  o: { cx: number; cz: number; long: number; rotationDeg: number },
): { x: number; z: number } {
  const a = (o.rotationDeg * Math.PI) / 180;
  // the long axis: x turned by the heading (a piece's rotationDeg turns it as the 3D-Editor does)
  const ux = Math.cos(a);
  const uz = -Math.sin(a);
  const half = Math.max(0, o.long / 2 - ON_END_MARGIN_M);
  const t = Math.max(-half, Math.min(half, (x - o.cx) * ux + (z - o.cz) * uz));
  // (+ 0: no −0 from a cosine's rounding)
  return { x: Math.round((o.cx + ux * t) * 100) / 100 + 0, z: Math.round((o.cz + uz * t) * 100) / 100 + 0 };
}

/**
 * Whether point (x, z) lies past one of the ends of an object a person stands on (onLine's): along its long axis,
 * further from its centre than half its length (a walk off a footbridge, onto the bank beyond).
 */
export function pastEnd(
  x: number,
  z: number,
  o: { cx: number; cz: number; long: number; rotationDeg: number },
): boolean {
  const a = (o.rotationDeg * Math.PI) / 180;
  return Math.abs((x - o.cx) * Math.cos(a) - (z - o.cz) * Math.sin(a)) > o.long / 2;
}

/** rideo's heading (degrees: 0 toward the audience, +z; 90 to the right, +x) from (x, z) toward (tx, tz). */
export function headingTo(x: number, z: number, tx: number, tz: number): number {
  return Math.round(((Math.atan2(tx - x, tz - z) * 180) / Math.PI) * 100) / 100;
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
 * starting where the shot before left everyone, a member without a mark left where the shot before left them; set
 * pieces inside the set, of a known model or none; beats inside their shot, on known targets, no turn while walking.
 * Marks for a member the shot does not cast are dropped. Returns the blocking, the marks and pieces as the clip keeps
 * them and what changed.
 */
export function blockingFromAnswer(
  answer: PrevizBlockAnswer,
  brief: DeskBrief,
  set: {
    width: number;
    depth: number;
    landmarks?: readonly { id: string; label: string; x?: number; z?: number }[];
    props?: readonly {
      label: string;
      elementId: string | null;
      x: number;
      z: number;
      /** Its largest size (m): a footbridge's length, along x (it is never turned). */
      size?: number;
      heldBy: string | null;
      /** How far it is turned about its foot now (as a heading turns), and the built-in model it is. */
      rotationDeg?: number;
      model?: string | null;
    }[];
  },
  /**
   * A shot-scoped restaging (docs/design/previz.md#shot-scoped-re-blocking): the shots kept as they were blocked (their
   * marks, whatever the answer says of them) and the set pieces they were blocked with, which stay; the answer may
   * add pieces.
   */
  keep?: {
    shots: ReadonlyMap<string, readonly PrevizMark[]>;
    pieces: readonly (Omit<DeskBlockingPiece, 'model'> & { model?: string })[];
  },
): {
  blocking: DeskBriefBlocking;
  marks: { shotId: string; marks: PrevizMark[] }[];
  pieces: DeskBlockingPiece[];
  /** The shots kept as they were blocked (none when the answer changed a kept piece). */
  kept: string[];
  warnings: string[];
} {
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
  const within = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  // the set pieces first: beats may face or look at them
  // the set's own props and landmarks are not pieces: a piece of one would build it twice (a second footbridge)
  const setOwn = new Set(
    [...(set.props ?? []).map((p) => p.label), ...(set.landmarks ?? []).map((l) => l.label)].map((l) =>
      l.trim().replace(/\s+/g, ' ').toLowerCase(),
    ),
  );
  const own = (label: string) => {
    if (!setOwn.has(label.toLowerCase())) return false;
    warnings.push(
      `the set piece ${label} is the set's own: it stays where the set has it, the piece is left out`,
    );
    return true;
  };
  // a stored piece's model the desk no longer has is a box
  const pieces: DeskBlockingPiece[] = (keep?.pieces ?? [])
    .filter((p) => !own(p.label))
    .map(({ model, ...p }) =>
      model && (PREVIZ_MODELS as readonly string[]).includes(model)
        ? { ...p, model: model as PrevizModel }
        : p,
    );
  const pieceByLabel = new Map(pieces.map((p) => [p.label.toLowerCase(), p.id]));
  const pieceIds = new Set(pieces.map((p) => p.id));
  /** Kept pieces the answer lists again changed: the kept shots were blocked round them as they were. */
  const changedPieces: string[] = [];
  for (const p of answer.pieces ?? []) {
    const label = p.label.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!label || ![p.x, p.z, p.width, p.depth, p.height].every(Number.isFinite) || own(label)) continue;
    const keptId = keep ? pieceByLabel.get(label.toLowerCase()) : undefined;
    if (!keptId && pieces.length >= PREVIZ_LIMITS.pieces) continue;
    let n = pieces.length + 1;
    while (pieceIds.has(`piece-${n}`)) n++;
    const id = keptId ?? `piece-${n}`;
    pieceIds.add(id);
    const wanted = (p.model ?? '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    const model = (PREVIZ_MODELS as readonly string[]).includes(wanted) ? (wanted as PrevizModel) : undefined;
    if (wanted && !model)
      warnings.push(`the set piece ${label}'s model '${wanted.slice(0, 30)}' is not one the desk has: a box`);
    const x = clamp(p.x, halfW);
    const z = clamp(p.z, halfD);
    if (x !== p.x || z !== p.z) warnings.push(`the set piece ${label} was outside the set: moved inside`);
    const piece: DeskBlockingPiece = {
      id,
      label,
      ...(model ? { model } : {}),
      x: round2(x),
      z: round2(z),
      width: round2(within(p.width, 0.05, 50)),
      depth: round2(within(p.depth, 0.05, 50)),
      height: round2(within(p.height, 0.05, 40)),
      rotationDeg: round2(Number.isFinite(p.rotationDeg ?? 0) ? (p.rotationDeg ?? 0) : 0),
    };
    if (keptId) {
      // a kept piece listed again: changed when a note asked for it (docs/design/previz.md#shot-scoped-re-blocking)
      const at = pieces.findIndex((q) => q.id === keptId);
      if (at >= 0 && pieceMoved(pieces[at]!, piece)) {
        pieces[at] = { ...piece, label: pieces[at]!.label };
        changedPieces.push(pieces[at]!.label);
      }
      continue;
    }
    pieces.push(piece);
    pieceByLabel.set(label.toLowerCase(), id);
  }
  // a kept piece changed: every shot is blocked from the answer (the kept ones were blocked round it as it was)
  const keptShots = changedPieces.length ? undefined : keep?.shots;
  if (keep?.shots.size && changedPieces.length)
    warnings.push(
      `the set pieces ${changedPieces.slice(0, 3).join(', ')} changed: every shot is blocked again, none kept`,
    );
  // a beat may also face or look at what the brief stages for its elements (the trail sign, a prop) and
  // the set's own landmarks (`l<n>`: the water its words give); a place is the set, not a target
  const elementByName = new Map(
    brief.elements.filter((e) => e.kind !== 'location').map((e) => [e.name.trim().toLowerCase(), e.id]),
  );
  const landmarkByLabel = new Map(
    (set.landmarks ?? []).filter((l) => /^l\d+$/.test(l.id)).map((l) => [l.label.trim().toLowerCase(), l.id]),
  );
  /** A beat's target: a cast member by name, a set piece, an element or a landmark of the set by its label. */
  const targetOf = (name: string): string | undefined => {
    const k = name.trim().toLowerCase();
    return castByName.get(k) ?? pieceByLabel.get(k) ?? elementByName.get(k) ?? landmarkByLabel.get(k);
  };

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
  const poseOf = (raw: string | undefined): PrevizPose | null => {
    const k = (raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    return (PREVIZ_POSES as readonly string[]).includes(k) ? (k as PrevizPose) : null;
  };
  /**
   * What a mark's beats can show (docs/design/previz.md#the-blocking): a hug's arms are not taken by a
   * gesture (talk, wave, point, reach, offer_hand … would drop it); a stumble lands before the shot's middle
   * (the strip's middle frame shows it) and is followed by a fall (sit_ground) a second later when none
   * comes, inside the shot, but in a shot whose words hold the trip (TRIP_HELD), where a fall after it is left
   * out.
   */
  const actable = (
    mark: DeskBlockingMark,
    beats: DeskBlockingBeat[],
    shot: DeskBrief['shots'][number],
    label: string,
    who: string,
  ): DeskBlockingBeat[] => {
    let out = beats;
    const hugging = mark.pose === 'hug' || out.some((b) => b.pose === 'hug');
    if (hugging) {
      const kept = out.filter((b) => !b.pose || !ARM_GESTURES.has(b.pose));
      if (kept.length !== out.length) {
        warnings.push(`${label}: ${who} hugs: the gestures that would let go are left out`);
        out = kept.filter((b) => Object.keys(b).length > 1);
      }
    }
    const trip = out.findIndex((b) => b.pose === 'stumble');
    if (trip >= 0) {
      const latest = Math.max(0.2, round2(shot.durationSec / 2 - 0.4));
      const at = Math.min(out[trip]!.atSec, latest);
      out = out.map((b, i) => (i === trip ? { ...b, atSec: at } : b));
      const falls = (b: DeskBlockingBeat) =>
        b.atSec > at && (b.pose === 'sit_ground' || b.pose === 'kneel' || b.pose === 'lie');
      if (TRIP_HELD.test(`${shot.description} ${shot.action}`)) {
        // held off balance to the end: no fall (a beat that only fell is dropped, one that also looks keeps it)
        if (out.some(falls)) {
          warnings.push(`${label}: ${who}'s trip is held to the shot's end: the fall after it is left out`);
          out = out
            .map((b) => (falls(b) ? (({ pose: _, ...rest }) => rest)(b) : b))
            .filter((b) => Object.keys(b).length > 1);
        }
      } else {
        const fallAt = round2(Math.min(at + 1, shot.durationSec - 0.2));
        if (!out.some(falls) && fallAt > at)
          out = [...out, { atSec: fallAt, pose: 'sit_ground' as PrevizPose }];
      }
      out = out.sort((a, b) => a.atSec - b.atSec);
    }
    return out;
  };

  /**
   * A walker's beats: its walk faces its path, so a turn (facingDeg, faceTo) comes at or after its arrival and one
   * before it is left out (a walk without an arrival walks the whole shot). The hiking film's round 41, C3·S3: Rosie's
   * pivot after her one step, left out with every walker's turn, "Rosie never pivots to face frame left".
   */
  const walkTurns = (
    mark: DeskBlockingMark,
    beats: DeskBlockingBeat[],
    label: string,
    who: string,
  ): DeskBlockingBeat[] => {
    if (mark.toX === null || mark.toZ === null) return beats;
    const walking = (b: DeskBlockingBeat) => mark.arriveSec === undefined || b.atSec < mark.arriveSec;
    if (!beats.some((b) => walking(b) && (b.faceTo !== undefined || b.facingDeg !== undefined))) return beats;
    warnings.push(
      `${label}: ${who} walks in the shot: the walk faces its path, a turn before it arrives is left out`,
    );
    return beats
      .map((b) => (walking(b) ? (({ faceTo: _, facingDeg: __, ...rest }) => rest)(b) : b))
      .filter((b) => Object.keys(b).length > 1);
  };

  /** A mark's beats: inside the shot, in order, on known targets (a walker's turns: walkTurns). */
  const beatsOf = (
    raw: AnswerBeat[] | undefined,
    shot: DeskBrief['shots'][number],
    label: string,
    who: string,
    self: string,
  ): DeskBlockingBeat[] => {
    const out: DeskBlockingBeat[] = [];
    for (const b of (raw ?? []).slice(0, PREVIZ_LIMITS.beats)) {
      if (!Number.isFinite(b.atSec)) continue;
      const last = Math.max(0, shot.durationSec - 0.2);
      const at = within(b.atSec, 0, last);
      if (at !== b.atSec) warnings.push(`${label}: ${who}'s beat at ${b.atSec}s was moved inside the shot`);
      const beat: DeskBlockingBeat = { atSec: round2(at) };
      const pose = poseOf(b.pose ?? undefined);
      if (b.pose && !pose)
        warnings.push(
          `${label}: ${who}'s beat pose '${String(b.pose).slice(0, 20)}' is not one the desk stages`,
        );
      if (pose) beat.pose = pose;
      const turnTo = b.faceTo ? targetOf(b.faceTo) : undefined;
      if (b.faceTo && !turnTo)
        warnings.push(
          `${label}: ${who} turns to someone or something not in the scene (${b.faceTo.slice(0, 40)})`,
        );
      if (turnTo && turnTo !== self) beat.faceTo = turnTo;
      else if (typeof b.facingDeg === 'number' && Number.isFinite(b.facingDeg))
        beat.facingDeg = round2(b.facingDeg);
      if (b.lookAt !== undefined) {
        const ahead = b.lookAt === null || /^(ahead|forward|none)$/i.test(b.lookAt.trim());
        const at2 = ahead ? null : targetOf(b.lookAt!);
        if (ahead) beat.lookAt = null;
        else if (at2 && at2 !== self) beat.lookAt = at2;
        else
          warnings.push(
            `${label}: ${who} looks at someone or something not in the scene (${String(b.lookAt).slice(0, 40)})`,
          );
      }
      if (Object.keys(beat).length > 1) out.push(beat);
    }
    return out.sort((a, b) => a.atSec - b.atSec);
  };

  // the props stay where the model saw them: the marks it put on and round them hold (a footbridge's deck);
  // the model may turn one (a trail sign to point the way), never a footbridge or a pier
  const key = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
  const turns = new Map((answer.props ?? []).map((t) => [key(t.label), t.rotationDeg]));
  // a trail sign the answer leaves unturned points the way the scene's walks go (its plank along heading
  // 90 + rotationDeg): the plank against the walk reads as the trail going the other way
  const walked = answer.shots
    .flatMap((x) => x.marks)
    .reduce<[number, number]>(
      (n, m) =>
        typeof m.toX === 'number' && typeof m.toZ === 'number' ? [n[0] + m.toX - m.x, n[1] + m.toZ - m.z] : n,
      [0, 0],
    );
  const walkHeading =
    Math.hypot(walked[0], walked[1]) > 1 ? (Math.atan2(walked[0], walked[1]) * 180) / Math.PI : null;
  const signTurn =
    walkHeading === null ? null : round2(((((walkHeading - 90 + 180) % 360) + 360) % 360) - 180);
  // in (−180, 180]
  const signTurnWrapped = signTurn === -180 ? 180 : signTurn;
  const props = Object.fromEntries(
    (set.props ?? [])
      .filter((p) => !p.heldBy && p.elementId)
      .map((p) => {
        const asked = turns.get(key(p.label));
        const fixed = p.model === 'footbridge' || p.model === 'pier';
        if (asked !== undefined && fixed)
          warnings.push(`the ${p.label} keeps its span along x: it is not turned`);
        const rotationDeg =
          asked !== undefined && !fixed
            ? round2(asked)
            : p.model === 'trail_sign' && signTurnWrapped !== null
              ? signTurnWrapped
              : (p.rotationDeg ?? 0);
        return [p.elementId!, { x: p.x, z: p.z, ...(rotationDeg ? { rotationDeg } : {}) }];
      }),
  );
  const blocking: DeskBriefBlocking = { actors: {}, shots: {}, pieces, props };
  const kept: { shotId: string; marks: PrevizMark[] }[] = [];
  const nameOf = new Map(brief.cast.map((c) => [c.id, c.name]));
  /** Where each member stands at the end of the shots so far. */
  const last = new Map<string, DeskBlockingMark>();
  /**
   * Where a target named by a mark stands in a shot: someone's mark there (else last seen), where its walk ends when it
   * walks, a piece, a prop, a landmark.
   */
  const placeOf = (
    name: string,
    marks: Record<string, DeskBlockingMark>,
  ): { x: number; z: number; person: boolean; seated?: boolean } | null => {
    const k = name.trim().toLowerCase();
    const castId = castByName.get(k);
    if (castId) {
      const m = marks[castId] ?? last.get(castId);
      if (!m) return null;
      const walks = m.toX !== null && m.toZ !== null;
      return {
        x: walks ? m.toX! : m.x,
        z: walks ? m.toZ! : m.z,
        person: true,
        seated: SEATED_POSES.has(m.pose),
      };
    }
    const piece = pieces.find((p) => p.label.toLowerCase() === k);
    if (piece) return { x: piece.x, z: piece.z, person: false };
    const element = elementByName.get(k);
    const prop = (set.props ?? []).find(
      (p) => p.label.trim().toLowerCase() === k || (element && p.elementId === element),
    );
    if (prop && !prop.heldBy) return { x: prop.x, z: prop.z, person: false };
    const landmark = (set.landmarks ?? []).find(
      (l) => l.label.trim().toLowerCase() === k && typeof l.x === 'number' && typeof l.z === 'number',
    );
    return landmark ? { x: landmark.x!, z: landmark.z!, person: false } : null;
  };

  brief.shots.forEach((shot, i) => {
    const label = `S${i + 1}`;
    const inShot = [...new Set([...shot.castIds, ...shot.layout.map((l) => l.castId)])];
    const marks: Record<string, DeskBlockingMark> = {};
    const out: PrevizMark[] = [];
    const held = keptShots?.get(shot.id);
    if (held) {
      // kept as it was blocked: its marks as they were staged, corrections and all
      for (const { castId, ...stored } of held) {
        if (!inShot.includes(castId)) continue;
        const mark = heldMark(stored);
        marks[castId] = mark;
        out.push({ castId, ...mark });
        last.set(castId, mark);
        if (!blocking.actors[castId])
          blocking.actors[castId] = { x: mark.x, z: mark.z, facingDeg: mark.facingDeg, pose: mark.pose };
      }
      blocking.shots[shot.id] = marks;
      kept.push({ shotId: shot.id, marks: out });
      return;
    }
    /** What each mark faces by name, resolved once every mark of the shot is placed. */
    const facing = new Map<string, string>();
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
        const pose = poseOf(m.pose) ?? 'stand';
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
        // standing or walking on a footbridge, a pier or a flat piece: on its long middle line
        if (m.on?.trim()) {
          const k = m.on.trim().toLowerCase();
          const piece = pieces.find((p) => p.label.toLowerCase() === k);
          const element = elementByName.get(k);
          const prop = (set.props ?? []).find(
            (p) =>
              !p.heldBy && (p.label.trim().toLowerCase() === k || (!!element && p.elementId === element)),
          );
          const deck = piece
            ? {
                cx: piece.x,
                cz: piece.z,
                long: Math.max(piece.width, piece.depth),
                rotationDeg: piece.rotationDeg + (piece.depth > piece.width ? 90 : 0),
              }
            : prop
              ? { cx: prop.x, cz: prop.z, long: prop.size ?? 2, rotationDeg: 0 }
              : null;
          if (!deck)
            warnings.push(`${label}: ${who} stands on something not in the scene (${m.on.slice(0, 40)})`);
          else {
            const at = onLine(mark.x, mark.z, deck);
            mark = { ...mark, ...at };
            // a walk that ends past one of its ends steps off it, onto the bank beyond: it ends where it says
            if (mark.toX !== null && mark.toZ !== null && !pastEnd(mark.toX, mark.toZ, deck)) {
              const to = onLine(mark.toX, mark.toZ, deck);
              mark = { ...mark, toX: to.x, toZ: to.z };
            }
          }
        }
        // a walk that arrives before the shot ends and holds there
        if (mark.toX !== null && typeof m.arriveSec === 'number' && Number.isFinite(m.arriveSec)) {
          const latest = shot.durationSec - 0.2;
          if (m.arriveSec >= 0.2 && latest >= 0.2) mark.arriveSec = round2(Math.min(m.arriveSec, latest));
        }
        const acted = actable(mark, beatsOf(m.beats, shot, label, who, castId), shot, label, who);
        // a trip ends the walk: it arrives where the stumble is
        const trip = acted.find((b) => b.pose === 'stumble');
        if (trip && mark.toX !== null)
          mark.arriveSec = round2(Math.max(0.2, Math.min(mark.arriveSec ?? trip.atSec, trip.atSec)));
        const beats = walkTurns(mark, acted, label, who);
        if (beats.length) mark.beats = beats;
        // a seat to sit on: a piece or a prop of seat height within reach of the mark, else the ground
        if (mark.pose === 'sit' && !seatNear(mark, pieces, set.props ?? [])) {
          warnings.push(`${label}: ${who} sits with no seat at their mark: sit_ground`);
          mark = { ...mark, pose: 'sit_ground' };
        }
        if (m.faceTo?.trim()) facing.set(castId, m.faceTo.trim());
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
    }
    // whom someone faces when the answer says nothing: the plan's layout (left of frame facing right, the one
    // person to their right: they face that person), and an over-the-shoulder's two always face each other
    const sides = { left: 0, centre: 1, right: 2 } as const;
    const overShoulder = shot.framing === 'over_shoulder' && inShot.length === 2;
    for (const e of shot.layout) {
      const mark = marks[e.castId];
      if (!mark || facing.has(e.castId) || mark.toX !== null) continue;
      if (overShoulder) {
        const other = inShot.find((id) => id !== e.castId);
        if (other && marks[other]) facing.set(e.castId, nameOf.get(other) ?? other);
        continue;
      }
      if (e.facing !== 'left' && e.facing !== 'right') continue;
      const way = e.facing === 'right' ? 1 : -1;
      const there = shot.layout.filter(
        (o) => o.castId !== e.castId && marks[o.castId] && Math.sign(sides[o.side] - sides[e.side]) === way,
      );
      if (there.length === 1) facing.set(e.castId, nameOf.get(there[0]!.castId) ?? there[0]!.castId);
    }
    // facing someone or something by name: the heading toward where it is in this shot; a hug or a helping
    // hand moves the mark to it (docs/design/previz.md#the-blocking). Contacts with things first, then with
    // people (who may have moved to a thing), then the facings, so every target stands where it ends up.
    const contactPose = (mark: DeskBlockingMark) =>
      [mark.pose, ...(mark.beats ?? []).map((b) => b.pose)].find((p) => p === 'hug' || p === 'offer_hand');
    const order = [...facing].map(([castId, name]) => {
      const mark = marks[castId]!;
      const person = placeOf(name, marks)?.person ?? false;
      const rank = mark.toX !== null || !contactPose(mark) ? 2 : person ? 1 : 0;
      return { castId, name, rank };
    });
    order.sort((a, b) => a.rank - b.rank);
    for (const { castId, name } of order) {
      const mark = marks[castId]!;
      const who = nameOf.get(castId) ?? castId;
      const target = placeOf(name, marks);
      if (!target || (target.x === mark.x && target.z === mark.z)) {
        if (!target)
          warnings.push(
            `${label}: ${who} faces someone or something not in the scene (${name.slice(0, 40)})`,
          );
        continue;
      }
      if (mark.toX !== null) continue;
      const pose = contactPose(mark);
      const seated = pose === 'offer_hand' && target.person && !!target.seated;
      // a helping hand the shot's words keep clear of whom it is offered to stands a body's length off
      const clear =
        pose === 'offer_hand' &&
        target.person &&
        OFFER_KEPT_CLEAR.some((re) => re.test(`${shot.description}\n${shot.action}`));
      const contact =
        pose === 'hug'
          ? target.person
            ? PREVIZ_CONTACT.hugPerson
            : PREVIZ_CONTACT.hug
          : pose === 'offer_hand' && target.person
            ? clear
              ? PREVIZ_CONTACT.offerClear
              : seated
                ? PREVIZ_CONTACT.offerSeated
                : PREVIZ_CONTACT.offer
            : null;
      const d = Math.hypot(mark.x - target.x, mark.z - target.z);
      // into reach; off a seated one's lap, or one the words keep the hand clear of, when nearer
      if (contact !== null && (d > contact + 0.05 || ((seated || clear) && d > 1e-6 && d < contact - 0.05))) {
        const k = contact / d;
        marks[castId] = {
          ...mark,
          x: round2(target.x + (mark.x - target.x) * k),
          z: round2(target.z + (mark.z - target.z) * k),
        };
        warnings.push(
          d > contact
            ? `${label}: ${who}'s mark moved to reach ${name.slice(0, 40)}`
            : clear
              ? `${label}: ${who}'s mark moved a body's length from ${name.slice(0, 40)}, its hand kept clear`
              : `${label}: ${who}'s mark moved off the lap of ${name.slice(0, 40)}`,
        );
      }
      const m = marks[castId]!;
      marks[castId] = { ...m, facingDeg: headingTo(m.x, m.z, target.x, target.z) };
    }
    for (const castId of inShot) {
      const mark = marks[castId];
      if (!mark) continue;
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
  return {
    blocking,
    marks: kept,
    pieces,
    kept: brief.shots.filter((s) => keptShots?.has(s.id)).map((s) => s.id),
    warnings: [...new Set(warnings)],
  };
}
