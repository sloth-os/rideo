# Dialogue and character voices

Every leading video model now renders sound, and a feature film without dialogue audio is not deliverable.
Rideo treats a character's **voice** like its face: designed or cloned once, approved, **locked**, and then
used for every line the character speaks. This document covers voices, how screenplay lines become audio,
lip sync, the speaker check, and how dialogue reaches the timeline.

## Voice of a character

`Character.voice` (characters saved before voices existed have none; `voiceOf(c)` reads it as an empty voice):

```ts
type Voice = {
  description: string;                  // "gravelly, gentle, Scottish lilt" — written by the screenwriter
  provider: string | null;              // who owns voiceId: 'mm-gateway' (elevenlabs, openai: before December 2026)
  voiceId: string | null;               // the gateway's voice id (voice_… designed or cloned, else a preset's name)
  model: string | null;                 // the gateway speech model that made it
  source: 'designed' | 'cloned' | 'preset' | null;
  sample: MediaRef | null;              // a few seconds of this voice: reference audio and the speaker check's reference
  candidates: {                         // what the last design offered
    id: string; provider: string | null; voiceId: string; model: string | null;
    source: 'designed' | 'preset'; sample: MediaRef; createdAt: string;
  }[];
  consent?: Consent;                    // cloned voices (docs/design/provenance.md#consent-records)
  lock: { locked: boolean; version: number; lockedAt?: string; lockedBy?: Actor; identityHash?: string };
};
```

| Action | What happens |
|---|---|
| **Design** (`voice.design` job, lane `music`) | mm-gateway designs `RIDEO_TTS_PREVIEWS` voices (3) from the description (or, without one, from the identity's age and gender and the personality), each reading the character's own lines cut or padded to 100–150 characters. They replace `voice.candidates`. |
| **Pick** | The chosen preview becomes the voice: it is a finished voice already, so nothing is asked of the gateway. Its audio becomes `voice.sample`. The candidates stay, so the user can pick again until the voice is locked. |
| **Clone** | An uploaded recording, with a consent record (`consent_required` otherwise), becomes a voice clone. The recording goes to the gateway as mono MP3, its first 4 min 50 s; providers want at least 10 s. The sample is its first 20 s as mono WAV. A clone that `depictsRealPerson` turns on the export's [disclosure label](provenance.md#disclosure-label) like a real person's likeness. |
| **Lock** | Needs a sample, and a voice mm-gateway can speak when the project uses TTS. `identityHash` covers the provider, voice id, sample hash and description, so relocking an unchanged voice keeps its version. |

The voice lock is independent of the face lock: relocking the voice does not touch takes where the character is
silent, and the identity can be edited while the voice stays locked.

### The speech model

Voices and speech are mm-gateway's own API, through the `@sloth-os/mm-gateway-ts` SDK like images, video and music
([AI gateway](ai-gateway.md#speech-and-voices)): Rideo names a model and a voice, and the gateway's operator decides
which provider answers. One setting turns them on, *Settings → Voices and sound → Dialogue voices*
([gateway models](settings.md#gateway-models)):

| `RIDEO_TTS_MODEL` | |
|---|---|
| empty, `off` (default) | no dialogue voices: new projects have no dialogue audio |
| `auto` | the gateway chooses a speech model that can do what is asked |
| a model id (`minimax-speech-2.8-hd`, `eleven_multilingual_v2`) | that model |

| | Request | Used when the model's limits say |
|---|---|---|
| Design | `POST /v1/voices/designs`, once per preview: the description (20–500 characters), `name`, `preview_text` (100–150) | `supports_voice_design`; `preview_text` unless `supports_preview_text: false` (Gemini writes its own) |
| Design without a designing model | `POST /v1/audio` with the gateway's preset voices (`GET /v1/voices`), in an order the seed gives, up to the number of previews | no speech model that may be used designs voices (OpenAI, Azure) |
| Clone | `POST /v1/voices`: the recording, `name`, `consent.granted` | `supports_voice_cloning`, else `tts_unavailable` |
| Speech | `POST /v1/audio`: the line and `voice` | always |
| … a fixed seed (V3) | `seed`, 0–65535 | `supports_seed` |
| … the project's language | `language`, its ISO 639 code | `supports_language`, and `supported_languages` when listed has it |
| … the time of every word | `timestamps: "word"` | `supports_word_timestamps` |
| … the description, for a preset voice only | `instructions` | `supports_instructions`. A designed voice already is its description, and a clone is its recording |

A designed voice that comes back without a preview reads the text once through `/v1/audio`, so every candidate can be
heard. When some of the voices cannot be designed the others are offered, and the log says how many are missing.

The gateway refuses a control a model does not take instead of dropping it, so Rideo reads
`/v1/models/limits?modality=audio` and sends only what the model declares. A gateway older than December 22, 2026
declares neither `supports_seed`, `supports_language` nor `supports_word_timestamps` for speech: lines are then spoken
without a fixed seed, the provider detects the language, and captions time whole lines.

**Which model speaks.** The model set in Settings; with `auto`, the model that made the voice (`voice.model`), so a
character does not change sound from line to line as the gateway's routing changes its mind. A voice belongs to the
provider that made it: when the model in Settings cannot speak one (another provider's, or a DashScope voice, which is
bound to its model), the line is spoken by the model that made the voice, and the log says so (`the voice is spoken by
the model that made it`). With `auto`, a voice whose model is gone from the gateway is spoken by the one the gateway
chooses.

**A voice lives in the gateway**, under the API key that made it, and the provider's own id never leaves it. Rideo
keeps the gateway's id and the sample. mm-gateway keeps its voices across restarts from December 22, 2026 on
(`voices.json` beside its management configuration); an older one forgets them when it restarts. A voice the gateway
does not have, or that belongs to another key, fails with `voice_missing`, naming the character: design or clone it
again. MiniMax deletes a voice that was never used for speech within seven days, and charges for a designed or cloned
voice on its first use, not when it is made.

**Voices made before December 2026** carry an ElevenLabs or OpenAI id that Rideo used through the gateway's proxy. The
speech API does not know those ids, so such a voice counts as not ready for TTS dialogue (V1) and its panel asks for a
new one; a candidate of that time can be heard but not picked. Its sample stays, and native audio keeps using it.

**Failures.** A speech task that fails says only that it failed, whether the text was refused or the provider was at
its rate limit, and the gateway never makes failed speech again by itself. So a line, and a design, is asked for up to
three more times (after 2, 10 and 30 seconds) as a new task; then it fails as `gateway_error`. A clone is not repeated:
its usual cause is the recording.

## From lines to audio

`settings.dialogue = { mode: 'tts' | 'native' | 'off', lipSync: boolean }`. The schema default is `off` (so
projects created before voices behave as before); a server with a speech model creates new projects with
`tts`. A line is **voiced** when its `characterId` names a character; other lines stay captions.

| Mode | The video model gets | The film's dialogue is |
|---|---|---|
| `tts` | the lines in the prompt (so the speakers' lips move) and, when the model accepts reference audio (`supports_reference_audio: true`), **the shot's dialogue mix as `reference_audio`** with `include_audio: true`. Otherwise no sound is requested: the model's own voices would double the TTS. | the TTS mix: exactly the locked voices, on the timeline's *Dialogue* track |
| `native` | the lines in the prompt, `include_audio: true`, and **the speakers' voice samples as `reference_audio`** (in speaking order) when the model accepts reference audio | the take's own sound, checked against the voice locks (V4) |
| `off` | the lines only when `generation.includeAudio` is on | the take's own sound when `generation.includeAudio` is on: models that voice the lines themselves from the prompt (Wan 2.5 and later, Veo, Kling) speak them without voice locks; with an audio-visual model the [sound check](continuity.md#quality-checks-in-the-gate) makes sure each line is heard |

With prompt version 2 every line in a video prompt names its speaker's voice (`voice.description`, else the
identity's age and gender) in the same words each time, and a shot without lines says `No dialogue.`, so a model that
voices the lines itself keeps each character sounding alike and invents no speech ([continuity](continuity.md#prompts-version-2)).
`settings.dialogue.level` (a CEFR level) keeps every line at the words the audience knows
([dialogue level](continuity.md#storytelling)).

In auto mode mm-gateway routes requests with `reference_audio` only to models that accept it
([mm-gateway auto mode](https://github.com/sloth-os/mm-gateway/blob/main/docs/design/auto-mode.md)).

**Shot dialogue mix (`tts`).** In the shot pipeline, after the keyframe and before the video: every voiced line
is spoken with its speaker's locked voice and a fixed seed (V3); the lines are placed one after another from
0.4 s, 0.3 s apart, and the mix ends 0.5 s after the last line (`layoutDialogue`). The mix is a 48 kHz mono WAV
made with ffmpeg. The video is asked for `max(planned duration, mix length)`, within the model's limits. Line
audio and the mix are stored under `media/dialogue/`.

**Lip-sync pass.** In `tts` mode with `lipSync`, when the model could not take the mix and a speaker is on
screen, the passing (or unverified) take is re-rendered by a second video request: the instruction to move the
speakers' lips in sync, the take as `reference_video`, the mix as `reference_audio`, `include_audio: true`, and
the model `settings.models.lipSync` (`RIDEO_LIPSYNC_MODEL`, default `auto`). The result is judged again like any
take (R4) and replaces the first render only if it does not fail; when no model can do it, the take keeps its
first render. The take records `audio.lipSync: 'conditioned' | 'pass' | 'none'`.

## Rules

| # | Rule | Where |
|---|---|---|
| V1 | **Lock before use.** With dialogue on, generating a shot or clip fails with `voice_not_locked` if a speaker of the shot has no ready voice (locked with a sample; TTS also needs a voice of mm-gateway's). TTS on a server without a speech model fails with `tts_unavailable`. | `assertVoicesReady` in `clip.generate`, `shot.generate`, `batch.generate` and the REST/MCP services |
| V2 | **Locked is immutable.** Designing, picking, cloning or changing the description of a locked voice fails with `voice_locked`. Unlock → change → lock increments `voice.lock.version`. A screenplay written again keeps a locked voice as it is, even on a character the writer describes anew. | `VoiceService`, `StoryService.updateCharacter`, the writer's merge (`mergeCharacters`) |
| V3 | **Deterministic speech.** Lines are spoken with the locked voice id and, by models that take one, a fixed seed per line (`lineSeed(shot, line)`), so a regenerated shot speaks the same way. | `prepareDialogue` |
| V4 | **Speaker check (`native`).** With `settings.consistency.judgeVoices` (default on), the take's sound is compared with each speaker's sample by the `voice.judge` task, on the **audio-visual model** (`RIDEO_OMNI_*`, [settings](settings.md#endpoints)), the one that also checks that every line is heard. A speaker who is missing or sounds different (score below the threshold) fails the take, which is retried like an identity failure; a silent take fails. Without an audio-visual model the take stays `unverified` (R9). TTS takes are the locked voices by construction and are not checked. | `verifyVoices` in the shot pipeline |
| V6 | **Drift detection.** A take stores `audio.voiceLocks: {characterId: version}` for its speakers; relocking a voice with changes marks those takes stale. | shared `takeState()` / `staleVoices()` |

R7–R9 apply unchanged: stale or failed takes block clip approval and export. Speaker verdicts are part of the
take's consistency report (`consistency.voices`).

**What the speaker check catches.** Measured on `qwen3.8-omni-flash` on December 22, 2026, with synthetic voices of 3.5
to 8 seconds: the right voices scored 0.95 to 1.0, a speaker who never spoke came back `present: false`, and two
speakers whose references were swapped scored 0.2 and 0.3. A reference shifted in pitch (×0.78 and ×1.3) went
unnoticed. So it finds a missing speaker, swapped speakers and clearly different voices, not one similar voice in
place of another. Asked to describe the voices first, or left to reason, the same model was less steady and took up to
228 seconds, so the check asks for its verdict directly, without reasoning.

## Take audio

```ts
take.audio = {
  mode: 'tts' | 'native';
  dialogue: MediaRef | null;            // the TTS mix (tts mode)
  lines: { index: number; characterId: string | null; text: string; start: number; end: number; media: MediaRef | null }[];
  voiceLocks: Record<string, number>;
  lipSync: 'conditioned' | 'pass' | 'none';
} | null;                               // null when the shot has no voiced line or dialogue is off
```

Line times are on the take's clock: the line's offset in the mix plus the start of its first word and the end of its
last, when the speech model times words. Every line then also carries its **words** (`lines[].words`, runs of non-space
characters with their times), which time word-level captions ([localization](localization.md#captions-and-word-timing)).
Native takes have no `lines` (their timing is the model's). Dubbing speaks translated lines the same way, with the
same voices ([localization](localization.md#dubbing)).

## Timeline

`timeline.assemble` adds a **Dialogue** audio track (`trk_dialoguetrack01`, after the music bed) with one item
per take that has a TTS mix, starting with its video item. The take's own sound is muted (`volume: 0`) under its
mix so voices never double. Captions use the real line timings (`audio.lines`); shots without them keep evenly
spread captions. Both editing engines and the export mix every audio track, and the export's C2PA manifest lists
the mixes as AI-generated ingredients.

## Workflow

| Requirement (cast gate) | Satisfied when |
|---|---|
| `voices.speakingLocked` | dialogue is off, or every character with a line in a written scene or a planned shot has a ready voice |

The auto action `voices.design` (autopilot, on entering `cast`) designs voices for speaking characters that have no
voice, sample or candidates. If a screenplay extension brings in a new speaker, the batch designs their voice and
stops with `stopReason: "voices need approval: …"` instead of generating the clip; it continues after the voice is
locked.

## Surfaces

| REST | MCP |
|---|---|
| `POST /api/projects/:id/characters/:cid/voice/design` → job | `character_voice_design` |
| `POST /api/projects/:id/characters/:cid/voice/select` `{candidateId}` | `character_voice_select` |
| `POST /api/projects/:id/characters/:cid/voice/clone` (multipart `file` + `consent`, or `{uri, consent}`) | `character_voice_clone` |
| `POST /api/projects/:id/characters/:cid/voice/lock` / `unlock` | `character_voice_lock` / `character_voice_unlock` |
| `PATCH /api/projects/:id/characters/:cid` `{voice: {description}}` | `character_update` |

`GET /api/config` reports `features.tts` (`{model, design, clone}` or null: whether the gateway's speech models, or the
one set, can offer voices to choose from and clone a recording) and `features.voiceJudge` (an audio-visual model is
set). The MCP project snapshot shows each character's voice status, lock and candidates.

The Cast view has a **Voice** panel per character (description, design, listen to the previews, pick, clone with
consent, lock); clip review shows each take's dialogue badge, its mix, line timings, lip-sync state and speaker
verdicts; the editor shows the Dialogue track; project settings choose the mode, the lip-sync pass and the
speaker check.

## Observability

Metrics: `rideo_tts_requests_total{model,op,outcome}` (`op`: `design`, `preset`, `clone`, `speak`; `outcome`: `ok`,
`error`, `missing` for a voice the gateway does not have), `rideo_tts_characters_total{model}`,
`rideo_lipsync_passes_total{outcome}`, `rideo_voice_checks_total{result}`; speech and voices also count among the
gateway's tasks and usage (`modality="audio"` and `"voice"`; a failed task asked for once more is `status="again"`),
and what they cost is in the project's usage as `speech` ([observability](observability.md#usage-ledger)). Errors:
`voice_not_locked`, `voice_locked`, `voice_missing`, `tts_unavailable` (409, 409, 409, 422). Lip-sync failures, judge
outages, repeated speech tasks and voices spoken by another model than the one set are logged with the job and project
ids.

## Mock gateway

The mock implements the gateway's speech API: `/v1/audio`, `/v1/voices` and `/v1/voices/designs`, as strict as the
gateway (an unknown field, or a control the model does not declare, is a `422`). `mock-speech-v1` designs voices (from
20–500 characters, with previews of 100–150) and clones them (not a recording without sound), speaks its own voices and
the `default` preset, takes a seed and a language and times words; `mock-speech-lite-v1` has preset voices only, steered
by `instructions`. Every voice has a signature pitch (110–300 Hz), written into the id of a designed or cloned voice
(`voice_217x…`; a clone's pitch is measured from the recording) and fixed for a preset; speech is a syllable-modulated
tone at that pitch whose length follows the text, with evenly spread words. `forgetVoices()` drops the voices, as an
older gateway does when it restarts, and `failSpeech(n)` fails the next n tasks of speech, designs or clones.
`mock-video-v1` accepts reference audio and plays it as the video's sound; `mock-video-lite-v1` does not (its sound is a
330 Hz tone), so its TTS takes go through the lip-sync pass and its native takes fail the speaker check;
`mock-lipsync-v1` (chosen by auto routing for `reference_video`) keeps the reference video and plays the reference
audio. The mock `voice.judge` compares the reference pitch with the pitch of every 0.2 s window of the take.
