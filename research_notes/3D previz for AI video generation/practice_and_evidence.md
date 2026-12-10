# 3D previz for AI video generation: practice and evidence (as of 2026-12-10)

Scope note for the report writer: our own measurements (one scene of a 5-minute cartoon film with two panda characters) are the context. Storyboard frames drawn on previz images scored 6.0–6.3, against 6.5 without previz and 6.7 drawn as one sheet. Wan 3.0 Prime re-rendering the clay/colour previz video from character references scored 4.7, against 5.8 for image-to-video from frames drawn without previz. A fix round moved the scene from 5.8 to 5.0 with only 1 of 7 shots changed. Earlier, monkeys staged with toddler-sized humanoid proxies walked upright, and dog proxies came out as dogs. The literature below lines up closely with these results. Where a claim comes only from a search-result snippet or a third-party host rather than a fetched primary page, it is marked "(snippet)" or "(third-party)".

## Q1. Measured comparisons: previz/3D-guided generation vs plain text/image-to-video, and VLM-as-judge reliability

### Takeaway
Only one benchmark tests 2026 hosted models with and without an animated 3D blockout: ProxyGenBench (Nov 2026), which covers Seedance 2.5/2.0, Kling 4.0, Wan 3.0 and MiniMax H3. It finds that proxies help *structure*: action order, cross-shot spatial consistency, multi-view geometry, and a 70% VLM preference. It reports no proxy gain for identity, appearance or aesthetics. Richer proxies raised structural adherence but lowered "completion" for all five models. Adding character images on top of a proxy lowered strict scores for all five. Across research papers, denser or stronger structural control keeps trading away visual quality and natural motion (Cosmos-Transfer1, VideoFrom3D, KeyFrame-Compass, Animate-X). VLM judges are stable when averaged over many items. Per item they are noisy and order-biased, so a scene-level move under about 1 point from a single review run is weak evidence.

### Cited Findings

#### Proxy-guided vs no-proxy generation on hosted 2026 models (ProxyGenBench)
- Benchmark design: 312 cases from 60 scenes, with "animated 3D blockouts" that fix layout, motion, camera and event order but not the final look. Five generators were scored with case-specific checklists. — [ProxyGenBench abstract](https://arxiv.org/abs/2611.34457) (snippet)
- Models were Seedance-2.5, Kling-4.0, Wan-3.0, Seedance-2.0 and MiniMax-H3, at 720p with 15-second videos. "The proxy is supplied directly as a reference video", and the prompt limits its role: "Use the attached proxy reference video only for motion, camera placement and timing." — [ProxyGenBench full text](https://arxiv.org/html/2611.34457v1)
- Proxy levels: Pr0 "Blockout" uses "coarse coloured primitives". Pr1 adds jointed figures and legible props. Pr2 "remains untextured but provides clearer geometry and more faithful motion". "Stable role colours identify characters and salient objects within the proxies." — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- Proxy vs no proxy, on matched subsets:
  - Action-transition score rose from 0.894 to 1.000 (22 pairs / 8 scenes).
  - Cross-shot spatial consistency rose from 0.833 to 0.952 (14 / 5).
  - MEt3R multi-view inconsistency fell from 0.464 to 0.337 (lower is better; 17 / 10).
  - VLM preference with both presentation orders combined: the proxy won 35 of 50 pairs (70%), lost 0, and 15 were ties or depended on order. In the primary order alone it was 40 wins and 8 losses.
  — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- The paper reports no proxy-vs-no-proxy gain for identity, appearance or aesthetics. Absolute averages were identity matching 0.897, cross-shot identity consistency 0.909 and action–object binding 0.636. There is no aesthetic metric. — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- Proxy fidelity ladder (31 shared scenes):
  - From Pr0 to Pr2, "Preserve" rose 1.1–6.7 points and "Complete" fell 4.8–7.9 points, for all five models.
  - The coarsest proxy (Pr0) had the highest or tied-highest average for every model. Examples: Wan-3.0 0.675 (Pr0) vs 0.647 (Pr2); Kling-4.0 0.710 vs 0.689; Seedance-2.0 0.678 vs 0.638; Seedance-2.5 0.711 vs 0.711.
  — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- More detailed text (T0→T2) raised Strict scores for all five models at Pr0. Examples: Wan-3.0 0.348→0.425, Kling-4.0 0.394→0.437, Seedance-2.5 0.434→0.458. — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- Adding reference images to proxy + text lowered Strict for all five models:
  - Wan-3.0 0.438→0.352
  - Kling-4.0 0.449→0.347
  - Seedance-2.0 0.431→0.265
  - Seedance-2.5 0.454→0.391
  - MiniMax-H3 0.392→0.290
  Adding audio also lowered it. The paper warns that scores from different case sets or checklists should not be read as isolated modality effects. — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- On 12 cases using real studio 3D assets, structure was preserved but binding failed: Preserve was 0.848–0.962 while Bind was 0.182–0.500. Wan-3.0 had the highest Strict score there (0.564). — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- Only 7.2–17.4% of outputs passed all 12 critical Preserve checks (no-audio group). The leaders Seedance-2.5 and Kling-4.0 passed all of them in only 14.0% and 15.0% of outputs. — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)

#### Research: structural-control strength vs visual quality
- Cosmos-Transfer1 (NVIDIA, 2025), single-control results on TransferBench:
  - Blur/vis control: SSIM 0.96, quality 5.94, diversity 0.19.
  - Edge: quality 5.48.
  - Depth: quality 6.51, diversity 0.39.
  - Segmentation: quality 6.30, diversity 0.42.
  - All four at weight 0.25: quality 8.54.
  The authors write: "Depth and Segmentation controls, which offer sparser structural guidance, allow for greater output variability." Raising the foreground vis-control weight raised foreground alignment with Pearson r = 0.93. — [Cosmos-Transfer1](https://arxiv.org/html/2503.14492v2)
- VideoFrom3D (SIGGRAPH Asia 2025) builds video from coarse 3D geometry, a camera path and a style image.
  - The depth-conditioned video baselines matched the geometry well: PSNR-D 20.70 for Depth-I2V and 18.85 for VACE. Their quality was lower: MUSIQ 65.2/65.3 and CLIP aesthetic 6.14/6.19.
  - The authors' method makes anchor frames with an image model and fills between them with a video model. It scored PSNR-D 19.75, MUSIQ 68.6 and CLIP aesthetic 6.73.
  - Authors: "Depth-I2V and VACE generally produce low-quality results with insufficient details", and "video diffusion models are fundamentally limited in handling complex scenes compared to image diffusion models."
  — [VideoFrom3D](https://arxiv.org/html/2509.17985v1)
- VideoFrom3D, more detail:
  - In text-only tests, an image model beat video models on quality: SD3 MUSIQ 67.04 vs CogVideoX-5B 58.20.
  - The authors simulated structure edges from depth because the 3D model's edges "contain no appearance information, such as texture".
  - Canny edges on coarse geometry gave "visually monotonous results".
  — [VideoFrom3D](https://arxiv.org/html/2509.17985v1)
- KeyFrame-Compass (July 2026; 386 samples, 9 systems):
  - "Current models exhibit a clear trade-off between faithful keyframe execution and natural video synthesis", and "No evaluated system performs best on both axes."
  - LTX-2.3 had keyframe fidelity 0.855 but video quality 0.557. Gemini-Omni-Flash had video quality 0.861 but keyframe fidelity 0.483. Seedance 2.0 was best overall at 0.807.
  — [KeyFrame-Compass](https://arxiv.org/html/2607.14202v1)
- KeyFrame-Compass, more detail:
  - Instruction adherence fell as keyframes were added: 0.849 at 3, 0.818 at 6, 0.756 at 9–12. Video-modality adherence fell 0.861 → 0.799 → 0.682.
  - Segment-specific prompts lowered video-modality adherence for all four proprietary models by 0.060–0.260; Wan2.7-I2V dropped from 0.783 to 0.523.
  - Explicit camera-motion descriptions "rarely yield genuine one-take continuity."
  — [KeyFrame-Compass](https://arxiv.org/html/2607.14202v1)
- Storyboard grids as video input: four open-source models fed a grid hit keyframes only 0.190–0.273 of the time, often rendering "the grid as one static picture". Wan2.7-I2V (grid-only) reached 0.614/0.606, and LTX-2.3 with separate images reached 0.967/0.979. — [KeyFrame-Compass](https://arxiv.org/html/2607.14202v1)
- Animate-X (ICLR 2025) drove anthropomorphic characters with mismatched human poses (poses rescaled to random human bodies). The baselines degraded: MimicMotion PSNR* fell from 12.66 to 10.18 and FVD rose from 1368.83 to 2250.13. In the user study, Animate-X preserved identity 98.5% of the time vs 14.8–60.4% for baselines (10 participants). — [Animate-X](https://arxiv.org/html/2410.10306v2)
- PrevizWhiz (CHI '26) studied 10 film/creative professionals using a rough-3D → ComfyUI (Wan 2.1 / VACE 1.3B) previz tool.
  - Median rating 3 (IQR 0.5) for "outputs matched imagination", 4 for "outputs made sense", and 5 for perceived speed vs traditional methods.
  - 7 of 10 preferred the "Faithful" resemblance level. Nobody is reported choosing "Strict".
  — [PrevizWhiz](https://arxiv.org/html/2602.03838v1)
- LooseControlVideo (June 2026) uses sparse oriented 3D boxes as blocking proxies on Wan 2.2. It reports 1.2–3× lower trajectory error, ~2× better rigid-motion consistency and 1.5–2× better occlusion accuracy than layout-conditioned models. It argues that depth conditioning needs "dense, frame-accurate guidance" that is "labor-intensive to author". There is no user study. — [LooseControlVideo](https://arxiv.org/abs/2606.19495)
- AC3D says earlier 3D camera-control methods give imprecise control and "often hurt synthesis quality" — [AC3D](https://www.arxiv.org/pdf/2411.18673) (snippet)

#### VLM-as-judge reliability and noise for video
- KeyFrame-Compass judge stability (judge: Gemini 3.1 Pro):
  - Five repeated runs over 115 samples gave aggregated means of 0.6713 ± 0.0011 (video quality), 0.7448 ± 0.0010 (coherence) and 0.7173 ± 0.0014 (instruction adherence). Per-item agreement was not reported.
  - Scores at 8 vs 4 vs 2 fps "vary only slightly".
  - Pairwise agreement with humans was 0.729–0.840; AV coordination was lowest.
  - Model-level Spearman ρ with n = 5 models was 0.70–1.00, with p = 0.017–0.233.
  — [KeyFrame-Compass](https://arxiv.org/html/2607.14202v1)
- ProxyGenBench judge reliability (Gemini-3.1-Pro at temperature 0, checklist-based):
  - A human audit of 3,199 criterion judgments found 92.9% accuracy.
  - Accuracy was lower when the judge flagged a failure: 88.5% overall and 84.0% for Bind, down to 0.714 for one Bind capability.
  - Position bias: in one presentation order the proxy lost 8 pairs, but with both orders combined it lost 0. 15 of 50 pairs (30%) were tied or depended on order.
  — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- WorldJen: re-running per-model means twice showed no significant change; for example, Veo 3.1 Fast scored 4.320 then 4.325. Human annotators agreed with each other only 66.9% of the time on pairwise choices. The authors argue that low-resolution evaluators "overlook failures that unfold over time." — [WorldJen](https://arxiv.org/abs/2605.03475)
- Rating Roulette (2025, text judges; 3 runs at temperature 0.6):
  - Intra-judge Krippendorff α ranged 0.27–0.79, well below the 0.8 bar on MT-Bench.
  - Qwen 3 gave the same MT-Bench verdict on all 3 runs for only 61.3% of items.
  - A majority vote over 3 runs improved accuracy by 1.2–2.5 points. Temperature 0 slightly hurt accuracy (−0.2 to −0.7).
  — [Rating Roulette](https://arxiv.org/html/2510.27106)
- Other text-judge reliability figures:
  - Claude Haiku 4.5 re-run three times at temperature 0 gave ICC(3,1) = 0.977, about 94% identical scores and a mean per-item SD of 0.09 — [Overtrained, Not Misaligned](https://arxiv.org/pdf/2605.12199) (snippet)
  - Earlier test–retest work cited in a 21-judge study found >95% identical verdicts at temperature 0 and about 70% at temperature 1 — [Reliability without Validity](https://arxiv.org/pdf/2606.19544) (snippet)
- Weak VLM judges give unreliable evaluations, and pooling several judges does not fix this when some are unreliable — [Liu & Zhang, ICLR 2025](https://arxiv.org/abs/2503.05977v1) (snippet). Three VLM judges agreed 91–93% (κ 0.81–0.86) on binary labels and 84–85% with humans — [Residual Guidance appendix](https://arxiv.org/pdf/2611.32820) (snippet). Text-only judges trail judges that see the video — [VideoJudge](https://arxiv.org/abs/2509.21451) (snippet).

### Inferences
- Our results fit the published pattern. Previz improves what a reviewer of structure would reward: blocking, camera, event order and continuity. It costs what our scene review weights heavily: look, character identity, natural acting. ProxyGenBench's "Preserve up, Complete down" and "add images → Strict down" are the benchmark versions of our 4.7 vs 5.8 and our 6.0–6.3 vs 6.5.
- No study compares our exact two routes, so absolute numbers do not transfer. Those routes are (a) previz → still keyframes → image-to-video and (b) clean drawn keyframes → image-to-video. ProxyGenBench's no-proxy baseline is reference-to-video with text, not image-to-video from approved frames.
- Judge noise: published stability holds for means over 100+ items. Our decisions rest on 7 shots, one run and three frames per shot. A 0.8-point drop with 1 of 7 shots changed is consistent with per-item noise of the size seen in Rating Roulette (about 39% of MT-Bench items changed verdict at least once across 3 runs for Qwen 3, a text judge) and ProxyGenBench (30% order-dependent pairs).
- Practical judge protocol supported by these sources:
  - Repeat the review 3–5 times and aggregate.
  - Compare shots pairwise in both orders.
  - Use binary checklist items with evidence and timestamps, as ProxyGenBench and KeyFrame-Compass do.
  - Report a "strict/joint" measure, not only a mean.
  - Sample more than first/mid/last frames when motion quality is in question.

### Gaps
- No published per-video test–retest variance for a VLM scoring generated video on a 1–10 scale; papers report aggregate means or pairwise agreement only. We would need to measure our own judge's SD on an unchanged scene.
- No study measures previz-guided generation for stylized, non-human (animal) cartoon characters specifically.
- ProxyGenBench's first 100k characters were read and the appendix was scanned. Its prompt templates beyond the one quoted, and its proxy-authoring details (Blender scripts, colour palettes), were not visible.
- No sources were found comparing "one-sheet" storyboard generation with per-frame generation on quality ratings. The 6.7 one-sheet result has only practitioner-practice support (see Q3).

## Q2. Failure modes of low-fidelity previz and how practitioners mitigate them

### Takeaway
Every failure we saw is documented somewhere:
- Untextured or clay look carrying over, because edit modes keep whatever the prompt does not change and dense controls copy appearance.
- Proxy body plans overriding the character design: human poses add human traits and stretch a panda's legs, and depth keeps the silhouette.
- Stiff or "rigid" motion copied from crude animation.
- Identity mis-binding even when structure is followed.
- Over-constraint that lowers naturalness.

The mitigations that have evidence behind them:
- Use coarse, abstract proxies and restrict them in the prompt to motion, camera and timing.
- Put appearance into detailed text and stylized stills, not into proxy pixels.
- Prefer sparse controls (depth/segmentation/boxes) at moderate strength over dense ones (RGB/edges).
- Match or retarget proportions for pose-driven motion.
- Restyle stills first, then animate.

### Cited Findings

#### Clay/untextured look and proxy colours leaking into the output
- Wan 3.0's editing mode keeps what you don't mention: "Parts not specified for modification remain unchanged." Its example style edits include "Convert the overall visual style (e.g., clay, ink-wash) or adjust lighting." A reference video is described as a way to "replicate its camera movements or action choreography." — [Alibaba Model Studio Wan 3.0 guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- Seedance 2.0 editing defaults the same way: "Parts not mentioned remain unchanged by default." The guide advises "it is recommended to first convert the reference image into the target style before generating the video." — [BytePlus Seedance 2.0 prompt guide](https://docs.byteplus.com/docs/en/modelark/seedance-2-0-prompt-guide.md)
- The Seedance guide's only mention of a 3D render is an example prompt to "Convert the video into a white 3D model", with "no color, no texture, and no shadows". It is offered as a stop-gap ("Fundamental optimization will be carried out later through model iterations"), and its exact purpose is unclear from the page. — [BytePlus Seedance 2.0 prompt guide](https://docs.byteplus.com/docs/en/modelark/seedance-2-0-prompt-guide.md)
- Luma Ray3 Modify:
  - The low-strength "Adhere" end is "ideal for subtle changes like retexturing, relighting or recoloring". "Reimagine" allows "more stylized, abstract, or non-human character transformations".
  - At the highest Reimagine levels the model "blurs those edges and shapes", giving "a loose, blurry interpretation of the scene", and it "may infer camera movement based on the subject's pose".
  — [Luma Ray3 Modify guide](https://lumalabs.ai/learning-hub/ray3-modify-user-guide)
- Detailed proxies "can carry proxy artifacts into the final video instead of correcting them". The paper also warns of "low-fidelity geometry and motion that may mislead the generator". A drop in its "Proxy Abstraction" capability reflects difficulty "distinguishing useful structural guidance from proxy-specific details that should be refined". — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- Dense controls (blur/vis, edge) give the tightest structure but the lowest quality: 5.94 and 5.48, vs 6.51 for depth and 8.54 for all four controls mixed. — [Cosmos-Transfer1](https://arxiv.org/html/2503.14492v2)
- Depth-conditioned video models on coarse geometry give "low-quality results with insufficient details". Canny edges from coarse geometry give "visually monotonous results". — [VideoFrom3D](https://arxiv.org/html/2509.17985v1)
- Colour-coded role figures: ProxyGenBench deliberately uses "stable role colours" in Pr0/Pr1 proxies together with the role-limiting prompt, but it does not measure colour leakage. — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)

#### Proxy silhouettes and body plans overriding character identity or species
- Pose-driven models trained on human dance video "introduce unrelated human characteristics". Identity and motion "conflicting goals" are resolved in favour of motion ("motion control often prevails"). Without Animate-X's implicit pose indicator, "human-like hands" appear. Without its explicit pose indicator, the model "forcibly stretches the legs to match the length of the legs in the pose image" (a panda example). — [Animate-X](https://arxiv.org/html/2410.10306v2)
- Wan-Animate's training data is human-centric, and non-humanoid characters are listed as future work — [Emergent Mind summary of Wan-Animate](https://www.emergentmind.com/papers/2509.14055) (snippet)
- Wan-Animate practitioner notes:
  - To stop faces appearing on non-human characters: "When im doing non human character dance or whatever, I always put in negative prompt - human".
  - SCAIL "adopts the shape of the mouth and nose from the driving animation too much". Identity "is much better if you paint over faces in your driving video".
  — [wanx-troopers community notes](https://wanx-troopers.github.io/wan-animates.html)
- Kling Motion Control guidance:
  - "Character proportions should match the reference motion. Avoid driving half-body characters with full-body motions."
  - It supports "humans, humanoid animals, some pure animals, and humanoid body proportion characters".
  - For the driving video: "Use real person actions. Some stylized characters with humanoid body proportions may work."
  — [Vercel AI Gateway Kling motion-control docs](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control)
- Moonvalley Marey pose transfer is restricted to human performances on fal — [fal Marey pose transfer](https://fal.ai/models/moonvalley/marey/pose-transfer) (snippet)
- A depth map keeps edits inside the original silhouette; for example, swapping a bikini for a flowing dress tends to fail — [r/StableDiffusion VACE 14B thread (mirror)](https://redlib.ssps.io/r/StableDiffusion/comments/1kngs4j/vace_14b_is_phenomenal/msibmyo/?context=3) (snippet)
- Following the structure does not mean binding the right identity: "strong structural adherence can coexist with incorrect condition binding", and "Some generated videos swap face identities while retaining the original clothing assignments." — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)

#### Stiff "puppet" motion from crude animation
- In PrevizWhiz's walkthrough, motion "isn't believable" after rough prompting, so the user adds an external skeleton video. Coarse paths were "good enough" for pacing, but gestures and expressions needed finer control. Participant P7: animators "over-exaggerate movements to make it look purposeful." — [PrevizWhiz](https://arxiv.org/html/2602.03838v1)
- Detailed proxies "may also contain rigid poses, awkward contacts, or unnatural motion". In one case the rigid-motion correction scored only 0.75 even though event order passed. — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- Kling Motion Control: "Avoid overly fast actions." For complex or fast motion, "results may be shorter than the uploaded video duration", and at least 3 s of usable continuous motion is required. — [Vercel Kling docs](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control)

#### Proportion mismatch between proxy and character design
- On Animate-X's mismatched-pose test, removing its explicit pose indicator worsened FVD from 703.87 to 948.25. "Pose Realignment contributes the most", and removing arm/leg rescaling gave the lowest PSNR* of the rescale ablations (13.04). — [Animate-X](https://arxiv.org/html/2410.10306v2)
- Practitioners chain SCAIL before Wan Animate because it "helps if character proportions very different from original video". With One-to-All, "Reference fidelity suffers greatly from misaligned pose". — [wanx-troopers](https://wanx-troopers.github.io/wan-animates.html)

#### Over-constrained compositions and control strength
- PrevizWhiz's resemblance levels:
  - Strict = 5 of 20 steps skipped, ControlNet 0.7.
  - Faithful = 1 step skipped, ControlNet 0.7.
  - Flexible = 0 skipped, ControlNet 0.7.
  - Loose = depth ControlNet 0.3.
  7 of 10 professionals chose Faithful, 3 chose Flexible or Loose, and none is reported choosing Strict. The authors note the settings depend on how rough the 3D scaffold is. — [PrevizWhiz](https://arxiv.org/html/2602.03838v1)
- With VACE, high strength holds the subject but "will be unable to appreciably change the color of her dress"; low strength allows larger changes but likeness drifts. "LoRA training remains necessary for unique or stylized character designs." — [Runpod: dos and don'ts of VACE](https://www.runpod.io/blog/the-dos-and-donts-of-vace)
- Keyframe fidelity vs natural motion trade off against each other, and adherence drops as keyframes are added — [KeyFrame-Compass](https://arxiv.org/html/2607.14202v1). Richer proxies raise Preserve and lower Complete — [ProxyGenBench](https://arxiv.org/html/2611.34457v1).

#### Camera issues
- Runway's previs guidance: "Exact spatial continuity between shots does not survive." "Treat AI camera work as a statement of intent, not a rig plan." "Numbers pulled off a generated frame describe a camera that never existed." — [Runway AI previs guide](https://runway.com/resources/ai-previs)
- In ProxyGenBench, a dolly-only camera case "improves Preserve by 0.200 while Bind decreases by 0.400." — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- Driving clips for Kling Motion Control should be "a single continuous shot with character always visible. Avoid cuts or camera movements." — [Vercel Kling docs](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control)

#### Mitigations with evidence or documented practice
- Limit the proxy to structure in the prompt: "Use the attached proxy reference video only for motion, camera placement and timing." — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- Use coarse proxies and rich text: Pr0 primitives gave the best average, and detailed text raised Strict for all models — [ProxyGenBench](https://arxiv.org/html/2611.34457v1). Sparse 3D boxes worked for blocking without frame-accurate dense guidance — [LooseControlVideo](https://arxiv.org/abs/2606.19495).
- Prefer sparse controls, or weight them by region: depth and segmentation give more freedom and better quality, and dense controls can be confined to regions that must match exactly. Placing vis/edge only on the foreground raised foreground fidelity while depth/segmentation on the background kept diversity. — [Cosmos-Transfer1](https://arxiv.org/html/2503.14492v2)
- Restyle stills, then animate:
  - Seedance's guide says to convert reference images to the target style before generating video — [BytePlus guide](https://docs.byteplus.com/docs/en/modelark/seedance-2-0-prompt-guide.md).
  - VideoFrom3D makes anchor frames with an image model and lets the video model only fill between them — [VideoFrom3D](https://arxiv.org/html/2509.17985v1).
  - PrevizWhiz checks the look at frame level before generating video — [PrevizWhiz](https://arxiv.org/html/2602.03838v1).
- Match or retarget proportions: pose rescaling and realignment ([Animate-X](https://arxiv.org/html/2410.10306v2)), SCAIL retargeting ([wanx-troopers](https://wanx-troopers.github.io/wan-animates.html)), and Kling's "proportions should match" ([Vercel](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control)).
- Keep driving clips short and single-shot. Seedance reference clips: one shot, 3–8 s, H.264, no jump cuts — [apidog guide](https://apidog.com/blog/use-seedance-2-0-reference-video) (third-party). Kling: 3–10 s with image orientation — [Vercel](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control).

### Inferences
- The upright monkeys and the dog proxies that stayed dogs are the documented "body-plan prior". Whatever silhouette and limb lengths the control carries tend to win over the character design, and "motion control often prevails" over identity. A toddler-sized humanoid proxy therefore asks for a bipedal child-like gait. Proxies must share the character's body plan and proportions, or be abstract enough (boxes, coloured primitives) that they carry no species.
- The 4.7 for Wan 3.0 Prime re-rendering the clay/colour previz probably stacks three documented effects:
  1. If the previz went in as an edit base, edit semantics keep unmentioned appearance ("parts not specified… remain unchanged"). As a reference video it is meant for camera and choreography, not appearance.
  2. Adding character images on top of a proxy lowered Strict for every model in ProxyGenBench.
  3. Reference mode cannot also take an exact first frame on Wan 3.0 (see Q5), so it loses the image-to-video advantage of animating an approved, on-model frame.
- Things to stop doing, based on this evidence:
  - Sending RGB clay or colour renders as the pixels to be re-rendered.
  - Using humanoid stand-ins for animals.
  - Making proxies more detailed while their motion stays stiff.
  - Stacking many identity images on a proxy video.
  - Using dense edge/RGB controls from coarse geometry.
- Colour-coded figures: no evidence of leakage when the proxy is only a motion/camera reference and the prompt says so. In edit or high-adherence modes, colour should be expected to carry over, because those modes keep unmentioned attributes. This is a mechanism inference; no measurement was found.

### Gaps
- No source measures how much "clay look" or proxy-colour carry-over occurs as a function of control strength or mode on hosted APIs. ProxyGenBench does not score appearance leakage.
- No source discusses cameras passing through proxy geometry. Runway's caution about "statement of intent" camera work is the closest.
- No study tests quadruped or animal proxies driving cartoon animal characters in hosted models. Evidence on non-human characters comes from Animate-X (human pose → anthropomorphic characters) and anecdotes.

## Q3. Where previz adds the most value, the stage it should enter, and studio practice with timings

### Takeaway
Evidence and vendor or practitioner guidance agree on where previz pays off:
1. As a planning and structural spec for humans and for prompts: blocking, camera, timing, cross-shot continuity. This is where ProxyGenBench's measured gains are.
2. As composition guidance for still keyframes, which are then restyled and identity-locked as images and animated with image-to-video. This is VideoFrom3D's best-performing design and Runway's "approved frame becomes the frame a video model animates".
3. As a driving or reference video only for shots where motion or camera is the hard part, with a body-plan-matched proxy and a role-limiting prompt.

Dense control maps from crude geometry trade quality for structure. No named animation studio has published a measured 3D-previz → hosted-video pipeline; documented production practice is mostly storyboard/stills → image-to-video with locked references.

### Cited Findings
- Runway's previs guide orders the work this way:
  - "start with AI previs to find the story and the shape of a scene", and move physically demanding shots "into a traditional or technical previs pipeline".
  - Models have "no persistent 3D space to block within", but "will typically hold blocking rendered from geometry you built".
  - Workflow: "Generate reference frames or storyboard panels", "lock references before generating volume, not after", then "Generate rough motion clips". In fully generative pipelines, "the frame you approve becomes the frame a video model animates."
  — [Runway AI previs guide](https://runway.com/resources/ai-previs)
- Runway case timings (customer-reported, vendor page):
  - Tool's Under Armour campaign took "four weeks" vs "a typical five to six weeks"; the guide says that pipeline also used CG and licensed footage.
  - An unnamed independent studio's animatics are "80% generative video".
  - *Life After People* (Eggplant) reports "roughly a month of post time saved".
  — [Runway AI previs guide](https://runway.com/resources/ai-previs)
- PrevizWhiz (CHI '26) locks blocking in 3D, checks the look on frames at a chosen resemblance level, and adds control video only where coarse motion falls short (gestures, expressions, multi-person interaction). Participant P3 found rough previews adequate for internal teams, while external audiences need polish. P9: "Even saving around 10% makes this approach worthwhile." Each clip took about 1 minute on an RTX 5090 with 1.3B models. — [PrevizWhiz](https://arxiv.org/html/2602.03838v1)
- VideoFrom3D: image-model anchor views from coarse geometry plus video in-betweening beat depth-conditioned video generation (VACE / Depth-I2V) on quality metrics while keeping close geometric adherence (see Q1 numbers) — [VideoFrom3D](https://arxiv.org/html/2509.17985v1)
- ProxyGenBench's measured proxy value is in structure: action transitions, cross-shot spatial consistency, multi-view consistency. Coarser proxies scored best overall. — [ProxyGenBench](https://arxiv.org/html/2611.34457v1)
- Open-source Blender pipeline: the "Blender to ComfyUI AI Renderer 2.0" workflow feeds Blender depth/outline/pose passes into Wan 2.1 VACE 14B. It offers a quick stills route for look development and keyframe checks, and advises matching fps and frame count to the Blender export. — [RunComfy workflow page](https://www.runcomfy.com/comfyui-workflows/blender-to-comfyui-ai-renderer-2-0-workflow-cinematic-video-output) (snippet)
- Unreal: an Epic deck treats video diffusion as one render stage under Unreal's control and names controllability over direction, retakes and animation as the hurdle for professional work — [Epic/Stanford CS148 deck](https://web.stanford.edu/class/cs148/materials/Teaching_LLMs_to_Speak_Unreal.pdf) (snippet). A vendor Unreal plugin (PrepAI) exports depth/normal/segmentation/line passes for ControlNet and video-to-video — [Fab listing](https://www.fab.com/listings/ce12b0f5-f144-46cd-8c91-f05133c68603) (snippet; vendor).
- Intangible (founded by Pixar/Apple alumni) sells a browser 3D scene composer that outputs stills and video through Luma, Kling or Seedance. It claims interactive 3D makes models "more precise with less prompting". These are vendor claims with no quality comparisons published. — [Fast Company](https://www.fastcompany.com/91365240/these-pixar-and-apple-alums-want-to-change-the-way-you-create-generative-ai-video), [Intangible film page](https://www.intangible.ai/industries/film) (snippet)
- *Critterz* (OpenAI-backed animated feature, 2025 reporting): artists' sketches go through GPT-5 and image models to make storyboards and frames, with human voice actors. No 3D previz stage is reported. — [Cartoon Brew](https://www.cartoonbrew.com/feature-film/critterz-ai-feature-openai-cannes-254237.html) (snippet), [No Film School](https://nofilmschool.com/openai-is-making-a-feature-length-animated-movie) (snippet)
- One-sheet storyboards are a common practitioner pattern: "3×3 cinematic storyboard contact sheet from one input image" prompts that keep identity, clothing and lighting constant, and ComfyUI contact-sheet templates that re-render a chosen cell at higher fidelity — [YouMind prompt](https://youmind.com/prompts/33-cinematic-storyboard-contact-sheet-from-one-input-image-724), [ComfyUI 3x3 Contact Sheet](https://comfy.org/workflows/6c3fa01b5d73-6c3fa01b5d73/) (snippet). Passing a grid directly to a *video* model is poorly handled (Q1, KeyFrame-Compass).
- Kling's own docs place motion transfer at the "still character image + reference clip" stage: an approved character still is animated by a driving clip — [Vercel Kling docs](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control)

### Inferences
- Recommended entry points, from the evidence:
  - **(a) Always**: use previz as the blocking, camera and continuity spec, and as text. Feed derived facts into prompts (who is where, eyelines, screen direction, timing). ProxyGenBench shows detailed text helps every model.
  - **(b) Default for character shots**: use previz only as a *composition guide* for still keyframes. Use sparse signals such as depth or pose at moderate strength, or simply a layout reference for an image model. Lock identity and style on the still, check it, then animate with image-to-video from the approved frame.
  - **(c) Selectively**: use the previz as a motion/camera *reference video* only where the motion is the point (a dolly, a crossing, choreography) and the proxy shares the character's body plan. Use a role-limiting prompt, no exact first frame on Wan/Seedance, and few image references.
  - **(d) Avoid**: re-rendering the RGB previz through edit or V2V modes, and dense edge/RGB control from untextured geometry.
- Our "one sheet" storyboard scoring best (6.7) fits practitioner contact-sheet practice for consistency in *image* generation. Previz-traced frames scoring lower fits the over-constraint and appearance-carry-over evidence.

### Gaps
- I found no named animation studio publicly documenting a 3D-previz → hosted video model pipeline with measured outcomes or per-shot timings. This includes fxguide, befores & afters and Cartoon Brew searches; those outlets returned nothing on this. Unreal virtual-production teams' use of generative video at this stage is undocumented in public sources found.
- No quantitative study of "previz → still → image-to-video" vs "previz → V2V" on the same shots.

## Q4. Cost and speed

### Takeaway
On hosted APIs, video-conditioned generation typically costs about the same to about 2× image-to-video per output second. Most vendors also bill input-video seconds (Wan 3.0, Kling 4.0, Seedance via tokens), and extra failed iterations dominate total cost. Local VACE-class runs take minutes per 5 s at 480p and tens of minutes at 720p–1080p. Published keep rates range from about 1 in 3–4 (vendor, 2026) to 1 in 300 (Sora short, 2024).

### Cited Findings

#### Per-second API prices (verify before budgeting; most are hosts' list prices)

| Model / mode | 720p price | Input video billed? | Source |
|---|---|---|---|
| Wan 3.0 image-to-video (fal) | $0.10/s ($0.05 at 480p, $0.20 at 1080p) | n/a | [fal Wan 3.0 I2V](https://fal.ai/models/alibaba/wan-3.0/image-to-video/llms.txt) |
| Wan 3.0 Prime reference-to-video (fal) | $0.14/s ($0.068 at 480p, $0.28 at 1080p) | Yes: "Input video duration is billed in addition to output duration" | [fal Wan 3.0 Prime R2V](https://fal.ai/models/alibaba/wan-3.0-prime/reference-to-video/llms.txt) |
| Wan 3.0 Prime video-edit (WaveSpeed) | $0.126/s | Yes: input + output seconds (5 s input + 10 s output at 720p = $1.89) | [WaveSpeed Wan 3.0 Prime video-edit](https://wavespeed.ai/models/alibaba/wan-3.0-prime/video-edit/llms.txt) |
| Kling 3.0 with audio | 0.9 units = $0.126/s ($0.168 at 1080p) | No (output seconds) | [Kling official pricing](https://kling.ai/document-api/pricing/base/video.md) |
| Kling 3.0 Motion Control | $0.126/s ($0.168 at 1080p) | No (output seconds) | [Kling official pricing](https://kling.ai/document-api/pricing/base/video.md) |
| Kling 3.0 Omni with reference video | $0.126/s | No (output seconds) | [Kling official pricing](https://kling.ai/document-api/pricing/base/video.md) |
| Kling 3.0 Omni, no reference video, no audio | $0.084/s | n/a | [Kling official pricing](https://kling.ai/document-api/pricing/base/video.md) |
| Kling 4.0, no input video | $0.157/s | n/a | [Kling official pricing](https://kling.ai/document-api/pricing/base/video.md) |
| Kling 4.0, input video no longer than output | $0.094/s × 2 × output seconds (≈ $0.188 per output second) | Yes | [Kling official pricing](https://kling.ai/document-api/pricing/base/video.md) |
| Seedance 2.0 (official, per token) | $8.40/M tokens at 480p/720p without video; $5.16/M with video | Reference seconds add tokens | [ByteDance Seedance enterprise API](https://seed.bytedance.com/en/seedance-enterprise/api) (snippet) |
| Seedance 2.0 Mini 720p (third-party example) | 5.06 s reference + 10 s output = $0.345, vs $0.38 without the reference | Yes | [Unifically](https://unifically.com/vi/blogs/seedance-2.0) (snippet) |
| Runway Aleph 2 | ~28 credits/s ≈ $0.28/s (140 credits per 5 s; credits $0.01 on the API) | — | [Orb pricing atlas](https://www.withorb.com/pricing-atlas/runway) (snippet, third-party; no official Aleph row found) |
| Luma Ray3 Modify | ~840 credits per 5 s, ~1,680 per 10 s (FAQ dated 2025-12-16) | — | [Luma Ray3 Modify FAQ](https://lumalabs.ai/learning-hub/ray3-modify-faqs) (snippet) |
| Moonvalley Marey motion/pose transfer | $2.00 per clip on fal | — | [fal Marey](https://fal.ai/models/moonvalley/marey/pose-transfer) (snippet) |

- Wan 3.0's prompt expansion: "Disabling it can save roughly 20-60 seconds of latency but is likely to degrade generation quality." — [fal Wan 3.0 Prime R2V](https://fal.ai/models/alibaba/wan-3.0-prime/reference-to-video/llms.txt)

#### Latency and local compute
- Kling Motion Control: "Video generation can take several minutes. Set pollTimeoutMs to at least 10 minutes." — [Vercel Kling docs](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control)
- Gemini Omni Flash jobs "can run longer than a minute" — [Gemini Omni docs](https://aistudio.google.com/docs/omni.md.txt)
- Wan VACE 1.3B: a 5-second 480p video takes "about 4 minutes on RTX 4090"; about 16 minutes at 720×1280 (30 steps); about 64 minutes at 1080×1920. The 14B model "frequently requires 48GB or more VRAM". — [Runpod VACE guide](https://www.runpod.io/blog/the-dos-and-donts-of-vace)
- Other local timings:
  - PrevizWhiz: about 1 minute per clip, 1.3B models on an RTX 5090 — [PrevizWhiz](https://arxiv.org/html/2602.03838v1)
  - VideoFrom3D: 197 s per trajectory on an A100, plus 27 min LoRA training per style — [VideoFrom3D](https://arxiv.org/html/2509.17985v1)
  - One-to-All animation: about 15 min on a 4090 at 576×1024, or 2 min with lightx2v. SCAIL is "easily 3-5 time slower than normal gen". — [wanx-troopers](https://wanx-troopers.github.io/wan-animates.html)

#### Iteration counts
- *Air Head* (shy kids, Sora, 2024, older): hundreds of 10–20 s generations, with a roughly 300:1 ratio of generated to selected footage. Usable clips still needed heavy post, such as removing wrong heads and recolouring a red balloon to yellow. — [TechRadar](https://techradar.com/computing/artificial-intelligence/turns-out-the-viral-air-head-sora-video-wasnt-purely-the-work-of-ai-we-were-led-to-believe) (snippet), [No Film School interview](https://nofilmschool.com/sora-ai-filmmaker-interview) (snippet)
- Vendor (invideo, mid-2026) claims (snippet; vendor; unverified):
  - About 3 tries per shot, with 70–80% of clips discarded.
  - 41 of 164 Seedance 2.0 clips kept for a 3-minute episode.
  - Each usable clip costs about 3–4× a single generation's list price.
  — [invideo FAQ](https://invideo.io/faq/how-many-ai-video-generations-do-you-need-per-usable/)

### Inferences
- Example for a 5 s, 720p shot on Wan 3.0 (list prices above):
  - Image-to-video costs $0.50.
  - Prime reference-to-video with a 5 s previz reference costs $0.70 for output plus billed input seconds, whose rate fal doesn't list. That is roughly $1.40 if input is charged at the output rate.
  - Prime video-edit of a 5 s previz costs about $1.26.
  So the previz-video route costs roughly 1.4–2.8× image-to-video per attempt before counting its lower keep rate. The image-to-video price is fal's standard Wan 3.0 rate; a Prime image-to-video price was not retrieved, and hosts put Prime at about 1.4–1.5× standard. On Kling 3.x the per-second premium for video input is 0–50%; on Kling 4.0 it is about 20%.
- Since keep rates dominate cost, a route that lowers review scores (our 4.7 vs 5.8) is very likely more expensive per *usable* shot, even where its per-second price is similar.

### Gaps
- No official Runway Aleph per-second API price, no Luma credit-to-dollar rate, and no Veo 3.1 or Gemini Omni Flash prices were retrieved.
- No published keep-rate comparison between previz-driven V2V and image-to-video.

## Q5. Hosted APIs in 2026: which control inputs each accepts, and whether control inputs exclude identity references or first frames

### Takeaway
Most 2026 APIs take motion/camera *reference videos*, not depth or pose maps. Wan 2.1 VACE (`wan2.1-vace-plus`) is the main hosted exception with explicit depth/pose repainting.

Exclusivity is common:
- On Wan 3.0, reference inputs (images, videos, audio) and first/last frames are officially mutually exclusive.
- On Seedance 2.0, first-frame and reference roles are reportedly separate scenarios.
- Gemini Omni Flash allows reference videos only for new generation, and says they are for *likeness*, not motion.
- Veo 3.1's references-plus-first-frame combination is undocumented.

APIs that document "driving video + character identity + exact start frame" together:
- Luma Ray3 Modify (in the app).
- Runway Aleph (keyframes or references; third-party docs).
- Kling 3.0 Omni (start frame + up to 3 references + 1 reference video; third-party docs).

Kling Motion Control takes one character image plus a driving clip and expects human-like proportions.

### Cited Findings

#### Wan 3.0 / Wan 3.0 Prime (Alibaba)
- One model routes by input type into five modes: text-to-video, image-to-video (first frame, or first + last frame), multimodal reference, video editing, and video extension. Reference types, file/link inputs, and first/last-frame types "are mutually exclusive and cannot be used in the same request". — [Alibaba Model Studio Wan 3.0 guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- What each input is for:
  - Reference images: "Provide character or object images to generate video with consistent appearance."
  - Reference videos: "replicate its camera movements or action choreography".
  - First frame: "achieving pixel-level reproduction of the reference image".
  — [Alibaba Wan 3.0 guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- Limits:
  - At most 10 images, plus 5 videos totalling 15 s, plus 5 audio clips; up to 20 references in total.
  - With any video input, "input + output total duration ≤30 seconds".
  - Output is 2–30 s at 480p, 720p or 1080p.
  - Editing takes a base video plus an instruction, with optional reference images or audio. "Parts not specified for modification remain unchanged."
  - The guide lists wan3.0-video and wan3.0-video-prime without stating any differences.
  — [Alibaba Wan 3.0 guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- On fal, Wan 3.0 Prime reference-to-video has no first-frame field. Media is addressed by position in the prompt ("the subject in Image 1 walks past Video 1"). Reference videos must be at least 16 fps. — [fal Wan 3.0 Prime R2V](https://fal.ai/models/alibaba/wan-3.0-prime/reference-to-video/llms.txt), [Comfy Wan3ReferenceToVideoApi node](https://docs.comfy.org/built-in-nodes/Wan3ReferenceToVideoApi.md)
- Wan 3.0 Prime video-edit (WaveSpeed) takes a prompt, a video (trimmed to 15 s), up to 10 reference images and audio, with output of 2–15 s. It has no strength or structure-preservation parameter. — [WaveSpeed](https://wavespeed.ai/models/alibaba/wan-3.0-prime/video-edit/llms.txt)
- Hosts disagree on Prime vs standard: WaveSpeed prices Prime at 1.5× and Comfy at about 1.4×, and sources disagree on whether Prime is a speed or a quality tier — [search of hosts](https://wavespeed.ai/models/alibaba/wan-3.0-prime/reference-to-video) (snippet; third-party)

#### Wan 2.x VACE via API
- `wan2.1-vace-plus` on Model Studio has a `video_repainting` function with `control_condition` (an official example uses `depth`). Output is 720P, clips up to 5 s, no audio. — [Alibaba Wan VACE guide](https://help.aliyun.com/en/model-studio/wan-vace-guide), [legacy VACE API reference](https://help.aliyun.com/en/model-studio/legacy-wanx-vace-api-reference) (snippet)
- A third-party ComfyUI node lists `posebodyface`, `posebody`, `depth` and `scribble` as control conditions — [ComfyUI node](https://comfy.icu/node/WanVACEVideoRepainting) (snippet; third-party)
- Wan 2.7 edit-video also exists on fal — [fal Wan 2.7 edit-video](https://fal.ai/models/fal-ai/wan/v2.7/edit-video/llms.txt) (snippet)

#### Kling
- Motion Control (v2.6, v3.0):
  - Inputs: one character image (`prompt.image`), optional text "for scene elements or camera movement", and a reference motion video.
  - Orientation: `'image'` allows clips up to 10 s, `'video'` up to 30 s; the minimum is 3 s.
  - It takes motion from a single person ("For multiple people, actions are taken from the character with the largest screen proportion"). No element or identity-reference inputs are listed.
  — [Vercel Kling docs](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control)
- Kling 3.0 Omni (third-party docs):
  - Magnific: a prompt, a start frame, an optional end frame, up to 3 character/product references, and 1 reference video of 3–10 s. The reference video is not available at 4K. — [Magnific Kling 3 Omni](https://docs.magnific.com/api-reference/video/kling-v3-omni/overview) (snippet)
  - Replicate: up to 7 reference images without a video, 4 with one — [Replicate](https://replicate.com/kwaivgi/kling-v3-omni-video/llms.txt) (snippet)
  - No official matrix of which combinations are allowed was found.
- Kling 4.0 is priced with input-video billing (see Q4) — [Kling pricing](https://kling.ai/document-api/pricing/base/video.md). A third-party write-up dates its launch to 15 Oct 2026 and its API rollout to 21 Oct — [JoJo Ventures](https://jojo.ventures/kling-4-brand-film-face-off/) (snippet)

#### Seedance 2.0 / 2.5 (ByteDance)
- Up to 3 video clips totalling at most 15 s. Reference videos are for motion ("Refer to the [Motion Description] from [Video N]"), camera, and special effects. Character appearance is anchored with images ("headshot + full-body photo is sufficient"). The recommended mix is "1-2 character images … + 1 scene image + 1 camera movement video + 1 audio clip", and "When the number of reference people exceeds 4, the stability of the model output decreases." — [BytePlus Seedance 2.0 prompt guide](https://docs.byteplus.com/docs/en/modelark/seedance-2-0-prompt-guide.md)
- First frame and reference images reportedly belong to separate scenarios, so sending both fails. A prompt workaround ("@Image1 as the first frame") produces a *regenerated* first frame, not the exact file. — [Pixo blog citing ByteDance docs](https://pixo.video/blog/seedance-2-first-frame-reference-image) (snippet; third-party, unverified)
- On fal, Seedance 2.0 image-to-video takes only a first frame and an optional last frame (4–15 s, 480p/720p); references go through separate reference-to-video endpoints — [fal docs](https://fal.ai/docs/model-api-reference/video-generation-api/bytedance-seedance-2.0-image-to-video.md)

#### Runway
- "Gen-4.5 generates and Aleph edits an existing clip". References hold "a character, location or style across shots". — [Runway AI previs guide](https://runway.com/resources/ai-previs)
- Aleph 2.0 input is capped at 30 s at 1080p, with a keyframe-first restyle route in Figma Weave — [Runway news](https://runwayml.com/news/aleph-2-in-figma-weave) (snippet)
- `references` (images) are supported only on `gen4_aleph`; `aleph2` takes up to five keyframe images plus start/end frames — [Picsart Aleph 2 API listing](https://picsart.com/api-platform/models/runway-aleph2/llms.txt) (snippet; third-party)

#### Luma
- Ray3 Modify (Dec 2025) takes an input video (max 10 s) plus a character reference plus edited start and/or end keyframes, which Luma calls "the highest level of control". "The end frame is really the 5s frame". Strength runs on a slider from Adhere to Reimagine. — [Luma Ray3 Modify guide](https://lumalabs.ai/learning-hub/ray3-modify-user-guide), [TechCrunch](https://techcrunch.com/2025/12/18/luma-releases-a-new-ai-model-that-lets-users-generate-a-video-from-a-start-and-end-frame)
- The API now runs edits on `ray-3.2` `video_edit`. The legacy Modify API had nine modes (adhere_1 … reimagine_3) and an optional first-frame URL. Whether the character-reference feature is exposed in the API is unclear. — [Luma Modify Video docs](https://docs.lumalabs.ai/docs/modify-video), [Luma Agents video editing](https://docs.agents.lumalabs.ai/guides/videos/editing) (snippets)

#### Vidu Q4
- Reference-to-video with up to 15 reference images (some host pages say 12) and up to 3 voice clips, 3–16 s, 540p–4K. No reference-video or control-video input is documented. — [WaveSpeed Vidu Q4 R2V](https://wavespeed.ai/models/vidu/q4/reference-to-video/llms.txt), [Atlas Cloud](https://www.atlascloud.ai/models/vidu/q4-preview/reference-to-video) (snippets; third-party)

#### Google Veo 3.x and Gemini Omni Flash
- Veo 3.1 / 3.1 Fast:
  - `referenceImages` take up to 3 "asset images of a single person, character, or product". Duration must be 8 s with references, extension, or 1080p/4K.
  - `lastFrame` requires `image`. Extension works only for Veo-generated videos.
  - The docs do not say whether references can be combined with `image`.
  - "Veo 3.1 Preview models in the Gemini API was shut down on October 22, 2026", with migration recommended to Gemini Omni Flash or GA models on the Gemini Enterprise Agent Platform.
  — [Google AI Studio Veo docs](https://aistudio.google.com/docs/veo)
- Developers report 400 "use case not supported" errors with reference images — [Google AI forum](https://discuss.ai.google.dev/t/veo-3-1-reference-images-docs-say-available-api-says-not-supported/111853) (snippet)
- Gemini Omni Flash:
  - Up to 6 reference images ("up to 3 images per character for up to 2 characters").
  - Reference videos of up to 3 s each, and they "are only supported when generating a new video, not when editing or extending an existing video". "Reference videos work best for visual likenesses." Motion or camera transfer from a reference video is not documented.
  - Editing input must be 15 s or less, and reference images are allowed with editing. First + last frame interpolation is limited to 3–10 s.
  — [Gemini Omni Flash docs](https://aistudio.google.com/docs/omni.md.txt)

#### Moonvalley Marey
- Pose transfer carries a performer's movements and expressions and can take an optional start still. fal restricts it to human performances. Motion transfer reuses a clip's pacing and composition. $2.00 per clip on fal. — [fal Marey pose transfer](https://fal.ai/models/moonvalley/marey/pose-transfer), [Moonvalley help](https://help.moonvalley.com/en/articles/11898191-pose-transfer) (snippets)

### Inferences
- For our stack (Wan 3.0 through mm-gateway), sending the previz as a Wan 3.0 *reference video* means giving up the exact first frame. Sending it as an *edit* base means its appearance persists unless the prompt changes it. Neither is a "control map" mode.
- If depth/pose-style control is needed on a hosted API, `wan2.1-vace-plus` (720P, ≤5 s, no audio) is the documented option.
- If the target is "approved on-model frame + previz motion", the documented single-call options are:
  - Luma Ray3 Modify (start keyframe + character reference + input video; app-level).
  - Kling 3.0 Omni (start frame + references + reference video; third-party docs).
  - Runway Aleph 2 (keyframes; third-party).
- Kling Motion Control effectively uses the character image as both identity and starting pose. It costs the same per second as ordinary Kling 3.0 generation with audio ($0.126/s at 720p; Kling 2.6 Motion Control is $0.07/s). It expects human-like proportions and live-action driving clips, so cartoon pandas driven by a humanoid proxy would likely repeat the monkey failure.
- ProxyGenBench's role-limiting prompt ("only for motion, camera placement and timing") is the documented way to keep a reference-video proxy from being treated as appearance on Wan 3.0, Kling 4.0 and Seedance.

### Gaps
- No official Kling, Runway or ByteDance API matrices for allowed input combinations were found; the combination rules above for those vendors come from third-party hosts.
- Veo 3.1's references + first-frame rule is undocumented; it needs a test request.
- Whether Wan 3.0 Prime differs from standard in following reference videos is not documented by Alibaba.
- Vidu Q4's official API (Vidu or Alibaba Model Studio page dated 2026-10-01) was not readable, so whether it takes reference videos is unverified.
