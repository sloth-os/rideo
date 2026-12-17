import { applyOps, EFFECTS_TRACK_ID, emptyTimeline, type FreesoundSound, type Resource } from '@rideo/shared';
import * as f from '@rideo/shared/testing';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FreesoundPanel } from '../src/features/sounds/FreesoundPanel';
import {
  EMPTY_FREESOUND_FORM,
  FREESOUND_PAGE_SIZE,
  formatLength,
  freesoundSearchParams,
  placeFormFor,
  placeRequest,
  trackFor,
} from '../src/features/sounds/freesound';

const sound = (over: Partial<FreesoundSound> = {}): FreesoundSound => ({
  id: 100011,
  name: 'City street at night with rain',
  author: 'urbanrec',
  url: 'https://freesound.org/s/100011/',
  durationSec: 95,
  tags: ['city', 'rain'],
  description: 'Wet street at night.',
  license: { id: 'cc0', version: '1.0', url: 'http://creativecommons.org/publicdomain/zero/1.0/' },
  kind: 'ambience',
  category: 'Soundscapes',
  subcategory: 'Urban',
  previews: { hq: 'https://cdn.freesound.org/previews/1/100011_1-hq.mp3', lq: null },
  rating: 4.5,
  ratings: 27,
  downloads: 6100,
  channels: 2,
  sampleRate: 44100,
  format: 'wav',
  pack: null,
  bpm: null,
  loopable: true,
  tonality: null,
  oneShot: false,
  ...over,
});

describe('the Freesound tab’s requests (docs/design/freesound.md#in-the-studio)', () => {
  it('sends only what the form says', () => {
    expect(freesoundSearchParams(EMPTY_FREESOUND_FORM, 'prj_0000000000aa')).toEqual({
      projectId: 'prj_0000000000aa',
      page: '1',
      pageSize: String(FREESOUND_PAGE_SIZE),
      kind: 'effect',
    });
    expect(
      freesoundSearchParams(
        { query: '  rain ', kind: 'any', minSec: '2,5', maxSec: 'x', sort: 'longest', loopable: true },
        'prj_0000000000aa',
        3,
      ),
    ).toEqual({
      projectId: 'prj_0000000000aa',
      page: '3',
      pageSize: String(FREESOUND_PAGE_SIZE),
      query: 'rain',
      minSec: '2.5',
      sort: 'longest',
      loopable: 'true',
    });
  });

  it('fills beds and loops, levels by kind, and checks the place form', () => {
    expect(placeFormFor(sound(), 'ambience', 4)).toEqual({
      at: '4',
      length: '30',
      fill: true,
      gainDb: '-18',
    });
    expect(placeFormFor(sound({ kind: 'effect', loopable: false }), 'any')).toEqual({
      at: '0',
      length: '',
      fill: false,
      gainDb: '0',
    });
    expect(placeRequest(sound(), 'ambience', { at: '2', length: '120', fill: true, gainDb: '-18' })).toEqual({
      ok: true,
      body: {
        soundId: 100011,
        at: 2,
        kind: 'ambience',
        lengthSec: 120,
        fill: true,
        fadeIn: 1,
        fadeOut: 2,
        gainDb: -18,
      },
    });
    // Shorter than the sound: no fill needed
    expect(placeRequest(sound(), 'any', { at: '0', length: '10', fill: true, gainDb: '0' })).toEqual({
      ok: true,
      body: { soundId: 100011, at: 0, lengthSec: 10 },
    });
    expect(
      placeRequest(sound(), 'ambience', { at: '-1', length: '', fill: false, gainDb: '' }),
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^At/),
    });
    expect(placeRequest(sound(), 'ambience', { at: '0', length: '', fill: true, gainDb: '' })).toEqual({
      ok: false,
      error: 'Fill needs a length',
    });
    expect(
      placeRequest(sound(), 'ambience', { at: '0', length: '', fill: false, gainDb: '40' }),
    ).toMatchObject({
      ok: false,
    });
    expect(trackFor('any', sound())).toBe('Ambience');
    expect(trackFor('music', sound())).toBe('Music');
  });

  it('says lengths as people read them', () => {
    expect(formatLength(0.4)).toBe('0.4 s');
    expect(formatLength(16.4)).toBe('16 s');
    expect(formatLength(95)).toBe('1:35');
    expect(formatLength(179.6)).toBe('3:00');
  });
});

describe('the Freesound tab', () => {
  let calls: { url: string; init?: RequestInit }[];
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    calls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        if (url.startsWith('/api/freesound/search'))
          return new Response(
            JSON.stringify({
              count: 1,
              page: 1,
              pages: 1,
              results: [sound()],
              filter: '',
              licenses: ['cc0', 'by'],
            }),
          );
        return new Response(
          JSON.stringify({
            sound: sound(),
            resource: {},
            created: true,
            trackId: 'trk_ambiencetrack01',
            itemIds: ['itm_1', 'itm_2'],
          }),
        );
      }),
    );
  });

  it('searches, and places a result filled on its kind’s track', async () => {
    const docs = f.docs();
    render(
      <MemoryRouter>
        <FreesoundPanel projectId={docs.project.id} docs={docs} enabled />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('freesound-licenses').dataset.licenses).toBe('cc0,by');
    fireEvent.change(screen.getByTestId('freesound-query'), { target: { value: 'rain' } });
    fireEvent.change(screen.getByTestId('freesound-kind'), { target: { value: 'ambience' } });
    fireEvent.click(screen.getByTestId('freesound-search'));
    await waitFor(() => expect(screen.getAllByTestId('freesound-result')).toHaveLength(1));
    expect(calls[0]!.url).toBe(
      `/api/freesound/search?projectId=${docs.project.id}&page=1&pageSize=12&query=rain&kind=ambience`,
    );
    expect(screen.getByTestId('freesound-license').textContent).toBe('CC0');
    fireEvent.click(screen.getByTestId('freesound-add'));
    expect((screen.getByTestId('freesound-fill') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByTestId('freesound-length'), { target: { value: '200' } });
    fireEvent.click(screen.getByTestId('freesound-place'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/freesound/place'))).toBe(true));
    const place = calls.find((c) => c.url.endsWith('/freesound/place'))!;
    expect(JSON.parse(String(place.init!.body))).toEqual({
      soundId: 100011,
      at: 0,
      kind: 'ambience',
      lengthSec: 200,
      fill: true,
      fadeIn: 1,
      fadeOut: 2,
      gainDb: -18,
    });
    await waitFor(() => expect(screen.queryByTestId('freesound-place-form')).toBeNull());
  });

  it('lists the cut’s credits and says how to turn Freesound on', () => {
    const media = f.media({
      mime: 'audio/mpeg',
      path: 'media/freesound/rain-000000000000.mp3',
      durationSec: 95,
    });
    const resource: Resource = {
      id: 'res_fsnd0000255t',
      kind: 'audio',
      role: 'sfx',
      name: 'Rain',
      media,
      createdAt: '2026-12-17T00:00:00.000Z',
      origin: 'stock',
      status: 'ready',
      credit: {
        source: 'freesound',
        id: '100011',
        name: 'City street at night with rain',
        author: 'urbanrec',
        url: 'https://freesound.org/s/100011/',
        license: sound().license,
      },
    };
    const timeline = applyOps(emptyTimeline({ fps: 24, width: 1280, height: 720 }), [
      { op: 'add_track', track: { id: EFFECTS_TRACK_ID, kind: 'audio', name: 'Effects', role: 'effects' } },
      {
        op: 'insert',
        trackId: EFFECTS_TRACK_ID,
        item: {
          kind: 'audio',
          source: { type: 'media', media, resourceId: resource.id },
          start: 1,
          in: 0,
          out: 4,
        },
      },
    ]);
    const docs = f.docs({ timeline, resources: { [resource.id]: resource } });
    const { unmount } = render(
      <MemoryRouter>
        <FreesoundPanel projectId={docs.project.id} docs={docs} enabled />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('freesound-credit').textContent).toBe(
      'City street at night with rain by urbanrec -- https://freesound.org/s/100011/ -- License: Creative Commons 0',
    );
    unmount();
    render(
      <MemoryRouter>
        <FreesoundPanel projectId={docs.project.id} docs={docs} enabled={false} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('freesound-off').textContent).toMatch(/Settings → Sound library/);
  });
});
