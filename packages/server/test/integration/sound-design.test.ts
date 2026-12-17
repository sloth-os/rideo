import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  type AudioItem,
  designHash,
  encodeWav,
  type Job,
  type Resource,
  renderSound,
  type SoundDesign,
  type Timeline,
} from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeFootage, uploadReady } from '../helpers/media';
import { expectSucceeded, type Stack, startStack } from '../helpers/stack';

/**
 * Sound design on the server (docs/design/sound-design.md): sounds as documents, bounces from the tab and from the
 * server onto one file, placements updated, the audio-visual model's review and its edits, refine, and MCP.
 */
let stack: Stack;
beforeAll(async () => {
  // the reviews are heard by the audio-visual model
  stack = await startStack({ env: { RIDEO_OMNI_MODEL: 'mock-omni' } });
}, 60_000);
afterAll(async () => stack?.stop());

/** An edit project whose cut has footage on its picture track. */
async function project(): Promise<string> {
  const p = await stack.api<{ id: string }>('POST', '/projects', { kind: 'edit', title: 'Sounds' });
  const footage = await uploadReady(stack, p.id, await makeFootage(stack.dataDir), {
    mime: 'video/mp4',
    name: 'footage.mp4',
  });
  const video = (await stack.api<Timeline>('GET', `/projects/${p.id}/timeline`)).tracks[0]!.id;
  await stack.api('POST', `/projects/${p.id}/timeline/ops`, {
    ops: [
      {
        op: 'insert',
        trackId: video,
        item: { kind: 'video', source: { type: 'media', media: footage.media }, in: 0, out: 8 },
      },
    ],
  });
  return p.id;
}

const sounds = (pid: string) => `/projects/${pid}/sounds`;
const getSound = (pid: string, id: string) => stack.api<SoundDesign>('GET', `${sounds(pid)}/${id}`);
const timelineOf = (pid: string) => stack.api<Timeline>('GET', `/projects/${pid}/timeline`);
const effects = async (pid: string) =>
  ((await timelineOf(pid)).tracks.find((t) => t.name === 'Effects')?.items ?? []) as AudioItem[];

/** What a tab uploads: the design rendered by the shared engine, as WAV, with its hash. */
function tabBounce(design: SoundDesign): FormData {
  const { left, right } = renderSound(design, { sampleRate: 48_000 });
  const form = new FormData();
  form.set('designHash', designHash(design));
  form.set('file', new Blob([encodeWav(left, right, 48_000)], { type: 'audio/wav' }), 'bounce.wav');
  return form;
}

describe('sound design', () => {
  it('keeps sounds as documents, from presets or full designs, and refuses what the schema does not take', async () => {
    const pid = await project();
    const catalog = await stack.api<any>('GET', '/sounds/catalog');
    expect(catalog.sources).toHaveLength(16);
    expect(catalog.sources.find((s: any) => s.kind === 'engine').params.map((p: any) => p.key)).toContain(
      'rpm',
    );
    expect(catalog.presets.map((p: any) => p.id)).toContain('campfire');
    const hit = await stack.api<SoundDesign>('POST', sounds(pid), { preset: 'wood_hit' });
    expect(hit).toMatchObject({ name: 'A wooden hit', bounce: null, reviews: [] });
    expect(hit.layers[0]!.source.kind).toBe('impact');
    // an offline tab keeps the id it gave
    const mine = await stack.api<SoundDesign>('POST', sounds(pid), {
      id: 'snd_0000000000offln',
      preset: 'breeze',
    });
    expect(mine.id).toBe('snd_0000000000offln');
    const updated = await stack.api<SoundDesign>('PUT', `${sounds(pid)}/${hit.id}`, {
      design: {
        ...hit,
        name: 'Knock',
        layers: [{ ...hit.layers[0]!, source: { ...hit.layers[0]!.source, material: 'metal' } }],
      },
    });
    expect(updated.name).toBe('Knock');
    expect(updated.layers[0]!.source.material).toBe('metal');
    expect((await stack.api<SoundDesign[]>('GET', sounds(pid))).map((s) => s.id)).toEqual([hit.id, mine.id]);
    await expect(
      stack.api('PUT', `${sounds(pid)}/${hit.id}`, {
        design: { ...hit, layers: [{ ...hit.layers[0]!, source: { kind: 'engine', rpm: 99999 } }] },
      }),
    ).rejects.toMatchObject({ status: 422, body: { code: 'validation_error' } });
    await stack.api('DELETE', `${sounds(pid)}/${mine.id}`);
    await expect(getSound(pid, mine.id)).rejects.toMatchObject({ status: 404 });
  });

  it('bounces from the tab and from the server onto one file, places it and updates its placements', async () => {
    const pid = await project();
    const sound = await stack.api<SoundDesign>('POST', sounds(pid), { preset: 'sword_whoosh' });
    // a bounce of another version is refused
    const stale = tabBounce({ ...sound, seed: sound.seed + 1 });
    await expect(stack.api('POST', `${sounds(pid)}/${sound.id}/bounce`, stale)).rejects.toMatchObject({
      status: 422,
    });
    const fromTab = await stack.api<{ sound: SoundDesign; resource: Resource }>(
      'POST',
      `${sounds(pid)}/${sound.id}/bounce`,
      tabBounce(sound),
    );
    expect(fromTab.resource).toMatchObject({
      kind: 'audio',
      role: 'sfx',
      origin: 'synthesized',
      synthesis: { soundId: sound.id },
    });
    expect(fromTab.resource.media.path).toMatch(/^media\/sounds\/a-sword-whoosh-[0-9a-f]{12}\.wav$/);
    // the server's render of the same design is the same file
    const fromServer = await stack.api<{ sound: SoundDesign; resource: Resource }>(
      'POST',
      `${sounds(pid)}/${sound.id}/bounce`,
    );
    expect(fromServer.resource.media.hash).toBe(fromTab.resource.media.hash);
    expect(fromServer.resource.id).toBe(fromTab.resource.id);
    // placed on a new Effects track
    const placed = await stack.api<{ itemId: string }>('POST', `${sounds(pid)}/${sound.id}/place`, {
      at: 1.5,
    });
    expect(await effects(pid)).toMatchObject([{ id: placed.itemId, start: 1.5, label: 'A sword whoosh' }]);
    // changed and bounced again: the placement plays the new file
    await stack.api('PUT', `${sounds(pid)}/${sound.id}`, { design: { ...sound, seed: sound.seed + 5 } });
    const again = await stack.api<{ resource: Resource }>('POST', `${sounds(pid)}/${sound.id}/bounce`);
    expect(again.resource.media.hash).not.toBe(fromTab.resource.media.hash);
    expect((await effects(pid))[0]!.source.media.hash).toBe(again.resource.media.hash);
  }, 120_000);

  it('is reviewed by the audio-visual model in its shot, and its edits re-edit it', async () => {
    const pid = await project();
    const created = await stack.api<SoundDesign>('POST', sounds(pid), { preset: 'wood_hit' });
    const quiet = await stack.api<SoundDesign>('PUT', `${sounds(pid)}/${created.id}`, {
      design: { ...created, master: { ...created.master, gainDb: -12 } },
    });
    await stack.api('POST', `${sounds(pid)}/${quiet.id}/place`, { at: 2 });
    const job = await stack.api<Job>('POST', `${sounds(pid)}/${quiet.id}/review`, {});
    expect(job).toMatchObject({ kind: 'sound.review', lane: 'llm' });
    expectSucceeded(await stack.waitJob(pid, job.id, 120_000));
    let s = await getSound(pid, quiet.id);
    const review = s.reviews[0]!;
    expect(review).toMatchObject({
      overall: 6,
      designHash: designHash(s),
      itemId: (await effects(pid))[0]!.id,
    });
    expect(review.edits).toEqual([
      expect.objectContaining({ id: 'e1', layer: 'master', param: 'gainDb', value: -3, applied: false }),
    ]);
    // Apply all: the master goes to −3 dB, the edit is marked applied
    s = await stack.api<SoundDesign>('POST', `${sounds(pid)}/${quiet.id}/edits`, { reviewId: review.id });
    expect(s.master.gainDb).toBe(-3);
    expect(s.reviews[0]!.edits[0]!.applied).toBe(true);
    await expect(
      stack.api('POST', `${sounds(pid)}/${quiet.id}/edits`, { reviewId: review.id }),
    ).rejects.toMatchObject({ status: 422 });
    // heard again (its bounce is older than its design: bounced first), it passes
    expectSucceeded(
      await stack.waitJob(
        pid,
        (await stack.api<Job>('POST', `${sounds(pid)}/${quiet.id}/review`, {})).id,
        120_000,
      ),
    );
    s = await getSound(pid, quiet.id);
    expect(s.reviews[0]!.overall).toBe(8.5);
    expect(s.bounce!.designHash).toBe(designHash(s));
  }, 180_000);

  it('refines a sound to the target in two rounds, alone or placed', async () => {
    const pid = await project();
    const made = await stack.api<SoundDesign>('POST', sounds(pid), { preset: 'distant_thunder' });
    // muffled intent, an open filter and a quiet master: both edits come back
    const layer = {
      ...made.layers[0]!,
      filter: { type: 'lowpass', cutoff: 18000, resonance: 0.71, envAmount: 0, envDecay: 0.3 },
    };
    await stack.api('PUT', `${sounds(pid)}/${made.id}`, {
      design: {
        ...made,
        intent: 'thunder far away, muffled',
        master: { ...made.master, gainDb: -10 },
        layers: [layer],
      },
    });
    const job = await stack.api<Job>('POST', `${sounds(pid)}/${made.id}/refine`, { rounds: 3 });
    const done = await stack.waitJob(pid, job.id, 180_000);
    expectSucceeded(done);
    expect(done.result).toMatchObject({
      passed: true,
      overall: 8.5,
      rounds: [
        { overall: 6, edits: 2 },
        { overall: 8.5, edits: 0 },
      ],
    });
    const s = await getSound(pid, made.id);
    expect(s.master.gainDb).toBe(-3);
    expect(s.layers[0]!.filter!.cutoff).toBe(2000);
    expect(s.reviews.map((r) => r.overall)).toEqual([8.5, 6]);
  }, 240_000);

  it('refuses a review without an audio-visual model', async () => {
    const plain = await startStack({ gw: stack.gw });
    try {
      const p = await plain.api<{ id: string }>('POST', '/projects', { kind: 'edit', title: 'Deaf' });
      const s = await plain.api<SoundDesign>('POST', `/projects/${p.id}/sounds`, { preset: 'ui_beep' });
      await expect(plain.api('POST', `/projects/${p.id}/sounds/${s.id}/review`, {})).rejects.toMatchObject({
        status: 422,
        body: { code: 'omni_unavailable' },
      });
      // designing, bouncing and placing need no model
      expect(
        (await plain.api<any>('POST', `/projects/${p.id}/sounds/${s.id}/place`, { at: 0 })).itemId,
      ).toMatch(/^itm_/);
    } finally {
      await plain.stop();
    }
  }, 60_000);

  it('does the same over MCP', async () => {
    const pid = await project();
    const client = new Client({ name: 'Claude Code', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${stack.url}/mcp`)));
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args });
        return { error: !!r.isError, body: JSON.parse((r.content as { text: string }[])[0]!.text) };
      };
      expect((await call('sound_catalog', {})).body.presets.length).toBeGreaterThan(10);
      const made = (await call('sound_create', { projectId: pid, preset: 'car_idle', name: 'Idle' }))
        .body as SoundDesign;
      expect(made.name).toBe('Idle');
      const placed = await call('sound_place', { projectId: pid, soundId: made.id, at: 0.5 });
      expect(placed.error).toBe(false);
      expect((await effects(pid)).map((i) => i.id)).toEqual([placed.body.itemId]);
      const review = await call('sound_review', { projectId: pid, soundId: made.id });
      expect(review.body).toMatchObject({ kind: 'sound.review' });
      expectSucceeded(await stack.waitJob(pid, review.body.id, 120_000));
      expect((await call('sound_get', { projectId: pid, soundId: made.id })).body.reviews[0].overall).toBe(
        8.5,
      );
    } finally {
      await client.close();
    }
  }, 180_000);
});
