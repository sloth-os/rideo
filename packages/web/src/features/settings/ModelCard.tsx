import type { EndpointStatus, SettingsTestResult, SettingsTestTarget, SettingsView } from '@rideo/shared';
import { PlugZap } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Badge, Button, Card, cx, type Tone } from '../../components/ui';
import { api } from '../../lib/api';
import { reportError } from '../../store/ui';
import { HelpText } from './fields';

export interface StatusBadge {
  label: string;
  tone: Tone;
}

export const UNSAVED: StatusBadge = { label: 'Unsaved: save to apply', tone: 'warning' };

/** How an endpoint is reached (docs/design/settings.md#endpoint-status-and-tests). */
export const ENDPOINT_BADGE: Record<EndpointStatus['proxy'], StatusBadge> = {
  off: { label: 'Off', tone: 'neutral' },
  registered: { label: 'Key registered in mm-gateway', tone: 'success' },
  gateway: { label: 'Uses mm-gateway’s account', tone: 'success' },
  missing: { label: 'No proxy in mm-gateway', tone: 'warning' },
  unknown: { label: 'Through mm-gateway', tone: 'neutral' },
  pending: { label: 'Registering…', tone: 'info' },
  conflict: { label: 'Conflict in mm-gateway', tone: 'danger' },
  failed: { label: 'Key not registered', tone: 'danger' },
};

/** The test of a card's saved settings, and what the last one said (a new view makes it stale). */
function useModelTest(target: SettingsTestTarget, view: SettingsView) {
  const [result, setResult] = useState<SettingsTestResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setResult(null), [view]);
  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await api.testSettings(target));
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };
  return { result, busy, run };
}

function TestButton({
  testid,
  blocked,
  test,
}: {
  testid: string;
  /** Why it cannot be tested now. */
  blocked: string | null;
  test: ReturnType<typeof useModelTest>;
}) {
  return (
    <Button
      size="sm"
      icon={<PlugZap className="size-3.5" />}
      loading={test.busy}
      disabled={blocked !== null}
      title={blocked ?? undefined}
      onClick={test.run}
      data-testid={`${testid}-test`}
    >
      Test
    </Button>
  );
}

/**
 * A model's card on the Settings page (docs/design/settings.md#the-settings-page): what the studio uses it for, how it
 * stands, its settings, and a test of what is saved.
 */
export function ModelCard({
  testid,
  state,
  dirty,
  icon,
  label,
  help,
  badge,
  detail,
  test,
  view,
  children,
}: {
  testid: string;
  /** The server's status of the saved settings. */
  state: string;
  dirty: boolean;
  icon: ReactNode;
  label: string;
  help: string;
  badge: StatusBadge;
  detail?: { text: string; tone: 'warning' | 'danger' | 'muted' } | null;
  /** What Test tries, and why it cannot be tried now; without it the card has no test. */
  test?: { target: SettingsTestTarget; blocked: string | null };
  view: SettingsView;
  children: ReactNode;
}) {
  const run = useModelTest(test?.target ?? 'gateway', view);
  return (
    <Card
      className="scroll-mt-32 px-4 py-3 outline-none focus-visible:border-accent md:scroll-mt-20"
      id={testid}
      tabIndex={-1}
      data-testid={testid}
      data-status={state}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-2 text-muted">
          {icon}
        </span>
        <h3 className="mr-auto min-w-0 font-semibold">{label}</h3>
        <span data-testid={`${testid}-status`} data-status={dirty ? 'unsaved' : state}>
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </span>
        {test ? <TestButton testid={testid} blocked={test.blocked} test={run} /> : null}
      </div>
      <p className="mt-1 text-[12px] text-muted">
        <HelpText text={help} />
      </p>
      {children}
      {detail ? (
        <p
          className={cx(
            'mt-1 text-[12px]',
            detail.tone === 'warning'
              ? 'text-warning'
              : detail.tone === 'danger'
                ? 'text-danger'
                : 'text-muted',
          )}
          data-testid={`${testid}-detail`}
        >
          {detail.text}
        </p>
      ) : null}
      {run.result ? (
        <p
          className={cx('mt-1 text-[12px]', run.result.ok ? 'text-success' : 'text-danger')}
          role="status"
          data-testid={`${testid}-result`}
          data-ok={run.result.ok ? 'true' : 'false'}
        >
          {run.result.detail}
        </p>
      ) : null}
    </Card>
  );
}
