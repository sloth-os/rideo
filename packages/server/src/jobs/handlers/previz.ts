import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  blockingFixes,
  blockingFromAnswer,
  blockingProblems,
  type Clip,
  type ClipPreviz,
  ClipPrevizSchema,
  type DeskBrief,
  type DeskBriefBlocking,
  DeskMoveSchema,
  deskBrief,
  docPath,
  movedBlocking,
  PREVIZ_BLOCKING_CHECKS,
  PREVIZ_MODELS,
  PREVIZ_OWN_MOVES,
  type PrevizBlockInput,
  type PrevizIssue,
  type PrevizMark,
  type PrevizPiece,
  type Probe,
  type ProjectDocs,
  plural,
  previzBlockNotes,
  previzEnabled,
  previzKeptShots,
  previzNeedsStaging,
  previzProjectName,
  previzRequirement,
  previzSetHash,
  previzShotPlan,
  previzState,
  previzSubject,
  stagedCameraPatch,
  stagingWarnings,
  storyboardClips,
  storyboardScenes,
} from '@rideo/shared';
import type { ExportedFile, StagedBlocking } from '../../desk/api';
import { AppError, invalid, notFound, toAppError } from '../../errors';
import { throwIfAborted } from '../../util/abort';
import type { JobContext } from '../queue';
import { commitAs, docsFor, type HandlerDeps } from './common';

const byIndex = <T extends { index: number }>(a: T, b: T) => a.index - b.index;

/*
 * The Director's desk stage (docs/design/previz.md#staging-a-scene): `previz.generate` plans the storyboarded scenes
 * and stages each one that needs it; `previz.stage` stages one scene on the 3D-Editor (its brief, the text model's
 * blocking), renders a clay clip per shot, attaches them, stores the desk state and records the scene's previz.
 */

export interface PrevizStageParams {
  clipId: string;
  /** `brief`: blocked and staged anew from the plan; `desk`: the stored desk state rendered as it is. */
  source?: 'brief' | 'desk';
  /** What the blocking must change (a review's fixes, a person's notes). */
  notes?: string[];
}

/** `previz.generate`: every storyboarded scene planned and staged, then the previz review. */
export async function previzGenerate(deps: HandlerDeps, ctx: JobContext) {
  const projectId = ctx.job.projectId;
  let docs = await docsFor(deps, ctx);
  if (!previzEnabled(docs))
    throw invalid("the previz is off for this project (Overview → Settings → Director's desk)");
  if (!deps.deskApi.configured)
    throw new AppError(
      'desk_unavailable',
      'no 3D-Editor server is configured for the previz (RIDEO_DESK_API_URL)',
    );
  const scenes = storyboardScenes(docs);
  if (!scenes.length) throw invalid('write or import the screenplay first');
  const planned = new Set(
    Object.values(docs.clips)
      .filter((c) => c.shots.length)
      .map((c) => c.sceneId),
  );
  const plans = [];
  for (const scene of scenes) {
    if (planned.has(scene.id)) continue;
    plans.push(await ctx.spawn('clip.plan', { sceneId: scene.id }, { dedupeKey: `plan:${scene.id}` }));
  }
  if (plans.length) {
    ctx.progress(0.05, 1, `planning ${plural(plans.length, 'scene')}`);
    await ctx.waitFor(plans.map((j) => j.id));
    docs = await docsFor(deps, ctx);
  }
  const targets = storyboardClips(docs)
    .map((clip) => ({ clip, state: previzState(docs, clip) }))
    .filter(({ state }) => previzNeedsStaging(state) || state === 'desk_changed');
  ctx.progress(0.2, 1, `staging ${plural(targets.length, 'scene')}`);
  const jobs = [];
  for (const { clip, state } of targets)
    jobs.push(
      await ctx.spawn(
        'previz.stage',
        // a staging a person stored on the desk is rendered, never replaced (docs/design/previz.md#staging-a-scene)
        {
          clipId: clip.id,
          source: state === 'desk_changed' || (state === 'missing' && clip.deskState) ? 'desk' : 'brief',
        },
        { dedupeKey: `previz:${clip.id}` },
      ),
    );
  const done = jobs.length ? await ctx.waitFor(jobs.map((j) => j.id)) : [];
  // The previz is reviewed before the storyboard (docs/design/previz.md#the-review), once every scene is staged: a
  // scene that failed is staged again first (its error is on its previz)
  const ready = previzRequirement(await docsFor(deps, ctx));
  if (ready.ok)
    await deps.services.aiReviews
      .followUp(ctx.actor, projectId, 'previz')
      .catch((err) => ctx.log.warn({ err: (err as Error).message }, 'could not queue the previz review'));
  else ctx.log.info({ unmet: ready.message }, 'the previz is not reviewed yet');
  return {
    scenes: scenes.length,
    planned: plans.length,
    staged: done.filter((j) => j?.status === 'succeeded').length,
    failed: done.filter((j) => j?.status !== 'succeeded').length,
  };
}

/** Writes the clip's previz record (merged over what is there). */
async function writePreviz(
  deps: HandlerDeps,
  ctx: JobContext,
  clipId: string,
  patch: Partial<ClipPreviz>,
  message: string,
): Promise<void> {
  await commitAs(
    deps,
    ctx,
    (tx) => {
      const clip = tx.require<Clip>(docPath.clip(clipId), `clip ${clipId}`);
      const previz = ClipPrevizSchema.parse({ ...(clip.previz ?? {}), ...patch });
      tx.set(docPath.clip(clipId), { ...clip, previz });
    },
    message,
  );
}

/** A heading in (−180, 180]. */
function headingOf(deg: number): number {
  const w = ((((deg + 180) % 360) + 360) % 360) - 180;
  return w === -180 ? 180 : w;
}

/** A blocking staged before: its marks per shot and its set pieces (the clip's previz record, or a pass's). */
export interface PreviousBlocking {
  shots: { shotId: string; marks: PrevizMark[] }[];
  pieces: PrevizPiece[];
}

/** One scene as `previz.block` blocks it (docs/design/previz.md#the-blocking). */
export function previzBlockInput(
  docs: ProjectDocs,
  clip: Clip,
  brief: DeskBrief,
  staged: StagedBlocking,
  kinds: Map<string, string>,
  notes: string[],
  /** The blocking to change (the last pass's); default: the clip's previz when there are notes. */
  previous?: PreviousBlocking | null,
  /** Shots kept as `previous` blocked them (docs/design/previz.md#shot-scoped-re-blocking). */
  locked?: ReadonlySet<string>,
): PrevizBlockInput {
  const before: PreviousBlocking | null =
    previous !== undefined
      ? previous
      : notes.length && clip.previz?.blocking
        ? { shots: clip.previz.blocking.shots, pieces: clip.previz.blocking.pieces ?? [] }
        : null;
  const pieceLabel = new Map((before?.pieces ?? []).map((p) => [p.id, p.label]));
  const targetName = (id: string) => nameOf.get(id) ?? pieceLabel.get(id) ?? id;
  const sp = docs.screenplay;
  const scenes = [...(sp?.scenes ?? [])].sort(byIndex);
  const scene = scenes.find((s) => s.id === clip.sceneId);
  const nameOf = new Map(brief.cast.map((c) => [c.id, c.name]));
  const label = new Map(brief.shots.map((s, i) => [s.id, `S${i + 1}`]));
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    film: {
      title: sp?.title ?? docs.project.title,
      tone: sp?.tone ?? '',
      style: sp ? [sp.style.visual, sp.style.palette, sp.style.lighting].filter(Boolean).join('; ') : '',
    },
    scene: {
      number: scene ? scenes.indexOf(scene) + 1 : clip.index + 1,
      heading: scene?.heading ?? clip.title,
      timeOfDay: scene?.timeOfDay ?? '',
      continuity: scene?.continuity ?? '',
      summary: scene?.summary ?? '',
    },
    set: {
      width: staged.set.width,
      depth: staged.set.depth,
      ground: staged.set.ground,
      interior: staged.set.interior,
      landmarks: staged.set.landmarks.map((l) => ({
        label: l.label || l.id,
        shape: l.shape,
        x: round2(l.x),
        z: round2(l.z),
        width: round2(l.width),
        depth: round2(l.depth),
        height: round2(l.height),
      })),
      props: staged.props.map((p) => {
        const rotationDeg = round2(p.rotationDeg ?? 0);
        return {
          label: p.label,
          x: round2(p.x),
          z: round2(p.z),
          size: round2(p.size ?? 0.4),
          heldBy: p.heldBy ? (nameOf.get(p.heldBy) ?? null) : null,
          model: p.model ?? null,
          rotationDeg,
          // a trail sign's plank points along heading 90 + its turn (docs/design/previz.md#the-blocking)
          ...(p.model === 'trail_sign' ? { points: round2(headingOf(90 + rotationDeg)) } : {}),
        };
      }),
    },
    cast: staged.actors
      .filter((a) => nameOf.has(a.characterId))
      .map((a) => ({
        name: nameOf.get(a.characterId)!,
        kind: kinds.get(a.characterId) ?? 'person',
        heightM: round2(a.heightM),
        opening: { x: round2(a.x), z: round2(a.z), facingDeg: round2(a.facingDeg) },
      })),
    shots: brief.shots.map((s, i) => ({
      label: `S${i + 1}`,
      durationSec: s.durationSec,
      continuity: s.continuity,
      framing: (s.framing ?? 'medium').replace(/_/g, ' '),
      movement: (s.movement ?? 'static').replace(/_/g, ' '),
      description: s.description,
      action: s.action,
      characters: s.castIds.map((id) => nameOf.get(id) ?? id),
      layout: s.layout.map((l) => ({
        name: nameOf.get(l.castId) ?? l.castId,
        side: l.side,
        facing: l.facing,
      })),
      ...(locked?.has(s.id) ? { locked: true } : {}),
    })),
    models: [...PREVIZ_MODELS],
    previous: before
      ? {
          pieces: before.pieces.map((p) => ({
            label: p.label,
            model: p.model ?? null,
            x: p.x,
            z: p.z,
            width: p.width,
            depth: p.depth,
            height: p.height,
            rotationDeg: p.rotationDeg,
          })),
          shots: before.shots
            .filter((s) => label.has(s.shotId))
            .map((s) => ({
              shot: label.get(s.shotId)!,
              marks: s.marks.map((m) => ({
                name: nameOf.get(m.castId) ?? m.castId,
                x: m.x,
                z: m.z,
                facingDeg: m.facingDeg,
                pose: m.pose,
                toX: m.toX,
                toZ: m.toZ,
                ...(m.arriveSec !== undefined ? { arriveSec: m.arriveSec } : {}),
                beats: (m.beats ?? []).map((b) => ({
                  atSec: b.atSec,
                  ...(b.pose ? { pose: b.pose } : {}),
                  ...(b.facingDeg !== undefined ? { facingDeg: b.facingDeg } : {}),
                  ...(b.faceTo ? { faceTo: targetName(b.faceTo) } : {}),
                  ...(b.lookAt !== undefined
                    ? { lookAt: b.lookAt === null ? 'ahead' : targetName(b.lookAt) }
                    : {}),
                })),
              })),
            })),
        }
      : null,
    notes,
  };
}

/** The kinds the 3D-Editor staged the cast as, from `desk_stage_brief`'s `cast` (read leniently). */
function stagedKinds(cast: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const rows = Array.isArray(cast)
    ? cast
    : cast && typeof cast === 'object'
      ? Object.entries(cast as Record<string, unknown>).map(([id, v]) => ({ id, ...(v as object) }))
      : [];
  for (const row of rows as Record<string, unknown>[]) {
    const id = [row.castId, row.cast_id, row.id, row.character].find((v) => typeof v === 'string') as
      | string
      | undefined;
    const kind = typeof row.kind === 'string' ? row.kind : undefined;
    if (id && kind) out.set(id, kind);
  }
  return out;
}

/** What the render gave each shot: its beauty clip and its poster. */
function filesByShot(files: ExportedFile[]): Map<string, { clip: ExportedFile; poster?: ExportedFile }> {
  const out = new Map<string, { clip: ExportedFile; poster?: ExportedFile }>();
  for (const f of files)
    if (f.kind === 'clip' && (!f.pass || f.pass === 'beauty') && f.external_shot)
      out.set(f.external_shot, { clip: f });
  for (const f of files) {
    if (f.kind !== 'poster' || !/\.jpe?g$/i.test(f.name)) continue;
    for (const entry of out.values()) if (entry.clip.shot && entry.clip.shot === f.shot) entry.poster = f;
  }
  return out;
}

/**
 * `previz.stage` (docs/design/previz.md#staging-a-scene): one scene staged on the 3D-Editor and rendered; each shot
 * follows its clip, the desk state is stored, and `clip.previz` records it. A failure marks the previz `failed` and
 * leaves the shots on what they followed.
 */
export async function previzStage(deps: HandlerDeps, ctx: JobContext) {
  const params = ctx.job.params as unknown as PrevizStageParams;
  const source = params.source ?? 'brief';
  const notes = (params.notes ?? [])
    .map((n) => n.trim())
    .filter(Boolean)
    .slice(0, 20);
  const projectId = ctx.job.projectId;
  const docs = await docsFor(deps, ctx);
  const clip = Object.hasOwn(docs.clips, params.clipId) ? docs.clips[params.clipId] : undefined;
  if (!clip) throw notFound(`clip ${params.clipId}`);
  const brief = deskBrief(docs, clip.id);
  if (!brief) throw invalid(`plan the shots of scene ${clip.index + 1} first`);
  const subject = previzSubject(docs, clip.id)!;
  const deskProject = previzProjectName(projectId, clip.id);
  const log = { clipId: clip.id, deskProject, source };
  const started = performance.now();
  const settings = docs.project.settings.previz;
  await writePreviz(
    deps,
    ctx,
    clip.id,
    { status: 'staging', jobId: ctx.job.id, deskProject, source, subject, notes, error: null },
    `Stage the previz of scene ${clip.index + 1}`,
  );
  try {
    const staged = await deps.deskApi.session(
      `rideo-${projectId}`,
      async (desk) => {
        const warnings: string[] = [];
        let blocking: ClipPreviz['blocking'] = null;
        let reportIssues: { shot?: string; code: string; severity: 'error' | 'warning'; message: string }[] =
          [];
        let kinds = new Map<string, string>();
        if (source === 'desk') {
          const stored = await deps.services.desk.state(projectId, clip.id);
          if (!stored) throw invalid(`scene ${clip.index + 1} has no stored desk state to render`);
          ctx.progress(0.05, 1, 'loading the desk state');
          await desk.importState(deskProject, {
            format: stored.deskState.format,
            version: stored.deskState.version,
            bytes: await readFile(stored.file),
          });
          // brought up to the plan as it is now, keeping what the person staged (the 3D-Editor's update)
          const report = await desk.stageBrief(deskProject, brief);
          kinds = stagedKinds(report.cast);
          warnings.push(...(report.warnings ?? []));
          reportIssues = report.issues ?? [];
          blocking = clip.previz?.blocking ?? null;
        } else {
          ctx.progress(0.05, 1, 'staging the brief');
          await desk.deleteProject(deskProject);
          await desk.createProject(deskProject);
          let report = await desk.stageBrief(deskProject, brief);
          kinds = stagedKinds(report.cast);
          if (settings.blocking && deps.config.gateway.configured) {
            throwIfAborted(ctx.signal);
            ctx.progress(0.15, 1, 'blocking the scene');
            const set = await desk.stagedBlocking(deskProject);
            const labels = new Map(brief.shots.map((s, i) => [s.id, `S${i + 1}`]));
            // notes that all name shots block only those (and the shots whose plan changed): the others keep their
            // marks and the set pieces they were blocked with (docs/design/previz.md#shot-scoped-re-blocking)
            const stored = clip.previz?.blocking ?? null;
            // the set the scene is blocked in: shots blocked in another one are blocked again
            const setHash = previzSetHash({ ...set.set, props: set.props });
            const keepShots = previzKeptShots(
              brief,
              clip.index,
              notes,
              stored,
              clip.previz?.subject === subject,
              setHash,
            );
            if (stored && notes.length && stored.set !== setHash)
              ctx.log.info(
                { ...log },
                'previz blocking: the set changed since the scene was blocked, every shot again',
              );
            let keptNow = keepShots;
            let locked = new Set(keepShots.keys());
            // the pieces of the blocking the model changes (the stored one when notes ask for a change, then each
            // pass's) stay unless it lists one again to change it (docs/design/previz.md#the-blocking)
            let piecesBefore = notes.length && stored ? (stored.pieces ?? []) : null;
            if (keepShots.size) {
              ctx.log.info(
                { ...log, kept: keepShots.size, shots: brief.shots.length },
                'previz blocking kept for the shots the notes do not name',
              );
              ctx.progress(
                0.15,
                1,
                `blocking ${plural(brief.shots.length - keepShots.size, 'shot')} again, ${keepShots.size} kept`,
              );
            }
            const blockingModel = settings.model && settings.model !== 'auto' ? settings.model : undefined;
            try {
              // Blocked, staged and checked; what the desk's checks say the blocking can fix goes back to the model,
              // up to PREVIZ_BLOCKING_CHECKS times (docs/design/previz.md#staging-a-scene)
              type Pass = { made: ReturnType<typeof blockingFromAnswer>; problems: string[] };
              let best: Pass | null = null;
              let last: Pass | null = null;
              // the pass the desk's project holds staged
              let held: Pass | null = null;
              let previous: PreviousBlocking | null | undefined;
              // told when its notes change a blocking made in another set (docs/design/previz.md#shot-scoped-re-blocking);
              // the passes after it change their own, made in this one
              let passNotes = previzBlockNotes(notes, stored, setHash);
              for (let pass = 0; pass <= PREVIZ_BLOCKING_CHECKS; pass++) {
                throwIfAborted(ctx.signal);
                if (pass)
                  ctx.progress(
                    0.15,
                    1,
                    `blocking the scene again: ${plural(last!.problems.length, 'check')}`,
                  );
                let made: Pass['made'];
                let problems: string[];
                let fixes: ReturnType<typeof blockingFixes>;
                // what else its checks say (a jump cut, a figure hidden …): a moved staging may say no more of it
                let others: number;
                try {
                  const answer = await deps.llm.blockScene(
                    previzBlockInput(docs, clip, brief, set, kinds, passNotes, previous, locked),
                    ctx.signal,
                    // the project's blocking model (settings.previz.model), else the studio's 3D-Editor model
                    blockingModel,
                  );
                  made = blockingFromAnswer(
                    answer,
                    brief,
                    { ...set.set, props: set.props },
                    keptNow.size || piecesBefore ? { shots: keptNow, pieces: piecesBefore ?? [] } : undefined,
                  );
                  await desk.deleteProject(deskProject);
                  await desk.createProject(deskProject);
                  report = await desk.stageBrief(deskProject, brief, made.blocking as DeskBriefBlocking);
                  // the kept shots' checks stay as they were: only the shots blocked again are blocked again for them
                  const kept = new Set(made.kept.map((id) => labels.get(id)));
                  const results = await desk.shotResults(deskProject);
                  problems = blockingProblems(results, labels).filter(
                    (p) => !kept.has(p.slice(0, p.indexOf(':'))),
                  );
                  fixes = blockingFixes(results, new Set(made.kept));
                  others = stagingWarnings(results);
                } catch (err) {
                  // the first blocking failing stages the brief alone (below); a later one keeps the best so far
                  if (!pass || ctx.signal.aborted) throw err;
                  const e = toAppError(err);
                  ctx.log.warn(
                    { ...log, pass, code: e.code, err: e.message.slice(0, 300) },
                    'previz re-blocking failed: the best blocking is kept',
                  );
                  warnings.push(
                    `blocking again after the desk's checks failed (${e.message.slice(0, 200)}): the best blocking so far is kept`,
                  );
                  // the project may hold nothing staged now: the best pass is staged again below
                  last = null;
                  held = null;
                  break;
                }
                last = { made, problems };
                held = last;
                // the desk's own moves (docs/design/previz.md#the-desks-own-moves): staged as they are, without a
                // model call, and the pass's blocking when its checks then say less; up to PREVIZ_OWN_MOVES in turn
                for (let step = 0; step < PREVIZ_OWN_MOVES && problems.length && fixes.length; step++) {
                  const moved = movedBlocking(made, fixes, brief);
                  if (!moved) break;
                  try {
                    await desk.deleteProject(deskProject);
                    await desk.createProject(deskProject);
                    const movedReport = await desk.stageBrief(
                      deskProject,
                      brief,
                      moved.blocking as DeskBriefBlocking,
                    );
                    const kept = new Set(moved.kept.map((id) => labels.get(id)));
                    const movedResults = await desk.shotResults(deskProject);
                    const movedProblems = blockingProblems(movedResults, labels).filter(
                      (p) => !kept.has(p.slice(0, p.indexOf(':'))),
                    );
                    const movedOthers = stagingWarnings(movedResults);
                    held = { made: moved, problems: movedProblems };
                    ctx.log.info(
                      {
                        ...log,
                        pass,
                        step,
                        moves: fixes.length,
                        problems: movedProblems.length,
                        others: movedOthers,
                        othersBefore: others,
                      },
                      "previz blocking moved as the desk's checks asked",
                    );
                    if (!(movedProblems.length < problems.length && movedOthers <= others)) break;
                    last = held;
                    made = moved;
                    problems = movedProblems;
                    report = movedReport;
                    fixes = blockingFixes(movedResults, new Set(moved.kept));
                    others = movedOthers;
                  } catch (err) {
                    if (ctx.signal.aborted) throw err;
                    const e = toAppError(err);
                    ctx.log.warn(
                      { ...log, pass, code: e.code, err: e.message.slice(0, 300) },
                      "previz blocking moved as the desk's checks asked failed to stage: the pass's own is kept",
                    );
                    // the project may hold nothing staged now: the best pass is staged again below
                    held = null;
                    break;
                  }
                }
                if (keptNow.size && !made.kept.length) {
                  // the answer changed a kept piece: the passes after it block the whole scene from it
                  ctx.log.info(
                    { ...log, pass },
                    'previz blocking changed a kept piece: every shot blocked again',
                  );
                  keptNow = new Map();
                  locked = new Set();
                }
                if (!best || problems.length < best.problems.length) best = last;
                ctx.log.info({ ...log, pass, problems: problems.length }, 'previz blocking checked');
                if (!problems.length) break;
                previous = { shots: made.marks, pieces: made.pieces };
                piecesBefore = made.pieces;
                passNotes = [
                  ...notes,
                  ...problems.map((p) => `The desk's check of your last blocking: ${p}`),
                ].slice(0, 20);
              }
              if (best !== held) {
                // the best pass is staged again: the project holds another
                await desk.deleteProject(deskProject);
                await desk.createProject(deskProject);
                report = await desk.stageBrief(deskProject, brief, best!.made.blocking as DeskBriefBlocking);
              }
              warnings.push(...best!.made.warnings);
              if (best!.problems.length)
                warnings.push(
                  `blocked with the desk's checks: ${plural(best!.problems.length, 'check')} left (${best!.problems
                    .slice(0, 3)
                    .join('; ')
                    .slice(0, 400)})`,
                );
              const planOf = new Map(brief.shots.map((s) => [s.id, previzShotPlan(s)]));
              blocking = {
                model: deps.llm.blockingModel(blockingModel),
                // each shot with the plan it was blocked on, and whether it was kept as it was
                shots: best!.made.marks.map((s) => ({
                  ...s,
                  ...(planOf.has(s.shotId) ? { plan: planOf.get(s.shotId)! } : {}),
                  ...(best!.made.kept.includes(s.shotId) ? { kept: true } : {}),
                })),
                pieces: best!.made.pieces,
                set: setHash,
              };
            } catch (err) {
              if (ctx.signal.aborted) throw err;
              const e = toAppError(err);
              // no answer, or a blocking the 3D-Editor refuses: the brief staged alone, in a fresh project
              // (docs/design/previz.md#the-blocking)
              ctx.log.warn(
                { ...log, code: e.code, err: e.message.slice(0, 400) },
                'previz staged without blocking',
              );
              warnings.push(`staged without blocking: ${e.message.slice(0, 300)}`);
              blocking = null;
              await desk.deleteProject(deskProject);
              await desk.createProject(deskProject);
              report = await desk.stageBrief(deskProject, brief);
            }
          }
          warnings.push(...(report.warnings ?? []));
          reportIssues = report.issues ?? [];
        }
        throwIfAborted(ctx.signal);
        const figures = (await desk.stagedBlocking(deskProject)).actors;
        const results = await desk.shotResults(deskProject);
        ctx.progress(0.3, 1, `rendering ${plural(brief.shots.length, 'shot')}`);
        const files = await desk.render(
          deskProject,
          // each cast member and thing in its own plain colour, or grey clay (settings.previz.look)
          { width: brief.width, height: brief.height, look: settings.look ?? 'colour' },
          (done, total) =>
            ctx.progress(0.3 + 0.5 * (total ? done / total : 0), 1, `rendering: ${done} of ${total} frames`),
        );
        const state = await desk.exportState(deskProject);
        const byShot = filesByShot(files);
        const downloads: { shotId: string; clip: Buffer; poster: Buffer | null }[] = [];
        for (const shot of brief.shots) {
          const entry = byShot.get(shot.id);
          if (!entry)
            throw new AppError('desk_failed', `the 3D-Editor rendered no clip for shot ${shot.index + 1}`);
          downloads.push({
            shotId: shot.id,
            clip: await desk.download(entry.clip.url),
            poster: entry.poster ? await desk.download(entry.poster.url) : null,
          });
        }
        return { warnings, blocking, reportIssues, kinds, figures, results, state, downloads };
      },
      ctx.signal,
    );
    ctx.progress(0.85, 1, 'attaching the previz');
    const shots = [...clip.shots].sort(byIndex);
    const shotById = new Map(shots.map((s) => [s.id, s]));
    const resultById = new Map(staged.results.map((r) => [r.shotId, r]));
    // the shots as they are now: a camera changed while the scene staged is kept (stagedCameraPatch)
    const nowById = new Map(((await docsFor(deps, ctx)).clips[clip.id]?.shots ?? []).map((s) => [s.id, s]));
    await deps.media.withTmpDir(async (dir) => {
      for (const d of staged.downloads) {
        throwIfAborted(ctx.signal);
        const shot = shotById.get(d.shotId);
        if (!shot) continue;
        const name = `previz-c${clip.index + 1}-s${shot.index + 1}`;
        const file = join(dir, `${name}.mp4`);
        await writeFile(file, d.clip);
        let poster: string | undefined;
        if (d.poster) {
          poster = join(dir, `${name}.jpg`);
          await writeFile(poster, d.poster);
        }
        const p = await deps.ff.probe(file);
        const probe: Probe = {
          formatName: p.formatName,
          durationSec: p.durationSec,
          hasVideo: p.hasVideo,
          hasAudio: p.hasAudio,
          ...(p.width ? { width: p.width } : {}),
          ...(p.height ? { height: p.height } : {}),
          ...(p.fps ? { fps: p.fps } : {}),
          ...(p.videoCodec ? { videoCodec: p.videoCodec } : {}),
        };
        if (!probe.hasVideo)
          throw new AppError('desk_failed', `the previz clip of ${name} has no video stream`);
        const resource = await deps.services.story.addResource(
          ctx.actor,
          projectId,
          { file, filename: `${name}.mp4`, mime: 'video/mp4' },
          { kind: 'video', role: 'previz', name: `${name}.mp4` },
          { probe, ...(poster ? { poster } : {}) },
        );
        const r = resultById.get(shot.id);
        const camera = r
          ? stagedCameraPatch(
              { lensMm: r.camera.lensMm, move: DeskMoveSchema.nullable().catch(null).parse(r.camera.move) },
              shot.camera,
              nowById.get(shot.id)?.camera,
            )
          : null;
        if (r && !camera)
          ctx.log.info(
            { ...log, shotId: shot.id },
            "previz camera not written back: the shot's camera changed while it staged",
          );
        await deps.services.clips.updateShot(ctx.actor, projectId, clip.id, shot.id, {
          motionReference: { resourceId: resource.id, mode: 'previz' },
          ...(camera ? { camera } : {}),
        });
      }
    });
    const deskState = await deps.services.desk.saveState(ctx.actor, projectId, clip.id, {
      format: staged.state.format,
      version: String(staged.state.version),
      contentType: 'application/octet-stream',
      contentLength: staged.state.bytes.length,
      body: Readable.from(staged.state.bytes),
    });
    // each check once: the shots' own, then the staging report's that no shot gives (the report repeats them)
    const issues: PrevizIssue[] = [];
    const seen = new Set<string>();
    const add = (
      shotId: string | null,
      i: { code: string; severity: 'error' | 'warning'; message: string },
    ) => {
      if (seen.has(i.message)) return;
      seen.add(i.message);
      issues.push({
        shotId,
        severity: i.severity,
        code: i.code.slice(0, 60),
        message: i.message.slice(0, 1000),
      });
    };
    for (const r of staged.results) for (const i of r.issues) add(r.shotId, i);
    for (const i of staged.reportIssues) add(null, i);
    await writePreviz(
      deps,
      ctx,
      clip.id,
      {
        status: 'ready',
        jobId: ctx.job.id,
        deskProject,
        source,
        look: settings.look ?? 'colour',
        subject,
        stateHash: deskState.media.hash,
        blocking: staged.blocking,
        cast: staged.figures
          .filter((f) => brief.cast.some((c) => c.id === f.characterId))
          .map((f) => ({
            castId: f.characterId,
            color: f.color,
            kind: staged.kinds.get(f.characterId) ?? 'person',
          })),
        shots: staged.results.map((r) => ({
          shotId: r.shotId,
          line: (r.line ?? '').slice(0, 2000),
          moves: r.moves ? r.moves.slice(0, 2000) : null,
          planAgrees: r.planAgrees ?? null,
        })),
        issues: issues.slice(0, 200),
        warnings: [...new Set(staged.warnings)].slice(0, 100).map((w) => w.slice(0, 1000)),
        notes,
        stagedAt: new Date().toISOString(),
        error: null,
      },
      `Previz of scene ${clip.index + 1} staged`,
    );
    deps.metrics.previzStagings.inc({ source, outcome: 'staged' });
    deps.metrics.previzStageSeconds.observe({ source }, (performance.now() - started) / 1000);
    ctx.log.info(
      { ...log, shots: staged.downloads.length, issues: issues.length, blocked: !!staged.blocking },
      'previz staged',
    );
    return { shots: staged.downloads.length, issues: issues.length, warnings: staged.warnings.length };
  } catch (err) {
    const e = toAppError(err);
    deps.metrics.previzStagings.inc({ source, outcome: 'failed' });
    ctx.log.warn({ ...log, code: e.code, err: e.message.slice(0, 500) }, 'previz failed');
    // a cancelled staging is recorded too: a previz left `staging` would hold the gate
    const error = ctx.signal.aborted
      ? { code: 'cancelled', message: 'the staging was cancelled' }
      : { code: e.code.slice(0, 60), message: e.message.slice(0, 2000) };
    await writePreviz(
      deps,
      ctx,
      clip.id,
      { status: 'failed', error },
      `The previz of scene ${clip.index + 1} failed`,
    ).catch((werr) =>
      ctx.log.warn({ ...log, err: (werr as Error).message }, 'could not record the failed previz'),
    );
    throw err;
  }
}
