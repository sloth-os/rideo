# 3D previz renders as geometric conditioning for AI video: clipping, spatial relationships, physical plausibility and structural consistency

Notes compiled 2026-12-10. Sources run from 2023 to November 2026. Items from 2023 are flagged "older". Numbers are copied from the cited pages. Where a figure came only from a search-engine excerpt and not from the page itself, it is marked "(search excerpt)".

---

## Q1. Which video models and methods accept dense geometric control from a 3D render, how, at what fidelity, and are they open weights or API?

### Takeaway
Dense, per-pixel geometric control is almost entirely an open-weights capability. These models take depth, edge maps (Canny/HED/MLSD/scribble), 2D pose, segmentation, flow, point-cloud renders or colour-coded 3D tracks:
- Wan 2.1/2.2 VACE, Wan 2.2 Fun Control and Wan-Animate
- LTX-2 IC-LoRAs and AVControl
- CogVideoX-based research methods: Diffusion-as-Shader, VideoFrom3D, PAM
- Wan2.1-based Uni3C
- NVIDIA Cosmos-Transfer1 and GEN3C

Hosted APIs work differently. Wan 3.0/Prime, Seedance 2.x, Kling 4.0 and Kling Motion Control, and Luma Modify take a whole RGB "reference" or "source" video and decide internally what to keep from it. Wan 3.0 describes its reference videos as camera and choreography references. It exposes no depth or pose channel and does not allow a first frame in the same request.

### Cited Findings

#### Open-weight models and research methods

**VACE (Alibaba, ICCV 2025)**
- One model covers T2V, R2V (reference-to-video), V2V and MV2V (masked video-to-video).
- Control types supplied as videos: depth, flow, gray, pose and scribble. It also takes `layout_bbox` (two boxes interpolated over time) and `layout_track` (masktrack, bboxtrack, label or caption).
- Sources: [VACE User Guide](https://huggingface.co/datasets/BonnyWang/VACE-Benchmark/blob/main/UserGuide.md); [VACE ICCV 2025 paper](https://openaccess.thecvf.com/content/ICCV2025/papers/Jiang_VACE_All-in-One_Video_Creation_and_Editing_ICCV_2025_paper.pdf)

**VACE inputs and limits** ([VACE User Guide](https://huggingface.co/datasets/BonnyWang/VACE-Benchmark/blob/main/UserGuide.md))
- `src_video` carries either the control signal or the clip to edit. Gray value 127 marks missing parts.
- `src_mask`: "White areas represent the parts to be generated, while black areas represent the parts to be retained."
- `src_ref_images` holds subject references.
- Very long input is "trimmed or uniformly sampled into around 5 seconds". For longer output the guide recommends generating 5 s clips one by one with `firstclip` extension.
- The guide documents no parameter for conditioning strength.

**VACE strength controls in ComfyUI** (search excerpt)
- ComfyUI's core `WanVaceToVideo` node has a single `strength` (default 1.0). [ComfyUI docs](https://docs.comfy.org/built-in-nodes/conditioning/video-models/wan-vace-to-video)
- Kijai's `WanVideo VACE Encode` node has `strength` (default 1, range 0–10) plus `vace_start_percent` and `vace_end_percent` (defaults 0 and 1). These limit which denoising steps VACE affects, like ControlNet timing. [comfy.icu node listing](https://comfy.icu/node/WanVideoVACEEncode)

**Practitioner Blender pipeline: Mickmumpitz's "Blender to ComfyUI AI Renderer 2.0"** ([RunComfy](https://www.runcomfy.com/comfyui-workflows/blender-to-comfyui-ai-renderer-2-0-workflow-cinematic-video-output))
- Packaged by RunComfy. The core model is "Wan 2.1 VACE 14B (SkyReels V3 R2V merge)".
- Structure comes from depth, outline and pose passes. Blender-rendered maps can replace the estimated ones.
- When more than one reference image is loaded, the start-frame input is switched off so the references lead.
- Tips: keep aspect ratio and fps identical between Blender and the workflow, and use 4n+1 frame counts.
- No strength values are published, and the page says nothing about low-poly or clay inputs.

**Wan2.2-Fun-A14B-Control (Alibaba PAI, Apache-2.0)** ([HF model card](https://huggingface.co/alibaba-pai/Wan2.2-Fun-A14B-Control))
- Supports Canny, Depth, Pose and MLSD control plus trajectory control.
- A demo shows "Generic Control Video + Reference Image".
- Resolutions 512, 768 and 1024; trained at 81 frames, 16 fps; base model Wan2.2-I2V-A14B.
- Sibling models: `Control-Camera` for camera moves and `InP` for first/last-frame prediction.

**Wan-Animate (Wan2.2-Animate-14B, Sep 2025)** ([arXiv 2509.14055](https://arxiv.org/html/2509.14055v1))
- Drives the body with ViTPose 2D skeletons and the face with raw face crops as implicit features (not landmarks). A Relighting LoRA is used in replacement mode.
- Self-reconstruction results (SSIM / LPIPS / FVD): Wan-Animate 0.813 / 0.227 / 118.65; StableAnimator 0.794 / 0.265 / 147.92; SMPL-based Champ 0.749 / 0.297 / 177.64.
- These compare whole systems, not matched signals.

**LTX-2 (Lightricks)**
- Official IC-LoRA adapters exist for depth, pose and canny on the 19B model, framed as video-to-video control from reference maps. Docs recommend adapter strength 1.0 and DepthCrafter for depth preprocessing. [LTX IC-LoRA docs](https://docs.ltx.video/open-source-model/usage-guides/ic-lo-ra) (search excerpt)
- The canny adapter can also start from an initial image (image-to-video). [HF Canny card](https://huggingface.co/Lightricks/LTX-2-19b-IC-LoRA-Canny-Control)
- A union depth+canny adapter is listed in Lightricks' ComfyUI repo. [ComfyUI-LTXVideo](https://github.com/Lightricks/ComfyUI-LTXVideo)

**AVControl (Mar 2026)** ([arXiv 2603.24793](https://arxiv.org/abs/2603.24793))
- Trains one LoRA per control on LTX-2 through a "parallel canvas": depth, pose, edges, camera, sparse motion, editing and audio-visual controls.
- The authors note that applying image in-context techniques directly to video "fails for structural control".
- Claims to beat "all evaluated baselines" on depth- and pose-guided generation on the VACE Benchmark. The abstract gives no numbers.
- Code and LoRAs are said to be released. The paper is licensed CC BY-NC-ND.

**Diffusion as Shader (DaS, Jan 2025)** ([arXiv 2501.03847](https://arxiv.org/html/2501.03847))
- Conditioning signal: a "3D tracking video". Each 3D point keeps one colour in every frame, and that colour is its normalized first-frame camera coordinates (z as reciprocal). This is effectively a coordinate (UVW-like) map.
- Base model: CogVideoX I2V, with a trainable copy of the first 18 of 42 DiT blocks feeding in through zero-initialized linear layers.
- Training: fewer than 10k videos, 3 days on 8×H800.
- Mesh-to-video: animated Blender or Mixamo meshes become tracking videos, and a FLUX depth-to-image model makes the first frame.
- Camera control against MotionCtrl and CameraCtrl (large moves, TransErr / RotErr): 37.17 / 10.40 versus 67.05 / 39.86 and 66.76 / 29.70.

**VideoFrom3D (Sep 2025; SIGGRAPH Asia 2025 per search listing)** ([arXiv 2509.17985](https://arxiv.org/html/2509.17985v1); [project](https://kimgeonung.github.io/VideoFrom3D))
- Inputs: a coarse mesh, a camera path and one style image.
- Structure signals: Blender edges (silhouette, crease, object boundary, intersection) and optical flow computed by encoding image coordinates as colours on the mesh.
- Stage 1 (SAG) makes anchor views with FLUX-dev plus a HED-edge ControlNet and a per-style LoRA.
- Stage 2 (GGI) inbetweens with CogVideoX-5B I2V, using HED edge maps and Go-with-the-Flow warped noise.
- Depth and normals were deliberately not used as guidance. Code is released.

**Uni3C (Apr 2025)** ([arXiv 2504.14899](https://arxiv.org/html/2504.14899))
- Built on Wan2.1-I2V-14B.
- PCDController (~0.95B parameters) takes point-cloud renders: Depth-Pro depth scaled to metric, unprojected and rendered along the target camera path, plus Plücker rays. It feeds the first 20 blocks of a frozen backbone.
- Humans are SMPL-X plus HaMeR hand meshes aligned to the scene point cloud with a scaled rigid fit and levelled to gravity estimated by GeoCalib. These drive RealisDance-DiT.

**PAM (Mar 2026), sim-to-real hand–object interaction video** ([arXiv 2603.22193](https://arxiv.org/html/2603.22193))
- Conditions CogVideoX on per-frame depth, segmentation and 2D hand-keypoint images rendered from a simulated trajectory, with a FLUX ControlNet making the first frame.
- Normal and edge maps were not used.
- Each condition is dropped 20% of the time during training.

**I2V3D (Mar 2025)** ([arXiv 2503.09733](https://arxiv.org/html/2503.09733v1))
- Takes Blender-rendered RGB and depth from coarse reconstructed meshes.
- Keyframes: DDIM-inverted renders, a depth ControlNet and injected self-attention/conv features on a LoRA-customized SD/SDXL.
- Inbetweens: SVD with a community depth ControlNet and EDM-inverted renders.

**NVIDIA Cosmos-Transfer1 (Mar 2025, open)** ([arXiv 2503.14492](https://arxiv.org/html/2503.14492))
- Separate ControlNet branches for Vis (bilateral-blurred RGB), Edge (Canny), Depth (DepthAnything2) and Segmentation (GroundingDINO + SAM2). The AV variant adds HDMap and LiDAR.
- Branches combine at inference through per-modality, per-pixel, per-frame weight maps, normalized so they sum to at most 1.
- The paper is explicitly framed around sim-to-real from Omniverse/Isaac renders.

**NVIDIA GEN3C (CVPR 2025)** ([arXiv 2503.03751](https://arxiv.org/abs/2503.03751))
- Builds a "3D cache" of point clouds from per-pixel depth of seed and generated frames, and conditions the video model on 2D renders of that cache along the user's camera path.

**DiffusionRenderer (CVPR 2025)** ([arXiv 2501.18590](https://arxiv.org/abs/2501.18590))
- Its forward model "generates photorealistic images from G-buffers without explicit light transport simulation". This is the neural-shader route.
- The abstract does not name which G-buffers it uses or discuss how it handles noisy ones.

#### Hosted and commercial models

**Wan 3.0 / Wan 3.0 Prime (Alibaba Model Studio)** ([Alibaba Wan3 guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide))
- One all-in-one model with these modes: T2V, I2V (first frame, or first plus last frame), multimodal reference (R2V: up to 10 images, 5 videos totalling 15 s or less, 5 audio clips), video editing and video extension.
- Mode is chosen automatically from media types and prompt intent.
- Reference videos are documented as: "Provide a reference video to replicate its camera movements or action choreography."
- Identity comes from images: "Provide character or object images to generate video with consistent appearance."
- `first_frame` and `last_frame` are "mutually exclusive and cannot be used in the same request" with reference inputs.
- Editing (one `reference_video` plus an edit keyword such as "replace" or "change to") leaves unspecified parts unchanged.
- No pose, depth or motion-transfer control is documented.
- No difference between Prime and the base model is documented.

**Wan 3.0 Prime on fal** ([fal llms.txt](https://fal.ai/models/alibaba/wan-3.0-prime/reference-to-video/llms.txt))
- Described as following "character identity, visual style, movement, and sound cues across references".
- References are addressed by position ("the subject in Image 1 walks past Video 1").
- No `image_url` or first-frame field and no control inputs.
- Pricing: $0.068 / $0.14 / $0.28 per second at 480p / 720p / 1080p. Reference-video input time is billed on top.

**Seedance 2.0 (ByteDance)** (search excerpt)
- References: up to 3 videos, 9 images and 3 audio clips.
- Reference clips govern movement (subject action and camera); still images decide who appears. [BytePlus prompt guide](https://docs.byteplus.com/docs/en/modelark/seedance-2-0-prompt-guide.md)
- Kapwing cautions the output "is not an exact copy" and sends users to Kling Motion Control for exact choreography. [Kapwing guide](https://www.kapwing.com/resources/how-to-use-seedance-2-0-a-guide-for-ai-video-creators/)

**Kling Motion Control (v2.6, v3.0)** (search excerpt)
- Inputs: a character image plus a 3–30 s motion clip.
- Transfers whole-body action, gestures, expressions and lip-sync. v2.6 also reproduces pans and rotations, and a setting chooses whether orientation follows the clip or the image. [Vercel AI Gateway docs](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control)
- The Kling-MotionControl paper (Mar 2026) uses "heterogeneous motion representations" per body region and identity injection/fusion, and claims stylized-cartoon support. Its abstract gives no metrics. [arXiv 2603.03160](https://arxiv.org/abs/2603.03160)

**Luma Modify Video (Ray2)** ([Luma docs](https://docs.lumalabs.ai/docs/modify-video))
- Nine modes in three bands, `adhere_1–3`, `flex_1–3` and `reimagine_1–3`:
  - Adhere: "adheres very closely to the source video"
  - Flex: "flexibly adheres somewhat to the shapes, characters, and details"
  - Reimagine: "adheres much more loosely… even transforming the characters or objects into completely different forms"
- An optional first frame is "optional (but preferred)". Ray-2 runs to 10 s and ray-flash-2 to 15 s.
- Conflict: a search excerpt claimed the newer agents API also has pose and depth toggles with "precise/coarse" strength. The docs page above does not show this.

**ClayBench (arXiv 2611.40848, Nov 2026)** ([arXiv](https://arxiv.org/html/2611.40848))
- Feeds MiniMax-H3 (open-weight, 1344×768), Seedance 2.0 and Kling 4.0 (APIs, 720p) a clay video as a "structural reference", the first frame for appearance, and the text instruction.
- So these three models accept first frame plus clay video together.

**MAVE (arXiv 2611.22464, Nov 2026)** ([arXiv](https://arxiv.org/html/2611.22464v1))
- Uses blockout videos to "condition Seedance 2.5 for video generation". A blockout is named primitives plus a rigged mannequin per person plus the camera.
- Builds MAVEData-3K: 3,000 film-clip/blockout pairs, release planned.
- Reports no metrics for the generation step.

**Morphic 3D previz (commercial)** ([Morphic docs](https://morphic.com/docs/filmmaking/3d-previz))
- Exports each shot as a still or video "as a reference in the prompt bar".
- Mannequins are colour-coded, and the prompt binds each colour to a character: "The orange mannequin is a woman in a yellow raincoat."

**PrevizWhiz (CHI 2026)** ([arXiv 2602.03838](https://arxiv.org/html/2602.03838))
- Research previz tool built on rough 3D proxies with Wan 2.1, Wan Fun Control and VACE (1.3B in the study).
- Uses depth ControlNet, plus per-character masks (Florence-2 + SAM2), each with its own prompt and identity LoRA.

#### Signal-by-signal summary (who accepts it, and what the evidence says)

| Signal rendered from the 3D scene | Accepted by | Fidelity evidence |
|---|---|---|
| Depth | VACE, Wan Fun Control, LTX-2 IC-LoRA, Cosmos-Transfer1, PAM, I2V3D, VACE baseline in VideoFrom3D | Best single-control quality in Cosmos-Transfer1 (6.51) with high diversity (0.39). It "ignores weak signals" and small details in VideoFrom3D. Weaker than 3D tracks in DaS. Best single condition on DexYCB in PAM. Sources: [Cosmos](https://arxiv.org/html/2503.14492), [VideoFrom3D](https://arxiv.org/html/2509.17985v1), [DaS](https://arxiv.org/html/2501.03847), [PAM](https://arxiv.org/html/2603.22193) |
| Edges (Canny/HED/MLSD/scribble/line art) | VACE (scribble), Wan Fun (Canny, MLSD), LTX canny, Cosmos edge, VideoFrom3D (HED) | Edge and Vis are "more constraining" than depth and segmentation (Cosmos). HED generalizes to coarse geometry, while Canny gives "visually monotonous results under coarse geometry" (VideoFrom3D). |
| Segmentation / ID masks | Cosmos seg, PAM seg, VACE layout_track masks, ClayBench "Depth-Semantic" (12 classes), PrevizWhiz per-character masks | Most diverse (0.42), but alone it has the worst depth error (0.75) and "implausible vehicle orientations" (Cosmos). Depth+Semantic clay had the top Overall on all three ClayBench models. |
| 2D pose skeleton | VACE, Wan Fun, Wan-Animate, LTX pose, PAM hand keypoints | Wan-Animate prefers skeletons to SMPL renders to avoid shape cues. In PAM, keypoints beat hand-mesh projection on MPJPE. |
| SMPL/SMPL-X body renders | Uni3C (RealisDance-DiT), Champ | Carry body-shape cues but represent inter-limb relations better (Wan-Animate). |
| Point-cloud renders | Uni3C PCDController, GEN3C, WorldStereo | Point clouds alone gave ATE 0.091 versus 0.402 for Plücker alone (Uni3C). |
| 3D tracking / coordinate-colour video | DaS | Beats depth on PSNR, SSIM, LPIPS and FVD at 2,500 points or more. |
| Optical flow / warped noise | VACE flow, VideoFrom3D | In VideoFrom3D, warped noise alone "often leads to structural distortions". |
| G-buffers (normals, materials) | DiffusionRenderer | VideoFrom3D judges normals "less reliable": they blur boundaries between surfaces that face the same way. |
| Blurred RGB ("vis") | Cosmos-Transfer1 | Most constraining of colour and layout: Blur SSIM 0.96, diversity 0.19. |
| Whole RGB clay/colour video as a reference | Wan 3.0 R2V, Seedance 2.0/2.5, Kling 4.0, MiniMax-H3, Luma Modify, Kling Motion Control | Large staging gains in ClayBench. Wan 3.0 documents only "camera movements or action choreography". |

### Inferences
- What a hosted model takes from a reference RGB video (camera, choreography, layout, "visual style") is decided by the model and the prompt, not by a typed channel. This is less controllable than depth, edge or pose control in open models. Pipelines that need guaranteed geometry adherence either self-host (Wan VACE, Wan Fun, LTX-2 IC-LoRA, Uni3C, Cosmos-Transfer1) or use APIs that accept first frame plus structural reference together (Seedance 2.0, Kling 4.0 per ClayBench).
- Depth, segmentation, pose and coordinate-colour maps are the representations the research community trains on. A grey-shaded clay RGB render is closest to Cosmos's "vis" control, the most appearance-constraining modality.

### Gaps
- No primary documentation says how Wan 3.0 Prime differs from Wan 3.0, or what features it extracts from a reference video (pose? flow? appearance?).
- The Seedance 2.x and Kling details come from integrator docs and search excerpts, not ByteDance or Kuaishou technical reports.
- How these APIs react to mannequin performers (versus human footage) is undocumented.
- Whether Luma's API exposes pose and depth toggles is unconfirmed; the sources conflict.
- DiffusionRenderer's handling of coarse or noisy G-buffers was not verified beyond the abstract.

---

## Q2. Is there evidence that geometric conditioning reduces interpenetration or clipping, floating feet, wrong occlusion order or scale errors compared with text- or image-to-video alone?

### Takeaway
The best direct evidence is ClayBench (Nov 2026). For three video models, rough clay staging (even Three.js primitives) raises VLM-judged spatial, temporal and dynamic correctness well above I2V. Occlusion is the relation most often lost even when the clay is correct. Universal checks that include physical plausibility do not improve, and for two of three models they fall.

No paper measures interpenetration or foot contact under geometric conditioning with a dedicated metric. Several papers state that geometric conditioning faithfully reproduces whatever geometry it is given, including clipping and missing contact. Control therefore fixes "where" (layout, camera, scale, ordering in the input) far more reliably than it fixes "physics".

### Cited Findings

**ClayBench headline numbers** ([arXiv 2611.40848](https://arxiv.org/html/2611.40848))

Setup:
- Clay types: "Coarse" (Three.js primitives), "Detailed" (Blender, rigged MPFB2 figures animated from mocap) and "Depth-Semantic" (depth plus 12-class semantic maps from the Detailed scene).
- Two VLM judges.
- Score levels: L1 = 7 universal checks, including "physical plausibility", "identity stability" and "finished appearance". L2 = per-video-type checks such as "front-back occlusion" and "grounded bodies". L3 = 1,125 instance checks.

Results:
- Every clay type beats I2V on L2, L3 and Overall for all three models. Clay beats I2V in all 45 model × clay × knob-count combinations.
- L3, best clay minus I2V: Seedance 2.0 +14.1 (80.8 vs 66.7); Kling 4.0 +8.7 (77.9 vs 69.2); MiniMax-H3 +4.7 (71.0 vs 66.3).
- Coarse primitives capture most of the gain. Seedance L3 is 79.8 (Coarse) vs 80.8 (Detailed); Kling 77.2 vs 77.9.
- Spatial knob class (MiniMax-H3 / Seedance / Kling): 58.0 / 63.0 / 66.2 for I2V, and 62.0 / 77.2 / 71.3 for the best clay.
- L1, which includes physical plausibility, is lower with clay for MiniMax-H3 (79.5–81.5 vs 83.0) and Kling 4.0 (82.0–83.2 vs 85.0). Seedance is mixed (Coarse 83.0 vs 83.6; Depth-Semantic 85.6).
- Physical plausibility is not reported separately, and there is no clipping or interpenetration metric. The depth-ordering check only requires avoiding "passing through solid objects".
- Occlusion is the relation lost most often: 61–86% of occlusion checks that pass on the clay fail in the final video, on every model.
- 29% (Seedance) to 45% (MiniMax) of all clay-passing checks fail in the final video. Conversely, 39–49% of clay-failing checks are repaired by the video model.
- Judge–human agreement on the final video is about 0.89 Pearson (Overall).
- No seeds, variance or confidence intervals are reported.

**General physics benchmarks (no geometric control involved)**
- VideoPhy-2's original preprint scores the best model, Wan2.1-14B, at 32.6% overall and 22% on the hard subset. These are joint scores requiring both semantic adherence and physical commonsense. Failures concentrate on conservation laws such as mass and momentum. [VideoPhy-2](https://arxiv.org/html/2503.06800v1)
- Conflict: a third-party summary of the ICLR 2026 version reports Wan2.2-27B-A14B at 47.7% hard and 55.4% overall. [papernotes](https://en.papernotes.org/ICLR2026/video_generation/videophy-2_a_challenging_action-centric_physical_commonsense_evaluation_in_video/) The ICLR slides still name Wan2.1-14B. [ICLR slides](https://iclr.cc/media/iclr-2026/Slides/10010425.pdf)
- Physics-IQ reports "severely limited" physical understanding across Sora, Runway, Pika, Lumiere, SVD and VideoPoet, uncorrelated with realism: "visual realism does not imply physical understanding". [Physics-IQ](https://arxiv.org/abs/2501.09038)
- Neither benchmark evaluates depth-, pose- or render-conditioned generation.

**Geometric errors propagate into the output**
- PAM: "Stage-I geometric errors (e.g., interpenetration or missing contact) can propagate", producing implausible interactions "even when videos look photorealistic". PAM reports no penetration or contact metric. [PAM](https://arxiv.org/html/2603.22193)
- Uni3C "struggles to produce physically plausible outcomes" when human motion conflicts with the scene. Failures show "distortion, clipping, or sudden disappearance". Inaccurate SMPL or world coordinates give "undesired pose or motion direction". The authors' suggested fix is obstacle-aware motion generation upstream. [Uni3C](https://arxiv.org/html/2504.14899)

**Ground contact and gravity**
- Uni3C levels SMPL-X to the scene's gravity direction (GeoCalib) and masks hand regions occluded in SMPL-X's rendered depth. Its other occlusion handling is not described. [Uni3C](https://arxiv.org/html/2504.14899)
- MAVE's blockout reconstruction checks penetration, foot support and height. It allows only "constrained adjustments for human scale and support alignment" and notes: "The video constrains human poses and image projections but does not uniquely determine their metric scale." [MAVE](https://arxiv.org/html/2611.22464v1)

**Occlusion order between limbs and bodies**
- Wan-Animate concedes SMPL renders give "a more accurate representation of inter-limb relationships in complex poses". 2D skeletons face "challenges in representing complex motions due to spatial ambiguity". [Wan-Animate](https://arxiv.org/html/2509.14055v1)
- UniCaMo (Nov 2026) ablates depth-aware z-buffer compositing against flat 2D compositing. The depth-aware version scores better on camera error and FID/FVD. Without it, background content suppresses a moving object's motion. [UniCaMo](https://arxiv.org/pdf/2611.00810) (search excerpt)

**Scale and viewpoint**
- Uni3C: point-cloud renders alone give ATE / RPE / RRE of 0.091 / 0.028 / 0.211. Plücker-ray camera conditioning alone gives 0.402 / 0.095 / 0.728. [Uni3C](https://arxiv.org/html/2504.14899)
- VideoFrom3D attributes SEVA's errors to "scale ambiguity arising from its reliance on explicit camera poses". [VideoFrom3D](https://arxiv.org/html/2509.17985v1)
- DaS's 3D tracking control cuts large-move rotation error to 10.40, against 29.70 (CameraCtrl) and 39.86 (MotionCtrl). [DaS](https://arxiv.org/html/2501.03847)

**Geometric adherence (does the output keep the rendered geometry?)**
- VideoFrom3D PSNR-D (depth of the generated video against the mesh's depth): Depth-I2V 20.696, VideoFrom3D 19.754, VACE-depth 18.850, no structural condition 16.780. [VideoFrom3D](https://arxiv.org/html/2509.17985v1)
- I2V3D against renders: SSIM 0.757 vs 0.570 and depth RMSE 0.102 vs 0.161 (non-human; best baseline ISculpting). [I2V3D](https://arxiv.org/html/2503.09733v1)

**Single control signals can produce implausible results**
- Cosmos-Transfer1: segmentation-only output adds robot artifacts and "implausible vehicle orientations". Depth-only matches Vis on depth error (si-RMSE 0.49), while Seg-only is worst (0.75). [Cosmos-Transfer1](https://arxiv.org/html/2503.14492)

**Combining conditions helps hand–object fidelity**
- PAM on DexYCB: depth+seg+hand keypoints gives FVD 29.13 and MPJPE 19.37. Single conditions give FVD 30.00–33.41 and MPJPE 20.70–23.16.
- PAM beats InterDyn (FVD 38.83) and CosHand (58.51), though the baselines ran at lower resolution and with ground-truth first frames.
- [PAM](https://arxiv.org/html/2603.22193)

**Trajectory forecasting**
- "Seeing the Unseen" (Nov 2026) claims "reduced physical artifacts" and better "interaction consistency" by forecasting 3D particle trajectories with a learned graph simulator before diffusion. The abstract gives no numbers. [arXiv 2611.00293](https://arxiv.org/abs/2611.00293)

### Inferences
- Geometric conditioning is a constraint-transfer mechanism, not a physics engine. It reliably improves what the proxy encodes correctly (staging, paths, camera, relative scale, and to a lesser degree occlusion order). It reproduces the proxy's own errors: interpenetrating mannequins, hovering feet, props intersecting bodies.
- Clipping, contact and grounding must therefore be fixed in the previz itself: collision checks, foot-ground snapping, gravity alignment, as in Uni3C's GeoCalib step and MAVE's penetration and foot-support checks. Do this before rendering conditions.
- Occlusion order is the weakest-transferred relation even when the clay is right (ClayBench). Explicit depth, which carries z-order, and per-entity segmentation are the logical signals to add, and a VLM check of front/back order on the output is worthwhile.
- The L1 drop in ClayBench suggests that forcing a model to follow clay can cost general plausibility and finish. This matters if the downstream reviewer weighs overall quality.

### Gaps
- No study measures interpenetration rate, foot sliding or floating, or contact accuracy for depth-, pose- or render-conditioned video against unconditioned I2V. ClayBench folds physics into one aggregated L1 score, and PAM, Uni3C and DaS report none.
- None of VideoPhy-2, PhyGenBench, Physics-IQ or VBench-2.0 has been run with geometric conditioning in the sources found.
- The full UniCaMo and "Seeing the Unseen" tables were not retrieved (rate-limited or excerpt only).

---

## Q3. Do rough proxies (low-poly mannequins, primitive boxes, cones) leak their crude shapes or clay look into the output, and how do papers and practitioners relax this?

### Takeaway
Yes. The literature documents two separate leakage channels:
- **Shape cues:** body renders carry body shape, and silhouettes and edges pin outlines.
- **Appearance cues:** RGB- or blur-like controls carry colour and layout.

The documented relaxations are:
- Choose looser modalities (depth or segmentation instead of RGB or edges; skeletons instead of SMPL silhouettes; boxes treated as loose location constraints).
- Weight them per region and time.
- Lower control strength, or apply it only in early denoising steps.
- Train with coarse or degraded conditions, or condition dropout.
- Do the "look" in an image model on sparse keyframes and let the video model inbetween.

Every paper that quantifies this reports a trade-off between adherence and diversity, quality or motion. None publishes a universal setting.

### Cited Findings

**Shape leakage from body renders**
- Wan-Animate chose 2D skeletons because "rendered SMPL images contain the character's shape information… This can cause the model to rely on the shape cues embedded within the motion signal". Skeletons offer "better generality, particularly for non-humanoid characters with unconventional shapes". [Wan-Animate](https://arxiv.org/html/2509.14055v1)
- In replacement mode, "replacing characters with significant body shape differences… may result in some deformation". Pose retargeting rescales bones per limb, with ratios computed from T-pose versions of both characters, but is "not recommended" in replacement mode.
- Animate-X (2024) says prior pose-driven methods apply the pose sequence "rigidly onto the target character", failing on anthropomorphic characters. It adds implicit and explicit "Pose Indicators". [Animate-X](https://arxiv.org/abs/2410.10306)
- Animate Anyone 2 introduces a "shape-agnostic mask strategy" for character–environment conditioning. The abstract does not spell out the leakage motivation. [Animate Anyone 2](https://arxiv.org/abs/2502.06145)
- DaS: "the input image should be compatible with the 3D tracking videos". Otherwise the output is implausible or "shifts to a different, compatible scene". Regions without tracking points can be uncontrolled or unnatural. [DaS](https://arxiv.org/html/2501.03847)

**Which modalities over-constrain appearance** (Cosmos-Transfer1) ([Cosmos-Transfer1](https://arxiv.org/html/2503.14492))
- "Vis and edge modalities are more constraining than depth and segmentation modalities."
- Diversity (LPIPS) per single control: Vis 0.19, Edge 0.28, Depth 0.39, Seg 0.42. Vis "holds onto colour and layout".
- Quality per single control: Edge 5.48, Vis 5.94, Seg 6.30, Depth 6.51. Uniform four-way mix at 0.25 each: 8.54.
- Spatial split (FG Vis+Edge, BG Depth+Seg, 0.5 each): quality 8.29, foreground diversity 0.01, background diversity 0.33.
- Robotics sim-to-real setting (Edge 1 on the robot, Seg 1 on the background) gives the top quality, 10.42.
- Raising background Depth weight from 0 to 0.5 lowered depth si-RMSE from 1.88 to 0.52.

**Coarse geometry and edge type** (VideoFrom3D) ([VideoFrom3D](https://arxiv.org/html/2509.17985v1))
- HED edges "generalize well to both coarse and detailed cases".
- Canny "yields visually monotonous results under coarse geometry". Depth "tends to ignore weak signals".
- Training on simulated edges (HED-S, made from estimated depth) instead of RGB-derived HED improved every metric. For example, MUSIQ rose from 67.066 to 68.615 and PSNR-D from 19.655 to 19.754, with "None" at 62.562 and 16.780.
- Video models conditioned directly on geometry give "distorted structures with lower visual quality". VACE-depth and Depth-I2V "generally produce low-quality results with insufficient details": MUSIQ 65.3, against 68.6 for the image-anchor plus inbetweening design.
- Texturing a coarse mesh makes "flowers or grass appearing unnaturally flattened onto planar ground surfaces".
- Appearance-guided sampling replaces latents only for the first 12 of 25 steps.

**Box proxies (LooseControl, older, Dec 2023)** ([LooseControl](https://arxiv.org/abs/2312.03079))
- Depth ControlNet "relies on having access to detailed depth maps".
- LooseControl adds "scene boundary control" and "3D box control", where boxes give object location "without fixing their exact shape or look".
- This was image-level work; no video port was found.

**Coarse-depth training (Gen-1, older, Feb 2023)** ([Gen-1](https://arxiv.org/abs/2302.03011))
- "training on monocular depth estimates with varying levels of detail provides control over structure and content fidelity".

**Keyframe-only control (SparseCtrl, older, Nov 2023)** ([SparseCtrl](https://arxiv.org/abs/2311.16933))
- Accepts "temporally sparse signals, requiring only one or a few inputs" (sketch, depth or RGB) through an add-on encoder with a frozen T2V model. Named uses: storyboarding and keyframe animation.

**Strength and step schedules in a previz tool** (PrevizWhiz, CHI 2026) ([PrevizWhiz](https://arxiv.org/html/2602.03838))

Four resemblance levels over a 20-step generation:

| Level | Skipped steps | ControlNet strength |
|---|---|---|
| Strict | 5 | 0.7 |
| Faithful | 1 | 0.7 |
| Flexible | 0 | 0.7 |
| Loose | 0 | 0.3 (ControlNet only, no latent blending) |

- The settings are "dependent on the roughness of the original 3D scaffolds".
- 7 of 10 filmmakers chose Faithful for images. For video, 7 chose "Resemble" and 3 chose "Creative".
- One participant wanted "room for my text prompt to actually have an aesthetic impact on the final result".
- Median "matched imagination" score was 3, against 4 for most other items.

**Guidance strength against motion** (I2V3D) ([I2V3D](https://arxiv.org/html/2503.09733v1))
- Lowering 3D guidance from 1.0 to 0.5 to 0.2 increased background motion (water waves, flags). The paper frames a balance between "3D control and the video model's motion prior".

**Controller capacity** (Uni3C) ([Uni3C](https://arxiv.org/html/2504.14899))
- A larger controller overfits the geometry. 30 or 40 layers give "suboptimal outcomes with distorted point clouds", so 20 layers were kept.
- With 30 layers, camera error is better (ATE 0.092 vs 0.102) but the overall score is lower (88.08 vs 88.27).

**Robustness to imperfect conditions** (PAM) ([PAM](https://arxiv.org/html/2603.22193))
- 20% per-condition dropout during training cut the FVD penalty from noisy conditions from +6.02 to +1.32, at a slight cost on clean inputs (29.13 vs 28.56).

**Hosted-API strength bands** (Luma) ([Luma docs](https://docs.lumalabs.ai/docs/modify-video))
- Adhere, Flex and Reimagine, as quoted in Q1.
- Only Reimagine permits "transforming the characters or objects into completely different forms".
- A single Duke test found the lowest Adhere setting unusable and middle Flex usable. [Duke DDMC](https://sites.duke.edu/ddmc/2026/01/26/lumalemur/) (search excerpt; one test)

**ClayBench on clay-look leakage** ([ClayBench](https://arxiv.org/html/2611.40848))
- The "finished appearance" check penalizes "grey human or geometric proxy materials".
- The prompt marks the clay "fully_preserved" for layout, paths, camera and timing, but the first frame only "partially_preserved" for appearance.
- Leakage is not quantified. The opposite failure, MiniMax-H3 ignoring the clay, appears qualitatively.

**Practitioner identity binding** (Morphic) ([Morphic docs](https://morphic.com/docs/filmmaking/3d-previz))
- Colour-coded mannequins, with each colour bound to a character in the prompt.
- PrevizWhiz instead uses per-character masks with their own prompt and identity LoRA. [PrevizWhiz](https://arxiv.org/html/2602.03838)

**Default strengths in open tools**
- ComfyUI `WanVaceToVideo` strength defaults to 1.0. Kijai's VACE node has `vace_start_percent` / `vace_end_percent` for early-step-only control. [docs.comfy.org](https://docs.comfy.org/built-in-nodes/conditioning/video-models/wan-vace-to-video); [comfy.icu](https://comfy.icu/node/WanVideoVACEEncode) (search excerpt)
- LTX IC-LoRA docs recommend 1.0. [LTX docs](https://docs.ltx.video/open-source-model/usage-guides/ic-lo-ra) (search excerpt)

### Inferences
- For mannequin characters, a 2D skeleton (or pose plus segmentation) is a safer driving signal than the mannequin's rendered silhouette, depth or RGB. Silhouette-bearing signals are the ones papers link to shape leakage (Wan-Animate's SMPL rationale, Cosmos's edge and vis constraint).
- For primitive set pieces, depth or segmentation weighted on the background (Cosmos's FG/BG split), or loose box-style constraints (LooseControl), should transfer placement without forcing boxy surfaces. Canny on primitives tends to give monotone, CG-looking surfaces (VideoFrom3D).
- Reasonable starting points from the cited settings are ControlNet-style strength around 0.3–0.7, control confined to the early part of the schedule (VideoFrom3D replaces latents in the first ~50% of steps; PrevizWhiz skips 1–5 of 20), and per-region weights. These must be tuned to proxy roughness (PrevizWhiz).
- "Silhouette decides identity or species" is the expected failure when the structural signal and the appearance reference disagree: DaS's compatibility failure, Wan-Animate's deformation under body-shape mismatch. Proxy proportions should match the cast (height, build, quadruped versus biped), or the character signal should be shape-free (skeleton).

### Gaps
- No paper quantifies the clay look or mannequin features appearing in final video. ClayBench has the check but does not break it out.
- No ablation of blurred or downsampled depth for video models in 2024–2026 was found. Gen-1 (2023) is the closest.
- No published strength or end-step study exists for Wan VACE or Wan Fun on synthetic or proxy renders. Practitioner pages give no numbers.
- No direct evidence was found on trees as cones or animals as primitives changing species.

---

## Q4. Which signals best preserve structure across a whole shot (temporal stability) and across shots of the same set?

### Takeaway
Within a shot, signals anchored to 3D points beat per-frame depth for temporal consistency: colour-coded 3D tracks (DaS), point-cloud or 3D-cache renders (Uni3C, GEN3C, WorldStereo), and mesh-derived edges plus flow (VideoFrom3D). Multimodal stacks beat any single map. Across shots, the evidence favours rendering every shot's conditions from one persistent 3D set or 3D cache, keeping identity in reference images or LoRAs, and using keyframe anchors. Clay staging improved multi-shot instance checks for two of three models in ClayBench.

### Cited Findings

**DaS: 3D tracks against depth in the same architecture**

| Condition | PSNR | SSIM | LPIPS | FVD |
|---|---|---|---|---|
| Depth map | 18.08 | 0.573 | 0.312 | 645.1 |
| 3D tracks, 4,900 points | 19.27 | 0.658 | 0.261 | 551.3 |
| 3D tracks, 900 points | — | — | 0.337 | 765.3 |

- Too sparse tracking (900 points) is worse than depth on LPIPS and FVD.
- The authors credit fixed per-point colours with linking frames, where depth maps do not.
- Motion-transfer temporal consistency (CLIP between adjacent frames): 0.971, against 0.956 for TokenFlow and 0.932 for depth-based CCEdit.
- [DaS](https://arxiv.org/html/2501.03847)

**VideoFrom3D: edge plus flow guidance against depth-conditioned video**
- Subject consistency / background consistency: 0.891 / 0.942, against 0.856 / 0.914 for VACE-depth and 0.864 / 0.920 for Depth-I2V.
- Dense per-view image generation without the video stage shows "severe flickering… and accumulated warping errors".
- Stated limitation: "Temporal inconsistency may occur due to the inherent randomness of diffusion models".
- [VideoFrom3D](https://arxiv.org/html/2509.17985v1)

**GEN3C**
- Conditioning on renders of a persistent point-cloud cache targets the failure where objects pop "in and out of existence", and claims "temporal 3D Consistency" and precise camera control. [GEN3C](https://arxiv.org/abs/2503.03751)

**WorldStereo (Mar 2026)**
- Adds a "global-geometric memory" (an incrementally updated point cloud) and a "spatial-stereo memory" (3D correspondences steering attention) for consistency across viewpoints. [WorldStereo](https://arxiv.org/abs/2603.02049)

**Uni3C**
- Point-cloud conditioning gives the most precise camera adherence (above).
- Adding geometry to RealisDance-DiT slightly lowered VBench consistency sub-scores: subject 89.45 vs 93.03, flicker 95.70 vs 97.44.
- [Uni3C](https://arxiv.org/html/2504.14899)

**Cosmos-Transfer1**
- Multimodal control (quality 7.49–8.54) clearly beats any single modality (5.48–6.51). [Cosmos-Transfer1](https://arxiv.org/html/2503.14492)

**I2V3D**
- Frame consistency 0.994 / 0.991 (non-human / human-like) versus at most 0.991 / 0.985 for baselines.
- Generating keyframes jointly with extended attention fixes per-keyframe inconsistencies.
- Interpolating between generated keyframes "prevents error accumulation artifacts".
- [I2V3D](https://arxiv.org/html/2503.09733v1)

**ClayBench across shot types** ([ClayBench](https://arxiv.org/html/2611.40848))
- Multi-shot L3, Detailed clay vs I2V: Seedance 2.0 80.2 vs 67.1; Kling 4.0 74.6 vs 71.0; MiniMax-H3 72.2 vs 72.7 (no gain).
- Depth-Semantic clay had the top Overall on all three models and the highest repair rate.
- Temporal-class failures mostly originate in the clay itself, at the text-to-clay stage.

**Long-shot chaining and continuity in practice**
- VACE: generate ~5 s clips sequentially with `firstclip` extension for consistency. [VACE guide](https://huggingface.co/datasets/BonnyWang/VACE-Benchmark/blob/main/UserGuide.md)
- Wan 3.0: an extension mode (input plus output 30 s or less), and identity via reference images "with consistent appearance". [Alibaba Wan3 guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- PrevizWhiz relies on identity LoRAs for character consistency, notes text-only style guidance "can be inconsistent", and lists "continuity" as an open challenge. [PrevizWhiz](https://arxiv.org/abs/2602.03838)

### Inferences
- For one shot, the most structure-preserving signals a 3D desk can emit are the ones tied to persistent 3D points:
  - Coordinate-colour (UVW/XYZ) or tracking renders, as in DaS.
  - Point-cloud or 3D-cache renders, as in Uni3C and GEN3C.
  - Mesh-derived edges plus flow, as in VideoFrom3D.
- These beat per-frame depth on temporal metrics, but only DaS's exact interface accepts coordinate-colour video. On Wan, the practical proxies are depth plus pose plus segmentation through VACE or Fun Control, or point clouds through Uni3C.
- Across shots, the 3D desk is itself the consistency mechanism. Rendering every shot's depth, segmentation and pose from the same set guarantees consistent layout. Appearance consistency still has to come from shared reference images or LoRAs and from carrying keyframes forward, because no geometric signal encodes texture.

### Gaps
- No study was found that measures cross-shot set consistency (the same room seen from different shots) under geometric conditioning against I2V. ClayBench's multi-shot L3 is the closest.
- Whether coordinate-colour maps work with Wan VACE's "flow" or "gray" slots has not been tested in any source found.

---

## Q5 (pipeline context). Why might a Wan 3.0 Prime reference-video re-render of crude proxies underperform I2V from storyboard frames (4.7 vs 5.8 on a VLM review), and what signal or model would do better?

### Takeaway
The literature and docs point to six causes:
1. Wan 3.0 R2V treats the reference video as a camera and choreography (and, per fal, "visual style") cue, not a typed structure channel.
2. It forbids a first frame alongside references, so identity and composition lose their strongest anchor.
3. A clay RGB clip is the most appearance-constraining kind of control.
4. Mannequin silhouettes carry shape cues.
5. Clay staging raises staging adherence but can lower general plausibility and finish (ClayBench L1).
6. The structure gain is strongly model-dependent.

Better-supported setups keep a first frame and add structure. Options:
- Previz-derived keyframes made in an image model with HED, depth or segmentation control, then Wan 3.0 first+last-frame I2V.
- An API that takes first frame plus clay reference (Seedance 2.0, or Kling 4.0, per ClayBench).
- Open-weight Wan VACE or Wan 2.2 Fun Control with depth, pose and segmentation at reduced, early-step strength.
- Kling Motion Control (character image plus motion video).

### Cited Findings

**What Wan 3.0's reference video is for**
- Reference videos are documented for "camera movements or action choreography". Identity comes from images. [Alibaba Wan3 guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- fal describes Prime as following "character identity, visual style, movement, and sound cues across references", with the prompt directing how each reference is used. [fal](https://fal.ai/models/alibaba/wan-3.0-prime/reference-to-video/llms.txt)
- No depth or pose input exists.

**Lost first-frame anchor and automatic mode routing**
- In Wan 3.0, `first_frame`/`last_frame` cannot be combined with reference inputs, but first and last frame can be used together. [Alibaba Wan3 guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- The mode is picked automatically from the prompt. Edit keywords ("replace", "change to") trigger video editing, which leaves unspecified parts of the video unchanged. The doc's own replacement example is "Seamlessly replace the male character from Image 1 into Video 1's female role." [Alibaba Wan3 guide](https://help.aliyun.com/en/model-studio/wan3-video-generation-guide)
- Luma calls a first frame "optional (but preferred)" for its video-to-video mode. [Luma docs](https://docs.lumalabs.ai/docs/modify-video)
- ClayBench gave every model the clay and a first frame for appearance. [ClayBench](https://arxiv.org/html/2611.40848)

**Clay trades general quality for staging**
- With clay, ClayBench L1 (identity stability, physical plausibility, finished appearance, among others) fell for Kling 4.0 (82.0–83.2 vs 85.0 I2V) and MiniMax-H3 (79.5–81.5 vs 83.0), while staging scores rose. [ClayBench](https://arxiv.org/html/2611.40848)
- Gains vary threefold by model (L3 +4.7 to +14.1), and some models ignore the clay.
- Occlusion relations are lost in 61–86% of cases even when the clay is right.

**Video models are weaker than image models on complex scenes**
- VideoFrom3D finds video models "fundamentally limited in handling complex scenes compared to image diffusion models". Depth-conditioned video baselines, including VACE, "generally produce low-quality results with insufficient details". [VideoFrom3D](https://arxiv.org/html/2509.17985v1)
- Its fix is image-model anchor frames (FLUX + HED ControlNet + style LoRA) followed by video inbetweening. This scored best on MUSIQ (68.615), subject consistency (0.891) and background consistency (0.942).

**RGB-like controls keep colour and layout**
- Cosmos-Transfer1's blurred-RGB control keeps colour and layout (Blur SSIM 0.96) with the least diversity (0.19). Depth and segmentation give more diversity (0.39 and 0.42) and higher quality (6.51 and 6.30). [Cosmos-Transfer1](https://arxiv.org/html/2503.14492)

**Shape and compatibility conflicts**
- Rendered body shapes push the model to "rely on the shape cues embedded within the motion signal". Large body-shape differences cause "some deformation". [Wan-Animate](https://arxiv.org/html/2509.14055v1)
- Appearance inputs incompatible with the geometry give implausible output or a scene shift. [DaS](https://arxiv.org/html/2501.03847)

**Proxy errors are reproduced, not fixed**
- Errors in the driving geometry (interpenetration, missing contact, motion that conflicts with the scene) carry through as clipping or distortion. [PAM](https://arxiv.org/html/2603.22193); [Uni3C](https://arxiv.org/html/2504.14899)

**Models that combine a first frame or identity with structure**
- Wan2.2-Fun-A14B-Control: control video plus reference image. [HF](https://huggingface.co/alibaba-pai/Wan2.2-Fun-A14B-Control)
- VACE: control video plus reference images plus first-clip extension. [VACE guide](https://huggingface.co/datasets/BonnyWang/VACE-Benchmark/blob/main/UserGuide.md)
- LTX-2 canny IC-LoRA: can start from an initial image. [HF](https://huggingface.co/Lightricks/LTX-2-19b-IC-LoRA-Canny-Control)
- Kling Motion Control: character image plus motion clip. [Vercel docs](https://vercel.com/docs/ai-gateway/capabilities/video-generation/motion-control)
- Seedance 2.0 and Kling 4.0: first frame plus clay structural reference (ClayBench). Seedance 2.0 gained most (+14.1 L3) and its L1 held up (83.0–85.6 vs 83.6). [ClayBench](https://arxiv.org/html/2611.40848)
- Uni3C: point-cloud camera plus SMPL-X humans on Wan2.1-I2V. [Uni3C](https://arxiv.org/html/2504.14899)
- Cosmos-Transfer1: per-region weights. [Cosmos-Transfer1](https://arxiv.org/html/2503.14492)

**Binding mannequins to characters**
- Morphic binds mannequin colours to characters in the prompt. [Morphic docs](https://morphic.com/docs/filmmaking/3d-previz)
- PrevizWhiz uses per-character masks with separate prompts and identity LoRAs. [PrevizWhiz](https://arxiv.org/html/2602.03838)

### Inferences
- The 4.7 vs 5.8 gap fits the ClayBench pattern. Structural references raise staging correctness but can cost identity stability, plausibility and "finished appearance", which a general VLM review is likely to weigh heavily. I2V from good storyboard frames keeps a finished-looking first frame, which carries composition, identity and look.
- With Wan 3.0 R2V specifically, a grey clay clip may be read partly as a "visual style" reference. A "replace the mannequin with…" prompt may also route to editing semantics, keeping unspecified grey primitives. Both are hypotheses from the docs, to test by A/B. Possible prompt-side mitigations to test:
  - Say explicitly that Video 1 supplies only camera and blocking.
  - Avoid edit keywords.
  - Bind mannequin colours to the reference images.
- Strongest literature-backed option that stays on Wan 3.0: use the previz to make keyframes, not to drive the video. Render depth, HED or line, and segmentation from the desk; generate photoreal keyframes in an image model with structure ControlNets and the cast references (the VideoFrom3D SAG and PrevizWhiz "Faithful" pattern); then run Wan 3.0 first+last-frame I2V. This keeps the I2V advantage while carrying the staging, as in VideoFrom3D's anchor-then-inbetween design.
- If dense per-frame adherence is needed, use a model that takes first frame plus structure. Options: Wan 2.2 Fun Control or VACE, self-hosted; or Seedance 2.0 / Kling 4.0 via API (ClayBench).
- Recommended signal mix for that route:
  - Characters: skeleton or pose, not mannequin RGB or silhouette.
  - Set: depth plus segmentation on the background.
  - Control at reduced strength or early steps only.
  - Clipping and foot contact fixed in the desk before rendering.
- Uni3C fits shots where camera precision plus human motion matter. It needs self-hosting Wan2.1-14B and SMPL-X motion.

### Gaps
- No public evaluation exists of Wan 3.0 or Wan 3.0 Prime R2V with clay or mannequin reference videos, and none of how it weighs "visual style" against "choreography" from a reference clip.
- It is unverified whether Wan 3.0 routes "replace…" prompts with a reference video into edit mode in practice.
- Kling Motion Control's behaviour with mannequin performers is undocumented. The Kling-MotionControl paper's abstract does not name its motion representation.
- ClayBench does not test Wan models, nor pose- or edge-only conditioning, strength schedules or blurred depth. Its VLM judges and lack of seeds limit confidence in small differences.
