import {
  boardState,
  type Clip,
  type Job,
  PREVIZ_FRAME_LABEL,
  PREVIZ_FRAME_LABEL_LOOSE,
  PREVIZ_FRAME_LABEL_V5,
  PREVIZ_FRAME_PHRASE,
  PREVIZ_FRAME_PHRASE_LOOSE,
  PREVIZ_FRAME_PHRASE_V5,
  PREVIZ_MOTION_VIDEO_PHRASE,
  type Shot,
  type Take,
} from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeFootage, makeStill, uploadReady } from '../helpers/media';
import { ApiError, expectSucceeded, readyStoryProject, type Stack, startStack } from '../helpers/stack';

/** Directing controls (docs/design/directing.md) against the mock gateway. */
let stack: Stack;
beforeAll(async () => {
  stack = await startStack();
}, 60_000);
afterAll(async () => stack?.stop());

async function rejects(p: Promise<unknown>, code: string): Promise<ApiError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).body.code).toBe(code);
    return err as ApiError;
  }
  throw new Error(`expected ${code}`);
}

/** A project with its first scene planned (storyboard off: shots generate their own keyframes). */
async function planned(settings: Record<string, unknown> = {}) {
  const { projectId: pid, state } = await readyStoryProject(stack, {
    storyboard: { enabled: false },
    ...settings,
  });
  const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, {
    sceneId: state.docs.screenplay.scenes[0].id,
  });
  expectSucceeded(await stack.waitJob(pid, plan.id));
  const clip = Object.values<Clip>((await stack.api<any>('GET', `/projects/${pid}/state`)).docs.clips)[0]!;
  return { pid, clip, shot: [...clip.shots].sort((a, b) => a.index - b.index)[0]! };
}

async function generate(pid: string, clip: Clip, shot: Shot): Promise<Take> {
  const job = await stack.api<Job>('POST', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/regenerate`);
  expectSucceeded(await stack.waitJob(pid, job.id));
  const c = (await stack.api<any>('GET', `/projects/${pid}/state`)).docs.clips[clip.id] as Clip;
  return c.shots.find((s) => s.id === shot.id)!.takes.at(-1)!;
}

/** What Rideo asked the mock gateway for, by task id. */
const requestOf = (taskId: string) => stack.gw.store.requests.get(taskId) as any;

describe('directing controls', () => {
  it('compiles the move, lens and aperture into the prompt and camera_motion, with a fixed seed', async () => {
    const { pid, clip, shot } = await planned();
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
      camera: { move: 'locked_off', lensMm: 85, aperture: 1.8 },
      seed: 4242,
    });
    const take = await generate(pid, clip, shot);
    expect(take.consistency.status).toBe('passed');
    expect(take.request.prompt).toContain(
      'locked-off static camera; 85mm lens, f/1.8 shallow depth of field.',
    );
    expect(take.request.seed).toBe(4242);
    const video = requestOf(take.gatewayTaskIds.at(-1)!);
    expect(video.parameters).toMatchObject({ camera_motion: 'fixed', seed: 4242 });
    // the keyframe gets the framing and the lens, not the move
    const keyframe = requestOf(take.gatewayTaskIds[0]!);
    expect(keyframe.input[0].text).toContain('; 85mm lens, f/1.8 shallow depth of field.');
    expect(keyframe.input[0].text).not.toContain('locked-off');
    await rejects(
      stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
        camera: { move: 'moonwalk' },
      }),
      'validation_error',
    );
  }, 300_000);

  it('generates and verifies an end frame, or uses an image resource, as the last frame', async () => {
    const { pid, clip, shot } = await planned();
    await rejects(
      stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
        endFrame: { mode: 'generate', description: ' ' },
      }),
      'validation_error',
    );
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
      endFrame: { mode: 'generate', description: 'The keeper stands at the open door, rain behind her.' },
    });
    const take = await generate(pid, clip, shot);
    expect(take.consistency.status).toBe('passed');
    expect(take.endKeyframe).toMatchObject({ mime: 'image/png' });
    expect(take.request.lastFrameSource).toBe('generated');
    // keyframe, end keyframe, video
    expect(take.gatewayTaskIds).toHaveLength(3);
    const endRequest = requestOf(take.gatewayTaskIds[1]!);
    expect(endRequest.input[0].text).toContain('The keeper stands at the open door, rain behind her.');
    const video = requestOf(take.gatewayTaskIds[2]!);
    expect(video.input.filter((p: { role?: string }) => p.role === 'last_frame')).toHaveLength(1);

    // An image resource as the last frame; a model without last frames does not get it.
    const still = await uploadReady(stack, pid, await makeStill(stack.dataDir, 'door.png'), {
      mime: 'image/png',
      name: 'door.png',
    });
    expect(still).toMatchObject({ kind: 'image', status: 'ready' });
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
      endFrame: { mode: 'resource', resourceId: still.id },
    });
    const withResource = await generate(pid, clip, shot);
    expect(withResource.request.lastFrameSource).toBe('resource');
    expect(withResource.endKeyframe).toBeNull();
    await stack.api('PATCH', `/projects/${pid}`, { settings: { models: { video: 'mock-video-lite-v1' } } });
    const lite = await generate(pid, clip, shot);
    expect(lite.request.lastFrameSource).toBeNull();
    expect(
      requestOf(lite.gatewayTaskIds.at(-1)!).input.some((p: { role?: string }) => p.role === 'last_frame'),
    ).toBe(false);
  }, 300_000);

  it('starts on an image resource and follows a reference video', async () => {
    const { pid, clip, shot } = await planned();
    const still = await uploadReady(stack, pid, await makeStill(stack.dataDir, 'start.png', 'orange'), {
      mime: 'image/png',
      name: 'start.png',
    });
    const footage = await uploadReady(stack, pid, await makeFootage(stack.dataDir), {
      mime: 'video/mp4',
      name: 'dance.mp4',
    });
    expect(footage).toMatchObject({ kind: 'video', status: 'ready' });
    await rejects(
      stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
        motionReference: { resourceId: still.id, mode: 'pose' },
      }),
      'validation_error',
    );
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
      startFrame: { mode: 'resource', resourceId: still.id },
      motionReference: { resourceId: footage.id, mode: 'pose' },
    });
    const take = await generate(pid, clip, shot);
    expect(take.request.firstFrameSource).toBe('resource');
    expect(take.keyframe).toBeNull();
    // no keyframe generation: only video tasks (the plain still shows none of the cast, so the judge retries)
    expect(take.gatewayTaskIds.every((id) => id.startsWith('vid_'))).toBe(true);
    expect(take.request.motionReference).toEqual({ resourceId: footage.id, mode: 'pose' });
    expect(take.request.prompt).toContain('Match the body poses and blocking of the reference video.');
    const video = requestOf(take.gatewayTaskIds[0]!);
    expect(video.input.map((p: { role?: string }) => p.role)).toEqual(
      expect.arrayContaining(['first_frame', 'reference_video']),
    );
  }, 300_000);

  it("draws a previz shot's frame from the clay render and re-renders it from references", async () => {
    // docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot, on a model with Wan 3.0's rules; new
    // projects draw and film from the shots, so this one asks for the previz (docs/design/previz.md#tests-of-the-methods)
    const { pid, clip, shot } = await planned({
      models: { video: 'mock-wan3-v1' },
      // sequences from a frame, as Wan 3.0's plan (docs/design/multi-shot.md#planning-for-sequences)
      generation: { sequenceStart: 'frame' },
      previz: { frameGuide: 'exact', takes: 'previz' },
    });
    const clay = await uploadReady(stack, pid, await makeFootage(stack.dataDir), {
      mime: 'video/mp4',
      name: 'desk-c1-s1-previz.mp4',
      role: 'reference',
    });
    const stateOf = async () => (await stack.api<any>('GET', `/projects/${pid}/state`)).docs;
    const shotOf = async () =>
      ((await stateOf()).clips[clip.id] as Clip).shots.find((s) => s.id === shot.id)!;
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
      motionReference: { resourceId: clay.id, mode: 'previz' },
    });
    // the frame: the clip's first frame goes first, and the prompt keeps its layout
    const board = await stack.api<Job>(
      'POST',
      `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/board/generate`,
    );
    expectSucceeded(await stack.waitJob(pid, board.id));
    const drawn = (await shotOf()).board!;
    const image = requestOf(drawn.gatewayTaskIds[0]!);
    // prompt version 5: the approved previz, finished as the keyframe (docs/design/previz.md#the-storyboard-after-the-desk)
    expect(image.input[0].text).toContain(PREVIZ_FRAME_PHRASE_V5);
    expect(image.input[0].text).toContain(`1 ${PREVIZ_FRAME_LABEL_V5}`);
    expect(image.input[1]).toMatchObject({ type: 'image' });
    expect(image.input[1].uri).toMatch(/^data:image\/png;base64,/);
    // A later previz frame is drawn without the scene's opening frame (prompt version 4)
    const later = [...(await stateOf()).clips[clip.id].shots]
      .sort((x: Shot, y: Shot) => x.index - y.index)
      .find((s: Shot) => s.index > shot.index);
    expect(later).toBeTruthy();
    if (later) {
      await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${later.id}`, {
        motionReference: { resourceId: clay.id, mode: 'previz' },
      });
      const next = await stack.api<Job>(
        'POST',
        `/projects/${pid}/clips/${clip.id}/shots/${later.id}/board/generate`,
      );
      expectSucceeded(await stack.waitJob(pid, next.id));
      const laterShot = ((await stateOf()).clips[clip.id] as Clip).shots.find((s) => s.id === later.id)!;
      const text = requestOf(laterShot.board!.gatewayTaskIds[0]!).input[0].text as string;
      expect(text).not.toContain("this scene's opening frame");
      // every image is one the prompt lists (the clay first): no opening frame after them
      const labels = /Reference images, in order: ([^.]*)\./.exec(text)![1]!.split('; ');
      const images = requestOf(laterShot.board!.gatewayTaskIds[0]!).input.filter(
        (p: { type: string }) => p.type === 'image',
      );
      expect(images.length).toBe(labels.length);
    }
    // a project on prompt version 4 keeps that version's phrase and label, byte for byte
    await stack.api('PATCH', `/projects/${pid}`, { settings: { generation: { promptVersion: 4 } } });
    const v4 = await stack.api<Job>(
      'POST',
      `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/board/generate`,
    );
    expectSucceeded(await stack.waitJob(pid, v4.id));
    const v4Text = requestOf((await shotOf()).board!.gatewayTaskIds[0]!).input[0].text as string;
    expect(v4Text).toContain(PREVIZ_FRAME_PHRASE);
    expect(v4Text).toContain(`1 ${PREVIZ_FRAME_LABEL}`);
    expect(v4Text).not.toContain(PREVIZ_FRAME_PHRASE_V5);
    // the take: the cast's references and the clip, no frame, though the shot has a frame
    const take = await generate(pid, clip, shot);
    expect(take.request.firstFrameSource).toBe('none');
    expect(take.keyframe).toBeNull();
    expect(take.request.motionReference).toEqual({ resourceId: clay.id, mode: 'previz' });
    expect(take.request.referenceCount).toBeGreaterThan(0);
    const video = requestOf(take.gatewayTaskIds.find((id) => id.startsWith('vid_'))!);
    const roles = video.input.map((p: { role?: string }) => p.role);
    expect(roles).not.toContain('first_frame');
    expect(roles).not.toContain('last_frame');
    expect(roles.filter((r: string) => r === 'reference_video')).toHaveLength(1);
    expect(roles.filter((r: string) => r === 'reference_image')).toHaveLength(take.request.referenceCount);
    expect(video.input[0].text).toContain('Video 1 is a white clay previz render of this shot');
    expect(video.input[0].text).toContain('Reference images, for the looks only: Image 1 is');
    // a new previz outdates the frame; the take was made without drawing one
    const again = await uploadReady(stack, pid, await makeFootage(stack.dataDir), {
      mime: 'video/mp4',
      name: 'desk-c1-s1-previz-2.mp4',
      role: 'reference',
    });
    expect(boardState(await shotOf(), await stateOf())).toBe('unapproved');
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
      motionReference: { resourceId: again.id, mode: 'previz' },
    });
    expect(boardState(await shotOf(), await stateOf())).toBe('outdated');
  }, 300_000);

  it("uses a previz as the project's settings say: a loose or no poster, takes from the frame, the clip's motion alone", async () => {
    // docs/design/previz.md#what-the-previz-carries-into-frames-and-takes
    const { pid, clip, shot } = await planned({
      models: { video: 'mock-wan3-v1' },
      // sequences from a frame, as Wan 3.0's plan (docs/design/multi-shot.md#planning-for-sequences)
      generation: { sequenceStart: 'frame' },
      previz: { frameGuide: 'exact', takes: 'previz' },
    });
    const clay = await uploadReady(stack, pid, await makeFootage(stack.dataDir), {
      mime: 'video/mp4',
      name: 'desk-c1-s1-previz.mp4',
      role: 'reference',
    });
    const stateOf = async () => (await stack.api<any>('GET', `/projects/${pid}/state`)).docs;
    const shotOf = async () =>
      ((await stateOf()).clips[clip.id] as Clip).shots.find((s) => s.id === shot.id)!;
    const previz = (settings: Record<string, unknown>) =>
      stack.api('PATCH', `/projects/${pid}`, { settings: { previz: settings } });
    const draw = async () => {
      const job = await stack.api<Job>(
        'POST',
        `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/board/generate`,
      );
      expectSucceeded(await stack.waitJob(pid, job.id));
      const board = (await shotOf()).board!;
      return requestOf(board.gatewayTaskIds[0]!) as {
        input: { type: string; text?: string; uri?: string }[];
      };
    };
    await stack.api('PATCH', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}`, {
      motionReference: { resourceId: clay.id, mode: 'previz' },
    });
    // loose: the poster first, kept for its sides, places, facings and light
    await previz({ frameGuide: 'loose' });
    expect((await stateOf()).project.settings.previz).toMatchObject({ frameGuide: 'loose', takes: 'previz' });
    const loose = await draw();
    expect(loose.input[0]!.text).toContain(PREVIZ_FRAME_PHRASE_LOOSE);
    expect(loose.input[0]!.text).toContain(`1 ${PREVIZ_FRAME_LABEL_LOOSE}`);
    expect(loose.input[0]!.text).not.toContain(PREVIZ_FRAME_PHRASE_V5);
    expect(loose.input[1]!.uri).toMatch(/^data:image\/png;base64,/);
    // the guide is part of what the frame was drawn from: another one outdates it
    await previz({ frameGuide: 'off' });
    expect(boardState(await shotOf(), await stateOf())).toBe('outdated');
    // off: the frame is drawn from its words and references, without the poster
    const off = await draw();
    expect(off.input[0]!.text).not.toContain(PREVIZ_FRAME_PHRASE_LOOSE);
    expect(off.input[0]!.text).not.toContain(PREVIZ_FRAME_PHRASE_V5);
    expect(off.input[0]!.text).not.toContain('previz');
    await stack.api('POST', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/board/approve`, {
      approved: true,
    });
    expect(boardState(await shotOf(), await stateOf())).toBe('approved');
    // takes from the frame: the approved frame starts the take, no clip is sent
    await previz({ takes: 'frame' });
    const framed = await generate(pid, clip, shot);
    expect(framed.request.firstFrameSource).toBe('storyboard');
    expect(framed.request.motionReference).toBeNull();
    const framedVideo = requestOf(framed.gatewayTaskIds.find((id) => id.startsWith('vid_'))!);
    const framedRoles = framedVideo.input.map((p: { role?: string }) => p.role);
    expect(framedRoles).toContain('first_frame');
    expect(framedRoles).not.toContain('reference_video');
    expect(framedVideo.input[0].text).not.toContain('Video 1');
    // routed: a shot no staging moves anyone in is animated from its frame
    await previz({ takes: 'route' });
    const routed = await generate(pid, clip, shot);
    expect(routed.request.motionReference).toBeNull();
    // re-rendered for its motion alone: the clip, and the line that keeps only its camera, paths and timing
    await previz({ takes: 'previz', videoGuide: 'motion' });
    const moved = await generate(pid, clip, shot);
    expect(moved.request.firstFrameSource).toBe('none');
    expect(moved.request.motionReference).toEqual({ resourceId: clay.id, mode: 'previz' });
    const movedVideo = requestOf(moved.gatewayTaskIds.find((id) => id.startsWith('vid_'))!);
    expect(movedVideo.input.map((p: { role?: string }) => p.role)).toContain('reference_video');
    expect(movedVideo.input[0].text).toContain(PREVIZ_MOTION_VIDEO_PHRASE);
    expect(movedVideo.input[0].text).not.toContain('Video 1 is a white clay previz render of this shot');
  }, 300_000);

  it('generates variations with offset seeds to compare', async () => {
    const { pid, clip, shot } = await planned();
    const jobs = await stack.api<Job[]>(
      'POST',
      `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/variations`,
      {
        count: 2,
      },
    );
    expect(jobs.map((j) => j.params)).toEqual([
      { clipId: clip.id, shotId: shot.id, variation: 1 },
      { clipId: clip.id, shotId: shot.id, variation: 2 },
    ]);
    for (const j of jobs) expectSucceeded(await stack.waitJob(pid, j.id));
    const takes = (
      (await stack.api<any>('GET', `/projects/${pid}/state`)).docs.clips[clip.id] as Clip
    ).shots.find((s) => s.id === shot.id)!.takes;
    expect(takes.map((t) => t.variation).sort()).toEqual([1, 2]);
    const [a, b] = takes.sort((x, y) => x.variation - y.variation);
    expect(b!.request.seed - a!.request.seed).toBe(104_729);
    // the next batch continues the numbering
    const more = await stack.api<Job[]>(
      'POST',
      `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/variations`,
      {
        count: 2,
      },
    );
    expect(more.map((j) => j.params.variation)).toEqual([3, 4]);
    await rejects(
      stack.api('POST', `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/variations`, { count: 9 }),
      'validation_error',
    );
  }, 300_000);
});
