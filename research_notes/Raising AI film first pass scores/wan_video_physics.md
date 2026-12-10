# Reducing object morphing, prop-physics failures and temporal glitches in Wan image-to-video (Wan 2.1–3.0) and I2V models generally

Researched 2026-11-01. Model versions and page dates are given per item. "Search excerpt" marks claims seen only in a
search-engine summary of the source, not in a fetched page. Rideo's own measurements are cited to
`docs/design/first-pass.md` for context only.

## 1. Official Wan prompt guidance: structure, length, camera and stillness wording, prompt_extend

### Takeaway
Alibaba's image-to-video formula is "Prompt = Motion + Camera movement": the first frame already fixes subject, scene
and style. For a still shot the official wording is "fixed camera". Other official rules: keep actions simple and
short, state each motion's size and speed, write "Generate single shot." for a one-take clip, and give multi-shot clips
timestamped shots of 4–6 s. wan3.0 has no negative prompt and no camera parameter. Its `prompt_extend` is an LLM
rewrite, on by default. Alibaba says it helps *short* prompts. An independent wan3.0 test found it adds invented scene
detail (props, wardrobe) rather than the writer's intent, so long, structured pipeline prompts should turn it off.

### Cited Findings
**Official formulas (Model Studio prompt guide, page "Last updated Oct 11, 2026")**
- Basic formula: "Prompt = Entity + Scene + Motion". Expanded formula: "Entity (description) + Scene (description) +
  Motion (description) + Aesthetic control + Stylization". Aesthetic control covers lighting, framing, viewing angle,
  lens and camera movement. The guide says weak prompts skip the last two parts: "Cover all five dimensions." —
  [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- Image-to-video: "Prompt = Motion + Camera movement", because the input image sets subject, scene and style. Use
  "quickly"/"slowly" to tune speed and force. For a still shot, the guide's wording is "fixed camera". —
  [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- Motion: state the movement's size, speed and effect ("swaying violently", "moving slowly", "shattering the glass").
  "Keep actions simple and short." — [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- Camera vocabulary: "camera pushes in", "camera pulls out", "camera moves left", "camera tilts up", "camera pans",
  "tracking shot", "orbiting camera movement". For orbits, "Keep the arc under 45 degrees" because wider arcs distort
  space. Shot types: "clean single shot", "two-shot", "group shot", "establishing shot". "Fixed camera" conveys calm and
  concentration. — [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- "What not to prompt": real people, and scene changes mid-clip ("One clip = one continuous shot"). Exact on-screen
  text and precise lip-sync are unreliable. Avoid long or intricate action sequences. —
  [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- Multi-shot (Wan 3.0/2.7/2.6): "Overall description + Shot number + Timestamp + Shot content", e.g. "Shot 1 [0–3 s]
  xxxx, Shot 2 [3–6 s] xxx". For a single-shot video, include "Generate single shot." Wan 2.7 dropped the `shot_type`
  parameter. — [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- For "precise control over details, style, or complex dynamics", the guide says to build prompts from the structured
  formulas, or to "pass formulas as system messages" to an LLM (qwen3.6-plus) that drafts the prompt. Wan 3.0/2.7 keep
  dialogue lines written into the prompt exactly ("the model preserves them exactly"). —
  [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- The guide's cinematic and dynamic-control examples "were all generated using Wan 2.2". The sound examples were made
  with "Wan 2.5 Preview". — [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- Date conflict: a search-engine excerpt described the same guide as "last refreshed June 3, 2026". The fetched page
  says Oct 11, 2026, so the excerpt is probably an older cached copy. —
  [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)

**Wan 3.0 specifics (API reference and usage guide, both "Last Updated Oct 27, 2026")**
- Models: `wan3.0-video` ("Standard version") and `wan3.0-video-prime` ("High-speed version with capabilities aligned
  to the standard version", "significantly improved end-to-end speed"). Status: "Currently in preview". —
  [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- The prompt accepts up to 20,000 characters, Chinese or English, and "Content exceeding this limit will be
  automatically truncated." — [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- `prompt_extend`: "Whether to enable intelligent prompt rewriting." Default `true`. It "significantly improves
  generation quality for shorter prompts, but increases latency", and must stay `true` when a `file` or `link` input is
  used. — [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- No `negative_prompt`, camera, `shot_type` or multi-shot parameter is documented. The official examples write
  exclusions inline ("no cuts", "no percentage symbols"). —
  [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference);
  [Wan3.0 guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide)
- `seed` is 0–2147483647, but "Even with the same seed value, generation results may not be perfectly identical." —
  [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- The guide gives no single template. Its examples run: header (format, duration, shot count, genre), then subjects
  (appearance, costume, props), scene and lighting, timed shots with camera and action, audio, and finally style notes
  and exclusions. A downloadable `wan3-pe` skill refines draft prompts. A first frame aims at "pixel-level reproduction
  of the reference image". `ratio: adaptive` is recommended for every mode that takes media. —
  [Wan3.0 guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide)

**Earlier Wan versions**
- Wan2.1 README: "Extending the prompts can effectively enrich the details in the generated videos, further enhancing
  the video quality... we recommend enabling prompt extension". The extension models are qwen-plus for T2V and
  qwen-vl-max for I2V via DashScope, or a local Qwen2.5 / Qwen2.5-VL. — [Wan2.1 GitHub](https://github.com/Wan-Video/Wan2.1)
- The negative prompt in the Wan2.1 README's Diffusers examples starts: "Bright tones, overexposed, static, blurred
  details, subtitles, style, works, paintings, images, static, overall gray…". "static" appears twice, so the default
  steers away from still output. — [Wan2.1 GitHub](https://github.com/Wan-Video/Wan2.1)
- Model Studio I2V API (Wan 2.1–2.6, updated Oct 27, 2026):
  - `prompt_extend`: "When enabled, an LLM rewrites the input prompt... improves generation quality for shorter
    prompts but increases processing time."
  - The rewritten prompt comes back as `actual_prompt`, but "The wan2.6 model does not return this field".
  - `negative_prompt` allows up to 500 characters. Prompts are capped at 800 characters on 2.1/2.2 and 1,500 on
    2.5/2.6.
  - Wan 2.6's `shot_type` (single or multi) takes effect only when `prompt_extend` is `true`, with "Parameter
    priority: shot_type > prompt".

  — [I2V API reference](https://www.alibabacloud.com/help/en/model-studio/image-to-video-api-reference)

**Independent tests and community guidance**
- Segmind (Himanshu Goel, Sep 10, 2026) tested `wan3.0-video` at 720P, seed 12345, text-to-video only:
  - The bare prompt "A chef making ramen." gave "five cuts in five seconds". The model "edits rather than holding a
    take".
  - Naming a shot size and a camera move turned that cut-prone output into a single take.
  - `prompt_extend` "invented a modern shop with specific wardrobe and props" yet still cut and still showed no face:
    it adds scene detail, not intent. A rewritten prompt also makes seed reproduction unreliable.
  - The author's rule of thumb: keep `prompt_extend` on for prompts under about 20 words, and off for formula prompts
    over about 60.
  - Concrete light sources helped more than quality adjectives.
  - With a first frame, describe only motion and camera, because re-describing the subject or lighting "fights the
    reference". This is the author's claim; image-to-video was not tested.

  — [Segmind](https://blog.segmind.com/wan-3-prompt-guide-alibabas-official-formulas-tested/)
- Two community Wan 2.2 guides (vendor blogs, search excerpts):
  - Ask for one camera behaviour per prompt, in the order subject motion, then camera, then pacing. —
    [Unifically](https://unifically.com/zh/blogs/wan-2.2-image-to-video-prompt-guide)
  - Missing or contradictory camera directions can produce unwanted cuts, so commit to one shot type and one movement.
    — [wan27.org](https://www.wan27.org/blog/wan-2-2-prompt-guide)

### Inferences
- **Turn `prompt_extend` off for long first-frame prompts written by the pipeline.** The wan3.0 default is `true`.
  Three reasons:
  - Alibaba claims the gain only for short prompts.
  - Segmind saw the rewriter add props and wardrobe that were never asked for, a direct route to "objects appearing
    from nowhere" and to props changing state.
  - Wan 2.6's docs show the rewriter decides shot structure (`shot_type` acts only when `prompt_extend` is on), so the
    rewriter is a plausible source of unrequested cuts and camera moves.

  This is untested on image-to-video, so A/B it on the kite pilot before adopting it.
- If `prompt_extend` stays on, the model follows the rewritten text, not the pipeline's. Wan 2.1–2.5 return it as
  `actual_prompt`. Log and diff it where it is available, and check whether wan3.0 returns it (undocumented).
- **wan3.0 has no `negative_prompt` and no camera parameter.** A negative prompt or a `camera_motion: fixed` field sent
  through a gateway probably has no effect unless the gateway folds it into the prompt text. Rideo sends both
  ([first-pass.md](../../docs/design/first-pass.md)), so check how mm-gateway maps them for wan3.0, and
  restate exclusions inline as the official examples do ("no cuts, no zoom").
- In rideo, `packages/server/src` never sets `prompt_extend` (grep, 2026-11-01). The wan3.0 default `true` is
  therefore probably in force unless mm-gateway overrides it. Verify.
- **A first-frame take prompt synthesized from the sources**, which avoids re-describing appearance:

  > Generate single shot. One continuous shot, no cuts.
  > Camera: fixed camera, static locked-off medium shot, eye level; it holds its framing from the first frame to the
  > last, no zoom, no pull back, no drift.
  > Motion: one simple action, with its speed and size, ending with the planned end state.
  > Props: each visible prop's state, at rest unless it is the action.
  > Sound: the speaker's label, voice description and line; or "No dialogue."; "No background music."

- **Failure → practice map** (synthesis of sections 1–7, each an inference to test):
  - Kite pops or morphs: do not name forces acting on it (wind lifting, tugging). Keep its state constant within a
    take. Pin the end state with a last frame that differs little from the first. Keep takes at 3–5 s.
  - String taut or detached: the string is slack and continuous in the first frame and described as "hanging slack
    from his paw"; or keep it out of frame.
  - Tail against the wind: state the wind in screen directions matching the first frame; or keep the tail at rest.
  - Objects from nowhere: `prompt_extend` off; name only props visible in the first frame; `ratio: adaptive` so the
    frame is not extended.
  - Toothy grins: "No dialogue." where nobody speaks; no "grin" or "laugh" wording; larger faces at 1080P.
  - Camera drift or pull-back: camera first, "fixed camera, static locked-off", `prompt_extend` off; optionally a last
    frame with identical framing.
  - Wrong voice: one unique label per character, a visual action before each line, the same voice description every
    time, one speaker per take, and the silent character stated as silent.

### Gaps
- No official document says what wan3.0's rewriter does with explicit camera or stillness instructions, or whether
  it keeps "fixed camera" intact.
- Whether wan3.0 returns the rewritten prompt is undocumented.
- No published A/B of `prompt_extend` on versus off for long image-to-video prompts on Wan 3.0 (Segmind's test was
  text-to-video and a single seed).
- No official recommended prompt length (only the 20,000-character cap); `wan3-pe`'s output conventions were not
  available.

## 2. First+last frame (keyframe interpolation) versus first frame only

### Takeaway
wan3.0 accepts `first_frame` + `last_frame`, and a last frame is the only API-level way to pin a prop's end state.
There is indirect evidence that more conditioning improves physical plausibility (Physics-IQ: multiframe-conditioned
models beat their i2v variants). However, no controlled study shows that first+last frame reduces morphing on Wan.
Inbetweening research shows the path between keyframes becomes ambiguous and artifact-prone as the gap between them
grows. Last frames should help most when the end frame differs little from the first: same camera, a small pose or
prop change.

### Cited Findings
- wan3.0 takes `first_frame` + `last_frame`, one image each. Frame inputs "cannot be used in the same request" with
  reference image, video, audio, file or link inputs ("The two modes are mutually exclusive"). First/last-frame mode
  "cannot accept other types such as audio at the same time". —
  [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- The wan3.0 guide's first+last frame example is a 15-second West Lake scene with timed beats and a voiceover, so
  generated audio works in this mode. — [Wan3.0 guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide)
- On Model Studio, Wan 2.6 and earlier I2V endpoints support "only first-frame-to-video". First+last frame starts with
  Wan 2.7. — [I2V API reference](https://www.alibabacloud.com/help/en/model-studio/image-to-video-api-reference)
- Wan2.1-FLF2V-14B was released April 17, 2025. It is 720P only, and Chinese prompts are recommended because "we train
  our model primarily on Chinese text-video pairs". — [Wan2.1 GitHub](https://github.com/Wan-Video/Wan2.1)
- FCVG (Zhu et al., CVPR 2025): ambiguity in the path between two keyframes undermines temporal stability, and it gets
  worse as the motion gap widens. Their remedy is an explicit per-frame condition (matched lines advanced over time),
  and baselines often produce incoherent transitions. — [FCVG, arXiv 2412.11755](https://arxiv.org/abs/2412.11755)
- In-2-4D (2025) counters the ambiguity of big jumps by inserting intermediate keyframes until each consecutive pair
  differs only slightly. — [In-2-4D, arXiv 2504.08366](https://arxiv.org/html/2504.08366v2)
- Physics-IQ (Motamed et al., Jan 2025): "the multiframe variants do better than the i2v variants". VideoPoet scored
  29.5 multiframe vs 20.3 i2v, and Lumiere 23.0 vs 19.0. Caveat: the multiframe models got up to 3 s of video context. —
  [Physics-IQ, arXiv 2501.09038](https://arxiv.org/html/2501.09038v3)
- FramePack (2025) notes that in image-to-video the closing frame is generated, not given, and measures drift as the
  quality gap between a clip's first and last 15%. — [FramePack, arXiv 2504.12626](https://arxiv.org/pdf/2504.12626)
- Vendor claims (Seedance 2.0 first+last-frame workflow, search excerpt): first+last frame suppresses identity drift
  and flicker compared with image-only generation, but widely separated endpoints can bring more glitches and
  uncertainty. —
  [Comfy.org Seedance FLF2V](https://comfy.org/workflows/api_seedance2_0_flf2v-dc1311a65bc4/)
- Practitioner guide (search excerpt): drift tends to grow with a frame's time distance from the first frame, and an
  end anchor can be superfluous and may hamper results. —
  [seedance-2ai.org](https://seedance-2ai.org/blog/ai-video-first-last-frame-guide)
- Vendors disagree on whether Wan FLF2V morphs:
  - Atlas Cloud markets it for transitions where one object gradually turns into another. —
    [Atlas Cloud](https://www.atlascloud.ai/pt/models/alibaba/wan-flf2v)
  - WaveSpeedAI says it avoids interpolation-style morphing. —
    [WaveSpeedAI](https://wavespeed.ai/blog/de/posts/wan-2-1-flf2v-now-live-on-wavespeedai-from-keyframes-to-cinematic-motion/)
  - A "98% first/last-frame match" figure is repeated without a method. —
    [Atlas Cloud](https://www.atlascloud.ai/pt/models/alibaba/wan-flf2v)
- A Sep 2026 comparison lists Wan 2.2, Wan 2.7, Seedance, PixVerse and LTX as accepting first+last frames. —
  [mer.vin](https://mer.vin/2026/09/which-ai-video-models-actually-take-a-first-and-last-frame/)

### Inferences
- Use a last frame where the failure is an end state: the kite still held at the end of the take, the string slack,
  the tail on the downwind side. Make the end frame an edit of the first frame (same camera and lighting, one change)
  so the path is short and unambiguous. Avoid first+last frame when the frames differ a lot (a kite going from the grass
  to the sky): that is where inbetweening research and vendor notes predict morphing.
- A last frame with the same framing as the first should also stop the camera from ending pulled back. This is an
  untested but direct constraint on drift.
- On wan3.0, first+last-frame mode excludes reference images and reference audio. Voice cloning (Audio N) and
  character references cannot share a request with a last frame, while native audio generation still works.
- Chaining takes (take N's last frame as take N+1's first frame) feeds forward any error in that frame. Long-video
  papers (section 3) show error accumulating across chained segments, so generate clean keyframes per shot rather than
  reuse degraded last frames. This is rideo's existing practice for storyboard frames.

### Gaps
- No controlled measurement of first+last frame versus first frame only, on any Wan version, for morphing or prop-state
  fidelity was found.
- No source on how wan3.0 behaves when the last frame contradicts the prompt, or how large a change it tolerates.

## 3. Shot length versus quality

### Takeaway
No controlled study of Wan 3.0 quality versus duration was found, but the signals agree:
- Wan models were built around clips of about 5 s (Wan 2.1: 81 frames at 16 fps).
- Alibaba's own wan3.0 guidance plans 4–6 s per shot, and its image-to-video examples use 2–5 s beats.
- Community reports show degradation past the trained length.
- Drift research shows deviation growing with temporal distance from the conditioning frame.

Short takes (3–5 s) are the safer default. Latency does not shrink much for shorter clips, because most of it is fixed
overhead.

### Cited Findings
- wan3.0 duration is 2–30 s, default 5, and `-1` is a smart mode in which the model picks the length. The multi-shot
  guideline is "4~6 seconds per shot, with timestamp annotations", and image-to-video examples use beats of about
  2–5 s. The guide contradicts itself on
  `-1` ("defaults to 5 seconds" versus "automatically recommends"). —
  [Wan3.0 guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide);
  [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- Hosted Wan durations: wan2.1-i2v-plus 5 s fixed, wan2.1-i2v-turbo 3/4/5 s, wan2.2 5 s fixed, wan2.5 5 or 10 s,
  wan2.6 2–15 s. — [I2V API reference](https://www.alibabacloud.com/help/en/model-studio/image-to-video-api-reference)
- Wan2.1's reference code uses `num_frames=81` exported at `fps=16`, about 5 s. —
  [Wan2.1 GitHub](https://github.com/Wan-Video/Wan2.1)
- Community (search excerpts): 81 frames is the practical ceiling for Wan 2.1, and longer outputs show distortion and
  glitches. One page attributes this to training on short clips, says context is lost quickly past 81 frames, and
  recommends chaining 81-frame segments seeded from the previous last frame. —
  [Patreon](https://www.patreon.com/posts/123137709); [RunComfy](https://www.runcomfy.com/de/models/wan-ai/wan-2-1);
  [CivArchive](https://civarchive.com/models/1826257)
- VBench-2.0: models "typically produce single-shot videos under 10 seconds". Complex Plot (multi-stage stories)
  scores only 9.78–11.21% across HunyuanVideo, CogVideoX-1.5, Sora-480p and Kling 1.6. —
  [VBench-2.0, arXiv 2503.21755v2](https://arxiv.org/html/2503.21755v2)
- Error accumulates in autoregressive or segment-wise extension (search excerpts):
  - Towards Error-Free Long Video Generation (2026) traces the buildup over clips up to three minutes. —
    [arXiv 2606.22370](https://arxiv.org/html/2606.22370v1)
  - SwiftI2V (2026) measures about 2.26% NIQE degradation per step for an autoregressive I2V variant, against about
    1.22% for its own method. — [arXiv 2605.06356](https://arxiv.org/pdf/2605.06356)
  - M4V notes later image-to-video frames losing quality as earlier errors accumulate. —
    [arXiv 2506.10915](https://arxiv.org/pdf/2506.10915)
- A 2026 analysis attributes physics violations partly to RoPE-driven attention decay with distance (search excerpt).
  — [arXiv 2609.23658](https://arxiv.org/html/2609.23658v1)
- Segmind on wan3.0: 5 s clips took 219.6–252.1 s and a 10 s clip 283.7 s (about 3 minutes of fixed overhead). Cost is
  linear in seconds. Plan about 2.5 s of speech per 5 s clip. —
  [Segmind](https://blog.segmind.com/wan-3-prompt-guide-alibabas-official-formulas-tested/)

### Inferences
- Default takes to 3–5 s and never use `duration: -1` for planned takes.
- Split a beat containing a prop state change (kite from held to flying) into separate takes, each with a first frame
  in the right state. That leaves less time for drift and keeps "the moment it changes" a deliberate cut rather than a
  morph.
- Short takes do not stop the model acting on a force the prompt mentions. In rideo's fp16, "the wind lifts the yellow
  tail and white string toward the tree" launched the kite a scene early inside one take
  ([first-pass.md](../../docs/design/first-pass.md)).
- More, shorter takes cost the same per second but more wall-time per take (fixed overhead), so run takes in parallel
  within the gateway's video lane limits.

### Gaps
- No quantitative curve of morphing or physics failure versus duration for Wan 3.0, 2.5 or 2.6 was found. The evidence
  above is design intent, community reports and research on other architectures.

## 4. Thin and flexible objects (strings, ropes, ribbons, kites) and multi-object interactions

### Takeaway
No benchmark targets kites, strings or tails specifically. Research consistently finds video diffusion models weakest
on contact-rich deformable dynamics (ropes), thin structures, conservation of mass and momentum, and object
permanence (entities merging, splitting, appearing or vanishing). The workarounds available through an API are
compositional:
- fewer moving things,
- props at rest,
- thin parts kept out of frame or still,
- each prop's state stated plainly,
- no forces named that you do not want acted out,
- no state change inside one take.

### Cited Findings
- ACWM-Phys (2026), whose deformable tasks include rope pushing (search excerpt): performance drops more steeply under
  contact-rich deformation, which the authors read as diffusion world models mostly mimicking surface appearance
  rather than learning physics. — [arXiv 2605.08567](https://arxiv.org/html/2605.08567)
- KineMask (2025, rigid-body collisions): several baselines faltered when objects had thin support structures or formed
  piles. — [arXiv 2510.02284](https://arxiv.org/html/2510.02284v3)
- TACO (2025): a diffusion-based amodal completion method concedes it can struggle to rebuild thin chair legs in some
  frames. — [arXiv 2503.12049](https://arxiv.org/pdf/2503.12049)
- VideoPhy-2 (Bansal et al., Mar 2025; 200 actions): "even the best model achieving only 22% joint performance" on the
  hard subset, and models "particularly struggle with conservation laws like mass and momentum". —
  [VideoPhy-2, arXiv 2503.06800](https://arxiv.org/abs/2503.06800)
- VBench-2.0 (Mar 2025, rev. Aug 2025):
  - **Instance Preservation** flags entities that abruptly merge, split, appear or vanish. Scores ran 82.46–94.15%
    across four commercial and open models, so 6–18% of clips fail. Wan2.1 was among the generators used to build its
    training data.
  - **Motion Rationality** (a motion has its real effect, e.g. a bite shrinks the food) scored 33.91–38.51%.
  - **Dynamic Attribute** (an attribute changing as instructed) scored 8.06–24.18%.
  - **Human Interaction** covers, for example, passing an object.

  — [VBench-2.0, arXiv 2503.21755v2](https://arxiv.org/html/2503.21755v2)
- Physics-IQ failure examples include a ball dropping into a crate and a knife cutting a tangerine. Physical
  understanding is "severely limited", and "visual realism does not imply physical understanding". —
  [Physics-IQ, arXiv 2501.09038](https://arxiv.org/html/2501.09038v3); [project page](https://physics-iq.github.io/)
- Alibaba: "Keep actions simple and short", and avoid long or intricate action sequences. Reference-to-video
  (Wan 3.0/2.7/2.6) accepts props as references, alongside humans, cartoon characters and pets. —
  [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- wan3.0 references aim for consistent appearance of characters and objects, but cannot be combined with a first or
  last frame. — [Wan3.0 guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide);
  [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)

### Inferences
- **Kite.** Keep it in one low-entropy state per take: held against the chest, lying flat, or already flying steadily
  high in the sky. Show the launch only when the launch is the shot, as its own short take with a last frame. Avoid
  verbs such as "lifts", "tugs", "catches the wind" or "flutters" for anything that must stay put, since the model acts
  them out (rideo fp16).
- **String.** Thin, long and nearly invisible, it is the hardest category in the evidence above. Prefer framings where
  it hangs slack over a short visible length or is out of frame. A taut string has to connect two moving things across
  the frame, which the models don't track. Describing it as "a short slack string hanging from his paw" is an untested
  hypothesis.
- **Tail and wind.** State the wind once in screen terms consistent with the first frame ("the wind blows from left to
  right; the tail streams to the right") and repeat the same wording in every take of the scene. In close shots, keep
  the tail at rest. Untested; no source covers wind-direction consistency.
- **Multi-object.** One mover at a time, with everything else explicitly at rest, as rideo applied since fp10. Each
  extra moving, interacting object adds the conservation and permanence failures that VideoPhy-2 and VBench-2.0 measure.
- **Morphing kite.** A flying kite often fills only a small, high-frequency part of the frame. Either make it a large,
  simple, rigid silhouette (closer framing), or keep it a small steady shape and don't ask for loops or dives.

### Gaps
- No failure-rate data or tested prompt workarounds for kites, strings, ribbons or tails, for any model.
- No source tested whether describing a flexible object as rigid ("a stiff kite") helps.
- No wind-direction consistency study.

## 5. Camera control: getting a truly locked-off camera in Wan

### Takeaway
wan3.0 has no camera parameter; the camera is controlled by the prompt alone. The official wording is "fixed camera".
An independent wan3.0 test found "Static locked-off camera" held for a full 5 s with no drift, and that naming a shot
size plus one camera behaviour turns cut-prone output into a single take. Camera adherence remains weak industry-wide
(27–62% in VBench-2.0), so a watch-and-regenerate gate is still needed.

### Cited Findings
- wan3.0 has no camera parameter; camera direction goes in the prompt, per shot or beat. Example moves include fixed,
  lateral tracking, orbit, push-in, pull-back, handheld and FPV. A reference video can supply camera moves ("replicate
  its camera movements or action choreography"). —
  [Wan3.0 guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide);
  [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- Official wording: for a still image-to-video shot add "fixed camera". A multi-shot example uses "Hard cut transition,
  fixed camera position.", and single-shot videos include "Generate single shot." —
  [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- Segmind on wan3.0:
  - "Static locked-off camera" held for all 5 s of the dialogue clip, with no drift or invented cuts.
  - Naming a shot size plus "slow push in" turned the cut-prone output into a single take.
  - The requested push-in appeared over the last 4 s of a 10 s test.
  - The model follows camera and shot-size wording "more reliably than I expected".

  — [Segmind](https://blog.segmind.com/wan-3-prompt-guide-alibabas-official-formulas-tested/)
- Community Wan 2.2 guides (vendor blogs, search excerpts):
  - If the camera isn't specified, the model tends to add its own drift, so state a static camera outright. Use one
    camera behaviour per prompt, with "camera shake, jitter" in the negative prompt when a locked shot wobbles. —
    [Unifically](https://unifically.com/zh/blogs/wan-2.2-image-to-video-prompt-guide)
  - Contradictory or missing camera directions can produce unwanted cuts. —
    [wan27.org](https://www.wan27.org/blog/wan-2-2-prompt-guide)
- The open-weights Wan2.2 Fun Camera model exposes camera-motion modes through a camera-embedding node. This is a
  ComfyUI workflow, not available on Model Studio. —
  [RunComfy Wan 2.2 Fun Camera](https://www.runcomfy.com/pt/playground/community/wan-2-2/fun-camera)
- Wan2.1's documented negative prompt includes "static" twice, so the default biases toward motion. —
  [Wan2.1 GitHub](https://github.com/Wan-Video/Wan2.1)
- VBench-2.0 Camera Motion (nine requested moves, checked by point tracking): HunyuanVideo 33.95%, CogVideoX-1.5 33.33%,
  Sora-480p 27.16%, Kling 1.6 61.73%. The paper says such dimensions depend more on "underlying data quality and model
  architecture" than on prompting. — [VBench-2.0, arXiv 2503.21755v2](https://arxiv.org/html/2503.21755v2)
- Rideo:
  - Static medium shots pulled back, a dolly-in pulled out, and a close-up drifted to a medium full shot in four of the
    ten takes in fp16 and fp18, despite `camera_motion: fixed`. The camera wording then sat about 800 characters into
    the prompt.
  - Prompt version 3 put the camera first with "holds its framing from the first frame to the last, no zoom, no pull
    back, no drift".
  - The fp25 and fp26 pilots report no camera drift left.

  — [first-pass.md](../../docs/design/first-pass.md)

### Inferences
- On wan3.0, open the prompt with the camera and use both the official and the tested wording: "Generate single shot.
  Fixed camera, static locked-off medium shot; the camera does not move". In multi-shot prompts, repeat the camera
  inside each timed block.
- Turn `prompt_extend` off for camera-critical shots. A rewriter built to add cinematic detail can add moves; this is
  unverified, and Segmind's rewritten bare prompt still cut.
- Never let "static" reach a negative prompt when stillness is wanted (it is in Wan2.1's default). On wan3.0 this is
  moot unless the gateway folds negatives into the prompt text.
- Describe small subject motion (breathing, a blink, an ear twitch) rather than a frozen tableau. The community claim
  that the model adds its own drift when no camera is specified suggests it compensates for a static scene with camera
  motion. This is a hypothesis.
- A last frame with identical framing (section 2) is the strongest API-level constraint against ending pulled back.
  It is untested, and it gives up reference images and audio on wan3.0.

### Gaps
- No measured drift rates for "fixed camera" versus "static locked-off camera" versus other wordings on wan3.0
  image-to-video. Segmind's result is one text-to-video clip.
- Not documented whether wan3.0's prompt rewriter preserves, strengthens or overrides explicit camera wording.

## 6. Native audio and dialogue in Wan 2.5–3.0: assigning lines to the right speaker

### Takeaway
Alibaba's official recipe for multi-character dialogue (Wan 2.5–3.0) has four parts:
- one unique label per character, never pronouns or alternate names;
- a visible action by the speaker before each line;
- a distinct voice description per speaker;
- temporal connectors between lines.

Lines written in the prompt are kept verbatim, and "No dialogue." suppresses speech. wan3.0 can take a voice from
reference audio, but only in reference mode, which excludes the first frame. Binding audio to the wrong person is a
known failure of multi-person audio-video generation generally.

### Cited Findings
- Official four principles for attributing lines:
  - "Unique labels": one consistent label per character, never a pronoun, e.g. "[Character A: Black-suited Agent]".
  - "Visual anchoring": the character's action before the line, e.g. "The agent slams his hand on the table."
  - "Distinct voice labels", e.g. "[Black-suited Agent, raspy deep voice]".
  - "Temporal linking": connectors such as "Immediately".

  — [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- "Voice = Character's lines + Emotion + Tone + Speed + Timbre + Accent". Written lines are preserved exactly and
  unspecified lines are generated freely. "No dialogue." and "No background music." suppress speech and music. —
  [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- Wan3.0 guide, dialogue examples:
  - Name the speaker, then the quoted line after "and says:".
  - Refer to inputs by index ("Video 1", "Image 3") to tie each line to a subject in a two-person scene.
  - Take a voice from reference audio: "Extract the voice characteristics from Audio 1", then "have the character say
    the following lines:".
  - Describe voices ("ethereal, gentle female voice").
  - Time the speech ("Starting at second 8", "approximately 2.5 words/second", "1 second of silence").

  The voice "must precisely drive the character's lip movements". —
  [Wan3.0 guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide)
- wan3.0 `audio` defaults to `true`, and "Enabling or disabling audio does not affect pricing." `reference_audio`
  allows up to 5 clips and 15 s in total. First/last-frame mode cannot take audio inputs, and for audio-driven output
  the FAQ says to "use the all-modal reference mode" (`reference_image` + `reference_audio`). —
  [Wan3.0 API reference](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- Wan 2.5/2.6 image-to-video take an `audio_url` (3–30 s WAV or MP3): "The model generates the video using this audio."
  Without it they auto-generate "background music or sound effects". wan2.6-i2v and wan2.5 have no silent option. —
  [I2V API reference](https://www.alibabacloud.com/help/en/model-studio/image-to-video-api-reference)
- Alibaba lists precise lip-sync as unreliable. —
  [Alibaba prompt guide](https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt)
- Segmind on wan3.0 tested a single speaker only:
  - Two sentences came back as two separate utterances, with mouth movement following the audio's energy.
  - Keep to about two short sentences per 5 s clip.
  - Audio peaked at −0.5 dBFS.

  — [Segmind](https://blog.segmind.com/wan-3-prompt-guide-alibabas-official-formulas-tested/)
- MultiTalk ("Let Them Talk", NeurIPS 2025): systems built for one person can bind audio to the wrong person when
  several people speak. Its L-RoPE gives audio embeddings and video latents matching labels to steer audio
  cross-attention to the right person's region. This is an open-weights method, not usable through the wan3.0 API. —
  [arXiv 2505.22647](https://arxiv.org/abs/2505.22647v1)
- A Veo 3 practitioner guide (search excerpt) says look-alike characters make dialogue bleed across both faces or land
  on the wrong speaker. Its advice: name the speaker on every line, since untagged lines leave the model guessing, and
  use about 2–4 short lines per 8 s two-person clip. —
  [veo3ai.io](https://www.veo3ai.io/blog/veo-3-two-character-dialogue-guide-2026)
- In rideo's fp25 pilot, Sammy's close-up line was voiced in Rosie's voice (dialogue 5). A line heard in another
  character's voice now fails the take. — [first-pass.md](../../docs/design/first-pass.md)
- **Faces and teeth:**
  - An IJCAI 2025 paper reports that talking-face systems leave artifacts in the teeth region during speech, and argues
    teeth should stay rigid across frames. Its fix is a model module, not a prompt. —
    [IJCAI 2025](https://www.ijcai.org/proceedings/2025/211)
  - Faces in wide shots may be only a few hundred pixels across and distort more. —
    [UniFab](https://unifab.ai/resource/fix-ai-video-face-distortion)
  - Hailuo recommends a reference photo of the face. —
    [Hailuo](https://hailuoai.video/blog/fix-distorted-faces-ai-video)
  - VBench-2.0's Human Anatomy dimension (bodies, hands, faces) scored CogVideoX-1.5 at 59.72%. —
    [VBench-2.0](https://arxiv.org/html/2503.21755v2)

### Inferences
- Per take:
  - Keep one speaking character.
  - Give every character the same unique label and voice description in every take ("Sammy, a small panda, bright
    high boyish voice").
  - Put the speaker's visible action immediately before the line.
  - State in the prompt that any other character in frame is silent ("Rosie listens, mouth closed, says nothing").
  - Label an off-screen speaker as off-screen.
- Takes where nobody should speak get "No dialogue." This also removes the reason for mouth animation, a plausible
  trigger for faces warping into toothy grins (hypothesis).
- For faces: avoid "grin", "laughs" and "big smile" unless needed ("a small closed-mouth smile" is an untested
  alternative), keep faces at medium-close framing or nearer, and render at 1080P (the wan3.0 default; Segmind's tests
  used 720P).
- To make voice identity reliable, wan3.0 reference mode with a character image and a reference voice clip (Audio N) is
  the documented route. It sacrifices the pixel-exact first frame, which is worth testing on dialogue close-ups only.
  The alternative outside Wan is to generate with `audio: false`, then add TTS and lip-sync. The cost is the same,
  since audio does not affect wan3.0 pricing.

### Gaps
- No official or independent test of wan3.0 speaker-attribution accuracy with two or more characters in frame.
- No evidence on whether `reference_audio` voice cloning fixes mis-binding.
- No Wan-specific source on the "toothy grin" artifact or on a prompt fix for it.

## 7. Benchmarks of physics and temporal consistency, and practices that improve scores

### Takeaway
Benchmarks agree that physics and common sense are the weak axis:
- Physics-IQ finds physical understanding "severely limited" and unrelated to visual realism.
- VideoPhy-2's best model reaches only 22% joint performance on its hard subset.
- VBench-2.0 scores motion rationality at 34–39% and camera motion at 27–62%.

The gains available through an API come from prompt-side methods:
- a closed loop of generate, caption or judge with a VLM, then rewrite the prompt (PhyT2V: 2.3× physical-rule
  adherence);
- trained physics rewriters (PhyPrompt);
- following each provider's prompting guidance (Physics-IQ Verified).

Generic LLM rewriting does not reliably help, and more conditioning frames helped on Physics-IQ.

### Cited Findings
- Physics-IQ (Motamed, Culp, Swersky, Jaini, Geirhos; Jan 2025, rev. Feb 2025):
  - Scores: VideoPoet 29.5 multiframe and 20.3 i2v, Lumiere 23.0 and 19.0, Runway Gen 3 22.8, Pika 1.0 13.0, Stable
    Video Diffusion 14.8, Sora 10.0 (i2v).
  - A Gemini 2AFC realism test found realism uncorrelated with Physics-IQ (r = −0.46, p = .249).

  — [Physics-IQ, arXiv 2501.09038v3](https://arxiv.org/html/2501.09038v3)
- Physics-IQ Verified (Rädsch, Asano, Kuehne, Bauer, Jaini, Geirhos, Lüth; June 17, 2026):
  - It "refines 57.6% of all samples and improves over 34.8% of prompts" and re-ranks six image-to-video models
    (Kendall's τ = 0.46). — [arXiv 2606.18943](https://arxiv.org/abs/2606.18943)
  - A search excerpt of the PDF adds that some original prompts were ambiguous and ignored provider prompting guidance,
    and that best-practice prompts gave significant gains (p < 0.05) in sub-scores for nearly every model. This is
    unverified against the full text. — [arXiv 2606.18943](https://arxiv.org/abs/2606.18943)
- VideoPhy-2 (Mar 2025): best model 22% joint on the hard subset, hardest on conservation of mass and momentum. —
  [arXiv 2503.06800](https://arxiv.org/abs/2503.06800)
- VBench-2.0 (18 dimensions in five categories; tested on HunyuanVideo, CogVideoX-1.5, Sora-480p and Kling 1.6):
  - Complex Plot 9.78–11.21%, Complex Landscape 15.33–20.00%, Dynamic Attribute 8.06–24.18%, Motion Order Understanding
    15.15–29.29%, Motion Rationality 33.91–38.51%, Camera Motion 27.16–61.73%, Instance Preservation 82.46–94.15%.
  - The three non-Sora models were run with a modified CogVideoX prompt refiner.

  — [VBench-2.0, arXiv 2503.21755v2](https://arxiv.org/html/2503.21755v2)
- PhyT2V (Xue et al., CVPR 2025) is a training-free, iterative LLM loop:
  - It extracts objects and implied physical rules, captions the generated video (Tarsier) to find mismatches, and
    rewrites the prompt with step-back reasoning, repeating until the gains level off.
  - It reports a 2.3× improvement in physical-rule adherence and a 35% lead over T2V prompt enhancers.
  - It was tested on CogVideoX, OpenSora and VideoCrafter, per a literature review.

  — [PhyT2V, arXiv 2412.00596](https://arxiv.org/html/2412.00596v2);
  [CVPR 2025](https://openaccess.thecvf.com/content/CVPR2025/html/Xue_PhyT2V_LLM-Guided_Iterative_Self-Refinement_for_Physics-Grounded_Text-to-Video_Generation_CVPR_2025_paper.html);
  [review](https://themoonlight.io/review/phyt2v-llm-guided-iterative-self-refinement-for-physics-grounded-text-to-video-generation)
- PhyPrompt (2026, search excerpt): an RL-trained prompt rewriter cut physics violations on VideoPhy-2 while keeping
  visual quality and semantic faithfulness. Its generator was CogVideoX-2B, not Wan. —
  [arXiv 2603.03505](https://arxiv.org/html/2603.03505)
- Physis-Lang (NVIDIA, Sep 2026; search excerpts; GPT-5.5 used as judge):
  - Pretrained Wan2.1-14B baseline: 56.67 PhyGenBench, 27.87 Physics-IQ Verified, 57.02 / 43.82 VideoPhy-2.
  - A training-free "Self-Refinement" prompt baseline scored 47.88 / 28.09 on VideoPhy-2 and 27.20 on Physics-IQ
    Verified, below the Wan2.1 baseline (its generator is unclear).
  - The main recipe uses LoRA fine-tuning, although MarkTechPost says a prompt-only mode also helps.

  — [Physis-Lang PDF](https://physis-intelligence.github.io/physis-lang-web/assets/Physis-Lang.pdf);
  [MarkTechPost](https://www.marktechpost.com/2026/09/30/nvidia-researchers-introduce-physis-lang-self-evolving-physical-language-that-lifts-cosmos-3-past-veo-3-1-on-physics-benchmarks/)

### Inferences
- The best-supported practice available through an API is a closed loop with *specific* feedback: the take's VLM judge
  names the concrete physics or state mismatch, and the next prompt states the correct state positively. This is
  PhyT2V's structure. It matches rideo's own finding for frames: a new seed alone repeated the mistake, while a redraw
  told what to correct did better ([first-pass.md](../../docs/design/first-pass.md)).
- Do not expect a generic "make it physically plausible" rewrite to help. Physis-Lang's Self-Refinement baseline
  scored below the plain Wan2.1 baseline, and Segmind saw `prompt_extend` add detail rather than intent.
- Since visual realism does not predict physics (Physics-IQ), the take gate must check prop states and object
  permanence explicitly ("is the kite still held at the end? is there a second kite?"), not overall look.
- More conditioning helps (Physics-IQ multiframe > i2v). Within wan3.0 the levers are a last frame (section 2), or
  extending from a previous take via `reference_video`, which gives up the first frame.

### Gaps
- No published Physics-IQ, VideoPhy-2, PhyGenBench or VBench-2.0 scores for Wan 2.5, 2.6, 2.7 or 3.0 were found, and
  VBench-2.0's evaluated set did not include Wan.
- PhyGenBench's own paper and per-category results were not retrieved.
- The prompting practices behind Physics-IQ Verified's gains were not verified in its full text.
- Training-based physics methods (LoRA, adapters, distillation on Wan2.1) were left out as not API-applicable. Their
  reported gains, seen only in a mixed-up ResearchGate excerpt, are unverified.
