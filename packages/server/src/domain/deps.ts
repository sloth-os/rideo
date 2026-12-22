import type { EmbeddingsClient } from '../ai/embeddings';
import type { SttClient } from '../ai/llm';
import type { SfxClient } from '../ai/sfx';
import type { SpeechClient } from '../ai/speech';
import type { LlmTasks } from '../ai/tasks';
import type { AccountsService } from '../auth/accounts';
import type { NotificationService } from '../auth/notifications';
import type { Config } from '../config';
import type { ConsistencyJudge } from '../consistency/judge';
import type { VoiceJudge } from '../consistency/voice';
import type { DeskApi } from '../desk/api';
import type { GatewayClient } from '../gateway/gateway-client';
import type { ProxyClient } from '../gateway/proxy-client';
import type { GatewayProxies } from '../gateway/proxy-sync';
import type { JobQueue } from '../jobs/queue';
import type { LiveHub } from '../live/hub';
import type { Ffmpeg } from '../media/ffmpeg';
import type { Staging } from '../media/staging';
import type { MediaStore } from '../media/store';
import type { Metrics } from '../metrics';
import type { C2paService } from '../provenance/c2pa';
import type { StorageBackend } from '../storage/backend';
import type { Layout } from '../storage/layout';
import type { UsageLedger, UsageMeter } from '../usage/meter';
import type { WatermarkService } from '../watermark/service';
import type { ProjectRegistry } from './registry';

export interface Logger {
  info: (o: unknown, m?: string) => void;
  warn: (o: unknown, m?: string) => void;
  error: (o: unknown, m?: string) => void;
  debug: (o: unknown, m?: string) => void;
  child: (bindings: object) => Logger;
}

/** Everything application services and job handlers depend on (built once in studio.ts). */
export interface Deps {
  config: Config;
  log: Logger;
  metrics: Metrics;
  storage: StorageBackend;
  layout: Layout;
  projects: ProjectRegistry;
  media: MediaStore;
  ff: Ffmpeg;
  gateway: GatewayClient;
  /** Every other AI call: the gateway proxy (docs/design/ai-gateway.md#proxy-usage-llm-vision-stt-embeddings). */
  proxy: ProxyClient;
  /** API keys set in Settings, registered as gateway proxies (docs/design/settings.md#registration-in-mm-gateway). */
  gatewayProxies: GatewayProxies;
  llm: LlmTasks;
  judge: ConsistencyJudge;
  offJudge: ConsistencyJudge;
  watermark: WatermarkService;
  /** C2PA Content Credentials for takes and exports. */
  c2pa: C2paService;
  hub: LiveHub;
  jobs: JobQueue;
  /** Editor-job uploads on the server's disk. */
  staging: Staging;
  stt?: SttClient;
  /** Caption embeddings for semantic search (docs/design/search.md); absent: search ranks by words. */
  embeddings?: EmbeddingsClient;
  /** Dialogue voices through the gateway's speech API (docs/design/dialogue.md#the-speech-model); absent when off. */
  tts?: SpeechClient;
  /** Sound effects through the gateway proxy (docs/design/post-audio.md); absent when SFX is off. */
  sfx?: SfxClient;
  /** Speaker check of native-audio takes (rule V4), on the audio-visual model; null without one. */
  voiceJudge: VoiceJudge | null;
  /** People, sessions, agent tokens, permissions and the audit log (docs/design/accounts.md). */
  accounts: AccountsService;
  /** Notifications per person (docs/design/review.md#notifications). */
  notifications: NotificationService;
  /** Usage and cost of every call, and each project's ledger (docs/design/observability.md#usage-ledger). */
  usage: { meter: UsageMeter; ledger: UsageLedger };
  /** The 3D-Editor's server, which stages and renders the previz (docs/design/previz.md#staging-a-scene). */
  deskApi: DeskApi;
}
