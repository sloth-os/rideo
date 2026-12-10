# Consistent multi-shot storyboards with one closed, API-only image model (Seedream 5.0 Pro context)

*Compiled 2026-11-01. Sources are dated 2024–2026. Tags: **[API]** works with a closed model through its public API; **[W]** needs weights or attention/latent access (training-free but not usable through an API); **[T]** needs training or fine-tuning. "Vendor" marks reseller or marketing pages that are not official ByteDance/BytePlus documentation.*

## 1. Multi-panel / grid generation: one image (or one request) for several panels

### Takeaway
Generating a scene's frames **together** is the main inference-time lever for cross-frame consistency. That can mean one canvas split into panels, or Seedream's own "sequential" group mode. The panels share look, light, palette and identity because they come from one generation. Most of the evidence is qualitative (the IC-LoRA paper, the Seedream 4.0 report, practitioner write-ups), and there are costs:
- lower resolution per panel, so faces suffer in small cells
- identity drift in cells far from the first one
- fewer panels than requested
- weaker control over each panel

No source shows that grids fix screen geography or left/right facing. Practitioners settle on 2×2 to 3×3 sheets and re-render each crop at full resolution. **Operational caveat:** one reseller's documentation says Seedream **5.0 Pro** returns HTTP 400 for `sequential_image_generation`. The same page says 4.0, 4.5 and 5.0 (Lite) support it.

### Cited Findings
- **Base diffusion transformers can already draw coherent multi-panel sets [API-transferable idea; the paper's own method is T].** IC-LoRA (Huang et al., 31 Oct 2024) states that "text-to-image models can generate coherent multi-panel images from a single prompt". Its Fig. 3 runs untuned FLUX.1-dev on six tasks. Identity, style, lighting and palette stay steady while pose, viewing angle and layout vary, though "some minor imperfections remain". The evidence is qualitative only, and a quantitative benchmark is deferred to future work. — [IC-LoRA, arXiv 2410.23775](https://arxiv.org/html/2410.23775)
- **IC-LoRA mechanics.**
  - Panels are concatenated into one image and split afterwards ("we split the large image into individual panels").
  - The merged caption "typically begins with an overall description of the image set, followed by individual prompts for each image", with positional tags such as `[TOP-LEFT]`…`[BOTTOM-RIGHT]` or `[LEFT]/[RIGHT]`.
  - Examples use 2–4 panels; the film storyboard example has 3. No maximum or per-panel resolution is stated.
  - The task LoRAs were trained on 20–100 image sets each [T]. — [IC-LoRA](https://arxiv.org/html/2410.23775)
- **Drawing a panel next to fixed panels is weaker than drawing all panels together.** In IC-LoRA, image-conditioned generation masks target panels and inpaints them with SDEdit. With that conditioning, "visual consistency across images is sometimes lower compared to text-conditioned generation". The authors blame "SDEdit's unidirectional dependency"; in joint text generation the panels influence each other both ways. Identity transfer "tends to be unstable, often failing to preserve identity". — [IC-LoRA](https://arxiv.org/html/2410.23775)
- **Base-model grids are consistent enough to harvest, but need filtering.** Diffusion Self-Distillation (Cai et al., 27 Nov 2024) uses a pretrained model's "in-context generation ability to create grids of images", curates them with a vision-language model, and fine-tunes on the result [T]. The abstract gives no success rate for the raw grids. — [DSD, arXiv 2411.18616](https://arxiv.org/abs/2411.18616)
- **Diptych prompting (the panel-anchoring idea) is zero-shot with an inpainting model.** The reference sits in the left panel of an incomplete two-panel canvas, and text-guided inpainting fills the right panel (23 Nov 2024, CVPR 2025). The reference's background is removed so that unrelated content doesn't leak into the output. Attention between the panels is boosted [W for that part]. The authors report that it beats zero-shot image-prompting methods and is preferred by users; no numbers appear in the abstract. — [Diptych Prompting, arXiv 2411.15466](https://arxiv.org/abs/2411.15466)
- **Story2Board (13 Aug 2025; Computer Graphics Forum 2026) [W].** Training-free storyboards built on two-panel latents. "Latent Panel Anchoring" keeps the reference half synchronized across the batch, and "Reciprocal Attention Value Mixing" strengthens identity. The authors claim better coherence and dynamism in a user study and propose a Scene Diversity metric. — [Story2Board](https://arxiv.org/html/2508.09983v1); [CGF record](https://diglib.eg.org/items/7a3eca5e-f9fa-4b8f-a55b-2dc8d1680c8a)
- **Seedream's native multi-image output (Sep 2025).** The Seedream 4.0 report says the model "supports the generation of image sequences that remain both character-consistent and stylistically aligned" and can "generate a series of images from a single request".
  - It names storyboarding, comic creation and comic continuation as uses, and credits consistency to "global planning and in-context consistency" without describing a mechanism.
  - It gives no output cap and no consistency-only metric.
  - The only number is a vendor-run human evaluation (MagicBench 4.0, 100 prompts): multi-image editing beats GPT-Image-1 and Gemini-2.5 by "almost 20%" GSB. That is an overall score, not consistency alone. — [Seedream 4.0 report, arXiv 2509.20427](https://arxiv.org/html/2509.20427)
- **Sequential-mode API (reseller docs, read Nov 2026; vendor).**
  - Parameters: `sequential_image_generation: "auto"` with `sequential_image_generation_options.max_images`.
  - Limit: "input references + output ≤ 15". `max_images` is an upper bound, not a guaranteed count.
  - Supported: 4.0 (`seedream-4-0-250828`), 4.5 (`seedream-4-5-251128`) and 5.0/5.0 Lite (`seedream-5-0-260128`).
  - **Not supported: 5.0 Pro (`seedream-5-0-pro-260628`) and 5.0 Flash.** "Passing any value (including "disabled") returns 400."
  - Guidance: "auto" is "perfect for storyboards"; use "disabled" for "subject-consistent fusion". Refer to inputs by position ("image 1 / image 2").
  - Timing: a 4-image sequence takes 30–60 s, and the page recommends a timeout of at least 120 s for 5.0. — [APIYI Seedream docs](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview)
- **More vendor statements on sequential mode.**
  - Atlas Cloud's Seedream 4.7 Sequential page credits sequential decoding for steady style and lighting. Search excerpts from these reseller pages also say the number of images returned falls below `max_images` when the prompt's wording implies fewer panels; which page said it was not pinned down. The image cap is stated inconsistently: 14 per request on one Atlas page, inputs plus outputs ≤ 15 on another. — [Atlas Cloud 4.7 Sequential](https://www.atlascloud.ai/hi/models/bytedance/seedream-v4.7/sequential); [APIYI](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview)
  - RunComfy's FAQ says sequential runs return linked images that keep characters, backgrounds and style consistent. — [RunComfy Seedream 4.0 sequential](https://www.runcomfy.com/models/bytedance/seedream-4-0/sequential)
- **Seedream 5.0 Pro specifics (vendor, Jul 2026).**
  - Atlas's 4.5→5.0 Pro upgrade guide includes `sequential_image_generation` in its 4.5 example but omits it from the 5.0 Pro example.
  - It lists up to 10 references ("plus spatial coordinates") against 14 for 4.5, and 5.0 Pro output as a "1K to 2K design container" against 4.5's "Native 4K". — [Atlas upgrade guide](https://www.atlascloud.ai/blog/guides/seedream-4.5-to-5.0-pro-upgrade)
  - Resolution claims conflict: CometAPI and Artlist's table cap Pro at 2K, while Artlist's model page advertises 2K–4K. — [CometAPI 5.0 Pro](https://www.cometapi.com/models/doubao/seedream-5-0-pro/); [Artlist help, 8 Jul 2026](https://help.artlist.io/hc/en-us/articles/37481273737757-Seedream-5-0-Pro); [Artlist model page](https://artlist.io/ai/models/seedream-5-0)
- **Practitioners on panel count, resolution and failures (2025–2026; anecdotal).**
  - Cut a 9-panel sheet into 3-panel batches so that each frame stays detailed. — [invideo FAQ](https://invideo.io/faq/why-use-a-3-panel-grid-instead-of-a-9-panel-grid-when/)
  - Faces lose detail when the subject is small in its cell; use 2×2 when facial quality matters. Identity drifts in cells far from the top-left, and cutting the panel count beats lengthening the prompt. — [PromptZone](https://www.promptzone.com/klaus_kamau/building-multi-panel-story-grids-from-a-reference-photo-23bk)
  - Measure every crop separately, because rounding can shift the last column's edge. Upscale or recreate small panels; detail hidden by captions or borders is lost. — [Oakgen](https://oakgen.ai/blog/ai-storyboard-contact-sheet-to-frames)
  - A Reddit post (from a subreddit listing dated June 2025) reports about 100 generations. Face consistency and layout consistency behaved as separate problems: a strong face lock could still leave the grid structure in disarray. **One-at-a-time generation kept consistency high but hurt shot variety, while a contact sheet produced more distinct camera setups.** The poster advises spelling out panel count, rows, columns and cell sizes. — [r/aivideomaking (redlib mirror)](https://redlib.groet-infra.nl/r/aivideomaking). *This partly contradicts the "grid = more consistent" premise.*
  - A 3×3 coverage template uses the top row for establishing shots, the middle row for core coverage, and the bottom row for details and alternate angles, with lighting, wardrobe, grade and identity uniform across all nine. — [OpenCreator nine-grid template](https://opencreator.io/zh/template-nine-grid-shot-breakdown)
  - A 6–8-frame storyboard test from one photo: Nano Banana Pro matched the face more faithfully, while Nano Banana 2 gave the tighter narrative sequence (Feb 2026). — [Analytics Vidhya](https://www.analyticsvidhya.com/blog/2026/02/nano-banana-2-vs-nano-banana-pro/)
  - Number the panels by grid position and don't mix styles within one grid. The same guide claims 5 characters and 14 objects stay consistent across grids, credited to Google but unverified (Mar 2026). — [Selfielab](https://selfielabstudio.com/blog/nano-banana-pro-multi-character-storyboard-prompts-guide-20260302)

### Inferences
- The only "shared attention" available through an API is what happens inside one generation call. A joint board (one canvas, or one sequential request) is the API equivalent of StoryDiffusion- or Story2Board-style cross-frame attention, and the closest match to IC-LoRA's finding that bidirectional, joint generation beats conditioning one panel on fixed ones.
- **There are two practical routes for Rideo, and they need an A/B test against the current per-frame drawing:**
  - **(a)** Draw the scene's board with Seedream 5.0 (Lite) or 4.5 in sequential "auto" mode. With 3–5 references, the "≤ 15 total" rule allows roughly 10–12 frames per call; scenes of 13–18 frames need two calls that share an anchor frame. Then redraw each kept frame with 5.0 Pro, using the board frame as the edit base.
  - **(b)** Draw one 5.0 Pro image laid out as a 2×2 or 1×3 sheet, crop it, and re-render each crop.
- **Resolution arithmetic (mine).** At about 2K for 16:9 (around 2560×1440), a 2×2 sheet gives 1280×720 panels and a 3×3 sheet about 853×480. That is probably enough for a continuity review but poor for faces in wide shots, which matches the practitioner advice to stay at 2×2 to 3 panels.
- **What grids can fix.** They should help with "frames disagree on look, light, weather, palette or wardrobe". No source shows they fix left/right facing or which side the lake is on, so explicit screen-side text per panel is still needed (see Q4).
- **Repairs.** If one panel fails, IC-LoRA's result suggests redrawing the whole sheet, or a single-panel redraw that takes the sheet as a reference. Inpainting one panel beside fixed panels showed lower consistency.

### Gaps
- No quantitative study compares grid or sequential generation with independent frames on scene geography, facing or prop continuity. No published consistency numbers exist for Seedream's sequential mode.
- The claim that 5.0 Pro rejects sequential mode comes from one reseller page. It needs checking against BytePlus/Volcengine docs or a test call through mm-gateway. Also unknown: whether sequential mode follows 10+ distinct per-frame shot descriptions or simplifies them.

## 2. Story-visualization and consistent-scene methods: what transfers to an API-only model

### Takeaway
Most named story-visualization methods are "training-free" only in the sense of needing no fine-tuning. They manipulate attention or latents and need the weights **[W]**: StoryDiffusion, Story2Board, CharaConsist, and the attention boost in Diptych Prompting. Others are trained **[T]**: SEED-Story (per ViStoryBench), IC-LoRA's task LoRAs and DSD. StoryGen is also trained, but that comes from background knowledge and was not verified here.

Four ideas carry over to a closed API:
1. **Joint or in-context generation** → a multi-panel canvas or sequential mode.
2. **A merged prompt** → one overall scene description plus per-panel lines.
3. **Panel anchoring** → a diptych canvas: an approved frame plus a blank panel, filled by editing.
4. **Agentic planning plus a vision-model filter** → the AnimDirector and MovieAgent pattern, which Rideo already uses.

On ViStoryBench, agent pipelines reach high prompt alignment but weak identity consistency. The best consistency comes from a model that generates all shots in one call with references (Sora2, image-reference mode).

### Cited Findings
- **How ViStoryBench (CVPR 2026, v5 29 Mar 2026) ran or describes the methods.**
  - AnimDirector: an LLM expands prompts, SD3 generates and a vision model filters; it takes no reference images.
  - MovieAgent: an LLM writes shot descriptions and ROICtrl takes character bounding boxes. This is layout-conditioned generation that needs an open model [W].
  - MMStoryAgent: based on StoryDiffusion.
  - Story-Adapter: "multiple rounds of iterative inference".
  - UNO (FLUX.1): many2many reference conditioning.
  - CharaConsist (FLUX.1): "training-free, cross-shot character identity", using the first shot as the identity reference [W].
  - SEED-Story: trained on StoryStream [T].
  - StoryDiffusion: the only method the main text labels training-free. — [ViStoryBench, arXiv 2505.24862v5](https://arxiv.org/html/2505.24862v5)
- **ViStoryBench full set, open-source** (CIDS-Self = identity across frames, CIDS-Cross = identity vs. references, PA = prompt alignment on 0–4, OCCM = character-count match):

  | Method | CIDS-Self | CIDS-Cross | PA | OCCM |
  |---|---|---|---|---|
  | OmniGen2 | 0.647 | 0.548 | 2.49 | 70.2 % |
  | UNO | 0.620 | 0.485 | 2.30 | 74.2 % |
  | StoryDiffusion (text ref) | 0.622 | 0.397 | 1.85 | 62.9 % |
  | StoryDiffusion (image ref) | 0.565 | 0.436 | 1.64 | 57.4 % |
  | Story-Adapter (4 configs) | 0.538–0.626 | 0.395–0.460 | 1.71–1.92 | 59.3–69.0 % |
  | AnimDirector | 0.578 | 0.401 | 2.55 | 67.4 % |
  | MovieAgent (SD3) | 0.544 | 0.400 | 2.54 | 64.6 % |
  | StoryGen (3 configs) | 0.568–0.593 | 0.414–0.428 | 0.86–0.90 | 41.1–51.1 % |

  — [ViStoryBench](https://arxiv.org/html/2505.24862v5)
- **ViStoryBench-Lite, closed models** (20 stories):

  | Model | CIDS-Self | CIDS-Cross | PA | OCCM |
  |---|---|---|---|---|
  | GPT-4o | 0.522 | 0.420 | 3.34 | 69.33 % |
  | Gemini-2.5 (Nano Banana) | 0.642 | 0.553 | 3.09 | 64.86 % |
  | Gemini-3.0 Pro | 0.653 | 0.581 | 3.37 | 59.97 % |
  | **Seedream-4.0** | **0.539** | **0.280** | **3.07** | **49.45 %** |
  | Sora2 (image ref) | 0.839 | 0.766 | 2.81 | 81.42 % |
  | Doubao | 0.642 | 0.446 | 3.04 | 65.23 % |

  "No single method dominates all metrics", and "a clear trade-off exists between consistency and diversity". The open-source models (full set) and closed models (Lite) were scored on different story sets, so the two tables are not directly comparable. — [ViStoryBench](https://arxiv.org/html/2505.24862v5)
- **Agentic rewrite and feedback loops give small gains on spatial prompts.** FoR-T2I (Aug 2026) tested training-free mitigations on Seedream 4.0, Seedream 5.0 and Z-Image Turbo. From a 25.0 % baseline, gains in average accuracy were: T2I Copilot +2.8 points, VisualPrompter +1.7, VisionDirector +2.2, naive rewriting +3.0, VLM-gated rewriting +4.2. DSG question-based checking changed it by −1.4. — [FoR-T2I, arXiv 2608.03357](https://arxiv.org/html/2608.03357)
- **Typed reference slots on a competing closed model.** Google's docs allow "up to 14 reference images". Nano Banana Pro (Gemini 3 Pro Image) takes 6 object, 5 character and 3 style references; Nano Banana 2 (Gemini 3.1 Flash Image) takes 10 object and 4 character references. — [Gemini API image-generation docs](https://ai.google.dev/gemini-api/docs/image-generation)
- The panel-anchoring and joint-generation evidence (IC-LoRA, Diptych Prompting, Story2Board, Seedream's "global planning and in-context consistency") is listed under Q1. — [IC-LoRA](https://arxiv.org/html/2410.23775); [Diptych](https://arxiv.org/abs/2411.15466); [Story2Board](https://arxiv.org/html/2508.09983v1); [Seedream 4.0](https://arxiv.org/html/2509.20427)

### Inferences
- **Rideo's pipeline sits in the agentic class.** It plans shots with an LLM, draws each frame independently and filters with a vision model, like AnimDirector and MovieAgent. ViStoryBench shows this class gets good prompt alignment and weak cross-frame consistency, which matches Rideo's reviewer scores: prompt-following frames, continuity 4–6.
- **Rideo's redraw result matches the literature.** A vision-model check plus redraw fixed about 1 in 5 frames, and the published feedback and rewrite loops add only 2–4 points. Rerolling seeds cannot supply information that the generation call never had, such as the other frames.
- **Transferable ideas, ranked by expected effect (my judgment):**
  1. Generate frames jointly (sequential mode or a sheet).
  2. A diptych or "anchor panel" edit: put an approved frame on the left of a canvas and ask for the next shot on the right half, then crop. This is the closed-model form of Diptych Prompting and Story2Board, but IC-LoRA warns that one-directional conditioning is weaker.
  3. A merged scene prompt, with the scene-level geography stated once and repeated per panel.
  4. Vision-model best-of-N.
- **Generate the whole scene as one clip.** Sora2's lead (all shots generated in one call with references) suggests a separate route: make the scene as one multi-shot video or animatic and pull keyframes. Whether Rideo's video models can do this was not checked.

### Gaps
- Not verified this session: ConsiStory, OneActor, 1Prompt1Story, AutoStudio, DreamStory, VideoStudio, StoryAgent, and the original Anim-Director's tool stack. From background knowledge (unverified here), these either fine-tune or edit attention and text embeddings inside the model, so none runs through a closed API as published.
- ViStoryBench has no entry for Seedream's sequential mode or for Seedream 4.5/5.x. Its Seedream-4.0 run was chained per shot (see Q3), not a group request.

## 3. Keyframe chaining: drawing frame N from frame N-1

### Takeaway
Chaining from the previous frame passes place and light along, but every measured model drifts with each step. In three-turn editing benchmarks, instruction following and content consistency fall at every turn. Some models also drift in brightness or "beautify", and artifacts show up after about 6 chained edits. In ViStoryBench, shots chained with the previous image plus character references gave Seedream-4.0 the lowest reference fidelity of the closed models, and two open models got worse when the previous shot was added. The evidence favors conditioning every frame on a fixed, approved anchor (a star layout) over a chain from N-1, keeping chains to 2–3 steps, or generating jointly.

### Cited Findings
- **Three-turn editing drift (EdiVal, Sep 2025 to v3 Mar 2026; 16 models).** Turns 1/2/3; CC = content consistency, IF = instruction following (cumulative).

  | Model | CC (T1 / T2 / T3) | IF (T1 / T2 / T3) |
  |---|---|---|
  | Seedream 4.0 | 92.51 / 88.03 / 85.86 | 75.93 / 55.58 / 41.59 |
  | GPT-Image-1.5 | 94.49 / 91.20 / 88.49 | — |
  | Nano Banana 2 | 93.54 / 90.52 / 88.61 | — |
  | FLUX.2-max | 92.91 / 88.30 / 85.78 | — |
  | Nano Banana | 93.91 / 90.48 / 89.48 | — |
  | FLUX.1-Kontext-dev | 95.32 / 92.24 / 90.22 | — |
  | GPT-Image-1 | 81.00 / 77.78 / 75.50 | — |

  - Nano Banana's T1→T3 consistency drop (−4.43) is the smallest among closed models. The paper calls FLUX.1-Kontext-dev the "most consistent editing model" and GPT-Image-1 "notably poor" across turns.
  - Across the top closed models, IF falls 34–36 points from turn 1 to turn 3 while CC falls only 4–7.
  - GPT-Image-1 shows the largest "beautification or stylistic drift". The paper also reports "luminance drift across turns".
  - For models with exposure bias (trained on real images, then fed their own outputs), "one complex prompt can beat a chain of edits".
  - Open editors Qwen-Image-Edit, Step1X-Edit and FLUX.1-Kontext-dev each lose about 36–37 EdiVal-O points from turn 1 to turn 3. The gap between the best closed and best open model widens from about 6 points to about 18. — [EdiVal, arXiv 2509.13399v3](https://arxiv.org/html/2509.13399v3)
- **FLUX.1 Kontext (24 Jun 2025).**
  - Competitors show "degradation in character consistency and stability across multiple turns", and "characters lose identity and objects lose defining features with each edit". Kontext drifts more slowly than gpt-image-1 and Runway Gen-4 in a chained-edit face-similarity plot (Fig. 12, no numbers).
  - Limitations: "After six iterative edits, samples can exhibit visible artifacts". Given "move the coffee to the left", the model added foam instead of moving the mug.
  - Generated images "can be used iteratively as context for new generations" for storyboards; the examples are qualitative. — [FLUX.1 Kontext, arXiv 2506.15742](https://arxiv.org/html/2506.15742)
- **ViStoryBench's closed-model runs were chained.** GPT-4o, Gemini-2.0/2.5 and Seedream-4.0 were run "sequentially", one request per shot. Each request carried the shot text, **the previous shot's image**, and the first reference image of each character in the shot. Under this setup Seedream-4.0 scored CIDS-Cross 0.280 and OCCM 49.45 %, the lowest of the closed models.
  - The benchmark dropped the previous-shot image for OmniGen2 and QwenImageEdit-2509 after "performance degradation when including such references" and "output degradation". — [ViStoryBench appendix F](https://arxiv.org/html/2505.24862v5)
- **Conditioning on generated frames trades reference fidelity for frame-to-frame similarity.** Story-Adapter conditions iteratively on its own generated frames. At scale 5 against scale 0, CIDS-Self rose (0.626 vs 0.605) while CIDS-Cross fell (0.401 vs 0.460). StoryDiffusion showed the same pattern: image references gave Cross/Self 0.436/0.565 and text references 0.397/0.622. — [ViStoryBench](https://arxiv.org/html/2505.24862v5)
- **Measuring drift needs a fixed anchor.** AnchorEdit (Jun 2026) argues that CLIP-style scores miss subtle identity loss across turns. Its GPT-4o judge uses the **first image as a global anchor** and the previous turn as a local anchor, and penalizes leakage that builds up over turns. — [AnchorEdit, arXiv 2606.11751](https://arxiv.org/pdf/2606.11751)
- **Single-edit scores understate drift.** A Sep 2026 identity benchmark found that most methods lose similarity as edits stack, and that a model holding identity after one edit can still drift over a longer workflow. — [Persistent identity preservation, arXiv 2609.04151](https://arxiv.org/pdf/2609.04151)
- **Google's guidance.** "Multi-turn conversation is the recommended way to iterate on images." Nano Banana 2 Lite is "not optimized for multiple reference inputs or multi-turn sequential editing". — [Gemini API docs](https://ai.google.dev/gemini-api/docs/image-generation)
  - Anecdotal reports across two Google developer-forum threads: a graphic-novel pipeline re-attaching every prior page hit the 14-image cap around pages 12–14, and Nano Banana Pro reportedly ignored reference images roughly 1 time in 5. Which thread holds which report was not pinned down. — [forum thread A](https://discuss.ai.google.dev/t/how-to-achieve-ai-studio-like-multi-turn-image-consistency-with-gemini-3-pro-image-api-in-automation-workflows/110709); [forum thread B](https://discuss.ai.google.dev/t/nano-banan-pro-ignoring-prompt-and-reference-images/112781)
  - A search excerpt attributes to Google's legacy image docs the advice to re-send earlier generated images in later prompts to keep a character stable, and to add a pose reference for complex poses. The part of the current docs read here did not contain it. A Google prompt-tips post reportedly says consistency across edits "can fluctuate"; that was seen in a search excerpt only. — [legacy Gemini docs](https://ai.google.dev/gemini-api/docs/generate-content/image-generation); [Google prompt tips](https://blog.google/products-and-platforms/products/gemini/prompting-tips-nano-banana-pro/)
- **Practitioner pattern.** Use the best approved panels as continuity anchors instead of the original references. — [invideo FAQ](https://invideo.io/faq/how-do-you-use-storyboard-grid-panels-as-anchor-frames/)

### Inferences
- **Rideo's first-frame result fits the evidence.** Passing the scene's first frame helped place and colour only. That is consistent with reference images acting as appearance or identity cues: CIDS and style move, but layout and geometry are not copied.
- **A full N-1 chain would add drift.** Expect losses in instruction following and consistency every hop, brightness or "beautify" drift, and artifacts by about 6 hops.
- **Recommended topology:**
  - Condition every frame on one approved scene anchor (establishing frame or board panel) plus typed character and prop references.
  - Use the N-1 frame only for true continuations: the same camera setup, a match cut, or the "after" of an action.
  - For shot/reverse-shot, condition on the last frame from the **same camera setup**, not the frame just before.
  - Re-anchor rather than extend chains beyond 2–3 hops.
- **Note for Rideo's reviewer and frame check.** AnchorEdit judges against both a global anchor and a local anchor. Rideo's frame check could do the same, comparing each frame with the scene anchor and with the frame before it, rather than only with its own shot text.

### Gaps
- No study measures chaining against independent drawing on **scene geography or prop state**. Published drift data covers identity, objects and whole-image consistency.
- EdiVal covers Seedream 4.0, not 5.0 Pro. No multi-turn drift numbers were found for Seedream 5.x.

## 4. Getting closed models to respect left/right facing, screen position and prop state

### Takeaway
Written spatial instructions are only partly followed. **Object-relative wording ("on her left", "behind the rider") fails far more often than camera or screen wording.** The case where the anchor faces the camera, which is what a reverse shot does, is the worst.

In FoR-T2I (Aug 2026):
- Seedream 5.0 is the best model on object-relative prompts at 44.3 %, against 64.1 % for the same layouts described in camera terms.
- In the reversed-side case, accuracy is 18.8 % against 68.5 %.
- Facing and orientation stay weak even in camera terms (Seedream 5.0 72.2 %; 17 of 22 models below 50 %).
- Prompt rewriting and feedback add only 2–4 points.

Visual control forms that closed models document:
- sketch, Canny, depth and inpainting masks (Seedream 4.0, native)
- red ellipses, boxes and bounding boxes (FLUX Kontext; a red-box example in Seedream)
- box-region coordinates and sketch or selection editing (Seedream 5.0 Pro, vendor claims only)

No source evaluates silhouettes or mannequins used as references, or prop-state continuity.

### Cited Findings
- **FoR-T2I benchmark (4 Aug 2026; 22 models; 1,200 paired prompts).** "Cam" prompts state placement from the viewer's side; "FoR" prompts state the same placement relative to an oriented anchor object.

  | Model | Cam | FoR | Facing, Cam / FoR |
  |---|---|---|---|
  | GPT-Image-2 | 68.2 % | 38.2 % | 75.4 / 66.0 % |
  | **Seedream 5.0** | **64.1 %** | **44.3 %** (best) | **72.2 / 68.2 %** |
  | Gemini 3 Pro Image | 53.5 % | 35.9 % | 60.6 / 56.2 % |
  | Gemini 3.1 Flash Image | 52.0 % | 29.5 % | — |
  | Seedream 4.0 | 44.3 % | 23.1 % | 48.8 / 49.0 % |
  | Gemini 2.5 Flash Image | 40.9 % | 19.6 % | 48.7 / 40.7 % |
  | GPT-Image-1 | 33.3 % | 17.0 % | 41.5 / 39.1 % |

  - Averages over all 22 models: Cam 26.5 %, FoR 15.4 %.
  - "Left" falls from 63.2 % to 37.2 % and "right" from 63.0 % to 36.4 %. For closed models the left and right gaps are 45.4 and 41.5 points.
  - The gap depends on how the anchor's sides map onto the image: 5.3 points when its sides match the image's, 19.5 for an axis or depth remap, and **49.7 when reversed (FoR 18.8 % vs Cam 68.5 % on the same layouts)**.
  - Facing is hard in both phrasings: at the hardest level the average is 19.4 % (Cam) and 12.8 % (FoR).
  - Mitigation gains are listed in Q2; the best is +4.2 points.
  - Models "frequently ignore the anchor's rendered orientation". Rewriting that "makes the implied camera-view placement explicit" is the paper's rationale.
  - The automated evaluator agreed with human labels on 87.1 % of 120 pairs. — [FoR-T2I, arXiv 2608.03357](https://arxiv.org/html/2608.03357)
- **Orientation research mostly needs model access.** ORIGEN (Mar 2025, CVPR 2025) is a zero-shot method for 3D orientation grounding that works during the sampling of open models. The [W] tag is my reading of the method. It reports that baselines often miss the requested orientation even with directional words, and that OrientDream's text control reaches only four primitive azimuths. Compass Control (CVPR 2025) is a trained model [T]. — [ORIGEN, arXiv 2503.22194](https://arxiv.org/html/2503.22194v3); [Compass Control, arXiv 2504.06752](https://arxiv.org/pdf/2504.06752)
- **Seedream's documented visual controls (Sep 2025).** The model "natively integrates" sketch, Canny, depth and inpainting-mask signals and "accommodates creative inputs through simple strokes or sketches". Pose and layout appear only as information these signals can carry. A Figure 5 example asks for a giraffe at a red-box location. Bounding-box inputs are not otherwise described. — [Seedream 4.0 report](https://arxiv.org/html/2509.20427)
- **Seedream 5.0 Pro controls (vendor, Jul 2026).**
  - "Interactive canvas editing (sketch & selection)", with point, lasso, box and anchor-point selection.
  - An API example with a `spatial_coordinates` field and a box region.
  - Prompts that "parse explicit layout directives".
  - "Up to 10 images plus spatial coordinates". Whether the selection tools work through the API is not stated. — [Atlas upgrade guide](https://www.atlascloud.ai/blog/guides/seedream-4.5-to-5.0-pro-upgrade); CometAPI relays ByteDance's list ("point and lasso picks, sketch-driven control, layer separation, multi-image fusion"). — [CometAPI](https://www.cometapi.com/models/doubao/seedream-5-0-pro/)
- **FLUX.1 Kontext (Jun 2025)** responds to "geometric markers like red ellipses" and can "leverage visual cues like bounding boxes" (e.g., "Add hats in the boxes"). Yet it failed "move the coffee to the left". — [FLUX.1 Kontext](https://arxiv.org/html/2506.15742)
- **Google's Gemini image docs** (portion read) give typed reference slots (objects, characters, style) but no sketch, layout or pose-reference guidance. — [Gemini API docs](https://ai.google.dev/gemini-api/docs/image-generation)
- **Added or missing people are common.** On ViStoryBench-Lite, the character-count match (OCCM) was only 49.45 % for Seedream-4.0, 59.97 % for Gemini-3.0 Pro and 69.33 % for GPT-4o, so frames often contain more or fewer characters than scripted. The benchmark's prompt-alignment score includes a "Shot" sub-score (framing and angle), but separate numbers were not extracted. — [ViStoryBench](https://arxiv.org/html/2505.24862v5)

### Inferences
- **The highest-confidence, cheapest change: state every spatial fact in screen terms, per frame.** Have the planner derive each fact from one top-down scene map (positions plus a wind vector) and each shot's camera position, then render it as camera-view text:
  - "the lake fills the left third of the frame"
  - "the rider faces screen-right"
  - "the kite streams toward frame-left"

  It should never use character-relative wording ("on her left") or carry wording over from the establishing shot. Reverse shots are exactly FoR-T2I's "reversed mapping" case, the worst one at 18.8 %, so the planner must apply the 180° rule itself and state the mirrored result. This fits AGENTS.md's declarative style: a geography table derived from a camera and the map.
- **Expect about 1 facing error in 4, even with camera wording.** Seedream 5.0 reaches about 72 % on facing. Keep a facing check plus best-of-N, but a redraw should change the wording (screen terms) as well as the seed.
- **Why the 3D mannequin views were probably ignored.** Seedream treats extra images as appearance references; its control signals (sketch, depth, Canny) are documented as conditioning for a generation or edit, not as one reference among many. Untested alternatives, in order of evidence:
  1. Use a flat-colour blocking image or sketch as the **edit base** (image-to-image: "render this sketch as …, keep every figure's position and facing").
  2. Draw red boxes or arrows on the anchor frame and ask the model to place a subject inside a box.
  3. Use 5.0 Pro's box-region coordinates, if the API exposes them.
- **Prop state and "no added objects"** have no benchmark. The FoR-T2I result implies writing them as visible, screen-located facts in every frame: "the kite lies on the grass at frame bottom-left, string slack". Prop reference images should show the state the shot needs, because references are copied as appearance.

### Gaps
- No source measures whether Seedream 5.0 Pro, GPT-Image or Gemini follow **layout sketches, coloured silhouettes or mannequin renders for facing direction**. Seedream and Kontext document sketch and box cues only qualitatively.
- No published evaluation was found for prop-state continuity across frames or for wind or motion direction in image generation.
- FoR-T2I uses templated prompts; long free-form shot descriptions may behave differently, as the paper itself cautions.

## 5. Benchmarks and metrics for storyboard continuity

### Takeaway
ViStoryBench (CVPR 2026) is the reference benchmark for story visualization. It scores character identity (CIDS), style (CSD), character count (OCCM), prompt alignment (scene, shot, interaction and action, 0–4), copy-paste behaviour and aesthetics.
- Best closed models: Gemini-3.0 Pro (PA 3.37, CIDS-Self 0.653) and GPT-4o (PA 3.34, but the lowest CIDS-Self, 0.522).
- Sora2 with reference images leads on consistency (CIDS-Self 0.839).
- Seedream-4.0, run chained per shot, has the lowest reference fidelity of the closed models (0.280).
- **No public benchmark scores screen geography, facing continuity, prop state or added objects across frames.**

The adjacent benchmarks cover parts of the problem: FoR-T2I for left/right frames of reference, EdiVal for multi-turn content consistency, and AnchorEdit for drift against a fixed anchor.

### Cited Findings
- **ViStoryBench (v1 30 May 2025; v5 29 Mar 2026; CVPR 2026).**
  - 80 stories (full set); Lite has 20 stories, about a quarter of the full set.
  - Metrics: CIDS-Cross and CIDS-Self (Grounding DINO crops, CLIP or face embeddings, one-to-one matching); CSD style similarity; OCCM = exp(−|D−E|/(E+ε)); PA via a VLM judge (Gemini-3 Pro, GPT-4.1 or Qwen3-VL in different appendices) with Scene, Shot, Character-Interaction and Individual-Action sub-scores; Copy-Paste rate; Aesthetic Predictor V2.5; Inception Score.
  - In the user study, Self-CIDS correlated best with human ratings (Spearman 0.68), ahead of Self-CSD (0.56) and aesthetics (0.40).
  - Caveats: Appendix B reports numbers that differ from Table 2 (e.g., GPT-4o PA 3.673 vs 3.34). Open and closed models were scored on different story sets. The PA judge, Gemini-3 Pro, is also one of the evaluated models. — [ViStoryBench](https://arxiv.org/html/2505.24862v5); [abstract](https://arxiv.org/abs/2505.24862)
- **ViStoryBench scores:** see the tables in Q2. In brief, Sora2 (image ref) leads Lite consistency at 0.839/0.766 with OCCM 81.42 %. Among open models, OmniGen2 leads at 0.647/0.548 but has the highest copy-paste rate (0.275). — [ViStoryBench](https://arxiv.org/html/2505.24862v5)
- **FoR-T2I (Aug 2026):** 1,200 Cam/FoR prompt pairs across 22 models; best object-relative accuracy 44.3 % (Seedream 5.0); evaluator agreement with humans 87.1 %. — [FoR-T2I](https://arxiv.org/html/2608.03357)
- **EdiVal-Bench (Sep 2025 to Mar 2026):** object-centric multi-turn editing.
  - Metrics: EdiVal-IF (instruction following, from detectors plus a VLM), EdiVal-CC (consistency of untouched objects and background across turns), EdiVal-VQ (visual quality) and EdiVal-O = √(IF×CC).
  - Top score at turn 3: Seedream 4.0 with 59.76. — [EdiVal](https://arxiv.org/html/2509.13399v3)
- **Smaller benchmarks:**
  - Story2Board's Rich Storyboard Benchmark and Scene Diversity metric (Aug 2025). — [Story2Board](https://arxiv.org/html/2508.09983v1)
  - AnchorEdit's long-horizon benchmark with a GPT-4o anchor judge (Jun 2026). — [AnchorEdit](https://arxiv.org/pdf/2606.11751)
  - ByteDance's own MagicBench 4.0 (100 multi-image prompts, judged by people as good/same/bad). — [Seedream 4.0](https://arxiv.org/html/2509.20427)
- **Name collision:** "StoryBench" (arXiv 2506.13356, 2025) is an LLM long-term-memory benchmark, not a visual one. — [StoryBench 2506.13356](https://arxiv.org/pdf/2506.13356)

### Inferences
- **Rideo's continuity score has no public yardstick.** Rideo's reviewer judges geography, facing, prop state and wind, and no published benchmark measures these, so a 4–6/10 cannot be compared with published numbers. What does transfer is the *method* of the strongest metrics.
- **A cheaper, more stable check for Rideo:** extract an object-and-state table per frame (who and what is visible, screen side, facing, prop state, wind direction) and diff it against the planner's scene map. This is EdiVal's object tracking and ViStoryBench's detector-based counting applied to geography.
- **Reading the scores:** CIDS-Self is the published metric that best tracks human judgement (ρ 0.68). An identity-only score will miss Rideo's main failures (sides, props), so it should not stand in for the LLM review.

### Gaps
- The original video **StoryBench** (2023, story continuation) was not verified this session.
- No ViStoryBench results exist for Seedream 4.5 or 5.x, or for Seedream's sequential mode. The Seedream-4.0 entry reflects a chained, per-shot protocol.
- No public benchmark or score covers left/right **continuity across frames** (as opposed to within one image), prop state, or the 180° rule in generated storyboards.
