# Character consistency

Locations, props and styles follow the same rules as characters: see [elements](elements.md). Voices are locked
and verified the same way: see [dialogue](dialogue.md) (rules V1–V6). What an identity check does not see (cuts that
do not match, shots that jump, bodies that defy physics, scenes that tell nothing) is the subject of
[continuity](continuity.md), and the finished film is reviewed by [feedback](feedback.md).

A 40–60 minute movie is several hundred independent generations. Without enforcement, faces, hair, age and
wardrobe drift from shot to shot. Rideo treats consistency as an **invariant enforced by the server**, not
as a prompt-writing tip:

> **Invariant.** A take can be part of an approved clip, an approved cut or an export only if (a) it was
> generated from the *current locked identity* of every character in the shot, and (b) an automated judge
> verified every character against the locked references, or a human recorded an explicit, audited
> override.

## Rules

| # | Rule | Where it is enforced |
|---|---|---|
| R1 | **Lock before use.** Generating a shot fails with `character_not_locked` if any of its characters is unlocked or has no approved reference. | `ShotPipeline` precondition |
| R2 | **Locked identity is immutable.** Updating identity, wardrobe or references of a locked character fails with `character_locked`. Unlock → edit → lock increments `lock.version`. An update changes only the identity fields it names: the others keep their values (the input schema has no defaults, so a `{identity: {hair}}` update never resets the build or the face). | `StoryService.updateCharacter`, `IdentityInputSchema` |
| R3 | **Deterministic conditioning.** Every keyframe and video request is compiled by pure functions (`compileKeyframeRequest`, `compileVideoRequest` in `shared/prompt`) from the locked identity: identical identity text, references in fixed view priority, stable seeds. | shared prompt compiler |
| R4 | **Verification gate.** Keyframes and video frames are judged against the references. Video generation starts only from a passing keyframe. Failures are retried with a new seed up to `maxAttempts`. | `ConsistencyGate` |
| R5 | **Continuity chaining.** A shot marked `continuity: "continuous"` starts from the last frame of the previous shot's selected, passing take (`first_frame`). | compiler + pipeline |
| R6 | **Drift detection.** A take stores the lock version of each character it was generated from. Relocking a character marks older takes **stale**, and a stale selected take blocks clip approval and export. | shared `takeStatus()` |
| R7 | **Approval gate.** Approving a clip requires every shot's selected take to be `passed` and not stale, or overridden. Export requires `timeline.consistencyVerified`. | `clip.approve`, `export.render`, workflow requirements |
| R8 | **Audited override.** `take_override {reason}` records `{actor, reason, at}` in the take and in the commit history. Agents may override only when `settings.approvals.allowAgentOverrides` is true (default false). | `StoryService.overrideTake` |
| R9 | **Fail closed.** If the judge is disabled or unavailable, takes are `unverified`, which is not `passed`. A human must review them (the UI "Mark verified" action is an override with a reason), or the takes are re-checked once the judge is back (below). | `ConsistencyGate` |

## Character document

```ts
type Character = {
  id: string; name: string;
  role: 'protagonist' | 'antagonist' | 'supporting' | 'minor';
  summary: string;
  identity: {                   // the identity anchor; order of fields is the order in prompts
    age: string; gender: string; ethnicity?: string; build: string; height?: string;
    face: string; hair: string; eyes: string; skin: string; distinguishingMarks?: string;
  };
  wardrobe: { id: string; name: string; description: string; default?: boolean }[];  // each a complete outfit
  personality?: string; voice?: { description: string };
  references: {
    id: string; view: 'front' | 'three_quarter' | 'profile' | 'full_body' | 'expression' | 'custom';
    media: MediaRef; source: 'generated' | 'uploaded'; approved: boolean; wardrobeId?: string; createdAt: string;
    consent?: Consent;          // uploaded references: does it depict a real person, and who consented
  }[];
  seed: number;                 // uint32, fixed at creation (fnv1a of the id)
  lock: { locked: boolean; version: number; lockedAt?: string; lockedBy?: Actor; identityHash?: string };
};
```

`identityHash` is the sha256 of the canonical identity, the wardrobe and the approved reference hashes at
lock time. A take records `characterLocks: { [characterId]: version }`.

## Deterministic conditioning

The identity fragment is compiled in a fixed field order. The same character always produces the same text:

```
Mira: early 30s woman, East Asian, slender athletic build, 170 cm; face: oval face, high cheekbones,
small scar through left eyebrow; hair: jet-black straight bob, blunt fringe; eyes: dark brown, almond;
skin: light olive; distinguishing marks: silver ear cuff on right ear. Wearing: charcoal field jacket
over a white t-shirt, dark cargo trousers.
```

**Keyframe request** (image SDK, `POST /v1/images`):

```
input:  [ text: "<style header>. <shot description>. Camera: <framing>, <movement>. Characters: <identity fragments…>",
          image: <reference 1 of character A>, image: <reference 1 of character B>, … ]
params: { dimensions: project resolution, seed: shotSeed + attempt*7919, negative_prompt: BASE_NEGATIVE, output_count: 1 }
```

**Video request** (video SDK, `POST /v1/videos`):

```
input:  [ text: "<style header>. <action/motion description>. Camera: …. Characters: <identity fragments…>",
          image role=first_frame: <passing keyframe | previous shot's last frame>,
          image role=reference_image: <references…> (only if the model's limits say supports_reference_image) ]
params: { duration_seconds: clamp(shot.durationSec, model min/max), dimensions, seed, negative_prompt,
          include_audio: project setting }
```

Reference selection: per character, approved references matching the shot's wardrobe first, then by view
priority `full_body > three_quarter > front > profile > expression > custom` (the whole outfit with the face first,
[first pass](first-pass.md#references-drawn-from-a-whole-figure)). The model's
`max_input_images` limit (from `GET /v1/models/limits`, cached for 5 minutes) is shared across the cast.
When the cast needs more images than the model accepts, the server composes one labelled **cast sheet**
(ffmpeg `xstack`) and sends that single image instead.

Seeds: `shotSeed = fnv1a32(shot.id) ^ Σ character.seed`, so retries are reproducible and a regenerate with
an unchanged shot starts from the same seed family.

`BASE_NEGATIVE = "different person, changed face, inconsistent outfit, age change, extra people, deformed
anatomy, text, logo, watermark"`.

## The gate

```mermaid
flowchart TD
  A[shot.generate] --> P{R1: all characters locked<br/>with approved refs?}
  P -- no --> X[fail: character_not_locked]
  P -- yes --> C{continuity = continuous<br/>and previous take passed?}
  C -- yes --> F[first_frame = previous last frame]
  C -- no --> K[generate keyframe]
  K --> JK{judge keyframe}
  JK -- fail & attempts left --> K
  JK -- fail, exhausted --> NR[take saved as needs_review, stop]
  JK -- pass --> F
  F --> V[generate video]
  V --> S[sample frames 15% · 50% · 85% + last frame]
  S --> JV{judge frames}
  JV -- fail & attempts left --> V
  JV -- fail, exhausted --> NR
  JV -- pass --> W[watermark + poster + commit take, auto-select]
```

Scoring:

- The judge returns, per character and per frame, `present`, `identityScore ∈ [0,1]`, `outfitScore ∈ [0,1]`
  and `issues[]`.
- Per frame: `s = 0.75·identity + 0.25·outfit`, or `s = identity` when the shot has no wardrobe expectation.
- Per character: `present` if present in at least one sampled frame. `score` is the minimum `s` over the
  frames where the character is present, which catches mid-shot identity morphing.
- The take passes iff every expected character is present and `score ≥ threshold` (default `0.75`,
  `settings.consistency.threshold`). The report's `score` is the minimum over characters.
- Shots without characters (establishing shots) pass the identity gate trivially, with `status: passed` and
  an empty character list.
- With `settings.consistency.qualityChecks`, the same judge call also scores each frame for physical plausibility
  and, against the scene reference frame, for continuity; with the temporal check of the take they make
  `report.quality`. A quality failure retries the attempt but never fails a take that passed identity: the best
  candidate is kept with what failed ([quality checks](continuity.md#quality-checks-in-the-gate)).

```ts
type ConsistencyReport = {
  status: 'passed' | 'failed' | 'unverified';
  judge: string;                 // e.g. "vision-llm:gemini-2.5-flash", "none"
  threshold: number; score: number; checkedAt: string;
  attempts: number;              // video attempts made for the take, also when an earlier one was kept
  characters: { characterId: string; present: boolean; score: number; issues: string[] }[];
  frames: MediaRef[];            // evidence frames that were judged
};
```

### Judges

| Judge | When | How |
|---|---|---|
| `vision-llm` (default) | an LLM with vision is configured | One call per keyframe or take through the mm-gateway proxy. The labelled reference images and candidate frames go in as images, and the model returns strict JSON validated with zod (one repair retry). |
| `none` | `RIDEO_CONSISTENCY_JUDGE=off` or the judge keeps failing | Every take is `unverified` (fails closed, R9). |

The judge is an interface (`ConsistencyJudge`), so a face-embedding judge (for example a WASM face model)
can be added without touching the gate.

## Re-checking unverified takes

A judge that was down while takes were made leaves them `unverified`; overriding them one by one is slow (94
overrides in the October 2026 demo) and skips the check. `consistency.recheck` (lane `llm`) judges them again from the
evidence frames they keep (`report.frames`), with the characters' current references, without generating anything:
each take becomes `passed` or `failed` like a fresh check (`note: "re-checked"`), its speaker verdicts, temporal check
and sound check kept: the frames are judged again, but what the take was heard to say is not listened to again, and
a line that was not heard still fails the take (`soundPasses`). Stale and overridden takes are left alone. When the judge is still unavailable the job stops after three
takes in a row stay unverified. It runs on request (`POST /api/projects/:id/consistency/recheck {clipIds?}`, MCP
`consistency_recheck`) and by itself when a batch ends with unverified takes.

A fix made while the judge was down waits for it. A scene review's fix or a sequence segment's remake replaces the
shot's take only when it passes every check (its job's `selectIfPasses`), and a scene review's or a feedback's fix
goes into the cut only then (`swapInCut`), so an unverified fix stayed out: on the swimming film, two of five scene
review fixes made while the judge and the listener answered `502`. When the re-check passes such a take and it passes
every check, it becomes the shot's take and goes into the cut, as its job asked.

## Reference sheets

The `character.refs` job generates the views `full_body`, `three_quarter` and `profile` (`CHARACTER_VIEWS`), each a
whole figure from head to toe, on a neutral background with even studio lighting, using the identity fragment and the
character seed. Every view after the first includes the first image as an image input (image-to-image) and keeps it
part by part (the same face, hair, build and outfit, every part in the same colour, shape and place), so the face and
the whole outfit carry across views ([first pass](first-pass.md#references-drawn-from-a-whole-figure)). `front` (head
and shoulders) and `expression` are drawn on request.
Users approve, regenerate or upload references. A redraw asked for by the [cast review](ai-review.md#how-a-review-runs)
carries a direction (`params.direction`, added to every request) and the references it replaces (`params.replaces`):
they stay as its anchor until the new views are drawn, then are dismissed. `element.refs` takes the same parameters. `character_from_image` (vision) fills the identity fields
from an uploaded photo.

## What the user sees

- Consistency badges on every take: passed (score), failed (issues), unverified, stale, overridden.
- The evidence frames next to the references, with the judge's issues listed.
- "Regenerate" (new attempt with a new seed), "Pick take", "Override…" (requires a reason).
- Workflow gates list every blocking take (`timeline.consistencyVerified` unmet: "shot c3-s2 take 1 is stale").

## From the library

A season's episodes are projects of their own; the [studio library](library.md) lets them share a cast without
weakening the invariant:

- **Save to library** on a character's card (`library_save`) keeps the character as a new library version: identity,
  wardrobe (with its ids), approved references with their consent records, voice, seed, whether it was locked, and
  its 3D figure pin. A real person needs the person saving to confirm that the consent covers the studio's other
  projects (`consent_required` until then; [consent records](provenance.md#consent-records)).
- **Use from library** in the Cast view (`library_apply`) copies the character into a project with the item's `chr_`
  id when no character there has it, the same seed and the same wardrobe and reference ids, so the identity fragment,
  the references chosen and the judge are the same in every episode (R3). The copy is locked only if the version was;
  locked or not, it gets a lock version this project never recorded for that id (1 + the highest of its takes and
  boards; the voice lock likewise from take audio and dubs), so a take made from an earlier character of the same id
  is never current by accident (R6, R9), and an approved clip holding one makes the Use need a director
  (`project.approve`). A taken id or name answers `409` `conflict`, and the picker offers to link the existing
  character instead.
- **Update** to another version relocks as R2 does: the lock version goes up only when `identityHash` changes, so R6
  (and V6 for the voice) marks exactly the takes made from the old identity stale. When an approved clip uses them,
  the update needs a director (`project.approve`); the approval stays, and export waits until those takes are
  generated again (R7).
- **The 3D figure** a character pins (`character.deskUnit`) is shape, not identity: `identityHash` leaves it out, it
  can move while the character is locked, and it never makes a take stale ([pins](library.md#pins-on-entities)).
