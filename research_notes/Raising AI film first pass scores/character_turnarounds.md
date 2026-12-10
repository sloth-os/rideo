# Character turnarounds (model sheets) and multi-view character consistency with closed image models

Scope: whether drawing a character's views together in one image (a turnaround or model sheet) and splitting it beats
drawing each view on its own; how to prompt, lay out, size and split such a sheet; what multi-view diffusion research
says; and how to use the sheet as a reference later. Rideo context: three whole-figure views (full body, three-quarter,
profile) are drawn one by one with Seedream 5.0 Pro and checked by a VLM. Consistency scores are 7.6–8.5. An edit that
corrected a view using the earlier views as references pulled the profile toward their angle and scored worse
(`docs/design/first-pass.md`, "References that match their subject": fp24 fell to 8.5 overall,
consistency 7.5, against 9.0 on fp23, where corrected views were drawn anew). Research date: 2026-11-01.

## Key question 1: Is one image with several views more consistent than separate generations, especially on closed models?

### Takeaway
Research on open diffusion models gives a clear mechanism and qualitative evidence. Views denoised together in one
canvas share self-attention, so they agree far better than views sampled on their own. Untuned FLUX, SD3 and DALL·E 3
already draw consistent multi-panel grids, though not reliably: imperfections remain, and one paper had to filter grids
with a VLM. For the closed API models (Seedream 4/5, GPT-image, Gemini image, Kontext, Midjourney, Ideogram) I found
**no controlled comparison** of a sheet against separate generations. Vendor and practitioner material mostly favours
the sheet, but a 2026 guide argues for separate views composited afterwards (sharper detail, no identity blending).
Measured evidence also shows that closed editing models are weak at rotating a reference to a new view, which matches
Rideo's fp24 result.

### Cited Findings

#### Research on open models (2023–2025): why one canvas is consistent
- Zero123++ (Oct 2023) says "Zero-1-to-3 generates each novel view independently" and "due to the sampling nature of
  diffusion models, this approach leads to a breakdown in consistency". Zero123++ instead tiles six views into one 3×2
  image, because "this tiling layout enables the correct modeling of the joint distribution". Caveat: no ablation
  isolates tiling from independent generation. The case rests on argument plus qualitative comparison and LPIPS on
  tiled grids. — [Zero123++ (ar5iv)](https://ar5iv.labs.arxiv.org/html/2310.15110)
- One-2-3-45++ (Nov 2023) uses the same six-view, 3×2 tiled composite, produced by an adapted 2D diffusion network. —
  [arXiv 2311.07885](https://arxiv.org/pdf/2311.07885)
- MVDream (ICLR 2024) makes views consistent by inflating 2D self-attention to 3D, "connecting all different views in
  self-attention". Its ablation used 8 frames over 90° at 512 px:
  - 1D temporal attention "still suffers from content drift".
  - A new 3D module "leads to severe quality degradation".
  - Inflated joint self-attention "achieves the best consistency among all without losing generation quality".
  - A 1-view model showed "a severe Janus problem", while the 4-view model "barely suffers from any multi-view
    consistency issues".

  — [MVDream](https://arxiv.org/html/2308.16512v3)
- In-Context LoRA (Tongyi Lab, Oct 2024) finds that "existing text-to-image DiTs can effectively perform in-context
  generation without any tuning". Untuned FLUX.1-dev "can already generate multi-panel outputs with coherent consistency
  in identity, style, lighting, and font", "though some minor imperfections remain", while it varies "poses, 3D
  orientations, and layouts". A shared canvas is "approximately equivalent to token concatenation in diffusion
  transformers". The evidence is qualitative only ("we defer a unified quantitative benchmark"). —
  [IC-LoRA](https://arxiv.org/html/2410.23775v3)
- The same paper finds that **image-conditioned** set generation is weaker. "Visual consistency across images is
  sometimes lower compared to text-conditioned generation", and SDEdit-style conditioning "tends to be unstable, often
  failing to preserve identity". — [IC-LoRA](https://arxiv.org/html/2410.23775v3)
- Diffusion Self-Distillation (Stanford, CVPR 2025) says "recent text-to-image generation models offer the surprising
  ability to generate in-context, consistent image grids" and names SD3, DALL·E 3 and FLUX.
  - Prompts: "a grid of 4 images representing the same …" and "an evenly separated 4 panels, depicting identical …".
  - Raw grids "tend to be noisy and unsuitable for direct use". They are cropped into pairs and filtered by a VLM
    (Gemini-1.5), which is asked "whether the two images depict the same object, character, scene". Its chain of thought
    is: identify the common subject, describe each image, then judge whether they are identical.
  - About 400k consistent pairs survived. No pass rate is reported.

  — [DSD (arXiv)](https://arxiv.org/html/2411.18616v1);
  [CVPR 2025](https://openaccess.thecvf.com/content/CVPR2025/html/Cai_Diffusion_Self-Distillation_for_Zero-Shot_Customized_Image_Generation_CVPR_2025_paper.html)
- ConsiStory (SIGGRAPH 2024) makes separately generated images consistent without training, "by sharing the internal
  activations of the pretrained model" through a "subject-driven shared attention block" and "correspondence-based
  feature injection". In effect it gives separate images the cross-image attention that a single canvas has natively. —
  [ConsiStory](https://arxiv.org/abs/2402.03286)
- One-Prompt-One-Story (ICLR 2025) builds a training-free consistent-character method on "context consistency":
  identities stay coherent when every frame is described inside one prompt. —
  [HF paper page](https://huggingface.co/papers/2501.13554); [ICLR poster](https://iclr.cc/virtual/2025/poster/29063)

#### Closed models are weak at rotating a reference to a new view
- The Qwen-Image report (Aug 2025) tested novel-view synthesis on GSO objects. Each model got a front view and a prompt
  such as "turn left 90 degrees, a dog". GPT Image 1 [High] was worst on every metric.

  | Model | PSNR (higher is better) | SSIM (higher is better) | LPIPS (lower is better) |
  |---|---|---|---|
  | GPT Image 1 [High] | 12.07 | 0.804 | 0.361 |
  | FLUX.1 Kontext [Pro] | 14.50 | 0.859 | 0.201 |
  | Qwen-Image | 15.11 | 0.884 | 0.153 |
  | CRM (dedicated multi-view) | 15.93 | 0.891 | 0.152 |
  | ImageDream (dedicated multi-view) | 15.22 | 0.883 | 0.164 |

  These are object datasets scored against ground truth, not character consistency. —
  [Qwen-Image Technical Report, Table 13](https://arxiv.org/html/2508.02324)
- FoR-T2I (Aug 2026) tested 22 closed and open text-to-image models. "Mean final accuracy is 41.8% lower" on
  object-relative (frame-of-reference) prompts than on matched camera-view prompts, and the best model reaches only
  44.3%. Prompt rewriting from VLM feedback raised average accuracy from 25.0% to 29.2%. The abstract doesn't name the
  models. — [arXiv 2608.03357](https://arxiv.org/abs/2608.03357)
- Subject-driven models show a known "copy-paste" failure, where outputs echo the reference's pose and layout.
  - CanvasComposer traces copy-paste to training references cropped from the target image itself, which are
    pixel-aligned with the target. — [CanvasComposer, arXiv 2510.20820 (Oct 2025)](https://arxiv.org/pdf/2510.20820)
  - Another preprint treats outputs that echo the reference's pose as a named failure. —
    [arXiv 2605.26111 (May 2026)](https://arxiv.org/pdf/2605.26111)
  - A NeurIPS 2026 poster argues that reference-similarity metrics reward copying. —
    [Beyond Copy-Paste](https://neurips.cc/virtual/2026/poster/152728)

#### Closed models: vendor docs and practitioner reports (none controlled)
- **Seedream 5.0 Pro (2026).** Specs:
  - Up to 10 reference images. —
    [Krea model page (Jul 2026)](https://www.krea.ai/models/seedream-5-pro)
  - "2K-class" output, at most 2048×2048 or 2752×1536 widescreen. 4K is on 5.0 Lite only. —
    [Krea](https://www.krea.ai/models/seedream-5-pro)
  - A total-pixel cap of about 2048×2048 (a 1728×2432 request is refused). —
    [Scenario: Seedream essentials (~Oct 2026)](https://help.scenario.com/articles/4017270637-seedream-models-the-essentials)
  - "Pro and Flash always return a single image": no sequence mode. — [Scenario](https://help.scenario.com/articles/4017270637-seedream-models-the-essentials)

  Sequence mode (`sequentialImageGeneration: auto` plus `maxImages`) exists on 5.0 Lite, 4.5 and 4.0. It returns "story
  steps, variations, or turnarounds" that "share a character, palette, and style", with input plus output images capped
  at 15. — [Scenario](https://help.scenario.com/articles/4017270637-seedream-models-the-essentials)

  Other points from Scenario:
  - It shows a Pro character sheet captioned "three poses, one consistent character, from a single prompt".
  - Pro takes prompts up to 3,500 characters, but ByteDance recommends staying under about 600 words, because "very
    long prompts scatter the model's attention".
  - "There is no seed parameter".
  - Seedream 5.0 Pro debuted at #2 on Arena's multi-image edit leaderboard (July 2026), up from #11 for 4.5.

  — [Scenario](https://help.scenario.com/articles/4017270637-seedream-models-the-essentials)

  **Conflict:** resellers disagree on specs. Picsart lists 4K and 14 references for Pro
  ([Picsart](https://picsart.com/ai-models/seedream-5-0-pro/)). EmpirioLabs lists 10 references and a 2K maximum
  ([EmpirioLabs](https://empiriolabs.ai/models/seedream-5-0-pro)).
- **Seedream 4.0 (Sep 2025).**
  - Marketed for "turnaround and expression sheets", with identity held across scenes. —
    [fal blog](https://blog.fal.ai/seedream-4-0-on-fal-fast-consistent-4k-ready-image-creation/)
  - A Seedream consistency guide recommends a neutral identity sheet (front, three-quarter, side) before harder poses,
    used as the baseline for checking later outputs, and warns that identity is never fully assured. —
    [seedreampro.co](https://www.seedreampro.co/seedream-character-consistency)
  - Gateway docs: `sequential_image_generation: auto` with `max_images` returns N coherent images (N at most the cap).
    — [APIYI Seedream docs](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview)
- **Krea (May 2026).** Sheet views are "visually consistent" but "not pixel-perfect". For "pixel-perfect multi-view
  work" it recommends drawing the front first and passing it as an image reference for the other angles, which is
  Rideo's current approach. Palette drift is the "biggest cause of inconsistency". —
  [Krea blog](https://www.krea.ai/blog/character-design-with-krea-2)
- **GPT-Image-2 practitioner guide (Aug 2026).** A one-prompt sheet with four full-body angles, "all the same height and
  proportions", at 16:9 and 2K. Drift can still occur inside one sheet. The fixes are a reroll, or "Use as reference" to
  redo one region with "keep the rest unchanged". — [image-2.net](https://image-2.net/blog/gpt-image-2-character-reference-sheet/)
- **Counter-view (Elser AI, Aug 2026).** Generate each angle separately and composite afterwards. A multi-panel sheet
  "can blend identities", single-view renders give finer control and sharper detail, and each view can be picked and
  corrected on its own. — [Elser AI](https://www.elser.ai/blog/ai-character-turnaround-prompts-front-side-back-views)
- **Nano Banana Pro.**
  - It follows character-sheet prompts more closely than the standard Nano Banana. —
    [invideo FAQ](https://invideo.io/faq/how-do-you-create-a-character-reference-sheet-using-nano/)
  - It reportedly takes up to 14 reference images and keeps up to 5 people consistent. This is third-party; I found no
    Google page confirming it. — [Coverr](https://coverr.co/blog/nano-banana-pro-ai-image-character-consistency-2026);
    [Artlist](https://artlist.io/blog/nano-banana-prompts/)
- **OpenAI gpt-image (Jul 2025).**
  - `input_fidelity: "high"` keeps faces and logos far closer to the input in edits.
  - With several inputs, every image gets high fidelity, but only the first gets extra texture detail.
  - For several faces from separate photos, the cookbook says to stitch them into one image before the call.

  — [OpenAI cookbook](https://developers.openai.com/cookbook/examples/generate_images_with_high_input_fidelity)
- **Midjourney.**
  - `--cref` (Mar 2024) at `--cw 100` (the default) carries face, hair and outfit. —
    [Midjourney update](https://updates.midjourney.com/character-refs/)
  - Per David Holz, fine details such as freckles, dimples and t-shirt logos are beyond `--cref`'s precision. —
    [DIYPhotography](https://www.diyphotography.net/midjourneys-now-lets-you-replicate-the-same-character-across-images/)
  - V7's Omni Reference (`--oref`, `--ow` 1–1000, default 100) takes one image, and high weights can turn surreal
    (third-party guide). — [aiarty](https://www.aiarty.com/midjourney-guide/midjourney-omni-reference.htm)
- **Ideogram Character (Jul 2025).** One reference photo plus a prompt, with no training or LoRA. —
  [Ideogram](https://ideogram.ai/features/character); date from
  [Cliprise](https://www.cliprise.app/news/ideogram-character-launch)
- **FLUX.2 (25 Nov 2025).** Multi-reference input. Vercel lists up to 10 images for [max]; CometAPI lists 8 via the API.
  — [The Decoder](https://the-decoder.com/black-forest-labs-launches-flux-2-with-a-new-multi-reference-feature/);
  [Vercel](https://vercel.com/ai-gateway/models/flux-2-max); [date (fluxnote)](https://fluxnote.io/de-DE/guides/flux-2)

### Inferences
- The mechanism probably carries over to the closed models. Seedream and FLUX-class models are diffusion transformers
  in which every image patch attends to every other. Figures on one canvas therefore attend to each other through the
  whole denoising: the profile's helmet is drawn while the model "sees" the front helmet. Separately drawn views share
  only the text and, at most, a conditioning image. That image tends to transfer its pose (copy-paste, fp24), and closed
  editors are measurably weak at rotating a reference (Qwen-Image Table 13).
- Rideo's drifts are mostly 3D-structure and occlusion mismatches: a helmet that grows a brim, an ear drawn through a
  helmet, a saddle pad nobody wore. These are the kind of cross-view disagreement joint attention fixes. Tiny markings
  (blaze width, which paw is white) gain less, because each figure gets fewer pixels on a sheet. Reference conditioning
  is weakest on exactly such fine details (the Midjourney freckles and logos note).
- A sheet raises the odds of agreement but guarantees nothing (IC-LoRA "minor imperfections", Krea "not pixel-perfect",
  the GPT-Image-2 guide). Keep the VLM check. When a sheet fails, reroll the whole sheet; don't edit one view using the
  others.
- A sheet drawn from text alone is likely more internally consistent than one conditioned on an existing anchor image
  (IC-LoRA's image-conditioned and SDEdit results). One option is to draw the sheet first and treat its front figure
  as the anchor for everything downstream. The alternative, conditioning the sheet on an approved whole figure, should
  be A/B tested.
- Seedream 5.0 Pro returns one image and has no sequence mode, so a turnaround on Pro has to be one canvas. 5.0 Lite's
  sequence mode (4K, up to 14 references) is a separate thing to test. It is undocumented whether it generates jointly or
  one image at a time.
- The only way to settle "sheet vs separate" for Rideo is to measure it: same characters, same VLM rubric, N seeds
  each.

### Gaps
- No published controlled comparison of sheet vs separate generations on any closed model (Seedream, GPT-image, Gemini,
  Kontext, Midjourney, Ideogram). The practitioner claims are untested anecdotes, on both sides.
- How Seedream's sequential (group) generation works (joint denoising or one image after another) is undocumented. A
  Korean review says the Seedream 4.0 paper (arXiv 2509.20427) studies multi-image consistency, but I couldn't verify
  that against the paper.
- A search snippet claimed "An Empirical Study of GPT-4o Image Generation" (arXiv 2504.05979) judged GPT-4o's novel
  views more consistent than Gemini 2.0 Flash and Midjourney v6.1. The abstract doesn't mention it, so it is unverified.
- Google's official Nano Banana Pro prompting guidance (the character-consistency section) couldn't be retrieved; its
  14-reference and 5-person figures are third-party.

## Key question 2: What prompt, layout, view count, aspect ratio, resolution and splitting work for a sheet?

### Takeaway
The working pattern across sources:
- **Prompt:** one whole-set sentence naming a character sheet of the *same* character, then each panel by position.
- **Pose:** full-length, a neutral standing (A-)pose, "same height", one ground line, flat or orthographic framing.
- **Look:** plain white or neutral background, even lighting, explicit gaps and "no overlap", and "do not crop any
  view".
- **Layout and size:** 3–4 views in a 16:9-class canvas at 2K or more, since fewer views mean more pixels each.

Fixed-grid splitting is simple but fragile, because uneven spacing is common. Splitting by detecting figures against a
plain background is more robust. Text labels drawn by the model garble and get in the way of crops, so add labels
afterwards.

### Cited Findings

#### Prompt patterns
- **IC-LoRA (Oct 2024).** One consolidated prompt: a whole-set sentence first (e.g. "This four-panel image captures …"),
  then each panel with a position tag ([LEFT]/[RIGHT], [TOP-LEFT] and so on). Angle-bracket names stand for the
  character's identity across panels. — [IC-LoRA](https://arxiv.org/html/2410.23775v3)
- **DSD (CVPR 2025).** "A grid of 4 images representing the same …" / "an evenly separated 4 panels, depicting
  identical …", plus per-panel content. — [DSD](https://arxiv.org/html/2411.18616v1)
- **Nano Banana Pro, image to sheet (Jan 2026).** "Based on this character, create a turnaround reference sheet showing
  the same character from multiple angles: front view, side view, and back view. Full body, standing pose, white
  background. Keep the character's design and art style exactly the same as the original image."
  - Fix for only one figure coming back: state the count and arrangement ("in a row").
  - Fix for faces drifting: "same face exact character".
  - Fix for clutter: "white background".

  — [AI監督2077 on note.com](https://note.com/ai_manga2077/n/n304f6e260f0c?hl=en)
- **pixelsham (Apr 2026).** "White background. Clean. Minimalist." / "Left side: full body front view. Side view. Back
  view. Same character. Same clothes. Same height." Other quoted templates add "consistent scale and alignment", "No
  drift in proportions, face, or costume." and "No reinterpretation between angles." —
  [pixelsham](https://www.pixelsham.com/2026/04/18/creating-a-character-sheet-for-ai-videos-using-nano-banana/)
- **Scenario (Oct 2025, updated Mar 2026).** "Character design sheet with multiple views (front, side, back),
  orthographic camera, consistent lighting." For edit models (Nano Banana, Kontext, GPT, Seedream Edit, Runway Gen-4):
  "Create a character turnaround with front, side, and back views." —
  [Scenario turnarounds](https://www.scenario.com/blog/generate-character-turnarounds-scenario)
- **GPT-Image-2 sheet (Aug 2026).** Four full-body angles (front, three-quarter, side, back), "all the same height and
  proportions", "clean neutral background", "soft even lighting", "do not crop any view". The generic skeleton says
  "Keep the exact same face, proportions, outfit, and colors across every view". —
  [image-2.net](https://image-2.net/blog/gpt-image-2-character-reference-sheet/)
- **Krea (May 2026).** 16:9 wide, "clean white or neutral background", a tightly locked description (hair, eyes,
  outfit, accessories), and a fixed set of 3–5 colour terms repeated on every sheet. —
  [Krea](https://www.krea.ai/blog/character-design-with-krea-2)
- **Elser AI (Aug 2026).**
  - A neutral A-pose (feet side by side, arms slightly out) shows garment construction and limits overlap.
  - Flat, orthographic-style framing with little perspective.
  - Shared horizontal guides, so eyes, shoulders and feet sit at matching heights.
  - Height and proportions written into a canonical "never-change" list repeated in every prompt.
  - For the back: "Do not redesign hidden details."

  — [Elser AI](https://www.elser.ai/blog/ai-character-turnaround-prompts-front-side-back-views)
- **Grid hygiene (Mar 2026).** "Each cell is clearly separated with thin white borders", "equal spacing, uniform grid,
  exact 3x3 layout", "No overlap between adjacent frames." —
  [APIYI 3×3 grid guide](https://help.apiyi.com/en/nano-banana-pro-grid-image-cost-optimization-9-images-1-call-en.html)
- **Conflict.** Some aesthetic sheet templates ask for "No generic layouts No evenly spaced grids" and annotation
  callouts. — [pixelsham](https://www.pixelsham.com/2026/04/18/creating-a-character-sheet-for-ai-videos-using-nano-banana/)
  That goes against machine splitting.

#### Studio practice behind the layout
- Turnarounds show front, side, two three-quarter views and back. Eyes, shoulders and waist sit on level reference
  lines (height lines run through eyes, shoulders, waist, knees and feet) so stature holds as the figure turns. The
  front view serves as the benchmark. —
  [BINUS DKV (Nov 2025)](https://binus.ac.id/bandung/dkv/2025/11/04/character-turnarounds-understanding-form-in-2d-space/);
  [CG Wire (2026)](https://blog.cg-wire.com/character-sheet-animation)

#### Number of views
- Research layouts: Zero123++ uses 6 views (3×2) — [Zero123++](https://ar5iv.labs.arxiv.org/html/2310.15110). MVDream
  uses 4 orthogonal views at the same elevation, at only 256×256 per view; a random-camera variant reaches 64 views
  "with worse quality". — [MVDream](https://arxiv.org/html/2308.16512v3)
- Practitioner sets: three (front, side, back) or four (adding three-quarter). Elser AI's core set is five views (front,
  left profile, back, three-quarter front, three-quarter back). —
  [Scenario](https://www.scenario.com/blog/generate-character-turnarounds-scenario);
  [Krea](https://www.krea.ai/blog/character-design-with-krea-2);
  [Elser AI](https://www.elser.ai/blog/ai-character-turnaround-prompts-front-side-back-views)
- One template draws left and right profiles as separate views rather than mirroring one. —
  [nanoprompts](https://nanoprompts.org/use-cases/character-creative-transformation/three-view-generation)
- Density limit: beyond 3×3, tiles "become too small, leading to a loss of detail", and at 4×4 "individual image
  quality will decrease". —
  [APIYI](https://help.apiyi.com/en/nano-banana-pro-grid-image-cost-optimization-9-images-1-call-en.html)

#### Aspect ratio and resolution
- Recommended canvases: 16:9 at 2K "to keep tiny text clear"; low resolution makes dense small views "mushy", so use
  "2K or higher". — [image-2.net](https://image-2.net/blog/gpt-image-2-character-reference-sheet/) Krea also recommends
  16:9. — [Krea](https://www.krea.ai/blog/character-design-with-krea-2)
- Per-panel sizes after a 3×3 split (APIYI calls the quality loss at 2K "not significantly" noticeable):

  | Grid canvas | Each panel |
  |---|---|
  | 1024² | ~341 px |
  | 2048² | ~682 px |
  | 3840×2160 | ~1280×720 |

  — [APIYI](https://help.apiyi.com/en/nano-banana-pro-grid-image-cost-optimization-9-images-1-call-en.html)
- Seedream 5.0 Pro's ceiling is about 4.2 MP (2048×2048 or 2752×1536). Images up to 30 MB with aspect ratios from 1:16
  to 16:1 are accepted as references. — [Krea](https://www.krea.ai/models/seedream-5-pro);
  [Scenario](https://help.scenario.com/articles/4017270637-seedream-models-the-essentials)

#### Splitting
- IC-LoRA simply "split[s] the large image into individual panels". — [IC-LoRA](https://arxiv.org/html/2410.23775v3)
- Fixed-coordinate splits (Pillow or ImageMagick in thirds) assume even cells. Uneven borders are "a common issue with
  AI generation". The remedies are prompting for equal spacing, using detection tools that "automatically detect and
  adjust for uneven grids", or adjusting crop boxes by hand. —
  [APIYI](https://help.apiyi.com/en/nano-banana-pro-grid-image-cost-optimization-9-images-1-call-en.html)
- Sprite-sheet tools split by grid, by transparency (clear pixels between sprites, the analogue of background masking)
  or by a data file. — [TexturePacker](https://www.codeandweb.com/texturepacker/tutorials/how-to-split-sprite-sheets)
- A sheet cropper takes rows, columns, margins and gaps; a hosted sheet generator auto-cuts its sheets (method not
  described). — [Manhwa Cropper](https://anime-maker.com/character-sheet-cropper);
  [3DAIStudio](https://www.3daistudio.com/Tools/CharacterSheetGenerator)
- Labels: model-drawn labels can come out garbled (fix by redoing the region) —
  [image-2.net](https://image-2.net/blog/gpt-image-2-character-reference-sheet/). Elser recommends adding angle labels
  in an editor rather than relying on the model to write them. —
  [Elser AI](https://www.elser.ai/blog/ai-character-turnaround-prompts-front-side-back-views)
- Film-grid variant: the "3×3 cinematic contact sheet" (nine shots of one subject in one call) is a common Nano Banana
  Pro technique. Workflows promote a chosen cell to a standalone image "while keeping the character and outfit intact".
  — [Comfy 3×3 contact sheet](https://comfy.org/hub/workflows/3x3-contact-sheet/);
  [APIYI](https://help.apiyi.com/en/nano-banana-pro-grid-image-cost-optimization-9-images-1-call-en.html)

### Inferences
- **A sheet prompt for Rideo on Seedream 5.0 Pro** (untested sketch):
  - Open with a whole-set sentence: "A character model sheet of <name>: three full-length views of the same <species>
    side by side".
  - Describe each panel by position: [LEFT] the whole figure facing the viewer; [CENTER] turned 45° so its left side
    is toward the viewer; [RIGHT] an exact side profile, its left side toward the viewer, facing the left edge of the
    image.
  - Then the constraints: the same height and scale; feet on one shared ground line; a neutral standing pose; wide
    empty gaps between figures, none touching or overlapping; no figure cropped; a plain flat light-grey background;
    soft even light; no text, labels, frames or cast shadows.
  - End with the never-change list in character-relative terms (see KQ4).

  Keep it under about 600 words, per ByteDance's guidance.
- **Turn every non-front view the same way.** Doing so (always the character's left side, matching the side most shots
  will see) removes one source of mirroring and makes the profile the nearest neighbour of the three-quarter.
  FoR-T2I suggests the model follows camera-frame wording ("facing the left edge of the image") more reliably than
  object-relative wording. So describe each panel's orientation in camera terms, and the markings in character terms.
- **Fit the layout to the body plan.** For upright humans, one row of three columns on 2752×1536 gives each cell about
  917×1536 px and a figure about 1,350–1,450 px tall. For quadrupeds (the pony), the profile and three-quarter are wider
  than tall. In 917-px columns the pony would shrink to perhaps 600–750 px tall, so stack the views in rows on a portrait
  1536×2752 canvas (about 1536×917 per row), or use a 2×2 grid on 2048×2048 (1024² per cell, with the fourth cell for a
  head close-up of small markings such as the blaze).
- **Expect about half the linear resolution of a single-view render**, and plan for it. Small markings may need the
  head close-up cell, or the views can stay at sheet resolution. A generative "upscale this crop" edit risks
  reintroducing drift (IC-LoRA's SDEdit identity failures), so test it before adopting it. Seedream 5.0 Lite at 4K is
  another option to test for the sheet alone.
- **Use only three views** (no back view): Rideo uses three, every extra view costs pixels, and a back view adds
  invented detail the checker cannot verify.
- **Split by detection, not fixed thirds.**
  1. Estimate the background from the border pixels and build a foreground mask by colour distance (or with a
     background-removal model behind the gateway).
  2. Close small gaps in the mask, then take the column (or row) projection and cut at the N−1 widest empty runs.
  3. Validate: exactly N figures; no bounding box touching the canvas edge; bounding-box heights within a tolerance;
     minimum gap respected. Any failure rerolls the sheet.
  4. Pad each crop with the background colour to the view's canvas, without stretching.

  Fixed thirds are only a fallback.
- Ask for no labels on the sheet. Carry the labels in the reference metadata and in the downstream prompt instead.

### Gaps
- No source measures how view count, canvas aspect or per-figure pixel size affect cross-view consistency on closed
  models, nor how a quadruped's layout affects it.
- No source on whether Seedream 5.0 Pro honours "same height / shared ground line" reliably. A height-ratio check after
  splitting would measure this cheaply.
- No published code from a vendor or practitioner for detection-based splitting of AI character sheets; the procedure
  above is an inference.

## Key question 3: What does multi-view diffusion research say, and can any of it be used through an API?

### Takeaway
The research line runs from Zero123++ and MVDream through Era3D, MV-Adapter and CharacterGen. Its consistent finding is
that views must be modelled *jointly*, either in one tiled image or with self-attention across views. Independent per-view
sampling breaks consistency, the Janus problem. Even joint models are only "data-driven" consistent and
low-resolution (256–512 px per view). They are open research models (open weights or Hugging Face demos), not offered by
the closed providers Rideo can reach. The usable lesson is the principle: lay views out on one canvas so a closed DiT
attends across them. Pose canonicalization (A-pose) is a second lesson. A video turntable is a third route that can be
reached through APIs.

### Cited Findings
- Joint modelling is the core principle:
  - Zero123++ tiles views to model "the joint distribution of multiple images". —
    [Zero123++](https://ar5iv.labs.arxiv.org/html/2310.15110)
  - MVDream's joint (inflated) self-attention gave the best consistency, and a 1-view model kept the Janus problem. —
    [MVDream](https://arxiv.org/html/2308.16512v3)
- CharacterGen (SIGGRAPH 2024, ACM TOG 43(4)) canonicalizes any input pose to an A-pose *while* synthesizing multi-view
  images, then reconstructs 3D with a sparse-view transformer. It was trained on 13,746 anime characters, runs in under
  a minute, and its official code and 2D-stage weights are on Hugging Face (VAST-AI). —
  [CharacterGen](https://arxiv.org/html/2402.17214v3);
  [HF space](https://huggingface.co/spaces/VAST-AI/CharacterGen/blob/604b72580a799f334d82bcc49c9075dce80694f4/README.md?code=true)
- MV-Adapter (Dec 2024) adds multi-view generation to SD/SDXL without altering the base network, using duplicated
  self-attention layers in a parallel architecture. A secondary summary reports it beats MVDream and SPAD on
  camera-guided text-to-multiview. — [MV-Adapter](https://arxiv.org/abs/2412.03632v1);
  [Liner summary](https://liner.com/ko/review/mvadapter-multiview-consistent-image-generation-made-easy)
- MVEdit (Mar 2024) argues that 3D consistency in multi-view diffusion is generally weak, because it is enforced only
  in a data-driven way. It lifts the final-step views into a coherent 3D representation without training. —
  [MVEdit](https://arxiv.org/html/2403.12032v1)
- Resolution limits: MVDream generates at 256×256 per view —
  [MVDream](https://arxiv.org/html/2308.16512v3). Zero-1-to-3 dropped to 256 px after unstable training at 512 —
  [Zero123++](https://ar5iv.labs.arxiv.org/html/2310.15110).
- Video route: Scenario suggests a short 360° clip (Pixverse v5's "360° Microwave" effect, 720p/1080p, about 5 s) and
  pulling the strongest frame for each angle. —
  [Scenario turnarounds](https://www.scenario.com/blog/generate-character-turnarounds-scenario) A 2026 prompt pack
  chains image → character sheet → split frames → 360° video (Seedance 2.5 test runs). —
  [delightfuldesign](https://delightfuldesign.eo.page/character-360)

### Inferences
- The production-ready way to get research-style joint modelling through a closed API is a single-canvas sheet.
  IC-LoRA's "canvas ≈ token concatenation" is the bridge. None of the research models are closed-API products Rideo's
  gateway exposes, and their 256–512 px output is below Rideo's reference quality.
- CharacterGen's A-pose canonicalization supports prompting a neutral, symmetric standing pose for reference views.
  Elser says the same thing independently.
- A video turntable through the gateway's video lane is a third candidate. Video DiTs denoise every frame jointly, but
  MVDream found 1D temporal attention "still suffers from content drift". Frame sharpness at 720p–1080p and motion blur
  are real costs, so this would need its own measurement.
- An image-to-3D service rendering orthographic views would give geometrically exact views, but style and texture
  fidelity are unknown. Not researched here.

### Gaps
- Era3D, Instant3D, SV3D and Hunyuan3D multi-view details weren't retrieved this session. I found no source showing any
  multi-view research model offered through a closed commercial image API.
- No evaluation of a video-turntable workflow for character-reference consistency was found.

## Key question 4: How do studios and AI-art practitioners use model sheets as references, and what are the pitfalls?

### Takeaway
In animation, the sheet is the "on-model" canon: a front benchmark plus aligned views with height lines, handed to
other artists and to 3D modelling. AI practitioners split into two camps. Some feed the **whole sheet** as one reference,
common with video models like Seedance 2.0 and in GPT-image edits. Others send **one cropped view, the one nearest the
target angle, labelled by role**, adding a second only for a named gap. The documented pitfalls are mirrored asymmetric
details, back views that invent construction, identity blending between panels, palette and proportion drift, garbled
labels, and pose or layout copying from references. Rideo's fp24 regression matches that last one.

### Cited Findings

#### Studio practice
- Model sheets keep drawings on-model. The front view is the benchmark, and front and side views serve as the
  blueprint for 3D modelling. Construction lines are cleared from the final sheet. —
  [BINUS DKV](https://binus.ac.id/bandung/dkv/2025/11/04/character-turnarounds-understanding-form-in-2d-space/);
  [CG Wire](https://blog.cg-wire.com/character-sheet-animation)
- Scenario recommends uploading "a clean three-view sheet" as a reference to give the AI "a structural foundation", and
  handing upscaled sheets to 2D and 3D teams. —
  [Scenario turnarounds](https://www.scenario.com/blog/generate-character-turnarounds-scenario)

#### Whole sheet as one reference
- pixelsham (Apr 2026): "Load that sheet into Seedance 2.0 as your reference image". Multi-angle head views and outfit
  details are said to help the video model recognise the character. —
  [pixelsham](https://www.pixelsham.com/2026/04/18/creating-a-character-sheet-for-ai-videos-using-nano-banana/)
- GPT-Image-2 guide: the whole sheet is the "anchor image" for storyboards, and new poses add the sheet's written
  details. — [image-2.net](https://image-2.net/blog/gpt-image-2-character-reference-sheet/)
- OpenAI recommends stitching several faces into one image before an edit call, and only the first input gets extra
  texture detail. — [OpenAI cookbook](https://developers.openai.com/cookbook/examples/generate_images_with_high_input_fidelity)
- Either the full sheet or one panel cut from it can be attached. — [Rutger Tuit](https://rutgertuit.nl/creative/character-sheet)

#### Single nearest view, labelled
- Send only the stored view that best fits the requested pose and angle, labelled with its job (identity, orientation,
  clothing link, style). Add a second view only for a named gap, such as how a strap attaches at the back. The full
  sheet: "Do not make it the default payload for every image". "Repeatedly attaching more images without naming their
  roles" adds input without helping diagnosis. — [prodSens / J. J. Turnbull (Sep 2026)](https://prodsens.live/2026/09/05/your-ai-character-looks-right-except-every-asymmetric-detail-flipped/)
- "Give each reference a role" by number, and "state what to keep constant" (Seedream guidance). —
  [Scenario](https://help.scenario.com/articles/4017270637-seedream-models-the-essentials)
- Store each approved view as a labelled asset. A "reconstruction test" checks completeness: give a fresh session only
  the sheet and ask for a neutral three-quarter view. If something doesn't come back, add a view to the sheet rather
  than words to the prompt. — [Elser AI](https://www.elser.ai/blog/ai-character-turnaround-prompts-front-side-back-views)
- Google's Toongether showcase (Dec 2025) pairs a neutral reference image with a text instruction to place the
  character in new scenes. — [Google AI showcase](https://ai.google.dev/showcase/toongether)

#### Pitfalls
- **Mirroring.** Accessories land on the wrong side; one creator logged a hair ornament on the wrong side over many
  generations. — [nomuraya (note.com)](https://note.com/nomuraya/n/n8aa6b8f930af?hl=en)
  - The fix is a coordinate fix: write invariants from the character's side ("the ornament is on the character's
    left"), with the view on a separate line. Identify the view actually drawn, then score each asymmetric trait
    PASS/FAIL/N/A. Any visible mirrored trait rejects the image, and a pass needs at least two visible traits. Missing
    evidence is not a PASS. —
    [prodSens](https://prodsens.live/2026/09/05/your-ai-character-looks-right-except-every-asymmetric-detail-flipped/)
  - Elser says the same: use character-left/right, name landmarks, discard flipped results, and never flip an image
    with deliberate asymmetry. —
    [Elser AI](https://www.elser.ai/blog/ai-character-turnaround-prompts-front-side-back-views)
  - Benchmark backing: object-relative spatial prompts score 41.8% lower than camera-view prompts. —
    [FoR-T2I](https://arxiv.org/abs/2608.03357)
- **Back view invents details.** "Same outfit" can't define unseen construction, so the back becomes a new costume. A
  signed-off rear design or written construction notes are needed. —
  [Elser AI](https://www.elser.ai/blog/ai-character-turnaround-prompts-front-side-back-views) A front alone cannot
  settle rear straps or hidden decorations. —
  [prodSens](https://prodsens.live/2026/09/05/your-ai-character-looks-right-except-every-asymmetric-detail-flipped/)
- **Identity blending inside a sheet.** Multi-panel sheets can mix identities. —
  [Elser AI](https://www.elser.ai/blog/ai-character-turnaround-prompts-front-side-back-views)
- **Palette drift** (the "biggest cause of inconsistency") — [Krea](https://www.krea.ai/blog/character-design-with-krea-2).
  **Proportions drifting between views, garbled labels, mushy detail at low resolution** —
  [image-2.net](https://image-2.net/blog/gpt-image-2-character-reference-sheet/).
- **Fine details beyond reference precision.** Freckles, dimples and logos (Midjourney `--cref`). —
  [DIYPhotography](https://www.diyphotography.net/midjourneys-now-lets-you-replicate-the-same-character-across-images/)
  Logos and accessories can wander (Nano Banana guide). —
  [Flick](https://flick.art/blog/img2img-consistent-character/nano-banana)
- **Pose or layout copying from references.**
  - Copy-paste in subject-driven models. — [CanvasComposer](https://arxiv.org/pdf/2510.20820);
    [arXiv 2605.26111](https://arxiv.org/pdf/2605.26111)
  - Rideo's own finding: "the image model draws what its references show". Whole-figure references widened close
    framings, and an edit with earlier views pulled a profile toward their angle. —
    `docs/design/first-pass.md`

### Inferences
- **Generate the sheet, then pass crops to keyframes, not the whole sheet.**
  - Rideo already sees references dictate framing. A multi-figure sheet would probably invite duplicated figures or
    sheet-like layouts in keyframes. This is unverified; no source documents it.
  - Pick the crop nearest the shot's camera angle from the shot plan: profile for side-on tracking, three-quarter for
    most coverage, full body for wide frontal shots.
  - Send at most one or two views per character, most relevant first (OpenAI's first-image detail; the prodSens
    advice).
  - Label each by role and angle, e.g. "Image 2: <name>, whole figure seen from her left side; use it for her identity,
    markings and tack, not for the pose."
- **For video models**, the whole sheet as one reference is a documented practitioner pattern (Seedance 2.0). Whether
  Wan 3.0, Rideo's video model, uses a sheet well is untested.
- **Write a never-change list in character-relative terms, and say where each mark lands in the profile**, e.g. "white
  blaze, centred, from forehead to nostrils; white sock on the pony's own left foreleg (the near foreleg in the
  profile); the helmet covers both ears, so no ear is visible in any view; the helmet has no brim". Reuse the same list
  in the VLM rubric, scored PASS/FAIL/N/A per trait.
- **Keep the sheet as the canon for checking.** Check a whole sheet in one VLM call before splitting, DSD-style: list
  the shared traits, describe each view, then judge consistency. On failure, reroll the whole sheet.
- **Single-view repairs.** If a repair is needed, an in-sheet region redo ("redraw only the right-hand figure; keep the
  others unchanged", the GPT-Image-2 guide's method) keeps the other views in the same canvas, where their position
  encodes their angle. Separate references, by contrast, pulled the pose in fp24. Treat this as a hypothesis to A/B test
  rather than a known fix.

### Gaps
- No source documents what happens when a whole multi-figure sheet is passed to a single-shot image model: duplicated
  figures, sheet-like layouts, or wider framing. This needs a direct test on Seedream 5.0 Pro.
- No source measures whether labelling references by angle reduces pose copying on Seedream, Gemini or GPT-image. The
  prodSens workflow reports no success rates ("a workflow cost, not a measured accuracy effect").
- No evidence on how well Wan 3.0 or other video models consume a whole turnaround sheet compared with single views.
