import { type Character, type Clip, docPath, type Job, SYSTEM_ACTOR, type Take } from '@rideo/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, expectSucceeded, readyStoryProject, type Stack, startStack } from '../helpers/stack';

/** Dialogue and character voices (docs/design/dialogue.md) against the mock gateway's speech API. */
let stack: Stack;
/** A studio with an audio-visual model that takes sound clips as data URIs only, as Qwen-Omni does. */
let hearing: Stack;
beforeAll(async () => {
  stack = await startStack();
  hearing = await startStack({ env: { RIDEO_OMNI_MODEL: 'qwen3.8-omni-flash' } });
}, 120_000);
afterAll(async () => {
  await stack?.stop();
  await hearing?.stop();
});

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

const state = (pid: string, on = stack) => on.api<any>('GET', `/projects/${pid}/state`);

/** Plans and generates the first scene; returns the clip with its takes. */
async function pilot(pid: string, sceneId: string, on = stack): Promise<Clip> {
  const plan = await on.api<Job>('POST', `/projects/${pid}/clips/plan`, { sceneId, generate: true });
  expectSucceeded(await on.waitJob(pid, plan.id));
  await on.waitIdle(pid);
  return Object.values<Clip>((await state(pid, on)).docs.clips)[0]!;
}

/** The speech requests the gateway got since `from` tasks ago, as they were sent. */
const spokenSince = (on: Stack, from: number) =>
  on.gw.store.created
    .slice(from)
    .filter((t) => t.id.startsWith('aud_'))
    .map((t) => on.gw.store.requests.get(t.id) as any);

const metricsOf = async (on: Stack) => (await fetch(`${on.url}/metrics`)).text();

const selected = (clip: Clip) =>
  clip.shots.map((s) => ({ shot: s, take: s.takes.find((t) => t.id === s.selectedTakeId) as Take }));

async function probeHasAudio(pid: string, path: string): Promise<boolean> {
  const res = await fetch(`${stack.url}/api/projects/${pid}/media/${path}`);
  const buf = Buffer.from(await res.arrayBuffer());
  // MP4 with an AAC track carries an 'mp4a' sample entry.
  return buf.includes(Buffer.from('mp4a'));
}

describe('voices', () => {
  it('designs, picks and locks a voice; the lock freezes it (V2) and relocking unchanged keeps the version', async () => {
    const p = await stack.api<{ id: string; settings: any }>('POST', '/projects', {
      kind: 'story',
      title: 'Voices',
      brief: { prompt: 'A lighthouse keeper receives letters from the future' },
      settings: { targetDurationSec: 30, pilotDurationSec: 10, resolution: { width: 320, height: 180 } },
    });
    // New projects speak their dialogue when the studio has a speech model.
    expect(p.settings.dialogue).toEqual({ mode: 'tts', lipSync: true, level: 'any' });
    const c = await stack.api<Character>('POST', `/projects/${p.id}/characters`, {
      name: 'Mira',
      voice: { description: 'low and measured, a warm alto with a coastal accent' },
    });
    const job = await stack.api<Job>('POST', `/projects/${p.id}/characters/${c.id}/voice/design`, {});
    expect(job).toMatchObject({ kind: 'voice.design', lane: 'music' });
    expect(expectSucceeded(await stack.waitJob(p.id, job.id)).result).toEqual({ candidates: 3 });
    let mira = (await state(p.id)).docs.characters[c.id];
    expect(mira.voice.candidates).toHaveLength(3);
    for (const cand of mira.voice.candidates) {
      // a candidate is a finished voice of the gateway's already, and names the model that made it
      expect(cand).toMatchObject({ provider: 'mm-gateway', model: 'mock-speech-v1', source: 'designed' });
      expect(cand.voiceId).toMatch(/^voice_\d+x/);
      expect(cand.sample).toMatchObject({ mime: 'audio/mpeg' });
      expect(cand.sample.path).toMatch(/^media\/voices\//);
    }
    // the gateway's tasks are the job's, like those of pictures and videos
    const designed = await stack.api<Job>('GET', `/projects/${p.id}/jobs/${job.id}`);
    expect(designed.gatewayTasks.map((t) => [t.modality, t.status, t.model])).toEqual(
      Array.from({ length: 3 }, () => ['voice', 'succeeded', 'mock-speech-v1']),
    );
    await rejects(stack.api('POST', `/projects/${p.id}/characters/${c.id}/voice/lock`), 'validation_error');
    const made = stack.gw.store.created.length;
    mira = await stack.api<any>('POST', `/projects/${p.id}/characters/${c.id}/voice/select`, {
      candidateId: mira.voice.candidates[1].id,
    });
    expect(mira.voice).toMatchObject({
      provider: 'mm-gateway',
      model: 'mock-speech-v1',
      source: 'designed',
      voiceId: mira.voice.candidates[1].voiceId,
    });
    expect(mira.voice.sample.hash).toBe(mira.voice.candidates[1].sample.hash);
    // choosing asks nothing of the gateway
    expect(stack.gw.store.created.length).toBe(made);
    mira = await stack.api<any>('POST', `/projects/${p.id}/characters/${c.id}/voice/lock`);
    expect(mira.voice.lock).toMatchObject({ locked: true, version: 1 });
    await rejects(stack.api('POST', `/projects/${p.id}/characters/${c.id}/voice/design`, {}), 'voice_locked');
    await rejects(
      stack.api('POST', `/projects/${p.id}/characters/${c.id}/voice/select`, {
        candidateId: mira.voice.candidates[0].id,
      }),
      'voice_locked',
    );
    await rejects(
      stack.api('PATCH', `/projects/${p.id}/characters/${c.id}`, {
        voice: { description: 'a squeaky tenor' },
      }),
      'voice_locked',
    );
    // The face lock is independent: editing the identity still works while the voice is locked, and an update changes
    // only the identity fields it names (R2): the build set before keeps its value.
    await stack.api('PATCH', `/projects/${p.id}/characters/${c.id}`, {
      identity: { build: 'tall and wiry' },
    });
    await stack.api('PATCH', `/projects/${p.id}/characters/${c.id}`, { identity: { hair: 'grey braid' } });
    expect((await state(p.id)).docs.characters[c.id].identity).toMatchObject({
      build: 'tall and wiry',
      hair: 'grey braid',
    });
    await stack.api('POST', `/projects/${p.id}/characters/${c.id}/voice/unlock`);
    expect(
      (await stack.api<any>('POST', `/projects/${p.id}/characters/${c.id}/voice/lock`)).voice.lock.version,
    ).toBe(1);
  }, 120_000);

  it('clones a recording only with a consent record', async () => {
    const p = await stack.api<{ id: string }>('POST', '/projects', { kind: 'story', title: 'Clone' });
    const c = await stack.api<Character>('POST', `/projects/${p.id}/characters`, { name: 'Ada' });
    // A 2 s tone at 180 Hz stands in for a recording.
    const { execFileSync } = await import('node:child_process');
    const wav = execFileSync(process.env.RIDEO_FFMPEG_PATH ?? 'ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=180:duration=2:sample_rate=16000',
      '-f',
      'wav',
      '-',
    ]);
    const form = (consent?: object) => {
      const f = new FormData();
      f.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'ada.wav');
      if (consent) f.set('consent', JSON.stringify(consent));
      return f;
    };
    await rejects(
      stack.api('POST', `/projects/${p.id}/characters/${c.id}/voice/clone`, form()),
      'consent_required',
    );
    await rejects(
      stack.api(
        'POST',
        `/projects/${p.id}/characters/${c.id}/voice/clone`,
        form({ depictsRealPerson: true }),
      ),
      'consent_required',
    );
    const ada = await stack.api<any>(
      'POST',
      `/projects/${p.id}/characters/${c.id}/voice/clone`,
      form({ depictsRealPerson: true, subject: 'Ada L.', grantedBy: 'Ada L.', grantedAt: '2026-09-30' }),
    );
    expect(ada.voice).toMatchObject({
      source: 'cloned',
      provider: 'mm-gateway',
      model: 'mock-speech-v1',
      consent: { depictsRealPerson: true, subject: 'Ada L.' },
      sample: { mime: 'audio/wav' },
    });
    // The mock estimates the recording's pitch into the cloned voice id.
    const pitch = Number(/^voice_(\d+)x/.exec(ada.voice.voiceId)![1]);
    expect(pitch).toBeGreaterThan(170);
    expect(pitch).toBeLessThan(190);
    // The gateway is told of the consent, and the recording is all it gets about the person.
    const sent = stack.gw.store.requests.get(ada.voice.voiceId) as any;
    expect(sent).toMatchObject({ parameters: { name: 'Ada' }, consent: { granted: true } });
    expect(JSON.stringify({ ...sent, input: [] })).not.toContain('Ada L.');
  }, 60_000);

  it('offers the gateway’s presets when its model designs no voices, steered by the description', async () => {
    const lite = await startStack({ env: { RIDEO_TTS_MODEL: 'mock-speech-lite-v1' } });
    try {
      expect((await lite.api<any>('GET', '/config')).features.tts).toEqual({
        model: 'mock-speech-lite-v1',
        design: true,
        clone: false,
      });
      const { projectId: pid, state: s0 } = await readyStoryProject(lite);
      const cast = Object.values<Character>(s0.docs.characters);
      for (const c of cast) {
        expect(c.voice).toMatchObject({
          provider: 'mm-gateway',
          model: 'mock-speech-lite-v1',
          source: 'preset',
          lock: { locked: true },
        });
        expect(c.voice!.candidates).toHaveLength(3);
        expect(c.voice!.candidates.map((x) => x.voiceId)).not.toContain('default');
      }
      const from = lite.gw.store.created.length;
      const clip = await pilot(pid, s0.docs.screenplay.scenes[0].id, lite);
      const spoken = selected(clip).filter(({ take }) => take.audio);
      expect(spoken.length).toBeGreaterThan(0);
      for (const { take } of spoken) {
        expect(take.consistency.status).toBe('passed');
        // this model does not time its words
        expect(take.audio!.lines[0]!.words).toBeUndefined();
      }
      const lines = spokenSince(lite, from);
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) {
        const who = cast.find((c) => c.voice!.voiceId === l.parameters.voice)!;
        expect(l.parameters).toEqual({ voice: who.voice!.voiceId, instructions: who.voice!.description });
      }
      // it clones no voices either: said before the recording is uploaded anywhere
      const form = new FormData();
      form.set('file', new Blob([new Uint8Array(2048)], { type: 'audio/wav' }), 'x.wav');
      form.set('consent', JSON.stringify({ depictsRealPerson: false }));
      await lite.api('POST', `/projects/${pid}/characters/${cast[0]!.id}/voice/unlock`);
      const err = await rejects(
        lite.api('POST', `/projects/${pid}/characters/${cast[0]!.id}/voice/clone`, form),
        'tts_unavailable',
      );
      expect(err.body.detail).toContain('mock-speech-lite-v1 does not clone voices');
    } finally {
      await lite.stop();
    }
  }, 300_000);

  it('says whose voice the gateway lost, and speaks again once a new one is locked', async () => {
    const own = await startStack();
    try {
      const { projectId: pid, state: s0 } = await readyStoryProject(own);
      const scene = s0.docs.screenplay.scenes[0].id;
      own.gw.forgetVoices();
      const plan = await own.api<Job>('POST', `/projects/${pid}/clips/plan`, {
        sceneId: scene,
        generate: true,
      });
      await own.waitJob(pid, plan.id);
      await own.waitIdle(pid);
      const failed = (await own.api<Job[]>('GET', `/projects/${pid}/jobs`)).filter(
        (j) => j.error?.code === 'voice_missing',
      );
      expect(failed.length).toBeGreaterThan(0);
      expect(failed[0]!.error!.message).toMatch(
        /^mm-gateway cannot speak \S.*’s voice: .*Unlock the voice, then design or clone a new one$/,
      );
      // trying again would not find it: the job ran once
      expect(failed[0]!.attempts).toBe(1);
      expect(await metricsOf(own)).toMatch(
        /rideo_tts_requests_total\{model="mock-speech-v1",op="speak",outcome="missing"\} [1-9]/,
      );
      for (const c of Object.values<Character>(s0.docs.characters)) {
        const at = `/projects/${pid}/characters/${c.id}/voice`;
        await own.api('POST', `${at}/unlock`);
        const job = await own.api<Job>('POST', `${at}/design`, {});
        expectSucceeded(await own.waitJob(pid, job.id));
        const now = (await state(pid, own)).docs.characters[c.id];
        await own.api('POST', `${at}/select`, { candidateId: now.voice.candidates[0].id });
        expect((await own.api<any>('POST', `${at}/lock`)).voice.lock.version).toBe(2);
      }
      const clip = Object.values<Clip>((await state(pid, own)).docs.clips)[0]!;
      await own.api('POST', `/projects/${pid}/clips/${clip.id}/generate`);
      await own.waitIdle(pid);
      const after = (await state(pid, own)).docs.clips[clip.id] as Clip;
      expect(selected(after).some(({ take }) => take?.audio?.dialogue)).toBe(true);
    } finally {
      await own.stop();
    }
  }, 300_000);

  it('asks for a new voice where one was made before voices came from mm-gateway', async () => {
    const { projectId: pid, state: s0 } = await readyStoryProject(stack);
    const scene = s0.docs.screenplay.scenes[0].id;
    const cast = Object.values<Character>(s0.docs.characters);
    // as documents of before December 2026 name their voices
    const h = await stack.server.studio.deps.projects.existing(pid);
    await h.repo.transact(
      (tx) => {
        for (const c of cast) {
          const { candidates, ...voice } = structuredClone(c.voice!);
          const old = { provider: 'elevenlabs', voiceId: 'mv217xabc', model: null };
          tx.set(docPath.character(c.id), {
            ...c,
            voice: { ...voice, ...old, candidates: candidates.map((x) => ({ ...x, ...old })) },
          });
        }
      },
      { actor: SYSTEM_ACTOR, message: 'Voices of an earlier version' },
    );
    const who = cast[0]!;
    const at = `/projects/${pid}/characters/${who.id}/voice`;
    const wf = await stack.api<any>('GET', `/projects/${pid}/workflow`);
    const voices = wf.stages
      .find((x: { id: string }) => x.id === 'cast')
      .gate.requirements.find((r: { id: string }) => r.id === 'voices.speakingLocked');
    expect(voices.ok).toBe(false);
    const plan = await stack.api<Job>('POST', `/projects/${pid}/clips/plan`, { sceneId: scene });
    expectSucceeded(await stack.waitJob(pid, plan.id));
    const clip = Object.values<Clip>((await state(pid)).docs.clips)[0]!;
    const blocked = await rejects(
      stack.api('POST', `/projects/${pid}/clips/${clip.id}/generate`),
      'voice_not_locked',
    );
    expect(blocked.body.detail).toMatch(/mm-gateway/);
    // it can be neither picked nor locked again, only replaced
    await stack.api('POST', `${at}/unlock`);
    const refusal = await rejects(
      stack.api('POST', `${at}/select`, { candidateId: who.voice!.candidates[0]!.id }),
      'validation_error',
    );
    expect(refusal.body.detail).toContain(`design voices for ${who.name} again`);
    await rejects(stack.api('POST', `${at}/lock`), 'validation_error');
    // casting replaces the voices of everyone who speaks, so the scene can be made
    for (const c of cast.slice(1))
      await stack.api('POST', `/projects/${pid}/characters/${c.id}/voice/unlock`);
    const recast = await stack.api<Job>('POST', `/projects/${pid}/voices/cast`, { pick: true, lock: true });
    expectSucceeded(await stack.waitJob(pid, recast.id));
    const now = (await state(pid)).docs.characters[who.id] as Character;
    expect(now.voice).toMatchObject({ provider: 'mm-gateway', lock: { locked: true, version: 2 } });
  }, 300_000);
});

describe('dialogue in shots', () => {
  it('speaks every line with its locked voice and conditions the video on the mix (tts)', async () => {
    const { projectId: pid, state: s0 } = await readyStoryProject(stack);
    const scene = s0.docs.screenplay.scenes[0];
    const from = stack.gw.store.created.length;
    const clip = await pilot(pid, scene.id);
    const s = await state(pid);
    for (const { shot, take } of selected(clip)) {
      expect(take.consistency.status).toBe('passed');
      if (!shot.dialogue.length) {
        expect(take.audio).toBeNull();
        continue;
      }
      const speaker = shot.dialogue[0]!.characterId!;
      expect(take.audio).toMatchObject({
        mode: 'tts',
        lipSync: 'conditioned',
        voiceLocks: { [speaker]: 1 },
        dialogue: { mime: 'audio/wav' },
      });
      expect(take.audio!.dialogue!.path).toMatch(/^media\/dialogue\//);
      expect(take.audio!.lines).toHaveLength(1);
      const line = take.audio!.lines[0]!;
      expect(line).toMatchObject({ characterId: speaker, text: shot.dialogue[0]!.line });
      expect(line.start).toBeGreaterThanOrEqual(0.4);
      expect(line.end).toBeGreaterThan(line.start);
      expect(line.media).toMatchObject({ mime: 'audio/mpeg' });
      // every word with its time, for animated captions (docs/design/localization.md)
      expect(line.words!.map((w) => w.text)).toEqual(line.text.split(/\s+/));
      // Prompt version 2 names the speaker's voice (docs/design/continuity.md#prompts-version-2).
      expect(take.request.prompt).toContain(`${s.docs.characters[speaker].name} says, in `);
      expect(take.request.prompt).toContain(`: "${shot.dialogue[0]!.line}" Lip sync.`);
      // The model rendered sound from the mix.
      expect(await probeHasAudio(pid, take.video!.path)).toBe(true);
    }
    expect(selected(clip).some(({ take }) => take.audio)).toBe(true);
    // each line by the model that made the voice, with the controls that model declares (rule V3)
    const lines = spokenSince(stack, from);
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      expect(l).toMatchObject({
        model: 'mock-speech-v1',
        parameters: { language: 'en', timestamps: 'word', seed: expect.any(Number) },
        metadata: { rideo_project: pid, rideo_job: expect.any(String), rideo_step: expect.any(String) },
      });
      expect(l.parameters.seed).toBeLessThan(65_536);
      // a designed voice already is its description
      expect(l.parameters).not.toHaveProperty('instructions');
    }
    const metrics = await metricsOf(stack);
    expect(metrics).toMatch(/rideo_tts_requests_total\{model="mock-speech-v1",op="speak",outcome="ok"\} \d+/);
    expect(metrics).toMatch(
      /rideo_tts_requests_total\{model="mock-speech-v1",op="design",outcome="ok"\} \d+/,
    );
    expect(metrics).toMatch(/rideo_tts_characters_total\{model="mock-speech-v1"\} \d+/);
    expect(metrics).toMatch(/rideo_gateway_tasks_total\{modality="audio",status="succeeded"\} \d+/);
  }, 300_000);

  it('runs a lip-sync pass when the video model cannot take the mix', async () => {
    const { projectId: pid, state: s0 } = await readyStoryProject(stack, {
      models: { video: 'mock-video-lite-v1' },
    });
    const clip = await pilot(pid, s0.docs.screenplay.scenes[0].id);
    const spoken = selected(clip).filter(({ take }) => take.audio);
    expect(spoken.length).toBeGreaterThan(0);
    for (const { take } of spoken) {
      expect(take.consistency.status).toBe('passed');
      expect(take.audio!.lipSync).toBe('pass');
      // keyframe + video + lip-sync generations
      expect(take.gatewayTaskIds.length).toBeGreaterThanOrEqual(3);
      expect(await probeHasAudio(pid, take.video!.path)).toBe(true);
    }
  }, 300_000);

  it('checks the speakers of native-audio takes against their voices with the audio-visual model (V4)', async () => {
    expect((await hearing.api<any>('GET', '/config')).features).toMatchObject({
      omni: 'qwen3.8-omni-flash',
      voiceJudge: true,
    });
    const { projectId: pid, state: s0 } = await readyStoryProject(hearing, {
      dialogue: { mode: 'native' },
      consistency: { maxAttempts: 2 },
    });
    const clip = await pilot(pid, s0.docs.screenplay.scenes[0].id, hearing);
    const spoken = selected(clip).filter(({ shot }) => shot.dialogue.length);
    expect(spoken.length).toBeGreaterThan(0);
    for (const { shot, take } of spoken) {
      expect(take.audio).toMatchObject({ mode: 'native', dialogue: null, lipSync: 'conditioned' });
      expect(take.consistency.status).toBe('passed');
      expect(take.consistency.voices).toEqual([
        { characterId: shot.dialogue[0]!.characterId, present: true, score: 0.93, issues: [] },
      ]);
    }

    // A model without audio input renders its own voice: the speaker check fails every attempt.
    await hearing.api('PATCH', `/projects/${pid}`, { settings: { models: { video: 'mock-video-lite-v1' } } });
    const { shot } = spoken[0]!;
    const regen = await hearing.api<Job>(
      'POST',
      `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/regenerate`,
    );
    expectSucceeded(await hearing.waitJob(pid, regen.id));
    const after = (await state(pid, hearing)).docs.clips[clip.id] as Clip;
    const failed = after.shots.find((x) => x.id === shot.id)!.takes.at(-1)!;
    expect(failed.consistency.status).toBe('failed');
    // keyframe + one video per attempt
    expect(failed.gatewayTaskIds).toHaveLength(3);
    expect(failed.consistency.voices[0]!.issues[0]).toMatch(/a different voice/);
  }, 300_000);

  it('leaves native-audio takes unverified without an audio-visual model, whatever the vision model takes (V4)', async () => {
    expect((await stack.api<any>('GET', '/config')).features).toMatchObject({
      omni: null,
      voiceJudge: false,
    });
    const { projectId: pid, state: s0 } = await readyStoryProject(stack, { dialogue: { mode: 'native' } });
    const clip = await pilot(pid, s0.docs.screenplay.scenes[0].id);
    const spoken = clip.shots.filter((s) => s.dialogue.length).flatMap((s) => s.takes);
    expect(spoken.length).toBeGreaterThan(0);
    for (const take of spoken) {
      expect(take.consistency).toMatchObject({
        status: 'unverified',
        note: expect.stringMatching(/needs an audio-visual model/),
      });
    }
  }, 300_000);

  it('requires locked voices (V1) and marks takes stale when a voice is relocked with changes (V6)', async () => {
    const { projectId: pid, state: s0 } = await readyStoryProject(stack);
    const clip = await pilot(pid, s0.docs.screenplay.scenes[0].id);
    const speaker = selected(clip).find(({ take }) => take.audio)!.take.audio!.lines[0]!.characterId!;
    await stack.api('POST', `/projects/${pid}/characters/${speaker}/voice/unlock`);
    await rejects(stack.api('POST', `/projects/${pid}/clips/${clip.id}/generate`), 'voice_not_locked');
    const c = (await state(pid)).docs.characters[speaker];
    const other = c.voice.candidates.find(
      (x: { sample: { hash: string } }) => x.sample.hash !== c.voice.sample.hash,
    );
    await stack.api('POST', `/projects/${pid}/characters/${speaker}/voice/select`, { candidateId: other.id });
    const relocked = await stack.api<any>('POST', `/projects/${pid}/characters/${speaker}/voice/lock`);
    expect(relocked.voice.lock.version).toBe(2);
    const blocked = await rejects(
      stack.api('POST', `/projects/${pid}/clips/${clip.id}/approve`),
      'consistency_gate',
    );
    expect(JSON.stringify(blocked.body.errors)).toContain('stale');
    // Regenerating speaks the line with the new voice.
    const shot = selected(clip).find(({ take }) => take.audio)!.shot;
    const regen = await stack.api<Job>(
      'POST',
      `/projects/${pid}/clips/${clip.id}/shots/${shot.id}/regenerate`,
    );
    expectSucceeded(await stack.waitJob(pid, regen.id));
    const take = ((await state(pid)).docs.clips[clip.id] as Clip).shots
      .find((x) => x.id === shot.id)!
      .takes.at(-1)!;
    expect(take.audio!.voiceLocks[speaker]).toBe(2);
  }, 300_000);

  it('assembles a Dialogue track and timed captions, and no voices are needed when dialogue is off', async () => {
    const { projectId: pid, state: s0 } = await readyStoryProject(stack);
    const clip = await pilot(pid, s0.docs.screenplay.scenes[0].id);
    await stack.api('POST', `/projects/${pid}/clips/${clip.id}/approve`);
    const { timeline } = await stack.api<any>('POST', `/projects/${pid}/timeline/assemble`, {
      captions: true,
    });
    expect(timeline.tracks.map((t: { name: string }) => t.name)).toEqual([
      'Video',
      'Music',
      'Dialogue',
      'Titles',
    ]);
    const [video, , dialogue, titles] = timeline.tracks;
    const spoken = selected(clip).filter(({ take }) => take.audio?.dialogue);
    expect(dialogue.items).toHaveLength(spoken.length);
    for (const [i, { take }] of spoken.entries()) {
      const item = video.items.find((it: any) => it.source.takeId === take.id);
      expect(item.volume).toBe(0);
      expect(dialogue.items[i]).toMatchObject({
        start: item.start,
        in: 0,
        source: { media: take.audio!.dialogue },
      });
      const caption = titles.items.find((t: any) => t.text.endsWith(take.audio!.lines[0]!.text));
      expect(caption.start).toBeCloseTo(item.start + take.audio!.lines[0]!.start, 3);
    }

    // Dialogue off: the cast gate does not ask for voices and takes have no audio.
    const quiet = await readyStoryProject(stack, { dialogue: { mode: 'off' } });
    const wf = await stack.api<any>('GET', `/projects/${quiet.projectId}/workflow`);
    const cast = wf.stages.find((x: { id: string }) => x.id === 'cast');
    expect(cast.gate.requirements.find((r: { id: string }) => r.id === 'voices.speakingLocked').ok).toBe(
      true,
    );
    expect(Object.values<any>(quiet.state.docs.characters).every((c) => !c.voice?.lock.locked)).toBe(true);
    const qc = await pilot(quiet.projectId, quiet.state.docs.screenplay.scenes[0].id);
    expect(selected(qc).every(({ take }) => take.audio === null)).toBe(true);
  }, 300_000);
});

describe('without a speech model', () => {
  it('defaults new projects to no dialogue and explains what is missing', async () => {
    const plain = await startStack({ env: { RIDEO_TTS_MODEL: 'off' } });
    try {
      const p = await plain.api<{ id: string; settings: any }>('POST', '/projects', {
        kind: 'story',
        title: 'Silent',
      });
      expect(p.settings.dialogue.mode).toBe('off');
      const c = await plain.api<Character>('POST', `/projects/${p.id}/characters`, { name: 'Mira' });
      const err = await plain
        .api('POST', `/projects/${p.id}/characters/${c.id}/voice/design`, {})
        .catch((e: ApiError) => e);
      expect((err as ApiError).body).toMatchObject({
        code: 'tts_unavailable',
        detail: expect.stringContaining('RIDEO_TTS_MODEL'),
      });
      expect((await plain.api<any>('GET', '/config')).features.tts).toBeNull();
    } finally {
      await plain.stop();
    }
  }, 120_000);
});
