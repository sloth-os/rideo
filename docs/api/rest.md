# REST API

Base path `/api`. JSON in and out, except uploads (multipart) and media (bytes). Who is calling
([accounts](../design/accounts.md)): without accounts, the configured user (`RIDEO_USER_ID`, `RIDEO_USER_NAME`),
with `Authorization: Bearer <RIDEO_API_TOKEN>` when that is set; with accounts (`RIDEO_OIDC_ISSUER`), a signed-in
person (the `rideo_session` cookie), an agent token (`Bearer rdo_…`, acting on behalf of its owner) or the studio
token. Every route except `/api/health`, `/api/ready`, `/api/auth/*`, the guest routes of review links
(`/api/review/*`, where the link's token is the access), public links (`/api/links/*`, likewise) and file uploads
to `/api/watermark/detect` (the public detection tool) needs one (401). Project routes also need a permission of the caller's role in the
project (`project.read` for reads, `project.edit` for writes, `project.approve` for approvals, `project.manage` for
settings, access and branches; `project.comment` for review comments and decisions): 403 `forbidden` otherwise, and
the project list only shows readable projects. A project route whose `:id` is not a project id (`prj_…`) answers 422
`validation_error` to every caller, before any permission is asked.

Errors are RFC 9457 problem details (`application/problem+json`) with a stable `code`:

```json
{ "type": "urn:rideo:problem:character_not_locked", "title": "Character Not Locked", "status": 409,
  "detail": "Mira must be locked before shots that include her can be generated.",
  "code": "character_not_locked", "errors": [] }
```

| Code | Status | Meaning |
|---|---|---|
| `validation_error` | 422 | body, params or document failed schema validation (`errors[]` lists the issues) |
| `not_found` | 404 | project, document, job, commit, … |
| `conflict` | 409 | concurrent modification, duplicate name, branch in use |
| `character_not_locked` | 409 | R1 precondition |
| `character_locked` | 409 | R2: edit a locked character |
| `element_not_locked` | 409 | E1 precondition: a shot's location or prop is not locked ([elements](../design/elements.md)) |
| `element_locked` | 409 | E2: edit a locked element |
| `voice_not_locked` | 409 | V1 precondition: a speaker of the shot has no locked voice ([dialogue](../design/dialogue.md)) |
| `voice_locked` | 409 | V2: change a locked voice |
| `voice_missing` | 409 | mm-gateway does not have a character's voice any more, or another API key made it: design or clone it again ([dialogue](../design/dialogue.md#the-speech-model)) |
| `board_unapprovable` | 409 | approving a storyboard frame that is missing, failed, stale or outdated ([storyboard](../design/storyboard.md)) |
| `tts_unavailable` | 422 | voices or TTS dialogue on a server without a speech model (`RIDEO_TTS_MODEL`), or cloning with models that cannot clone |
| `localization_incomplete` | 409 | a language variant or translated subtitles while a line of the cut has no current translation, or (dubbed) a speaking take has no current dub |
| `sfx_unavailable` | 422 | sound effects without a sound-effects provider on the server (`RIDEO_SFX_PROVIDER`) |
| `segmentation_unavailable` | 422 | Remove the background without a segmentation model on the gateway (`supports_segmentation`), or with `settings.models.segment: "off"` ([editor](../design/editor.md#segmentation-masks-remove-the-background)) |
| `consistency_gate` | 409 | R7: approval or export blocked by unverified, failed or stale takes |
| `gate_unmet` | 409 | workflow gate requirements not satisfied (`errors[]` lists them) |
| `timeline_op_invalid` | 422 | a timeline op failed (`errors[0].opIndex`) |
| `gateway_error` | 502 | mm-gateway returned an error |
| `llm_invalid_output` | 502 | the LLM output failed validation after repair |
| `storage_error` | 503 | the WebDAV backend failed |
| `desk_state_conflict` | 412 | a desk state `PUT` whose `If-Match` or `If-None-Match` does not name the stored state ([the desk state](../design/director-desk.md#when-rideo-stores-it)) |
| `library_conflict` | 412 | a library item's `If-Match` that is not its revision, or a new version whose `basedOn` is not the item's latest (`errors: [{latest}]`) ([the library](../design/library.md#versions-and-revisions)) |
| `lease_lost` | 409 | an editor job is no longer leased to this session (expired, cancelled or reassigned) |
| `consent_required` | 422 | an uploaded reference or voice sample of a real person lacks its consent record ([provenance](../design/provenance.md#consent-records)) |
| `unauthorized` | 401 | not signed in, or a missing, wrong, revoked or expired token |
| `forbidden` | 403 | the caller's role in the project does not allow it, or an admin-only route |
| `setting_locked` | 409 | a setting set in the environment cannot be changed in Settings ([settings](../design/settings.md#surfaces)) |
| `gateway_not_configured` | 409 | work that needs mm-gateway while none is configured ([without mm-gateway](../design/settings.md#without-mm-gateway)) |
| `storage_offline` | 503 | the project is kept in a browser that has no tab open (retryable; [browser storage](../design/browser-storage.md#routing-on-the-server)) |
| `coverage_no_master` | 409 | cutting a shot again whose take was not cut from a master take, or whose master is no longer kept ([coverage](../design/coverage.md#cutting-a-shot-again)) |
| `coverage_cuts_a_figure` | 422 | a recut whose window cuts a figure, without `force` (`errors[]` names the figures) |
| `feedback_stale` | 409 | a feedback recommendation whose shot or scene no longer exists, or that was already applied or dismissed ([feedback](../design/feedback.md#actions)) |

Under a subpath every path below starts with the base path, e.g. `/rideo/api/projects` ([subpath](../design/subpath.md)).
When projects live in browsers, the app names its browser on every call with `x-rideo-workspace: ws_…` (and `?ws=` on
media URLs); see [browser storage](../design/browser-storage.md#routing-on-the-server).

## System

| Method | Path | Result |
|---|---|---|
| GET | `/api/health` | `{status: "ok", version, instanceId}` |
| GET | `/api/ready` | `{status, checks: {storage, gateway, ffmpeg, llm}}` |
| GET | `/api/config` | public config: brand, `basePath`, `theme`, features (`mcp`, `gateway`, `ai`, `storage`, `embeddedDav`, `judge`, `stt`, `omni`, …), defaults, model catalogue from the gateway (empty without one), `llm` (null without a gateway) |
| GET | `/metrics` | Prometheus text |

## Settings

Administrators only: the studio principal (no accounts, or the studio token) and studio admins; never agent tokens
(403). See [settings](../design/settings.md#surfaces).

| Method | Path | Body | Result |
|---|---|---|---|
| GET | `/api/settings` | – | `SettingsView`: `{fields: {<ENV_NAME>: {value, source, locked, set}}, storage, gateway, endpoints: {<endpoint>: {on, provider, url, domain, model, key, keyFrom, proxy, detail}}, gatewayModels: {tts: {on, model, state, models, detail}}, proxySync: {status, at, code, detail}, updatedAt, updatedBy, error, runningJobs}`; secrets (gateway keys and every API key among them) have `value: null` |
| PUT | `/api/settings` | `{values: {<ENV_NAME>: string \| null}}` | the new view with `{applied, changed}`; applied at once (the studio's services reload, then the API keys are registered in mm-gateway, waited for up to 20 s); `409 setting_locked`, `422 validation_error` with `errors[{path: <ENV_NAME>, message}]`, or 422 when the studio could not start with them (rolled back) |
| POST | `/api/settings/test` | `{target: "webdav" \| "gateway", values}` | `{ok, detail, models?}`; nothing is saved |
| POST | `/api/settings/test` | `{target: "llm" \| "vision" \| "omni" \| "desk" \| "stt" \| "embeddings" \| "sfx" \| "soundLibrary" \| "llmFallback" \| "visionFallback" \| "omniFallback"}` | `{ok, detail, latencyMs}`: the smallest real call to that endpoint through the gateway proxy, with the saved settings ([endpoint tests](../design/settings.md#endpoint-status-and-tests)) |
| POST | `/api/settings/test` | `{target: "tts"}` | `{ok, detail, latencyMs}`: one word spoken by the dialogue voices' model through the gateway's speech API, and what that model can do ([gateway models](../design/settings.md#gateway-models)) |

## Browser storage

See [browser storage](../design/browser-storage.md#the-protocol).

| Method | Path | Body / headers | Result |
|---|---|---|---|
| GET | `/api/workspace/transfers/:id` | – | the bytes of a write the server sent to this browser (once) |
| PUT | `/api/workspace/transfers/:id` | the bytes of a read (`application/octet-stream`), `x-rideo-size`, `x-rideo-range: start-end` | `204` |
| GET | `/api/workspace/projects/:projectId` | – | `{elsewhere}`: whether the server knows the id in another browser or its data directory (before a browser imports a project file by itself) |

## Accounts

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/auth/me` | – | `{mode: "none" \| "token" \| "oidc", provider, user, token, admin}` |
| GET | `/api/auth/login` | `?returnTo&login_hint` | 302 to the identity provider (PKCE) |
| GET | `/api/auth/callback` | `?code&state` | sets the session cookie, 302 to `returnTo` (or `/login?error=`) |
| POST | `/api/auth/logout` | – | ends the session |
| GET | `/api/projects/:id/access` | – | `{visibility, members[{userId, role, name, email}], invites, open, role}` |
| PUT | `/api/projects/:id/access` | `{visibility?, members?[{email, role}]}` | the same; people who never signed in are invited (`project.manage`) |
| GET | `/api/users` | – | people (admins) |
| PATCH | `/api/users/:id` | `{studioRole?, disabled?}` | the person (admins) |
| GET | `/api/tokens` | – | the caller's agent tokens (admins: all), without secrets |
| POST | `/api/tokens` | `{name, role, projectIds?, expiresInDays?}` | `201 {token, secret}` (signed-in people only; the secret is shown once) |
| DELETE | `/api/tokens/:id` | – | the token, revoked |
| GET | `/api/audit` | `?since&until&projectId&actor&type&limit` | audit events, newest first (admins; directors with their `projectId`) |

## Search

[Semantic media search](../design/search.md): takes, footage, stills and references by what they show.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/projects/:id/search` | `q` (1–500 characters), `kinds?` (`take,resource,reference`), `limit?` (1–100, default 24) | `{query, mode: semantic \| words, results[{source, media, at, caption, names, score, label}], indexed, pending}` |
| GET | `/api/projects/:id/search/status` | – | `{mode, indexed, pending, failed, files, updatedAt, usedAt, job}` |
| POST | `/api/projects/:id/search/index` | – | `202 {job}` (`search.index`; one per project at a time, `project.edit`) |

## Brand kits

[Brand kits](../design/brand-kits.md): the studio's kits, their files, and a project's brand.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/brand-kits` | – | the kits |
| POST | `/api/brand-kits` | `{name, colors?, bug?, lowerThirds?}` | `201` the kit |
| PATCH | `/api/brand-kits/:id` | the same, partial | the kit (its author or an admin) |
| DELETE | `/api/brand-kits/:id` | – | `204`, with its files |
| PUT | `/api/brand-kits/:id/files/:slot` | multipart `file`; `slot`: `title_font`, `body_font`, `logo`, `intro`, `outro` | the kit; `422` for a file that is not a font (signature), an image or a video (probe), or a bumper over 30 s |
| GET | `/api/brand-kits/:id/files/:file` | – | the file, with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox` (a file opened as a page runs nothing) |
| PUT | `/api/projects/:id/brand` | `{kitId \| null}` | `{brand}`: the kit applied (its files copied into the project's media), or removed (`project.manage`) |

Exports take `bug` (`POST /exports`, default: the brand's `bug.enabled`) to draw the brand bug.

## Library

[The studio library](../design/library.md): characters, elements, resources and 3D units shared by the studio's
projects, in versions. Reading needs any authenticated caller; publishing (creating items, adding versions, saving
from a project) a signed-in person, the studio token or an unscoped editor token; changing an item its owner or an
admin.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/library/items` | `kinds?` (comma-separated: `character`, `element`, `resource`, `desk-set`, `desk-prop`, `desk-figure`), `kind?`, `tag?`, `q?`, `archived?` (`true`/`false`, default `false`; `true` lists archived items too), `sort?` (`updated`, `name`), `limit?` (1–200, default 100), `cursor?` | `{items, next}`: summaries (no history; `versions`, and for 3D units the current version's `unit: {sha256, bytes, format, formatVersion, actorKind, heightM, dimensionsM?}`) |
| POST | `/api/library/items` | multipart: `meta` (JSON, first: `{kind, name, description?, tags?, note?, unit?: {format, formatVersion, meta}, resource?: {kind, role, name, notes?, probe?}}`), `payload`, `thumbnail?` (PNG, ≤ 64 KiB, ≤ 256 px) | `201 {item, version, unchanged: false}` with `ETag: "r<rev>"` (3D units and resources; `403` before the parts are read for a caller who may not publish; `413` for a part over its limit: a unit over 32 MiB, a thumbnail over 64 KiB, `meta` over 32 KiB; `422` for parts out of order, bad `meta`, a unit file that is not one or not of the item's kind, an image resource whose bytes are not a PNG, JPEG, WebP, GIF, BMP or TIFF, a video or an audio resource whose part type is not one type of its kind once its parameters are dropped (a list such as `video/mp4, text/html`, another kind's type; `reason: payload`), a thumbnail that is not a PNG of at most 256 px); a video or an audio resource is kept under its type without parameters |
| GET | `/api/library/items/:itemId` | – | the item with its history, `ETag: "r<rev>"` |
| PATCH | `/api/library/items/:itemId` | `{name?, description?, tags?, current?, archived?}`, `If-Match?` | the item with its new `ETag` (its owner or an admin); `412 library_conflict` with the current `ETag` |
| POST | `/api/library/items/:itemId/versions` | multipart as above, `meta.basedOn?`; `If-Match?` | `201 {item, version}`, or `200 {item, version, unchanged: true}` for the current version's bytes; `403` (a caller who may not publish) and `404` (no such item) before the parts are read; `412 library_conflict` (a stale `If-Match`: `errors: [{rev, latest}]` and the current `ETag`; `basedOn` not the latest: `errors: [{latest}]`) |
| GET | `/api/library/items/:itemId/versions/:version` | – | the version's manifest (`ETag` its digest) |
| GET | `/api/library/items/:itemId/versions/:version/files/:sha256` | `Range`, `If-None-Match` | the file (`206` for a range, `416` past its end, `304`; `HEAD` answers the headers), `ETag` its sha256, `Cache-Control: private, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`; `404` when the version names no such file |
| GET | `/api/library/items/:itemId/uses` | – | `{incomplete, projects: [{projectId, title, role, uses: [{itemId, version, via, entity?, clips?, approved?}]}]}`: the projects the caller may read that use it |
| GET | `/api/projects/:id/library` | – | `{links, behind}`: the project's library links and 3D pins, each `current`, `behind`, `ahead` or `missing` |
| POST | `/api/projects/:id/library/save` | `{entity: {kind, id}, itemId?, newItem?, name?, description?, tags?, note?, basedOn?, acknowledgeConsent?}` | `201` (`200` when unchanged) `{item, version, unchanged, commit}`: a new version of `itemId` or of the item the entity is linked to, a new item when it has no link or with `newItem: true` (which wins over `itemId`); `404` for an `itemId` that is not there; `consent_required` for a real person without `acknowledgeConsent`; `422` (`reason: payload`) for a resource the library would not take as an upload (an image that is not a raster picture, a video or an audio file without one type of its kind); an image is saved under the type of its bytes, and the project's resource takes that type in the same commit |
| POST | `/api/projects/:id/library/apply` | `{itemId, version?, target?: {kind, id}, relock?, replacePin?, acknowledgeConsent?, dryRun?}` | `{plan, applied, entity, commit}`: Use in project, update, link or pin; `409 conflict` (`exists`, `name`, `pinned`; an archived item), `403` when the plan lists approved clips and the caller is no director, `consent_required` for a real person without `acknowledgeConsent`, `character_locked`, `element_locked`, `voice_locked`; `dryRun` answers the plan without asking for either |
| POST | `/api/projects/:id/library/detach` | `{target: {kind, id}, what: "library" \| "deskUnit"}` | `{entity, commit}` |

## Agents

[Agents](../design/agents.md): recipes, variations of many shots, casting every voice.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/recipes` | – | built-in and studio recipes |
| POST | `/api/recipes` | `{name, description?, params?, steps}` | `201` the recipe (validated against the MCP tools); `422` for a step that is `recipe_run`, a library tool but `library_status`, a tool that takes no `projectId`, or a step whose `projectId` is left out or written out rather than `{{projectId}}` (a recipe acts only on the project it runs in; one a parameter fills in is checked when it runs) |
| DELETE | `/api/recipes/:id` | – | `204`; built-ins `403`, others' recipes `403` unless admin |
| POST | `/api/projects/:id/recipes/:recipeId/run` | `{params}` | `202 Job` (`recipe.run`); the caller needs the strongest permission of its steps; `422` for a recipe saved before with a step recipes may not use, or a step whose `projectId`, with the parameters filled in, is not this project |
| POST | `/api/projects/:id/clips/:clipId/variations` | `{shotIds?, count: 2–4}` | `202 Job[]` (`shot.generate`, one per new take) |
| POST | `/api/projects/:id/voices/cast` | `{characterIds?, pick?, lock?}` | `202 Job` (`voices.cast`; `tts_unavailable` without TTS) |

## Interchange

[NLE interchange](../design/interchange.md): the cut (or the animatic) as a file for Premiere, Resolve, Final Cut Pro
or Avid, its clips pointing at the originals on WebDAV.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/projects/:id/interchange.otio` | `?mediaBase&source=timeline\|animatic` | OpenTimelineIO (`Timeline.1` JSON), as a download |
| GET | `/api/projects/:id/interchange.fcpxml` | the same | FCPXML 1.10 |
| GET | `/api/projects/:id/interchange.xml` | the same | Final Cut Pro 7 XML (`xmeml` 5) for Premiere Pro and Resolve |
| GET | `/api/projects/:id/interchange.edl` | the same | CMX 3600 EDL of the picture |
| POST | `/api/projects/:id/interchange/import` | an `.otio` file (multipart `file`) or the OTIO JSON | `{clips, unresolved[{name, url}], skipped[], commit}`; the cut is replaced in one commit (`project.edit`) |

`mediaBase` is the WebDAV root as the editing machine sees it (a URL, or a mounted path such as
`/Volumes/dav/rideo`, which becomes a `file://` URL); the default is `features.interchange.mediaBase` of
`GET /api/config`. An empty cut is `409 conflict`; a file that is not an OTIO timeline, or whose clips are none of the
project's media, is `422 validation_error`.

## Review

[Review and approvals](../design/review.md): comments are `comments/<id>.json` and reviews `reviews/<id>.json`
documents, so they are also in `state`, history and live updates.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/projects/:id/comments` | `?status=open\|resolved&target=take:<clipId>:<shotId>:<takeId>\|export:<exportId>` | threads, oldest first |
| POST | `/api/projects/:id/comments` | `{target, at?, annotation?: {shapes}, body}` | `201` the thread; `@` mentions of members notify them (`project.comment`) |
| POST | `/api/projects/:id/comments/:cid/replies` | `{body}` | `201` the thread (`project.comment`) |
| PATCH | `/api/projects/:id/comments/:cid` | `{status: "open" \| "resolved"}` | the thread; reviewers resolve their own threads, editors any |
| GET | `/api/projects/:id/reviews` | – | reviews, newest first |
| POST | `/api/projects/:id/reviews` | `{title, target: {kind: "export", exportId} \| {kind: "clip", clipId}, gate?, required?, link?: {expiresInDays?}}` | `201 {review, url}`: the share link's URL, once (`project.approve`) |
| POST | `/api/projects/:id/reviews/:rid/decisions` | `{decision: "approve" \| "changes", note?}` | the review; an approved review for a gate approves the gate when it can (`project.comment`) |
| DELETE | `/api/projects/:id/reviews/:rid/link` | – | the review, its link revoked (`project.approve`) |
| GET | `/api/review/:token` | – | guests: `{projectId, project: {title}, review (without its link), items[{key, label, target, media}], comments}` |
| GET, HEAD | `/api/review/:token/media/*` | `Range` | guests: the review's videos and posters only (the same headers as project media) |
| POST | `/api/review/:token/comments` | `{name, target, at?, annotation?, body}` | guests: `201` the thread, on what the review shows |
| POST | `/api/review/:token/comments/:cid/replies` | `{name, body}` | guests: `201` the thread |
| POST | `/api/review/:token/decisions` | `{name, decision, note?}` | guests: the review |
| GET | `/api/notifications` | `?limit` | `{notifications, unread}` of the caller, newest first |
| POST | `/api/notifications/read` | `{ids?}` | `{unread}`; all when `ids` is left out |

## Inbox and Web Push

[The installable app](../design/pwa.md): what waits for the caller across projects, and notifications on their devices.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/inbox` | – | `{approvals[{project, stage, gate}], reviews[{project, review}], jobs[{project, job, canCancel}], agents[{project, commit}], waiting}` |
| GET | `/api/push/key` | – | `{publicKey}`: the VAPID key devices subscribe with |
| GET | `/api/push/subscriptions` | – | `{endpoints}`: the caller's devices |
| POST | `/api/push/subscriptions` | `{endpoint, keys: {p256dh, auth}}` | `201`; `422` for an endpoint that is not https |
| DELETE | `/api/push/subscriptions` | `{endpoint}` | `204` |

An unknown, malformed, wrong, revoked or expired review token is `404 not_found`; a guest comment on anything the
review does not show is `403 forbidden`.

## Public links

[Public links](../design/public-links.md): a URL to one file of a project, `links/<id>.json`.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/projects/:id/links` | – | links, newest first, without their hash |
| POST | `/api/projects/:id/links` | `{target: {kind: "take", clipId, shotId, takeId} \| {kind: "resource", resourceId} \| {kind: "export", exportId}, expiresInDays?}` | `201 {link, url}`: the URL, once (`project.manage`); `404` for a target without a file |
| DELETE | `/api/projects/:id/links/:linkId` | – | the link, revoked (`project.manage`) |
| GET, HEAD | `/api/links/:token/:name` | `Range` | public: the link's file (`200`, or `206` for a range), `cache-control: no-store` |

A malformed token, an unknown project or link, a wrong secret, another name, a revoked or expired link and a file the
storage no longer has are all `404 not_found`.

## Projects and documents

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/projects` | – | `ProjectSummary[]` |
| POST | `/api/projects` | `{kind, title, brief?: {prompt}, settings?}` | `201 Project` |
| GET | `/api/projects/:id/state` | – | `{seq, head, docs, jobs, workflow, syncIssues}` |
| PATCH | `/api/projects/:id` | `{title?, brief?, settings?}` (deep merge) | `Project` |
| DELETE | `/api/projects/:id` | – | `204` (moved to `/rideo/trash/` and removed for good 7 days later, [maintenance](../design/storage-webdav.md#maintenance); in a browser, to its trash, emptied after 7 days; on a WebDAV server that cannot move a folder to another folder, as OpenList on some cloud drives, renamed where it is to `projects/<id>.trashed-<time>`, which Rideo does not list) |
| GET | `/api/projects/:id/export` | – | the project file (`application/x-tar`, `<title>.rideo`, streamed) ([project files](../design/browser-storage.md#project-files-export-and-import)) |
| POST | `/api/projects/import` | the project file (`application/octet-stream`), `?mode=new\|replace\|copy` | `201 {id, title, kind, mode, files, skipped}`; `409 conflict` when the project is already here and no mode says what to do |
| POST | `/api/projects/:id/sync` | `{discardInvalid?}` | WebDAV sync report |
| GET | `/api/projects/:id/docs/*path` | `?at=<commit>` | document |
| GET, HEAD | `/api/projects/:id/media/*path` | `Range` supported | bytes, with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox` (a file opened as a page runs nothing); `HEAD` gives the length without the bytes |
| POST | `/api/projects/:id/uploads` | multipart `file`, optional `poster` (JPEG) and `meta` JSON `{probe, kind?, role?, name?}` (`probe`: `ProbeSchema`, made by the browser) | `Resource`: `ready` with a probe; otherwise `processing` + a `media.process` editor job; a `.cube` file is a `lut` resource (`application/x-cube`, validated: `422` when it is not a 3D LUT) |
| POST | `/api/projects/:id/resources` | `{uri, kind?, role?, name?}` | `Resource` (`processing` + `media.process` editor job for audio/video) |

## Workflow

| Method | Path | Body | Result |
|---|---|---|---|
| GET | `/api/projects/:id/workflow` | – | `WorkflowEvaluation` |
| POST | `/api/projects/:id/workflow/approve` | `{gate}` | evaluation, or `gate_unmet` |
| POST | `/api/projects/:id/workflow/reopen` | `{stage}` | evaluation |

## Story and cast

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/projects/:id/screenplay/generate` | `{prompt?, attachmentResourceIds?}` | `Job` |
| PATCH | `/api/projects/:id/screenplay` | `{fields?, upsertScenes?, removeSceneIds?, outline?}`; header `X-Rideo-Coalesce: <key>` for typing sessions | `Screenplay` |
| POST | `/api/projects/:id/screenplay/extend` | `{beats?}` | `Job` |
| POST | `/api/projects/:id/screenplay/import` | multipart `file` (+ `replace`), or `{uri, replace?}`, or `{text, format?: "fountain" \| "fdx" \| "pdf", replace?}` | `{title, scenes, characters, elements, durationSec}` (`conflict` when a screenplay exists without `replace`) |
| POST | `/api/projects/:id/characters` | `{name, role?, summary?, identity?, wardrobe?}` | `Character` |
| PATCH | `/api/projects/:id/characters/:cid` | character fields, `voice: {description}` | `Character` (`character_locked` / `voice_locked` while locked) |
| DELETE | `/api/projects/:id/characters/:cid` | – | `204` |
| POST | `/api/projects/:id/characters/:cid/references/generate` | `{views?}` | `Job` |
| POST | `/api/projects/:id/characters/:cid/references` | multipart `file` + `view` + `consent` (JSON), or `{uri, view?, consent}`; `consent: {depictsRealPerson, subject?, grantedBy?, grantedAt?, scope?, evidence?}` | `Character` (`consent_required` when a real person lacks subject, grantor or date) |
| PATCH | `/api/projects/:id/characters/:cid/references/:rid` | `{approved}` | `Character` |
| DELETE | `/api/projects/:id/characters/:cid/references/:rid` | – | `Character` |
| POST | `/api/projects/:id/characters/:cid/describe` | `{resourceId, consent}` (the photo becomes an uploaded reference) | `Job` |
| POST | `/api/projects/:id/characters/:cid/lock` / `unlock` | – | `Character` |
| POST | `/api/projects/:id/characters/:cid/voice/design` | – | `Job` (`voice.design`: three previews in `voice.candidates`) |
| POST | `/api/projects/:id/characters/:cid/voice/select` | `{candidateId}` | `Character` |
| POST | `/api/projects/:id/characters/:cid/voice/clone` | multipart `file` + `consent` (JSON), or `{uri, consent}` | `Character` (`consent_required`, `tts_unavailable`) |
| POST | `/api/projects/:id/characters/:cid/voice/lock` / `unlock` | – | `Character` (`voice_locked` for changes while locked) |
| POST | `/api/projects/:id/music` | `{prompt, durationSec?, instrumental?}` | `Job` |

## Elements (locations, props, styles)

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/projects/:id/elements` | `{kind, name, description?, aliases?}` | `Element` |
| PATCH | `/api/projects/:id/elements/:eid` | `{name?, description?, aliases?}` | `Element` (`element_locked` while locked) |
| DELETE | `/api/projects/:id/elements/:eid` | – | `204` |
| POST | `/api/projects/:id/elements/:eid/references/generate` | `{views?}` | `Job` (`element.refs`) |
| POST | `/api/projects/:id/elements/:eid/references` | multipart `file` + `view`, or `{uri, view?}` | `Element` |
| PATCH / DELETE | `/api/projects/:id/elements/:eid/references/:rid` | `{approved}` / – | `Element` |
| POST | `/api/projects/:id/elements/:eid/lock` / `unlock` | – | `Element` |

## Storyboard and animatic

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/projects/:id/storyboard/generate` | `{sceneIds?}` | `Job` (`storyboard.generate`) |
| POST | `/api/projects/:id/storyboard/approve-all` | – | `{approved}` |
| POST | `/api/projects/:id/storyboard/animatic` | `{musicResourceId?, captions?}` | `{animatic: Timeline}` (`animatic.json`) |
| GET | `/api/projects/:id/shotlist.csv` / `shotlist.pdf` | – | the shot list (attachment) |

## Clips, shots, takes

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/projects/:id/clips/plan` | `{sceneId}` | `Job` |
| POST | `/api/projects/:id/clips/:clipId/generate` | – | `Job` (`clip.generate`: `shot.generate` per shot, or `shot.group` for consecutive shots of a multi-shot model unless `settings.generation.multiShot` is `off`, [multi-shot](../design/multi-shot.md); then the scene review) |
| POST | `/api/projects/:id/clips/:clipId/review` | `{fix?: boolean}` | `Job` (`clip.review`: the scene watched as one video and heard, and, unless `fix: false`, its priority 1 regenerations applied, [scenes before the edit](../design/ai-review.md#scenes-before-the-edit)); `422` when a shot has no take |
| GET | `/api/projects/:id/clips/:clipId/desk-brief` | – | the clip's `SceneBrief` for the 3D-Editor's desk ([the brief](../design/director-desk.md#the-brief)); `422` for a clip without shots |
| GET | `/api/projects/:id/clips/:clipId/desk-state` | – | the desk state's bytes (`application/octet-stream`, headers `X-Desk-State-Format`, `X-Desk-State-Version`, `ETag`); `204` No Content when the clip names none (no body, no `ETag`, not cached), `404` only for a project or clip that is not there, `503` `storage_error` when it names one whose file cannot be read: retry, or, when the file is missing or failed its hash check and so may be gone for good, `DELETE` the state, after which the desk's next `open` uses its own copy or the brief ([the desk state](../design/director-desk.md#the-desk-state)) |
| PUT | `/api/projects/:id/clips/:clipId/desk-state` | the bytes (`application/octet-stream`, at most 64 MiB) with `X-Desk-State-Format` and `X-Desk-State-Version`, and the state they replace: `If-Match: "<sha256>"` (its `ETag`) or `If-None-Match: *` (none stored); `X-Desk-State-Replace: 1` when the person chose to replace that state (the desk panel's Replace: a commit of its own that never amends the tip, so the history keeps the replaced state); `X-Desk-State-Units` (optional): the library units the state uses, `<slot>=<ref>@<version>:<staged>[:local][:<why>]` joined by `, ` or `-` for none, kept as `clip.deskState.units` (no header: not known; [what a stored state uses](../design/director-desk.md#what-a-stored-state-uses)) | `{deskState}` with the new state's `ETag`; the same bytes again change nothing, whatever the precondition; `412` `desk_state_conflict` when the stored state is not the one named (the answer's `ETag` is the stored state's, none when the clip names none; nothing is stored, and no file is kept unless another state was stored while the body arrived); without a precondition the bytes replace whatever is stored; `413` over 64 MiB (by `Content-Length` before the body is read, else counted as it arrives), `422` for missing or other format or version headers, an `X-Desk-State-Units` that does not parse (or over 128 rows or 8 KiB) and any other body type (never parsed: malformed JSON is a `422` too) |
| DELETE | `/api/projects/:id/clips/:clipId/desk-state` | – | `204`: the clip names no desk state; the desk's next `open` gets none, so it restores its own copy in a browser that has one (the next stored state writes it back), else stages the brief |
| POST | `/api/projects/:id/previz` | – | `202` with the `previz.generate` job: every storyboarded scene planned, staged in 3D and rendered as its previz, then reviewed ([the Director's desk stage](../design/previz.md)); `503` `desk_unavailable` without a 3D-Editor, `422` with the previz off |
| POST | `/api/projects/:id/clips/:clipId/previz` | `{source?: 'brief' \| 'desk', notes?: string[]}` | `202` with the `previz.stage` job for the scene (`brief`, the default: blocked and staged anew from its plan; `desk`: its stored desk state rendered); `422` for a clip without shots, or `desk` without a stored state |
| POST | `/api/projects/:id/clips/:clipId/storyboard` | – | `Job` (`clip.storyboard`: a production scene's frames drawn, reviewed and approved, [production storyboards](../design/ai-review.md#production-storyboards)) |
| POST | `/api/projects/:id/clips/:clipId/board-review/override` | `{note?}` | `Clip`: continue without passing the scene's storyboard review (an approval) |
| POST | `/api/projects/:id/takes/watch` | `{takes?: [{clipId, shotId, takeId}]}` (the cut's takes when empty) | `Job` (`takes.watch`: takes watched whole from their videos, [takes watched whole](../design/ai-review.md#takes-watched-whole)) |
| PATCH | `/api/projects/:id/clips/:clipId/shots/:shotId` | shot fields, including `camera.{framing, movement, lensMm, aperture, move}` (only the camera fields given change: the others keep their values, no defaults are filled in), `startFrame`, `endFrame`, `motionReference` (`mode`: `motion`, `pose`, `camera` or `performance`), `seed` ([directing](../design/directing.md)) | `Clip` |
| GET | `/api/projects/:id/performance` | – | `{model, available}`: the model performance takes use ([performance](../design/performance.md)); a regenerate or variations of a performance shot without one: `422 performance_unavailable` |
| POST | `/api/projects/:id/clips/:clipId/shots/:shotId/variations` | `{count: 2–4}` | `Job[]` (`shot.generate` with `variation`) |
| POST | `/api/projects/:id/clips/:clipId/shots/:shotId/takes/:takeId/edit` | `{kind: "restyle" \| "relight" \| "replace" \| "angle" \| "remove", instruction}` | `Job` (`take.edit`, [take editing](../design/take-editing.md)) |
| POST | `/api/projects/:id/clips/:clipId/shots/:shotId/takes/:takeId/extend` | `{seconds: 1–10, prompt?}` | `Job` (`take.extend`) |
| POST | `/api/projects/:id/timeline/items/:itemId/extend` | `{edge: "start" \| "end", seconds: 1–5, prompt?}` | `Job` (`timeline.extend`) |
| POST | `/api/projects/:id/timeline/items/:itemId/mask` | `{subject?: "the person", invert?}` | `202 Job` (`mask.generate`): a matte of the subject becomes the video item's `mask` (`segmentation_unavailable`; items up to 2 minutes of source) |
| POST | `/api/projects/:id/clips/:clipId/shots/:shotId/regenerate` | – | `Job` |
| POST | `/api/projects/:id/clips/:clipId/shots/:shotId/recut` | `{subjects?: characterId[], window?: {from: {x,y,w,h}, to?, ease} \| null, in?, out?, force?}` (at least one of subjects, window, in or out) | `Job` (`shot.recut`: the shot's take cut again from its master take, no generation; `coverage_no_master`, `coverage_cuts_a_figure`, [coverage](../design/coverage.md#cutting-a-shot-again)) |
| POST | `/api/projects/:id/clips/:clipId/shots/reorder` | `{shotIds}` (every shot once) | `Clip` |
| POST | `/api/projects/:id/clips/:clipId/shots/:shotId/board/generate` | – | `Job` (`shot.board`) |
| POST | `/api/projects/:id/clips/:clipId/shots/:shotId/board/approve` | `{approved}` | `Clip` (`board_unapprovable`) |
| POST | `/api/projects/:id/clips/:clipId/shots/:shotId/takes/:takeId/select` | – | `Clip` |
| POST | `/api/projects/:id/clips/:clipId/shots/:shotId/takes/:takeId/override` | `{reason}` | `Clip` |
| POST | `/api/projects/:id/takes/override` | `{takes: [{clipId, shotId, takeId}], reason}` (1–500) | `Clip[]`: every take overridden in one commit |
| POST | `/api/projects/:id/clips/:clipId/approve` | – | `Clip` (or `consistency_gate`) |
| POST | `/api/projects/:id/batch` | `{maxGenerations?}` | `Job` |
| DELETE | `/api/projects/:id/batch` | – | `{cancelled: jobId \| null}` |

## Timeline, analysis, export

| Method | Path | Body | Result |
|---|---|---|---|
| GET | `/api/projects/:id/timeline` | – | `Timeline` |
| POST | `/api/projects/:id/timeline/ops` | `{ops[]}`, or `{batches: ops[][]}` | `{timeline, commit}`; with `batches`, `{timeline, results[]}`: each batch's `{commit}` or `{error}`, committed together ([several commits at once](../design/version-control.md#commit-protocol)) |
| POST | `/api/projects/:id/timeline/assemble` | `{captions?, musicResourceId?}` | `{timeline, commit}` (with the default mix: ducking on) |
| POST | `/api/projects/:id/timeline/score` | `{direction?}` | `202 Job` (`score.generate`: a cue per scene on the Music track, [post audio](../design/post-audio.md)) |
| GET | `/api/projects/:id/subtitles.srt`, `/subtitles.vtt` | `?language=` | the cut's subtitles as text ([localization](../design/localization.md#subtitle-files)) |
| GET | `/api/projects/:id/localizations` | – | `Localization[]` with `state` (lines and dubs of the cut) |
| POST | `/api/projects/:id/localizations` | `{language, dub?, lipSync?}` | `202 Job` (`localize.generate`) |
| PATCH | `/api/projects/:id/localizations/:lang/lines` | `{shotId, index, text}` | `Localization` (the line marked `edited`) |
| DELETE | `/api/projects/:id/localizations/:lang` | – | `204` |
| POST | `/api/projects/:id/timeline/effects` | – | `202 Job` (`sfx.generate`; `sfx_unavailable`) |
| GET | `/api/sounds/catalog` | – | the synthesis catalog: sources and models with every parameter (range, unit, scale, automatable, performable) and the presets ([sound design](../design/sound-design.md#the-sound-document)) |
| GET | `/api/projects/:id/sounds` | – | `SoundDesign[]` |
| POST | `/api/projects/:id/sounds` | `{id?, name?, preset?, design?}` | `201 SoundDesign` (from a preset or a full design; `id` lets an offline tab keep the id it gave) |
| GET, PUT, DELETE | `/api/projects/:id/sounds/:soundId` | `PUT {design}` | the sound (PUT replaces its design, validated; `bounce` and `reviews` are kept) |
| POST | `/api/projects/:id/sounds/:soundId/bounce` | multipart `file` (WAV) + `designHash`, or no body | `{sound, resource}`: the sound's resource points at the render (rendered on the server without a body); every item of that resource plays the new file |
| POST | `/api/projects/:id/sounds/:soundId/place` | `{at, trackId?}` | `{sound, itemId}`: an audio item of the bounce (bounced on the server first when it is not current) |
| POST | `/api/projects/:id/sounds/:soundId/review` | `{itemId?}` | `202 Job` (`sound.review`: the audio-visual model's scores, issues and edits) |
| POST | `/api/projects/:id/sounds/:soundId/refine` | `{itemId?, rounds?: 2, target?: 8}` | `202 Job` (`sound.refine`: review, apply, bounce, until the target) |
| POST | `/api/projects/:id/sounds/:soundId/edits` | `{reviewId, editIds?}` | the sound with the review's edits (all, or those named) applied |
| GET | `/api/freesound/search` | query: `query`, `kind` (`effect`, `ambience`, `music`, `speech`, `instrument`, `any`), `minSec`, `maxSec`, `licenses` (`cc0,by,by-nc,sampling+`), `sort` (`relevance`, `downloads`, `rating`, `newest`, `shortest`, `longest`), `loopable`, `bpmMin`, `bpmMax`, `page`, `pageSize` (≤ 50), `projectId` | `{count, page, pages, results: FreesoundSound[], filter, licenses}` ([Freesound](../design/freesound.md#search); results the project has carry `inProject`) |
| GET | `/api/freesound/sounds/:soundId` | – | `FreesoundSound` |
| GET | `/api/freesound/sounds/:soundId/similar` | query: `page`, `pageSize` | a page of `FreesoundSound` like the search's |
| GET | `/api/freesound/packs/:packId/sounds` | query: `page`, `pageSize` | a page of the pack's sounds |
| GET | `/api/freesound/sounds/:soundId/preview` | query: `quality` (`hq`, `lq`) | the MP3 preview, streamed through the studio (`cache-control: private, max-age=86400`) |
| POST | `/api/projects/:id/freesound/import` | `{soundId}` | `{sound, resource, created}`: the HQ preview as a credited resource (`created: false` when the project had it) |
| POST | `/api/projects/:id/freesound/place` | `{soundId? \| query? + search?, at, kind?, trackId?, in?, out?, lengthSec?, fill?, gainDb?, fadeIn?, fadeOut?}` | `{sound, resource, created, trackId, itemIds}` ([place](../design/freesound.md#import-and-place)) |
| GET | `/api/projects/:id/credits` | – | `{credits, text}`: the stock sounds the cut uses, in Freesound's attribution format |
| GET | `/api/projects/:id/soundtrack` | – | the soundtrack summary: items with sources and credits, scenes, gaps ([agents](../design/freesound.md#agents-tools-a-resource-and-a-prompt)) |
| POST | `/api/projects/:id/timeline/audio/match` | `{itemIds?, role?: "dialogue", targetLufs?}` | `202 Job` (`audio.match`: the items' clip gain set to bring each to the target, [audio editing](../design/audio-editing.md#loudness-matching)) |
| POST | `/api/projects/:id/timeline/items/:itemId/isolate` | – | `202 Job` (`audio.isolate`: the item's voice isolated and played instead of its sound; `isolation_unavailable` without a sound-effects provider; up to 30 minutes of source) |
| POST | `/api/projects/:id/analyses` | `{resourceId}` | `{analysis, job}` (`analysis.signals` editor job) |
| PATCH | `/api/projects/:id/analyses/:aid/suggestions` | `{decisions: [{id, status}]}` | `Analysis` |
| POST | `/api/projects/:id/analyses/:aid/auto-edit` | – | `{timeline, commit}` |
| POST | `/api/projects/:id/exports` | `{quality?, engine?: "auto" \| "ffmpeg" \| "webcodecs", source?: "timeline" \| "animatic", loudness?: "streaming" \| "broadcast" \| "off", stems?, language?, dubbed?, captions?: "burn" \| "sidecar", preset?, format?: "mp4" \| "prores" \| "frames", resolution?: "project" \| "hd" \| "uhd", fps?, aspect?: "source" \| "9:16" \| "1:1", maxDurationSec?, thumbnails?}` | `{export, job}` (the job is `export.prepare` when a reframe needs focus tracks first; the export records its resolved `delivery`, how it was enhanced and its `thumbnails`, [finishing](../design/finishing.md)) (`export.render` editor job; the export records `loudness`, with `stems` the three stem WAVs, `subtitles` (SRT and VTT) and, for a language variant, `language`, `dubbed` and its `renders/<id>.json` timeline) |
| GET | `/api/projects/:id/exports` | – | `Export[]` |
| POST | `/api/projects/:id/consistency/recheck` | `{clipIds?}` | `202 Job` (`consistency.recheck`: unverified takes judged again from their evidence frames, [re-checking](../design/character-consistency.md#re-checking-unverified-takes)) |
| POST | `/api/projects/:id/exports/:eid/feedback` | – | `202 {feedback, job}` (`export.feedback`: the vision model watches the export, [feedback](../design/feedback.md)) |
| GET | `/api/projects/:id/feedback` | – | `Feedback[]` (newest first) |
| POST | `/api/projects/:id/feedback/:fid/recommendations/:rid/apply` | – | `{feedback, job}` (the job the action started, or null; `feedback_stale`) |
| POST | `/api/projects/:id/feedback/:fid/recommendations/:rid/dismiss` | – | `Feedback` |

## Insights and telemetry

| Method | Path | Body | Result |
|---|---|---|---|
| GET | `/api/projects/:id/insights` | – | `Insights`: usage and cost, jobs by kind (times, waits, failures), takes and characters, stages, feedback scores, the latest retrospective ([observability](../design/observability.md#insights)) |
| POST | `/api/telemetry` | `{events: [{kind: "vital" \| "timing" \| "error", name, value, route?}]}` (≤ 50) | `204` (`404` with `RIDEO_TELEMETRY=off`; [telemetry](../design/observability.md#telemetry-from-the-studio)) |

## History

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/projects/:id/history` | `?path&limit&before&branch` | `CommitSummary[]` |
| GET | `/api/projects/:id/history/diff` | `?from&to` | `Diff` |
| GET | `/api/projects/:id/history/:commit` | – | `CommitDetail` |
| POST | `/api/projects/:id/history/restore` | `{commit, paths?}` | `CommitSummary` |
| GET/POST | `/api/projects/:id/branches` | `{name, from?}` | branches / `Branch` |
| POST | `/api/projects/:id/branches/:name/switch` | – | `{branch, commit}` |
| DELETE | `/api/projects/:id/branches/:name` | – | `204` |
| GET/POST | `/api/projects/:id/tags` | `{name, commit?, message?}` | tags / `Tag` |

## Jobs

| Method | Path | Result |
|---|---|---|
| GET | `/api/projects/:id/jobs?status=` | `Job[]` |
| GET | `/api/projects/:id/jobs/:jobId` | `Job` |
| POST | `/api/projects/:id/jobs/:jobId/cancel` | `Job` |

## Editor jobs

Browser tabs run editor jobs (`client` lane) with their editor engine; see
[editor](../design/editor.md#editor-jobs). `sessionId` is the tab's live-channel session.

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/editor/claim` | `{sessionId, projectId, kinds?[]}` | `{job}` (leased to the session) or `{job: null}`; `409 conflict` when the session does not follow the project (claim after its `subscribed` answer, [realtime sync](../design/realtime-sync.md#server--client)) |
| GET | `/api/editor/jobs/:jobId` | – | `Job` (with `staged` file names, for resuming) |
| POST | `/api/editor/jobs/:jobId/heartbeat` | `{sessionId, progress?: {done, total, message?}}` | `{cancelled, leaseExpiresAt}` or `lease_lost` |
| PUT | `/api/editor/jobs/:jobId/files/:name` | raw bytes (`?sessionId=`) | `{name, size}` (staged; names `[a-z0-9._-]`) |
| POST | `/api/editor/jobs/:jobId/complete` | `{sessionId, result}` (per-kind `EditorResultSchema`) | `Job` (succeeded; follow-up job started) |
| POST | `/api/editor/jobs/:jobId/fail` | `{sessionId, error: {code, message}}` | `Job` (queued again while attempts remain, else failed) |

## Watermark and Content Credentials

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/watermark/detect` | multipart `file` (public, no token needed, ≤ `RIDEO_PUBLIC_DETECT_MAX_BYTES`), or with the token `{uri}` or `{projectId, mediaPath}` | `{found, id?, confidence, provenance?, metadata, contentCredentials}`; public callers get the brand, asset kind and creation time instead of the registry record ([provenance](../design/provenance.md#verification)) |
| GET | `/api/watermark/:wmId` | – | registry record |

## Other surfaces

- `GET /api/live`: WebSocket, see [realtime-sync](../design/realtime-sync.md).
- `/mcp`: MCP Streamable HTTP, see [mcp](../design/mcp.md).
- `/dav/*`: embedded WebDAV, see [storage-webdav](../design/storage-webdav.md).
