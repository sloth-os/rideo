# The Director's desk stage: previz before the storyboard

Every story project stages its storyboarded scenes in 3D before any frame is drawn. The **Director's desk** is a
stage of its own and a studio section of its own, between Resources and Storyboard:

Brief → Screenplay → Cast & elements → Resources → **Director's desk** → Storyboard → Pilot clip → Production → Edit →
Export

The two stages split the work a storyboard artist does in steps:

| Stage | What it settles | What it makes |
|---|---|---|
| Director's desk | The **rough sketch and structure**: who stands where, faces whom, moves where, in which pose, through which camera (position, angle, lens, shot size, move) | A clay previz clip and poster per shot, rendered by the 3D-Editor, reviewed by the vision model |
| Storyboard | The **finished keyframe**: clean line art, colour, richer lighting, rendering and post-processing, the cast and places as their references show them | A frame per shot drawn on its approved previz |

The previz is rideo's own work: rideo's server stages each scene and renders it through the
[3D-Editor](director-desk.md)'s MCP surface, on the same 3D-Editor whose desk page the section embeds. Nothing runs
outside rideo, and one 3D-Editor serves both.

## Why

The storyboard's reviews (fp87, [first-pass](first-pass.md#storyboards-drawn-from-a-previz-the-hiking-film-november-30-2026))
kept failing on continuity and staging (5.3–7.0): an image model draws layout and look at once, and a frame redrawn
for its look moves people, flips screen direction or loses a landmark. Frames drawn on a clay previz kept one
geography across a scene, but the previz was staged by scripts outside rideo, nobody reviewed it, and the desk in the
studio showed another staging. Settling the structure first, in 3D, reviewed on its own terms, leaves the image model
one job: the look.

## The stage

| | |
|---|---|
| Stage | `desk` ("Director's desk"), after `resources`, before `storyboard` |
| Gate | `previz_approved` ("Approve the previz", tag `previz`): `previz.ready`, `previz.reviewPassed` |
| Auto on enter | `previz.stage` (autopilot): the [previz of every storyboarded scene](#staging-a-scene), then its review |
| Skipped | when `settings.previz.enabled` is off |

- **`previz.ready`**: every storyboarded scene (`settings.storyboard.scenes`, the scenes the storyboard draws) is
  planned, its previz is `ready` and current (its [subject](#outdated) matches the plan), and every shot of it follows a
  ready previz clip (`motionReference.mode: 'previz'`). Its message names what is left ("2 scenes to stage", "Scene 3's
  plan changed since its previz: stage it again", "C1·S4 follows a motion reference, not its previz").
- **`previz.reviewPassed`**: the [previz review](#the-review) passed (or is off, or a person continued without it).
- **Skipping.** A stage whose skip condition holds is passed over: approving the gate before it moves the project past
  it, recording its gate as approved by the system with `skipped: true` (no tag). The desk stage is skipped while
  `settings.previz.enabled` is off, so a project without previz goes Resources → Storyboard as before. Reopening the
  stage stays possible: turn the previz on, then reopen the Director's desk.
- **The setting.** `settings.previz` is `{ enabled, blocking, model, look, facts, frameGuide, takes, videoGuide }`
  (Overview → Settings → Director's desk; the last four: [what the previz carries](#what-the-previz-carries-into-frames-and-takes)):
  `enabled` is off in the schema (stored projects keep their workflow) and on for new projects when the server has a
  3D-Editor ([configuration](#configuration)); `blocking` (on) lets a model [block](#the-blocking) each scene, else the
  3D-Editor's brief staging alone places the cast (no one moves); `model` is the model that blocks (`auto`, the
  default: the studio's 3D-Editor model, [below](#the-blocking); any other id is a model of the same endpoint, such as
  `kimi-k3.1-pro`, for this project alone); `look` is how the clips are [rendered](#the-render) (`colour`, the
  default, or `clay`). A new model or look applies from the next staging.

## The section

The **Director's desk** (`/p/:id/desk`, nav item between Resources and Storyboard, in the mobile More menu) lists the
storyboarded scenes, then every other planned scene:

- **The header**: *Stage previz* (every storyboarded scene not staged or outdated: `previz.generate`), and while the
  project is at the stage, *Approve previz* (the gate; then the Storyboard).
- **The review panel** of the previz review ([below](#the-review)).
- **A scene row**: its heading, its previz state (`not planned`, `not staged`, `staging`, `ready`, `outdated`,
  `failed` with the error, `desk changed`), the desk's check issues, and its shots: each a tile with the poster that
  plays the clip on click, its label, length, framing, lens and move. Its actions: *Stage* / *Stage again* (from the
  plan, after a confirmation when a person staged it on the desk), *Director's desk* (the embedded desk on the scene's
  stored state), and *Render the desk's staging* while the stored desk state is not the one the previz was rendered
  from.
- **The embedded desk** is [the director's desk](director-desk.md#the-desk) as before (its button moved here from the
  Storyboard), opened on the state the previz stored: the desk shows exactly the staging that rendered the clips. When
  a person closes it after changing the staging, the section renders the scene's previz from the stored state at once
  (`source: 'desk'`). The desk's own Send still attaches motion, pose or camera references to shots, which then follow
  them instead of their previz (`previz.ready` names them).

## Staging a scene

`previz.stage` (lane `desk`, one at a time by default, as the 3D-Editor renders one export at a time) stages one
scene, `{clipId, source: 'brief' | 'desk', notes?: string[]}`. A scene has one staging waiting at most: asked for
again while it waits (a person applying several fixes of the scene), the staging takes the new notes beside its own
(up to 20); asked for while one runs, a staging is queued after it, and later requests add to that one. No fix's
notes are lost. `previz.generate` (lane `control`) plans every
storyboarded scene without a clip (`clip.plan`), stages each one whose previz is missing, failed or outdated (from
its stored desk state when a person staged it on the desk: *desk changed*, or a scene with a stored state and no
previz yet), waits, then queues the [previz review](#the-review) once every scene is staged.

1. **The brief** is the scene's [SceneBrief](director-desk.md#the-brief) (`deskBrief`), the one the desk gets.
2. **The 3D-Editor project** is `rideo-<projectId>-<clipId>`, one per scene.
   - `source: 'brief'`: the project is deleted if it is there, made empty (`create_project`) and the brief staged in
     it (`desk_stage_brief`): the set, its sun and landmarks, the cast on the opening marks of their planned layouts,
     the props, a shot per shot. With `settings.previz.blocking` on and a gateway, rideo then [blocks](#the-blocking)
     the scene: it reads the staging back (`desk.export_rideo_blocking`: the set, landmarks and props in metres), asks
     the 3D-Editor model for each cast member's mark per shot, and stages the brief again in a fresh project with that
     blocking (`desk_stage_brief {brief, blocking}`), every camera solved and fitted to the shot's planned layout.
     **Checked before it renders**: the desk's checks of that staging that the blocking can fix (its errors:
     `line_crossed`, `camera_inside`, `subject_out_of_frame`, `walks_on_water`, `stands_inside`, `subject_blocked` …,
     and its `plan_mismatch`, `actors_overlap` and `subjects_merged` warnings: two of the cast on one mark, which the
     review read as "Sammy steps through Rosie — same mark, merged silhouettes", and one in front of another in a
     shot's picture, which it read as "Silhouettes merge at the cross") go back to the model with its marks, as
     notes naming
     the shots ("S5: the camera crossed the line between Sammy and Rosie"), and the scene is blocked and staged again,
     up to twice (`PREVIZ_BLOCKING_CHECKS`); the staging with the fewest of them is the one rendered, and the warnings say how many
     were left. A later pass that fails (an answer cut at its token limit) keeps the best blocking so far; only a first
     blocking that fails stages the brief alone. <a id="the-desks-own-moves"></a>**The desk's own moves**: a check
     measured on the floor, whatever camera stages the shot (the air its words keep between two of the cast, two of
     them standing in one place, the surface its words set one on or end a walk on), carries the move that answers it
     (`fix`: the cast member's blocking in the shot shifted by `dx`, `dz`, all of it, its walk's start or its walk's
     end; `DeskIssueFixSchema`).
     After each pass, rideo makes those moves itself (`movedBlocking`: the member's marks in the shots beside it that
     stood where the moved part stood, within 5 cm, move with it, each way to the first that walks; shots kept as they
     were blocked stay) and stages the result without a model call; when the desk's checks then say less of what the
     blocking can fix and no more of the rest (its other warnings: a jump cut, a figure hidden, the line crossed …,
     `stagingWarnings`), it is the pass's blocking, the one the next pass changes, and the warnings say who moved ("S8:
     Sammy moved 0.31 m as the desk's check of the staging asked"); the moves its checks then give are made in turn,
     up to `PREVIZ_OWN_MOVES` steps a pass, each taken as the first is (the hiking film's round 60, scene 3: moved, its
     C3·S8 pair stood 1.6 head-widths apart for its words' one, from 2.2, the desk asking 0.11 m more). A move re-frames its shot: the hiking film's round
     60, scene 2, Rosie moved 0.25 m toward Sammy for C2·S7's half a body-width of air, its camera solved again a jump
     cut from C2·S6's, the checks it answered traded for that and one it cannot meet. The hiking film's round 59: the model, told the checks with their moves,
     left as many or more of them in every re-blocking (2, 2, 3; 5, 5, 5; 6, 7, 7), among them "move Sammy about 0.31
     m toward Rosie across the frame" (C3·S8, "The closing pair is nearly three head-widths apart"). The model's reasoning over a blocking is capped
     (`PREVIZ_BLOCK_REASONING_TOKENS`, 16,000) so that its answer keeps its own room.
   - `source: 'desk'`: the scene's stored [desk state](director-desk.md#the-desk-state) is loaded into the project
     (`desk_state_import`, replacing it) and brought up to the plan as it is now (`desk_stage_brief` on that project
     runs the 3D-Editor's update, which keeps what the person moved by hand): what a person staged is rendered.
3. **The results**: `desk_shot_results` gives each shot's camera (lens, move), where everyone stands and walks and the
   desk's checks (`line_crossed`, `subject_out_of_frame`, `walks_on_water`, `plan_mismatch` …), kept as the scene's
   issues.
4. **The render**: `export_video {preset: 'reference', look: settings.previz.look, passes: ['beauty'], quality:
   'draft', outputs: {clips, posters}}` at the project's [desk format](director-desk.md#the-brief), polled with
   `export_status` ([the render](#the-render)). Each clip carries its host shot id; rideo downloads every clip and its
   poster with the 3D-Editor's token.
5. **Attached**: each clip becomes a video resource (role `previz`, its poster with it) that its shot follows
   (`motionReference: {resourceId, mode: 'previz'}`), and the shot's camera takes the staged lens and move, as the
   desk's Send does ([the result](director-desk.md#the-result)), unless the shot's camera changed while the scene
   staged (`stagedCameraPatch`: its framing, movement, lens or move is no longer the one it was briefed with, as a
   review's fix that locks it off, applied while an earlier staging runs): that camera stays, for the staging
   after it (the hiking film's round 24: an earlier staging's push in, written back over the fix, was staged
   again). Earlier previz clips stay among the project's resources (role `previz`, which the Resources view leaves
   out: the Director's desk shows them), as every generated medium does.
6. **The desk state**: `desk_state_export` gives the project as a desk state, stored as the clip's
   [desk state](director-desk.md#the-desk-state) (`DeskService.saveState`, the system as the actor). The desk opens it
   from then on: the staging that rendered the clips.
7. **The clip's previz** (`clip.previz`) records it: `status` (`staging`, `ready`, `failed`), `jobId`, `deskProject`,
   `source`, `subject`, `stateHash` (the stored state's media hash), `blocking` (the marks staged, with the model),
   `cast` (each member's figure colour and kind, as the reviewer is told), `issues`, `warnings`, `notes` (what the
   staging was asked to address), `stagedAt` and `error` (a `code` and a `message`).

A failed step marks the previz `failed` with its error and keeps the shots on the previz they followed. The job is
retried by the queue like any other (two attempts); a 3D-Editor that is not configured or does not answer fails it
with `desk_unavailable`.

### Outdated

The previz's **subject** is the hash of the scene's brief without the lens and move of its shots (the staging writes
those): a shot planned again, re-timed, reworded, recast or re-laid out, a character's description or the scene's
place changed, makes the previz `outdated`. A stored desk state other than the one the previz rendered
(`deskState.media.hash !== previz.stateHash`: a person changed the staging) shows *desk changed*; rendering it brings
them back together.

## The blocking

**The model that directs the 3D-Editor** is the studio's *3D-Editor model* (Settings → Language, vision and speech;
`RIDEO_DESK_LLM_PROVIDER`, `_PROXY_DOMAIN`, `_API_KEY`, `_MODEL`; the `desk` endpoint of
[settings](settings.md#endpoints)). What is left empty comes from the text model, so with nothing set the text model
blocks. A project may name another model of that endpoint (`settings.previz.model`; `auto`: the studio's).

`previz.block` blocks one scene in the
3D-Editor's coordinates: metres, x to the right and z toward the
front of the set (the audience), `facingDeg` 0 toward the front, 90 to the right, 180 away, −90 to the left. It gets
the film's tone and style, the scene (heading, time of day, continuity, summary), the set (its size, ground, interior,
landmarks with their labels, shapes, positions and sizes, the props and who holds them), the cast (name, kind, height,
opening mark) and every shot in order (label, length, continuity, framing, movement, description, action, who is in
it and its planned layout: where each is in frame and which way they face). Restaging after a review, it also gets
the marks it staged before and the notes to address.

It answers every cast member's mark in every shot that casts them: `x`, `z`, `facingDeg` or `faceTo` (whom or what they
face, by name or label: rideo turns the mark exactly toward where that is in the shot, where one who walks there ends
its walk (the hiking film's round 61, C3·S7: Rosie's helping hand moved within reach of where Sammy's walk onto the
far gravel started, "Sammy walks past Rosie instead of settling to her left"), `headingTo`; a `hug` mark facing
what it hugs is moved 0.35 m from it, 0.45 m from a person, and an `offer_hand` 0.55 m from whom it helps, 0.85 m
from one who sits, `sit` or `sit_ground`, and pushed back there when nearer, so the two's legs stay apart (the hiking
film's round 59, C2·S5: Rosie's helping hand 0.55 m from Sammy seated on the root, "her legs merge into Sammy's"),
and 1.2 m, a body's length, from one the shot's words keep the hand clear of, pushed back there when nearer too
(`OFFER_KEPT_CLEAR`: the hand, palm or paw a head-, hand- or body-width clear of them or of clear space from them,
silhouettes that never touch, hands that never meet, an offer not yet taken; round 64's C3·S7, "the open palm held a
full head-width clear of his silhouette. The silhouettes never touch or overlap", Rosie moved within reach of where
Sammy's walk ends: "Offered palm meets Sammy's hand — silhouettes touch"; the desk lets nobody take such a hand),
`PREVIZ_CONTACT`); a mark whose answer faces nothing by name faces whom the shot's layout faces it toward (left of frame
facing right, the one person to its right), and an over-the-shoulder's two face each other, a `pose` (`stand`, `walk`,
`run`, `sit`, `sit_ground`, `crouch`, `kneel`, `lie`, `idle`, `talk`, `reach`, `point`, `wave`, `look_up`,
`arms_crossed`, `hands_on_hips`, `carry`, `throw`, `kick`, `jump`, `hug`, `offer_hand`, `stumble`: the desk's poses for
people; a hug's mark a forearm's length from what it wraps, beside it (its x less or more than the trunk's, the hugger
facing across the set: the desk films a hug from the side the audience sees, the hugger whole in profile against what
it hugs, leaned in when a root keeps its feet back), an offered hand's within arm's
reach of whom it helps,
who takes it with a `reach` beat and stays where they are to the shot's end, holding on (a walk away lets go: round 18's
Sammy walked off in front of Rosie, the hands parted and she was hidden), and when the shot's words have them get up,
rises there with a `stand` beat after the `reach`, the hands held (round 21's "the rise never happens": told they stand
up by the next shot, the model kept Sammy seated through the shot that says he rises): the 3D-Editor
closes a hug's hands round what it holds and joins an offered hand with
the hand that takes it, [director-desk.md](director-desk.md)) and,
for someone who moves during the shot, where they walk to (`toX`, `toZ`), and when a walk that stops before the shot
ends arrives (`arriveSec`: it holds there after; a trip arrives at about the shot's middle, with a `stumble` beat then,
held to the shot's end when its words hold the trip (braced, off balance, never sits), else `sit_ground` or `kneel` a
second later, so that the strip's middle and end frames show it). Someone on a footbridge,
a pier or a flat piece gives `on`, its label: rideo puts the mark and the walk's end on its long middle line within 0.5
m of its ends (`onLine`; a prop stands unturned, its length along x), but for a walk that ends past one of its ends: it
steps off onto the bank beyond and ends where it says (round 20's "Rosie never leaves the deck": her walk onto the far
gravel was put back on the last boards, every round since round 12). Two more parts stage what one pose per shot
cannot:

- **Beats**: a mark's `beats`, up to six moments of the shot (`atSec` from its start), each a new `pose`, a turn
  (`facingDeg`, or `faceTo` a target) or a look (`lookAt` a target, `ahead` to look ahead again): Rosie glances up
  at the canopy, then raises a paw. A target is someone, a set piece, an element the brief stages (the trail sign:
  sent as its id) or a landmark of the staged set (the stream: its `l<n>` id). A member who walks faces their path
  while walking: a turn comes at or after the walk's `arriveSec` (a walk a `stumble` stops arrives at it), and one
  before then is left out (the hiking film's round 41, C3·S3: Rosie's pivot after her one step, left out with
  every walker's turn, "Rosie never pivots to face frame left"); a beat after the shot's end is moved inside it.
- **Set pieces**: `pieces`, up to 24 objects the story needs that the brief's set does not have (the pine Sammy
  hugs, the root he trips on, the signpost), each a `label`, an optional `model` from the 3D-Editor's built-in
  catalogue (`PREVIZ_MODELS`: `pine_tree`, `tall_pine` (its trunk bare to above head height: a tree someone hugs or
  leans on), `tree_root` (a root running 1.6 m from a trunk's foot, along heading 90 + `rotationDeg`: one to trip on),
  `oak_tree`, `rock`, `boulder`, `log`, `tree_stump`, `bush`, `signpost`,
  `footbridge`, `park_bench` …), its centre (`x`, `z`), `width`, `depth`, `height` and `rotationDeg`; without a
  model a box of that size. The 3D-Editor builds them as landmarks of the set: solid for the checks and the cameras;
  a tree, a bush or a rock in a box much longer than itself as a row of it. Only what stands inside the set is built:
  never far scenery. Blocking a scene again (notes, or the desk's checks of the last pass), the pieces of the blocking
  it changes stay, with their ids, unless the answer lists one again to change it (the answer need not repeat them: a
  hug keeps its pine). A piece named as one of the set's own props or landmarks (a "Wooden Footbridge" piece beside the
  footbridge prop) is left out with a warning: it would build the thing twice.

Its rules: one geography for the scene, people at least 0.6 m apart and clear of water and props unless the action puts
them there, a walk short enough for the shot at 1.3 m/s (a run 3.5 m/s), a continuous shot starting where the shot
before ended, marks that let a camera frame the planned layout (who is left, centre and right, facing whom), nobody
inside a prop, a landmark or a set piece and nobody on a prop someone holds (the 3D-Editor stands a mark, and a walk
step by step, on the flat top under it: a footbridge's deck, a pier, a flat rock up to 1.4 m, a set piece's or a prop's,
so a footbridge is crossed along its span; a mark inside anything else buries the figure in it, and the desk's
`stands_inside` check says so), an over-the-shoulder's two facing each other 1.2–1.8 m apart, a footbridge prop crossed
along x (a footbridge is never turned), and every object a shot's action touches built as a set piece. The marks are validated
(`PrevizBlockOutputSchema`: inside the set, members of the shot, the shot's own ids; beats inside their shot, on known
targets; pieces inside the set and of known models); an answer that fails is repaired once, then the scene is staged
without blocking, with a warning. rideo corrects what the desk cannot show: a `sit` with no piece or prop of seat height
within 0.9 m of the mark sits on the ground (`seatNear`); a hugging mark's gestures that would take its arms (talk,
wave, point, reach …) are left out; a `stumble` lands 0.4 s before the shot's middle (the strip's middle frame shows
it), a `sit_ground` follows a second later when no fall does, and a walk with a trip arrives where the stumble is; a
shot whose words hold the trip off balance (`TRIP_HELD`: braced, off-balance, catches himself, steadies, never sits or
falls, holds the pose: the hiking film's round 18 sat Sammy down on the root the action says he braces against)
gets no fall after its stumble, and one the answer gives is left out with a warning.

The blocking model is asked as the text model is (streamed, with a reasoning budget), with room for a model that
reasons past its budget: the calls of a model picked for the 3D-Editor, in Settings or by the project, may write up to
64,000 tokens (`DESK_MODEL_MAX_OUTPUT_TOKENS`, when `RIDEO_LLM_MAX_OUTPUT_TOKENS` is lower), and the blocking asks for
all of it: 32,000 for its answer and twice its budget (kimi-k3.1-pro reasoned past 32,000 tokens on every pass of one
scene and a ceiling of 32,000 cut its answers). The text model, when it blocks, keeps the studio's ceiling. A picked
model's calls are their own endpoint for [pauses](ai-gateway.md#outages): one that keeps failing for load falls back to
the text model; one the endpoint does not serve fails the staging with the endpoint's answer. The stored blocking names
the model it asked.

### Shot-scoped re-blocking

A restaging whose notes all name shots of the scene (`C1·S3`, `S3`, `S2–S4`, `shot 3`: a review's `restage_scene`
fix about one shot is prefixed with its label, and a `revise_shot` fix's note names the shot it revised) blocks only
those shots again (`previzKeptShots`). Every other shot keeps its marks as they were staged, and the scene keeps the set
pieces they were blocked with, so what a review passed is not lost to a new answer, and fixes add up from round to
round:

- **Kept**: a shot the notes do not name that was blocked before on the plan it has now: each stored shot carries
  `plan` (`previzShotPlan`, a hash of its length, continuity, framing, movement, description, action, cast and
  layout); a shot revised since is blocked again. A staging stored before shots carried a `plan` keeps its shots only
  while the scene's plan is unchanged (its `subject`). Shots are kept only in the set they were blocked in: the stored
  blocking carries its set's hash (`previzSetHash`: the set's size, its landmarks and the props nobody holds, to the
  centimetre), and a set staged otherwise now (a stream the 3D-Editor lays under the bridge, a prop moved, or a staging
  that recorded no set) blocks every shot again. The model is told so when its notes change a blocking made in another
  recorded set: `previzBlockNotes` leads its first pass's notes with `PREVIZ_SET_CHANGED_NOTE` ("The set changed since
  your previous blocking …"), so that it puts every mark, walk and piece against the set as it is now instead of
  keeping them where they were (round 58's footbridge, built 2.7 m long once its words gave its length, after 6.12 m:
  the marks on its old ends stood on grass); the passes the desk's checks send back change its own blocking, made in
  this set. A note that names no shot, a note about the whole scene that
  names shots as examples ("the whole scene", "every shot", "all seven shots"), a new shot plan, or every shot kept
  blocks the whole scene again.
- **The model** gets every shot as before, the kept ones `"locked": true`, and the blocking it staged last time: it
  blocks the other shots, continuing from where the shot before leaves everyone and leaving everyone where a locked
  shot after picks up, and answers the locked ones as they were. What it says of a locked shot is not used:
  `blockingFromAnswer` takes the kept marks as they were (corrections and all), and the kept pieces with their ids
  (beats name them); a piece it adds gets the next free id.
- **A kept piece changed**: the model lists a kept piece again only to change it, when a note asks for that (the
  review's "one wide pine trunk with a thick root"). A piece listed again moved, turned, resized or of another model
  (beyond 0.1 m or 5°) is taken as changed, keeping its id, and then every shot is taken from the answer: the kept ones
  were blocked round the piece as it was (a warning says so). The passes after it block the whole scene, so the change
  is not undone.
- **The desk's checks** of the kept shots stay as they were: only the problems of the shots blocked again go back to
  the model, and they alone decide the best pass.
- **Stored**: each kept shot is `kept: true` in the scene's blocking; the log says how many shots were kept.

**The props stay where the model saw them.** The model blocks round the set of the staging without its blocking,
whose props stand where the 3D-Editor's plan puts them; staged with a blocking, the plan would put each prop beside its
first cast member's new mark instead, and a footbridge would move out from under the people blocked onto its deck. So
the blocking pins every prop nobody holds where that staging put it (`props`, by element id: `blockingFromAnswer`), and
the 3D-Editor keeps it there. In that set a stream, a creek or a river runs under a footbridge, across its span (the
3D-Editor's plan, [director-desk.md](director-desk.md)). The model may turn a prop about its foot (`props`:
`[{label, rotationDeg}]`, as a heading turns): it sees each prop's built-in `model` and `rotationDeg`, and a trail sign's
`points` (the heading its plank points along, 90 + `rotationDeg`), so it can point the sign the way the trail goes. The
turn goes into the pin; a footbridge or a pier is never turned (a warning), and a prop the answer leaves alone keeps its
turn, but for a trail sign: one the answer leaves alone points the way the scene's walks go (their summed direction,
when it is over a metre), since a plank against the walk reads as the trail going the other way.

**The cameras' grammar.** The 3D-Editor films a host's walk across its path (from the front of the set when the scene's
line allows), a hug from the side the audience sees, keeps posts and trunks from standing right behind heads and the
near shoulder of an over-the-shoulder in frame ([director-desk.md](director-desk.md)); the blocking model is told so:
the path a scene travels is laid along x, its walks the same way, so they cross the frame left to right.

The 3D-Editor stages the marks as a SceneBlocking import does: a CONSTANT key at each shot's first frame, a walk to
`toX`/`toZ` over the shot, a jump between two shots in a pre-roll gap no clip shows; the beats are keyed at their
moments (a pose blended in, a turn toward its target, the head tracking a look); the cameras are solved for the marks,
fitted to the planned layouts and turned (15°, 30° or 45° round their target, on their side of the line) to see past
a set piece that blocks them.

## The render

`settings.previz.look` picks how the clips are drawn; each clip's previz records the look it was rendered in
(`previz.look`, `clay` for clips rendered before it):

- **`colour`** (the default): the 3D-Editor's colour look, the clay's matte surfaces and plain light, each in its own
  colour: every cast member's figure in its colour from the desk's cast palette (orange, blue, green, purple …, in cast
  order), each set piece in its model's colour (a pine green, the stream blue, a rock grey; a textured model its
  texture's mean colour). Who is who reads at a glance, for a person, the reviewer and the models.
- **`clay`**: every surface the same grey, the figures told apart by the desk's line of each shot alone.

Guidance for previs made for AI video colours each character distinctly and names the colours in the prompts, so that
the models tell the figures apart (Morphic's previs guide; "The Previs Has to Be Ugly"); nothing measured whether a
video model carries a figure's colour into its result, so every prompt that sends a colour previz says the colours are
stand-ins. With a colour previz:

- the [review](#the-review) is told each figure's colour ("the orange mannequin (person)"), and still never judges
  the look;
- a storyboard frame drawn on it names them after the previz phrase ("In the previz, Sammy is the orange figure, Rosie
  is the blue figure." and "The previz's figure colours only tell the figures apart: draw each character as their
  reference images show them, never in their figure's colour.");
- a video that follows it names them the same way, in its layout line when it has one ("In Video 1, Sammy is the
  orange figure on the left …") and "Video 1's figure colours only tell the figures apart …".

A project whose clips were rendered in clay keeps its prompts byte for byte.

## The review

`previz.review` reviews the previz of every storyboarded scene, one vision call per scene (`judgeSamples` answers,
averaged), as a director, a director of photography and a script supervisor would review a previz: the structure,
never the look (the figures are mannequins, each in its cast member's colour or all grey clay: [the render](#the-render)).

| Dimension | What 10 means |
|---|---|
| `staging` | Each shot stages its plan: the right people, where the plan puts them, facing and moving as its action says, in readable poses; nobody floating, inside a prop or walking on water |
| `composition` | The framing as planned (shot size, angle, who is left and right), subjects inside the frame with room, readable silhouettes |
| `continuity` | One geography across the scene: positions, screen direction and eyelines carry across cuts; the line is kept or crossed on purpose; someone who walked somewhere is there in the next shot |
| `coverage` | The shots together cover the scene's beats with varied, motivated sizes and angles; nothing that matters happens off-screen |
| `storytelling` | Each shot's beat reads from its staging alone, and the scene reads in order |
| `pacing` | Shot lengths and the moves' timing fit the beats: walks finish within their shot, nothing rushed or idle |
| `feasibility` | The video model can render each shot as staged: one clear action, few people, simple paths |

- **What it sees**: the film, the scene and its neighbours, the cast with their figures (a colour previz: each one's
  colour and kind, "the orange mannequin (person)"; a clay one: "a clay mannequin", the desk's line of each shot
  saying who stands where), every shot (label, length, camera as
  staged, description, action, who is in it, where the desk put everyone, the desk's issues for it) followed by its
  strip: the clip's first, middle and last frames side by side
  ("Shot C1·S3 (start, middle, end):"), its label drawn on a band above its frames too (unlabelled where no font
  draws it), and the notes the staging addressed. Strips from one camera look alike, and the review read one shot's
  frames into another's: the hiking film's round 60, scene 1, three shots from one station, "Sammy opens at about
  0.15, is airborne at 0.41 in the middle frame and settles at 0.43 beside the post" for S2's hop on one mark (S5's
  walk, its strip from the same camera).
- **Its fixes**: `restage_scene` (an instruction for the blocking, naming shots and people: the scene is blocked
  again with it), `revise_shot` (the shot's plan changes: description, action, framing, movement, who is in it,
  length, and its planned layout (`layout`: by name, each one's side of the frame and the way they face at its
  first frame, as the new description says, given whenever it moves or turns anyone: the desk fits the camera to
  the layout, and a description rewritten over an old one had the desk refit Rosie to face right where the words
  turned her left, the hiking film's round 23); then the scene is staged again; a fix that gives no framing takes the one its new description leads with,
  named within its first five words ("medium close" a medium close-up, as "chest-up" is), or, when it leaves the
  words, the one the shot's own description leads with,
  `revisedFraming`, since the desk frames from the camera's and the review judges the words: "Locked-off 35 mm medium
  of …" makes a wide shot a medium, "Full-figure medium …" a medium the desk frames head to toe; a fix that gives no
  movement takes a locked-off camera from those words ("LOCKED OFF", "locked-off", a description that opens with
  "Locked"): static, on the `locked_off` move; and the lens the words name first ("35 mm"), `cameraWords`, since the
  desk moves a camera its move says moves and the review read "Camera says 'medium, tracking, 28 mm, tracking
  follow' while the description says 35 mm LOCKED OFF" (the hiking film's round 23); a movement that changes the
  shot's sets the move that names it (`locked_off` for static, else none, for the desk to make of the movement),
  since the desk keys a shot's move before its movement; applying a fix by hand and a review round's fixes change
  the shot alike, `revisionPatch`), `replan_scene` (the scene's shots planned again, then staged), `note`.
- **Rounds**: as the other reviews ([how a review runs](ai-review.md#how-a-review-runs)): fixes with priority 1–2 are
  applied, the scenes they touch staged again (`previz.stage`, `source: 'brief'`, with the notes), and the previz
  reviewed again, up to `settings.review.maxRounds`. A scene a person staged on the desk (`source: 'desk'`) is never
  restaged by a round: its fixes stay open for the person.
- **The gate**: like every review, the score (the mean of its dimensions) must reach `settings.review.threshold` and
  every dimension `settings.review.minDimension`, with no critical issue. A pass on autopilot approves
  `previz_approved`, and the storyboard starts.
- **Subject**: the storyboarded scenes' previz (subjects, state hashes, the clips each shot follows) and their shots'
  plans. `settings.review.previz` turns it off.

## The storyboard after the desk

From [prompt version 5](continuity.md#prompt-version) a frame whose shot follows its previz is drawn on it as the
finished keyframe (with `settings.previz.frameGuide` `exact`, the default; `loose` and `off`:
[what the previz carries](#what-the-previz-carries-into-frames-and-takes)): the previz poster is the first image ("the approved previz of this frame (its structure only)"),
and the request says to keep its composition, camera, lens and framing and every figure's and object's position,
size, pose and facing exactly, and to finish it: clean line art, full colour, richer lighting, rendering and
post-processing in the film's look, every figure and place as its references show it, no clay, grey or untextured
surface left; a colour previz's figures are named by colour, as stand-ins ([the render](#the-render)). The scene's
opening frame is not given (the previz holds the layout, version 4's rule). Version 4 projects keep their phrase byte
for byte.

The storyboard review is unchanged: it reviews the frames as frames.

## What the previz carries into frames and takes

The previz settles structure: who stands where, which way each one faces, the camera's side of the line, the order of
events and where the sun is. It settles nothing of the look. The research reviewed in December 2026 and the hiking
film's own tests agree:

- **Proxies help structure and cost finish.** Animated blockouts lifted cross-shot spatial consistency from 0.833 to
  0.952 on hosted models, Wan 3.0 among them ([ProxyGenBench](https://arxiv.org/html/2611.34457v1)). Clay references
  raised the staging checks of every model tested and lowered the "finished appearance" of two of three
  ([ClayBench](https://arxiv.org/html/2611.40848)). Both are preprints judged by models.
- **A re-rendered clip costs physics.** One review of the hiking film's scene 1 (December 10, 2026) scored takes
  re-rendered from the colour previz 4.7 and takes animated from frames drawn without it 5.8, dialogue 3 against 9.
  Three watches each on scenes 1–3 put the routes level ([tests](#tests-of-the-methods)): the re-render had the lowest
  physics score, and its dialogue scored 8 on two scenes of three.
- **Light does not carry by itself.** Continuity scored 3 in both: every frame and take lit its shot its own way
  ("Golden-hour backlight replaces the morning front light"). The desk's clips already shade with one sun fixed in the
  world (from the scene's time of day, with cast shadows), but no prompt said where it is, and a frame drawn on its
  previz is asked for "richer lighting". Saying it in every prompt did not stop the flips either.
- **Strict control costs naturalness.** Seven of ten professionals chose PrevizWhiz's "Faithful" setting over
  "Strict" ([PrevizWhiz](https://arxiv.org/html/2602.03838v1)); ProxyGenBench limits its proxy video to motion,
  camera placement and timing.

Four settings choose what the previz carries (`settings.previz`, Overview → Settings → Director's desk). The schema
keeps the first behaviour for stored projects; new projects draw their frames and film their takes from the shots
(`frameGuide: off`, `takes: frame`): frames drawn on the previz posters scored 6.0–6.3 against 6.5 without, takes
re-rendered from the clips 4.7 against 5.8 from frames, and none of the [tests](#tests-of-the-methods) found a way of
carrying the previz that scored better. A scene filmed as one request from its references ([reference
mode](multi-shot.md#reference-mode)) re-renders no clip whatever `takes` says, and a frame told the facts gets two
lights when the desk's camera and the scene's continuity disagree
([measured](first-pass.md#storyboards-at-8-december-11-2026)):

| Setting | Values | What it does |
|---|---|---|
| `facts` | `false` (default), `true` | Every frame and take of a shot the desk staged is told the desk's facts for it: a frame its blocking and light ("Blocking: Sammy is left of frame in the foreground, facing right; Rosie is right of frame, facing the camera. Behind them: pine wall. Light: the sun comes from the right."), a take its light and its moves ("Sammy walks from left of frame to the centre.") |
| `frameGuide` | `exact` (schema default), `loose`, `off` (new projects) | How a frame whose shot follows its previz uses the poster: `exact`, prompt version 5's request (keep the composition, camera, framing and every position, size, pose and facing exactly); `loose`, keep who is on which side, where each one stands, which way each one faces and where the light comes from, and frame, pose and draw freely within that; `off`, no poster: the frame is drawn from its words and references, as without a desk |
| `takes` | `previz` (schema default), `frame` (new projects), `route` | How a take of a shot that follows its previz is made: `previz`, [re-rendered from the clip](director-desk.md#previz-the-take-re-renders-the-staged-shot) (no first frame); `frame`, animated from its approved frame, as a shot without a previz; `route`, by the shot: one with no lines whose staging moves someone, framed wider than a medium close-up and not over a shoulder or as an insert, is re-rendered, every other one animated from its frame |
| `videoGuide` | `blueprint` (default), `motion` | What a re-rendered take keeps of the clip: `blueprint`, Wan's clay re-render (the clip as "the sole blueprint", changing "nothing except materials and colors"); `motion`, only the camera's placement and movement and the characters' paths and timing, every look from the references, with natural faces, speech and gestures |

- **The facts** are the desk's own sentences for the shot ([the blocking line](director-desk.md), stored as the clip
  previz's `shots[].line` and `moves`): the blocking at the shot's first frame and the light said from the shot's
  camera, so a reverse angle that turns a front light into a backlight says so, where a frame left to itself picks a
  light of its own. A take that starts from a frame sees its blocking, so it is told only the light and the moves; a
  re-rendered take is told all three. A shot without a ready previz, or one its staging left out, has no facts.
- **A loose frame** is asked: "The first image is this shot's previz, a rough 3D blocking with stand-in figures: keep
  who is on which side of the frame, where each one stands, which way each one faces and where the light comes from;
  frame, pose and draw freely within that, as the finished keyframe in the film's look, every figure and place as the
  other reference images show them, with nothing of the previz's mannequins, flat colours or untextured surfaces." Its
  label is "the previz of this frame (its blocking only)".
- **The motion guide** replaces the previz line of a re-rendered take with: "Video 1 is a rough previz of this shot
  with stand-in figures: use it only for the camera's placement and movement and the characters' paths and timing.
  Draw every character and place as the reference images show them, with natural faces, speech and gestures, and keep
  nothing of the previz's mannequins, flat colours or untextured surfaces."
- **Routing** follows the research's split: a still keeps an on-model face and speech, so dialogue, reactions and
  close shots are animated from their frames; a clip carries choreography, so a wordless shot in which someone walks
  or turns is re-rendered (13 of the hiking film's 85 shots).
- `facts` and `frameGuide` change a frame's request, so the frames drawn before are outdated, as after a change of
  prompt version; `takes` and `videoGuide` change only the takes made after them.

### Clipping and contact

A take re-renders the clip's collisions with it, and a take animated from a frame brings its own. The desk keeps gross
collisions out of its clips with its checks (`stands_inside`, `actors_overlap`, `walks_on_water`, `camera_inside`)
and its contact rules (a hug's arms round what it holds, a brace's hands a hand's thickness off the surface, a sitter
on its seat). They have limits, listed in the 3D-Editor's `docs/director-desk.md` (*Limits and known gaps*): a body in
a set piece is looked for at a shot's first, middle and last frames, two actors in one place at its first frame, an
arm or a leg nowhere, and a walk goes straight between its points. Testing arm and leg points every second frame
against the same geometry found 48 runs of a limb inside a set piece or another body in 8 of the film's 11 staged
scenes, none reported by the desk's checks and 13 of them between the frames it checks (December 10, 2026; 18 s of
CPU for all eleven).

Measured on the hiking film: 25 previz review rounds (rounds 49–73) raised about 21 contact problems among 644 issues
(8 of 102 criticals). A third were bodies in set pieces or in each other ("sunk through the deck", "the far arm passes
through the bark", "legs inside Sammy's"), two thirds missing contact (floating braces, seats on air, clasps that never
happen). Scene 1's takes animated from frames showed no clipping; their physics issues were the video model's own (a
weightless walk, a mushy paw, a hop with a jump in scale). A clean previz helps the takes that re-render it; the scene
review and a new take fix the rest.

### Tests of the methods

Each method was tried on scenes 1–3 of the hiking film (`prj_01m8kpnkh8r5rcg2`, branch `agile`, December 10, 2026),
arm by arm on the same staging, plan and cast: the scene's frames drawn where the arm needs them (the storyboard
review, three judge answers averaged) and approved, one take made for each shot, and the scene watched by
`clip.review` without fixes three times, every watch kept and their mean compared. Arms: **V** the defaults, every take
re-rendered from the previz (the newest such take of each shot, the missing ones made); **A** frames from words and
references, takes from frames (the 5.8 route; scene 1 only, its takes already made); **B** A's route with `facts`;
**C** B with frames drawn on the previz, `frameGuide: loose`; **D** C with `takes: route` and `videoGuide: motion`
(only the routed shots get new takes).

| Arm | Scene 1 | Scene 2 | Scene 3 | Mean | Storyboard review | Cost |
|---|---|---|---|---|---|---|
| V, re-rendered (defaults) | 5.17 (5.3, 4.6, 5.6) | 6.27 | 5.93 | 5.79 | | $6.78 (2 new takes) |
| A, frames from words | 5.77 (5.7, 5.9, 5.7) | | | | | $0.02 (the watches) |
| B, A with `facts` | 5.33 | 5.90 | 6.03 | 5.75 | 6.4, 5.2, 6.4 | $40.66 |
| C, B with `frameGuide: loose` | 5.90 | 5.73 | 5.77 | 5.80 | 6.8, 5.9, 6.6 | $44.02 |
| D, C with `takes: route`, `videoGuide: motion` | 5.13 | 5.97 | 5.60 | 5.57 | C's | $15.74 (6 new takes) |

- **No method moved the scene.** Paired with V on the same scene, B averaged −0.04, C +0.01 and D −0.22, each
  difference changing sign or size from scene to scene; the scenes themselves spread from 5.1 to 6.3, and three
  watches of one cut up to 1.0.
- **Drawing on the previz helps the boards, not the takes.** Loose previz frames beat frames from words on all three
  storyboard reviews (6.43 against 6.00 on average), and their takes scored the same (5.80 against 5.75). Their
  takes' reviews named fewer set pieces changing size or shape (0.7–0.8 a watch against 1.2).
- **The facts did not carry the light.** Reviews named a light that changes between shots 0.9–1.8 times a watch with
  the light sentence (B, C, D) and 1.0–1.3 times without it (V, A): "Sun jumps from frame left to frame right at the
  cut".
- **The re-render's cost is physics, not speech.** V had the lowest physics score (5.11 against 5.44–6.0) and the most
  physics issues (2.6 a watch against 0.7–1.7), while its dialogue scored 8 and 8.3 on scenes 2 and 3; scene 1's
  (5.7 against A's 8.3) did not repeat, and three watches put that scene's gap at 0.6, not one review's 1.1.
- **The motion guide let a stand-in through.** One routed take walked "two humanoid mannequins" through the trail
  (critical), and D's two routed shots took scene 1 down 0.8 against C's takes of the same shots.
- **Continuity is a third of every arm's issues** (163 of 544): set pieces that change size or shape between shots
  ("Sign changes size and points the wrong way"), light that flips at a cut, blocking that resets, a character drawn
  twice in an over-the-shoulder shot. Every method here shapes one shot at a time; none hands a shot's set, light or
  blocking to the next.
- Every take cost $0.28 a second of video, so a scene's full set of new takes (about 50 s) cost $12.6–15.7; the
  frames' images are not metered. Contact and clipping issues ran 0.6–1.7 a watch in every arm.

The defaults stay. The next tests go after continuity between shots (one location plate every shot of a scene sees,
set pieces drawn from one reference each) and are judged the same way: paired, three watches an arm.

## Configuration

| Variable | |
|---|---|
| `RIDEO_DESK_API_URL` | The 3D-Editor's server as rideo's server reaches it (`http://3d-editor:8080` in Compose); unset: no previz staging (`features.previz` false) |
| `RIDEO_DESK_API_TOKEN` | The 3D-Editor's `AUTH_TOKEN` (Compose passes `DESK_AUTH_TOKEN`) |
| `RIDEO_LANES` | `desk=1` by default |

One 3D-Editor container serves the desk page to browsers (`RIDEO_DESK_URL`) and its MCP endpoint to rideo's server
(`MCP_ENABLED`, its `AUTH_TOKEN` closing `/mcp` and `/api`): Compose puts the studio on the 3D-Editor's network
([deployment](../deployment.md#the-directors-desk)).

## Surfaces

| | |
|---|---|
| REST | `POST /api/projects/:id/previz` (`previz.generate`), `POST /api/projects/:id/clips/:clipId/previz {source?, notes?}` (`previz.stage`); the clip's `previz` in its document |
| MCP | `previz_generate`, `previz_stage` (the same `PrevizService`); `ai_review_run {stage: 'previz'}` |
| Web | the Director's desk section, its review panel, Overview → Settings → Director's desk |

## Observability

- Metrics: `rideo_previz_stagings_total{source,outcome}`, `rideo_previz_stage_seconds{source}`,
  `rideo_desk_api_calls_total{tool,outcome}`, `rideo_desk_api_call_seconds{tool}`; the review's as every stage's
  (`rideo_ai_reviews_total{stage="previz"}` …).
- Logs: every step with `projectId`, `clipId`, `jobId` and `deskProject`; the blocking's model and warnings; the
  3D-Editor's errors with the tool that failed.
- Errors: `desk_unavailable` (503: no 3D-Editor configured, or it does not answer), `desk_failed` (502: a 3D-Editor tool
  failed; the message names the tool), `invalid_input` ("plan the scene's shots first").

## Tests

- Unit: the stage table, skipping and the requirements (`packages/shared/test/workflow.test.ts`,
  `previz.test.ts`), the review's subject and fixes (`ai-review.test.ts`), the blocking schema and its conversion
  (`previz.test.ts`), shot-scoped re-blocking (the notes' shots, the plans, the kept marks and pieces:
  `previz.test.ts`), the colour legend of the frame and video prompts and the framing a description leads with
  (`prompt.test.ts`), the settings and their patch
  (`settings.test.ts`; what the previz carries: `previz.test.ts`), the blocking's input and model
  (`packages/server/test/unit/previz-input.test.ts`, `llm-tasks.test.ts`), a waiting job's params (`queue.test.ts`),
  the desk's facts in frames and takes, the loose and motion phrases, the routing and the frames a guide outdates
  (`directing.test.ts`).
- Integration (`packages/server/test/integration/previz.test.ts`, the fake 3D-Editor of
  `packages/mock-gateway/src/desk.ts`, which renders with ffmpeg): staging every scene, attaching clips and the desk
  state, the checked blocking, set pieces and beats, a scene's staging requests merged, a failed staging, a review
  round that restages, a revision that takes the framing its words lead with (the mock's fix for a "misframed" shot
  rewrites the words only) or, when it leaves them, the framing the shot's own words lead with, either on the
  locked-off camera the words say (a tracking or dolly camera made static on `locked_off`), a restaging that keeps the
  shots its notes do not name, the studio's 3D-Editor model on an endpoint of its own, the blocking model and the look a
  project sets, rendering a person's desk state, the gate and autopilot, and the stage skipped with the previz off;
  the 3D-Editor client against the fake MCP server (`desk-api.test.ts`); a previz used as the settings say: a loose
  poster or none, takes from the approved frame, routed, or re-rendered for the clip's motion alone
  (`directing.test.ts`).
- E2E (`e2e/previz.spec.ts`, desktop and mobile; the fake 3D-Editor served beside the mock desk page): the section,
  staging, the clips, the review, the gate, the blocking model and look and what the previz carries set in the
  settings dialog; the desk opened
  from the section (`e2e/director-desk.spec.ts`); the 3D-Editor model's card on the Settings page
  (`e2e/settings.spec.ts`).
