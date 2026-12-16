# Audio editing: sources (read December 16, 2026)

Notes behind [docs/design/audio-editing.md](../../docs/design/audio-editing.md#what-editors-offer-december-2026). Each
entry says what the source said when read and how far it can be trusted.

## Editors

**Adobe Premiere Pro.** helpx.adobe.com answered 403 to automated reading (the Essential Sound, Enhance Speech and
volume pages), so nothing here quotes Adobe's help.

- [Premiere: edit audio](https://www.adobe.com/products/premiere/edit-audio.html) (product page, undated): Enhance
  Speech cleans up dialogue with AI; the Essential Sound panel is where dialogue is restored; Auto Ducking lowers music
  where voices are detected.
- [What's new in Premiere](https://helpx.adobe.com/premiere-pro/using/whats-new.html) (search result excerpts): 26.2
  (April 2026) shows waveforms in the Source Monitor; 26.3 (June 2026) adds Multi Transitions, setting transitions on
  batches of audio and video clips; 27.0 (November 2026) lists an AI assistant panel and a generative image tool, no
  audio items. A release note says Enhance Audio and Enhance Speech run faster on Windows with NVIDIA RTX GPUs.
- Clip gain and volume, clip keyframes, the panner and the constant-power default crossfade are long-standing Premiere
  behaviour as editors commonly describe it; not re-read from Adobe's pages here.

**DaVinci Resolve 20.**

- [New Features Guide](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_20_New_Features_Guide.pdf):
  AI Voice Convert (Studio) among the general improvements.
- [PetaPixel](https://petapixel.com/2025/04/04/davinci-resolve-20-delivers-more-than-100-new-features/): the AI Audio
  Assistant (a one-click mix) among the AI tools; Fairlight can match a clip's sound to another clip or to a spectral
  profile.
- [Mix](https://www.mixonline.com/technology/news-products/blackmagic-davinci-resolve-20-adds-ai-audio-features) (April
  2025): Fairlight among the areas of the 100+ additions, many AI-driven; a Level Matcher evens out clip volume and tone.
- No source read here confirms a Dialogue Separator or Voice Isolation feature in Resolve 20.

**CapCut** (capcut.com tutorials and listicles, vendor-written, newest April 2026):
[remove background noise](https://www.capcut.com/resource/how-to-remove-background-noise-from-a-video-in-capcut).
Enhance voice under Audio → Basic with a 0–100 % level (noise and echo); Noise reduction a separate control with an
intensity; one page names loudness normalization. Nothing read covers beat detection.

**Descript.** [Studio Sound](https://www.descript.com/studio-sound): regenerative, not subtractive; intensity 100 by
default, turned down when the voice sounds artificial. [Regenerate](https://help.descript.com/hc/en-us/articles/17676714027533):
smooths edits and noise from the audio around them; a regenerated clip is auditioned, run again, kept or reverted. The
[August 5, 2026 changelog](https://feedback.descript.com/changelog/release-round-upaugust-5th-2026) fixes Studio Sound
failures and freezes while adjusting intensity.

## AI audio APIs

**ElevenLabs Voice Isolator** ([API reference](https://elevenlabs.io/docs/api-reference/audio-isolation),
[capability page](https://elevenlabs.io/docs/overview/capabilities/voice-isolator), read in full):

- `POST https://api.elevenlabs.io/v1/audio-isolation` (also `api.us…`, and EU, India and Singapore residency hosts);
  the SDKs call it `audio_isolation.convert`.
- `multipart/form-data`: `audio` (file, required); `file_format` (optional): `pcm_s16le_16` (raw 16-bit PCM, 16 kHz,
  mono, little-endian, lower latency) or `other`; `preview_b64` (optional, a preview image for tracking).
- Response: documented only as `200 Successful Response`; the SDK examples save it as `output.mp3`, so MP3 is
  likely but not stated. `422` is the only documented error.
- Limits (capability page): files up to 500 MB and one hour; audio AAC, AIFF, OGG, MP3, OPUS, WAV, FLAC, M4A; video
  MP4, AVI, MKV, MOV, WMV, FLV, WEBM, MPEG, 3GPP. "Not specifically optimized for isolating vocals from music, but may
  work depending on the content."
- Price: 1,000 characters for every minute of audio.

**AudioShake** ([DME separation](https://www.audioshake.ai/products/dialogue-music-effects-separation),
[developer docs](https://developer.audioshake.ai/)): separates mixed film sound into dialogue and music-and-effects
(and an effects model) for dubbing and re-versioning; the API's sample asks a tasks endpoint for `dialogue` and
`music_fx` stems as WAV with an `x-api-key` header; callbacks when a job completes.

## Web Audio

[W3C Web Audio API](https://webaudio.github.io/web-audio-api/) (Editor's Draft of November 17, 2026; read verbatim
up to §1.20 and, for the IIR filter, the [2024 Working Draft](https://www.w3.org/TR/2024/WD-webaudio-1.1-20241105/)):

- `BiquadFilterNode` uses the Audio EQ Cookbook: `A = 10^(G/40)`, `w0 = 2π f0/Fs`, `α_Q = sin(w0)/(2Q)`,
  `α_QdB = sin(w0)/(2·10^(Q/20))`, shelves with `S = 1`. Q is in dB for lowpass and highpass (`α_QdB`), linear for
  peaking, unused by the shelves. Initial state 0.
- `IIRFilterNode(context, {feedforward, feedback})`: at most 20 coefficients each, `feedback[0]` must not be 0
  (`InvalidStateError`), an all-zero feedforward is refused; the transfer function is the ratio of the two sums;
  initial state zero; "odd-ordered filters cannot be created".
- `setValueCurveAtTime`: linear interpolation between curve points; no other event may fall inside the curve.
- The `StereoPannerNode` section lies beyond what the reading tool returned; Rideo implements its pan as its own
  matrix in both engines, so the law it documents is Rideo's.

## Measured on the dev box (ffmpeg 4.4)

- `aformat=channel_layouts=stereo` spreads a mono sine at −24.08 dBFS peak to −27.09 dBFS on each side: ffmpeg's
  resampler up-mixes mono at −3 dB a side, where Web Audio's `speakers` up-mix copies it at 0 dB.
