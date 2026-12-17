# Sound design: sources (read December 17, 2026)

Notes behind [docs/design/sound-design.md](../../docs/design/sound-design.md#what-sound-designers-use-december-2026).

## The four approaches

No source read uses "procedural synthesis", "traditional synthesis", "procedural & performative tools" and "DAW
synthesis & layering" together; the design takes them as the user's four approaches and maps each to what the
sources describe.

- [SoundBridge, sound design fundamentals](https://soundbridge.io/en/sound-design-fundamentals-tools-and-creative-applications):
  subtractive, FM, wavetable, additive, granular and physical modelling as the building blocks of synthesis; a mono
  check and phase alignment for stacked layers; resampling (bouncing a processed patch back to audio) as a technique.
  Vendor-written (recommends SoundBridge).
- [MusicRadar, 12 layering tips](https://www.musicradar.com/how-to/12-tips-and-tricks-for-layering-sounds): multi-output
  samplers so each layer gets its own channel; phase cancellation thins stacked layers.

## Procedural audio research

- [Garcia and Reiss, "Sound effects in media: recorded and synthetic samples"](https://arxiv.org/abs/2605.31082)
  (arXiv 2605.31082, May 2026; listed as ArtsIT 2024): procedural audio "also known as digital foley" that "uses
  algorithms to generate audio in real time"; synthetic sounds from Nemisindo ("approximately 16 synthetic sound
  models"); a MUSHRA-style test, 20 participants (18 analysed), 8 scenes, real vs synthetic designs: real designs more
  believable everywhere, gaps from 13.8 % to 34.8 %; the abstract says procedural audio was believable in drama and
  sci-fi (lasers, hits, air, rockets). The paper's text and its table disagree on how many scenes differ
  significantly (5 of 8 vs 7 of 8); listeners asked for "more layering" on three sounds.
- [Garcia et al., "QuAP: unified sound retrieval and procedural generation"](https://arxiv.org/abs/2606.00629) (arXiv
  2606.00629, May 2026; listed as DAFx 2026): a JUCE plugin with six Nemisindo models (fire: lapping, hissing,
  crackling, intensity; explosion: rumble, air, dust; jet: turbine, burn, speed; rocket; helicopter; gun), each
  classed as additive, modal, subtractive or physically informed after Menexopoulos, Pestana and Reiss, "The state of
  the art in procedural audio" (JAES 2023); MUSHRA against recordings: fire 28.85 → 40.45 after post-processing
  (reverb, compression, EQ), helicopter 41.10 → 51.20, gun 35.95 → 45.60, rocket 37.85 → 49.20 (not significant),
  explosion 56.40 → 52.55 (worse); jet excluded as "perceptually too synthetic". A "hybrid layering stage" combines
  retrieved samples with procedural audio; 16 practitioners, 75 % found it useful (the conclusion says 10 of 16).
- [Queen Mary on Nemisindo](https://www.qmul.ac.uk/news/latest-news/2021/se/queen-mary-spinout-nemisindo-launches-online-sound-design-service-based-on-procedural-audio-technology-.html)
  (2021): a web service generating effects with no stored samples, steered by controls, in Chrome.

## Performative tools

- [Krotos Igniter review (MusicRadar)](https://musicradar.com/reviews/krotos-audio-igniter) and the product pages in
  the search results: a vehicle and engine plugin (2019); 24 performable vehicle and engine effects in the base
  version; envelopes and a modulator drive 600+ parameters in real time; a Doppler control for pass-bys; designing
  while the footage plays is suggested; nothing read confirms recording automation to picture inside the plugin.
- [Igniter Live (Audiokinetic)](https://www.audiokinetic.com/en/blog/igniter-live): Igniter's engine in Wwise for
  games.
- [GameSynth 2023 (Synthtopia)](https://www.synthtopia.com/content/2023/06/09/tsugi-releases-gamesynth-2023-a-major-update-to-the-procedural-sound-design-tool/):
  procedural impact, whoosh, footstep and engine synths; the Sketch Pad steers sound by drawing, with video kept in
  step with sounds drawn by mouse (2023); 130+ modules; Windows only.

## Web Audio and offline rendering

- [MDN OfflineAudioContext](https://developer.mozilla.org/docs/Web/API/OfflineAudioContext): renders as fast as it can
  into an AudioBuffer, without the audio hardware.
- [Offline rendering of an AudioWorklet node](https://jackschaedler.github.io/offline-audio-worklet-repro): a worklet
  that waits for a message renders silence when `startRendering()` follows `postMessage()` at once; Rideo renders
  offline without Web Audio.
- [W3C Web Audio API](https://www.w3.org/TR/webaudio/): AudioContext and OfflineAudioContext share a base;
  `IIRFilterNode` and the biquad formulas (see [Audio editing](../Audio%20editing/sources.md)).
