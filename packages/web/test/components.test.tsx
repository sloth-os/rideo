import { evaluateWorkflow, type Job, newId, TakeCoverSchema } from '@rideo/shared';
import * as f from '@rideo/shared/testing';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsistencyBadge, QualityBadge } from '../src/components/ConsistencyBadge';
import { JobRow } from '../src/components/JobProgress';
import { Badge, Dialog } from '../src/components/ui';
import { WorkflowStepper } from '../src/components/WorkflowStepper';
import { LoginPage } from '../src/features/account/LoginPage';
import { CoverBadge, LineageBadge, MultiShotBadge } from '../src/features/clips/TakeActions';

afterEach(cleanup);

describe('QualityBadge (docs/design/continuity.md#quality-checks-in-the-gate)', () => {
  const quality = (over: object) => ({
    passed: true,
    temporal: { jumps: [], maxScore: 0.1 },
    physics: 0.9,
    continuity: null,
    extras: [],
    others: [],
    duplicates: [],
    sound: null,
    watch: null,
    issues: [],
    ...over,
  });
  it('names what failed and lists the lines heard', () => {
    const take = f.readyShot([f.character()]).takes[0]!;
    const withQuality = (q: object) => ({
      ...take,
      consistency: { ...take.consistency, quality: quality(q) },
    });
    const sound = {
      lines: [
        { character: 'Rosie', line: 'Wait. Check the size.', heard: 1, speaker: 'Rosie' },
        { character: 'Sammy', line: 'I am ready!', heard: 0.2, speaker: null },
      ],
      transcript: 'Rosie: Wait. Check the size.',
      music: false,
      unexpectedSpeech: false,
      score: 0.8,
    };
    const { rerender } = render(<QualityBadge take={withQuality({ sound })} />);
    const ok = screen.getByTestId('quality-badge');
    expect(ok.textContent).toBe('quality ok');
    expect(ok.getAttribute('title')).toContain('1/2 lines heard');
    expect(ok.getAttribute('title')).toContain('heard: “Rosie: Wait. Check the size.”');
    rerender(<QualityBadge take={withQuality({ passed: false, sound })} />);
    expect(screen.getByTestId('quality-badge').textContent).toBe('line not heard');
    rerender(
      <QualityBadge
        take={withQuality({
          passed: false,
          extras: ['Sammy'],
          issues: ['Sammy is in the frame, though the shot is not theirs'],
        })}
      />,
    );
    expect(screen.getByTestId('quality-badge').textContent).toBe('wrong cast in frame');
    expect(screen.getByTestId('quality-badge').getAttribute('title')).toContain('Sammy is in the frame');
  });

  it('shows a dash for a watch score the watcher did not give (docs/design/ai-review.md#takes-watched-whole)', () => {
    const take = f.readyShot([f.character()]).takes[0]!;
    const watch = {
      model: 'v',
      via: 'vision' as const,
      overall: 7,
      motion: 0.9,
      physics: 0.85,
      action: null,
      camera: 0.35,
      identity: 0.9,
      others: [],
      issues: [],
      passed: false,
    };
    render(
      <QualityBadge take={{ ...take, consistency: { ...take.consistency, quality: quality({ watch }) } }} />,
    );
    const title = screen.getByTestId('quality-badge').getAttribute('title') ?? '';
    expect(title).toContain('action – · camera 0.35');
  });
});

describe('ConsistencyBadge', () => {
  it('shows passed, stale and override states', () => {
    const mira = f.character();
    const shot = f.readyShot([mira]);
    const take = shot.takes[0]!;
    const { rerender } = render(
      <ConsistencyBadge
        take={{
          ...take,
          consistency: f.report({
            characters: [{ characterId: mira.id, present: true, score: 0.91, issues: [] }],
            score: 0.91,
          }),
        }}
        shot={shot}
        characters={{ [mira.id]: mira }}
      />,
    );
    expect(screen.getByText(/passed 0\.91/)).toBeTruthy();
    rerender(
      <ConsistencyBadge
        take={take}
        shot={shot}
        characters={{ [mira.id]: { ...mira, lock: { ...mira.lock, version: 2 } } }}
      />,
    );
    expect(screen.getByText('stale')).toBeTruthy();
    rerender(
      <ConsistencyBadge
        take={{
          ...take,
          override: { actor: { kind: 'user', id: 'u', name: 'Ana' }, reason: 'checked', at: 'x' },
        }}
        shot={shot}
        characters={{ [mira.id]: mira }}
      />,
    );
    expect(screen.getByText('override').closest('[title]')?.getAttribute('title')).toContain('Ana: checked');
  });
});

describe('WorkflowStepper', () => {
  it('marks done, current and upcoming stages', () => {
    const docs = f.docs();
    docs.project.workflow.stage = 'cast';
    render(<WorkflowStepper workflow={evaluateWorkflow(docs)} />);
    expect(screen.getByText('Cast & elements').closest('li')?.getAttribute('aria-current')).toBe('step');
    expect(document.querySelectorAll('li[data-stage]').length).toBe(10);
    expect(screen.getByText('Storyboard').closest('li')?.getAttribute('data-stage')).toBe('storyboard');
    // the Director's desk is off in the schema: shown, marked as skipped (docs/design/workflows.md#skipped-stages)
    const desk = screen.getByText('Director’s desk').closest('li');
    expect(desk?.getAttribute('data-skipped')).toBe('true');
    expect(desk?.textContent).toContain('(off)');
  });

  it('shows the Director’s desk as a stage when the previz is on', () => {
    const docs = f.docs();
    docs.project.workflow.stage = 'desk';
    docs.project.settings.previz = { ...docs.project.settings.previz, enabled: true };
    render(<WorkflowStepper workflow={evaluateWorkflow(docs)} />);
    const desk = screen.getByText('Director’s desk').closest('li');
    expect(desk?.getAttribute('aria-current')).toBe('step');
    expect(desk?.getAttribute('data-skipped')).toBeNull();
  });
});

describe('JobRow', () => {
  it('renders progress and failures', () => {
    const job = {
      id: 'job_1',
      kind: 'shot.generate',
      status: 'running',
      progress: { done: 1, total: 4, message: 'keyframe attempt 1/3' },
      attempts: 1,
    } as unknown as Job;
    const { rerender } = render(<JobRow job={job} projectId="prj_x" />);
    expect(screen.getByText('Generating shot')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
    expect(screen.getByText('keyframe attempt 1/3')).toBeTruthy();
    rerender(
      <JobRow
        job={{
          ...job,
          status: 'failed',
          error: { code: 'character_not_locked', message: 'Mira is not locked', retryable: false },
        }}
        projectId="prj_x"
      />,
    );
    expect(screen.getByText('Mira is not locked')).toBeTruthy();
  });

  it('says why a queued job waits to run again (docs/design/ai-gateway.md#outages)', () => {
    const message =
      'clip.plan: newapi.example.org/qwen3.8-max is paused after 6 failed calls in a row; next try in 25 s';
    const job = {
      id: 'job_2',
      kind: 'clip.plan',
      status: 'queued',
      progress: { done: 0, total: 1 },
      attempts: 1,
      error: { code: 'llm_error', message, retryable: true },
    } as unknown as Job;
    const { rerender } = render(<JobRow job={job} projectId="prj_x" compact />);
    expect(screen.getByText('retry 2')).toBeTruthy();
    expect(screen.getByTestId('job-waiting').textContent).toBe(message);
    // Running again, or never failed: nothing to explain
    rerender(<JobRow job={{ ...job, status: 'running' }} projectId="prj_x" compact />);
    expect(screen.queryByTestId('job-waiting')).toBeNull();
    rerender(<JobRow job={{ ...job, error: undefined }} projectId="prj_x" compact />);
    expect(screen.queryByTestId('job-waiting')).toBeNull();
  });
});

describe('take badges', () => {
  it('marks multi-shot segments and derived takes; plain takes stay unmarked', () => {
    const take = f.readyShot([f.character()]).takes[0]!;
    const { container, rerender } = render(<MultiShotBadge take={take} />);
    expect(container.textContent).toBe('');
    rerender(
      <MultiShotBadge
        take={{ ...take, request: { ...take.request, multiShot: { index: 1, of: 3, cut: 'planned' } } }}
      />,
    );
    expect(screen.getByTestId('take-multishot').textContent).toBe('shot 2 of 3');
    expect(screen.getByTestId('take-multishot').getAttribute('title')).toContain('planned length');
    rerender(
      <MultiShotBadge
        take={{ ...take, request: { ...take.request, multiShot: { index: 1, of: 3, cut: 'aligned' } } }}
      />,
    );
    expect(screen.getByTestId('take-multishot').getAttribute('title')).toContain(
      'the cuts found in it, and the planned lengths where none was found',
    );
    render(
      <LineageBadge
        take={{
          ...take,
          derivedFrom: { takeId: 'tk_parent', op: 'extend', seconds: 2 },
        }}
      />,
    );
    expect(screen.getByTestId('take-lineage').textContent).toBe('extended +2s');
  });

  it('says how a take cut from a master is framed, and warns when it cuts a figure or is soft (docs/design/coverage.md#the-checks)', () => {
    const mira = f.character({ name: 'Mira' });
    const take = f.readyShot([mira]).takes[0]!;
    const { container, rerender } = render(<CoverBadge take={take} />);
    expect(container.textContent).toBe('');
    const cover = TakeCoverSchema.parse({ masterId: newId('take'), in: 2, out: 6.5 });
    rerender(<CoverBadge take={{ ...take, cover }} />);
    expect(screen.getByTestId('take-cover').textContent).toBe('whole frame');
    expect(screen.getByTestId('take-cover').getAttribute('title')).toContain('2.0–6.5 s');
    const window = TakeCoverSchema.parse({
      ...cover,
      window: { from: { x: 0.3, y: 0.1, w: 0.7, h: 0.7 } },
      rows: 756,
      notes: ['Ben stands too close to be left out: framed with Mira'],
    });
    rerender(<CoverBadge take={{ ...take, cover: window }} characters={{ [mira.id]: mira }} />);
    expect(screen.getByTestId('take-cover').textContent).toBe('window · 756 rows');
    expect(screen.getByTestId('take-cover').className).not.toContain('warning');
    expect(screen.getByTestId('take-cover').getAttribute('title')).toContain('stands too close');
    rerender(
      <CoverBadge
        take={{
          ...take,
          cover: {
            ...window,
            framing: [{ characterId: mira.id, what: 'headcut', detail: '', share: 0.4, at: 3 }],
          },
        }}
        characters={{ [mira.id]: mira }}
      />,
    );
    expect(screen.getByTestId('take-cover').className).toContain('warning');
    expect(screen.getByTestId('take-cover').getAttribute('title')).toContain('cuts the head of Mira');
    rerender(
      <CoverBadge
        take={{
          ...take,
          cover: { ...window, rows: 480, window: { ...window.window!, to: { x: 0, y: 0, w: 1, h: 1 } } },
        }}
      />,
    );
    expect(screen.getByTestId('take-cover').textContent).toBe('push · 480 rows');
    expect(screen.getByTestId('take-cover').className).toContain('warning');
    rerender(<LineageBadge take={{ ...take, derivedFrom: { takeId: 'tk_parent', op: 'recut' } }} />);
    expect(screen.getByTestId('take-lineage').textContent).toBe('cut again');
  });
});

describe('LoginPage', () => {
  it('links to the provider with the page to return to, and shows why a sign-in failed', () => {
    render(
      <MemoryRouter initialEntries={['/login?returnTo=%2Fp%2Fprj_0000000000aaaa&error=may%20not%20join']}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('sign-in').getAttribute('href')).toBe(
      '/api/auth/login?returnTo=%2Fp%2Fprj_0000000000aaaa',
    );
    expect(screen.getByTestId('login-error').textContent).toBe('may not join');
  });
});

describe('Dialog', () => {
  const open = () => screen.queryAllByRole('dialog').map((d) => d.getAttribute('aria-label'));

  it('closes only the dialog on top on Escape, then the one under it', () => {
    function TwoDialogs() {
      const [under, setUnder] = useState(true);
      const [over, setOver] = useState(true);
      return (
        <>
          <Dialog open={under} onClose={() => setUnder(false)} title="Under">
            <p>the picker</p>
          </Dialog>
          <Dialog open={over} onClose={() => setOver(false)} title="Over">
            <p>its plan</p>
          </Dialog>
        </>
      );
    }
    render(<TwoDialogs />);
    expect(open()).toEqual(['Under', 'Over']);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(open()).toEqual(['Under']);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(open()).toEqual([]);
  });

  it('leaves the focus in the field being typed in when the page renders again', () => {
    function Typing() {
      const [name, setName] = useState('');
      return (
        <Dialog open onClose={() => setName('')} title="Add character">
          <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
        </Dialog>
      );
    }
    render(<Typing />);
    const field = screen.getByLabelText('Name');
    field.focus();
    fireEvent.change(field, { target: { value: 'M' } });
    fireEvent.change(field, { target: { value: 'Mi' } });
    expect(document.activeElement).toBe(field);
  });
});

describe('Badge', () => {
  const classes = (e: Element | null) => (e?.getAttribute('class') ?? '').split(/\s+/);

  it('gives way to a display the caller sets: hidden on phones stays hidden (docs/brand.md#components)', () => {
    // Tailwind orders `inline-flex` after `hidden` in the stylesheet: with both on one element, the badge would show
    const { container, rerender } = render(<Badge className="hidden sm:inline-flex">screenplay</Badge>);
    expect(classes(container.firstElementChild)).toEqual(
      expect.arrayContaining(['hidden', 'sm:inline-flex']),
    );
    expect(classes(container.firstElementChild)).not.toContain('inline-flex');
    rerender(<Badge className="flex">screenplay</Badge>);
    expect(classes(container.firstElementChild)).not.toContain('inline-flex');
    // a breakpoint's display, or none at all, keeps the badge's own
    rerender(<Badge className="min-w-0 sm:hidden">screenplay</Badge>);
    expect(classes(container.firstElementChild)).toContain('inline-flex');
    rerender(<Badge>screenplay</Badge>);
    expect(classes(container.firstElementChild)).toContain('inline-flex');
  });
});
