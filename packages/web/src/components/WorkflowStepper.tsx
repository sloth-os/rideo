import type { WorkflowEvaluation } from '@rideo/shared';
import { Check } from 'lucide-react';
import { cx } from './ui';

export function WorkflowStepper({ workflow, compact }: { workflow: WorkflowEvaluation; compact?: boolean }) {
  return (
    <ol
      className={cx('flex gap-1 overflow-x-auto', compact ? 'text-[11px]' : 'text-[12px]')}
      aria-label="Workflow"
    >
      {workflow.stages.map((s, i) => (
        <li
          key={s.id}
          data-stage={s.id}
          data-skipped={s.skipped ? 'true' : undefined}
          aria-current={s.status === 'current' ? 'step' : undefined}
          title={s.skipped ? `${s.title}: off for this project (Overview → Settings)` : undefined}
          className={cx(
            // relative: the visually hidden "(off)" stays inside the scrolling list, never widening the page
            'relative flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1',
            // a stage that is off for the project (docs/design/workflows.md#skipped-stages)
            s.skipped && s.status !== 'current' && 'border-dashed border-border text-muted line-through',
            !s.skipped && s.status === 'done' && 'border-success/40 text-success',
            s.status === 'current' && 'border-accent bg-accent/10 text-accent',
            !s.skipped && s.status === 'upcoming' && 'border-border text-muted',
          )}
        >
          {s.status === 'done' && !s.skipped ? (
            <Check className="size-3" />
          ) : (
            <span className="tabular">{i + 1}</span>
          )}
          {s.title}
          {s.skipped && s.status !== 'current' ? <span className="sr-only"> (off)</span> : null}
        </li>
      ))}
    </ol>
  );
}
