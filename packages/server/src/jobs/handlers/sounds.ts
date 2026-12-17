import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type AudioItem,
  audioSegments,
  designHash,
  isStillMedia,
  itemEnd,
  type MediaRef,
  type ProjectDocs,
  primaryTrack,
  type SoundDesign,
  type SoundReview,
  type SoundReviewInput,
  sanitizeEdits,
  soundOverall,
  soundReviewInput,
  soundtrackGraph,
  sourceTimeAt,
  type Timeline,
  timelineDuration,
  type VideoItem,
} from '@rideo/shared';
import { notFound } from '../../errors';
import { throwIfAborted } from '../../util/abort';
import type { JobContext } from '../queue';
import { commitAs, docsFor, type HandlerDeps } from './common';

/** Seconds of the cut either side of the sound in its review clip. */
const CLIP_PAD = 1;
const W = 640;
const H = 360;
const FPS = 24;

const clamp10 = (v: number | undefined) =>
  Math.round(Math.min(10, Math.max(0, Number.isFinite(v) ? v! : 0)) * 10) / 10;

/** The item that plays a sound's bounce: the one named, else the first placement. */
function placedItem(t: Timeline | null, sound: SoundDesign, itemId?: string): AudioItem | null {
  if (!t || !sound.bounce) return null;
  const items = t.tracks
    .filter((tr) => tr.kind === 'audio')
    .flatMap((tr) => tr.items as AudioItem[])
    .filter((i) => i.source.type === 'media' && i.source.resourceId === sound.bounce!.resourceId)
    .sort((a, b) => a.start - b.start);
  return (itemId ? items.find((i) => i.id === itemId) : items[0]) ?? null;
}

/** The shot under a time of the cut, when a take plays there. */
function shotAt(
  docs: ProjectDocs,
  t: Timeline,
  time: number,
): { description: string; action: string } | null {
  const item = (primaryTrack(t).items as VideoItem[]).find((i) => time >= i.start && time < itemEnd(i));
  if (item?.source.type !== 'take') return null;
  const src = item.source;
  const shot = docs.clips[src.clipId]?.shots.find((s) => s.id === src.shotId);
  return shot ? { description: shot.description, action: shot.action } : null;
}

/**
 * The review clip (docs/design/sound-design.md#review-by-the-audio-visual-model-and-re-edit): the primary items'
 * pictures under the window joined at 480p (black where none plays), with the cut's soundtrack over the window from the
 * shared graph, as one small MP4.
 */
async function sceneClip(
  deps: HandlerDeps,
  projectId: string,
  t: Timeline,
  win: { start: number; end: number },
  dir: string,
  signal: AbortSignal,
): Promise<Buffer> {
  const dur = win.end - win.start;
  const local = new Map<string, string>();
  const resolve = async (m: MediaRef) => {
    if (!local.has(m.hash)) local.set(m.hash, await deps.media.localPath(projectId, m));
    return local.get(m.hash)!;
  };
  // The sound: the cut's soundtrack over the window
  for (const s of audioSegments(t))
    if (s.end > win.start && s.start < win.end && s.media.hasAudio !== false) await resolve(s.media);
  const g = soundtrackGraph(t, { inputPath: (m) => local.get(m.hash)!, window: win });
  const wav = join(dir, 'sound.wav');
  await deps.ff.run([...g.args, '-c:a', 'pcm_s16le', '-ar', '48000', wav], { signal });
  // The picture: each primary item's part of the window, black between them
  const pieces: { args: string[]; speed: number; len: number }[] = [];
  let cursor = win.start;
  const items = (primaryTrack(t).items as VideoItem[]).filter(
    (i) => itemEnd(i) > win.start && i.start < win.end,
  );
  const black = (len: number) => ({
    args: ['-f', 'lavfi', '-t', len.toFixed(3), '-i', `color=black:s=${W}x${H}:r=${FPS}`],
    speed: 1,
    len,
  });
  for (const item of items) {
    const a = Math.max(win.start, item.start, cursor);
    const b = Math.min(win.end, itemEnd(item));
    if (b - a < 0.02) continue;
    if (a - cursor > 0.02) pieces.push(black(a - cursor));
    const path = await resolve(item.source.media);
    if (isStillMedia(item.source.media))
      pieces.push({ args: ['-loop', '1', '-t', (b - a).toFixed(3), '-i', path], speed: 1, len: b - a });
    else {
      const s0 = item.freeze ? item.in : sourceTimeAt(item, a);
      const speed = item.freeze ? 1 : item.speed;
      pieces.push({
        args: ['-ss', s0.toFixed(3), '-t', ((b - a) * speed + 0.1).toFixed(3), '-i', path],
        speed,
        len: b - a,
      });
    }
    cursor = b;
  }
  if (win.end - cursor > 0.02) pieces.push(black(win.end - cursor));
  const chains = pieces.map(
    (p, k) =>
      `[${k}:v]setpts=(PTS-STARTPTS)/${p.speed},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS},trim=duration=${p.len.toFixed(3)},setpts=PTS-STARTPTS,format=yuv420p[v${k}]`,
  );
  const pic = join(dir, 'picture.mp4');
  await deps.ff.run(
    [
      ...pieces.flatMap((p) => p.args),
      '-filter_complex',
      `${chains.join(';')};${pieces.map((_, k) => `[v${k}]`).join('')}concat=n=${pieces.length}:v=1:a=0[vout]`,
      ...[
        '-map',
        '[vout]',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '30',
        '-pix_fmt',
        'yuv420p',
        pic,
      ],
    ],
    { signal },
  );
  const out = join(dir, 'clip.mp4');
  await deps.ff.run(
    [
      ...['-i', pic, '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy'],
      ...['-c:a', 'aac', '-b:a', '96k', '-ac', '1', '-t', dur.toFixed(3), '-movflags', '+faststart', out],
    ],
    { signal },
  );
  return readFile(out);
}

/** The sound alone over black, when it plays nowhere in the cut. */
async function aloneClip(
  deps: HandlerDeps,
  projectId: string,
  sound: SoundDesign,
  dir: string,
  signal: AbortSignal,
) {
  const wav = join(dir, 'sound.wav');
  await writeFile(wav, await deps.services.sounds.render(projectId, sound));
  const out = join(dir, 'clip.mp4');
  await deps.ff.run(
    [
      ...[
        '-f',
        'lavfi',
        '-i',
        `color=black:s=${W}x${H}:r=${FPS}`,
        '-i',
        wav,
        '-t',
        sound.durationSec.toFixed(3),
      ],
      ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '32', '-pix_fmt', 'yuv420p'],
      ...['-c:a', 'aac', '-b:a', '96k', '-ac', '1', '-movflags', '+faststart', out],
    ],
    { signal },
  );
  return readFile(out);
}

/**
 * One review: the sound heard where it plays (bounced first when its bounce is older than its design, so the model
 * hears the design), scored, its edits checked against the design, kept in the sound.
 */
async function reviewOnce(
  deps: HandlerDeps,
  ctx: JobContext,
  soundId: string,
  itemId?: string,
): Promise<SoundReview> {
  const projectId = ctx.job.projectId;
  let docs = await docsFor(deps, ctx);
  let sound = docs.sounds[soundId];
  if (!sound) throw notFound(`sound ${soundId}`);
  if (sound.bounce && sound.bounce.designHash !== designHash(sound) && placedItem(docs.timeline, sound)) {
    await deps.services.sounds.bounce(ctx.actor, projectId, soundId);
    docs = await docsFor(deps, ctx);
    sound = docs.sounds[soundId]!;
  }
  const hash = designHash(sound);
  const t = docs.timeline;
  const item = placedItem(t, sound, itemId);
  return deps.media.withTmpDir(async (dir) => {
    let video: Buffer;
    let placement: SoundReviewInput['placement'] = null;
    if (item && t) {
      const start = Math.max(0, item.start - CLIP_PAD);
      const end = Math.min(Math.max(timelineDuration(t), itemEnd(item)), itemEnd(item) + CLIP_PAD);
      video = await sceneClip(deps, projectId, t, { start, end }, dir, ctx.signal);
      placement = { at: item.start, videoAt: item.start - start, shot: shotAt(docs, t, item.start) };
    } else video = await aloneClip(deps, projectId, sound, dir, ctx.signal);
    throwIfAborted(ctx.signal);
    const out = await deps.llm.reviewSound(soundReviewInput(sound, placement), video, ctx.signal);
    const scores = {
      fit: clamp10(out.scores.fit),
      sync: clamp10(out.scores.sync),
      realism: clamp10(out.scores.realism),
      mix: clamp10(out.scores.mix),
    };
    const review: SoundReview = {
      id: `rvw${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
      at: new Date().toISOString(),
      model: null,
      itemId: item?.id ?? null,
      designHash: hash,
      scores,
      overall: soundOverall(scores),
      summary: out.summary.slice(0, 2000),
      issues: out.issues.slice(0, 20).map((i) => ({
        at: Number.isFinite(i.at) ? (i.at as number) : null,
        title: i.title.slice(0, 200),
        detail: i.detail.slice(0, 1000),
      })),
      edits: sanitizeEdits(sound!, out.edits),
    };
    await commitAs(
      deps,
      ctx,
      (tx) => {
        const cur = tx.require<SoundDesign>(`sounds/${soundId}.json`, `sound ${soundId}`);
        tx.set(`sounds/${soundId}.json`, { ...cur, reviews: [review, ...cur.reviews].slice(0, 5) });
      },
      `Review sound ${sound!.name}: ${review.overall}/10`,
      { soundId },
    );
    deps.metrics.sounds.inc({ op: 'review', outcome: 'ok' });
    deps.log.info(
      {
        projectId,
        jobId: ctx.job.id,
        soundId,
        overall: review.overall,
        edits: review.edits.length,
        placed: !!item,
      },
      'sound reviewed',
    );
    return review;
  });
}

/** `sound.review`: the audio-visual model watches the sound in its shot and proposes edits. */
export async function soundReview(deps: HandlerDeps, ctx: JobContext) {
  const { soundId, itemId } = ctx.job.params as { soundId: string; itemId?: string };
  ctx.progress(0, 1, 'watching the sound in its shot');
  const review = await reviewOnce(deps, ctx, soundId, itemId);
  return { soundId, reviewId: review.id, overall: review.overall, edits: review.edits.length };
}

/**
 * `sound.refine`: review, apply every edit, bounce on the server (updating the cut), until the mean score reaches the
 * target or after the rounds. Each step is its own commit.
 */
export async function soundRefine(deps: HandlerDeps, ctx: JobContext) {
  const {
    soundId,
    itemId,
    rounds = 2,
    target = 8,
  } = ctx.job.params as {
    soundId: string;
    itemId?: string;
    rounds?: number;
    target?: number;
  };
  const projectId = ctx.job.projectId;
  const done: { round: number; overall: number; edits: number }[] = [];
  for (let r = 1; r <= rounds; r++) {
    throwIfAborted(ctx.signal);
    ctx.progress(r - 1, rounds, `round ${r}: reviewing`);
    const review = await reviewOnce(deps, ctx, soundId, itemId);
    done.push({ round: r, overall: review.overall, edits: review.edits.length });
    if (review.overall >= target) {
      deps.metrics.sounds.inc({ op: 'refine', outcome: 'passed' });
      return { soundId, passed: true, overall: review.overall, rounds: done };
    }
    if (r === rounds || !review.edits.length) break;
    ctx.progress(r - 0.5, rounds, `round ${r}: applying ${review.edits.length} edits`);
    await deps.services.sounds.applyEdits(ctx.actor, projectId, soundId, { reviewId: review.id });
    const sound = (await docsFor(deps, ctx)).sounds[soundId]!;
    if (sound.bounce) await deps.services.sounds.bounce(ctx.actor, projectId, soundId);
  }
  deps.metrics.sounds.inc({ op: 'refine', outcome: 'below' });
  return { soundId, passed: false, overall: done.at(-1)?.overall ?? 0, rounds: done };
}
