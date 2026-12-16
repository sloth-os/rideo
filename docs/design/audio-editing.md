# Audio editing: clip sound, loudness matching, voice isolation, monitoring

[Post audio](post-audio.md) mixes the cut: stems, ducking, loudness, a score and effects. Audio editing works on each
clip's own sound: clip gain, pan and channels, EQ, volume keyframes, fade curves, loudness matching across clips, an AI
voice isolation, and a solo and output meter while listening. The rules of the editor still hold. Every change is a
timeline operation (`set_audio`) applied by the shared reducer. The preview (WebAudio) and the render (the ffmpeg
soundtrack graph) follow one plan in `packages/shared`, so the preview sounds like the export.

## What editors offer (December 2026)

| Product | Clip sound | Across clips | AI repair |
|---|---|---|---|
| Adobe Premiere Pro | clip gain and volume, volume keyframes on the clip ("rubber band"), panner; the Essential Sound panel tags clips as dialogue, music, effects or ambience, with repair, clarity (EQ) and loudness controls; constant-power, constant-gain and exponential crossfades; waveforms in the Source Monitor since 26.2 (April 2026); Multi Transitions on audio clips since 26.3 (June 2026) | Auto-Match loudness; Auto Ducking lowers music where voices are | Enhance Speech, Enhance Audio |
| DaVinci Resolve 20 (Fairlight) | clip and track EQ, dynamics, pan, keyframes | Level Matcher, and matching a clip's sound to another clip or a spectrum; the AI Audio Assistant mixes in one click | Voice Convert (Studio) |
| CapCut | volume, fade in and out, voice effects | Normalize loudness | Enhance voice (0–100 %), Noise reduction |
| Descript | volume, fades, ducking | – | Studio Sound (regenerates the voice; intensity, 100 by default), Regenerate across edits |
| ElevenLabs Voice Isolator (API) | – | – | `POST /v1/audio-isolation`: the voice of a file without its background, up to 500 MB or one hour, 1,000 characters a minute |
| AudioShake | – | – | separates mixed sound into dialogue and music-and-effects stems (an API with `dialogue` and `music_fx` stems) |

Sources: [Premiere: edit audio](https://www.adobe.com/products/premiere/edit-audio.html),
[Premiere: what's new](https://helpx.adobe.com/premiere-pro/using/whats-new.html),
[Resolve 20 new features guide](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_20_New_Features_Guide.pdf),
[PetaPixel on Resolve 20](https://petapixel.com/2025/04/04/davinci-resolve-20-delivers-more-than-100-new-features/),
[Mix on Resolve 20](https://www.mixonline.com/technology/news-products/blackmagic-davinci-resolve-20-adds-ai-audio-features),
[CapCut: remove background noise](https://www.capcut.com/resource/how-to-remove-background-noise-from-a-video-in-capcut),
[Descript Studio Sound](https://www.descript.com/studio-sound),
[Descript Regenerate](https://help.descript.com/hc/en-us/articles/17676714027533),
[ElevenLabs audio isolation API](https://elevenlabs.io/docs/api-reference/audio-isolation),
[ElevenLabs Voice Isolator](https://elevenlabs.io/docs/overview/capabilities/voice-isolator),
[AudioShake DME separation](https://www.audioshake.ai/products/dialogue-music-effects-separation),
[AudioShake developer docs](https://developer.audioshake.ai/),
[W3C Web Audio API](https://webaudio.github.io/web-audio-api/). Adobe's help pages refuse automated reading, so the
Premiere details come from its product pages, its release notes and what the editors' documentation commonly
describes. The notes behind this table are in
[research_notes/Audio editing](../../research_notes/Audio%20editing/sources.md).

What this means for Rideo:

- **AI takes arrive at uneven levels.** A take's sound is whatever the video model rendered, so one scene's takes can
  be 10 LU apart. Matching their loudness is the first thing an editor of generated films needs (Auto-Match,
  Normalize loudness, the Level Matcher).
- **Generated takes carry sound nobody asked for.** Models add music or a room tone under the lines (the sound check
  reports it, [continuity](continuity.md#quality-checks-in-the-gate)). Isolating the voice lets the score and the
  effects tracks carry the rest.
- **The everyday tools are small and deterministic**: gain, pan, a few EQ bands, keyframed volume, crossfade curves.
  They need no model and must sound the same in the preview and the export.

## Clip sound

A video item's own sound and an audio item carry `audio`:

```ts
type ItemAudio = {
  gainDb?: number;                  // −30–30: clip gain, before the volume (the fader); loudness matching writes it
  pan?: number;                     // −1 (left) – 1 (right): the balance, at equal power
  channels?: 'stereo' | 'mono' | 'left' | 'right' | 'swap';   // which input channels feed each side
  eq?: EqBand[];                    // up to 4 bands, applied in order
  envelope?: { points: { at: number; gain: number }[] };      // volume keyframes: source seconds, gain 0–4
  fadeCurve?: 'linear' | 'equal_power';                       // the curve of the item's fades and transitions
  isolated?: { media: MediaRef; offset: number; model: string | null };   // the voice alone, played instead
  match?: { lufs: number; targetLufs: number };               // what loudness matching measured and aimed at
};
type EqBand = { type: 'highpass' | 'lowpass' | 'lowshelf' | 'highshelf' | 'peaking';
                freq: number;       // 20–20,000 Hz
                gainDb?: number;    // −24–24 (shelves and peaking)
                q?: number };       // 0.1–18 (0.707 by default; 1 for peaking)
```

An item's sound is heard at

```
gain(t) = 10^(gainDb/20) · volume · envelope(t) · fade(t) · track volume
```

Clip gain is separate from the volume so that matching can raise a quiet take by more than the fader's +6 dB, and so a
fader move after a match keeps the match.

| `op` | Fields | Effect |
|---|---|---|
| `set_audio` | `itemId`, `audio: {…} \| null` | merges the fields given; a field set to `null` is removed; `audio: null` removes them all. A patch that sets `gainDb` without `match` drops `match` (the gain is no longer the match's) |

`set_audio` applies to video items with sound and audio items; a freeze frame and a still have no sound, a text item
none at all. Envelope points are sorted by `at`, at most 100; EQ has at most 4 bands. Other operations keep the sound
with the item:

| Operation | The clip sound |
|---|---|
| `split`, `remove_ranges`, `duplicate` | both parts keep it; envelope points are in source seconds, so each part keeps its share of the curve |
| `trim` | kept; points outside the new range still shape the curve's ends |
| `detach_audio` | the audio item gets it; the muted video item keeps its own |
| `freeze_frame` | the hold has none (it is silent) |
| `replace_source` | keeps gain, pan, channels, EQ, envelope and curve; drops `isolated` and `match`, which belong to the old sound |

### Volume keyframes

`envelope.points` are `{at, gain}`: `at` in **source** seconds, as [speed ramp](editor.md#speed-ramps) points are, so a
split or a trim leaves the curve on the sound it shapes; `gain` multiplies the level (0 is silence, 4 is +12 dB). The
gain is linear between points and held before the first and after the last. On the timeline a point sits at
`start + (at − in) / speed`.

### Pan and channels

`channels` and `pan` make one 2×2 matrix on the stereo signal (`L' = a·L + b·R`, `R' = c·L + d·R`):

| `channels` | Matrix |
|---|---|
| `stereo` | as it is |
| `mono` | both sides `(L + R) / 2` |
| `left`, `right` | both sides the left (right) channel |
| `swap` | left and right exchanged |

The pan is an equal-power balance: with `θ = (p + 1)·π/4`,

```
L' = √2·cos θ · L,   R' = √2·sin θ · R
```

The centre leaves the sound as it is, and the power stays the same at every position, whether both sides carry the
same signal (a voice, a dual-mono take) or different ones (a stereo bed), so a pan never changes an item's loudness
(Web Audio's `StereoPannerNode` folds one side into the other, which makes a dual-mono take 3 dB louder at a hard pan).
A hard pan drops the other side's own content, as a balance control does.

The pan applies after the channels. A mono source is first spread over both sides at −3 dB each
(`L = R = M/√2`), as ffmpeg's resampler does; the preview did 0 dB until now and played mono files 3 dB louder than the
export.

### EQ

Each band is a biquad with the [Audio EQ Cookbook](https://webaudio.github.io/web-audio-api/#filters-characteristics)
coefficients (`audio/clip.ts`, `biquadCoefficients(band, sampleRate)`): `w0 = 2π·freq/Fs`, `α = sin(w0)/(2Q)`,
`A = 10^(gainDb/40)`. Q is linear for every type (Web Audio's own biquad takes it in dB for low- and high-pass; Rideo
computes the coefficients itself, so neither engine's reading of Q matters). The shelves with Q = 0.707 are the
cookbook's shelf slope S = 1. Presets in the inspector:

| Preset | Bands |
|---|---|
| Voice clarity | high-pass 80 Hz; −3 dB at 250 Hz; +3 dB at 3 kHz; high shelf +2 dB at 10 kHz |
| Reduce rumble | high-pass 100 Hz |
| Warm | low shelf +3 dB at 200 Hz; high shelf −2 dB at 8 kHz |
| Bright | −2 dB at 300 Hz; high shelf +4 dB at 6 kHz |
| Telephone | high-pass 300 Hz; low-pass 3.4 kHz; +4 dB at 1.5 kHz |
| Through a wall | low-pass 800 Hz; low shelf +2 dB at 150 Hz |

### Fade curves

`fadeCurve: equal_power` shapes the item's fades as `sin(x·π/2)` in and `cos(x·π/2)` out (ffmpeg `afade` `qsin`), so
two sounds crossfading at equal power keep their level through the overlap, where a linear crossfade dips by 3 dB.
Transitions on the primary track crossfade with the curves of the two items. `linear` (the default) is what Rideo did
before.

## One plan, two engines

`audioSegments` (`shared/src/timeline/query.ts`) gives each segment its clip sound: the clip gain folded into
`volume`, the EQ bands, the matrix, the envelope as timeline points, the fade curve, and the isolated voice in place of
the source when it covers the item (below). It also honours the primary track's mute and volume, which it ignored: the
speaker on the *Video* lane did not silence the picture's sound.

**The render** (`soundtrackGraph`, run in ffmpeg.wasm by the tab and by native ffmpeg in the tests) gives each segment
this chain:

```
[k:a]aresample=48000,aformat=channel_layouts=stereo,
     biquad=b0=…:b1=…:b2=…:a0=1:a1=…:a2=…  (one per band),  pan=stereo|c0=a*c0+b*c1|c1=c*c0+d*c1,
     atrim=start_sample=…:end_sample=…, [atempo…], asetpts=(N+j0)/SR/TB, volume=V,
     afade=t=in:…:curve=qsin, afade=t=out:…:curve=qsin, asetpts=N/SR/TB, adelay=D|D,
     asetnsamples=n=480:p=0, asetpts=(N+w0)/SR/TB, volume='E(t)':eval=frame, asetpts=N/SR/TB   (the envelope)
```

- The biquads run before the segment's range is cut, on the second the chain reads before it, so their state has
  settled when the part starts: windows still join into the whole film without a seam
  ([soundtrack](editor.md#soundtrack)).
- `E(t)` is the envelope as an expression of the film's time (`g0 + Σ (g_k − g_{k−1})·clip((t − t_{k−1})/(t_k −
  t_{k−1}), 0, 1)`), stepped every 10 ms on the film's grid of 480 samples, as the music's duck is: every window starts
  on a whole second, so the steps fall on the same samples in a window and in the whole film.
- Every input of a sum (the items of a stem, then the three stems) is padded with silence, and the sum is cut to the
  window's length after `amix`. `amix` dropped the samples it still held of an input that ended, depending on how
  that input's frames fell: the 10 ms frames of keyframes cut the last 40 ms of dialogue off a window, a seam of 1,957
  steps against the whole film. Padded, no input ends, and the windows join again.
- Without EQ, a matrix, an envelope or a curve, an item's chain is the one Rideo rendered before.

**The preview** (`engine/audio.ts`) builds the same chain per segment out of Web Audio nodes:

```
buffers → up-mix (2 channels, ×1/√2 for mono) → IIRFilterNode per band (the same coefficients at the context's rate)
        → matrix (ChannelSplitter → a gain per route → ChannelMerger) → envelope gain (linear ramps between points)
        → volume and fades (linear ramps; an equal-power fade as 32 ramps along its curve) → the stem's bus
```

`IIRFilterNode` takes the coefficients Rideo computes, so the preview's EQ is the render's filter at the context's
sample rate. The preview starts each filter from silence at the item's start where the render has warmed it on the
second before; the difference lasts a few milliseconds.

## Loudness matching

*Match loudness* gives a set of items the same loudness: each item's clip gain becomes `target − measured`, rounded to
0.1 dB and kept within ±30 dB.

| Targets | Integrated loudness |
|---|---|
| dialogue | −23 LUFS (EBU R128's reference) |
| music, effects | −26 LUFS: a few LU under the voices, before ducking |

`audio.match` (lane `media`, no gateway) runs on the server. It measures each item's sound as the soundtrack hears it
before its gain: the source (or the isolated voice) over the item's range, at 48 kHz in stereo, through the item's EQ
and matrix, by ffmpeg's `ebur128` (ITU-R BS.1770 with its gates). It reads audio and encodes nothing, as the loudness
pass of `export.finish` does, so a match an agent starts needs no open tab. Items quieter than −70 LUFS (silence),
muted items, items on locked tracks and items without sound are skipped and listed. One commit sets every measured
item's `gainDb` and `match`. Which items: the ids given, else every item whose sound is on the given stem (`role`,
`dialogue` by default). The result lists `{itemId, lufs, gainDb}` per item and the skipped ones with their reason.

## Voice isolation

*Isolate voice* keeps the voice of an item's sound without what is under it. `audio.isolate` (lane `music`):

1. **The range.** The whole source when it lasts a minute or less (a take), else the item's range with 2 s on each
   side, at most 30 minutes. The server cuts it with native ffmpeg to MP3 (320 kb/s, 48 kHz, stereo), as `mask.generate`
   cuts the range it sends.
2. **The model.** ElevenLabs Voice Isolator through the mm-gateway proxy:
   `POST /proxy/{domain}/v1/audio-isolation` (multipart: `audio`, `file_format=other`) → audio. Isolation uses the
   [sound-effects endpoint](ai-gateway.md#sound-effects) (`RIDEO_SFX_PROVIDER=elevenlabs`, its proxy domain and key):
   both are ElevenLabs APIs. Without it the request fails with `isolation_unavailable` (422).
3. **Alignment.** An MP3 without its encoder-delay header starts up to a frame late (26 ms at 44.1 kHz), enough to
   miss lip sync. The answer is aligned with the range: both decoded to 8 kHz mono, cross-correlated over ±150 ms on
   the first 10 s; the lag of the best match (when its correlation is at least 0.3) moves the offset.
4. **Stored and set.** The voice is stored as `media/isolated/<label>-voice-<hash12>.mp3`, and one `set_audio` commit
   sets `isolated = {media, offset, model}`: `offset` is the source second where the voice's first sample sits.

The item then plays the isolated file wherever the source would play (`source time − offset`), in the preview, the
render, the waveform of its lane and the loudness measurement. When a trim takes the item outside what was isolated,
the item plays its original sound and the inspector says so (*Isolate again*). *Use the original* removes `isolated`.

## Monitoring

- **Solo.** Each lane header has an **S** toggle, and so does each track of the Mix card (the phones' way, as phones
  have no lane headers). While any track is soloed the preview plays only the soloed tracks; the others are muted for
  listening. Solo is the tab's own state, not part
  of the cut, so a solo left on never silences an export.
- **Output meter.** The preview's buses go through a master analyser; a two-bar meter beside the transport shows each
  side's peak in dBFS with a 1 s peak hold, and turns red at 0 dBFS.

## Surfaces

| Surface | REST | MCP |
|---|---|---|
| clip sound | `POST …/timeline/ops` `{op: "set_audio", itemId, audio}` | `timeline_apply` |
| match loudness | `POST /api/projects/:id/timeline/audio/match` `{itemIds?, role?, targetLufs?}` → `Job` | `audio_match` |
| isolate a voice | `POST /api/projects/:id/timeline/items/:itemId/isolate` → `Job` | `audio_isolate` |

The inspector of an audio item, and of a video item with sound, has a **Sound** section: clip gain (with the measured
loudness after a match), pan, channels, the EQ (a preset and each band's type, frequency, gain and Q), volume keyframes
at the playhead (*Set keyframe*, *Remove keyframe*, the list, *Clear*), the fade curve, *Match loudness* for the item,
*Isolate voice* (or *Use the original*) and *Reset sound*. Lanes draw an item's volume curve over its waveform, the
waveform of the isolated voice when it plays, and carry `data-sound` (`eq`, `envelope`, `isolated`, `panned`, `gain`).
On phones the list under the timeline also lists the audio tracks' items, so their sound is edited there too. The Mix
card adds *Match loudness* for a stem (the stem and the target) and a solo toggle per track; its job list shows the
matches and isolations running.

Errors: `isolation_unavailable` (422) without a sound-effects provider; `validation_error` for a range longer than 30
minutes, an item without sound, or a stem with nothing to match. Logs carry `projectId` and `jobId`;
`rideo_post_audio_total{op, outcome}` counts `op` = `isolate` and `match` (one per item measured).

**NLE exports** carry the static level (volume and clip gain) as they carried the volume
([interchange](interchange.md)); keyframes, EQ, pan and isolation stay in Rideo. OTIO keeps each item's whole clip
sound in Rideo's metadata, so a cut re-edited in an NLE and read back keeps it, its keyframes on the sound they shape
(they are in source seconds).

## Mock gateway

`POST /proxy/*/v1/audio-isolation` answers with the upload band-limited to 200–4,000 Hz (ffmpeg `highpass`/`lowpass`)
and 25 ms late, as an MP3 without its delay header would be, so tests can hear what was removed and prove the
alignment.

## Tests

| Level | What |
|---|---|
| unit (`shared/test/audio-editing.test.ts`) | `set_audio` merging, clearing and refusals (text, freeze, still, locked track); split, trim, detach, duplicate, freeze and replace_source keep or drop the sound as the table says; the biquads' response (a +6 dB peak is +6 dB at its frequency, a high-pass is −3 dB at its corner); the matrices (channels, the pan law, the same power for a voice and a stereo bed); the envelope (gain at a time, its expression, its points); fade curves; `audioSegments` with the clip sound, the isolated voice and the primary track's mute; the chain's filters in order; FCPXML and FCP7 XML levels with the clip gain; the clip sound through an OTIO round trip |
| unit (`web/test/audio-editing.test.ts`) | the preview's envelope and fade automation, the up-mix gain for mono buffers, the solo's monitoring timeline |
| integration (`server/test/integration/audio-editing.test.ts`, native ffmpeg) | the rendered soundtrack: EQ (a tone at the band's frequency +6 dB, a 50 Hz hum gone under a high-pass), pan and channels (each side's energy), clip gain, the envelope (its RMS follows `envelopeGainAt` within 0.5 dB), equal-power fades (−3 dB at the middle, not −6), the isolated file played; windows still join without a seam with all of them (`soundtrack-windows.test.ts`) |
| integration (`audio-jobs.test.ts`) | `audio.match` brings two takes 12 dB apart to the target within 0.5 LU; `audio.isolate` through the mock: the voice stored, aligned within 2 ms, played instead of the source; `isolation_unavailable` without a provider; REST and MCP start the same jobs |
| e2e (`audio-editing.spec.ts`, desktop and mobile) | the Sound section: gain, pan, a preset EQ, a keyframe at the playhead, the equal-power curve; *Match loudness*; *Isolate voice*; solo; the cut exported in the tab with ffmpeg.wasm, which runs the new filters |

## Not planned yet

- **Dynamics** (compressor, limiter, gate, de-esser): Web Audio's compressor is not ffmpeg's `acompressor`, so the
  preview would not sound like the export; it needs a shared algorithm in an AudioWorklet.
- **Noise reduction without a model** (`afftdn`): it cannot run in the preview either; a rendered copy of the item,
  as isolation makes, would be the way.
- **Stem separation** (dialogue, music and effects out of a mixed take, AudioShake): the same shape as isolation, with
  three files.
- **Keyframed pan**, track-level EQ and inserts, reverb, pitch, reversed sound, and keyframes and EQ in NLE exports.
- **Headroom.** The staged soundtrack is 16-bit FLAC: a gain that pushes the mix past full scale clips there before
  `export.finish` normalizes it, as a volume of 2 on a loud clip always could.
