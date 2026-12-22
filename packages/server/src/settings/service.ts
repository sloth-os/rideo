import {
  type EndpointStatus,
  gatewayModelStatus,
  plural,
  SETTING_ENDPOINT_IDS,
  SETTING_FIELDS,
  type SettingEndpointId,
  type SettingsTestInput,
  type SettingsTestResult,
  type SettingsUpdateInput,
  type SettingsView,
  type SettingValue,
} from '@rideo/shared';
import type { Principal } from '../auth/context';
import { type Config, loadConfig, nonEmptyEnv, resolveStorageMode } from '../config';
import type { Logger } from '../domain/deps';
import { AppError } from '../errors';
import { GatewayClient, LISTED_MODALITIES } from '../gateway/gateway-client';
import { describeConfigError, embeddedHasProjects, type StudioHost } from '../http/host';
import type { Metrics } from '../metrics';
import { WebDavBackend } from '../storage/webdav';
import { randomHex } from '../util/crypto';
import { endpointStatus, probeEndpoint, probeSpeech, speechModelIds } from './probes';
import type { SettingsStore } from './store';

/** How long a save waits for the API keys to be registered in mm-gateway before answering. */
const SYNC_WAIT_MS = 20_000;
/** How long the view waits for the gateway's models when it has never listed them. */
const MODELS_WAIT_MS = 3_000;

/** What `p` gives, or null when that takes longer than `ms`. */
async function within<T>(ms: number, p: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, ms, null);
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Settings are for administrators: the studio principal or an admin signed in; never an agent token. */
function requireAdmin(p: Principal | null): Principal {
  if (!p) throw new AppError('unauthorized', 'Sign in first');
  if (!p.admin || p.token) throw new AppError('forbidden', 'Only administrators change the studio settings');
  return p;
}

/** Zod issues of EnvSchema, keyed by setting, as problem-details errors. */
function issuesOf(err: unknown): { path: string; message: string }[] {
  const issues = (err as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
  if (Array.isArray(issues))
    return issues.map((i) => ({ path: i.path.map(String).join('.') || 'settings', message: i.message }));
  return [{ path: 'settings', message: err instanceof Error ? err.message : String(err) }];
}

/**
 * The Settings page and the `settings_*` MCP tools (docs/design/settings.md#surfaces): the view with sources and
 * locks, validated updates applied by reloading the studio, and connection tests.
 */
export class SettingsService {
  /** Why the stored settings are not in effect (invalid at start). */
  private error: string | null;

  constructor(
    private readonly deps: {
      store: SettingsStore;
      host: StudioHost;
      /** The configuration from the environment alone (its `source` is what settings are merged under). */
      base: Config;
      error: string | null;
      log: Logger;
      metrics: Metrics;
    },
  ) {
    this.error = deps.error ?? deps.store.loadError;
  }

  private env(): Record<string, string> {
    return nonEmptyEnv(this.deps.base.source.env);
  }

  /**
   * The speech models of the gateway: as it listed them last (an old list is asked for again behind the answer), or
   * waited for briefly the first time; null when it has not answered.
   */
  private async speechModels(): Promise<string[] | null> {
    const { gateway } = this.deps.host.studio.deps;
    const listing = gateway.modelLimits('audio').catch(() => null);
    const entries = gateway.listedModels('audio') ?? (await within(MODELS_WAIT_MS, listing));
    return entries && speechModelIds(entries);
  }

  async view(principal: Principal | null): Promise<SettingsView> {
    requireAdmin(principal);
    const env = this.env();
    const stored = this.deps.store.values;
    const fields: Record<string, SettingValue> = {};
    for (const f of SETTING_FIELDS) {
      const locked = f.env in env;
      const raw = locked ? env[f.env] : stored[f.env];
      fields[f.env] = {
        value: f.kind === 'secret' ? null : (raw ?? null),
        source: locked ? 'env' : raw !== undefined ? 'settings' : 'default',
        locked,
        set: raw !== undefined,
      };
    }
    const config = this.deps.host.config;
    const proxies = this.deps.host.studio.deps.gatewayProxies;
    const endpoints = Object.fromEntries(
      SETTING_ENDPOINT_IDS.map((id) => [id, endpointStatus(config, proxies, id)]),
    ) as Record<SettingEndpointId, EndpointStatus>;
    return {
      fields,
      storage: config.storage.mode === 'auto' ? 'embedded' : config.storage.mode,
      gateway: config.gateway.configured,
      updatedAt: this.deps.store.updatedAt,
      updatedBy: this.deps.store.updatedBy,
      error: this.error,
      runningJobs: this.deps.host.studio.deps.jobs.runningCount(),
      endpoints,
      gatewayModels: { tts: gatewayModelStatus(config.tts?.model ?? null, await this.speechModels()) },
      proxySync: proxies.state,
    };
  }

  /** The stored values with an update applied (null or '' clears a key). */
  private merged(values: SettingsUpdateInput['values']): Record<string, string> {
    const next: Record<string, string> = { ...this.deps.store.values };
    for (const [key, value] of Object.entries(values)) {
      const field = SETTING_FIELDS.find((f) => f.env === key)!;
      const v = value === null ? '' : field.kind === 'pem' || field.kind === 'secret' ? value : value.trim();
      if (v === '') delete next[key];
      else next[key] = v;
    }
    return next;
  }

  /** The configuration these settings would give (validation errors as 422 per setting). */
  private candidate(values: Record<string, string>): Config {
    try {
      const config = loadConfig({ ...this.deps.base.source.env }, this.deps.base.source.overrides, values);
      return resolveStorageMode(config, embeddedHasProjects(config));
    } catch (err) {
      throw new AppError('validation_error', 'Some settings are not valid', issuesOf(err));
    }
  }

  async update(
    principal: Principal | null,
    input: SettingsUpdateInput,
  ): Promise<SettingsView & { applied: boolean; changed: string[] }> {
    const p = requireAdmin(principal);
    const env = this.env();
    const locked = Object.keys(input.values).filter((k) => k in env);
    if (locked.length)
      throw new AppError(
        'setting_locked',
        `Set by the environment, so it cannot be changed here: ${locked.join(', ')}`,
        locked.map((k) => ({ path: k, message: 'set by the environment' })),
      );
    const before = { ...this.deps.store.values };
    const next = this.merged(input.values);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(next)])]
      .filter((k) => before[k] !== next[k])
      .sort();
    if (!changed.length && !this.error) return { ...(await this.view(p)), applied: false, changed };
    const config = this.candidate(next);
    const previous = { values: before, actor: this.deps.store.updatedBy };
    await this.deps.store.save(next, p.actor);
    const started = Date.now();
    try {
      await this.deps.host.reload(config);
    } catch (err) {
      await this.deps.store.save(previous.values, previous.actor);
      this.deps.log.warn({ keys: changed, err: describeConfigError(err) }, 'settings not applied');
      throw new AppError(
        'validation_error',
        `The studio could not start with these settings: ${describeConfigError(err)}`,
        issuesOf(err),
      );
    }
    this.error = null;
    this.deps.log.info({ keys: changed, durationMs: Date.now() - started }, 'settings applied');
    await this.deps.host.studio.deps.accounts.record(p, 'settings.update', { detail: { keys: changed } });
    // The new studio registers the API keys in mm-gateway; the answer says how that went (docs/design/settings.md)
    await within(SYNC_WAIT_MS, this.deps.host.studio.deps.gatewayProxies.settled());
    return { ...(await this.view(p)), applied: true, changed };
  }

  /**
   * Tries a connection with the values as they would be saved (nothing is stored), or an AI endpoint or the dialogue
   * voices with the saved settings (docs/design/settings.md#endpoint-status-and-tests, #gateway-models).
   */
  async test(principal: Principal | null, input: SettingsTestInput): Promise<SettingsTestResult> {
    requireAdmin(principal);
    if (input.target === 'tts') {
      const { config, gateway } = this.deps.host.studio.deps;
      return probeSpeech(config, gateway);
    }
    if (input.target !== 'webdav' && input.target !== 'gateway') {
      const { config, gatewayProxies, proxy } = this.deps.host.studio.deps;
      const ep = config.endpoints[input.target];
      // A key not registered yet (a failed or never-run sync) is registered again first
      if (ep?.apiKey && gatewayProxies.domainState(ep.base.domain)?.state !== 'registered')
        await gatewayProxies.sync();
      return probeEndpoint(config, proxy, input.target);
    }
    const env = this.env();
    const values = this.merged(
      Object.fromEntries(Object.entries(input.values).filter(([k]) => !(k in env))) as Record<string, string>,
    );
    const config = this.candidate(values);
    if (input.target === 'webdav') {
      if (!config.webdav.url) return { ok: false, detail: 'No WebDAV URL is set' };
      const storage = new WebDavBackend({
        url: config.webdav.url,
        username: config.webdav.username,
        password: config.webdav.password,
      });
      const probe = `${config.webdav.root}/.rideo-probe-${randomHex(6)}`;
      try {
        await storage.write(probe, 'rideo', { contentType: 'text/plain' });
        const back = await storage.read(probe);
        await storage.delete(probe);
        if (back?.toString() !== 'rideo') return { ok: false, detail: 'The probe file did not read back' };
        const entries = await storage.list(config.webdav.root);
        return {
          ok: true,
          detail: `Connected: ${config.webdav.url} (${config.webdav.root}, ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'})`,
        };
      } catch (err) {
        return { ok: false, detail: `WebDAV: ${(err as Error).message}` };
      }
    }
    if (!config.gateway.url) return { ok: false, detail: 'No gateway URL is set' };
    const gateway = new GatewayClient({
      url: config.gateway.url,
      apiKey: config.gateway.apiKey,
      pollMs: config.gateway.pollMs,
      timeoutsSec: config.gateway.timeoutsSec,
    });
    if (!(await gateway.health()))
      return { ok: false, detail: `mm-gateway at ${config.gateway.url} did not answer` };
    const models: Record<string, string[]> = {};
    const failures: string[] = [];
    for (const modality of LISTED_MODALITIES) {
      try {
        models[modality] = (await gateway.modelLimits(modality)).map((m) => m.id);
      } catch (err) {
        failures.push(`${modality}: ${(err as Error).message}`);
      }
    }
    const count = Object.values(models).reduce((n, m) => n + m.length, 0);
    return failures.length === LISTED_MODALITIES.length
      ? { ok: false, detail: `The gateway answered but listed no models (${failures.join('; ')})` }
      : { ok: true, detail: `Connected: ${plural(count, 'model')}`, models };
  }
}
