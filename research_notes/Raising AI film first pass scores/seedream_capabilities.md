# ByteDance Seedream 4.x / 5.x (doubao-seedream-*): capabilities and prompting for consistent storyboards and character sheets

Evidence labels: **[Official]** = ByteDance Seed pages, Volcengine Ark / BytePlus ModelArk docs, or the Seedream tech report, read directly. **[Official, search extract]** = an official BytePlus/Volcengine page whose body is JS-rendered and could not be fetched; the content comes from the search engine's extraction of that page, so numbers are probably right but were not verified word for word. **[3rd-party doc]** = API resellers and hosts (APIYI, WaveSpeed, Replicate, fal, Cloudflare, Novita) describing their own wrappers or tests. **[Community/vendor blog]** = marketing or practitioner claims, unverified. Research date: 2026-11-01. Official model IDs use hyphens, e.g. `doubao-seedream-5-0-pro-260628`.

## 1. Group / sequential generation (组图, `sequential_image_generation`, `max_images`): one request, a coherent set?

### Takeaway
Yes, but only on Seedream 4.0, 4.5 and 5.0 lite. You set `sequential_image_generation: "auto"` and `sequential_image_generation_options.max_images` (1–15). Input references plus outputs must total 15 or fewer, and the model decides the actual count from the prompt. ByteDance officially pitches this for "角色连贯、风格统一的图像序列" (character-coherent, style-unified sequences) for storyboards and comics. **Seedream 5.0 Pro, which Rideo uses, does not support group output, and neither does 5.0 Flash.** Each request returns one image, and sending the parameter, even as `"disabled"`, reportedly returns HTTP 400. Pro's own showcased storyboard method is a single image containing a numbered panel grid. ByteDance publishes no quantitative measure of cross-image consistency for group mode. Nothing official says group mode keeps facing direction, prop state or screen geography across the set.

### Cited Findings
**Parameters and limits**
- [Official, search extract] Group mode is switched on with `sequential_image_generation: "auto"`, and the model then decides how many images to produce from the prompt. `max_images` lives under `sequential_image_generation_options`, ranges 1–15, defaults to 15, and does nothing unless the mode is `auto`. References plus generated images must total 15 or fewer: one reference plus a prompt allows at most 14 outputs, and text-only allows 15. Supported models: Seedream 5.0 lite, 4.5 and 4.0. Seedream 5.0 pro and flash "currently lack" the feature. Billing counts the images actually produced. The page was last updated 2026-10-17. — [BytePlus ModelArk: Image generation API](https://docs.byteplus.com/en/docs/ModelArk/1541523)
- [Official, search extract] The Volcengine Ark tutorial says 5.0 pro and flash have no 组图 (group) output. Volcengine's AI 数据湖 Seedream doc limits 组图 to 4.0, 4.5 and 5.0-lite, with references plus generated images capped at 15. — [火山方舟 图片生成教程](https://docs.volcengine.com/docs/ark/seedream-4-0-5-0?redirect=1&lang=zh); [火山引擎 AI 数据湖: 图片生成（Seedream 系列模型）](https://www.volcengine.com/docs/6492/2172373)
- [3rd-party doc] APIYI says "`seedream-5-0-pro` and `seedream-5-0-flash` do not accept the `sequential_image_generation` parameter" … "passing any value (including "disabled") returns 400". Passing `stream` also returns 400 on those two models. Pro and Flash take up to 10 inputs and return 1 output per request. On 5.0 (lite), 4.5 and 4.0, auto mode "outputs a coherent series" with "N ≤ max_images", and billing covers only the outputs produced. APIYI also advises: "Pair with `sequential_image_generation: "disabled"` for subject-consistent fusion." — [APIYI Seedream overview](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview)
- [3rd-party doc] Cloudflare's Seedream 4.5 schema defines `sequential_image_generation` as an enum of `disabled` and `auto`, and `max_images` as an integer from 1 to 15. Its "Sequential Generation" example uses `auto` with `max_images: 3`. — [Cloudflare Workers AI: bytedance/seedream-4.5](https://developers.cloudflare.com/ai/models/bytedance/seedream-4.5/index.md)
- [3rd-party doc] Hosts expose group mode differently:
  - BytePlus and APIYI nest `max_images` under `sequential_image_generation_options`. Novita takes it at the top level and defaults it to 15. — [Novita Seedream 4.0 API](https://novita.ai/docs/api-reference/model-apis-seedream-4-0.md)
  - Replicate's Seedream 5 lite defaults `max_images` to 1. — [Replicate seedream-5-lite API](https://replicate.com/bytedance/seedream-5-lite/versions/eeb2857d94c49a5bcbc9d6c6057416e1d3b1a2735a16e08e4def9bf7ee22ec71/api)
  - WaveSpeed has separate `/sequential` and `/edit-sequential` endpoints for 4.0, 4.5 and 5.0-lite. It "charges per max_images, not per actual output", which is the opposite of BytePlus billing. — [WaveSpeed tutorial, 2026-02-23](https://wavespeed.ai/blog/posts/seedream-4-0-to-5-0-complete-tutorial-image-generation-editing/)

**How to trigger it and what it is for.** The official prompt guide covers "Doubao Seedream 5.0 lite、4.5 和 4.0" and does not mention 5.0 pro.
- [Official] 多图输出 (multi-image output) produces "角色连贯、风格统一的图像序列", suited to "分镜、漫画创作" (storyboards and comics) and to IP-product sets and emoji packs. You trigger it with words such as "一系列", "一套" or "组图" ("a series", "a set", "group of images"), or by stating a concrete number. The page gives no upper limit. Examples:
  - Storyboard: "生成四张图，影视分镜，分别对应：宇航员在空间站维修飞船、突然遇到陨石带袭击、宇航员紧急躲避、受伤后惊险逃回飞船。" (Four film-storyboard images, one per beat: an astronaut repairs the ship at the space station, a meteor storm hits, the astronaut takes evasive action, and escapes back to the ship injured.)
  - Wallpapers: "生成周一到周日共七张手机壁纸图，自然景观，每张图对应标注日期。" (Seven phone wallpapers, Monday to Sunday, nature scenes, each labelled with its day.)
  — [火山方舟: Seedream 4.0-5.0 提示词指南](https://ark.volcengine.com/region:cn-beijing/docs/seedream-4-0-5-0-prompt-guide)
- [Official, search extract] BytePlus's tutorial storyboard example lists four numbered sci-fi scenes, each tagged with a shot type, and sets `max_images: 4`. Page last updated 2026-10-25. — [BytePlus ModelArk: Image generation tutorial](https://docs.byteplus.com/en/docs/modelark/image-generation-tutorial)

**What consistency is claimed**
- [Official] The tech report says the system can "generate a series of images from a single request" (§2.2). Multi-image output uses "global planning and in-context consistency" to produce sequences that are "character-consistent and stylistically aligned", "particularly beneficial for storyboarding and comic creation" (§3.3.6). The report does not explain the mechanism and gives no numeric consistency score for multi-image output. — [Seedream 4.0 tech report, arXiv 2509.20427 v3, 2025-12-10](https://arxiv.org/html/2509.20427v3)
- [Official marketing] BytePlus (2025-09-11) says a few sketches or product images can yield a "cohesive 15-frame sequence", and that the model can "preserve characters, styles, and details across multiple scenes". Props are not addressed and no data is given. — [BytePlus blog: Seedream 4.0 visual storytelling](https://www.byteplus.com/en/blog/seedream-4-visual-storytelling)
- [Official] The Seedream 5.0 Pro launch post (2026-07-08) does not mention group or sequential generation, storyboards, or character consistency across images. Its only consistency claim is inside a single image: "consistent lighting and cohesive texture" in a composited group photo. — [ByteDance Seed: Introducing Seedream 5.0 Pro](https://seed.bytedance.com/en/blog/beyond-generation-it-understands-design-introducing-seedream-5-0-pro)

**Storyboards on 5.0 Pro are one image with a panel grid**
- [Official] The 5.0 Pro showcase storyboard is a single generated image: "Generate a 4x4 cinematic storyboard with 16 separate panels in total. Each panel has a clear black border," "arranged from left to right and top to bottom, with a small number 1–16 marked in the upper-left corner of each panel." The theme is a medieval cavalry charge in a graphite-pencil storyboard style; the page omits about 3,000 characters of the prompt. The page also shows a six-panel manga page. — [Seedream 5.0 Pro project page](https://seed.bytedance.com/en/seedream5_0_pro)
- [Official] The Volcengine 5.0 pro/flash tutorial shows the prompt "生成一组共4张连贯插画，宽高比为3:2，核心为同一庭院一角的四季变迁，以统一风格展现四季独特色彩、元素与氛围" (a set of 4 coherent 3:2 illustrations of the same courtyard corner through the four seasons, in a unified style). It does not explain the mechanism, and no group parameter appears on that page. — [火山方舟: Doubao Seedream 5.0 pro / flash 教程](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro)
- [3rd-party doc] Replicate's Seedream 5.0 guide (2026-02-24) also builds storyboards as one prompt describing a grid, "A cinematic 2x2 storyboard grid. Panel 1: …", and adds "Consistent character design". It says multiple outputs come from asking for "a series" or "a set" or giving a number, and that this ability "carries over from Seedream 4.5". — [Replicate: How to prompt Seedream 5.0](https://replicate.com/blog/how-to-prompt-seedream-5)

**Practitioner tips (unverified)**
- [3rd-party doc] WaveSpeed recommends:
  - make the number of frames described equal `max_images`
  - label each frame: "Image 1: neutral pose; Image 2: action pose;"
  - put the shared traits in one closing line: "Same outfit and palette, clean turnaround style."
  - for product series, lock camera and lighting: "Studio lighting, identical angle and composition, clean background."
  — [WaveSpeed tutorial](https://wavespeed.ai/blog/posts/seedream-4-0-to-5-0-complete-tutorial-image-generation-editing/)
- [Community/vendor blog] Storyboard workflow guides recommend spot-checking every frame for drift and re-running drifted frames (Flowith), and a 5–10-frame pilot before the full storyboard (10b.ai). Vendor consistency figures such as "95%+" with 3–6 references (Selfielab) are untested. — [Flowith](https://flowith.io/blog/storyboard-graphic-novel-days-seedream/); [10b.ai](https://10b.ai/blog/seedream-4-5-storyboard); [Selfielab](https://selfielabstudio.com/blog/seedream-45-multi-ref-consistency-tips-for-characters-20260311)

### Inferences
- Rideo cannot get group generation from `doubao-seedream-5-0-pro-260628`. Trying it means moving that step to 5.0 lite (`seedream-5-0-lite-260128` alias per APIYI), 4.5 or 4.0, which gives up Pro's editing and realism in exchange for a planning context shared across frames.
- The 15-image budget limits batch size. A scene sent with 4–10 references leaves room for 5–11 frames per request. Longer scenes must be split, and consecutive batches share no context unless frames from the previous batch are fed back as references, which uses up more of the budget.
- The model picks the count (up to `max_images`), and the docs promise neither one output per described frame nor a fixed order. A pipeline should therefore list the frames explicitly ("生成N张图……分别对应：1… 2…", "generate N images, corresponding to: 1… 2…"), set `max_images` = N, and check the count and order it gets back.
- The documented consistency target is identity and style ("角色连贯、风格统一"). Nothing claims group mode keeps facing direction, prop state or screen geography, so Rideo should test this against its own failure modes rather than assume it.
- **A Pro-native alternative is a scene "contact sheet": one image holding a 2×2 or 4×4 panel grid of all the scene's shots, rendered in a single pass.** Its panels can serve as layout keys or as references for full-resolution per-frame calls. Panel resolution is low: Pro tops out around 4.6 MP per image, so a 4×4 grid gives roughly 0.29 MP per panel.

### Gaps
- No official statement on output order, on whether each output maps to a numbered frame, or on how often fewer images than requested come back.
- No official quantitative evaluation of cross-image consistency in group mode; the tech report gives none. No forum or Reddit evidence turned up.
- A Volcengine search extract mentions an official 组图 cap of "9", and a developer article gives both 10 and 9. This conflicts with `max_images` 1–15 and may be a console or playground limit. Unresolved.
- It is not documented whether Pro's "4张连贯插画" example returns 4 separate images or one 4-panel image. APIYI's one-output-per-request finding points to a single composite.
- BytePlus has a separate "Streaming response" page for image generation; I saw only its title. APIYI says `stream` returns 400 on Pro and Flash.

## 2. Multi-reference input: limits, weighting, labeling ("image 1 is X")

### Takeaway
The current official caps are 14 reference images for 4.0, 4.5 and 5.0 lite, and 10 for 5.0 Pro and Flash; older 4.0 and 4.5 materials said 10. **There is no reference-strength or per-image weight parameter, no mask field, and reportedly no effective seed, so the prompt is the only way to say which reference matters for what.** Officially you refer to inputs by position ("图一/图二", "图1/图2", "Image 1/Image 2") and state, for each image, what to take from it and what to do with it. 5.0 Pro adds `<bbox>` and `<point>` tags with normalized coordinates, which can pin a referenced subject to a location.

### Cited Findings
- [Official, search extract] The input-image ceiling is 14 for 5.0 lite, 4.5 and 4.0, and 10 for 5.0 pro and flash. An older 4.0 page listed multi-reference sets as 2–10 images. — [BytePlus: Image generation API](https://docs.byteplus.com/en/docs/ModelArk/1541523); [火山方舟 图片生成API](https://docs.volcengine.com/docs/ark/image-generation-api?lang=zh)
- [Official] 5.0 pro/flash input rules:
  - image generation: "最多传入 10 张参考图" (up to 10 reference images)
  - layer decomposition: one image only
  - each file 30 MB or smaller; input aspect ratio between 1/16 and 16
  - Base64 input as `data:image/<图片格式>;base64,<Base64编码>` (image format and Base64 data), with the format name in lowercase
  — [火山方舟: Seedream 5.0 pro / flash 教程](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro)
- [Official marketing] Earlier caps: "support for up to 10 reference images" (Seedream 4.0 blog, 2025-09-11) and "up to 10 reference images" (Seedream 4.5 open-beta blog, 2025-12-03). — [BytePlus 4.0 blog](https://www.byteplus.com/en/blog/seedream-4-visual-storytelling); [BytePlus 4.5 blog](https://www.byteplus.com/en/blog/seedream4-5)
- [3rd-party doc] APIYI lists an explicit cap of 10 for 4.5, which conflicts with the current BytePlus figure of 14. It also reports that "an 11th returns 400 on 5.0-flash in our tests", that "There is no `mask` field", and that "`seed` has no effect on 4.x or 5.x". — [APIYI](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview)
- [Official] How references are processed, per the tech report:
  - A VLM built on Seed1.5-VL takes the text prompt and/or reference images and outputs items such as captions for the reference and target images, which "are then used as input to the DiT model" (§2.2). It also does "task routing, prompt rewriting (with auto-thinking), and optimal aspect ratio estimation".
  - Multi-image editing "compels the model to autonomously extract salient features from reference images" (§3.3.5).
  - The report claims "robust performance even when provided with more than ten reference images" (§3.1.3), and says competing models break down structurally when given many references.
  - On MagicBench 4.0 (100 multi-image editing prompts, each in Chinese and English), Seedream 4.0 is described as "outperforming the other two models [GPT-Image-1, Gemini-2.5] by almost 20% in the GSB metric".
  - Per-reference weighting is never described.
  — [arXiv 2509.20427 v3](https://arxiv.org/html/2509.20427v3)
- [Official / 3rd-party doc] No exposed parameter controls reference strength:
  - Cloudflare's 4.5 schema lists only `prompt`, `image_input[]`, `size`, `aspect_ratio` (including `match_input_image`), `sequential_image_generation`, `max_images` and `disable_safety_checker`. — [Cloudflare](https://developers.cloudflare.com/ai/models/bytedance/seedream-4.5/index.md)
  - The official 5.0 pro tutorial's parameters are `size`, `response_format`, `output_format`, `watermark`, `background`, `optimize_prompt_options` and `layer_decomposition`. — [Volcengine 5.0 pro tutorial](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro)
- [Official] Labelling, from the prompt guide: "清楚指明不同图像需要编辑/参考的对象及操作" (clearly state, for each image, the object to edit or reference and the operation). Examples:
  - "将图一的主体替换为图二的主体。" (Replace the subject of image 1 with the subject of image 2.)
  - "让图一人物穿上图二的服装。" (Dress the person in image 1 in the clothes from image 2.)
  - "参考图二的风格，对图一进行风格转换。" (Restyle image 1 in the style of image 2.)
  — [Seedream 4.0-5.0 提示词指南](https://ark.volcengine.com/region:cn-beijing/docs/seedream-4-0-5-0-prompt-guide)
- [Official] Generating from a reference: first "指明参考对象" (name which elements to keep, e.g. "人物形象、艺术风格、产品特征", the character's look, art style, product features), then "描述生成画面" (describe the target picture). Example: "参考图中的人物形象，做一个动漫人物手办，放在桌上" (make an anime figurine of the character in the image, standing on a table). For sketches, floor plans and hand-drawn prototypes, supply a clear base image, ask the model to follow any text in it, and say which parts must align with the original. — [prompt guide](https://ark.volcengine.com/region:cn-beijing/docs/seedream-4-0-5-0-prompt-guide)
- [Official] 5.0 Pro position-tagged references, e.g. "将图1<bbox>179 283 796 986</bbox>的主体放到图2<bbox>118 331 933 871</bbox>位置" (place the subject inside the box in image 1 at the box position in image 2). `<point>` and `<bbox>` take normalized coordinates. Arbitrary markers (boxes, points, arrows, sketches, circles) plus natural language also work. — [Volcengine 5.0 pro tutorial](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro)
- [Official] English phrasing examples:
  - "Replace the background of the woman in Image 1 with the beach from Image 2" (BytePlus 4.5 blog) — [BytePlus 4.5 blog](https://www.byteplus.com/en/blog/seedream4-5)
  - "Using the material from Image 1 and the color swatch from Image 2, modify the sofa in Image 3" (5.0 Pro launch post) — [Seed 5.0 Pro blog](https://seed.bytedance.com/en/blog/beyond-generation-it-understands-design-introducing-seedream-5-0-pro)
- [3rd-party doc] 5.0 lite example-based editing: "Reference the change from Image 1 to Image 2, apply the same operation to Image 3", where a before/after pair defines the edit. Replicate does not say whether label numbers must follow list order. — [Replicate blog](https://replicate.com/blog/how-to-prompt-seedream-5)
- [Community/vendor blog] Recommended reference counts vary: 3–6 (Selfielab) versus consistency claimed "with up to 14" references (ImagineArt). — [Selfielab](https://selfielabstudio.com/blog/seedream-45-multi-ref-consistency-tips-for-characters-20260311); [ImagineArt Seedream 4.5 guide](https://www.imagine.art/blogs/seedream-4-5-guide)

### Inferences
- Rideo's 4–10 references sit at or near Pro's hard cap of 10. With no weight parameter, every added reference competes for the VLM's attention. Fewer references, each with an explicit role, is the only lever, for example: "图1：角色A全身设定图，仅参考外貌与服装，不参考姿势与朝向" (Image 1: character A's full-body sheet; use only face and costume, not pose or facing).
- References are turned into captions and conditions. A whole-figure or turnaround reference could therefore leak its pose or facing into the frame unless the prompt limits it to identity. This is a hypothesis to test; it is not documented.
- **On Pro, the `<bbox>` syntax is Rideo's most direct official tool for screen geography:** it places "the subject of 图1" inside a normalized box. It is documented for editing or fusion onto a base image (图2), so the natural experiment is to use the scene's establishing frame, or a blocking or layout plate, as the base image.
- In every example the numbering follows the order of the `image` array. This is implied, never stated.

### Gaps
- No official account of how multiple references are weighted, whether order matters beyond the naming, or how quality drops as the reference count grows.
- The 4.5 cap conflicts (10 versus 14) depending on document date. The current BytePlus API page says 14.
- It is not documented whether `<bbox>` and `<point>` tags work in pure text-to-image with no base image.

## 3. Official prompt guidance: structure, length, Chinese vs English, spatial layout and facing, editing

### Takeaway
ByteDance's guide, "Seedream 4.0-5.0 提示词指南" (covering 5.0 lite, 4.5 and 4.0), asks for concise, coherent natural language rather than keyword stacks: subject + action + environment, then style, colour, light and framing. It also asks for:
- on-image text in double quotes
- an explicit role for each image when there are several inputs
- explicit "keep X unchanged" clauses in edits
- arrows, boxes or doodles when text cannot locate the target (`<bbox>`/`<point>` on 5.0 Pro)

The length guidance is about 300 Chinese characters or fewer, reported as about 600 English words. **There is no official guidance on which way a subject faces.** Official examples place things relative to the image frame ("图片的左边" left of the image, "从左到右" left to right, "由近及远" near to far).

### Cited Findings
- [Official] The guide says:
  - "建议用简洁连贯的自然语言写明 主体 + 行为 + 环境" (state subject + action + environment in concise, coherent natural language), and add style, colour, lighting and framing when aesthetics matter.
  - The keyword stack "一个女孩，撑伞，林荫街道，油画般的细腻笔触。" is shown as worse than the sentence "一个穿着华丽服装的女孩，撑着遮阳伞走在林荫道上，莫奈油画风格。" (a girl in a lavish dress walking under a parasol along a tree-lined path, Monet oil-painting style).
  - State the image's purpose or type.
  - "采用简洁精确的提示通常优于重复堆叠华丽复杂的词汇" (concise, precise prompts usually beat piling on ornate words).
  - The newer models understand prompts better, so a brief description can be enough.
  — [Seedream 4.0-5.0 提示词指南](https://ark.volcengine.com/region:cn-beijing/docs/seedream-4-0-5-0-prompt-guide)
- [Official, search extract] Keep the text to about 300 Chinese characters (extracted as "about 600 English words"); overloaded prompts can make the model drop details. BytePlus's English docs reportedly suggest roughly 600 English words at most. — [火山方舟 图片生成教程](https://docs.volcengine.com/docs/ark/seedream-4-0-5-0?redirect=1&lang=zh); [BytePlus tutorial](https://docs.byteplus.com/en/docs/modelark/image-generation-tutorial)
- [Community] fal (5.0 lite): "Keep it under 200 words." — [fal Seedream 5.0 Lite guide, 2026-02-25](https://blog.fal.ai/seedream-5-0-lite-prompting-guide/). WaveSpeed's order: who/what → action/pose → setting → look/style → camera/lighting → on-image text. — [WaveSpeed](https://wavespeed.ai/blog/posts/seedream-4-0-to-5-0-complete-tutorial-image-generation-editing/)
- [Official] On-image text: "建议将要生成的文字内容放在双引号中。" (put the text to render in double quotes). — [prompt guide](https://ark.volcengine.com/region:cn-beijing/docs/seedream-4-0-5-0-prompt-guide)
- [Official] Editing guidance:
  - Edits can "增加、删除、替换、修改" (add, delete, replace, modify).
  - "建议使用简洁明确的文字，准确指示需要编辑的对象与变化要求" (use concise, clear wording that names the object to edit and the change wanted); avoid vague pronouns.
  - "如果希望除了修改的内容都保持不变，则可以在 prompt 中强调" (if everything else should stay the same, say so in the prompt), e.g. "把最大的面包人换成牛角包形象，保持动作和表情不变。" (turn the biggest bread-man into a croissant, keeping the pose and expression).
  - When the target is hard to describe, use "箭头、线框、涂鸦" (arrows, outlines, doodles), e.g. "将房间内红色涂抹位置放入电视，蓝色涂抹位置放入沙发，不改变其他布局，确保放入物体和整张图的原木风格一致。" (put a TV where the red scribble is and a sofa where the blue scribble is, keep the rest of the layout, match the room's natural-wood style).
  — [prompt guide](https://ark.volcengine.com/region:cn-beijing/docs/seedream-4-0-5-0-prompt-guide)
- [Official] 5.0 Pro interactive editing: locate targets with "框选、点位、箭头、标注框、坐标" (box selection, points, arrows, annotation boxes, coordinates) or with `<point>`/`<bbox>` tags. Sketch-edit example: "根据手绘草图对图像进行编辑。在左下角标记区域添加一叠真实的杂志或艺术画册，并在右侧标记区域添加一个带杯碟的陶瓷杯咖啡。移除所有草图线条。保持构图不变。让新添加的物体自然融入原有场景中。" (edit from the hand-drawn sketch: add magazines in the lower-left marked area and a coffee cup on a saucer in the right marked area, remove the sketch lines, keep the composition, blend the new objects in). — [Volcengine 5.0 pro tutorial](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro). The launch post's examples add selections, frames or sketches because text alone "struggles to pinpoint" where to edit. — [Seed 5.0 Pro blog](https://seed.bytedance.com/en/blog/beyond-generation-it-understands-design-introducing-seedream-5-0-pro)
- [Official] The guide has no section on facing direction. Spatial phrasing in its examples:
  - "手办在图片的左边" (the figurine is on the left of the image)
  - "在包装盒前面，添加一个圆形塑料底座" (add a round plastic base in front of the box)
  - "颜色从左到右分别变成红黄绿" (colours become red, yellow, green from left to right)
  - "由近及远分别是沙发&绿植、电视、餐桌&椅子、落地窗" (from near to far: sofa and plants, TV, dining table and chairs, French window)
  - "阳光从右侧照射" (sunlight from the right)
  - "空间结构和方向始终与例图一致" (spatial structure and orientation always match the example image)
  — [prompt guide](https://ark.volcengine.com/region:cn-beijing/docs/seedream-4-0-5-0-prompt-guide)
- [Community] fal says vague multi-subject prompts leave placement to the model. Pin each subject instead: "On the left side of a small round marble cafe table, a man in a rust-colored linen shirt" / "On the right side, a woman…". For many subjects, use JSON fields such as `"position": "upper left"`. fal does not say whether "left" means the viewer's or the subject's left. — [fal](https://blog.fal.ai/seedream-5-0-lite-prompting-guide/)
- [3rd-party doc] Replicate (5.0):
  - natural language beats keyword lists
  - camera and film vocabulary is followed
  - for floor plans, add "Match the layout exactly."
  - edits name the target, the change and what stays: "Replace the hat with a crown, keeping the pose and expression unchanged."
  — [Replicate blog](https://replicate.com/blog/how-to-prompt-seedream-5)
- [Official] Language:
  - The guide does not discuss Chinese versus English. Its examples are Chinese, with on-image English in quotes. — [prompt guide](https://ark.volcengine.com/region:cn-beijing/docs/seedream-4-0-5-0-prompt-guide)
  - MagicBench 4.0 poses every prompt in both Chinese and English. — [arXiv](https://arxiv.org/html/2509.20427v3)
  - 5.0 Pro claims "over ten commonly used languages". — [Seed 5.0 Pro blog](https://seed.bytedance.com/en/blog/beyond-generation-it-understands-design-introducing-seedream-5-0-pro)
  - The Volcengine pro/flash tutorial lists 14 languages. — [Volcengine 5.0 pro tutorial](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro)
  - [Community] fal: "Native scene description + English technical terms works great." — [fal](https://blog.fal.ai/seedream-5-0-lite-prompting-guide/)
- [Official] Prompt rewriting:
  - `optimize_prompt_options.mode` defaults to `standard`; among pro and flash, `fast` is available only on pro. — [Volcengine 5.0 pro tutorial](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro)
  - The prompt-engineering VLM does "prompt rewriting (with auto-thinking)". — [arXiv](https://arxiv.org/html/2509.20427v3)
  - APIYI lists standard/fast for 4.0 and standard only for 4.5 and 5.0 lite. — [APIYI](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview)

### Inferences
- A VLM rewrites the prompt before the DiT sees it, so spatial details buried in a long prompt are at risk. Short statements anchored to the frame, such as "角色A在画面左侧，面朝画面右侧" (character A on the left of frame, facing frame-right), match the guide's own phrasing and stay within its length guidance. Whether facing instructions are actually followed has to be measured.
- For per-frame calls, the documented way to ask for consistent geography is the guide's own pattern "空间结构和方向始终与图X一致" (spatial structure and orientation always match image X), with the scene's establishing frame passed as image X.

### Gaps
- No official guidance on subject facing, screen direction or the 180° rule, or on whether left/right is the viewer's or the subject's.
- No official comparison of Chinese and English prompt quality. The length figure was not verified word for word, and its ratio is unusual: 300 Chinese characters is normally far fewer than 600 English words.
- The pages I could read do not say whether Ark's prompt optimization can be turned off.

## 4. Known weaknesses and workarounds (left/right, mirror flips, counting, thin objects, prop duplication, text)

### Takeaway
ByteDance documents almost no failure modes. The 5.0 Pro post admits "room to improve in finer-grained text rendering and pixel-level editing consistency". The 4.0 report notes weaker results on hard editing tasks and higher run-to-run variability, with better best-of-4 results. **I found no ByteDance or reliable community documentation of Seedream-specific mirror flips, left/right swaps, counting errors, thin-object failures or prop duplication.** Practitioners mainly report:
- character drift across separately generated panels
- tiny or long on-image text breaking down
- occasional crops or blur
- proportion errors
- hand artifacts

### Cited Findings
- [Official] "there is still room to improve in finer-grained text rendering and pixel-level editing consistency." — [Seed 5.0 Pro blog, 2026-07-08](https://seed.bytedance.com/en/blog/beyond-generation-it-understands-design-introducing-seedream-5-0-pro)
- [Official] On DreamEval, "its performance drops at the Hard level, especially in single-image editing", and "Seedream 4.0 exhibits greater variability": a slightly lower average but better best-of-4 results, which the authors read as a case for sampling. The report has no failure analysis of spatial relations, counting or left/right. — [arXiv 2509.20427 v3](https://arxiv.org/html/2509.20427v3)
- [Official] Seedream 4.0 ranked first on both Artificial Analysis tracks, text-to-image and single-image editing, as of 2025-09-18. — [arXiv](https://arxiv.org/html/2509.20427v3)
- [3rd-party benchmark] Artificial Analysis Image Editing Arena, September 2026 snapshots:
  - 5.0 Pro scored about 1,100–1,106 Elo, 9th–11th overall. MobileMall reports 1,100, 9th, on 12,237 votes as of 2026-09-15. One aggregator reports 1,247, which I could not reconcile.
  - After the arena was split into category boards, 5.0 Pro came out on top for "Identity-Preserving Edit", but placed 7th on Scene & Style and 6th on Enhancement & Restoration.
  - Votes measure human preference, not edit accuracy.
  — [MobileMall](https://mobilemall.co/blog/bytedances-seedream-5-0-pro-is-above-googles-nano-banana-pro-on-the-photo-editing-board-and-costs-a-third-less/); [SpicyAPI report](https://spicyapi.ai/reviews/seedream-5-0-pro/report); [Superpowerdaily](https://superpowerdaily.com/posts/artificial-analysis-rebuilds-image-editing-arena-with-different-leaders-by-task); [Artificial Analysis on X](https://x.com/ArtificialAnlys/status/2095245450899239072); [Benchmarklist](https://benchmarklist.com/arenas/artificial_analysis_image_editing/)
- [3rd-party doc] WaveSpeed:
  - 4.0: tiny text can repeat or break, and edits are less accurate than 4.5.
  - 4.5: occasionally blurry or cropped; long paragraphs of text come out inconsistent (keep on-image text to roughly 1–10 words).
  - 5.0-Preview: can look AI-generated, proportions sometimes off, unstable text.
  — [WaveSpeed](https://wavespeed.ai/blog/posts/seedream-4-0-to-5-0-complete-tutorial-image-generation-editing/)
- [Community] fal: "Keeping a character looking the same across multiple panels is genuinely difficult for image generation." Its workaround is to "copy-paste the character description exactly between prompts, word for word" and to "Change the scene, the angle, the action, but keep the character description identical." — [fal](https://blog.fal.ai/seedream-5-0-lite-prompting-guide/)
- [Community] Hand-orientation artifacts in 4.0. — [Sider.ai](https://sider.ai/blog/ai-tools/how-to-avoid-common-seedream-4-0-artifacts-a-practical-creator-s-guide). In one Seedream 4 anecdote, a "top-down view" edit came out angled rather than a true 90° overhead view. — [@levelsio on X](https://x.com/levelsio/status/1967917529495388163)
- [3rd-party doc] APIYI says `seed` has no effect on 4.x or 5.x, so runs cannot be reproduced deterministically. 5.0 Pro "consistently takes ~2 minutes per image" and suits "offline batch production". — [APIYI](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview)
- [Official] Output URLs are kept only 24 hours. The 5.0 pro/flash rate limit is 500 images per minute per account and model. — [Volcengine 5.0 pro tutorial](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro)

### Inferences
- There is no seed control and the report documents run-to-run variability. **The best-supported mitigation is best-of-N sampling plus an automated check against the shot plan** (e.g. a VLM judging facing and prop state). At about 2 minutes per Pro image this is expensive, which argues for checking a cheap draft first (Flash, lite, or a grid thumbnail).
- Local errors, such as a wrong prop state or one mirrored character, are likely better fixed with Pro's interactive editing (bbox/point plus "保持构图不变", keep the composition unchanged) than by regenerating. Pro's documented strengths are spatial annotations and the arena's identity-preserving edits.
- The lack of documented left/right or flip failures is only an absence of evidence. Rideo's own first-pass measurements are the best data.

### Gaps
- No source on Seedream-specific mirror flips, left/right swaps, prop duplication, counting accuracy or thin-object rendering, beyond generic hand artifacts.
- No Reddit or forum threads surfaced, and no third-party benchmark isolates consistency across multiple images.

## 5. Seedream 5.0 / 5.0 Pro release notes and what changed vs 4.x

### Takeaway
Release timeline:

| Version | Model ID suffix | Release | Main changes |
|---|---|---|---|
| 4.0 | `…-250828` | Aug/Sep 2025 | Unified generation and editing; 1K–4K |
| 4.5 | `…-251128` | Nov 2025; BytePlus open beta 2025-12-03 | Larger model and data; stronger identity retention, multi-image fusion and small text |
| 5.0 lite | `…-260128` | about Jan/Feb 2026 | "Deep thinking" plus web search; example-based editing; keeps group mode |
| 5.0 Pro | `doubao-seedream-5-0-pro-260628` | announced 2026-07-08 | Infographics and design, interactive point/box editing, layer separation, realism, 10+ languages |
| 5.0 Flash | `…-260915` | 2026-09-15 | Faster, cheaper sibling of Pro |

**Pro and Flash also change the API contract:**
- up to 10 references
- one image per call
- no group mode and no streaming
- sizes 1K, 1.5K or 2K only (no 3K or 4K)
- a `fast` prompt-optimization mode (Pro only)
- transparent backgrounds and layer decomposition

ByteDance has published no benchmark numbers and no technical report for 5.x.

### Cited Findings
- [3rd-party doc] Model IDs and release dates (UTC+8): `seedream-4-0-250828` 2025-08-28; `seedream-4-5-251128` 2025-11-28; `seedream-5-0-260128` (alias `seedream-5-0-lite-260128`) 2026-01-28; `seedream-5-0-pro-260628` 2026-06-28; `seedream-5-0-flash-260915` 2026-09-15. — [APIYI](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview)
- [Official] Volcengine IDs: `doubao-seedream-5-0-pro-260628` and `doubao-seedream-5-0-flash-260915`. Pro has "生图质量更高" (higher image quality); Flash has "生图速度更快、价格更低" (faster, cheaper). — [Volcengine 5.0 pro tutorial](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro)
- [Official] The tech report was submitted 2025-09-24 and revised to v3 on 2025-12-10 to cover 4.5:
  - "We further scale up both model size and training data"
  - "markedly enhanced editing consistency"
  - "accurately identifying and maintaining the target subject in multi-image composition scenarios"
  - "stronger typographic rendering capabilities for dense text layouts"
  - 4.0 speed: about 1.4–1.8 s per 2K image, excluding the prompt-engineering VLM. — [arXiv](https://arxiv.org/html/2509.20427v3)
- [Official marketing] 4.5 open beta (2025-12-03):
  - "Stronger ID retention"
  - "upgraded performance in multi-image fusion, spatial coherence, and editing accuracy"
  - "Small-text clarity and facial rendering receive marked improvements"
  - "up to 10 reference images"
  - "flat-rate pricing with no additional charges for 4K resolution"
  — [BytePlus 4.5 blog](https://www.byteplus.com/en/blog/seedream4-5)
- [Official] The 5.0 Lite page says the model is "endowed with deep thinking and online search capabilities". Internal MagicBench radar charts claim "significant improvement across core dimensions including prompt following and alignment", with no numbers and no date on the page. — [Seed 5.0 Lite page](https://seed.bytedance.com/en/seedream5_0_lite). Replicate (2026-02-24) and fal (2026-02-25) were documenting Lite by late February 2026, consistent with a late-January release. One comparison site dates it 2026-08-13, which conflicts. — [Replicate](https://replicate.com/blog/how-to-prompt-seedream-5); [fal](https://blog.fal.ai/seedream-5-0-lite-prompting-guide/); [Voyager](https://voyageragent.ai/resources/models/seedream)
- [3rd-party doc] Lite adds example-based editing: "Reference the change from Image 1 to Image 2, apply the same operation to Image 3". — [Replicate blog](https://replicate.com/blog/how-to-prompt-seedream-5)
- [Official] 5.0 Pro launch post (2026-07-08):
  - "four core capability breakthroughs": information visualization, precise interactive editing (point, lasso, box, doodle), realistic textures, multilingual support
  - "a deep understanding of spatial topology" and "precise understanding of spatial positioning (grounding)"
  - layer separation into "more than 10 independent layers"
  - multi-image fusion examples with 3 and 6 inputs
  - no benchmarks
  — [Seed 5.0 Pro blog](https://seed.bytedance.com/en/blog/beyond-generation-it-understands-design-introducing-seedream-5-0-pro). OpenRouter lists the model on 2026-08-12, probably its own listing date. — [OpenRouter](https://openrouter.ai/bytedance-seed/seedream-5-0-pro)
- [Official] 5.0 pro/flash API details:
  - **Sizes:** `size` tiers 1K, 1.5K or 2K, default 2K; "1.5K 与 1K 价格相同，且图片生成效果更优" (1.5K costs the same as 1K and gives better results). Alternatively width×height with total pixels from 1280×720 (921,600) to 2048×2048×1.1025 (4,624,220) and aspect ratio 1/16–16. Tiers and width×height cannot be mixed.
  - **Output:** `output_format` png or jpeg; `response_format` url or b64_json; `watermark: true` adds an "AI生成" (AI-generated) mark at bottom-right.
  - **Other:** `background: transparent` needs a single RGBA input; `layer_decomposition` takes one image; `optimize_prompt_options.mode` is standard or fast (fast is Pro only).
  — [Volcengine 5.0 pro tutorial](https://ark.volcengine.com/region:cn-beijing/docs/seedream-5-0-pro)
- [3rd-party doc] APIYI's figures (Pro's pixel cap differs from Volcengine's official 4,624,220):

  | Model | Sizes (APIYI) | Latency (APIYI) |
  |---|---|---|
  | 4.0 | 1K, 2K, 4K | 10–15 s |
  | 4.5 | 2K, 4K | 10–20 s |
  | 5.0 lite | 2K, 3K | about 30 s |
  | 5.0 Pro | 1K, 2K; about 4.19 MP max; 2720×1530 (16:9) verified | about 2 min |
  | 5.0 Flash | 1K, 1.5K, 2K | 15–20 s |

  APIYI also says Pro and Flash have "neither … a 3K or 4K tier", and that 4.x sizes run from 1280×720 to 4096×4096 total pixels at aspect ratios 1/16–16. — [APIYI](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview)
- [3rd-party] Pro pricing varies by channel: APIYI $0.12 per request (input images included), OpenRouter $0.045 per image, kie.ai $0.075 per image. — [APIYI](https://docs.apiyi.com/en/api-capabilities/seedream-image/overview); [OpenRouter](https://openrouter.ai/bytedance-seed/seedream-5-0-pro); [kie.ai](https://kie.ai/blog/what-is-seedream-5)

### Inferences
- 5.0 Pro is tuned for single-image design and precise editing. For keeping many frames consistent, group mode on 4.5 or 5.0 lite is the only documented feature that generates a set. Pro's strengths (bbox grounding, sketch-driven editing, first place on identity-preserving edits) fit a layout or fix-up pass better than independent per-frame generation.
- Pro's 2K cap is enough for 16:9 keyframes (about 2720×1530) but rules out 4K plates. 1.5K is officially rated better than 1K at the same price.

### Gaps
- No 5.x technical report and no published numbers comparing 5.x with 4.5 on consistency. Lite's exact release date conflicts across sources.
- The official BytePlus and Volcengine API reference pages, which list each parameter per model, could not be fetched directly (JS-rendered). Per-model details such as `guidance_scale` support come only from search extracts and third-party mirrors.
