import type { Clip, Job } from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectSucceeded, readyStoryProject, type Stack, startStack } from '../helpers/stack';

/** Multi-shot generation (docs/design/multi-shot.md) with the mock's multi-shot model. */
let stack: Stack;
beforeAll(async () => {
  // With an audio-visual model, so a voiced segment's lines are heard (the sound check)
  stack = await startStack({ env: { RIDEO_OMNI_MODEL: 'mock-omni' } });
}, 60_000);
afterAll(async () => stack?.stop());

const requestOf = (taskId: string) => stack.gw.store.requests.get(taskId) as any;
const clipNow = async (pid: string, clipId: string) =>
  (await stack.api<any>('GET', `/projects/${pid}/state`)).docs.clips[clipId] as Clip;
const jobsOf = (pid: string) => stack.api<Job[]>('GET', `/projects/${pid}/jobs`);

/**
 * A scene planned into three 10 s shots (on the 10 s mock model), then generated with the multi-shot model (four
 * shots, 20 s per request): the first two render together, the third alone.
 */
async function threeShotClip(settings: Record<string, unknown> = {}) {
  const { projectId: pid, state } = await readyStoryProject(stack, {
    storyboard: { enabled: false },
    targetDurationSec: 60,
    pilotDurationSec: 30,
    // identity only, unless a test asks for the quality checks
    consistency: { qualityChecks: false },
    ...settings,
  });
  const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, {
    sceneId: state.docs.screenplay.scenes[0].id,
  });
  expectSucceeded(await stack.waitJob(pid, plan.id));
  const clip = Object.values<Clip>((await stack.api<any>('GET', `/projects/${pid}/state`)).docs.clips)[0]!;
  expect(clip.shots.map((s) => s.durationSec)).toEqual([10, 10, 10]);
  await stack.api('PATCH', `/projects/${pid}`, { settings: { models: { video: 'mock-multishot-v1' } } });
  return { pid, clip, shots: [...clip.shots].sort((a, b) => a.index - b.index) };
}

async function generate(pid: string, clipId: string) {
  const job = await stack.api<Job>('POST', `/projects/${pid}/clips/${clipId}/generate`);
  expectSucceeded(await stack.waitJob(pid, job.id, 180_000));
  await stack.waitIdle(pid);
}

describe('multi-shot generation', () => {
  it('renders a voiced, checked sequence with its sound, checks each segment like a single take and remakes a failing shot alone', async () => {
    const { pid, clip, shots } = await threeShotClip({
      consistency: { qualityChecks: true },
      generation: { includeAudio: true },
      dialogue: { mode: 'off' },
    });
    expect(shots[0]!.dialogue.length && shots[1]!.dialogue.length).toBeTruthy();
    // The model does not voice one line once: that segment fails its sound check (the segments are checked at the
    // same time, so either may be the one)
    stack.gw.muffleSpeech(1);
    await generate(pid, clip.id);
    const jobs = await jobsOf(pid);
    const groups = jobs.filter((j) => j.kind === 'shot.group');
    expect(groups.map((j) => j.params.shotIds)).toEqual([[shots[0]!.id, shots[1]!.id]]);
    // rendered once, with sound, each line in its own shot
    expect(groups[0]!.result).toMatchObject({ shots: 2, passed: 1, remade: 1 });

    const done = await clipNow(pid, clip.id);
    const inGroup = [...done.shots].sort((x, y) => x.index - y.index).slice(0, 2);
    const segmentOf = (s: (typeof inGroup)[number]) => s.takes.find((t) => t.request.multiShot)!;
    const muffled = inGroup.find((s) => segmentOf(s).consistency.quality?.passed === false)!;
    const other = inGroup.find((s) => s !== muffled)!;
    const singles = jobs.filter((j) => j.kind === 'shot.generate');
    expect(singles.map((j) => j.params.shotId).sort()).toEqual([muffled.id, shots[2]!.id].sort());
    const remakeJob = singles.find((j) => j.params.shotId === muffled.id)!;
    expect(remakeJob.params.selectIfPasses).toBe(true);
    // made again from its segment's first frame: the sequence's look (its identity passed, its sound did not)
    expect((remakeJob.params.startFrame as { path: string }).path).toMatch(/^media\/keyframes\//);

    const segment = segmentOf(muffled);
    const request = requestOf(segment.gatewayTaskIds.at(-1)!);
    expect(request.parameters.include_audio).toBe(true);
    for (const s of inGroup)
      expect(request.input[0].text).toContain(`"${s.dialogue[0]!.line.replace(/[.!?]+$/, '')}`);
    // the muffled segment failed its sound check and stays as evidence; the remake alone passed and is selected
    expect(segment.consistency.quality).toMatchObject({ passed: false, sound: { lines: [{ heard: 0 }] } });
    // split half a frame before the detected cut: no frame of the next shot at its end
    expect(segment.consistency.quality?.temporal).toMatchObject({ jumps: [] });
    const remade = muffled.takes.find((t) => t.id === muffled.selectedTakeId)!;
    expect(remade.request.multiShot).toBeNull();
    // (a continuous shot starts from the shot before it, whose last frame is the sequence's too)
    expect(remade.request.firstFrameSource).toBe(
      muffled.continuity === 'continuous' ? 'previous_shot' : 'sequence',
    );
    expect(remade.consistency.quality).toMatchObject({ passed: true, sound: { lines: [{ heard: 1 }] } });
    // the other segment kept its sound and passed every check
    const kept = other.takes.find((t) => t.id === other.selectedTakeId)!;
    expect(kept.request.multiShot).toMatchObject({ of: 2, cut: 'detected' });
    expect(kept.video!.hasAudio).toBe(true);
    expect(kept.consistency.quality).toMatchObject({ passed: true, sound: { lines: [{ heard: 1 }] } });
    expect(kept.consistency.quality?.temporal).toMatchObject({ jumps: [] });
    const metrics = await (await fetch(`${stack.url}/metrics`)).text();
    expect(metrics).toMatch(/rideo_sequence_segments_total\{outcome="passed"\} 1/);
    expect(metrics).toMatch(/rideo_sequence_segments_total\{outcome="failed"\} 1/);
  }, 300_000);

  it('renders the whole scene from its references with no frame, and again while a shot fails (docs/design/multi-shot.md#reference-mode)', async () => {
    const { pid, clip, shots } = await threeShotClip({
      consistency: { qualityChecks: true },
      // a sequence with hard cuts: master takes have tests of their own (coverage.test.ts)
      generation: { includeAudio: true, sequenceStart: 'references', sequenceRenders: 2, sceneTake: 'cuts' },
      dialogue: { mode: 'off' },
    });
    // HappyWan's limits: the three 10 s shots fit one 45 s request
    await stack.api('PATCH', `/projects/${pid}`, { settings: { models: { video: 'mock-happywan-v1' } } });
    // a previz clip does not hold a shot out of the scene
    const resource = await stack.api<any>('GET', `/projects/${pid}/state`);
    expect(resource.docs.project.settings.generation).toMatchObject({
      sequenceStart: 'references',
      sequenceRenders: 2,
    });
    // The model does not voice one line in the first render: that segment fails its sound check
    stack.gw.muffleSpeech(1);
    await generate(pid, clip.id);
    const jobs = await jobsOf(pid);
    const groups = jobs.filter((j) => j.kind === 'shot.group');
    expect(groups.map((j) => j.params.shotIds)).toEqual([shots.map((s) => s.id)]);
    // rendered again, not made shot by shot, when the muffled line fails a segment (the sound checks share the
    // mock's muffle, so the first render may pass whole): at most sequenceRenders renders, every shot passed, none
    // made again alone
    const result = groups[0]!.result as { shots: number; passed: number; remade: number; tasks: number };
    expect(result).toMatchObject({ shots: 3, passed: 3, remade: 0 });
    expect(result.tasks).toBeGreaterThanOrEqual(1);
    expect(result.tasks).toBeLessThanOrEqual(2);
    expect(jobs.filter((j) => j.kind === 'shot.generate')).toHaveLength(0);
    const done = await clipNow(pid, clip.id);
    const sorted = [...done.shots].sort((x, y) => x.index - y.index);
    for (const s of sorted) {
      const t = s.takes.find((x) => x.id === s.selectedTakeId)!;
      expect(t.request).toMatchObject({ firstFrameSource: 'none', multiShot: { of: 3 } });
      expect(t.consistency.quality).toMatchObject({ passed: true });
    }
    // no frame was drawn: the first shot's take has no keyframe and only video tasks
    const first = sorted[0]!.takes.find((x) => x.id === sorted[0]!.selectedTakeId)!;
    expect(first.keyframe).toBeNull();
    expect(first.gatewayTaskIds.every((id) => id.startsWith('vid_'))).toBe(true);
    const request = requestOf(first.gatewayTaskIds.at(-1)!);
    const roles = request.input.map((p: { role?: string }) => p.role);
    expect(roles).not.toContain('first_frame');
    expect(roles.filter((r: string) => r === 'reference_image').length).toBe(first.request.referenceCount);
    expect(request.input[0].text).toContain('Reference images: Image 1 is');
    expect(request.input[0].text).toContain('Only a character who has a line in a shot speaks');
  }, 300_000);

  it('keeps a scene from references whole: a shot that fails keeps its segment, and no shot is made alone (docs/design/multi-shot.md#reference-mode)', async () => {
    const { pid, clip, shots } = await threeShotClip({
      consistency: { qualityChecks: true },
      generation: { includeAudio: true, sequenceStart: 'references', sequenceRenders: 1, sceneTake: 'cuts' },
      dialogue: { mode: 'off' },
    });
    await stack.api('PATCH', `/projects/${pid}`, { settings: { models: { video: 'mock-happywan-v1' } } });
    // the second shot fails physics in every render: the mock judge sees its character float
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shots[1]!.id}`, {
      description: `${shots[1]!.description} The character floats above the trail.`,
    });
    await generate(pid, clip.id);
    const jobs = await jobsOf(pid);
    const groups = jobs.filter((j) => j.kind === 'shot.group');
    // rendered once and kept whole: a shot made alone would lose the scene's continuity
    expect(groups[0]!.result).toMatchObject({ shots: 3, passed: 2, remade: 0, tasks: 1 });
    expect(jobs.filter((j) => j.kind === 'shot.generate')).toHaveLength(0);
    const done = await clipNow(pid, clip.id);
    const floating = done.shots.find((s) => s.id === shots[1]!.id)!;
    expect(floating.takes).toHaveLength(1);
    const take = floating.takes.find((t) => t.id === floating.selectedTakeId)!;
    expect(take.request).toMatchObject({ firstFrameSource: 'none', multiShot: { index: 1, of: 3 } });
    // what failed stays on the take for the scene review and the editor
    expect(take.consistency.quality).toMatchObject({ passed: false, physics: 0.2 });
    expect(take.consistency.quality?.issues).toContain('the character floats above the ground');
  }, 300_000);

  it('makes a segment that showed someone not in its shot again from a new keyframe, not from its own frame', async () => {
    const { pid, clip, shots } = await threeShotClip({
      consistency: { qualityChecks: true },
      generation: { includeAudio: true },
      dialogue: { mode: 'off' },
    });
    // the second shot is one character's; the other walks in (the mock judge sees it)
    expect(shots[1]!.characterIds).toHaveLength(1);
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shots[1]!.id}`, {
      description: `${shots[1]!.description} Another cast member photobombs the shot.`,
    });
    await generate(pid, clip.id);
    const done = await clipNow(pid, clip.id);
    const segment = done.shots.find((s) => s.id === shots[1]!.id)!.takes.find((t) => t.request.multiShot)!;
    expect(segment.consistency.quality?.extras.length).toBeGreaterThan(0);
    // its first frame may show the wrong cast: the remake does not start from it
    const remake = (await jobsOf(pid)).find(
      (j) => j.kind === 'shot.generate' && j.params.shotId === shots[1]!.id,
    )!;
    expect(remake).toBeTruthy();
    expect(remake.params.startFrame).toBeUndefined();
  }, 300_000);

  it('renders consecutive shots in one request, splits at the detected cut and verifies every shot', async () => {
    const { pid, clip, shots } = await threeShotClip();
    await generate(pid, clip.id);
    const jobs = await jobsOf(pid);
    const groups = jobs.filter((j) => j.kind === 'shot.group');
    expect(groups.map((j) => j.params.shotIds)).toEqual([[shots[0]!.id, shots[1]!.id]]);
    expect(jobs.filter((j) => j.kind === 'shot.generate').map((j) => j.params.shotId)).toEqual([
      shots[2]!.id,
    ]);

    const done = await clipNow(pid, clip.id);
    const [a, b, c] = [...done.shots].sort((x, y) => x.index - y.index).map((s) => s.takes.at(-1)!);
    expect(a!.request.multiShot).toEqual({ index: 0, of: 2, cut: 'detected' });
    expect(b!.request.multiShot).toEqual({ index: 1, of: 2, cut: 'detected' });
    expect(c!.request.multiShot).toBeNull();
    // Each split is counted by how its cuts were placed
    const metrics = await (await fetch(`${stack.url}/metrics`)).text();
    expect(metrics).toMatch(/rideo_sequence_splits_total\{cut="detected"\} [1-9]/);
    for (const t of [a!, b!]) {
      expect(t.consistency.status).toBe('passed');
      expect(t.durationSec!).toBeGreaterThan(9);
      expect(t.durationSec!).toBeLessThan(11);
      expect(t.watermarkId).toMatch(/^wm_/);
    }
    // the first shot keeps its verified keyframe; both segments come from the same render
    expect(a!.keyframe).not.toBeNull();
    expect(a!.request.firstFrameSource).toBe('keyframe');
    expect(a!.gatewayTaskIds.at(-1)).toBe(b!.gatewayTaskIds[0]);
    const request = requestOf(b!.gatewayTaskIds[0]!);
    expect(request.model).toBe('mock-multishot-v1');
    expect(request.parameters.duration_seconds).toBe(20);
    expect(request.input[0].text).toContain('A multi-shot sequence of 2 shots separated by hard cuts.');
    // Wan 3.0's labels: each shot's time in the sequence
    expect(request.input[0].text).toContain('Shot 1 [0-10s]:');
    expect(request.input[0].text).toContain('Hard cut. Shot 2 [10-20s]:');
    expect(request.input.filter((p: { role?: string }) => p.role === 'first_frame')).toHaveLength(1);
    // speaking shots of the sequence carry their TTS dialogue
    for (const s of done.shots.filter((x) => x.index < 2 && x.dialogue.some((d) => d.characterId)))
      expect(s.takes.at(-1)!.audio).toMatchObject({ mode: 'tts', lipSync: 'none' });
    // the clip is approved like any other
    await stack.api('POST', `/projects/${pid}/clips/${clip.id}/approve`);
  }, 300_000);

  it('renders again a sequence whose split missed its cuts and splits the render that found them; off, splits it as found', async () => {
    const metric = async () =>
      Number(
        /^rideo_sequence_rerenders_total (\d+)$/m.exec(
          await (await fetch(`${stack.url}/metrics`)).text(),
        )?.[1] ?? 0,
      );
    const sequenceRequests = async (pid: string) => {
      const group = (await jobsOf(pid)).find((j) => j.kind === 'shot.group')!;
      return [...stack.gw.store.requests.values()].filter(
        (r: any) => r.metadata?.rideo_job === group.id && r.metadata?.rideo_step === 'sequence',
      ) as any[];
    };
    const before = await metric();
    // The first render joins its two shots without a cut, as a dissolve looks to the split: rendered again with the
    // next attempt's seed (docs/design/multi-shot.md#splitting-and-verification)
    const on = await threeShotClip({
      generation: { rerenderMissedCuts: true },
      consistency: { qualityChecks: false, maxAttempts: 2 },
    });
    stack.gw.blendCuts(1);
    await generate(on.pid, on.clip.id);
    const renders = await sequenceRequests(on.pid);
    expect(renders).toHaveLength(2);
    expect(renders[1].parameters.seed).toBe((renders[0].parameters.seed + 7919) % 2147483647);
    const [a, b] = [...(await clipNow(on.pid, on.clip.id)).shots]
      .sort((x, y) => x.index - y.index)
      .map((s) => s.takes.at(-1)!);
    // both shots from the render that found its cut
    expect(a!.request.multiShot).toEqual({ index: 0, of: 2, cut: 'detected' });
    expect(b!.request.multiShot).toEqual({ index: 1, of: 2, cut: 'detected' });
    expect(a!.gatewayTaskIds.at(-1)).toBe(b!.gatewayTaskIds[0]);
    expect(requestOf(b!.gatewayTaskIds[0]!).parameters.seed).toBe(renders[1].parameters.seed);
    expect(await metric()).toBe(before + 1);

    // Turned off, the same render is split as found: at the planned time
    const off = await threeShotClip({
      generation: { rerenderMissedCuts: false },
      consistency: { qualityChecks: false, maxAttempts: 2 },
    });
    stack.gw.blendCuts(1);
    await generate(off.pid, off.clip.id);
    expect(await sequenceRequests(off.pid)).toHaveLength(1);
    const first = [...(await clipNow(off.pid, off.clip.id)).shots].sort((x, y) => x.index - y.index)[0]!;
    expect(first.takes.at(-1)!.request.multiShot).toEqual({ index: 0, of: 2, cut: 'planned' });
    expect(await metric()).toBe(before + 1);
  }, 300_000);

  it('starts a sequence from an approved storyboard frame, and keeps one off a shot that would join', async () => {
    const approveBoard = async (pid: string, clipId: string, shotId: string) => {
      const job = await stack.api<Job>(
        'POST',
        `/projects/${pid}/clips/${clipId}/shots/${shotId}/board/generate`,
      );
      expectSucceeded(await stack.waitJob(pid, job.id));
      await stack.api('POST', `/projects/${pid}/clips/${clipId}/shots/${shotId}/board/approve`, {
        approved: true,
      });
    };
    // the first shot's approved frame opens the sequence and is where it starts
    const opens = await threeShotClip();
    await approveBoard(opens.pid, opens.clip.id, opens.shots[0]!.id);
    await generate(opens.pid, opens.clip.id);
    let jobs = await jobsOf(opens.pid);
    expect(jobs.filter((j) => j.kind === 'shot.group').map((j) => j.params.shotIds)).toEqual([
      [opens.shots[0]!.id, opens.shots[1]!.id],
    ]);
    const first = [...(await clipNow(opens.pid, opens.clip.id)).shots].sort((a, b) => a.index - b.index)[0]!;
    expect(first.takes.at(-1)!.request).toMatchObject({
      firstFrameSource: 'storyboard',
      multiShot: { index: 0 },
    });

    // the second shot's approved frame is where it starts: it does not join the first shot's sequence
    const joins = await threeShotClip();
    await approveBoard(joins.pid, joins.clip.id, joins.shots[1]!.id);
    await generate(joins.pid, joins.clip.id);
    jobs = await jobsOf(joins.pid);
    expect(jobs.filter((j) => j.kind === 'shot.group')).toHaveLength(0);
    expect(jobs.filter((j) => j.kind === 'shot.generate')).toHaveLength(3);
  }, 300_000);

  it('generates shot by shot when turned off or when a shot needs its own request', async () => {
    const off = await threeShotClip({ generation: { multiShot: 'off' } });
    await generate(off.pid, off.clip.id);
    let jobs = await jobsOf(off.pid);
    expect(jobs.filter((j) => j.kind === 'shot.group')).toHaveLength(0);
    expect(jobs.filter((j) => j.kind === 'shot.generate')).toHaveLength(3);
    expect(
      (await clipNow(off.pid, off.clip.id)).shots.every((s) => s.takes.at(-1)!.request.multiShot === null),
    ).toBe(true);

    // multi-shot on, but the second shot ends on a generated frame: no group can form around it
    const own = await threeShotClip();
    await stack.api('PATCH', `/projects/${own.pid}/clips/${own.clip.id}/shots/${own.shots[1]!.id}`, {
      endFrame: { mode: 'generate', description: 'The keeper closes the door.' },
    });
    await generate(own.pid, own.clip.id);
    jobs = await jobsOf(own.pid);
    expect(jobs.filter((j) => j.kind === 'shot.group')).toHaveLength(0);
    expect(jobs.filter((j) => j.kind === 'shot.generate')).toHaveLength(3);
  }, 300_000);
});
