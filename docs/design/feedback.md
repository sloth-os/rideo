# Feedback on the finished film

The consistency gate judges takes one at a time. Nobody judges the film until a person watches it, and by then what
is wrong (a sun that jumps between cuts, a scene that tells nothing, skis through a leg, the same medium shot eight
times) is spread over hours of footage. **Feedback** watches every export of a story project with the vision model,
and listens to it with the [audio-visual model](settings.md) when one is set, with the whole project in hand
(screenplay, cast, shots, takes and their reports), and writes:

- **scores** for the dimensions of a good film, for each scene and for the film (the screenplay and the storyboard get
  an [AI review](ai-review.md) of their own before any video is made);
- **issues**, each pinned to a time in the export and to the shot that made it;
- **recommendations**, as many as are useful, most important first, each one with an **action** Rideo can apply
  (regenerate a shot with a revised prompt, re-plan a scene, change a setting);
- the **retrospective**: what to improve in how the film was made, from the run's own numbers (cost, time, retries,
  failures), written after every project so the next one goes better.

## Dimensions

`FEEDBACK_DIMENSIONS` (shared) is the table; the model scores each 0–10, and the overall score is the weighted mean of
the dimensions that have a score.

| Id | Weight | What is judged |
|---|---|---|
| `storytelling` | 2 | clear setup, goals, conflict, turns and payoff; scenes follow from each other; the pace serves the story; the dialogue moves it |
| `continuity` | 1.5 | across cuts: time of day, light direction, weather, wardrobe, props, positions and screen direction match |
| `character` | 1.5 | the same faces, bodies and outfits all film long |
| `temporal` | 1 | inside shots: no morphing, flicker, popping or stray cuts; smooth motion |
| `physics` | 1 | weight, gravity, momentum, contact with the ground, anatomy, objects keeping their shape and number |
| `realism` | 1 | believable light, materials, scale and depth, a camera that behaves like a camera, no AI artefacts |
| `cinematography` | 1 | framing, composition, coverage, lens choice, camera movement |
| `editing` | 1 | shot lengths, rhythm, cut points, transitions, no repetition |
| `dialogue` | 1 | heard (`feedback.listen`), so only with an audio-visual model: every line spoken as written, clear for the film's dialogue level, in its character's voice, lips in sync, nothing said that the script does not say |
| `sound` | 0.5 | measured (loudness on target, no long silences or clipping, lines that fit their shots) and, with an audio-visual model, heard (ambience that fits the place, no stray music or noise, a clean mix): the mean of both |

## How a film is watched

`export.feedback` (lane `llm`) runs after the export succeeds:

1. **Signals** (ffmpeg on the export, no model): black stretches (`blackdetect`), frozen stretches
   (`freezedetect`, 1.5 s), long silences (`silencedetect`, 3 s at −50 dB) and **unexpected cuts**: scene changes
   (`select='gt(scene,0.4)'`) farther than 0.3 s from every cut of the render timeline are jumps inside a shot. Plus
   numbers from the project: shot lengths, runs of the same framing, takes in the cut by consistency state (passed,
   unverified, overridden), quality-check failures, lines faster than `WORDS_PER_SECOND`, loudness against its target,
   the length against the target. And what the stills cannot show, from the takes' covers
   ([coverage](coverage.md#the-checks)): `soft`, the shots that are blow-ups of their take, with the rows of real picture
   behind the frame on the scale of a 1080-row film, and `cutOff`, the figures a frame cuts (`headcut` or `sliced`) and
   for how much of the shot. Signals become issues on their own (`source: signal`): a shot under 540 rows is a major
   `realism` issue, a figure the frame cuts a major `cinematography` issue.
2. **Frames, and the scene with its sound.** For every video item of the render timeline, frames at 15%, 50% and 85%
   of the item, 384 px wide, side by side in one labelled strip (`Shot C3·S2, 41.0–46.0 s`). Consecutive strips show
   each cut from both sides. The frames come from the item's clean part (`clean`): its own incoming transition and the
   next item's, where two shots are blended, are left out (unless that leaves less than half a second). The swimming
   film's second feedback sampled 85% of short scene exits inside the 0.5 s crossfade into the next scene and called
   the blend a critical ghost double exposure, twice. When the scene is watched (`review.watchScenes`) or heard (an
   audio-visual model), it is also cut once from the export as a video with its sound: 480p (360p past 90 s), H.264 CRF 32, mono AAC at 48 kb/s, at most 7 MB (a longer scene is encoded at the
   bitrate that fits; one that still does not fit is not heard).
3. **Scenes.** The picture: `feedback.scene`, one vision call per clip, with the film (title, logline, genre, tone,
   style, dialogue level), the scene (heading, location, time of day, continuity, summary, action, dialogue), the
   scenes before and after it, the cast (compact identities), every shot (time range, description, action, camera,
   dialogue, who is in it, its take's consistency and quality), the signals inside the scene, and the strips. The
   answer: scores, a summary, strengths, issues (shot, dimension, severity, title, detail, where in the shot) and
   recommendations (shot, dimension, priority, title, detail, action). With `review.watchScenes` on, the vision model
   also gets the scene's video after the strips, every shot says where it is in it (`video`), and the stills are an
   index to it (an endpoint that takes no video falls back to the strips, [AI review](ai-review.md)). Each scene is
   watched `review.judgeSamples` times and its scores are their mean ([watched more than once](#watched-more-than-once));
   the prompt is the project's rubric ([the yardstick](#the-yardstick)). The sound, with an audio-visual model, at the
   same time: `feedback.listen` gets the same input with the cast's voices and where each shot is in the scene's
   video, and the video, and answers only for what is heard: the `dialogue` and `sound` scores, the **transcript**
   (every line heard, with its time and speaker), and issues and recommendations about dialogue and sound, placed by
   shot or by time in the scene. The two answers make one review of the scene. Each model judges what it does best: in
   the panda demo, `qwen3.8-omni-flash` watching a 70-second scene of 14 shots on a ski slope as one video reported a
   critical "teleportation" to the lodge and back for each of shots 2 to 14, which no frame shows, while the strips,
   one labelled still per shot and position, pinned every issue to a frame; the same model heard all 61 lines and who
   said them.
4. **The film** (`feedback.film`, a text call, `review.judgeSamples` of them): the project (logline, synopsis, outline with purposes), every
   scene's scores, summary and main issues, the signals and the run's numbers. The answer: the film's scores (the
   arc and pacing are only visible here), the summary, strengths, recommendations across scenes, and production
   lessons for the retrospective.
5. **Assembly** (deterministic): scene issues get their export time from the render timeline (the shot's item plus
   where in the shot) and keep their clip and shot; recommendations are ordered by priority, then the score of their
   dimension; ids are stable (`i1…`, `r1…`); the film's scores fall back to the duration-weighted mean of the scenes'
   scores (under the anchored rubric only storytelling and editing are the film review's, the other six are that mean);
   `sound` is computed from the signals (and averaged with the heard score). The transcript is compared with
   the lines of each shot (`dialogueDelivery`, shared): each utterance counts for one shot, the one within ±1 s whose
   lines it matches best, and a line with fewer than `LINE_HEARD_RATIO` (0.6) of its words heard is an issue (`dialogue`, major, `source: signal`) with a `regenerate_shot`
   recommendation unless one already names that shot; the counts are kept as `signals.dialogue`. The Markdown report
   is written and stored.

A scene call that fails after its retries leaves that scene without scores (`scenes[].error`), and the run still
succeeds with the others; without a gateway only signals, `sound` and the retrospective are written (`model: null`).
Cost: one vision call per clip plus one text call (a 118-shot film: 21 calls, 118 strips), times `review.judgeSamples`. Listening adds one
audio-visual call per clip: the panda demo's nine minutes were about 300,000 input tokens, 2–8 minutes a scene.

## What a score is worth

Measured on December 12, 2026 with an offline copy of the scene reviews
([first pass](first-pass.md#the-yardstick)):

- **The scale has no anchor.** Passages of two professional animated shorts (*Caminandes 3*, *Big Buck Bunny*), each
  with a plan written from the screen, were reviewed like any scene: 5.0 and 5.5 for the picture, continuity 4.0, the
  same with the scene's video watched. The review took a focus pull for a morph, a nearer butterfly for a change of
  size, an over-the-shoulder foreground for a character off model, motion blur for an action that never happens. The
  hiking film's best new scenes score 6.4 to 7.4 on the same review, above those films: on this scale 8 marks nothing
  a production can reach.
- **The level moves with the wording, the order of versions holds.** Rewordings of `feedback.scene` (what craft is,
  what a still cannot show, the plan as intent, anchors) moved the same pictures by two to three points and none put
  the professional scenes on top. Under any one wording, versions of the same scene keep their order, within 0.3 of
  noise at three watches. A scene's scores compare its versions; they do not grade it.
- **The vision model takes the scene's video** (`watching`), and with it pins faults to a time that three stills
  miss (teeth in an open plush mouth at 8.2 s and 18.2 s).

A rubric chosen on a calibration set was then tried on a whole film
([first pass](first-pass.md#the-film-made-again-december-12-2026)). **Rubric 4** is this prompt with four changes:
what is craft and what is a mistake are listed; the plan is the makers' intent, not a contract; the scene's video is
watched, the stills only an index to it; and the scores follow from the issues listed (no major issue in a dimension:
8 or more; a major: 7 or less; a critical: 5 or less), three watches averaged. For the film, the six dimensions that
weigh the scene reviews are the scenes' mean weighted by length, and the film review gives storytelling and editing on
the same anchors. On it *Big Buck Bunny* scores 8.5, a cut broken on purpose fails on storytelling and editing, the
export's scenes fail on continuity or on motion inside shots, the export as a film scores 7.4 (continuity 6.6,
editing 6.0) and the film made again 8.4, with every score at 8 or more. It is built as the anchored rubric
([the yardstick](#the-yardstick)).

**What the review cannot see.** That film was then shown to a viewer, who called shots shaky, blurry and cut off
([first pass](first-pass.md#the-film-made-again-seen-december-12-2026)). All three were there to be measured: every
moving window juddered, half the shots were blow-ups with under 540 rows of real picture behind the frame, a third
sliced a figure or cut a head. The review looks at stills 384 px wide and a 480p video at about a frame a second,
where softness and judder do not show, and a figure cut by the frame was not among its mistakes. **Rubric 5** names
framing faults and adds three measured signals to the ones a scene already carries (stray cuts, frozen and black
frames): `soft` (the rows of the take behind each shot's frame), `shaking` (the frame's jitter in pixels a frame) and
`cutOff` (the figures the frame cuts, and for how much of the shot), which the review is told to treat as seen. Under
it the same film scores temporal 7.0, realism 5.1 and cinematography 5.3; shot again at 1080P, framed against the
located cast and rendered once, it scores temporal 8.92, realism 8.41 and cinematography 8.45, every score at 8 or
more (8.39 overall), storytelling and editing on the line (8 from forty-nine and forty-seven of its last fifty film
reviews). The stock review gives both films 6.2. Rubric 5 is the anchored rubric, with `soft` and `cutOff` measured
and `shaking` not ([the yardstick](#the-yardstick)): a score of 8 says nothing about steadiness.

**Six watches are one reading.** The same cut of that film was rendered twice, the second time with a 0.2 unsharp mask
on some shots (frames 44 dB apart), and each render was watched six times a scene. The scenes' 88 scores agree within
0.19 on average; but all six watches of the second render call the teeth in an open mouth major where four of six
watches of the first called them minor, and that scene's character score went from 8.3 to 7.0. Watches of one file
agree with each other more than with watches of another encode of it: a score's spread has to be taken across
samplings of the picture, not across watches of one file ([watched more than once](#watched-more-than-once)).

## The yardstick

`settings.review.rubric` chooses the prompts of the scene and film reviews: `stock` in the schema (the prompts as they
were), `anchored` for new projects. Both answer the same JSON, so everything after them is the same.

| | `stock` | `anchored` |
|---|---|---|
| The scale | 10 = a professional feature film, 5 = clearly visible problems | anchored on finished films: a studio-made short 9 or 10; 8 = good, a flaw or two a general audience does not notice on one viewing; 7 = one mistake it notices; 6 = a few; 5 = mistakes in most shots |
| Scores and issues | independent | the scores follow from the issues listed: no critical or major issue in a dimension, 8 or more (9 or 10 with nothing listed); a major, 7 or less; a critical, 5 or less |
| What counts | anything the strips show | a mistake a general audience sees at normal speed; craft is not one (focus pulls, motion blur, perspective, an over-the-shoulder foreground, a held pose, a locked camera); stills cannot prove that something did not happen; the plan is the makers' intent, not a contract; a frame that cuts a figure where no cameraman would is a mistake |
| The measured picture | not read | `soft` and `cutOff` of the scene's shots, treated as seen and listed as issues of their shots |
| The film's scores | the film review's, else the scenes' mean | storytelling and editing from the film review, on the same anchors (8 or more unless the audience would lose the thread, miss a turn or feel the pace drag); the other six the scenes' means weighted by length |

The scene review before the edit (`clip.review`, [AI review](ai-review.md#scenes-before-the-edit)) takes the same
prompt and the same measured signals, so its gate at 8 and the export's scores are on one scale and it records its
`rubric`. `feedback.listen` has one prompt for both rubrics. `settings.review.watchScenes` (off in the schema, on for
new projects) gives the picture's reviewer each scene's video ([how a film is watched](#how-a-film-is-watched)).

**The measured picture** comes from the cover each shot cut from a master take carries
([coverage](coverage.md#the-checks)): the rows behind its window, and the figures its frame cuts, checked every quarter
second against the cast located in the take. A take that is a render of its own has no cover and is not measured.

**Not built.** `shaking` (the frame's jitter from its motion fields): the studio's own moving windows are sub-pixel
moves ([coverage](coverage.md#the-cut)), so what would shake is a model's own camera move. The calibration set kept
with the tests (professional scenes with plans written from the screen, a cut broken on purpose) that a change of the
review's prompt or model must pass ([improvement 79](../improvements.md)). The review video at a second size.

### Watched more than once

`settings.review.judgeSamples` (1 in the schema, 3 for new projects) is also how many times an export's feedback
watches each scene and reviews the film. Each watch of a scene takes its stills a little before or after the others
(6% of each shot apart, centred on 15%, 50% and 85%): watches of one picture agree with each other more than with
another sampling of it. Every score is the mean of the answers that give it; the summary, issues and recommendations
are those of the answer nearest that mean (a mean of words would list each issue three times). The spread, the
highest answer less the lowest, is kept for each score of each scene (`scenes[].spread`) and of the film (`spread`:
the film reviews' for what they judge, the scenes' mean spread for the rest), and the panel shows it beside the
scores: two versions whose scores differ by less than their spread read as the same. A watch that fails leaves the
others; a scene whose every watch fails has an `error`. Watches run at the same time, and as many fewer scenes at once.

## The document

`feedback/<id>.json`, one per export (`feedbackIdFor(exportId)`: running it again replaces it; the history keeps the
earlier one):

```ts
type Feedback = {
  id: string; exportId: string; jobId?: string;
  status: 'running' | 'succeeded' | 'failed'; error?: string;
  createdAt: string; updatedAt: string;
  model: string | null;                       // the vision model; null without a gateway
  listener: string | null;                    // the audio-visual model that heard the scenes, if any
  listened: boolean;                          // the scenes were heard
  timelineCommit: string | null; durationSec: number;
  overall: number | null;                     // 0–10
  scores: Record<FeedbackDimension, number | null>;
  rubric: 'stock' | 'anchored';               // the yardstick that scored it
  samples: number;                            // watches of each scene and reviews of the film, averaged
  watched: boolean;                           // the scenes were watched as video, not only as strips
  spread: Partial<Record<FeedbackDimension, number>>; // highest less lowest across the samples
  summary: string; strengths: string[];
  scenes: { clipId: string; index: number; title: string; start: number; end: number;
            scores: Partial<Record<FeedbackDimension, number>>; spread: Partial<Record<FeedbackDimension, number>>;
            summary: string; error?: string }[];
  issues: {
    id: string; dimension: FeedbackDimension; severity: 'critical' | 'major' | 'minor';
    title: string; detail: string; start: number; end: number;        // seconds of the export
    clipId: string | null; shotId: string | null; shot: string | null; // "C3·S2"
    source: 'vision' | 'signal';
  }[];
  recommendations: {
    id: string; priority: 1 | 2 | 3; dimension: FeedbackDimension;
    title: string; detail: string; issueIds: string[];
    action: FeedbackAction | null;
    status: 'open' | 'applied' | 'dismissed';
    appliedAt?: string; appliedBy?: Actor; jobId?: string;
  }[];
  retrospective: { area: 'quality' | 'cost' | 'performance' | 'reliability' | 'ux';
                   title: string; detail: string; source: 'rule' | 'vision'; rule?: string }[];
  signals: FeedbackSignals;                   // the measurements of step 1
  report: MediaRef | null;                    // media/reports/<exportId>-feedback.md
  previousFeedbackId: string | null;          // the feedback `retakes` compares with
  retakes: { clipId: string; shotId: string; shot: string; recommendationId: string | null;
             before: { takeId: string; issues: number }; after: { takeId: string; issues: number };
             outcome: 'better' | 'same' | 'worse' }[];
};
```

### Actions

| `action.kind` | Fields | Applying it |
|---|---|---|
| `regenerate_shot` | `clipId`, `shotId`, `description?`, `action?`, `negativePrompt?`, `framing?`, `movement?`, `characters?` | updates the shot with the revised fields (the same service as the shot editor) and regenerates it (`shot.generate`, priority of a user regenerate); `characters` names who is in frame after the change, the shot's cast becomes those of the project's characters; the new take replaces the old one in the cut only when it passes every check ([when a fix does not pass](#when-a-fix-does-not-pass)) |
| `replan_scene` | `clipId`, `direction?` | re-plans the scene's shots (`clip.plan` with the direction added to the scene) and generates them |
| `settings` | `patch` (project settings) | applies the patch (for example quality checks on, a higher threshold, the storyboard on, cast only) |
| `note` | – | nothing to apply: the recommendation is advice for the editor or the next film |

**Who is in frame.** A fix may bring a character into the shot ("put Rosie's head and pink beanie at frame right") or
take one out. Without `characters` the shot's cast stayed as planned, so the gate's cast check counted the character
the fix asked for as an extra: in the panda demo's third pass four of thirteen fixes failed every attempt that way
while their takes showed what the recommendations asked for.

Applying or dismissing records who and when on the recommendation (a commit like any other edit). An action that no
longer fits (the shot was deleted, the export's cut changed) fails with `feedback_stale` (409).

### When a fix does not pass

A fix's new take used to replace the cut's take whenever its identity passed, even when its other checks failed. In
the panda demo's second pass that was right for one shot (the new take failed only a jump check but showed panda Rosie
where the old one had a human child) and wrong for another (the new take put a human girl on the chairlift where the
old one had a stray cut). Which of two flawed takes is better is a person's call, so:

| The fix's take (`take.jobId` = the recommendation's `jobId`) | The cut | The panel |
|---|---|---|
| not there yet | unchanged | *Regenerating…* (or the job's error) |
| passes every check: identity passed or overridden, and the quality checks passed or off (`takePassesChecks`) | shows the new take (`replace_source` on every item of the shot) | *Fixed: the new take passed its checks and is in the cut* |
| fails a check | keeps the previous take | *Not fixed*, with the new take's issues and **Use the new take**: it selects the take and puts it in the cut in one commit (`take_select` with `inCut`) |

The outcome is derived from the documents (`fixOutcome`, shared), so the REST API, MCP and the panel agree, and a
take a person put in the cut later shows as theirs. A fix made while the judge was down is unverified and shows *Not
fixed* until the judge is back: a re-check that passes it puts it in the cut, and it shows *Fixed*
([re-checking](character-consistency.md#re-checking-unverified-takes)).

### What changed since the last feedback

A fix passes the gate's checks, but whether it fixed what the feedback saw shows only in the next export. The swimming
demo's 23 priority 1 fixes all passed their checks and went into the cut, and the next feedback scored 6.5 against
6.2 with continuity unchanged, with nothing to say which shots got better. So when a feedback is written, every shot
whose take in the cut changed since the project's previous feedback (the latest succeeded one of another export) is
compared (`compareRetakes`, shared, deterministic). Its takes come from the two exports' render timelines, so this
holds whether the new take came from a fix, a scene review or a person, and after a feedback was run again:

| Field | What it is |
|---|---|
| `before`, `after` | the take in each export, and the issues pinned to the shot in each feedback, weighted by severity (critical 3, major 2, minor 1) |
| `recommendationId` | the previous feedback's recommendation whose job made the new take, when it is still recorded |
| `outcome` | `better` (`after` < `before`), `worse` (`after` > `before`) or `same` |

The results are on the document (`retakes`, with `previousFeedbackId`), in the report (*What changed since the last
feedback*), in the retrospective (rule `retake_results`: how many shots with a new take got better, stayed the same or
got worse, naming the worse ones) and on the panel under the scores (`23 shots have a new take since the last
feedback: 15 better · 6 same · 2 worse`). Stored documents are read as they were written, so a feedback
from before this comparison has no `retakes` and every reader takes it as none (the Exports page once failed to
render for such a project, and the tab's editor worker with it).

### What a fix costs

The panda demo's strip review recommended regenerating 68 shots, 27 of them at priority 1: at least $100 at that run's
prices, with nothing on the screen to say so. When the feedback is written, each `regenerate_shot` and `replan_scene`
recommendation gets an `estimate {usd, videoSeconds, attempts}` (`fixEstimate`, shared):

- the video seconds are the shot's length (a re-planned scene's shots together) times `attempts`, the mean attempts of
  the project's selected takes (at least 1): what a shot of this film has cost so far;
- the dollars price those seconds with the project's pinned video model (`settings.models.video`, else the model of
  the shot's take) and add a keyframe image per attempt for a shot without an approved storyboard frame, from
  `RIDEO_PRICES`; `usd` is null when the video model has no price;
- a `settings` change or a `note` costs nothing and has no estimate.

The panel shows `≈ $1.65 · 6 s of video` on each recommendation and, above the list, **Apply the priority 1 fixes**
with their count and total (the open priority 1 recommendations with an action, applied one after the other).

## Retrospective: improvements after every project

The retrospective turns the run into a list of improvements, so every finished project leaves behind what to do
better. Rules are data (`RETROSPECTIVE_RULES`, server), each a predicate over the run and a message with its numbers:

| Rule | Area | When |
|---|---|---|
| `gate_first_try` | quality, cost | fewer than 60% of shots passed identity on the first attempt (names the character who failed most) |
| `discarded_generations` | cost | more than 20% of the video seconds generated were discarded (failed attempts, replaced takes) |
| `unverified_takes` | reliability | takes in the cut were never verified (the judge was down) |
| `overridden_takes` | quality | takes in the cut were overridden |
| `quality_failures` | quality | takes in the cut failed the temporal or physics check |
| `llm_retries` | reliability | language or vision calls were turned away for load and made again |
| `queue_wait` | performance | shots waited longer in the queue than they ran (raise the video lane) |
| `slow_shots` | performance | the slowest tenth of shots took more than 10 minutes |
| `failed_jobs` | reliability | jobs failed (by kind, with the most common error) |
| `cost_per_minute` | cost | the estimated cost per finished minute, or the models without a price |
| `low_dimension` | quality | the film's two lowest dimensions, with the setting or step that addresses each |
| `unexpected_cuts` | quality | the signals found jumps inside shots |
| `framing_runs` | quality | runs of more than three shots with the same framing |
| `rushed_lines` | quality | lines faster than `WORDS_PER_SECOND` for their shot |
| `undelivered_lines` | quality | lines of the script were not heard in the film (listening feedback) |
| `target_missed` | quality | the film is more than 10% off its target length |
| `retake_results` | quality | shots have a new take since the previous feedback: how many got better, stayed the same or got worse ([what changed since the last feedback](#what-changed-since-the-last-feedback)) |

Each message's counts agree with their nouns and verbs ([voice](../brand.md#voice)): "1 line is too long for its
shot", "3 lines are too long for their shots", "1 of 12 lines is not heard in the film".

The film call adds lessons the rules cannot see (`source: vision`). The retrospective is part of the document and of
the report, and the [insights](observability.md#insights) page lists it next to the run's numbers.

## The report

The Markdown report (`media/reports/<exportId>-feedback.md`, on WebDAV with the project's media) has the scores, the
summary and strengths, the issues by scene with their times, the recommendations, the retrospective, the signals and
the run's cost and time. People read it in any WebDAV client; agents read it through MCP.

## When it runs

`settings.feedback.auto` (on by default): when an export of a story project succeeds, `export.feedback` is queued
(`dedupeKey: feedback:<exportId>`). Exports of footage edits, animatics, cut-downs and language variants get it only
on request. On request: the export card's *Get feedback*, REST and MCP.

## Surfaces

| REST | MCP |
|---|---|
| `POST /api/projects/:id/exports/:eid/feedback` → `{feedback, job}` (202) | `export_feedback {projectId, exportId}` |
| `GET /api/projects/:id/feedback` → `Feedback[]` | `feedback_get {projectId, exportId?}` (the latest when no export is given) |
| `POST /api/projects/:id/feedback/:fid/recommendations/:rid/apply` → `{feedback, job}` | `feedback_apply {projectId, feedbackId, recommendationId}` |
| `POST /api/projects/:id/feedback/:fid/recommendations/:rid/dismiss` → `feedback` | `feedback_dismiss {projectId, feedbackId, recommendationId}` |

Every surface calls `FeedbackService` (`server/src/domain/feedback.ts`). Running feedback and applying or dismissing a
recommendation need `project.edit`; a `settings` action also needs `project.manage`
([accounts](accounts.md#users-roles-and-projects)).

**UI.** Each export card shows its feedback: the overall score, a bar per dimension, the summary and *Show feedback*,
which opens the full feedback (scenes, issues with *Play from here* on the export, recommendations with *Apply* and
*Dismiss*, their estimated cost and *Apply the priority 1 fixes* ([what a fix costs](#what-a-fix-costs)), the
retrospective, *Download report*). The card names the yardstick (*Watched by … as video · anchored rubric · each
scene watched 3 times*; nothing more for the stock rubric watched once) and shows beside each score half its spread when there is one (`8.2 ±0.4`: the samples were
0.8 apart); a scene's badges do the same. A take cut from a master take shows its cover on its card (*whole frame*,
*window · 756 rows*, *push*; a warning when its frame cuts a figure or it is under 540 rows) and *Frame again*
([coverage](coverage.md#cutting-a-shot-again)). Long lists scroll inside the panel; on phones the panel takes the
screen. The Inbox announces finished feedback (`Feedback ready`).

## Observability

Logs carry `projectId`, `jobId`, `exportId` and `feedbackId`. Metrics: `rideo_feedback_total{outcome}`,
`rideo_feedback_score{dimension}` (histogram of the film scores), `rideo_feedback_spread{dimension}` (histogram of
the film's spreads, when sampled more than once), `rideo_feedback_recommendations_total{action,
outcome}` (applied, dismissed, stale), and the language and vision calls under `rideo_llm_calls_total{task}`.

## Mock gateway

`feedback.scene` answers from the input: scores lower for shots whose quality check failed or whose take is not
`passed`, an issue for every signal inside the scene, and a `regenerate_shot` recommendation (with a revised
description, and the scene's whole cast in frame) for the lowest shot. `feedback.listen` scores `dialogue` and `sound` and hears every line except those of
shots whose description says the speaker mumbles. `feedback.film` averages the scenes and adds one lesson. The
anchored prompts carry the same task markers, so the mock answers them the same way.
`sound.check` hears the shot's lines the same way, music when the description asks for it, and nothing in a shot
without lines. Tests drive a full
export → feedback → apply → regenerate loop on it.
