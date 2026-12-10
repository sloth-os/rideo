# Camera and motion control in AI video generation driven from a 3D previz (late 2026)

Scope note: these notes cover research methods (2024–2026) and hosted products (as of Dec 2026). "Older" marks claims dated 2024 to mid-2025 that may no longer describe a product. Accuracy numbers come from each paper's own benchmark. They use different pose estimators (VGGSfM, COLMAP/GLOMAP, GVHMR), normalizations and units, so numbers should only be compared within one table.

## 1. Camera control: which methods and products take a planned camera, and how accurate are they?

### Takeaway
Research models now follow explicit camera paths closely. The best results come from conditioning on 3D renders: a point cloud lifted from the first frame and rendered along the target path. Uni3C on Wan2.1-I2V reaches ATE 0.10 against 0.35 for CameraCtrl/MotionCtrl, and the same backbone with Plücker rays alone scores ATE 0.40. CameraCtrl II roughly halves CameraCtrl's translation error with Plücker rays alone, thanks to better data and injection at the first layer only. Hosted products in late 2026 almost never accept a numeric trajectory. They take camera direction from prompt words, named presets, or a reference video ("camera by example"). None publishes pose-error numbers.

### Cited Findings

#### Explicit camera parameters (Plücker rays / extrinsics)
- **CameraCtrl II** (ByteDance/CUHK/Stanford, arXiv 2503.10592, ICCV 2025) builds a 6-channel per-pixel Plücker map from each frame's extrinsics and intrinsics, one pose every 4 frames. A new patchify layer adds it to the visual tokens before the first DiT layer only. The paper contrasts this with prior methods, which used a separate encoder and injected at every layer. In its ablation, injecting at every layer cut motion strength from 306.99 to 247.23 — [arXiv](https://arxiv.org/html/2503.10592v1)
- CameraCtrl II mixes labeled and unlabeled clips 4:1, giving unlabeled clips an all-zero camera embedding. This enables classifier-free guidance on the camera, with inference scales of 7.5 for text and 8.0 for camera. The base is an internal ~3B DiT, not public. Training poses come from VGGSfM on a curated dynamic-video set ("RealCam"), with metric scale from Depth Pro fitted with Huber loss and RANSAC — [arXiv](https://arxiv.org/html/2503.10592v1)
- CameraCtrl II Table 2 has 800 eval clips: 240 from the RealEstate10K test split and 560 dynamic. Poses are estimated with VGGSfM and aligned to the condition path ATE-style; units are not stated.
  - Image-to-video, TransErr / RotErr / FVD / motion strength: MotionCtrl 0.3221 / 2.78 / 221.23 / 102.21; CameraCtrl 0.2812 / 2.81 / 199.53 / 133.37; **CameraCtrl II 0.1527 / 1.58 / 73.11 / 698.51**.
  - Text-to-video: AC3D 0.2976 / 2.98 / 987.34 / 162.21; CameraCtrl II 0.1892 / 1.66 / 641.23 / 574.21. AC3D's public release supports text-to-video only.
  - Source: [arXiv](https://arxiv.org/html/2503.10592v1)
- CameraCtrl II supports "scene exploration" by chaining clips, with all poses taken relative to the first frame of the initial trajectory — [arXiv](https://arxiv.org/html/2503.10592v1). The ICCV listing describes dataset and code as planned for release — [ICCV](https://openaccess.thecvf.com/content/ICCV2025/html/He_CameraCtrl_II_Dynamic_Scene_Exploration_via_Camera-controlled_Video_Diffusion_Models_ICCV_2025_paper.html)
- **RealCam-I2V** (ICCV 2025, built on DynamiCrafter; baselines are the authors' reproductions on DynamiCrafter) reports Table 1 on RealEstate10K with 1,000 test samples. RotErr is summed over frames, in radians. — [arXiv](https://arxiv.org/html/2502.10059v2)

  | Method | RotErr | TransErr (relative / metric) | CamMC (relative / metric) | FVD (VideoGPT) |
  |---|---|---|---|---|
  | DynamiCrafter, no camera | 3.3415 | 9.8024 / 14.135 | 11.625 / 15.726 | 106.02 |
  | MotionCtrl | 1.0527 | 2.2860 / 6.8182 | 2.9312 / 7.2272 | 70.292 |
  | CameraCtrl | 0.7373 | 1.7619 / 5.5090 | 2.1644 / 5.7648 | 69.202 |
  | CamI2V | 0.4120 | 1.3409 / 3.2934 | 1.5291 / 3.4230 | 62.439 |
  | RealCam-I2V | 0.3884 | 1.2943 / 2.2317 | 1.4628 / 2.3609 | 53.718 |

- RealCam-I2V computes its metrics with COLMAP/GLOMAP structure-from-motion, 5 trials per clip, poses canonicalized to the first frame. Relative TransErr normalizes each clip by its own scene scale. Metric TransErr uses the ground-truth scale — [arXiv](https://arxiv.org/html/2502.10059v2)
- On scale: RealEstate10K poses are known only "up to an arbitrary scale per clip", and "Training on relative scales results in inconsistencies when applied to real-world scenes". RealCam-I2V rescales training translations with Depth Anything V2 metric depth. Metric-scale alignment alone cut metric TransErr for MotionCtrl from 6.8182 to 4.2218, CameraCtrl from 5.5090 to 3.8218 and CamI2V from 3.2934 to 2.6524. At inference, users draw the path inside a metric point cloud built from the input image — [arXiv](https://arxiv.org/html/2502.10059v2)
- **CamPilot** (Jan 2026) applies reward-feedback learning to camera alignment. A "camera-aware 3D decoder" turns the latent and pose into 3D Gaussians, and the reward is the pixel match of renders from new views. It was evaluated on RealEstate10K and WorldScore; the abstract gives no numbers — [arXiv](https://arxiv.org/abs/2601.16214)

#### 3D cache / point-cloud conditioning
- **Uni3C** (Alibaba DAMO / Fudan / Hupan Lab, arXiv 2504.14899) adds a 0.95B plug-and-play "PCDController" to a frozen Wan2.1-I2V-14B.
  - Depth-Pro depth of the reference image is aligned to metric scale and unprojected into a point cloud. PyTorch3D renders the cloud along the target path, and the render is VAE-encoded. Plücker rays are a supplementary input. The controller's features enter the first 20 DiT layers.
  - Training took 40 h on 64 H100s. The camera control carries over to fine-tuned backbones such as RealisDance-DiT without joint training.
  - Source: [arXiv](https://arxiv.org/html/2504.14899v2). UniMoCa's reference list cites it as a SIGGRAPH Asia 2025 paper — [arXiv](https://arxiv.org/pdf/2608.01944)
- Uni3C Table 1 is the authors' benchmark: 32 images × 4 trajectories. The metrics are ATE / RPE / RRE, lower is better — [arXiv](https://arxiv.org/html/2504.14899v2)
  - Earlier methods: MotionCtrl 0.345 / 0.263 / 2.547; CameraCtrl 0.354 / 0.239 / 2.306; CamI2V 0.322 / 0.247 / 1.653; ViewCrafter 0.210 / 0.117 / 0.873; SEVA 0.077 / 0.029 / 0.223.
  - Uni3C on Wan-I2V: Plücker only 0.402 / 0.095 / 0.728; point cloud only 0.091 / 0.028 / 0.211; final (both) 0.102 / 0.031 / 0.246. The HTML table lost its checkmarks, so the "Plücker only" and "point cloud only" labels were matched to rows from the paper's text.
  - Challenging 360° rotations, final model: 1.010 / 0.416 / 4.428.
  - SEVA has lower errors than Uni3C in Table 1, but Uni3C's VBench overall score is higher (88.27 vs 87.39). On the 500-sample Table 2, SEVA again has the lower ATE (0.2473 vs 0.2613), while PCDController has the lower RRE (0.4612 vs 0.5329).
- Uni3C ablates injection depth. ATE at 10/20/30/40 layers is 0.136 / 0.102 / 0.092 / 0.115. The 30-layer variant was rejected because it "compromised visual quality and generalization" — [arXiv](https://arxiv.org/html/2504.14899v2)
- **GEN3C** (CVPR 2025; project hosted at NVIDIA Toronto AI) keeps a "3D cache" of point clouds built from per-pixel depth of seed or already-generated frames. It renders the cache along the user's camera path and conditions on those renders. It claims "more precise camera control than prior work" and works on driving scenes and monocular dynamic video. The abstract has no numbers — [arXiv](https://arxiv.org/abs/2503.03751)

#### Re-camera of an existing video
- **ReCamMaster** (ICCV 2025) re-renders a source video along a new path. Source and target latents are concatenated along the frame axis. Only the target extrinsics are used, through a camera encoder added in every block. The base is an internal T2V DiT.
  - Training data: MultiCamVideo, made in Unreal Engine 5 — 136K videos, 13.6K dynamic scenes, 40 environments, 122K trajectories.
  - Table 1 uses 1,000 WebVid videos × 10 trajectories, with poses from GLOMAP. RotErr / TransErr / FVD: GCD 2.27 / 5.51 / 367.32; Trajectory-Attention 2.18 / 5.32 / 276.06; DaS 1.45 / 5.59 / 159.60; **ReCamMaster 1.22 / 4.85 / 122.74**.
  - Stated limits: doubled token count increases compute, tiny objects sometimes fail, and hands are weak.
  - Source: [arXiv](https://arxiv.org/html/2503.11647v2)
  - Release status conflicts: a Hugging Face reply cites company policy against sharing code, while the CVF page says code and data are open — [HF](https://huggingface.co/papers/2503.11647), [CVF](https://openaccess.thecvf.com/content/ICCV2025/html/Bai_ReCamMaster_Camera-Controlled_Generative_Rendering_from_A_Single_Video_ICCV_2025_paper.html)
- **TrajectoryCrafter** (Mar 2025) is a "dual-stream" model that conditions on point-cloud renders and the source video together, "disentangling deterministic view transformations from stochastic content generation". It is trained on a mix of web monocular video and static multi-view datasets; the abstract has no numbers — [arXiv](https://arxiv.org/abs/2503.05638)
- **CamCloneMaster** (Jun 2025) "replicate[s] camera movements from reference videos without requiring camera parameters or test-time fine-tuning", for both image-to-video and video-to-video. It is trained on a synthetic "Camera Clone Dataset"; the abstract has no numbers — [arXiv](https://arxiv.org/abs/2506.03140)

#### Commercial products (late 2026 unless marked older)
- **Wan 3.0** (`wan3.0-video`, `wan3.0-video-prime`; preview) has no camera trajectory or preset parameter. Camera moves appear only as prompt text such as "Camera movement: rapid orbit" — [API ref](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference), [guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide). The guide says a reference video can be passed "to replicate its camera movement or action choreography", but gives no standalone example — [guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide)
- **Kling**:
  - The legacy API `camera_control` has six fields (horizontal_movement, vertical_movement, pan, tilt, roll, zoom) and needs a non-zero value in one field. Its type options differ by docs page: "simple"/"advanced" on the English page, "simple" plus named presets such as down_back and forward_up on the Chinese page. ComfyUI's T2V camera node locks kling-v1-5, pro mode, 5 s (older; May 2025 snapshot) — [ComfyUI docs](https://docs.comfy.org/built-in-nodes/partner-node/video/kwai_vgi/kling-camera-controls), [T2V node](https://docs.comfy.org/built-in-nodes/partner-node/video/kwai_vgi/kling-camera-control-t2v)
  - Kling 3.0 Omni's `reference_video` with `video_reference_type: feature` will "use the video's camera movement, style, or visual characteristics as a reference". The `base` type edits the uploaded video instead — [Replicate readme](https://replicate.com/kwaivgi/kling-v3-omni-video/readme)
  - Kling Motion Control (2.6, with 3.0 described as an upgrade) carries panning, pushing, pulling and rotation from the reference clip along with the subject's motion, according to Vercel's FAQ (one secondary source) — [Vercel](https://vercel.com/ai-gateway/models/kling-v2.6-motion-control/faq)
- **Runway**:
  - Runway's own Oct 12, 2026 explainer says Gen-4.5 "takes camera direction through the prompt", for clips up to 10 s. It credits camera sliders to Kling and camera presets to Higgsfield, not to Runway — [Runway](https://runway.com/resources/ai-camera-control)
  - Aleph 2.0 can "take an existing clip and re-render it from a new viewpoint you describe" — [Runway](https://runway.com/resources/ai-camera-control); the original Aleph (Jul 2025) advertised new angles as "endless coverage" — [PetaPixel](https://petapixel.com/2025/07/29/runways-new-model-can-transform-existing-video-footage-using-just-a-prompt)
  - GWM Worlds 2 (research preview, Sep 3, 2026) takes "a per-frame stream of viewpoint translation and rotation", output 720p at 24 fps — [Runway](https://runway.com/resources/ai-camera-control)
- **Luma**:
  - Luma's Ray page advertises camera-motion transfer into other scenes and styles — [Luma Ray](https://lumalabs.ai/ray.md)
  - Ray3 Modify (Dec 18, 2025) is video-to-video. It keeps "motion, emotion, and authenticity", has strength levels "from adhere to reimagine", start/end frames, and a character reference — [Luma blog](https://lumalabs.ai/blog/news/ray3-modify), [TechCrunch](https://techcrunch.com/2025/12/18/luma-releases-a-new-ai-model-that-lets-users-generate-a-video-from-a-start-and-end-frame)
- **Google**:
  - Flow launched in May 2025 with camera controls — [Google](https://blog.google/technology/ai/google-flow-veo-ai-filmmaking-tool/). Later reporting describes more camera-motion presets and re-shooting a clip with new camera movement (undated in the snippet) — [Tom's Guide](https://www.tomsguide.com/ai/ai-image-video/i-just-tried-flows-4-new-ai-editing-tools-and-i-cant-believe-what-it-can-do-now)
  - A third-party tutorial says repositioning the camera in Flow keeps the original motion but notes occasional background distortion or freezing — [lilys.ai](https://lilys.ai/notes/ko/nano-banana-20251112/veo-camera-nano-banana-qwen-sora-update)
  - The Veo 3.1 previews in the Gemini API (`veo-3.1-generate-preview`, `-fast-`, `-lite-`) were shut down on Oct 22, 2026. Users are pointed to Gemini Omni Flash (3–15 s with audio) or the GA models — [AI Studio docs](https://aistudio.google.com/docs/video)
- **Higgsfield** offers named presets (Crash Zoom In/Out, Dolly In/Out/Left/Right, Dolly Zoom In/Out, and more) — [Higgsfield](https://higgsfield.ai/camera-controls). A June 2026 Higgsfield article credits WAN 2.6 with executing its WAN camera moves and says the same direction extends to Seedance 2.0, Veo 3.1 and Kling 3.0. The mechanism (trained conditioning or prompt templates) is not disclosed — [Higgsfield academy](https://higgsfield.ai/academy/how-to-use/turn-your-video-into-cinema-using-wan-camera-control)
- **MiniMax Hailuo 01-Director** (older) takes bracketed commands such as [Pan left] or [Push in], up to three combined, placed beside the words they govern — [fal](https://fal.ai/models/fal-ai/minimax/video-01-director/llms.txt), [Replicate](https://replicate.com/minimax/video-01-director/readme). An unofficial site says the syntax now belongs to legacy routes — [minimax-ai.chat](https://minimax-ai.chat/models/minimax-hailuo-director-models/)
- **Seedance 2.0** prompt template: "Refer to the [Camera Movement Description] from [Video N] to generate [Scene Description], keeping the scene consistent" — [BytePlus](https://docs.byteplus.com/docs/en/modelark/seedance-2-0-prompt-guide.md)
- **Moonvalley Marey**: "one still image is enough to start cinematic camera moves", with the scene turned into a navigable 3D space (vendor claim). It also offers motion transfer, trajectory control and pose transfer — [Moonvalley](https://moonvalley.com/), [Marey](https://www.moonvalley.com/marey)

### Inferences
- On the same Wan backbone, point-cloud conditioning beat Plücker-only conditioning on translation error by about 4×: ATE 0.091 vs 0.402 in Uni3C Table 1, subject to the row-label caveat above. If a geometric proxy of the scene exists, rendering it as point-cloud or 3D-cache conditioning is the more precise interface. Plücker-only models improve mainly through data (metric scale, dynamic clips) and design (camera CFG, shallow injection).
- Older camera-control models (MotionCtrl and CameraCtrl, trained on mostly static RealEstate10K) suppressed scene motion: motion strength was 102–133 against 698 for CameraCtrl II. Static-scene bias was a major limitation of 2024-era methods.
- In late 2026, "camera by numbers" survives in hosted products only as Kling's legacy 6-axis control and Runway's research-preview world model. Mainstream hosted models (Wan 3.0, Kling 3.0 Omni, Seedance 2.0, Luma, Runway Gen-4.5) use prompts, presets, or "camera by example" from a reference video. For a solved previz camera, numeric precision is therefore an open-weight capability only.

### Gaps
- I found no public RotErr/TransErr-style measurement of any hosted product's camera following, including Kling presets, Wan 3.0 or Seedance 2.0 reference-video replication, or Flow presets.
- AC3D's own paper and the original CameraCtrl/MotionCtrl numbers were not read; their numbers here come only from reproductions in CameraCtrl II, RealCam-I2V and Uni3C. GEN3C, TrajectoryCrafter and CamCloneMaster gave no numbers in their abstracts.
- Not confirmed: whether Kling's numeric `camera_control` works on 2.x/3.0 models, Flow's current preset names, and whether Veo 3.1 GA (Vertex) exposes any camera parameter.

## 2. Object and character motion control: 3D trajectories, boxes, poses, driving videos. Which handle multiple characters and depth order?

### Takeaway
Three families exist, each with a different trade-off:
- **Path control with 3D-aware signals** (6DoF trajectories, 3D boxes with depth renders, 3D tracking videos, point tracks) places characters precisely. 3DTrajMaster gets ~0.4 m error against ~1.4–1.8 m for 2D-trajectory baselines. It leaves gait to the model, but supports at most about 3 entities and only global motion.
- **Pose-driven animation** (Wan-Animate, Kling Motion Control, RealisDance/Uni3C) copies the driving skeleton faithfully, including its flaws, and is mostly single-character.
- **Rendered driving videos** (VACE, Cosmos-Transfer, restyle/Modify tools) lock timing and camera exactly but carry over the proxy's structure.

Multi-character control with separate paths and explicit occlusion handling is still research-grade: 3DTrajMaster (≤3 entities, qualitative occlusion), MultiAnimate, DanceTogether, UniMoCa, Directing the World.

### Cited Findings

#### 3D trajectories, boxes and tracks
- **3DTrajMaster** (ICLR 2025):
  - Takes one 6DoF pose sequence (3×4 RT per frame) plus a text description per entity. These pass through a GLIGEN-style gated self-attention "object injector" after each spatial self-attention block. The base is an internal ~1B DiT. Trajectories guide only the early denoising steps ("annealed sampling"), and a LoRA "domain adaptor" counters the Unreal Engine look of the training data.
  - Limited to "≤3" entities. Training data is the UE-rendered 360-Motion set: 70 human/animal assets, ~96 trajectory templates, 12 cameras, 54,000 videos.
  - Source: [arXiv](https://arxiv.org/html/2412.07759)
- 3DTrajMaster Table 2 has 100 eval pairs; GVHMR estimates poses on the generated humans. "All" TransErr (m) / RotErr (deg): base T2V 1.629 / 1.279; MotionCtrl 1.690 / 1.675; Tora 1.848 / 1.471; Direct-a-Video 1.420 / 1.057; **3DTrajMaster 0.398 / 0.277**. In the user study, only 47.2% preferred it over MotionCtrl, against 56.6% vs Direct-a-Video and 81.1% vs Tora — [arXiv](https://arxiv.org/html/2412.07759)
- 3DTrajMaster claims it "successfully handles 3D occlusions, such as a man walking in front of a zebra", but this is qualitative only and it has no explicit depth-ordering mechanism. Stated limits: "The model is constrained to global motion patterns"; local motions such as dancing or waving and interactions between entities are not modeled; animals are less controllable than humans — [arXiv](https://arxiv.org/html/2412.07759)
- **CineMaster** (Feb 2025): users place 3D bounding boxes and a camera in 3D. Per-frame rendered depth maps, camera trajectories and class labels then condition a T2V model; an automatic labeling pipeline supplies training labels — [arXiv](https://arxiv.org/abs/2502.08639). A third-party summary reports mIoU 0.551 and trajectory deviation 66.29 (not verified against the paper) — [Liner](https://liner.com/review/cinemaster-3daware-and-controllable-framework-for-cinematic-texttovideo-generation)
- **Wan-Move** (Alibaba Tongyi, NeurIPS 2025; weights released Dec 10, 2025):
  - Injects dense point trajectories by modifying the image-conditioning features in latent space, with no extra motion module, on a Wan I2V backbone. Output is 14B 480P, 5 s at 832×480.
  - Demonstrated uses: single- and multi-object control, camera control, 3D rotation, motion transfer. It ships with the MoveBench benchmark and a ComfyUI workflow.
  - Sources: [arXiv](https://arxiv.org/html/2512.08765v1), [GitHub](https://github.com/ali-vilab/wan-move), [ComfyUI](https://docs.comfy.org/tutorials/video/wan/wan-move.md). A third-party summary gives EPE 2.6 against 3.2–3.4 for baselines (unverified) — [Liner](https://liner.com/review/wanmove-motioncontrollable-video-generation-via-latent-trajectory-guidance)
- **ATI** (May 2025): user keypoint trajectories drive "camera movement, object-level translation, and fine-grained local motion" through "a lightweight motion injector" into pretrained I2V models. It claims to beat "prior approaches and commercial solutions"; the abstract names no backbone or numbers — [arXiv](https://arxiv.org/abs/2505.22944)
- **Motion Prompting** (CVPR 2025) conditions on sparse or dense motion trajectories for "camera and object motion control". It adds "motion prompt expansion" to turn high-level requests into semi-dense tracks; the abstract has no numbers — [arXiv](https://arxiv.org/abs/2412.02700)
- **Go-with-the-Flow** (CVPR 2025) replaces i.i.d. noise with optical-flow-warped noise, fine-tuning CogVideoX-5B on about 4M videos (40 GPU-days on A100s).
  - Motion transfer imports motion only: "we effectively discard all structural information from our input video that cannot be inferred from motion alone". Appearance comes from the given first frame (I2V) or the text (T2V).
  - A degradation knob γ blends warped with fresh noise: lower γ follows the flow more strictly. At γ=0.2, mIoU is 0.74 and flow error 0.37; at γ=0.9, 0.50 and 0.65.
  - On DL3DV camera I2V, flow error is 0.20 against 0.44 for MotionClone. The user study gave it a 90% win rate on camera movement. Noise warping takes 2.14 ms for a 1024² frame.
  - The paper names 3D renderers as a possible motion source but does not test them.
  - Source: [arXiv](https://arxiv.org/html/2501.08331v5)
- **Diffusion as Shader** (SIGGRAPH 2025) conditions on 3D tracking videos, giving mesh-to-video, camera control, motion transfer and object manipulation in one model. It was fine-tuned on fewer than 10k videos in about 3 days on 8 H800s — [arXiv](https://arxiv.org/abs/2501.03847)

#### Human motion plus camera, and multiple people
- **Uni3C human control** fits a rigid-with-scale (Umeyama) transform between SMPL-X joints and 17 ViTPose keypoints lifted with metric depth, then applies GeoCalib gravity. This aligns an SMPL-X sequence (plus Hamer hands) to the scene point cloud, re-rendered for the new camera.
  - Table 3, ATE / RRE: Uni3C I2V 0.251 / 0.490 vs RealisDance-DiT 0.549 / 0.547. RealisDance-DiT still had the best visual quality (overall 85.21 vs 83.43).
  - RealisDance-DiT is "explicitly tailored for single-person scenarios". Two people work, but "injecting additional control signals from more people would hinder the performance".
  - Source: [arXiv](https://arxiv.org/html/2504.14899v2)
- **UniMoCa** (Aug 2026, Wan2.2 I2V) represents both controls as an "identity-neutral" visual proxy: rendered human geometry under the recovered camera path, plus explicit camera markers. Its MCVP-Video dataset covers groups of interacting people and varied camera paths. The abstract argues that mixing visual motion signals with camera embeddings makes prior pipelines "sensitive to camera estimation errors"; it gives no numbers — [arXiv](https://arxiv.org/abs/2608.01944)
- **Directing the World** (Jun 2026): a fast autoregressive video model with compositional human-plus-camera control, a camera module added after the motion prior, and multi-person support mentioned. The abstract has no numbers and names no base model — [arXiv](https://arxiv.org/abs/2606.27964)
- **Wan-Animate** (Sep 2025) takes a character image and a reference video. It uses "spatially-aligned skeleton signals" for the body and implicit facial features for expression, with animation and replacement modes and a relighting LoRA for replacement. The abstract does not address multiple characters — [arXiv](https://arxiv.org/abs/2509.14055)
- **Kling-MotionControl** (tech report, Mar 2026) is a DiT with "heterogeneous motion representations" for body, face and hands, identity injection and a "subject library". Multi-stage distillation gives ">10x" faster inference — [arXiv](https://arxiv.org/abs/2603.03160)
  - A reseller guide says the API takes a single character image per request, while the 3.0 web UI accepts several for face consistency — [Atlas Cloud](https://www.atlascloud.ai/zh-TW/blog/guides/kling-ai-motion-control)
- **Multi-person animation**:
  - MultiAnimate (Feb 2026) uses identifier modules that encode each person's position and inter-person spatial relations, and reportedly generalizes to more characters than it was trained on — [arXiv](https://arxiv.org/abs/2602.21581)
  - DanceTogether (ICLR 2026) generates identity-preserving multi-person interaction clips — [ICLR](https://iclr.cc/virtual/2026/poster/10011295)
  - Follow-Your-Pose v2 (2024, older) has a depth-order guider for occlusion between characters' body parts — [arXiv](https://arxiv.org/html/2406.03035v4)
- **Moonvalley Marey** trajectory control works from per-character or per-object reference images (vendor). Pose transfer carries body movement and facial expressions, but not animal performances — [Marey](https://www.moonvalley.com/marey), [fal](https://fal.ai/models/moonvalley/marey/pose-transfer)

#### Rendered driving videos (depth / edge / segmentation / RGB)
- **VACE** (Wan) takes a `src_video` that can be "depth maps, pose skeletons, or video to edit" — [VACE guide](https://huggingface.co/datasets/BonnyWang/VACE-Benchmark/blob/main/UserGuide.md). ComfyUI exposes a "strength" that is the "condition strength for VACE control" — [ComfyUI](https://docs.comfy.org/built-in-nodes/WanVaceToVideo.md)
- **Cosmos-Transfer2.5** (NVIDIA) generates from edge, blur ("vis"), segmentation and depth controls produced by simulators such as Isaac Sim, aimed at sim-to-real — [NVIDIA](https://research.nvidia.com/labs/cosmos-lab/cosmos-transfer2.5)
  - Control weights are relative, with defaults of 1.5 for edge, blur and depth and 2.0 for segmentation-only — [NIM docs](https://docs.nvidia.com/nim/cosmos/4.0.1/transfer.html)
  - The cookbook warns that too high a vis weight just reproduces the input — [Cosmos cookbook](https://nvidia-cosmos.github.io/cosmos-cookbook/core_concepts/control_modalities/overview.html)
  - The repo positions Cosmos 3 (live June 1, 2026) as the next step — [GitHub](https://github.com/nvidia-cosmos/cosmos-transfer2.5)
- **VideoFrom3D** (SIGGRAPH Asia 2025) turns coarse 3D geometry, a camera path and a style image into video.
  - Pipeline: FLUX-dev with a HED ControlNet generates sparse anchor frames, using Blender edges from the mesh. CogVideoX-5B I2V then fills in the frames between anchors, using Go-with-the-Flow warped noise for camera motion and edge maps for structure.
  - The authors argue that "video diffusion models are fundamentally limited in handling complex scenes compared to image diffusion models".
  - Against its depth-conditioned baselines it scores better on visual quality (MUSIQ 68.615 vs VACE 65.318 and Depth-I2V 65.240), but Depth-I2V follows the geometry more closely (PSNR-D 20.696 vs 19.754).
  - Training and test scenes are static.
  - Source: [arXiv](https://arxiv.org/html/2509.17985v1)

### Inferences
- Only representations that carry 3D information encode depth order explicitly: 6DoF poses, depth renders of boxes, 3D tracking videos, point clouds plus SMPL-X. 2D point tracks (Wan-Move, ATI, Motion Prompting, Go-with-the-Flow) tell the model where pixels go but not which character passes in front, which is left to the model's prior. No reviewed method reports a quantitative occlusion or depth-order metric.
- For a desk of rough mannequins, root or path control is the better fit. 3DTrajMaster-style global trajectories, or point tracks on a character's torso, take the blocking (where and when) and leave gait and local motion to the model. Skeleton-driven models (Wan-Animate, Kling Motion Control, RealisDance) reproduce the driver's pose stream, so stiff mannequin animation becomes stiff generated performance.
- Multi-character with separate paths, open and on the Wan family: Wan-Move or ATI point tracks (multi-object), Uni3C (about 2 people, degrading beyond that), and UniMoCa (Wan2.2, release status unknown). 3DTrajMaster (≤3 entities) and CineMaster were built on internal models.

### Gaps
- No verified EPE, ADE or success-rate numbers for Wan-Move, ATI or Motion Prompting; the Wan-Move figure is third-party.
- Not confirmed: whether Wan-Animate or Kling Motion Control handle two or more characters, and whether 3DTrajMaster or CineMaster code runs on an open backbone.
- I found no study that measures "puppeted" motion when a model is driven by low-quality previz animation (see Q4).

## 3. Combining camera/motion control with identity references and a first frame; are they mutually exclusive on hosted APIs?

### Takeaway
On Wan 3.0, a first or last frame cannot be combined with any reference input, so the storyboard-frame route and the reference-video route are different modes. Reference images, videos and audio combine freely there. Kling 3.0 Omni and Seedance 2.0 also allow character images plus a camera-reference video, with caps, and neither of their documents found here says how a start frame combines with a reference video. Open camera and trajectory modules (Uni3C, Wan-Move, ATI, Go-with-the-Flow, Fun-Camera) are image-to-video by design: the first frame is the look and identity anchor, and none of the reviewed papers takes separate character-sheet references.

### Cited Findings
- **Wan 3.0 API**:
  - First/last frame and the reference, `file` and `link` types "are mutually exclusive and cannot be used together in the same request". `reference_image`, `reference_video` and `reference_audio` "can be freely combined with each other".
  - Caps: up to 10 reference images; up to 5 reference videos of 1–15 s each and ≤15 s in total.
  - With video input, "total input video duration + output video duration must not exceed 30 seconds". Output is 30 fps, 1080P by default.
  - No parameter selects a reference video's role; "The model works out intent on its own" from the prompt.
  - Source: [API ref](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- The Wan 3.0 guide allows "up to 20 multimodal reference materials" per call and labels them "Image N" / "Video N" in the prompt. Its examples include a character swap ("replace the female character in Video 1 with the male character from Image 1") and edits ("Transform the entire frame into clay style"). Routing keys on prompt words such as "edit video", "replace" and "change to" for editing, and "extend" or "continue" for extension — [guide](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-guide)
- **Kling 3.0 Omni** (Replicate) — [Replicate readme](https://replicate.com/kwaivgi/kling-v3-omni-video/readme):
  - Up to 7 reference images, or 4 when a reference video is also used; the reference video is 3–10 s.
  - "Audio generation can't be used together with reference video input."
  - Output is 3–15 s, 720p (standard) or 1080p (pro), with up to 6 shots in multi-shot mode.
  - The page does not say whether a start image can be combined with a reference video.
- Kling's own guide says up to three elements (characters built from multi-angle images or video) can be bound to the start frame, or to start and end frames — [Kling](https://kling.ai/blog/kling-video-3-omni-reference-workflows-multi-element). Magnific lists up to 3 character or product references plus one 3–10 s reference video — [Magnific](https://www.magnific.com/ai/kling/kling-3-0-omni)
- **Kling Motion Control** needs a character image (no text-to-video mode), and the API takes one character image per request (reseller guide) — [Atlas Cloud](https://www.atlascloud.ai/zh-TW/blog/guides/kling-ai-motion-control)
- **Seedance 2.0** — [BytePlus](https://docs.byteplus.com/docs/en/modelark/seedance-2-0-prompt-guide.md):
  - Images, videos and audio can be referenced together. The recommended set is "1-2 character images (facial close-up / full body) + 1 scene image" within 4–5 assets in total.
  - "Using multi-view character images is not recommended", and with more than 4 reference people "the stability of the model output decreases".
  - Up to 3 video clips totaling ≤15 s are allowed (stated under track completion).
  - The guide does not cover first/last-frame mode.
- A Kapwing tutorial pairs one still for the character, one for the backdrop, and a clip for the tracking-shot motion, while telling the model not to carry over the clip's subject — [Kapwing](https://www.kapwing.com/resources/how-to-use-seedance-2-0-a-guide-for-ai-video-creators/)
- **Luma Ray3 Modify** combines a source video with a character reference ("Apply any custom character identity onto your original performance") and start/end frame control. The edit target "must be present in the Start or End Frame" — [Luma](https://lumalabs.ai/blog/news/ray3-modify)
- **Runway Aleph 2** is listed as video-to-video with optional reference images at selected moments — [Cloudflare](https://developers.cloudflare.com/ai/models/runwayml/aleph-2/). Runway advises that "Keyframes can lock the start and end of a shot while the prompt can describe how the camera moves between them" — [Runway](https://runway.com/resources/ai-camera-control)
- **Uni3C** inputs are one reference image (as the first frame), a text prompt, a target camera trajectory and optionally an SMPL-X motion sequence. Depth and focal length are estimated from the image with Depth-Pro — [arXiv](https://arxiv.org/html/2504.14899v2)

### Inferences
- In Rideo's A/B, image-to-video from a storyboard frame (5.8) and a clay reference video plus character images (4.7) were not one model with or without camera help. They were two exclusive Wan 3.0 modes: the second drops the first-frame anchor and lets the model infer the clay video's role from the prompt. Wan 3.0 offers no explicit camera channel, so the clay render is the only carrier of camera and blocking, and its look competes with the character references as content to copy.
- Within Wan 3.0, a storyboard frame can still go in as `reference_image` alongside the camera video. It then acts as a style or scene reference, not a pinned opening frame. This needs an A/B; the docs do not say how faithfully a reference image is reproduced.
- Open-weight image-to-video camera and trajectory modules natively combine "storyboard frame + solved camera + paths". Identity beyond the first frame (character sheets for characters entering later) would need a separate mechanism such as a reference adapter or LoRA, which none of the reviewed camera papers provide.

### Gaps
- Not confirmed: Veo 3.1 (GA) combinations of "ingredients" with first/last frame, Seedance 2.0 first/last frame with references, Kling 3.0 Omni start frame with a reference video, and Runway Gen-4.5 image references with camera prompts.
- No hosted product publishes how strongly a camera-reference video's subjects or materials leak into the output.

## 4. Failure modes: drift, scale, ignored paths, puppeted motion, over-constraint

### Takeaway
The documented failures are:
- **Scale ambiguity**: relative-scale training data makes motion magnitude unreliable.
- **Large rotations and geometry conflicts**: Uni3C's errors grow about 4–10× on 360° orbits; cameras or bodies pass through scenery.
- **Weak path-following** in 2D-trajectory baselines, with ~1.4–1.8 m position error against 0.4 m for 3D-aware control.
- **Degradation over long chains and repeated extensions.**
- **Fragility of stacked moves** and many-person scenes on hosted models.

Over-constraint is a documented trade-off: every strong structural control has a strength knob, and at high strength the input is reproduced. I found no direct study of "puppeted" motion from crude previz.

### Cited Findings
- **Scale**: training on per-clip relative scale "fundamentally hinders models from learning physically consistent camera motion". Metric alignment cut metric TransErr by about 20–38% across three methods (my arithmetic from Table 2) — [RealCam-I2V](https://arxiv.org/html/2502.10059v2)
- **Large rotations**: Uni3C's errors grow from ATE 0.102 / RRE 0.246 on standard paths to 1.010 / 4.428 on challenging 360° rotations — [Uni3C](https://arxiv.org/html/2504.14899v2)
- **Geometry conflicts**: CameraCtrl II sometimes generates "physically implausible camera paths that intersect with scene structures", for example a fence deforming as the camera passes through it. Geometric consistency degrades on complex trajectories, and one-step distillation degrades conditioning — [CameraCtrl II](https://arxiv.org/html/2503.10592v1)
- **Human/scene conflicts**: when SMPL-X motion is blocked by walls or objects, Uni3C outputs can show "distortion, clipping, or sudden disappearance". Inaccurate SMPL-X or world-frame estimates give wrong poses or directions. Masking human points from the cloud lowers camera precision when people fill the frame — [Uni3C](https://arxiv.org/html/2504.14899v2)
- **Paths ignored**: with 2D-input baselines, entity position error stays at 1.42–1.85 m, close to the uncontrolled base T2V (1.63 m), against 0.40 m for 3D 6DoF control. 3DTrajMaster still cannot do local motion or interactions — [3DTrajMaster](https://arxiv.org/html/2412.07759)
- **Static-scene bias** (older methods): MotionCtrl and CameraCtrl motion strength was 102–133 against 698 for CameraCtrl II — [CameraCtrl II](https://arxiv.org/html/2503.10592v1)
- **Stacked and conflicting camera moves on hosted models**:
  - Seedance 2.0: "Do not require push, pull, pan, and move at the same time, as this will increase image instability"; "specify only 1 type of camera movement in a single shot"; "support for precise timing (such as 0–3 seconds) is unstable"; avoid "high-burst, large-dynamic actions"; "Multiple continuations will compound the degradation" — [BytePlus](https://docs.byteplus.com/docs/en/modelark/seedance-2-0-prompt-guide.md)
  - Runway: "One camera move per clip gives the most stable results on most models". Reusing a prompt gives "a similar move, but not an identical one", and asking for the same thing through two methods produces distorted, unsteady motion — [Runway](https://runway.com/resources/ai-camera-control)
  - Hailuo: contradictory pairs such as a push-in with a static camera are a failure mode, as is overloading a short 6 s clip with moves (site not confirmed as MiniMax-run) — [hailuoai.video](https://hailuoai.video/pages/blog/camera-movement-prompt-cheatsheet)
- **Identity under motion transfer**: facial drift is reported as the most common Kling Motion Control complaint (reseller) — [Atlas Cloud](https://www.atlascloud.ai/zh-TW/blog/guides/kling-ai-motion-control). Luma warns that performance fidelity degrades with heavy handheld shake, chaotic fast action, dark or blurry footage, and crowded or occluded subjects — [Luma Ray](https://lumalabs.ai/ray.md)
- **Over-constraint and look import**:
  - Cosmos: too high a vis (blur) weight "just reproduces the input" — [Cosmos cookbook](https://nvidia-cosmos.github.io/cosmos-cookbook/core_concepts/control_modalities/overview.html)
  - Go-with-the-Flow's γ trades strict flow-following against freedom — [GwtF](https://arxiv.org/html/2501.08331v5)
  - Uni3C's deeper injection (30 layers) gave better ATE but "compromised visual quality and generalization" — [Uni3C](https://arxiv.org/html/2504.14899v2)
  - 3DTrajMaster needed a LoRA domain adaptor and early-step-only guidance to keep synthetic training renders from setting the output look — [3DTrajMaster](https://arxiv.org/html/2412.07759)
  - Luma exposes "Modify Strength Levels… from adhere to reimagine" — [Luma](https://lumalabs.ai/blog/news/ray3-modify)
- **Coarse geometry plus video models**: VACE and depth-conditioned I2V produced "low-detail results" on complex scenes. VideoFrom3D attributes this to "the limited generative capability of the video diffusion model" and moves detail into image-model anchor frames — [VideoFrom3D](https://arxiv.org/html/2509.17985v1)
- **Re-camera limits**: ReCamMaster sometimes fails on tiny objects and inherits weak hands from its base model — [ReCamMaster](https://arxiv.org/html/2503.11647v2)
- **Controllability vs quality** in human-camera control is named as an open problem in 2026 work — [Directing the World](https://arxiv.org/abs/2606.27964), [UniMoCa](https://arxiv.org/abs/2608.01944)

### Inferences
- The likely "puppeted" mechanism follows from the findings above: skeleton or RGB-driven models are trained to follow the driver closely (stronger control, better adherence). Mannequin animation with linear interpolation, no weight shift and foot sliding therefore comes through as stiff motion. Path-only control plus early-step-only guidance (3DTrajMaster's annealing, Go-with-the-Flow's γ, lower VACE strength) is the documented way to keep where and when while freeing how.
- Rideo's 4.7 vs 5.8 result fits the documented look-import trade-off: a full RGB clay render is the strongest structural signal, the equivalent of a high vis weight. Wan 3.0 has no strength knob for reference videos, so only prompt wording, or a sparser reference, can loosen it.

### Gaps
- No paper or practitioner study measured perceived quality as a function of previz animation quality (crude vs mocap-grade drivers).
- No quantitative data on camera drift over multi-clip chains for hosted models.
- No measurement of how much mannequin or primitive geometry silhouettes survive in depth- or edge-conditioned outputs at different strengths.

## 5. Practical recipe: carrying a solved previz camera and blocking into a generated shot (open vs hosted), cost and speed; does explicit conditioning beat a rendered driving video?

### Takeaway
To keep previz camera precision without importing the proxies' look, the evidence favors conditioning that carries geometry or motion but no appearance:
- the solved camera, expressed as Plücker rays and point-cloud renders lifted from the storyboard frame (Uni3C on Wan2.1-I2V);
- sparse point or root tracks for the characters (Wan-Move / ATI);
- flow-warped noise (Go-with-the-Flow, as VideoFrom3D uses with coarse meshes).

In all three, appearance comes from the storyboard first frame. This route is open-weight only. Hosted late-2026 APIs, Wan 3.0 included, offer no numeric camera input, so on a hosted model the previz can only be passed as a reference video, and its look has to be suppressed by prompt wording or by making the reference sparse. Hosted costs are about $0.04–0.30 per output second on Wan 3.0; open runs take minutes per clip on one large GPU.

### Cited Findings

#### Open-weight building blocks (Wan family unless noted)
- **Uni3C**:
  - Camera trajectories are given as rotations and translations around the foreground, scaled by foreground depth. The point cloud comes from Depth-Pro on the single input image, aligned to metric scale. For 720p, point clouds are rendered at 480p and the 720p reference replaces the first frame.
  - Runtime: 62.3 s at 480×768 and 213.4 s at 720×1280, against 50.5 s and 182.7 s for the backbone alone (+17–23%). Hardware is not stated in the extracted table.
  - Code: github.com/alibaba-damo-academy/Uni3C.
  - Sources: [arXiv](https://arxiv.org/html/2504.14899v2), [abs](https://arxiv.org/abs/2504.14899)
- **Wan2.2-Fun-A14B-Control-Camera** (Alibaba PAI, Apache 2.0) runs in ComfyUI through a `WanCameraEmbedding` node. Its documented presets are pans in four directions, zooms and combinations — [ComfyUI docs](https://docs.comfy.org/tutorials/video/wan/wan2-2-fun-camera)
- **Wan-Move 14B-480P** (5 s, 832×480) and its Gradio trajectory-drawing demo were released in Dec 2025, with a ComfyUI workflow — [GitHub](https://github.com/ali-vilab/wan-move), [ComfyUI](https://docs.comfy.org/tutorials/video/wan/wan-move.md)
- **Go-with-the-Flow**'s noise warping runs in real time (2.14 ms per 1024² frame). Its fine-tune needs about 40 GPU-days; a community HunyuanVideo version exists — [arXiv](https://arxiv.org/html/2501.08331v5)
- **VideoFrom3D**, coarse mesh to video: 197 s per trajectory on an A100-80GB, after a 27-minute style LoRA per style. Static scenes only; output 46 frames at 720×480 — [arXiv](https://arxiv.org/html/2509.17985v1)
- **VACE** structural control adds 20–30% latency in a real-time adaptation, with negligible VRAM cost — [arXiv](https://arxiv.org/pdf/2602.14381)
- **Diffusion as Shader** fine-tune: <10k videos, about 3 days on 8 H800 — [arXiv](https://arxiv.org/abs/2501.03847)

#### Hosted options and prices
- **Wan 3.0 standard**, official list price per output second (Singapore/Hong Kong): $0.041256 (480P), $0.082513 (720P), $0.165025 (1080P) — [Alibaba help](https://www.alibabacloud.com/help/en/model-studio/wan3-0-video). Alibaba's blog and fal quote $0.05 / $0.10 / $0.20 — [Alibaba blog](https://alibabacloud.com/blog/603505), [fal](https://fal.ai/models/alibaba/wan-3.0/reference-to-video/playground). Prime has no official figure found; resellers quote $0.068–0.075 (480P) to $0.28–0.30 (1080P) — [Picassoia](https://blog.picassoia.com/wan-api-pricing-wan-3-0-key-free-access-and-alibaba-docs), [WaveSpeed](https://wavespeed.ai/blog/ai-comparisons/wan-3-0-prime-vs-standard/)
- Prime tasks may be downgraded to standard when capacity is short and is then billed at standard price; `usage.served_model` reports which model ran — [API ref](https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference)
- **Moonvalley Marey** motion and pose transfer: $2.00 per video on fal — [fal](https://fal.ai/models/moonvalley/marey/motion-transfer)
- **Runway Edit Studio** (Aleph) takes clips up to 30 s at 1080p — [Runway](https://runway.com/resources/ai-camera-control)
- **Kling 3.0 Omni** and **Seedance 2.0** per-second prices were not found in the sources reviewed.

#### Productized previz-to-video
- **Intangible** advertises keyframed virtual cameras and performer placement in a 3D set, then one-click clips "from the 3D layout" with adjustable camera motion, framing and timing (vendor) — [Intangible](https://www.intangible.ai/answers/ai-storyboarding-previsualization), [Fast Company](https://www.fastcompany.com/91365240/these-pixar-and-apple-alums-want-to-change-the-way-you-create-generative-ai-video)
- **Krea**'s "previs to final" node app adds realism (lighting, materials) while keeping camera and composition — [Krea](https://www.krea.ai/nodes/app/spontaneouspassionatenightingale/previs-to-final)
- **Seedance 2.0** camera-reference practice from a third-party tutorial: use single-shot reference clips of 3–8 s with no jump cuts, and state the camera copy explicitly — [DEV](https://dev.to/preecha/how-to-use-reference-video-in-seedance-20-copy-motion-and-camera-moves-4g36)

### Inferences

**Does explicit conditioning keep the camera without the proxies' look?** Yes, in open models.
- Uni3C's point cloud is lifted from the storyboard frame, not from the proxies, so the camera path is enforced (ATE ≈ 0.10 on its benchmark) while every pixel's look comes from the storyboard.
- Wan-Move, ATI and Go-with-the-Flow likewise carry only motion. Go-with-the-Flow states it discards "all structural information… that cannot be inferred from motion alone".
- The cost is moving from hosted Wan 3.0 to open Wan2.1/2.2-class backbones. Large moves revealing content absent from the first frame must be hallucinated, and characters entering mid-shot need an identity mechanism these modules lack.

**Recipe A, open and highest camera fidelity.**
1. Render or choose the storyboard keyframe as the first frame. Optionally restyle a previz frame with an image model plus an edge ControlNet, as VideoFrom3D's anchors do.
2. Export the solved camera as per-frame extrinsics relative to frame 0, in metric units. Rideo's desk already has metric geometry, which avoids the RealCam scale problem. Align the depth estimator's scale using a known camera-to-subject distance.
3. Run Wan2.1-I2V with Uni3C's PCDController.
4. For blocking, give each character a root or torso point track, projected from the desk's 3D positions through the solved camera, to Wan-Move or ATI. Use SMPL-X (Uni3C, single person) only if the previz animation is good.
5. Expected cost: about 1–4 GPU-minutes per clip at 480p–720p, based on Uni3C's runtimes.

**Recipe B, hosted Wan 3.0 (stay on the current stack).**
- Make the reference video carry camera, not look:
  - render a camera-only pass (same solved path through a neutral, textured environment, with no mannequins) or a sparse one;
  - use explicit wording modeled on Seedance's documented template ("Refer to the camera movement in Video 1… do not reproduce its figures, materials or style");
  - put the storyboard frame and character sheets in as `reference_image`;
  - describe the blocking in the prompt.
- Alternatively, test Wan 3.0's editing intent ("Edit the video: transform … replace the mannequin in Video 1 with the character in Image 1"). It should keep camera and timing exactly, but proxy proportions and gait would likely survive.
- These are hypotheses; nothing in the docs guarantees role separation. A 5 s 1080P standard shot costs about $0.83 at the official Singapore rate, or $1.00 at fal's rate (arithmetic from the listed prices).

**Recipe C, restyle-the-previz (when the previz animation is good).**
- Tools: Luma Ray3 Modify (character reference, adhere↔reimagine), Runway Aleph 2.0, Kling 3.0 Omni `base` editing, Cosmos-Transfer with depth, segmentation or edge at low vis weight.
- These lock camera and timing best but import the proxies' silhouettes and motion quality. Given Rideo's mannequins and 4.7 score, this is the weakest fit.

**When to use which.** Hosted "camera by example" (Kling `feature`, Seedance and Wan 3.0 reference video, Marey motion transfer) is fine for standard moves such as a dolly or orbit. It is not frame-accurate, and no vendor publishes accuracy, so a solved camera that must cut with neighboring shots favors Recipe A.

### Gaps
- No head-to-head comparison of Uni3C / Wan-Move-class open outputs against hosted Wan 3.0 on visual quality for the same shot.
- No ComfyUI or Blender export tooling for Uni3C or ReCamMaster was verified.
- Whether Wan2.2-Fun-Camera accepts arbitrary per-frame extrinsics (not just presets) is unconfirmed.
- Per-second prices for Kling 3.0 Omni, Seedance 2.0, Luma Ray3 Modify and Runway Aleph 2.0 were not found.
- The GPU used for Uni3C's runtime table was not captured.
- No public evaluation of camera-only reference renders, or of prompt wording that suppresses reference-video subjects, on Wan 3.0.
