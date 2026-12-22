import {
  type ResolvedEndpoints,
  type SettingEndpoint,
  type SettingEndpointId,
  type SettingsView,
  settingEndpoint,
  settingField,
  settingVisible,
  withPrefix,
} from '@rideo/shared';
import {
  AudioWaveform,
  Box,
  Captions,
  Clapperboard,
  Library,
  LifeBuoy,
  MessageSquareText,
  ScanEye,
  Search,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../../components/ui';
import { FieldRow } from './fields';
import { ENDPOINT_BADGE, ModelCard, UNSAVED } from './ModelCard';
import { type Draft, endpointDirty } from './model';

const ICONS: Record<SettingEndpointId, ReactNode> = {
  llm: <MessageSquareText className="size-4" />,
  vision: <ScanEye className="size-4" />,
  omni: <Clapperboard className="size-4" />,
  // The model that directs the 3D-Editor (docs/design/previz.md#the-blocking)
  desk: <Box className="size-4" />,
  stt: <Captions className="size-4" />,
  embeddings: <Search className="size-4" />,
  sfx: <AudioWaveform className="size-4" />,
  // Recorded sounds (docs/design/freesound.md)
  soundLibrary: <Library className="size-4" />,
  // Fallbacks on another provider (docs/design/ai-gateway.md#outages)
  llmFallback: <LifeBuoy className="size-4" />,
  visionFallback: <LifeBuoy className="size-4" />,
  omniFallback: <LifeBuoy className="size-4" />,
};

/** What a call looks like with the draft: the URL, and the proxy it goes through. */
function callsLine(endpoint: SettingEndpoint, resolved: ResolvedEndpoints): string | null {
  const ep = resolved[endpoint.id];
  if (!ep) return null;
  const path = (endpoint.paths[ep.provider] ?? '').replace('{model}', ep.model || 'model');
  return `${ep.base.origin}/${withPrefix(path, ep.base.prefix)}`;
}

/**
 * One AI endpoint (docs/design/settings.md#the-settings-page): provider, model, API base URL and API key together,
 * what the studio will call, how it is reached and a test of the saved settings.
 */
export function EndpointCard({
  endpoint,
  view,
  draft,
  values,
  resolved,
  errors,
  onChange,
}: {
  endpoint: SettingEndpoint;
  view: SettingsView;
  draft: Draft;
  values: Record<string, string | null>;
  resolved: ResolvedEndpoints;
  errors: Record<string, string>;
  onChange: (env: string, value: string | null) => void;
}) {
  const testid = `settings-endpoint-${endpoint.id}`;
  const status = view.endpoints[endpoint.id];
  const dirty = endpointDirty(endpoint.id, draft);
  const field = (env: string | undefined) => {
    const f = env ? settingField(env) : undefined;
    return f && settingVisible(f, values) ? f : undefined;
  };
  const [provider, model, url, key] = [endpoint.provider, endpoint.model, endpoint.url, endpoint.key].map(
    field,
  );
  // With a provider: provider and model, then the base URL and the key. Without: the base URL turns it on.
  const layout = endpoint.provider ? [[provider, model], [url], [key]] : [[url], [model, key]];
  const calls = callsLine(endpoint, resolved);
  const ep = resolved[endpoint.id];
  const donor = ep?.keyFrom ? settingEndpoint(ep.keyFrom) : null;
  const shared = donor ? (donor.short ?? donor.label.toLowerCase()) : null;
  const row = (f: NonNullable<ReturnType<typeof field>>) => (
    <FieldRow
      key={f.env}
      field={f}
      view={view}
      draft={draft}
      error={errors[f.env]}
      onChange={onChange}
      layout="stacked"
      extra={
        f.env === endpoint.key && shared && !(f.env in draft) && !view.fields[f.env]?.set ? (
          <span className="text-info" data-testid={`${testid}-shared`}>
            Uses the {shared}’s key
          </span>
        ) : undefined
      }
    />
  );
  return (
    <ModelCard
      testid={testid}
      state={status?.proxy ?? 'off'}
      dirty={dirty}
      icon={ICONS[endpoint.id]}
      label={endpoint.label}
      help={endpoint.help}
      badge={dirty ? UNSAVED : ENDPOINT_BADGE[status?.proxy ?? 'off']}
      detail={
        !dirty && status?.detail && status.proxy !== 'off'
          ? { text: status.detail, tone: status.proxy === 'missing' ? 'warning' : 'danger' }
          : null
      }
      test={{
        target: endpoint.id,
        blocked: dirty
          ? 'Save first: tests use the saved settings'
          : status?.on
            ? null
            : (status?.detail ?? 'Turned off'),
      }}
      view={view}
    >
      {layout.map((line) => {
        const shownFields = line.filter((f) => !!f).map((f) => f!);
        if (!shownFields.length) return null;
        return (
          <div
            key={shownFields.map((f) => f.env).join()}
            className={cx('grid grid-cols-1 gap-x-4', shownFields.length > 1 && 'md:grid-cols-2')}
          >
            {shownFields.map(row)}
          </div>
        );
      })}
      {calls ? (
        <p className="mt-1 wrap-anywhere text-[12px] text-muted" data-testid={`${testid}-calls`}>
          Calls <code className="font-mono text-text">{calls}</code> through mm-gateway’s proxy{' '}
          <code className="font-mono text-text">{ep?.base.domain}</code>
        </p>
      ) : null}
    </ModelCard>
  );
}
