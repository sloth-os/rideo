import {
  type ResolvedEndpoints,
  type SettingEndpoint,
  type SettingSharedModel,
  type SettingsView,
  settingEndpoint,
} from '@rideo/shared';
import { ArrowRight, UserCheck } from 'lucide-react';
import { Button } from '../../components/ui';
import { ENDPOINT_BADGE, ModelCard, UNSAVED } from './ModelCard';
import { type Draft, endpointDirty } from './model';

/**
 * A use that runs on another card's model (docs/design/settings.md#the-settings-page): which model that is, how it
 * stands, and the way to its card. There is nothing to set here.
 */
export function SharedModelCard({
  shared,
  view,
  draft,
  resolved,
  onOpen,
}: {
  shared: SettingSharedModel;
  view: SettingsView;
  draft: Draft;
  resolved: ResolvedEndpoints;
  onOpen: (endpoint: SettingEndpoint) => void;
}) {
  const testid = `settings-shared-${shared.id}`;
  const endpoint = settingEndpoint(shared.uses);
  const name = endpoint.label.toLowerCase();
  const status = view.endpoints[endpoint.id];
  const dirty = endpointDirty(endpoint.id, draft);
  const model = dirty ? resolved[endpoint.id]?.model : status?.on ? status.model : null;
  return (
    <ModelCard
      testid={testid}
      state={status?.proxy ?? 'off'}
      dirty={dirty}
      icon={<UserCheck className="size-4" />}
      label={shared.label}
      help={shared.help}
      badge={dirty ? UNSAVED : ENDPOINT_BADGE[status?.proxy ?? 'off']}
      view={view}
    >
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-[13px]" data-testid={`${testid}-model`}>
          {model ? (
            <>
              Uses the {name}: <code className="font-mono break-all">{model}</code>
            </>
          ) : (
            <span className="text-muted">Off until the {name} is set.</span>
          )}
        </p>
        <Button
          size="sm"
          variant="ghost"
          icon={<ArrowRight className="size-3.5" />}
          onClick={() => onOpen(endpoint)}
          data-testid={`${testid}-open`}
        >
          {endpoint.label}
        </Button>
      </div>
    </ModelCard>
  );
}
