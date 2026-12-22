# MCP server

Rideo embeds a [Model Context Protocol](https://modelcontextprotocol.io) server, so agents such as
Claude Code, Codex or Cursor can run a production end to end: create projects, write and edit screenplays,
lock characters, generate, review and approve clips, edit timelines, export, travel through history, and
drive the user's open browser. Every tool calls the same application services as the REST API, and every
resulting change streams live to the frontend.

## Transport and auth

- **Streamable HTTP** at `POST|GET|DELETE /mcp`, with stateful sessions (`Mcp-Session-Id`). Idle sessions are
  reaped after 30 minutes.
- When `RIDEO_API_TOKEN` is set, calls require `Authorization: Bearer <token>`. With accounts
  ([accounts](accounts.md#agent-tokens)) an agent sends its **agent token** (`Bearer rdo_…`): tools act on behalf
  of the token's owner, within the token's role and projects, with the same permissions as REST (approval tools
  need `project.approve`, settings, branches and access `project.manage`, comments and review decisions
  `project.comment`). A session stays bound to the caller that
  opened it (403 for anyone else). Outside auth mode `none` every call has a caller: the app refuses `/mcp` without
  one (401), and a tool reached without one all the same answers `unauthorized` rather than running as the studio.
  Recipe steps, which run their tools inside jobs rather than over `/mcp`, are not affected.
- A tool's `projectId` is checked first, as REST checks a route's (`prj_` and 10 to 32 lowercase letters or digits):
  a malformed one answers `validation_error` for every caller, before any permission is asked (no `auth.denied`) and
  before anything reads a project. Recipe steps run the same check, and the prompts and the
  `rideo://projects/{projectId}/…` resources refuse a malformed id with the same message before asking who may read
  the project.
- Clients that only support stdio can bridge with `npx mcp-remote http://HOST:8787/mcp`.
- Under a subpath the endpoint is `<base>/mcp` ([subpath](subpath.md)). When projects live in browsers, an agent
  reaches the projects of browsers that have a studio tab open; `?workspace=ws_…` on the URL (the Overview's command
  adds it) names the browser whose projects it works on and where new ones go
  ([browser storage](browser-storage.md#routing-on-the-server)).

```bash
claude mcp add --transport http rideo http://localhost:8787/mcp \
  --header "Authorization: Bearer $RIDEO_API_TOKEN"
```

## Attribution and visibility

The MCP `initialize` request's `clientInfo.name` becomes the actor
`{kind: "agent", id: slug(name), name}`, with `onBehalfOf` the token's owner when the studio has accounts. Every commit made by a tool is authored by that actor, so history
shows "Claude Code: Lock character Mira". Every tool call also publishes an `activity` live event
(`{actor, tool, summary}`), and the UI shows it in the activity feed and as a toast, so the user can watch
the agent work.

## Results

Tools return `structuredContent` (JSON) plus the same JSON as a text block for clients that ignore
structured output. Failures return `isError: true` with `{code, message}` using the stable error codes of
the REST API (`validation_error`, `not_found`, `character_not_locked`, `character_locked`, `voice_not_locked`,
`voice_locked`,
`consistency_gate`, `gate_unmet`, `conflict`, `library_conflict`, `gateway_error`, …).

Long-running tools (`*_generate`, `batch_generate`, `export_render`, `footage_analyze`) enqueue a job and
return it immediately. Agents poll with `job_get` or block with `job_wait` (up to 120 s per call).

Media editing runs in the browser, so `export_render`, `footage_analyze` and `resource_add` (for audio and
video) create **editor jobs** that an open studio tab of the project runs
([editor](editor.md#editor-jobs)). Their results include `editorSessions` (tabs with an editor engine on
the project) and `waitingFor: "editor"` when there is none; an agent can ask the user to open the project
or keep going and `job_wait` until a tab picks the job up.

## Tool catalogue

### Projects, documents, workflow

| Tool | Arguments | Result |
|---|---|---|
| `project_list` | – | projects with kind, stage, progress |
| `project_create` | `kind`, `title`, `prompt?`, `targetDurationSec?`, `pilotDurationSec?`, `aspectRatio?`, `language?`, `autopilot?` | project |
| `project_get` | `projectId`, `include?[]` | project snapshot (documents, active jobs, workflow evaluation) |
| `project_update` | `projectId`, `title?`, `brief?`, `settings?` (deep-merged) | project |
| `project_sync` | `projectId`, `discardInvalid?` | WebDAV sync report |
| `project_export` | `projectId` | `{url}` of the project file to download with the agent's token ([project files](browser-storage.md#project-files-export-and-import)) |
| `project_import` | `url` (http(s), downloaded by the server), `mode?` (`new`, `replace`, `copy`) | `{id, title, kind, mode, files, skipped}` |
| `settings_get` | – | the studio settings view (secrets, API keys among them, masked), with the status of each AI endpoint and of the dialogue voices; administrators only ([settings](settings.md#surfaces)) |
| `settings_update` | `values` (`{<ENV_NAME>: string \| null}`) | the new view with `{applied, changed}`; reloads the studio's services and registers API keys in mm-gateway ([settings](settings.md#provider-endpoints-and-api-keys)); administrators only |
| `doc_get` | `projectId`, `path`, `at?` (commit) | raw document |
| `workflow_status` | `projectId` | stage, gates, unmet requirements |
| `workflow_approve` | `projectId`, `gate` | new stage (or `gate_unmet` with details) |
| `workflow_reopen` | `projectId`, `stage` | new stage |

### Story, cast, resources

| Tool | Arguments |
|---|---|
| `screenplay_generate` | `projectId`, `prompt?`, `attachmentResourceIds?[]` → job |
| `screenplay_update` | `projectId`, `fields?` (title, logline, synopsis, genre, tone, style), `upsertScenes?[]`, `removeSceneIds?[]`, `outline?[]` |
| `screenplay_extend` | `projectId`, `beats?` → job |
| `screenplay_import` | `projectId`, `uri` or `text` (+ `format?`), `replace?` ([storyboard](storyboard.md#screenplay-import)) |
| `storyboard_generate` | `projectId`, `sceneIds?` → job |
| `shot_board_generate` | `projectId`, `clipId`, `shotId` → job |
| `shot_board_approve` | `projectId`, `clipId`, `shotId`, `approved` |
| `storyboard_approve_all` | `projectId` |
| `shot_reorder` | `projectId`, `clipId`, `shotIds[]` |
| `take_edit` | `projectId`, `clipId`, `shotId`, `takeId`, `kind`, `instruction` → job ([take editing](take-editing.md)) |
| `take_extend` | `projectId`, `clipId`, `shotId`, `takeId`, `seconds`, `prompt?` → job |
| `timeline_extend` | `projectId`, `itemId`, `edge` (`start`, `end`), `seconds`, `prompt?` → job |
| `timeline_remove_background` | `projectId`, `itemId`, `subject?` (default "the person"), `invert?` → job (`mask.generate`; [editor](editor.md#segmentation-masks-remove-the-background)) |
| `shot_variations` | `projectId`, `clipId`, `shotId`, `count` (2–4) → jobs ([directing](directing.md)) |
| `camera_moves` | – → the move library, lens and aperture presets |
| `animatic_build` | `projectId`, `musicResourceId?`, `captions?` → `{frames, durationSec}` |
| `shotlist_get` | `projectId` → `{csv}` |
| `character_create` | `projectId`, `name`, `role?`, `summary?`, `identity?`, `wardrobe?[]` |
| `character_update` | `projectId`, `characterId`, fields, `voice?: {description}` (rejected while locked); `identity` changes only the fields it names, as REST's PATCH does ([R2](character-consistency.md)) |
| `character_generate_refs` | `projectId`, `characterId`, `views?[]` → job |
| `character_add_reference` | `projectId`, `characterId`, `uri` (https or data URI), `view?`, `consent` (`{depictsRealPerson, subject?, grantedBy?, grantedAt?, scope?, evidence?}`) |
| `character_set_reference_approval` | `projectId`, `characterId`, `referenceId`, `approved` |
| `character_describe_from_image` | `projectId`, `characterId`, `resourceId`, `consent` → job |
| `character_lock` / `character_unlock` | `projectId`, `characterId` |
| `character_voice_design` | `projectId`, `characterId` → job (previews to choose from, three by default, [dialogue](dialogue.md)) |
| `character_voice_select` | `projectId`, `characterId`, `candidateId` |
| `character_voice_clone` | `projectId`, `characterId`, `uri`, `consent` |
| `character_voice_lock` / `character_voice_unlock` | `projectId`, `characterId` |
| `element_list` | `projectId` |
| `element_create` | `projectId`, `kind` (`location`, `prop`, `style`), `name`, `description?`, `aliases?` |
| `element_update` / `element_delete` | `projectId`, `elementId`, fields (rejected while locked) |
| `element_generate_refs` | `projectId`, `elementId`, `views?[]` → job |
| `element_add_reference` | `projectId`, `elementId`, `uri`, `view?` |
| `element_set_reference_approval` | `projectId`, `elementId`, `referenceId`, `approved` |
| `element_lock` / `element_unlock` | `projectId`, `elementId` |
| `resource_add` | `projectId`, `uri`, `kind?`, `role?`, `name?` |
| `resource_list` | `projectId` |
| `music_generate` | `projectId`, `prompt`, `durationSec?`, `instrumental?` → job |

### Clips, shots, takes

| Tool | Arguments |
|---|---|
| `clip_plan` | `projectId`, `sceneId` → job |
| `clip_generate` | `projectId`, `clipId` → job |
| `clip_review` | `projectId`, `clipId`, `fix?` → job: the scene watched as one video and heard before the edit, and its shots fixed ([scenes before the edit](ai-review.md#scenes-before-the-edit)) |
| `clip_storyboard` | `projectId`, `clipId` → job: a production scene's frames drawn, reviewed and approved ([production storyboards](ai-review.md#production-storyboards)) |
| `clip_board_review_override` | `projectId`, `clipId`, `note?` → clip: continue without passing its storyboard review (an approval) |
| `takes_watch` | `projectId`, `takes?[]` (`clipId`, `shotId`, `takeId`; the cut's when empty) → job: takes watched whole ([takes watched whole](ai-review.md#takes-watched-whole)) |
| `desk_brief` | `projectId`, `clipId` → the clip's `SceneBrief` for the 3D-Editor's desk, to stage with its `desk_stage_brief` ([director's desk](director-desk.md#agents)); the desk's state has no tool (opaque bytes for the browser desk) |
| `previz_generate` | `projectId` → a `previz.generate` job: every storyboarded scene planned and staged in 3D, its clay previz rendered and attached, then reviewed ([the Director's desk stage](previz.md)) |
| `previz_stage` | `projectId`, `clipId`, `source?` (`brief`: blocked and staged anew from the plan; `desk`: the stored desk state rendered as a person staged it), `notes?` (what the blocking must change) → a `previz.stage` job |
| `shot_update` | `projectId`, `clipId`, `shotId`, `fields` (a `camera` changes only the fields it names) |
| `shot_regenerate` | `projectId`, `clipId`, `shotId` → job |
| `shot_recut` | `projectId`, `clipId`, `shotId`, `subjects?`, `window?`, `in?`, `out?`, `force?` → job: the shot's take cut again from its master take, no generation ([coverage](coverage.md#cutting-a-shot-again)) |
| `take_select` | `projectId`, `clipId`, `shotId`, `takeId`, `inCut?` (also put the take in the cut, in place of the shot's items: [when a fix does not pass](feedback.md#when-a-fix-does-not-pass)) |
| `take_override` | `projectId`, `clipId`, `shotId`, `takeId`, `reason` (requires `allowAgentOverrides`) |
| `takes_override` | `projectId`, `takes: [{clipId, shotId, takeId}]`, `reason`: many takes in one commit (requires `allowAgentOverrides`) |
| `clip_approve` | `projectId`, `clipId` (consistency gate R7) |
| `batch_generate` / `batch_pause` | `projectId`, `maxGenerations?` |

### Editing, analysis, export

| Tool | Arguments |
|---|---|
| `timeline_get` | `projectId` |
| `timeline_apply` | `projectId`, `ops[]` (the [timeline op](editor.md#operations) union: overlay tracks with `add_track` `kind: "video"`, `set_transform`, `set_ramp`, `set_lut`, `set_mask`, `remove_ranges` for transcript cuts, and the [editing tools](editing-tools.md): markers, `duplicate`, `move` between tracks, track locks, `freeze_frame`, `detach_audio`, `set_flip`, `set_key`, color adjustments) |
| `timeline_assemble` | `projectId`, `captions?`, `musicResourceId?` |
| `localize` | `projectId`, `language` (BCP 47), `dub?`, `lipSync?` → job ([localization](localization.md)) |
| `localization_get` | `projectId` → every language with its lines, dubs and progress for the cut |
| `translation_update` | `projectId`, `language`, `shotId`, `index`, `text` (kept when translating again) |
| `subtitles_get` | `projectId`, `format` (`srt`, `vtt`), `language?` → `{format, text}` |
| `project_access` | `projectId`, `visibility?`, `members?[{email, role}]` → members, invites and visibility (sets them when given; [accounts](accounts.md)) |
| `score_generate` | `projectId`, `direction?` → job (a cue per scene on the Music track, [post audio](post-audio.md)) |
| `effects_generate` | `projectId` → job (effects from the action lines on the Effects track; `sfx_unavailable` without a provider) |
| `sound_catalog` | → the synthesis sources and models with their parameters, and the presets ([sound design](sound-design.md)) |
| `sound_list`, `sound_get` | `projectId`, (`soundId`) → the project's sound designs |
| `sound_create` | `projectId`, `name?`, `preset?`, `design?` → a sound design |
| `sound_update`, `sound_delete` | `projectId`, `soundId`, (`design`) → replace or delete a design |
| `sound_bounce` | `projectId`, `soundId` → render on the server, store, update every placement |
| `sound_place` | `projectId`, `soundId`, `at`, `trackId?` → an audio item of the bounce on the Effects track |
| `sound_review`, `sound_refine` | `projectId`, `soundId`, `itemId?` (`rounds?`, `target?`) → job (`sound.review`, `sound.refine`) |
| `sound_apply_edits` | `projectId`, `soundId`, `reviewId`, `editIds?` → the design with the review's edits |
| `freesound_search` | `query?`, `kind?`, `minSec?`, `maxSec?`, `licenses?`, `sort?`, `loopable?`, `bpmMin?`, `bpmMax?`, `page?`, `pageSize?`, `projectId?` → recorded sounds on Freesound with licence, length, tags, tempo and a preview URL ([Freesound](freesound.md)) |
| `freesound_get` | `soundId` → one sound with everything the API says about it |
| `freesound_similar`, `freesound_pack` | `soundId` / `packId`, `page?`, `pageSize?` → sounds like it, the other sounds of its pack |
| `freesound_import` | `projectId`, `soundId` → a credited resource (once per project) |
| `freesound_place` | `projectId`, `soundId` or `query` (+ `search`), `at`, `kind?`, `trackId?`, `in?`, `out?`, `lengthSec?`, `fill?`, `gainDb?`, `fadeIn?`, `fadeOut?` → the sound (or the query's best match) on the kind's track, filled with crossfades |
| `audio_credits` | `projectId` → the cut's stock-sound credits, as a list and as text |
| `soundtrack_get` | `projectId` → the soundtrack: items with their sources and credits, each scene's sound, the gaps |
| `audio_match` | `projectId`, `itemIds?`, `role?` (default `dialogue`), `targetLufs?` → job (`audio.match`: clip gains that bring the items to one loudness, [audio editing](audio-editing.md#loudness-matching)) |
| `audio_isolate` | `projectId`, `itemId` → job (`audio.isolate`: the voice alone in place of the item's sound; `isolation_unavailable` without a provider) |
| `footage_analyze` | `projectId`, `resourceId` → `{analysis, job}` (editor job) |
| `suggestions_review` | `projectId`, `analysisId`, `decisions[{id, status}]` |
| `edit_auto` | `projectId`, `analysisId` |
| `export_render` | `projectId`, `quality?` (`draft`, `standard`, `high`), `engine?` (`auto`, `ffmpeg`, `webcodecs`), `source?` (`timeline`, `animatic`), `loudness?` (`streaming`, `broadcast`, `off`), `stems?`, `language?`, `dubbed?`, `captions?` (`burn`, `sidecar`), `preset?` (`web`, `youtube`, `broadcast`, `vertical`, `square`, `master_prores`, `master_frames`), `format?`, `resolution?`, `fps?`, `aspect?`, `maxDurationSec?`, `thumbnails?` → `{export, job}` (editor job; `export.prepare` first for a reframe; [finishing](finishing.md)) |
| `consistency_recheck` | `projectId`, `clipIds?` → job: unverified takes judged again from their evidence frames once the judge is back ([re-checking](character-consistency.md#re-checking-unverified-takes)) |
| `export_feedback` | `projectId`, `exportId` → `{feedback, job}`: the vision model watches the export and writes scores, issues, recommendations and the retrospective ([feedback](feedback.md)) |
| `feedback_get` | `projectId`, `exportId?` → the export's feedback (the newest when no export is given) |
| `feedback_apply` | `projectId`, `feedbackId`, `recommendationId` → `{feedback, job}` (regenerates, re-plans or changes settings as the action says) |
| `feedback_dismiss` | `projectId`, `feedbackId`, `recommendationId` → `feedback` |
| `ai_review_get` | `projectId` → the [AI reviews](ai-review.md) of the screenplay, the cast, the storyboard and the cut: verdict, scores, issues, recommendations, rounds, override |
| `ai_review_run` | `projectId`, `stage` (`screenplay` \| `cast` \| `storyboard` \| `cut`) → `{job}`: review (and revise, up to `settings.review.maxRounds`) |
| `ai_review_apply` | `projectId`, `stage`, `recommendationId` → `{review, job}` (rewrites a scene or the outline, redraws a frame, re-plans a scene, draws references again, or generates a shot of the cut again) |
| `ai_review_dismiss` | `projectId`, `stage`, `recommendationId` → `review` |
| `ai_review_override` | `projectId`, `stage`, `note?` → `review`: continue anyway (an approval) |
| `project_insights` | `projectId` → usage and estimated cost, job times and failures, take quality, feedback scores and the latest retrospective ([observability](observability.md#insights)) |
| `export_list` | `projectId` |
| `watermark_detect` | `uri` or `projectId` + `mediaPath` → watermark, registry record and `contentCredentials` (C2PA) |

### Performance

| Tool | Arguments |
|---|---|
| `performance_model` | `projectId` → `{model, available}`: the model that acts performances ([performance](performance.md)); a shot acts one when `shot_update` sets `motionReference: {resourceId, mode: 'performance'}` |

### Search

| Tool | Arguments |
|---|---|
| `media_search` | `projectId`, `query`, `kinds?` (`take`, `resource`, `reference`), `limit?` → `{mode, results[{source, media, at, caption, names, score, label}], indexed, pending}` ([search](search.md)) |
| `search_index` | `projectId` → job (`search.index`): captions the new frames |
| `search_status` | `projectId` → frames indexed and waiting, the mode, the running job |

### Brand kits

| Tool | Arguments |
|---|---|
| `brand_kits_list` | – → the kits ([brand kits](brand-kits.md)) |
| `brand_kit_create` | `name`, `colors?`, `bug?`, `lowerThirds?` |
| `brand_kit_update` | `kitId`, and the same fields |
| `project_brand` | `projectId`, `kitId` (null removes the brand) → the project's brand (`project.manage`) |

`export_render` takes `bug?` (the brand bug); lower thirds and bumpers are timeline ops (`add_text` with a template's
style, `add_bumper`).

### Library

[The studio library](library.md): characters, elements, resources and 3D units shared by the studio's projects. The
tools without a `projectId` check the library's own permissions (read: any authenticated caller; publish: people, the
studio token, unscoped editor tokens; manage: the owner or an admin); the project tools take the project's
(`library_status` reads, the others edit; an apply whose plan lists approved clips needs a director).

| Tool | Arguments |
|---|---|
| `library_list` | `kinds?` (`character`, `element`, `resource`, `desk-set`, `desk-prop`, `desk-figure`), `kind?`, `tag?`, `q?`, `archived?` (`true` lists archived items too), `sort?`, `limit?`, `cursor?` → `{items, next}` (read-only) |
| `library_get` | `itemId`, `version?` → `{item, version?}`: the item with its history, and that version's manifest when `version` is given (read-only) |
| `library_update` | `itemId`, `name?`, `description?`, `tags?`, `current?`, `archived?`, `expectedRev?` → the item (its owner or an admin; `library_conflict` for a stale `expectedRev`) |
| `library_uses` | `itemId` → `{incomplete, projects}`: where it is used, in the projects the caller may read (read-only) |
| `library_save` | `projectId`, `entity` (`{kind: "character" \| "element" \| "resource", id}`), `itemId?`, `newItem?` (wins over `itemId`), `name?`, `description?`, `tags?`, `note?`, `basedOn?`, `acknowledgeConsent?` → `{item, version, unchanged, commit}` |
| `library_apply` | `projectId`, `itemId`, `version?`, `target?`, `relock?`, `replacePin?`, `acknowledgeConsent?`, `dryRun?` → `{plan, applied, entity, commit}`: Use in project, update, link, or pin a 3D unit on its target |
| `library_detach` | `projectId`, `target`, `what` (`library`, `deskUnit`) → `{entity, commit}` |
| `library_status` | `projectId` → the project's links and 3D pins, each `current`, `behind`, `ahead` or `missing` (read-only) |

No tool uploads bytes: 3D units come from the desk and resources from projects (or a REST upload). Of these tools a
recipe may use only `library_status`, which reads the run's own project ([agents](agents.md#recipes)).

### Agents: recipes and many things at once

[Agents](agents.md#recipes): recipes are sequences of these tools with parameters, run on the server. A step may not
use `recipe_run`, nor a library tool but `library_status`: not those that change the library or a project through it
(`library_save`, `library_update`, `library_apply`, `library_detach`), nor those that read the studio library or where
its items are used (`library_list`, `library_get`, `library_uses`). A recipe's job does not carry its caller's library
permissions and would act as the studio, so a recipe that names one is refused with `validation_error` when it is
saved, run or its job runs. Call those tools directly; `library_status`, which reads only the run's project, may be a
step. A recipe acts only on the project it runs in, which is all a run is authorized for: every step's tool takes a
`projectId` and the step gives it `{{projectId}}`. A tool that takes none acts on the studio (`project_list`,
`project_import`, `settings_update`, `recipe_delete`, …) and may not be a step; a `projectId` left out, written out
(a literal id), or filled in with another project (by a parameter, a list's item or an earlier step's result) is
refused with `validation_error` naming the step and the argument, when the recipe is saved, when a run starts, when
its job begins and before that step runs ([agents](agents.md#recipes)).

| Tool | Arguments |
|---|---|
| `batch_variations` | `projectId`, `clipId`, `shotIds?`, `count` (2–4) → one job per new take |
| `voices_cast` | `projectId`, `characterIds?`, `pick?`, `lock?` → job (`voices.cast`) |
| `recipes_list` | – → built-in and studio recipes |
| `recipe_create` | `name`, `description?`, `params?[{name, type, required?, default?}]`, `steps[{tool, args, forEach?, wait?, label?}]` |
| `recipe_delete` | `recipeId` (its author or an admin) |
| `recipe_run` | `projectId`, `recipeId`, `params?` → job (`recipe.run`) |

### NLE interchange

| Tool | Arguments |
|---|---|
| `interchange_export` | `projectId`, `format` (`otio`, `fcpxml`, `xml`, `edl`), `mediaBase?`, `source?` (`timeline`, `animatic`) → `{filename, mime, content}` ([interchange](interchange.md)) |
| `interchange_import` | `projectId`, `otio` (the OTIO JSON or its text) → `{clips, unresolved, skipped, commit}`; replaces the cut |

### Review and approvals

[Review](review.md): agents read the notes people left, answer and resolve them, and see the decisions.

| Tool | Arguments |
|---|---|
| `comments_list` | `projectId`, `status?` (`open`, `resolved`), `target?` (`{kind: "take", clipId, shotId, takeId}` or `{kind: "export", exportId}`) → threads with replies |
| `comment_create` | `projectId`, `target`, `at?` (seconds), `annotation?` (`{shapes}` in 0–1 frame coordinates), `body` (`@name` mentions notify members) |
| `comment_reply` | `projectId`, `commentId`, `body` |
| `comment_resolve` | `projectId`, `commentId`, `status?` (`resolved` by default, `open` reopens) |
| `reviews_list` | `projectId` → reviews with their decisions and `hasLink` (never the link's hash) |
| `review_create` | `projectId`, `title`, `target` (`{kind: "export", exportId}` or `{kind: "clip", clipId}`), `gate?`, `required?`, `link?: {expiresInDays?}` → `{review, url}` (`project.approve`) |
| `review_decide` | `projectId`, `reviewId`, `decision` (`approve`, `changes`), `note?` |
| `links_list` | `projectId` → the project's [public links](public-links.md) (never their hash) |
| `link_create` | `projectId`, `target` (`{kind: "take", clipId, shotId, takeId}`, `{kind: "resource", resourceId}` or `{kind: "export", exportId}`), `expiresInDays?` → `{link, url}`: the URL once (`project.manage`) |
| `link_revoke` | `projectId`, `linkId` → the link, revoked (`project.manage`) |
| `notifications_list` | `limit?` → the notifications of the person the agent acts for |

### History and jobs

| Tool | Arguments |
|---|---|
| `history_log` | `projectId`, `path?`, `limit?`, `before?` |
| `history_show` | `projectId`, `commit` |
| `history_diff` | `projectId`, `from`, `to` |
| `history_restore` | `projectId`, `commit`, `paths?[]` |
| `branch_list` / `branch_create` / `branch_switch` | `projectId`, `name?`, `from?` |
| `tag_create` | `projectId`, `name`, `commit?`, `message?` |
| `job_list` / `job_get` / `job_cancel` / `job_wait` | `projectId`, `jobId?`, `status?`, `timeoutSec?` |

### Frontend control

These tools act on open browser tabs through the live channel (see
[realtime-sync](realtime-sync.md#ui-commands)). A command goes to every tab on its project (subscribed to it or present
on it); a `sessionId` picks one of those tabs. The result lists which sessions acknowledged it within 3 s (`ok: false`
with the reason when a tab did not carry it out). Outside auth mode `none` they stay within the projects their caller
may use ([who sees and steers which tabs](realtime-sync.md#who-sees-and-steers-which-tabs)): a command needs
`project.edit` on its project and reaches no tab elsewhere, whatever `sessionId` names (`delivered: []`); `ui_notify`
without a `projectId` reaches only the caller's own tabs; `ui_sessions` lists the caller's own tabs and those on
projects it may read, each showing only those projects. In auth mode `none`, as before, a `sessionId` reaches its tab
wherever it is, `ui_notify` without a project reaches every tab, and `ui_sessions` lists them all.

| Tool | Arguments | Browser effect |
|---|---|---|
| `ui_sessions` | `projectId?` | – (lists the sessions the caller may see, with route, selection, viewport, editor engine and current editor job) |
| `ui_navigate` | `projectId`, `view` (`overview`, `story`, `cast`, `elements`, `resources`, `clips`, `editor`, `analysis`, `history`, `exports`), `params?`, `sessionId?` | route change |
| `ui_focus` | `projectId`, `target {kind: scene, character, element, clip, shot, take, timeline-item, commit, job; id}`, `sessionId?` | scrolls to and highlights the entity |
| `ui_notify` | `message`, `level?`, `projectId?`, `sessionId?` | toast |
| `ui_player` | `projectId`, `action` (`play`, `pause`, `seek`), `time?`, `sessionId?` | editor/preview playback |

## Resources

| URI | Content |
|---|---|
| `rideo://projects` | project list (JSON) |
| `rideo://projects/{projectId}/state` | project snapshot (JSON) |
| `rideo://projects/{projectId}/screenplay.md` | screenplay rendered as Markdown |
| `rideo://recipes` | the studio's recipes, built-in ones first ([agents](agents.md#resources)) |
| `rideo://projects/{projectId}/review-notes` | open review threads, by take and export |
| `rideo://projects/{projectId}/scenes/{sceneId}` | a scene with its clips, shots, selected takes and their consistency |
| `rideo://projects/{projectId}/timeline` | the cut |

Project resources need the project's read permission, like the read tools.

## Prompts

`direct_scene` (`projectId`, `sceneId`), `address_review_notes` (`projectId`, `reviewId?`), `cast_voices`
(`projectId`), `dub_film` (`projectId`, `language`) and `make_variations` (`projectId`, `clipId`): templates filled with
the project's material and the steps, naming the tools ([agents](agents.md#prompts)).

## Example

```
> Create a 45 minute neo-noir film about a lighthouse keeper who receives letters from the future.
  Show me each step in my browser.

agent: project_create {kind: "story", title: "The Keeper", prompt: "...", targetDurationSec: 2700}
agent: ui_navigate {projectId, view: "story"}
agent: screenplay_generate {projectId} → job_wait
agent: workflow_approve {gate: "screenplay_approved"}          # when the user agrees
agent: character_generate_refs … character_lock … workflow_approve {gate: "cast_locked"}
agent: clip_generate {clipId: pilot} → job_wait → ui_focus {target: {kind: "clip", id}}
```
