# Workflows

Rideo's two product workflows are **declarative stage machines** defined as data in
`packages/shared/src/workflow/definitions.ts`. One evaluator (`evaluateWorkflow(definition, snapshot)`)
computes the current stage, gate status and unmet requirements from the project snapshot. The UI stepper,
the REST API, the MCP tools and the job automation all read that evaluation, so none of them has its own
idea of "where the project is".

```ts
type WorkflowDefinition = { kind: 'story' | 'edit'; stages: StageDef[] };
type StageDef = {
  id: StageId;
  title: string;
  gate?: { id: GateId; requirements: RequirementId[]; tag: string };   // approving the gate tags the commit
  autoOnEnter?: AutoActionId[];   // run when the stage is entered and project.settings.autopilot is true
};
```

- Stages are ordered. `project.workflow.stage` is the current stage. `project.workflow.approvals[gateId]`
  records `{at, actor, commit}`.
- `approve(gateId)` succeeds only when every requirement is satisfied. It then records the approval, tags
  the commit (`<tag>`, or `<tag>-2`… when the tag already exists), and moves to the next stage.
- `reopen(stageId)` moves back to an earlier stage and clears later approvals (the history keeps them). Use
  it to rewrite the screenplay after production has started, for example.
- Requirements are **named predicates** over the snapshot (the catalogue below). They are pure functions in
  shared code, so the UI can show exactly what is missing ("2 characters not locked").
- Approvals by agents are allowed when `project.settings.approvals.allowAgents` is true (default). Every
  approval is attributed to its actor in the history.
- Actions are not blocked by stage. You can regenerate a shot while editing, for example. Safety-critical
  preconditions (character locks, consistency) are enforced by the services in every stage.

## Story → movie (`kind: story`)

| # | Stage | What happens | Gate (requirements) | Auto on enter (autopilot) |
|---|---|---|---|---|
| 1 | `brief` | The user writes a short prompt and optionally attaches reference images and videos. Sets target length (default 2700 s, UI presets 40/50/60 min), pilot length (10–180 s), aspect ratio and style hints. | `brief_submitted`: `brief.hasPrompt` | – |
| 2 | `screenplay` | A `screenplay.generate` job describes the attachments (vision), then writes the title, style bible, a **full-length outline** paced to the target length, the first scenes (covering at least the pilot length), and a draft cast. The AI reviewer then scores it, rewrites what fails and reviews again ([AI review](ai-review.md)). The user fine-tunes everything. | `screenplay_approved`: `screenplay.hasScenes`, `characters.nonEmpty`, `screenplay.outlineCoversTarget`, `screenplay.reviewPassed` | `screenplay.generate` (and its review) |
| 3 | `cast` (*Cast & elements*) | For each character: generate reference sheets (front, three-quarter, profile, full body) or upload references, edit identity fields, approve references, **lock**; design or clone the **voice** of everyone who speaks and lock it ([dialogue](dialogue.md)). The same for every location, prop and style the screenplay uses ([elements](elements.md)). The AI reviewer looks at every reference, draws again what fails and reviews again ([AI review](ai-review.md)). | `cast_locked`: `characters.allLocked`, `characters.allHaveApprovedRefs`, `voices.speakingLocked`, `elements.inUseLocked`, `elements.inUseHaveApprovedRefs`, `cast.reviewPassed` | `characters.generateRefs`, `voices.design`, `elements.generateRefs` (unlocked ones without refs or voices), `cast.review` (when every one has references) |
| 4 | `resources` | Optional extra material: voice-over or music audio, images, videos; generate music through the SDK. | `resources_ready`: – (can be approved empty) | `resources.continue` (nothing to review: the gate is approved at once) |
| 5 | `desk` (*Director's desk*) | The [previz](previz.md): rideo stages every storyboarded scene in 3D on the 3D-Editor (plans its shots first), a model blocks it (each cast member's mark, pose and walk per shot: `settings.previz.model`, the text model by default), and the 3D-Editor renders a clip per shot (each figure in its own colour, or clay: `settings.previz.look`): the rough sketch and structure of each shot (who stands where, faces whom, moves where, through which camera). The AI reviewer watches each scene's previz, restages or re-plans what fails and reviews again. A person may restage a scene on the embedded [director's desk](director-desk.md); the section renders what they staged. Skipped while `settings.previz.enabled` is off. | `previz_approved`: `previz.ready`, `previz.reviewPassed` | `previz.stage` (every storyboarded scene's previz, then its review) |
| 6 | `storyboard` | Plan the first `settings.storyboard.scenes` scenes (when the desk stage did not) and draw a verified frame per shot: on its approved previz, the finished keyframe (clean line art, colour, richer lighting, rendering and post-processing: [the storyboard after the desk](previz.md#the-storyboard-after-the-desk)); the AI reviewer looks at the frames, redraws or re-plans what fails and reviews again ([AI review](ai-review.md)); review the grid, reorder, redraw and approve; play and export the animatic ([storyboard](storyboard.md)). Satisfied at once when the storyboard is off. | `storyboard_approved`: `storyboard.approved`, `storyboard.reviewPassed` | `storyboard.generate` (frames missing, failed, stale or outdated, then their review) |
| 7 | `pilot` | Plan clip 1 (shots sized to model limits) and generate it; every take is watched whole and heard, then the scene ([AI review](ai-review.md#scenes-before-the-edit)). The user edits shot prompts, regenerates shots or picks takes, and approves. The approved pilot fixes the look for the rest of the production. | `pilot_approved`: `clips.pilotApproved`, `elements.allLocked` | `clip.plan` + `clip.generate` for clip 1 (on autopilot the clip is approved when its [clip gate](ai-review.md#the-clip-gate) holds, and the pilot gate with it) |
| 8 | `production` | A `batch.generate` job writes the remaining scenes from the outline (each extension reviewed), plans the clips, storyboards each scene (drawn, reviewed and approved: [production storyboards](ai-review.md#production-storyboards)) and generates them in order until the planned length reaches the target. The user reviews, regenerates any shot or clip, and approves clips. | `production_approved`: `clips.allApproved`, `duration.targetReached` | `batch.generate` (on autopilot each clip whose gate holds is approved, and the production gate at the end) |
| 9 | `edit` | The timeline is assembled from approved clips (selected takes, scene transitions, music bed, optional dialogue captions). The user edits it in the WebCodecs editor. The cut is reviewed at the take and the scene level before it is exported ([the cut before export](ai-review.md#the-cut-before-export)). | `cut_approved`: `timeline.nonEmpty`, `timeline.consistencyVerified`, `cut.reviewPassed` | `timeline.assemble` (then `cut.review`) |
| 10 | `export` | The browser renders the timeline (ffmpeg.wasm or WebCodecs, in chunks) and uploads it; the server watermarks and publishes it. Then the vision model watches the export and writes [feedback](feedback.md): scores, issues, recommendations to apply and the project's retrospective (`settings.feedback.auto`). Applying a recommendation regenerates or re-plans what it names; export again to compare. | – (terminal; done when `exports.anySucceeded`) | `export.start` (an export for a studio tab to render) |

On autopilot no gate is approved without a review that passed: the AI reviews of the screenplay, the cast, the
previz, the storyboard and the cut approve their gates, a clip is approved only when its clip gate holds, and a run stops for a
person where a review does not pass ([autopilot](ai-review.md#autopilot-every-step-reviewed-and-approved)).

"Go on…" after production means editing and exporting. At any point you can reopen an earlier stage, or
tag and branch the history to try an alternative.

```mermaid
sequenceDiagram
  actor U as User / Agent
  participant S as Rideo
  participant G as mm-gateway
  U->>S: brief (prompt, image?, video?)
  S->>G: /proxy LLM + vision (describe, screenplay.generate)
  S-->>U: screenplay + outline + cast (live)
  U->>S: edit, approve screenplay_approved
  S->>G: SDK images (reference sheets)
  U->>S: approve refs, lock characters, approve cast_locked
  U->>S: add resources (audio) / SDK music
  S->>G: SDK images (keyframes) + videos (shots)
  S->>G: /proxy vision judge (consistency gate)
  S-->>U: pilot clip with takes + reports
  U->>S: regenerate/select, approve pilot_approved
  loop until target length
    S->>G: /proxy LLM (screenplay.extend, shots.plan)
    S->>G: SDK keyframes + videos, judge each
  end
  U->>S: review, regenerate, approve clips, production_approved
  S-->>U: assembled timeline
  U->>S: edit, cut_approved, export
```

### Target length arithmetic

- Planned length = sum of the clips' planned shot durations.
- `duration.targetReached` holds when the approved length is at least 97% of `settings.targetDurationSec`,
  or when the outline is complete (every beat written and approved) and the story has ended.
- The batch job never plans beyond `targetDurationSec × 1.05`. It stops early when the budget cap
  `settings.batch.maxGenerations` would be exceeded, and it can be paused, resumed and cancelled.

## Footage → edit (`kind: edit`)

| # | Stage | What happens | Gate | Auto on enter |
|---|---|---|---|---|
| 1 | `ingest` | Upload one or more source videos (UI upload, the WebDAV inbox, or MCP `resource_add`). The uploading browser probes each file and makes its poster with ffmpeg.wasm; inbox and MCP imports get a `media.process` editor job. The UI's *Analyze footage* approves the gate and starts the analysis of the source video. | `source_ready`: `resources.hasSourceVideo` | – |
| 2 | `analysis` | The browser runs `analysis.signals` with ffmpeg.wasm: scenes (`select='gt(scene,0.3)'` + `showinfo`), silences (`silencedetect`), black segments (`blackdetect`), loudness (`ebur128`), scene thumbnails and, when speech-to-text is configured, a speech track. The server's `analysis.suggest` job then transcribes (optional) and asks the vision LLM for a summary and suggestions. Deterministic rule-based suggestions (cut black, tighten long silences, fade in/out) are always produced, even without an LLM. The user accepts or rejects each suggestion. | `suggestions_reviewed`: `analysis.completed` | `analysis.start` |
| 3 | `edit` | **Auto edit** applies the accepted suggestions to build the timeline (kept segments, transitions, titles, captions, speed, music). The user fine-tunes it in the editor. | `cut_approved`: `timeline.nonEmpty` | `edit.auto` |
| 4 | `export` | Browser render (ffmpeg.wasm or WebCodecs), watermarked by the server. | – | – |

### Skipped stages

A stage may name a condition under which it is skipped (`StageDef.skip`, a `StageSkipId` evaluated by `STAGE_SKIPS`):
approving the gate before it moves the project past it, and its own gate is recorded as approved by the system with
`skipped: true` and no tag. `evaluateWorkflow` marks the stage `skipped`; reopening it stays possible. Only the
Director's desk has one: `previz.off` (`settings.previz.enabled` is off).

## Requirement catalogue

| Id | Satisfied when |
|---|---|
| `brief.hasPrompt` | `project.brief.prompt` has at least 3 non-space characters |
| `screenplay.hasScenes` | the screenplay exists with at least one written scene |
| `screenplay.outlineCoversTarget` | the sum of outline beat durations is at least 90% of the target length |
| `characters.nonEmpty` | at least one character document |
| `characters.allLocked` | every character has `locked: true` |
| `characters.allHaveApprovedRefs` | every character has at least one reference with `approved: true` |
| `elements.inUseLocked` | every element used by a written scene (`locationId`, `elementIds`) or a planned shot (`elementIds`) is locked |
| `elements.inUseHaveApprovedRefs` | every element in use has at least one approved reference |
| `elements.allLocked` | every element of the library is locked (before production) |
| `voices.speakingLocked` | dialogue is off, or every character with a line in a written scene or planned shot has a locked voice |
| `storyboard.approved` | the storyboard is off, or every shot of the storyboarded scenes has an approved, current frame |
| `screenplay.reviewPassed` | `settings.review.screenplay` is off, or the screenplay's [AI review](ai-review.md#the-gates) is current and passed, or a person continued anyway for the current screenplay |
| `previz.ready` | the previz is off, or every storyboarded scene is planned, its previz ready and current, and every one of its shots follows its previz clip ([the stage](previz.md#the-stage)) |
| `previz.reviewPassed` | the previz or `settings.review.previz` is off, or the previz review is current and passed, or a person continued anyway for the current previz |
| `storyboard.reviewPassed` | the storyboard or `settings.review.storyboard` is off, or the storyboard's AI review is current and passed, or a person continued anyway for the current frames |
| `cast.reviewPassed` | `settings.review.cast` is off, or the cast's [AI review](ai-review.md#the-gates) is current and passed, or a person continued anyway for the current cast |
| `cut.reviewPassed` | `settings.review.cut` is off, or the cut's AI review (every take of the cut watched whole and passing, every scene's review current and passing) is current and passed, or a person continued anyway for the current cut |
| `clips.pilotApproved` | the clip with `index: 0` has `status: approved` |
| `clips.allApproved` | at least one clip, and every clip is `approved` |
| `duration.targetReached` | see "Target length arithmetic" |
| `timeline.nonEmpty` | the primary video track has at least one item |
| `timeline.consistencyVerified` | every timeline item that references a take points at a take whose consistency `passed` or that has an `override` |
| `resources.hasSourceVideo` | at least one resource with `kind: video`, `role: source` |
| `analysis.completed` | at least one analysis document with `status: completed` |
| `exports.anySucceeded` | at least one export with `status: succeeded` |

## Auto-action catalogue

| Id | Effect |
|---|---|
| `screenplay.generate` | enqueue `screenplay.generate` if there is no screenplay yet |
| `characters.generateRefs` | enqueue `character.refs` for each unlocked character without references |
| `elements.generateRefs` | enqueue `element.refs` for each unlocked element without references (the whole library: the pilot gate locks every element before production) |
| `cast.review` | enqueue the cast's AI review when every character and element in use has a reference and no review is current |
| `resources.continue` | approve `resources_ready` (nothing is generated in the stage, so nothing is reviewed) |
| `previz.stage` | enqueue `previz.generate` (plan the storyboarded scenes without a clip, stage each scene whose previz is missing, failed or outdated, then the previz review); approve `previz_approved` at once when the previz is off |
| `clip.plan` / `clip.generate` | plan clip 0 from scene 0 if missing, then enqueue its generation |
| `batch.generate` | enqueue `batch.generate` if none is active |
| `timeline.assemble` | assemble the timeline from approved clips if the timeline is empty; the assembly queues the cut review on autopilot |
| `export.start` | start an export of the cut with the default preset when the project has none running or done for the current cut |
| `analysis.start` | start an analysis (an `analysis.signals` editor job) for the newest source video without one |
| `edit.auto` | build the timeline from accepted suggestions if the timeline is empty |

Feedback is not an auto action of a stage: it follows every successful export of a story project while
`settings.feedback.auto` is on, autopilot or not ([feedback](feedback.md#when-it-runs)).

Auto actions are idempotent. They check the snapshot before enqueueing and use deterministic job dedupe
keys, so a repeated stage entry or a restart does not duplicate work.
