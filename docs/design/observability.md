# Observability

What it costs, how long it takes, how good it is and how it feels to use: a studio that makes films out of hundreds
of paid generations needs all four answered from data, per project and for the whole studio. Rideo answers them with
structured **logs**, Prometheus **metrics**, a **usage ledger** per project, the **insights** page and **telemetry**
from the studio in the browser. [Feedback](feedback.md) adds the quality of the finished film and the retrospective of
each project.

## Logs

JSON (pino). Every line of a request carries `reqId`; every line of a job carries `jobId`, `projectId` and `kind`;
gateway calls carry the gateway task id; exports, feedback and editor jobs add their ids. Errors carry their stable
`code` ([errors](../api/rest.md)). A request that takes longer than 2 s logs `slow request` with its route, status,
time and the storage operations it made (count and time), so a per-request storage lookup shows in the logs rather
than in a demo. Once it serves, the studio logs `Rideo is ready` with `url`, the address to open in a browser
(`RIDEO_PUBLIC_URL`; by default `http://localhost:<port>` and the base path), `listen`, where it answers on the machine
itself, its base path, the storage mode (with the WebDAV URL) and the gateway. Under a subpath it warns at start when
the path of `RIDEO_PUBLIC_URL` is not used as the base path (with the reason and what can serve the studio under it),
and at most once every 10 minutes when a request that carries `X-Forwarded-Prefix` has a path under the configured
base path or under the header's own (unless that one starts with one of the studio's own paths), which a proxy that
keeps the prefix and sends the header causes; that line names the base, which base it is and the method, never the
rest of the path or the query ([subpath](subpath.md#upgrading-from-an-earlier-version)).
A request's URL is logged without its secrets: the secret of a review link (`/api/review/prj_….rev_….…`) and of a
[public link](public-links.md) (`/api/links/prj_….lnk_….…/name`) and the value of a `token=` query parameter (media
elements of a studio with a token) are cut to `…`.

## Usage ledger

Every gateway task and every language, vision and speech call is **usage**, attributed to the job that made it. The
job queue runs each handler inside an async context (`AsyncLocalStorage`) holding the job's usage; `GatewayClient`
and `LlmTasks` add to whatever usage is current, so no handler passes it along. Calls outside a job (a search query,
a settings test) are counted under the studio only.

```ts
type Usage = {
  llmCalls: number; llmRetries: number; tokensIn: number; tokensOut: number;
  images: number; videoSeconds: number; videoCount: number; musicSeconds: number;
  ttsCharacters: number;    // characters of dialogue spoken, and read by the previews of designed voices
  costUsd: number;          // what is priced
  unpriced: number;         // usage items without a price
  discardedVideoSeconds: number; discardedCostUsd: number;   // attempts the gate threw away
  byModel: Record<string, { modality: 'text' | 'vision' | 'image' | 'video' | 'music' | 'speech';
                            calls: number; seconds: number; units: number; costUsd: number }>;
};
```

- **The job** keeps its own usage (`job.usage`, in its record).
- **The project** keeps the sum in `.rideo/usage.json` beside the job records: totals, `byKind` (jobs, outcomes, run
  and queue seconds, cost) and `byModel`. It is written behind the jobs (at most every 5 s, one write at a time) and
  read when the project loads. A read that fails is made again (three tries); a ledger that still cannot be read is
  left alone (no write goes over it) and the job keeps its own usage. A file that reads as missing is read once more
  (slow WebDAV servers answer false `404`s), and a ledger that is really missing, broken, or behind the project's
  finished jobs in the job store (the last seven days of records, loaded when the studio starts; the check waits for
  that load, at most two minutes) is rebuilt from those jobs and written again. In the panda demo a studio reload under load read the ledger as missing and the
  next write replaced $50 of history with a fresh one; the jobs still held all of it.
- **The studio** counts it in metrics (below).

**Prices.** A gateway task that reports its cost (`usage.cost`, from the provider or the gateway's estimate) is
counted at that cost. Otherwise the price table `RIDEO_PRICES` (Settings → Limits; JSON, per model id) prices it:

```json
{ "doubao-seedream-5.0-pro": { "image": 0.03 },
  "wan3.0-video-prime": { "videoSecond": 0.1 },
  "qwen3.8-max": { "inputMTokens": 0.8, "outputMTokens": 3.2 } }
```

Keys: `image`, `videoSecond`, `musicSecond`, `request`, `inputMTokens`, `outputMTokens`, `character` (speech; a designed
or cloned voice counts the characters its preview reads). Usage of a model without a price is counted (seconds, images,
tokens, characters) and marked unpriced, never guessed.

**Waste.** A video attempt that fails the gate and is not the take that is kept counts as discarded (its seconds and
cost), as does a take replaced by a regeneration: the cost of quality, which the retrospective reports.

## Metrics

`GET /metrics` (Prometheus text format, behind the studio's authentication).

| Metric | Type | Labels | What |
|---|---|---|---|
| `rideo_jobs_total` | counter | `kind`, `status` | jobs finished |
| `rideo_job_duration_seconds` | histogram | `kind` | run time |
| `rideo_job_wait_seconds` | histogram | `kind` | from queued to the first start (lane wait) |
| `rideo_lane_jobs` | gauge | `lane`, `state` (`running`, `waiting`) | jobs per lane now |
| `rideo_gateway_tasks_total` | counter | `modality` (`image`, `video`, `music`, `audio`, `voice`), `status` | gateway tasks |
| `rideo_gateway_task_seconds` | histogram | `modality`, `model` | create to terminal |
| `rideo_gateway_usage_total` | counter | `modality`, `model`, `unit` (`images`, `video_seconds`, `music_seconds`, `audio_characters`, `voices`) | generated output |
| `rideo_llm_calls_total` | counter | `task`, `status` | structured tasks |
| `rideo_llm_call_seconds` | histogram | `task`, `model` | one task, repairs and retries included |
| `rideo_llm_tokens_total` | counter | `task`, `model`, `direction` (`in`, `out`) | tokens reported by the provider |
| `rideo_llm_retries_total` | counter | `task`, `status` | calls made again after 429/5xx |
| `rideo_llm_cut_answers_total` | counter | `task` | answers the upstream's token limit ended ([reasoning](ai-gateway.md#reasoning)) |
| `rideo_llm_paused` | gauge | `endpoint` | 1 while a model endpoint is paused after failing calls in a row ([outages](ai-gateway.md#outages)) |
| `rideo_llm_pauses_total` | counter | `endpoint` | times an endpoint was paused (a failed probe pauses it again) |
| `rideo_cost_usd_total` | counter | `modality`, `model` | estimated cost of priced usage |
| `rideo_usage_unpriced_total` | counter | `modality`, `model` | usage items without a price |
| `rideo_shot_step_seconds` | histogram | `step` (`keyframe`, `video`, `verify`) | where a shot's time goes: the keyframe with its judge calls, the video task and its download, the checks |
| `rideo_take_attempts` | histogram | `stage` (`keyframe`, `video`) | attempts until a take passed (or ran out) |
| `rideo_consistency_checks_total` | counter | `result` | identity gate outcomes |
| `rideo_consistency_score` | histogram | – | judge scores of video attempts |
| `rideo_quality_checks_total` | counter | `check` (`temporal`, `physics`, `sound`), `result` | [quality checks](continuity.md#quality-checks-in-the-gate) |
| `rideo_sequence_splits_total` | counter | `cut` (`detected`, `aligned`, `planned`) | Multi-shot renders split at the cuts found, partly at them, or at the plan's times ([multi-shot](multi-shot.md#splitting-and-verification)) |
| `rideo_sequence_segments_total` | counter | `outcome` (`passed`, `failed`) | [multi-shot](multi-shot.md#splitting-and-verification) |
| `rideo_feedback_total` | counter | `outcome` | [feedback](feedback.md) runs |
| `rideo_feedback_score` | histogram | `dimension` | film scores 0–10 |
| `rideo_feedback_spread` | histogram | `dimension` | how far a sampled feedback's answers were apart on each film score ([feedback](feedback.md#watched-more-than-once)) |
| `rideo_master_takes_total` | counter | `outcome` (`cut`, `whole`) | master takes made, cut by windows or left whole ([coverage](coverage.md#observability)) |
| `rideo_coverage_shots_total` | counter | `framing` (`whole`, `window`, `push`, `fallback`) | shots cut from a master take |
| `rideo_coverage_cut_figures_total` | counter | – | cut takes whose frame still cuts a figure |
| `rideo_coverage_recuts_total` | counter | `outcome` (`cut`, `refused`) | shots cut again from their master |
| `rideo_feedback_recommendations_total` | counter | `action`, `outcome` | applied and dismissed recommendations |
| `rideo_ai_reviews_total` | counter | `stage`, `outcome` (`passed`, `failed`, `error`) | [AI reviews](ai-review.md) of the screenplay, the cast, the storyboard and the cut |
| `rideo_ai_review_score` | histogram | `stage` | overall review scores 0–10 |
| `rideo_ai_review_rounds` | histogram | `stage` | reviews a stage needed before it stopped |
| `rideo_ai_review_recommendations_total` | counter | `stage`, `action`, `outcome` (`applied`, `dismissed`, `auto`, `stale`) | review recommendations |
| `rideo_take_watches_total` | counter | `model` (`vision`, `omni`), `result` (`passed`, `failed`, `error`) | takes [watched whole](ai-review.md#takes-watched-whole) |
| `rideo_brief_adaptations_total` | counter | `outcome` (`adapted`, `unchanged`, `error`) | briefs read for the video model before they are written ([first pass](first-pass.md#the-brief-adapted-for-the-video-model)) |
| `rideo_reference_checks_total` | counter | `kind` (`character`, `element`), `outcome` (`matched`, `mismatched`, `error`) | cast references checked as they are drawn ([first pass](first-pass.md#references-that-match-their-subject)) |
| `rideo_frame_reconciles_total` | counter | `source` (`storyboard`, `keyframe`), `outcome` (`agreed`, `adjusted`, `redraw`, `error`) | first frames read before a video starts from them ([first pass](first-pass.md#the-video-reads-its-first-frame)) |
| `rideo_frame_edits_total` | counter | `source` (`storyboard`, `keyframe`) | Frames corrected by an edit of the frame instead of drawn again ([frames that follow their shot](design/first-pass.md#frames-that-follow-their-shot)) |
| `rideo_take_watch_score` | histogram | – | overall scores 0–10 of takes watched whole |
| `rideo_clip_review_watched_total` | counter | `watched` (`video`, `frames`) | scene reviews by what the vision model watched |
| `rideo_autopilot_approvals_total` | counter | `step` (`cast`, `resources`, `frames`, `clip`, `pilot`, `production`, `cut`) | approvals autopilot made after a passing review |
| `rideo_desk_state_saves_total` | counter | `outcome` (`saved`, `unchanged`, `conflict`, `refused`) | desk states sent to the server for the [director's desk](director-desk.md#the-desk-state) (`conflict`: a `412`, the stored state not the one the `PUT`'s `If-Match` or `If-None-Match` named, logged as `desk state conflict`; `refused`: too large, another format or version, without its headers, not `application/octet-stream`, an `X-Desk-State-Units` header that does not parse; every body reaches the service as a stream, so every refusal is counted and logged as `desk state refused`, none answered by the framework). A clip naming a state whose file cannot be read (the `503` of `GET …/desk-state`) is logged as `desk state unreadable` (warn) with the file's path and the error |
| `rideo_desk_briefs_total` | counter | – | briefs of the [director's desk](director-desk.md#the-brief) served (REST and MCP) |
| `rideo_freesound_total` | counter | `op` (`search`, `sound`, `similar`, `pack`, `preview`, `import`, `place`), `outcome` (`ok`, `cached`, `error`, `rate_limited`, `unavailable`, `refused`) | calls and actions of [Freesound](freesound.md#observability) |
| `rideo_library_total` | counter | `event`, `kind` | operations of the [studio library](library.md#observability): items and versions published, saves, uses, updates, links, pins, detaches, archives, conflicts and refusals |
| `rideo_library_bytes_total` | counter | `op` (`upload`, `from_project`, `to_project`) | bytes written to the library and copied into projects |
| `rideo_library_apply_seconds` | histogram | `op` (`save`, `apply`) | how long a Save to library or an apply took |
| `rideo_library_items` | gauge | `kind` | items in the studio library |
| `rideo_http_request_seconds` | histogram | `method`, `route` (the route pattern), `status` (class: `2xx`…) | REST latency |
| `rideo_storage_seconds` | histogram | `op` | WebDAV operations, buckets up to 300 s (uploads to slow cloud drives) |
| `rideo_storage_ops_per_request` | histogram | – | storage operations one request made |
| `rideo_web_vitals_seconds` | histogram | `metric` (`lcp`, `fcp`, `ttfb`, `inp`) | page experience in the studio |
| `rideo_web_cls` | histogram | – | layout shift |
| `rideo_web_timing_seconds` | histogram | `op` (`project_load`, `editor_ready`, `first_frame`, `export_chunk`) | studio operations people wait for |
| `rideo_web_errors_total` | counter | `kind` (`error`, `rejection`, `api`) | errors in the studio |

The metrics that were already there (watermark, storage retries, work tree, live sessions, accounts, push, search,
brand, recipes, performance, masks, interchange, review, editor jobs, commits, C2PA, dialogue, storyboard, voices,
finishing, localization, post audio, settings, workspaces, project files, public links) keep their names; each
design page lists its own.

## Insights

`GET /api/projects/:id/insights` (MCP `project_insights`) answers what the project's run looked like, from the usage
ledger, the job records of the last seven days and the documents:

```ts
type Insights = {
  usage: ProjectUsage;                                   // the ledger
  jobs: { kind: string; count: number; succeeded: number; failed: number; cancelled: number;
          p50Sec: number | null; p90Sec: number | null; waitP50Sec: number | null; errors: Record<string, number> }[];
  takes: { total: number; passed: number; failed: number; unverified: number; overridden: number;
           firstTry: number; qualityFailed: number; meanAttempts: number | null };
  characters: { characterId: string; name: string; checks: number; failures: number }[];
  stages: { stage: string; at: string }[];               // gate approvals, in order
  feedback: { exportId: string; createdAt: string; overall: number | null;
              scores: Record<string, number | null> }[];  // newest first
  retrospective: Feedback['retrospective'];              // of the newest feedback
};
```

The **Insights** view of a project (next to History) shows it in four cards: **Cost** (estimated total, per minute of
film, by model and by job kind, waste, unpriced usage), **Time** (per job kind: median and slowest runs, queue waits,
failures with their errors), **Quality** (first-try pass rate, attempts, unverified and overridden takes, quality
failures, the characters who fail most, feedback scores across exports) and **Improvements** (the newest
retrospective). It is a projection of data the studio already has: no new documents, refreshed when jobs end.

## Telemetry from the studio

The studio sends what only the browser knows to `POST /api/telemetry`
`{events: [{kind: 'vital' | 'timing' | 'error', name, value, route?}]}` (at most 50 events per request, validated,
names from fixed lists, no content of projects or people): Core Web Vitals (`PerformanceObserver`: LCP, FCP, TTFB,
CLS, and the slowest interaction as INP), timings of the waits people notice (a project's first load, the editor
ready, the first decoded frame, each export chunk) and error counts (uncaught errors, rejected promises, API errors by
status class). Events are batched and sent every 15 s and when the page is hidden (`fetch` with `keepalive`, its
`204` read to the end so that the browser does not report the request as cancelled). They
become the `rideo_web_*` metrics and, at debug level, log lines. `RIDEO_TELEMETRY=off` turns the endpoint (404) and
the client off.

## What to watch

| Question | Where |
|---|---|
| Is the studio slow for people? | `rideo_http_request_seconds`, `rideo_web_vitals_seconds`, `rideo_web_timing_seconds`, slow-request logs |
| Where does a film's time go? | Insights → Time; `rideo_shot_step_seconds`, `rideo_job_wait_seconds`, `rideo_lane_jobs` |
| What does a film cost, and what is wasted? | Insights → Cost; `rideo_cost_usd_total`, `rideo_gateway_usage_total`, waste in the ledger |
| Is quality getting better? | Insights → Quality; `rideo_take_attempts`, `rideo_consistency_score`, `rideo_quality_checks_total`, `rideo_feedback_score` |
| Is a provider struggling? | `rideo_llm_retries_total`, `rideo_llm_cut_answers_total`, `rideo_llm_paused`, `rideo_llm_pauses_total`, `rideo_gateway_tasks_total{status}`, `rideo_gateway_task_seconds` |
| What should change next time? | the retrospective of each project's feedback, and [improvements](../improvements.md) |
