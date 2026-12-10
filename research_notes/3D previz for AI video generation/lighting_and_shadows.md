# Lighting and shadows: consistent light in AI video generation, and carrying a 3D previz light rig (sun direction, time of day, light rig) into generated video (2025–2026)

Researched 2026-12-10. Bracketed years show when a method or claim appeared; [older] marks pre-2025 work. "Search summary" means the claim comes from a search engine's digest of the linked page, not a full read of it. "Third-party" means the page is not from the vendor (Alibaba, Runway, Luma, Beeble, NVIDIA). Facts internal to rideo cite repo docs or the project memory by local path. The pipeline problem in the brief: a VLM scene review scored continuity 3/10, with "golden-hour backlight replaces the morning front light" and "sun direction and colour temperature flip after the first shot". The pipeline is Seedream storyboard frames drawn on a clay or colour previz, then Wan 3.0 Prime video.

## 1. Which signals carry light, which models and products relight or light-control video, what inputs they take, and whether any work with a hosted model like Wan 3.0

### Takeaway
Light reaches a generator in two ways. The first is a physically structured signal: G-buffers (normals, depth, base colour, roughness, metallic) plus an HDR environment map, or a proxy render under the target light (a shading map, radiance hints, or a PBR proxy). DiffusionRenderer, UniRelight, CamLit, LightIt, DiLightNet and LightCrafter work this way. The second is an appearance signal: text, a background video, reference images or relit frames. RelightVid, Light-A-Video, UniLumos, Lumen and IllumiCraft work this way, and so do the commercial editors (Runway Aleph, Luma Ray3 Modify, Beeble, and Wan 3.0's own "lighting revisions"). None of the structured conditioners can be fed into hosted Wan 3.0 Prime. Its API takes only text, a first frame (optionally a last frame), and reference images, videos and audio. So with Wan, light has to arrive as pixels (a keyframe, a reference image, or a reference video such as a lit previz render) or be fixed before or after generation.

### Cited Findings

**G-buffer plus environment-map neural rendering (NVIDIA line)**
- [2025] DiffusionRenderer (CVPR 2025) pairs an inverse renderer, which estimates G-buffers from video, with a forward renderer, which renders video from G-buffers and lighting. The forward renderer takes five per-pixel buffers, following the Disney BRDF: camera-space normals (3 channels), relative depth normalised to [−1, 1], base colour (3 channels), roughness and metallic. Each buffer is VAE-encoded and the five are stacked into a 20-channel latent. The HDR environment map becomes three panoramas: a Reinhard-tonemapped LDR image, a normalised log(E+1) image, and a map of per-pixel unit directions in camera coordinates. These enter through multi-resolution cross-attention; channel concatenation tested weaker. — [DiffusionRenderer, arXiv 2501.18590v2](https://arxiv.org/html/2501.18590v2)
- DiffusionRenderer does no explicit light transport. It "acts as a neural approximation of path-traced shading", and it learns shadows and inter-reflections from data:
  - about 150k synthetic videos (256 spp, OptiX-denoised, with extra primitives added to produce inter-reflections);
  - about 150k auto-labelled real clips (10,510 DL3DV10k videos × 15 segments).

  The academic model is built on Stable Video Diffusion and works on 24 frames at 512×512. It peaks at about 21 GB of GPU memory. On one A100, inverse rendering takes 9.7 s (20 steps) and forward rendering 20.3 s per 24-frame clip. Stated limitations: the model runs offline, and edits "may introduce slight variations in color or texture". — [arXiv 2501.18590v2](https://arxiv.org/html/2501.18590v2)
- The Cosmos version went public in June 2025. A Cosmos-based inverse checkpoint recovers the geometry and material buffers, and a forward checkpoint renders from those buffers plus an environment map. When relighting, shadows and reflections come from the new environment map alone, because the G-buffers hold no explicit shadow or reflection information (search summary). — [Project page](https://research.nvidia.com/labs/toronto-ai/DiffusionRenderer); [Cosmos inverse model card](https://huggingface.co/zianw/Diffusion_Renderer_Inverse_Cosmos_7B); [code](https://github.com/nv-tlabs/diffusion-renderer)
- [2025] UniRelight (NVIDIA, June 2025) "jointly estimates albedo and synthesizes relit outputs in a single pass" with a video diffusion model.
  - It argues that two-stage pipelines, which run inverse and then forward rendering, "are susceptible to error accumulation and often fail to produce realistic outputs under complex lighting conditions or with sophisticated materials".
  - It claims realistic "shadows, reflections, and transparency".
  - It is trained on synthetic multi-illumination data plus automatically labelled real videos. — [UniRelight, arXiv 2506.15673](https://arxiv.org/abs/2506.15673)
  - The UniRelight paper also says a DiffusionRenderer-style forward renderer is highly sensitive to errors in the estimated G-buffers and struggles with transparency and subsurface scattering (search summary). — [UniRelight paper PDF](https://research.nvidia.com/labs/toronto-ai/UniRelight/assets/UniRelight_paper.pdf)
- [2026] CamLit (Meta Reality Labs, March 2026) turns one RGB image, a camera path (Plücker rays) and a target HDR environment map into a relit novel-view video.
  - The environment map is encoded as DiffusionRenderer encodes it (LDR, log intensity and a direction map), then stacked channel-wise onto the latent.
  - The model is fine-tuned from Cosmos-Predict1-7B-Video2World on 56,975 RealEstate10K clips that DiffusionRenderer relit under random PolyHaven HDRIs (49 frames, 352×640).
  - Stated limits: an environment map cannot target an individual light source, and because view and lighting are denoised jointly, changing only the light may also change the views. — [CamLit, arXiv 2603.14241](https://arxiv.org/html/2603.14241)

**Shading, radiance-hint and PBR-proxy conditioning (the light is rendered, the appearance is generated)**
- [older, CVPR 2024] LightIt takes a normal map and a light direction with a solid angle, estimates direct shading, and conditions generation on that shading. Its premise is that diffusion models do not need fine-grained lighting detail (search summary). — [LightIt, arXiv 2403.10615](https://arxiv.org/html/2403.10615v2); [CVPR paper](https://openaccess.thecvf.com/content/CVPR2024/papers/Kocsis_LightIt_Illumination_Modeling_and_Control_for_Diffusion_Models_CVPR_2024_paper.pdf)
- [older, SIGGRAPH 2024] DiLightNet works in three stages (search summary):
  - A base model first makes a provisional image.
  - DiLightNet re-renders the foreground under the target light, using "radiance hints" computed on a rough proxy shape.
  - A background that fits the new light is then filled in.

  Feeding a raw light direction entangles lighting with the text embedding, which is why it uses radiance hints. The hints need not be exact, only good enough to steer the diffusion. — [DiLightNet, arXiv 2402.11929](https://arxiv.org/html/2402.11929v2)
- [2026] LightCrafter (CMU, July 2026; v3 October 2026) refines with video diffusion "a PBR rendering of the input under the target illumination". This "bakes illumination targets into the PBR proxy", so the diffusion model need not learn what an environment map means.
  - It is CogVideoX, trained on synthetic video pairs and unpaired real videos.
  - It claims that PBR-only renders "already outperform some prior art" but "struggle with effects like global illumination", and that diffusion refinement gives "long-form temporal consistency".
  - It claims to beat the prior state of the art on real-world relighting benchmarks. The abstract gives no numbers; the authors promise code, data and a benchmark. — [LightCrafter, arXiv 2607.08016](https://arxiv.org/abs/2607.08016)
- [2025] IllumiCraft conditions video generation on HDR video maps (lighting), synthetically relit frames (appearance cues, optionally with a static background image) and 3D point tracks (geometry). It also supports text-conditioned relighting. — [IllumiCraft, arXiv 2506.03150](https://arxiv.org/abs/2506.03150)

**Appearance-, text- or reference-conditioned video relighting**
- Relighting video one frame at a time with an image model breaks down. The Light-A-Video abstract says: "A simple application of image relighting models on a frame-by-frame basis leads to several issues". — [Light-A-Video, arXiv 2502.08590](https://arxiv.org/abs/2502.08590)
- [2025] RelightVid (January 2025) "can accept background video, text prompts, or environment maps as relighting conditions".
  - It is trained on in-the-wild videos with illumination augmentations, plus rendered videos under extreme dynamic lighting.
  - It claims "high temporal consistency without intrinsic decomposition". — [RelightVid, arXiv 2501.16330](https://arxiv.org/abs/2501.16330)
  - It builds on IC-Light (search summary). — [RelightVid HTML](https://arxiv.org/html/2501.16330v1)
  - IllumiCraft evaluates it on 16 frames, the length it supports natively, and on 49-frame clips (search summary). — [IllumiCraft PDF](https://arxiv.org/pdf/2506.03150)
- [2025] Light-A-Video (February 2025) needs no training. It has two parts:
  - **Consistent Light Attention** adds cross-frame interaction inside the image relighter's self-attention, to keep the light source stable.
  - **Progressive Light Fusion** linearly blends the source appearance with the relit appearance, based on "light transport independence". — [arXiv 2502.08590](https://arxiv.org/abs/2502.08590)

  UniLumos benchmarks it with CogVideoX-2B and with Wan2.1 as the video model, and describes it as buying frame-to-frame agreement with repeated model passes (search summary). — [UniLumos](https://arxiv.org/html/2511.01678v1)
- [2025] UniLumos (November 2025) is a fine-tune of Wan2.1-T2V-1.3B.
  - Inputs: a source image or video, a subject mask, and a target lighting condition given as "an image, video, or text description". HDR maps are not an input.
  - Training adds depth and normal feedback from a frozen estimator (Lotus), applied to decoded RGB in 40% of each batch.
  - It is tested on 49-frame videos at 832×480 and claims to be more than 20× faster than earlier video relighting. — [UniLumos, arXiv 2511.01678](https://arxiv.org/html/2511.01678v1)
- [2025] Lumen (August 2025) relights from a source video and "flexible textual description" of the lighting and background. It is built on "large-scale video generative models", but the abstract names none. It is trained on video pairs rendered in a 3D engine, plus HDR-based lighting simulation applied to real footage. — [Lumen, arXiv 2508.12945](https://arxiv.org/abs/2508.12945)
- [older → 2025] LumiSculpt (v1 October 2024, v2 August 2025) is a plug-and-play text-to-video module that controls the intensity, position and trajectory of "an assumed light source". It learns from "reference image sequences with customized lighting conditions" and comes with LumiHuman, a portrait-lighting dataset. — [LumiSculpt, arXiv 2410.22979](https://arxiv.org/abs/2410.22979)
- Other light-control work, known from titles and search summaries only:
  - VidCRAFT3: camera, object and lighting control for image-to-video. — [arXiv 2502.07531](https://arxiv.org/pdf/2502.07531)
  - LightCtrl (2026): training-free, controllable video relighting along a user-specified light path. — [arXiv 2603.27083](https://arxiv.org/abs/2603.27083)
  - LiveLight (August 2026): real-time streaming video relighting with interactive control. — [arXiv 2608.01771](https://arxiv.org/abs/2608.01771v1)
  - LuxDiT: lighting estimation with a video diffusion transformer. — [arXiv 2509.03680](https://arxiv.org/pdf/2509.03680)

**Commercial products**
- [2025] Beeble SwitchLight 3.0 (November 2025) is a video-to-PBR model that analyses several frames at once for flicker-free output (search summary).
  - Outputs: normal, base colour, metallic, roughness and specular maps, plus alpha and depth, exported as 16-bit multichannel EXR.
  - Limits: in the cloud, 2K and about a minute or 2,000 frames; the desktop Beeble Studio handles 4K and up to an hour of video on a local GPU.
  - Relighting happens in the app or in other tools that read these passes. — [CG Channel](https://www.cgchannel.com/2025/11/beeble-launches-switchlight-3-0/); [RedShark](https://www.redsharknews.com/beeble-studio-switchlight-3-0-4k-ai-relighting); [CineD](https://www.cined.com/beeble-studio-launches-with-local-4k-ai-relighting-and-switchlight-3-0-engine/); [Beeble docs](https://docs.beeble.ai/beeble-studio/video-to-vfx)
  - SwitchLight 2.0 (July 2025) extended PBR maps to whole scenes. — [80.lv](https://80.lv/articles/switchlight-2-0-now-generates-pbr-maps-for-entire-scenes); [CG Channel](https://www.cgchannel.com/2025/07/beeble-launches-next-gen-video-to-pbr-ai-model-switchlight-2-0/)
  - An earlier CG Channel article noted that uploads may feed model development (search summary).
- Runway relights existing clips from a prompt (July 2025), in Aleph and now Aleph 2. — [PetaPixel](https://petapixel.com/2025/07/29/runways-new-model-can-transform-existing-video-footage-using-just-a-prompt); [No Film School](https://nofilmschool.com/runway-aleph-light-manipulation); [Aleph 2 launch](https://runwayml.com/news/introducing-aleph-2-and-edit-studio)
  - The Aleph 2.0 prompting guide advises naming the light's origin, angle and quality and keeping the rest of the frame unchanged (search summary). — [Runway help](https://help.runwayml.com/hc/en-us/articles/52150503729171-Aleph-2-0-Prompting-Guide)
  - A "Relight Scene" app takes an uploaded clip and a requested look, such as golden hour. — [Runway app](https://runwayml.com/apps/relight-scene)
  - Scenario's write-up lists relighting under the original Gen-4 Aleph. — [Scenario](https://help.scenario.com/en/articles/runway-aleph-the-essentials/)
- Luma Ray3 Modify (rolled out December 18, 2025) lists relighting as a Modify Video use case, alongside wardrobe and environment swaps. — [Luma](https://lumalabs.ai/blog/news/ray3-modify); [TechCrunch](https://techcrunch.com/2025/12/18/luma-releases-a-new-ai-model-that-lets-users-generate-a-video-from-a-start-and-end-frame)
  - YourStory describes it as keeping relit shots physically and narratively consistent. — [YourStory](https://yourstory.com/ai-story/luma-ai-ray3-modify)
  - ComfyUI's Ray 3.2 edit node takes a clip and a new prompt, with relighting among its edits and the motion preserved. — [Comfy docs](https://docs.comfy.org/built-in-nodes/LumaRay32VideoEditNode.md)
  - Adobe's Firefly page says Ray3.14 can change a clip's time of day. — [Adobe](https://www.adobe.com/products/firefly/partner-models/luma-ai.html)
  - No dedicated lighting parameter is documented; relighting looks prompt-driven (search summary).
- Magnific AI Relight "lets you place and shape light directly on an already-generated image or video" and can carry lighting over from a reference picture. This is a practitioner quoting Magnific's page, not a test. — [HackerNoon](https://hackernoon.com/every-ai-generated-shot-invents-its-own-light-heres-how-to-keep-lighting-consistent)

**Hosted Wan 3.0 and Wan 3.0 Prime**
- Third-party summaries report:
  - a beta from August 6, 2026 and a broad launch on August 24, 2026, with docs still calling it a preview in mid-October;
  - no public weights or licence as of October 1;
  - up to 30 s at 1080p, with audio generated in the same pass;
  - "Omni-Reference" inputs: images, audio, video, and documents or webpages. — [KreatorFlow](https://kreatorflow.ai/news/wan-3-release-date-and-api-price); [wan30.video](https://wan30.video/blog/latest-wan-model/); [Morphic](https://morphic.com/resources/models/wan-3-0)
- Wan 3.0 Prime (`wan3.0-video-prime`), per a third-party page with specs as of November 7, 2026. — [HF "wanvideo/wan-3-0-prime"](https://huggingface.co/wanvideo/wan-3-0-prime)
  - **Modes:** text-to-video, first frame, first and last frame, reference-based generation, editing and extension.
  - **References:** up to 10 images, up to 5 videos (15 s combined), up to 5 audio clips (15 s combined), 20 assets in all.
  - **Mixing rule:** strict frame inputs "can't be mixed with reference material".
  - **Duration:** with video input, input plus output may not exceed 30 s.
  - **Output:** MP4 at 30 fps, 480p, 720p or 1080p, 2–30 s.
  - **Editing:** an existing video can be the start of "element replacement", "style changes" or "lighting revisions".
  - **Not documented:** a lighting parameter, and multi-shot output.
  - **Cost:** Prime is 8, 16 and 31 credits per second at 480p, 720p and 1080p, and reference seconds count toward the bill.
- Comfy's hub lists a Prime image-to-video model (first frame plus an optional last frame) and a separate Prime reference-to-video model. Comfy's Japanese reference says an audio URL can't be combined with `reference_video_urls`. Lighting appears only as prompt text (search summary). — [Comfy hub](https://comfy.org/hub/models/wan-3-0-prime-image-to-video.md); [Comfy JP reference](https://docs.comfy.org/ja/development/comfy-router/models/wan/wan3-0-video-prime/code); [Runware schema](https://runware.ai/docs/models/alibaba-wan3-0-prime)
- Rideo's own test on November 29, 2026: `wan3.0-video-prime` re-rendered one staged shot (two figures walking a forest trail toward a tracking camera, 5 s, 1280×720) from two reference images and the previz line. The take kept "every tree, bush and rock, the camera's move, both walkers' paths and gait and the light of the clay render", and drew the two pandas of the references. — [docs/design/director-desk.md](/home/ubuntu/rideo/docs/design/director-desk.md) (lines 352–357)
  - The prompt that worked asked to change "nothing except materials and colors". — [project memory, previz-clay-rerender.md](/home/ubuntu/.claude/projects/-home-ubuntu-rideo/memory/previz-clay-rerender.md)

### Inferences
- Hosted Wan 3.0 sees light only as pixels and words. That leaves four ways to carry light into it:
  1. The first frame: an image-to-video clip inherits it.
  2. Reference images, which steer light weakly.
  3. A reference video such as the previz render. Rideo's test shows this carries the light along with the layout.
  4. Editing an existing clip with a "lighting revision" prompt.

  G-buffers, environment maps, shading maps and light-direction vectors cannot be passed in natively. They must either be baked into an RGB frame or clip that Wan copies, or be used by an open model run before or after Wan.
- Tools that can run alongside Wan 3.0 today:
  - **Open models** for relighting keyframes or clips: UniLumos (Wan2.1-1.3B base), Light-A-Video with Wan2.1, DiffusionRenderer-Cosmos (one environment map for every shot of a scene), and CamLit. All of them run at roughly 480p–720p and 16–49 frames, against Wan 3.0's 1080p and 30 s. They suit relighting keyframes before image-to-video better than finishing whole clips.
  - **Commercial relighters:** Runway Aleph 2, Luma Ray3 Modify and Beeble, as finishing steps. In rideo every image or video model call must go through mm-gateway (AGENTS.md), so each would first need a gateway route.
- The structured-signal results (DiffusionRenderer's environment-map conditioning, LightCrafter's lit PBR proxy) point to the most controllable shape for a 3D-previz pipeline:
  1. Define one environment or sun per scene.
  2. Render it into every shot's proxy.
  3. Let the generator add the appearance.

  With hosted Wan that becomes "a lit previz as the reference video" or "a lit keyframe as the first frame".

### Gaps
- IC-Light's own paper (ICLR 2025) and repo were not fetched, so its training scale and conditioning modes are not confirmed here.
- No first-party Alibaba documentation for Wan 3.0 or Prime was found; every spec above comes from third-party pages. Unconfirmed:
  - whether "lighting revisions" can take a lighting reference image;
  - whether Wan 3.0 renders several shots in one request.
- Runway, Luma and Beeble publish no quantitative relighting evaluation that I found.
- The Cosmos DiffusionRenderer checkpoints' resolution and length were not verified; only the academic 512×512, 24-frame setup was.
- The relighting LoRA reported for Wan2.2-Animate (matching an inserted character to the scene's light) was not verified in this session.

## 2. Cross-shot lighting consistency: what makes light direction and colour temperature flip between separately generated shots, which practices fix it, and what would fix rideo's "golden-hour backlight replaces the morning front light"

### Takeaway
Light flips because each shot's keyframe or first frame is drawn independently from words, and time-of-day words are weak while style words leak into the light. What works is image-level anchoring:
- one lit reference for the scene (the master or wide shot) fed to every shot;
- one multi-shot request per scene;
- remaking shots from a locked frame rather than a rewritten prompt;
- after generation, a shot-match grade, which fixes colour temperature but not direction.

In rideo the cause is specific. Storyboard frames drawn on a previz (prompt version 4 and later) get no scene reference frame. Their previz is plain-lit and labelled "structure only", and the request asks for "richer lighting … in the film's look". So nothing at the pixel level carries the scene's sun from shot to shot, and Wan inherits whatever light each keyframe invented. The fix:
1. Render the desk's sun, as one shared directional light with cast shadows, into every shot's previz.
2. Tell the image and video models to keep that light, in one sentence computed from the geometry.
3. Give storyboard frames back a light-only scene reference.
4. Make the continuity check retry on light mismatches.
5. Grade per scene.

### Cited Findings

**Why light flips: external sources**
- A practitioner post (opinion, untested) says:
  - "Every clip a video model produces comes from a single, stateless call."
  - "AI video models re-light every shot from scratch because a text prompt describes a mood, not a fixed light source."
  - "Small wording changes produce real drift."

  Its one example: a wide forge shot had an orange key light from camera-left; a close-up generated about twenty minutes later put the key on camera-right, flat and white. — [HackerNoon, F. Houbre, 2026-07-23](https://hackernoon.com/every-ai-generated-shot-invents-its-own-light-heres-how-to-keep-lighting-consistent)
- A vendor frames the job as "shot reconciliation", because every generation tends to bring its own colour cast and thin metadata (search summary). — [invideo](https://invideo.io/blog/davinci-color-grading-ai/)
- No research paper targets lighting continuity across cuts directly. The closest multi-shot work targets the consistency of entities and settings instead (search summary):
  - GroundShot schedules shots around entities. — [GroundShot, arXiv 2606.20799](https://arxiv.org/pdf/2606.20799)
  - FilmWeaver generates multi-shot video autoregressively with a cache. — [FilmWeaver, arXiv 2512.11274](https://arxiv.org/html/2512.11274v1)
  - Vendor FAQs and practitioner posts suggest anchoring on an establishing shot or the previous clip and writing a lighting plan first. — [invideo FAQ](https://invideo.io/faq/how-do-you-maintain-consistent-lighting-across-multiple/)

**Why light flips: rideo's own evidence**
- Generating a whole scene in one multi-shot request "keeps the light, the set and the faces continuous across cuts". — [docs/design/multi-shot.md](/home/ubuntu/rideo/docs/design/multi-shot.md)
  - Two remakes of scene 7 made from new keyframes "came back at sunset and among rocks that the sequence did not have".
  - Remakes started from the sequence segment's own first frame keep "the sequence's light, water and props".
- Prompt words leak light even when a first frame is given. The swimming film's style said "a warm orange sunset glow in the final scenes", and 4 of the 8 morning takes of its pilot ended at sunset. Since then, frame-started video prompts leave out the style's palette and lighting, and the time of day is kept out of the style. — [docs/design/continuity.md](/home/ubuntu/rideo/docs/design/continuity.md) (lines 174–178)
- Storyboard frames drawn without a scene reference drift. The swimming demo drew 16 frames of two scenes with no reference; the storyboard review scored their continuity 5 in all three rounds, and "the shoreline and the sun swapped sides". — [docs/design/storyboard.md](/home/ubuntu/rideo/docs/design/storyboard.md) (lines 85–90)
- The keyframe path has a scene reference frame. Each later shot's keyframe gets the first shot's keyframe as one more image, with: "The last image is the scene reference: match its place, light, weather and colours, not its composition or people." Video requests do not get it, because their keyframe is already the first frame. — [docs/design/continuity.md](/home/ubuntu/rideo/docs/design/continuity.md) (lines 236–246)
- Prompt version 4, which new projects get as part of version 5, removes it for the previz path: "frames drawn from a previz are drawn without the scene's opening frame". — [docs/design/continuity.md](/home/ubuntu/rideo/docs/design/continuity.md) (line 19)
  - A previz-path frame gets the previz poster as "the approved previz of this frame (its structure only)".
  - It is asked to "finish it: clean line art, full colour, richer lighting, rendering and post-processing in the film's look … no clay, grey or untextured surface left". — [docs/design/previz.md](/home/ubuntu/rideo/docs/design/previz.md) (lines 390–397)
- The previz's default `colour` look renders "the clay's matte surfaces and plain light". — [docs/design/previz.md](/home/ubuntu/rideo/docs/design/previz.md) (line 315)
  - The desk's stage brief carries "the set, its sun and landmarks". — [docs/design/previz.md](/home/ubuntu/rideo/docs/design/previz.md) (line 89)
  - `set.timeOfDay` maps the scene's words to a desk setting. Dawn, sunrise and early morning map to `dawn`; golden or magic hour to `golden_hour`; dusk, sunset and evening to `dusk`; morning to `morning`; and so on. Anything else, such as "day", becomes null, which means "the desk's daylight". — [docs/design/director-desk.md](/home/ubuntu/rideo/docs/design/director-desk.md) (line 166)
  - Every written scene records continuity including "the light (where the sun is)". — [docs/design/continuity.md](/home/ubuntu/rideo/docs/design/continuity.md) (lines 42–43)
- Rideo's gate checks:
  - The continuity check, which compares a take with the scene reference frame on place, light, weather and palette, is advisory: it "never" fails an attempt.
  - The temporal check fails a take whose ffmpeg scene score inside the shot reaches 0.45. — [docs/design/continuity.md](/home/ubuntu/rideo/docs/design/continuity.md) (line 257)
- In rideo's clay re-render work, each redraw brought new random faults, including "a sun glow" where the sky drew a sun. — [project memory, previz-clay-rerender.md](/home/ubuntu/.claude/projects/-home-ubuntu-rideo/memory/previz-clay-rerender.md)

**Practices that fix it: external sources**
- The same practitioner post (untested) recommends:
  - a lighting plan per scene, written before generating;
  - one concrete source sentence pasted identically into every shot;
  - colour temperature as a number ("3200K tungsten");
  - lighting the widest shot first and using its frame as the reference for closer shots;
  - matching the key-light direction across coverage;
  - a light log, locked wording, and reviewing frames at full size;
  - fixing a broken shot by regenerating "against the locked reference image, not a rewritten sentence";
  - relighting as a separate step. — [HackerNoon](https://hackernoon.com/every-ai-generated-shot-invents-its-own-light-heres-how-to-keep-lighting-consistent)
- Runway's Aleph 2.0 guide: name the light's origin, angle and quality, and say what stays unchanged. — [Runway help](https://help.runwayml.com/hc/en-us/articles/52150503729171-Aleph-2-0-Prompting-Guide)
- Luma Ray3 Modify relights while keeping the motion, and is pitched at consistent relit shots. — [YourStory](https://yourstory.com/ai-story/luma-ai-ray3-modify); [Comfy docs](https://docs.comfy.org/built-in-nodes/LumaRay32VideoEditNode.md)
- Grading tools (none tested on generated footage, per search summary):
  - DaVinci Resolve's built-in colour match aligns one clip's colour profile with another's. — [Tutsplus](https://photography.tutsplus.com/tutorials/how-to-match-colors-between-video-clips-using-davinci-resolve--cms-29309)
  - Imagen's AI grading runs on Resolve and Premiere timelines; a paid-partnership review timed about 10 minutes for a 3-minute sequence. — [Shotkit](https://shotkit.com/imagen-video-review/)
  - FilmaticAI's ColorClone matches footage from different cameras. — [No Film School](https://nofilmschool.com/match-footage-from-different-cameras)
- In Wan 3.0 Prime, strict frame inputs cannot be mixed with reference material (third-party doc). An image-to-video request therefore cannot also carry a separate lighting reference image. — [HF page](https://huggingface.co/wanvideo/wan-3-0-prime)

### Inferences
- **Root cause, high confidence from the docs.** In the previz path nothing at the pixel level carries the scene's light from shot to shot:
  - the previz poster is plain-lit and declared "structure only";
  - the scene reference frame is withheld (the version 4 rule);
  - Seedream is asked for "richer lighting … in the film's look".

  Each keyframe re-decides the sun's direction and colour temperature, and Wan inherits it, as the scene 7 remakes show. The first shot follows the scene line's time-of-day word; later shots drift, which matches "flip after the first shot".
  - Unsourced hypothesis: image models' "cinematic" prior favours warm backlight, which would explain golden-hour backlight in particular.
- **Fixes, by expected impact:**
  1. **One real sun per scene, rendered into every previz.** Persist the sun's azimuth (chosen once per set), its elevation from `timeOfDay`, and its colour. Render it as a directional key with hard cast shadows and a sky fill, not "plain light". Because every shot shares the set's sun while the cameras move, each shot's front, side or back light follows from geometry. A reverse angle may correctly turn front light into back light, so the reviewer should be told each shot's expected relation, to avoid false flags. Don't render a visible sun disc: the memory note records a stray "sun glow".
  2. **Keep the previz's light in the storyboard request.** Replace "(its structure only)" and "richer lighting … film's look" with a light sentence computed per shot from the desk: the camera's yaw against the sun's azimuth gives the key side and the shadow direction, plus the time of day and one fixed colour-temperature number per scene. The sentence is identical in wording across the scene and correct by construction: the practitioner's "fixed source sentence", derived from geometry. Put the same sentence in the Wan prompt.
  3. **Give previz-path storyboard frames back a light reference** without the layout leakage that led to the version 4 rule. Two options to test:
     - the scene's approved first keyframe with "match its light and colours only";
     - a neutral light card rendered by the desk under the scene's sun, such as a grey sphere and a shadow-casting post. This mirrors VFX grey-ball practice and is an untested inference.

     Measure both for layout leakage.
  4. **Gate on light.** Let the continuity check retry an attempt whose key side, shadow direction or warm/neutral/cool reading disagrees with the desk's computed expectation, not only with the reference frame. LumosBench (section 4) shows a VLM can score such attributes one at a time.
  5. **Video stage.** Keep frame-started remakes and multi-shot groups, which already preserve light per multi-shot.md. In Prime reference mode a correctly lit previz carries its light, as the November 29 test kept "the light of the clay render". Because frames and references cannot be mixed, choose one route per scene.
  6. **Post.** Grade each scene against its reference shot (colour match, or one LUT per scene) to remove leftover colour-temperature and exposure differences. Grading cannot fix sun direction.
  7. **Relighting fallback.** Regenerate a shot whose direction flipped from a locked frame. Aleph 2, Ray3 Modify or Beeble could relight instead, but they are prompt-driven, publish no accuracy numbers, and would need mm-gateway routes.

### Gaps
- No controlled study compares reference-frame anchoring, multi-shot generation and grading for lighting continuity; the practitioner advice is untested.
- Public pages don't confirm whether Wan 3.0 or Prime renders several shots in one request; rideo's gateway `limits.max_shots` for the pinned model is the thing to check.
- No evidence was found on how reliably Seedream follows a written light direction or a light-only reference image.

## 3. Can a previz light pass (sun direction, shadows on a clay render) be passed as a conditioning signal without importing the clay look?

### Takeaway
In research, yes. Light can be passed as a coarse render that ignores materials while the appearance comes from text, references or albedo:
- LightIt: shading computed from normals and a light direction;
- DiLightNet: "radiance hints" rendered on a rough proxy, which need not be exact;
- DiffusionRenderer: G-buffers plus an HDR map;
- LightCrafter: a PBR proxy under the target light.

Each of these needs its own trained conditioning branch, and hosted Wan 3.0 has none. With Wan, the light pass has to travel inside an RGB frame or reference video. Rideo's own test shows this already works: Wan 3.0 Prime, re-rendering a clay previz with character references and "nothing except materials and colors", kept the clay render's light and layout while replacing the clay figures. In practice, the references and the prompt keep the clay look out; nothing separates the light from the render. The open problem is that the previz's light today is "plain".

### Cited Findings
- [older] LightIt conditions on a shading map computed from normals and a light direction. — [LightIt](https://arxiv.org/html/2403.10615v2)
- [older] DiLightNet renders radiance hints on a rough proxy. The hints need not be exact, and direct light-direction conditioning entangles with the text. — [DiLightNet](https://arxiv.org/html/2402.11929v2)
- DiffusionRenderer renders from ground-truth synthetic G-buffers plus an environment map, with no input photo. Table 1 (scenes, PSNR / SSIM / LPIPS):

  | Method | PSNR | SSIM | LPIPS |
  |---|---|---|---|
  | DiffusionRenderer | 26.0 | 0.780 | 0.201 |
  | SSRT (path traced) | 24.8 | 0.899 | 0.113 |
  | DiLightNet | 20.7 | 0.630 | 0.300 |
  | RGB↔X | 18.5 | 0.645 | 0.302 |

  On single objects, SSRT (29.4 dB) and split-sum (28.7) beat it (28.3). The G-buffers carry no shadow information; shadows come from the environment map through learned shading. — [arXiv 2501.18590v2](https://arxiv.org/html/2501.18590v2)
- UniRelight: two-stage G-buffer pipelines accumulate errors, whereas joint albedo-and-relight generation handles shadows, reflections and transparency. — [arXiv 2506.15673](https://arxiv.org/abs/2506.15673)
- LightCrafter bakes the illumination into a PBR proxy and lets diffusion refine it; PBR-only renders "struggle with effects like global illumination". — [arXiv 2607.08016](https://arxiv.org/abs/2607.08016)
- IllumiCraft conditions on HDR video maps and relit frames, separately from 3D point tracks for geometry. — [arXiv 2506.03150](https://arxiv.org/abs/2506.03150)
- Cosmos-Transfer does sim-to-real with multiple controls: a blurred "vis" input, edges, depth and segmentation. — [Cosmos-Transfer1, arXiv 2503.14492](https://arxiv.org/pdf/2503.14492)
  - An intralogistics benchmark reports that blur at weight 0.1 plus edges at 0.4 anchors the layout and general look while leaving lighting and surface detail open. — [arXiv 2610.28432](https://arxiv.org/pdf/2610.28432)
  - NVIDIA's blog pairs vis with edges for day-to-night relighting (search summary). — [NVIDIA blog](https://developer.nvidia.com/blog/how-to-scale-data-generation-for-physical-ai-with-the-nvidia-cosmos-cookbook)
  - NVIDIA's VSS 3.2.0 docs name Cosmos 3 as Transfer 2.5's successor, with blur among its Generator controls (search summary). — [NVIDIA VSS docs](https://docs.nvidia.com/vss/3.2.0/warehouse-docs/Sim2Real-Data-Transfer.html)
- Rideo: Wan 3.0 Prime, given the clay previz, two reference images and "nothing except materials and colors", kept the light and drew the pandas. — [docs/design/director-desk.md](/home/ubuntu/rideo/docs/design/director-desk.md); [project memory](/home/ubuntu/.claude/projects/-home-ubuntu-rideo/memory/previz-clay-rerender.md)
- Rideo's colour previz look is "the clay's matte surfaces and plain light". — [docs/design/previz.md](/home/ubuntu/rideo/docs/design/previz.md)

### Inferences
- For rideo's reference-video path, the previz already is the light pass; it just carries plain light. Rendering a directional sun with cast shadows into the colour previz should transfer the sun's direction and the shadows' direction the same way "the light of the clay render" transferred, with no new model.
  - Colour temperature probably transfers less well from colour-coded or grey surfaces (inference), so state it in words and enforce it in grading.
  - The Cosmos-Transfer evidence suggests a weak, blurred render does not lock lighting. Light transfers when the render is the main visual reference, as in rideo's reference-video test.
- For Seedream storyboard frames, the previz poster is the only image that is consistent with the geometry. "Keep its light direction and shadows; replace its materials and colours" (the wording of the Wan re-render) is the hosted-model counterpart of DiLightNet's radiance hints.
- A separate light-only RGB pass (neutral grey shading with shadows, or a light-probe card) is the closest hosted-model counterpart of LightIt's shading maps. Nothing shows that hosted image or video models read such a pass as lighting rather than as content, so test it before adopting it.
- If rideo ever runs its own relighter (an open-model route):
  1. Have the desk render per-shot normals and depth, plus a per-scene HDR sky-and-sun environment map.
  2. Take base colour from the Seedream keyframe by inverse rendering.
  3. Forward-render with DiffusionRenderer-Cosmos or CamLit, or refine like LightCrafter.

  This is research's "render-to-video" path, at research resolutions.

### Gaps
- No published test passes a shading-only or shadow-only RGB pass as a reference to a hosted video model (Wan, Veo, Kling, Seedance).
- No video paper conditions on a shadow map alone; LightIt and DiLightNet work on images [older].
- LightCrafter's numbers, and how much of the proxy's appearance it keeps versus replaces, were not available (abstract only).

## 4. Quantitative evidence: relighting benchmarks, user studies, temporal flicker metrics

### Takeaway
The evidence is thin and unstandardised. Papers report per-paper PSNR, SSIM and LPIPS on synthetic pairs, a VBench-style motion-smoothness score (R-Motion), attribute scores judged by a VLM (LumosBench), and FID/FVD. User studies are rare; DiffusionRenderer's is the main one. Video-native relighting clearly beats per-frame relighting on smoothness. No benchmark measures whether separately generated shots agree on light, and commercial tools publish no numbers.

### Cited Findings
- UniLumos Table 1, video (49 frames, 832×480; R-Motion is VBench-style temporal smoothness, lower is better; "Avg." is lighting consistency over six attributes; Dense L2 is depth/normal error). — [arXiv 2511.01678](https://arxiv.org/html/2511.01678v1)

  | Method | PSNR | SSIM | LPIPS | R-Motion | Avg. | Dense L2 |
  |---|---|---|---|---|---|---|
  | IC-Light per frame | 20.132 | 0.851 | 0.133 | 2.437 | 0.672 | 0.432 |
  | Light-A-Video + CogVideoX | 19.851 | 0.859 | 0.124 | 1.784 | 0.641 | 0.383 |
  | Light-A-Video + Wan2.1 | 20.784 | 0.876 | 0.129 | 1.582 | 0.682 | 0.371 |
  | UniLumos | 25.031 | 0.891 | 0.109 | 1.436 | 0.871 | 0.147 |

- UniLumos ablation: removing all depth and normal feedback drops PSNR from 25.031 to 21.433 and raises Dense L2 from 0.147 to 0.297.
  - StanfordOrb (PSNR / R-Motion): IC-Light per frame 24.132 / 1.742; Light-A-Video + Wan2.1 25.784 / 1.241; UniLumos 26.512 / 1.103.
  - Navi: UniLumos has the best PSNR (24.977) but only the second-best LPIPS (0.120, against Light-A-Video + Wan2.1's 0.116), contrary to the text's claim. — [UniLumos](https://arxiv.org/html/2511.01678v1)
- LumosBench has 2,000 prompts over six lighting attributes: direction, light-source type, intensity, colour temperature, change over time, and optical effects. Qwen2.5-VL judges each attribute. — [UniLumos](https://arxiv.org/html/2511.01678v1)

  | Model | Direction | Colour temp. | Temporal | Avg. |
  |---|---|---|---|---|
  | Wan2.1-14B | 0.871 | 0.829 | 0.737 | 0.735 |
  | HunyuanVideo-13B | — | — | — | 0.690 |
  | Wan2.1-1.3B | — | — | — | 0.607 |
  | UniLumos | 0.893 | 0.813 | 0.662 | 0.773 |
  | Light-A-Video + Wan2.1 | — | — | — | 0.553 |
  | IC-Light per frame | — | — | — | 0.468 |

  The paper reports no user study and no flicker or warping-error metric.
- DiffusionRenderer relighting, which includes inverse rendering. — [arXiv 2501.18590v2](https://arxiv.org/html/2501.18590v2)
  - Table 2, PSNR / SSIM / LPIPS:

    | Method | Objects | Scenes |
    |---|---|---|
    | DiffusionRenderer | 27.50 / 0.918 / 0.067 | 24.63 / 0.756 / 0.257 |
    | Neural Gaffer | 26.39 / 0.903 / 0.086 | 20.75 / 0.633 / 0.343 |
    | DiLightNet | 23.79 / 0.872 / 0.087 | 18.88 / 0.576 / 0.344 |

  - ColorVideoVDP (JOD, objects / scenes): DiffusionRenderer 6.77 / 6.40; Neural Gaffer 6.49 / 3.47; DiLightNet 5.44 / 2.99.
  - User study: 70 synthetic scenes, 9 votes per pair, decided by majority. On scenes humans preferred DiffusionRenderer 72% vs SSRT, 75% vs split-sum, 85% vs RGB↔X and 65% vs Neural Gaffer (relight). On objects humans preferred SSRT and split-sum (DiffusionRenderer won only 37% and 43%). GPT-4V as judge flipped against SSRT (40% on scenes, 57% on objects).
- CamLit against DiffusionRenderer on relighting: FID 13.731 vs 14.088, FVD 109.27 vs 103.98. Neither metric isolates lighting accuracy, and no user study was run. — [arXiv 2603.14241](https://arxiv.org/html/2603.14241)
- The abstracts of RelightVid, Light-A-Video, UniRelight, Lumen, LumiSculpt, IllumiCraft and LightCrafter give no numbers, only qualitative claims of temporal consistency. — [RelightVid](https://arxiv.org/abs/2501.16330); [Light-A-Video](https://arxiv.org/abs/2502.08590); [UniRelight](https://arxiv.org/abs/2506.15673); [Lumen](https://arxiv.org/abs/2508.12945); [LumiSculpt](https://arxiv.org/abs/2410.22979); [IllumiCraft](https://arxiv.org/abs/2506.03150); [LightCrafter](https://arxiv.org/abs/2607.08016)
- Lumen's benchmark tests "foreground preservation and video consistency". Across these papers, no shared standard emerges (search summary). — [Lumen](https://arxiv.org/abs/2508.12945)
- Wan 3.0 Prime's only reported human evaluation is the WROP preprint (arXiv 2609.28654: 14 models, 20 raters, 361 blind pairwise judgements). It tied Prime with MiniMax H3 for top preference on object permanence and solidity, not lighting. — [HF page](https://huggingface.co/wanvideo/wan-3-0-prime)

### Inferences
- Per-frame image relighting is the flickeriest option: R-Motion 2.437, against 1.436 for UniLumos (about 41% lower) and 1.582 for Light-A-Video + Wan2.1. Relighting Wan output frame by frame (IC-Light per frame) would therefore add flicker; use a video-native relighter.
- General text-to-video models already score about 0.84–0.87 on VLM-judged light direction (Wan2.1-14B 0.871), so a written direction is followed most of the time but not always. No metric checks whether two separately generated shots agree. Rideo would need its own, for example:
  - VLM attribute agreement across a scene's shots: key side relative to the camera, shadow direction, warm/neutral/cool;
  - per-shot white-balance and mean-chroma statistics in Lab at every cut;
  - optionally, LuxDiT-style lighting estimation, to compare the dominant light direction against the desk's sun.
- In DiffusionRenderer's study, GPT-4V agreed with humans on the neural baselines but flipped on path tracing. VLM-scored lighting reviews, rideo's continuity 3/10 included, are useful but noisy, and are better anchored by a computed expectation from the desk.

### Gaps
- VBench and VBench-2.0 lighting or flicker dimensions were not verified in this session.
- No user studies were found for relighting in Runway, Luma, Beeble or Wan.
- No benchmark measures lighting consistency across shots, or how well a video model follows a reference image's light direction.
