import { join } from 'node:path';
import {
  type CastBox,
  type Character,
  type ClipMaster,
  type CoverageShot,
  compactIdentity,
  LOCATE_PICTURE,
  musicStretches,
  type NormBox,
  orderedShotCharacters,
  orderedShotElements,
  type PlannedCover,
  type ProjectSettings,
  planCoverage,
  type Shot,
  soundFloor,
  soundIslands,
  type TakeCast,
  type TakeCover,
  type TakeSound,
  voicePhrase,
} from '@rideo/shared';
import { takeClip } from '../../consistency/sound';
import { takeCoverOf } from '../../domain/clips';
import { AppError, notFound } from '../../errors';
import { cutCover, locateFrame, soundLevels } from '../../media/coverage';
import type { ProbeResult } from '../../media/ffmpeg';
import { throwIfAborted } from '../../util/abort';
import { Semaphore } from '../../util/mutex';
import type { JobContext } from '../queue';
import { docsFor, type HandlerDeps } from './common';
import { swapInCut } from './shot';
import { commitTake, finishTake } from './take-finish';

/**
 * Coverage (docs/design/coverage.md): what is read from a master take, the editor step's covers and the cut of a
 * shot's take. Shared by `shot.group`, which makes the take, and `shot.recut`, which cuts a shot from it again.
 */

/** A frame of the take is located this often. */
export const LOCATE_STEP_SEC = 0.5;
/** At most this many frames of a take are located: a longer take is located less often. */
const LOCATE_MAX_FRAMES = 240;
/** Frames located at the same time. */
const LOCATE_AT_ONCE = 4;
/** How many times a voiced take is heard. */
export const HEARINGS = 2;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** A box of the square locating picture as a box of the frame, in fractions; null when it is not a box. */
function normBox(box: readonly number[] | null | undefined, width: number, height: number): NormBox | null {
  if (box?.length !== 4 || box.some((v) => !Number.isFinite(v))) return null;
  // The frame's longer side fills the picture's side
  const k = LOCATE_PICTURE / Math.max(width, height);
  const [fw, fh] = [width * k, height * k];
  const x0 = clamp01(Math.min(box[0]!, box[2]!) / fw);
  const x1 = clamp01(Math.max(box[0]!, box[2]!) / fw);
  const y0 = clamp01(Math.min(box[1]!, box[3]!) / fh);
  const y1 = clamp01(Math.max(box[1]!, box[3]!) / fh);
  return x1 - x0 < 0.004 || y1 - y0 < 0.004 ? null : [x0, y0, x1, y1];
}

/** A name as the model returns it ("Sammy: the panda in blue") matched to one of the cast. */
function characterOf(name: string, cast: Character[]): Character | undefined {
  const n = name.split(':')[0]!.trim().toLowerCase();
  return n
    ? (cast.find((c) => c.name.trim().toLowerCase() === n) ??
        cast.find((c) => n.includes(c.name.trim().toLowerCase())))
    : undefined;
}

/** Where the cast is over a take (docs/design/coverage.md#where-everyone-is); null without a vision model. */
export async function locateTake(
  deps: HandlerDeps,
  ctx: JobContext,
  input: { raw: string; probe: ProbeResult; dir: string; name: string; cast: Character[]; cuts: number[] },
): Promise<TakeCast | null> {
  const { raw, probe, cast } = input;
  const [width, height] = [probe.width ?? 0, probe.height ?? 0];
  if (!cast.length || !width || !height || !probe.durationSec) return null;
  const stepSec = Math.max(LOCATE_STEP_SEC, probe.durationSec / LOCATE_MAX_FRAMES);
  const times: number[] = [];
  for (let t = 0; t < probe.durationSec - 0.02; t += stepSec) times.push(Math.round(t * 1000) / 1000);
  const looks = cast.map((c) => ({ name: c.name, look: compactIdentity(c).replace(/^[^:]*:\s*/, '') }));
  const gate = new Semaphore(LOCATE_AT_ONCE);
  let failed = 0;
  let done = 0;
  const frames = await Promise.all(
    times.map(async (t, k) => {
      await gate.acquire();
      try {
        throwIfAborted(ctx.signal);
        const picture = await locateFrame(
          deps.ff,
          raw,
          t,
          join(input.dir, `${input.name}-locate-${k}.png`),
          ctx.signal,
        );
        const out = await deps.llm.locateCast({ cast: looks, picture: LOCATE_PICTURE }, picture, ctx.signal);
        const found: Record<string, CastBox> = {};
        for (const c of out.characters) {
          const who = characterOf(c.name, cast);
          const body = normBox(c.body, width, height);
          if (!who || !body || found[who.id]) continue;
          found[who.id] = { body, head: normBox(c.head, width, height) };
        }
        return { t, cast: found };
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        failed++;
        return null;
      } finally {
        gate.release();
        done++;
        if (done % 8 === 0)
          ctx.progress(0.82 + (0.04 * done) / times.length, 1, `locating the cast ${done}/${times.length}`);
      }
    }),
  );
  return {
    stepSec,
    frames: frames.filter((f) => f !== null),
    cuts: input.cuts,
    failed,
    model: deps.llm.vision.model ?? null,
    at: new Date().toISOString(),
  };
}

/**
 * The sound of a take (docs/design/coverage.md#where-the-take-is-loud): its islands and floor, and, when it carries
 * the model's own voices and the studio can hear, its lines with their times and where music is heard. Null for a
 * take without sound.
 */
export async function hearTake(
  deps: HandlerDeps,
  ctx: JobContext,
  input: { raw: string; probe: ProbeResult; dir: string; name: string; cast: Character[]; voiced: boolean },
): Promise<TakeSound | null> {
  const { raw, probe, cast } = input;
  if (!probe.hasAudio) return null;
  const levels = await soundLevels(deps.ff, raw, ctx.signal);
  const islands = soundIslands(levels);
  const sound: TakeSound = {
    islands,
    floorDb: soundFloor(levels, islands),
    lines: [],
    music: [],
    hearings: 0,
    model: null,
    at: new Date().toISOString(),
  };
  if (!input.voiced || !deps.llm.omni) return sound;
  const clip = await takeClip(deps.ff, raw, join(input.dir, `${input.name}-hear.mp4`), ctx.signal);
  const who = cast.map((c) => ({ name: c.name, voice: voicePhrase(c) }));
  const heard = (
    await Promise.all(
      Array.from({ length: HEARINGS }, () =>
        deps.llm.hearTake({ cast: who, durationSec: probe.durationSec }, clip, ctx.signal).catch((err) => {
          if (ctx.signal.aborted) throw err;
          ctx.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'the take was not heard');
          return null;
        }),
      ),
    )
  ).filter((h) => h !== null);
  if (!heard.length) return sound;
  // The hearing with the most lines: a line missed by one hearing is still a line
  const fullest = heard.reduce((a, b) => (b.lines.length > a.lines.length ? b : a));
  return {
    ...sound,
    lines: fullest.lines
      .filter((l) => l.text.trim() && l.end >= l.start)
      .map((l) => ({
        characterId: characterOf(l.who, cast)?.id ?? null,
        text: l.text.trim(),
        start: Math.min(l.start, probe.durationSec),
        end: Math.min(l.end, probe.durationSec),
      })),
    music: musicStretches(
      heard.map((h) =>
        h.music.present ? h.music.stretches.map((s) => [s.start, s.end] as [number, number]) : [],
      ),
      probe.durationSec,
    ),
    hearings: heard.length,
    model: deps.llm.omni.model ?? null,
  };
}

/** A shot as the editor step reads it. */
export function coverageShot(shot: Shot): CoverageShot {
  return {
    id: shot.id,
    durationSec: shot.durationSec,
    characterIds: shot.characterIds,
    framing: shot.camera.framing,
    movement: shot.camera.movement,
    lines: shot.dialogue
      .filter((d) => d.line.trim())
      .map((d) => ({ characterId: d.characterId, text: d.line })),
  };
}

/** The editor step for a group of shots on a master take (docs/design/coverage.md#the-editor-step). */
export function coversOf(
  shots: Shot[],
  master: Pick<ClipMaster, 'cast' | 'sound'>,
  take: { durationSec: number; width: number; height: number },
  settings: ProjectSettings,
  characters: Record<string, Character>,
): PlannedCover[] {
  return planCoverage({
    shots: shots.map(coverageShot),
    take,
    film: settings.resolution,
    cast: master.cast,
    sound: master.sound,
    settings: settings.coverage,
    names: Object.fromEntries(Object.values(characters).map((c) => [c.id, c.name])),
  });
}

/** What a take keeps of its cover. */
export function takeCover(masterId: string, cover: PlannedCover): TakeCover {
  return takeCoverOf(masterId, cover);
}

/** Cuts a shot's take from a master file through its cover (docs/design/coverage.md#the-cut). */
export function cutShot(
  deps: HandlerDeps,
  ctx: JobContext,
  input: {
    master: string;
    out: string;
    cover: Pick<PlannedCover, 'in' | 'out' | 'window'>;
    take: { width: number; height: number; fps?: number };
    settings: ProjectSettings;
    sound: boolean;
  },
): Promise<void> {
  return cutCover(
    deps.ff,
    {
      master: input.master,
      out: input.out,
      in: input.cover.in,
      outSec: input.cover.out,
      window: input.cover.window,
      take: input.take,
      film: input.settings.resolution,
      fps: input.settings.fps,
      sharpen: input.settings.coverage.sharpen,
      sound: input.sound,
    },
    ctx.signal,
  );
}

/**
 * `shot.recut` (docs/design/coverage.md#cutting-a-shot-again): a shot's take cut again from its scene's master take
 * through another cover. No generation: the same performance, so the take keeps the checks of the take it replaces;
 * it is finished like any take and becomes the shot's take, in the cut too.
 */
export async function shotRecut(deps: HandlerDeps, ctx: JobContext) {
  const { clipId, shotId, takeId, cover } = ctx.job.params as {
    clipId: string;
    shotId: string;
    takeId: string;
    cover: TakeCover;
  };
  const projectId = ctx.job.projectId;
  const docs = await docsFor(deps, ctx);
  const clip = docs.clips[clipId];
  if (!clip) throw notFound(`clip ${clipId}`);
  const shot = clip.shots.find((s) => s.id === shotId);
  if (!shot) throw notFound(`shot ${shotId}`);
  const existing = shot.takes.find((t) => t.jobId === ctx.job.id);
  if (existing) return { takeId: existing.id, reused: true };
  const parent = shot.takes.find((t) => t.id === takeId);
  const master = clip.masters.find((m) => m.id === cover.masterId);
  if (!parent || !master) throw new AppError('coverage_no_master', "the shot's master take is gone");
  const settings = docs.project.settings;
  const name = `c${clip.index + 1}-s${shot.index + 1}-recut`;
  return deps.media.withTmpDir(async (dir) => {
    ctx.progress(0.2, 1, 'cutting the shot from its master take');
    const local = join(dir, `${name}.mp4`);
    const source = await deps.media.localPath(projectId, master.video);
    await cutShot(deps, ctx, {
      master: source,
      out: local,
      cover,
      take: {
        width: master.video.width ?? settings.resolution.width,
        height: master.video.height ?? settings.resolution.height,
      },
      settings,
      // the cut keeps the master's sound when the takes carry the model's own voices
      sound: master.video.hasAudio === true && parent.video?.hasAudio === true,
    });
    const done = await finishTake(deps, ctx, {
      local,
      frames: [],
      dir,
      name,
      title: docs.project.title,
      clipId,
      shotId,
      models: { videoModel: parent.request.videoModel },
      report: parent.consistency,
      keyframe: null,
      fallbackDurationSec: cover.out - cover.in,
    });
    const characters = orderedShotCharacters(shot, docs.characters);
    const take = await commitTake(deps, ctx, clipId, shotId, {
      id: done.takeId,
      keyframe: null,
      video: done.video,
      lastFrame: done.lastFrame,
      // the same performance: what the checks said of the take it replaces still holds
      report: {
        ...parent.consistency,
        note: 'cut again from the master take: checked as the take it replaces',
      },
      request: { ...parent.request, durationSec: done.video.durationSec ?? cover.out - cover.in },
      taskIds: parent.gatewayTaskIds,
      watermarkId: done.watermarkId,
      contentCredentials: done.contentCredentials,
      characters,
      elements: orderedShotElements(shot, docs.elements),
      audio: parent.audio,
      variation: 0,
      derivedFrom: { takeId: parent.id, op: 'recut' },
      cover,
      select: true,
    });
    await swapInCut(deps, ctx, clipId, shotId, take);
    deps.metrics.coverageRecuts.inc({ outcome: 'cut' });
    if (cover.framing.some((i) => i.what === 'sliced' || i.what === 'headcut'))
      deps.metrics.coverageCutFigures.inc();
    ctx.log.info(
      {
        clipId,
        shotId,
        masterId: master.id,
        takeId: take.id,
        in: cover.in,
        out: cover.out,
        rows: cover.rows,
      },
      'cut the shot again from its master take',
    );
    return { takeId: take.id, rows: cover.rows, cuts: cover.framing.length };
  });
}
