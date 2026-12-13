# Multi-shot generation

Some video models render a whole sequence in one request: several shots separated by hard cuts, described in the
prompt (mm-gateway publishes how many as `limits.max_shots`). One call per scene instead of one per shot keeps
the light, the set and the faces continuous across cuts, and costs fewer calls. Rideo plans shots exactly as before
and, when the clip's video model is multi-shot, generates **groups** of consecutive shots in one request, splits
the result at its cuts with the same scene-cut detection the footage analysis uses, and verifies every shot.

## When

`clip.generate` uses groups when all of these hold (otherwise it generates shot by shot):

| Condition | Why |
|---|---|
| the project's video model has `max_shots ≥ 2` (a pinned model; `auto` resolves to the first model) and `settings.generation.multiShot` is `auto` (default) | the model renders several shots |
| the dialogue mode is not `native` | native audio is conditioned per speaker sample, shot by shot |
| at least two consecutive shots need a take and have no directing controls that need a request of their own (an image start frame, an end frame, a motion reference) | those shots are generated alone |
| a shot that joins a group has no approved storyboard frame (one may open a group: the frame starts the sequence) | an approved frame is where its shot starts, and a sequence starts only from its first shot's frame |
| for a model whose limits say `exclusive_frames_and_references` (Wan 3.0, HappyWan) whose sequences start from a frame: every shot of the group shows only characters of its first shot, and lasts at most 5 s | the request carries the first shot's frame and no references, so the model knows only the faces in that frame; Wan 3.0's guide gives each shot of a sequence 2–5 s. A sequence that starts from references has neither limit ([reference mode](#reference-mode)) |

Groups take consecutive shots while the group has at most `max_shots` shots and its planned length fits
`max_duration_seconds`. A shot that cannot join a group is generated alone. `shot.group` jobs run like `shot.generate`
jobs (lane `video`).

A storyboarded scene whose frames are all approved is therefore made shot by shot, each take from its own checked frame,
and that stays the default. *Decided* (November 7, 2026): rendering a scene in one request is a person's choice: leave
unapproved the frames that should follow on from the shot before, or turn the storyboard off. On the plans of fp39 it
gained 0.5 to 0.7 on the three scenes that no prop carries and lost 0.3 to 0.6 on the one a kite carries, even with the
kite's frames approved ([measured](first-pass.md#a-scene-rendered-in-one-request-measured-not-the-default)).

## Planning for sequences

A sequence can only form from shots that can join it, so when the project's video model renders sequences from a
first frame (`max_shots ≥ 2` and `exclusive_frames_and_references`: Wan 3.0, with `generation.sequenceStart: frame`) and multi-shot is `auto` and the
dialogue is not `native` (`plansForSequences`), the plan is made for them: `clip.plan` plans shots of at most 5 s
(`plannedShotRange(limits, {sequences: true})`; the writer's longest line follows) and is told so
(`sequence: {maxShots, maxDurationSec}`), and it opens the scene with a shot that shows every character in it, so the
shots after it show only faces its first frame has. Planned for single takes, the swimming film's scene 7 was made
again as six shots, four of them single takes (longer than 5 s, or opening on one panda), and only one sequence of
two shots formed.

## Request

```
<style header> A multi-shot sequence of 3 shots separated by hard cuts.
Shot 1 [0-5s]: <description>. Action: <action>. Camera: <framing, movement or move; lens>. Dialogue: …. Hard cut.
Shot 2 [5-9s]: …. Hard cut.
Shot 3 [9-15s]: ….
Characters (keep identities exactly as described and as in the reference images): …  Location (…): …
```

The shot labels carry their time in the sequence, contiguous from 0, as Wan 3.0's guide writes them
(`Shot N [start-end s]:`), so the cuts land where the plan puts them.

The first shot's start frame is its verified keyframe (or its approved storyboard frame), the references are the
union of the group's cast and elements within `max_input_images` (a cast sheet when needed, R3), the duration is the
group's planned total, and the seed is the first shot's.

A sequence carries sound when its takes carry the model's own voices (`dialogue.mode: off` with
`generation.includeAudio`): each shot's lines are in its shot line, in its speaker's voice (`Rosie says, in a clear,
bright voice: "…" Lip sync.`), and the sound line follows the cast ("No BGM, no music…"). With TTS dialogue the
sequence is silent and each shot's lines are spoken by TTS (below). One voiced Wan 3.0 sequence of five shots and five
lines put every line, word for word and in the right voice, inside its own shot ([improvement 50](../improvements.md)).

## Reference mode

On a model that takes a first frame or reference images but never both (`exclusive_frames_and_references`), a
sequence that starts from its first shot's frame knows only the faces and the place that frame shows, and on HappyWan
that request drifted; the whole scene asked for from every character's and place's references, with no frame, kept
its set, light, faces and costumes across every cut ([measured below](#happywan-the-scene-in-one-request-in-reference-mode-measured)).
With `settings.generation.sequenceStart: 'references'` (`frame` in the schema, `references` for new projects) such a
model's sequences start from references (`sequenceStartOf`; a model that takes both keeps sending both):

- **Groups.** The scene is one request within `max_shots` and `max_duration_seconds`: an approved storyboard frame
  does not hold its shot out of the group (no frame starts it), a shot that follows its previz clip joins (no clip is
  re-rendered in a sequence: `needsOwnRequest(shot, { previz: false })`), and no shot is held to 5 s or to the first
  shot's cast. The plan is not made for frame-started sequences (`plansForSequences` is false), so shots keep the
  model's range up to `PLANNED_SHOT_MAX_SEC`.
- **The request.** No frame and no keyframe drawn for it; the references of the group's cast and elements, chosen
  within the video model's own `max_input_images` (two views a character), each named before the shots in HappyWan's
  words: `Reference images: Image 1 is Sammy (full body view); Image 2 is Sammy (three quarter view); … Keep every
  character, place and prop exactly as its images show it.`; one grade for the whole film (`FILM_LOOK_LINE`: true
  colours, neutral white balance, no golden haze or light rays unless the scene's light calls for them), which held
  three scenes made apart within +9° of hue where they drifted +25° without it; and, when the model voices the lines,
  `Only a character who has a line in a shot speaks, and only in that shot.` (`ONLY_SPEAKERS_LINE`).
- **Renders.** The scene is rendered once and kept whole: a shot whose segment fails its checks keeps it as its
  take, with what failed on its report, and is never made again alone, which loses the scene's continuity
  ([measured](#happywan-the-scene-in-one-request-in-reference-mode-measured)). `settings.generation.sequenceRenders`
  (1, also for new projects; at most 3) renders it again while a shot fails, each shot keeping its best segment over
  the renders. In the studio (the hiking film, December 11, 2026) the six scenes allowed a second render all used it,
  and it bought nothing the scene review could see: the six scenes whose takes came from one render reviewed 6.37 on
  average (continuity 4.7) and the five put together from two or three renders 6.42 (continuity 4.8), for twice
  the renders ([measured](first-pass.md#the-hiking-film-in-the-studio-december-11-2026)).

**As a master take.** With `settings.generation.sceneTake: 'master'` (`cuts` in the schema, `master` for new projects)
the request in reference mode is not the shots one after another but one continuous take of the whole scene from a
locked camera, its beats with their times, and each shot is cut from it as a window and a time range: every hook-up
is the same performance. The groups are planned over all of a clip's shots, up to `MASTER_GROUP_MAX_SHOTS`, and a
shot that fails its checks re-renders its whole master. The take, the editor step that reads it and the cut are
[coverage](coverage.md); its segments carry `take.request.multiShot.cut: 'master'` and `take.cover`.

Measured on HappyWan; Wan 3.0 takes the same request (references, `Image N`, up to 30 s) but was not measured this
way: a project on Wan 3.0 can keep `frame`. A scene's request is long (the hiking film's: 14,000–21,500 characters
for 6 to 11 shots, under HappyWan's 25,000) and slow: with four at once, HappyWan took 19 to 21 minutes a scene, past
the 1,200 s the studio used to wait for a video task, so `RIDEO_GATEWAY_TIMEOUT_VIDEO_SEC` is 3,600 by default. A take
keeps its request up to `TAKE_PROMPT_MAX` (40,000 characters): at 20,000 the 11-shot scene's takes could not be saved
and its paid render was thrown away.

## HappyWan: the scene in one request, in reference mode (measured)

Tested directly against mm-gateway on December 10, 2026 (no studio jobs; scene 1 of the hiking film, 7 shots and 4
lines in 27 s; every frame read by eye, no vision model), HappyWan held a scene together only when the whole
scene went in one request **with references and no frame**:

| How the scene was asked for | What the cuts kept |
|---|---|
| One request, two views of each character, the location and the prop as reference images (Image 1–6) | every shot on plan (cuts within 0.2–0.5 s of their times), the same sign, trail, pines, light, faces and costumes across all seven cuts, each line in its own shot and the wordless shots silent; of two takes of the same request, one clean and one with a second-long crossing at the start of a walk |
| The same with one view of each character | as above, but a walk crossed in front of the other panda |
| One request from a first frame (a Seedream still of the scene), no references | the look drifted to another plush style by the third shot, the sign grew a second plank, clouds came and went |
| The same references plus the still as Image 5 | the still's mistake (a sign at waist height) in every shot |
| Seven requests, one a shot, the same references | each shot good alone; across cuts the sign changed sides, a sun flare came and went and the blocking reset |

The request that worked: the style, the place and its light, who is in which image ("Sammy is the panda in Image
1 and Image 2"), the voices, "Only the panda who has a line in a shot speaks" and the sound (no music), then the
shots as `Shot N [start-end s]:` lines, each with its framing, every character's side of the set piece, the action
and the line (`says: "…"`); 1080P, sound on. Two takes of it took 10 and 22 minutes; HappyWan has no seed, so a
scene is best made twice and the better take kept. This is the opposite of the sequences above for models with
`exclusive_frames_and_references`, which keep the first shot's frame and drop the references: on HappyWan that is
the request that drifted ([improvement 72](../improvements.md)).

### A film longer than 45 s (measured)

HappyWan makes at most 45 s, so a film is made scene by scene. Scenes 2 and 3 of the hiking film (24 and 28 s, the
film 79 s with scene 1 above) were made five ways on December 10–11, 2026, every take read frame by frame and its
colour measured (`signalstats` hue, scene 1 at 116°):

| How scenes 2 and 3 were made | Characters | Locations | Colour cast against scene 1 | Wall time | Seconds billed |
|---|---|---|---|---|---|
| Each scene its own request, references only | as scene 1 | as their references | +25° and +23° (scene 2 went golden) | scenes in parallel, 9–20 min | the scene's |
| The same, with one film-look line in every prompt ("the same clear, neutral morning daylight as every other scene … no golden or orange haze, no visible light rays") | as scene 1 | as their references | +9° (scene 2) | in parallel, 21 min | the scene's |
| Each scene an extension of the one before (`operation: extend`, the video alone: HappyWan takes nothing else) | as scene 1, from the video | invented: a winding forest brook for the planned glade stream | +9° and +16° | one after another, 43–45 min a scene | the scene's and the one before's |
| Each scene with the one before as Video 1, plus its references | as scene 1 | as their references | +13° and +13° | one after another, 15–35 min a scene | the scene's and the one before's |
| Each scene with scene 1 as Video 1, plus its references | as scene 1 | as references, but scene 1's trail sign stood at the bridge | +13° and +17° | in parallel, 15–54 min | the scene's and scene 1's |

Every way kept the characters and cut each scene on its plan. The best is the cheapest: every scene in parallel,
each one request in reference mode with its own location and prop references and the same film-look line, then
joined. A video passed on from scene to scene carries the look but costs time (scenes wait for each other, each
request reading a reference video takes longer) and the input's seconds; an extension cannot take a location's
references, and a shared earlier scene leaks its props. What colour drift is left is matched afterwards: shifting
scene 2's chroma to scene 1's mean took its golden cast from 140° to 103°, though not the haze its prompt had asked
for ("long soft shafts of light"), which only the prompt removes.

### Remaking a clip in the middle (measured)

A scene in the middle of the film is remade alone, as every scene is made: the same references and film-look
line put the remade scene 2 between scenes 1 and 3 with its colour cast at +9° (above). A shot in the middle of a
scene is the harder case: remaking the whole scene puts every other shot at risk again. Two real flaws were
repaired six ways on December 11, 2026 (take G's shot 4, where Sammy never points, and take F2's shot 5, where he
stands in front of Rosie for a second), each repair spliced back at the shot's own cuts, read frame by frame, its
sound measured. HappyWan takes a video by URL only, so the cut-out pieces were served from the demo server's public
address (a static route of its Caddy):

| Repair | G's shot 4 | F2's shot 5 | Fit with the shots around it | Time and cost |
|---|---|---|---|---|
| The same shot cut from another take of the scene (an editor's splice, no model) | fixed, from F2 | fixed, from G | the same look and voice; nothing to match | seconds, nothing generated, given two takes of the scene |
| The shot made again from the original's own first and last frames (frames mode; the last alone where the first held the flaw) | fixed | fixed | exact at both cuts: it starts and ends on the original's frames | 2–4 min, the shot's seconds |
| The take up to the flaw extended by the shot (`operation: extend`, the piece by URL) | fixed, framed as the original | fixed, framed a little wider | continues the take's place, light and characters | 9 min, the shot's seconds and the piece's (12–16 s) |
| The shot made again alone, with the scene's references | fixed | fixed | one of two drew the sign lower and framed wider than its neighbours | 5 min, the shot's seconds |
| The flawed shot alone edited (`operation: edit`, the piece by URL) | it points, but an unasked camera drift was added | not fixed: an edit keeps its input's motion | 3 dB quieter than its neighbours | 4.5 min, the shot's seconds twice |
| The whole scene edited, the change confined to the shot in words | it points, with the same drift, and the other shots redrawn (SSIM 0.90–0.97 against the original) | not fixed | the other shots change too | 45–47 min, the scene's seconds twice |

Every repair that landed kept the line and the level (the new shot within 3 dB of the old) and Sammy's pitch
(390–444 Hz against 421–444 in the take's other lines). So: make two takes of every scene and cut a flawed shot
from the other take when it is clean there; otherwise make the shot again from its own clean first and last frames
and splice it in, or, when the rest of the scene from the flaw on is wrong, extend the take up to the flaw. An edit
changes what things look like, not where they move: it mends neither a gesture cleanly nor a blocking, so a flaw of
motion is never sent to one. The extension and the edit need the piece at a public URL; mm-gateway neither uploads
a `data:` video nor hosts one, so the studio has to serve it ([improvement 72](../improvements.md)).

## Splitting and verification

The result is analysed with the shared scene-change filter (`select='gt(scene,0.3)',showinfo`, parsed by
`parseAnalysisLog`), and the cuts it finds are matched to the plan's (`multiShotBoundaries`): the planned durations,
scaled to the render's length, give each cut its expected time, and each expected cut takes the nearest cut found
within 0.45 of the shorter of its two shots (at most 1.5 s), in order, choosing the most cuts and then the closest. An
expected cut that finds none keeps its expected time. The split is `detected` when every cut was found, `aligned` when
some were, `planned` when none. The model keeps its own timing: Wan 3.0 cut a 3/4/3/4/3 s plan at 3.3, 8.1, 10.5 and
14.2 s, and cut riding's 5/4/4/3/3/4/3/4 s plan 1.3 s off its fourth planned cut; each take keeps its segment's length.
Until November 2026 the cuts split the video only when there was exactly one fewer than shots, and the planned times
otherwise: a render with one cut too faint to find was split at the planned times throughout, and a flash counted as a
cut threw every segment off ([one request](first-pass.md#a-scene-rendered-in-one-request-measured-not-the-default)).
`rideo_sequence_splits_total{cut}` counts the splits. A detected cut is its new shot's first frame, rounded to the
millisecond (10.042 for 10.0417), so a segment ends, and the next begins, half a frame before it: cut at the rounded
time, a take ended on one frame of the next shot, which the jump check saw.

**A render that missed its cuts is rendered again.** A render in which the split finds at most half the cuts its plan
expects (`missedCuts`) cannot be split into its shots: most of its segments would hold parts of two. Wan now and then
joins two shots with a dissolve, a second of double exposure that the scene filter does not see: fp53's kite 2 found
one of its four cuts (two dissolves, and a cut a second earlier than its tolerance allows). With
`settings.generation.rerenderMissedCuts` (on for new projects, off in the schema; *Render a sequence again when the
split misses its cuts* in the project settings) such a render is rendered again from the same first frame and prompt,
with the next attempt's seed, while the group's renders stay within `consistency.maxAttempts`, and the render that found
the most cuts is split. Made again, that scene found all its cuts and reviewed 6.77 and 6.97 against 6.03
([measured](first-pass.md#a-render-that-missed-its-cuts-made-again)). A render that still misses them is logged
(`the render has fewer cuts than its plan`) and split as found; its segments' checks find what is wrong.
`rideo_sequence_rerenders_total` counts the renders made again.

Each segment is cut with its sound and checked like a single take
([quality checks](continuity.md#quality-checks-in-the-gate)): its identity against its own shot's characters and
elements (R4) and, with the quality checks, the judge's physics and cast-in-frame verdict, its own jumps (a segment
split at the planned durations may hold a cut) and, when it carries voices and an audio-visual model is set, its
shot's lines heard (`sound.check`). A render whose every segment passes is used whole (continuity across its cuts).

- An identity-only group (silent, without the quality checks) is generated again (seed offset per attempt) up to
  `maxAttempts`; then every shot keeps its best segment (a failed one stays failed, for review or override).
- A voiced or checked group is rendered once (again only when it missed its cuts, above). Every segment must pass, so a
  whole render passes less often than one
  shot does (at the swimming film's 94 % first-attempt rate, eight shots pass together 61 % of the time), and another
  render costs the whole sequence again. A shot whose segment fails keeps it as a failed take and is made again
  alone (`shot.generate`, with its own attempts and the scene's reference frame), starting from the segment's first
  frame (`startFrame`; `firstFrameSource: sequence`), so the remake keeps the sequence's light, water and props: made
  from new keyframes, scene 7's two remakes came back at sunset and among rocks that the sequence did not have. A
  continuous shot starts from the shot before it, as any continuous shot does (that last frame is the sequence's
  too). The first frame is trusted only when what failed was the segment's sound or its physics: a segment whose
  identity failed, that showed someone who is not in the shot, or that jumped may open on the wrong picture (scene 7's
  fourth segment opened on Sammy before cutting to Rosie, and its remake from that frame failed the same way), so
  it is made again from a new keyframe. The group's job waits for the remakes.

The segments are checked at the same time, four at once: each check waits on the judge and the listener, and eight
segments checked one after another made a scene take 30 minutes against 16 for single takes.

`rideo_sequence_segments_total{outcome}` counts the segments that passed and failed.

Each segment becomes a take of its shot, finished like any take (watermark, C2PA, poster, last frame), with
`take.request.multiShot = {index, of, cut: 'detected' | 'aligned' | 'planned' | 'master'}` and the group's task. TTS dialogue is spoken per
shot and attached as `take.audio` (lip sync `none`); the Dialogue track plays it.

## Surfaces

Nothing new to call: `POST …/clips/:clipId/generate` (and the batch) choose groups. `settings.generation.multiShot`
(`auto` | `off`) turns it off per project, `settings.generation.rerenderMissedCuts` renders again a render whose cuts
the split misses, `settings.generation.sequenceStart` (*A sequence on a model that takes a frame or references*) and
`settings.generation.sequenceRenders` (*Renders of a scene while a shot fails*) are [reference mode](#reference-mode),
`settings.generation.sceneTake` (*A scene's take*: shots one after another, or one master take) and the
`settings.coverage` group are [coverage](coverage.md#settings);
the clip review marks multi-shot takes (`shot 2 of 3`).

## Mock gateway

`mock-multishot-v1` (`max_shots: 4`, up to 20 s) renders the shots of a multi-shot prompt as segments with different
textures and the same identity signatures, separated by hard cuts at the planned durations, with sound when asked
(`include_audio`), so the sound check hears each segment's lines. `mock-happywan-v1` has HappyWan's limits (a frame
or references, up to 45 s, 59 shots and 50 images) for [reference mode](#reference-mode): with no frame, its segments
take the identity signatures of the references. `blendCuts(n)` (or `metadata.mock_blend`) makes the
next `n` sequences one continuous picture with no cut, as a render whose shots dissolve into each other looks to the
split.
