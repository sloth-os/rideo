# Game engines for the 3D-Editor desk: how AI previz products build their 3D (as of 2026-12-14)

Research note for [Game engines for the 3D-Editor desk](../../reports/Game%20engines%20for%20the%203D-Editor%20desk.md), written on 2026-12-14 against rideo `feb6949` and the 3D-Editor `6805509`. Facts are marked verified, likely or uncertain; each note says how it cites paths. The fact-check and the devil's advocate that tested the conclusions are in [challenges.md](challenges.md).
**Bottom line.** I checked the products and open-source tools that do 3D blocking for video models in 2026. Each one either ships a thin, purpose-built 3D editor of its own, mostly in the browser, or plugs into Blender:
- None runs on Unreal, Unity, Godot or Babylon.js.
- Every open-source one is built on three.js.
- Unreal appears only at the edge, as a USD/glTF or plug-in hand-off target.

What got them to useful results fast was grey figures, a metric camera, an LLM agent and scene facts written into the prompt. Rendering fidelity, physics and engine features played no part. For rideo this argues for keeping the 3D-Editor's desk and adding a few narrow mechanics. It does not argue for moving the desk to a game engine.

## Findings that bear most on the engine choice

**1. No AI-video product I found builds previz on a popular engine.**
- **Morphic.** Its 3D Scene runs in the desktop browser only. Its blocking video "renders in your browser and costs no credits" ([docs](https://morphic.com/docs/3d-scene/export-and-use-as-a-reference), read 2026-12-14).
- **Higgsfield.** 3D Jutsu moves blocking and previz "into the browser", with GLB assets and Mixamo characters ([2026-09-05](https://higgsfield.ai/blog/higgsfield-3d-jutsu)).
- **Intangible.** It runs in the browser, renders in the cloud and "is not a game engine". It sells itself as "a lighter alternative to Unity and Unreal when you need a shot, not a game" ([llms.txt](https://www.intangible.ai/llms.txt); [2026-11-23](https://www.intangible.ai/answers/lightweight-unity-alternative)).
- **Autodesk.** The maker of Maya added a 3D Editor to its cloud, browser-based Flow Studio, where "AI handles the final rendering" ([2026-08-04](https://adsknews.autodesk.com/en/news/direct-ai-3d-editor-canvas-flow-studio/)).
- **Open source.** None of these four names its 3D library. Every open-source tool whose code I read uses three.js:
  - CozyClay: three ^0.187, React Three Fiber, no physics library ([3.3.10](https://github.com/HaD0Yun/CozyClay)).
  - PrevizWhiz: React Three Fiber ([CHI '26](https://arxiv.org/html/2602.03838v1)).
  - Blockout: Electron, three ^0.170 ([5.1.1](https://github.com/wassermanproductions/blockout)).
  - ComfyUI's core Load3D node: three ^0.186.1 with World Labs' Spark splat renderer ([node](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_extras/nodes_load_3d.py), [frontend 1.62.2](https://github.com/Comfy-Org/ComfyUI_frontend), [Spark](https://github.com/sparkjsdev/spark)).
- **Streamed engines.** I found no AI previz product on Unreal Pixel Streaming or Unity Web, though that does not prove none exists. Pixel Streaming keeps Unreal running on a server that renders every frame on its own CPU/GPU and streams the video to the browser ([Epic](https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-pixel-streaming-in-unreal-engine)).

**2. Popular engines and DCCs sit at the edges.**
- **Blender is the power-user host.** Vendors ship Blender plug-ins, not engines:
  - [Morphic for Blender](https://morphic.com/docs/blender).
  - Higgsfield's plug-in for Blender 5.1+ ([2026-10-28](https://higgsfield.ai/blog/higgsfield-blender-plugin)).
  - ByteDance's Dreamina Clay Renderer, which uploads a clay render to Seedance 2.5 ([Dreamina](https://dreamina.capcut.com/seedance/seedance-2-5-blender-model-workflow)).
- **Unreal is a hand-off target.**
  - Intangible exports USD "for Unreal Engine handoffs" ([2026-12-01](https://www.intangible.ai/blog/frameforge-previs-pro-cine-tracer-alternatives)).
  - Flow Studio exports to Maya, Blender and Unreal ([2026-04-28](https://blogs.autodesk.com/media-and-entertainment/2026/04/28/introducing-ai-rigging-and-neural-layer-in-autodesk-flow-studio/)).
  - Cartwheel's only shipping plug-in is for UE 5.6 ([plugins](https://getcartwheel.com/plugins)).
- **Runway builds no 3D tool.** 3D enters as pre-rendered images in Gen-4 References ([Academy](https://academy.runwayml.com/tutorial/using-3d-assets-in-references)). Runway says it works with "Unreal, Unity, Frostbite" ([gaming](https://runwayml.com/solutions/industry/gaming-interactive)).
- **The one engine-native previz tool fared poorly.** Cine Tracer 2 was "built from scratch in Unreal Engine 5". It has been in Early Access since 2023-08-01, with 34% positive of 101 reviews ([Steam](https://store.steampowered.com/app/1774380), read 2026-12-14). It has no AI generation, per [Intangible's comparison](https://www.intangible.ai/blog/frameforge-previs-pro-cine-tracer-alternatives).
- **Storyboarder is dormant.** Its Shot Generator (Electron, three 0.115) has had no commit since June 2022 ([repo](https://github.com/wonderunit/storyboarder)).

**3. Grey figures, an agent and words got products to useful results fast.**
- **Speed of building.** CozyClay went from its first npm release (2026-08-11) to 3.3.0 (2026-11-24). That release added an LLM "motion writer" over a deterministic engine ([CHANGELOG](https://github.com/HaD0Yun/CozyClay)).
- **An agent builds the scene.** Morphic, Higgsfield, Intangible, CozyClay and Blockout all let an agent (chat or MCP) build it. Morphic's Copilot also "checks the shots on contact sheets" ([Morphic](https://morphic.com/resources/tools/previs-software)).
- **The prompt is written from the scene.**
  - Morphic casts mannequins by colour from a handoff doc ([docs](https://morphic.com/docs/filmmaking/3d-previz)).
  - Higgsfield's example prompt maps the frame (x/y percentages) every two seconds.
  - CozyClay says who is in frame, on which side and when, and adds `scene-facts.json`.
  - Blockout writes `prompt.txt` "from your actual blocking", plus `metadata.json`.

**4. The reference is a deliberately plain render, and products are stripping its look further.**
- **Hosted models** get a grey, clay or colour RGB video, or stills.
- **Open models** also get structure passes:
  - Blockout and CozyClay export depth.
  - PrevizWhiz sends depth, skeleton, box and outline videos to Wan 2.1/VACE.
  - ComfyUI's Load3D outputs image, mask, normal and camera.
- **Plain renders are the advice.** Morphic tells Blender users "Seedance reads your render for the camera, the motion and the layout, not for detail". It recommends rendering with Workbench ([docs](https://morphic.com/docs/blender/blender-to-seedance)).
- **Two products remove the proxy's look outright.** Neither publishes a measurement.
  - CozyClay 3.3 turns one frame in four into a light mosaic and blurs the other three heavily, because "A video model copies whatever the reference shows, stiff cube-figure poses included".
  - Higgsfield's prompt says "Nothing else from the previz (its grey materials, proxy geometry or lighting) is inherited."
- **Strong AI styling costs structure.** Previs Pro's styling, still in beta, distorts composition and moves props at high strength ([2025-11-28](https://digitalproduction.com/2025/11/28/from-animatic-to-art-direction-previs-pro-adds-video-styling/)).

**5. Poses come from libraries, text-to-motion or video, never from simulated bodies.**
- **Presets and joint angles:** Morphic ([docs](https://morphic.com/docs/3d-scene/characters)).
- **Canned clips:** 194 motions in Blockout, Mixamo in Higgsfield.
- **Text-to-motion:** Cartwheel's Swing makes motion "in seconds" and outputs .fbx, .gltf, .usd or .bvh through an API or MCP ([product](https://getcartwheel.com/product/performance-generation)).
- **From video:** Flow Studio and Cartwheel capture motion from video. Kling 3.0 Motion Control transfers a driving video onto a character image at $0.13/s ([Vercel](https://vercel.com/ai-gateway/models/kling-v3.0-motion-control/about)).
- **Checks, not physics:** CozyClay's engine "measures foot slide, contacts, balance and bodies inside props" and returns those numbers to the LLM. It warns that "a motion takes minutes".

**6. Public data is thin and mostly from vendors.**
- PrevizWhiz is the only user study: 10 professionals, about one minute per clip on an RTX 5090.
- Adoption figures exist only for the open tools:
  - CozyClay: 1.8k stars, and 8,335 npm downloads from 2026-11-14 to 2026-12-13 ([shields](https://img.shields.io/github/stars/HaD0Yun/CozyClay.json); [npm](https://api.npmjs.org/downloads/point/last-month/cozyclay)).
  - Blockout: 256 stars.
- Two vendor claims are unchecked: Intangible's "up to 10x fewer" wasted generations, and Kling's wins in human preference tests ([2026-03-03](https://arxiv.org/abs/2603.03160)).
- No product publishes how closely its videos follow the blocking.

| Tool | Runtime | Signal sent | Posing | Browser |
|---|---|---|---|---|
| Morphic 3D Scene | own web editor; Blender plug-in | colour-mannequin MP4/PNG, colour casting | presets, joint angles, gaits, paths | yes |
| Higgsfield 3D Jutsu | own web editor; Blender plug-in | grey-proxy MP4, long prompt | Mixamo, GLB clips | yes |
| Intangible | own web editor, cloud render | "full 3D data" (mechanism unpublished) to Luma, Kling, Veo, Seedance | posing, keyframes | yes |
| Flow Studio 3D Editor | cloud web app | scene into Canvas models; Neural Layer at 15 credits/s | AI mocap, AI rigging | yes |
| Cartwheel | motion API/MCP; UE 5.6 plug-in | Maya blockout to Seedance 2.0, "one-to-one" ([July 2026](https://getcartwheel.com/blog/neural-rendering)) | text-to-motion, video capture | apps |
| LTX Studio | no 3D surface found | camera presets ([2026-08-04](https://ltx.studio/blog/mastering-camera-motion-gen-space)) | n/a | yes |
| Kling Motion Control | hosted model | driving video + character image | pose transfer | API |
| PrevizWhiz | R3F + ComfyUI | depth, skeleton, boxes, outlines | paths, keyframes, video skeletons | yes |
| CozyClay 3.3 | three.js + R3F, local server | mosaic/blur MP4, facts, depth | LLM motion writer + checks | Chromium |
| Blockout 5.1 | Electron + three.js | reference, depth, normal, prompt, ComfyUI workflow | canned library | desktop |
| Cine Tracer 2 | Unreal 5, native | none | MetaHuman poses | no |
| Previs Pro 3 | native Apple app | flattened shots + style prompt to an external service | Pose Mode | no |

## Answers

**(a) Build, embed or avoid?** Successful products build their own thin editor on a web 3D library. Wherever the code is visible, that library is three.js. They avoid full engines, plug into Blender for power users and export to Unreal. The one engine-native tool, Cine Tracer 2, has no AI path and a weak reception.

**(b) Which features matter?** These recur across products:
- metric scale and real lenses
- camera paths, cuts and coverage
- walks with gaits and speed warnings
- 180° line checks
- figures told apart by colour or name
- deterministic renders (Blockout: "byte-identical")
- facts as text or JSON
- depth, normal and mask passes for open models
- contact checks

Left out by design:
- **Photoreal materials, complex lighting and simulated characters.** Morphic has "no modelling, sculpting, rigging or texture painting". Blockout aims at "unambiguous, not beautiful". CozyClay renders a toon look by default ([CHANGELOG 3.3.0](https://github.com/HaD0Yun/CozyClay)).
- **The final look.** It comes from the video model or from a neural stage (Neural Layer, Previs Pro styling).

The exception is which side the key light comes from, because it carries continuity between shots ([improvements.md:638–644](../../docs/improvements.md)).

**(c) Implications for rideo.** The 3D-Editor already has what these products sell:
- metres, `lens_mm`, the 180° line and the sun side ([director-desk.md:13–17, 190, 223–226](https://github.com/sloth-os/3D-Editor/blob/6805509c510bf9aa9b3bfec4b0a1a5a869b7d3a0/docs/director-desk.md))
- error checks (:283)
- depth, normal, object-mask and edge passes ([aov.ts:1–15](https://github.com/sloth-os/3D-Editor/blob/6805509c510bf9aa9b3bfec4b0a1a5a869b7d3a0/packages/core/src/render/aov.ts))
- CPU raster and path-trace render workers ([engine.ts:86](https://github.com/sloth-os/3D-Editor/blob/6805509c510bf9aa9b3bfec4b0a1a5a869b7d3a0/apps/server/src/render/engine.ts))
- a three.js 0.187 viewport ([apps/web/package.json:23](https://github.com/sloth-os/3D-Editor/blob/6805509c510bf9aa9b3bfec4b0a1a5a869b7d3a0/apps/web/package.json))

Moving to Unreal or Unity would mean GPU servers, a C++ or C# toolchain, and a third runtime between two projects meant to stay independent. Nothing I found says it would improve structure control. Borrow narrowly instead:
1. Per-frame limb and contact checks that feed the blocking loop, as CozyClay does. This addresses item 70 ([improvements.md:645–655](../../docs/improvements.md)).
2. A reference that hides or abstracts the figure, A/B-tested against clay and colour on takes. In one review, rideo's re-rendered take scored 3 for dialogue against 9 for the take animated from frames ([report:3, 13](../../reports/3D%20previz%20for%20AI%20video%20generation.md)).
3. A motion source in place of more hand-written rules that turn words into poses. That could be a canned library, or a text-to-motion API retargeted to the mannequin and called through the gateway proxy.
4. Optionally, Gaussian-splat location plates through Spark, for item 71.

CozyClay is AGPL-3.0, so learn from its design rather than copy its code. Blockout is Apache-2.0.

## Cross-check with the existing report

Practice matches the report on every point that bears on the engine choice:
- Three.js primitives captured nearly all of the clay gain ([report:7](../../reports/3D%20previz%20for%20AI%20video%20generation.md)).
- Engines stop clipping kinematically, not by simulating bodies (:56).
- Previz review scores stopped rising after round 23 (:123).
- Accept a staging once its binary checks pass (:145).

rideo's earlier desk found that a flat mannequin render did not help storyboards ([director-desk.md:20–25](../../docs/design/director-desk.md)). Vendors now apply the same lesson.

New since the report:
- CozyClay's figure-hiding reference and its contact-measuring motion loop.
- Three more vendors (Higgsfield, Autodesk, ByteDance) that chose the browser or Blender over an engine.

## Key facts

- [verified] Morphic's 3D Scene previz editor runs in the desktop browser only and renders the blocking video in the browser at no credit cost. Its plain mannequins are colour-coded and cast by colour in the prompt. Poses are presets plus typed joint angles. It warns on the 180-degree line and on gait speed. A Copilot agent builds scenes and checks shots on contact sheets. — https://morphic.com/docs/3d-scene/export-and-use-as-a-reference ; https://morphic.com/docs/3d-scene/characters ; https://morphic.com/docs/3d-scene/continuity-checks ; https://morphic.com/resources/tools/previs-software (all read 2026-12-14)
- [verified] Morphic advises Blender users that 'Seedance reads your render for the camera, the motion and the layout, not for detail' and recommends rendering with Workbench, Blender's fastest engine. — https://morphic.com/docs/blender/blender-to-seedance (read 2026-12-14)
- [verified] Higgsfield 3D Jutsu is a browser 3D workspace driven by an LLM agent. It uses grey proxies, GLB assets and Mixamo characters, and exports MP4, a still frame or GLB. Its example prompt says nothing from the previz's grey materials, geometry or lighting is inherited. A separate Higgsfield Blender plug-in (Blender 5.1+) builds blockouts inside .blend files. — https://higgsfield.ai/blog/higgsfield-3d-jutsu (2026-09-05); https://higgsfield.ai/blog/higgsfield-blender-plugin (2026-10-28)
- [verified] Intangible runs in the browser, renders in the cloud, says it is 'not a game engine' and markets itself as a lighter alternative to Unity and Unreal for a single shot. It exports USD for Unreal hand-offs. Its claim of 'up to 10x fewer' discarded generations is an unchecked vendor claim. — https://www.intangible.ai/llms.txt ; https://www.intangible.ai/answers/lightweight-unity-alternative (updated 2026-11-23); https://www.intangible.ai/blog/frameforge-previs-pro-cine-tracer-alternatives (updated 2026-12-01)
- [verified] Autodesk launched 3D Editor + Canvas in Flow Studio, formerly Wonder Studio: users block scenes in 3D and AI video models render the final look. Neural Layer, a neural rendering stage, costs 15 credits per second. Flow Studio exports to Maya, Blender and Unreal. — https://adsknews.autodesk.com/en/news/direct-ai-3d-editor-canvas-flow-studio/ (2026-08-04); https://blogs.autodesk.com/media-and-entertainment/2026/04/28/introducing-ai-rigging-and-neural-layer-in-autodesk-flow-studio/ (2026-04-28)
- [likely] Autodesk Flow Studio is browser-based and cloud-run. — Autodesk Flow Studio product and education pages via search, e.g. https://www.autodesk.com/products/flow-studio/overview (page body not rendered directly)
- [verified] CozyClay, an open-source browser previs tool under AGPL-3.0, is built on three ^0.187.0 and React Three Fiber 9 with no physics library. Version 3.3.0 (2026-11-24) added an LLM motion writer over a deterministic engine that measures foot slide, contacts, balance and bodies inside props. It also added a reference video that hides the figure: one light mosaic frame and three heavy-blur frames in every four. It has 1.8k stars and 8,335 npm downloads from 2026-11-14 to 2026-12-13; first npm release 2026-08-11. — https://github.com/HaD0Yun/CozyClay README, CHANGELOG.md, package.json 3.3.10 (raw files read 2026-12-14); https://img.shields.io/github/stars/HaD0Yun/CozyClay.json ; https://api.npmjs.org/downloads/point/last-month/cozyclay ; https://registry.npmjs.org/cozyclay
- [verified] Blockout, an open-source Apache-2.0 desktop app on Electron and three ^0.170, ships grey-box mannequins and 194 canned motions. It exports a deterministic reference video plus depth, normal, stills, a prompt, metadata.json and a ComfyUI depth workflow. It has 256 stars. — https://github.com/wassermanproductions/blockout README and package.json 5.1.1 (read 2026-12-14); https://img.shields.io/github/stars/wassermanproductions/blockout.json
- [verified] PrevizWhiz (CHI '26, Autodesk Research) has a React+Vite and React Three Fiber front end and a Node.js back end feeding ComfyUI. It sends depth, skeleton, bounding-box and outline videos to Wan 2.1/VACE 1.3B and takes about one minute per clip on an RTX 5090. Its study had 10 participants. — https://arxiv.org/html/2602.03838v1 sections 3.7, 3.7.5, 4.1
- [verified] ComfyUI's core Load3D node outputs image, mask, normal, camera_info and a recording video. ComfyUI frontend 1.62.2 depends on three ^0.186.1 and World Labs' Spark ^2.4.0, a Gaussian-splat renderer for three.js. — https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_extras/nodes_load_3d.py ; https://github.com/Comfy-Org/ComfyUI_frontend pnpm-workspace.yaml ; https://github.com/sparkjsdev/spark README (read 2026-12-14)
- [verified] Cine Tracer 2 was built from scratch in Unreal Engine 5. It has been in Early Access since 2023-08-01 and has 34% positive of 101 Steam reviews. — https://store.steampowered.com/app/1774380 (read 2026-12-14)
- [likely] Cine Tracer has no AI video generation. — Intangible's competitor comparison https://www.intangible.ai/blog/frameforge-previs-pro-cine-tracer-alternatives (2026-12-01)
- [verified] Storyboarder's Shot Generator is built on Electron 18, three ^0.115 and react-three-fiber 4.0.12. The repository's last commit was in June 2022. — https://github.com/wonderunit/storyboarder package.json (raw); https://img.shields.io/github/last-commit/wonderunit/storyboarder.json
- [likely] Runway has no 3D editor. 3D assets enter as pre-comp images in Gen-4 References, and Runway says it integrates with studios on Unreal, Unity, Frostbite or proprietary engines. — https://academy.runwayml.com/tutorial/using-3d-assets-in-references ; https://runwayml.com/solutions/industry/gaming-interactive (read 2026-12-14)
- [verified] Cartwheel's Swing text-to-motion model generates motion 'in seconds' and outputs .fbx, .gltf, .usd, .bvh, .mb or .ma through an API or MCP. Its only shipping plug-in is for Unreal Engine 5.6; Maya, Unity and Blender are listed as 'Notify me'. Its July 2026 demo blocked a shot in Maya and fed it to Seedance 2.0 to follow 'one-to-one'. — https://getcartwheel.com/product/performance-generation ; https://getcartwheel.com/plugins ; https://getcartwheel.com/blog/neural-rendering (July 2026)
- [verified] Kling v3.0 Motion Control transfers a reference video's motion onto a character image at up to 1080p for $0.13/s on Vercel AI Gateway. Kling's technical report describes separate body, face and hand motion representations and a speed-up of more than 10x from distillation. — https://vercel.com/ai-gateway/models/kling-v3.0-motion-control/about ; https://arxiv.org/abs/2603.03160 (2026-03-03)
- [verified] ByteDance's Dreamina Clay Renderer is a Blender plug-in that renders a clay video and uploads it to Seedance 2.5 as a reference. Model files themselves are not imported. — https://dreamina.capcut.com/seedance/seedance-2-5-blender-model-workflow (read 2026-12-14)
- [verified] Previs Pro is a native Apple app (macOS, iPadOS, iOS). Its beta Video Style Grade sends flattened shots and a style prompt to an external AI service. At high strength it distorts composition and moves props. — https://digitalproduction.com/2025/11/28/from-animatic-to-art-direction-previs-pro-adds-video-styling/ (2025-11-28)
- [uncertain] No AI previz product was found running on Unreal Pixel Streaming, Unity Web, Godot or Babylon.js. Pixel Streaming runs Unreal on a server that renders every frame with its CPU/GPU and streams video to browsers. — Searches in this session; https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-pixel-streaming-in-unreal-engine
- [likely] No 3D blocking surface was found in LTX Studio. Its camera control is by presets in the app. — https://ltx.studio/blog/mastering-camera-motion-gen-space (2026-08-04); searches
- [verified] The 3D-Editor desk already stages in metres with lens_mm, the 180-degree line, the sun side and error checks. It renders depth, normal, object-mask and edge passes with its own CPU rasterizer and path tracer, and its web viewport uses three.js 0.187.0. — 3D-Editor/docs/director-desk.md:13-17,190,223-226,283 ; 3D-Editor/packages/core/src/render/aov.ts:1-15 ; 3D-Editor/apps/server/src/render/engine.ts:86 ; 3D-Editor/apps/web/package.json:23
- [verified] rideo's own earlier desk added a flat mannequin render as a reference image. It did not help storyboards: 5.6-6.9 with it on against 7.1-7.3 off. — docs/design/director-desk.md:20-25

## Open questions

- Which 3D library or runtime do Morphic's 3D Scene, Higgsfield 3D Jutsu, Intangible and Flow Studio's 3D Editor use? None of them discloses it.
- Does a reference that hides the figure (CozyClay's mosaic and blur) beat clay or colour renders on hosted models for rideo's takes, especially dialogue? No vendor has published a measurement.
- Would a text-to-motion service (e.g. Cartwheel Swing) or a canned motion library, retargeted to the desk's mannequin, give better contact and fewer review rounds than hand-written rules that turn words into poses? What would each motion cost, and how long would it take?
- Does any studio publicly run Unreal-based previz into hosted video models with measured results? Epic's 'UExAI Field Guide' tutorial could not be read because the page is JavaScript-only.
- What does Intangible's 'full 3D data of the scene' actually send to video models beyond a 2D render? The mechanism is unpublished.
- Do Gaussian-splat or world-model location plates (Spark, World Labs Marble) improve continuity between shots (rideo item 71) on the hosted models rideo uses?
