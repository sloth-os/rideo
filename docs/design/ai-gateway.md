# AI gateway integration

Rideo never talks to an AI provider directly. It has two paths into
[mm-gateway](https://github.com/sloth-os/mm-gateway):

| Traffic | Path | Module |
|---|---|---|
| Image, video and music generation, speech and voices | **`@sloth-os/mm-gateway-ts` SDK**: `ImagesApi`, `VideosApi`, `MusicApi`, `AudioApi`, `MetaApi` | `server/src/gateway/gateway-client.ts` |
| Everything else: LLM text, vision judge, audio-visual model, speech-to-text, sound effects | **Gateway reverse proxy**: `{MM_GATEWAY_URL}/proxy/{domain}/{path}` | `server/src/gateway/proxy-client.ts`, `server/src/ai/*` |

Both use the gateway bearer key (`MM_GATEWAY_API_KEY`), except that proxies the studio registered itself are called
with the studio's own gateway key (below). Upstream credentials always stay in the gateway: either its operator
configured them, or an administrator typed an API key in Settings and Rideo registered it as a proxy account through
the gateway's management API ([provider endpoints and API keys](settings.md#provider-endpoints-and-api-keys)). No
request Rideo sends carries an upstream credential. The gateway's URL, keys, routing profile and models are set in
Settings or the environment ([settings](settings.md)).

## Without a gateway

`MM_GATEWAY_URL` has no default. Without it `GatewayClient` and `ProxyClient` refuse every call with
`gateway_not_configured` at once (no connection attempt, no timeout), the optional endpoints (speech-to-text,
embeddings, sound effects, the audio-visual model with its speaker check) and the dialogue voices are not configured,
and `JOB_GATEWAY`
(`shared/src/schemas/job.ts`) decides per job kind: `required` kinds are refused when queued, `optional` ones do
less (footage analysis keeps its rule-based suggestions, thumbnails are evenly spaced, reframing keeps the subject
centered, enhancement uses ffmpeg), `none` never call the gateway. See
[settings](settings.md#without-mm-gateway).

## SDK usage

The SDK is [`@sloth-os/mm-gateway-ts`](https://github.com/sloth-os/mm-gateway-ts), generated from the gateway's OpenAPI
contract by `typescript-axios`: typed requests and tasks, one class per API, CommonJS with declarations. It is pinned as a
git dependency (`github:sloth-os/mm-gateway-ts#<commit>`) and built by its own `prepare` script. `GatewayClient` owns one
`Configuration` (the gateway URL as `basePath`, the bearer key as `accessToken`) and one axios instance (a 120 s timeout,
the `User-Agent`, a direct connection like the proxy client's `fetch`) shared by `ImagesApi`, `VideosApi`, `MusicApi`,
`AudioApi` and `MetaApi`:

```ts
const client = new GatewayClient({ url, apiKey, routingProfile, pollMs, timeoutsSec, metrics, log });
await client.health();                                   // MetaApi.getHealth
await client.modelLimits('video');                       // MetaApi.listModelLimits (cached 5 min)
const task = await client.generateImage(req, { idempotencyKey, signal, metadata, onTask });
const task = await client.generateVideo(req, { idempotencyKey, signal, metadata, onTask });
const task = await client.generateMusic(req, { idempotencyKey, signal, metadata, onTask });
const task = await client.speak(req, { idempotencyKey, signal, metadata, onTask });          // POST /v1/audio
const voice = await client.designVoice(req, { idempotencyKey, signal, metadata, onTask });   // POST /v1/voices/designs
const voice = await client.cloneVoice(req, { idempotencyKey, signal, metadata, onTask });    // POST /v1/voices
const voices = await client.voices();                    // GET /v1/voices: the presets and this key's own
```

- Requests are plain objects in the gateway's snake_case wire format (`duration_seconds`,
  `negative_prompt`, …), built by the shared prompt compiler. Their types in `@rideo/shared`
  (`GatewayImageRequest`, `GatewayVideoRequest`, `GatewayMusicRequest`, `GatewaySpeechRequest`,
  `GatewayVoiceDesignRequest`, `GatewayVoiceCloneRequest`) are checked against the SDK's generated `ImageRequest`,
  `VideoRequest`, `MusicRequest`, `AudioRequest`, `VoiceDesignRequest` and `VoiceCloneRequest` when the server compiles,
  so a part role or a parameter the contract does not have fails the typecheck rather than a gateway `422`.
- `generate*` = `create*` (202 + task, `Idempotency-Key`) → poll `get*` until `status` is terminal,
  honouring `Retry-After`. Outputs are downloaded from the provider's URLs with up to three tries (a dropped
  connection, a `5xx` or a `429` from the file host); a download that still fails is a retryable `gateway_error`,
  so the job runs again instead of failing after the generation was paid for. The job's `AbortSignal` goes with every request: cancelling a job aborts the request in
  flight. The result is a normalized `GatewayTask {id, model, status, outputs[], usage, error}`, validated with zod.
- **A busy provider.** A `429` to `create*` says the provider is at its rate or concurrency limit and made no task:
  the call waits and asks again with the same `Idempotency-Key` (mm-gateway stores a key only with a created task),
  15 s, then doubling up to 60 s with jitter, or longer when the answer's `Retry-After` asks, for up to 10 minutes
  in all; each wait counts as `rideo_gateway_tasks_total{status="busy"}` and is logged (`the provider is busy;
  waiting to create the task`). The job keeps its lane slot while it waits, as the provider's limit is the real one.
  The ctaigw aggregator of the October 2026 demos limits Wan 3.0's concurrent tasks (`model_concurrency_limit`): with
  seven shots of the swimming pilot at once, four were turned away, and one failed all three runs of its job, 2 s and
  4 s apart. A provider still busy after a call's 10 minutes is not the job's failure either: the job is queued again
  for a minute (its lane free) and the run does not count against `maxAttempts` (`sparesAttempt`, as for a
  [paused endpoint](#outages)), its waiting reason in the jobs panel (`the provider is busy (…); the job waits for a
  free slot`), for as long as the provider has been busy without a break for under 3 hours (from its first `429`
  since a task it created); then a busy answer is an ordinary retryable failure again. On November 29–30, 2026 other
  clients of the same ctaigw account held Wan 3.0's four slots for 30 to 90 minutes at a time, so a take used up its
  three 10-minute runs and failed; the hiking film's reference turns waited out the same windows by asking again
  every minute. In the short polls of the tests (`pollMs` under a second) the 10 minutes, the minute and the 3 hours
  scale down with the poll.
- Errors: an HTTP problem (`application/problem+json`) becomes `GatewayHttpError {status, code, detail}`, no
  response at all (refused, reset, timed out) a `GatewayHttpError` without a status. Failed tasks become
  `GatewayTaskError {code, message}`. Both carry `retryable` (no response, 429 and 5xx, and the task codes
  `timeout`, `rate_limited`, `provider_unavailable`, `upstream_error`, `provider_timeout`, `internal_error`).
- **A refused output.** A provider's moderation sometimes refuses what it generated, not what it was asked: on the
  real-model CI run of October 28 Volcengine refused a cartoon panda's reference sheet with `400
  OutputImageSensitiveContentDetected`, and the job failed at once. A job's retry could not help: mm-gateway answers a
  reused `Idempotency-Key` with the task it stored, failed or not. So a task that fails with an output refusal
  (`OutputImageSensitiveContent`, `OutputVideoSensitiveContent`, "output … may contain sensitive/inappropriate …") is
  asked for again at once as a new task (`<key>:refused<n>`), with a different seed when the request pins one, up to
  two more times; each counts as `rideo_gateway_tasks_total{status="refused"}` and is logged (`the provider refused
  its own output; asking again`). A third refusal fails as `output_refused`, which the job does not retry. A refused
  input (the prompt or a reference image) is not asked again: it would be refused the same way.
- `routing.profile` is sent when `MM_GATEWAY_ROUTING_PROFILE` is set. `model` is sent when the project pins
  one; otherwise it is omitted and the gateway auto-routes by limits.
- Image and video requests ask for no visible watermark (`parameters.watermark: false` unless the request says
  otherwise): Rideo marks its own output ([provider watermarks](provenance.md#provider-watermarks)).
- `metadata` carries `{rideo_project, rideo_job, rideo_step}` for cross-system tracing.
- `enhance_prompt` (the provider's own prompt rewriting, Wan's `prompt_extend`) is sent only when
  `settings.generation.enhancePrompt` is set ([continuity](continuity.md#prompts-version-2)).
- Every finished task adds its output (images, seconds, characters spoken, voices made) and cost (`usage.cost` when the
  gateway reports one, else the price table) to the current job's usage, and to `rideo_gateway_task_seconds` and
  `rideo_gateway_usage_total`.
- Outputs arrive as `https://…` or `data:` URIs. `MediaStore.importUri()` downloads, hashes and stores them.
- A negative prompt the backend has no field for is merged into the prompt by mm-gateway (`d35ef17` on; older gateways drop it).
  So a still sends only what concerns a still, with no motion artefacts, and a video to a model that declares
  `supports_negative_prompt: false` (Wan 3.0) sends only what a person typed for the shot: its prompt's `Avoid:` line has the rest.
- A task's `routing.adjustments` says what the backend that served it could not carry as asked: `merged` into the prompt, `translated`
  to the nearest it takes, or `dropped` (mm-gateway `bca5bd9` on).
- Reference images go inline, as `data:` URIs. mm-gateway before f3ff138 forwards only an image part's `url` on its
  `volcengine` route, so **Seedream gets none of them, with no error**
  ([first-pass](first-pass.md#the-image-model-never-saw-its-references)): run f3ff138 or later. The video route forwards them
  either way.

### Video models

mm-gateway `f386ad6` on knows HappyWan (`happywan`, and `happywan-prime`, its faster version), the provider's model
after Wan 3.0 and HappyHorse 1.1; the ctaigw aggregator serves `happywan`. For the studio it is Wan 3.0
(`wan3.0-video-prime`) with more room, and four differences:

- **The same requests.** HappyWan takes Wan 3.x's native body: text, a first and last frame, or reference images,
  videos and audio to video, with sound unless it is switched off, from 2 to 45 s at 24 fps and up to 1080P, up to 50
  reference images. Frames and references are exclusive as for Wan 3.0, so a take animated from its frame and a
  [previz re-render](director-desk.md#previz-the-take-re-renders-the-staged-shot) are asked for the same way.
- **Videos by URL only.** A reference video (and the video an edit or an extension reads) must be an `http(s)` or OSS
  URL: up to 10 of mp4 or mov (H.264 or H.265), 2 to 45 s each and 45 s together, 24 to 60 fps, at most 200 MB each.
  Images (30 MB) and audio (15 MB) may come inline. The gateway passes a URL on as it is, so the studio sends a stored
  video as a [public link](public-links.md#videos-to-models) the provider fetches (`RIDEO_MODEL_VIDEO_LINKS`); a
  video sent inline is refused by the provider.
- **No seed, no negative prompt.** The gateway drops a take's seed, so a shot's variations are not reproducible, and
  merges a negative prompt into the prompt.
- **Its price.** Before mm-gateway `d58daef` the gateway had none for it, so its takes added nothing to a project's
  cost unless `RIDEO_PRICES` (Settings → Jobs → Model prices) gave one; from `d58daef` on the gateway prices it
  (1080P $0.20 a second, an input video's seconds too, [image models](#image-models)).

The gateway offers a model only when it is on its backend's model list (`models.video` in its management
configuration). A project chooses HappyWan with `settings.models.video: "happywan"`; a project on `auto` is routed to
whichever model on the list ranks first (`balanced`: live health first), so its takes could change models mid-film. Pin
the projects that must stay on Wan 3.0 before adding HappyWan to the list.

mm-gateway `0c45eeb` on, `parameters.operation` asks a model to `edit` the request's first video (as the prompt
says) or `extend` it (before or after, as the prompt says): HappyWan's `reference_task_type`. Only models whose
limits say `supports_video_edit` or `supports_video_extension` get one. A poll then reports the seconds made as
`usage.duration_seconds` and the seconds of input video read as `usage.input_duration_seconds`; HappyWan bills both.
Before it, a Wan 3.x or HappyWan task reported no duration at all. What one request per scene does for HappyWan's
continuity is in [multi-shot.md](multi-shot.md#happywan-the-scene-in-one-request-in-reference-mode-measured).

### Image models

The demo's frames come from Seedream 5.5. Its 68 requests of the storyboard tests (December 11, 2026,
[first-pass](first-pass.md#storyboards-at-8-december-11-2026)), read from the gateway's DEBUG log beside the
[BytePlus image generation API reference](https://docs.byteplus.com/en/docs/ModelArk/1541523):

- **As documented.** `model`, `prompt`, `image` (two to eight `data:image/jpeg;base64,…` or `data:image/png;…` URIs,
  lowercase format; 5.5 takes up to ten), `size` as `WxH` (the reference's second method: 1280x720, 2560x1440 and 3840x2160, all within
  921,600–8,294,400 pixels, 3840×2160 the largest 16:9) and `watermark: false` (the default is true). All 68 answered
  200 in 14–25 s with one image at exactly the size asked, `output_format: png` and `background: opaque`, and
  `usage` as documented: `input_images`, `generated_images: 1` and `output_tokens` = width × height / 256.
- **Fields sent as null.** The Ark SDK also sent `seed`, `guidance_scale`, `optimize_prompt`,
  `optimize_prompt_options`, `sequential_image_generation(_options)`, `tools`, `response_format`, `output_format` and
  `layer_decomposition` as JSON `null`, which the reference lists for no current Seedream or says 5.5 does not support;
  mm-gateway `d58daef` on sends only the fields that are set.
- **A name the catalogue did not know.** The aggregator calls the model `doubao-seedream-5.5`; the gateway's
  catalogue had only `doubao-seedream-5-5-261028`, so it reported permissive limits (no `max_input_images`) and no
  price for the name: the studio sent at most four images ([`DEFAULT_MAX_INPUT_IMAGES`](../../packages/shared/src/prompt/index.ts))
  and every image was ledgered as `unpriced` (cost 0). mm-gateway `d58daef` on knows the name as Seedream 5.5 (ten
  images, one output) and prices it from BytePlus's list: $0.008 an input image and, by the output's pixels, $0.020 up
  to 2,601,124 (1920×1080 fits), $0.035 up to 4,624,220 and $0.079 up to 8,294,400; another aggregator's name gets an
  entry with `catalog.models.<name>.same_as`. It prices HappyWan and Wan 3.0 from Alibaba's international list (720P
  $0.10 a second, 1080P $0.20 for HappyWan; an input video's seconds too) and settles a video's cost from the seconds
  it reports (`usage.cost_source: usage`). `RIDEO_PRICES` needs neither once the gateway reports `usage.cost`.
- **Prompt length.** The reference recommends at most 600 English words; the studio's frame prompts ran 832–1,172.
- **Transparency.** 5.5's `background` defaults to `auto`, so a PNG may come back with alpha when a prompt reads
  like a cut-out; none of the studio's images has (frames and references all RGB).
- **Rate.** 50 images a minute per account since December 5, 2026.

### Speech and voices

Dialogue voices ([dialogue](dialogue.md#the-speech-model)) are the gateway's strict modality: a field the contract
does not have, or a control the chosen model does not take, is refused with a `422` (`validation_error`) and nothing is
adapted. `SpeechClient` (`server/src/ai/speech.ts`) therefore chooses the model and the fields from the models' limits
(`speechModels`, `speechControls` in `@rideo/shared`, pure functions with unit tests) before it asks.

- **Two kinds of task.** Speech is an `audio.task` (`aud_…`) with one output: its audio, inline as a `data:` URI, its
  length and, when asked for and supported, its `words`. A designed or cloned voice is a `voice` (`voice_…`), which is
  made when its `status` is `succeeded` and may carry a `preview`; it has no `outputs`. Both are created with an
  `Idempotency-Key`, polled like the others and count as the modalities `audio` and `voice`, with one timeout
  (`RIDEO_GATEWAY_TIMEOUT_AUDIO_SEC`, 600 s: Fish Audio trains a clone before it can be used).
- **No watermark field** is sent (it is not in the contract); a synthetic voice is marked by the film it is in.
- **What is refused.**

| The gateway answers | Rideo |
|---|---|
| `404 task_not_found` for a voice, `403 forbidden` (another API key's voice) | `voice_missing`: the character needs a new voice |
| `422 validation_error` for a voice this model cannot speak, `404 model_not_found` (the model in Settings is gone) | the line is asked of the model that made the voice; if that is the same one, `gateway_error` |
| a task that `failed` (`generation_failed`, with no reason) | asked for again as a new task (`<key>:again<n>`) up to three times, 2 s, 10 s and 30 s later, each counted as `rideo_gateway_tasks_total{status="again"}` and logged; then `gateway_error` |
| a clone that is `verification_required` | `gateway_error` at once, saying that the provider wants the speaker verified: nobody can do that while a job waits |

- **Keys.** The gateway answers a key it knows with the task it made for it, and refuses the key with another request
  (`409 idempotency_conflict`). The fields of a line follow from limits and refusals that may differ when a job runs
  again, so a line's and a design's key ends with a digest of the request. A failure the gateway only remembers (a
  repeated key's task that is over at the first look, `Idempotency-Replayed: true`) is asked for again without the wait.

## Proxy usage (LLM, vision, STT, embeddings)

```ts
const res = await proxy.fetch(api, path, { method: 'POST', body, headers, signal });
// api = { domain, prefix } from the endpoint's API base URL (parseApiBase)
// → fetch(`${MM_GATEWAY_URL}/proxy/${api.domain}/${withPrefix(path, api.prefix)}`,
//         { headers: { authorization: `Bearer ${keyFor(api.domain)}` } })
```

`path` is the adapter's path with its API version (`v1/chat/completions`, `v1beta/models/…`); a base URL with a path
replaces that first segment (`https://ark.cn-beijing.volces.com/api/v3` → `api/v3/chat/completions`), a bare domain or a
URL without a path keeps it ([API base URL](settings.md#api-base-url)). `keyFor(domain)` is the studio's own gateway key
for the domains whose proxy it registered, else `MM_GATEWAY_API_KEY`. A call to a domain whose registration is still
running waits for it.

The sound library goes the same way: Freesound's search, sounds, similar sounds and packs are
`/proxy/freesound.org/apiv2/…` with the key in the proxy account's `authorization: Token <key>`; its previews are
public files, downloaded like gateway outputs ([Freesound](freesound.md#the-api-through-mm-gateway)).

### Proxies registered by the studio

When API keys are set in Settings, `GatewayProxies` (`server/src/gateway/proxy-sync.ts`) keeps the gateway's proxies
in step with them through the SDK's `ManagementApi` (`getManagementConfig`, `putManagementProxy`,
`deleteManagementProxy`, `putManagementKey`, `deleteManagementKey`, each with the revision in `If-Match`; a `412`
re-reads and re-plans, three times at most). The plan is a pure function of the gateway's (redacted) configuration and
the desired proxies, so it is unit-tested without a gateway; what it creates, keeps and removes is in
[registration in mm-gateway](settings.md#registration-in-mm-gateway). The management calls use the admin token
(`MM_GATEWAY_ADMIN_KEY`, else the gateway key), a 15 s timeout and a direct connection, and are never retried in a
loop: a failure is reported on the Settings page and retried at the next start, save or endpoint test.

`LlmClient` adapters speak the upstream's native API through the proxy:

| `RIDEO_LLM_PROVIDER` | Default proxy domain | Endpoint | JSON mode | Images | Video with sound (`omni`) |
|---|---|---|---|---|---|
| `openai` (and any OpenAI-compatible API) | `api.openai.com` | `v1/chat/completions` | `response_format: {type: "json_object"}` | `image_url` data URIs | `video_url` data URIs (`data:video/mp4;base64,…`) with `modalities: ["text"]`, as Qwen-Omni takes them |
| `gemini` | `generativelanguage.googleapis.com` | `v1beta/models/{model}:generateContent` | `generationConfig.responseMimeType: application/json` | `inline_data` | `inline_data` (`video/mp4`) |
| `anthropic` | `api.anthropic.com` | `v1/messages` (`anthropic-version: 2023-06-01`) | instructions + prefill `{` | `image` base64 blocks | – |

The **audio-visual model** (`omni`, [settings](settings.md)) is a model that watches a video and hears its sound in
one call (`qwen3.8-omni-flash` through an OpenAI-compatible API, Gemini). Videos go inline, encoded small: H.264 with
mono AAC, at most 7 MB (Qwen-Omni takes base64 under 10 MB). A five-second take at 360p is about 1,300 input tokens.
Calls with video or sound are metered as `vision`. Rideo asks it what is heard (`sound.check`, `feedback.listen`) and
who speaks (`voice.judge`, the [speaker check](dialogue.md#rules)), and leaves the picture to the vision model: watching
a long scene as one video, it reported cuts and jumps that no frame shows
([how a film is watched](feedback.md#how-a-film-is-watched)).

**Sound clips** (the speaker check's samples and take) go inline as well. Gemini takes them as `inline_data`. For
OpenAI-compatible APIs they are `input_audio` parts, whose `data` OpenAI documents as bare base64; Qwen-Omni answers that
with `400` (*The provided URL does not appear to be valid*) and wants a `data:audio/wav;base64,…` URI. So a call with
sound that is refused with a `400` is asked once more with the other form, and the adapter keeps the form its upstream
took. Measured on `qwen3.8-omni-flash` on December 22, 2026.

**Long calls.** OpenAI-compatible calls are streamed (`stream: true`, `stream_options: {include_usage: true}`; the
answer is the concatenated `delta.content` of the events, the usage comes with the last one). The upstream sends its
headers at once and tokens as they come, so no timeout that waits for headers ends a long answer: neither
mm-gateway's (600 s per read, including the wait for the headers) nor the HTTP client's (undici's 300 s). Writing the
outline and opening scenes of a ten-minute film took more than ten minutes through an overloaded proxy (October 2026
demo), and both cut it off. `RIDEO_LLM_TIMEOUT_SEC` (default 600 s) is how long a call may go without receiving
anything (the first byte, then between events); a streamed answer may take four times that in all. An upstream that
refuses `stream` (a 400 naming it) is asked again without it, and an answer that is not an event stream is read as
JSON. Gemini calls are streamed the same way (`streamGenerateContent?alt=sse`: the parts of every event joined, the
usage of the last; an upstream that answers `404` or `405` there is asked `generateContent` from then on), and so are
Anthropic calls (`stream: true`: the `text_delta`s joined, the input tokens of `message_start`, the output tokens of
`message_delta`; a 400 naming `stream` is asked again without it). An error event in any stream is a retryable
`llm_error`; keep-alives and lines that are not JSON are skipped. The proxy client opens
its connections without header or body timeouts of their own, so a call's timeout is the only one. A connection that
fails or a call that times out is a retryable `llm_error`: the job runs again (up to its `maxAttempts`). Other
proxied calls keep their own timeouts (speech-to-text 600 s, sound effects 120 s, voice isolation 900 s, embeddings
60 s).

Speech-to-text (optional, used by footage analysis): OpenAI-style
`POST /proxy/{RIDEO_STT_PROXY_DOMAIN}/v1/audio/transcriptions` (multipart, `response_format=verbose_json`,
`timestamp_granularities[]` `word` and `segment`: the words' timings drive transcript editing,
[editor](editor.md#transcript-editing)). When unset, analysis runs without a transcript.

Embeddings (optional, used by [media search](search.md)): OpenAI-style `POST /proxy/{RIDEO_EMBEDDINGS_PROXY_DOMAIN}/v1/embeddings`
`{model, input: string[]}` in batches of 64, validated and put back in input order. When unset, search ranks by words.

### Reasoning

Checks and captions, made for every attempt of every shot, answer without reasoning
(`REASONING_OFF_TASKS`: `consistency.judge`, `sound.check`, `voice.judge`, `frame.caption`): OpenAI-compatible calls
send `enable_thinking: false` (Qwen's switch), Gemini calls `thinkingConfig.thinkingBudget: 0`; Anthropic models do
not reason unless asked. An upstream that refuses the field (a 400 naming it) is asked again without it, and that
adapter never sends it again (the same for every optional field). Writing, planning and feedback keep the model's
reasoning. Measured on 16 frames of the panda demo through the same proxy (12 that had passed, 4 with a human girl, a
stand-in panda or a cast member who should not be there), `qwen3.8-max` judged the same pass or fail for every frame
with and without reasoning and caught all four bad ones; without it a call took 8.6 s instead of 57.1 s (median) and
wrote 231 tokens instead of 2,304. Its scores run higher without reasoning (identity mostly 0.95–1.0 instead of
0.85–0.9), so a threshold near the top would separate less. `RIDEO_CHECK_REASONING=model` keeps the model's default.
The staging check (`frame.reconcile`) keeps its reasoning: without it (fp36) a scene's sheet took about five minutes
instead of fifteen, but the same eight frozen scenes scored 0.3 lower, seven of eight worse
([first pass](first-pass.md#a-scene-drawn-on-one-sheet)). A project caps it instead (`consistency.stagingReasoning`
`short`, new projects' default): the call asks for at most 2,048 tokens of reasoning, `enable_thinking: true` with
`thinking_budget` on OpenAI-compatible calls (Qwen's fields) and `thinkingConfig.thinkingBudget` on Gemini, and an
upstream that refuses the field is asked again without it, as above. On 24 frames the capped check decided as a full
reading does, in 56 s a reading instead of 174 s ([first pass](first-pass.md#the-staging-checks-reasoning-capped)).
The log line of a capped call (`LLM task completed`) names its `reasoningBudget`.

**Room for the reasoning.** A model that reasons may count its reasoning against the call's token limit, and
`qwen3.8-max` began to on November 12, 2026, through both of the studio's providers. A storyboard review asks for an
answer of at most 8,000 tokens. That day most of its answers came back cut: a JSON array left open, or no JSON at all
when the reasoning used the whole limit. Their repairs were cut too, and jobs failed after three attempts. The
real-model suite's shot planner, which named no limit, answered twice without JSON. The same review asked for 32,000
tokens finished all three of its answers in 8,368 to 11,804 tokens, 6,117 to 9,645 of them reasoning (fp84). On
November 8 the same reviews had written about 11,000 tokens each under the same 8,000 and none was cut. So a call that may reason asks for its answer's limit plus
room for its reasoning (`outputLimit`). That room is twice the budget when one caps the reasoning (the staging check's
2,048 becomes 4,096, since a capped model overruns its budget a little), else 24,000 tokens. The total is at most
`RIDEO_LLM_MAX_OUTPUT_TOKENS` (32,000) but never less than the answer's own limit, and a task that names no limit
counts as 8,000. A model picked for the 3D-Editor, in Settings or by a project (the
[previz's blocking](previz.md#the-blocking)), may write up to 64,000 (`DESK_MODEL_MAX_OUTPUT_TOKENS`): kimi-k3.1-pro ignores a reasoning budget (`reasoning_effort`
did not shorten it either; some of its routes refuse `thinking_budget` with a `temperature` other than 1, which is
then dropped) and reasoned about 31,000 tokens on one scene, so a ceiling of 32,000 cut its answer. A call without reasoning asks for its answer's limit alone. OpenAI-compatible calls send the result
as `max_tokens` and Gemini as `maxOutputTokens`. Anthropic's models do not reason unless asked, so they keep the
answer's limit. An answer the limit ended (`finish_reason: length`, Gemini's `MAX_TOKENS`, Anthropic's `max_tokens`)
is logged (`LLM answer cut at its token limit`, with the task, the limit and the usage) and counted in
`rideo_llm_cut_answers_total{task}`; the repair then asks again, as for any invalid answer. The settings dialog's
connection test asks without reasoning, so its 16 tokens are the answer's. The same day ctaigw also stopped honouring
`enable_thinking: false` and `thinking_budget` for `qwen3.8-max`: in the real-model suite the identity checks reasoned
(46 to 141 s and up to 5,463 tokens a call, against 6 to 12 s and about 300 tokens on November 10) and the staging check
went past its 2,048 tokens (7,144 to 10,396). newapi, the demo server's provider, still answers checks without
reasoning (a sound check: 59 to 65 tokens in 4 to 6 s).

### Refusals

A provider's moderation sometimes refuses a harmless answer (`data_inspection_failed`, "output data may
contain inappropriate content", or a `content_filter` finish): DashScope ended a footage analysis of a test pattern
that way. A refused call is made once more at temperature 0; a second refusal fails as `llm_refused` (not retried by
the job). Both count as `rideo_llm_calls_total{status="refused"}`.

### Outages

The newapi proxy of the October 2026 demos answered `503 system cpu overloaded` to every model for long stretches.
Each job kept trying on its own: four calls per run of a task, and three runs 2 s and 4 s apart, so a writing job
failed within a minute (a failed `clip.plan` skipped its scene, a failed `screenplay.extend` stopped the batch).
Rideo now pauses an endpoint that keeps failing and lets its jobs wait for it:

| Rule | Value |
|---|---|
| Endpoint | the proxy domain and the model (`newapi.example.org/qwen3.8-max`): one overloaded model does not pause the others |
| A failure | a call turned away for load (`429`, `500`, `502`, `503`, `529`), a timeout or a connection that failed; any other answer (even a `400`) counts as answered |
| Paused | after 6 failures in a row, for `RIDEO_LLM_PAUSE_SEC` (30 s; 0 turns pausing off), doubling after every failure that follows a pause, up to 5 min |
| While paused | calls are not made: the call fails at once as a retryable `llm_error` that says so ("…/qwen3.8-max is paused after 6 failed calls in a row; next try in 25 s") |
| After a pause | the endpoint takes calls again; the first answer ends the outage (logged `LLM endpoint answering again`), the first failure pauses it again for twice as long. No call waits for a probe, so a long streamed answer holds nobody up |
| Jobs | a job that failed on a paused endpoint is queued again for when the pause ends, and that run does not count against its `maxAttempts`; after an hour of pauses in a row it does, so a dead endpoint still fails its jobs. The jobs panel shows why a job waits |
| Checks | a judge or sound check on a paused endpoint fails at once, so the take stays unverified and the video lane goes on; the batch judges unverified takes again at its end ([re-checking](character-consistency.md#re-checking-unverified-takes)) |

Any job retry also waits as long as the provider's last `Retry-After` asked (up to 10 min) when that is longer than
its own backoff. `rideo_llm_paused{endpoint}` is 1 from an endpoint's first pause until it answers again, `rideo_llm_pauses_total{endpoint}`
counts the pauses and `rideo_llm_calls_total{status="paused"}` the calls not made.

**Fallbacks.** A pause only waits. When the swimming film's scene reviews ran on October 28 the newapi proxy answered
`502` to the judge and the listener alike: both endpoints paused, two of five fixed takes stayed unverified and did
not count as fixed. Each family of calls may have a fallback endpoint on another provider (Settings: *Text model,
fallback*, *Vision, fallback*, *Audio-visual model, fallback*; [endpoints](settings.md#endpoints)):

| Family | Its calls | Fallback |
|---|---|---|
| writing | text tasks (the text model) | `llmFallback` |
| judging | tasks with images (vision) | `visionFallback` (its provider and base URL come from the text fallback when left empty) |
| listening | tasks with video or sound (the audio-visual model) | `omniFallback` (likewise from the vision fallback; a model is required) |
| directing | the 3D-Editor's blocking, when it has a model of its own | the text model |

A call goes to its family's fallback when its endpoint is paused, or when the endpoint turned it away for load or
failed to answer after its own retries; the fallback has a pause of its own. When both are paused the call fails as
before and the job waits. A task whose first answer was invalid is repaired on the endpoint that gave it. Calls the
fallback takes count as `rideo_llm_fallbacks_total{task}` and are logged (`LLM call sent to the fallback endpoint`);
the job's usage names the model that answered.

## Enhancement

Upscaling and frame interpolation of exports ([finishing](finishing.md#enhancement-upscale-and-frame-interpolation))
are video requests through the SDK to a model whose limits say `supports_upscale` /
`supports_frame_interpolation` (`max_fps`): the rendered part as a `reference_video`, the delivery's `dimensions`
and `fps`. Without such a model Rideo uses ffmpeg and says so on the export.

## Segmentation

*Remove the background* ([editor](editor.md#segmentation-masks-remove-the-background)) is a video request through the
SDK to a model whose limits say `supports_segmentation` (`settings.models.segment`, `auto` picks the first): the
item's source range as a `reference_video` and a prompt naming the subject; the model returns a matte of the same
frames. Without such a model the request fails with `segmentation_unavailable`.

## Performance

Performance takes ([performance](performance.md)) are video requests through the SDK to a model whose limits say
`supports_performance` (`settings.models.performance`, `auto` picks the first): the shot's first frame as
`first_frame`, the performance (normalized to H.264 and AAC, trimmed to the shot) as `reference_video`, and the shot's
prompt with the performance phrase. Without such a model they fail with `performance_unavailable`.

## Sound effects

Sound effects ([post audio](post-audio.md#effects-from-action-lines)) are not a gateway media modality, so they go
through the proxy: ElevenLabs sound generation,
`POST /proxy/{RIDEO_SFX_PROXY_DOMAIN}/v1/sound-generation?output_format=mp3_44100_128`
`{text, duration_seconds (0.5–22), prompt_influence: 0.4, model_id}` → MP3 (`server/src/ai/sfx.ts`). Outcomes are
counted in `rideo_post_audio_total{op="sfx"}`; failures are `gateway_error` (retryable on 429 and 5xx).

Voice isolation ([audio editing](audio-editing.md#voice-isolation)) uses the same endpoint: ElevenLabs Voice Isolator,
`POST /proxy/{RIDEO_SFX_PROXY_DOMAIN}/v1/audio-isolation` (multipart: `audio` as MP3, `file_format=other`) → the voice
as audio, counted in `rideo_post_audio_total{op="isolate"}`.

## Structured tasks

Every LLM use is a **task** with an id, a zod output schema, a system prompt and a user-content builder
(`server/src/ai/tasks.ts`). The first line of every system prompt is a machine-readable marker
(`rideo-task: <id>`), which is also how the mock gateway recognizes the task.

| Task | Input | Output (validated) |
|---|---|---|
| `media.describe` | user images + video keyframes | `{summary, style, setting, people[{label, description, identity}]}` |
| `screenplay.generate` | prompt, attachment descriptions, target/pilot length, language, aspect; the project's characters and places when it has any (`existing`: name, role and a one-line look; kind, name and aliases), whose names the writer keeps ([continuity](continuity.md#storytelling)) | `{title, logline, synopsis, genre, tone, style, characters[], locations[], props[], outline[], scenes[]}` (scenes name their `location` and `props`) |
| `screenplay.extend` | story so far (summaries), cast, outline beats to write, the project's characters and places (`existing`) | `{scenes[], locations[], props[]}` (only the places and props the story did not have) |
| `clip.plan` | scene (with its location and props), cast, style, video model limits | `{shots[]}` (each with the `props` visible in it) |
| `character.describe` | one photo | `{identity, summary, wardrobe[]}` |
| `consistency.judge` | references per character (and per element when `judgeElements`), the scene reference frame (quality checks), candidate frames | `{frames[{index, characters[{characterId, present, identityScore, outfitScore, issues}], elements?[{elementId, present, score, issues}], physics?{score, issues}, continuity?{score, issues}}]}` ([quality checks](continuity.md#quality-checks-in-the-gate)) |
| `footage.analyze` | probe stats, scenes, silences, thumbnails, transcript | `{summary, suggestions[]}` |
| `score.plan` | the film (title, genre, tone, style), the direction, the cues (length, scene, dialogue or not) | `{cues[{index, prompt, bpm?}]}` ([post audio](post-audio.md)) |
| `reframe.focus` | three frames of a take, its shot and cast | `{frames[{index, x, y}]}` (the subject's centre, [finishing](finishing.md#auto-reframe-and-cut-downs)) |
| `thumbnail.pick` | candidate frames of an export, the title, how many | `{picks[{index, reason}]}` best first |
| `dialogue.translate` | the target language, the film (title, logline, tone), the cast names, the scene and its lines | `{lines[{key, text}]}` ([localization](localization.md#translation)) |
| `sfx.plan` | the takes of the cut (length, description, action, location), `maxPerShot` | `{effects[{shot, description, at, durationSec, kind}]}` |
| `frame.caption` | one frame (512 px wide), what it is from, who and what its source shows (with how they look), the cast | `{caption}` (≤ 300 characters, [search](search.md#the-index)) |
| `brief.adapt` | the brief, the target length, `VIDEO_MODEL_FACTS` | `{moments: [{asked, why, filmed}], prompt}`: the brief with what the video model renders badly in a filmable form ([first pass](first-pass.md#the-brief-adapted-for-the-video-model)) |
| `reference.check` | a reference as drawn (768 px), the views drawn before it (512 px), the subject (identity and outfit, or description) and the view | `{matches, issues}`: whether it shows the subject as described and as the earlier views ([first pass](first-pass.md#references-that-match-their-subject)) |
| `frame.reconcile` | a take's first frame (1024 px), the shot as planned (description, action, end state, camera, length), who is in it with how they look | `{description, action, conflicts}`: the shot's text as the frame shows it ([first pass](first-pass.md#the-video-reads-its-first-frame)) |
| `sound.check` | the shot (description, action, its lines with each speaker's voice), the cast's voices, whether takes may carry music, and the take as a video with its sound (360p) | `{speech[{text, speaker, voice, lipSync?}], music, sounds[], score, issues[]}` ([quality checks](continuity.md#quality-checks-in-the-gate)) |
| `feedback.scene` | the film, one scene with its neighbours, the cast, every shot with its take's reports, the signals inside the scene, a strip of three frames per shot | `{scores{dimension: 0–10}, summary, strengths[], issues[{shot, dimension, severity, title, detail, at}], recommendations[{shot?, dimension, priority, title, detail, action?}]}` ([feedback](feedback.md#how-a-film-is-watched)) |
| `feedback.listen` | the same input, and the scene as a video with its sound (the audio-visual model) | `{scores{dialogue, sound}, summary, issues[{shot?, time?, dimension, …}], recommendations[…], transcript[{time, speaker, text}]}`, dialogue and sound only |
| `sound.review` | a sound design (intent, layers and values, the parameters it may change with their ranges), the shot under it, and the sound in its clip as a video with the cut's soundtrack (the audio-visual model) | `{scores{fit, sync, realism, mix}, summary, issues[{at, title, detail}], edits[{layer, param, value, reason}]}` ([sound design](sound-design.md#review-by-the-audio-visual-model-and-re-edit)) |
| `feedback.film` | the project (logline, synopsis, outline), every scene's scores, summary and issues, the signals, the run's numbers | `{scores, summary, strengths[], recommendations[{dimension, priority, title, detail, scenes[], action?}], lessons[{area, title, detail}]}` |

`runTask()`:

1. Build messages, call the adapter in JSON mode (temperature 0.7 for writing, 0 for judging). A call the provider
   turns away for load (`429`, `500`, `502`, `503`, `529`, or a dropped connection) is made again up to 3 times,
   waiting 2 s, 4 s, then 8 s, with jitter, or longer when the answer's `Retry-After` asks (up to 60 s). Timeouts,
   `504`, other answers, and mm-gateway's own problems that are not about load (`provider_not_configured`,
   `forbidden`, …; its `rate_limited`, `provider_unavailable`, `upstream_error`, `generation_service_error` (its 502
   when the proxied API fails) and `internal_error` are) are not
   repeated here; a timeout or a connection that failed otherwise becomes a retryable `llm_error`, so the job runs
   again. Each retry is logged (`LLM call turned away; retrying`, with the
   task, status and wait) and counted in `rideo_llm_retries_total{task,status}`; a judge that still fails leaves the
   take unverified (R9). While an endpoint is [paused](#outages) the call is not made at all.
2. Extract JSON: strip code fences, then take the outermost object. Schemas are lenient where models drift: the
   judge's verdicts may name a character instead of giving its id, and stray strings in its lists are dropped. An
   answer that is a bare array where an object is asked for is read as that object when it holds one (`[{…}]`), or
   as the object's only list when the schema has exactly one (`[{"index":0,…}]` for `{"frames":[…]}`): qwen4-max
   answered the consistency judge of one hiking-film frame that way twice in a row (November 30, 2026), and the frame
   stayed unverified. A judged frame numbered `frameIndex` is read by that number, and a frame with no number by its
   place in the list: on December 11, 2026 qwen4-max answered the judge of three hiking-film takes with bare arrays
   of `{"frameIndex":0,…}` frames, both pandas seen at 0.95, in the answer and again in its repair, and the takes
   stayed unverified and blocked their scenes' approval until overridden.
3. Validate with zod. If validation fails, make **one repair call** with the validation errors and the
   previous output. A review must also give every score it is asked for (`REQUIRED_SCORES`: the picture's eight
   dimensions for `feedback.scene` and `feedback.film`; the stage's dimensions for `screenplay.review`, `cast.review`
   and `storyboard.review`). The lenient schema keeps the scores it can read and drops
   the rest (a null or an empty string is no score, never a 0), so an answer without one is invalid and repaired, never
   judged on what is left. In fp56 two answers'
   picture scores came back unreadable, and a scene was scored 8 on its sound alone.
4. If it still fails, raise `llm_invalid_output` (retryable at the job level). Both failures are logged with the
   first 600 characters of the answer (`LLM output invalid, repairing` at info, `… after its repair` at warn), so the
   shape a model gave can be read from the logs.

Latency, model, token usage (when reported) and the task id are logged per call, and counted in
`rideo_llm_calls_total{task,status}`, `rideo_llm_call_seconds{task,model}` and `rideo_llm_tokens_total{task,model,direction}`;
inside a job they are added to its usage ([observability](observability.md#usage-ledger)). With prompt version 2,
`screenplay.generate`, `screenplay.extend` and `clip.plan` get the dialogue level and the continuity inputs of
[continuity](continuity.md).

## Mock gateway

`packages/mock-gateway` implements the public mm-gateway contract that Rideo uses. Its responses are
validated against the gateway's `openapi.json` in contract tests. It powers the integration and e2e suites
and the offline demo (`npm run dev:demo`).

| Surface | Behaviour |
|---|---|
| `GET /health`, `/v1/models`, `/v1/models/limits` | `mock-image-v1` (image-to-image, ≤4 input images), `mock-video-v1` (2–10 s, first/last frame, reference images, audio and video), `mock-video-lite-v1` (no last frame, no reference audio or video), `mock-multishot-v1` (`max_shots: 4`, 2–20 s; [multi-shot](multi-shot.md)), `mock-wan3-v1` (Wan 3.0's limits: 2–30 s, `max_shots: 8`, frames exclusive with references, no negative prompt), `mock-enhance-v1` (upscale and frame interpolation of a reference video; [finishing](finishing.md)), `mock-segment-v1` (`supports_segmentation`: an ellipse matte of the reference video; [editor](editor.md#segmentation-masks-remove-the-background)), `mock-lipsync-v1`, `mock-music-v1`, `mock-speech-v1` (designs and clones voices, a seed, a language, word times) and `mock-speech-lite-v1` (preset voices with `instructions`) |
| `POST /v1/audio`, `/v1/voices`, `/v1/voices/designs`, `GET /v1/voices` + `GET …/{id}` | The same lifecycle for speech and voices, as strict as the gateway; a repeated key gets the answer of its creation again, with `Idempotency-Replayed: true` ([dialogue](dialogue.md#mock-gateway)). |
| `POST /v1/images`, `/v1/videos`, `/v1/music` + `GET …/{id}` | Real async lifecycle (`pending → running → succeeded`, `Retry-After`, `Idempotency-Key` replay and 409 on body mismatch, `ETag`/`304`). Produces real media: PNGs (pngjs), H.264 MP4 via ffmpeg (a first frame, when given, is animated with a slow zoom), WAV/MP3 tones. |
| `/proxy/{domain}/{path}` | OpenAI, Gemini and Anthropic request/response shapes. It routes on the `rideo-task:` marker and returns deterministic JSON derived from the input (`settings.test` answers `OK`). Sound clips are strict about their form as the upstreams are: a model named `qwen…omni` takes them as data URIs only, any other as bare base64 (`400` otherwise). `GET …/models` lists the mock's models. A domain registered through the management API is served like the real gateway: only to keys its tags allow (`403` otherwise), with the first account's id in `x-mm-gateway-proxy-account`; other domains are open, or refused with `404` with `MOCK_GATEWAY_STRICT_PROXIES=1`. |
| `/v1/management/config`, `/v1/management/proxies/{domain}`, `/v1/management/keys/{id}` | The management subset Rideo uses, behind `MOCK_GATEWAY_MANAGEMENT_KEY`: the redacted configuration with its revision (`ETag`), proxies and keys created, replaced and deleted with `If-Match` (`428` without, `412` when stale), `[redacted]` values kept from the stored ones. Tests read the stored credentials from `gw.management`. |
| `POST /proxy/*/v1/audio/transcriptions` | segments sized to the audio duration (every other line with filler words) and their word timings (`words`) |
| `POST /proxy/*/v1/sound-generation` | a pink-noise burst of `duration_seconds` (MP3) |
| `POST /proxy/*/v1/audio-isolation` | the upload band-limited to 200–4,000 Hz and 25 ms late (MP3), so tests hear what isolation removed and prove the alignment |

**Deterministic consistency model.** Each character name maps to a *signature colour*. Mock reference sheets
paint that colour into a marker band. Mock keyframes and videos copy the marker bands of the reference
images they receive, as a real model copies identity. The mock judge decodes the PNG frames and checks the
bands. `MOCK_FLAKY_EVERY=n` drops the bands from every n-th generation, so tests can prove that the gate
retries and recovers. `overloadChat(n)` makes the next n chat calls through the proxy answer
`503 system cpu overloaded`, as an overloaded upstream does, so tests can prove that LLM calls are made again.
Chat answers count their reasoning against `max_tokens`, as `qwen3.8-max` does ([reasoning](#reasoning)): a call that
names a limit gets `limit − reasoning` tokens of answer, and a longer answer is cut (`finish_reason: length`). The
reasoning is none with `enable_thinking: false`, else `thinking_budget`, else 9,000 tokens. A call without a limit is
answered whole, and `counters.lastMaxTokens[task]` records each task's limit.
`holdChat(marker)` holds every chat call that mentions the marker (a task's `rideo-task: <id>` line) until its
`release()`, as a model still answering does, and `held()` counts the calls it holds, so tests can change documents
while a review is waiting for its model. `metadata.mock_fail: "<code>"` fails a task with that code. `refuseOutputs(n)` fails the next n image or video tasks as a provider's moderation refusing its output does (`provider_error`, `OutputImageSensitiveContentDetected`).

**The mock writer keeps the project's names** as the real one is told to (`existing`,
[continuity](continuity.md#storytelling)): in `screenplay.generate` the project's first two characters (by role) lead
the cast under their exact names and roles, stock characters fill it to two under first names none of them has, and the
scenes are set among the project's locations and props first, under their names; neither task introduces again a
place or prop the project has (by name or alias). Without `existing` its answers are as before.
