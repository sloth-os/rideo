# Right the first time

The [reviews of every step](ai-review.md) catch what is wrong before the video is paid for, but every review that
fails costs a round: a model call, the rewrites or redraws it asks for, and another review. A take that fails costs a
paid video again. The cheapest fix is the one that is never needed: each step's **first** result, before any
revision or regeneration, should pass its review. This page describes how the makers of each step aim at what their
reviewer scores, and the gate that holds every score at 8.

## The image model never saw its references

Found on November 3, 2026, and it changes how to read this page: **every image up to fp44 was drawn from its prompt
alone.** The studio sends reference images inline (`data:` URIs, `MediaStore.pngDataUri`). mm-gateway parses an inline image
into the part's `data` (`translators/rest.py`, since 52fce2b9e, August 11), and its `volcengine` provider, which serves
`doubao-seedream-5.0-pro`, forwards only `url`:

```python
kwargs["image"] = [i.url for i in request.input_images() if i.url]
```

So Seedream gets none of them, and nothing reports it. Asked only to "draw the first reference image again" with a panel of two
pandas attached, it drew graduation classes and dockworkers (fp44). The video route keeps the URI as `url`, so Wan does get its
first frames.

With that line patched on an eval copy of the gateway (`i.url or f"data:{i.mime_type or 'image/png'};base64,{i.data}"`, as its
`openrouter` provider does), and the provider accepting all of them (fp45):

| The same prompt, drawn from a scene's panels | References dropped (fp44) | Delivered (fp45) |
|---|---|---|
| Likeness to the panel (SSIM at 720×405) | 0.27–0.42 | 0.55–0.97 (8 of 13 at 0.95 or more; the lowest were drawn again to a correction) |
| Identity check | 0 of 8 passed: no panda in the frame | 13 of 13 passed |

What to discount on this page: anything measured about what the image model does with an image, because it tested the prompt
alone. That is the [desk](#the-desk-on-request)'s camera views ("the image model did not follow"), frame edits, the scene's
opening frame as a reference, ten references against six, a character's views drawn from their anchor, the sheets' cast
references and fp43's frames from panels. What stands: what goes by words (the writers, the reviewers, the planner's rules,
framings spelled out) and what Wan did with its first frames (fp42's takes from panels).

mm-gateway has the fix since f3ff138, and the real-model suite and the demo server run it (`e2e/real/env.ts`).

## What the first pass scored

The riding demo (`prj_01m63xqksfnddtj9`, image of 13b849c, qwen3.8-max reviewing, 2026-10-29) was the first run of
the reviewed autopilot on real models. Its first rounds, before any automatic fix:

| Step | Round 1 | Lowest dimensions |
|---|---|---|
| Screenplay | 7.5 | feasibility 5, continuity 7, pacing 7 |
| Cast | 7.9 | consistency 5.2, likeness 7.9 |
| Storyboard (stage) | 6.9 | blocking 5, continuity 6, feasibility 6, pacing 6.5 |
| Storyboard (10 production scenes) | 5.9–7.5 | continuity 3–6, blocking 5, feasibility 5–8 |
| Scenes (12, watched before the edit) | 5.8–7.4 | continuity 4–6, temporal 5–8 |
| Takes (80, watched whole) | 6.3 on average, 18 of 80 at 8 or more | – |
| Export feedback | 6.4 | continuity 4, temporal 5 |

Most of what round 1 found was asked for by the maker itself:

- The **screenplay** writer was never told what the video model cannot film. Its reviewer was, and marked feasibility
  5 for four characters riding side by side (two pandas and their ponies), mounting a pony, a bouncing trot and a
  carrot held in a paw: all in `VIDEO_MODEL_FACTS`, none in the writer's prompt.
- The **cast** was drawn from a head-and-shoulders front view: that view was drawn first, from text alone, and every
  other view was drawn from it. Below the shoulders each view invented the outfit again (a helmet strap black in one
  view, pink in another; a girth that became a chest strap), and the reviewer, which asks for one whole figure per
  reference, marked the busts down. Places and props were drawn twice (`establishing` and `angle`, `detail` and
  `angle`) and the second view reinvented them (a barn with a different roof, a basket with another weave), though
  the shots use only one reference per place or prop.
- The **shot planner** sized a shot to its lines at 2.2 words a second, while the storyboard reviewer judges pacing
  at "about two words a second, plus a beat": every shot sized to the planner's rule was too short for the reviewer.

## The gate at 8

`settings.review` (docs/design/ai-review.md#the-gates) has a third bar:

```ts
settings.review = {
  threshold: number;       // 5–9.5: the lowest overall score a stage review passes with
  sceneThreshold: number;  // 4–9.5: the lowest overall score a scene review (and the cut) passes with
  minDimension: number;    // 0–10: the lowest score any one dimension may have
  …
};
```

A review passes when its overall score reaches its threshold, no issue is critical and **every** scored dimension
reaches `minDimension`: a screenplay of 8.6 with continuity at 7 does not pass (`continuity 7/10, below 8`). New
projects are created with all three at **8**. The schema keeps the old bars (7, 6 and a dimension floor of 4), so a
project made before keeps its gates. The project settings show the three bars under *Review gates*.

`stageVerdict` (screenplay, cast, storyboard, a production scene's storyboard, the cut) and `clipReviewVerdict` (a
scene) take the floor from the settings; the blocking reason names the dimension, its score and the floor.

## One rubric for the maker and the reviewer

What each reviewer scores is data, `REVIEW_RUBRICS` (shared): per stage, each dimension with what the reviewer asks.
The reviewer's prompt lists it, as before, with the same words and the same scale (10 = ready to shoot, 7 = good with
small fixes, 5 = clear problems). The task that makes the step gets the same list, as the criteria its result will be
reviewed on, with the bar: every dimension 8 or more on the first review.

| Maker | Its reviewer | What the maker now gets |
|---|---|---|
| `screenplay.generate`, `screenplay.extend` | `screenplay.review` | the screenplay rubric; `video`: what the video model renders well and badly and how long its shots are (`VIDEO_MODEL_FACTS`, the facts the reviewer gets); `castOnly` |
| `clip.plan` | `storyboard.review` (the frames drawn from the plan) | the storyboard rubric (composition, continuity, coverage, storytelling, feasibility, pacing); `video` |

The reviewers are not changed: a higher first score has to come from a better first draft, not from a softer judge.
The rubric moved into shared code, and the reviewers' prompts are rendered from it word for word.

**One change, a person's decision** (November 1, 2026): screenplay `feasibility` judges a moment the brief itself
asks for by how filmably the screenplay stages it, never by its being there. Through fp4–fp32 the reviewer marked
down the briefs' own events (four characters riding together, a kite that falls every time he runs) at 5–7 in every
run, so no screenplay that kept its brief could reach 8, and a draft that dropped them lost `brief` instead. The
writer gets the same words, as it gets every dimension. Feasibility scores from fp33 on are not comparable with
earlier ones. With the decision worded only as "how filmably it is staged", fp40's reviewer still marked down the
kite's repeated failed runs and its catch in the tree and the four riders' finish as major, staged as the writer's
rules stage them; so the criterion names the filmable forms it accepts (its hardest part across a cut or off-screen;
many characters far off and small, at a walk or standing; a repeated event as two or three slow, separate attempts;
a fall or a catch as a slow settle seen in its before and after), the same words the writer gets. The person decided
the filmable form; this list is the implementation's reading of it, and a softer judge on those forms than the decision
alone: feasibility scores from fp41 on are not comparable with fp33–fp40. Feasibility rose from 5 and 6.7 (fp32) to 6.7–7.3
(fp41), an eighth of the screenplay's score, so most of that score's rise from 7.4 to 8.08 is in the other dimensions.

The writer also gets the rules the reviewer's dimensions imply and that it used to break, in this order:

- **The brief first.** Every character, place, landmark and event the brief names is on screen, in its order; a hard
  moment is made filmable, never dropped, split or softened. Told only what the video model cannot film, the first
  measured writer (fp1 below) split the brief's side-by-side ride into one rider at a time, left out the slide into
  the hay and never showed the barn: brief 5, with a critical issue.
- **Feasibility.** Every scene and beat is written around at most three characters on screen (a rider and the animal
  ridden count as two): the others are out of it and come back later. Only a moment the brief itself puts together
  (riding side by side) shows them all, once, far off and small, said as where it happens rather than as a shot. A step the
  video model cannot show (mounting, putting on equipment, opening a latch) happens across a cut with a visible before
  and after (at the mounting block, then in the saddle). Every action takes its slowest, simplest form that still
  tells the story (a walk before a trot, a pole stepped over at a walk, the pony standing still before Sammy slides
  off), one motion at a time. A quick repeated motion becomes one or two slow movements (one big bounce at the trot);
  fine hand work becomes a broad gesture with a big object (carrots in a wide bucket). Thin, loose parts (a string,
  a strap, a tail, a loop) are never wrapped round, tied to or looped over anyone and nothing turns on their path, and
  what a bag holds stays out of sight until the beat that takes it out: fp33's reviewer marked down a kite string
  looped round Sammy's forearm through three scenes and a sandwich kept in view in an open backpack, both the
  writer's own details, once feasibility no longer marked down the brief's events.
- **Density.** A scene holds about one clear action for every five or six seconds, with its lines between them.
- **Setups.** Every prop and landmark a later beat needs is set up earlier, where it stands (the hay pile in the
  corner of the paddock), with its state.
- **No shots.** The writer never writes shots or camera words ("a wide view shows"): the reviewer marks them down, and
  the shot planner frames the scene.
- **A last pass.** Before it answers, the writer goes through its screenplay moment by moment against
  `video.weaknesses` and gives every moment that touches one its safest form that keeps the brief. A repeated event
  the brief asks for is never cut to one attempt: it is shown two or three times within one or two beats, each attempt
  short and going wrong in a new way (fp22: three like attempts over a minute "repeat the same failure too often").
  The last pass first said "one attempt shown instead of several", and the kite brief's "the kite falls every time he
  runs" became one failed run with a major brief issue on half the runs (fp17, fp20: "only one failed run does not
  show 'every time'"); the runs that showed several scored brief 9.

The shot planner also plans for what the video model does with a frame: **one mover at a time** (in a shot with two
or more characters one moves across the ground and the others stay where they stand: both pandas walking drew ghost
heads), **props at rest** on the ground or in a hand (a bucket balanced on a fence rail floated), and **one clear
motion** that starts at once and ends within the shot (a brush raised at the end of a dolly-out never was), with
its first frame already in the motion (a walk drawn standing never started). A shot whose beat is a gesture or a pose
(a point, a turn toward the tree, a kite held up) starts on that pose, readable in a still (the arm already out and
pointing), and its action holds or finishes it: the storyboard review reads the frames as the scene, and fp16's frames
started Rosie "mid-turn" before the point her line needs ("Rosie's point at the bent grass is not in the frame",
storytelling 7). The shot before ends with the pose begun, so the cut does not jump (fp19: an arm down at the end of
one take and out at the start of the next read as a jump across the cut), and a shot in which someone walks somewhere
lasts at least four seconds (fp19's three-second wide never got its walk). The camera still moves where it tells the scene: fp10's pilot planned every shot locked off and its
review called it "five static tableaux".

The shot planner fixes the scene's **geography** before its shots (where each landmark stands, where the sun is, which
way the wind blows) and says in every shot which way the camera looks, what is behind the characters on which side,
and which way the wind blows across the frame: the measured storyboards' frames each followed their own shot and
still disagreed with each other (the wind blowing both ways, a tree on either side of the lake).
- **Continuity.** Each written scene's `continuity` names what each character wears piece by piece (never "the riding
  outfit") and every prop the scene uses with its count, its state (full, empty, open) and who carries it in which
  hand or where it rests. A prop that changes place or state between beats changes in a moment the outline shows, or
  the next beat says who moved it and where it is now, and anything that could drift off (a flying kite, a loose pony)
  is held by someone named or tied in every beat: fp17's and fp18's reviews marked continuity down for a sandwich
  that went from the closed backpack to the grass and a kite flying over the picnic with nobody holding it.
- **Every object a prop.** Every object a scene uses is in its props with its look (fp22 used a kite's handle and
  string the props never listed, a major continuity issue).
- **Forces obeyed.** Every action keeps to the forces the continuity states: what the wind moves streams the way it
  blows, whoever walks into it is slowed and whoever walks with it is pushed on, and a lesson about a force shows its
  cause. Stating the wind was not enough: both fp21 kite screenplays had a major continuity issue for actions against
  their own wind (a tail trailing behind Sammy as he walked downwind, a walker pushed back by a tailwind).
- **Pacing.** Every beat turns: a beat that only moves people from one place to another gets a small want and a
  change.
- **Outfits and bodies.** Every part of an outfit says its colour and how it sits on the body (the helmet between the
  ears, one stirrup on each side), and every part of a body a picture shows says its colour (paws, hooves and the hair
  above them, muzzle, ears, tail), so no view has to guess: the first measured cast disagreed on a pony's fetlocks, a
  panda's hands and an ear through a helmet. An accessory sits where every view shows it the same way, centred on the
  front: image models mirror a one-sided detail (the riding demo's helmet flower changed sides between views and
  frames).
- **Places and props** are described by what a picture shows clearly (shapes, materials, colours, where things
  stand), never by traces or tiny details: "gentle hoofprints" came out as tufts of grass.

### Two drafts, the better kept

The same writer and brief gave screenplays from 7.4 to 8.2 between runs (fp35, fp39): one draft is a draw from a wide
spread. With `review.screenplayDrafts` (1–3, default 1; *Screenplay drafts* in the project settings) and the screenplay reviewed,
`screenplay.generate` writes that many drafts at once from the same input, reviews each as the screenplay review would (its judge samples, one draft
after another so the calls in flight stay those of one review), and keeps the draft with the higher score (a draft
that passes before one that does not; `bestDraft`). Only the kept draft is saved. The stage's own review then reviews
it afresh, with new judge answers, and that is the score the gate and the measurement read: a draft picked on one
review's noise does not carry that noise into its own score. A paused model (ai-gateway.md#outages) is waited for, as a job waits for it, up to three times; a draft whose
review still fails to run is kept only when no other could be scored. `rideo_screenplay_drafts_total{kept}` counts whether the first or a later draft was kept; the
job's result lists every draft's score.

Measured: 7.92 (fp40) against 7.80 for one draft (fp35, fp39), within the runs' spread, with three of fp40's runs
losing a draft's review to a paused model. It costs about $1.60 more a screenplay ($0.63–1.01 to $2.14–2.70) and about ten
minutes. Its gain is not established, so new projects write one draft, and a project that wants more asks for it in its settings.

### Paws that hold, never handle (tried, not built)

The storyboard reviews of fp39's plans mark fine paw work in nearly every run: the pink brush picked out of a crowded
bucket, held up and put back (riding 1, three shots in a row), and the kite drawn out from under Rosie's arm by its
handle (kite 1); each of fp65's two runs had three such majors. The planner was already told "no hands handling small
objects", and its shots kept those moments because the scene's action has them. fp77 (November 8, 2026) added a rule:
hands and paws hold, they do not handle. A paw grips one object in the whole paw and moves it with the whole arm, and
the fine work of taking, giving or putting away an object (out of a bucket, a bag or a pocket, from under an arm, back
again, paw to paw) is never filmed: the shot starts with the object already in the paw that uses it, and a change of
paws or a putting away is cut around, the object held out at the end of one shot and already there at the start of the
next. Planned again with it, riding 1's brush starts in Rosie's paw for one slow sweep and is gone from it in the next
shot, and kite 1's kite is held out by Rosie at the end of the first shot and in Sammy's paw at the start of the second
(six shots for the scene's 20 seconds instead of five; the other scenes kept their counts). Drawn and reviewed like
fp65's two runs of the same code:

| Scene | fp65, check capped | fp65, check in full | Paws hold | Feasibility (capped, full → rule) |
|---|---|---|---|---|
| Kite 1 | 7.5 | 7.3 | 7.5 | 6.3, 6.7 → 7.3 |
| Kite 2 | 7.3 | 6.7 | 7.5 | 7.0, 6.7 → 7.0 |
| Riding 1 | 6.7 | 7.5 | 7.3 | 5.3, 6.0 → 6.7 |
| Riding 2 | 7.4 | 7.1 | 7.1 | 7.3, 7.0 → 7.3 |
| Mean | 7.22 | 7.15 | 7.35 | 6.54 → 7.08 |

+0.12 against the capped run (95% CI −0.48 to +0.73) and +0.20 against the full one: under the 0.5 a rule needs, not
built. The rule did what it says: no review marked fine paw work, and feasibility rose 0.54. The moments it cuts around
cost about what they saved: storytelling fell 0.36 (7.17 against 7.54), kite 1's reviews calling the hand-off "never
staged" and marking Sammy holding the handle from the first frame, as
[fp61's cuts](#a-moving-prop-kept-to-one-motion-a-shot-tried-not-built) moved a prop's faults from the takes to the cuts. The new plans brought their own faults too (riding 1's sun on the
barn's side, the hay pile across the axis; continuity 5.60 against 5.66). Cost $4.58, of which the four plans $0.76.
Reviewed again with fresh answers ([fp84](#the-controls-reviewed-again)), the controls gave feasibility 6.96 and
storytelling 7.44: against those the rule raised feasibility 0.11 and lost 0.26 of storytelling.

## The brief, adapted for the video model

A brief can ask for what the video model renders badly: the riding brief's two riders side by side over a pole are four
characters in one moment, its "bouncing up and down" a quick repeated motion, its slide into the hay a fall; the kite
brief's kite caught in a tree and its shared sandwich, contact and food in paws. The screenplay reviewer marks
feasibility down for each (5–7 on every measured screenplay), and marks the brief down when the writer leaves one out.
No draft can satisfy both, because the conflict is in the brief.

So with `settings.brief.adapt` (off unless a person turns it on) `screenplay.generate` first reads the brief as a
producer would (`brief.adapt`, the text model, with `VIDEO_MODEL_FACTS`): it names each moment the video model renders
badly, why, and the filmable form that keeps what it means for the story (far off and small, one slow motion, the
contact out of sight, the before and after of a cut, one attempt shown), and rewrites the brief with those forms. The
project keeps it beside the brief as written (`brief.adapted`: the moments, the adapted text, the hash of the brief it
adapts); the writer, the extensions, the shot planner and the screenplay reviewer work from it (`workingBrief`), so
the reviewer judges the screenplay against the brief as adapted. A brief edited since is adapted again before the next
screenplay; a call that fails writes from the brief as it is (`rideo_brief_adaptations_total{outcome}`). The Story view
lists what was adapted ("Asked: riding side by side · four characters in one moment. Filmed as: …"), and the project
settings turn it on or off.

Measured (fp11, fp12): a first version wrote the forms in camera words ("from far behind", "cut to") and over-prescribed
them; the reviewer then held the screenplay to those words (a critical brief issue: "the pole crossing is shown instead
of implied") and the riding screenplay fell to 6.4. Written in story words, changing as few of the brief's words as it
can, it lifted the riding screenplay's brief to 9 (7.8 and 7.4 overall, from about 7.3 without) and left feasibility at
6: the adapted brief is still a riding story, and the reviewer marks riding, trotting and handling a brush risky
whatever form they take. On the kite brief it scored 7.9 and 7.4, against about 8.0 without. So it stays off unless a
person turns it on for a brief that asks for what the model renders badly.

### A second reader for the screenplay (tried, removed)

fp16 tried a `screenplay.check` that read the writer's draft against the video model's weaknesses, as a script
supervisor would, and rewrote in place each beat or scene it found in a hard form. It applied the writer's own rules
(one attempt instead of several, the result already there rather than the handling, at most three together) to the
brief's events as well: "the kite falls every time he runs" became one slow step and one slide, the shared sandwich
was "already placed", the riders' side-by-side ride over the pole was split into one rider after the other. The
reviewer marked each as missing (story 6 and brief 6 on the kite screenplay, a critical brief issue on the riding one)
while feasibility rose by one point at most: kite 6.8 and riding 7.0, against 7.4–8.5 and 6.8–7.9 without it, and
each read took 8–12 minutes of the text model. A brief's events are its story: making one filmable belongs in how its
shots show it, not in taking it out of the screenplay.

## Lines fit their shots

`WORDS_PER_SECOND` is 2 and every shot with lines keeps `LINE_BEAT_SEC` (1 s) after them: a line of six words needs
4 s, the storyboard reviewer's own measure ("about two words a second, plus a beat", its words unchanged).
`fitDialogue` lengthens a shot to that, up to the model's longest shot, or splits its lines over shots as before; the
planner is told the same. The words a shot can hold (`wordsCapacity`, the writer's and the planner's
`maxWordsPerShot`) leave the beat out. The feedback's signal of lines too long for their shot counts at the same rate.

## References drawn from a whole figure

- **Characters.** The views are drawn in the order `full_body`, `three_quarter`, `profile`: the whole figure first,
  head to toe, which carries the whole outfit, then the other views from it (the anchor, as before: the first
  approved reference, else the first). Every view is a whole figure from head to toe. A head-and-shoulders `front`
  view and a close-up `expression` stay available on request. `REFERENCE_VIEW_PRIORITY` puts `full_body` first, so
  keyframes get the whole outfit with the face, and the second reference a character gets is the `three_quarter`
  view.
- **Every view keeps the anchor's details.** A view drawn from the anchor says so part by part: the same face, the
  same hair, the same outfit with every part in the same colour, shape and place. It gets the views drawn before it
  too (the anchor and up to two more, `MAX_ANCHOR_IMAGES`): in the first measured cast the profile, drawn from the
  whole figure alone, was the view that drifted (a saddle pad nobody wore, a felt-toy render, an ear through the
  helmet).
- **Materials stay as described.** An element's prompt says the film's style is its light and rendering, and every
  material stays as described: the plush look turned the pole jump's wooden supports into fur.

### A character's views drawn on one sheet

Views drawn one after another, each from the views before it, still disagreed: fp32's cast reviews held consistency at
7.9 for both films (a backpack teal in one view and green in the others, a raincoat open in two views and buttoned in
the third, a pony's blaze ending at the eyes in one view, a helmet's flower moving from the front to the side). A
scene's frames agreed more when drawn together ([a scene drawn on one sheet](#a-scene-drawn-on-one-sheet): character
7.2 → 8.0), and a character's views may too.

With `consistency.turnaround` (off in the schema, on for new projects), `character.refs` draws the views it is asked
for as the panels of one image, in one row of square cells (`compileTurnaroundRequest`: `Character reference sheet of
three panels in three columns and one row`, each panel its view's words, the same neutral background, every panel the
same character part by part), cuts it at the gutters (`cutSheet`) and keeps each panel as its view's reference, at the
canvas's size (three square cells of about 1,230 pixels at 4.6 million). An approved or uploaded reference is sent as
the anchor, as before. Each panel is checked against its subject and the sheet's other panels (`reference.check`); while
one fails, the sheet is drawn again whole, within `consistency.maxAttempts`, told what each failed panel must show
(`Make sure: in panel 2, …`), and the sheet with the fewest failed panels is kept. A single view is drawn alone.

**Measured on frozen casts** (fp38: the screenplays and elements of fp27 and fp32, every character's three views drawn
again either alone or on one sheet, each cast reviewed as the mean of three judge answers):

| Cast | Views alone | One sheet |
|---|---|---|
| Kite fp32 | 9.3 (consistency 8.5) | 9.5 (consistency 8.9) |
| Riding fp32 | 9.1 (consistency 8.3) | 9.1 (consistency 8.5) |
| Kite fp27 | 9.3 (consistency 8.5) | 9.3 (consistency 8.9) |
| Riding fp27 | 9.0 (consistency 8.1) | 9.3 (consistency 8.7) |

Every cast had every dimension at 8 or more in both arms; on its sheet each was as good or better, and consistency, the
dimension that fell to 7.9 in fp32, rose in all four (8.35 → 8.75). New projects draw their characters' views on one
sheet.

### References that match their subject

Most of what the cast reviews still found was one reference adding or changing something: a toy dragon in a
backpack, fillings the sandwich never had, a goat on a fence and a mouse on a pole in two props' pictures, a field and
a kite around a character's whole figure, boots open at the toe, a helmet with vents in one view and a brim in the
next. With prompt version 3 each view is read as it is drawn (`reference.check`, the vision model) against its
subject (a character's identity and outfit, a place's or prop's description) and the views drawn before it, and drawn
again with another seed, within `consistency.maxAttempts`, while it does not match: the first that matches is kept,
else the one with the fewest issues (`rideo_reference_checks_total{kind, outcome}`). As with frames, it is part of
drawing a reference: the cast the review sees is the first one presented.

Correcting a view by an edit of itself (as for frames, [also removed](#frames-that-follow-their-shot)) was tried and
removed: sent with the views drawn before it and told to keep the subject "the same as in them", the edit pulled a
profile toward their angle ("Reference 3 is not a profile view"), and the riding cast fell to 8.5 (consistency 7.5) on
fp24, against 9.0 with every dimension at 8 on fp23, built the same but drawing each corrected view anew. An edit of
the view alone, without the earlier views, is untested. With Seedream 5.5 a narrower edit works: the view to correct
first, the approved first view second, their roles stated, and one thing named to match while the angle, pose, framing
and light stay ([a cast that agrees across its views](#a-cast-that-agrees-across-its-views)).
- **Places and props** are drawn once (`establishing` for a place, `detail` for a prop): the shots use one reference
  per place or prop, and a second view the shots never use could only disagree with the first. `angle` stays
  available on request. With qwen4-max as the cast's judge (November 2026) a single view drew a consistency major
  ("only one view, the layout cannot be locked"), so the hiking film's places and props carry two views that agree:
  [a cast that agrees across its views](#a-cast-that-agrees-across-its-views).

### A cast that agrees across its views

The hiking film (demo server, November 29–30, 2026; Seedream 5.5 drawing, Wan 3.0 video, qwen4-max judging) held cast
consistency at 7.0–7.8 for 36 review rounds while every other dimension passed, whatever drew the second views: two
paintings of the 3D set's clay, one painting cut twice, the video model turning the subject. Round 37 passed (8.6;
consistency 8.1, likeness 8.4, distinct 9.4, clarity 8.8, style 8.5) with all 16 subjects, 4 characters and 12 places
and props. What decided it:

- **Measure each subject before a review.** A review records only the mean of its subjects, and the issues it lists
  come from the one answer nearest the mean (`meanOfReviews`). An offline copy of the call (the system prompt and
  INPUT JSON built with rideo's own `castElements`, `identityFragment` and `compactIdentity`, references scaled to
  512 px as `pngBuffer` does, the same model, temperature, JSON mode and token limit through the gateway's proxy)
  scored each candidate pair 4 to 6 times without touching the project. Its projection for the final cast, 8.10, was
  the review's 8.1. It showed what the merged mean hid: the characters were at 8.2 already, and one prop, the trail
  sign, scored 5 in every answer.
- **The judge's arithmetic.** An answer gives 8 for consistency when it finds only small things, 9 rarely, and 6 or 7
  when it finds one major. A cast passes on the rounded mean of three answers per subject, so it needs nearly every
  answer at 8: a candidate with one 6 in four answers is not ready.
- **Second views from the video model.** Wan 3.0 from the first view (`first_frame`) keeps a subject's design across
  the frames of one clip: a slow orbit of about 20° for a place, an on-the-spot turn of about 30° for a character
  (45° showed the muzzle so much longer that the judge called it another head), a rising camera where trees stand
  close to the lens, and a turn on a plain studio floor for a lone prop. A frame two to three and a half seconds in
  drifts less than the last one (a sign's plank grew grain and seams as the clip went on). The gateway drops
  `include_last_frame` for this backend; frames are cut from the clip.
- **What the judge reads as drift.** The same picture twice is "a duplicate, no second view" (consistency 5); a crop
  of one painting reads as a zoom it calls a changed design; a lone prop turned in a landscape keeps its background
  and reads as "the same camera"; a bridge's near and far top rails, stacked in a three-quarter view, read as a
  middle rail. Characters' marks named in the turn's prompt (a tuft, a tail's cream tip, plain boots) kept them in
  view.
- **The same processing on every view.** A smoothing pass on a prop's first view made wood and stone read as
  grain-free clay beside a textured second view: without it the sign rose from 5.0 to 7.0 and two stone props from
  6.8–7.0 to 8.0–8.2.
- **Repairs, not redraws.** Seedream 5.5 keeps what an edit does not name. A turned view with the first view as its
  stated reference, told to make one thing match (a tuft and eye patches, the meadow's small sign, the sign's plain
  wood, the rails), rose: Sammy 8.0 → 8.5, the meadow 7.5 → 8.0, the sign 7.5 → 8.0. Asked instead to paint a clay
  render of a new angle with the first view as its look, it copied the first view's composition (5.0). Related
  elements were cut from the same pictures: the footbridge prop from its place's two views, so both show one bridge.
- **The judge left at 512 px.** Qwen vision models see in patches of about 28 to 32 pixels, so a 512-pixel
  reference is about the low-detail budget; at 1024 pixels the same cast scored 7.61 against 7.54, the characters
  higher and the props lower. The only change to the judge is the prompt's angle sentence (`CAST_ANGLES`,
  [Cast](ai-review.md#how-a-review-runs)): checked on throwaway projects, a duplicate pair scored 5, two renders of
  one 3D model 8.2, and pairs with swapped colours or another character 3.8.

Speed: an official cast round of 16 subjects took 10 to 15 minutes; one subject offline took one to two, so most
candidates never reached a review. The LLM upstream answered 429 above four to six calls at once. The video provider
was busy for 30 to 90 minutes at a time (other clients of the account held Wan 3.0's slots), which rideo's jobs now
wait out ([a busy provider](ai-gateway.md#sdk-usage)). The same film's screenplay passed on its 64th round; what moved
its pacing and feasibility was taking text out: one action and one mover per shot, a settle or a fall across a cut
("after a cut he already sits"), short lines, and the 3D sets made to match the screenplay before anything was drawn
from them.

## Framings spelled out

The first measured storyboard (fp1 below) drew three of its fifteen frames a size wider than planned: a close-up as a
full figure, two medium close-ups head to toe. Its references are whole figures now, and the prompt said only
"close-up". Prompt version 3 (new projects) spells each framing out in the keyframe prompt, as what the picture keeps:
"close-up: the face and the top of the shoulders fill the frame", "medium shot: the characters framed from the waist
up", "wide shot: the characters whole, from head to toe, with the place around them" (`FRAMING_V3`). Version 2 keeps
its words, so its frames stay current.

Words alone may not hold: the image model draws what its references show, and every measured storyboard with whole-
figure references drew some close framings whole. So a close framing (`CLOSE_FRAMINGS`: close-up, extreme close-up, medium
close-up) of version 3 sends each character's whole-figure reference cropped to its top (`HEAD_CROP_SHARE`, 42 %: the
head and the shoulders of a standing figure), labelled "Rosie (head and shoulders)"; the identity judge keeps the whole
figures. A crop of the same picture keeps the face and the outfit's top exactly as the cast was locked, where a
separate portrait view would be one more picture to keep consistent.

### Nobody looks into the lens

Image and video models turn a face to the viewer: fp10's takes had "Sammy turns to face camera, breaking blocking"
(major) and a head turning to the camera mid-take, and fp15's storyboard a close-up "facing the lens instead of
off-screen right" (major) and a reverse "playing to camera" while every shot said where its characters look. Prompt
version 3 adds "anyone looking into the camera" to what a frame and a take avoid (`LOOKING_INTO_CAMERA`, in the prompt's
`Avoid:` line and the video's negative prompt), unless the shot itself asks for a look into the lens.

## The desk on request

Rideo's own director's desk (October 2026 to November 14, 2026, [replaced since](director-desk.md#why)) blocked every
scene in 3D and gave the image model each shot's camera view and blocking line. On real models its AI blocking chose
cameras that disagreed with the shot plan (a frontal view of Clover for a side two-shot of Rosie brushing her, Sammy
from behind for a reaction facing the camera): the frames got three accounts of the same picture (the shot's
description, the blocking line, the camera view) and followed none consistently. The storyboard review scored blocking
5 on the riding demo and 4 on the first measured storyboard, and blocking a scene took about ten minutes of reasoning.
From October 30 new projects were created with the desk off (`blocking.enabled: false`): the shot's description is the
one account, written with its screen positions ([the planner's rules](#one-rubric-for-the-maker-and-the-reviewer)).

The runs above [never showed the image model a camera view](#the-image-model-never-saw-its-references). Measured again with
references delivered (fp46, the frozen plans of fp39, one run of four scenes): 7.00 with blocking 4.4 and continuity 5.8, against
7.27 and 5.6 with the desk off, and the reviews faulted the blocking itself ("crosses the 180-degree line", "line crosses on
nearly every cut"). The desk stayed off, on a measurement that tested it, until it was removed: a person now stages a
scene on the [3D-Editor's desk](director-desk.md), whose reference clips reach the video model as motion references, and
no prompt carries a blocking.

## Frames that follow their shot

The storyboards' weakest dimension was continuity (5 on every measured run), and most of what it found was a frame
that did not draw its own shot: a second kite in the sky, a prop on the wrong rail or floating, a character on the
other side of the frame, a close-up drawn whole. A frame passed its gate on identity alone, and those mistakes went to
the review, and on to the video.

With prompt version 3 a frame that passes the identity and quality checks is read against its shot as it is drawn
(`frame.reconcile`, below) and is drawn again, within `consistency.maxAttempts`, while the reading says `redraw`: it
contradicts what the shot needs (who is in it, where each stands and faces, what each holds, someone or something
missing or shown twice, a framing a size off, a landmark on the other side of the frame than the shot puts it, the
wind or the sun from the other side, the gesture the shot turns on missing or aimed elsewhere, a piece of an outfit
missing, any letters or words: fp19's riding storyboard had a critical "PONY SCHOOL" sign and a Rosie without her
trousers and boots in two frames; a string, rope, lead or strap that does not join what it should, or one too many: in
fp57 two approved frames drew the kite's string from Sammy's handle up into empty sky while the kite lay on the grass,
the check passed them and the scene review marked both). The reading says what each string or strap runs between.
Details (the clouds, a texture) are listed as conflicts without a redraw. The
sides came last: the planner writes into every shot what is behind the characters on which side and which way the
wind blows, and the reviews still found a close-up with the lake on the wrong side and scarves and tails blowing
against the scene's wind in nearly every storyboard (fp14, fp15). The first frame that needs no redraw is kept, else
the one that leaves out the fewest things its shot names, then the one with the fewest conflicts: the reading lists as
`missing` each person, prop or landmark the shot names that the frame does not show at all, and a frame that draws a
landmark imperfectly is kept over one that leaves it out. Counting conflicts alone kept the worst of three: the hiking
film's opening wide (November 30, 2026) was drawn with the distant mountain too round, then too pink and craggy, then
without it, and the one conflict of the last ("the mountain is missing") beat the two of each earlier one; the review
marked the missing destination major in every answer. Its reading is kept on
the board (`board.seen`, with `missing`) and the video pass uses it without reading the frame again. Storyboard frames and a take's
own keyframes are checked; a person's own prompt is not (`rideo_frame_reconciles_total{outcome: redraw}` counts the
frames drawn again). This is part of drawing a frame, like the identity check that also draws a frame again: the
storyboard the review sees is the first one presented, and no review round is spent on it.

Reading what each string or strap joins was measured on the plans of fp39 against a control drawn at the same time
(fp59, November 7, 2026, one run of four scenes):

| | Storyboard | Continuity | Frames drawn again for a string or strap | Major issues in the reviews (a string or its handle) | Attempts | Cost |
|---|---|---|---|---|---|---|
| Control | 7.18 | 5.58 | 1 | 10 (2) | 50 | $5.75 |
| Strings and straps read | 7.38 | 5.73 | 5 | 7 (0) | 45 | $5.25 |

The difference is +0.20 (95% CI −0.09 to +0.49 over the four scenes: kite 1 +0.4, kite 2 0, riding +0.3 and +0.1),
inside the noise between two drawings of the same plans (6.85 against 7.00 in fp52). Of the five frames it flagged, the
next drawing fixed three (kite 1's handle hanging in mid-air from the kite Sammy holds, two bridles drawn with reins the
plan does not have); kite 2's third frame passed its next reading with a string the review found stopping short of the
handle (minor); and kite 2's opening frame was drawn three times, its string from the wrong paw, then from the handle
into the sky beside a second string, and the one with the fewest conflicts was kept. The control's two major string
faults (kite 1's handle lying loose on the grass, in two frames) are not in the new run, whose two are minor. Kept, as a
wording of the reading that costs nothing: the check now sees what it passed in fp57, and what still leaves kite 2's
string wrong is the image model.

The storyboard review reads each shot as planned, while the video model gets the reading of a frame drawn unlike its
plan. So fp59's frames were reviewed again with the reading in place of the plan's description and action for each
frame whose reading lists conflicts (11 of 24), against the same frames reviewed as planned at the same time (fp60,
November 7, 2026; a probe image, not built):

| Scene | As planned | With the readings | Frames read |
|---|---|---|---|
| Kite 1 | 7.2 | 7.7 | 3 of 5 |
| Kite 2 | 6.9 | 7.3 | 2 of 5 |
| Riding 1 | 7.6 | 7.6 | 3 of 8 |
| Riding 2 | 7.3 | 7.4 | 3 of 6 |

The difference is +0.25 (95% CI −0.13 to +0.63), continuity +0.20 and feasibility +0.18: the kite scenes' composition and
storytelling rose where the review stopped marking a frame for text the video never gets, and the riding scenes'
majors stayed (the barn on the other side in Biscuit's close-up, the closing wide that undoes the touch on Biscuit's
neck). What holds the storyboards down is the frames disagreeing with each other, not with their text. Cost: 24 review
answers, $1.76.

A redraw is told what to correct. A new seed alone drew the same mistake again: the image model draws a kite flying
whatever the shot says, so after three attempts the kept frame still showed it flying. The reading answers `fix`, what
the next drawing must show, said positively ("the red kite lies flat on the grass at Sammy's feet, its yellow tail to
frame right"), and the next attempt's prompt says `Make sure: …`. The reference check does the same for a view drawn
again ("the backpack's top is closed"). A long correction is cut at 1500 characters rather than lost.

Correcting a frame by an edit of itself instead of drawing it again was tried and removed. The check catches what the
review later marks (in fp20's kite storyboard five of the review's six major issues were in the kept frames'
readings), and a new seed fixes about one frame in five, so an edit ("keep everything in it exactly as it is and change
only this") looked likely to converge. Measured on fp23 and fp24, it did not: continuity stayed at 4–5.5 (the kite
storyboard 7.1 and the riding ones 6.7 and 6.9, against 7.2 and 6.8 on average without edits), and the kite
storyboard's character fell to 6 (8–9 on every run before). Those runs [dropped every reference image](#the-image-model-never-saw-its-references),
so the "edit" never saw the frame it was to edit: they measured a sentence, not an edit.

With `consistency.frameEdits` (off by default; *Correct a flagged frame by editing it* in the project settings) an attempt after a reading that asks for a redraw edits the frame that reading
read (`compileFrameEditRequest`: the frame first, up to three of the cast's labelled references, "Edit the first image: keep
everything in it exactly as it is … and change only this: …"). It passes the same checks, the best attempt is still the one kept,
and an edit that fails them is followed by a drawing. `rideo_frame_edits_total{source}` counts them.

Measured with references delivered (fp48, the frozen plans of fp39, four scenes, one run of each):

| A frame the reading flags | Correction that fixed it | Never fixed in three attempts | Conflicts in the kept frames | Storyboard |
|---|---|---|---|---|
| Drawn again | 10 of 29 (34%) | 9 | 20 | 7.40 (7.27 in fp46) |
| Edited | 12 of 19 (63%) | 2 | 12 | 7.23 (continuity 5.8, character 8.6) |

An edit keeps the place, the light and the look, as the earlier runs could not show, and sometimes changes what it was told; often it
barely changes the picture ([below](#a-scene-read-whole-tried-removed)), so part of that fix rate is the reading changing its mind. It
clears what the reading flags and the review does not reward it: −0.11 against the two runs drawn again (95% CI −0.38 to +0.11), continuity level.
The reading looks at one frame; what the review still marks is mostly between frames (a handle that teleports, a string gone in the
next shot). So it stays off.

### A scene read whole (tried, removed)

The reading above looks at one frame at a time, and what the storyboard review still marks is mostly between frames: a handle that
teleports, a string gone in the next shot, a barn on the other side. So a scene's frames, once drawn and before the review, were read
together (`scene.reconcile`: every frame in story order with every shot's plan), and the frame each contradiction named was edited, up to
half of the scene, keeping a frame whose edit failed its checks. Measured with references delivered on the plans of fp39, four scenes:

| Edit | Storyboard | Continuity | Edited frames flagged again when the scene is read again | Likeness before to after (SSIM, median) |
|---|---|---|---|---|
| None (control, same time) | 7.20 | 5.6 | – | – |
| "Keep everything in it exactly as it is and change only this" | 7.15 and 7.03 | 5.5 and 5.0 | 4 of 7 | 0.73 |
| "Change the first image so that this is true", the rest after it | 7.23 | 5.5 | 5 of 7 | 0.81 |

The reading works: what it names is what the review goes on to mark ("stray kite handle ring", "the bucket floats at Rosie's waist", "the
paw on Rosie, not Biscuit's neck"). The edit does not: side by side, most edited frames are the same picture with the fault still in it,
with either wording, and frames nobody edited are flagged on the second reading too, so the reading itself varies. The image model
re-renders rather than moves an object. Finding the faults is no longer the problem: what would make this worth having is an image model
that can move things in a picture it is given.

### A scene read whole, edited by another model (tried, not merged)

The gateway's provider offers more image models than the one the frames are drawn with (November 2026): Seedream 4.5,
Qwen-Image 2.0 Pro and Wan 2.7 Image Pro among them. On four frames the review had faulted, each asked for the same change
with the same wording, Qwen-Image 2.0 Pro made three of the four changes and kept the rest of the picture (a scarf turned
into the wind, a step block moved back to the barn door, a paw moved from Rosie to the pony), Seedream 5.0 Pro one,
Seedream 4.5 two (one by reframing the shot) and Wan 2.7 Image Pro one; no model drew a missing kite string. So the scene
check was measured with Qwen-Image making its edits, the frames still drawn by Seedream 5.0 Pro (fp52, plans of fp39,
against frames drawn at the same time). It needed two gateway fixes first: a Qwen-Image request with input images goes to
DashScope's generation surface and synchronously, and it takes at most three input images.

| | Storyboard | Continuity |
|---|---|---|
| Control | 7.00 | 5.68 |
| Faulted frames edited by Qwen-Image | 6.75 | 5.17 |

The difference is −0.25 (95% CI −0.48 to −0.05), and all 7 edited frames were faulted again when the scene was read again.
Changes that look right beside the original do not clear what the reading and the review hold against the frame. A first
run whose edits all failed (the gateway took four input images, Qwen-Image three) was, in effect, two controls: 6.85
against 7.00, which shows the noise between two drawings of the same plans.

### A scene read whole, then a frame picked (tried, not merged)

Since an edit cannot fix what the reading finds, a frame the reading faulted was drawn twice more instead, told what to correct, and
the reading model chose among the three beside the scene's other frames (a candidate offered only when it passed the checks of any
frame). Measured against a control drawn at the same time (fp51, the same four scenes):

| | Storyboard | Continuity | Character | Composition | Coverage |
|---|---|---|---|---|---|
| Control | 7.28 | 5.5 | 8.1 | 7.35 | 7.75 |
| Faulted frames picked again | 7.17 | 5.9 | 8.25 | 7.18 | 7.42 |

The difference is −0.10 (95% CI −0.35 to +0.23); continuity rose in three scenes of four (+1.0, +0.3, +1.0, −0.7) and coverage
fell, as a choice of the frame that agrees most with the others is also a choice of the frame most like them. A new candidate was
chosen for 7 of 8 faulted frames, and 5 of the 8 were faulted again when the scene was read again, about as many as after an edit.

### A mirrored frame flipped (tried, not built)

About a quarter of the storyboards' continuity faults name a side: a barn or a tree on the other side, someone walking
or looking the wrong way, a scarf against the wind. A frame flipped left to right moves everything at once, which no edit
did, so the faulted frames of fp52's control storyboards were flipped by hand where today's review named a side
(kite 1 shot 5: the scarf against the wind; kite 2 shot 5: Rosie looking and pointing the wrong way) and the four scenes
reviewed again on the same frames otherwise (fp58, November 7, 2026):

| Scene | As drawn | Flipped | Continuity |
|---|---|---|---|
| Kite 1 (shot 5 flipped) | 7.3 | 6.9 | 5.3 → 5.0 |
| Kite 2 (shot 5 flipped) | 7.0 | 7.1 | 6.0 → 5.3 |
| Riding 1, 2 (none flipped: the review's own spread) | 7.4, 7.7 | 7.2, 7.3 | 6.0, 5.7 → 5.3, 5.7 |

Each flip turned Rosie the right way and put the lone tree and the lake on the wrong sides, and the raised paw on her
other side; the review marked both critical ("the flip breaks the 180-degree line"). In today's frames the side is wrong
for one character in a frame whose place is right, so a whole frame is not the unit to mirror; riding 2's pony, whose
head was on the wrong side, would have faced the wrong way. Not built. Cost: 24 review answers, about $1.40.

## Frames that agree with each other

Each frame followed its own shot and the storyboards' continuity stayed at 5–6: the frames disagreed with each other.
The carrot bucket was galvanized metal, orange plastic and wicker in one scene; the kite's tail was yellow, then red;
the lake rose into a wall behind a close-up. The scene's opening frame went to every later frame of the scene as its
last reference image, but its phrase asked only to "match its place, light, weather and colours, not its composition".

With prompt version 3 its phrase says what it is, the same place earlier in the scene: keep its landmarks where they
stand, the look of every prop (shape, size, colour, material), the ground, the weather and the light
(`SCENE_REFERENCE_PHRASE_V3`); who is in frame, where each one stands, what each holds and every prop's state and
place follow the shot, never the opening frame, because the story moves on between them. And the staging check reads
a frame beside that opening frame (`frame.reconcile` with `opening`), comparing only the place and the look of
things: a landmark that moved, changed or is new to the place (fp18's closing wide added a fence post its opening
wide does not have), a prop drawn with another shape, size, colour or material, another light is
a conflict, and a frame drawn again is told what to correct, as for the frame's own shot.

The first version (fp15) called the opening frame "the same moment" and kept every prop's state "unless this shot
changes it": the image model and the check then held later shots to the opening frame's states and people (a single
of Rosie flagged because "the opening frame shows Sammy"; a kite the plan had put down drawn overhead again because
it was overhead in the opening frame), the frames drifted from their shots and the kite storyboard scored 6.6
(continuity 4.5) against 7.6 the run before.

### What a frame does not show is not named

Every prompt of a scene's shots carries the scene's continuity, and the continuity names props that a shot does not
show: "The big sandwich on the red cloth is inside the closed backpack." Image models draw what a prompt names, hidden
or not. On a sheet of fp26's first kite scene (see [a scene drawn on one sheet](#a-scene-drawn-on-one-sheet)) a loaf
poked out of Rosie's closed backpack in every panel, and the storyboard review marked it major in each of them.

So with prompt version 3 the scene line leaves out each sentence of the continuity that names a prop of the project
the shot does not show, one that is not among its elements (`ShotContext.hiddenProps`, by the prop's whole name;
`sceneLine` with `hidden`). A sentence that also says something the shot does show goes with it: the shot's own
description and elements say what it shows. The checks and the reviewers still read the whole continuity, so a frame
that shows the hidden prop is still a conflict.

### Where a scene starts is not where every shot is

The writer gives each scene its continuity: the state at its start, including where each character is ("Sammy stands
on the grass one step to the left of the signpost"), and sometimes a beat of one shot ("Rosie says 'I want to see the
sunset with you.' warmly, looking at Sammy"). The scene line put all of it into every frame's and every take's prompt,
so every frame was told where everyone stood when the scene began. In the hiking film's second storyboard round
(November 30, 2026, Seedream 5.5, its review 6.5), three criticals came from it:

- The last wide drew a third panda: Sammy on the trail where the shot has him, and Sammy again one step left of the
  signpost, where the continuity has him.
- A wordless frame showed Rosie's line as a burned-in subtitle.
- At the footbridge ("Sammy has already stopped on the near gravel bank… Rosie is already near the far end of the
  deck… Sammy starts on the near gravel bank, crosses the deck… and finishes on the far bank beside Rosie"), the
  establishing frame had Rosie already off the deck, a Rosie-only shot had Sammy on the left, and the first round's
  critical was Sammy back on the near bank where the shot has him mid-deck.

So with prompt version 4 the scene line keeps only what holds for the whole scene (`sceneLine` with `cast`,
`ShotContext.castNames`): it leaves out every sentence of the continuity that names a character of the project, by
the whole name, and a sentence right after one of them that goes on with a pronoun (he, she, they, his, her, their,
him, them); it says `a line` for any line it quotes (two words or more in single, double or curly quotes; `Let's` and
`the pandas' boots` stay). What is left is the place, the time, the weather, the light, the forces and the places'
and props' fixed facts ("In every walking shot the pandas travel from left to right"). Who is where comes from the
shot: its description, its layout, the cast lines (identity and wardrobe) and the previous shot's end state. A
sentence that also says something about the place goes with it (the bridge's "handrail at Sammy's waist"); the
element's own line still describes it. The writer and the planner still read the whole continuity, and so do the
checks and the reviewers.

### A scene's opening frame drawn until it passes (tried, not built)

Every later frame of a scene is drawn with the scene's opening frame as a reference and read beside it (above), so a
fault in the opener can travel. The opener is drawn like any frame: up to three attempts, kept once its reading asks
for no redraw, so it can be kept with faults named. In fp65's two runs seven of the eight openers were kept with one
to three conflicts named: Sammy's paws already at his helmet where the shot has them beginning to rise, the kite
handle in the wrong paw, a mounting block of the wrong colour. So fp81 (November 9, 2026) drew fp39's four scenes
again with each opener drawn again while its reading named any conflict, up to six attempts, the best kept (a probe
on an eval instance, not a setting); every other frame and check as in fp65's capped run, each storyboard reviewed by
three judge answers:

| Scene | fp65, check capped | fp65, check in full | Opener until it passes | Opener's attempts, conflicts kept |
|---|---|---|---|---|
| Kite 1 | 7.5 | 7.3 | 7.6 | 6, 1 |
| Kite 2 | 7.3 | 6.7 | 7.1 | 2, 0 |
| Riding 1 | 6.7 | 7.5 | 7.3 | 6, 1 |
| Riding 2 | 7.4 | 7.1 | 7.4 | 6, 1 |
| Mean | 7.22 (continuity 5.83) | 7.15 (continuity 5.50) | 7.35 (continuity 5.83) | |

+0.16 against the two runs (95% CI +0.09 to +0.24), +0.12 against the capped one alone: consistent, but under the half
point a change must win, so not built. The reviews marked 6 majors against 9 and 10; character rose 0.55 and feasibility
0.49, storytelling fell 0.36 (against the controls reviewed again, [fp84](#the-controls-reviewed-again), feasibility
rose 0.06 and storytelling fell 0.26). Three openers of four used all six attempts and still had a fault named, each a
pose the image model would not draw from its plan's words: riding 1's Sammy had his paws already on his helmet in
attempt after attempt ("both paws beginning to rise toward his blue helmet" is a motion, and a still draws it risen),
riding 2's Biscuit stood out on the grass in the first two attempts and in the frame kept, where the plan has him "far
in the wide barn doorway", and kite 1's kite was in Rosie's paw or behind her back in five attempts of six, not "under
her left arm"; the one that had it there drew her backpack flap closed, and was kept. More attempts, each told what the
last got wrong, do not find those. They cost what attempts cost: $4.74 against $3.75, and since every later frame of a
scene waits for its opener, the storyboard jobs took 5.6 hours against 3.3. What it points at is the plan: a frame's
description that asks a still for a motion or a placement the image model does not draw.

### Descriptions written as stills (tried, not built)

fp81's openers kept the faults their plans' words asked for: told "both paws beginning to rise toward his blue
helmet", a still draws them risen. The planner's own rules invite such words: a shot that moves someone starts
"already in that motion", and the shot before a gesture "ends with that pose begun (her paw already rising toward the
grass)". So fp82 (November 11, 2026) planned fp39's four scenes again with one more rule (a probe on an eval instance,
not a setting): a description and an end state are each one still picture, every pose given as the position the
picture shows ("both paws at his sides", "her right paw raised to shoulder height") and never as a motion under way or
about to happen, the motion left to the action; each character in the open, not deep in a doorway, and a held prop in
a paw or on the ground, not tucked under an arm. The gesture rule's example became "her paw already raised to her
chest". The scenes were then drawn and checked as in fp65's capped run, each storyboard reviewed by three judge
answers:

| Scene | fp65, check capped | fp65, check in full | Stills | Shots, before → after |
|---|---|---|---|---|
| Kite 1 | 7.5 | 7.3 | 7.5 | 5 → 6 |
| Kite 2 | 7.3 | 6.7 | 7.2 | 5 → 6 |
| Riding 1 | 6.7 | 7.5 | 7.1 | 8 → 8 |
| Riding 2 | 7.4 | 7.1 | 7.2 | 6 → 5 |
| Mean | 7.22 (continuity 5.83) | 7.15 (continuity 5.50) | 7.25 (continuity 5.75) | |

The rule did what it says. The plans' descriptions and end states named a motion under way 16 times before ("beginning
to rise", "lifting", "reaching for") and never after, and the frames agreed with their plans more: the capped staging
check kept 0.68 conflicts a frame against 1.25 in fp65's capped run and 1.48 in fp77's plans, with as many images drawn
(47 for 25 frames against 46 for 24). The reviews barely moved: +0.06 against the two runs (95% CI −0.11 to +0.24),
−0.10 against fp77's plans, 7 majors against 9 and 10; feasibility +0.56 and character +0.30, storytelling −0.36 as in
fp77 and fp81 (against the controls reviewed again, [fp84](#the-controls-reviewed-again): feasibility +0.14,
storytelling −0.26). Not built. What the frames gained in agreeing with their plans, the storyboard review does not
see; a take starts from its frame and reads its text, so the takes were measured too. Cost $4.63 with the two plans,
against $3.75.

The kite scenes were rendered from these frames as fp61's and fp62's were: every frame approved, shot by shot, one
attempt a take, each take watched and each scene reviewed three times (fp85, November 12, 2026):

| Scene | fp39's plans, six runs | Stills | Physics | Continuity | Takes passing |
|---|---|---|---|---|---|
| Kite 1 | 6.42 (5.87 to 6.87) | 6.70 (6.4, 6.7, 7.0) | 5.67 → 5.67 | 4.61 → 4.67 | 24 of 30 → 5 of 6 |
| Kite 2 | 6.52 (6.27 to 6.83) | 6.27 (6.1, 6.3, 6.4) | 6.00 → 5.00 | 4.89 → 4.00 | 25 of 30 → 3 of 6 |

Over the two scenes +0.01: frames that agree with their plans did not make better takes. The takes kept their camera
and their cast better (watched camera 0.89 against 0.84, identity 0.91 against 0.87), but what failed them was the video
model's own: a second kite appearing behind Rosie (kite 1's fifth take, named by all three of its scene's reviews,
once as critical; kite 2's first take had one too, by its own watch), a tree popping into the frame mid-take (kite 2's
fourth, named by two of its three reviews), and the kite hanging weightless in the air. Kite 2 passed 3 takes of 6.
Cost $12.56 for the 12 takes, their watches and the scene reviews.

## A scene drawn on one sheet

Each frame drawn alone followed its shot, and the frames still disagreed with each other: the storyboards' continuity
stayed at 4–6 through fp4–fp27 while the cast scored 9. Generating a set together is the literature's cure for frames
that disagree: diffusion transformers draw coherent multi-panel sets from one prompt, and panels drawn jointly agree
more than panels drawn beside fixed neighbours ([IC-LoRA](https://arxiv.org/abs/2410.23775)); ByteDance credits
Seedream's multi-image output to "global planning and in-context consistency" and pitches it for storyboards
([Seedream 4.0](https://arxiv.org/abs/2509.20427)). Seedream 5.0 Pro, the gateway's only image model, has no group mode
([BytePlus](https://docs.byteplus.com/en/docs/ModelArk/1541523)), so one canvas is the only way its frames can see each
other, and its own showcase is a storyboard of panels in a single picture. (Seedream 4.5 has a group mode:
[a scene drawn as a group of frames](#a-scene-drawn-as-a-group-of-frames-tried-not-built) did not score higher.)

So with `storyboard.sheet` a scene drawn whole is drawn as one sheet and cut into its panels, and each panel is checked
as its shot's first attempt ([scene sheets](storyboard.md#scene-sheets)). The gateway caps the canvas at 4,624,220
pixels, so six panels come out about 1,050×590 each: enough for the reviewer, who reads frames at 512 pixels, and for
a take's first frame, which Wan scales to the take's own size.

**Measured on frozen plans.** fp26's first kite scene (six shots) was judged three times as fp26 drew it (each frame
alone, checked, the best of three attempts) and three times as the six panels of one sheet, drawn once from the shots'
own descriptions and not checked:

| | Score | Composition | Continuity | Character | Coverage | Storytelling | Feasibility | Pacing |
|---|---|---|---|---|---|---|---|---|
| Frames drawn alone | 7.27 | 7.0 | 5.0 | 8.7 | 8.3 | 7.0 | 6.3 | 8.7 |
| One sheet's panels | 7.53 | 8.0 | 4.7 | 8.7 | 8.0 | 7.7 | 7.3 | 8.3 |

The panels agreed on what the frames had disagreed about: the kite stayed in Sammy's arms in Rosie's close-up, where
fp26's frame had it already flying, and the lake, the tree and the grass kept their sides. Continuity did not rise,
for two reasons. The scene's continuity named the sandwich packed in the closed backpack, and the sheet drew a loaf
poking out of it in every one of Rosie's panels ([what a frame does not show](#what-a-frame-does-not-show-is-not-named)
now leaves that sentence out); and the kite's tail, a detail each panel's line asked for, streamed with Sammy's walk
rather than with the wind in two panels. In the pipeline each panel is read against its shot like any frame, and these
panels were not. **Measured with checks** (fp28, frozen plans): the storyboarded scenes of fp26's kite and fp27's riding projects, every
frame drawn again, either alone or from a sheet whose panels were checked and, when they failed, drawn again alone;
each scene reviewed as the mean of three judge answers:

| Scene | Drawn alone | Sheet, failed panels drawn alone | Panels kept |
|---|---|---|---|
| Kite 1 | 7.4 | 7.2 | 1 of 6 |
| Kite 2 | 6.6 | 7.9 (continuity 7.3, character 8.7) | 5 of 6 |
| Riding 1 | 7.1 | 6.7 | 5 of 8 |
| Riding 2 | 7.3 | 7.3 (character 8 against 6.7) | 4 of 7 |
| Mean | 7.10 (continuity 5.3, character 6.8) | 7.28 (continuity 5.7, character 7.9) | |

The scene whose panels survived their checks gained 1.3 points; the scene whose panels were nearly all drawn again
alone gained nothing, as those frames no longer saw each other. So a sheet with a failed panel is now drawn again
whole, told what that panel must show, and the best sheet's panels are kept (fp29: kite 7.6 and 7.7, every panel
kept; riding 6.5 and 6.9, its scenes of seven and eight shots split over two sheets that disagreed, Sammy's helmet
changing between them). So a scene is now drawn on one sheet of up to eight panels, or alone.

**One sheet against frames drawn alone** (fp28–fp31, frozen plans of four projects, eight scenes, each reviewed as the
mean of three judge answers):

| Scene | Drawn alone | One sheet | Panels kept |
|---|---|---|---|
| Kite fp25, 1 | 7.4 | 7.9 | 5 of 5 |
| Kite fp25, 2 | 7.1 | 7.5 | 5 of 5 |
| Kite fp26, 1 | 7.4 | 7.6 | 6 of 6 |
| Kite fp26, 2 | 6.6 | 7.7 | 6 of 6 |
| Riding fp25, 1 | 6.9 | 7.5 | 8 of 8 |
| Riding fp25, 2 | 7.3 | 7.5 | 5 of 5 |
| Riding fp27, 1 | 7.1 | 7.6 | 8 of 8 |
| Riding fp27, 2 | 7.3 | 7.4 | 7 of 7 |
| Mean | 7.14 | 7.59 | |

Every scene scored higher on its sheet (+0.45 on average; eight of eight is a chance of 1 in 256 if the sheet did
nothing): character 7.2 → 8.0, storytelling 7.2 → 8.0, continuity 5.5 → 6.2, pacing 7.9 → 8.0, feasibility 7.1 → 7.4,
composition and coverage level. Ten reference images instead of four (Seedream 5.0 Pro takes up to ten;
the gateway does not say so, and rideo's default for a model it does not know is four) did not help on the same
eight scenes (fp34): 7.45 against 7.59, two scenes better, two level, four worse, character no higher; reverted. The
staging check without its reasoning (fp36) drew each scene's sheets three times faster (about five minutes instead of
fifteen) and scored 0.3 lower on the same scenes, seven of eight worse: the check keeps reasoning. No scene had every dimension at 8 in
either arm: continuity is what is left, the sheets' panels agreeing with each other but not always with the plan (a
kite's tail streaming with a walk against the wind, a pony in an establishing panel before the ponies are found,
because the canvas's other panels show them).

What this does not show: fresh plans have not reproduced the gain. Storyboards on sheets drawn from new screenplays
scored kite 7.3 and 7.3 and riding 7.1 and 6.7 (fp32, fp39), against 7.2 and 6.8 before sheets; plans vary from run to run by
more than the sheet adds, and four runs cannot tell. The one-sheet rule was also made after seeing fp27's riding scenes, two
of the eight, so those two are not an independent test.

**Takes from panels lose to takes from frames, so new projects do not draw on sheets** (fp42, November 2026). On the frozen
plans of fp39 (four scenes, 24 shots, $64), each scene's frames were drawn alone or on a sheet, approved, and each shot made
once with no retries. The rule was set before the results: sheets stay the default unless takes from panels score at least 0.5
lower on the shots' watches or the scenes' reviews.

| Panels minus frames | Difference | |
|---|---|---|
| Shot's watch, overall | **−1.62** (95% CI −2.33 to −0.96) | 16 shots lower, 6 level, 2 higher; kite −1.60, riding −1.64 |
| Watch passed | 19 of 24 from frames, 10 of 24 from panels | at 8 or more: 8 and 2 |
| Watch camera, action, motion (0–1) | −0.20, −0.12, −0.09 | physics −0.03 and identity +0.01 level |
| Scene review, mean of three | −0.26 (95% CI −0.81 to +0.37) | kite −1.00, −0.43; riding +0.64, −0.24 |

The difference is not morphing (major morph or duplicate issues in 5 takes against 4) but framing (12 against 6) and missed
end states (7 against 3). The camera loss is all in closer framings (wide −0.01; medium to close −0.23 to −0.29), and the
smallest panels lost most (about 900 pixels wide −2.12, about 1,050 −1.38). A panel's conflicts with its shot do not explain it:
within each arm they barely track the take's score. Whether the cause was a panel's size or how a sheet composes it was then
unknown; frames at full size from panels answered it below (fp47): on the camera, the composition. The sheet stays a setting
(`storyboard.sheet`), for a storyboard that is only reviewed.

**Full-size frames from panels** (a setting built for this measurement, and [removed after it](storyboard.md#scene-sheets)): each panel drawn
again at the project's resolution as the very same picture, so that a take starts from a full frame that still agrees with the
scene's other frames. It needs a gateway that [delivers references](#the-image-model-never-saw-its-references). fp43 measured a
first prompt on a gateway that dropped them, so its arm was one more run of frames drawn from words, and with the two others it
gives this comparison its noise: takes 6.54, 6.33, 6.42; scene reviews 6.42, 6.49, 6.33; storyboards 7.15, 7.10, 7.08. It also
repeated fp42's result, takes from panels 1.42 under takes from frames (CI −2.08..−0.71, 18 of 24 lower).

The storyboards of the same four scenes with references delivered (fp46; three judge answers each):

| Frames | Storyboard | Continuity | Character | Composition |
|---|---|---|---|---|
| Drawn from words (three runs) | 7.08–7.15 | 5.3–5.4 | 7.3–7.7 | 7.0–7.2 |
| Alone, with their references | 7.27 | 5.6 | 8.1 | 7.2 |
| From panels, the panel alone | 7.40 | 5.8 | 8.5 | 7.6 |
| From panels, with the cast's images too | 7.35 | 5.8 | 8.3 | 7.4 |

On these plans references raise the character score (riding's first scene from 5–6 to 9) and move the rest a little: against
the three runs from words, +0.17, +0.29 and +0.24, every interval spanning zero; riding gains and kite does not. Continuity
stays the blocker, and what is left in it is staging and props, not looks. Fresh runs do not show even the character gain:
storyboards 7.0 and 6.6, character 6.3 and 7.0 (fp47), inside the range of the runs from words.

**Takes from frames at full size lose, so the setting was removed** (fp47; same plans and rule, one attempt a shot):

| Frames | Shots' watches | Passed | Camera (0–1) | Scene reviews |
|---|---|---|---|---|
| From words (three runs) | 6.54, 6.33, 6.42 | 19, 18, 17 of 24 | 0.82, 0.82, 0.80 | 6.42, 6.49, 6.33 |
| Alone, with their references | 6.50 | 18 | 0.84 | 6.32 |
| Panels (fp42) | 4.92 | 10 | 0.62 | 6.16 |
| At full size from panels | 5.08 | 9 | 0.57 | 6.22 |

Per shot against the three runs from words: full size **−1.35** (95% CI −1.96 to −0.78; kite −0.27, riding −2.12), alone with
references +0.07 (−0.42 to +0.57), with take identity +0.04 (0 to +0.08) and scene character 7.4 against 6.5–6.9. Scene reviews
stay within noise for all of them, continuity 4.2–4.7.

What breaks is the camera. On riding 9 of 14 takes from full-size frames pull back, widen or cut away from their first frame,
as 8 of 14 do from panels, against 1, 2, 2 and 3 of 14 from frames drawn alone (kite: 0 or 1 of 10 in every arm). Panels and their
full-size frames lose it alike by the shot's framing (medium close: camera 0.37 and 0.35; medium 0.59 and 0.56; wide 0.91 and 0.75),
so on the camera it is the composition and not the size, which retires the panel widths above as a cause. Size does matter on kite:
full size recovers what panels lost there (5.40 to 6.50), in action and motion and not in the camera. Why riding's panels break and
kite's do not is not known. The prompts do not explain it: the same shot's two prompts differ only in how the frame was read, with
the same camera line.

### A scene drawn as a group of frames (tried, not built)

Seedream 5.0 Pro draws one image a request. The provider's Seedream 4.5 also draws a group: up to 15 images in one
request, the references counted with them, each at least 2,560×1,440 pixels, the multi-image output ByteDance credits
with "in-context consistency" ([Seedream 4.0](https://arxiv.org/abs/2509.20427)). A group's frames are full size,
which a sheet's panels are not ([takes from panels lost](#a-scene-drawn-on-one-sheet)). So fp76 (November 8, 2026)
drew fp39's four scenes again with each scene asked for as one Seedream 4.5 group: its shots in order, each said as its
frame would be, and the cast's and the props' references once (five to seven). Each image was its shot's first
attempt, read and judged like any frame, and a frame that failed was drawn again alone by Seedream 5.0 Pro, up to
three attempts, as now. The gateway passes `parameters.extra` to the model only on a local branch (`image-extra`, run
as an eval gateway), and Volcengine's SDK takes the group options only as raw body fields (`extra_body`). The controls
are fp65's two runs of the same code on the same plans:

| Scene | fp65, check capped | fp65, check in full | Group | Group frames kept |
|---|---|---|---|---|
| Kite 1 | 7.5 | 7.3 | 7.0 | 2 of 5 |
| Kite 2 | 7.3 | 6.7 | 7.0 | 2 of 5 |
| Riding 1 | 6.7 | 7.5 | 7.2 | 1 of 8 |
| Riding 2 | 7.4 | 7.1 | 7.0 | 1 of 6 |
| Mean | 7.22 (continuity 5.83) | 7.15 (continuity 5.50) | 7.05 (continuity 5.00) | 6 of 24 |

Against the capped run, the one new projects get, the group scored −0.18 (95% CI −0.90 to +0.55); against the full run
−0.10. Continuity fell (5.00 against 5.66 for the two runs), and so did character (7.25 against 7.88): not built. A
group keeps the place for most of its frames (the lake, the path and the tree kept their sides through both kite
groups). What it breaks is what the checks look for: a kite drawn twice in kite 1's opening frame (one in Rosie's arms,
one in the sky), a second Rosie at the edge of that group's last frame, which also lost the hill to a white backdrop,
the kite's handle grown to the size of a life ring, and riding 2's last wide on a pale studio floor. The checks drew
18 of the 24 group frames again alone, so the boards were mostly frames drawn alone after all. Of the six group frames
kept, one passed its checks; five were kept as the best of three attempts with their faults named, three of them their
scenes' opening frames, the reference every later frame of a scene is drawn against. The reviews marked both faults
that stayed: kite 1's second kite and riding 2's studio floor (critical). Cost $3.46 as counted, plus the 24 group
images the gateway has no price for (about $1.10 at Seedream 5.0 Pro's $0.045 an image), against $3.75; 3.9 hours
against 3.3: each group took 3.5 to 5 minutes, and an instance draws two images at a time.

### Frames drawn by Qwen-Image (tried, not built)

Qwen-Image 2.0 Pro is the provider's other image model, the one whose edits moved objects where Seedream's kept the
picture as it was (it was tried for correcting frames, fp52, never for drawing them). The storyboards' continuity faults
are where things are and which paw holds what, which a model that follows a layout closely might draw right. So fp78
(November 9, 2026) drew fp39's four scenes with it: the projects' image model pinned to `qwen-image-2.0-pro` on an eval
gateway that serves it (the demo server's gateway offers Seedream 5.0 Pro alone for images), every check and redraw as in
fp65's capped run, each storyboard reviewed by three judge answers. Qwen-Image takes at most three input images, so
Rideo gives it one image of each character and one of the place or a prop, and leaves out the scene's opening frame,
which every later frame of a scene is drawn against when the model takes more ([jobs](storyboard.md#jobs)):

| Scene | fp65, check capped | fp65, check in full | Qwen-Image |
|---|---|---|---|
| Kite 1 | 7.5 | 7.3 | 6.8 |
| Kite 2 | 7.3 | 6.7 | 6.3 |
| Riding 1 | 6.7 | 7.5 | 6.8 |
| Riding 2 | 7.4 | 7.1 | 6.5 |
| Mean | 7.22 (continuity 5.83) | 7.15 (continuity 5.50) | 6.60 (continuity 4.42) |

Against the capped run −0.63 (95% CI −1.42 to +0.17), against the full one −0.55 (−0.76 to −0.34): not built. Every
dimension fell, continuity most. The reviews marked 14 continuity faults as major against 5 in each control, nearly all
of them the place turned around (the barn and the hay pile on swapped sides between two matching two-shots, the hill and
its tree moved to frame left, a close-up's background turned 180°) or the wind reversed (a kite's tail streaming upwind
in three frames, a scarf blowing against the wind): what a scene's opening frame carries to its later frames. One
frame drawn as a test from Seedream's prompt, two character images and the opening frame looked, by eye, as true to its
shot as Seedream's frame of it. The checks drew 53 images for the 24 frames, against 46 in each control. Cost $1.89 as
counted plus the 53 images the gateway has no price for (about $2.40 at Seedream 5.0 Pro's $0.045 an image), against
$3.75; 3.0 hours against 3.3.

Then Qwen-Image was given the opening frame (fp80, the same day): each frame after a scene's first kept the opener as
one of its three images, with the cast on one sheet when a shot has two or more characters and the places and props on
another (a probe on an eval instance, not a setting); the opener itself was drawn as in fp78, and the staging check read
each later frame beside it. The place held better: riding 1's barn, fence and hay pile stand where its opener put them
in all eight frames, and no major issue was the wind. What the reviews marked instead was the light (the sun's bearing
flipping between consecutive shots, a closing wide in flat midday light), the props (a carrot bucket empty where the
plan fills it, two buckets in one frame, the kite handle in the wrong paw) and storytelling (6.50 against 7.54: a point
or a gaze aimed away from what the shot is about):

| Scene | fp65, check capped | fp65, check in full | Qwen-Image (fp78) | Qwen-Image with the opener (fp80) |
|---|---|---|---|---|
| Kite 1 | 7.5 | 7.3 | 6.8 | 7.0 |
| Kite 2 | 7.3 | 6.7 | 6.3 | 6.5 |
| Riding 1 | 6.7 | 7.5 | 6.8 | 6.9 |
| Riding 2 | 7.4 | 7.1 | 6.5 | 6.8 |
| Mean | 7.22 (continuity 5.83) | 7.15 (continuity 5.50) | 6.60 (continuity 4.42) | 6.80 (continuity 4.92) |

+0.20 over Qwen-Image without the opener (95% CI +0.07 to +0.33) and −0.39 against the two Seedream runs (−0.60 to
−0.18): not built. Of its ten continuity majors (fourteen in fp78, five in each Seedream run) two are the place
(kite 2's lone tree moved to the lake shore, riding 2's paddock floor dirt in some frames and grass in others, after
an opener kept with its ground named as dirt) and two the light. Seedream 5.0 Pro stays the image model, and with it
the opener always has its slot; keeping one for it matters only on a model that takes three images. Cost $1.97 as
counted plus 54 images the gateway has no price for (about $2.40); 3.3 hours of storyboard jobs.

## The video reads its first frame

A take starts from a picture, its approved storyboard frame or its keyframe, and its prompt restated the shot as
planned. When the picture showed something else (a gate drawn open where the shot said closed, an over-the-shoulder
shot drawn over the other shoulder), the video model morphed the picture toward the text: in the riding demo's pilot a
translucent second Sammy and a dissolving gate failed shot 5 at 3/10 on every attempt; rewriting the shot to what its
frame showed took it to 8/10 (docs/improvements.md item 56).

So before a version 2 take starts from a frame, `frame.reconcile` (the vision model) reads it beside the shot as
planned and answers the shot's text as the frame shows it: `description` (who is where, facing which way, holding
what), `action` (the planned beat, starting from what the frame shows) and `conflicts` (what differs from the plan). The
video prompt and the take's watch use that text in place of the planned one; the keyframe and the board's prompt hash
keep the plan, so the frame stays current. A storyboard frame is read once and keeps its reading
(`board.seen`, by the frame's hash); a keyframe is read for its generation. A person's own prompt (`promptOverride`)
is never replaced, and a call that fails leaves the planned text (`rideo_frame_reconciles_total{source, outcome}`:
`agreed`, `adjusted`, `error`). It is one vision call per frame, a fraction of the video it keeps from morphing.

### The take knows where it ends

A video prompt said where a shot starts and what moves, never where it ends. In fp16's pilot the last shot's action
was "the wind lifts the yellow tail and white string toward the tree" and the video model launched the kite a scene
early (critical: "Kite launches a scene early"; its end state had the kite still held against Sammy's chest). With
prompt version 3 the action line of a take ends with the shot's planned end state, in the same sentence so that it
reads as where this one motion arrives rather than as another shot (Wan played a separate sentence about the previous
shot as a second shot): "Action: Sammy turns toward the lone tree while the wind lifts the tail, ending with: Sammy faces
the tree, the kite still held against his chest." A person's own prompt is left as it is.

### A take that misses its camera or its end is made again

The take watch scores the camera (0–1) and whether the planned action happens and reaches its end state, and the
verdict used the action only below 0.4 and never the camera. Every take the measured scenes found pulling back or
drifting had passed with camera 0.3–0.6 (fp16, fp18, fp19, fp23), and every take that "never reaches its end state"
with action 0.45–0.5, while the takes without those issues scored camera 0.85–1 and action 0.7–1. So a take now fails
its watch with `camera` below 0.7 (`WATCH_MIN_CAMERA`) or `action` below 0.6 (`WATCH_MIN_ACTION`), and is made again
within `consistency.maxAttempts` like any failed check; the best attempt is kept when none passes.

### A line in the wrong voice is made again

fp25's pilot passed a take of Sammy's close-up in which his line was spoken in Rosie's voice, and the scene review
marked it critical (dialogue 5). The take's sound check knew only the voices of who was in frame, so it could not name
Rosie's, and a line in another character's voice was advisory. The listener now gets every character's voice, marked
`inFrame`, and a line heard in another character's voice fails the take, which is made again
([quality checks](continuity.md#quality-checks-in-the-gate)).

### A take that fails is told what to correct

A take that failed its watch was made again from the same prompt with another seed, while a frame drawn again is told
what its reading found wrong ([frames that follow their shot](#frames-that-follow-their-shot)). Targeted feedback on
a failed video, the correct state said in the next prompt, is the training-free method with the best measured effect
on physical adherence ([PhyT2V](https://arxiv.org/abs/2412.00596): 2.3 times better adherence to physical rules),
where a generic rewrite does not help. So the take watch also answers
`fix`: when the take fails, what the next take must show instead, said positively ("the kite stays a flat red diamond
held against Sammy's chest; the camera holds its medium framing"), and with prompt version 3 the next attempt's video
prompt says `Make sure: …` after its action.

Measured, without a control arm: of the 17 takes made again with a correction in fp32 and fp39, 4 ended passing their
watch (riding 2 of 13, kite 2 of 4); of the 3 made again before corrections (fp25, fp26), 2. Nothing yet shows the
correction helps.

### The take holds its camera

The take watch's most frequent issue after fp16 was the camera: a static medium shot that pulls back, a dolly-in that
pulls out, a close-up that drifts to a medium full shot (four of fp16's and fp18's ten takes), although a static shot
already asks the model for a fixed camera (`camera_motion: fixed`). The camera was said after the style, the place and
the first frame, some 800 characters into the prompt. With prompt version 3 a take's camera comes first, right after
"One continuous shot, no cuts.", with what it must not do (`CAMERA_HOLDS`): a static shot "holds its framing from the
first frame to the last, no zoom, no pull back, no drift", a dolly-in "only moves closer, never pulls back", a tracking
shot "keeps the same distance and framing as it moves"; and the negative prompt names the drift ("zoom out, camera
pulling back" for a static shot or a dolly-in). A multi-shot request keeps each segment's camera with its segment, and
a move from the camera library keeps its own words.

### A scene rendered in one request (measured, not the default)

About half of the scene reviews' continuity issues are breaks across a cut (a prop that jumps, a second barn), which a
scene rendered by the video model in one request could hold together ([multi-shot](multi-shot.md)). fp53 rendered each
of the four scenes of fp39's plans that way from its opening frame, one render and no remakes, and reviewed each three
times, against six runs that made every shot alone from its own approved frame:

| Scene | One request | Its cuts | Shot by shot (six runs) |
|---|---|---|---|
| Kite 1 | 6.80 | detected | 5.87–6.87 |
| Kite 2 | 6.00 | planned | 6.27–6.83 |
| Riding 1 | 5.97 | planned | 5.53–6.17 |
| Riding 2 | **7.83** | detected | 6.30–6.90 |
| Mean | 6.65 | | about 6.4 |

Where the render's cuts were found, the scene scored as well as the best run shot by shot or better (riding 2: 7.83,
the best scene review of all these measurements); where they were not, the segments were cut at the planned times and
each held parts of two shots (kite 2's segments watched 3, 6, 2, 3 and 2). Scanned again, Wan's cuts score 0.32 to 0.57,
above the 0.3 the split scans at, but the split takes them only when it finds exactly one fewer than the shots: riding 1's
render has 6 of its 7 cuts, each within 1.3 s of its planned time, and was split at the planned times instead; kite 2's has
2 hard cuts where its plan has 4: its other two shots are joined by dissolves, which the split does not see
([made again](#a-render-that-missed-its-cuts-made-again)). A split that matches the cuts it finds to the planned times
and fills only a missing one from the plan would have cut riding 1 right; a render with far fewer cuts than shots should
be made again, not split. Whole scenes made shot by shot from keyframes, which an earlier attempt produced by
mistake, scored kite 7.07 and riding 6.53 (one scene each).

**The split now takes the cuts it finds** ([splitting](multi-shot.md#splitting-and-verification)). Riding 1's render, split
again that way (6 of its 7 cuts from the render, one at its planned time), was reviewed three times beside the old split
at the same time (fp55): the scene 6.67 against 5.97 (continuity 5.3 against 4), its takes' watches 6.25 against 5.63,
with 6 of 8 passing against 2. The same render and no new video: each take now holds one shot, and the review's strip of
each shot shows that shot. A take that fails is made again alone, so the old split would have made six of the eight
shots again and the new one two. With riding 1 at 6.67, fp53's four scenes average 6.83 against about 6.4 shot by shot.

**Fresh renders with the split** (fp56, November 2026, the plans of fp39 drawn and rendered again, one render a scene and no
remakes): every cut was found but one (riding 1's first, placed from the plan), 19 of the 24 takes passed their watch, and
the scenes reviewed kite 1 6.93, kite 2 5.90, riding 1 6.40 and riding 2 7.23, a mean of 6.62, above every one of the six
runs shot by shot (6.16 to 6.49). Three scenes gain 0.5 to 0.7 over the mean of those runs and kite 2 loses 0.6, as it did
in fp53. Its story is the kite's: lifted, dropped and flown, with a string and a tail. Made shot by shot, every take starts
from a frame whose kite was drawn and checked; rendered in one request, every shot after the first starts from what the
video model made of the one before, and its review names the kite (a string running into empty sky, a tail floating free:
physics 4.0 against 5.0 to 6.7) and a close-up that puts the lone tree on the other side. A scene can have both: a shot
with an approved frame starts a new group ([when](multi-shot.md#when)), so approving the frames where a prop must be
exactly right, and only those, would render the rest in one request from each of them (not measured).

Two of kite 1's three review answers had lost their picture scores: an unreadable scores object read as none and never
reached the repair call ([now it does](ai-gateway.md#structured-tasks)). Its 6.93 was the mean of 8, 5.7 and 7.1, the first
two scored on the scene's dialogue and sound alone. Reviewed again on the same render, every score checked, it scored
7.0, 7.1 and 6.7: 6.93 again, and the mean of the four scenes stays 6.62. Of every scene review recorded for these
comparisons one other had lost its picture (fp47, full size, riding 2: 6.67 without it 6.65).

**The prop's frames approved** (fp57, November 2026, the plans of fp39 drawn again with their checks; the opener and every
shot of the Red Kite approved, so each starts a group and the shots between render in one request from it; one render,
no remakes): kite 1 rendered as shots 1, 2–3, 4 and 5 (alone, from its own frame), kite 2 as 1–2, 3 and 4–5. Every cut
was found and 9 of 10 takes passed their watch. Kite 1 reviewed 7.07 (7.1, 6.7, 7.4), its best on these plans (one request
6.93; shot by shot 5.87 to 6.87). Kite 2 reviewed 6.23 (6.1, 6.5, 6.1): 0.33 above one request (5.90), short of the 0.5
the rule asks for, and still under every run shot by shot (6.27 to 6.83). Its physics stayed at 4.0, and approving frames
cannot help where the frames are wrong: in shots 1 and 3 Seedream drew the kite's string running from Sammy's handle up
into the sky, as if the kite flew, while the kite lies on the grass (shot 3 has a second string down to it). The frame
check passed both, and the scene review marked the string in both shots. Inside single takes the video model added the
rest: a second kite popping in, the tail floating free, the kite sliding through Rosie. Over the two kite scenes, approved
props 6.65, one request 6.42, shot by shot 6.47. A frame check that looks at what a string or a strap joins comes before
any rule that trusts such frames.

### A moving prop kept to one motion a shot (tried, not built)

In every shot-by-shot render of fp39's kite scenes the scene reviews named the kite hovering unsupported, sliding upwind
on its own and changing shape (kite 2's third and fourth shots, where Sammy walks while the kite lifts and falls, then
turns and slides to his boots), and a handle popping into a paw or doubling (kite 1's first two shots, where Sammy
reaches for the kite and draws it from under Rosie's arm: their takes passed their watch 3 and 4 times in 6, the scene's
other three 5 or 6 times). So the shot planner was told that a prop that moves on its own or in the wind is **the shot's
mover**: everyone else in its shot stands still or takes one slow step, and the prop makes one motion (it lifts, or it
falls, or it slides), never two in one shot; its next motion is the next shot, and between its motions it rests where
the last shot left it. Every attempt the scene asks for keeps its shots (a first wording cut kite 2's two failed
launches to one), each motion in its own short shot or a fall shown by its before and after across a cut, and a prop
**changes paws only across a cut**. The kite scenes were planned again with the rule, 6 and 7 shots for the same 20
seconds instead of 5 and 5, then drawn, checked, approved and rendered shot by shot with one attempt a take, as fp39's
plans were six times (fp61, November 8, 2026):

| Scene | fp39's plans, six runs | One motion a shot | Physics | Continuity | Takes passing |
|---|---|---|---|---|---|
| Kite 1 | 6.42 (5.87 to 6.87) | 6.97 (7.3, 6.9, 6.7) | 5.67 → 6.33 | 4.61 → 5.33 | 24 of 30 → 6 of 6 |
| Kite 2 | 6.52 (6.27 to 6.83) | 6.13 (6.0, 6.1, 6.3) | 6.00 → 5.00 | 4.89 → 4.33 | 25 of 30 → 6 of 7 |

The takes held: 12 of 13 passed their watch against 49 of 60 (watched 7.4 against 6.5, physics 0.84 against 0.79), and
kite 1, where the kite stays in paws, rose 0.54 (temporal 5.67 → 7.00). Kite 2, whose story is the kite's two failed
launches, fell 0.39 because its cuts skipped the kite's states: shot 4 ends with the kite flat on the grass at frame
right, and shot 6 opens with it in the air at frame left, upwind of Sammy, before it slides to his boots: the second
launch is never shown. All three reviews named a jump across that cut ("kite teleports from ground-right to
airborne-left", once critical) and the kite or its tail against the wind, and two the two-second lift hovering "like a
pasted decal". All three also heard Sammy's opening line while Rosie, nearer, moved her mouth: a new plan brings its own
faults. Over the two scenes +0.08 from one plan each, under the 0.5 the rule asks for: not built. Splitting a prop's
motions moves its faults from inside the takes to the cuts, unless every state between two motions is on screen. The
storyboards reviewed 7.5 and 6.8 (fp59's: 7.5 and 6.9). Cost: $16.02 (the plans $0.71, frames and storyboard reviews
$2.93, takes, watches and scene reviews $12.38).

### A prop kept where the last shot left it (tried, not built)

fp61's kite 2 lost its points at a cut that skipped the kite's states, so its rule gained the states between motions:
**a prop stays where the last shot that showed it left it**. The next shot that shows it, even after shots that do
not, starts it in that place and state (its description says so, from that shot's end state: flat on the grass to his
right, held up in both paws), and it reaches a new place or state (in the air, on the grass, upwind of him) only in a
shot whose action shows it getting there. **A cut never moves a prop**, except from one paw to another, which happens
only across a cut. A first wording left that last condition out, and its plan handed the kite over inside a shot. The
kite scenes were planned again with the full wording, 6 shots each for the same 20 seconds, then drawn, checked,
approved and rendered as fp61's were (fp62, November 8, 2026):

| Scene | fp39's plans, six runs | One motion a shot (fp61) | Kept where it was left | Physics | Continuity | Takes passing |
|---|---|---|---|---|---|---|
| Kite 1 | 6.42 (5.87 to 6.87) | 6.97 | 6.50 (6.8, 6.1, 6.6) | 5.67 → 5.67 | 4.61 → 4.67 | 24 of 30 → 5 of 6 |
| Kite 2 | 6.52 (6.27 to 6.83) | 6.13 | 6.77 (7.1, 6.8, 6.4) | 6.00 → 4.67 | 4.89 → 5.33 | 25 of 30 → 6 of 6 |

The plan did what the rule says. Kite 2's kite lies flat by Sammy's boots, lifts a little in a shot of its own, falls
flat in the next and slides to his boots in the next, where the last wide shot finds it. No review named it jumping
across a cut (all three of fp61's did), and against fp61's plan continuity rose 4.33 → 5.33 and temporal 5.67 → 6.33.
With the lift on screen, the video model drew it as a hover: all three reviews named the kite hanging in the air "like
a balloon" or "on a slack string" (two of fp61's had too), and all three its tail flipping upwind or coming loose
(physics 4.67 against 6.00). Kite 1 lost fp61's gain. A red handle doubled and popped onto the grass in its first take.
The kite's tail streamed against the wind in its first frame, which the frame check named and which was approved after
its redraws. The closing close-up was drawn with its background flipped, and its take pulled out to a full shot (its
watch failed it at camera 0.3; with one attempt a take it was not made again). The takes passed 11 of 12 (watched 6.9
against 6.5, physics 0.77 against 0.79), five of them with a major fault in the kite named by their own watch: a string
doubled or cut loose, the kite popping off the grass or through Sammy's leg, the handle doubled. Over the two scenes
+0.16, under the 0.5 the rule asks for: not built. fp61's and fp62's rules moved the kite's faults between the takes and
the cuts without lifting the scenes. What is left is how the video model moves a prop in the wind, and the faults the
take watch names but does not fail. The storyboards reviewed 7.1 and 7.7 (fp59's: 7.5 and 6.9). Cost: $15.36 (the
plans $0.65, the first wording's included; frames and storyboard reviews $2.36; takes, watches and scene reviews
$12.35).

### A take with a major fault made again (tried, not built)

A take fails its watch on a critical issue or a low score, and passes with a major one: five of fp62's 11 passing takes
had a major fault in the kite named by their own watch. So the verdict was given a way to fail a take on a major issue
too (a project setting), the watch wrote its `fix` for a major issue as for a failure, and of two attempts the checks
rank alike the one whose watch names fewer critical, then major issues was kept. fp62's renders were kept as they were,
and its five takes with a major fault were made again under that rule with up to two attempts each: the first was told
what the old take's watch had found, the second what its own watch found (fp64, November 8, 2026). Two of the five old
watches had written no fix, because a passing take's watch wrote none then, and a take already watched is not watched
again, so those two first attempts were made without a correction. Both scenes were reviewed three times, and fp62's
renders, unchanged, three more times at the same time:

| Scene | fp62's renders, unchanged (six reviews) | Its five major-fault takes made again | Physics | Continuity | Temporal |
|---|---|---|---|---|---|
| Kite 1 | 6.58 (6.8, 6.1, 6.6; 6.8, 6.8, 6.4) | 6.97 (7.0, 6.9, 7.0) | 5.83 → 6.00 | 4.67 → 5.00 | 5.83 → 6.67 |
| Kite 2 | 6.88 (7.1, 6.8, 6.4; 6.7, 7.2, 7.1) | 7.23 (7.5, 7.3, 6.9) | 4.67 → 6.33 | 5.67 → 6.00 | 6.50 → 6.33 |

The remakes removed the two faults that every review of the unchanged renders named: kite 1's red handle doubling and
popping onto the grass (named in six reviews of six, then in none of three, although the new take's own watch still
names it), and kite 2's kite hanging in the air like a balloon (six of six, then none). Only one of the five takes ended
passing: kite 2's lift, whose string had doubled, passed at physics 0.9. Two more kept a new take, one with fewer major
faults and one with as many. Two kept the old take because their new attempts had as many faults: in kite 2's fourth
shot the string came loose from the fallen kite in both attempts, although both were told to keep it joined. A new take brought a new fault (two reviews of three named Rosie's muzzle
smearing in kite 2). Over the two scenes the gain was +0.37 (95% CI +0.16 to +0.58), under the 0.5 the rule asks for:
not built. Built, it would make about four in ten passing takes again (72 of 180 passing takes in the measured runs had
a major fault named by their own watch), and most of them twice: four of the five here still had one after both
attempts. Cost: $10.47 for the 10 takes, their watches and six scene reviews, and $0.50 for the unchanged renders'
reviews.

### A failed take made again, as a new project does

Every scene review of the kite renders above made each take once (`consistency.maxAttempts` 1), as the six runs of
fp39's plans did. A new project gives a take three attempts (the default): a take whose checks fail is made again, told
what its watch found. fp85's renders were given those attempts: its four takes that failed their watch (kite 1's
fifth, kite 2's first, second and fourth) were made again with up to two more attempts each (fp86, November 12, 2026).
A regenerate cannot be told what the old take got wrong, so the first new attempt went without that correction; a
second had its own. Each scene was then reviewed three times:

| Scene | One attempt a take (fp85) | Three (fp86) | Temporal | Physics | Continuity |
|---|---|---|---|---|---|
| Kite 1 | 6.70 (6.4, 6.7, 7.0) | 7.03 (6.7, 7.5, 6.9) | 5.33 → 7.00 | 5.67 → 6.00 | 4.67 → 5.00 |
| Kite 2 | 6.27 (6.1, 6.3, 6.4) | 6.73 (6.6, 6.9, 6.7) | 5.00 → 5.33 | 5.00 → 6.00 | 4.00 → 5.00 |

+0.40 over the two scenes: a new project's first pass scores about four tenths above the one-attempt runs every change
has been measured with. Three of the four shots ended passing, but not by losing the faults that failed them. Kite 2's
fourth passed with a tree popping into the set and a doubled kite, both named major by its own watch, and its first with
the kite doubled and then popping out. Kite 1's fifth, made twice more, kept its second kite behind Rosie and failed
again; all three of the scene's reviews still named it. What rose was the rest of the new takes: their motion, their
cast and their camera (kite 1's temporal 5.33 → 7.00, kite 2's character 7.33 → 8.33, cinematography +0.67 in both).
Cost $6.71 for the takes made again, their watches and the six scene reviews.

### The scene's continuity left out of the takes (tried, not built)

Every prompt of a scene's shots carries the scene line: the place and the scene's continuity, which the writer wrote for
the start of the scene: who wears what, who carries what, where a prop lies ("Rosie carries the red kite under her left
arm, with the yellow tail hanging behind her. Sammy carries nothing."). A shot that has moved the prop since still
carries that sentence, and its own text says otherwise. Kite 1's fifth take in fp85 was told both that Sammy holds the
handle with the kite in the sky and that Rosie carries the kite under her left arm. Frame by frame, at about 1.5 seconds
a second red kite appears at Rosie's back, its yellow tail hanging below it, about where the continuity puts it; all
three of the scene's reviews named it. Kite 2's first take was told that the kite "lies low on the grass" while its shot
starts with the kite flying, and its watch named a second kite that appears and pops.

Across every stored take with a watch (360, each counted once although the data was copied between runs), 49 had
something named doubled. Sixteen were a prop being handed over or put back in a shot whose continuity says the paws are
empty or the prop is elsewhere: the handle or the kite (10), with the handle in Sammy's paw while "Sammy carries
nothing" or the kite flying while it "lies low on the grass", and the brush in Rosie's paw while "she carries nothing"
(4) or the bucket it goes back into (2). They gather on two of fp39's shots: kite 1's second, where Sammy reaches for
the handle (doubled in 4 takes of 12), and riding 1's seventh, where Rosie puts the brush back (the brush or the bucket
doubled in 4 of 11). The other 33 were Rosie's helmet flower (13), characters ghosted double (10), the kite's tail or
string (5), landmarks such as the barn and the mounting block (4) and one handle that agreed with its continuity. The
first frame already shows who holds what, and the shot's description and action say what happens to it; a video prompt
already leaves the continuity out when someone of the scene is out of frame (`sceneLine`, `placeOnly`). Made again
([fp86](#a-failed-take-made-again-as-a-new-project-does)), kite 1's fifth take still doubled its kite and kite 2's
fourth still grew its tree.

Left out (fp87, November 13, 2026), the doubles stayed. The two shots were rendered from fp65's frames of them (fp39's
plans, drawn with the capped staging check of new projects) with the scene line cut to the place and the time (`Scene:
Hill Path, bright afternoon.`), four takes each, one attempt each, every take watched. Two of the eight doubled a prop,
against 8 of 23 before, and each shot doubled what it had doubled with the continuity: in kite 1's second the handle,
whose ring shows a second rim in Sammy's paw as he draws it back, and in riding 1's seventh a second carrot bucket.
Neither double stood where the continuity put the prop. The second bucket appears at about one second beside the one the
frame cuts at its lower right edge, as the camera pulls back to a full shot; that shot's camera pulled back in all four
takes and pulled back or jumped to another framing in 7 of its 9 earlier single takes, and both earlier buckets came in
takes that jumped. The brush, which the continuity puts in the bucket while Rosie holds it, did not double (2 of 11
before), too few takes to tell. A third take doubled Sammy's muzzle as he turned his head, one of the ghosted characters
counted apart from the props. What doubles on these shots is the action, a ring-shaped handle in a paw that pulls the
kite away and a prop the frame cuts at its edge when the camera widens; the continuity is stale on exactly the shots
that move a prop, which is why the two went together. Not built ($8.37): the setting (`generation.sceneStateInVideo`)
stays on an unmerged branch. *Next:* the staging check could ask that a prop the action uses be whole inside the frame,
since the widened camera drew the bucket the frame cut a second time.

The tree that grew into kite 2's fourth take has another source. The staging check read the frame as "Rosie stands
frame right facing left, near the tree side", meaning the side of the frame where the tree stands far up on the ridge,
and the video model grew a large tree next to her. That is one take, but a reading that places a character near a
landmark the frame shows far away may draw the landmark near.

### A render that missed its cuts made again

A scene rendered in one request is split at the cuts found near the planned ones, and an expected cut that finds none
is placed at its planned time ([splitting](multi-shot.md#splitting-and-verification)). Of the 14 renders made in one
request on fp39's plans (fp53, fp56 and fp57), one found at most half its cuts: fp53's kite 2, split then at the planned
times throughout (6.00). Looked at again, it holds all five shots. Two of its four joins are dissolves of about a
second, a double exposure of the two shots that the scene filter does not see (no frame of either scores above 0.12,
against the 0.3 the split scans at), and the third is a hard cut a second before its planned time, outside the 0.9 s
its two-second shot allows. Split as the code splits now, it finds one of its four cuts, and three of its five segments
hold parts of two shots.

So the split was given a way to render such a scene again (a probe first): a render that finds at most half its cuts is
rendered again from the same approved first frame and prompt with the next attempt's seed, up to two more times, and
the render that found the most cuts is kept. fp53's render was handed to it as the first render, and beside it an
instance without the rule split the same render as the code does now. Each version's segments were checked as takes,
one render kept and no failed segment made again (as fp53 and fp56 measured), and each scene reviewed three times
(fp79, November 9, 2026). A second sample started from the seed after the first remake's; its first render found two
cuts of four, so it was rendered once more:

| Kite 2 | Old render, split as now | Made again | Made again, second sample |
|---|---|---|---|
| Renders (cuts found) | 1 (1 of 4) | 2 (1, then 4 of 4) | 3 (1, 2, then 4 of 4) |
| Segments passing their checks | 1 of 5 | 3 of 5 | 2 of 5 |
| Scene review | 6.03 (6.1, 6.2, 5.8) | 6.77 (7.1, 6.7, 6.5) | 6.97 (7.0, 7.3, 6.6) |
| Temporal | 3.0 | 5.3 | 6.0 |
| Editing | 4.3 | 6.3 | 6.3 |
| Realism | 4.7 | 7.3 | 7.7 |

All three reviews of the old render named its dissolves ("double-exposure ghosting over most of the take", "Sammy
appears twice at the head of the shot", "cross-dissolves with long ghost tails instead of cuts"); none of the six
reviews of the renders made again raised one as a major or critical issue. Both samples gained 0.7 or more (+0.84 on
average), past the 0.5 the rule asks for. Found cuts alone do not make this scene good: fp56's fresh render of kite 2 found all four and reviewed 5.90, its
kite drawn wrong ([fresh renders](#a-scene-rendered-in-one-request-measured-not-the-default)). What the renders made
again removed is the double exposure. The first one lost a line instead (one review of three heard Sammy's opening
line missing: dialogue 6.3 against 9).

**Built**: new projects render again a render that missed its cuts, within `consistency.maxAttempts`
(`generation.rerenderMissedCuts`, [splitting](multi-shot.md#splitting-and-verification)). One render in 14 on fp39's
plans missed its cuts, and one of the three new renders of this scene did, so it costs a render now and then: about
$5.80 for a 20-second scene. Cost: $18.42 (three renders and the three versions' checks and reviews).

## Scenes count what they heard

A scene watched before the edit is heard by the audio-visual model ([scenes before the
edit](ai-review.md#scenes-before-the-edit)), and its review is meant to carry the `dialogue` and `sound` scores it
heard. They were dropped: the scene was assembled as if nobody had listened, so every scene review of the riding
demo, and of the first measured pilots, kept only the picture's eight scores (the summaries said "Heard: all five
scripted lines are present…" beside `dialogue: null`). A heard scene now counts them, as an export's feedback does:
in its overall score and against the gate's floor.

## Efficiency

A first result that passes is the largest saving: no second round of model calls, redraws or regenerated video. The
first pass also asks for less, and waits less:

- **Fewer references.** Three views per character instead of four, one per place or prop instead of two: the riding
  demo's cast (4 characters, 9 places and props) is 21 images instead of 34, and its review reads that many fewer.
- **Reviews in parallel.** The cast review makes one call per character and per place or prop, and the storyboard
  review one per scene; they ran one after another (13 calls of 1–3.5 minutes each, about 25 minutes, on the riding
  demo). They run three at a time now (`CAST_REVIEW_CONCURRENCY`, `SCENE_REVIEW_CONCURRENCY`), and the review keeps
  the cast's and the scenes' order.
- **A shorter staging check.** New projects cap the reasoning of the check that reads each frame against its shot:
  the same decisions in a third of the time, and storyboards that score the same in 43% less time
  ([below](#the-staging-checks-reasoning-capped)).

### The staging check's reasoning capped

The staging check (`frame.reconcile`) reads every attempt of every frame against its shot, and it reasoned in full:
2,000 to 12,000 tokens and one to eight minutes a reading on `qwen3.8-max`, about 45% of a scene's time in the
real-model suite. Without any reasoning (fp36) the storyboards scored 0.3 lower. A project now caps it
(`consistency.stagingReasoning`, *Checking each frame against its shot* in the project settings): `short` asks for at
most 2,048 tokens of reasoning (`STAGING_SHORT_REASONING_TOKENS`; [how the call says it](ai-gateway.md#reasoning)), and
the reading of a keyframe for its video's text takes the same cap. New projects use it; the schema's default, and so
every older project, keeps `full`.

Measured on the 24 frames fp59 drew for the four scenes of fp39's plans, each read four times by the check at the same
time, the readings of a frame in random order (fp63, November 8, 2026):

| Reading | Median time | Tokens written (median) | Frames sent back to be drawn again | Same decision as a full reading |
|---|---|---|---|---|
| Full reasoning | 174 s | 7,725 | 7 of 24 | 21 of 24 (the other full reading) |
| Full reasoning, again | 171 s | 8,185 | 8 of 24 | 21 of 24 |
| Capped at 2,048 tokens | 56 s | 2,350 | 6 of 24 | 21 and 22 of 24 |
| Capped at 1,024 tokens | 36 s | 1,342 | 10 of 24 | 19 and 20 of 24 |

At 2,048 tokens the check sends back the same frames as a full reading as often as two full readings agree with each
other, in a third of the time and for a third of the cost ($0.017 a reading against $0.050). It names more conflicts
(1.6 a frame against 0.7 to 0.9), and where the readings disagreed the frames bear most of them out: a kite string
running down to a handle lying on the grass, which one full reading and the reading kept since fp59 missed; a bucket
in the middle of the frame and a fence rail across its foreground where the plan has them aside and behind; a scarf
hanging still in the wind. One is wrong (a barn behind a character, where the place has one), and on one frame (riding
1, shot 1: Rosie in the middle rather than on the left) both capped readings named the conflict and kept the frame
where both full readings sent it back. At 1,024 tokens the check sends back more frames, for small things (a calm smile
where the shot has a worried look, a backpack's flap). Cost: 96 readings, $3.03.

Then drawn: the four scenes of fp39's plans were drawn again with their checks, one project with the check capped at
2,048 tokens and one with it in full, on the same build at the same time, and each storyboard was reviewed with three
judge answers (fp65, November 8, 2026):

| Scene | Full reasoning | Capped at 2,048 tokens | Continuity | Frames drawn | Storyboard job |
|---|---|---|---|---|---|
| Kite 1 | 7.3 | 7.5 | 5.0 → 6.3 | 11 → 10 | 45 → 37 min |
| Kite 2 | 6.7 | 7.3 | 5.0 → 6.0 | 9 → 10 | 63 → 30 min |
| Riding 1 | 7.5 | 6.7 | 6.3 → 5.7 | 16 → 14 | 107 → 57 min |
| Riding 2 | 7.1 | 7.4 | 5.7 → 5.3 | 10 → 12 | 132 → 73 min |

The capped storyboards scored 7.22 against 7.15 (+0.08, 95% CI −0.89 to +1.04): no loss measured. The storyboard jobs
took 43% less time (3.3 hours against 5.8) and cost 30% less ($3.75 against $5.34). The capped check read a frame in a
median 63 s against 199 s, writing 2,372 tokens against 7,789, and both projects drew 46 frames. Riding 1 lost 0.8. Its
fifth frame was drawn once and kept with four conflicts the capped check had named, among them Sammy seen from behind
where the medium close shot has him facing the camera, and its review found his deciding line "played to the back of
his head". fp63 saw the same once: a conflict named and the frame kept, where both full readings sent it back. A rule
that sends back a frame whose capped reading names three conflicts or more would have sent back 9 of fp63's 24 frames
instead of 6, and agreed with each full reading once less (20 and 21 times in 24): not built. New projects keep the
cap. Cost: $9.09.

### The reference check's reasoning capped (tried, not built)

The reference check (`reference.check`, [references that match their subject](#references-that-match-their-subject))
reads every view of the cast as it is drawn, and it reasons in full: in the real-model suite four of its readings took
187 to 265 s each on November 9, 2026, and the test's wait for the views ran out (two image lanes draw the views two
at a time, and a view the check refuses is drawn and checked again). So fp83 (November 10 and 11, 2026) made the check
again on 30 of fp39's stored views, each beside the earlier views the job had compared it with: the attempts of six
places and props drawn more than once (15) and the panels of five turnaround sheets, kept or not (15). Each was read
twice in full, twice capped at 4,096 tokens of reasoning and once at 2,048, through a probe on an eval instance:

| Reading | Views refused | Same decision as both full readings, where they agree | Median time | Longest | Cost of 30 |
|---|---|---|---|---|---|
| Full reasoning | 17 of 30 | – (the two agree on 27 of 30) | 77 s | 265 s | $0.58 |
| Full reasoning, again | 16 of 30 | – | 85 s | 196 s | $0.58 |
| Capped at 4,096 tokens | 16 of 30 | 23 of 27 | 72 s | 112 s | $0.51 |
| Capped at 4,096 tokens, again | 14 of 30 | 21 of 27 | 76 s | 119 s | $0.51 |
| Capped at 2,048 tokens | 11 of 30 | 23 of 27 | 52 s | 64 s | $0.33 |

Unlike the staging check, the reference check does not keep its decisions when capped. At 2,048 tokens it refuses a
third fewer views, and each of its four misses among the 27 views both full readings agree on lets through a
difference both of them named: four yellow bows added along the kite's tail, a path, boulders and bushes added to the
hill of Lone Tree Summit, the chain loop under Clover's muzzle gone, a button on Rosie's backpack flap. At 4,096 tokens
it refuses as many views as a full reading, but a capped and a full reading of a view agree 94 times in 120 (78%),
where two readings of the same kind agree 27 and 26 times in 30 (88%): it lets some of those differences through (the
hill's path, the chain loop) and refuses views both full readings passed (brown eyes, a strap worn like an armband).
Its time barely moves at the median (72 and 76 s against 77 and 85 s); only the longest readings are halved. Not
built: a reference is drawn into every frame of the film, so what its check lets through is in every shot. The
real-model suite waits 30 minutes for the views instead ([testing](testing.md)). Cost: 150 readings, $2.51.

## Measuring the first pass

`scripts/first-pass.mjs` measures a build on real models. It creates a project from a brief with every automatic
fix off (`review.maxRounds` 0, `review.sceneFixes` 0; `consistency.maxAttempts` 1 unless `--settings` says otherwise:
every run since fp8 passed 3, the default of new projects, so the checks that draw a frame or a view again could),
lets the autopilot run, and
continues past every gate that does not pass (*continue anyway*, as a person would), so that each step is made once
and reviewed once. A review whose job failed (the provider answering 502 or 504 for a while, as in fp32) is run again,
twice at most, as a person would press *review again*; the report lists those runs among its actions. It records each review's first round: the overall score, every dimension, and the issues, and
prints them against the gate:

```text
node scripts/first-pass.mjs --base http://127.0.0.1:8790 --brief brief.txt --target 60 --until storyboard
```

`--until` stops after `screenplay`, `cast`, `storyboard` or `pilot` (the pilot's takes watched whole and its scene
reviewed: the first stage that pays for video). `RIDEO_API_TOKEN` is read from the environment. The report is JSON
(`--out`) and a table on standard output.

### The controls reviewed again

Every storyboard change since November 8 (fp76 to fp82) was scored against fp65's two runs of fp39's four scenes: 7.22
with the staging check capped and 7.15 in full, each scene's review the mean of three judge answers. Three of those
changes (fp77, fp81 and fp82) lost 0.36 on storytelling against them, so the eight storyboards were reviewed again on
the same frames, nothing drawn, three fresh answers each (fp84, November 12, 2026):

| Scene | Capped: first / again | In full: first / again |
|---|---|---|
| Kite 1 | 7.5 / 7.8 | 7.3 / 7.5 |
| Kite 2 | 7.3 / 7.2 | 6.7 / 6.9 |
| Riding 1 | 6.7 / 7.0 | 7.5 / 7.3 |
| Riding 2 | 7.4 / 7.3 | 7.1 / 7.0 |
| Mean | 7.22 / 7.33 | 7.15 / 7.18 |

A second review moved a storyboard 0.19 on average (0.3 at most; +0.06 overall), about as much as the one earlier pair
of reviews of the same frames did (fp59's frames reviewed again for fp60: 0.13). By dimension the fresh answers gave
feasibility 0.43 more (6.54 → 6.96), composition and coverage 0.16 more, continuity 0.16 less and storytelling 0.10
less (7.54 → 7.44). So the controls' storytelling was a little high, and most of the three changes' loss stands:
against all six answers each, fp77, fp81 and fp82 lost 0.31 of it. Their feasibility gains were mostly the first
answers' low feasibility: +0.49 to +0.56 against those, +0.06 to +0.14 against the fresh ones. Their overall scores
move little. Against all six answers fp76 scores −0.17, fp77 +0.13, fp78 −0.62, fp80 −0.42, fp81 +0.13 (95% CI +0.03
to +0.24) and fp82 +0.03. None reaches the half point a change needs, so no decision changes. The judge's own spread
on a four-scene mean is about a tenth of a point, well under that half point; drawing the frames again moves a run by
more.

The first run of these reviews went wrong. That morning `qwen3.8-max` began to count its reasoning against the
review's 8,000-token limit, most answers came back cut short or empty, and jobs failed after three attempts. Its two
finished reviews are left out, because only answers short enough to fit had passed. The studio now gives a call that
may reason room for its reasoning ([reasoning](ai-gateway.md#reasoning)), and the eight reviews above ran on that
build: 24 answers of 7,152 to 15,115 tokens, none cut or repaired. Cost: $1.62 for the eight reviews, $2.05 for the
first run's cut answers, $0.22 for the probe that found the cause.

## Measured

Every build below ran on the demo server's models (`qwen3.8-max` writing and reviewing, Seedream frames and
references) from the riding demo's brief (two pandas, two ponies, five minutes) and from a second, simpler brief (the
same pandas flying a kite, three minutes, two characters), with `scripts/first-pass.mjs` (October 30, 2026). Each
cell is one run's first round; the scores of the same build and brief differ by up to a point between runs.

| Build | Screenplay | Cast | Storyboard |
|---|---|---|---|
| Before (13b849c, the riding demo) | 7.5 | 7.9 (consistency 5.2) | 6.9 (desk on) |
| fp1: rubric and video facts, whole-figure anchor, lines fit | riding 7.1 (brief 5) | riding 8.7 (consistency 7.5) | riding 6.7 (desk on, blocking 4) |
| fp2: the brief first | riding 6.9, 7.6 | – | – |
| fp3: scenes of three, setups, no shots, multi-anchor, materials | riding 8.1, 7.1, 7.4 | riding 8.3 | riding 6.3 (desk on, blocking 3.4) |
| fp4: slowest forms, costumes piece by piece, first frames read | riding 7.3; kite 8.3, 8.5 | riding 8.6; kite 8.7, 8.8 | riding 5.6; kite 6.8, 6.9 (desk on, blocking 3–4) |
| fp5: the desk off (the runs kept prompt version 2) | riding 7.5; kite 7.6 | riding 8.6; kite **8.9, every dimension 8 or more** | riding 7.1; kite 7.3 (desk off) |
| fp6: the same, first frames read for the pilot's video | riding 7.3; kite 7.6 | riding 8.7; kite 8.6 | riding 6.5; kite 7.1 (desk off) |
| fp7: prompt version 3 (framings spelled out, close framings from the head and shoulders), desk off | riding 7.6; kite 8.0 | riding 8.5; kite 8.4 | riding 7.0; kite 6.7 (no close framing drawn whole) |
| fp8: the staging check (frames drawn again while they contradict their shot; 3 attempts) | riding 7.3; kite 8.1 | riding 8.6; kite 8.7 | riding 7.2 (7 of 16 frames drawn again); kite 7.2 (3 of 12) |
| fp9: references checked as drawn, one scene geography, the writer's last pass | riding 7.1; kite 8.0 | riding 8.7 (likeness 8.5); kite **8.9, every dimension 8 or more** | riding 6.9 (continuity 6); kite 7.0 (character 9) |
| fp10: one mover at a time, props at rest, forces and food in the screenplay | kite 7.5 | kite **8.9, every dimension 8 or more** | kite 7.3 (composition and coverage 8) |
| fp11, fp12: the brief adapted (camera words, then story words) | riding 6.4, then 7.8 and 7.4; kite 7.9, then 7.4 | kite **9.1, every dimension 8 or more** | – |
| fp14: redraws told what to correct; a moving shot starts in its motion | riding 6.8 (two scenes saved with no continuity: over 1000 characters); kite 7.5 | riding **8.9, every dimension 8 or more** (consistency 8.1); kite 8.6 (likeness 7.1) | riding 7.1; kite **7.6** (feasibility and pacing 8, character 8.5; continuity 6) |
| fp15: the opening frame kept as "the same moment" | riding 7.9; kite 7.4 | riding 8.9 (consistency 7.9); kite **9.0, every dimension 8 or more** | riding 6.9; kite 6.6 (continuity 5 and 4.5: later frames held to the opening frame's states and people) |
| fp16: the screenplay read for the video model (removed since); the opening frame for the place only | riding 7.0; kite 6.8 | riding 8.7 (consistency 7.6); kite **8.9, every dimension 8 or more** | riding 6.5; kite 7.3; kite pilot scene 6.3 (temporal and physics 5: the kite launched a scene early), first takes 6.0 |
| fp17: wrong-side landmarks and wind redrawn, nobody looks into the lens | riding 7.1; kite 7.4 | riding 8.9 (consistency 7.9); kite **9.0, every dimension 8 or more** | riding 6.7 (a frame lost to an empty image, fixed since); kite **7.4, one major issue** (storytelling and coverage 8, character 9) |
| fp49, fp50: a scene's frames read together and edited, with two wordings (storyboards only, plans of fp39) | – | – | 7.15, 7.03, 7.23 against 7.20 at the same time; [the reading finds the faults, the edit does not fix them](#a-scene-read-whole-tried-removed) |
| fp52: the faulted frames edited by Qwen-Image 2.0 Pro (storyboards only, plans of fp39) | – | – | 6.75 against 7.00 at the same time, continuity 5.17 against 5.68; [7 of 7 faulted again](#a-scene-read-whole-edited-by-another-model-tried-not-merged) |
| fp53: each scene rendered in one request (plans of fp39, one render, no remakes) | – | – | scene reviews 6.80, 6.00, 5.97, 7.83 (mean 6.65) against about 6.4 shot by shot; [the split decides it](#a-scene-rendered-in-one-request-measured-not-the-default) |
| fp56: each scene drawn and rendered again in one request with the split (plans of fp39, one render, no remakes) | – | – | scene reviews 6.93, 5.90, 6.40, 7.23 (mean 6.62) against 6.16–6.49 for six runs shot by shot; takes passing 19 of 24 |
| fp57: the kite scenes' opener and every shot of the kite approved, the rest rendered in one request from them (plans of fp39, one render, no remakes) | – | – | scene reviews kite 1 7.07, kite 2 6.23 against 6.93 and 5.90 in one request (fp56) and 6.42 and 6.52 shot by shot; takes passing 9 of 10; kite 2's approved frames draw the string into the sky |
| fp58: the frames a review faulted for a side flipped left to right (fp52's control storyboards, reviewed again) | – | – | kite 1 7.3 → 6.9, kite 2 7.0 → 7.1, unflipped riding scenes −0.2 and −0.4; [the place flips with the character](#a-mirrored-frame-flipped-tried-not-built) |
| fp59: the frame check reads what each string or strap joins (storyboards only, plans of fp39) | – | – | 7.38 against 7.18 at the same time (+0.20, 95% CI −0.09 to +0.49), continuity 5.73 against 5.58; 5 frames drawn again for a string or strap against 1, [kite 2's opening frame never drawn right](#frames-that-follow-their-shot) |
| fp60: fp59's frames reviewed with the readings of the frames drawn unlike their plan (storyboards only, a probe) | – | – | 7.50 against 7.25 reviewed as planned at the same time (+0.25, 95% CI −0.13 to +0.63), continuity +0.20; [the frames disagree with each other](#frames-that-follow-their-shot) |
| fp61: a prop that moves kept to one motion a shot, the kite scenes planned again (one plan, one render, shot by shot from approved frames) | – | – | scene reviews kite 1 6.97, kite 2 6.13 against 6.42 and 6.52 for six runs of fp39's plans (+0.08); takes passing 12 of 13 against 49 of 60; [the cuts skip the prop's states](#a-moving-prop-kept-to-one-motion-a-shot-tried-not-built) |
| fp62: fp61's rule with a prop kept where the last shot left it, the kite scenes planned again (one plan, one render, shot by shot from approved frames) | – | – | scene reviews kite 1 6.50, kite 2 6.77 against 6.42 and 6.52 for six runs of fp39's plans (+0.16); takes passing 11 of 12; [no cut skips a state, the lift is drawn as a hover](#a-prop-kept-where-the-last-shot-left-it-tried-not-built) |
| fp64: fp62's 5 takes that passed with a major fault made again, told what their watch found, up to two attempts each (fp62's renders, the rest unchanged) | – | – | scene reviews kite 1 6.97, kite 2 7.23 against 6.58 and 6.88 for the same renders unchanged (+0.37, 95% CI +0.16 to +0.58); 1 of 5 ended passing; [the doubled handle and the hover gone](#a-take-with-a-major-fault-made-again-tried-not-built) |
| fp63: the staging check's reasoning capped at 2,048 and 1,024 tokens (fp59's 24 frames read again, four readings each) | – | – | not drawn again: at 2,048 tokens the same redraws as a full reading 21 and 22 of 24 times (two full readings agree 21 times), 56 s a reading against 174 s; [new projects cap it](#the-staging-checks-reasoning-capped) |
| fp65: the four scenes of fp39's plans drawn again with the staging check capped at 2,048 tokens and in full (storyboards only, at the same time) | – | – | 7.22 against 7.15 (+0.08, 95% CI −0.89 to +1.04), continuity 5.83 against 5.50; storyboard jobs 43% shorter, 30% cheaper; riding 1 −0.8 from a frame kept with four conflicts named; [the cap stays](#the-staging-checks-reasoning-capped) |
| fp76: each scene of fp39's plans drawn as one Seedream 4.5 group, every image its shot's first attempt, failed frames drawn again alone (storyboards only) | – | – | 7.05 against 7.22 and 7.15 for fp65's two runs (−0.18, 95% CI −0.90 to +0.55), continuity 5.00 against 5.66; 6 of 24 group frames kept, 5 of them as the best of three; [doubled props, the place lost in late frames](#a-scene-drawn-as-a-group-of-frames-tried-not-built) |
| fp77: the planner told that paws hold and never handle, fp39's scenes planned again (storyboards only) | – | – | 7.35 against 7.22 and 7.15 (+0.12, 95% CI −0.48 to +0.73); feasibility 7.08 against 6.54, no fine paw work marked, storytelling −0.36; [the hand-off never staged](#paws-that-hold-never-handle-tried-not-built) |
| fp78: fp39's four scenes drawn by Qwen-Image 2.0 Pro, which takes three input images and so no opening frame (storyboards only) | – | – | 6.60 against 7.22 and 7.15 for fp65's two runs (−0.63, 95% CI −1.42 to +0.17), continuity 4.42 against 5.66; 14 continuity majors against 5, [the place and the wind turned around](#frames-drawn-by-qwen-image-tried-not-built) |
| fp79: fp53's kite 2 render, which missed three of its four cuts (two dissolves), rendered again until its cuts were found (two samples) | – | – | scene reviews 6.77 and 6.97 against 6.03 for the old render split as now (+0.84); segments passing 3 and 2 of 5 against 1; [built for new projects](#a-render-that-missed-its-cuts-made-again) |
| fp80: fp39's four scenes drawn by Qwen-Image 2.0 Pro with the scene's opening frame as one of its three images, the cast on one sheet (storyboards only) | – | – | 6.80 against 7.22 and 7.15 for fp65's two runs (−0.39, 95% CI −0.60 to −0.18) and 6.60 without the opener (+0.20, +0.07 to +0.33); continuity 4.92; [the place held, the light and the props did not](#frames-drawn-by-qwen-image-tried-not-built) |
| fp81: each scene's opening frame drawn again while its reading named any conflict, up to six attempts (storyboards only, fp39's plans) | – | – | 7.35 against 7.22 and 7.15 (+0.16, 95% CI +0.09 to +0.24), continuity 5.83; three of four openers used six attempts and kept a fault; [a pose the plan words as a motion](#a-scenes-opening-frame-drawn-until-it-passes-tried-not-built) |
| fp82: fp39's scenes planned again with descriptions and end states written as stills, the motion left to the action (storyboards only) | – | – | 7.25 against 7.22 and 7.15 (+0.06, 95% CI −0.11 to +0.24); no motion under way left in the plans (16 before), conflicts kept 0.68 a frame against 1.25; [the review does not see it](#descriptions-written-as-stills-tried-not-built) |
| fp83: the reference check made again on 30 of fp39's stored views, twice in full, twice capped at 4,096 tokens of reasoning, once at 2,048 (nothing drawn) | – | at 2,048 tokens 11 views refused against 16 and 17, four differences both full readings named let through; at 4,096 a capped and a full reading agree 78% of the time against 88% for two of a kind; [not built](#the-reference-checks-reasoning-capped-tried-not-built) | – |
| fp84: fp65's eight control storyboards reviewed again with three fresh answers each (nothing drawn; [the controls reviewed again](#the-controls-reviewed-again)) | – | – | 7.25 against the first answers' 7.19 (a storyboard moved 0.19 on average); storytelling 7.44 against 7.54, feasibility 6.96 against 6.54; against all six answers fp77, fp81 and fp82 score +0.13, +0.13 and +0.03, storytelling −0.31 |
| fp85: fp82's kite scenes (descriptions and end states as stills) rendered shot by shot from their approved frames, one attempt a take | – | – | scene reviews kite 1 6.70, kite 2 6.27 against 6.42 and 6.52 for six runs of fp39's plans (+0.01); takes passing 8 of 12 against 49 of 60; [a second kite and a tree popping into the frame](#descriptions-written-as-stills-tried-not-built) |
| fp86: fp85's four failed takes made again with the attempts a new project gives (three in all) | – | – | scene reviews kite 1 7.03, kite 2 6.73 against 6.70 and 6.27 with one attempt (+0.40); three of four ended passing, the doubled kite and the tree still there ([made again as a new project does](#a-failed-take-made-again-as-a-new-project-does)) |
| fp87: kite 1's second and riding 1's seventh shots (fp39's plans, fp65's frames) rendered with the scene's continuity left out of their video prompts, four takes each with one attempt | – | – | a prop doubled in 2 of 8 takes against 8 of 23 before, the same props (the handle in Sammy's paw, a second bucket as the camera widens); [not built](#the-scenes-continuity-left-out-of-the-takes-tried-not-built) |
| fp55: fp53's riding 1 render split again at the cuts found near the planned ones (same render, reviewed beside the old split) | – | – | scene 6.67 against 5.97; takes passing 6 of 8 against 2 |
| fp54: HappyHorse 1.1 instead of Wan 3.0, from the same 13 approved frames | – | – | shots' watch 5.0 against 6.1, passed 5 against 7; kite scene 5.7 |
| fp51: the faulted frames drawn twice more and one picked (storyboards only, plans of fp39) | – | – | 7.17 against 7.28 at the same time, continuity 5.9 against 5.5; [5 of 8 faulted again](#a-scene-read-whole-then-a-frame-picked-tried-not-merged) |
| fp48: frames corrected by an edit of themselves; negatives merged into still prompts by the gateway (storyboards only, plans of fp39) | – | – | 7.23 ([edits](#frames-that-follow-their-shot)); 7.35 (merged, +0.01 against frames without them, 95% CI −0.08 to +0.10) |
| fp47: fresh runs, references delivered, new projects' settings (to the storyboard) | riding 8.1 (continuity 7.3, feasibility 7.7, pacing 7.7); kite 8.2 (continuity 7.3, feasibility 7) | riding **8.9, every dimension 8 or more** (likeness 8.5); kite **9.1, every dimension 8 or more** | riding 6.6 (continuity 5.3, feasibility 6); kite 7.0 (continuity 5.7, character 6.3) |
| fp47: fp39's plans, takes with references delivered: frames alone; at full size from panels | – | – | shots' watches 6.50; 5.08; [above](#a-scene-drawn-on-one-sheet) |
| fp46: the desk with references delivered (storyboards only) | – | – | 7.00 (blocking 4.4, continuity 5.8); [the desk stays off](#the-desk-on-request) |
| fp46: the plans of fp39, references delivered: frames alone; from panels; from panels with the cast (storyboards only) | – | – | 7.27; **7.40**; 7.35 (continuity 5.6–5.8, character 8.1–8.5; [above](#a-scene-drawn-on-one-sheet)) |
| fp44, fp45: a frame drawn from its panel, [references dropped, then delivered](#the-image-model-never-saw-its-references) | – | – | unrelated pictures; the same picture (SSIM to 0.97, identity 13 of 13) |
| fp43: fp42's plans again: frames, and frames "from panels" on a gateway that dropped the panels (so frames from words again) | – | – | shots' watches 6.33 and 6.42; scene reviews 6.49 and 6.33; storyboards 7.10 and 7.08 |
| fp42: takes from frames against takes from panels, the frozen plans of fp39, one attempt a shot | – | – | shots' watches: frames 6.54, panels 4.92; scene reviews: frames 6.42, panels 6.16; sheets off for new projects |
| fp41: feasibility names the forms it accepts, with two drafts (screenplays only, three at a time) | riding **8.4**, 7.7, 7.9; kite **8.3, 8.4**, 7.8: mean 8.08; no run with every dimension at 8 (feasibility 6.7–7.3 in all six, continuity 7–8.7) | – | – |
| fp40: two screenplay drafts, the better reviewed kept (screenplays only, six at once) | riding 7.4, 7.7, 7.6; kite **8.4, 8.3, 8.1** (feasibility 7–7.3 the one dimension under 8 in each; continuity 7.7–8): 7.92 against 7.80 for one draft (fp35, fp39); three of the six runs lost a draft's review to the model pausing under twelve writers at once, which a draft's review now waits out | – | – |
| fp39: everything so far, new projects' settings (feasibility by staging, thin parts kept out, casts and scenes on sheets, reviews the mean of three answers) | riding 7.5 (continuity 6.7, feasibility 6.3); kite 7.4 (brief 7, feasibility 6.7) | riding 8.8 (likeness 7.9); kite **9.1, every dimension 8 or more** | riding 6.7 (continuity 4.4: Sammy's helmet gone from two panels, a brush and a bucket that move); kite 7.3 (continuity 6.4); pilot scenes riding 5.2 (continuity and temporal 3) and kite 6.0 (continuity 4), first takes riding 4.3 (1 of 8 at 8), kite 6.6; $53 for both |
| fp35: thin, loose parts never story points; a bag's contents unseen (screenplays only) | riding 7.9 (continuity 8, visual 9; pacing 7.3, feasibility 6.7), 7.8 (continuity 6.3, pacing and feasibility 7); kite **8.1** (feasibility 8; story, dialogue and continuity 7.7), **8.1** (continuity 7.3, feasibility 7) | – | – |
| fp34: ten reference images instead of four (reverted) | – | – | the eight frozen scenes on sheets: 7.45 against 7.59 with four |
| fp33: feasibility judges a brief's moments by how filmably they are staged, a person's decision (screenplays only) | riding 7.6, 7.5 (feasibility 6.3 in both, from 5); kite 7.5, **8.2** (every dimension 8 or more but feasibility 7) | – | – |
| fp32: each review the mean of three answers; a scene drawn on one sheet; props a shot hides unnamed; a failed take told what to correct | riding 7.3 (feasibility 5); kite 7.5 (continuity 6, feasibility 6.7) | riding 8.8 (consistency 7.9); kite 9.0 (consistency 7.9) | riding 7.1 (continuity 5.3, character 6); kite 7.3 (continuity 5.9, character 8.5); pilot scenes riding 6.1 and kite 6.1 (continuity 4 in both: Rosie passing through Sammy on all three attempts of one shot, each told what to correct; positions swapping mid-shot; a kite tail streaming into the wind), first takes riding 5.3 (none at 8), kite 6.6 (3 of 5 at 8); $41 for both |
| fp27: the desk on, its cameras fitted to each shot's planned layout | riding 7.3; kite 7.9 | riding **9.0, every dimension 8 or more**; kite **9.2, every dimension 8 or more** | riding 6.6 (blocking 3.5); kite 6.1 (blocking 4): worse than with the desk off, so it stays off |
| fp26: a line in the wrong voice is made again | kite **8.0** (story, visual and brief 9; continuity 7, feasibility 6) | kite 8.9 (consistency 7.6) | kite 7.1 (continuity 5.5); kite pilot scene 6.6 (dialogue 8, cinematography 7: no wrong voice and no drift left; continuity 5, temporal and physics 6: the kite morphing on every attempt of one shot), first takes 6.5 |
| fp25: a take that misses its camera or its end is made again | riding 6.5; kite **8.0** (dialogue and visual 9; continuity and feasibility 7) | riding **8.9, every dimension 8 or more**; kite **9.0, every dimension 8 or more** | riding 7.3 (coverage and pacing 8, continuity 5.4); kite 7.5 (continuity 5.5); kite pilot scene 6.1 (no camera drift left, cinematography 7; dialogue 5: a line in the wrong voice, gated since), first takes 6.6 (two shots made again) |
| fp23, fp24: a redraw is an edit (frames; reference views on fp24 only, removed since) | riding 7.4, 7.3; kite 7.8 | riding 9.0, **every dimension 8 or more** (fp23), 8.5 with view edits (fp24); kite **9.1, every dimension 8 or more** | kite 7.1 (composition, coverage, storytelling and pacing 8; continuity 5, character 6); riding 6.7 and 6.9 (continuity 4 and 5.5); kite pilot scene 6.6, first takes 6.2. Frame edits measured neutral on continuity (kite mean 7.2, riding 6.8 without them) and cost character: removed |
| fp21, fp22: a repeated brief event never cut to one; actions keep to the stated wind (screenplays only) | riding 7.1; kite 7.6, 7.4 (brief 8, feasibility 8 once), then 7.9 (continuity 8, brief 9) and 7.5 | – | – |
| fp20: prop transitions, landmarks new to the place, no pose jump at the cut, four-second walks | riding 7.8 (brief 9); kite 7.5 | riding 8.9 (consistency 7.9); kite **8.9, every dimension 8 or more** | riding 7.3 (storytelling 8, pacing 8.5, composition 8; continuity 4.5); kite 7.2 over three scenes (continuity 5.3: the kite flying or its string in the sky before it is lifted; five of the six majors were in the kept frames' readings); kite pilot scene 6.3 (continuity 4, character 5), first takes 7.2 (2 of 5 at 8) |
| fp19: the take's camera said first, a gesture aimed elsewhere redrawn | riding 7.6; kite **8.4** (story, character, dialogue, visual and brief 9; continuity and feasibility 7) | riding 9.0 (consistency 7.9); kite **9.1, every dimension 8 or more** | riding 6.9 (a "PONY SCHOOL" sign, trousers lost); kite **7.9** (character 9, storytelling and pacing 8.5, coverage and feasibility 8; composition 7.5, continuity 5.5: the wind on fur and the kite's tail); kite pilot scene 6.8 (dialogue and sound 10; two takes still pulled back), first takes 6.3 |
| fp18: a beat's pose in its first frame, the take told where it ends | kite 7.6 (brief 9) | kite **8.9, every dimension 8 or more** | kite **7.6** (composition, character, coverage, feasibility and pacing 8; continuity 7; storytelling 6: Rosie points uphill, not at the lake); kite pilot scene **7.3** (storytelling, character and physics 8; continuity 5, temporal 6), first takes 5.8 (the camera drifting) |

- **Screenplay.** A brief without built-in conflicts passes 8 overall on its first round (kite 8.3, 8.5, 8.0, 8.1; 7.6 twice),
  with every dimension at 8 or 9 except feasibility (7). The riding brief stays at 7.1–8.1: it asks for what the video
  model renders badly (two riders side by side are four characters, a bouncing trot, a slide off a pony), so the
  reviewer marks feasibility 5–6 whatever the writer does with it, and brief 5 when the writer leaves it out.
- **Cast.** Up from 7.9 to 8.3–9.1: whole figures lifted clarity from 8.3 to about 9.4, and consistency rose from 5.2
  to 7.5–8.6. With the reference check (fp9–fp11) every kite cast passed every dimension at 8 (8.9, 8.9, 9.1); the
  riding cast's consistency stayed at 7.5 (the ponies' tack and stirrups). It is
  strict and costs images: 44 of its 65 checks found a difference (a cuff trim, a boot's tread, a fleece lining), so
  most views were drawn two or three times and the best was kept.
- **Video** (the pilot scene, every take made once): 5.8 for the riding demo's pilot; 5.9 (riding) and 6.0 (kite) on
  fp6; **6.8** on fp10's kite pilot (temporal 7, character 8, dialogue 10, sound 8 now that a heard scene counts them;
  continuity 5, physics, realism, cinematography and editing 6). First takes watched whole: 6.3 on the riding demo,
  6.4 and 7.3 on fp6, 7.4 on fp10 (3 of 5 at 8). A run to the pilot cost $8–13.
- **Storyboard.** Up from about 6.5 (five runs with the desk on) to 6.5–7.3 with the desk off (eight runs, mean 7.0):
  coverage, storytelling, feasibility and pacing reach 7–8; continuity between frames stays at 5. With prompt version
  2 every run drew some close framings whole (fp6: four of nine); with version 3 (fp7) none of seven was, and
  composition's remaining issues were an eyeline and a tree drawn floating on a patch of grass in the sky.

## Storyboards drawn from a previz (the hiking film, November 30, 2026)

The hiking film's three storyboarded scenes (7, 7 and 8 shots) were staged on the director's desk and every frame
drawn from its shot's clay render ([previz](director-desk.md#previz-the-take-re-renders-the-staged-shot)), Seedream
5.5 drawing and qwen4-max reviewing. Each round was measured offline before any review: the storyboard review's own
call for each scene, rebuilt with rideo's functions from the live state, three answers a scene (the harness of
[a cast that agrees across its views](#a-cast-that-agrees-across-its-views)).

| Round | Scene 1 (meadow) | Scene 2 (forest) | Scene 3 (footbridge) |
|---|---|---|---|
| 2: scene 1 staged, 2 and 3 from words (the review: 6.5) | continuity 4.0, character 4.3 | continuity 6.0 | continuity 5.0 |
| Prompt version 4, every scene staged | 5.0 / 7.5 | 5.7 / 8.0 | 6.7 / 7.3 |
| Best so far (continuity / lowest other dimension) | 6.3 / 7.0 | 6.7 / 7.0 | 7.0 / 6.3 |
| Latest (rounds 12 to 14): character, composition, continuity, coverage, feasibility, pacing, storytelling | 8.0, 7.0, 5.7, 7.0, 7.7, 8.0, 8.0 | 7.7, 7.7, 6.7, 7.0, 7.3, 8.0, 7.3 | 6.3, 7.3, 6.0, 7.7, 7.7, 7.7, 7.0 |

What the reviews found, and what removed it:

- **Prompt text that every frame obeys.** The scene line carried the continuity's opening positions and quoted line
  into every frame (a third panda, a subtitle, an absent Sammy in a Rosie-only shot): prompt version 4. The scene's
  time of day ("early morning, low sun in the east") and words like "behind camera-left" drew a sun disc and flare in
  frame in a third of the frames until the time of day said only the time. A plan that called the sign's plank
  "arrow-tipped" against a reference with a plain plank drew both shapes.
- **The opening frame as a reference.** Seedream copied its layout over the clay's: the trip tree ahead of the
  walkers in the exit wide, the hug drawn as the trip. A previz frame now gets no opening frame.
- **Which drawing is kept.** The frame check kept the attempt with the fewest conflicts, one that had lost the
  mountain over two that drew it a little wrong; it now keeps by fewest things left out first.
- **Staging the painter follows.** Every camera on one side of the action; figures at least three-quarters to the
  camera (a back view was turned round and reframed wider); the bigger figure painted as the bigger character (a
  walking Sammy farther away than Rosie was painted as Rosie, twice); first frames in planted poses (a lifted boot,
  a mid-stride or a point held for five seconds was marked not readable or not filmable); a camera at the subject's
  chest height so a waist-high rail reads at the waist; no landmark behind a character in a shot that leaves another
  character out (Sammy's empty seat on the root in Rosie's single). A desk pose the painter reads otherwise is planned
  as it is painted: a crouch is "sits on the root", a point at chest height toward someone is "offers her paw".
- **Landmarks and sky the painter cannot repeat.** A distant mountain came out as a different rock in every frame
  however it was described or modelled (a dome, then a frustum), and open sky above a lowered pine wall took a sun
  disc or a warm flare in a third of the frames, through a negative prompt and "the sun stays out of frame". Taking
  the mountain out of the plan and the clay, the pines back to full height and the wides' cameras level ended both.
- **What the gate checks while drawing.** A character far off and seen from behind fails the identity check (0.66
  against 0.75), so a wide that sends him away keeps him three-quarters to the camera. A rail seen in a chest-up frame
  reads at chest height whatever its height: a plan that names a rail at the waist frames the waist.
- **One beat a shot.** A four-second shot with a line and two actions (an offered paw taken, a stand) is marked not
  filmable; without the second action, the review asks where it went. The shot was made six seconds long.
- **What stays.** The gate was not reached (all three scenes still have dimensions below 8). Each round the three
  answers name three to five new majors a scene, now small ones (an eyeline level instead of up, a shot two steps of
  framing off, a gap one step too wide); a full redraw brings new random faults (two characters swapped, a second
  plank, a second bridge, eye patches left off); and the answers move by 0.5 to 1 on unchanged frames (scene 1's
  continuity 6.7, then 5.7 with five of its seven frames the same). Redraw only the frames a round names.

Speed: a round of all three scenes takes 45 to 60 minutes (a desk render 8 to 10 minutes a scene, one at a time; the
frames 10 to 15 minutes, all scenes at once; the offline judge about 10 minutes a scene at four calls at once). A
projection of each figure and landmark into each camera before rendering (where it lands, how tall, who is in frame)
saved most render rounds; a turn keyed on a shot's first frame only starts there, and a move across a cut lands a frame
or two late, so both go in frames no clip shows.

## What is left

Every run from fp4 to fp24, first round only (one build and brief move by up to a point between runs):

| Stage | Kite brief | Riding brief | Runs with every dimension at 8 |
|---|---|---|---|
| Screenplay | 7.7 (6.8–8.5, 23 runs) | 7.3 (6.4–7.9, 18) | none: feasibility stays under 8 (8 once, fp21) |
| Cast | 8.9 (8.4–9.1, 18) | 8.8 (8.5–9.0, 15) | kite 12 of 18, riding 3 of 15 |
| Storyboard | 7.2 (6.6–7.9, 17) | 6.8 (5.6–7.3, 14) | none (fp19: 7.9, five of seven at 8) |
| Pilot scene (video) | 6.6 (6.0–7.3, 7) | 5.9 (1) | none (fp18: 7.3, five of ten at 8) |

The demo server's gateway offers one image model (`doubao-seedream-5.0-pro`) and one video model (`wan3.0-video-prime`)
(November 1, 2026): every run above used them, so "a stronger model" below means adding a provider to the gateway.

Each screenplay, cast and storyboard review of new projects is now the mean of three judge answers
([judge samples](ai-review.md#the-verdict)): the numbers above are single answers, and a minimum over seven noisy
dimensions fails work that truly clears the bar.

Where each stood on November 2, 2026 with new projects' settings, first round: screenplays 8.08 over six runs (fp41; no run
with every dimension at 8: feasibility 6.7–7.3), casts 9.1 and 8.8 (fp39; kite every dimension at 8, riding likeness 7.9),
storyboards 7.3 and 6.7 (fp39, on sheets; continuity 6.4 and 4.4), pilot scenes 6.0 and 5.2 (fp39, from panels; continuity
4 and 3). New projects have since gone back to frames drawn alone (fp42).

With references delivered on an eval gateway (November 3; fp47, one run of each brief): screenplays 8.2 and 8.1 (continuity 7.3; feasibility 7 and 7.7), casts 9.1 and 8.9 with every
dimension at 8 (riding did that 3 runs in 15 before, so one run proves little), storyboards 7.0 and 6.6 (continuity 5.7 and 5.3).
Scene reviews on frozen plans, one attempt a shot: 6.32 (continuity 4.5). A pilot of these fresh runs has not been made. Those
screenplays were written with two drafts; new projects have since gone back to one ([two drafts](#two-drafts-the-better-kept)).

All of it [drawn from words](#the-image-model-never-saw-its-references): what was tried with images below needs measuring again.

What keeps each under 8, what was tried, and what to try next:

1. **A brief that asks for what the video model cannot film** (screenplay feasibility 5–7 on every run). The reviewer
   judges the event itself (a fall, a run again and again, four characters together, food handled), and a screenplay
   that keeps the brief keeps the event. Tried: the brief adapted before writing (neutral, off unless a person turns
   it on) and a second reader rewriting hard moments (it took story out; removed). *Next:* a person's decision,
   because it changes what the review measures: judge a moment the brief demands by its filmable form; or plan such
   moments at the shot level and let the storyboard and video reviews, which see what is filmed, judge them. *Decided*
   (November 1, 2026): the filmable form ([one rubric](#one-rubric-for-the-maker-and-the-reviewer)).
2. **Views that drift** (riding cast consistency 7.6–8.1): a pony's blaze and build, a helmet that grows a brim in
   profile, an ear drawn through a helmet, paws that change colour. *Next:* a turnaround sheet (the three views in one
   picture, which an image model keeps consistent) split into the three references.
3. **Frames that disagree with each other** (storyboard continuity 4.5–6 on every run). The plans' text agrees with
   itself (fp14–fp17, read shot by shot); the drawings break it: a prop in a paw that the shot leaves on the grass,
   the lake on the other side in a close-up, a scarf hanging still in a gale. Tried: the staging check with
   corrections, the opening frame for the place only (as "the same moment" it cost a point, fp15), landmark sides and
   the wind as reasons to redraw (fp17: one major issue left on the kite storyboard). Then: a scene drawn on one
   sheet ([a scene drawn on one sheet](#a-scene-drawn-on-one-sheet)): on eight scenes of frozen plans 7.14 → 7.59,
   continuity 5.5 → 6.2, character 7.2 → 8.0, every scene better, but takes from its panels scored 1.62 lower, so it is off
   for new projects until a full-size frame can keep what the panel agreed on. Then: a scene's frames read together, and the
   frames it faults edited or drawn again and picked (fp49–fp51): the reading finds what the review marks, and neither way
   clears it (4 to 5 of 7 or 8 faulted again). The staging check, which reasoned in full (one panel's reading in fp29
   took 217 s and wrote 9,069 tokens), is capped at 2,048 tokens of reasoning for new projects: the same decisions in a
   third of the time ([fp63](#the-staging-checks-reasoning-capped)), and storyboards drawn with it scored 7.22 against
   7.15 (fp65). A scene's frames drawn together as separate full-size images by Seedream 4.5's group mode scored 7.05
   (fp76): the group keeps the place but doubles props and loses it in late frames, and the checks drew three in four of
   its frames again alone ([tried, not built](#a-scene-drawn-as-a-group-of-frames-tried-not-built)). The storyboards'
   other low score, feasibility (6.5), is the plans' fine paw work; a planner rule that cuts around it (fp77) raised
   feasibility to 7.1 and lost storytelling for it, 7.35 overall
   ([tried, not built](#paws-that-hold-never-handle-tried-not-built)). Frames drawn by Qwen-Image 2.0 Pro (fp78), which
   takes three input images and so not the scene's opening frame, turned the place and the wind around from frame to
   frame: 6.60 ([tried, not built](#frames-drawn-by-qwen-image-tried-not-built)); given the opener in one of its three
   slots (fp80) it kept the place but not the light or the props: 6.80. A scene's opener drawn again until its reading
   names nothing (fp81, up to six attempts) scored 7.35 (+0.16): three openers of four kept a fault no attempt fixed,
   a pose the plan words as a motion or a placement ("paws beginning to rise", "far in the doorway")
   ([tried, not built](#a-scenes-opening-frame-drawn-until-it-passes-tried-not-built)). Descriptions written as stills
   (fp82) took every motion out of them and nearly halved the conflicts the check keeps, at 7.25 (+0.06)
   ([tried, not built](#descriptions-written-as-stills-tried-not-built)); its kite scenes rendered scored as fp39's
   plans do (+0.01, fp85): what fails a take now is a prop doubled or a tree popping into the frame, not a frame
   that disagrees with its plan. Leaving the scene's continuity, stale once a prop moves, out of the takes' prompts did
   not stop the doubling (fp87, [tried, not built](#the-scenes-continuity-left-out-of-the-takes-tried-not-built)).
   *Next:* a frame that cuts a prop the action uses at its edge drawn again: a camera that widens draws it twice.
4. **Stills that tell the beat** (storytelling 6–8): a frame is the start of its shot, so a beat inside the take was
   missing from the storyboard; the planner now starts a shot on its beat's pose (fp18, being measured).
5. **The video** (scene 6.0–7.3, first takes 5.8–7.4): the video model adds its own failures (a kite that morphs and
   pops into the sky, a close-up drifting wide, a head turning to the camera). Tried: the first frame read before
   the take, nobody looks into the lens, the take told where it ends (fp18: 7.3, storytelling and physics 8), the
   take's camera said first with what it must not do (fp19: two of six takes still pulled back, so the drift is the
model's; a take watch that finds it could have the take made again). Wan's own prompt rewriter is already off
   (`enhance_prompt: false`, which the gateway sends as `prompt_extend`). A take whose watch fails is made again
   (fp25: drift and wrong voices gone) and now told what to correct
   ([a take that fails](#a-take-that-fails-is-told-what-to-correct)). HappyHorse 1.1, the provider's other image-to-video
   model, scored lower from the same frames (fp54). A scene rendered in one request scored up to 7.83 where its cuts were
   found ([one request](#a-scene-rendered-in-one-request-measured-not-the-default)), and the split now takes the cuts it
   finds (fp55: riding 1 from 5.97 to 6.67 on the same render); fresh renders reproduced it (fp56: mean 6.62 against 6.16 to
   6.49 shot by shot) except in the scene whose story is a prop (kite 2). Approving the prop's frames (fp57) kept kite 1's
   gain (7.07) but lifted kite 2 only to 6.23, under every run shot by shot: two of its approved frames drew the string
   into the sky, and the frame check passed them. *Decided* (November 7, 2026): a storyboarded scene stays shot by shot
   from its approved frames; one request is a person's choice ([when](multi-shot.md#when)). The frame check now reads
   what each string or strap joins (fp59): it flagged kite 2's opening frame and four others, and the image model drew
   that frame's string wrong three times over ([measured](#frames-that-follow-their-shot)). A prop kept to one motion a
   shot (fp61) held its takes (12 of 13 passing) but its cuts skipped the kite's states: +0.08 over the two kite scenes
   ([tried, not built](#a-moving-prop-kept-to-one-motion-a-shot-tried-not-built)). Kept also where the last shot left
   it (fp62), the kite skipped no state, and the video model drew its lift as a hover: +0.16
   ([tried, not built](#a-prop-kept-where-the-last-shot-left-it-tried-not-built)). Five of fp62's 11 passing takes passed
   with a major fault in the kite named by their own watch (a string doubled or cut loose, the kite through a leg).
   Made again with what their watch found (fp64), they lost the doubled handle and the hover, but only one ended passing,
   and the scenes gained +0.37 for about four in ten takes made again
   ([tried, not built](#a-take-with-a-major-fault-made-again-tried-not-built)). What the remakes kept (a string coming
   loose from the kite, a handle doubled, the kite propped up off the grass) the video model drew wrong even when told
   what to show. A scene rendered in one request whose split missed most of its cuts (two of them dissolves, a double
   exposure the split does not see) is now rendered again: on the one scene that had one, 6.03 against 6.77 and 6.97
   ([made again](#a-render-that-missed-its-cuts-made-again)). Every take of these runs was made once; with the three
   attempts a new project gives a failed take, fp85's kite scenes rose from 6.70 and 6.27 to 7.03 and 6.73 (fp86,
   [made again as a new project does](#a-failed-take-made-again-as-a-new-project-does)), while the doubled kite and
   the tree that failed them stayed. Nor did the scene's continuity left out of the takes' prompts stop the doubling
   ([fp87](#the-scenes-continuity-left-out-of-the-takes-tried-not-built)).
6. **Close framings drawn whole** (fixed, fp7) and **the AI blocking** (removed): its cameras followed each shot's
   planned layout where its marks allowed, yet with the desk on the storyboards scored 6.1 and 6.6 (fp27) against 7.2
   and 6.8 without it: the image model did not draw from the mannequins' camera views better. Rideo's own desk was
   removed on November 14, 2026; a person stages a scene on the [3D-Editor's desk](director-desk.md), which builds
   riders and four-legged figures and reaches the video model through motion references.

## Every score at 8: the way that is left (December 11, 2026)

Every video score above stopped near 6, and for one reason: the scene review's continuity, 3 to 5, a third of all its
issues in the hiking film's tests (set pieces resized between shots, light that flips at a cut, blocking that resets),
which no change to a single shot's request moved ([the previz tests](previz.md#tests-of-the-methods)). Made directly on
HappyWan, a scene in **one** request, with every character's views and its location and props as references, removed
that failure: the same set, light, faces and costumes across all its cuts, every shot on its plan, each line in its own
shot, and the same holds across three scenes made in parallel with one film-look line
([measured](multi-shot.md#happywan-the-scene-in-one-request-in-reference-mode-measured),
[a film longer than 45 s](multi-shot.md#a-film-longer-than-45-s-measured)). Read frame by frame, the best takes reach 8
on every picture dimension: storytelling, continuity, character, motion, physics, finish, camera and cutting. That
was the eye's reading: the film's own judge, run on the same takes the next day, scored them 6.0 to 6.3
([measured](#every-score-at-8-measured-december-12-2026)).

What is not yet shown, and what each needs:

| Gap | Evidence | What closes it |
|---|---|---|
| The reviewer's own scores | these takes were judged by eye, not by `clip.review` | the scene review, three watches averaged, on takes made this way inside the studio ([improvement 72](../improvements.md)) |
| Dialogue and sound | lines fall in their shots and wordless shots are silent, but words, lip sync and voices were not heard; Sammy's pitch measured lower in scene 2 than in scene 1 | each character's voice clip as reference audio in every scene's request ([improvement 73](../improvements.md)), then a listen |
| Take-to-take variance | one take of two had a second-long blocking slip; HappyWan has no seed | two takes a scene, the better kept by the review |
| The stages before the video | screenplays 8.1–8.2 with feasibility 7–7.7, storyboards 6.6–7.3 | the screenplay told what HappyWan can film (45 s, references, no first frame); storyboards drawn as [below](#storyboards-at-8-december-11-2026): short prompts with one light, only the cast in frame, a plate of the empty set, a plan with one geography ([improvement 74](../improvements.md)) |

So 8 on every score is within reach for the film itself, by the scene-in-one-request route; it is not yet a measured
result of the studio's reviews, and the dialogue and sound dimensions are the least certain. Measured since: dialogue and
sound reach 8, and no picture score does on the judge as it stands, for these takes or for a professional film
([below](#every-score-at-8-measured-december-12-2026)).


## Storyboards at 8 (December 11, 2026)

The studio's storyboard of the hiking film's scene 1 (seven shots, Seedream 5.5) scored 6.8 in its review: continuity
4, composition 6.7, coverage 6.7, character 7.3, feasibility 7, storytelling 7.7, pacing 8. The sign's size and its
plank's height changed from frame to frame, Rosie stood on the trail her plan kept her off, a low sun glowed from the
right in three frames and from the left in two, the over-the-shoulder frame showed the post its plan kept out, and
Rosie faced the lens in her single. Its requests explain most of it:

- **Prompts of 832 to 1,172 words.** Seedream's API reference recommends at most 600 English words: "excessively long
  prompts may scatter information, causing the model to overlook details". The scene's paragraph (about 200 words)
  came first in every frame, then the shot's own staging, its checks and the previz's instructions.
- **Two suns and two facings in one prompt.** The scene said "the sun is low in the east behind the camera"; the
  desk's line after it (`Blocking: … Light: …`, [previz facts](previz.md)) said "the sun comes from the right" in two
  frames, "ahead of the camera, behind the scene" in the over-the-shoulder and "behind the camera, on the right" in
  three more. Its `Rosie is right of frame, facing the camera` met the shot's "never square to lens" and the still's
  "anyone looking into the camera" in the same prompt.
- **Three reference images.** The demo's gateway lists Seedream 5.5 under the aggregator's name
  `doubao-seedream-5.5`, which its catalogue does not know, so it reports no `max_input_images` and the studio falls
  back to four inputs (`DEFAULT_MAX_INPUT_IMAGES`): the previz frame, one view of each panda (two of a panda alone),
  and the meadow and the sign merged into one sheet. Seedream 5.5 takes ten
  ([the gateway's requests](ai-gateway.md#image-models)).

**Tested directly** on Seedream 5.5 through mm-gateway, the scene's frames made eleven ways (68 images, 14–25 s
each, and frames cut from a take), each frame read by eye against its line and the storyboard rubric, and the light
measured without a model: the spread of the frames' mean hue and luma, and which top corner is the brighter by more
than 12 levels (where a low sun glows). No studio review was run on them: the readings below are not
`clip.review` scores, and each arm was drawn once or twice.

| Arm | How | Frames on their line | Hue sd / luma sd | Brighter top corner |
|---|---|---|---|---|
| Studio | its prompts, three references and the previz, 1280×720, checked and drawn again up to three times | reviewed 6.8 | 5.6 / 4.8 | R-LLRLR, glows up to V−U 45 |
| A | the studio's prompts without the previz | its failures again | 6.9 / 3.0 | LLLRLRL |
| B | about 200 words, both pandas (two views each), meadow, sign; 2560×1440 | 5 of 7: Rosie in Sammy's single, a second sign | 7.1 / 2.6 | L-L---- |
| C | B with a plate: the set drawn empty once, its last reference | 6 of 7: Rosie in Sammy's single | 6.5 / 2.0 | LLLLLLL |
| D | B as one 3×3 sheet, 3840×2160, panels 1,260×696 | 7 of 7, the wide panel in another forest | 6.1 / 9.8 | -L-L--L |
| E | frames cut from the scene's HappyWan take | 6 of 7 (the point not at the shot's middle) | 22.9 / 14.8 | R----RR |
| **G** | C with only the cast in frame and `Only Sammy is in this frame.`, a plan with one geography; drawn twice | **13 of 14: one second sign** | **3.1 / 0.9, 2.1 / 1.3** | LLRLLLL, LL-LLLL |
| H | G's plan as one sheet with the plate; drawn twice | 13 of 14, the wide panel in another forest both times | 10.4 / 7.4, 7.5 / 6.6 | mixed |
| I | H's panels drawn again at 2560×1440, each panel its first reference | 5 of 7: the other forest kept, a second sign, a panel reframed | 8.2 / 5.9 | L-RLLLL |

B to E followed a plan of mine in which Sammy, left of the post in the first shot, sets off along a trail on its right
past Rosie, so he crossed her between shots; G to I's plan puts Rosie on the grass left of the post and Sammy at the
start of the trail right of it from the first frame to the last. What each change did:

- **The plate holds the set and the light.** With the empty set as a reference, the frames kept one sign of one size
  in one place in 20 of 21 (C, G twice) and the light from one side; without it a second sign or a third panda
  appeared. The plate wins over the prompt: drawn with the post back at the tree line, it made the post small in every
  frame of a plan that asked for a plank a head above the pandas.
- **Only the cast in frame.** With both pandas' references and description in every request, Rosie walked into
  Sammy's single in both B and C; with only Sammy's views and `Only Sammy is in this frame.` the cast was right in 14
  of 14 frames.
- **A geography nobody has to cross.** The plan says where each one stands in relation to the set (left of the post,
  at the start of the trail), and keeps it from shot to shot.
- **Frames drawn alone, not a sheet.** A sheet's panels follow their lines as well and cost a seventh, but its
  establishing wide drew another forest (pointed pines, a large mountain, colder light) in all three sheets, and
  drawing its panels again at full size kept that forest and added a second sign.
- **1920×1080 costs no more than 1280×720.** BytePlus prices a Seedream 5.5 image by its pixels: $0.020 up to
  2,601,124 (1280×720 and 1920×1080 alike), $0.035 up to 4,624,220 (these tests' 2560×1440), $0.079 up to 8,294,400
  (the 3840×2160 sheets), plus $0.008 for each reference image; these frames took no longer than the studio's at
  1280×720. A frame is drawn at the project's resolution, so a film made at 1080P draws its frames at 1920×1080.

**The studio's own plan, drawn this way** (prompts cleaned: one sun, no desk line, no "continues from the previous
shot", 377–567 words; only the cast in frame; the meadow, the sign and a plate): the light was even across the seven
frames (all brighter on the left, warmth within V−U 13–23), the over-the-shoulder frame was clean and Rosie's single
looked off frame left toward Sammy. Without the plate a third panda, a second sign, a glow and a sitting Rosie came
back. With either plate, including one drawn from the plan with the post in the open meadow, a panda still stood on
the trail in three or four frames, the plank never rose a head above the pandas and the last shot's pair stood close
together: the plan places them in screen fractions (`Rosie on the far grass line at 0.66`) and asks for Rosie right
of a post whose trail leaves it toward the right but off that trail, which no frame managed.

So every storyboard score at 8 is a matter of two things. The frames: under 600 words with one light, only the cast
in frame with two views each and `Only … is in this frame`, the meadow and the props as their own references, a
plate of the empty set per location as the last reference, at the film's resolution (1920×1080 for 1080P), drawn alone. Read by eye against the rubric,
G's frames reach 8 on composition, continuity, character, storytelling and feasibility. The plan: one geography per
scene that nobody crosses, positions said as relations to the set (not fractions of the frame), and the coverage
the reviewer asks for (an establishing view, shot and reverse, reactions), which no drawing adds; pacing is in its
lengths, not its frames ([improvement 74](../improvements.md)).


## The hiking film in the studio (December 11, 2026)

The hiking film made again in the studio with what the tests above found: rideo `3bfb9c8` to `c1b7c8c` on the demo
server, 1920×1080, HappyWan for the takes and Seedream 5.5 for the frames, [reference mode](multi-shot.md#reference-mode),
[set plates](storyboard.md#set-plates), prompt version 6 and the previz stage off. The planner that places everyone in
relation to the set planned the 11 scenes again: 82 shots, 306 s.

**The storyboard** (82 frames, 11 plates) was reviewed 6.6: composition 7.1, continuity 5.2, character 7.0, coverage
6.2, storytelling 6.5, feasibility 6.8, pacing 7.4. Two plates drew creatures (two pandas from a scene's "the pandas'
boots", small animals from another), fixed in `058f68f` and `7d74d3d`. Drawing again the 29 frames its
recommendations named, and the rest of their scenes on the new plates, gave 6.4 (continuity 4.8): the review's
rewritten lines ask for more than Seedream draws, so the frames were not drawn again.

**The takes**: one HappyWan request a scene, four at once, each 19 to 21 minutes; every scene's takes cut on plan
(every cut detected). Reviewed by `clip.review`, one watch each:

| Scene | Shots | Seconds | Takes from | Review | Continuity | Character | Physics | Dialogue | Sound |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 7 | 28 | 3 renders, a shot made alone | 6.2 | 5 | 7 | 5 | 8 | 5 |
| 2 | 7 | 28 | 1 render | 5.9 | 4 | 7 | 5 | 7 | 4 |
| 3 | 8 | 32 | 2 renders | 6.6 | 5 | 8 | 6 | 9 | 8 |
| 4 | 7 | 23 | 2 renders | 6.6 | 5 | 6 | 7 | 7 | 6 |
| 5 | 6 | 20 | 2 renders | 6.6 | 4 | 6 | 6 | 9 | 7 |
| 6 | 8 | 26 | 2 renders | 6.1 | 5 | 7 | 6 | 4 | 5 |
| 7 | 7 | 26 | 1 render | 6.9 | 6 | 6 | 6 | 9 | 8 |
| 8 | 8 | 28 | 1 render | 6.9 | 5 | 8 | 7 | 9 | 6 |
| 9 | 11 | 45 | 1 render (its first was lost, below) | 5.9 | 4 | 7 | 5 | 9 | 8 |
| 10 | 6 | 24 | 1 render | 6.2 | 5 | 6 | 6 | 8 | 7 |
| 11 | 7 | 26 | 1 render | 6.4 | 4 | 6 | 7 | 9 | 7 |

What it showed:

- **No scene reached 8, and continuity is still the lowest score** (4 to 6). Of the reviews' 155 issues, 42 are
  continuity, then storytelling and character (20 each), sound (19) and physics (17). Most continuity issues measure
  a take against its plan's own notes, not one shot against the next: set pieces a few metres apart that the plan
  puts twenty steps apart, a set piece the plan names that no shot shows, a late-afternoon sun drawn at midday or on
  the same side in a shot and its reverse. Character issues are mostly scale (a small monkey reaching a panda's
  chest); sound issues a music bed under two scenes and impacts without weight.
- **A second render buys nothing the review sees.** The six scenes allowed a second render (`sequenceRenders` 2) all
  used it: a segment failed its checks in the first. The six scenes whose takes all came from one render reviewed
  6.37 on average (continuity 4.7), the five put together from two or three renders 6.42 (continuity 4.8), for twice
  the renders (about 25 minutes and $5–6 each at 1080P). New projects render a scene once and keep it whole, and a
  scene from references makes no shot again alone ([reference mode](multi-shot.md#reference-mode)).
- **A render outlasted the studio's wait.** At four at once a HappyWan scene took 19 to 21 minutes, past the 1,200 s
  the studio waited for a video task; the first renders of two scenes were lost. Raising the wait in the studio's
  settings reloaded the studio mid-job: its job history was gone and about six renders already started (about $30)
  were billed and never collected. The wait is 3,600 s by default (`f5149f4`); change it while no job runs.
- **A scene's request outgrew its take.** Scene 9 (11 shots, 45 s, a request of 21,460 characters) rendered and was
  paid for, then could not be saved: a take kept at most 20,000 characters of its request. It keeps 40,000
  (`TAKE_PROMPT_MAX`, `d1b64e8`).
- **Colour: the story's spread, and one cast.** Measured as in
  [a film longer than 45 s](multi-shot.md#a-film-longer-than-45-s-measured) (`signalstats` over each scene's first and
  last takes), the scenes' mean hue runs from 85° to 215° and their warmth (V−U) from −3 to +14, but the film moves
  through six places from early morning to golden hour, so most of the spread is the story's: matching every scene to
  the first, which took a golden cast out of a scene made in the first scene's light, would flatten that day. Scenes
  that share a place and a light mostly agree (the four in the boulder clearing, early to late afternoon, within 9 to
  14 of warmth); the two golden-hour scenes at the summit do not (+10.9 and −2.9: the last scene reads cool). A match
  between scenes of one place and light, not to the first scene, is what is left to build.
- **Four takes held their scenes out of the cut.** The cut assembles approved clips only, and a clip cannot be
  approved while a selected take failed its identity check, was not verified or is stale. Three takes were left
  unverified: the identity judge numbered its frames `frameIndex`, the check did not read that, and its repair came
  back as nobody in the frame at 0, a non-verdict (read since `3f4b1df`). One failed on a single judged frame (Pip
  squinting at the start of scene 10). Each was looked at by eye and overridden with what was seen
  (`POST …/takes/:takeId/override`); scene 1's fifth shot took its other take, which passed. The workflow gates
  (storyboard, pilot, production, cut) were left unapproved: assembly and export do not ask for them.
- **The cut** (82 takes, 304 s) was reviewed 6.8, not passing: takes 9.3, scenes 6.4, continuity 4.8, sound 6.8.
  76 of the 82 takes pass every check; the other six have a camera that does not do what the shot plans (two), a sign
  plank floating with no post, someone in a shot that is not theirs (two), a second copy of an ear at the frame's
  edge, or music in the take (two). Its 40 recommendations each make one shot again; in a scene from references a
  shot made alone loses the scene's continuity ([reference mode](multi-shot.md#reference-mode)), so they were not
  applied: the scene is the unit to make again.
- **The export** (304.3 s, 1920×1080 at 24 fps, 403 MB; −14.1 LUFS integrated, true peak −0.8 dBFS, loudness range
  16 LU) waited two hours for a studio tab, then rendered in 12 minutes in a tab on the server and was finished in 11
  more ([deployment](../deployment.md#editor-jobs)). Looked at directly, a frame every 4 s: the four characters keep
  their looks for all five minutes and the story reads in order (the trailhead, the forest, the bridge, the clearing
  where the monkeys join, the steps, the summit). What the frames show wrong is the summit's light, cutting between
  golden hour and plain daylight, and one cut inside scene 8 that blends two shots for a few frames (Rosie's face
  over the wide).
- **The feedback** on the export scored 5.5: storytelling 5, continuity 4, character 5, temporal 6, physics 5, realism
  6, cinematography 6, editing 5, dialogue 8, sound 8.6. Sound and dialogue reached 8; every other score is 4 to 6,
  below the 6.0 to 6.4 of the October demo films (Wan 3.0, shot by shot from storyboard frames). Of its 171 issues (5
  critical, 74 major), 39 are continuity and 24 character. It finds the story well built and all 33 lines heard word
  for word and in order, and the film let down by turns it tells but does not show (the step Sammy copies is never
  taken, the four never sit together), people who vanish or swap sides between shots, a baby monkey drawn too large in
  six scenes, late afternoon drawn as midday, and music in eight of the eleven scenes, which HappyWan adds though
  every request says `No BGM, no music, no song, no humming` (once, at its end). A scene from references holds its
  cast and its place from shot to shot, as the tests above found by eye, but it follows each shot's plan loosely, and
  the reviews hold every shot to its plan: what is left between these scores and 8 is the take keeping to its shot's
  plan inside the scene's render, which another render does not buy.


## Every score at 8, measured (December 12, 2026)

The export's feedback gave the hiking film 5.5, with only dialogue and sound at 8
([above](#the-hiking-film-in-the-studio-december-11-2026)). What follows was measured on the demo server, through
mm-gateway, with an offline copy of that feedback run on one scene at a time: the same `feedback.scene` and
`feedback.listen` prompts and models (`qwen4-max` on three 384 px stills a shot, `qwen3.8-omni-flash` on the scene's
480p video), three watches averaged. It reproduced the stored review of scene 1 (6.0 against 6.2). A storyboard
judged twice, one frame apart, gave 6.83 and 6.62: a difference under 0.3 on a scene's picture score (the mean of its eight picture
dimensions) is noise. Two scenes were worked on: scene 6 (the copy game: four characters, one of them tiny) and scene
1 (the two pandas at the trail sign). 32 HappyWan requests ($51) and 149 Seedream images ($11.50); the judge's own
calls are not counted. Takes are 480P unless said.

### What moved a scene

| Route | Scene | Picture | Dialogue | Sound |
|---|---|---|---|---|
| The export: the scene in one request from references, no frames | 6 | 6.75 (stored) | | |
| | 1 | 6.0 | 9.0 | 6.0 |
| The direct takes of December 10, called 8 by eye | 1 | 6.0–6.3 | 8.3–9.0 | 6.0–8.3 |
| Storyboard handed over as one grid image / a frame a shot / not at all | 6 | 6.54 / 6.42 / 6.54 | 9.0 / 8.3 / 8.3 | 8.0 / 7.0 / 6.7 |
| A frame a shot, each drawn alone on the set's plate; two takes | 6 | 6.92, 6.83 | 8.3, 8.7 | 6.7, 7.3 |
| … the better shot of the two takes, shot by shot | 6 | 7.00 | 9.0 | 8.3 |
| Keyframes without the cast's references; two takes | 6 | 6.71, 6.50 | | |
| A start and an end keyframe on the shots that move; two takes | 6 | 6.67, **7.38** | 8.7 | 7.0 |
| One master frame, its states as edits, the shots as crops; two takes | 6 | 7.21, 6.67 | 7.7, 8.3 | 6.0, 6.3 |
| A master take, the coverage cut from it (720P); three edits | 6 | 6.83, 6.67, 6.63 | 8.3, 7.7, 8.0 | 8.7, 8.7, 8.3 |
| … nine edits of four takes | 1 | 6.33–6.92 | 8.3–8.7 | 6.3–7.3 |

The best take (7.38: storytelling 7.3, continuity 6.7, character 8.0, temporal 8.0, physics 7.7, realism 7.3,
cinematography 7.0, editing 7.0) is 0.6 above the export's scene. Character, temporal and realism reached 8 in some
take, storytelling only at the still stage; continuity never passed 7.0, and cinematography and editing never passed
7 in any single watch.

- **Keyframes inside the scene's request.** HappyWan's reference mode takes a storyboard frame per shot
  (`Shot 3 (0:07–0:11), hard cut, composition of @Image3`): the take keeps the frame's set, light, places and sizes and
  still acts. Two frames pin a shot's ends (`starts as @Image4 and ends as @Image5`): the action is seen, faces no
  longer morph at the head of a shot, wides move. The cast's references stay in the request: without them shots open
  already posed (6.5–6.7). One grid image of the whole storyboard did no better than a frame a shot.
- **The storyboard judged before any video.** The frames held for their shots' lengths (start 35%, end 65%), put to
  the film judge as if they were the scene, found in the stills the faults the takes then carried. Three times takes
  were made from frames it had faulted (one arm of a pose hidden, a stray figure, a paw at a crop's edge); each time
  those were the takes' majors. The storyboard it scored lowest (5.67, a wrong crop) gave the lowest takes (6.1 and
  6.5); the storyboards went from 5.71 to 7.04 at the still stage before a frame of video was paid for.
- **One master frame a scene.** A 4K wide drawn once (the set's plate, the cast, and a line-up of the cast at their
  true sizes, composed from cut-outs: a redrawn line-up changes the sizes), then each pose as an edit of the whole
  frame ("Image 1 is this exact frame before the change … change only …"), the group shots as crops of those states,
  the singles drawn and their end frames edited from their start. Continuity at the still stage rose from 5.0 to 7.0.
  What the edits get wrong, each seen: "wings" drew feathers; two arms raised in profile read as one; "arms straight
  up" stretched plush arms; a first master always drew the mother monkey panda-sized; a crop redrawn drifts in light
  and set, a pure crop does not.
- **The master take.** One request: an establishing wide, then one continuous take of the whole scene from a locked
  camera (20 s, its beats written with their times, "no cut inside it"), then any insert. All eight such takes of the
  two scenes played the whole choreography with every line near its time. The scene's shots are then windows of that
  take (a crop and a time range), so poses, places, set and light hook up at every cut by construction; pushes and
  pans are moves of the window; the takes of one request intercut; and the plan is written from the cut (what each
  window shows), not the other way round. Its scores sit in the same band (6.5–6.9): the judge's majors moved from
  the cuts (poses that reset) to what is inside the take (teeth in an open plush mouth, a finger on a mitten paw, a
  march with no weight) and to the wides. A window twice as close needs a 1080P take.
- **Music.** No wording kept it out (once, in every shot, at the head, as a prohibition, with an ambience clip as
  reference audio), and HappyWan's own edit that removes it cost the dialogue (sound 8.0, dialogue 6.0: stray words).
  It is in some takes and not in others of the same request: scene 6's first master take has none (sound 8.7), its
  second has a bed from 10.5 s. The loudness shows it: −45 to −50 dB between lines without music, a floor near −25 dB
  with it.
- **Teeth.** "No teeth" in the request changed nothing (teeth in Rosie's mouth on both of her lines). With a speaking
  view of each panda among the references (the three-quarter view edited to an open mouth with a felt inside), wide
  open mouths came out toothless in two short test takes and a toothy smile remained in one (looked at); in a whole
  take of the scene the teeth were left at one moment of one line, and the watching review's character score went
  from 6.0–6.3 to 7.3.
- **What did not help.** Picking the better take shot by shot (+0.1); trimming every shot to its action and adding
  digital push-ins blindly (−0.4); a push-in asked of HappyWan on a three-shot (it pushed the third out of frame);
  more words about light or sizes.

### The yardstick

Two professional animated shorts were put to the same judge, exactly as a scene of the hiking film is: a passage of
*Caminandes 3: Llamigos* (28 s, 10 shots) and of *Big Buck Bunny* (44 s, 8 shots), both Blender Foundation, CC BY, each
with a plan written from what is on screen. Beside them: a cut broken on purpose (lines on the wrong faces, cuts inside
shots), two scenes of the export, and the three best new cuts (N: the 7.38 take; D, C: master-take edits of scenes 1
and 6; A: an earlier edit of C's take). Picture score, three watches:

| Judge | Caminandes 3 | Big Buck Bunny | Broken cut | Export s1, s6 | New N, D, C |
|---|---|---|---|---|---|
| As built: three stills a shot | 5.00 | 5.46 | 4.54 | 6.0, 6.75 | 7.38, 6.92, 6.63 |
| As built, watching the scene's video too | 5.29 | 5.21 | 4.75 | 5.92, 6.54 | 6.67, 6.38, 7.00 |
| Rubric 2 (lenient: no major issue is 8 or more), stills | 7.63 | 7.88 | 6.67 | 7.87, 7.71 | 8.29, 8.29, 8.17 (A) |
| Rubric 2, watching | 6.96 | 7.67 | 7.21 | 7.87, 8.17 | 8.29, 8.08, 8.21 (A) |
| Rubric 3 (anchored, craft and mistakes listed), watching | 6.75 | 7.42 | 6.88 | 7.46, 8.04 | 8.21, 7.50, **8.29** |

- **The judge as built gives a professional film 5.** Continuity 4.0 for both shorts. It reads a focus pull as
  blossoms that morph, a butterfly nearer the lens as a butterfly that changes size, the soft foreground figure of an
  over-the-shoulder shot as a character off model, motion blur and smear frames as a rescue that never makes contact,
  grass over feet as a body that floats, and it infers from three stills that an action never happened. Watching the
  video does not change it. The hiking film's 5.5 is the score of those two films; its best new scenes already score
  above them. On this scale 8 is not a film a studio could deliver either.
- **The level is the rubric's.** The same pictures move two to three points with the wording. A rubric that says what
  craft is and scores from an audience's view (rubrics 2 and 3) lifts the shorts to 7–7.9 and everything else with
  them; an auditor asked to check each issue of the judge against the picture struck all 49 issues of *Big Buck Bunny*
  and three in four of the broken cut's as well (9.8). None of the four puts the professional scenes on top. What holds
  under one rubric is the order of versions of the same scene: the instrument compares, it does not grade.
- **Under rubric 3 with the video, scene 6's edit C is at 8 on every score**: storytelling 8.0, continuity 8.0,
  character 8.7, temporal 8.7, physics 8.3, realism 8.7, cinematography 8.0, editing 8.0, and heard on the stock
  listen: dialogue 8.0, sound 8.3. Three more watches gave 8.17 with editing at 7.67 (one watch gave it 7): the
  scene sits at the line, not clear of it. Scene 1's edits stop at character 6.0–6.3 there: the teeth, which that
  judge sees at 8.2 s and 18.2 s of the video and the stills judge did not; with the speaking views its best edit is
  7.88 (character 7.3, cinematography 7.7, the rest 8.0).

### What this leaves

1. The feedback's scale needs anchors before 8 is a target: a calibration set (professional scenes, a broken cut,
   scenes with known faults) that every change of its prompt or model is run on, and a rubric chosen on it
   ([improvement 79](../improvements.md)). On the judge as built, no change to the film reaches 8.
2. The film: the scene as a master take with its coverage cut from it, or keyframed shot by shot, from a storyboard
   judged first; the plan conformed to the cut; a speaking view of each character; the take without music kept
   ([improvements 80–84](../improvements.md)). Measured gain on the judge as built: about half a point a scene.
3. Not shown: a whole film made this way (cross-scene continuity, the film-level review), 1080P takes for the crops,
   and an editor that chooses the windows itself: they were chosen by hand here, from each take's frames and loudness.


## The film made again (December 12, 2026)

All eleven scenes of the hiking film were made again by hand on the demo server with what the section above found,
joined into one film and reviewed as an export is: every scene's picture, every scene's sound, then the film.

### How it was made

- **A master take a scene.** One HappyWan request each at 720P (20 to 30 s, $2.00 to $3.00): the scene's whole action
  in one continuous take from a locked camera, started from one drawn frame (the set's plate, the cast, the line-up of
  true sizes), with a speaking view of each panda among the references; some requests carry another shot or two (an
  establishing wide, the monkeys' entrance, Rosie on her log). Nine scenes used the only take made of them; scene 6
  had two, and scene 1 took four requests while the rules against teeth were tried.
- **The coverage cut from it.** Each scene's shots are windows of its take: a crop and a time range, some with a slow
  push. A reel of seven landscape shots with real camera moves (24 s, one request) gave the scenes their inserts: the
  canopy over the trail, the long way back down the hill when Rosie says "We came a long way", the summit opening.
  Three were used; the others showed a place empty where the cast should stand, or a set that did not match.
- **The plan written from the cut.** Each shot's description, action and camera say what its window shows, and the
  review's own issues drove the next edit: a line moved to the shot where it is heard, a crop that cut a head
  widened, a cut that hid an action moved, a shot with teeth in close-up replaced by a wider one. A scene took two to
  seven edits; no edit cost a generation.
- **The film**: 250 s, 67 shots, 34 of 34 lines heard, −14.4 LUFS. Its scenes run 18 to 34 s. Made with 12 HappyWan
  requests ($28.20) and 20 frames ($1.20), after the $63 of experiments above.

### The yardstick, chosen on a calibration set

The judge as built cannot be the yardstick ([above](#the-yardstick)). The one used here, **rubric 4**, is the scene
review's prompt with four changes: what is craft and what is a mistake are listed; the plan is the makers' intent,
not a contract; the scene's video is watched and stills are only an index to it; and the scores follow from the
issues listed (no major issue in a dimension: 8 or more; a major: 7 or less; a critical: 5 or less). Three watches a
scene are averaged. For the film, the six dimensions that weigh the scene reviews (continuity, character, temporal,
physics, realism, cinematography) are the scenes' mean weighted by length; storytelling and editing are the film
review's, asked on the same anchors; dialogue and sound are computed as before. On the calibration set, picture score
of a scene:

| | Judge as built | Rubric 4, watching |
|---|---|---|
| *Big Buck Bunny*, 44 s | 5.46 | 8.50 (continuity 7.67, the rest 8.0 to 9.0) |
| *Caminandes 3*, 28 s | 5.00 | 7.79 (continuity 6.67) |
| A cut broken on purpose | 4.54 | 7.29 (storytelling 6.0, editing 5.67) |
| The export's scenes 2, 4, 6, 8, 11 | 5.9 to 6.9 (its stored reviews) | 7.42 to 7.83, each with a dimension at 5.3 to 6.7 |

A professional film now scores at the top, the broken cut fails where it is broken, and the export's scenes fail on
continuity or on motion inside shots, which is what was wrong with them. The plans of the two professional films
were written from the screen by someone who had not seen them whole, which is what their continuity score still
pays for.

### The two films on the same yardstick

| | Story | Cont. | Char. | Temp. | Phys. | Real. | Cine. | Editing | Dialogue | Sound | Overall |
|---|---|---|---|---|---|---|---|---|---|---|---|
| The export of December 11 (309 s) | 7.0 | 6.63 | 7.86 | 7.29 | 8.01 | 8.04 | 7.82 | 6.0 | 7.98 | 8.04 | 7.38 |
| The film made again, second build (253 s) | 8.0 | 8.08 | 8.29 | 8.61 | 8.29 | 8.54 | 8.20 | 7.0 | 8.37 | 8.77 | 8.17 |
| … third build (250 s) | 8.0 | 8.10 | 8.35 | 8.76 | 8.53 | 8.70 | 8.12 | 7.33 | 8.48 | 8.81 | 8.26 |
| … fourth build (250 s), six watches a scene | 8.0 | 8.21 | 8.37 | 8.73 | 8.51 | 8.73 | 8.20 | 8.0 | 8.40 | 8.64 | 8.33 |
| … **fifth build** (250 s), six watches a scene | 8.5 | 8.19 | 8.33 | 8.78 | 8.51 | 8.69 | 8.25 | 8.0 | 8.39 | 8.66 | 8.41 |

- **Every score of the fifth build is at 8** on this yardstick, and its first viewer then named three faults the
  yardstick cannot see ([below](#the-film-made-again-seen-december-12-2026)). Each build answered the film review of the one before: the second
  build's editing 7.0 named an empty path cut in before its scene and Sammy straightening in the middle of giving up;
  the third's 7.33 an action hidden inside a cut (Sammy standing at the tree, then sitting) and the summit cheer under
  a figure crossing the lens; the fourth reached 8.0 on six watches a scene but 7.67 on its first three (one film
  review of three gave 7, for Rosie sitting down across a cut and the cheer straddling one). The fifth build moved
  those two cuts. It was watched six times a scene and its film review asked ten times: editing 8 all ten times,
  storytelling 8 five times and 9 five times. Editing is the score at the line; the others stand 0.2 to 0.8 above it.
- **What the reviews still name.** Three scene scores of the 88 on the picture are under 8: Momo standing as tall as
  the pandas at the summit (scene 10, character 7.67), the monkeys' sizes in scene 5 (character 7.83), a pointing
  finger and a weightless stride in scene 1 (physics 7.67). Two scenes' dialogue is at 7.5 and 7.67: the wordless
  monkeys each say a word there (Pip a "Yeah!", Momo an "Oh, hello"). Music is under eight scenes (heard sound 6.0
  to 7.8 there, 8.0 to 8.8 in the other three), and the film is 50 s short of its 300 s.
- **A filter in the way.** The film review of the fifth build was refused four times by the model's provider
  (`data_inspection_failed`: "may contain inappropriate content") on the scene summaries it was sent; with each scene's
  next-nearest watch as its summary it went through. In the studio a refused film review falls back to the scenes'
  means.
- **On the judge as built the film (its fourth build) scores 6.2**, against the export's 5.5: storytelling 6 (5), continuity 5
  (4), character 6 (5), temporal 6 (6), physics 6 (5), realism 7 (6), cinematography 6 (6), editing 5 (5), dialogue
  8.3 (8), sound 8.5 (8.6). Its scenes there average 5.8 to 6.9 on the picture, where the professional shorts score 5.0
  and 5.5: that judge still tells the two films apart, and still puts neither near 8.
- **A measuring fault found on the way.** The first reviews of the assembled film reported figures popping in at the
  head of six scenes. The scene windows had been taken from the planned shot lengths; the cuts round every shot to
  whole frames, a frame a shot adds up, and by the sixth scene each window opened on the tail of the scene before.
  With the windows taken from the cuts' real lengths the pops were gone (temporal 7.85 to 8.61).
- **Music** is still under seven scenes of eleven (heard sound 6.0 to 7.7 there, 8.0 to 9.0 in the others); the
  film's sound score is the mean of that and the measured one (10: on target, no silence), so it reads 8.8.
- **Teeth** still show in a few speaking frames; the edits keep those lines in wider shots.

## The film made again, seen (December 12, 2026)

The fifth build was shown to its first viewer, who said: *some shots are shaky, blurry, and cut off*. Rubric 4 had
given that film 8 or more on every score. Each of the three was then measured on the file, traced to its cause and
removed, the yardstick was made to see them, and the film was shot and cut again.

### What was wrong, measured

- **Shaky.** All 15 shots with a moving window judder: 0.30 to 0.85 px a frame (rms of the frame's motion against its
  own smooth path), where the 24 still crops measure 0.02. The cause is the renderer: `zoompan` places its window on
  whole pixels of a 3× enlargement, so a slow push holds for frames and then jumps. On a still picture the same push
  measures 0.42 px a frame with `zoompan` and 0.06 with the window placed at sub-pixel positions every frame (the
  `perspective` filter evaluated per frame), which is the measure's own floor. The three landscape inserts, the only
  shots with a camera move of the model's own, measure 0.6, 1.8 and 3.2: see the repeated frame below.
- **Blurry.** The studio's export is 1920×1080 at 10 Mbit/s. The fifth build is 1280×720 at 2.3 Mbit/s after four
  encodes (piece, scene, film part, film), cut from 720P takes: 32 of its 67 shots (126 of 250 s) have fewer than 540
  rows of the take behind the frame, 28 of them fewer than 431, the closest 288. An open upscaling model (Real-ESRGAN's
  compact models, run on the CPU) sharpens the edges of such a crop and turns the plush to wax; it does not bring the
  picture back.
- **Cut off.** With every character located in every take (below), 22 of the 67 shots slice a figure or cut a head:
  a sliver of Rosie at the edge of scene 11's close shot, Momo without a head through most of scene 9's group shot,
  feet cut at the ankles in scene 2's two-shots, half a panda at the summit.
- **Why the review gave it 8.** The scene review looks at stills 384 px wide and a 480p video at about a frame a
  second: softness and judder are below its sight, and a figure cut by the frame was not among the mistakes rubric 4
  lists.

### The yardstick made to see it: rubric 5

Rubric 5 is rubric 4 with two additions. Framing faults are named among the mistakes (an edge through a head or a
face, a sliver of someone at the edge, feet cut off at the ankles in a full shot, half of the shot's figure outside
the frame; someone walking in or out is not one). And the scene's `signals`, which already carry what is measured on
the file (stray cuts, frozen or black frames), gain three measured on the full-size picture: `soft` (the shots that
are blow-ups, with the rows of the take behind the frame: under 540 a major realism issue, under 400 critical),
`shaking` (the shots whose frame jitters, in pixels a frame: a major temporal issue) and `cutOff` (the figures the
frame cuts, with the share of the shot: a major cinematography issue, critical for a head cut through most of a
shot). The review is told to treat them as seen. The fifth build under it, its scenes' means weighted by length:

| | Story | Cont. | Char. | Temp. | Phys. | Real. | Cine. | Editing |
|---|---|---|---|---|---|---|---|---|
| Fifth build, rubric 4 | 8.65 | 8.19 | 8.33 | 8.78 | 8.51 | 8.69 | 8.25 | 8.36 |
| Fifth build, rubric 5 | 8.17 | 8.07 | 8.31 | 7.01 | 8.23 | 5.09 | 5.30 | 8.12 |

The three scores that fall are the three things the viewer named.

### The instruments

- **Where everyone is.** The vision model locates each character (whole figure and head) in a frame of a take every
  half second. Asked for boxes in thousandths of the frame it scaled one frame in two wrongly; given the frame
  padded to a 1000×1000 picture, where pixels and thousandths are the same numbers, its boxes were right in every
  frame checked. Boxes are never mixed across a take's own cuts.
- **Framing checked against the figures.** For a window at a moment a character is *out*, *in* (whole), *framed* (head
  whole, the body cut by the bottom edge only, below the chin and above the feet), *clipped* (under 12 % of it outside
  a side), *sliced* or *head cut*. A cut passes when nobody is sliced or head-cut at any moment of it. The same rules
  run backwards give a window: the tightest 16:9 frame that keeps the shot's subjects whole or framed over the cut's
  time and slices nobody else, so an edit states who a shot is of and the frame follows. It often answers that a
  single is not there to be had (four friends on one rock: every valid frame holds all four). On the whole frame of a
  take the check at first only noted a figure at the take's own edge (an entrance, an exit), and three shots passed it
  that should not have: the model's own single of Rosie on her log ends at her boots. They were found by eye in the
  film, and the check now counts a figure whose head is whole and whose body runs to the take's bottom edge as feet
  cut when nearly all of it is there (its height in head heights, against the same character seen whole in that take)
  for more than a third of the shot.
- **Rows behind the frame.** The take's height divided by the punch-in. The gate is 540.
- **Shake.** The camera's motion fitted to the motion fields of the take's whole frame as a zoom plus a shift, on the
  60 % of fields that agree best (a figure moving in front of a locked camera drops out), times the punch-in. The
  gate is 0.25 px a frame. Measured on the rendered close shot instead, a waving panda reads as a shaking camera.
- **Sound at the cuts.** The takes' ambience sits near −50 dB and voices, laughs and music above −32 dB, so the
  50 ms on each side of a cut say whether it lands inside a sound, and the gaps say where a cut is clean.

### HappyWan repeats one frame in four

Every HappyWan file looked at (720P takes, 1080P takes, the insert reel, the studio's own export) shows each fourth
frame twice: 18 pictures a second in a 24 fps file, the first of each pair early. On a locked camera's background
it cannot be seen. On a camera move of the model's own it is a stutter six times a second: the tilt through the
canopy advances 0, 4, 7, 11 px over four frames, again and again. Dropping the early frame of each pair and making
it again between its neighbours (motion-compensated) gives 5.7, 5.7, 4.0, 6.6, with no artefact found on a walking
figure at full size. The film's new landscape plates, asked for with a locked camera, still drift; repaired this way
their jitter fell from 0.45, 0.38 and 0.05 to 0.18, 0.10 and 0.02.

### The sixth build: shot again at 1080P, framed by rule

- **The takes again at 1080P.** A 1080P take of scene 3 ($4.80, the same request) settled it: a crop of half its width
  still holds the fur, where the same crop of the 720P take is mush. All eleven scenes were shot again with their
  requests unchanged but for the size and a sentence on the monkeys' sizes (a master take each, 20 to 30 s, $4.00 to
  $6.00), and three landscape plates with a locked camera ($2.40). Scene 8 was shot twice more and scene 9 once with
  their last beats said harder (Rosie's smile going; Sammy climbing, not stepping on the spot): $14.80. 15 requests,
  $69.60.
- **Windows from intent.** An edit names who each shot is of; the frame is the tightest one that passes the framing
  rules, at most a 2.0 punch-in (540 rows). Where the blocking leaves no valid single the shot is the group, and
  where two consecutive windows of one take come out nearly alike they are one shot: a cut between them reads as a
  jump (the review said so of scenes 1 and 7 before the rule was kept).
- **Rendered once, moved exactly.** Each scene is rendered from its takes in one pass at 1920×1080 (x264, CRF 15), a
  moving window resampled at sub-pixel positions every frame, and the film joins the scenes' pictures without another
  encode. The only moves are slow pushes from the whole frame on wide shots and on the plates.
- **An enlarged window sharpened in proportion.** At full size a 2.0 punch-in of a 1080P take is clean but softer
  than the whole-frame shots it is cut against. After scaling, a window enlarged m times gets a luma unsharp mask
  (5×5) of 0.7 × (m − 1): 0.7 at 2.0, nothing on a whole frame. Looked at pixel for pixel on the hardest edges in the
  film (black ears against the sunset) it brings back the edges of the fur and draws no halo; at 1.0 one begins.
- **Cuts in the silences, lines where they are seen.** Every cut sits in a gap of the take's sound unless the sound
  runs on; a line is in the shot that shows its speaker, or over the view it speaks of ("Look. We came a long way!"
  plays over the valley, because in both takes Rosie's paw points up the steps).
- **What the reviews then asked for**, each answered without a new take unless said: a pointing paw that grows a
  finger and a row of teeth in scene 1's closer shots (the lines played from further back); a slide down the trunk
  hidden inside a cut and a walk-off that melts Rosie's shorts in scene 2 (cuts moved, the scene ended a second
  earlier); "Listen! I can hear water" with no water (a far stream laid under the line); Pip's ears read as changing
  while he turns in scene 6 (the shot started later); a reverse angle in scene 11 that moved the sun, the pine and
  the rock (dropped, the film ends on the four in front of the sunset); a far fir's tip standing on Sammy's head
  like a sprout in scene 5 (painted out of the locked background); Rosie's turn not played and the steps between
  them not felt in scene 8, Sammy's two steps going nowhere in scene 9 (both shot again).
- **The music taken out.** HappyWan laid music under ten of the eleven takes whatever the request said. Each take's
  sound is split into voices and the rest with an open separation model (MDX-Net, twice real time on the server's
  CPU); where the listening model heard music (five to seven hearings a take), the sustained non-voice sound is
  pulled down 40 dB and the take's own ambience, tiled from its longest silent stretch, is laid back in its place.
  Squeaks, claps and steps shorter than a second and a half are left alone; steps inside a cue go with it, and a
  cue's own short notes stay (two such stretches were found by the listeners and named by hand: see the results).

### The sixth build, measured

On the file:

| | Fifth build | Sixth build |
|---|---|---|
| Frame | 1280×720, 2.3 Mbit/s, four encodes | 1920×1080, 9.8 Mbit/s, one encode |
| Length, shots | 250 s, 67 | 245 s, 66 |
| Shots that slice a figure or cut a head | 22 | 0 |
| Shots with fewer than 540 rows of the take behind the frame | 32 (126 s), the closest 288 | 0: 26 are the whole frame (99 s), 19 have 720 to 1079 rows (76 s), 21 have 540 to 719 (71 s) |
| Shots that shake (over 0.25 px a frame) | 18: the 15 moved windows (0.30 to 0.85) and the 3 inserts (0.6 to 3.2) | 0: the four windows moved on takes measure 0.00, the five plates 0.02 to 0.20 once repaired |
| Scenes where a listener names music | 7 of 11 | none |
| Lines heard, loudness | 34 of 34, −14.4 LUFS | 36 of 36 (the bridge line counted as its two phrases, the cheer's "Yeah!" written in), −14.3 LUFS |

Under rubric 5, with what was measured on each film among its signals (the sixth build: six watches a scene, three
listens, five film reviews of the first two cuts and ten of each cut after):

| | Story | Cont. | Char. | Temp. | Phys. | Real. | Cine. | Editing | Dialogue | Sound | Overall |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Fifth build | 8.0 | 8.07 | 8.31 | 7.01 | 8.23 | 5.09 | 5.30 | 8.0 | 8.39 | 8.66 | 7.56 |
| Sixth build, first cut (246 s) | 7.2 | 8.39 | 8.30 | 8.88 | 8.43 | 8.58 | 8.34 | 7.0 | 8.64 | 9.14 | 8.16 |
| second cut (248 s) | 8.0 | 8.40 | 8.41 | 8.92 | 8.50 | 8.54 | 8.39 | 7.8 | 8.84 | 9.13 | 8.41 |
| third cut (249 s) | 7.9 | 8.32 | 8.37 | 8.93 | 8.50 | 8.47 | 8.37 | 7.9 | 8.92 | 9.13 | 8.39 |
| fourth cut (246 s) | 7.7 | 8.42 | 8.38 | 8.93 | 8.54 | 8.43 | 8.42 | 7.8 | 8.88 | 9.12 | 8.36 |
| fifth cut (245 s) | 8.0 | 8.28 | 8.46 | 8.93 | 8.46 | 8.36 | 8.34 | 8.0 | 8.75 | 9.10 | 8.39 |
| the fifth cut, sharpened | 8.0 | 8.31 | 8.26 | 8.92 | 8.61 | 8.44 | 8.39 | 8.0 | 8.70 | 9.13 | 8.39 |
| sixth cut (245 s) | 8.0 | 8.36 | 8.23 | 8.91 | 8.58 | 8.41 | 8.43 | 7.8 | 8.70 | 9.13 | 8.37 |
| seventh cut (245 s) | 7.9 | 8.39 | 8.24 | 8.92 | 8.54 | 8.41 | 8.43 | 7.9 | 8.70 | 9.15 | 8.37 |
| **eighth cut (245 s): the film** | 8.0 | 8.35 | 8.26 | 8.92 | 8.52 | 8.41 | 8.45 | 8.0 | 8.70 | 9.15 | 8.39 |

- **What the viewer named is gone from the file and from the scores**: realism 5.1 to 8.41, cinematography 5.3 to
  8.45, temporal 7.0 to 8.92. Nothing is listed in `shaking` or `cutOff`; `soft` lists the 21 shots between 540 and
  719 rows, which the reviews count as minor ("a touch softer than the wides beside it").
- **Sound rose with the music gone**: heard sound 7.3 to 8.3 on average, 9.15 with the measured half. What the
  listeners still named as music once the takes were cleaned were a cue's own short notes, which the rule leaves
  alone: three plucked notes at the head of scene 6's cue (all three listeners) and a chord under scene 1's last cut
  (one of three). The two stretches were named by hand and taken out the same way, the film's picture coming out bit
  for bit the same, and no listener names music in any scene now. Scene 6's sound went from 7.3 to 8.3, and to 9.0
  once the scene was put in order (below). Its dialogue is at 7.7 and scene 4's at 7.3, each because one listener of
  three hears a line of Sammy's in a voice too like Rosie's; scene 4's sound is at 7.3 (the rustle that turns the
  pandas' heads is faint, effort sounds and a gasp sit beside the lines). The film's dialogue and sound in the table
  are with the last listens.
- **Storytelling and editing are what each cut answered**, and they sit on the line, not above it. First cut, 7.2 and
  7.0: the film's biggest laugh fell inside a cut (Sammy upright at the end of one shot, flat on his back at the start
  of the next), the line about the mountains never got its mountains, an 11 s hold in scene 6 and the closing shot sat
  still. Second cut (the pratfall inside the wide, the game without its lull, the sunset cut in after "Look at the
  mountains"): 8.0 and 7.8. Third (scene 2's shared pace as a travelling two-shot, scene 8's text taken back to the
  outline's "short rocky path"): 8 from nine reviews of ten. Fourth (Rosie's closer shots without Sammy in their
  corner, scene 9 ending on Sammy's first steps): storytelling 8 from seven of ten; the three at 7 all named a friend
  left behind whom no shot shows being left, two of them a mother who points the way "into an unbroken treeline".
  Fifth (a plate of the stone steps after the pointing arm, Rosie's climb played whole in the wide, the clearing 3.6 s
  shorter): 8 from ten of ten. The same cut rendered again with its enlarged windows sharpened, and watched again from
  the start: 8 from ten of ten again, and the scenes' 88 scores within 0.19 of their first measurement on average. One
  moved by more than a point: all six watchers of scene 1 now call the teeth in Rosie's open mouth major, where four
  of the first six called them minor (character there 8.3 to 7.0), on frames that differ by a 0.2 unsharp mask (44 dB
  apart). Six watches of one file agree with each other more than with six watches of another encode of it: the spread
  of a score is across renders, not across watches. Three cuts followed, each for a fault the film still had. Sixth:
  the takes' own single of Rosie on her log ended at her boots in three shots; framed from the lap up, storytelling 8
  from ten and editing 8 from eight of ten, the two at 7 naming the clearing again (four scenes, a third of the film,
  on the same masters). Seventh: scene 4's middle shot a medium wide instead of the master a second time; scene 6 put
  in the order ask, game, clap, cheer (Rosie's "Do it again, Sammy!" had come after the second game), the cheer going
  up inside its shot and its "Yeah!" written into the lines: one review of ten at 7 on each, and both named a line in
  scene 3 heard over a closed mouth, "the single flaw a viewer will actively notice". It was the edit's: on "One step.
  Then one more step." Sammy's mouth opens twice, briefly, and the wide that carried the line showed neither at a
  frame a second. Eighth: the first phrase on Sammy's face, the wide for the second: 8 and 8 from ten of ten. Over the
  fifty film reviews from the fifth cut on, storytelling is 8 in forty-nine and editing in forty-seven: a set of ten
  reads 7.8 to 8.0.
- **On the studio's own review** (stills, the prompts as built) the sixth build reads 6.2 overall (measured on its
  fifth cut: storytelling 5.0, editing 5.0, continuity 6.0, dialogue 8.8, sound 9.1). The film the viewer called
  shaky, blurry and cut off read 6.2 too (measured on its fourth build, two scenes' edits earlier), and the studio's
  export 5.5. That review gives two professional shorts 5.0 and 5.5, and it gives the same score to a film with a
  third of its shots cut off and to one with none.
- **What the reviews still name, cut after cut**, all of it in the takes: Momo standing nearly as tall as the pandas
  in scenes 9 and 10 (the request's sentence on sizes held in the clearing, not there); the four at the summit facing
  the camera with the sun behind them; Pip's head tilting toward Sammy's arm and never resting on it; Rosie's
  apology played standing; a dash from the signpost that is a stroll; black paws that merge where they touch; teeth
  in an open mouth at a few moments. Pip's ears are read as smaller and paler in scene 11's wides than in its closer
  shot by four watchers of six (a change of design, said two of the first six): pixel for pixel they are the same
  ears, small in the review's 384 px stills. The film is 55 s short of its 300 s target, a third of it in one
  clearing.
- **Cost of this round**: 15 HappyWan requests at 1080P, $69.60 (the pilot $4.80, ten scenes $47.60, the plates
  $2.40, three second takes $14.80). The reviews and the locating of the cast are not counted. The tools ran beside
  the studio on the demo server (improvements 88 to 98).

### Built into the studio

What made the sixth build is now how a new project makes and judges a film:

| What the sixth build did by hand | In the studio, for new projects |
|---|---|
| one 1080P take of each scene from a locked camera, its beats with their times | `generation.sceneTake: master` on a model that plays a scene from references ([coverage](coverage.md#the-request)) |
| the cast located in each take, the sound's islands, the lines and music heard | the take is read before any cut ([the take is read](coverage.md#the-take-is-read)) |
| windows solved against the located figures, cuts in the silences, no cut between near-identical windows | the editor step ([the editor step](coverage.md#the-editor-step)), with `coverage.maxPunch` 2 |
| one encode, sub-pixel moves, enlarged windows sharpened 0.7 × (m − 1) | the cut ([the cut](coverage.md#the-cut)), `coverage.sharpen` 0.7 |
| a window that sliced a figure found by looking, and cut again | every cut checked, *Frame again* without a generation ([cutting a shot again](coverage.md#cutting-a-shot-again)) |
| rubric 5, the scene's video watched, the film's six scores from its scenes, several watches | `review.rubric: anchored`, `review.watchScenes`, `review.judgeSamples` 3 ([the yardstick](feedback.md#the-yardstick)) |
| `soft` and `cutOff` among the review's signals | measured from each take's cover; `shaking` is not |

Not built: the stray music taken out of a take, the repeated frame repaired, the plates and inserts, a speaking view of
each character, an editor that places beats from the picture, and the calibration set kept with the tests
([improvements](../improvements.md)). A film made this way has not yet been measured in the studio itself.
