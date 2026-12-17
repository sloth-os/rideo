import 'fake-indexeddb/auto';
import {
  fromUnit,
  LAYER_PARAMS,
  SOURCE_PARAMS,
  type SoundDesign,
  soundFromPreset,
  toUnit,
} from '@rideo/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The sound designer's browser side (docs/design/sound-design.md#offline): drafts, their saves, the controls' scales. */

const calls: { op: string; scope: string; id: string }[] = [];
let reachable = true;
vi.mock('../src/lib/api', () => ({
  api: {
    createSound: vi.fn(async (scope: string, body: { id: string }) => {
      if (!reachable) throw new TypeError('Failed to fetch');
      calls.push({ op: 'create', scope, id: body.id });
      return body;
    }),
    updateSound: vi.fn(async (scope: string, id: string) => {
      if (!reachable) throw new TypeError('Failed to fetch');
      if (id === 'snd_0000000000refused')
        throw Object.assign(new Error('invalid sound design'), { status: 422 });
      calls.push({ op: 'update', scope, id });
      return {};
    }),
  },
}));

const { LAB, shown, useSoundDrafts } = await import('../src/features/sounds/drafts');

const NOW = '2026-12-17T10:00:00.000Z';
const design = (id: string, name = 'A sound'): SoundDesign => ({
  ...soundFromPreset('ui_beep', { id, now: NOW }),
  name,
});
const status = (scope: string, id: string) => useSoundDrafts.getState().status[`${scope}/${id}`]?.state;
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('drafts (docs/design/sound-design.md#offline)', () => {
  beforeEach(() => {
    calls.length = 0;
    reachable = true;
  });

  it('keeps a change in the browser and saves it to the project; a new sound is created with its id', async () => {
    const s = useSoundDrafts.getState();
    s.edit('prj_00000000000001', design('snd_00000000000001'), { isNew: true });
    expect(status('prj_00000000000001', 'snd_00000000000001')).toBe('pending');
    await s.flush('prj_00000000000001');
    expect(calls).toEqual([{ op: 'create', scope: 'prj_00000000000001', id: 'snd_00000000000001' }]);
    expect(status('prj_00000000000001', 'snd_00000000000001')).toBe('saved');
    // saved: the draft is gone, the server's copy is shown
    expect(useSoundDrafts.getState().drafts['prj_00000000000001/snd_00000000000001']).toBeUndefined();
    s.edit('prj_00000000000001', design('snd_00000000000001', 'Renamed'));
    await s.flush('prj_00000000000001');
    expect(calls.at(-1)).toEqual({ op: 'update', scope: 'prj_00000000000001', id: 'snd_00000000000001' });
  });

  it('waits offline, survives a reload, and is saved when the studio is back', async () => {
    reachable = false;
    const s = useSoundDrafts.getState();
    s.edit('prj_00000000000002', design('snd_00000000000002', 'Offline'));
    await s.flush('prj_00000000000002');
    expect(status('prj_00000000000002', 'snd_00000000000002')).toBe('offline');
    expect(calls).toEqual([]);
    // a reload reads it back from IndexedDB
    useSoundDrafts.setState({ drafts: {}, status: {}, loaded: {} });
    await s.load('prj_00000000000002');
    expect(useSoundDrafts.getState().drafts['prj_00000000000002/snd_00000000000002']?.design.name).toBe(
      'Offline',
    );
    reachable = true;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(status('prj_00000000000002', 'snd_00000000000002')).toBe('saved'));
    expect(calls).toEqual([{ op: 'update', scope: 'prj_00000000000002', id: 'snd_00000000000002' }]);
  });

  it('says when the studio refuses a design, and never sends the lab', async () => {
    const s = useSoundDrafts.getState();
    s.edit('prj_00000000000003', design('snd_0000000000refused'));
    await s.flush('prj_00000000000003');
    expect(useSoundDrafts.getState().status['prj_00000000000003/snd_0000000000refused']).toEqual({
      state: 'error',
      error: 'invalid sound design',
    });
    s.edit(LAB, design('snd_00000000000004', 'Lab'));
    await s.flush();
    await settle();
    expect(status(LAB, 'snd_00000000000004')).toBe('local');
    expect(calls.some((c) => c.scope === LAB)).toBe(false);
  });

  it('shows a draft’s content over the server’s bounce and reviews', () => {
    const server = {
      ...design('snd_00000000000005', 'Server'),
      reviews: [{ id: 'r1' }],
    } as unknown as SoundDesign;
    const draft = {
      key: 'k',
      scope: 'p',
      id: server.id,
      design: design(server.id, 'Draft'),
      isNew: false,
      changedAt: 1,
    };
    const view = shown(server, draft)!;
    expect(view.name).toBe('Draft');
    expect(view.reviews).toEqual([{ id: 'r1' }]);
    expect(shown(server, undefined)).toBe(server);
  });
});

describe('controls on the parameter’s scale', () => {
  it('moves frequencies and rates on a logarithmic scale, and back', () => {
    const freq = SOURCE_PARAMS.oscillator.find((p) => p.key === 'frequency')!;
    if (freq.kind !== 'number') throw new Error('a number');
    // the middle of 20–8000 Hz on a log scale is their geometric mean
    expect(fromUnit(freq, 0.5)).toBeCloseTo(Math.sqrt(20 * 8000), 6);
    expect(toUnit(freq, 400)).toBeCloseTo(Math.log(400 / 20) / Math.log(8000 / 20), 9);
    const pan = LAYER_PARAMS.find((p) => p.key === 'pan')!;
    expect(fromUnit(pan, 0.75)).toBe(0.5);
    const unison = SOURCE_PARAMS.oscillator.find((p) => p.key === 'unison')!;
    if (unison.kind !== 'number') throw new Error('a number');
    expect(Number.isInteger(fromUnit(unison, 0.37))).toBe(true);
  });
});
