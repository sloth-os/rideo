import { type Character, evaluateWorkflow, newVoice, type Voice, type VoiceCandidate } from '@rideo/shared';
import * as f from '@rideo/shared/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoicePanel } from '../src/features/cast/VoicePanel';
import type { PublicConfig } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { useConfigStore } from '../src/lib/config';
import { emptySlice, useProject } from '../src/store/project';

/** A character's voice in the Cast (docs/design/dialogue.md#surfaces). */

let calls: { url: string; body: unknown }[];
beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response('{}');
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Tts = PublicConfig['features']['tts'];
const SPEAKS: Tts = { model: 'mock-speech-v1', design: true, clone: true };

const candidate = (n: number, over: Partial<VoiceCandidate> = {}): VoiceCandidate => ({
  id: `vce_00000000000000${n}0`,
  provider: 'mm-gateway',
  voiceId: `voice_21${n}xabc`,
  model: 'mock-speech-v1',
  source: 'designed',
  sample: f.media({ path: `media/voices/v${n}.mp3`, mime: 'audio/mpeg', hash: String(n).repeat(64) }),
  createdAt: '2026-12-22T10:00:00.000Z',
  ...over,
});

function show(
  voice: Partial<Voice>,
  { tts = SPEAKS, admin = true, mode = 'tts' }: { tts?: Tts; admin?: boolean; mode?: 'tts' | 'off' } = {},
): Character {
  const c = f.character({ name: 'Mira', voice: { ...newVoice('a warm alto'), ...voice } });
  const docs = f.docs({ characters: f.byId([c]) });
  docs.project.settings.dialogue = { ...docs.project.settings.dialogue!, mode };
  useProject.setState({ ...emptySlice, projectId: docs.project.id, docs, workflow: evaluateWorkflow(docs) });
  useConfigStore.setState({ config: { features: { tts } } as unknown as PublicConfig, loading: null });
  useAuth.setState({
    me: { mode: 'none', provider: null, user: null, token: null, admin },
    loaded: true,
  });
  render(
    <MemoryRouter>
      <VoicePanel c={c} />
    </MemoryRouter>,
  );
  return c;
}

const button = (id: string) => screen.getByTestId(id) as HTMLButtonElement;

describe('a character’s voice', () => {
  it('offers voices to pick, naming the presets, and picks one', async () => {
    const c = show({ candidates: [candidate(1), candidate(2, { voiceId: 'alto', source: 'preset' })] });
    const offers = screen.getAllByTestId('voice-candidate');
    expect(offers.map((o) => o.querySelector('span')!.textContent)).toEqual(['Voice 1', 'Voice 2 · alto']);
    expect(button('lock-voice').disabled).toBe(true);
    fireEvent.click(within(offers[1]!).getByTestId('select-voice'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.url).toMatch(new RegExp(`/characters/${c.id}/voice/select$`));
    expect(calls[0]!.body).toEqual({ candidateId: candidate(2).id });
  });

  it('says what a studio without a speech model lacks, to who can set one and to who cannot', () => {
    show({}, { tts: null });
    expect(screen.getByTestId('voice-needs-model').textContent).toBe(
      'Voices need a speech model. Set one in Settings',
    );
    expect(screen.getByRole('link', { name: 'Set one in Settings' }).getAttribute('href')).toBe(
      '/settings#audio',
    );
    expect(button('design-voice').disabled).toBe(true);
    expect(screen.queryByTestId('clone-voice')).toBeNull();
    cleanup();
    show({}, { tts: null, admin: false });
    expect(screen.getByTestId('voice-needs-model').textContent).toBe(
      'Voices need a speech model. Ask an administrator to set one.',
    );
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    // a model is set, and mm-gateway does not have it
    show({}, { tts: { model: 'tts-1', design: false, clone: false } });
    expect(screen.getByTestId('voice-needs-model').textContent).toMatch(/^mm-gateway has no speech model/);
    expect(button('design-voice').disabled).toBe(true);
  });

  it('says nothing about a missing model until the studio has told what it has', () => {
    const c = show({}, { tts: null });
    cleanup();
    useConfigStore.setState({ config: null, loading: new Promise(() => undefined) });
    render(
      <MemoryRouter>
        <VoicePanel c={c} />
      </MemoryRouter>,
    );
    expect(button('design-voice').disabled).toBe(true);
    expect(screen.queryByTestId('voice-needs-model')).toBeNull();
  });

  it('hides cloning where the model does not clone', () => {
    show({}, { tts: { ...SPEAKS!, clone: false } });
    expect(button('design-voice').disabled).toBe(false);
    expect(screen.queryByTestId('clone-voice')).toBeNull();
    expect(screen.queryByTestId('voice-needs-model')).toBeNull();
  });

  it('asks for a new voice where one was made before voices came from mm-gateway', () => {
    const old = { provider: 'elevenlabs', voiceId: 'mv217x', model: null };
    const sample = f.media({ path: 'media/voices/old.mp3', mime: 'audio/mpeg' });
    show({ ...old, sample, candidates: [candidate(1, old), candidate(2)] });
    expect(screen.getByTestId('voice-outdated').textContent).toMatch(/design or clone a new one/);
    expect(button('lock-voice').disabled).toBe(true);
    // it is heard, not picked; the new one is
    const offers = screen.getAllByTestId('voice-candidate');
    expect(within(offers[0]!).getByTestId('voice-sample')).toBeTruthy();
    expect(within(offers[0]!).queryByTestId('select-voice')).toBeNull();
    expect(within(offers[1]!).getByTestId('select-voice')).toBeTruthy();
    cleanup();
    show({ ...old, sample, lock: { locked: true, version: 1 } });
    expect(screen.getByTestId('voice-outdated').textContent).toMatch(/unlock it, then design or clone/);
    cleanup();
    // where dialogue is off nothing is asked of the voice
    show({ ...old, sample }, { mode: 'off' });
    expect(screen.queryByTestId('voice-outdated')).toBeNull();
  });
});
