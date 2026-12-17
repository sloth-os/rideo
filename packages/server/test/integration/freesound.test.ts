import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { type RunningMockGateway, startMockGateway } from '@rideo/mock-gateway';
import {
  AMBIENCE_TRACK_ID,
  type AudioItem,
  DEFAULT_TRACK_IDS,
  EFFECTS_TRACK_ID,
  type Resource,
  type SettingsView,
  type Timeline,
} from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeFootage, uploadReady } from '../helpers/media';
import { type Stack, startStack } from '../helpers/stack';

/**
 * Freesound in the studio (docs/design/freesound.md): the mock gateway's Freesound through the proxy; searches, a
 * sound, similar sounds, packs and previews; imports once per project, credited; places on each kind's track, filled
 * with crossfades; the project's licences; credits of the cut and of an export; the soundtrack and the prompt; MCP;
 * limits and refusals; the library off; a key registered in the gateway and the Settings test.
 */
let stack: Stack;
beforeAll(async () => {
  stack = await startStack({ env: { RIDEO_SOUND_LIBRARY_PROVIDER: 'freesound' } });
}, 60_000);
afterAll(async () => stack?.stop());

/** An edit project whose cut has 8 s of footage. */
async function project(): Promise<string> {
  const p = await stack.api<{ id: string }>('POST', '/projects', { kind: 'edit', title: 'Freesound' });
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

const search = (query: Record<string, string>) =>
  stack.api<any>('GET', `/freesound/search?${new URLSearchParams(query)}`);
const timelineOf = (pid: string) => stack.api<Timeline>('GET', `/projects/${pid}/timeline`);
const itemsOn = async (pid: string, trackId: string) =>
  ((await timelineOf(pid)).tracks.find((t) => t.id === trackId)?.items ?? []) as AudioItem[];
const calls = () => stack.gw.counters.proxyCalls['freesound.org'] ?? 0;

async function refusal(p: Promise<unknown>): Promise<{ status: number; body: any }> {
  try {
    await p;
  } catch (err) {
    const e = err as { status?: number; body?: unknown };
    if (e.status) return { status: e.status, body: e.body };
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('Freesound', () => {
  it('searches by kind, licence, length and tempo, and caches what it asked', async () => {
    const doors = await search({ query: 'door', kind: 'effect' });
    expect(doors).toMatchObject({
      count: 3,
      page: 1,
      licenses: ['cc0', 'by'],
      filter: 'category:"Sound effects" license:("Creative Commons 0" OR Attribution)',
    });
    expect(doors.results.map((s: any) => s.id)).toEqual([100001, 100002, 100003]);
    expect(doors.results[0]).toMatchObject({
      name: 'Wooden door creak.wav',
      author: 'foleyfan',
      url: 'https://freesound.org/s/100001/',
      license: { id: 'cc0', version: '1.0' },
      kind: 'effect',
      description: 'An old wooden door opening slowly, creaking.',
    });
    expect((await search({ query: 'door', licenses: 'cc0' })).results.map((s: any) => s.id)).toEqual([
      100001,
    ]);
    const loops = await search({ kind: 'music', loopable: 'true', bpmMax: '95' });
    expect(loops.results.map((s: any) => s.name)).toEqual(['Calm piano loop', 'Lo-fi beat loop']);
    const long = await search({ kind: 'ambience', minSec: '60', sort: 'longest' });
    expect(long.results.map((s: any) => s.durationSec)).toEqual([180, 120, 95, 60]);
    expect(long.results.every((s: any) => ['cc0', 'by'].includes(s.license.id))).toBe(true);
    // the same search again is answered from the cache
    const before = calls();
    await search({ query: 'door', kind: 'effect' });
    expect(calls()).toBe(before);
    // pages
    const p2 = await search({
      kind: 'ambience',
      pageSize: '2',
      page: '2',
      licenses: 'cc0,by,by-nc,sampling+',
    });
    expect(p2).toMatchObject({ count: 6, page: 2, pages: 3 });
    expect((await refusal(search({ pageSize: '500' }))).status).toBe(422);
  });

  it('gives a sound, similar sounds, its pack and its preview', async () => {
    const steps = await stack.api<any>('GET', '/freesound/sounds/100004');
    expect(steps).toMatchObject({ pack: { id: 9002, name: 'Footsteps' }, loopable: true, kind: 'effect' });
    const like = await stack.api<any>('GET', '/freesound/sounds/100004/similar?pageSize=3');
    expect(like.results).toHaveLength(3);
    expect(like.results.every((s: any) => s.kind === 'effect' && s.id !== 100004)).toBe(true);
    const pack = await stack.api<any>('GET', '/freesound/packs/9002/sounds');
    expect(pack.results.map((s: any) => s.id)).toEqual([100004, 100005]);
    expect((await refusal(stack.api('GET', '/freesound/sounds/999999'))).status).toBe(404);
    const res = await fetch(`${stack.url}/api/freesound/sounds/100001/preview`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/mpeg');
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(1000);
    // an MP3: an ID3 tag or a frame sync
    expect(bytes[0] === 0x49 || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0)).toBe(true);
  }, 60_000);

  it('imports a sound once, credited, and only under a licence the project allows', async () => {
    const pid = await project();
    const first = await stack.api<any>('POST', `/projects/${pid}/freesound/import`, { soundId: 100001 });
    expect(first.created).toBe(true);
    const resource = first.resource as Resource;
    expect(resource).toMatchObject({
      id: 'res_fsnd0000255t',
      kind: 'audio',
      role: 'sfx',
      origin: 'stock',
      name: 'Wooden door creak.wav — foleyfan',
      credit: {
        source: 'freesound',
        id: '100001',
        author: 'foleyfan',
        url: 'https://freesound.org/s/100001/',
        license: { id: 'cc0', version: '1.0', url: 'http://creativecommons.org/publicdomain/zero/1.0/' },
      },
    });
    expect(resource.media.path).toMatch(/^media\/freesound\/.+-[0-9a-f]{12}\.mp3$/);
    expect(resource.media.mime).toBe('audio/mpeg');
    expect(resource.media.durationSec).toBeCloseTo(2.4, 0);
    const again = await stack.api<any>('POST', `/projects/${pid}/freesound/import`, { soundId: 100001 });
    expect(again).toMatchObject({ created: false, resource: { id: resource.id } });
    // search marks it
    const marked = await search({ query: 'door creak', projectId: pid });
    expect(marked.results[0]).toMatchObject({ id: 100001, inProject: resource.id });
    // Attribution NonCommercial is not allowed by default
    const nc = await refusal(stack.api('POST', `/projects/${pid}/freesound/import`, { soundId: 100006 }));
    expect(nc.status).toBe(422);
    expect(nc.body.detail).toMatch(/Attribution NonCommercial 4.0.*Freesound licences: cc0, by/);
    await stack.api('PATCH', `/projects/${pid}`, {
      settings: { freesound: { licenses: ['cc0', 'by', 'by-nc'] } },
    });
    const glass = await stack.api<any>('POST', `/projects/${pid}/freesound/import`, { soundId: 100006 });
    expect(glass.resource.credit.license).toMatchObject({ id: 'by-nc', version: '4.0' });
    // and the project's licences are what its searches ask for
    expect((await search({ query: 'glass', projectId: pid })).licenses).toEqual(['cc0', 'by', 'by-nc']);
  }, 120_000);

  it('places effects, a filled ambience and music on their tracks, with trims, gain and fades', async () => {
    const pid = await project();
    const hit = await stack.api<any>('POST', `/projects/${pid}/freesound/place`, {
      soundId: 100001,
      at: 2.5,
    });
    expect(hit).toMatchObject({ trackId: EFFECTS_TRACK_ID, created: true });
    const [door] = await itemsOn(pid, EFFECTS_TRACK_ID);
    expect(door).toMatchObject({ id: hit.itemIds[0], start: 2.5, in: 0, label: 'Wooden door creak.wav' });
    expect(door!.out).toBeCloseTo(2.4, 0);

    const bed = await stack.api<any>('POST', `/projects/${pid}/freesound/place`, {
      query: 'city street night',
      kind: 'ambience',
      at: 0,
      lengthSec: 200,
      fill: true,
      gainDb: -18,
      fadeIn: 1,
      fadeOut: 2,
    });
    expect(bed).toMatchObject({ trackId: AMBIENCE_TRACK_ID, sound: { id: 100011 } });
    const track = (await timelineOf(pid)).tracks.find((t) => t.id === AMBIENCE_TRACK_ID)!;
    expect(track).toMatchObject({ name: 'Ambience', role: 'effects', kind: 'audio' });
    const beds = track.items as AudioItem[];
    expect(beds).toHaveLength(bed.itemIds.length);
    expect(beds.length).toBeGreaterThanOrEqual(3);
    expect(beds.every((i) => i.audio?.gainDb === -18 && i.audio?.fadeCurve === 'equal_power')).toBe(true);
    expect(beds[0]!.fadeIn).toBe(1);
    expect(beds.at(-1)!.fadeOut).toBe(2);
    const last = beds.at(-1)!;
    expect(last.start + (last.out - last.in)).toBeCloseTo(200, 3);

    // music from a query: a loopable cue first, filled
    const cue = await stack.api<any>('POST', `/projects/${pid}/freesound/place`, {
      query: 'piano',
      kind: 'music',
      at: 0,
      lengthSec: 40,
      fill: true,
      fadeIn: 2,
    });
    expect(cue).toMatchObject({
      trackId: DEFAULT_TRACK_IDS.audio,
      sound: { name: 'Calm piano loop', loopable: true },
    });
    expect(cue.itemIds).toHaveLength(3);
    // a part of a piece
    const part = await stack.api<any>('POST', `/projects/${pid}/freesound/place`, {
      soundId: 100018,
      kind: 'music',
      at: 10,
      in: 5,
      out: 15,
    });
    const guitar = (await itemsOn(pid, DEFAULT_TRACK_IDS.audio)).find((i) => i.id === part.itemIds[0])!;
    expect(guitar).toMatchObject({ start: 10, in: 5, out: 15 });

    // nothing fits, too many copies, a track that is not audio
    const none = await refusal(
      stack.api('POST', `/projects/${pid}/freesound/place`, { query: 'zzzz', at: 0 }),
    );
    expect([none.status, none.body.code]).toEqual([404, 'not_found']);
    const many = await refusal(
      stack.api('POST', `/projects/${pid}/freesound/place`, {
        soundId: 100005,
        at: 0,
        lengthSec: 100,
        fill: true,
      }),
    );
    expect([many.status, many.body.detail]).toEqual([422, expect.stringMatching(/at most 50/)]);
    const video = (await timelineOf(pid)).tracks[0]!.id;
    const notAudio = await refusal(
      stack.api('POST', `/projects/${pid}/freesound/place`, { soundId: 100001, at: 0, trackId: video }),
    );
    expect(notAudio.status).toBe(422);
    const both = await refusal(
      stack.api('POST', `/projects/${pid}/freesound/place`, { soundId: 100001, query: 'door', at: 0 }),
    );
    expect(both.status).toBe(422);
  }, 180_000);

  it('credits the cut’s sounds in the order they play, and every export records its own', async () => {
    const pid = await project();
    await stack.api('POST', `/projects/${pid}/freesound/place`, { soundId: 100008, at: 5 });
    await stack.api('POST', `/projects/${pid}/freesound/place`, {
      soundId: 100012,
      kind: 'ambience',
      at: 0,
      lengthSec: 8,
    });
    const credits = await stack.api<any>('GET', `/projects/${pid}/credits`);
    expect(credits.credits.map((c: any) => [c.id, c.firstAt])).toEqual([
      ['100012', 0],
      ['100008', 5],
    ]);
    expect(credits.text).toBe(
      [
        'Sounds from Freesound (freesound.org):',
        'Forest birds morning by fieldrec -- https://freesound.org/s/100012/ -- License: Attribution 4.0',
        'Dog barking by petsounds -- https://freesound.org/s/100008/ -- License: Creative Commons 0',
      ].join('\n'),
    );
    await stack.api('POST', `/projects/${pid}/exports`, { quality: 'draft' });
    const exports = await stack.api<any[]>('GET', `/projects/${pid}/exports`);
    expect(exports[0].credits.map((c: any) => c.id)).toEqual(['100012', '100008']);
    expect(exports[0].credits[0]).not.toHaveProperty('line');
  }, 120_000);

  it('summarizes the soundtrack, and an agent gets the same over MCP with the prompt', async () => {
    const pid = await project();
    await stack.api('POST', `/projects/${pid}/freesound/place`, { soundId: 100003, at: 1 });
    const summary = await stack.api<any>('GET', `/projects/${pid}/soundtrack`);
    expect(summary.items.find((i: any) => i.source === 'stock')).toMatchObject({
      trackId: EFFECTS_TRACK_ID,
      stem: 'effects',
      start: 1,
      credit: 'Door knock three times by doorman (CC BY 3.0)',
    });
    expect(summary.gaps.some((g: any) => g.kind === 'music')).toBe(true);

    const client = new Client({ name: 'Claude Code', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${stack.url}/mcp`)));
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args });
        return { error: !!r.isError, body: JSON.parse((r.content as { text: string }[])[0]!.text) };
      };
      const found = await call('freesound_search', { query: 'rain', kind: 'ambience', projectId: pid });
      expect(found.error).toBe(false);
      // Two sounds score the same for “rain”: the more downloaded first, as Freesound sorts
      expect(found.body.results[0]).toMatchObject({
        id: 100014,
        licenseLabel: 'CC BY 3.0',
        previewUrl: expect.stringMatching(/\/api\/freesound\/sounds\/100014\/preview$/),
      });
      expect(found.body.results[0]).not.toHaveProperty('previews');
      expect((await call('freesound_get', { soundId: 100017 })).body).toMatchObject({
        bpm: 90,
        tonality: 'C major',
      });
      expect((await call('freesound_similar', { soundId: 100017 })).body.results.length).toBeGreaterThan(0);
      expect((await call('freesound_pack', { packId: 9001 })).body.results.map((s: any) => s.id)).toEqual([
        100002, 100003,
      ]);
      const imported = await call('freesound_import', { projectId: pid, soundId: 100024 });
      expect(imported.body).toMatchObject({ created: true, resource: { role: 'music', origin: 'stock' } });
      const placed = await call('freesound_place', {
        projectId: pid,
        query: 'forest birds',
        kind: 'ambience',
        at: 0,
        lengthSec: 8,
        gainDb: -18,
      });
      expect(placed.error).toBe(false);
      expect(placed.body).toMatchObject({ trackId: AMBIENCE_TRACK_ID, sound: { id: 100012 } });
      const bad = await call('freesound_place', { projectId: pid, at: 0, fill: true });
      expect(bad).toMatchObject({ error: true, body: { code: 'validation_error' } });
      const credits = await call('audio_credits', { projectId: pid });
      expect(credits.body.credits.map((c: any) => c.id)).toEqual(['100012', '100003']);
      const viaTool = await call('soundtrack_get', { projectId: pid });
      const viaResource = await client.readResource({ uri: `rideo://projects/${pid}/soundtrack` });
      expect(JSON.parse((viaResource.contents[0] as { text: string }).text)).toEqual(viaTool.body);
      const prompt = await client.getPrompt({ name: 'sound_the_film', arguments: { projectId: pid } });
      const text = (prompt.messages[0]!.content as { text: string }).text;
      expect(text).toContain('# Sound “Freesound”');
      expect(text).toContain('Door knock three times by doorman -- https://freesound.org/s/100003/');
      for (const tool of [
        'freesound_place',
        'freesound_search',
        'effects_generate',
        'score_generate',
        'audio_credits',
      ])
        expect(text).toContain(tool);
    } finally {
      await client.close();
    }
  }, 180_000);

  it('turns Freesound’s limits and refusals into the studio’s errors', async () => {
    const limited = await refusal(search({ query: 'rate-limit' }));
    expect([limited.status, limited.body.code]).toEqual([429, 'freesound_rate_limited']);
    const refused = await refusal(search({ query: 'bad-key' }));
    expect([refused.status, refused.body.code]).toEqual([422, 'freesound_unavailable']);
    expect(refused.body.detail).toMatch(/Freesound refused the API key \(401: Invalid token\)/);
    expect((await stack.api<any>('GET', '/config')).features.freesound).toEqual({ provider: 'freesound' });
  });
});

describe('the sound library off', () => {
  let plain: Stack;
  beforeAll(async () => {
    plain = await startStack();
  }, 60_000);
  afterAll(async () => plain?.stop());

  it('refuses Freesound and says how to turn it on', async () => {
    expect((await plain.api<any>('GET', '/config')).features.freesound).toBeNull();
    try {
      await plain.api('GET', '/freesound/search?query=door');
      throw new Error('expected a refusal');
    } catch (err) {
      const e = err as { status: number; body: any };
      expect(e.status).toBe(422);
      expect(e.body).toMatchObject({ code: 'freesound_unavailable' });
      expect(e.body.detail).toMatch(/Settings → Sound library/);
    }
    // credits and the soundtrack need no library
    const p = await plain.api<{ id: string }>('POST', '/projects', { kind: 'edit', title: 'Quiet' });
    expect(await plain.api('GET', `/projects/${p.id}/credits`)).toEqual({ credits: [], text: '' });
  });
});

describe('a Freesound key registered in mm-gateway', () => {
  let gw: RunningMockGateway;
  let keyed: Stack;
  beforeAll(async () => {
    gw = await startMockGateway({
      latencyMs: 10,
      apiKey: 'gw-key',
      managementKey: 'admin',
      strictProxies: true,
    });
    keyed = await startStack({
      gw,
      env: {
        MM_GATEWAY_URL: '',
        RIDEO_STORAGE: '',
        RIDEO_EMBEDDED_DAV: 'true',
        RIDEO_TTS_PROVIDER: '',
        RIDEO_SFX_PROVIDER: '',
      },
    });
  }, 60_000);
  afterAll(async () => {
    await keyed?.stop();
    await gw?.close();
  });

  it('turns the library on with the key, as a Token header in the proxy’s account, and tests it', async () => {
    const r = await keyed.api<SettingsView & { proxySync: { status: string } }>('PUT', '/settings', {
      values: {
        MM_GATEWAY_URL: gw.url,
        MM_GATEWAY_API_KEY: 'gw-key',
        MM_GATEWAY_ADMIN_KEY: 'admin',
        RIDEO_SOUND_LIBRARY_API_KEY: 'fs-key',
      },
    });
    let view = r;
    for (let i = 0; i < 100 && view.proxySync.status === 'pending'; i++) {
      await new Promise((ok) => setTimeout(ok, 100));
      view = await keyed.api('GET', '/settings');
    }
    expect(view.endpoints.soundLibrary).toMatchObject({
      on: true,
      provider: 'freesound',
      domain: 'freesound.org',
      url: 'https://freesound.org/apiv2',
      key: 'own',
      proxy: 'registered',
    });
    const { instance } = JSON.parse(await readFile(join(keyed.dataDir, 'gateway.json'), 'utf8'));
    expect(gw.management.proxies).toContainEqual(
      expect.objectContaining({
        base_url: 'https://freesound.org',
        accounts: [
          { id: expect.stringMatching(`^rideo-${instance}-`), headers: { authorization: 'Token fs-key' } },
        ],
      }),
    );
    const test = await keyed.api<any>('POST', '/settings/test', { target: 'soundLibrary' });
    expect(test).toMatchObject({ ok: true, detail: expect.stringMatching(/sounds match “rain”/) });
    const found = await keyed.api<any>('GET', '/freesound/search?query=door&kind=effect');
    expect(found.count).toBe(3);
    expect(gw.counters.proxyAccounts['freesound.org']).toMatchObject({
      headers: { authorization: 'Token fs-key' },
    });
    expect((await keyed.api<any>('GET', '/config')).features.freesound).toEqual({ provider: 'freesound' });
  }, 120_000);
});
