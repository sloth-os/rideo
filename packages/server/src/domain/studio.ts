import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Actor, AutoActionId, Export, Job, ProjectDocs } from '@rideo/shared';
import {
  castReadyForReview,
  checkRequirement,
  dialogueMode,
  docPath,
  previzEnabled,
  SYSTEM_ACTOR,
  sortedClips,
  speakingCharacters,
  voiceOf,
  voiceWanted,
} from '@rideo/shared';
import { EmbeddingsClient } from '../ai/embeddings';
import { createAdapter, DESK_MODEL_MAX_OUTPUT_TOKENS, SttClient } from '../ai/llm';
import { DEFAULT_PAUSES, EndpointPauses } from '../ai/pauses';
import { SfxClient } from '../ai/sfx';
import { SpeechClient } from '../ai/speech';
import { LlmTasks } from '../ai/tasks';
import { AccountsService } from '../auth/accounts';
import { currentPrincipal } from '../auth/context';
import { NotificationService } from '../auth/notifications';
import { type Config, sameModel } from '../config';
import { OffJudge, VisionLlmJudge } from '../consistency/judge';
import { LlmVoiceJudge } from '../consistency/voice';
import { DeskApi } from '../desk/api';
import { AppError } from '../errors';
import { FreesoundClient } from '../freesound/client';
import { GatewayClient } from '../gateway/gateway-client';
import { ProxyClient } from '../gateway/proxy-client';
import { GatewayProxies } from '../gateway/proxy-sync';
import { screenplayReview, screenplayRevise, storyboardReview } from '../jobs/handlers/ai-review';
import { audioIsolate, audioMatch } from '../jobs/handlers/audio';
import { clipReview } from '../jobs/handlers/clip-review';
import { batchGenerate, clipGenerate, clipPlan } from '../jobs/handlers/clips';
import type { HandlerDeps } from '../jobs/handlers/common';
import { shotRecut } from '../jobs/handlers/coverage';
import { exportFeedback } from '../jobs/handlers/feedback';
import { exportPrepare } from '../jobs/handlers/finishing';
import { localizeGenerate } from '../jobs/handlers/localize';
import { maskGenerate } from '../jobs/handlers/mask';
import { analysisSuggest, editAuto, exportFinish, timelineAssemble } from '../jobs/handlers/media';
import { clipPlate } from '../jobs/handlers/plate';
import { scoreGenerate, sfxGenerate } from '../jobs/handlers/post-audio';
import { previzGenerate, previzStage } from '../jobs/handlers/previz';
import { previzReview } from '../jobs/handlers/previz-review';
import { consistencyRecheck } from '../jobs/handlers/recheck';
import { recipeRun } from '../jobs/handlers/recipe';
import { castReview, clipStoryboard, cutReview, takesWatch } from '../jobs/handlers/reviews';
import { searchIndex } from '../jobs/handlers/search-index';
import { clipSheet } from '../jobs/handlers/sheet';
import { shotGenerate } from '../jobs/handlers/shot';
import { shotGroup } from '../jobs/handlers/shot-group';
import { soundRefine, soundReview } from '../jobs/handlers/sounds';
import {
  characterDescribe,
  characterRefs,
  elementRefs,
  musicGenerate,
  screenplayExtend,
  screenplayGenerate,
} from '../jobs/handlers/story';
import { shotBoard, storyboardGenerate } from '../jobs/handlers/storyboard';
import { takeEdit, takeExtend, timelineExtend } from '../jobs/handlers/take-edit';
import { voiceDesign } from '../jobs/handlers/voice';
import { voicesCast } from '../jobs/handlers/voices-cast';
import { JobQueue } from '../jobs/queue';
import { LiveHub } from '../live/hub';
import { Ffmpeg } from '../media/ffmpeg';
import { Staging } from '../media/staging';
import { MediaStore } from '../media/store';
import { Metrics } from '../metrics';
import { C2paService } from '../provenance/c2pa';
import { PushService } from '../push/service';
import type { SettingsService } from '../settings/service';
import type { StorageBackend } from '../storage/backend';
import { Layout } from '../storage/layout';
import { UsageLedger, UsageMeter } from '../usage/meter';
import { VERSION } from '../version';
import { WatermarkService } from '../watermark/service';
import { AiReviewService } from './ai-review';
import { BrandService } from './brand';
import { BundleService } from './bundles';
import { ClipService } from './clips';
import type { Deps, Logger } from './deps';
import { DeskService } from './desk';
import { EditService } from './edit';
import { EditorService } from './editor';
import { ElementService } from './elements';
import { FeedbackService } from './feedback';
import { FreesoundService } from './freesound';
import { HistoryService } from './history';
import { InboxService } from './inbox';
import { InsightsService } from './insights';
import { InterchangeService } from './interchange';
import { jobNotice, jobRecipient } from './job-notices';
import { LibraryService } from './library';
import { LinkService } from './links';
import { LocalizationService } from './localization';
import { PerformanceService } from './performance';
import { PrevizService } from './previz';
import { ProjectService } from './projects';
import { RecipeService } from './recipes';
import { ProjectRegistry } from './registry';
import { ReviewService } from './review';
import { SearchService } from './search';
import { SoundService } from './sounds';
import { StoryService } from './story';
import { StoryboardService } from './storyboard';
import { UiService } from './ui';
import { VoiceService } from './voices';
import { WorkflowService } from './workflow';

/** How long shutdown waits for the work trees to catch up with the last commits. */
const WORKTREE_FLUSH_MS = 15_000;
/** How long the usage ledger waits for the startup load of the job store before it rebuilds from what is there. */
const JOBS_LOADED_WAIT_MS = 120_000;

export interface Studio {
  config: Config;
  /** Studio settings (docs/design/settings.md), set by the host on every studio it builds. */
  settings?: SettingsService;
  deps: HandlerDeps;
  projects: ProjectService;
  /** Project files (docs/design/browser-storage.md#project-files-export-and-import). */
  bundles: BundleService;
  workflow: WorkflowService;
  story: StoryService;
  elements: ElementService;
  voices: VoiceService;
  storyboard: StoryboardService;
  clips: ClipService;
  edit: EditService;
  localization: LocalizationService;
  review: ReviewService;
  /** Public links (docs/design/public-links.md): REST, MCP, the public route and the jobs' model links. */
  links: LinkService;
  interchange: InterchangeService;
  recipes: RecipeService;
  brand: BrandService;
  /** The studio library (docs/design/library.md): one service behind REST and MCP. */
  library: LibraryService;
  search: SearchService;
  performance: PerformanceService;
  /** The 3D-Editor's director's desk: briefs and desk states (docs/design/director-desk.md#surfaces). */
  desk: DeskService;
  /** The Director's desk stage: the previz of every storyboarded scene (docs/design/previz.md). */
  previz: PrevizService;
  inbox: InboxService;
  push: PushService;
  editor: EditorService;
  /** Feedback on exports and the project's insights (docs/design/feedback.md, docs/design/observability.md). */
  feedback: FeedbackService;
  /** Sound designs (docs/design/sound-design.md): one service behind REST and MCP. */
  sounds: SoundService;
  /** Freesound's recorded sounds (docs/design/freesound.md): one service behind REST and MCP. */
  freesound: FreesoundService;
  /** AI review of the screenplay and the storyboard (docs/design/ai-review.md). */
  aiReviews: AiReviewService;
  insights: InsightsService;
  history: HistoryService;
  ui: UiService;
  start(): Promise<void>;
  stop(): Promise<void>;
  userActor(): Actor;
  /** Both detectors on a file: the invisible watermark and the C2PA manifest (docs/design/provenance.md#verification). */
  detectWatermark(file: string): Promise<Detection>;
}

export type Detection = Awaited<ReturnType<WatermarkService['detectVideo']>> & {
  contentCredentials: Awaited<ReturnType<C2paService['read']>> & { bound?: boolean };
};

/** Composition root: builds every service, registers job handlers and autopilot actions. */
export function createStudio(
  config: Config,
  opts: { log: Logger; storage: StorageBackend; metrics?: Metrics },
): Studio {
  const metrics = opts.metrics ?? new Metrics();
  const log = opts.log;
  const layout = new Layout(config.webdav.root);
  const storage = opts.storage;
  const hub = new LiveHub({ metrics, log });
  const ff = new Ffmpeg({ ffmpegPath: config.ffmpegPath, ffprobePath: config.ffprobePath });
  const media = new MediaStore({
    storage,
    layout,
    ff,
    dataDir: config.dataDir,
    maxCacheBytes: config.cacheMaxBytes,
    log,
    metrics,
  });
  // API keys set in Settings become gateway proxies; their calls use the studio's own gateway key
  // (docs/design/settings.md#registration-in-mm-gateway).
  const gatewayProxies = new GatewayProxies({
    config,
    metrics,
    log: log.child({ component: 'gateway-proxies' }),
  });
  const proxy = new ProxyClient({
    baseUrl: config.gateway.url,
    apiKey: config.gateway.apiKey,
    routes: gatewayProxies,
  });
  // Usage and cost of every call, per job and per project (docs/design/observability.md#usage-ledger)
  const meter = new UsageMeter({ metrics, prices: () => config.prices });
  // The job store has the projects' records once start() has loaded them
  let markJobsLoaded = () => {};
  const jobsLoaded = new Promise<void>((resolve) => {
    markJobsLoaded = resolve;
  });
  const ledger: UsageLedger = new UsageLedger({
    storage,
    layout,
    log: log.child({ component: 'usage' }),
    // A ledger whose file is gone or behind is rebuilt from the job store (docs/design/observability.md#usage-ledger)
    jobs: async (projectId): Promise<Job[]> => {
      await Promise.race([
        jobsLoaded,
        new Promise<void>((resolve) => setTimeout(resolve, JOBS_LOADED_WAIT_MS).unref()),
      ]);
      return jobs.list(projectId);
    },
  });
  // The 3D-Editor's model (docs/design/previz.md#the-blocking), with room for one that reasons long; left as the text
  // model, it is the text model, with the studio's ceiling and the text fallback
  const deskApi = config.deskLlm ?? config.llm;
  const deskModel = (model: string) =>
    createAdapter(
      proxy,
      { ...deskApi, model },
      config.llmTimeoutMs,
      Math.max(config.llmMaxOutputTokens, DESK_MODEL_MAX_OUTPUT_TOKENS),
    );
  const llm = new LlmTasks(
    createAdapter(proxy, config.llm, config.llmTimeoutMs, config.llmMaxOutputTokens),
    createAdapter(proxy, config.vision, config.llmTimeoutMs, config.llmMaxOutputTokens),
    {
      metrics,
      meter,
      log: log.child({ component: 'llm' }),
      // Checks and captions answer without reasoning (docs/design/ai-gateway.md#reasoning)
      checkReasoning: config.checkReasoning,
      // Endpoints that keep failing are paused and their jobs wait (docs/design/ai-gateway.md#outages)
      pauses: new EndpointPauses(
        { ...DEFAULT_PAUSES, baseMs: config.llmPauseMs },
        { metrics, log: log.child({ component: 'llm' }) },
      ),
      ...(sameModel(deskApi, config.llm) ? {} : { desk: deskModel(deskApi.model) }),
      deskModel,
      // The audio-visual model (docs/design/continuity.md#quality-checks-in-the-gate), which also compares voices
      ...(config.omni
        ? { omni: createAdapter(proxy, config.omni, config.llmTimeoutMs, config.llmMaxOutputTokens) }
        : {}),
      // Each family's fallback on another provider (docs/design/ai-gateway.md#outages)
      fallbacks: {
        ...(config.fallbacks.text
          ? {
              text: createAdapter(
                proxy,
                config.fallbacks.text,
                config.llmTimeoutMs,
                config.llmMaxOutputTokens,
              ),
            }
          : {}),
        ...(config.fallbacks.vision
          ? {
              vision: createAdapter(
                proxy,
                config.fallbacks.vision,
                config.llmTimeoutMs,
                config.llmMaxOutputTokens,
              ),
            }
          : {}),
        ...(config.fallbacks.omni
          ? {
              omni: createAdapter(
                proxy,
                config.fallbacks.omni,
                config.llmTimeoutMs,
                config.llmMaxOutputTokens,
              ),
            }
          : {}),
      },
    },
  );
  const gateway = new GatewayClient({
    url: config.gateway.url,
    apiKey: config.gateway.apiKey,
    routingProfile: config.gateway.routingProfile,
    pollMs: config.gateway.pollMs,
    timeoutsSec: config.gateway.timeoutsSec,
    metrics,
    meter,
    log: log.child({ component: 'gateway' }),
  });
  const watermark = new WatermarkService({
    ff,
    storage,
    layout,
    metrics,
    dataDir: config.dataDir,
    key: config.watermark.key,
    oldKeys: config.watermark.oldKeys,
    strength: config.watermark.strength,
    brand: config.brand,
    log,
  });
  const c2pa = new C2paService(
    {
      ...config.c2pa,
      dataDir: config.dataDir,
      generator: { name: config.brand.name || 'Rideo', version: VERSION },
    },
    { log: log.child({ component: 'c2pa' }), metrics },
  );
  const jobs = new JobQueue({
    storage,
    layout,
    hub,
    metrics,
    log: log.child({ component: 'jobs' }),
    lanes: config.lanes,
    editorLeaseMs: config.editor.leaseSec * 1000,
    gatewayConfigured: config.gateway.configured,
    ledger,
  });
  const staging = new Staging(config.dataDir);
  const projectsRegistry = new ProjectRegistry({
    storage,
    layout,
    hub,
    metrics,
    coalesceWindowMs: config.coalesceWindowSec * 1000,
    log,
    // The recently used projects, warmed after a restart (docs/design/storage-webdav.md#maintenance)
    recentFile: join(config.dataDir, 'recent-projects.json'),
  });
  const accounts = new AccountsService({
    config,
    storage,
    layout,
    projects: projectsRegistry,
    metrics,
    log: log.child({ component: 'accounts' }),
  });
  const notifications = new NotificationService(join(config.dataDir, 'notifications'), hub);
  // Every notification reaches the person's devices too (docs/design/pwa.md#notifications-on-the-phone-web-push)
  const push = new PushService({
    dataDir: config.dataDir,
    vapid: config.push.vapid,
    allowHttp: config.push.allowHttp,
    metrics,
    log: log.child({ component: 'push' }),
  });
  notifications.onNotify = (userId, n) =>
    void push
      .send(userId, {
        title: n.title,
        body: n.body,
        link: n.link,
        tag: n.kind === 'job' ? `job:${n.projectId}` : n.id,
        urgency: n.kind === 'gate' || n.kind === 'decision' ? 'high' : 'normal',
      })
      .catch((err) => log.warn({ err, userId }, 'push failed'));
  const deps: Deps = {
    accounts,
    notifications,
    config,
    log,
    metrics,
    storage,
    layout,
    projects: projectsRegistry,
    media,
    ff,
    gateway,
    proxy,
    gatewayProxies,
    llm,
    judge: config.consistency.judge === 'off' ? new OffJudge() : new VisionLlmJudge(llm),
    offJudge: new OffJudge(),
    watermark,
    c2pa,
    hub,
    jobs,
    staging,
    ...(config.stt ? { stt: new SttClient(proxy, config.stt, config.stt.model) } : {}),
    ...(config.embeddings
      ? { embeddings: new EmbeddingsClient(proxy, config.embeddings, config.embeddings.model) }
      : {}),
    ...(config.tts
      ? {
          tts: new SpeechClient({
            gateway,
            config: config.tts,
            metrics,
            log: log.child({ component: 'speech' }),
          }),
        }
      : {}),
    ...(config.sfx ? { sfx: new SfxClient(proxy, config.sfx, metrics) } : {}),
    // The speaker check runs on the audio-visual model (docs/design/dialogue.md#rules, V4)
    voiceJudge: config.omni ? new LlmVoiceJudge(llm) : null,
    usage: { meter, ledger },
    deskApi: new DeskApi(config.deskApi, { log: log.child({ component: 'desk-api' }), metrics }),
  };
  const workflow = new WorkflowService(deps);
  const projectService = new ProjectService(deps);
  const clipService = new ClipService(deps);
  const storyboardService = new StoryboardService(deps);
  const storyService = new StoryService(deps);
  const elementService = new ElementService(deps);
  const previzService = new PrevizService(deps);
  const services = {
    projects: projectService,
    bundles: new BundleService(deps, projectService),
    workflow,
    story: storyService,
    elements: elementService,
    voices: new VoiceService(deps),
    storyboard: storyboardService,
    clips: clipService,
    edit: new EditService(deps),
    localization: new LocalizationService(deps),
    review: new ReviewService(deps, workflow),
    links: new LinkService(deps),
    interchange: new InterchangeService(deps),
    recipes: new RecipeService(deps),
    search: new SearchService(deps),
    performance: new PerformanceService(deps),
    desk: new DeskService(deps),
    previz: previzService,
    inbox: new InboxService(deps),
    push,
    brand: new BrandService(deps),
    library: new LibraryService(deps),
    editor: new EditorService(deps),
    feedback: new FeedbackService(deps, { clips: clipService, projects: projectService }),
    aiReviews: new AiReviewService(deps, {
      clips: clipService,
      storyboard: storyboardService,
      story: storyService,
      elements: elementService,
      previz: previzService,
    }),
    insights: new InsightsService(deps),
    sounds: new SoundService(deps),
    freesound: new FreesoundService(
      deps,
      config.soundLibrary
        ? new FreesoundClient(proxy, config.soundLibrary, {
            metrics,
            log: log.child({ component: 'freesound' }),
            gatewayUrl: config.gateway.url,
          })
        : undefined,
    ),
  } satisfies Record<string, unknown>;
  // Editor jobs: failures and cancellations are recorded on their documents; a closed tab releases its jobs.
  jobs.onEditorJobEnded = (job) => services.editor.ended(job);
  // Long work that ends tells the person it was for (docs/design/pwa.md#notifications-on-the-phone-web-push)
  jobs.onJobSettled = (job) => {
    // A job's model links last the job (docs/design/public-links.md#lifetime-and-permissions)
    void services.links
      .jobEnded(job)
      .catch((err) =>
        log.warn({ err, jobId: job.id, projectId: job.projectId }, 'revoking model links failed'),
      );
    const notice = jobNotice(job);
    if (!notice) return;
    const userId =
      jobRecipient(job) ?? (accounts.mode === 'oidc' ? null : accounts.studioPrincipal().user.id);
    if (!userId) return;
    void projectsRegistry
      .docs(job.projectId)
      .then((docs) => docs.project.title)
      .catch(() => '')
      .then((title) =>
        notifications.notify([userId], {
          kind: 'job',
          projectId: job.projectId,
          title: notice.title,
          body: [title, notice.detail].filter(Boolean).join(' · ').slice(0, 1000),
          link: notice.link,
        }),
      )
      .catch((err) => log.warn({ err, jobId: job.id, projectId: job.projectId }, 'job notification failed'));
  };
  // New takes, uploads and references reach the search index of projects that use it (docs/design/search.md).
  projectsRegistry.onCommit = (projectId, docs) => services.search.committed(projectId, docs);
  hub.onSessionClosed((sessionId) => void jobs.releaseSession(sessionId));
  // Editor-job heartbeats on the live channel, beside POST /api/editor/jobs/:jobId/heartbeat (docs/design/editor.md)
  hub.jobHeartbeat = (sessionId, jobId, progress) => jobs.heartbeat(jobId, sessionId, progress);
  const handlerDeps: HandlerDeps = { ...deps, services };
  const reg = (
    kind: Parameters<JobQueue['register']>[0],
    fn: (d: HandlerDeps, ctx: Parameters<Parameters<JobQueue['register']>[1]>[0]) => Promise<unknown>,
  ) => jobs.register(kind, (ctx) => fn(handlerDeps, ctx));
  reg('screenplay.generate', screenplayGenerate);
  reg('screenplay.extend', screenplayExtend);
  reg('character.refs', characterRefs);
  reg('character.describe', characterDescribe);
  reg('element.refs', elementRefs);
  reg('voice.design', voiceDesign);
  reg('storyboard.generate', storyboardGenerate);
  reg('previz.generate', previzGenerate);
  reg('previz.stage', previzStage);
  reg('shot.board', shotBoard);
  reg('clip.sheet', clipSheet);
  reg('clip.plate', clipPlate);
  reg('take.edit', takeEdit);
  reg('shot.recut', shotRecut);
  reg('take.extend', takeExtend);
  reg('timeline.extend', timelineExtend);
  reg('mask.generate', maskGenerate);
  reg('audio.match', audioMatch);
  reg('audio.isolate', audioIsolate);
  reg('sound.review', soundReview);
  reg('sound.refine', soundRefine);
  reg('recipe.run', recipeRun);
  reg('voices.cast', voicesCast);
  reg('search.index', searchIndex);
  reg('music.generate', musicGenerate);
  reg('score.generate', scoreGenerate);
  reg('sfx.generate', sfxGenerate);
  reg('localize.generate', localizeGenerate);
  reg('export.prepare', exportPrepare);
  reg('clip.plan', clipPlan);
  reg('clip.generate', clipGenerate);
  reg('shot.generate', shotGenerate);
  reg('shot.group', shotGroup);
  reg('batch.generate', batchGenerate);
  reg('analysis.suggest', analysisSuggest);
  reg('export.finish', exportFinish);
  reg('export.feedback', exportFeedback);
  reg('screenplay.review', screenplayReview);
  reg('screenplay.revise', screenplayRevise);
  reg('storyboard.review', storyboardReview);
  reg('previz.review', previzReview);
  reg('clip.review', clipReview);
  reg('clip.storyboard', clipStoryboard);
  reg('cast.review', castReview);
  reg('takes.watch', takesWatch);
  reg('cut.review', cutReview);
  reg('consistency.recheck', consistencyRecheck);
  reg('edit.auto', editAuto);
  reg('timeline.assemble', timelineAssemble);

  services.workflow.autoActions = {
    async run(action: AutoActionId, projectId: string, docs: ProjectDocs, actor: Actor) {
      const branch = await projectsRegistry.handle(projectId).repo.currentBranch();
      switch (action) {
        case 'screenplay.generate':
          if (!docs.screenplay) await services.story.generateScreenplay(actor, projectId);
          return;
        case 'characters.generateRefs':
          for (const c of Object.values(docs.characters)) {
            if (!c.lock.locked && c.references.length === 0)
              await services.story.generateReferences(actor, projectId, c.id);
          }
          return;
        case 'voices.design':
          // Speaking characters without a voice get previews to pick from (docs/design/dialogue.md#workflow).
          if (!config.tts || dialogueMode(docs.project.settings) === 'off') return;
          for (const c of speakingCharacters(docs)) {
            const v = voiceOf(c);
            if (!v.lock.locked && voiceWanted(v, dialogueMode(docs.project.settings) === 'tts'))
              await services.voices.design(actor, projectId, c.id);
          }
          return;
        case 'cast.review':
          // References that exist already (uploaded, or drawn before) are reviewed now; new ones when drawn
          if (castReadyForReview(docs)) await services.aiReviews.followUp(actor, projectId, 'cast');
          return;
        case 'resources.continue':
          // Nothing is generated in the stage, so there is nothing to review (docs/design/workflows.md)
          await services.workflow.approve(actor, projectId, 'resources_ready');
          metrics.autopilotApprovals.inc({ step: 'resources' });
          return;
        case 'export.start': {
          // The reviewed cut is exported once (an editor job a studio tab of the project runs)
          const current = Object.values(docs.exports).some(
            (e) =>
              e.source !== 'animatic' &&
              (e.status === 'queued' ||
                e.status === 'rendering' ||
                e.status === 'finishing' ||
                e.status === 'succeeded'),
          );
          if (!current && docs.timeline?.tracks.some((t) => t.kind === 'video' && t.items.length))
            await services.edit.createExport(actor, projectId, {});
          return;
        }
        case 'previz.stage':
          // Stage the storyboarded scenes in 3D and review their previz (docs/design/previz.md#the-stage); with the
          // previz off the stage is passed over (approving it here covers a project that reached it before)
          if (!previzEnabled(docs)) {
            await services.workflow.approve(actor, projectId, 'previz_approved');
            return;
          }
          if (!docs.screenplay?.scenes.length) return;
          if (!checkRequirement('previz.ready', docs).ok) await services.previz.generate(actor, projectId);
          else await services.aiReviews.followUp(actor, projectId, 'previz');
          return;
        case 'storyboard.generate':
          // Plan and draw the storyboarded scenes that still need frames (docs/design/storyboard.md).
          if (docs.project.settings.storyboard?.enabled === false || !docs.screenplay?.scenes.length) return;
          if (!checkRequirement('storyboard.approved', docs).ok)
            await services.storyboard.generate(actor, projectId);
          return;
        case 'elements.generateRefs':
          // Every element of the library: the pilot gate locks them all before production (docs/design/workflows.md)
          for (const e of Object.values(docs.elements)) {
            if (!e.lock.locked && e.references.length === 0)
              await services.elements.generateReferences(actor, projectId, e.id);
          }
          return;
        case 'clip.pilot': {
          const scene = docs.screenplay?.scenes.slice().sort((a, b) => a.index - b.index)[0];
          if (!scene) return;
          const clip = sortedClips(docs).find((c) => c.sceneId === scene.id);
          if (!clip) await services.clips.planClip(actor, projectId, scene.id, { thenGenerate: true });
          else if (clip.shots.some((s) => s.takes.length === 0))
            await services.clips.generateClip(actor, projectId, clip.id);
          return;
        }
        case 'batch.generate':
          await services.clips.startBatch(actor, projectId);
          return;
        case 'timeline.assemble':
          if (!docs.timeline?.tracks.some((t) => t.kind === 'video' && t.items.length)) {
            await jobs.enqueue({
              projectId,
              kind: 'timeline.assemble',
              params: {},
              actor,
              branch,
              dedupeKey: 'assemble',
            });
          }
          return;
        case 'analysis.start': {
          const video = Object.values(docs.resources)
            .filter((r) => r.kind === 'video' && r.role === 'source' && r.status === 'ready')
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .find((r) => !Object.values(docs.analyses).some((a) => a.resourceId === r.id));
          if (video) await services.edit.analyze(actor, projectId, video.id);
          return;
        }
        case 'edit.auto': {
          const analysis = Object.values(docs.analyses)
            .filter((a) => a.status === 'completed')
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
          if (analysis && !docs.timeline?.tracks.some((t) => t.kind === 'video' && t.items.length)) {
            await jobs.enqueue({
              projectId,
              kind: 'edit.auto',
              params: { analysisId: analysis.id },
              actor,
              branch,
              dedupeKey: 'edit.auto',
            });
          }
          return;
        }
      }
    },
  };

  let syncTimer: NodeJS.Timeout | null = null;
  let sweepTimer: NodeJS.Timeout | null = null;
  const maintenanceTimers: NodeJS.Timeout[] = [];
  const sweepStaging = () =>
    staging
      .sweep((jobId) => {
        const job = jobs.find(jobId);
        return !!job && (job.status === 'queued' || job.status === 'running');
      })
      .then((n) => n && log.info({ removed: n }, 'removed stale editor-job staging folders'))
      .catch((err) => log.warn({ err }, 'staging sweep failed'));
  const syncing = new Set<string>();
  return {
    config,
    deps: handlerDeps,
    ...services,
    history: new HistoryService(deps),
    ui: new UiService(hub, accounts),
    // The caller of the request being handled (docs/design/accounts.md), else the configured user.
    userActor: () =>
      currentPrincipal()?.actor ?? { kind: 'user', id: config.user.id, name: config.user.name },
    async detectWatermark(file) {
      const [mark, credentials] = await Promise.all([watermark.detectVideo(file), c2pa.read(file)]);
      return {
        ...mark,
        contentCredentials: {
          ...credentials,
          ...(credentials.present ? { bound: !!mark.id && credentials.watermarkId === mark.id } : {}),
        },
      };
    },
    async start() {
      await mkdir(join(config.dataDir), { recursive: true });
      await media.init();
      // What a crash or a killed upload left in the scratch directory, a day on
      // (docs/design/storage-webdav.md#local-cache-and-staging)
      await media
        .sweepTmp()
        .then((removed) => log.info({ removed }, 'removed stale scratch files'))
        .catch((err) => log.warn({ err }, 'scratch sweep failed'));
      // An export written to storage behind its readiness says so (docs/design/storage-webdav.md#local-cache-and-staging)
      media.onUploaded = (projectId, path) =>
        void projectsRegistry
          .existing(projectId)
          .then((h) =>
            h.repo.transact(
              (tx) => {
                for (const e of tx.list<Export>('exports/'))
                  if (e.media?.path === path && e.upload === 'pending')
                    tx.set(docPath.export(e.id), { ...e, upload: 'done' });
              },
              { actor: SYSTEM_ACTOR, message: `Export written to storage (${path.split('/').pop()})` },
            ),
          )
          .catch((err) => log.warn({ err, projectId, path }, 'could not mark the export written to storage'));
      media.resumeUploads();
      await watermark.init();
      await c2pa.init();
      await accounts.init();
      await notifications.init();
      await push.init();
      await gatewayProxies.start();
      let recovered = 0;
      for (const id of await projectsRegistry.listIds()) {
        try {
          recovered += await jobs.loadProject(id, config.jobRecovery);
        } catch (err) {
          log.warn({ err, projectId: id }, 'could not load job records');
        }
      }
      if (recovered) log.info({ recovered }, 'recovered interrupted jobs');
      markJobsLoaded();
      await sweepStaging();
      sweepTimer = setInterval(sweepStaging, 3600_000);
      sweepTimer.unref();
      // Maintenance (docs/design/storage-webdav.md#maintenance): warm the recent projects, notice folders deleted
      // outside Rideo, remember what was used, empty the trash after 7 days
      void projectsRegistry
        .warmRecent()
        .then((ids) => ids.length && log.info({ projects: ids }, 'warmed the recently used projects'));
      const maintain = (name: string, work: () => Promise<unknown>) => () =>
        void work().catch((err) => log.warn({ err: (err as Error).message }, `${name} failed`));
      maintenanceTimers.push(
        setInterval(
          maintain('verifying loaded projects', () => projectsRegistry.verifyLoaded()),
          600_000,
        ),
        setInterval(
          maintain('saving the recent projects', () => projectsRegistry.saveRecent()),
          300_000,
        ),
        setTimeout(
          maintain('emptying the trash', () => services.projects.purgeTrash()),
          60_000,
        ),
        setInterval(
          maintain('emptying the trash', () => services.projects.purgeTrash()),
          24 * 3600_000,
        ),
      );
      for (const t of maintenanceTimers) t.unref();
      if (config.webdav.syncIntervalSec > 0) {
        syncTimer = setInterval(() => {
          for (const projectId of hub.subscribedProjects()) {
            if (syncing.has(projectId)) continue;
            // Projects kept in a browser change only through Rideo (docs/design/browser-storage.md).
            if (storage.externallyEditable?.(layout.project(projectId)) === false) continue;
            syncing.add(projectId);
            services.projects
              .sync(projectId)
              .catch((err) => {
                if (!(err instanceof AppError && err.code === 'not_found'))
                  log.warn({ err: (err as Error).message, projectId }, 'WebDAV sync failed');
              })
              .finally(() => syncing.delete(projectId));
          }
        }, config.webdav.syncIntervalSec * 1000);
        syncTimer.unref();
      }
    },
    async stop() {
      gatewayProxies.stop();
      if (syncTimer) clearInterval(syncTimer);
      for (const t of maintenanceTimers.splice(0)) clearTimeout(t);
      await projectsRegistry
        .saveRecent()
        .catch((err) => log.warn({ err: (err as Error).message }, 'saving the recent projects failed'));
      services.search.close();
      if (sweepTimer) clearInterval(sweepTimer);
      await jobs.shutdown();
      await ledger.flush().catch((err) => log.warn({ err }, 'usage ledger flush failed'));
      // The work trees catch up with the last commits (docs/design/storage-webdav.md#external-edits)
      await projectsRegistry.flush(WORKTREE_FLUSH_MS);
      hub.close();
    },
  };
}
