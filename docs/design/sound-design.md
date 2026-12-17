# Sound design: synthesis, procedural models, performance and layering

[Audio editing](audio-editing.md) shapes sounds that exist. Sound design makes new ones, in the browser: traditional
synthesis (oscillators, FM, additive, noise, plucked strings), procedural models of real sounds (wind, rain, fire,
footsteps, impacts, whooshes, engines, water, thunder, creaks), performed to picture with a pad, and layered in a small
DAW. A sound is a document of the project (`sounds/<id>.json`). One deterministic engine in `packages/shared` plays it
live, renders it offline in the tab, and renders the same samples on the server, so a sound needs no model, no
gateway and no network to be designed, played and rendered. The audio-visual model watches it in its shot and
proposes edits to its parameters, which can be applied by hand or in a loop.

## What sound designers use (December 2026)

| Approach | What it is | Tools | In Rideo |
|---|---|---|---|
| Traditional synthesis | sound from oscillators and noise shaped by filters and envelopes: subtractive, FM, additive, wavetable, granular, physical modelling | synths in every DAW | layer sources `oscillator` (with unison), `fm`, `additive`, `noise`, `pluck` (Karplus–Strong); a filter, an amplitude envelope, a pitch glide and drive on every layer |
| Procedural synthesis | rule-based synthesis of real sounds ("digital Foley"): physically informed models with controls that mean something (fire: lapping, hissing, crackling, intensity) | Nemisindo (web, the models of Garcia and Reiss's studies), GameSynth's impact, whoosh, footstep and engine synths, Wwise SoundSeed | ten models: `wind`, `rain`, `fire`, `footsteps`, `impact`, `whoosh`, `engine`, `water`, `thunder`, `creak` |
| Procedural and performative tools | a model's controls played in real time against the picture | Krotos Igniter (24 performable vehicle effects, automation of 600+ parameters, a Doppler control), GameSynth's Sketch Pad (a drawn gesture steers the sound, with the video in sync), DSP Action (mouse or pen) | **Perform**: a pad (pointer, touch) and keys drive two parameters and the triggers live while the shot plays; the gesture becomes automation and triggers, so the offline render plays it back |
| DAW synthesis and layering | stacking layers (transient, body, tail) on their own channels, checking phase in mono, resampling a patch back to audio | every DAW; QuAP's "hybrid layering stage" combining library samples with procedural audio | up to 8 layers with start, length, gain, pan, mute and solo, notes for tonal layers, `sample` layers from the project's audio, a master with EQ, reverb and a limiter, a mono check, and the bounce |

Findings that shape the design:

- **Procedural sounds are believable for some things, not all.** In Garcia and Reiss's listening test of 8 scenes (20
  listeners, 18 kept), library designs were judged more believable everywhere, by 13.8 to 34.8 %, but synthetic lasers,
  hits, air and rockets held up in drama and sci-fi. Their QuAP prototype rated its procedural fire 28.85 of 100 against
  recordings and 40.45 after post-processing (reverb, compression, EQ): the polish around a model matters as much as
  the model. So every sound has a master with EQ and reverb, layers can mix in recorded audio, and a reviewer checks
  the result in its shot.
- **Layering is where the realism is.** Listeners asked for "more layering" on hits, waves and a spaceship; QuAP's users
  named its layering stage a strength.
- **Performance is control over time.** Igniter's and GameSynth's value is in playing a sound against the picture,
  then keeping the automation.
- **Real-time and offline must agree.** An offline Web Audio render of an AudioWorklet can miss messages posted
  before `startRendering()` (Schaedler's repro). Rideo does not render through Web Audio at all: the engine is plain
  TypeScript that runs in an AudioWorklet for live play and as a loop in a worker or on the server for offline
  renders, with the same automation.

Sources: [Garcia and Reiss 2026, recorded and synthetic samples](https://arxiv.org/abs/2605.31082),
[Garcia et al. 2026, QuAP](https://arxiv.org/abs/2606.00629),
[Nemisindo launch (Queen Mary)](https://www.qmul.ac.uk/news/latest-news/2021/se/queen-mary-spinout-nemisindo-launches-online-sound-design-service-based-on-procedural-audio-technology-.html),
[Krotos Igniter (MusicRadar review)](https://musicradar.com/reviews/krotos-audio-igniter),
[Igniter Live (Audiokinetic)](https://www.audiokinetic.com/en/blog/igniter-live),
[GameSynth 2023 (Synthtopia)](https://www.synthtopia.com/content/2023/06/09/tsugi-releases-gamesynth-2023-a-major-update-to-the-procedural-sound-design-tool/),
[SoundBridge on synthesis](https://soundbridge.io/en/sound-design-fundamentals-tools-and-creative-applications),
[MusicRadar on layering](https://www.musicradar.com/how-to/12-tips-and-tricks-for-layering-sounds),
[Offline AudioWorklet repro](https://jackschaedler.github.io/offline-audio-worklet-repro),
[MDN OfflineAudioContext](https://developer.mozilla.org/docs/Web/API/OfflineAudioContext). Notes:
[research_notes/Sound design](../../research_notes/Sound%20design/sources.md).

## The sound document

```ts
type SoundDesign = {
  id: string;                    // snd_…
  name: string;
  intent?: string;               // what it should be ("a heavy oak door slams in a stone hall"): the reviewer's brief
  durationSec: number;           // 0.1–60
  seed: number;                  // every random draw of the engine follows it
  layers: SoundLayer[];          // 1–8, mixed
  master: { gainDb: number; eq?: EqBand[]; reverb?: { mix: number; size: number; damping: number }; limit: boolean };
  bounce: { resourceId: string; media: MediaRef; designHash: string } | null;   // the render the cut plays
  reviews: SoundReview[];        // the last 5, newest first
  createdAt: string; updatedAt: string;
};
type SoundLayer = {
  id: string; name: string; mute?: boolean; solo?: boolean;
  start: number; duration: number;           // seconds within the sound
  gainDb: number; pan: number;               // pan −1…1, the equal-power balance of audio editing
  source: LayerSource;                       // what makes the sound (below)
  amp: { attack: number; decay: number; sustain: number; release: number };
  pitch?: { from: number; to: number };      // semitones, glided over the layer
  filter?: { type: 'lowpass' | 'highpass' | 'bandpass'; cutoff: Param; resonance: number; envAmount: number; envDecay: number };
  drive?: number;                            // 0–1, tanh saturation
  notes?: { at: number; dur: number; pitch: number; velocity: number }[];   // tonal sources: a sequence (MIDI pitches)
  triggers?: { at: number; velocity: number }[];                           // event models: footsteps, impacts
};
type Param = number | { points: { t: number; v: number }[] };              // a value, or automation (seconds)
```

`LayerSource` is a discriminated union on `kind` (`oscillator`, `fm`, `additive`, `noise`, `pluck`, `sample`, and the
ten models), each with its own parameters. **One table declares every parameter** (`SYNTH_PARAMS` in
`shared/src/synth/params.ts`): key, label, range, unit, scale (linear or logarithmic), default, and whether it can be
automated and performed. The zod schemas, the inspector's controls, the Perform pad's choices and the validation of the
reviewer's edits are all made from it.

| Source | Parameters (automatable in bold) |
|---|---|
| `oscillator` | waveform (sine, square, saw, triangle), **frequency** (20–8,000 Hz), detune (cents), unison (1–7 voices), spread (cents) |
| `fm` | **frequency**, ratio (modulator / carrier, 0.25–16), **index** (0–20), index decay (s) |
| `additive` | **frequency**, partials (2–32), tilt (dB/octave), odd (0–1: odd harmonics only at 1), inharmonicity |
| `noise` | colour (white, pink, brown) |
| `pluck` | **frequency**, damping (0–1), brightness (0–1) |
| `sample` | a project audio resource, its in and out (s), **rate** (0.25–4) |
| `wind` | **speed**, gustiness, **whistle** |
| `rain` | **intensity** (drops a second), drop size, surface (hard, soft, leaves) |
| `fire` | **intensity**, crackling, hissing, lapping |
| `footsteps` | surface (wood, concrete, gravel, grass, snow, metal), **pace** (steps a second), weight, shoe (hard, soft); triggers instead of the pace when performed |
| `impact` | material (wood, metal, glass, stone, plastic), size, hardness, decay; at the layer's start, or at each trigger |
| `whoosh` | size, **speed** (the moment of passing), brightness |
| `engine` | **rpm** (500–9,000), cylinders (2–12), **load**, exhaust, **distance** |
| `water` | **flow** (bubbles a second), bubble size, **stream** (0–1 of running water) |
| `thunder` | distance, size, rumble |
| `creak` | **pressure**, **speed**, pitch |

Every layer also automates and performs its gain, its pan and, with a filter, its cutoff. `POST …/sounds` starts from a **preset**
(`SOUND_PRESETS`): one per model (a breeze, rain on a roof, a campfire, footsteps on gravel, a wooden hit, a sword
whoosh, a car idling, a stream, distant thunder, a door creak) and traditional and layered ones (an interface beep, a
sci-fi zap in FM, a plucked melody, a drone of partials, a punch layered from a sub, a click and a noise tail).

## The engine

`shared/src/synth/` is plain TypeScript with no Web Audio: generators keep their state and write samples, and
parameters are read per sample from their automation, or from a live value while performing.

| Part | How |
|---|---|
| oscillators | phase accumulators; square and saw with PolyBLEP (no aliasing at the edges); unison voices detuned by `spread` |
| FM | a sine modulator on the carrier's phase, the index decaying from its value over `index decay` |
| additive | sums of partials `k·(1 + inharmonicity·k²)·f` with the tilt's gain |
| noise | white from a seeded PRNG (mulberry32); pink by Paul Kellet's filter; brown by a leaky integrator |
| pluck | Karplus–Strong: a noise burst through a delay line of the period, averaged and damped |
| filter | a state-variable filter (lowpass, highpass, bandpass) with the cutoff moved by its envelope (`envAmount` octaves, decaying over `envDecay`) |
| envelopes | ADSR on every layer; each note restarts it; the release ends at the layer's (or the note's) end |
| models | the procedural models below, from noise, impulses, resonators and modal sums |
| master | biquad EQ (the audio-editing coefficients), a Freeverb-style reverb (8 combs, 4 all-passes a side), a peak limiter at −1 dBFS |

The models follow Farnell's *Designing Sound* and the classes of the procedural-audio survey (additive, subtractive,
modal, physically informed):

| Model | Synthesis |
|---|---|
| wind | noise through a resonant band-pass whose centre and level follow `speed` and a seeded gust curve; a narrow whistle band |
| rain | a hiss of filtered noise, and drops at random times (a Poisson process at `intensity`): short chirps for hard surfaces, noise ticks for leaves and soft ones |
| fire | low-passed rumble for lapping, high-passed noise for hissing, and crackles: noise bursts at random, sharp attacks and fast decays |
| footsteps | each step a heel and a toe: a surface's resonances (wood's modes, metal's ringing), grains (gravel, snow) or a soft rustle (grass), at `pace` or at the triggers |
| impact | modal synthesis: a material's modes (frequency ratios, decays, gains) scaled by size, excited by a noise burst as short as the hardness |
| whoosh | band-passed noise whose centre and level swell and fall around the moment of passing, panned across |
| engine | a pulse train at the firing rate (`rpm / 60 · cylinders / 2`) with its harmonics, combustion noise at that rate, a whine; low-passed by distance |
| water | bubbles: sine chirps rising in pitch (the Minnaert resonance of their size) at random, over a running stream of noise |
| thunder | a crack of high-passed noise and a rumble of low-passed noise with slow random swells, later and darker with distance |
| creak | stick–slip: a pulse train at a wandering rate driven by pressure and speed, through a wooden body's resonances |

**One engine, three places.** `renderSound(design, {sampleRate, samples})` runs the generators over the whole sound in
blocks of 128 frames; the output does not depend on the block size, so a live voice and an offline render agree.

| Where | What |
|---|---|
| a worker in the tab | *Play* and *Bounce*: the whole sound rendered faster than real time, then played or encoded (WAV, 48 kHz, 16-bit) |
| an AudioWorklet in the tab | *Perform*: the same generators live, with the pad's values and triggers applied at the next block |
| the server | the reviewer's renders, *Bounce* for agents, and the refine loop: the same code, so the same samples |

Every random draw comes from the design's `seed` and the layer's id, so a design renders the same samples in the
browser and on the server. A bounce is named by its content, so the tab's bounce and the server's land on one file.

## Perform

The Perform panel has a pad and a trigger button. The pad's X and Y each drive one performable parameter, chosen from
the table (the engine's rpm and load, the wind's speed and whistle, a layer's cutoff and gain); the trigger, or the
space bar, fires the selected layer's event (a footstep, a hit). *Record* plays the sound live in the AudioWorklet while
the shot under its first placement plays beside the pad (its picture, muted), so the gesture is made against the
picture; a sound not yet in the cut is performed alone. The performed layer's events come only from its triggers while
it is performed, as they will once the performance is kept (an impact's own hit and the footsteps' pace pause). The worklet records what it applied: each change ramps linearly over one block and is kept as two points
(the block's start at the old value, its end at the new one), each trigger at its frame. On stop the points, thinned
to within 0.5 % of the parameter's range, become the parameters' automation and the layer's triggers, and the offline
render plays the performance back as it was heard.

## Layering and the mix

The designer shows the layers as lanes across the sound's length (their start and length), each with mute and solo,
over the waveform of the whole render. A tonal layer has a note list (a small piano roll: start, length, pitch, velocity). A `sample`
layer plays any audio resource of the project, so recorded Foley and procedural layers mix. The mono check
measures how the render's two sides correlate and warns when the layers cancel in mono (under −0.3).

## In the cut

*Bounce and place* renders the sound (in the tab, or on the server for agents), stores it as
`media/sounds/<name>-<hash12>.wav`, keeps one audio resource per sound (`role: sfx`, `synthesis: {soundId,
designHash}`), and inserts an audio item on the Effects track at the chosen time. After an edit, *Update in cut*
bounces again and points every item of that resource at the new file (`replace_source`), so the placements stay. A
sound whose bounce is older than its design is marked *changed since its bounce*.

## Offline

The designer works without the studio. Every change goes into the browser first (IndexedDB, `rideo-sounds`), is
rendered and played there, and is saved to the project a second after the last change. When the save cannot reach the
server, the draft stays in the browser marked unsaved ("Saved in this browser; saved to the project when the studio is
back") and is sent again on the next `online` event or reconnect; new sounds keep the id the tab gave them. The last
save wins.

The **Sound lab** (`/lab`) is the designer with the browser's store only: no project, no server, no account. The app
shell starts offline ([installable app](pwa.md#the-app-shell)), and once the studio has been opened online it fetches
the lab's code, worker and worklet while idle, which the service worker keeps: the lab then opens with no connection
at all. A lab
sound downloads as WAV or JSON, and *Copy to project* sends it to a project once the studio is reachable.

## Review by the audio-visual model, and re-edit

`sound.review` (lane `llm`) has the audio-visual model ([continuity](continuity.md#quality-checks-in-the-gate)) watch
the sound where it plays:

1. **The clip.** Around the first item that plays the sound (or the one named), one second either side: the primary
   items' pictures under the window joined at 480p, with the cut's soundtrack over the window from the shared graph
   (so the sound is heard in its mix). A sound not in the cut is heard alone over black.
2. **The brief.** The sound's intent, its layers with their sources and values, the shot under it (its description
   and action when it is a take), and the parameters the reviewer may change with their ranges (from `SYNTH_PARAMS`).
3. **The answer** (`sound.review`, validated with zod): scores 0–10 for `fit` (does it sound like what is shown and
   intended), `sync` (does it land with the action), `realism` and `mix` (level and clarity in the scene), a summary,
   issues at times, and **edits**: `{layer, param, value, reason}`. Edits naming a layer or a parameter that does not
   exist are dropped; values are clamped to the parameter's range.

A placed sound whose bounce is older than its design is bounced first, so the model hears the design. The review is
kept in the sound (`reviews`, newest first) with the design's hash, so the designer shows it, and marks it as of an
earlier version once the sound changes. *Apply* takes one edit, *Apply all* every edit, as one new version of the design; an
edit to an automated parameter moves its curve by the difference from the curve's mean, so a performance keeps its
shape. **Refine** (`sound.refine`) loops: review, apply every edit, bounce on the server and update the cut, until the
mean score reaches the target (8 by default) or after its rounds (2, at most 3). Each round is a commit, so History
undoes any of them.

## Surfaces

| Surface | REST | MCP |
|---|---|---|
| sounds | `GET/POST /api/projects/:id/sounds`, `GET/PUT/DELETE …/sounds/:soundId` | `sound_list`, `sound_get`, `sound_create`, `sound_update`, `sound_delete` |
| presets and parameters | `GET /api/sounds/catalog` | `sound_catalog` |
| bounce | `POST …/sounds/:soundId/bounce` (multipart `file` + `designHash` from the tab, or no body: rendered on the server) | `sound_bounce` |
| place, update | `POST …/sounds/:soundId/place` `{at, trackId?}`; bouncing again updates every placement | `sound_place` |
| review, refine | `POST …/sounds/:soundId/review` `{itemId?}`, `…/refine` `{itemId?, rounds?, target?}` → `Job` | `sound_review`, `sound_refine` |
| apply edits | `POST …/sounds/:soundId/edits` `{reviewId, editIds?}` | `sound_apply_edits` |

The project's **Sounds** view (both kinds of project, desktop and phones) lists the sounds and opens the designer:
the layers' lanes, the selected layer's source and shaping, the master, Play and Loop, Perform, Bounce and place, and
the review with its edits. The Sound lab is linked from the header (the More menu on phones) and the Sounds view.

Errors: `validation_error` for a design outside the schema or a bounce whose hash is not the design's; `not_found`;
`omni_unavailable` (422) for a review or a refine when no audio-visual model is configured (designing, bouncing and
placing need none).
Logs carry `projectId`, `jobId` and `soundId`; `rideo_sound_total{op, outcome}` counts `render`, `bounce`, `review`,
`refine` and `edit`.

## Mock gateway

`sound.review` answers from the brief: a sound whose master is at −9 dB or lower, or whose brightest filter is open
above 12 kHz against an intent that is muffled, distant or behind something, gets a mean score of 6 with an edit that
raises the master to −3 dB (and closes that filter to 2 kHz); any other gets 8.5 and no edits. So a refine loop takes
two rounds.

## Tests

| Level | What |
|---|---|
| unit (`shared/test/synth.test.ts`) | every parameter in the table is in its source's schema and the reverse; oscillators at their frequency (zero crossings), PolyBLEP's spectrum, noise colours' slopes, ADSR's shape, the filter's corner, FM's sidebands, Karplus–Strong's pitch; every model renders sound with its controls doing what they say (rain's drops counted, footsteps at their pace and at triggers, an engine's firing frequency, an impact's modes); automation and notes; renders identical across block sizes and runs (the seed); a recorded performance played back; edits sanitized and applied; presets valid |
| unit (`web/test/sound-design.test.ts`) | the draft store: a change saved (a new sound created with its id), kept offline through a reload and saved on `online`, refused with the studio's reason, the lab never sent; a draft shown over the server's reviews; the controls' logarithmic scales |
| integration (`server/test/integration/sound-design.test.ts`) | CRUD and catalog; a tab bounce and a server bounce of one design land on one file; place and update in cut; review through the mock's audio-visual model and its edits applied; refine reaching the target in two rounds; `omni_unavailable` without the model, while designing, bouncing and placing still work; the same over MCP |
| e2e (`sound-design.spec.ts`, desktop and mobile) | a sound from a preset, a parameter changed, Play, Perform with the pad, Bounce and place, review and Apply all, Update in cut; offline: an edit kept in the browser and saved when the connection returns; the Sound lab opened with no connection |

## Not planned yet

- Granular and wavetable sources, and MIDI controllers (Web MIDI) on the pad.
- Text to sound design: a model writing a design from a description, then the reviewer refining it.
- Sounds shared across projects through the library ([library](library.md)).
- A renderer for real-time parameter changes while a whole cut plays (the cut plays bounces).
