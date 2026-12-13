# Master takes and coverage

A scene made as shots in separate requests breaks at its cuts: light, positions and props change from shot to shot. A
scene made as one request with hard cuts holds better, and its cuts still fall where the model puts them. The route
that brought every score of the hiking film to 8 ([measured](first-pass.md#the-film-made-again-seen-december-12-2026))
is older than both: **one master take of the whole scene from a locked camera, and its shots cut from it**. Every
hook-up is the same performance, a single is a window of the take, a push is a move of the window, and nothing has to
be generated again to change a cut.

This page is the design of that route in the studio: what is asked of the video model, what is read from the take,
how the shots are cut from it, what is checked, and what a person or an agent can change afterwards.

## The end state

For a project whose scenes are master takes (`settings.generation.sceneTake: 'master'`), on a video model that renders a
scene from reference images (`sequenceStartOf(...) === 'references'`, [reference mode](multi-shot.md#reference-mode)):

| Step | What it makes | Where it is kept |
|---|---|---|
| `shot.group`, the request | one continuous take of the group's shots, the camera locked, each shot a beat with its time | the video, as the model made it (watermarked like every video the studio keeps, x264 CRF 14, `media/masters/`, asset kind `master`): `clip.masters[]` |
| the take is read | where every character is, twice a second; where the take is loud; what is said and when; where music is heard | `clip.masters[].cast`, `.sound` |
| the editor step | for every shot, the seconds of the take it plays and the window it looks through | `take.cover` |
| the cut | every shot's take: its seconds, seen through its window at the film's size, sharpened in proportion | `shot.takes[]`, as any take |
| the checks | a figure the frame cuts, the rows of the take behind the frame, a cut that lands inside a sound | `take.cover.framing`, `.rows`, `.notes`; the feedback's `soft` and `cutOff` signals |

Everything after the cut is as it was: a shot's take is a video file of its own, so the take's checks, the scene
review, the timeline, the three renderers and the feedback read it unchanged. The window is applied once, on the
server, from the take as the model made it, not at render time from a take that was already encoded twice.

**Constraints**

- A shot is never framed by eye: its window comes from where the figures are, and a window that cuts a figure is not
  used.
- No window leaves fewer rows of the take behind the frame than the film's rows divided by `coverage.maxPunch`.
- A window that moves is resampled at sub-pixel positions every frame.
- The master is kept: a shot can be cut again from it (`shot.recut`) without a generation.
- A model that cannot play a scene from references, or a group longer than its `max_duration_seconds`, is made as
  before ([multi-shot](multi-shot.md)).

## Settings

| Setting | Values | Schema | New projects | What it does |
|---|---|---|---|---|
| `generation.sceneTake` | `cuts`, `master` | `cuts` | `master` | a group of shots as a sequence with hard cuts, or as one master take the shots are cut from |
| `coverage.maxPunch` | 1–3 | 2 | 2 | the largest enlargement of a window (2: half the take's rows behind the frame) |
| `coverage.sharpen` | 0–1.5 | 0.7 | 0.7 | the unsharp amount of a window enlarged twice; less in proportion below, none on a whole frame |
| `coverage.push` | on, off | on | on | a whole-frame shot of `PUSH_MIN_SEC` or longer becomes a slow push toward its group |

They are in the project settings dialog's *Coverage* box (the window's controls are off while a scene's take is its
shots one after another) and in `ProjectSettingsPatchSchema`, so REST and MCP set them too.

## The request

`compileMasterTakeRequest` (`packages/shared/src/prompt/master.ts`) writes one request for the group, in the structure
HappyWan's guide gives (overview, reference assets, overall setup, shots):

```
<style header> <scene line> <the film-look line>
Reference images: Image 1 is Sammy (full body view); … Image 7 is the first frame of the take.
One continuous take of 24 seconds with no cut inside it. The camera is locked off on a tripod for the whole take:
it never moves, pans, tilts, zooms or reframes. The take starts as Image 7. The action, in order:
0:00–0:04: <shot 1's description and action>. <who speaks>: "…"
0:04–0:09: <shot 2's action> …
Characters (…): …  Location (…): …
Only a character who has a line in a beat speaks, and only then. <the sound line> <the physics line>
Avoid: a cut or a change of angle inside the take, camera movement, …
```

- **The beats are the plan's shots**, in order, each with its time in the take (the planned lengths, contiguous from
  0). A beat says what happens, not how it is framed: the framing is the editor step's.
- **The camera is locked** in words and in `parameters.camera_motion: 'fixed'`. The model's own camera moves stutter
  ([HappyWan repeats one frame in four](first-pass.md#happywan-repeats-one-frame-in-four)), and a window can only be
  fitted to figures that a moving camera does not carry out of it.
- **The start frame travels as a reference image.** A model in reference mode takes no first frame; the first shot's
  approved storyboard frame is sent among the references and named: `The take starts as Image N`.
- **References** are the group's cast and elements as in reference mode, two views a character, chosen within the
  model's `max_input_images`.
- **The size** is the project's `resolution`: a film shown at 1080 rows is shot at 1080 rows. A 720-row take punched in
  to a 1080-row frame is what [the first viewer called blurry](first-pass.md#what-was-wrong-measured).

`planShotGroups` forms master groups over all of a clip's shots, consecutive shots while their planned length fits the
model's `max_duration_seconds`, up to `MASTER_GROUP_MAX_SHOTS` (60); `max_shots` does not bound them (the take has no
cuts). A scene longer than the model's limit is several master takes. *Generate* on the clip makes only the groups
with a shot that needs a take, each as a whole master. A shot made again alone (*Regenerate*, a review's fix) is a take
of its own, rendered like any shot, with no cover: it does not hook up with its neighbours as a window of the master
does, so a shot whose frame is wrong is cut again instead ([cutting a shot again](#cutting-a-shot-again)).

The plan is made for it: when the scenes are master takes (`plansForMasterTake`), `clip.plan` is told that the scene is
filmed as one continuous take from one camera position, so its shots are framings of one action (a wide, then
singles and groups of the same moment), nobody crosses in front of another, and characters who will be framed alone
stand a clear step apart.

## The take is read

Three readings of the take as the model made it, before any cut (`locateTake`, `soundLevels` and `hearTake`,
`packages/server/src/jobs/handlers/coverage.ts` and `packages/server/src/media/coverage.ts`):

### Where everyone is

The vision model locates each character of the group in a frame of the take every `LOCATE_STEP_SEC` (0.5 s): the
whole visible figure and the head (`coverage.locate`). The frame is sent scaled so that its longer side is 1000 px and
padded to a 1000×1000 PNG, and the boxes are asked for in pixels of that picture: asked for fractions or thousandths of a
wide frame, the model scaled one frame in two wrongly; in a square picture pixels and thousandths are the same numbers
([measured](first-pass.md#the-instruments)). Frames are located `LOCATE_AT_ONCE` (4) at a time. A frame the model
cannot answer for is left out (`cast.failed` counts them); a take with fewer than half its frames located is not cut by
windows (every shot is the whole frame, with a note).

The take's own cuts (the footage analysis' scene filter) are stored with the boxes: a master should have none, and
when the model cut anyway, positions are never read across one.

### Where the take is loud

`soundIslands` reads the take's level every 50 ms (ffmpeg `astats`) and keeps the stretches above `ISLAND_DB` (−38 dB)
as islands, gaps under 0.1 s bridged. The takes' ambience sits near −50 dB and voices, laughs, steps and music above
−32 dB, so the gaps between islands are where a cut is clean. The level between the islands (`floorDb`) is the
take's [music-bed signal](../improvements.md): near −25 dB a bed lies under everything.

### What is heard

When the takes carry the model's own voices and the studio has an audio-visual model, the take is heard
`HEARINGS` (2) times (`coverage.hear`): every spoken line with who says it and its start and end, and every stretch
of music. A second of the take counts as music when at least a third of the hearings name it. The lines are matched to
the shots' written lines by their words; a line that is heard gives its shot's cut points something to hold on to.

## The editor step

`planCoverage` (`packages/shared/src/master/plan.ts`) is a pure function of the shots, the take's readings and the
settings. It decides, for every shot of the group, the seconds it plays and its window.

**Where a shot begins and ends**

1. The planned lengths, scaled to the take's real length, give each cut its expected time.
2. A cut between two shots may not fall inside a line of either: it is moved after the last line heard of the shot
   before it and before the first line heard of the shot after it (0.15 s clear of each).
3. Within `SNAP_SEC` (0.6 s) of where it then stands, a cut moves to the nearest point of a gap between sound
   islands, a twentieth of a second inside it; with no gap in reach it stays, and the shot's notes say that it cuts
   inside a sound, also when the take has no gap at all (a sound from its first frame to its last).
4. No shot is left shorter than `MIN_SHOT_SEC` (1 s).

**Its window**

| The shot | Its window |
|---|---|
| a wide (`extreme_wide`, `wide`), or everyone the take shows | the whole frame |
| a view from another place (`pov`, `insert`) | the whole frame, with a note: it cannot be cut from the take |
| anything closer | the tightest window of the film's aspect that keeps its characters (the speaker of its lines among them) whole or framed from the chest up and cuts nobody, enlarging at most 1.6 for a `medium`, 1.8 for a `medium_close` or an `over_shoulder`, `coverage.maxPunch` for closer; under `MIN_PUNCH` (1.12) the whole frame |
| someone stands too close to be left out | framed with the shot's characters, and the notes say so: on a rock of four friends a single is often a two-shot |
| no window cuts nobody (a subject at the take's very edge, no room above a head) | the whole frame, with a note |
| a planned push or pull (`dolly_in`, `zoom`, `dolly_out`) | the window moves between its own size and one `MOVE_SCALE` (0.85) as tight, kept only if nobody is cut on the way |
| two shots in a row whose windows are nearly alike (sizes within a third, more than half shared) | the second takes the first's window: a cut between two near-identical windows of one take reads as a jump |
| a whole-frame shot of `PUSH_MIN_SEC` (6 s) or longer, with `coverage.push` | a slow push from the whole frame to the window of everyone in it (at most 1.25), kept only if nobody is cut on the way |

The solver and the check are the same rules run both ways ([framing from the figures](#framing-from-the-figures)).

## Framing from the figures

`packages/shared/src/master/framing.ts`. For a window at a moment a character is:

| State | Meaning | |
|---|---|---|
| `out` | nothing of it in the window, or at most 2 % of its box (a located box's edge is not exact) | fine |
| `in` | the whole figure inside | fine |
| `framed` | the head whole, the body cut by the bottom edge only, below the chin and with more than 12 % of the figure left out | fine: a medium or a close framing |
| `edge` | on a whole frame: the figure touches the take's own edge | a note: an entrance, an exit |
| `clipped` | the head whole, under 12 % of the figure outside a side or the top | a note when it lasts more than 30 % of the shot |
| `sliced` | an edge passes through the body, or cuts the feet off | **the frame cuts a figure** |
| `headcut` | an edge passes through the head | **the frame cuts a figure** |

On the whole frame of a take a figure whose head is whole and whose body runs to the bottom edge is `sliced` (feet
cut by the take's own frame) when nearly all of it is there, measured in head heights against the same character seen
whole in that take, and `framed` otherwise; it counts when it lasts more than 30 % of the shot, since a moment of it
is an entrance, an exit or one wrong box.

`lintFraming` checks a shot over its time, every 0.25 s; `solveWindow` returns the tightest window (in steps of
1/80 of the take's width, placed in steps of 1/160) in which every subject is `in` or `framed` at every moment,
nobody is `sliced`, `headcut`, `clipped` or at an `edge`, and nobody the shot excludes shows at all; anyone else may
be in it whole or framed. Among the windows of that width it takes the one
with a tenth of the frame above the heads and the subjects centred. It often answers that a single is not there to be
had: four friends on one rock have no valid window but the one that holds all four.

## The cut

`coverFilter` (`packages/shared/src/master/cut.ts`) writes the ffmpeg filter of a shot's take; the server runs it on
the master (`cutCover`, `packages/server/src/media/coverage.ts`), from `cover.in` for `cover.out − cover.in` seconds:

| The window | The filter |
|---|---|
| none (the whole frame) | `scale` to the film's size (lanczos) |
| still | `crop` (exact) → `scale` (lanczos) → `unsharp` |
| moving | `fps` → `format=yuv444p` → `perspective` with the window's corners as expressions of the frame number (`eval=frame`, cubic, `sense=source`; its counter `on` starts at 1, so the move's share is `(on − 1)/(n − 1)`) → `scale` → `unsharp` |

- **Sub-pixel moves.** `zoompan`, `crop` and `scale`+`overlay` place a window on whole pixels, so a slow push holds
  for frames and then jumps: 0.42 px a frame of jitter on a still picture against 0.06 with the window's corners placed
  by `perspective` ([measured](first-pass.md#what-was-wrong-measured)).
- **Sharpened in proportion.** A window enlarged m times gets `unsharp=5:5:a:5:5:0` with
  a = `coverage.sharpen` × (m − 1), at most `coverage.sharpen`, and none under 0.1: 0.7 at 2×, nothing on a whole
  frame. At that strength no halo was found on the hardest edges of the film; at 1.0 one begins.
- **One encode from the model's file.** The cut is x264 CRF `COVER_CRF` (16), the sound AAC 192 kb/s; the take then
  goes through `finishTake` (watermark, credentials, poster) like any other. A moving window is encoded at
  `COVER_MOVE_CRF` (12): at 16, x264 holds flat areas still for frames and a slow push steps (0 to 2.2 px a frame
  where the filter alone, encoded losslessly, moves 0.6 to 1.6), at 12 its steps spread by 0.2 px.

## The checks

Each cut take carries what was measured (`take.cover`):

- `rows`: the rows of the take behind the frame, on the scale of a 1080-row film
  (`rowsBehind`): 1080 for a whole frame of a take as large as the film, 540 for a window half its height.
- `framing`: the figures the frame cuts, from `lintFraming` of the window that was cut.
- `notes`: what the editor step decided and could not do (a single that was not there, a cut inside a sound, a take
  whose cast could not be located).

The export's feedback hands them to the review as measured signals
([the yardstick](feedback.md#the-yardstick)): `soft` lists the shots with fewer than 1080 rows (under 540 also an issue
of its own), `cutOff` the figures a frame cuts. The scene review before the edit reads them the same way. A camera that shakes cannot come from a window (the corners are exact) and the take's own
camera is locked; a measured `shaking` signal for a model's own camera moves is not built.

## Cutting a shot again

`shot.recut` (`POST /api/projects/:id/clips/:clipId/shots/:shotId/recut`, MCP `shot_recut`; both call
`ClipService.recutShot`) cuts a shot's take again from its master, without a generation:

```jsonc
{ "subjects": ["chr_…"],            // who the shot is of: the window is solved again
  "window": { "from": {x,y,w,h}, "to": {…}, "ease": "inOut" } | null,   // or an explicit window; null: the whole frame
  "in": 12.4, "out": 15.1 }          // or other seconds of the take
```

It refuses a window that cuts a figure (`coverage_cuts_a_figure`, with the figures in `errors`) unless `force` is
set, and a shot whose take was not cut from a master (`coverage_no_master`). The new take is the shot's selected take;
the one it replaces stays in `shot.takes` (`derivedFrom.op: 'recut'`).

In the studio a take cut from a master shows its cover on its card (*whole frame*, *window · 756 rows*, *push*; a
warning when its frame cuts a figure or it has fewer than 540 rows, with the notes in its tooltip), and **Frame again**
opens a dialog: who the shot is of (the cast the take shows, ticked as it is now), the whole frame, and the seconds of
the master it plays. The new take is marked *cut again*.

## Documents

```ts
// packages/shared/src/schemas/coverage.ts
TakeCast   { stepSec, frames: [{ t, cast: { [characterId]: { body, head } } }], cuts, failed, model, at }   // boxes in fractions
TakeSound  { islands: [[start, end]], floorDb, lines: [{ characterId, text, start, end }], music, hearings, model, at }
CoverWindow { from: { x, y, w, h }, to?, ease }                                                          // fractions of the take
TakeCover  { masterId, in, out, window | null, subjects, rows, framing: FramingIssue[], notes }

// packages/shared/src/schemas/clip.ts
Clip.masters: ClipMaster[]   // { id, video, shotIds, jobId, createdAt, request, gatewayTaskIds, cast, sound }
Take.cover: TakeCover | null
Take.request.multiShot.cut: 'detected' | 'aligned' | 'planned' | 'master'
```

## Observability

| Metric | Labels | Meaning |
|---|---|---|
| `rideo_master_takes_total` | `outcome`: `cut`, `whole` (its cast could not be located) | master takes made |
| `rideo_coverage_shots_total` | `framing`: `whole`, `window`, `push`, `fallback` | shots cut from a master |
| `rideo_coverage_cut_figures_total` | | cut takes whose frame still cuts a figure |
| `rideo_coverage_recuts_total` | `outcome`: `cut`, `refused` | shots cut again |

Logs carry `jobId`, `projectId`, `clipId` and the master's id; the editor step's decisions are logged once per group
(`'cut the master take'`: every shot's seconds, window and notes).

Errors: `coverage_no_master` (409), `coverage_cuts_a_figure` (422).

## What is not built

- **An editor that reads the picture.** The editor step places cuts from the plan, the sound and the figures. It does
  not look for a beat inside the take, so a payoff the model plays late can fall across a cut
  ([improvement 95](../improvements.md)); a shot can be cut again by hand.
- **Inserts and plates** ([improvements 87 and 96](../improvements.md)): what a gesture points at is not planned or made.
- **Stray music taken out of a take** ([improvement 93](../improvements.md)): the stretches are found (`sound.music`);
  removing them needs a stem separation the gateway does not offer.
- **The repeated frame** ([improvement 92](../improvements.md)): the camera is locked instead; nothing is repaired.
- **A fix made inside its master.** A shot a review asks to generate again is made alone, as a take of its own; making
  its group's master again with the fix in its beat would keep the performance whole, at the price of the whole take.
- **A speaking view of each character** ([improvement 84](../improvements.md)).
