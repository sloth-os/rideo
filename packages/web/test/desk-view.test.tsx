import {
  type Clip,
  evaluateWorkflow,
  type ProjectDocs,
  ProjectSettingsSchema,
  previzSubject,
  type Resource,
  type Scene,
} from '@rideo/shared';
import * as f from '@rideo/shared/testing';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskView } from '../src/features/desk/DeskView';
import type { PublicConfig } from '../src/lib/api';
import { useConfigStore } from '../src/lib/config';
import { emptySlice, useProject } from '../src/store/project';
import { useUi } from '../src/store/ui';

/** The Director's desk section (docs/design/previz.md#the-section). */

const scene = (index: number): Scene => ({
  id: `scn_00000000000000${index.toString().padStart(2, '0')}`,
  index,
  beatId: null,
  heading: `EXT. TRAIL ${index + 1} - DAY`,
  location: '',
  timeOfDay: '',
  summary: '',
  action: '',
  dialogue: [],
  characterIds: [],
  locationId: null,
  elementIds: [],
  estDurationSec: 10,
  continuity: '',
});

function configure(features: Record<string, unknown>) {
  useConfigStore.setState({
    config: {
      version: 'test',
      brand: { name: 'Rideo', owner: '', url: '' },
      user: { id: 'u1', name: 'Ada' },
      features: { mcp: false, embeddedDav: false, davUrl: null, ...features },
    } as unknown as PublicConfig,
    loading: null,
  });
}

/** Two storyboarded scenes: the first staged (its shot follows a ready previz clip), the second planned only. */
function show(opts: { previz?: boolean; stage?: string; failed?: boolean } = {}) {
  const base = f.docs({
    project: f.project({
      settings: ProjectSettingsSchema.parse({
        storyboard: { scenes: 2 },
        previz: { enabled: opts.previz ?? true },
      }),
      workflow: { stage: opts.stage ?? 'desk', approvals: {} },
    }),
    screenplay: f.screenplay({ scenes: [scene(0), scene(1)] }),
  });
  const video: Resource = {
    id: 'res_previz00000001',
    kind: 'video',
    role: 'previz',
    name: 'previz-c1-s1.mp4',
    media: f.media(),
    createdAt: '2026-12-01T00:00:00.000Z',
    origin: 'generated',
    status: 'ready',
  };
  const staged = f.clip({
    index: 0,
    sceneId: scene(0).id,
    shots: [
      f.shot({
        index: 0,
        description: 'Rosie at the sign.',
        motionReference: { resourceId: video.id, mode: 'previz' },
      }),
    ],
  });
  const planned = f.clip({ index: 1, sceneId: scene(1).id, shots: [f.shot({ index: 0 })] });
  let docs: ProjectDocs = { ...base, clips: f.byId([staged, planned]), resources: f.byId([video]) };
  const withPreviz: Clip = {
    ...staged,
    previz: {
      status: opts.failed ? 'failed' : 'ready',
      jobId: null,
      deskProject: `rideo-${base.project.id}-${staged.id}`,
      source: 'brief',
      look: 'colour',
      subject: previzSubject(docs, staged.id)!,
      stateHash: null,
      blocking: null,
      cast: [],
      shots: [
        {
          shotId: staged.shots[0]!.id,
          line: 'Rosie stands left, facing right',
          moves: null,
          planAgrees: true,
        },
      ],
      issues: [
        {
          shotId: staged.shots[0]!.id,
          severity: 'warning',
          code: 'subject_near_edge',
          message: 'Rosie is near the edge',
        },
      ],
      warnings: ['S1: no mark for Sammy: the desk places them from the planned layout'],
      notes: [],
      stagedAt: '2026-12-01T00:00:00.000Z',
      error: opts.failed
        ? { code: 'desk_failed', message: "the 3D-Editor's export_video failed: out of memory" }
        : null,
    },
  };
  docs = { ...docs, clips: { ...docs.clips, [staged.id]: withPreviz } };
  useProject.setState({ ...emptySlice, projectId: docs.project.id, docs, workflow: evaluateWorkflow(docs) });
  render(
    <MemoryRouter>
      <DeskView />
    </MemoryRouter>,
  );
  return { docs, staged: withPreviz, planned };
}

beforeEach(() => configure({ desk: { url: 'http://localhost:9/desk.html' }, previz: true }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useUi.setState({ toasts: [] });
});

describe('the Director’s desk section', () => {
  it('lists the storyboarded scenes with their previz state, shots, checks and notes', () => {
    show();
    const rows = screen.getAllByTestId('desk-scene');
    expect(rows.map((r) => r.getAttribute('data-state'))).toEqual(['ready', 'missing']);
    expect(screen.getByTestId('previz-progress').textContent).toBe('1 of 2 scenes staged');
    const tile = screen.getAllByTestId('previz-shot')[0]!;
    expect(tile.getAttribute('data-shot')).toBe('C1·S1');
    expect(tile.textContent).toContain('Rosie stands left, facing right');
    expect(tile.textContent).toContain('1 check');
    expect(screen.getByTestId('previz-warnings').textContent).toContain('1 note from the staging');
    // the gate waits for the second scene and the review
    expect((screen.getByTestId('approve-previz') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByTestId('open-desk')).toHaveLength(2);
  });

  it('stages every scene, or one, through the server', async () => {
    const { docs, planned } = show();
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ id: 'job_1', kind: 'previz.stage' }), { status: 202 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    fireEvent.click(screen.getByTestId('generate-previz'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toMatch(
      new RegExp(`/api/projects/${docs.project.id}/previz$`),
    );
    fireEvent.click(screen.getAllByTestId('stage-previz')[1]!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toMatch(new RegExp(`/clips/${planned.id}/previz$`));
    expect(JSON.parse(String(init.body))).toEqual({ source: 'brief' });
  });

  it('shows a failed staging with its error', () => {
    show({ failed: true });
    expect(screen.getAllByTestId('desk-scene')[0]!.getAttribute('data-state')).toBe('failed');
    expect(screen.getByTestId('previz-error').textContent).toBe(
      "the 3D-Editor's export_video failed: out of memory",
    );
  });

  it('says when the previz is off, or the studio has no 3D-Editor server', () => {
    show({ previz: false, stage: 'storyboard' });
    expect(screen.getByText(/The previz is off for this project/)).toBeTruthy();
    expect(screen.queryByTestId('generate-previz')).toBeNull();
    expect(screen.queryByTestId('approve-previz')).toBeNull();
    cleanup();
    configure({ desk: null, previz: false });
    show();
    expect(screen.getByTestId('previz-no-server')).toBeTruthy();
    expect((screen.getByTestId('generate-previz') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('open-desk')).toBeNull();
  });
});
