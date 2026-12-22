import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { type RunningFakeDesk, startFakeDesk } from '@rideo/mock-gateway';
import { type Clip, type Job, PREVIZ_SET_CHANGED_NOTE, type Resource, type StageReview } from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, expectSucceeded, readyStoryProject, type Stack, startStack } from '../helpers/stack';

/**
 * The Director's desk stage (docs/design/previz.md): every storyboarded scene staged on the 3D-Editor (a fake one that
 * keeps the brief and the blocking and renders grey clips), its previz attached, its desk state stored and reviewed,
 * the gate, and the stage passed over with the previz off.
 */
const TOKEN = 'desk-token';
let desk: RunningFakeDesk;
let stack: Stack;
let client: Client;
beforeAll(async () => {
  desk = await startFakeDesk({ token: TOKEN });
  stack = await startStack({ env: { RIDEO_DESK_API_URL: desk.url, RIDEO_DESK_API_TOKEN: TOKEN } });
  client = new Client({ name: 'Previz agent', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${stack.url}/mcp`)));
}, 60_000);
afterAll(async () => {
  await client?.close();
  await stack?.stop();
  await desk?.close();
});

const state = (pid: string) => stack.api<any>('GET', `/projects/${pid}/state`);
const clipsOf = async (pid: string) =>
  Object.values<Clip>((await state(pid)).docs.clips).sort((a, b) => a.index - b.index);
const workflow = (pid: string) => stack.api<any>('GET', `/projects/${pid}/workflow`);
const requirement = async (pid: string, id: string) =>
  (await workflow(pid)).stages.flatMap((s: any) => s.gate?.requirements ?? []).find((r: any) => r.id === id);

/** Approves the current stage's gate until the project is past `stage`'s predecessors (at `stage` or beyond it). */
async function approveUntil(pid: string, stage: string): Promise<void> {
  const order: string[] = (await workflow(pid)).stages.map((s: any) => s.id);
  for (let w = await workflow(pid); order.indexOf(w.stage) < order.indexOf(stage); w = await workflow(pid)) {
    const gate = w.stages.find((s: any) => s.id === w.stage)?.gate?.id;
    await stack.api('POST', `/projects/${pid}/workflow/approve`, { gate });
  }
}

/** A ready project with the previz on, at the Director's desk stage. */
async function atTheDesk(settings: Record<string, unknown> = {}) {
  const { projectId: pid } = await readyStoryProject(stack, {
    storyboard: { scenes: 2 },
    targetDurationSec: 60,
    pilotDurationSec: 30,
    previz: { enabled: true },
    ...settings,
  });
  await approveUntil(pid, 'desk');
  expect((await workflow(pid)).stage).toBe('desk');
  return pid;
}

async function staged(pid: string): Promise<Job> {
  const job = await stack.api<Job>('POST', `/projects/${pid}/previz`);
  const done = expectSucceeded(await stack.waitJob(pid, job.id, 180_000));
  await stack.waitIdle(pid);
  return done;
}

describe('the previz of the Director’s desk', () => {
  it('plans and stages every storyboarded scene, attaches a clip per shot and stores the desk state', async () => {
    const pid = await atTheDesk();
    expect((await requirement(pid, 'previz.ready')).ok).toBe(false);
    const before = desk.calls.length;
    const done = await staged(pid);
    expect(done.result).toMatchObject({ scenes: 2, planned: 2, staged: 2, failed: 0 });
    const s = await state(pid);
    const clips = await clipsOf(pid);
    expect(clips).toHaveLength(2);
    for (const clip of clips) {
      const name = `rideo-${pid}-${clip.id}`;
      expect(clip.previz).toMatchObject({
        status: 'ready',
        source: 'brief',
        deskProject: name,
        stateHash: clip.deskState!.media.hash,
        error: null,
        notes: [],
      });
      expect(clip.previz!.blocking!.model).toBeTruthy();
      expect(clip.previz!.blocking!.shots.map((b) => b.shotId)).toEqual(
        [...clip.shots].sort((a, b) => a.index - b.index).map((x) => x.id),
      );
      expect(clip.previz!.shots).toHaveLength(clip.shots.length);
      // every staged member's figure, in the 3D-Editor's palette
      expect(clip.previz!.cast.length).toBeGreaterThan(0);
      for (const f of clip.previz!.cast) expect(f.color).toMatch(/^#[0-9a-f]{6}$/);
      for (const shot of clip.shots) {
        expect(shot.motionReference).toMatchObject({ mode: 'previz' });
        const r: Resource = s.docs.resources[shot.motionReference!.resourceId];
        expect(r).toMatchObject({ kind: 'video', role: 'previz', status: 'ready' });
        expect(r.media.poster?.path).toMatch(/^media\/posters\//);
        // the lens the desk staged, written back as the desk's Send does
        expect(shot.camera.lensMm).toBe(40);
      }
      // staged from the brief, then again in a fresh project with the text model's blocking
      const stagings = desk.calls
        .slice(before)
        .filter((c) => c.tool === 'desk_stage_brief' && c.args.project === name);
      expect(stagings).toHaveLength(2);
      expect(stagings[0]!.args.blocking).toBeUndefined();
      const blocking = stagings[1]!.args.blocking as { shots: Record<string, Record<string, unknown>> };
      for (const shot of clip.shots)
        for (const id of shot.characterIds)
          expect(blocking.shots[shot.id]?.[id]).toMatchObject({ pose: expect.any(String) });
      // each prop nobody holds stays where the staging the model blocked round put it (the fake: 1.5 m apart at the
      // back of the set), docs/design/previz.md#the-blocking
      const props = (stagings[0]!.args.brief as { elements: { id: string; kind: string }[] }).elements.filter(
        (e) => e.kind === 'prop',
      );
      expect(props.length).toBeGreaterThan(0);
      expect((stagings[1]!.args.blocking as { props: unknown }).props).toEqual(
        Object.fromEntries(props.map((e, i) => [e.id, { x: -2 + i * 1.5, z: -1.5 }])),
      );
      // the desk opens the staging that rendered the clips
      const res = await fetch(`${stack.url}/api/projects/${pid}/clips/${clip.id}/desk-state`);
      expect(res.status).toBe(200);
      expect(JSON.parse(Buffer.from(await res.arrayBuffer()).toString('utf8'))).toMatchObject({
        fake: '3d-editor',
        sceneId: clip.id,
      });
    }
    // every call carried the 3D-Editor's token (the fake refuses others)
    expect((await requirement(pid, 'previz.ready')).ok).toBe(true);
    // nothing to stage again: a second run stages nothing
    const again = await staged(pid);
    expect(again.result).toMatchObject({ staged: 0, failed: 0 });
  }, 300_000);

  it('makes a previz outdated when its plan changes, and stages it again', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    const shot = clip!.shots[0]!;
    // the lens and move the staging wrote back do not outdate it
    await stack.api('PATCH', `/projects/${pid}/clips/${clip!.id}/shots/${shot.id}`, {
      camera: { lensMm: 50 },
    });
    expect((await requirement(pid, 'previz.ready')).ok).toBe(true);
    await stack.api('PATCH', `/projects/${pid}/clips/${clip!.id}/shots/${shot.id}`, {
      description: `${shot.description} Seen from the ridge.`,
    });
    const unmet = await requirement(pid, 'previz.ready');
    expect(unmet).toMatchObject({ ok: false });
    expect(unmet.details.join(' ')).toMatch(/plan changed since its previz/);
    const again = await staged(pid);
    expect(again.result).toMatchObject({ staged: 1 });
    expect((await requirement(pid, 'previz.ready')).ok).toBe(true);
  }, 300_000);

  it("renders a person's desk state as it is", async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    // a person changed the staging on the desk: the stored state is not the one the previz rendered
    const bytes = new TextEncoder().encode('a staging a person made on the desk');
    const put = await fetch(`${stack.url}/api/projects/${pid}/clips/${clip!.id}/desk-state`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        'x-desk-state-format': '3d-editor.desk-state',
        'x-desk-state-version': '1',
      },
      body: bytes,
    });
    expect(put.status).toBe(200);
    expect((await requirement(pid, 'previz.ready')).details.join(' ')).toMatch(/staging changed on the desk/);
    const job = await stack.api<Job>('POST', `/projects/${pid}/clips/${clip!.id}/previz`, { source: 'desk' });
    expectSucceeded(await stack.waitJob(pid, job.id, 180_000));
    const imported = desk.calls.filter((c) => c.tool === 'desk_state_import').at(-1)!;
    expect(Buffer.from((imported.args.state as { data: string }).data, 'base64').toString('utf8')).toBe(
      'a staging a person made on the desk',
    );
    const [after] = await clipsOf(pid);
    expect(after!.previz).toMatchObject({
      status: 'ready',
      source: 'desk',
      stateHash: after!.deskState!.media.hash,
    });
    expect((await requirement(pid, 'previz.ready')).ok).toBe(true);
  }, 300_000);

  it('renders a scene a person staged on the desk before its previz, brought up to the plan', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    const sceneId = (await state(pid)).docs.screenplay.scenes[0].id;
    const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, { sceneId });
    expectSucceeded(await stack.waitJob(pid, plan.id));
    const [clip] = await clipsOf(pid);
    const name = `rideo-${pid}-${clip!.id}`;
    // the desk's state of the scene (the fake 3D-Editor reads its own JSON as a staging of the scene)
    const brief = await stack.api<any>('GET', `/projects/${pid}/clips/${clip!.id}/desk-brief`);
    const put = await fetch(`${stack.url}/api/projects/${pid}/clips/${clip!.id}/desk-state`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        'x-desk-state-format': '3d-editor.desk-state',
        'x-desk-state-version': '1',
      },
      body: JSON.stringify({ fake: '3d-editor', sceneId: clip!.id, brief, lineage: 'a-person' }),
    });
    expect(put.status).toBe(200);
    const before = desk.calls.length;
    const done = await staged(pid);
    expect(done.result).toMatchObject({ staged: 1, failed: 0 });
    const [after] = await clipsOf(pid);
    expect(after!.previz).toMatchObject({ status: 'ready', source: 'desk' });
    // never staged from the brief anew: imported, then updated to the plan
    const tools = desk.calls
      .slice(before)
      .filter((c) => c.args.project === name)
      .map((c) => c.tool);
    expect(tools).not.toContain('create_project');
    expect(tools.indexOf('desk_state_import')).toBeGreaterThanOrEqual(0);
    expect(tools.indexOf('desk_state_import')).toBeLessThan(tools.indexOf('desk_stage_brief'));
  }, 300_000);

  it("blocks a scene again from the desk's checks before it renders", async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    const sceneId = (await state(pid)).docs.screenplay.scenes[0].id;
    const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, { sceneId });
    expectSucceeded(await stack.waitJob(pid, plan.id));
    const [clip] = await clipsOf(pid);
    const first = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    const who = first.characterIds[0]!;
    // the desk sees the first shot's line crossed while its first member stands where the first blocking put them
    let firstX: number | undefined;
    desk.checks = (shotId, marks) => {
      const m = shotId === first.id ? marks[who] : undefined;
      if (!m) return [];
      firstX ??= m.x;
      return m.x === firstX
        ? [
            {
              code: 'line_crossed',
              severity: 'error',
              message: "The camera of shot 'Shot 1' crossed the line",
            },
          ]
        : [];
    };
    const name = `rideo-${pid}-${clip!.id}`;
    const before = desk.calls.length;
    try {
      await staged(pid);
    } finally {
      desk.checks = null;
    }
    const stagings = desk.calls
      .slice(before)
      .filter((c) => c.tool === 'desk_stage_brief' && c.args.project === name);
    // the brief, its blocking, and the blocking again after the desk's check
    expect(stagings).toHaveLength(3);
    const marksOf = (i: number) =>
      (stagings[i]!.args.blocking as { shots: Record<string, Record<string, { x: number }>> }).shots[
        first.id
      ]![who]!;
    expect(marksOf(2).x).toBeCloseTo(marksOf(1).x + 0.5, 5);
    const [after] = await clipsOf(pid);
    expect(after!.previz!.issues.map((i) => i.code)).not.toContain('line_crossed');
    expect(after!.previz!.warnings.join(' ')).not.toMatch(/checks? left/);
    expect(after!.previz!.blocking!.shots.find((b) => b.shotId === first.id)!.marks[0]!.x).toBeCloseTo(
      marksOf(2).x,
      5,
    );
  }, 300_000);

  it("makes the moves the desk's checks give itself before blocking again (docs/design/previz.md#the-desks-own-moves)", async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    const sceneId = (await state(pid)).docs.screenplay.scenes[0].id;
    const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, { sceneId });
    expectSucceeded(await stack.waitJob(pid, plan.id));
    const [clip] = await clipsOf(pid);
    const first = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    const who = first.characterIds[0]!;
    // the desk sees the first shot's first member too far from the other where the first blocking put them, and says
    // the move that answers it
    let firstX: number | undefined;
    desk.checks = (shotId, marks) => {
      const m = shotId === first.id ? marks[who] : undefined;
      if (!m) return [];
      firstX ??= m.x;
      return Math.abs(m.x - firstX) < 1e-6
        ? [
            {
              code: 'plan_mismatch',
              severity: 'warning',
              message:
                "The camera of shot 'Shot 1' disagrees with its plan: move them about 0.31 m across the frame",
              fix: { castId: who, dx: 0.31, dz: 0, part: 'all' },
            },
          ]
        : [];
    };
    const name = `rideo-${pid}-${clip!.id}`;
    const before = desk.calls.length;
    try {
      await staged(pid);
    } finally {
      desk.checks = null;
    }
    const stagings = desk.calls
      .slice(before)
      .filter((c) => c.tool === 'desk_stage_brief' && c.args.project === name);
    // the brief, its blocking, and that blocking moved as the desk said: answered, no second blocking of the model
    // (whose would move the mark 0.5 m)
    expect(stagings).toHaveLength(3);
    const marksOf = (i: number) =>
      (stagings[i]!.args.blocking as { shots: Record<string, Record<string, { x: number }>> }).shots[
        first.id
      ]![who]!;
    expect(marksOf(2).x).toBeCloseTo(marksOf(1).x + 0.31, 5);
    const [after] = await clipsOf(pid);
    expect(after!.previz!.warnings.join(' ')).toMatch(
      /S1: \S+ moved 0\.31 m as the desk's check of the staging asked/,
    );
    expect(after!.previz!.warnings.join(' ')).not.toMatch(/checks? left/);
    expect(after!.previz!.blocking!.shots.find((b) => b.shotId === first.id)!.marks[0]!.x).toBeCloseTo(
      marksOf(2).x,
      5,
    );
  }, 300_000);

  it('makes the moves the checks of a moved staging give in turn (docs/design/previz.md#the-desks-own-moves)', async () => {
    // the hiking film's round 60, scene 3: moved, its C3·S8 pair stood 1.6 head-widths apart from 2.2, the desk asking
    // 0.11 m more
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    const sceneId = (await state(pid)).docs.screenplay.scenes[0].id;
    const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, { sceneId });
    expectSucceeded(await stack.waitJob(pid, plan.id));
    const [clip] = await clipsOf(pid);
    const first = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    const who = first.characterIds[0]!;
    let firstX: number | undefined;
    const asks = (dx: number) => [
      {
        code: 'plan_mismatch',
        severity: 'warning' as const,
        message: `The camera of shot 'Shot 1' disagrees with its plan: move them about ${dx} m across the frame`,
        fix: { castId: who, dx, dz: 0, part: 'all' as const },
      },
    ];
    desk.checks = (shotId, marks) => {
      const m = shotId === first.id ? marks[who] : undefined;
      if (!m) return [];
      firstX ??= m.x;
      // where the blocking put it, two checks; moved 0.31 m, one, asking 0.2 m more; moved so, none
      if (Math.abs(m.x - firstX) < 1e-6)
        return [
          ...asks(0.31),
          {
            code: 'plan_mismatch',
            severity: 'warning' as const,
            message: "The camera of shot 'Shot 1' disagrees with its plan: the pair stand too far apart",
          },
        ];
      if (Math.abs(m.x - (firstX + 0.31)) < 1e-6) return asks(0.2);
      return [];
    };
    const name = `rideo-${pid}-${clip!.id}`;
    const before = desk.calls.length;
    try {
      await staged(pid);
    } finally {
      desk.checks = null;
    }
    const stagings = desk.calls
      .slice(before)
      .filter((c) => c.tool === 'desk_stage_brief' && c.args.project === name);
    // the brief, its blocking, moved 0.31 m, then 0.2 m more: answered, no second blocking of the model
    expect(stagings).toHaveLength(4);
    const xOf = (i: number) =>
      (stagings[i]!.args.blocking as { shots: Record<string, Record<string, { x: number }>> }).shots[
        first.id
      ]![who]!.x;
    expect(xOf(3)).toBeCloseTo(xOf(1) + 0.51, 5);
    const [after] = await clipsOf(pid);
    expect(after!.previz!.warnings.join(' ')).toMatch(/moved 0\.2(0)? m as the desk's check/);
    expect(after!.previz!.blocking!.shots.find((b) => b.shotId === first.id)!.marks[0]!.x).toBeCloseTo(
      xOf(3),
      5,
    );
  }, 300_000);

  it("takes no move of the desk's that brings other checks with it (docs/design/previz.md#the-desks-own-moves)", async () => {
    // the hiking film's round 60, scene 2: Rosie moved for C2·S7's air, its camera solved again a jump cut from C2·S6's
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    const sceneId = (await state(pid)).docs.screenplay.scenes[0].id;
    const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, { sceneId });
    expectSucceeded(await stack.waitJob(pid, plan.id));
    const [clip] = await clipsOf(pid);
    const first = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    const who = first.characterIds[0]!;
    // the first blocking's mark is asked to move 0.31 m; moved so, the cut into the shot is a jump cut
    let firstX: number | undefined;
    desk.checks = (shotId, marks) => {
      const m = shotId === first.id ? marks[who] : undefined;
      if (!m) return [];
      firstX ??= m.x;
      if (Math.abs(m.x - firstX) < 1e-6)
        return [
          {
            code: 'plan_mismatch',
            severity: 'warning',
            message:
              "The camera of shot 'Shot 1' disagrees with its plan: move them about 0.31 m across the frame",
            fix: { castId: who, dx: 0.31, dz: 0, part: 'all' },
          },
        ];
      if (Math.abs(m.x - (firstX + 0.31)) < 1e-6)
        return [{ code: 'jump_cut', severity: 'warning', message: "The cut to shot 'Shot 1' is a jump cut" }];
      return [];
    };
    const name = `rideo-${pid}-${clip!.id}`;
    const before = desk.calls.length;
    try {
      await staged(pid);
    } finally {
      desk.checks = null;
    }
    const stagings = desk.calls
      .slice(before)
      .filter((c) => c.tool === 'desk_stage_brief' && c.args.project === name);
    // the brief, its blocking, that blocking moved (a jump cut: not taken), and the model's own second blocking
    expect(stagings).toHaveLength(4);
    const xOf = (i: number) =>
      (stagings[i]!.args.blocking as { shots: Record<string, Record<string, { x: number }>> }).shots[
        first.id
      ]![who]!.x;
    expect(xOf(2)).toBeCloseTo(xOf(1) + 0.31, 5);
    const [after] = await clipsOf(pid);
    expect(after!.previz!.warnings.join(' ')).not.toMatch(/moved 0\.31 m as the desk's check/);
    expect(after!.previz!.blocking!.shots.find((b) => b.shotId === first.id)!.marks[0]!.x).toBeCloseTo(
      xOf(3),
      5,
    );
  }, 300_000);

  it('blocks with the model and renders in the look the project sets (docs/design/previz.md#the-setting)', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    const before = desk.calls.length;
    // the defaults: the text model, in colour
    await staged(pid);
    const [first] = await clipsOf(pid);
    expect(stack.gw.counters.lastModels['previz.block']).toBe(first!.previz!.blocking!.model);
    expect(first!.previz!.look).toBe('colour');
    const looks = () =>
      desk.calls
        .slice(before)
        .filter((c) => c.tool === 'export_video')
        .map((c) => c.args.look);
    expect(looks()).toEqual(['colour']);
    // another model on the text endpoint, and clay
    await stack.api('PATCH', `/projects/${pid}`, {
      settings: { previz: { model: 'kimi-k3.1-pro', look: 'clay' } },
    });
    const project = (await state(pid)).docs.project;
    expect(project.settings.previz).toMatchObject({
      enabled: true,
      blocking: true,
      model: 'kimi-k3.1-pro',
      look: 'clay',
    });
    const job = await stack.api<Job>('POST', `/projects/${pid}/clips/${first!.id}/previz`, {});
    expectSucceeded(await stack.waitJob(pid, job.id, 180_000));
    const [second] = await clipsOf(pid);
    expect(stack.gw.counters.lastModels['previz.block']).toBe('kimi-k3.1-pro');
    expect(second!.previz).toMatchObject({ look: 'clay', blocking: { model: 'kimi-k3.1-pro' } });
    expect(looks()).toEqual(['colour', 'clay']);
    // MCP sets them as REST does
    await client.callTool({
      name: 'project_update',
      arguments: { projectId: pid, settings: { previz: { model: 'auto', look: 'colour' } } },
    });
    expect((await state(pid)).docs.project.settings.previz).toMatchObject({ model: 'auto', look: 'colour' });
    // the studio's own model for the 3D-Editor, set on the Settings page: it blocks what names no other
    // (docs/design/previz.md#the-blocking), and only that
    const blockWith = async (model: string | null) => {
      // on an endpoint of its own, so the calls can be told from the text model's
      const url = model && 'https://desk.example.com/v1';
      await stack.api('PUT', '/settings', {
        values: { RIDEO_DESK_LLM_MODEL: model, RIDEO_DESK_LLM_PROXY_DOMAIN: url },
      });
      const again = await stack.api<Job>('POST', `/projects/${pid}/clips/${first!.id}/previz`, {});
      expectSucceeded(await stack.waitJob(pid, again.id, 180_000));
      const [clip] = await clipsOf(pid);
      expect(stack.gw.counters.lastModels['previz.block']).toBe(clip!.previz!.blocking!.model);
      return clip!.previz!.blocking!.model;
    };
    const text = first!.previz!.blocking!.model;
    const deskCalls = () => stack.gw.counters.proxyCalls['desk.example.com'] ?? 0;
    expect(deskCalls()).toBe(0);
    expect(await blockWith('glm-desk')).toBe('glm-desk');
    const made = deskCalls();
    expect(made).toBeGreaterThan(0);
    expect(stack.gw.counters.lastModels['screenplay.generate']).toBe(text);
    expect(await blockWith(null)).toBe(text);
    expect(deskCalls()).toBe(made);
  }, 300_000);

  it('blocks again only the shots its notes name, the others kept as they were (docs/design/previz.md#shot-scoped-re-blocking)', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    const shots = [...clip!.shots].sort((a, b) => a.index - b.index);
    expect(shots.length).toBeGreaterThan(1);
    const before = clip!.previz!.blocking!;
    // each shot carries the plan it was blocked on
    for (const b of before.shots) expect(b.plan).toMatch(/^[0-9a-f]{8}$/);
    const label = (i: number) => `C${clip!.index + 1}·S${i + 1}`;
    const job = await stack.api<Job>('POST', `/projects/${pid}/clips/${clip!.id}/previz`, {
      notes: [`${label(0)}: stage the first shot further right`],
    });
    expectSucceeded(await stack.waitJob(pid, job.id, 180_000));
    const input = stack.gw.counters.lastInputs['previz.block'] as {
      shots: { label: string; locked?: boolean }[];
    };
    expect(input.shots.map((s) => !!s.locked)).toEqual(shots.map((_, i) => i !== 0));
    const [after] = await clipsOf(pid);
    const blocking = after!.previz!.blocking!;
    for (const [i, shot] of shots.entries()) {
      const was = before.shots.find((b) => b.shotId === shot.id)!;
      const now = blocking.shots.find((b) => b.shotId === shot.id)!;
      if (i === 0) {
        // the named shot blocked again (the mock stages a named shot 0.5 m further right)
        expect(now.kept).toBeUndefined();
        if (now.marks.length) expect(now.marks[0]!.x).toBeCloseTo(was.marks[0]!.x + 0.5, 5);
      } else {
        expect(now.kept).toBe(true);
        expect(now.marks).toEqual(was.marks);
      }
    }
    // a note about the whole scene blocks every shot again
    const all = await stack.api<Job>('POST', `/projects/${pid}/clips/${clip!.id}/previz`, {
      notes: ['Keep one screen direction through the scene'],
    });
    expectSucceeded(await stack.waitJob(pid, all.id, 180_000));
    const whole = stack.gw.counters.lastInputs['previz.block'] as { shots: { locked?: boolean }[] };
    expect(whole.shots.some((s) => s.locked)).toBe(false);
    const [last] = await clipsOf(pid);
    expect(last!.previz!.blocking!.shots.some((b) => b.kept)).toBe(false);
  }, 300_000);

  it('tells the blocking when its notes change a blocking made in another set (docs/design/previz.md#shot-scoped-re-blocking)', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    const note = `C${clip!.index + 1}·S1: stage the first shot further right`;
    type BlockInput = { notes: string[]; shots: { locked?: boolean }[] };
    // the same set: the notes alone
    const same = await stack.api<Job>('POST', `/projects/${pid}/clips/${clip!.id}/previz`, { notes: [note] });
    expectSucceeded(await stack.waitJob(pid, same.id, 180_000));
    expect((stack.gw.counters.lastInputs['previz.block'] as BlockInput).notes).toEqual([note]);
    // the stream laid a metre off since: the note that the set changed leads, and every shot is blocked again
    desk.setShift = 1;
    try {
      const moved = await stack.api<Job>('POST', `/projects/${pid}/clips/${clip!.id}/previz`, {
        notes: [note],
      });
      expectSucceeded(await stack.waitJob(pid, moved.id, 180_000));
      const input = stack.gw.counters.lastInputs['previz.block'] as BlockInput;
      expect(input.notes).toEqual([PREVIZ_SET_CHANGED_NOTE, note]);
      expect(input.shots.some((s) => s.locked)).toBe(false);
    } finally {
      desk.setShift = 0;
    }
  }, 300_000);

  it('keeps the best blocking when blocking again after the checks fails', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    const sceneId = (await state(pid)).docs.screenplay.scenes[0].id;
    const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, { sceneId });
    expectSucceeded(await stack.waitJob(pid, plan.id));
    const [clip] = await clipsOf(pid);
    const first = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    // a check the text model cannot answer (the mock answers its re-blocking in prose, its repair too)
    desk.checks = (shotId, marks) =>
      shotId === first.id && Object.keys(marks).length
        ? [{ code: 'line_crossed', severity: 'error', message: 'An unanswerable crossing of the line' }]
        : [];
    const name = `rideo-${pid}-${clip!.id}`;
    const before = desk.calls.length;
    try {
      await staged(pid);
    } finally {
      desk.checks = null;
    }
    const stagings = desk.calls
      .slice(before)
      .filter((c) => c.tool === 'desk_stage_brief' && c.args.project === name);
    // the brief, its blocking, and that blocking staged again once the second answer failed
    expect(stagings).toHaveLength(3);
    expect(stagings[2]!.args.blocking).toEqual(stagings[1]!.args.blocking);
    const [after] = await clipsOf(pid);
    expect(after!.previz).toMatchObject({ status: 'ready' });
    expect(after!.previz!.blocking).not.toBeNull();
    expect(after!.previz!.warnings.join(' ')).toMatch(/the best blocking so far is kept/);
  }, 300_000);

  it('stages the set pieces the story needs and the beats of a shot', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    const sceneId = (await state(pid)).docs.screenplay.scenes[0].id;
    const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, { sceneId });
    expectSucceeded(await stack.waitJob(pid, plan.id));
    const [clip] = await clipsOf(pid);
    const first = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    // the mock's blocking builds a pine for a shot "by the pine", and its first member looks up at it
    await stack.api('PATCH', `/projects/${pid}/clips/${clip!.id}/shots/${first.id}`, {
      description: `${first.description} They stand by the pine.`,
    });
    const before = desk.calls.length;
    await staged(pid);
    const name = `rideo-${pid}-${clip!.id}`;
    const blocked = desk.calls
      .slice(before)
      .filter((c) => c.tool === 'desk_stage_brief' && c.args.project === name && c.args.blocking)
      .at(-1)!;
    const blocking = blocked.args.blocking as {
      pieces: { id: string; label: string; model?: string }[];
      shots: Record<string, Record<string, { beats?: unknown[] }>>;
    };
    expect(blocking.pieces).toEqual([
      expect.objectContaining({ id: 'piece-1', label: 'pine tree', model: 'pine_tree', height: 8 }),
    ]);
    const who = first.characterIds[0]!;
    expect(blocking.shots[first.id]![who]!.beats).toEqual([{ atSec: 1, pose: 'look_up', lookAt: 'piece-1' }]);
    // the clip keeps them: a blocking again starts from them
    const [after] = await clipsOf(pid);
    expect(after!.previz!.blocking!.pieces).toEqual([
      expect.objectContaining({ id: 'piece-1', model: 'pine_tree' }),
    ]);
    expect(after!.previz!.blocking!.shots.find((s) => s.shotId === first.id)!.marks[0]!.beats).toEqual([
      { atSec: 1, pose: 'look_up', lookAt: 'piece-1' },
    ]);
  }, 300_000);

  it('keeps every fix’s notes when a scene is staged again while its staging waits or runs', async () => {
    const pid = await atTheDesk();
    await staged(pid);
    const [a, b] = await clipsOf(pid);
    const stage = (clipId: string, notes: string[]) =>
      stack.api<Job>('POST', `/projects/${pid}/clips/${clipId}/previz`, { notes });
    const job = (id: string) => stack.api<Job>('GET', `/projects/${pid}/jobs/${id}`);
    let release = () => {};
    desk.hold = new Promise<void>((r) => {
      release = r;
    });
    try {
      // scene 1's staging held running on the desk
      const first = await stage(a!.id, ['one']);
      for (let i = 0; (await job(first.id)).status !== 'running'; i++) {
        if (i > 600) throw new Error('the staging never started');
        await new Promise((r) => setTimeout(r, 50));
      }
      // asked again while it runs: queued after it, and a third request joins that one
      const next = await stage(a!.id, ['two']);
      const third = await stage(a!.id, ['three']);
      expect(next.id).not.toBe(first.id);
      expect(third.id).toBe(next.id);
      // scene 2 waits for the desk: its requests are one staging with both notes
      const b1 = await stage(b!.id, ['four']);
      const b2 = await stage(b!.id, ['five', 'four']);
      expect(b2.id).toBe(b1.id);
      release();
      desk.hold = null;
      for (const id of [first.id, next.id, b1.id]) expectSucceeded(await stack.waitJob(pid, id, 180_000));
      expect((await job(next.id)).params.notes).toEqual(['two', 'three']);
      expect((await job(b1.id)).params.notes).toEqual(['four', 'five']);
      // each scene's previz records the notes its last staging addressed
      const [a2, b3] = await clipsOf(pid);
      expect(a2!.previz!.notes).toEqual(['two', 'three']);
      expect(b3!.previz!.notes).toEqual(['four', 'five']);
    } finally {
      release();
      desk.hold = null;
    }
    await stack.waitIdle(pid);
  }, 300_000);

  it("keeps a shot's camera changed while its scene stages, for the staging after it", async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    const shot = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    const patch = (camera: Record<string, unknown>) =>
      stack.api('PATCH', `/projects/${pid}/clips/${clip!.id}/shots/${shot.id}`, { camera });
    const cameraOf = async () => (await clipsOf(pid))[0]!.shots.find((s) => s.id === shot.id)!.camera;
    const stage = async () => {
      const job = await stack.api<Job>('POST', `/projects/${pid}/clips/${clip!.id}/previz`, {
        notes: ['S1'],
      });
      return job;
    };
    await patch({ movement: 'dolly_in', move: 'push_in', lensMm: 50 });
    let release = () => {};
    desk.hold = new Promise<void>((r) => {
      release = r;
    });
    try {
      // staged from a brief with the push in, held on the desk once it has it
      const from = desk.calls.length;
      const job = await stage();
      for (let i = 0; !desk.calls.slice(from).some((c) => c.tool === 'desk_stage_brief'); i++) {
        if (i > 1200) throw new Error('the staging never reached the desk');
        await new Promise((r) => setTimeout(r, 50));
      }
      // a review's fix locks the shot off meanwhile
      await patch({ movement: 'static', move: 'locked_off', lensMm: 80 });
      release();
      desk.hold = null;
      expectSucceeded(await stack.waitJob(pid, job.id, 180_000));
    } finally {
      release();
      desk.hold = null;
    }
    await stack.waitIdle(pid);
    // the fix's camera stays: not the push in and lens the staging staged (the fake desk's 40 mm)
    expect(await cameraOf()).toMatchObject({ movement: 'static', move: 'locked_off', lensMm: 80 });
    // the staging after it, briefed with it, writes its lens and move back
    expectSucceeded(await stack.waitJob(pid, (await stage()).id, 180_000));
    await stack.waitIdle(pid);
    expect(await cameraOf()).toMatchObject({ movement: 'static', move: 'locked_off', lensMm: 40 });
  }, 300_000);

  it('records a failed staging with its error and keeps what the shots followed', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    const followed = clip!.shots.map((s) => s.motionReference?.resourceId);
    desk.failing.set('export_video', 'the renderer is out of memory');
    try {
      const job = await stack.api<Job>('POST', `/projects/${pid}/clips/${clip!.id}/previz`, {});
      const failed = await stack.waitJob(pid, job.id, 180_000);
      expect(failed.status).toBe('failed');
      expect(failed.error).toMatchObject({ code: 'desk_failed' });
    } finally {
      desk.failing.delete('export_video');
    }
    const [after] = await clipsOf(pid);
    expect(after!.previz).toMatchObject({ status: 'failed', error: { code: 'desk_failed' } });
    expect(after!.previz!.error!.message).toMatch(/out of memory/);
    expect(after!.shots.map((s) => s.motionReference?.resourceId)).toEqual(followed);
    expect((await requirement(pid, 'previz.ready')).details.join(' ')).toMatch(/previz failed/);
  }, 300_000);

  it('reviews the previz, restages a misstaged scene with its note and passes the gate', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 }, review: { previz: true, maxRounds: 2 } });
    await staged(pid);
    // the review that followed the staging passed (the mock scores 8 unless a shot is misstaged)
    const first = (await state(pid)).docs.aiReviews.previz as StageReview;
    expect(first).toMatchObject({ status: 'succeeded', verdict: { passed: true } });
    const [clip] = await clipsOf(pid);
    const shot = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    await stack.api('PATCH', `/projects/${pid}/clips/${clip!.id}/shots/${shot.id}`, {
      description: `${shot.description} (misstaged)`,
    });
    await staged(pid);
    const review = (await state(pid)).docs.aiReviews.previz as StageReview;
    expect(review.verdict!.passed).toBe(true);
    expect(review.round).toBe(2);
    expect(review.history.some((h) => !h.passed && h.applied > 0)).toBe(true);
    const applied = review.recommendations.find((r) => r.action?.kind === 'restage_scene');
    expect(applied).toMatchObject({ status: 'applied', action: { clipId: clip!.id } });
    const [after] = await clipsOf(pid);
    expect(after!.previz!.notes.join(' ')).toContain('C1·S1');
    const gate = await stack.api<any>('POST', `/projects/${pid}/workflow/approve`, {
      gate: 'previz_approved',
    });
    expect(gate.stage).toBe('storyboard');
  }, 600_000);

  it('revises a shot to the framing its new words lead with when the fix gives none', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 }, review: { previz: true, maxRounds: 2 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    const shot = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    // a wide the plan calls a medium, on a 28 mm tracking camera: the mock's fix rewrites the words ("Locked-off
    // 35 mm medium of …") only
    await stack.api('PATCH', `/projects/${pid}/clips/${clip!.id}/shots/${shot.id}`, {
      description: `${shot.description} (misframed)`,
      camera: { framing: 'wide', movement: 'tracking', move: 'tracking_follow', lensMm: 28 },
    });
    await staged(pid);
    const review = (await state(pid)).docs.aiReviews.previz as StageReview;
    const fix = review.recommendations.find((r) => r.action?.kind === 'revise_shot');
    expect(fix).toMatchObject({ status: 'applied', action: { framing: 'medium' } });
    const [after] = await clipsOf(pid);
    const revised = after!.shots.find((s) => s.id === shot.id)!;
    expect(revised.description).toMatch(/^Locked-off 35 mm medium/);
    // the camera its words say: a medium, locked off (cameraWords), the move the desk was briefed with and wrote
    // back (the fake desk solves every camera to 40 mm)
    expect(revised.camera).toMatchObject({ framing: 'medium', movement: 'static', move: 'locked_off' });
    expect(review.verdict!.passed).toBe(true);
  }, 600_000);

  it('revises a shot to the framing its own words lead with when the fix leaves them', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 }, review: { previz: true, maxRounds: 2 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    const shot = [...clip!.shots].sort((a, b) => a.index - b.index)[0]!;
    // words that lead with a locked-off medium on a wide dolly: the mock's fix names the shot and changes nothing
    // in it
    await stack.api('PATCH', `/projects/${pid}/clips/${clip!.id}/shots/${shot.id}`, {
      description: 'Locked-off 35 mm medium of the two at the gate (misframed).',
      camera: { framing: 'wide', movement: 'dolly_in', move: 'push_in' },
    });
    await staged(pid);
    const review = (await state(pid)).docs.aiReviews.previz as StageReview;
    const fix = review.recommendations.find((r) => r.action?.kind === 'revise_shot');
    expect(fix).toMatchObject({ status: 'applied' });
    const [after] = await clipsOf(pid);
    const revised = after!.shots.find((s) => s.id === shot.id)!;
    expect(revised.camera).toMatchObject({ framing: 'medium', movement: 'static', move: 'locked_off' });
    expect(review.verdict!.passed).toBe(true);
  }, 600_000);

  it("revises a shot's planned layout with its words when the fix restates it", async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 }, review: { previz: true, maxRounds: 2 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    const shot = [...clip!.shots].sort((a, b) => a.index - b.index).find((s) => s.characterIds.length)!;
    // a layout of someone the project does not have is refused
    await expect(
      stack.api('PATCH', `/projects/${pid}/clips/${clip!.id}/shots/${shot.id}`, {
        layout: [{ characterId: 'chr_nobodyhere0000', side: 'left', facing: 'right' }],
      }),
    ).rejects.toMatchObject({ status: 404 });
    // a plan that faces the cast right: the mock's fix rewrites the words and turns them left in its layout
    await stack.api('PATCH', `/projects/${pid}/clips/${clip!.id}/shots/${shot.id}`, {
      description: `${shot.description} (misfaced)`,
      layout: shot.characterIds.map((characterId) => ({ characterId, side: 'left', facing: 'right' })),
    });
    await staged(pid);
    const review = (await state(pid)).docs.aiReviews.previz as StageReview;
    const fix = review.recommendations.find((r) => r.action?.kind === 'revise_shot');
    expect(fix).toMatchObject({ status: 'applied' });
    const [after] = await clipsOf(pid);
    const revised = after!.shots.find((s) => s.id === shot.id)!;
    expect(revised.description).toMatch(/facing frame left\.$/);
    expect(revised.layout).toEqual(
      shot.characterIds.map((characterId) => ({ characterId, side: 'right', facing: 'left' })),
    );
    expect(review.verdict!.passed).toBe(true);
  }, 600_000);

  it('stages through MCP as through REST', async () => {
    const pid = await atTheDesk({ storyboard: { scenes: 1 } });
    await staged(pid);
    const [clip] = await clipsOf(pid);
    const res = (await client.callTool({
      name: 'previz_stage',
      arguments: { projectId: pid, clipId: clip!.id, notes: ['Keep everyone on the path.'] },
    })) as { content: { text: string }[]; isError?: boolean };
    expect(res.isError).toBeFalsy();
    const job = JSON.parse(res.content[0]!.text) as Job;
    expect(job).toMatchObject({ kind: 'previz.stage', params: { clipId: clip!.id, source: 'brief' } });
    expectSucceeded(await stack.waitJob(pid, job.id, 180_000));
    const [after] = await clipsOf(pid);
    expect(after!.previz!.notes).toEqual(['Keep everyone on the path.']);
  }, 300_000);
});

describe('the Director’s desk stage in the workflow', () => {
  it('is passed over while the previz is off', async () => {
    const { projectId: pid } = await readyStoryProject(stack, { previz: { enabled: false } });
    await approveUntil(pid, 'desk');
    const w = await workflow(pid);
    expect(w.stage).toBe('storyboard');
    expect(w.stages.find((s: any) => s.id === 'desk')).toMatchObject({ status: 'done', skipped: true });
    const project = (await state(pid)).docs.project;
    expect(project.workflow.approvals.previz_approved).toMatchObject({
      skipped: true,
      actor: { kind: 'system' },
    });
    // reopening it stays possible
    await stack.api('POST', `/projects/${pid}/workflow/reopen`, { stage: 'desk' });
    expect((await workflow(pid)).stage).toBe('desk');
  }, 300_000);

  it('refuses to stage a previz with the previz off, and without a 3D-Editor', async () => {
    const p = await stack.api<{ id: string }>('POST', '/projects', { kind: 'story', title: 'Off' });
    await expect(stack.api('POST', `/projects/${p.id}/previz`)).rejects.toMatchObject({
      status: 422,
      body: { code: 'validation_error' },
    });
    const bare = await startStack();
    try {
      const q = await bare.api<{ id: string; settings: any }>('POST', '/projects', {
        kind: 'story',
        title: 'No desk',
        settings: { previz: { enabled: true } },
      });
      const err = await bare.api('POST', `/projects/${q.id}/previz`).catch((e) => e as ApiError);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(503);
      expect((err as ApiError).body.code).toBe('desk_unavailable');
      // new projects of a studio without a 3D-Editor have the previz off
      const r = await bare.api<{ id: string }>('POST', '/projects', { kind: 'story', title: 'Default' });
      expect(
        (await bare.api<any>('GET', `/projects/${r.id}/state`)).docs.project.settings.previz.enabled,
      ).toBe(false);
    } finally {
      await bare.stop();
    }
    // and on with one
    const on = await stack.api<{ id: string }>('POST', '/projects', { kind: 'story', title: 'Default' });
    expect((await state(on.id)).docs.project.settings.previz.enabled).toBe(true);
  }, 300_000);
});
