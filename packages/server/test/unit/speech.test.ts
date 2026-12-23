import type { GatewaySpeechRequest, GatewayTask, GatewayVoice, ModelLimitsEntry } from '@rideo/shared';
import { describe, expect, it, vi } from 'vitest';
import { type AskOptions, SpeechClient } from '../../src/ai/speech';
import {
  type GatewayClient,
  GatewayHttpError,
  GatewayTaskError,
  type GenerateOptions,
} from '../../src/gateway/gateway-client';
import { Metrics } from '../../src/metrics';

/**
 * Dialogue voices through mm-gateway's speech API (docs/design/dialogue.md#the-speech-model), with gateways that answer
 * as told; `test/integration/speech.test.ts` has the mock gateway speak.
 */

const DESCRIPTION = 'A warm alto with a coastal accent, unhurried.';
const TEXT =
  'Who keeps sending these letters? My name is Mira. I have waited a long time to tell this story, and I will.';

describe('the speech client where gateways differ', () => {
  const entry = (id: string, limits: Record<string, unknown> = {}): ModelLimitsEntry =>
    ({ id, modality: 'audio', limits: { modality: 'audio', ...limits } }) as ModelLimitsEntry;
  const spoken = (model: string): GatewayTask =>
    ({
      id: 'aud_1',
      model,
      status: 'succeeded',
      outputs: [{ uri: 'data:audio/wav;base64,AA==', mime_type: 'audio/wav; rate=24000' }],
    }) as unknown as GatewayTask;
  const voiceOf = (over: Partial<GatewayVoice> = {}): GatewayVoice =>
    ({
      id: 'voice_1',
      model: 'maker',
      status: 'succeeded',
      preview: { uri: 'data:audio/mpeg;base64,AA==', mime_type: 'audio/mpeg' },
      ...over,
    }) as unknown as GatewayVoice;
  const http = (status: number, code: string, message = 'no') =>
    new GatewayHttpError(`mm-gateway ${status}: ${message}`, status, code, false);

  function clientOf(gateway: Partial<Record<keyof GatewayClient, unknown>>, model = 'auto', previews = 3) {
    const warn = vi.fn();
    const speech = new SpeechClient({
      gateway: gateway as unknown as GatewayClient,
      config: { model, previews },
      metrics: new Metrics(),
      log: { info: vi.fn(), warn },
    });
    return { speech, warn };
  }
  const ask: AskOptions = (_m, step) => ({
    idempotencyKey: `job:${step}:0`,
    metadata: { rideo_project: 'prj_1', rideo_job: 'job', rideo_step: step },
  });
  const req = { name: 'Mira', description: DESCRIPTION, text: TEXT, seed: 1 };
  const line = {
    who: 'Mira',
    voice: { voiceId: 'voice_1', model: 'maker', source: 'designed' as const, description: DESCRIPTION },
    text: 'Hello.',
    seed: 5,
    language: 'en',
  };

  it('sends no control while the gateway does not list its models, and still speaks', async () => {
    const speak = vi.fn(async (_req: GatewaySpeechRequest) => spoken('maker'));
    const designVoice = vi.fn(async () => voiceOf());
    const { speech } = clientOf({
      modelLimits: async () => {
        throw http(503, 'unavailable');
      },
      speak,
      designVoice,
    });
    expect(await speech.speak(line, ask('audio', 's'))).toEqual({
      uri: 'data:audio/wav;base64,AA==',
      mime: 'audio/wav',
      model: 'maker',
    });
    expect(speak.mock.calls[0]![0]).toEqual({
      model: 'maker',
      input: [{ type: 'text', text: 'Hello.' }],
      parameters: { voice: 'voice_1' },
    });
    // it is assumed able to do everything: the gateway will say
    expect(await speech.capabilities()).toEqual({ model: 'auto', design: true, clone: true });
    expect(await speech.design(req, ask)).toHaveLength(3);
  });

  it('offers the voices that could be made, and fails when none could', async () => {
    const failed = new GatewayTaskError('generation_failed', 'Voice design failed.');
    const entries = [entry('maker', { supports_voice_design: true })];
    let n = 0;
    const some = clientOf({
      modelLimits: async () => entries,
      designVoice: async () => {
        if (n++ === 1) throw failed;
        return voiceOf({ id: `voice_${n}` });
      },
    });
    expect((await some.speech.design(req, ask)).map((o) => o.voiceId)).toEqual(['voice_1', 'voice_3']);
    expect(some.warn).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'prj_1', jobId: 'job', made: 2, failed: 1 }),
      'some of the voices could not be designed',
    );
    const none = clientOf({
      modelLimits: async () => entries,
      designVoice: async () => {
        throw failed;
      },
    });
    await expect(none.speech.design(req, ask)).rejects.toBe(failed);
  });

  it('has a designed voice read the text itself when no preview came with it, and writes none for models that do', async () => {
    const speak = vi.fn(async (_req: GatewaySpeechRequest) => spoken('gemini-tts'));
    const designVoice = vi.fn(async (_req: { parameters: object }) =>
      voiceOf({ model: 'gemini-tts', preview: undefined }),
    );
    const { speech } = clientOf(
      {
        modelLimits: async () => [
          entry('gemini-tts', { supports_voice_design: true, supports_preview_text: false }),
        ],
        designVoice,
        speak,
      },
      'gemini-tts',
      1,
    );
    expect(await speech.design(req, ask)).toEqual([
      {
        voiceId: 'voice_1',
        model: 'gemini-tts',
        source: 'designed',
        sample: { uri: 'data:audio/wav;base64,AA==', mime: 'audio/wav' },
      },
    ]);
    expect(designVoice.mock.calls[0]![0].parameters).toEqual({ name: 'Mira 1' });
    expect(speak.mock.calls[0]![0]).toMatchObject({
      model: 'gemini-tts',
      input: [{ text: TEXT }],
      parameters: { voice: 'voice_1' },
    });
  });

  it('lets the gateway choose with auto when the model that made the voice is gone', async () => {
    const speak = vi.fn(async (r: GatewaySpeechRequest) => {
      if (r.model === 'maker') throw http(404, 'model_not_found', "Model 'maker' was not found.");
      return spoken('successor');
    });
    const { speech, warn } = clientOf({ modelLimits: async () => [entry('successor')], speak });
    await speech.speak(line, ask('audio', 's'));
    await speech.speak(line, ask('audio', 't'));
    expect(speak.mock.calls.map(([r]) => r.model)).toEqual(['maker', undefined, undefined]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'maker', instead: 'auto' }),
      'the model that made the voice cannot speak it any more; the gateway chooses one',
    );
    // a pinned model that is the maker has nobody to stand in
    const pinned = clientOf({ modelLimits: async () => [entry('successor')], speak }, 'maker');
    await expect(pinned.speech.speak(line, ask('audio', 's'))).rejects.toMatchObject({
      problemCode: 'model_not_found',
    });
  });

  it('takes a voice made with another API key as gone, and passes other failures on', async () => {
    const failing = (err: Error) =>
      clientOf({
        modelLimits: async () => [entry('maker')],
        speak: async () => {
          throw err;
        },
      }).speech.speak(line, ask('audio', 's'));
    await expect(
      failing(http(403, 'forbidden', 'The API key is not allowed to access this task.')),
    ).rejects.toMatchObject({ code: 'voice_missing' });
    const down = new GatewayHttpError('mm-gateway 503', 503, undefined, true);
    await expect(failing(down)).rejects.toBe(down);
    const failed = new GatewayTaskError('generation_failed', 'Speech generation failed.');
    await expect(failing(failed)).rejects.toBe(failed);
  });

  it('keys a request by what it asks, since the gateway refuses a key it knows with another request', async () => {
    const keys: string[] = [];
    const speak = async (_r: GatewaySpeechRequest, o: GenerateOptions) => {
      keys.push(o.idempotencyKey);
      return spoken('maker');
    };
    const say = (limits: Record<string, unknown>, text = 'Hello.') =>
      clientOf({ modelLimits: async () => [entry('maker', limits)], speak }).speech.speak(
        { ...line, text },
        ask('audio', 's'),
      );
    await say({});
    await say({});
    await say({ supports_seed: true });
    await say({}, 'Goodbye.');
    expect(keys[0]).toMatch(/^job:s:0:[0-9a-f]{12}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(new Set(keys).size).toBe(3);
  });

  it('says who must act when a provider wants the speaker of a clone verified', async () => {
    const { speech } = clientOf({
      cloneVoice: async () => {
        throw new GatewayTaskError('verification_required', 'the provider wants the speaker verified');
      },
    });
    await expect(
      speech.clone({ name: 'Ada', recording: 'data:,', durationSec: 12 }, ask('voice', 'c')),
    ).rejects.toMatchObject({ code: 'gateway_error', message: expect.stringMatching(/verify the speaker/) });
  });
});
