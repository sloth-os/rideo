import { type RunningFakeDesk, startFakeDesk } from '@rideo/mock-gateway';
import type { DeskBrief } from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DeskApi } from '../../src/desk/api';
import { AppError } from '../../src/errors';
import { Metrics } from '../../src/metrics';

/** rideo's server as an agent of the 3D-Editor (docs/design/previz.md#staging-a-scene), against a fake one. */
const TOKEN = 'unit-token';
const log = { info() {}, warn() {}, error() {}, debug() {}, child: () => log };
let desk: RunningFakeDesk;
beforeAll(async () => {
  desk = await startFakeDesk({ token: TOKEN });
}, 30_000);
afterAll(async () => desk?.close());

const brief: DeskBrief = {
  id: 'clp_00000000000001',
  name: 'EXT. TRAIL - DAY',
  fps: 24,
  width: 1280,
  height: 720,
  set: { description: 'A pine trail.', interior: false, timeOfDay: 'morning' },
  cast: [
    { id: 'chr_00000000000001', name: 'Rosie', description: 'Rosie: 8 female.', kind: null, heightM: 1.3 },
  ],
  elements: [],
  shots: [
    {
      id: 'sht_00000000000001',
      index: 0,
      durationSec: 1,
      description: 'Rosie at the sign.',
      action: 'Rosie points.',
      castIds: ['chr_00000000000001'],
      elementIds: [],
      framing: 'medium',
      movement: null,
      move: null,
      lensMm: null,
      continuity: 'cut',
      layout: [{ castId: 'chr_00000000000001', side: 'left', facing: 'right' }],
    },
  ],
};

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    return (err as AppError).code;
  }
  throw new Error('expected a failure');
}

describe('the 3D-Editor client', () => {
  it('is desk_unavailable without a configured server, or one that does not answer or refuses the token', async () => {
    const metrics = new Metrics();
    expect(await code(new DeskApi(null, { log, metrics }).session('t', async () => 1))).toBe(
      'desk_unavailable',
    );
    expect(
      await code(
        new DeskApi({ url: 'http://127.0.0.1:9', token: TOKEN }, { log, metrics }).session(
          't',
          async () => 1,
        ),
      ),
    ).toBe('desk_unavailable');
    expect(
      await code(
        new DeskApi({ url: desk.url, token: 'wrong' }, { log, metrics }).session('t', async () => 1),
      ),
    ).toBe('desk_unavailable');
  });

  it('stages, renders and downloads a scene, and carries the desk state both ways', async () => {
    const metrics = new Metrics();
    const api = new DeskApi({ url: desk.url, token: TOKEN }, { log, metrics });
    const out = await api.session('rideo-unit', async (s) => {
      expect(await s.deleteProject('rideo-p-c')).toBe(false);
      await s.createProject('rideo-p-c');
      const staged = await s.stageBrief('rideo-p-c', brief, {
        pieces: [],
        props: {},
        actors: {},
        shots: {
          sht_00000000000001: {
            chr_00000000000001: { x: -1, z: 0, facingDeg: 90, pose: 'point', toX: null, toZ: null },
          },
        },
      });
      expect(staged).toMatchObject({ action: 'staged', project: { name: 'rideo-p-c' } });
      const set = await s.stagedBlocking('rideo-p-c');
      expect(set.actors.map((a) => a.characterId)).toEqual(['chr_00000000000001']);
      const results = await s.shotResults('rideo-p-c');
      expect(results[0]).toMatchObject({ shotId: 'sht_00000000000001', camera: { lensMm: 40 } });
      const progress: number[] = [];
      const files = await s.render('rideo-p-c', { width: 1280, height: 720 }, (done) => progress.push(done));
      expect(progress.length).toBeGreaterThan(0);
      const clip = files.find((f) => f.kind === 'clip')!;
      expect(clip.external_shot).toBe('sht_00000000000001');
      // a link of another origin (the 3D-Editor's public address) is fetched from the configured server
      const bytes = await s.download(`https://desk.example.com${clip.url}`);
      expect(bytes.subarray(4, 8).toString('latin1')).toBe('ftyp');
      const state = await s.exportState('rideo-p-c');
      expect(state).toMatchObject({ format: '3d-editor.desk-state', version: 1 });
      const imported = await s.importState('rideo-p-c', state);
      expect(imported).toMatchObject({ scene_id: brief.id, project: { name: 'rideo-p-c' } });
      expect(await s.findProject('RIDEO-P-C')).toBe(imported.project.id);
      return 'done';
    });
    expect(out).toBe('done');
    const rendered = metrics.deskApiCalls.render().join('\n');
    expect(rendered).toMatch(/rideo_desk_api_calls_total\{[^}]*tool="desk_stage_brief"[^}]*\} 1/);
    expect(rendered).toMatch(/tool="download"/);
  }, 60_000);

  it("is desk_failed with the tool's message when a tool fails", async () => {
    const api = new DeskApi({ url: desk.url, token: TOKEN }, { log, metrics: new Metrics() });
    desk.failing.set('list_projects', 'storage is offline');
    try {
      const err = (await api.session('t', (s) => s.findProject('x')).catch((e: unknown) => e)) as AppError;
      expect(err).toBeInstanceOf(AppError);
      expect(err.code).toBe('desk_failed');
      expect(err.message).toBe("the 3D-Editor's list_projects failed: storage is offline");
    } finally {
      desk.failing.delete('list_projects');
    }
  });
});
