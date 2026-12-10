# 3D previz for AI video: cross-shot consistency, iterative editing, reuse, and the tools and pipelines built on it (state at 2026-12-10)

Scope: (a) using one 3D set/scene and its renders to keep places, props, positions, light and screen direction consistent across shots; (b) iterating by editing 3D staging and re-rendering versus re-prompting; (c) reusing sets, cameras and blocking across scenes and episodes; (d) the commercial and open products and production pipelines, with results, cost and speed. Dates are given for every product claim; anything from 2025 or earlier is marked as older. Vendor claims are labelled as such. Rideo-internal facts are cited to the repo's own design docs.

## 1. Cross-shot consistency: does a shared 3D representation (3D memory, splats, world models) keep set layout and screen direction across cuts better than 2D approaches (one-pass multi-shot, reference images/elements)?

### Takeaway
Explicit 3D memory measurably improves *revisits of static geometry along one continuous camera path*. In one example, a point-cloud memory raised revisit PSNR from about 12 to 19.1 over point-map baselines. World models such as Marble, Genie and HY-World now give persistent places. But none of them is evaluated on cut-based, multi-character coverage. In shipped productions, 3D (Marble splats, Lightcraft scans) is used as the *set itself*, not as memory inside a video generator. 2D one-pass multi-shot models (HoloCine, Kling 3.0, Seedance 2.0, Wan 3.0 storyboards) share context across cuts. In the one controlled comparison found (HoloCine), one-pass generation beat keyframe pipelines on inter-shot consistency, but only by small margins. 2026 benchmarks still find cross-shot scores 25.6–50% below per-shot quality, and models "frequently reset background styles and character identities across cuts". No benchmark measures screen direction or the 180° rule. In a 3D previz it holds by construction, because the cameras are physically placed, and it survives only as far as the generator obeys the previz framing.

### Cited Findings

**3D memory and world models (research and products)**
- *Video World Models with Long-term Spatial Memory* (NeurIPS 2025, older) keeps a geometry-grounded point-cloud "spatial memory" plus short-term working memory (the last 5 frames) and sparse episodic keyframes. The fused static point cloud is *rendered along the target camera path* and fed to the generator (CogVideoX) through a ControlNet-like branch. CUT3R predicts point maps for new frames, and TSDF fusion **removes dynamic content** before merging. — [arXiv 2506.05284](https://arxiv.org/html/2506.05284v1)
- In the same paper, revisit consistency on 500 held-out MiraData clips scored PSNR **19.10 / SSIM 0.6471 / LPIPS 0.3069**. The point-map baselines scored TrajectoryCrafter 11.71/0.4380/0.5996, DiffusionAsShader 12.01/0.4512/0.5874 and Wan2.1-Inpainting 12.16/0.4506/0.5875. Human "static consistency" was 3.38 against 2.44 for the best baseline, on a 1–4 scale. — [arXiv 2506.05284](https://arxiv.org/html/2506.05284v1)
- Its stated limitations: TSDF fusion is "far from perfect" for poses far from earlier observations; fast camera swings make the reconstruction fail and leave sparse memory; drift is not tackled; and the method "mainly improves spatial rather than character consistency". The test split comes from the same source as the training data. — [arXiv 2506.05284](https://arxiv.org/html/2506.05284v1)
- Tencent's HunyuanWorld-Voyager (2025, older) takes one image and a camera path and outputs RGB-D video. A "world cache" (a point cloud built from depth) is projected to each target pose to guide generation, and generated frames are written back into the cache, with redundant points culled. Tencent reports strong WorldScore results for camera control and spatial consistency. It needs at least 60 GB of GPU memory at 540p, and HunyuanWorld 1.0 remains the option for mesh export. — [arXiv 2506.04225](https://arxiv.org/abs/2506.04225v1); [The Decoder](https://the-decoder.com/tencents-voyager-can-simulate-camera-motion-in-3d-scenes-without-traditional-modeling-pipeline/)
- Tencent WorldPlay / HY-World 1.5 (Dec 17, 2025) is a streaming, real-time (24 FPS) world model aimed at "long-term geometric consistency". It uses a "reconstituted context memory" or "temporal reframing" of earlier frames, distilled to a fast student with "Context Forcing". WorldPlay-8B training code followed on Jan 6, 2026 and HY-World 2.0 on Apr 16, 2026. All results are self-reported. — [arXiv 2512.14614](https://arxiv.org/html/2512.14614v1); [HF model card](https://huggingface.co/tencent/HY-WorldPlay); [CGWORLD](https://cgworld.jp/flashnews/01-202601-HYWorld15.html)
- Google DeepMind Genie 3 (Aug 5, 2025, older) runs in real time at 720p and 24 fps. Worlds stay largely consistent for "a few minutes", with visual memory reaching back about one minute. — [DeepMind](https://deepmind.google/discover/blog/genie-3-a-new-frontier-for-world-models/)
- Project Genie, built on Genie 3, opened on Jan 29, 2026 to US AI Ultra users with **60-second generations**. Google says outputs may not look lifelike or follow prompts and physics closely. Access widened worldwide in May 2026, with Street View added. — [Google](https://blog.google/innovation-and-ai/models-and-research/google-deepmind/project-genie/); [9to5Google](https://9to5google.com/2026/01/29/google-project-genie/); [Google](https://blog.google/innovation-and-ai/models-and-research/google-deepmind/project-genie-expands/)
- Genie 4 (Oct 27, 2026) is a research preview for trusted testers, coming to Ultra subscribers. It adds native audio and "promptable" events (change weather, move the camera, add a character mid-run), with Gemini acting as a planner that checks frames.
  - DeepMind pitches it for **pre-visualisation as a "draft mode"**: filmmakers enter a live scene, try "takes" and change framing, lighting, lines or action.
  - It only claims coherent environments "over short sessions". Object permanence and detail "can still shift or drift over time", and long-term consistency and spatial accuracy are listed as open research.
  - Outputs are video and audio only, with no 3D export.
  — [DeepMind](https://deepmind.google/blog/genie-4-a-new-generation-of-world-simulation/); [TechCrunch](https://techcrunch.com/2026/10/27/googles-genie-4-world-model-adds-audio-more-realistic-worlds-and-real-time-steering/)
- World Labs Marble launched publicly on Nov 12, 2025, after a September beta.
  - Inputs are text, images, video, panoramas and **coarse 3D layouts blocked out in "Chisel"**. Chisel "decouples structure from style, like HTML and CSS for 3D space": you rough in walls and floors, tag a surface "glass", and the model supplies the finish and the lighting.
  - It exports Gaussian splats (2M splats, or a 500k real-time version, as .ply/.spz), meshes and videos, for Unreal, Unity, Houdini and Blender.
  - It has four tiers, from free up to **$95/month "Max"** (commercial rights and full editing).
  - Coverage says it "sidesteps camera inconsistencies common to AI video generators".
  — [Radiance Fields](https://radiancefields.com/world-labs-formally-launches-marble-a-generative-world-model)
- Marble 1.1 and a "Plus" variant shipped on Apr 2, 2026, with auto-expanding worlds. — [NYU Shanghai RITS](https://rits.shanghai.nyu.edu/ai/world-labs-releases-marble-1-1-auto-expanding-3d-world-generation)
- Third-party coverage reports that Marble struggles with exteriors and that quality degrades into splat artifacts as the view moves away from the input photo. I read this in search summaries, not on the full pages, and one note says the demo claims resist independent verification. — [BDTechTalks](https://bdtechtalks.substack.com/p/what-to-know-about-world-labs-marble-and-where-it-stands-in-the-world-model-race); [UploadVR](https://www.uploadvr.com/marble-turns-an-image-into-a-webxr-volumetric-scene-in-minutes/)

**2D one-pass multi-shot generation**
- HoloCine (arXiv Oct 2025; CVPR 2026) generates all shots of a scene jointly. Window cross-attention binds each shot's prompt to its own frames, and sparse inter-shot attention uses per-shot summary tokens. The 14B weights are open. — [arXiv 2510.20822](https://arxiv.org/html/2510.20822v1); [GitHub](https://github.com/yihao-meng/HoloCine); [CVPR 2026](https://cvpr.thecvf.com/virtual/2026/poster/38771)
- HoloCine's Table 1 (100 prompts):

  | Method | Inter-shot consistency | Transition control | Aesthetic |
  |---|---|---|---|
  | HoloCine | **0.7509** | **0.9837** | 0.5598 |
  | StoryDiffusion+Wan2.2 (keyframes → video) | 0.7364 | not reported | **0.5773** (best) |
  | IC-LoRA+Wan2.2 (keyframes → video) | 0.7096 | not reported | 0.5246 |
  | Wan2.2 (whole multi-shot prompt at once) | 0.6772 | 0.4843 | 0.5568 |
  | CineTrans | 0.6152 | 0.5370 | 0.4789 |

  The consistency margins are small (about 0.003–0.015) and come with no significance tests. — [arXiv 2510.20822](https://arxiv.org/html/2510.20822v1)
- HoloCine's "memory" evidence is qualitative only: a background magnet "returns in its original position" after an intervening shot. In its comparison, Vidu and **Kling 2.5 Turbo** turned multi-shot prompts into one uninterrupted clip, while Sora 2 was on par. The stated limitation is causal reasoning: water poured in shot 2, yet the glass is empty again in shot 3. — [arXiv 2510.20822](https://arxiv.org/html/2510.20822v1)
- Kling VIDEO 3.0 (2026) takes **up to 6 shots in one generation, about 15 s**, with automatic or custom per-shot content and length. "Elements" (people, props, settings) are saved to a library and referenced as @Element tags, and up to 3 Elements can be bound to a start-frame shot on the base model.
  - Sources disagree on whether Elements need the Omni variant.
  - Kling's consistency claims are its own.
  — [fal Kling 3.0 guide](https://blog.fal.ai/kling-3-0-prompting-guide); [Kling multi-shot guide](https://kling.ai/blog/kling-video-3-multi-shot-guide); [Kling subject binding](https://kling.ai/blog/kling-3-subject-binding-character-consistency); [invideo on Omni Elements](https://invideo.io/blog/kling-omni-elements/)
- ByteDance Seedance 2.0 (Feb 2026) takes up to **3 reference videos, 9 images and 3 audio clips** and produces 4–15 s at 480p or 720p. It has native multi-shot narrative, and its report claims a "competitive usability rate in real-world production settings". — [Seedance 2.0 report, arXiv 2604.14148](https://arxiv.org/pdf/2604.14148)
  - A reference video carries over camera language and pacing. — [Novita](https://blogs.novita.ai/seedance-2-0-full-guide-to-multimodal-ai-video-generation/)
  - Seedance 2.5 adds targeted editing and extension that 2.0 lacks. — [Kapwing](https://www.kapwing.com/resources/how-to-use-seedance-2-0-a-guide-for-ai-video-creators/)
- Alibaba Wan 3.0 (announced August 2026) documents **multi-shot storyboards (4–6 s per shot, timestamped) only under text-to-video**, up to 30 s at 30 fps. Its reference mode (up to 10 images, 5 videos, 5 audio, 20 items in all) is **mutually exclusive with first/last frames** in one request, and the guide documents no control for locking scenes or locations across shots. — [Alibaba Model Studio guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
  - Third-party hosts promote Wan 3.0 Prime reference-to-video for keeping characters steady "across a multi-shot sequence" (marketing, unverified). — [Muapi](https://muapi.ai/playground/wan3.0-prime-reference-to-video); [Artlist](https://help.artlist.io/hc/en-us/articles/38587884210205-Wan-3-0)
- MSBench (Nov 22, 2026) tested 14 commercial and open systems. They are hard to tell apart on visual quality but differ clearly on multi-shot control; many cut mostly at scene changes and turn requested gradual transitions into hard cuts. The benchmark agrees with humans at Spearman 0.87. — [arXiv 2611.29417](https://arxiv.org/abs/2611.29417)

**2D memory and reference pipelines (keyframe or entity memory, no geometry)**
- StoryMem (Dec 2025) feeds keyframes from earlier shots into a single-shot model for minute-long output; transitions are a weak spot. — [arXiv 2512.19539](https://arxiv.org/pdf/2512.19539)
- FilmWeaver (Dec 2025) pairs a shot cache of retrieved keyframes with a temporal cache, and accepts several rounds of user input. — [arXiv 2512.11274](https://arxiv.org/pdf/2512.11274)
- VideoMemory (Jan 2026) keeps separate memory banks for characters, props and backgrounds, with a 54-case consistency benchmark. — [arXiv 2601.03655](https://arxiv.org/html/2601.03655v1)
- EM-Vid (May 2026) uses training-free entity memory and proposes subject and background continuity metrics built *not to reward copy-paste*. — [arXiv 2605.23610](https://arxiv.org/html/2605.23610)

**Benchmarks of cross-shot continuity (2026)**
- PersonaShot (Aug 17, 2026) evaluates about 1,000 multi-shot segments from EchoShot, ShotStream, LongLive, CineTrans, MultiShotMaster, STAGE, HoloCine, LTX-2.3, Seedance and VGoT.
  - "Across all evaluated systems, cross-shot consistency scores are **25.6% to 50.0% lower** than per-shot quality scores." The 25.6% is the visual dimension (0.780 → 0.580) and the 50% is emotion.
  - Models "frequently reset background styles and character identities across cuts".
  - Its scene/style metric covers "background, lighting, color, and visual style stability across shots".
  — [arXiv 2608.16717](https://arxiv.org/html/2608.16717)
- In PersonaShot's Table 2, averaged across all 12 entries (my summariser's averages, not the authors'), the weakest dimensions are identity (about 0.58) and **spatial layout consistency (about 0.65)**, then scene/style (about 0.70) and object state (about 0.77).
  - The authors say shot-level prompt conditioning "generally" helps cross-shot consistency, but the evidence is mixed.
  - For LTX-2.3, global prompting scored higher on identity and scene/style.
  — [arXiv 2608.16717](https://arxiv.org/html/2608.16717)

**Lighting across cuts**
- Practitioner analysis: "every AI-generated shot invents its own light". Lighting drift comes from statelessness, the model retaining nothing from earlier shots, so the look must be anchored outside the model. — [HackerNoon](https://hackernoon.com/every-ai-generated-shot-invents-its-own-light-heres-how-to-keep-lighting-consistent)
- invideo, a vendor that resells these models (untested claims), gives this guidance:
  - Set lighting once per project with a fixed four-layer spec (source, direction, quality, palette) pasted into every prompt.
  - Open each sequence on a wide establishing shot that later shots build on.
  - Chain shots by feeding the last seconds of the previous clip to Seedance 2.0.
  - Finish with a LUT or grade.
  — [invideo FAQ](https://invideo.io/faq/how-do-you-maintain-consistent-lighting-across-multiple/); [invideo FAQ](https://invideo.io/faq/how-do-you-use-seedance-20-reference-to-video-for/)
- NVIDIA DiffusionRenderer (CVPR 2025 oral, older) has a forward renderer that turns G-buffers (geometry and materials) plus lighting, given by cross-attention, into photoreal video. Shadows and reflections stay consistent across camera angles. Code was released Jun 11, 2025, and a Cosmos-Transfer1-DiffusionRenderer followed on Jun 12, 2025. — [NVIDIA project](https://research.nvidia.com/labs/toronto-ai/DiffusionRenderer/); [arXiv 2501.18590](https://arxiv.org/abs/2501.18590)
- Light-A-Video (2025, older) finds that relighting with an image relighter frame by frame leaves the light source unstable. Its training-free progressive light fusion improves temporal consistency. — [arXiv 2502.08590](https://arxiv.org/html/2502.08590v1)

### Inferences
- The strong 3D-memory evidence concerns **revisiting static geometry along a single continuous camera path** (exploration). None of the 3D-memory papers or world-model products found here evaluates cut-based coverage of a dialogue or action scene, so there is no direct evidence that they keep set layout across *cuts*. Their memories deliberately keep only static geometry. That happens to be exactly what set and light continuity needs, which argues for a split design: 3D for the static set, 2D references for characters.
- One-pass multi-shot generation helps (shared attention across shots), but the margins over keyframe-first pipelines are small. Keyframe-first pipelines **win on aesthetics** (HoloCine's table), and every 2026 benchmark still shows a large per-shot versus cross-shot gap. These models also cap a "scene" at roughly 15–30 s and give no explicit geometry. One-pass multi-shot is therefore a partial fix for continuity within a short scene, not a set-layout guarantee.
- Screen direction is the one dimension a 3D previz can guarantee by construction. Cameras and actors sit in one coordinate frame; rideo's desk even flags `line_crossed` ([previz.md](/home/ubuntu/rideo/docs/design/previz.md)). The guarantee reaches the output only when the generator treats the previz as the layout authority, through a reference video, first frame or depth/structure control. Text-only and one-pass multi-shot models have no mechanism to honour it.
- Lighting continuity is not solved by any generator as shipped. Productions that hold it make lighting part of the set: splat environments on LED volumes, as with Marble below. Otherwise they grade afterwards. In research, light becomes an explicit input (DiffusionRenderer).

### Gaps
- No benchmark found that measures screen direction or 180° compliance across cuts. PersonaShot's "spatial layout consistency" is the nearest proxy.
- No head-to-head study of 3D-memory generation against one-pass 2D multi-shot on cut-based scenes.
- WorldMem, Context-as-Memory, VMem, NVIDIA GEN3C/Lyra and Runway GWM-1 results were not retrieved in this pass.
- The PersonaShot per-dimension averages are a summary computation, not the authors'. Its Appendix D.5 cross-model comparison was not read.
- Vendor consistency claims (Kling, Seedance, Wan, Marble) have no independent tests in the sources found.

## 2. Re-rendering and stylising a previz: which products and models turn rough 3D or video into finished shots, what inputs they take, how faithful they are to the previz against how good they look, and what they cost

### Takeaway
The options fall into three groups:
1. **Video-to-video restylers** keep motion and camera from a driving clip and take the look from references or a prompt: Luma Ray3 Modify, Runway Aleph and Aleph 2, Wan 3.0's editing and "clay re-render", Krea Restyle (which now runs on Luma Modify), and the reference-video modes of Seedance and Wan.
2. **Motion or performance transfer onto a character**: Kling Motion Control, Moonvalley Marey motion and pose transfer, and Autodesk Flow Studio and Cartwheel on the 3D side.
3. **3D-scene-first tools that end in an AI render or a plate**: Intangible, Marble with Chisel, Utopai PAI, Lightcraft Spark (previz only, no AI render), and Unreal or Blender feeding ComfyUI/VACE.

Every one exposes a fidelity-versus-look dial: Luma's adhere/flex/reimagine, Wan's "change only material and colour", VACE's choice of depth versus canny. Hands-on reports say structure and timing carry over well, but motion quality trails still-image quality. None takes a *scene* as input. Aleph 2's "apply one edit across shots" in a multi-cut clip of up to 30 s is the only multi-shot-aware feature found. Generation costs about $0.10–0.40 per second at 720–1080p, plus re-rolls: Kling 3.0 Turbo about $0.11, Wan 3.0 Prime $0.249 at 1080p, Luma ray-2 Modify $0.35 at 720p, Veo 3.1 $0.40, Marey motion transfer $2 per clip of about 5 s.

### Cited Findings

**Video-to-video restylers**
- Luma Ray3 Modify (Dec 18, 2025) restyles existing footage with **character reference images** and **start and end frames**, which Luma calls a first for video-to-video. The original performance stays as the anchor (motion, timing, gaze, emotional delivery) while styling and locations change, and the pipeline is "tuned to adhere more closely to physical motion, framing, and performance". — [Luma](https://lumalabs.ai/news/ray3-modify); [TechCrunch](https://techcrunch.com/2025/12/18/luma-releases-a-new-ai-model-that-lets-users-generate-a-video-from-a-start-and-end-frame); [CMOtech](https://cmotech.uk/story/luma-ai-unveils-ray3-modify-for-controllable-ai-video)
- Luma's Modify API documents modes adhere_1–3, flex_1–3 and reimagine_1–3. "Adhere" sticks "very closely to the source", "flex" keeps shapes and characters identifiable, and "reimagine" adheres "much more loosely". A first-frame image is "optional (but preferred)".
  - Ray-2 takes source clips of 10 s and ray-flash-2 15 s.
  - A 720p 5 s clip costs **$1.75** on ray-2 and $0.60 on ray-flash-2. The page covers only Ray2-era models.
  — [Luma docs](https://docs.lumalabs.ai/docs/modify-video)
- Luma's credit page lists Ray3 Modify at 240, 440 and 840 credits per 5 s at 360p, 540p and 720p (possibly stale). Modify also works with Ray 3.2. A third-party guide says Ray3.14 lacks character references. — [Luma pricing](https://lumalabs.ai/pricing); [dev.to guide](https://dev.to/genra_ai/luma-ray3-complete-guide-ray314-ray3-modify-luma-agents-explained-2026-1fd6)
- Runway Gen-4 Aleph (July 2025, older) is an in-context video model that makes **new camera angles** (reverse shots, low angles), continues to the "next shot", relights, and adds or removes elements. The original handles 5 s clips and takes up to 3 reference images. — [Runway Academy](https://academy.runwayml.com/aleph/generate-new-angles-with-aleph); [No Film School](https://nofilmschool.com/runway-new-aleph-video-model); [Scenario](https://help.scenario.com/en/articles/runway-aleph-the-essentials/)
- Runway Aleph 2.0 and Edit Studio (May 21, 2026):
  - Takes source clips **up to 30 s at 1080p**, plus one frame showing the wanted edit, which sets the look.
  - **Previews a still before generating** ("fewer wasted generations").
  - Handles lighting edits (soften, time of day, mood) and background replacement.
  - **Applies one edit across "relevant shots" in a multi-cut video.**
  - On all paid plans; credits not published.
  — [Runway](https://runway.com/news/introducing-aleph-2-and-edit-studio)
  - Scenario recommends Aleph 2 for targeted edits and the original Aleph for angle changes and continuation. It lists up to 5 keyframe stills, with source clips of 30 s and 16 MB. — [Scenario](https://help.scenario.com/articles/6499445829-runway-aleph-the-essentials)
- Krea's Video Restyle keeps motion and pacing and changes the look by prompt. It now runs through Luma Modify and needs a paid plan. Krea's page also says the Runway Aleph option was discontinued on Jul 30, 2026; the wording leaves unclear whether Runway retired the original Aleph or Krea dropped it. Krea's "previs to final" Nodes app takes a blockout render or previs frame, *as a still*, and locks camera angle and framing. — [Krea video-to-video](https://www.krea.ai/apps/video-to-video); [Krea previs-to-final](https://www.krea.ai/nodes/app/spontaneouspassionatenightingale/previs-to-final)
- Wan 3.0 (August 2026; weights kept private, unlike earlier Wan releases) documents these modes:
  - **Video editing**: `reference_video` plus wording like "edit / remove / replace / change to". It adds, removes and modifies elements, converts style, edits **lighting** and dialogue, and does "reference editing"; unspecified parts stay unchanged.
  - **Extension**: forward, backward or both, with input plus output at most 30 s. "Visual style and characters remain consistent."
  - **Reference video** role: "camera movement/action reference".
  - **First/last frames**: "pixel-level reproduction" of the supplied images.
  — [Alibaba guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide); [eWeek](https://eweek.com/news/alibaba-wan3-ai-video-documents-apac-china/); [The Decoder](https://the-decoder.com/alibabas-wan3-0-generates-ai-videos-up-to-30-seconds-long-from-text-images-and-documents/)
- Wan 3.0's prompt guide documents a "clay re-render": a pure-white clay video as "the sole blueprint", with the prompt saying to "change nothing except material and color". — [Wan 3.0 prompt guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-prompt-guide), as quoted in [rideo director-desk.md](/home/ubuntu/rideo/docs/design/director-desk.md)
- Wan 3.0 Prime is offered as `wan3.0-video-prime` and `alibaba/wan-3.0-prime/reference-to-video`, up to 30 s at 1080p/30 fps with native audio.
  - Hosts quote **$0.0624/s at 480p and $0.249/s at 1080p** (RunComfy), and about a 50% premium over non-Prime (Wavespeed).
  - Hosts disagree on whether Prime is faster, sharper or just pricier.
  — [Alibaba guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide); [RunComfy](https://www.runcomfy.com/models/wan-ai/wan-3.0-prime/reference-to-video); [Wavespeed](https://wavespeed.ai/models/alibaba/wan-3.0-prime/reference-to-video); [HF page](https://huggingface.co/wanvideo/wan-3-0-prime)
- Seedance 2.0 replicates camera language and rhythm from a reference video "while adapting it to new visual content". Tutorials pair `#video_1` for camera with "do not copy its subject". No quantitative test of camera fidelity was found. — [Programming Insider](https://programminginsider.com/seedance-2-and-the-breakthrough-in-visual-consistency/); [Kapwing](https://www.kapwing.com/resources/how-to-use-seedance-2-0-a-guide-for-ai-video-creators/); [Opus](https://www.opus.pro/blog/replicate-camera-work-transitions-seedance)

**Motion and performance transfer, and 3D character tools**
- Kling Motion Control (v2.6 and v3.0 endpoints) requires a still character image plus a motion video.
  - You choose whether the clip or the image sets the character's final facing.
  - **Camera moves in the clip carry into the output.**
  - Reference video can be 340–3,850 px.
  - The FAQ asks but does not answer whether 3D characters work.
  — [ComfyUI node docs](https://docs.comfy.org/built-in-nodes/KlingMotionControl); [Vercel v3.0 FAQ](https://vercel.com/ai-gateway/models/kling-v3.0-motion-control/faq); [Kling](https://kling.ai/feature/ai-motion-control)
- Moonvalley Marey (public since Jul 8, 2025, older) is trained only on licensed data.
  - It offers motion transfer, which keeps a clip's pacing and camera with a new look; pose transfer; camera control up to near-360° orbits; and trajectory control.
  - Launch pricing ran from $14.99/month for 100 credits to $149.99 for 1,000. On fal, motion transfer costs **$2.00 per video**, and public clips run about 5 s at 24 fps.
  — [TechCrunch](https://techcrunch.com/2025/07/08/moonvalleys-ethical-ai-video-model-for-filmmakers-is-now-publicly-available); [fal](https://fal.ai/models/moonvalley/marey/motion-transfer); [Flora docs](https://docs.flora.ai/models/video-models/marey-by-moonvalley); [Moonvalley](https://www.moonvalley.com/marey)
  - A hands-on review called motion transfer a solid style-transfer tool "for previs and stylized beats", but said output motion trails still-image quality, with morphing, scale pops and speed ramps. That claim comes from the search index; the page returned 404 when fetched. — [Render and Reason](https://renderandreason.substack.com/p/marey-in-review-method-in-hand)
  - One article reports that Moonvalley's research team joined Reka. This is uncorroborated. — [yespress](https://yespress.io/moonvalley)
- Autodesk Flow Studio (formerly Wonder Studio; pricing as of Aug 2025, older) offers AI mocap, "Live Action" (replace an actor with a CG character), Wonder Animation, and camera track plus clean plate.
  - Credits per second: camera track plus clean plate **7**, live action or animation **20**, AI mocap **10**.
  - Pro is $95/month with 12,000 credits; Lite is $10.
  - Scenes export through USD to Maya, Blender, Unreal and 3ds Max.
  — [Digital Production](https://digitalproduction.com/2025/08/13/flow-studio-prices-drop-tiers-multiply-features-shift.md); [Autodesk compare](https://www.autodesk.com/products/flow-studio/compare)
- Cartwheel generates 3D character animation and claims up to 100× faster animation tasks; its API was slated to roll out from Feb 2026. Pricing is unclear. Unverified pricing copy says about 1 credit per second of motion, while a May 2026 snapshot shows sales-led plans only. — [GamesBeat](https://gamesbeat.com/cartwheels-ai-can-make-3d-animation-tasks-as-much-as-100x-faster/); [xpay](https://www.xpay.sh/saas-pricing/cartwheel/)

**3D-scene-first tools**
- Intangible is a no-code, browser 3D scene builder with drag-and-drop objects and virtual cameras. It raised $4M in Mar 2025, and its public beta started in Jul 2025. Generation calls third-party models, and the user picks the model per output.
  - Free tier: 150 credits (about 25 images or 10 s of video).
  - Paid tier: 1,000 credits (about 170 images or 80 s of video).
  - A third-party guide lists $35/month "Explorer" (conflicting).
  — [TechCrunch](https://techcrunch.com/2025/03/06/intangible-ai-a-no-code-3d-creation-tool-for-filmmakers-and-game-designers-raises-4m); [Crosslink](https://www.crosslinkcapital.com/news/intangible-launches-public-beta-merging-generative-ai-game-engines-and-cinematic-design/); [Intangible pricing](https://intangible.ai/pricing); [Intangible enterprise](https://www.intangible.ai/enterprise); [aisotools](https://aisotools.com/pricing/intangible)
- Utopai Studios grew out of Cybever, whose work centred on 3D video generation and a **previz-to-video** pipeline. It says its "Cinematic Foundation Model" came from translating 3D layout and cinematic grammar into storytelling.
  - PAI 2.0 and the Utopai X model (Oct 1, 2026) are pitched on spatial consistency; no technical documentation was found.
  - A Chinese report ranks Utopai X second behind Wan 3.0 on a leaderboard as of Sep 30, 2026.
  — [Creative Bloq](https://www.creativebloq.com/ai/an-ai-startup-just-became-a-film-studio-and-hollywood-should-be-thankful); [Advanced Television](https://www.advanced-television.com/2026/10/01/utopai-studios-launches-new-pai-platform-and-utopai-x); [TV Technology](https://www.tvtechnology.com/production/utopai-studios-launches-pai-2-0-cinematic-storytelling-ai-system); [ifeng](https://tech.ifeng.com/c/8wvDlW9a3qH)
- Lightcraft Spark Story is a browser previs tool built around Gaussian-splat scans of real locations, plus a "generated 3D environment" and assets.
  - It includes 300+ assets and 25+ environments, direct USD import from Blender, Unreal and Maya, and iPhone camera steering with live compositing at 24/25p.
  - Spark Atlas links takes to script sections.
  - It costs **$29.95/month for 3 users**. The rolling beta opened around SIGGRAPH 2026 (Jul 21–23), with a general launch "projected for autumn 2026".
  - CEO Eliot Mack: Spark is "not a render engine". No generative-AI rendering is described.
  — [Radiance Fields](https://radiancefields.com/lightcraft-opens-the-spark-story-beta-putting-gaussian-splat-scans-at-the-center-of-browser-previs); [AWN](https://awn.com/news/lightcraft-technology-opens-spark-story-beta-siggraph-2026)
  - Lightcraft's Jetset (iPhone tracking for virtual production) appears in a World Labs case study staging a zombie-filled neighbourhood with a phone setup. — [World Labs](https://www.worldlabs.ai/case-studies/lightcraft)

**Open pipelines (Unreal, Blender, ComfyUI)**
- Unreal: a Fab add-on, **PrepAI**, turns UE levels into "AI-ready" passes (clay, segmentation, depth, normals, line art) for ControlNet/ComfyUI, video-to-video and previs. It needs UE 5.8 on Win64, and its optional generation suggests an NVIDIA GPU with 12 GB or more. — [Fab listing](https://www.fab.com/listings/ce12b0f5-f144-46cd-8c91-f05133c68603)
- UE 5.8 ships an experimental MCP plugin. UE6 is "AI-first", with early access not expected before 2027. — [TechBriefly](https://techbriefly.com/2026/06/18/epic-outlines-ai-first-vision-for-unreal-engine-6-at-unreal-fest/); [Engadget](https://engadget.com/2196807/epic-games-details-how-its-embracing-gen-ai-in-unreal-engine)
- ComfyUI with Wan VACE: the 14B model (about 32 GB) or 1.3B (about 7 GB) takes a control video (depth from Depth Anything v2, pose, or canny) plus a reference image. Depth guidance "preserves scene layout, hand pose and occlusion", and the choice of preprocessor changes how strictly structure is kept. — [ComfyUI docs](https://docs.comfy.org/tutorials/video/wan/vace); [RunComfy workflow](https://www.runcomfy.com/comfyui-workflows/wan-2-2-vace-in-comfyui-pose-driven-motion-video-workflow); [Comfy hub](https://comfy.org/zh/workflows/video_wan_vace_14B_v2v-2652985596d8/)
- A Civitai "Blender to ComfyUI" workflow turns exported depth and outline passes into motion-consistent video. — [Civitai](https://civitai.com/models/2512282)
- The Unreal-to-VACE flow appears only in promotional posts: untextured, unlit, motion-only UE5 scenes restyled by Wan 2.2 VACE. — [LinkedIn](https://ua.linkedin.com/in/danil-mamonko)

**Research directly on coarse 3D to finished video**
- VideoFrom3D (SIGGRAPH Asia 2025, older) takes **coarse geometry, a camera path and one style image**. An image diffusion model makes sparse *anchor views*, and a video model interpolates between them with flow-based camera control and edge-based structure cues. The authors note that matched training data is scarce. — [arXiv 2509.17985](https://arxiv.org/abs/2509.17985); [project](https://kimgeonung.github.io/VideoFrom3D)
- I2V3D (2025, older) likewise generates keyframes first, then interpolates under 3D guidance. — [arXiv 2503.09733](https://arxiv.org/html/2503.09733v1)
- DiffusionRenderer renders photoreal video from G-buffers and lighting (see section 1). — [NVIDIA](https://research.nvidia.com/labs/toronto-ai/DiffusionRenderer/)

**Per-second price snapshot (August 2026, compiled by reseller invideo, unverified against vendors)**

| Model | Price per second |
|---|---|
| Veo 3.1 | $0.40 (720p–1080p), $0.60 (4K) |
| Veo 3.1 Fast | $0.10–0.12 |
| Sora 2 | $0.10 (720p); Pro $0.70 (1080p). API to shut down Sep 24, 2026 |
| Kling 3.0 Turbo | ¥0.8, about $0.11 (720p) |
| MiniMax-H3 | $0.13 (2K) |
| LTX-2.3 | $0.06–0.32 |
| Seedance | about ¥1, about $0.14 ("a planning approximation, not a price") |

— [invideo](https://invideo.io/blog/ai-video-model-pricing)

### Inferences
- Every commercial restyler works on **one clip at a time**. Cross-shot appearance memory exists only through re-used reference images, or Aleph 2's multi-shot edit inside 30 s. A previz re-render therefore inherits the cross-shot drift of whatever it uses for look.
- The fidelity-versus-look dial is structural. High adherence to a primitive previz carries mannequin proportions, boxy set pieces and flat light into the output. Low adherence restores the look but loosens blocking. That is consistent with rideo's 4.7 (previz re-render) against 5.8 (storyboard image-to-video) and with HoloCine's finding that keyframe-first pipelines lead on aesthetics.
- The research designs built for *coarse* geometry (VideoFrom3D, I2V3D, Krea's still-based "previs to final") all do the look on **stills first** and the motion second. That points to "previz → look frames (stills, cheap to check) → video" rather than "previz clip → video in one step" when the previz is primitive.

### Gaps
- No published credit price for Aleph 2, Kling 3.0 Omni editing, Seedance 2.5 editing, or Ray 3.2 Modify by second and resolution.
- No independent, quantitative test of how faithfully any restyler follows a previz (positions, eyelines, camera) against its look quality.
- Intangible's current model list, Cartwheel's pricing, and Moonvalley's corporate status (the Reka reports) are unverified.
- No production case found that publicly documents an Unreal/Blender → ComfyUI → final-pixel pipeline with numbers.

## 3. Iterative editing: does editing the 3D staging and re-rendering converge faster than prompt edits? What do productions report on timing, and how do they structure iteration?

### Takeaway
No controlled comparison of "edit the 3D staging and re-render" against "re-prompt" was found. The evidence is indirect, and it points one way:
- Vendors are moving iteration onto **cheap stills and previews**: Aleph 2's still preview "for fewer wasted generations", Krea's still-based previs-to-final, and Genie 4's previz "draft mode".
- Multi-turn video-to-video editing **drifts across rounds** (Memory-V2V).
- Prompt-only production needs about 3–4 generations per usable shot (vendor data).

Productions that publish numbers mostly report vendor or company claims:
- Critterz: 9 months and under $30M, then derailed by the Sora shutdown.
- House of David: environment builds cut from 12 weeks to 1, a vendor claim.
- Staircase: under $500K per film.
- Toonstar: 80% faster and 90% cheaper.

Where 3D was used, it served as the set (Marble splats on LED volumes), not for iterative AI re-renders.

### Cited Findings
- Runway's Aleph 2 lets you "view a still of the edit before generating the full video", tied to "fewer wasted generations", and applies one edit across the relevant shots of a multi-cut video (May 21, 2026). — [Runway](https://runway.com/news/introducing-aleph-2-and-edit-studio)
- Genie 4 (Oct 27, 2026) pitches pre-visualisation as a "draft mode": test several "takes" live and change framing, lighting, lines or action. Drift "after many prompt edits" is acknowledged. — [DeepMind](https://deepmind.google/blog/genie-4-a-new-generation-of-world-simulation/)
- Memory-V2V (v1 Jan 22, 2026; v3 Aug 26, 2026): video-to-video editors treat each round in isolation, so earlier results "may wander off or get replaced". The authors define "cross-turn consistency" and add a memory bank of past edits. No numbers in the abstract. — [arXiv 2601.16296](https://arxiv.org/abs/2601.16296)
- FilmWeaver accepts several rounds of user input during multi-shot creation. — [arXiv 2512.11274](https://arxiv.org/pdf/2512.11274)
- Generations per usable shot (vendor data, invideo, which hosts Veo, Kling and Seedance):
  - About **3 generations per usable shot**, with about 1 clip in 4 reaching the edit and 70–80% discarded.
  - A 3-minute animated episode kept **41 of 164** clips.
  - A 90 s horror short took about **400 video generations plus 30 image generations**.
  - Multi-character contact and first-person framings raise per-shot counts the most.
  — [invideo FAQ](https://invideo.io/faq/how-many-ai-video-generations-do-you-need-per-usable/)
- Moonvalley Marey's workflow, as described by a third party, starts from a storyboard or still and then loops through changes to performance, camera and object paths. Its best fit is said to be short, tightly scoped takes and previs. — [yespress](https://yespress.io/moonvalley)
- Asteria's Bryn Mooser (Jun 29, 2025, older): filmmakers need control "down to the pixel level"; nobody could "text your way to The Odyssey".
  - Asteria trains per-title models on artists' own material. Cuco's short used a model trained on **60 illustrations**, and its 2D assets were turned into 3D models of a town.
  - The Verge's author judged that the workflow does not yet give pixel-level control.
  — [The Verge](https://www.theverge.com/ai-artificial-intelligence/694687/asteria-bryn-mooser-uncanny-valley-gen-ai)
- Critterz (OpenAI-backed; Vertigo Films and Native Foreign; per Sep 2025 coverage, older):
  - Human artists' sketches were the planned input for OpenAI's image tools, with human voice actors.
  - About 30 people were working on it at the time, with roughly **9 months** of production against about 3 years for a conventional feature, on a budget **under $30M**.
  — [Cartoon Brew](https://www.cartoonbrew.com/feature-film/critterz-ai-feature-openai-cannes-254237.html); [PetaPixel](https://petapixel.com/2025/09/10/openai-plans-to-make-a-full-hollywood-movie-animated-critterz-using-ai)
- OpenAI discontinued Sora in March 2026: web and app were switched off on Apr 26, and the API was scheduled to close on Sep 24, 2026. — [The Next Web](https://thenextweb.com/news/critterz-misses-cannes-openai-sora-shutdown); [invideo](https://invideo.io/blog/ai-video-model-pricing)
  - Critterz, which used Sora for "sequence generation", missed its planned Cannes 2026 in-festival premiere. It showed footage only at the market, and Cannes 2027 is the likely next window. — [The Next Web](https://thenextweb.com/news/critterz-misses-cannes-openai-sora-shutdown)
  - Bloomberg reports the film is looking for a tech partner. Later coverage, per the search index, points to a Q1 2027 release. — [Bloomberg Government](https://news.bgov.com/artificial-intelligence/ai-film-critterz-looks-for-tech-partner-after-openai-correct)
- House of David (Amazon; Wonder Project):
  - Season 1's Goliath origin sequence used Midjourney, Magnific, Topaz, Runway and Kling (older). — [AOL/Variety](https://www.aol.com/house-david-creator-explains-using-222433002.html); [Runway customer story](https://runway.com/customers/how-house-of-david-used-runway-to-become-amazons-latest-hit-series)
  - Season 2 claims 253+ AI shots mixed with virtual production (one blog, unconfirmed). — [AI Films blog](https://studio.aifilms.ai/blog/house-of-david-ai-filmmaking-hybrid-workflow)
  - Magnific claims **environment builds dropped from 12 weeks to 1** (vendor). — [Magnific](https://www.magnific.com/customers/house-of-david)
- Harlan Coben's Final Twist (Paramount+/CBS, with Promise; published Aug 12, 2026) recreated **ten historic crime scenes** that no longer exist.
  - The workflow: archival photos and footage, then AI restoration, then **Marble Gaussian-splat environments**, then artists extending, re-geometrising and re-texturing them and fixing inconsistencies, then a **16K LED volume** where the host performed as the camera moved.
  - No time or cost figures are given.
  — [World Labs case study](https://www.worldlabs.ai/case-studies/from-archive-to-production)
- Pixomondo imported Marble splats into Unreal and tuned them for an LED wall. VIVE Mars documents a Marble → PLY → Mars Nova path, and Moonshine Studio XR tested whether a non-3D artist could build and shoot a scene in one day. — [World Labs](https://www.worldlabs.ai/case-studies/bringing-marble-to-life); [VIVE Mars](https://mars.vive.com/post/mars-nova-and-world-labs)
- Staircase Studios plans about 30 films in 3–4 years at **under $500K each** (company projections). Its "ForwardMotion" pipeline keeps human writing and acting, with AI doing the visuals. — [PetaPixel](https://petapixel.com/2025/03/14/staircase-studios-30-ai-movies/); [TheWrap](https://thewrap.com/staircase-studio-to-produce-30-ai-films)
- Promise builds its in-house "MUSE" production software, which a May 2025 Google partnership extends into. Promise co-developed the Final Twist workflow. — [Tubefilter](https://www.tubefilter.com/2025/05/20/promise-generative-ai-startup-strategic-investment-partnership-google/); [World Labs](https://www.worldlabs.ai/case-studies/from-archive-to-production)
- Toonstar co-founder John Attanasio claims 80% faster production and 90% lower cost than standard practice. One repost measures this against Korean or Canadian subcontractors, a different baseline. — [Straits Times via Magzter](https://www.magzter.com/en/stories/newspaper/The-Straits-Times/MAKING-CARTOONS-HAS-BECOME-90-CHEAPER-THANKS-TO-AI); [Engadget](https://engadget.com/ai/ai-animation-studio-toonstar-will-turn-books-into-digital-shows-for-harpercollins-211419155.html)
- Rideo's own test, rideo-internal (Nov 29, 2026): one staged forest shot (5 s, 1280×720) re-rendered by `wan3.0-video-prime` from the clay previz plus two reference images "kept every tree, bush and rock, the camera's move, both walkers' paths and gait and the light of the clay render". It took 89 s with the clip inline and 137 s by URL. Frames drawn from words alone had broken a scene's geography between shots, with storyboard continuity at 4.5–6. — [rideo director-desk.md](/home/ubuntu/rideo/docs/design/director-desk.md)

### Inferences
- Editing 3D staging converges faster **for what 3D controls deterministically**: positions, eyelines, the action line, camera, lens and path. One re-render reproduces the edit, while a prompt edit re-rolls the layout too. Rideo's own test shows the geometry carries through.
- It does **not** converge faster for appearance or light, because every re-render re-rolls the look. Iterating on look should therefore happen on stills (look frames) and be frozen before video. This is what vendors are converging on: still previews, still-based previs-to-final, image-first anchors in VideoFrom3D.
- Successive video-to-video edits compound drift (Memory-V2V). Changing the 3D source and re-rendering from scratch avoids that compounding; chained edits of an already-generated take do not.
- The common structure across sources is previz or blocking, then look frames (stills, approved), then generation (image-to-video or video-to-video, driven by the previz), then edit and harmonise (a cross-shot edit, grade, upscale with Topaz). The production references are House of David, Asteria and Final Twist. In the shipped 3D cases (Final Twist, Pixomondo), the "re-render" is a real-time engine on an LED wall, not a diffusion model.
- Single-vendor dependence is a schedule risk: Critterz lost its core generator when Sora closed. A previz-centred pipeline whose 3D assets are model-agnostic (USD, splats) is easier to re-target.

### Gaps
- No controlled study or production log comparing the iterations or hours to an approved shot for 3D-edit-then-re-render against re-prompting.
- No numbers on generations per usable shot from independent productions in 2025–2026; the only data is invideo's.
- Critterz's actual 2026 pipeline after Sora (tools, use of 3D) is undisclosed. Toonstar, Promise and Staircase give no per-shot timing.
- No SIGGRAPH or FMX 2026 talk on AI re-rendering of previz was found in this pass. A search for The Third Floor's use of generative AI in 2026 found nothing.

## 4. Reusability: are 3D sets, characters, cameras and blocking reused across scenes and episodes, and does that lower cost per minute?

### Takeaway
Reuse is real at the asset level:
- Splat or scan sets reused across a production: Lightcraft's "scan once, work in it for the entire film", Final Twist's ten Marble environments, Marble's splat and mesh exports.
- Element and character libraries: Kling Elements, Wan and Seedance reference images.
- Per-title custom models: Asteria.
- Re-usable motion references: Wan and Seedance reference video, Kling Motion Control.

No source quantifies how reusing 3D sets changes cost per minute in an AI pipeline. The only per-minute figures are vendor claims ($315–$750 per finished minute of AI animation against $15k–30k+ for conventional 3D).

### Cited Findings
- Lightcraft CEO Eliot Mack: a location can be scanned once and worked in for the whole film. His example location costs "$3,000 a day". Spark keeps scenes, shots, scans, takes, assets and lens data in one shared graph, the "system of record", with a library of 300+ assets and 25+ environments. — [Radiance Fields](https://radiancefields.com/lightcraft-opens-the-spark-story-beta-putting-gaussian-splat-scans-at-the-center-of-browser-previs)
- Final Twist built ten environments with Marble plus artist refinement and used them on a 16K LED volume. The case study does not say whether environments were reused across episodes, and gives no savings figures. — [World Labs](https://www.worldlabs.ai/case-studies/from-archive-to-production)
- Marble exports splats (2M or 500k), meshes and video for Unreal, Unity, Houdini and Blender, and "Compose" joins several worlds. — [Radiance Fields](https://radiancefields.com/world-labs-formally-launches-marble-a-generative-world-model)
- Marble's Unreal docs list splat plugins and name Volinga for nDisplay virtual production. — [Marble docs](https://docs.worldlabs.ai/marble/export/gaussian-splat/unreal.md)
- Kling 3.0 saves people, props and settings into an asset library that the model recalls across generations and multi-shot sequences. — [fal Kling 3.0 guide](https://blog.fal.ai/kling-3-0-prompting-guide); [Kling](https://kling.ai/blog/kling-3-subject-binding-character-consistency)
- Wan 3.0 assigns documented roles to reference items: images as "character/object reference" or "style reference", and video as "camera movement/action reference". That lets the same character sheets and the same camera or action clip be reused across shots. — [Alibaba guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- Practitioners advise locking "multi-angle character sheets and location plates" first, attaching them to every generation, and fixing character designs and key locations before generating any footage (vendor guidance). — [invideo Seedance FAQ](https://invideo.io/faq/how-do-you-use-seedance-20-reference-to-video-for/); [invideo Arcane-style guide](https://invideo.io/faq/what-is-the-best-ai-workflow-for-producing-an-arcane/)
- Asteria trains a separate model per title from artist-made material, so one look is reused across a project. — [Topaz](https://www.topazlabs.com/news/asteria-is-building-the-future-of-filmmaking-with-hybrid-ai-workflows-and-topaz-video); [The Verge](https://www.theverge.com/ai-artificial-intelligence/694687/asteria-bryn-mooser-uncanny-valley-gen-ai)
- Cost per minute (vendor; unnamed productions):
  - AI animation runs about $315–$750 per finished minute.
  - The cheapest example, a 3-minute episode, cost about $950 in total.
  - An "Arcane-style" pipeline of two people and two days per episode comes to about $315 per minute.
  - Conventional 3D runs $15k–30k+ per minute, citing unnamed guides.
  — [invideo](https://invideo.io/faq/how-much-does-ai-animation-cost-per-minute-of-finished/); [invideo](https://invideo.io/faq/what-is-the-best-ai-workflow-for-producing-an-arcane/)
- Company-level claims: Toonstar says 80% faster and 90% cheaper; Staircase says under $500K per feature; Critterz budgeted under $30M against conventional animated-feature budgets. — sources as in section 3.

### Inferences
- In AI pipelines the marginal cost is dominated by generations: about $0.10–0.40/s, times 3–4 generations per usable shot (vendor figure). Reusing a 3D set therefore saves money mainly by **raising the usable rate**, with fewer re-rolls for continuity failures, and by letting continuity checks be automated against a known set. Saved modelling time is secondary, and generated sets (Marble) already make modelling cheap.
- Cameras and blocking reuse most easily as *data*: lens, camera path and marks in a shared scene graph (Lightcraft's model, USD). Rendered clips are tied to one cast and set. A desk that stores stagings per scene can re-render coverage for a revised scene at near-zero modelling cost; only the generation cost repeats.

### Gaps
- No independent study or production disclosure isolates set or asset reuse as a cost lever in AI video, by episode or by minute.
- Final Twist and Lightcraft do not report reuse counts. Toonstar's pipeline (rigs and assets) and per-episode cost are not public.

## 5. What would actually fix cross-shot continuity in rideo's previz → Wan 3.0 Prime pipeline (light and set changing across cuts, 3/10)?

### Takeaway
Rideo already gets layout and screen direction from 3D. The desk checks `line_crossed`, and the Wan 3.0 Prime take keeps every landmark, path and camera move. What changes across cuts is exactly what the request leaves free per shot:
- **The set's materials and colours.** The colour previz tells the model its colours are stand-ins, the prompt hands it "material and color", and place looks come only from reference images.
- **The light.** The previz has "plain light", and the storyboard is asked for "richer lighting".

The evidence points to fixing it by making set appearance and light **persistent inputs shared by every shot of a scene**, rather than something each independent generation invents:
- a lit, textured set, or a splat set, rendered for each shot;
- one approved location plate per scene;
- look frames frozen on stills and passed as first/last frames where possible;
- a scene-level harmonisation pass;
- a continuity judge that compares adjacent shots.

One-pass multi-shot models are a complement for short scenes, not a substitute: their measured gains are small, and the cross-shot gap persists.

### Cited Findings
- Rideo's previz take request sends the cast's and places' reference images plus the clay clip as `reference_video`, with **no first or last frame**, because Wan 3.0's references and frames are mutually exclusive. The prompt follows Wan's clay re-render recipe ("change nothing except material and color"). — [rideo director-desk.md](/home/ubuntu/rideo/docs/design/director-desk.md); [Alibaba guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- Rideo's colour previz uses "the clay's matte surfaces and plain light". Each set piece gets its model's colour, and "every prompt that sends a colour previz says the colours are stand-ins". The storyboard frame is asked for "richer lighting". The desk stages "the set, its sun and landmarks" and maps the scene's time of day. — [rideo previz.md](/home/ubuntu/rideo/docs/design/previz.md); [rideo director-desk.md](/home/ubuntu/rideo/docs/design/director-desk.md)
- In rideo's Nov 29, 2026 test, the Wan take kept "the light of the clay render" as well as the geometry, so light present in the previz does propagate. — [rideo director-desk.md](/home/ubuntu/rideo/docs/design/director-desk.md)
- Benchmarks show that state-of-the-art multi-shot systems "frequently reset background styles and character identities across cuts", with cross-shot scores 25.6–50% below per-shot quality. — [PersonaShot](https://arxiv.org/html/2608.16717)
- Lighting drift comes from statelessness, and the anchor must sit outside the model. — [HackerNoon](https://hackernoon.com/every-ai-generated-shot-invents-its-own-light-heres-how-to-keep-lighting-consistent)
- Rendering a persistent 3D memory along each camera path raised revisit consistency from about 12 to 19.1 PSNR, and human-rated static consistency from 2.44 to 3.38 on a 1–4 scale. — [arXiv 2506.05284](https://arxiv.org/html/2506.05284v1)
- Marble turns a coarse Chisel layout plus a prompt or image into a styled, lit, persistent world, exportable as splats or meshes. Productions put such worlds on LED volumes and shoot many setups in them. — [Radiance Fields](https://radiancefields.com/world-labs-formally-launches-marble-a-generative-world-model); [World Labs](https://www.worldlabs.ai/case-studies/from-archive-to-production)
- Wan 3.0 reproduces supplied first/last frames at "pixel level". Its video editing can change lighting while leaving unspecified parts unchanged, and its extension keeps "visual style and characters consistent". Reference video is capped at 15 s combined, and input plus output video at 30 s, so an edited clip can be at most 15 s. — [Alibaba guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide); [rideo director-desk.md](/home/ubuntu/rideo/docs/design/director-desk.md)
- Runway Aleph 2 applies one edit, including lighting changes, across the "relevant shots" of a multi-cut video of up to 30 s at 1080p. — [Runway](https://runway.com/news/introducing-aleph-2-and-edit-studio)
- Keyframe-first pipelines score best on aesthetics (StoryDiffusion+Wan2.2 at 0.5773 against HoloCine's 0.5598), while one-pass generation scores best on inter-shot consistency (0.7509 against 0.7364). — [HoloCine](https://arxiv.org/html/2510.20822v1)
- VideoFrom3D turns coarse geometry into finished video by drawing image-model anchor views first and interpolating with a video model. — [arXiv 2509.17985](https://arxiv.org/abs/2509.17985)
- Light can be an explicit, shared conditioning input: G-buffers plus lighting give consistent shadows and reflections across camera angles. — [DiffusionRenderer](https://research.nvidia.com/labs/toronto-ai/DiffusionRenderer/)
- Kling 3.0 generates up to 6 shots or about 15 s with Elements. Seedance 2.0 takes up to 3 reference videos and 9 images with multi-shot. Wan 3.0's multi-shot storyboard is documented only for text-to-video, without image references. — [fal](https://blog.fal.ai/kling-3-0-prompting-guide); [Seedance 2.0 report](https://arxiv.org/pdf/2604.14148); [Alibaba guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)

### Inferences
Ordered by expected impact, from the evidence above. These are hypotheses to A/B on rideo's first-pass harness, not measured results.

1. **Put the scene's light into the previz and tell the model to keep it.** Render every shot of a scene with one world-fixed key light (the staged sun's direction and elevation from `set.timeOfDay`, with cast shadows) and the same ambient/sky, instead of "plain light". Change the prompt from "change only material and color" to "keep the light direction, shadows and colour temperature". Rideo's own test shows the clay render's light survives into the take, so a consistent lit previz should give consistent light. Let the storyboard's "richer lighting" be specified once per scene: a fixed lighting spec, plus the master plate below.
2. **Make the set's look a shared asset, not a per-shot interpretation.**
   - (a) Per scene, render the master wide from the desk, plus a reverse master where coverage turns around, and restyle it once into an approved **location plate**. Pass that plate (and only that) as the place reference for every shot of the scene, always in the same position. For the colour previz, stop calling the *set's* colours stand-ins: keep them stand-ins for figures only.
   - (b) Stronger: lift the approved look into 3D, so the previz video itself carries the set's materials. Either texture or project the plate onto the desk's set pieces, or build the set as a Marble world from a Chisel-style layout of the desk primitives plus the plate, and render plates from each shot's camera. This is the 3D-memory result (rendered persistent geometry conditions each view) applied to cuts.
3. **Freeze look on stills, then animate.** For shots whose blocking is simple, derive the first and last frames from the previz (restyled with the plate and cast refs; approved and checked for continuity as stills) and use Wan 3.0's first/last-frame mode. That gives pixel-level reproduction of approved frames, at the cost of the previz motion reference, because the two modes are exclusive. Keep the `reference_video` route for complex blocking. This is the VideoFrom3D and keyframe-first pattern, which also explains why rideo's storyboard image-to-video outscored the clay re-render on look.
4. **Harmonise per scene after generation.** Assemble a scene's takes and run one lighting or look edit across all shots: Runway Aleph 2 takes up to 30 s of multi-cut video, while Wan 3.0 video editing takes at most 15 s per joined clip. Then apply a scene-level grade or LUT. Expect some drift per edit round (Memory-V2V), so do this once, not iteratively.
5. **Judge continuity against neighbours, not in isolation.** Add a per-cut check that compares adjacent shots' backgrounds and light with the scene's plate, using PersonaShot's scene/style and spatial-layout dimensions and EM-Vid's copy-paste-robust background continuity as templates. Re-roll only the failing shot, from its frozen inputs.
6. **Use one-pass multi-shot only for short, simple scenes.** Kling 3.0 (6 shots or about 15 s, Elements) and Seedance 2.0 (multi-shot, with up to 3 reference videos) share context across cuts. But nothing documents that they follow a multi-cut previz as a blueprint, and the measured consistency gains are small. Wan 3.0's own multi-shot mode cannot take image references.

### Gaps
- No measurement yet of whether Wan 3.0 keeps set textures or colours from a coloured previz rather than re-styling them. Rideo's doc notes that nothing has measured whether a video model carries a figure's colour.
- No measurement of whether a sun-lit, shadowed previz survives Wan's clay re-render as well as the plain light did.
- Unknown whether Seedance 2.0 or Kling 3.0 multi-shot follows a stitched multi-cut previz video for camera and blocking, or whether Wan 3.0's multi-shot will accept references.
- No public cost model for adding a harmonisation pass. Aleph 2 credits are unpublished. Wan 3.0 editing of a joined 15 s clip would cost about $3.7 at 1080p, if the RunComfy rate of $0.249/s applies to the output seconds.
