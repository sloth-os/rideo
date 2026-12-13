import type { Clip, Feedback, Job } from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEditorWorker } from '../helpers/editor-worker';
import { expectSucceeded, readyStoryProject, type Stack, startStack } from '../helpers/stack';

/** Master takes and coverage (docs/design/coverage.md) on the mock's HappyWan: a scene from references, up to 45 s. */
let stack: Stack;
beforeAll(async () => {
  // With an audio-visual model, so a voiced take is heard
  stack = await startStack({ env: { RIDEO_OMNI_MODEL: 'mock-omni' } });
}, 60_000);
afterAll(async () => stack?.stop());

const requestOf = (taskId: string) => stack.gw.store.requests.get(taskId) as any;
const clipNow = async (pid: string, clipId: string) =>
  (await stack.api<any>('GET', `/projects/${pid}/state`)).docs.clips[clipId] as Clip;
const jobsOf = (pid: string) => stack.api<Job[]>('GET', `/projects/${pid}/jobs`);
const selected = (clip: Clip) =>
  [...clip.shots]
    .sort((a, b) => a.index - b.index)
    .map((s) => s.takes.find((t) => t.id === s.selectedTakeId)!);

/** A scene of three 10 s shots on a model that plays a scene from references, its takes voiced by the model. */
async function masterScene(settings: Record<string, unknown> = {}) {
  const { projectId: pid, state } = await readyStoryProject(stack, {
    storyboard: { enabled: false },
    targetDurationSec: 60,
    pilotDurationSec: 30,
    consistency: { qualityChecks: false },
    models: { video: 'mock-happywan-v1' },
    generation: { includeAudio: true, sequenceStart: 'references', sceneTake: 'master' },
    dialogue: { mode: 'off' },
    ...settings,
  });
  const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, {
    sceneId: state.docs.screenplay.scenes[0].id,
  });
  expectSucceeded(await stack.waitJob(pid, plan.id));
  const clip = Object.values<Clip>((await stack.api<any>('GET', `/projects/${pid}/state`)).docs.clips)[0]!;
  const shots = [...clip.shots].sort((a, b) => a.index - b.index);
  expect(shots.map((s) => s.durationSec)).toEqual([10, 10, 10]);
  return { pid, clip, shots };
}

async function generate(pid: string, clipId: string) {
  const job = await stack.api<Job>('POST', `/projects/${pid}/clips/${clipId}/generate`);
  expectSucceeded(await stack.waitJob(pid, job.id, 240_000));
  await stack.waitIdle(pid);
}

/** Calls of an LLM task that succeeded, from the studio's metrics. */
async function callsOf(task: string): Promise<number> {
  const text = await (await fetch(`${stack.url}/metrics`)).text();
  const line = text
    .split('\n')
    .find((l) => l.startsWith(`rideo_llm_calls_total{status="ok",task="${task}"}`));
  return line ? Number(line.split(' ').at(-1)) : 0;
}

describe('master takes and coverage', () => {
  it('makes a scene as one master take, reads it, and cuts every shot from it through its window', async () => {
    const { pid, clip, shots } = await masterScene();
    // The planner was told the scene is one continuous take (docs/design/coverage.md#the-request)
    expect((stack.gw.counters.lastInputs['clip.plan'] as any).masterTake).toEqual({ maxDurationSec: 45 });
    // The first shot a wide of both, the second a close shot of one of them
    const [a, b] = shots[0]!.characterIds as [string, string];
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shots[0]!.id}`, {
      camera: { framing: 'wide', movement: 'static' },
      characterIds: [a, b],
    });
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shots[1]!.id}`, {
      camera: { framing: 'close_up', movement: 'static' },
      characterIds: [b],
    });
    await generate(pid, clip.id);
    const jobs = await jobsOf(pid);
    const groups = jobs.filter((j) => j.kind === 'shot.group');
    expect(groups.map((j) => j.params.shotIds)).toEqual([shots.map((s) => s.id)]);
    expect(groups[0]!.result).toMatchObject({ shots: 3, passed: 3, remade: 0, tasks: 1 });
    expect(jobs.filter((j) => j.kind === 'shot.generate')).toHaveLength(0);

    const done = await clipNow(pid, clip.id);
    // The take is kept on the clip, as the model made it, with what was read from it
    expect(done.masters).toHaveLength(1);
    const master = done.masters[0]!;
    expect(master.shotIds).toEqual(shots.map((s) => s.id));
    expect(master.video.path).toMatch(/^media\/masters\//);
    expect(master.video.durationSec).toBeCloseTo(30, 0);
    expect(master.request.prompt).toContain('One continuous take of 30 seconds with no cut inside it');
    expect(master.request.prompt).toContain('0:10–0:20:');
    expect(master.cast!.frames.length).toBeGreaterThan(50);
    expect(master.cast!.failed).toBe(0);
    expect(Object.keys(master.cast!.frames[0]!.cast).sort()).toEqual([a, b].sort());
    // the mock's takes carry a tone from end to end: one island, nothing said
    expect(master.sound).toMatchObject({ hearings: 2, lines: [], music: [] });
    expect(master.sound!.islands.length).toBeGreaterThanOrEqual(1);

    // The request: references only, the camera locked
    const request = requestOf(master.gatewayTaskIds[0]!);
    expect(request.parameters).toMatchObject({
      camera_motion: 'fixed',
      include_audio: true,
      duration_seconds: 30,
    });
    const roles = request.input.map((p: { role?: string }) => p.role);
    expect(roles).not.toContain('first_frame');
    expect(roles.filter((r: string) => r === 'reference_image').length).toBe(master.request.referenceCount);
    expect(request.input[0].text).toContain('The camera is locked off on a tripod');
    expect(request.input[0].text).not.toContain('Hard cut');

    // Every shot's take is cut from it: contiguous seconds, the wide whole, the close shot a window on its character
    const takes = selected(done);
    for (const [k, t] of takes.entries()) {
      expect(t.request.multiShot).toEqual({ index: k, of: 3, cut: 'master' });
      expect(t.cover!.masterId).toBe(master.id);
      expect(t.video!.width).toBe(320);
      expect(t.video!.height).toBe(180);
      expect(t.video!.durationSec).toBeCloseTo(t.cover!.out - t.cover!.in, 0);
      expect(t.cover!.framing).toEqual([]);
    }
    expect(takes.map((t) => t.cover!.in)).toEqual([0, takes[0]!.cover!.out, takes[1]!.cover!.out]);
    expect(takes[2]!.cover!.out).toBeCloseTo(30, 0);
    // a hold of ten seconds on the whole frame is a slow push toward the two of them (coverage.push)
    const wide = takes[0]!.cover!;
    expect(wide.window!.from).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(wide.window!.to!.w).toBeGreaterThanOrEqual(0.8);
    expect(wide.window!.to!.w).toBeLessThan(1);
    expect(wide.rows).toBe(Math.round(1080 * wide.window!.to!.h));
    const close = takes[1]!.cover!;
    expect(close.window).not.toBeNull();
    expect(close.subjects).toEqual([b]);
    expect(close.rows).toBeGreaterThanOrEqual(540);
    expect(close.rows).toBeLessThan(1080);
    // the window holds its character's head and leaves the other one out: at most 2 % of its box inside, as a
    // located box's edge is not exact (docs/design/coverage.md#framing-from-the-figures)
    const frame = master.cast!.frames.find((f) => f.t >= close.in)!;
    const [head, other] = [frame.cast[b]!.head!, frame.cast[a]!.body];
    const w = close.window!.from;
    expect(head[0]).toBeGreaterThan(w.x);
    expect(head[2]).toBeLessThan(w.x + w.w);
    expect(head[1]).toBeGreaterThan(w.y);
    const ix = Math.max(0, Math.min(other[2], w.x + w.w) - Math.max(other[0], w.x));
    const iy = Math.max(0, Math.min(other[3], w.y + w.h) - Math.max(other[1], w.y));
    expect((ix * iy) / ((other[2] - other[0]) * (other[3] - other[1]))).toBeLessThanOrEqual(0.02);

    const metrics = await (await fetch(`${stack.url}/metrics`)).text();
    expect(metrics).toMatch(/rideo_master_takes_total\{outcome="cut"\} 1/);
    expect(metrics).toMatch(/rideo_coverage_shots_total\{framing="window"\} [1-9]/);
    expect(metrics).toMatch(/rideo_coverage_shots_total\{framing="push"\} [1-9]/);
    expect(metrics).toMatch(/rideo_sequence_splits_total\{cut="master"\} 1/);
  }, 420_000);

  it('keeps a cut clear of the lines heard on both sides, and says when it lands inside a sound', async () => {
    const { pid, clip, shots } = await masterScene({ coverage: { push: false } });
    const state = await stack.api<any>('GET', `/projects/${pid}/state`);
    const name = (id: string | null) => state.docs.characters[id ?? '']?.name ?? '';
    const [first, second] = [shots[0]!.dialogue[0]!, shots[1]!.dialogue[0]!];
    expect(first.line && second.line).toBeTruthy();
    // The second shot's line is heard a second before its planned start at 10 s
    stack.gw.heardLines({
      lines: [
        { who: name(first.characterId), text: first.line, start: 2, end: 6 },
        { who: name(second.characterId), text: second.line, start: 9, end: 11 },
      ],
      music: { present: true, stretches: [{ start: 20, end: 26, what: 'a soft melody' }] },
    });
    try {
      await generate(pid, clip.id);
    } finally {
      stack.gw.heardLines(null);
    }
    const done = await clipNow(pid, clip.id);
    const master = done.masters[0]!;
    expect(master.sound!.lines.map((l) => [l.characterId, l.start, l.end])).toEqual([
      [first.characterId, 2, 6],
      [second.characterId, 9, 11],
    ]);
    // both hearings named the music: the stretch is kept (nothing takes it out)
    expect(master.sound!.music).toEqual([[20, 26]]);
    const takes = selected(done);
    // the first cut: after the first line, before the second: 0.15 s clear of the line that starts at 9 s
    expect(takes[0]!.cover!.out).toBeCloseTo(8.85, 2);
    expect(takes[1]!.cover!.in).toBeCloseTo(8.85, 2);
    expect(takes[1]!.cover!.out).toBeCloseTo(20, 1);
    // the mock's tone runs from end to end: there is no gap to cut in
    expect(takes[1]!.cover!.notes).toContain('it cuts in inside a sound');
    // with the push off a wide stays the whole frame
    await expect(
      stack.api('PATCH', `/projects/${pid}`, { settings: { coverage: { maxPunch: 5 } } }),
    ).rejects.toMatchObject({ status: 422 });
  }, 420_000);

  it('cuts a shot again from its master without a generation, and refuses a window that cuts a figure', async () => {
    const { pid, clip, shots } = await masterScene({ coverage: { push: false } });
    const [a, b] = shots[0]!.characterIds as [string, string];
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shots[1]!.id}`, {
      camera: { framing: 'close_up', movement: 'static' },
      characterIds: [b],
    });
    await generate(pid, clip.id);
    const before = await clipNow(pid, clip.id);
    const master = before.masters[0]!;
    const old = selected(before)[1]!;
    expect(old.cover!.subjects).toEqual([b]);
    const videos = (await jobsOf(pid)).filter((j) => j.kind === 'shot.group').length;
    const recut = `/projects/${pid}/clips/${clip.id}/shots/${shots[1]!.id}/recut`;

    // A window whose left edge passes through the other character: refused, with who is cut
    const body = master.cast!.frames.find((f) => f.t >= old.cover!.in)!.cast[a]!.body;
    const through = { from: { x: (body[0] + body[2]) / 2, y: 0, w: 0.5, h: 0.5 } };
    await expect(stack.api('POST', recut, { window: through })).rejects.toMatchObject({
      status: 422,
      body: { code: 'coverage_cuts_a_figure' },
    });
    await expect(stack.api('POST', recut, {})).rejects.toMatchObject({ status: 422 });
    await expect(stack.api('POST', recut, { subjects: [a], window: null })).rejects.toMatchObject({
      status: 422,
    });

    // The same shot, of the other character now
    const job = await stack.api<Job>('POST', recut, { subjects: [a] });
    expectSucceeded(await stack.waitJob(pid, job.id));
    const after = await clipNow(pid, clip.id);
    const shot = after.shots.find((s) => s.id === shots[1]!.id)!;
    expect(shot.takes).toHaveLength(2);
    const take = shot.takes.find((t) => t.id === shot.selectedTakeId)!;
    expect(take.id).not.toBe(old.id);
    expect(take.derivedFrom).toEqual({ takeId: old.id, op: 'recut' });
    // the first character stands at the frame's left quarter: no window of the film's shape holds it without the one
    // beside it, so the shot is of both
    expect(take.cover).toMatchObject({
      masterId: master.id,
      in: old.cover!.in,
      out: old.cover!.out,
      subjects: [a, b],
    });
    expect(take.cover!.window!.from.x).not.toBe(old.cover!.window!.from.x);
    expect(take.cover!.framing).toEqual([]);
    expect(take.video!.path).not.toBe(old.video!.path);
    expect(take.video!.durationSec).toBeCloseTo(old.video!.durationSec!, 0);
    // no video was generated for it
    expect((await jobsOf(pid)).filter((j) => j.kind === 'shot.group').length).toBe(videos);
    expect(take.gatewayTaskIds).toEqual(old.gatewayTaskIds);

    // The whole frame, other seconds; and a window that cuts someone when it is forced
    const whole = await stack.api<Job>('POST', recut, { window: null, in: 12, out: 15.5 });
    expectSucceeded(await stack.waitJob(pid, whole.id));
    const forced = await stack.api<Job>('POST', recut, { window: through, force: true });
    expectSucceeded(await stack.waitJob(pid, forced.id));
    const last = await clipNow(pid, clip.id);
    const final = last.shots.find((s) => s.id === shots[1]!.id)!;
    expect(final.takes).toHaveLength(4);
    expect(final.takes[2]!.cover).toMatchObject({ window: null, in: 12, out: 15.5, rows: 1080 });
    expect(final.takes[2]!.video!.durationSec).toBeCloseTo(3.5, 0);
    const cut = final.takes.find((t) => t.id === final.selectedTakeId)!.cover!;
    expect(
      cut.framing.some((i) => i.characterId === a && (i.what === 'sliced' || i.what === 'headcut')),
    ).toBe(true);

    // A shot whose take is a render of its own has no master to be cut from
    const {
      pid: other,
      clip: plain,
      shots: plainShots,
    } = await masterScene({
      generation: { includeAudio: true, sequenceStart: 'references', sceneTake: 'cuts' },
    });
    await generate(other, plain.id);
    await expect(
      stack.api('POST', `/projects/${other}/clips/${plain.id}/shots/${plainShots[0]!.id}/recut`, {
        window: null,
      }),
    ).rejects.toMatchObject({ status: 409, body: { code: 'coverage_no_master' } });
    const metrics = await (await fetch(`${stack.url}/metrics`)).text();
    expect(metrics).toMatch(/rideo_coverage_recuts_total\{outcome="cut"\} 3/);
    expect(metrics).toMatch(/rideo_coverage_recuts_total\{outcome="refused"\} [2-9]/);
    expect(metrics).toMatch(/rideo_coverage_cut_figures_total [1-9]/);
  }, 600_000);

  it('reviews the cut on the anchored yardstick: each scene watched twice as video, its blow-ups measured', async () => {
    const { pid, clip, shots } = await masterScene({
      review: { scenes: true, sceneFixes: 0, rubric: 'anchored', watchScenes: true, judgeSamples: 2 },
    });
    const b = shots[0]!.characterIds[1]!;
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shots[1]!.id}`, {
      camera: { framing: 'close_up', movement: 'static' },
      characterIds: [b],
    });
    await generate(pid, clip.id);
    const done = await clipNow(pid, clip.id);
    const close = selected(done)[1]!.cover!;
    expect(close.rows).toBeLessThan(1080);
    // The scene review before the edit: the export's yardstick, with what was measured on the full-size picture
    // (docs/design/feedback.md#the-yardstick)
    expect(done.review).toMatchObject({ status: 'succeeded', rubric: 'anchored' });
    const gate = stack.gw.counters.lastInputs['feedback.scene'] as any;
    expect(gate.signals.soft).toEqual(expect.arrayContaining([{ shot: 1, rows: close.rows }]));
    expect(gate.signals.cutOff).toEqual([]);

    await stack.api('POST', `/projects/${pid}/clips/${clip.id}/approve`);
    await stack.api('POST', `/projects/${pid}/timeline/assemble`, {});
    const before = await callsOf('feedback.scene');
    const editor = await startEditorWorker(stack, pid);
    const exp = await stack.api<any>('POST', `/projects/${pid}/exports`, { quality: 'draft' });
    expect((await stack.waitExport(pid, exp.export.id)).status).toBe('succeeded');
    let job: Job | undefined;
    await expect
      .poll(
        async () => {
          job = (await jobsOf(pid)).find((j) => j.kind === 'export.feedback');
          return job?.id;
        },
        { timeout: 60_000 },
      )
      .toBeTruthy();
    expectSucceeded(await stack.waitJob(pid, job!.id, 240_000));
    await editor.stop();

    const [fb] = await stack.api<Feedback[]>('GET', `/projects/${pid}/feedback`);
    expect(fb).toMatchObject({ status: 'succeeded', rubric: 'anchored', samples: 2, watched: true });
    // Each scene watched twice, as video with its strips; the mock answers alike, so nothing is apart
    expect((await callsOf('feedback.scene')) - before).toBe(2);
    const watched = stack.gw.counters.lastInputs['feedback.scene'] as any;
    expect(watched.watching).toBe(true);
    expect(watched.shots.map((x: { video?: unknown }) => !!x.video)).toEqual([true, true, true]);
    expect(Object.values(fb!.scenes[0]!.spread).length).toBeGreaterThan(0);
    for (const v of Object.values(fb!.scenes[0]!.spread)) expect(v).toBe(0);
    // The blow-ups among the signals, and in the review's input
    expect(fb!.signals.soft.map((x) => x.rows)).toContain(close.rows);
    expect(fb!.signals.cutOff).toEqual([]);
    expect(watched.signals.soft).toEqual(expect.arrayContaining([{ shot: 1, rows: close.rows }]));
    // The six scores that weigh the scenes are the scenes' (one scene here); storytelling and editing the film's
    expect(fb!.scores.continuity).toBe(fb!.scenes[0]!.scores.continuity);
    expect(fb!.scores.cinematography).toBe(fb!.scenes[0]!.scores.cinematography);
    const metrics = await (await fetch(`${stack.url}/metrics`)).text();
    expect(metrics).toMatch(/rideo_feedback_spread_count\{dimension="storytelling"\} 1/);
  }, 600_000);
});
