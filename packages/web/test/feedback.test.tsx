import {
  type Export,
  ExportSchema,
  emptyUsage,
  evaluateWorkflow,
  type Feedback,
  FeedbackSchema,
  type Insights,
} from '@rideo/shared';
import * as f from '@rideo/shared/testing';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackSummary } from '../src/features/exports/FeedbackPanel';
import { InsightsView } from '../src/features/insights/InsightsView';
import {
  flushTelemetry,
  pendingTelemetry,
  recordError,
  recordTiming,
  resetTelemetry,
} from '../src/lib/telemetry';
import { emptySlice, useProject } from '../src/store/project';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetTelemetry();
});

const exportDoc: Export = ExportSchema.parse({
  id: 'exp_0000000000aaaaaa',
  createdAt: '2026-10-25T00:00:00.000Z',
  method: 'browser',
  status: 'succeeded',
  media: f.media({ path: 'media/exports/film-0123456789ab.mp4', durationSec: 25 }),
  durationSec: 25,
});

const feedback: Feedback = FeedbackSchema.parse({
  id: 'fbk_0000000000aaaaaa',
  exportId: exportDoc.id,
  status: 'succeeded',
  createdAt: '2026-10-25T00:00:00.000Z',
  updatedAt: '2026-10-25T00:00:00.000Z',
  model: 'gemini-3.7-flash',
  overall: 6.4,
  scores: {
    storytelling: 7,
    continuity: 6,
    character: 8,
    temporal: 4,
    physics: 5,
    realism: 7,
    cinematography: 7,
    editing: 6,
    sound: 9,
  },
  summary: 'Two pandas ski down a sunny slope; the middle shot jumps.',
  strengths: ['charming cast'],
  scenes: [
    {
      clipId: 'clp_0000000000aaaaaa',
      index: 0,
      title: 'The slope',
      start: 0,
      end: 25,
      scores: { temporal: 4 },
      summary: 'A run.',
    },
  ],
  issues: [
    {
      id: 'i1',
      dimension: 'temporal',
      severity: 'major',
      title: 'The picture jumps inside the shot',
      start: 7.4,
      end: 7.9,
      clipId: 'clp_0000000000aaaaaa',
      shotId: 'sht_0000000000aaaaaa',
      shot: 'C1·S2',
      source: 'signal',
    },
  ],
  recommendations: [
    {
      id: 'r1',
      priority: 1,
      dimension: 'temporal',
      title: 'Generate C1·S2 again',
      detail: 'Steady camera.',
      action: {
        kind: 'regenerate_shot',
        clipId: 'clp_0000000000aaaaaa',
        shotId: 'sht_0000000000aaaaaa',
        action: 'She carves left',
        characters: ['Rosie', 'Sammy'],
      },
    },
    { id: 'r2', priority: 3, dimension: 'editing', title: 'Trim the last hold', action: { kind: 'note' } },
  ],
  retrospective: [
    {
      area: 'cost',
      title: '40% of the generated video was thrown away',
      detail: '',
      source: 'rule',
      rule: 'discarded_generations',
    },
  ],
  report: f.media({ path: 'media/reports/exp-feedback-0123456789ab.md', mime: 'text/markdown' }),
});

let calls: { url: string; method: string }[];
beforeEach(() => {
  const docs = f.docs({ exports: { [exportDoc.id]: exportDoc }, feedback: { [feedback.id]: feedback } });
  useProject.setState({ ...emptySlice, projectId: docs.project.id, docs, workflow: evaluateWorkflow(docs) });
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET' });
      if (url.includes('/apply'))
        return new Response(
          JSON.stringify({ feedback, job: { id: 'job_0000000000aaaaaa', kind: 'shot.generate' } }),
        );
      if (url.includes('/dismiss')) return new Response(JSON.stringify(feedback));
      if (url.includes('/feedback'))
        return new Response(JSON.stringify({ feedback, job: {} }), { status: 202 });
      return new Response('{}');
    }),
  );
  // jsdom has no media playback
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
});

describe('feedback on the export card (docs/design/feedback.md#surfaces)', () => {
  it('shows the score, a bar per dimension and opens the full feedback', async () => {
    const projectId = useProject.getState().projectId!;
    render(<FeedbackSummary e={exportDoc} projectId={projectId} />);
    expect(screen.getByTestId('feedback-overall').textContent).toBe('6.4/10');
    expect(screen.getByTestId('feedback-score-temporal').textContent).toContain('4.0');
    expect(screen.getByTestId('feedback-heard').textContent).toBe('Watched by gemini-3.7-flash');
    expect(screen.getByText(/1 issue · 2 open recommendations/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('show-feedback'));
    const dialog = screen.getByTestId('feedback-dialog');
    // Recommendations first: apply the first, dismiss the second.
    const recs = within(dialog).getAllByTestId('feedback-recommendation');
    expect(recs).toHaveLength(2);
    expect(recs[0]!.textContent).toContain('Revised: She carves left');
    expect(within(recs[0]!).getByTestId('recommendation-cast').textContent).toBe('In frame: Rosie, Sammy');
    fireEvent.click(within(recs[0]!).getByTestId('apply-recommendation'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/recommendations/r1/apply'))).toBe(true));
    fireEvent.click(within(recs[1]!).getByTestId('dismiss-recommendation'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/recommendations/r2/dismiss'))).toBe(true));
    // Issues: play from the issue's time on the export.
    fireEvent.click(within(dialog).getByTestId('feedback-tab-issues'));
    fireEvent.click(within(dialog).getByTestId('play-from-here'));
    const video = within(dialog).getByTestId('feedback-video') as HTMLVideoElement;
    expect(video.currentTime).toBeCloseTo(7.4, 5);
    fireEvent.click(within(dialog).getByTestId('feedback-tab-retrospective'));
    expect(within(dialog).getByTestId('feedback-retrospective').textContent).toContain('thrown away');
    expect((screen.getByTestId('download-feedback-report') as HTMLAnchorElement).href).toContain(
      'media/reports/',
    );
  });

  it('shows what each fix costs and applies the priority 1 fixes together (docs/design/feedback.md#what-a-fix-costs)', async () => {
    const projectId = useProject.getState().projectId!;
    const priced = FeedbackSchema.parse({
      ...feedback,
      recommendations: [
        { ...feedback.recommendations[0], estimate: { usd: 1.65, videoSeconds: 6, attempts: 1.5 } },
        {
          ...feedback.recommendations[0],
          id: 'r3',
          title: 'Generate C1·S1 again',
          estimate: { usd: null, videoSeconds: 4, attempts: 1 },
        },
        feedback.recommendations[1],
      ],
    });
    const docs = f.docs({ exports: { [exportDoc.id]: exportDoc }, feedback: { [priced.id]: priced } });
    useProject.setState({ ...emptySlice, projectId, docs, workflow: evaluateWorkflow(docs) });
    render(<FeedbackSummary e={exportDoc} projectId={projectId} />);
    fireEvent.click(screen.getByTestId('show-feedback'));
    const estimates = screen.getAllByTestId('recommendation-estimate');
    expect(estimates.map((e) => e.textContent)).toEqual([
      '≈ $1.65 · 6 s of video',
      '≈ 4 s of video (no price for the model)',
    ]);
    const bar = screen.getByTestId('priority-fixes');
    expect(bar.textContent).toContain('2 priority 1 fixes · ≈ $1.65 and more');
    fireEvent.click(within(bar).getByTestId('apply-priority-fixes'));
    await waitFor(() =>
      expect(
        calls
          .filter((c) => c.url.includes('/recommendations/') && c.url.endsWith('/apply'))
          .map((c) => c.url.split('/').at(-2)),
      ).toEqual(['r1', 'r3']),
    );
  });

  it('says whether an applied fix passed, and puts a take that did not in the cut on request', async () => {
    const projectId = useProject.getState().projectId!;
    const clip = f.clip({ id: 'clp_0000000000aaaaaa' });
    const oldTake = f.take();
    const quality = {
      passed: false,
      temporal: null,
      physics: 0.9,
      continuity: null,
      extras: [],
      others: [],
      duplicates: [],
      sound: null,
      watch: null,
      issues: ['the picture jumps at 2.1 s'],
    };
    const newTake = f.take({ jobId: 'job_0000000000aaaaaa', consistency: f.report({ quality }) });
    const shot = f.shot({
      id: 'sht_0000000000aaaaaa',
      takes: [oldTake, newTake],
      selectedTakeId: oldTake.id,
    });
    const applied = FeedbackSchema.parse({
      ...feedback,
      recommendations: [{ ...feedback.recommendations[0], status: 'applied', jobId: 'job_0000000000aaaaaa' }],
    });
    const docs = f.docs({
      exports: { [exportDoc.id]: exportDoc },
      feedback: { [applied.id]: applied },
      clips: { [clip.id]: { ...clip, shots: [shot] } },
    });
    useProject.setState({ ...emptySlice, projectId, docs, workflow: evaluateWorkflow(docs) });
    render(<FeedbackSummary e={exportDoc} projectId={projectId} />);
    fireEvent.click(screen.getByTestId('show-feedback'));
    const rec = screen.getAllByTestId('feedback-recommendation')[0]!;
    expect(rec.getAttribute('data-outcome')).toBe('not_fixed');
    expect(within(rec).getByTestId('fix-outcome').textContent).toContain(
      'Not fixed: the new take did not pass its checks, so the cut keeps the previous take.',
    );
    expect(within(rec).getByTestId('fix-issues').textContent).toBe('the picture jumps at 2.1 s');
    fireEvent.click(within(rec).getByTestId('use-fix-take'));
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.method === 'POST' && c.url.endsWith(`/shots/${shot.id}/takes/${newTake.id}/select`),
        ),
      ).toBe(true),
    );
  });

  it('says when the film was heard and how many lines were', () => {
    const heard = FeedbackSchema.parse({
      ...feedback,
      model: 'qwen3.8-max',
      listener: 'qwen3.8-omni-flash',
      listened: true,
      scores: { ...feedback.scores, dialogue: 5 },
      signals: { ...feedback.signals, dialogue: { lines: 12, heard: 10, missing: [] } },
    });
    useProject.setState({ docs: { ...useProject.getState().docs!, feedback: { [heard.id]: heard } } });
    render(<FeedbackSummary e={exportDoc} projectId={useProject.getState().projectId!} />);
    expect(screen.getByTestId('feedback-heard').textContent).toBe(
      'Watched by qwen3.8-max and heard by qwen3.8-omni-flash · 10 of 12 lines heard',
    );
    expect(screen.getByTestId('feedback-score-dialogue').textContent).toContain('5.0');
  });

  it('names the yardstick and shows each score’s spread (docs/design/feedback.md#the-yardstick)', () => {
    const sampled = FeedbackSchema.parse({
      ...feedback,
      rubric: 'anchored',
      samples: 3,
      watched: true,
      spread: { storytelling: 0.8, continuity: 0 },
      scenes: [{ ...feedback.scenes[0]!, scores: { temporal: 4, dialogue: null }, spread: { temporal: 1 } }],
    });
    useProject.setState({ docs: { ...useProject.getState().docs!, feedback: { [sampled.id]: sampled } } });
    render(<FeedbackSummary e={exportDoc} projectId={useProject.getState().projectId!} />);
    expect(screen.getByTestId('feedback-heard').textContent).toBe(
      'Watched by gemini-3.7-flash as video · anchored rubric · each scene watched 3 times',
    );
    expect(screen.getByTestId('feedback-spread-storytelling').textContent).toBe('±0.4');
    // the samples agreed: nothing to show
    expect(screen.queryByTestId('feedback-spread-continuity')).toBeNull();
    // a scene's scores: a dimension it was not scored on is left out, a sampled one shows its spread
    fireEvent.click(screen.getByTestId('show-feedback'));
    const dialog = screen.getByTestId('feedback-dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: /Scenes/ }));
    expect(within(dialog).getByText('Temporal consistency 4.0±0.5')).toBeTruthy();
    expect(within(dialog).queryByText(/Dialogue and voices/)).toBeNull();
  });

  it('shows a feedback written before what-changed was compared (docs/design/version-control.md#objects)', () => {
    // as stored then: no `retakes`, no `previousFeedbackId`
    const { retakes: _r, previousFeedbackId: _p, ...older } = feedback;
    useProject.setState({
      docs: { ...useProject.getState().docs!, feedback: { [feedback.id]: older as typeof feedback } },
    });
    render(<FeedbackSummary e={exportDoc} projectId={useProject.getState().projectId!} />);
    expect(screen.getByTestId('feedback-overall').textContent).toBe('6.4/10');
    expect(screen.queryByTestId('feedback-retakes')).toBeNull();
    fireEvent.click(screen.getByTestId('show-feedback'));
    expect(
      within(screen.getByTestId('feedback-dialog')).getAllByTestId('feedback-recommendation'),
    ).toHaveLength(2);
  });

  it('offers feedback on an export without any', async () => {
    useProject.setState({ docs: { ...useProject.getState().docs!, feedback: {} } });
    render(<FeedbackSummary e={exportDoc} projectId={useProject.getState().projectId!} />);
    fireEvent.click(screen.getByTestId('get-feedback'));
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith(`/exports/${exportDoc.id}/feedback`))).toBe(true),
    );
  });
});

describe('insights (docs/design/observability.md#insights)', () => {
  /** A project's insights; `unpriced` usage items had no price (docs/design/observability.md#usage-ledger). */
  const insightsOf = (unpriced = 0): Insights => ({
    usage: {
      version: 1,
      projectId: 'prj_0000000000aaaaaa',
      updatedAt: '2026-10-25T00:00:00.000Z',
      totals: {
        ...emptyUsage(),
        costUsd: 12.5,
        videoSeconds: 125,
        images: 30,
        llmCalls: 40,
        unpriced,
        byModel: {
          'wan3.0-video-prime': {
            modality: 'video',
            calls: 25,
            seconds: 2000,
            units: 125,
            costUsd: 12.5,
            unpriced: 0,
          },
        },
      },
      byKind: {
        'shot.generate': {
          jobs: 25,
          succeeded: 25,
          failed: 0,
          cancelled: 0,
          runSeconds: 3000,
          waitSeconds: 600,
          costUsd: 12.5,
        },
      },
    },
    jobs: [
      {
        kind: 'shot.generate',
        count: 25,
        succeeded: 25,
        failed: 0,
        cancelled: 0,
        p50Sec: 95,
        p90Sec: 240,
        waitP50Sec: 20,
        errors: {},
      },
    ],
    takes: {
      total: 25,
      passed: 24,
      failed: 0,
      unverified: 1,
      overridden: 0,
      firstTry: 20,
      qualityFailed: 2,
      meanAttempts: 1.3,
    },
    characters: [{ characterId: 'chr_0000000000aaaaaa', name: 'Sammy', checks: 30, failures: 12 }],
    stages: [],
    feedback: [
      {
        exportId: exportDoc.id,
        createdAt: '2026-10-25T00:00:00.000Z',
        overall: 6.4,
        scores: feedback.scores,
      },
    ],
    retrospective: feedback.retrospective,
  });
  const show = (insights: Insights) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(insights))),
    );
    render(<InsightsView />);
  };

  it('shows cost, time, quality and improvements', async () => {
    show(insightsOf());
    await waitFor(() => expect(screen.getByTestId('insights')).toBeTruthy());
    expect(screen.getByTestId('insights-cost-total').textContent).toContain('$12.50');
    // 12.50 for the 25 s export: $30.00 per minute.
    expect(screen.getByTestId('insights-cost').textContent).toContain('$30.00');
    expect(screen.getByTestId('insights-time').textContent).toContain('shot.generate');
    expect(screen.getByTestId('insights-first-try').textContent).toContain('80%');
    expect(screen.getByTestId('insights-quality').textContent).toContain('Sammy: 12/30 failed');
    expect(screen.getByTestId('insights-improvements').textContent).toContain('thrown away');
    // every usage item priced: no warning
    expect(screen.queryByTestId('insights-unpriced')).toBeNull();
  });

  it('says how many usage items have no price, its noun and verb agreeing with the count (docs/brand.md#voice)', async () => {
    const warning = async (unpriced: number) => {
      cleanup();
      show(insightsOf(unpriced));
      return (await screen.findByTestId('insights-unpriced')).textContent;
    };
    expect(await warning(1)).toBe('1 usage item has no price: set RIDEO_PRICES in Settings → Limits.');
    expect(await warning(2)).toBe('2 usage items have no price: set RIDEO_PRICES in Settings → Limits.');
  });
});

describe('telemetry from the studio (docs/design/observability.md#telemetry-from-the-studio)', () => {
  it('queues timings and errors, sends them in batches of 50 and stops when the server has it off', async () => {
    for (let i = 0; i < 60; i++) recordTiming('export_chunk', 2.5);
    recordError('api');
    expect(pendingTelemetry()).toHaveLength(61);
    const sent: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)));
        expect(init?.keepalive).toBe(true);
        return new Response(null, { status: 204 });
      }),
    );
    await flushTelemetry();
    expect((sent[0] as { events: unknown[] }).events).toHaveLength(50);
    expect(pendingTelemetry()).toHaveLength(11);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 404 })),
    );
    await flushTelemetry();
    recordTiming('project_load', 1);
    expect(pendingTelemetry()).toHaveLength(0);
  });
});
