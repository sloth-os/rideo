import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  type AudioItem,
  audioSegments,
  type Job,
  parseIntegratedLoudness,
  soundtrackGraph,
  type Timeline,
} from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ff, uploadReady } from '../helpers/media';
import { expectSucceeded, type Stack, startStack } from '../helpers/stack';

/**
 * Audio editing's jobs (docs/design/audio-editing.md): loudness matching measured on the server, voice isolation
 * through the mock's Voice Isolator, the same jobs over REST and MCP, and isolation refused without a provider.
 */
let stack: Stack;
beforeAll(async () => {
  stack = await startStack();
}, 60_000);
afterAll(async () => stack?.stop());

const DIALOGUE = 'trk_voices0000001';

/** An edit project with two dialogue items: the same noise 12 dB apart. */
async function project() {
  const p = await stack.api<{ id: string }>('POST', '/projects', { kind: 'edit', title: 'Levels' });
  const make = async (name: string, volume: number) => {
    const out = join(stack.dataDir, `${p.id}-${name}.wav`);
    await ff.run([
      ...[
        '-y',
        '-f',
        'lavfi',
        '-i',
        'anoisesrc=color=pink:sample_rate=48000:duration=6:amplitude=0.5:seed=7',
      ],
      ...['-af', `volume=${volume}`, out],
    ]);
    return uploadReady(stack, p.id, out, { mime: 'audio/wav', name: `${name}.wav` });
  };
  const loud = await make('loud', 1);
  const quiet = await make('quiet', 0.25);
  await stack.api('POST', `/projects/${p.id}/timeline/ops`, {
    ops: [
      { op: 'add_track', track: { id: DIALOGUE, kind: 'audio', name: 'Voices', role: 'dialogue' } },
      {
        op: 'insert',
        trackId: DIALOGUE,
        item: {
          id: 'itm_loud00000001',
          kind: 'audio',
          source: { type: 'media', media: loud.media },
          start: 0,
          in: 0,
          out: 6,
        },
      },
      {
        op: 'insert',
        trackId: DIALOGUE,
        item: {
          id: 'itm_quiet0000001',
          kind: 'audio',
          source: { type: 'media', media: quiet.media },
          start: 6,
          in: 0,
          out: 6,
        },
      },
    ],
  });
  return p.id;
}

const timelineOf = (pid: string) => stack.api<Timeline>('GET', `/projects/${pid}/timeline`);
const itemOf = (t: Timeline, id: string) =>
  t.tracks.flatMap((x) => x.items).find((i) => i.id === id) as AudioItem;

async function download(pid: string, path: string): Promise<string> {
  const res = await fetch(`${stack.url}/api/projects/${pid}/media/${path}`);
  expect(res.ok).toBe(true);
  const out = join(stack.dataDir, path.replaceAll('/', '_'));
  await writeFile(out, Buffer.from(await res.arrayBuffer()));
  return out;
}

describe('audio editing jobs', () => {
  it('matches loudness: two items 12 dB apart both play at the target', async () => {
    const pid = await project();
    const job = await stack.api<Job>('POST', `/projects/${pid}/timeline/audio/match`, { role: 'dialogue' });
    expect(job).toMatchObject({ kind: 'audio.match', lane: 'media' });
    const done = await stack.waitJob(pid, job.id, 60_000);
    expectSucceeded(done);
    const result = done.result as {
      items: { itemId: string; lufs: number; gainDb: number }[];
      skipped: unknown[];
    };
    expect(result.items.map((x) => x.itemId).sort()).toEqual(['itm_loud00000001', 'itm_quiet0000001']);
    const [loud, quiet] = ['itm_loud00000001', 'itm_quiet0000001'].map(
      (id) => result.items.find((x) => x.itemId === id)!,
    );
    expect(loud!.lufs - quiet!.lufs).toBeCloseTo(12.04, 0);
    expect(quiet!.gainDb - loud!.gainDb).toBeCloseTo(12, 0);
    const t = await timelineOf(pid);
    expect(itemOf(t, 'itm_loud00000001').audio).toEqual({
      gainDb: loud!.gainDb,
      match: { lufs: loud!.lufs, targetLufs: -23 },
    });
    // rendered by the shared graph, each item now measures at −23 LUFS
    const files: Record<string, string> = {};
    for (const s of audioSegments(t)) files[s.media.hash] = await download(pid, s.media.path);
    for (const [from, to] of [
      [0, 6],
      [6, 12],
    ] as const) {
      const out = join(stack.dataDir, `${pid}-matched-${from}.wav`);
      await ff.run([...soundtrackGraph(t, { inputPath: (m) => files[m.hash]! }).args, out]);
      const log = await ff.run(
        [
          '-hide_banner',
          '-nostats',
          '-ss',
          String(from + 0.5),
          '-t',
          String(to - from - 1),
          '-i',
          out,
          '-af',
          'ebur128',
          '-f',
          'null',
          '-',
        ],
        { logLevel: 'info' },
      );
      expect(Math.abs(parseIntegratedLoudness(log)! + 23)).toBeLessThan(0.5);
    }
    // a second match measures the sound before its gain: the same gains
    const again = await stack.waitJob(
      pid,
      (
        await stack.api<Job>('POST', `/projects/${pid}/timeline/audio/match`, {
          itemIds: ['itm_loud00000001'],
          targetLufs: -20,
        })
      ).id,
    );
    expectSucceeded(again);
    expect(
      (await timelineOf(pid)).tracks.flatMap((x) => x.items).find((i) => i.id === 'itm_loud00000001'),
    ).toMatchObject({
      audio: { gainDb: Math.round((loud!.gainDb + 3) * 10) / 10, match: { targetLufs: -20 } },
    });
    // nothing to match
    await expect(
      stack.api('POST', `/projects/${pid}/timeline/audio/match`, { role: 'effects' }),
    ).rejects.toMatchObject({ status: 422, body: { code: 'validation_error' } });
  }, 120_000);

  it('isolates a voice through the gateway, aligned, and plays it in place of the sound', async () => {
    const pid = await project();
    const job = await stack.api<Job>('POST', `/projects/${pid}/timeline/items/itm_loud00000001/isolate`);
    expect(job).toMatchObject({ kind: 'audio.isolate', lane: 'music' });
    const done = await stack.waitJob(pid, job.id, 60_000);
    expectSucceeded(done);
    // the mock answers 25 ms late: the offset puts the voice back on the source
    const result = done.result as { offset: number; lag: number; media: string };
    expect(result.lag).toBeCloseTo(0.025, 2);
    const t = await timelineOf(pid);
    const iso = itemOf(t, 'itm_loud00000001').audio!.isolated!;
    expect(iso.media.path).toMatch(/^media\/isolated\/.+-voice-[0-9a-f]{12}\.mp3$/);
    expect(Math.abs(iso.offset + 0.025)).toBeLessThan(0.002);
    expect(iso.model).toBe('elevenlabs-voice-isolator');
    const seg = audioSegments(t).find((s) => s.itemId === 'itm_loud00000001')!;
    expect([seg.isolated, seg.media.hash]).toEqual([true, iso.media.hash]);
    // Use the original: the isolated voice goes
    await stack.api('POST', `/projects/${pid}/timeline/ops`, {
      ops: [{ op: 'set_audio', itemId: 'itm_loud00000001', audio: { isolated: null } }],
    });
    expect(itemOf(await timelineOf(pid), 'itm_loud00000001').audio).toBeUndefined();
    // an item that is not there
    await expect(
      stack.api('POST', `/projects/${pid}/timeline/items/itm_nothere000001/isolate`),
    ).rejects.toMatchObject({ status: 404 });
  }, 120_000);

  it('starts the same jobs over MCP, and takes set_audio in timeline_apply', async () => {
    const pid = await project();
    const client = new Client({ name: 'Claude Code', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${stack.url}/mcp`)));
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args });
        return { error: !!r.isError, body: JSON.parse((r.content as { text: string }[])[0]!.text) };
      };
      const applied = await call('timeline_apply', {
        projectId: pid,
        ops: [
          {
            op: 'set_audio',
            itemId: 'itm_quiet0000001',
            audio: { pan: -0.5, eq: [{ type: 'highpass', freq: 90 }] },
          },
        ],
      });
      expect(applied.error).toBe(false);
      expect(itemOf(await timelineOf(pid), 'itm_quiet0000001').audio).toEqual({
        pan: -0.5,
        eq: [{ type: 'highpass', freq: 90 }],
      });
      const match = await call('audio_match', { projectId: pid, itemIds: ['itm_quiet0000001'] });
      expect(match.body).toMatchObject({ kind: 'audio.match' });
      expectSucceeded(await stack.waitJob(pid, match.body.id, 60_000));
      const isolate = await call('audio_isolate', { projectId: pid, itemId: 'itm_quiet0000001' });
      expect(isolate.body).toMatchObject({ kind: 'audio.isolate' });
      expectSucceeded(await stack.waitJob(pid, isolate.body.id, 60_000));
      const audio = itemOf(await timelineOf(pid), 'itm_quiet0000001').audio!;
      expect(audio).toMatchObject({ pan: -0.5, match: { targetLufs: -23 } });
      expect(audio.isolated?.media.path).toMatch(/^media\/isolated\//);
    } finally {
      await client.close();
    }
  }, 120_000);

  it('refuses isolation without a sound-effects provider', async () => {
    const plain = await startStack({ gw: stack.gw, env: { RIDEO_SFX_PROVIDER: 'off' } });
    try {
      const p = await plain.api<{ id: string }>('POST', '/projects', { kind: 'edit', title: 'Quiet' });
      await expect(
        plain.api('POST', `/projects/${p.id}/timeline/items/itm_any000000001/isolate`),
      ).rejects.toMatchObject({ status: 422, body: { code: 'isolation_unavailable' } });
      expect((await plain.api<any>('GET', '/config')).features.isolation).toBeNull();
      expect((await stack.api<any>('GET', '/config')).features.isolation).toEqual({ provider: 'elevenlabs' });
    } finally {
      await plain.stop();
    }
  }, 60_000);
});
