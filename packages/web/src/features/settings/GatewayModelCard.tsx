import {
  type GatewayModelStatus,
  gatewayModelOf,
  gatewayModelStatus,
  type SettingGatewayModel,
  type SettingGatewayModelId,
  type SettingsView,
  settingField,
} from '@rideo/shared';
import { Mic } from 'lucide-react';
import type { ReactNode } from 'react';
import { FieldRow } from './fields';
import { ModelCard, type StatusBadge, UNSAVED } from './ModelCard';
import { type Draft, gatewayModelDirty, shown } from './model';

const ICONS: Record<SettingGatewayModelId, ReactNode> = { tts: <Mic className="size-4" /> };

const BADGE: Record<GatewayModelStatus['state'], StatusBadge> = {
  off: { label: 'Off', tone: 'neutral' },
  served: { label: 'Served by mm-gateway', tone: 'success' },
  missing: { label: 'Not in mm-gateway', tone: 'warning' },
  unknown: { label: 'Through mm-gateway', tone: 'neutral' },
};

/**
 * A model of mm-gateway's own API (docs/design/settings.md#gateway-models): which one, picked from those the gateway
 * serves, whether it has it, and a test. The provider, its endpoint and its key are the gateway's.
 */
export function GatewayModelCard({
  model,
  view,
  draft,
  errors,
  onChange,
}: {
  model: SettingGatewayModel;
  view: SettingsView;
  draft: Draft;
  errors: Record<string, string>;
  onChange: (env: string, value: string | null) => void;
}) {
  const testid = `settings-model-${model.id}`;
  const status = view.gatewayModels[model.id];
  const dirty = gatewayModelDirty(model.id, draft);
  // A name being typed is compared with the gateway's models at once
  const typed = gatewayModelStatus(gatewayModelOf(shown(view, draft, model.model)), status.models);
  const { detail, on } = dirty ? typed : status;
  return (
    <ModelCard
      testid={testid}
      state={status.state}
      dirty={dirty}
      icon={ICONS[model.id]}
      label={model.label}
      help={model.help}
      badge={dirty ? UNSAVED : BADGE[status.state]}
      detail={detail ? { text: detail, tone: on ? 'warning' : 'muted' } : null}
      test={{
        target: model.id,
        blocked: dirty ? 'Save first: tests use the saved settings' : status.on ? null : 'Turned off',
      }}
      view={view}
    >
      <div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
        {[model.model, ...model.fields].map((env) => (
          <FieldRow
            key={env}
            field={settingField(env)!}
            view={view}
            draft={draft}
            error={errors[env]}
            onChange={onChange}
            layout="stacked"
            suggestions={
              env === model.model && status.models?.length ? ['auto', ...status.models] : undefined
            }
          />
        ))}
      </div>
      <p className="mt-1 text-[12px] text-muted" data-testid={`${testid}-calls`}>
        Calls mm-gateway’s own <code className="font-mono text-text">{model.path}</code>: the provider and its
        key are set there.
      </p>
    </ModelCard>
  );
}
