import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type AudioItem,
  type AudioMatchInput,
  bestLag,
  type IsolatedVoice,
  isolationRange,
  loudnessMeasureArgs,
  MATCH_SILENT_LUFS,
  type MatchSkipReason,
  matchGainDb,
  matchPlan,
  parseIntegratedLoudness,
  soundOf,
  type TimelineOp,
  type VideoItem,
} from '@rideo/shared';
import { AppError, invalid, notFound } from '../../errors';
import type { Ffmpeg } from '../../media/ffmpeg';
import { throwIfAborted } from '../../util/abort';
import type { JobContext } from '../queue';
import { docsFor, type HandlerDeps } from './common';

/**
 * `audio.match` (docs/design/audio-editing.md#loudness-matching): each item's sound measured as the soundtrack hears it
 * before its gain (native ffmpeg `ebur128`, audio only, nothing encoded), then one commit of clip gains that bring each
 * item to its target.
 */
export async function audioMatch(deps: HandlerDeps, ctx: JobContext) {
  const input = ctx.job.params as AudioMatchInput;
  const projectId = ctx.job.projectId;
  const log = deps.log.child({ projectId, jobId: ctx.job.id });
  const docs = await docsFor(deps, ctx);
  if (!docs.timeline) throw invalid('the project has no cut yet');
  const plan = matchPlan(docs.timeline, input);
  const skipped: { itemId: string; reason: MatchSkipReason }[] = [...plan.skipped];
  const matched: { itemId: string; lufs: number; gainDb: number; targetLufs: number }[] = [];
  const ops: TimelineOp[] = [];
  for (const [k, { item, targetLufs }] of plan.items.entries()) {
    throwIfAborted(ctx.signal);
    ctx.progress(k, plan.items.length, `measuring ${item.label ?? item.id}`);
    const lufs = await measureLoudness(deps, projectId, item, ctx.signal);
    deps.metrics.postAudio.inc({ op: 'match', outcome: lufs === null ? 'error' : 'ok' });
    if (lufs === null || lufs <= MATCH_SILENT_LUFS) {
      skipped.push({ itemId: item.id, reason: 'silent' });
      continue;
    }
    const gainDb = matchGainDb(lufs, targetLufs);
    const measured = Math.round(lufs * 10) / 10;
    matched.push({ itemId: item.id, lufs: measured, gainDb, targetLufs });
    ops.push({ op: 'set_audio', itemId: item.id, audio: { gainDb, match: { lufs: measured, targetLufs } } });
  }
  if (ops.length) await deps.services.edit.applyOps(ctx.actor, projectId, ops);
  log.info({ matched: matched.length, skipped: skipped.length }, 'loudness matched');
  ctx.progress(plan.items.length, plan.items.length, `matched ${matched.length}`);
  return { items: matched, skipped };
}

/** The integrated loudness (LUFS) of an item's sound before its gain, or null when ffmpeg reports none. */
async function measureLoudness(
  deps: HandlerDeps,
  projectId: string,
  item: VideoItem | AudioItem,
  signal: AbortSignal,
): Promise<number | null> {
  const media = soundOf(item).media;
  const local = await deps.media.localPath(projectId, media);
  // `ebur128` writes its summary at the info level
  const log = await deps.ff.run(loudnessMeasureArgs(item, local), { signal, logLevel: 'info' });
  return parseIntegratedLoudness(log);
}

/**
 * `audio.isolate` (docs/design/audio-editing.md#voice-isolation): the item's source range (the whole take when it lasts
 * a minute or less), cut on the server to MP3, goes to the voice isolator through the proxy; the answer is aligned with
 * the range by cross-correlation, stored, and set as the item's `isolated` voice in one commit.
 */
export async function audioIsolate(deps: HandlerDeps, ctx: JobContext) {
  const { itemId } = ctx.job.params as { itemId: string };
  const projectId = ctx.job.projectId;
  const log = deps.log.child({ projectId, jobId: ctx.job.id });
  if (!deps.sfx)
    throw new AppError('isolation_unavailable', 'no voice isolator is configured (RIDEO_SFX_PROVIDER)');
  const sfx = deps.sfx;
  const docs = await docsFor(deps, ctx);
  const item = docs.timeline?.tracks.flatMap((t) => t.items).find((i) => i.id === itemId);
  if (!item || item.kind === 'text') throw notFound(`item ${itemId} with sound`);
  const media = item.source.media;
  const { from, to } = isolationRange(item);
  try {
    return await deps.media.withTmpDir(async (dir) => {
      ctx.progress(0, 3, 'cutting the sound');
      const local = await deps.media.localPath(projectId, media);
      const range = join(dir, 'range.mp3');
      await deps.ff.run(
        [
          ...['-ss', String(from), '-t', String(to - from), '-i', local],
          ...['-vn', '-ac', '2', '-ar', '48000', '-c:a', 'libmp3lame', '-b:a', '320k', range],
        ],
        { signal: ctx.signal },
      );
      ctx.progress(1, 3, 'isolating the voice');
      const voice = await sfx.isolate({
        audio: await readFile(range),
        filename: 'range.mp3',
        mime: 'audio/mpeg',
        signal: ctx.signal,
      });
      const answer = join(dir, 'voice.mp3');
      await writeFile(answer, voice.audio);
      // An MP3 without its delay header starts a frame late: align the answer with what was sent
      ctx.progress(2, 3, 'aligning the voice');
      const [sent, got] = await Promise.all([
        pcm8k(deps.ff, range, ctx.signal),
        pcm8k(deps.ff, answer, ctx.signal),
      ]);
      const match = bestLag(sent, got, 8000);
      if (!match)
        log.warn({ itemId }, 'the isolated voice did not correlate with its source; kept unshifted');
      const stored = await deps.media.putFile(projectId, answer, {
        kind: 'isolated',
        name: `${item.label ?? 'item'}-voice`,
        mime: voice.mime.startsWith('audio/') ? voice.mime : 'audio/mpeg',
      });
      const isolated: IsolatedVoice = {
        media: stored,
        offset: Math.round((from - (match?.lag ?? 0)) * 1e6) / 1e6,
        model: 'elevenlabs-voice-isolator',
      };
      await deps.services.edit.applyOps(ctx.actor, projectId, [
        { op: 'set_audio', itemId, audio: { isolated } },
      ]);
      deps.metrics.postAudio.inc({ op: 'isolate', outcome: 'ok' });
      log.info(
        {
          itemId,
          seconds: Math.round((to - from) * 10) / 10,
          lag: match?.lag ?? null,
          corr: match?.corr ?? null,
        },
        'voice isolated',
      );
      return { itemId, media: stored.path, offset: isolated.offset, lag: match?.lag ?? null };
    });
  } catch (err) {
    deps.metrics.postAudio.inc({ op: 'isolate', outcome: 'error' });
    throw err;
  }
}

/** A file's sound as 8 kHz mono floats (enough to align two versions of one voice). */
async function pcm8k(ff: Ffmpeg, path: string, signal: AbortSignal): Promise<Float32Array> {
  const proc = ff.spawn(
    ['-loglevel', 'error', '-i', path, '-t', '12', '-f', 'f32le', '-ac', '1', '-ar', '8000', '-'],
    {
      stdout: true,
    },
  );
  const onAbort = () => proc.kill('SIGKILL');
  signal.addEventListener('abort', onAbort, { once: true });
  const chunks: Buffer[] = [];
  proc.stdout!.on('data', (d: Buffer) => chunks.push(d));
  const code = await new Promise<number | null>((r) => proc.on('close', r));
  signal.removeEventListener('abort', onAbort);
  throwIfAborted(signal);
  if (code !== 0) throw new AppError('media_error', `ffmpeg could not decode ${path} (exit ${code})`);
  const buf = Buffer.concat(chunks);
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
}
