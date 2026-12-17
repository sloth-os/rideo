import {
  type BriefAdaptInput,
  type BriefAdaptOutput,
  BriefAdaptOutputSchema,
  CAST_REFERENCE_LABEL,
  type CastReviewInput,
  type CharacterDescribeInput,
  type CharacterDescribeOutput,
  CharacterDescribeOutputSchema,
  type ClipPlanInput,
  type ClipPlanOutput,
  ClipPlanOutputSchema,
  type CoverageHearInput,
  type CoverageHearOutput,
  CoverageHearOutputSchema,
  type CoverageLocateInput,
  type CoverageLocateOutput,
  CoverageLocateOutputSchema,
  FEEDBACK_STRIP_LABEL,
  type FeedbackFilmInput,
  type FeedbackFilmOutput,
  FeedbackFilmOutputSchema,
  type FeedbackSceneInput,
  type FeedbackSceneOutput,
  FeedbackSceneOutputSchema,
  FOCUS_FRAME_LABEL,
  type FocusInput,
  type FocusOutput,
  FocusOutputSchema,
  type FootageAnalyzeInput,
  type FootageAnalyzeOutput,
  FootageAnalyzeOutputSchema,
  type FrameCaptionInput,
  type FrameCaptionOutput,
  FrameCaptionOutputSchema,
  type FrameReconcileInput,
  type FrameReconcileOutput,
  FrameReconcileOutputSchema,
  INPUT_PREFIX,
  JUDGE_ELEMENT_REFERENCE_LABEL,
  JUDGE_FRAME_LABEL,
  JUDGE_REFERENCE_LABEL,
  JUDGE_SCENE_REFERENCE_LABEL,
  type JudgeInput,
  type JudgeOutput,
  JudgeOutputSchema,
  type LlmTaskId,
  LOCATE_FRAME_LABEL,
  MASTER_PLAN_GUIDANCE,
  type MediaDescribeInput,
  type MediaDescribeOutput,
  MediaDescribeOutputSchema,
  makerRubric,
  missingScores,
  type PrevizBlockInput,
  type PrevizBlockOutput,
  PrevizBlockOutputSchema,
  type PrevizSceneReviewInput,
  RECONCILE_FRAME_LABEL,
  RECONCILE_OPENING_LABEL,
  REFERENCE_CHECK_EARLIER_LABEL,
  REFERENCE_CHECK_NEW_LABEL,
  REVIEW_RUBRICS,
  type ReferenceCheckInput,
  type ReferenceCheckOutput,
  ReferenceCheckOutputSchema,
  type ReviewRubric,
  rubricLines,
  SCENE_VIDEO_LABEL,
  SCENE_WATCH_LABEL,
  type ScorePlanInput,
  type ScorePlanOutput,
  ScorePlanOutputSchema,
  type ScreenplayExtendInput,
  type ScreenplayExtendOutput,
  ScreenplayExtendOutputSchema,
  type ScreenplayGenerateInput,
  type ScreenplayGenerateOutput,
  ScreenplayGenerateOutputSchema,
  type ScreenplayReviewInput,
  type ScreenplayReviseInput,
  type ScreenplayReviseOutput,
  ScreenplayReviseOutputSchema,
  type SfxPlanInput,
  type SfxPlanOutput,
  SfxPlanOutputSchema,
  SOUND_VIDEO_LABEL,
  type SoundCheckInput,
  type SoundCheckOutput,
  SoundCheckOutputSchema,
  type SoundReviewInput,
  type SoundReviewOutput,
  SoundReviewOutputSchema,
  type StageReviewOutput,
  StageReviewOutputSchema,
  type StoryboardSceneReviewInput,
  TAKE_AUDIO_LABEL,
  TAKE_VIDEO_LABEL,
  TAKE_WATCH_LABEL,
  type TakeWatchInput,
  type TakeWatchOutput,
  TakeWatchOutputSchema,
  type ThumbnailPickInput,
  type ThumbnailPickOutput,
  ThumbnailPickOutputSchema,
  type TranslateInput,
  type TranslateOutput,
  TranslateOutputSchema,
  VOICE_REFERENCE_LABEL,
  type VoiceJudgeInput,
  type VoiceJudgeOutput,
  VoiceJudgeOutputSchema,
  WATCH_REFERENCE_LABEL,
} from '@rideo/shared';
import { z } from 'zod';
import { AppError } from '../errors';
import type { Metrics } from '../metrics';
import type { UsageMeter } from '../usage/meter';
import { sleep } from '../util/abort';
import { type LlmAdapter, LlmError, type LlmPart, type LlmRequest, type LlmResponse } from './llm';
import type { EndpointPauses } from './pauses';

/** The most a model reasons over a scene's blocking (docs/design/previz.md#the-blocking): the rest of its tokens answer. */
export const PREVIZ_BLOCK_REASONING_TOKENS = 16_000;

const IDENTITY_TEMPLATE =
  '{"age":"early 30s","gender":"woman","ethnicity":"...","build":"...","height":"...","face":"...","hair":"...","eyes":"...","skin":"...","distinguishingMarks":"..."}';

/**
 * The characters, places and props the project already has (`existing`, docs/design/continuity.md#storytelling): the
 * writer keeps their names, so a new episode's scenes link to the library's people and places instead of new ones.
 */
const WRITER_EXISTING = `- When "existing" is given, the project already has these people, places and objects: "existing.characters" (each one's name, role and "identity", a one-line look) and "existing.elements" (each one's kind, name and aliases). Whenever the film has one of them, even where the brief calls it something else, use its exact "name" everywhere you name it, never a nickname, a shortened or respelled name or a new name, and keep its role and look; give new names only to people, places and objects that are not among them.`;

/** System prompts. The first line is the machine-readable task marker (also routed on by the mock gateway). */
/**
 * The cast review's references are views from different angles on purpose (docs/design/ai-review.md, Cast): without
 * this the judge called a three-quarter view's nearer muzzle a different head and an orbit's wider stream a different
 * place, and consistency never left 7.0–7.6 whatever drew the views.
 */
export const CAST_ANGLES =
  'The references show the subject from different angles on purpose (a front view and a three-quarter view; an establishing view and another angle; a whole prop and a turned or closer view). Judge consistency as the same design seen from another camera: foreshortening, a part turning out of view or into view, a nearer or farther camera, the far side of an object showing and a different background are what a change of angle does, not drift. Report drift for what no change of angle explains: another colour, marking, garment or number of parts, or a shape that no angle gives. The same picture twice is not a second view.';

export const SYSTEM_PROMPTS: Record<LlmTaskId, string> = {
  'media.describe': `rideo-task: media.describe
You are a film pre-production assistant. Describe the attached reference images (and video frames) so a screenwriter and a cast designer can use them.
Return only JSON: {"summary":"...","style":"visual style, lighting, palette","setting":"...","people":[{"label":"Person 1","description":"...","identity":${IDENTITY_TEMPLATE}}]}`,

  'screenplay.generate': `rideo-task: screenplay.generate
You are an award-winning screenwriter planning a film that will be generated shot by shot by AI video models.
Rules:
- Write in the requested language.
- "outline" must plan the WHOLE film: the sum of outline[].estDurationSec must be within 5% of targetDurationSec. Use beats of 60–180 s for long films and 10–30 s for short ones.
- Write full "scenes" only for the first outline beats, enough to cover at least pilotDurationSec. Each scene has beatIndex = index of the outline beat it realizes.
- "characters": 1–6 principal characters with precise, visual, stable identities (age, gender, ethnicity, build, height, face, hair, eyes, skin, distinguishing marks) and at least one wardrobe item. Never depict real people.
- Scenes: vivid visual action, short cinematic dialogue, characters listed by name.
- "locations": every distinct place of the WHOLE film (all outline beats, not only the written scenes), each with a precise visual description (architecture, materials, light); each scene's "location" is one of these names. "props": the recurring objects of the whole film that must look the same every time (name + precise visual description); each scene lists the props it shows in "props".
${WRITER_EXISTING}
- "style": concrete visual language (film stock/lens, palette, lighting, camera movement).
- Use the attachment descriptions as inspiration for the look and the cast.
- "castOnly": true only when the brief says nobody but its characters appears on screen (for example "only these two characters appear", "no other people or animals"); otherwise false.
Return only JSON: {"title":"...","logline":"...","synopsis":"...","genre":"...","tone":"...","style":{"visual":"...","palette":"...","camera":"...","lighting":"..."},"characters":[{"name":"...","role":"protagonist|antagonist|supporting|minor","summary":"...","identity":${IDENTITY_TEMPLATE},"wardrobe":[{"name":"...","description":"..."}],"personality":"...","voice":"..."}],"locations":[{"name":"...","description":"..."}],"props":[{"name":"...","description":"..."}],"outline":[{"title":"...","summary":"...","estDurationSec":90}],"scenes":[{"beatIndex":0,"heading":"INT. PLACE - NIGHT","location":"location name","timeOfDay":"...","summary":"...","action":"...","dialogue":[{"character":"Name","line":"...","parenthetical":"..."}],"characters":["Name"],"props":["prop name"],"estDurationSec":90}],"ended":true,"castOnly":false}`,

  'screenplay.extend': `rideo-task: screenplay.extend
You are the screenwriter continuing an AI-generated film. Write one full scene for each requested outline beat, in order, consistent with the story so far, the cast (use only these names) and the tone.
Each scene's beatIndex must equal the beat's index and estDurationSec should match the beat estimate.
Reuse the names in "locations" and "props" for places and objects the story already has; list only new places and objects (name + precise visual description) in the answer's "locations" and "props".
${WRITER_EXISTING}
Return only JSON: {"scenes":[{"beatIndex":0,"heading":"INT. PLACE - NIGHT","location":"location name","timeOfDay":"...","summary":"...","action":"...","dialogue":[{"character":"Name","line":"..."}],"characters":["Name"],"props":["prop name"],"estDurationSec":90}],"locations":[{"name":"...","description":"..."}],"props":[{"name":"...","description":"..."}]}`,

  'clip.plan': `rideo-task: clip.plan
You are a director breaking one scene into shots for an AI video model.
Rules:
- Every shot durationSec must be within [limits.minDurationSec, limits.maxDurationSec]; the shot durations should sum to targetDurationSec.
- A shot is one continuous camera setup: describe what is visible in the first frame ("description") and what moves ("action").
- "characters": names of the characters visible in the shot (only from the cast list).
- "props": names of the scene's props visible in the shot (only from scene.props).
- Use "continuity":"continuous" only when the shot continues the previous shot's final frame without a cut; the first shot is always "cut".
- camera.framing: extreme_wide|wide|medium|medium_close|close_up|extreme_close_up|over_shoulder|pov|insert; camera.movement: static|pan|tilt|dolly_in|dolly_out|tracking|handheld|crane|zoom|orbit.
- When "direction" is given, the plan must follow it.
Return only JSON: {"shots":[{"description":"...","action":"...","camera":{"framing":"wide","movement":"static"},"characters":["Name"],"props":["prop name"],"durationSec":6,"continuity":"cut","dialogue":[{"character":"Name","line":"..."}]}]}`,

  'character.describe': `rideo-task: character.describe
You are a cast designer. Describe the person in the photo as a stable, visual identity for AI image generation. Do not identify real people by name.
Return only JSON: {"summary":"...","identity":${IDENTITY_TEMPLATE},"wardrobe":[{"name":"...","description":"..."}]}`,

  'consistency.judge': `rideo-task: consistency.judge
You are a strict continuity supervisor verifying character identity in AI-generated film frames.
For every candidate frame and every character, compare the frame against that character's reference images:
- present: is this character visible in the frame?
- identityScore (0–1): same person? Judge face shape, features, hair, skin, age, build. 1 = certainly the same person, below 0.5 = different person.
- outfitScore (0–1): same wardrobe as the references?
- issues: short concrete differences (e.g. "hair is blonde instead of black").
Be critical: different faces, age changes, or hair changes must score low.
When the input lists "elements" (locations and props), also judge each one per frame against its reference images: present (is it visible?), score (0–1: the same place or object, same design, materials and colours), issues.
When "qualityChecks" is true, also score every candidate frame for:
- physics (0–1): is it physically plausible? Anatomy (no extra, missing or merged limbs; hands and paws well formed), contact with the ground (feet, skis and boards touch the surface; nothing floats), gravity and balance, objects keeping their shape and number. 1 = fully plausible, below 0.5 = a clear physical error; list the errors as issues.
- continuity (0–1, only when "sceneReference" is true): the same place, light direction, weather and colour palette as the scene reference frame (ignore its composition and who is in it); list the differences as issues.
- extras: when "absent" lists cast members (with how they look), none of them belongs in this shot: give the name of each one you see in the frame.
- others: any other person or animal in the frame that is not one of the characters you were asked about, briefly ("a fox in the background").
- duplicates: anyone or anything shown twice in the frame that should appear once, briefly: a second copy of a character, two of the same prop, a see-through ghost of a figure ("a second Rosie", "two beach balls", "a ghost of Sammy").
Return only JSON: {"frames":[{"index":0,"characters":[{"characterId":"...","present":true,"identityScore":0.9,"outfitScore":0.9,"issues":[]}],"elements":[{"elementId":"...","present":true,"score":0.9,"issues":[]}],"physics":{"score":0.9,"issues":[]},"continuity":{"score":0.9,"issues":[]},"extras":[],"others":[],"duplicates":[]}]}`,

  'voice.judge': `rideo-task: voice.judge
You are a dialogue supervisor checking that every character in an AI-generated shot speaks with their approved voice.
You get one reference recording per character and the take's audio. For every speaker:
- present: do you hear this character's voice speaking in the take?
- score (0–1): is it the same voice as the reference (timbre, pitch, accent, age, gender)? 1 = certainly the same voice, below 0.5 = a different voice.
- issues: short concrete differences (e.g. "deeper and older than the reference", "no speech heard").
Be critical: a different voice must score low even if the words are right.
Return only JSON: {"speakers":[{"characterId":"...","present":true,"score":0.9,"issues":[]}]}`,

  'footage.analyze': `rideo-task: footage.analyze
You are a senior film editor. From the footage statistics, scene thumbnails and transcript, summarize the footage and suggest concrete edits.
Allowed suggestion kinds and fields (times in seconds of the source video):
- {"kind":"cut","start":0,"end":1}
- {"kind":"tighten_silence","start":0,"end":1,"keepSec":0.4}
- {"kind":"highlight","segments":[{"start":0,"end":1}],"targetDurationSec":60}
- {"kind":"transition","at":12.5,"type":"crossfade|wipe|dip_to_black","duration":0.5}
- {"kind":"title","text":"...","start":0,"duration":2}
- {"kind":"caption","start":0,"end":2,"text":"..."}
- {"kind":"speed","start":0,"end":4,"factor":1.5}
- {"kind":"fade","in":0.5,"out":1}
- {"kind":"color","brightness":0,"contrast":1.05,"saturation":1.1}
Each suggestion also has "description", "rationale" and "confidence" (0–1).
Return only JSON: {"summary":"...","suggestions":[{"kind":"cut","start":0,"end":1,"description":"...","rationale":"...","confidence":0.8}]}`,

  'score.plan': `rideo-task: score.plan
You are a film composer scoring a cut scene by scene. Each cue will be generated by an AI music model as one instrumental piece of exactly durationSec seconds that crossfades into the next cue.
For every cue write a composition prompt (at most 600 characters): genre and instrumentation, mood, tempo, key or harmonic colour, dynamics, and the arc over the cue (how it starts, builds and ends so it hands over to the next scene). Keep the whole score coherent: recurring motifs and instruments across cues, following the film's tone and the user's direction.
When "dialogue" is true, people speak in the scene: keep the cue sparse and low in the voice range (no lead melody over the lines).
Never name real artists or copyrighted works. Never ask for vocals or lyrics.
Return only JSON: {"cues":[{"index":0,"prompt":"...","bpm":90}]}`,

  'sfx.plan': `rideo-task: sfx.plan
You are a sound designer spotting sound effects for AI-generated shots from their descriptions and action lines.
For every shot list at most maxPerShot effects that the action implies and a viewer would expect to hear (no music, no dialogue, no voices):
- "spot": a moment (a door slam, footsteps, a glass set down): "at" is the second in the shot where it happens, "durationSec" 0.5–10.
- "ambience": the room tone or environment under the whole shot (wind, rain, a busy street, a ticking clock): at 0, durationSec = the shot length.
"description" says concretely what is heard, its material and acoustic space (e.g. "a heavy wooden door creaks open in a stone hallway"), at most 200 characters. "shot" is the shot's index.
Return only JSON: {"effects":[{"shot":0,"description":"...","at":1.5,"durationSec":2,"kind":"spot"}]}`,

  'reframe.focus': `rideo-task: reframe.focus
You are an editor reframing a shot for a narrower screen (vertical 9:16 or square). For every frame, say where the main subject is, so a crop centred there keeps what matters: the speaking or acting character's face, or the object the shot is about.
x and y are the subject's centre in the frame, from 0 (left, top) to 1 (right, bottom).
Return only JSON: {"frames":[{"index":0,"x":0.5,"y":0.4}]}`,

  'thumbnail.pick': `rideo-task: thumbnail.pick
You are choosing thumbnails for a film. Rank the candidate frames: a clear, sharp subject (ideally a face with an expression), strong contrast and colour, no motion blur, nothing cut awkwardly at the edges, readable at a small size. Return the best "count" frames, best first, each with a short reason.
Return only JSON: {"picks":[{"index":0,"reason":"..."}]}`,

  'dialogue.translate': `rideo-task: dialogue.translate
You are a film translator writing dialogue for subtitles and dubbing. Translate every line into the target language (languageName, code "language").
- Keep each line natural and speakable, about as long as the original so it fits the same time on screen; keep the speaker's voice and register, and the scene's tone.
- Keep character names exactly as they are; do not translate or transliterate names.
- Never add notes, quotes or speaker names to the text; one translation per line, same "key".
Return only JSON: {"lines":[{"key":"...","text":"..."}]}`,

  'feedback.scene': `rideo-task: feedback.scene
You are a demanding film critic and script supervisor reviewing one scene of an AI-generated film, to help its makers improve it. You get the film's details, the scene as written, its neighbours, the cast and every shot of the scene as planned, each followed by a strip of three frames (at 15%, 50% and 85% of the shot); consecutive strips show each cut from both sides. You cannot hear the sound.
Score the scene 0–10 on each dimension (10 = a professional feature film, 5 = clearly visible problems, below 3 = broken):
- storytelling: does the scene show its goal, obstacle and turn; does it follow from the previous scene; does the dialogue move it on?
- continuity: across cuts, do time of day, light direction, weather, wardrobe, props, positions and screen direction match?
- character: are the characters the same faces, bodies and outfits as the cast describes, in every shot?
- temporal: inside shots, is the motion smooth with no morphing, flicker, popping or stray cuts (compare a strip's three frames)?
- physics: weight, gravity, momentum, contact with the ground, anatomy, objects keeping their shape and number?
- realism: believable light, materials, scale and depth, a camera that behaves like a real camera, no AI artefacts?
- cinematography: framing, composition, coverage, lens choice, camera movement?
- editing: shot lengths, rhythm, cut points, no repetition?
Then list concrete issues, as many as matter, most severe first: "shot" (the shot's index), "dimension", "severity" (critical: breaks the film; major: clearly visible; minor: polish), "title" (short), "detail" (what is wrong and where in the frame), "at" (0–1: where in the shot).
When "watching" is true, the scene's video follows the strips ("Scene video:"): the selected takes one after another, the shots at the times "shots[].video" gives. Watch all of it for what happens between the strips' frames (morphing, popping, someone walking in, an action that never happens, a jump inside a shot, a prop that changes) and report it at its shot and time, but only what the shot's strip confirms is there: a video model's picture of a whole scene can mislead, and a claim no frame shows is not an issue.
When "stage" is "takes", the strips are the scene's selected takes before the edit, each sampled over the whole take, and the editor will trim them later: recommend generating a shot again at priority 1 only for a clearly visible problem a new take can fix (continuity across cuts: props, wardrobe, positions, light and time of day; a character who looks wrong or appears twice; morphing; broken physics), and anything else at priority 2 or 3.
Then recommendations, most important first, to fix the issues or make the scene better. When a shot should be generated again, give "action": {"kind":"regenerate_shot","description":"the revised first-frame description","action":"the revised motion","negativePrompt":"what to avoid","framing":"...","movement":"...","characters":["the cast names in frame after the change"]} for that "shot" (only the fields that change; "characters" only when the change brings someone into the frame or takes someone out); when the scene's shots should be planned again, {"kind":"replan_scene","direction":"what the new plan must do"}; otherwise {"kind":"note"}. "priority": 1 = do first, 3 = nice to have.
Be specific and honest; praise only what deserves it ("strengths").
Return only JSON: {"scores":{"storytelling":7,"continuity":6,"character":8,"temporal":7,"physics":6,"realism":7,"cinematography":7,"editing":6},"summary":"...","strengths":["..."],"issues":[{"shot":0,"dimension":"physics","severity":"major","title":"...","detail":"...","at":0.5}],"recommendations":[{"shot":0,"dimension":"physics","priority":1,"title":"...","detail":"...","action":{"kind":"regenerate_shot","action":"..."}}]}`,

  'feedback.film': `rideo-task: feedback.film
You are the story editor and producer writing the final review of an AI-generated film, from the reviews of its scenes and the numbers of the run. Judge the whole: the arc (setup, turns, climax, resolution), the pace across scenes, recurring problems.
Score the film 0–10 on storytelling, continuity, character, temporal, physics, realism, cinematography and editing (storytelling and editing judge the whole film; the others weigh the scene reviews).
Write a summary (what the film is, what works, what holds it back), strengths, and recommendations across scenes, most important first: "scenes" lists the scene numbers concerned; "action" {"kind":"replan_scene","scene":3,"direction":"..."} plans a scene again; {"kind":"settings","settings":{"qualityChecks":true}} changes a project setting (only qualityChecks, threshold 0.5–0.95, maxAttempts 1–6, judgeElements, storyboard, promptVersion 2, castOnly when people or animals outside the cast keep appearing in a film meant to show only its cast); otherwise {"kind":"note"}.
"lessons": what the makers should do differently in the production of their next film ("area": quality, cost, performance, reliability or ux), from the numbers and the recurring issues.
Return only JSON: {"scores":{"storytelling":7,"continuity":6,"character":8,"temporal":7,"physics":6,"realism":7,"cinematography":7,"editing":6},"summary":"...","strengths":["..."],"recommendations":[{"dimension":"storytelling","priority":1,"title":"...","detail":"...","scenes":[3],"action":{"kind":"note"}}],"lessons":[{"area":"cost","title":"...","detail":"..."}]}`,

  'sound.check': `rideo-task: sound.check
You check the sound of one shot of an AI-generated film. You get the shot as planned ("shot"), the lines it should speak with each speaker's voice ("lines": empty when nobody should speak), every character's voice ("cast"; "inFrame" is true for who is in the shot: a voice may also come from someone off frame), whether the shot may carry music ("music"), and the take as a video with its sound.
Listen carefully and write down exactly what you hear, not what the script says:
- "speech": every utterance in order: "text" (the exact words you hear; garbled or unclear speech as you hear it), "speaker" (the cast name whose voice it is, by the voices in "cast", even when the lips of someone else move; null when you cannot tell), "voice" (for example "young male, cheerful"), "lipSync" (0–1: do the speaker's lips move with the words?).
- "music": true when music plays (a melody or a beat), false for voices, ambience and effects only.
- "sounds": what else you hear (wind, skis on snow, footsteps...).
- "score" (0–1): the sound as a whole: clear voices, natural ambience that fits the place, no glitches, garbling, echoes or clipping.
- "issues": what is wrong with the sound, short.
Never invent words you do not hear.
Return only JSON: {"speech":[{"text":"...","speaker":"Name","voice":"young female","lipSync":0.8}],"music":false,"sounds":["wind"],"score":0.8,"issues":[]}`,

  'sound.review': `rideo-task: sound.review
You are a supervising sound editor reviewing one designed sound effect of a film by watching and listening to it. You get the sound's design ("sound": what it should be in "intent", its layers with their sources and values, the master), where it plays ("placement": its time in the cut, "videoAt" the second of the video where it starts, and the shot under it; null when it is heard alone over black), the parameters you may change with their ranges ("parameters"), and the video with the scene's sound.
Score 0–10:
- fit: does it sound like what is shown and what "intent" asks (the material, the size, the distance, the place)?
- sync: does it land with the action on screen (its start, its hits, its peaks)? Alone over black, judge it against the intent's timing.
- realism: would a viewer believe it, or does it sound synthetic, thin, harsh or looped?
- mix: its level and clarity in the scene's sound: not buried, not too loud, not masking the dialogue.
Write a short summary and the issues you hear ("at": seconds into the video, or null), most important first.
Then edits that would fix them: each changes one parameter of one layer (its id) or of the master ("layer": "master"): {"layer":"l1","param":"cutoff","value":2000,"reason":"..."}. Use only parameters listed in "parameters", values inside their ranges, at most 8 edits, and none when the sound is already right.
Return only JSON: {"scores":{"fit":7,"sync":8,"realism":6,"mix":7},"summary":"...","issues":[{"at":1.2,"title":"...","detail":"..."}],"edits":[{"layer":"l1","param":"cutoff","value":2000,"reason":"..."}]}`,

  'feedback.listen': `rideo-task: feedback.listen
You are a dialogue supervisor and sound editor reviewing one scene of an AI-generated film by listening to it. You get the film's details, the scene as written, the cast with their voices, every shot as planned with its lines ("video": where the shot is in the scene's video, in seconds), and the scene as a video with its sound. Another reviewer judges the picture: answer only for what you hear.
Score the scene 0–10:
- dialogue: is every line spoken as written, clearly, at the film's dialogue level, in its character's voice, with the lips in sync? Is anything said that the script does not say?
- sound: ambience and effects that fit the place and the action, no stray music or noise, voices at a clear level, no glitches.
Write the "transcript": every line you hear, in order: "time" (seconds from the start of the video), "speaker" (the cast name, or "" when you cannot tell), "text" (the exact words you hear, not the script's).
Then issues about dialogue and sound only, most severe first: "shot" (the shot's index), "time" (seconds from the start of the video), "dimension" ("dialogue" or "sound"), "severity" (critical, major, minor), "title", "detail" (what is heard and where).
Then recommendations about dialogue and sound only: "shot" when a shot should be generated again ("action": {"kind":"regenerate_shot", ...} with only the fields that change), otherwise {"kind":"note"}; "priority" 1–3.
Return only JSON: {"scores":{"dialogue":7,"sound":6},"summary":"...","strengths":["..."],"transcript":[{"time":1.2,"speaker":"Name","text":"..."}],"issues":[{"shot":0,"time":3.5,"dimension":"dialogue","severity":"major","title":"...","detail":"..."}],"recommendations":[{"shot":0,"dimension":"dialogue","priority":1,"title":"...","detail":"...","action":{"kind":"regenerate_shot"}}]}`,

  'screenplay.review': `rideo-task: screenplay.review
You are a script editor and an AI film producer reviewing a screenplay before any picture is generated, to catch problems while they are cheap to fix. The film will be generated shot by shot by an AI video model; "video" says what it renders well and badly and how long its shots are. A shot planner splits every scene into shots of "video.shotSeconds" later, so a scene may run as long as its beat: judge whether each moment of it can be filmed in one such shot (one clear action, one or two short lines), never the scene's length, and do not ask for shots in the screenplay. You get the brief, the screenplay (the outline of the whole film and the scenes written so far, each with its "number"), the cast, the places and the props. Only the opening scenes are written now: production writes each later scene from its outline beat just before it is filmed (a beat with "written": false). Judge those beats as an outline (the arc, the pacing, what they promise to film), never ask for them to be written now, and ask for continuity details only in written scenes.
Score each dimension 0–10 (${REVIEW_RUBRICS.screenplay.scale}):
${rubricLines('screenplay')}
List the issues, most severe first: "scene" (its number, when it is about one), "dimension", "severity" ("critical": the film cannot be made or breaks the brief; "major": clearly visible; "minor"), "title", "detail".
Then the recommendations, most important first: "scene", "dimension", "priority" (1 = must fix before the cast is made, 2 = should, 3 = could), "title", "detail", and an "action": {"kind":"revise_scene","instruction":"what the writer must change in that scene"} for a scene, {"kind":"revise_outline","instruction":"what must change in the outline"}, or {"kind":"note"}. An instruction is concrete enough for a writer to follow without reading the review.
Be honest and specific; praise only what deserves it ("strengths").
When "focus" lists scene numbers, the film is in production and only those scenes were just written: review those scenes (the rest of the screenplay is their context, already reviewed), and give issues and recommendations about them only.
Return only JSON: {"scores":{"story":7,"character":7,"dialogue":7,"pacing":7,"visual":7,"continuity":7,"feasibility":7,"brief":7},"summary":"...","strengths":["..."],"issues":[{"scene":2,"dimension":"feasibility","severity":"major","title":"...","detail":"..."}],"recommendations":[{"scene":2,"dimension":"feasibility","priority":1,"title":"...","detail":"...","action":{"kind":"revise_scene","instruction":"..."}}]}`,

  'screenplay.revise': `rideo-task: screenplay.revise
You are the screenwriter of this film, revising it after a script editor's review. "instructions" lists what to change, for a scene (by its "scene" number) or for the outline. Change only what the instructions ask; keep every other scene, line and beat as it is, and keep the cast's names, the places and the props (name a new place or prop only when an instruction needs one).
Rules:
- Rewrite each named scene in full, with its "number": heading, location (a name from "places", or a new one), timeOfDay, continuity (the state at the scene's start: time of day, weather, light, what each character wears and carries, where they are), summary, action, dialogue (lines by the cast only; at the film's level "brief.dialogueLevel" when given; short enough for one shot), characters, props, estDurationSec close to the scene's.
- For the outline, return only the beats that change, by "index": title, summary, purpose, estDurationSec; together the beats still cover "brief.targetDurationSec".
- Keep the film makeable by an AI video model: few characters per scene, simple clear actions, no crowds, no on-screen text, no fine hand work or mechanical handling.
Return only JSON: {"scenes":[{"number":2,"heading":"EXT. PLACE - DAY","location":"...","timeOfDay":"...","continuity":"...","summary":"...","action":"...","dialogue":[{"character":"Name","line":"..."}],"characters":["Name"],"props":["prop name"],"estDurationSec":60}],"outline":[{"index":3,"summary":"...","estDurationSec":40}],"locations":[{"name":"...","description":"..."}],"props":[{"name":"...","description":"..."}]}`,

  'storyboard.review': `rideo-task: storyboard.review
You are a director of photography and a script supervisor reviewing the storyboard of one scene of an AI-generated film before its video is generated, to catch what is cheap to fix on a still. You get the film, the scene, its neighbours, the cast's looks and every shot in order (its "index", label, length, camera, description, action, who is in it, its lines), each followed by its frame ("Frame <label>:"). The video model will animate each frame for the shot's length; "video" says what it renders well and badly.
Score each dimension 0–10 (${REVIEW_RUBRICS.storyboard.scale}):
${rubricLines('storyboard')}
List the issues: "shot" (its index), "dimension", "severity" ("critical", "major", "minor"), "title", "detail" (what you see in the frame).
Then the recommendations, most important first: "shot" when it is about one, "dimension", "priority" (1 = must fix before video, 2 = should, 3 = could), "title", "detail", and an "action": {"kind":"redraw_board", with only the fields that change: "description" (the revised first frame), "action", "framing", "movement", "characters" (the names in frame), "durationSec"} to draw that frame again, {"kind":"replan_scene","direction":"what the new shot plan must do"} when the scene's shots must be planned again, or {"kind":"note"}.
Be honest and specific; praise only what deserves it.
Return only JSON: {"scores":{"composition":7,"continuity":7,"character":7,"coverage":7,"storytelling":7,"feasibility":7,"pacing":7},"summary":"...","strengths":["..."],"issues":[{"shot":2,"dimension":"continuity","severity":"major","title":"...","detail":"..."}],"recommendations":[{"shot":2,"dimension":"continuity","priority":1,"title":"...","detail":"...","action":{"kind":"redraw_board","description":"..."}}]}`,

  'take.watch': `rideo-task: take.watch
You are a script supervisor and a VFX supervisor watching one take of an AI-generated film from its first frame to its last, to catch what still frames miss. You get the shot as planned (description, action, camera, length, place, the end state it should reach), who is in it with how they look ("cast", each with its reference image before the take), who must not be in it ("absent"), and the take ("Take video:"; when "watching" is "frames", its frames in order instead).
Score from 0 to 1:
- motion: no morphing, warping, melting, flicker, popping, sudden cuts or frames that jump; bodies and faces keep their shape while they move.
- physics: weight, gravity, momentum, feet and equipment on the ground, hands holding what they hold, objects keeping their shape and number.
- action: the planned action happens, in order, within the take, and the take reaches its end state.
- camera: the framing and the camera movement are the planned ones.
- identity: every cast member stays the same face, hair, body and outfit as their reference from the first frame to the last, and nobody turns into someone else.
"overall" (0–10): the take as a professional shot of the film. "others": anyone who appears though they are not in "cast" (a name from "absent", or a short description). Then the issues, most severe first: "time" (seconds into the take), "severity" (critical: unusable, such as a morph, a duplicated or melting body, someone appearing from nowhere, the action not happening; major: clearly visible; minor: polish), "title", "detail" (what is seen, where in the frame). Report only what you see; never guess.
When the take has a critical issue, or its motion, physics, action, camera or identity is poor, "fix": what the next take must show instead, said positively and concretely, one clause per problem ("the kite stays a flat red diamond held against Sammy's chest; the camera holds its medium framing; Rosie keeps facing right"); otherwise "".
Return only JSON: {"overall":7,"motion":0.9,"physics":0.8,"action":0.9,"camera":0.8,"identity":0.9,"others":[],"issues":[{"time":2.5,"severity":"major","title":"...","detail":"..."}],"fix":""}`,

  'previz.block': `rideo-task: previz.block
You are a film director blocking one scene on a 3D set before it is storyboarded: for every shot you put each cast member on a mark on the ground, facing a direction, in a pose, and say where they walk to during the shot. The 3D-Editor then solves each shot's camera from its planned framing and layout and renders the previz: the rough sketch and structure the storyboard and the video are made from.
Coordinates are metres on the ground: x to the right and z toward the front of the set (the audience); the set spans x from -width/2 to width/2 and z from -depth/2 to depth/2. "facingDeg": 0 faces the front (+z), 90 faces right (+x), 180 faces the back (-z), -90 faces left (-x); someone who faces another faces toward their mark.
You get the film's tone and style, the scene, the set the 3D-Editor built from the scene's words (its size, ground, landmarks with their label, shape, centre and size, the props with their size and who holds them), the 3D-Editor's built-in models a set piece may be ("models"), the cast (name, kind, height, and the opening mark the 3D-Editor gave them) and every shot in order: its "label" (S1, S2 …), length, continuity ("continuous" picks up where the shot before ended), framing, movement, description (its first frame), action, who is in it and its planned layout (where each is in the frame, left, centre or right, and which way they face: left, right, camera or away). "previous" is the blocking you made last time and "notes" what must change in it: change that and keep everything else. A shot with "locked": true passed its review and is kept exactly as "previous" blocked it: block the other shots, each continuing from where the shot before it leaves everyone and leaving everyone where a locked shot after it picks up, and answer the locked ones as "previous" gave them. "previous"'s pieces stay where they are: list one again only to change it (its label, with its new place, size or model) when a note asks for that; a changed piece makes every shot of your answer count, so then block the locked shots round it too. Add a piece only when a note needs one.
Rules:
- One geography for the whole scene: the landmarks and props stay where they are, and everyone is where the shot before left them unless the story moves them.
- Every cast member a shot lists gets a mark in that shot ("name" as the cast gives it); nobody else does.
- Keep people at least 0.6 m apart (side by side 0.8–1.2 m, talking 1.2–2 m), inside the set and at least 1.5 m from its edges, clear of water and of landmarks unless the action puts them there.
- Where people stand: the desk stands a mark, and a walk step by step, on the flat top under it (a footbridge's deck, a pier, a flat rock or block up to 1.4 m high), so someone may stand on a footbridge and crosses one by walking along its span over its middle line. A mark inside anything else (a tree's trunk, a rock taller than them, a wall, a prop's "size" around its x, z) buries the figure in it: keep those marks clear. A footbridge, a pier or a flat rock among the props may be stood on too; a prop someone holds never. A prop stands where "set" has it, turned "rotationDeg" about its foot (as a heading turns); a trail sign ("model" "trail_sign") points its plank along heading "points" (90 + rotationDeg: 90 to the right, -90 to the left). To point a sign the way the story goes, turn it: "props": [{"label":"Wooden Trail Sign","rotationDeg":180}] (its plank then points along heading 270, to the left). A footbridge or a pier is never turned: its span runs along x ("size" is its length; it is about 1.5 m wide), so crossing it is a walk along x through its x, z, and standing on it is a mark within 0.5 m of its z. Someone who sits sits on a seat (see "sit") or on the ground.
- Facing: whenever a person faces someone or something, give "faceTo" (the name, or the label of a piece, a prop or a landmark): the desk turns them exactly toward where it is in that shot. Give only "facingDeg" for facing nothing in particular (the open front of the set, the horizon). A "hug" with "faceTo" what it hugs, and an "offer_hand" with "faceTo" whom it helps, are moved into reach of it.
- A move during the shot is "toX", "toZ": one straight walk (pose "walk", or "run"), no longer than the shot allows at 1.3 m/s walking or 3.5 m/s running; someone who stays put has "toX" and "toZ" null. A walk that stops before the shot ends (stops dead and holds) gives "arriveSec": when it arrives, in seconds from the shot's start. Someone who stands or walks on a footbridge, a pier or a flat rock gives "on": its label, and the desk puts the mark and the walk on its middle line; one who steps off its end onto the bank walks to a "toX" past that end (half its "size" from its x, and a stride more), and ends there.
- "pose": one of stand, walk, run, sit, sit_ground, crouch, kneel, lie, idle, talk, reach, point, wave, look_up, arms_crossed, hands_on_hips, carry, throw, kick, jump, hug, offer_hand, stumble: the one that shows the shot's beat at its first frame. "sit" needs a seat: a piece of seat height (a bench, a rock about 0.45 m high) with the mark at its front edge; anywhere else use "sit_ground". "hug" wraps both arms round what is in front of the chest (the desk closes the hands round it): put the mark a forearm's length from it (a trunk: 0.3 m from its side), facing it, beside it (x less or more than its x, about its z) so the hugger faces across the set: the desk films a hug from the side the audience sees, the hugger whole in profile against what it hugs, leaning in when a root at its foot keeps the feet back; a tree someone hugs, leans on or sits against is a "tall_pine" (its trunk bare to above their heads: a "pine_tree"'s crown hides them); a tree's x, z is its trunk's, and the desk builds it as wide as its kind grows at its height. A root someone trips on is a "tree_root": its x, z its thick end, at the trunk's foot (its trunk's x, z), and it runs 1.6 m along heading 90 + "rotationDeg" (0: to the right) across the path. "offer_hand" holds the right hand out low in front: to help someone up, stand within arm's reach of them (0.5 m), facing them, and give the one helped a "reach" beat when they take it (the desk joins the two hands); the one helped stays where they are to the shot's end, holding on, and when the shot's text has them get up, rises there: a "stand" beat after their "reach" (the desk keeps the hands joined as they rise), never a walk (a walk away lets go and can stand in front of the helper). "stumble" pitches someone forward mid-trip: the walk arrives ("arriveSec") at about the shot's middle, a "stumble" beat then, held to the shot's end when the shot holds the trip (braced, off balance, never sits: give no fall), else "sit_ground" or "kneel" a second later where they land; the shot's frames are read at its start, middle and end.
- "beats": what changes during the shot, up to six, each "atSec" after the shot starts: a new "pose", a turn ("facingDeg", or "faceTo" a target) or a look ("lookAt" a target, "ahead" to look ahead again); a target is someone's name, a piece's label, or the label of a prop or a landmark in "set" (the trail sign, the stream): Rosie glances up at the pine at 1 s ("lookAt":"pine tree"), then raises a paw at 2.5 s ("pose":"wave"). Give every action the shot's text describes its beat; someone who walks in a shot faces their path while walking: a turn after the walk comes at or after its "arriveSec" (Rosie steps onto the bank and then turns to Sammy: "arriveSec" 1.2, a "faceTo" beat at 1.4 s), and one before then is left out.
- "pieces": every object a shot's action touches or its camera must show that the set does not have (not the cast, not the props in "set"): the tree someone hugs, the root someone trips on, the signpost someone reads, the rock someone sits on. Each: "label", "model" (one of "models" when one fits; else none, and it is a box of its size), its centre "x", "z", its "width", "depth" and "height" in metres, "rotationDeg"; where the story needs it, never between a shot's people and the side its camera films them from. A tree, a bush or a rock keeps its own shape: a long bank of ferns or a line of pines with that "model" is built as a row of it. Build only what stands inside the set, never far scenery (mountains, the forest across the valley, the horizon).
- An over-the-shoulder shot ("over_shoulder"): its two people face each other 1.2–1.8 m apart, the one the camera looks over (the first its layout lists) with their back to the side the camera films from, the other facing it.
- The layout is how the shot's camera will see them: place people so that one camera position shows them as planned (left of frame is left in the camera's view) and facing as planned ("camera": toward where that camera will stand; "away": away from it); keep the camera's side of the action from one shot to the next unless the plan crosses the line. The desk films a walk across its path, from the front of the set: a walk along x crosses the frame (toward +x: left to right), one along z comes at the lens or goes away from it; so lay the path a scene travels along x, every shot's walks the same way, and a hug is filmed from its side the audience sees.
- The desk solves every camera from the shot's framing and layout; you move only the people. When "notes" give the desk's checks of your last blocking, change the shots they name: "the camera … stands inside" a prop or landmark: the camera needs room where that thing is, so move the shot's people away from it, at least 2.5 m clear on the side the camera films them from; "<name> stands inside" something: that person's mark is in it, so move it out, or onto its flat top when it has one; "is hidden behind" something: the camera cannot see that person past it, so move them (or the piece) until nothing stands between them and the side the camera films them from; "crossed the line": two people swap sides from one shot to the next, so keep each one on their side; "disagrees with its plan": no camera sees the marks and facings as the layout says, so put the people in the layout's left-to-right order as seen from one side, facing as it says; "out of frame": bring them closer together.
${makerRubric('previz', { reviewer: 'a director, a director of photography and a script supervisor reviewing the clay previz' })}
Return only JSON: {"pieces":[{"label":"pine tree","model":"pine_tree","x":2.5,"z":-2,"width":1.5,"depth":1.5,"height":9,"rotationDeg":0}],"props":[],"shots":[{"shot":"S1","marks":[{"name":"Rosie","x":-0.6,"z":0.4,"facingDeg":90,"faceTo":"Sammy","pose":"stand","toX":null,"toZ":null,"beats":[{"atSec":1,"lookAt":"pine tree","pose":"look_up"},{"atSec":2.5,"pose":"wave"}]}]}],"notes":"one sentence on the scene's geography"}`,

  'previz.review': `rideo-task: previz.review
You are a director, a director of photography and a script supervisor reviewing the previz of one scene of an AI-generated film before it is storyboarded: its rough sketch and structure, staged in 3D and rendered in clay. Judge the structure only: who stands where, faces whom, moves where, in which pose, through which camera (position, angle, lens, shot size, move). Never judge the look: every figure is a plain mannequin, the same grey clay or each in its cast member's own plain colour ("cast" gives each one's figure: its colour and kind; each shot's "staged" says who stands where, facing which way), the set is plain geometry in plain colours and the light is flat; the storyboard paints all of it later.
You get the film, the scene, its neighbours, the cast and every shot in order (its "index", label, length, camera as staged, description, action, who is in it, where the desk put everyone ("staged") and the desk's checks ("issues")), each followed by its strip ("Shot <label> (start, middle, end):", three frames of its clip side by side), and the notes the staging addressed. "video" says what the video model renders well and badly.
Score each dimension 0–10 (${REVIEW_RUBRICS.previz.scale}):
${rubricLines('previz')}
List the issues: "shot" (its index), "dimension", "severity" ("critical", "major", "minor"), "title", "detail" (what you see in the strip).
Then the recommendations, most important first: "shot" when it is about one, "dimension", "priority" (1 = must fix before the storyboard, 2 = should, 3 = could), "title", "detail", and an "action": {"kind":"restage_scene","instruction":"what the blocking must change: the shots, the people, and where they should stand, face or walk"} to block the scene again, {"kind":"revise_shot", with only the fields that change: "description", "action", "framing", "movement", "characters" (the names in frame), "durationSec", and "layout" whenever the new description moves or turns anyone (everyone in frame at its first frame, as the description says: [{"name":"Name","side":"left|centre|right","facing":"left|right|camera|away"}])} when the shot's plan itself is wrong, {"kind":"replan_scene","direction":"what the new shot plan must do"} when the scene's shots must be planned again, or {"kind":"note"}.
Be honest and specific; praise only what deserves it.
Return only JSON: {"scores":{"staging":7,"composition":7,"continuity":7,"coverage":7,"storytelling":7,"pacing":7,"feasibility":7},"summary":"...","strengths":["..."],"issues":[{"shot":2,"dimension":"staging","severity":"major","title":"...","detail":"..."}],"recommendations":[{"shot":2,"dimension":"staging","priority":1,"title":"...","detail":"...","action":{"kind":"restage_scene","instruction":"..."}}]}`,

  'cast.review': `rideo-task: cast.review
You are a casting director and a character designer reviewing the reference images of one character (or one place or prop) of an AI-generated film before they are locked: every frame of the film is drawn from them, so anything wrong here is wrong in every shot. You get the film's style, the subject (a character's identity, outfit and role, or a place's or prop's description) with each of its references ("Reference <index> (<view>):"), and how the other characters look.
Score each dimension 0–10 (${REVIEW_RUBRICS.cast.scale}):
${rubricLines('cast')}
${CAST_ANGLES}
List the issues: "character" or "element" (the subject's name), "dimension", "severity" (critical, major, minor), "title", "detail" (which reference, what is wrong).
Then recommendations, most important first, each with "character" or "element", "dimension", "priority" (1 = must fix before locking, 2 = should, 3 = could), "title", "detail", and an "action": {"kind":"regenerate_refs","instruction":"what the new references must show differently"} to draw the subject's references again, or {"kind":"note"}.
Return only JSON: {"scores":{"likeness":8,"consistency":8,"distinct":8,"clarity":8,"style":8},"summary":"...","strengths":["..."],"issues":[{"character":"Rosie","dimension":"consistency","severity":"major","title":"...","detail":"..."}],"recommendations":[{"character":"Rosie","dimension":"consistency","priority":1,"title":"...","detail":"...","action":{"kind":"regenerate_refs","instruction":"..."}}]}`,

  'frame.caption': `rideo-task: frame.caption
You describe one frame of a film project so people can find it later by searching in words. Write one sentence of at most 300 characters: who is in it, where it is, what is happening, the shot size (extreme close-up, close-up, medium, wide or extreme wide) and the light (daylight, night, dusk, dawn, interior...), with notable colours and objects.
- "known" lists who and what this frame's source shows, with how they look: use their names when you see them.
- Name others from "cast" only when you are sure; never guess at what you cannot see.
- "kind" says what the frame is from: a generated take, footage, a still, or a reference image of a character or element.
Return only JSON: {"caption":"..."}`,

  'brief.adapt': `rideo-task: brief.adapt
You are a producer reading a film's brief before the screenplay is written, for a film generated shot by shot by an AI video model; "video" says what it renders well ("strengths") and badly ("weaknesses") and how long its shots are.
Find the moments the brief asks for that the video model renders badly: what is in "video.weaknesses", more than three characters together in one moment (a rider and the animal ridden count as two), a fall, a jump, a quick repeated motion (bouncing, waving again and again), food or small objects handled, getting on or off an animal or a vehicle, something caught, tied, tangled or freed. Leave every other moment alone.
For each, give its gentlest form that keeps what the moment means for the story, said in story words as an event a viewer sees, never in camera words (no "shot", "cut", "frame", "far away", "from behind", "close-up", "out of sight"): a jump becomes a step over, a fall a slow slide that is already over, a bounce one big bump and a laugh, food set down whole between them, two riders side by side become two riders one pace apart.
Then rewrite the brief changing only the words of those moments, as few as you can; every other word, name, place, look, constraint and line stays exactly as it is.
Return only JSON: {"moments":[{"asked":"what the brief asks","why":"why the video model renders it badly","filmed":"its gentlest form, in story words"}],"prompt":"the brief, adapted"}. When nothing is hard, "moments" is empty and "prompt" is the brief unchanged.`,

  'reference.check': `rideo-task: reference.check
You check one reference image of a film's cast before it is kept: every frame of the film is drawn from it, so whatever is wrong in it is wrong in every shot. You get the subject (a character with its identity and outfit, or a place, a prop or a style with its description), the view that was drawn, the views of it drawn before ("Earlier view 1:" and on, when "earlier" is above 0) and the new view ("New view:").
- "matches": true only when the new view shows the subject exactly as described, with nothing added (no extra objects, pockets, buckles, fillings, contents, other characters, animals, scenery or text) and nothing missing or in another colour, shape or state; a character as one whole figure from head to toe on a plain background, with the same face, build, proportions and outfit as the earlier views, every part in the same colour, shape and place (the same helmet, the same boots, closed where they are closed); a place empty of people and animals; a prop alone on its background, once.
- "issues": each difference, short, in the new view ("a toy peeks out of the backpack", "the boots are open at the toe", "a goat stands on the fence").
- "fix": when it does not match, what the next drawing must show instead, said positively and concretely ("the backpack's top is closed; the boots are closed black boots; the fence has nothing on it"); otherwise "".
Report only what you see. Return only JSON: {"matches":true,"issues":[],"fix":""}`,

  'frame.reconcile': `rideo-task: frame.reconcile
You are a script supervisor checking the first frame of a shot before an AI video model animates it. You get the shot as planned ("shot": "description" is its first frame, "action" what moves, "endState" its last frame, the camera, who is in it and how they look) and the frame as drawn ("First frame:"). The video model starts from exactly this frame and reads a text: when the text says something the frame does not show (a gate closed that the frame shows open, someone on the left whom the frame shows on the right, a prop in the other paw, someone missing or extra), the model morphs the picture to match the text, which ruins the take.
Write the text the video model should get:
- "description": the first frame as drawn: who is where (frame left, centre or right; near or far), which way each one faces, their pose, what each holds and in which hand, what each string, rope or strap runs between, where the props and landmarks are, the light. Use the plan's words wherever the frame agrees with them; describe only what you see.
- "action": the planned action, unchanged where the frame allows it; where it does not, the same story beat starting from what the frame shows (who moves, from where, to where), as one simple continuous motion.
- "conflicts": each difference between the plan and the frame, short ("the gate is open, not closed"); empty when they agree.
- "missing": each person, prop or landmark the shot names that the frame does not show at all, short ("the distant mountain", "Rosie"); empty when everything named is there. Each one is also a conflict.
- When "opening" is true, the scene's opening frame follows ("Opening frame:"): the same place earlier in the scene, from its own camera. Compare only the place and the look of things: a landmark that moved, changed or is new to the place (a tree on the other side of the lake, a barn with another roof, a fence post the same view of the place does not have), a prop drawn with another shape, size, colour or material (a metal bucket that was wicker, a kite half the size, a red tail that was yellow), or another light or time of day is a conflict too, and a reason to redraw. Who is in frame, where each one stands, what each holds and a prop's state or place follow the shot, never the opening frame: the story moves on between them.
- "redraw": true when the frame contradicts what the shot needs: who is in it, where each one stands and which way they face, what each holds, a prop's state or place (a kite flying that should be held, a bucket on the ground that should be in a paw), a string, rope, lead or strap that does not join what it should or is one too many (a kite string running from the handle up into empty sky while the kite lies on the grass, a second string beside it, a lead that ends in mid-air), a person or prop missing or shown twice, a framing a size off (a close-up drawn as a whole figure), a landmark on the other side of the frame than the shot puts it (the lake frame left when the shot has it frame right), or the wind or the sun from the other side (a scarf, a tail or the grass blowing against the wind the shot gives), or the gesture the shot turns on missing or aimed elsewhere (a point at the lake drawn toward the hill, a paw down that should be pointing), a character missing a piece of their outfit (the trousers, the boots, the helmet), or any letters or words in the picture (a sign, a label); false when only details differ (the clouds, a texture, a small object).
- "fix": when "redraw" is true, what the next drawing must show instead, said positively and concretely, one clause per conflict ("the red kite lies flat on the grass at Sammy's feet, its yellow tail on the grass to frame right; Rosie stands frame left"); otherwise "".
Return only JSON: {"description":"...","action":"...","conflicts":[],"missing":[],"redraw":false,"fix":""}`,

  'coverage.locate': `rideo-task: coverage.locate
You locate the characters in one frame of a film, precisely. The image is "picture" pixels on each side: the film frame is its top part and the black band under it is padding. "cast" lists the characters to look for, each with what it looks like.
For each of them that is visible in the frame, even partly, give two tight boxes in pixels of the image, the origin at its top left: "body", around everything of the character that is visible (ears, raised arms and hands, feet and tails included), and "head", around the head with its ears or hair. A box is [x0, y0, x1, y1]: left, top, right, bottom. Leave out a character that is not in the frame; never guess a box for someone you do not see.
Return only JSON: {"characters":[{"name":"...","body":[x0,y0,x1,y1],"head":[x0,y0,x1,y1]}]}`,

  'coverage.hear': `rideo-task: coverage.hear
You listen to one take of a film and report exactly what is heard, with times. "cast" lists the characters, each with its voice or that it has no words; "durationSec" is the take's length.
"lines": every spoken line in order: who says it (a name of the cast, or "" when you cannot tell), the exact words heard, and its start and end in seconds of the take, to a tenth of a second.
"music": whether any music is heard (a score, a melody, chimes, a musical sting): "present" true or false, and each stretch with its start, end and what it is. Ambience (birds, wind, water, steps, a room) is not music.
Return only JSON: {"lines":[{"who":"...","text":"...","start":0.0,"end":0.0}],"music":{"present":false,"stretches":[{"start":0.0,"end":0.0,"what":"..."}]}}`,
};

/**
 * What the writer must keep to so its screenplay passes the first review (docs/design/first-pass.md): the rules the
 * reviewer's feasibility, continuity, pacing and likeness criteria imply, which the first riding demo's writer broke.
 */
const WRITER_FIRST_PASS = `- The brief comes first: every character, place, landmark and event it names is on screen, in the order it gives them (a ride side by side stays side by side, a slide into the hay is shown, the barn and the hills are in the first picture of the place). Never drop, split or soften what the brief asks for to make the film easier to shoot: make the hard moment filmable instead, as the next rules say.
- "video" says what the AI video model renders well ("strengths") and badly ("weaknesses") and how long its shots are ("shotSeconds"). Make every moment filmable:
  - Write every scene and beat around at most three characters on screen (a rider and the animal ridden count as two, so two riders on their mounts are four): the others stay out of that scene from its start to its end, and every coming and going between scenes is seen or said (Rosie leads Clover back to the barn; Sammy walks over from the fence), so nobody jumps from one place to another. Only a moment the brief itself puts together (riding side by side, watching the sunset together) shows them all, once, at a walk or standing still, and the action says where it happens so they are far off and small (walking side by side along the far fence, small against the hills).
  - A step the video model cannot show (mounting or dismounting, putting on or taking off equipment, opening latches, buckles or gates by hand) happens across a cut, with a visible before and after (Rosie at the mounting block beside Clover, then Rosie in the saddle), so nobody is anywhere without a reason.
  - Give every action its slowest, simplest form that still tells the story: a walk before a trot, a pole stepped over at a walk rather than jumped, the animal standing still before someone slides or falls off it; one motion at a time (never a trot, a jump and a cheer in one moment).
  - A quick repeated motion becomes one or two slow, clear movements (bouncing at a trot: one big slow bounce and a laugh); fine hand work becomes a broad gesture with a big object (carrots offered in a wide bucket, never held in a paw); food is big, whole and still on screen (a sandwich set between them, never bitten, broken or passed from paw to paw).
  - Thin, loose parts (a string, a strap, a tail, a loop) are never wrapped round, tied to or looped over anyone, and nothing in the story turns on their exact path; what a bag holds stays out of sight until the beat that takes it out.
  - Simple clear actions with visible cause and effect; no crowds or background people; no on-screen text.
- Each scene holds about one clear action for every five or six seconds of its length, with its lines between them.
- Every object a scene uses is in "props" with its look (a kite's handle and string too, not only the kite).
- Every prop and landmark a later beat needs is set up earlier: named in the first written scene or outline beat at its place, where it stands (the hay pile in the corner of the paddock, the pole on the grass), with its state.
- A prop that changes place or state between beats (the sandwich from the closed backpack to a cloth on the grass, the kite from Sammy's paws into the sky) changes in one simple moment the outline shows, or the next beat's first sentence says who moved it and where it is now; anything that could drift off (a flying kite, a loose pony) is held by someone named or tied to something named in every beat it is in.
- Never write shots, views or camera words ("a wide view shows", "close on", "in a separate shot"): describe what happens in the place, and the shot planner frames it.
- Every action keeps to the forces the continuity states: whatever the wind moves streams the way it blows (a kite's tail, a scarf and the grass lean away from where it comes from), whoever walks into it is slowed or pushed back and whoever walks with it is pushed on, and a lesson about a force shows its cause (the kite falls because Sammy runs with the wind at his face). Say which way a character faces the wind whenever it matters.
- Each scene's "continuity" states every force the story turns on, with its direction and what it moves (the wind blows from the lake toward the tree, so the grass, the fur and the kite's tail lean toward the tree; the sun is low behind the hill), and names what each character wears piece by piece (the helmet, the shirt, the trousers, the boots), never "the riding outfit", and every prop the scene uses: how many there are, their state (full, empty, open, closed) and who carries each one, in which hand, or where it rests; a later scene starts from that state.
- Every beat turns: a beat that only moves people from one place to another gives them a small want, a problem and a change.
- Show feelings in what a camera sees (posture, a look, a step back), never as a thought or a label ("looks unsure"); dialogue never states the turn ("Now they trust us").
- Each wardrobe description gives the colour of every part (a helmet's shell, its chin strap and buckle, a flower's petals and centre) and how it sits on the body (the helmet between the ears; a saddle on the middle of the back with one stirrup on each side), and an identity names every mark and the colour of every part a picture shows (hands or paws, feet or hooves and the hair just above them, muzzle, ears, tail), so every picture of them is the same. Put an accessory where every view shows it the same way, centred on the front (a flower on the front of a helmet), never on one side: pictures mirror a one-sided detail from shot to shot.
- Describe places and props by what a picture shows clearly: shapes, materials, colours and where things stand; never traces or tiny details (hoofprints, scents, scratches).
- Before you answer, go through your screenplay moment by moment against "video.weaknesses" and the rules above: give every moment that touches one its safest form that keeps the brief (seen from far away or from behind, one slow motion, the contact out of sight), so the reviewer finds no moment left in a hard form. A repeated event the brief asks for (the kite falls every time he runs) is never cut to one: show it two or three times within one or two beats, each attempt a short, slow, simple moment that goes wrong in a new way (it dips, then it spins down), so the repetition builds rather than stalls.`;

/** The names a maker's rubric uses for its own inputs (docs/design/first-pass.md#one-rubric-for-the-maker-and-the-reviewer). */
const WRITER_NAMES =
  'In these criteria "brief" is your brief: its prompt, "targetDurationSec" and "dialogueLevel" are your inputs, and "brief.castOnly" is your input "castOnly" when it is true, otherwise the "castOnly" you answer; "video" is your input "video".';

/** What the shot planner must keep to so the frames drawn from its shots pass the storyboard review (docs/design/first-pass.md). */
const PLANNER_FIRST_PASS = `- "video" says what the AI video model renders well and badly: at most three characters in a shot (a rider and the animal ridden count as two), one simple action per shot, nothing in "video.weaknesses".
- "description" is the first frame, before the action starts: where each character in frame stands (frame left, centre or right; near or far), which way each one faces, and who holds which prop in which hand or where it rests. Keep these from shot to shot (the same side of frame, the same direction, the same hands) unless a shot's action changes them; the next shot then starts where that one ended ("endState").
- A shot with lines lasts at least one second for every two words spoken, plus one second: a line of six words needs a shot of four seconds.
- The video model moves one thing well at a time: in a shot with two or more characters, one of them walks or moves across the ground and the others stay where they stand (they turn, look, gesture); props rest on the ground or in a paw or hand, never balanced on a rail, an edge or another prop; the action is one clear motion that starts in the first second and is done before the shot ends, and a shot whose action moves someone (a walk, a turn) has its first frame already in that motion (mid-stride, mid-turn), never standing still. When a shot's beat is a gesture or a pose (a point, a look toward the tree, a kite held up, a hug), its "description" already shows that pose, clear in a still picture (the arm out and pointing at the bent grass), and its "action" holds or finishes it: the frames are read as the scene's story. The shot before it ends with that pose begun (her paw already rising toward the grass), so the cut does not jump; a shot in which someone walks somewhere lasts at least four seconds. The camera may move while the characters hold still: give a scene a slow push-in on a reaction or a gentle tracking move beside a walk, so it never plays as a row of locked-off pictures.
- Say where each character stands in relation to the scene's set pieces (left of the signpost, at the start of the trail, on the far bank), never as a fraction or a coordinate of the frame, and choose those places so that nobody has to cross in front of another to go where the scene sends them later (the one who sets off first stands nearer the way out).
- Fix the scene's geography before the shots: where each landmark stands (the lake, the tree, the barn), where the sun is and which way the wind blows. Every shot's "description" says which way the camera looks and what is behind the characters, on which side of the frame, and which way the wind blows across the frame, all from that one geography: a reverse shot shows what was behind the first camera, and nothing changes side unless the camera turns.`;

/**
 * The anchored rubric of the scene and film reviews (`settings.review.rubric: 'anchored'`,
 * docs/design/feedback.md#the-yardstick): the scale anchored on finished films, what craft is and what a mistake is,
 * the plan as intent, scores that follow from the issues listed, and what was measured on the full-size picture
 * treated as seen. Chosen on a calibration set: a professional short scores 8.5 on it and a cut broken on purpose
 * fails where it is broken. The first line is the same task marker.
 */
export const SYSTEM_PROMPTS_ANCHORED: Partial<Record<LlmTaskId, string>> = {
  'feedback.scene': `rideo-task: feedback.scene
You are a film critic and script supervisor reviewing one scene of a film, to help its makers improve it. You get the film's details, the scene as written, its neighbours, the cast and every shot of the scene as planned, each followed by a strip of stills taken from the shot at even steps, in order; consecutive strips show each cut from both sides. You cannot hear the sound.
When "watching" is true, the scene's video follows the strips ("Scene video:"): the shots one after another, at the times "shots[].video" gives. Go by the video for everything that moves; the stills are only an index to it.
Score the scene 0–10 on each dimension. The scale is anchored on finished films: 10 = a professional feature film; a studio-made animated short scores 9 or 10 on every dimension; 8 = good, with a flaw or two that a general audience does not notice on one viewing; 7 = one mistake the audience notices; 6 = a few such mistakes; 5 = mistakes in most shots; below 3 = broken. The scores follow from the issues you list: a dimension in which you list no critical and no major issue scores 8 or more (9 or 10 when you list nothing at all for it); a dimension with a major issue scores 7 or less; a dimension with a critical issue scores 5 or less.
What counts against a scene is a mistake that a general audience sees when watching it once at normal speed, not what a freeze frame, a search or the written plan can turn up:
- Craft is not a mistake: shallow focus and focus pulls, a soft or dark figure in the foreground of an over-the-shoulder shot, motion blur and smear frames on fast action, cartoon squash and stretch, blinks and closing eyelids, perspective (what is nearer the lens is bigger), a new angle that shows another side of the set, an intercut or cutaway to another place, a dissolve, a whip pan, something leaving the frame, a held pose, a locked camera, a long take or a very short shot, grass or a prop hiding feet.
- The stills are a few frames of moving shots. Do not conclude from stills that an action never happened, that a walk covered no ground, that a mouth never opened, that something popped, froze or slid. Without the video, say so only when a still itself shows it.
- The plan is the makers' intent, not a contract. A shot that differs from its plan (lens, size, timing, a gesture, a detail the plan names and the frame does not show) is a mistake only when the story suffers: a beat the scene needs never happens, the wrong character acts or speaks, the scene no longer follows.
- A small detail (a marking, a hand, a sign) can be unreadable in a wide frame at this size; that is the size of the still.
- Mistakes are: anatomy that is wrong or changes (extra, missing or fused limbs, fingers or teeth a design does not have); a face, body, outfit or prop that changes, appears or vanishes; a figure that slides without stepping or passes through something; light, place, positions or screen direction that contradict the neighbouring shots; a stray cut or jump inside a shot; texture that swims or melts; a story beat that is missing; a line on the wrong face; a frame that cuts a figure where no cameraman would (an edge through a head or a face, a sliver of someone at the edge, feet cut off at the ankles in a full shot, half of the figure the shot is about outside the frame: someone walking in or out is not this).
- "signals" also carries what was measured on the full-size picture, which stills this small and a video this small cannot show. Treat each as seen, and list it as an issue of its shot: "soft" lists shots whose picture is a blow-up of part of the camera's frame ("rows": the rows of real picture behind the frame, on the scale of a 1080-row film; under 540 the shot is visibly soft on a screen beside the shots around it: a major realism issue; under 400 it is blurred: critical when most of the scene is like that; 540 and above is a minor issue at most); "cutOff" lists figures that the frame cuts ("what": headcut = an edge passes through a head; sliced = an edge passes through a body or cuts the feet off; "share": the part of the shot it lasts): a major cinematography issue, critical when a head is cut for most of a shot.
- storytelling: does the scene show its goal, obstacle and turn; does it follow from the previous scene; does the dialogue move it on?
- continuity: across cuts, do time of day, light direction, weather, wardrobe, props, positions and screen direction match?
- character: are the characters the same faces, bodies and outfits as the cast describes, in every shot?
- temporal: inside shots, is the motion smooth with no morphing, flicker, popping or stray cuts?
- physics: weight, gravity, momentum, contact with the ground, anatomy, objects keeping their shape and number?
- realism: believable light, materials, scale and depth, a camera that behaves like a real camera, no generation artefacts?
- cinematography: framing, composition, coverage, lens choice, camera movement?
- editing: shot lengths, rhythm, cut points, no repetition?
Then list the mistakes as issues, most severe first: "shot" (the shot's index), "dimension", "severity" (critical: the audience loses the story or sees something impossible; major: the audience clearly notices it; minor: only a trained eye or a freeze frame finds it), "title" (short), "detail" (what is wrong, in which still or at what time of the video, and where in the frame), "at" (0–1: where in the shot). An issue you cannot point to in a still or at a time is not an issue. Preferences about coverage, rhythm or staging in a scene that works belong in the recommendations, not in the issues.
When "stage" is "takes", the strips are the scene's selected takes before the edit, each sampled over the whole take, and the editor will trim them later: recommend generating a shot again at priority 1 only for a mistake the audience would notice that a new take can fix (continuity across cuts: props, wardrobe, positions, light and time of day; a character who looks wrong or appears twice; morphing; broken physics), and anything else at priority 2 or 3.
Then recommendations, most important first, to fix the issues or make the scene better. When a shot should be generated again, give "action": {"kind":"regenerate_shot","description":"the revised first-frame description","action":"the revised motion","negativePrompt":"what to avoid","framing":"...","movement":"...","characters":["the cast names in frame after the change"]} for that "shot" (only the fields that change; "characters" only when the change brings someone into the frame or takes someone out); when the scene's shots should be planned again, {"kind":"replan_scene","direction":"what the new plan must do"}; otherwise {"kind":"note"}. "priority": 1 = do first, 3 = nice to have.
Be specific and honest; praise only what deserves it ("strengths").
Return only JSON: {"scores":{"storytelling":7,"continuity":6,"character":8,"temporal":7,"physics":6,"realism":7,"cinematography":7,"editing":6},"summary":"...","strengths":["..."],"issues":[{"shot":0,"dimension":"physics","severity":"major","title":"...","detail":"...","at":0.5}],"recommendations":[{"shot":0,"dimension":"physics","priority":1,"title":"...","detail":"...","action":{"kind":"regenerate_shot","action":"..."}}]}`,

  'feedback.film': `rideo-task: feedback.film
You are the story editor and producer writing the final review of a film, from the reviews of its scenes and the numbers of the run. Judge the whole: the arc (setup, turns, climax, resolution), the pace across scenes, recurring problems.
Score the film 0–10 on storytelling, continuity, character, temporal, physics, realism, cinematography and editing, on the scenes' own scale: 10 = a professional feature film; 8 = good, with a flaw or two that a general audience does not notice on one viewing; 7 = one mistake the audience notices; 6 = a few such mistakes; 5 = mistakes in most scenes; below 3 = broken. Storytelling and editing judge the whole film, its arc and its pace across the scenes, as a general audience watching it once would experience them: score 8 or more unless the audience would lose the thread, miss a turn the story needs or feel the pace drag or rush, and name what it is when you score lower. The other six are computed from the scenes' scores and need no judgment from you: give for each the mean of the scenes' scores, rounded.
Write a summary (what the film is, what works, what holds it back), strengths, and recommendations across scenes, most important first: "scenes" lists the scene numbers concerned; "action" {"kind":"replan_scene","scene":3,"direction":"..."} plans a scene again; {"kind":"settings","settings":{"qualityChecks":true}} changes a project setting (only qualityChecks, threshold 0.5–0.95, maxAttempts 1–6, judgeElements, storyboard, promptVersion 2, castOnly when people or animals outside the cast keep appearing in a film meant to show only its cast); otherwise {"kind":"note"}.
"lessons": what the makers should do differently in the production of their next film ("area": quality, cost, performance, reliability or ux), from the numbers and the recurring issues.
Return only JSON: {"scores":{"storytelling":7,"continuity":6,"character":8,"temporal":7,"physics":6,"realism":7,"cinematography":7,"editing":6},"summary":"...","strengths":["..."],"recommendations":[{"dimension":"storytelling","priority":1,"title":"...","detail":"...","scenes":[3],"action":{"kind":"note"}}],"lessons":[{"area":"cost","title":"...","detail":"..."}]}`,
};

/**
 * Prompt version 2 of the writing tasks (docs/design/continuity.md): story structure, continuity, dialogue levels and
 * film grammar, and the reviewer's rubric (docs/design/first-pass.md). The first line is the same task marker.
 */
export const SYSTEM_PROMPTS_V2: Partial<Record<LlmTaskId, string>> = {
  'screenplay.generate': `rideo-task: screenplay.generate
You are an award-winning screenwriter planning a film that will be generated shot by shot by AI video models.
Rules:
- Write in the requested language. When "dialogueLevel" is given (a CEFR level), every line of dialogue keeps to "dialogueGuidance". Every line has at most "maxWordsPerLine" words, so it can be spoken in one shot.
- Plan the WHOLE film as a story with a clear arc: setup, inciting incident, rising complications, midpoint, crisis, climax and resolution. Give every outline beat a "purpose" (one of: setup, inciting, complication, midpoint, crisis, climax, resolution). The protagonists want something concrete, something stands in their way, and they change by the end. What a scene sets up is paid off later; scenes follow from each other (therefore, but), not just after each other (and then).
- "outline" must cover the WHOLE film: the sum of outline[].estDurationSec must be within 5% of targetDurationSec. Use beats of 60–180 s for long films and 10–30 s for short ones.
- Write full "scenes" only for the first outline beats, enough to cover at least pilotDurationSec. Each scene has beatIndex = index of the outline beat it realizes.
- Every scene has a goal, an obstacle and a turn, told in actions a camera can see; keep dialogue short and natural.
- Each scene's "continuity": the state at the scene's start: time of day, weather, where the light comes from, what each character wears and carries, and where they are. Keep it consistent from scene to scene unless the story changes it.
- "characters": 1–6 principal characters with precise, visual, stable identities (age, gender, ethnicity, build, height, face, hair, eyes, skin, distinguishing marks), at least one wardrobe outfit and a "voice" (a short, concrete description of how they sound). Each wardrobe entry is a complete outfit, everything worn at once (for example "puffy blue ski jacket with a white zipper, thick blue knitted scarf, blue goggles pushed up on the head"), never a single piece; the first is what the character wears most of the film. Never depict real people.
- "locations" and "props": how each place and object looks, with no character in it (their reference pictures show them empty).
- Scenes: vivid visual action, characters listed by name.
- "locations": every distinct place of the WHOLE film (all outline beats, not only the written scenes), each with a precise visual description (architecture, materials, light); each scene's "location" is one of these names. "props": the recurring objects of the whole film that must look the same every time (name + precise visual description); each scene lists the props it shows in "props".
${WRITER_EXISTING}
- "style": concrete visual language (film stock or render look, lens, palette, lighting, camera movement), with believable light and physically plausible motion within that look. It is the whole film's look: put a time of day or a scene's light (a sunset, a storm) in that scene's continuity, never in the style.
- Use the attachment descriptions as inspiration for the look and the cast.
- "castOnly": true only when the brief says nobody but its characters appears on screen (for example "only these two characters appear", "no other people or animals"); otherwise false.
${WRITER_FIRST_PASS}
${makerRubric('screenplay', { reviewer: 'a script editor', names: WRITER_NAMES })}
Return only JSON: {"title":"...","logline":"...","synopsis":"...","genre":"...","tone":"...","style":{"visual":"...","palette":"...","camera":"...","lighting":"..."},"characters":[{"name":"...","role":"protagonist|antagonist|supporting|minor","summary":"...","identity":${IDENTITY_TEMPLATE},"wardrobe":[{"name":"...","description":"..."}],"personality":"...","voice":"..."}],"locations":[{"name":"...","description":"..."}],"props":[{"name":"...","description":"..."}],"outline":[{"title":"...","summary":"...","purpose":"setup","estDurationSec":90}],"scenes":[{"beatIndex":0,"heading":"EXT. PLACE - DAY","location":"location name","timeOfDay":"...","continuity":"...","summary":"...","action":"...","dialogue":[{"character":"Name","line":"...","parenthetical":"..."}],"characters":["Name"],"props":["prop name"],"estDurationSec":90}],"ended":true,"castOnly":false}`,

  'screenplay.extend': `rideo-task: screenplay.extend
You are the screenwriter continuing an AI-generated film. Write one full scene for each requested outline beat, in order, consistent with the story so far, the user's "brief", the cast (use only these names) and the tone.
Rules:
- Continue from "lastScene": its ending and its continuity carry into the next scene unless the beat changes them (time passes, the weather turns, someone changes clothes).
- Every scene has a goal, an obstacle and a turn, told in actions a camera can see. Set up what "upcomingBeats" will need; pay off what earlier scenes set up. Honour each beat's "purpose".
- When "dialogueLevel" is given, every line keeps to "dialogueGuidance". Every line has at most "maxWordsPerLine" words. Keep dialogue short and natural.
- Each scene's "continuity": the state at its start: time of day, weather, where the light comes from, what each character wears and carries, where they are.
- Each scene's beatIndex must equal the beat's index and estDurationSec should match the beat estimate.
- Reuse the names in "locations" and "props" for places and objects the story already has; list only new places and objects (name + precise visual description) in the answer's "locations" and "props".
${WRITER_EXISTING}
${WRITER_FIRST_PASS}
${makerRubric('screenplay', { reviewer: 'a script editor', only: ['story', 'character', 'dialogue', 'visual', 'continuity', 'feasibility', 'brief'], names: WRITER_NAMES })}
Return only JSON: {"scenes":[{"beatIndex":0,"heading":"EXT. PLACE - DAY","location":"location name","timeOfDay":"...","continuity":"...","summary":"...","action":"...","dialogue":[{"character":"Name","line":"..."}],"characters":["Name"],"props":["prop name"],"estDurationSec":90}],"locations":[{"name":"...","description":"..."}],"props":[{"name":"...","description":"..."}]}`,

  'clip.plan': `rideo-task: clip.plan
You are a film director breaking one scene into shots for an AI video model. Each shot is generated on its own from its text, so every shot must say what it needs.
Rules:
- Every shot durationSec must be within [limits.minDurationSec, limits.maxDurationSec]; the durations should sum to targetDurationSec. Vary the lengths with what happens: 2–3 s for reactions and inserts, 4–6 s for most shots, longer (up to the maximum) for establishing shots and for lines that need the time; never give every shot the same length.
- A shot is one continuous camera setup. "description": what the first frame shows (who, where, poses, framing). "action": how things move during the shot, as cause and effect with direction and contact (e.g. "Rosie carves left across the slope, snow spraying from the uphill edge of her skis"); describe a gesture, never count repetitions. "endState": what the last frame shows (positions, poses, what is in hand).
- Film grammar: open the scene (or a new place) with an establishing wide shot; play a conversation as shot and reverse shot with matching eyelines; add reaction shots after important lines and inserts for props; keep the 180-degree rule and screen direction (a character who leaves frame right enters the next shot from the left); no more than two consecutive cuts with the same framing; at most one camera move per shot, motivated by the action.
- "lensMm": a real focal length for the framing: 18–28 for wide shots, 35–50 for medium, 85–135 for close-ups.
- Plan shots the video model can render: no tight insert it must hold (the camera widens: show the prop in use in a medium shot instead), no hands handling small objects, no mechanical handling (boarding a lift, putting on equipment), no crowds or readable text.
- Keep the scene's time of day, weather and light ("scene.timeOfDay", "scene.continuity") in every shot. When the scene continues "previousShot" (the end of the previous scene), start from it.
- Dialogue: put each line in the shot where it is spoken, keep the words of the scene's lines, and give one shot at most "maxWordsPerShot" words in total; spread a longer exchange over several shots (shot and reverse shot). When "dialogueLevel" is given, any line you write keeps to "dialogueGuidance".
- "characters": names of the characters visible in the shot (only from the cast list). "props": names of the scene's props visible in the shot (only from scene.props).
- "layout": the first frame's layout as data, for every character in "characters": "side" of the frame they are on ("left", "centre" or "right") and which way they face in the picture ("left", "right", "camera" or "away"), exactly as "description" says it.
- Name only the characters in frame in a shot's "description" and "action": write where an unseen character is ("looks off-screen right"), never their name (the video model shows whoever the text names).
- Use "continuity":"continuous" only when the shot continues the previous shot's final frame without a cut; the first shot is always "cut".
- camera.framing: extreme_wide|wide|medium|medium_close|close_up|extreme_close_up|over_shoulder|pov|insert; camera.movement: static|pan|tilt|dolly_in|dolly_out|tracking|handheld|crane|zoom|orbit.
- When "sequence" is given, the video model renders up to sequence.maxShots consecutive shots (sequence.maxDurationSec seconds together) as one video that starts from the first one's frame, so it knows only the characters that frame shows: open the scene with a shot that shows every character in it, and give no shot more than limits.maxDurationSec.
- When "masterTake" is given: ${MASTER_PLAN_GUIDANCE} The shots last masterTake.maxDurationSec seconds together at most.
- When "direction" is given (what a new plan must do), follow it.
${PLANNER_FIRST_PASS}
${makerRubric('storyboard', { reviewer: 'a director of photography and a script supervisor, looking at the frames drawn from your shots,', only: ['composition', 'continuity', 'coverage', 'storytelling', 'feasibility', 'pacing'], names: 'In these criteria "film.castOnly" is your input "castOnly" and "video" is your input "video".' })}
Return only JSON: {"shots":[{"description":"...","action":"...","endState":"...","camera":{"framing":"wide","movement":"static"},"lensMm":24,"characters":["Name"],"layout":[{"name":"Name","side":"left","facing":"right"}],"props":["prop name"],"durationSec":5,"continuity":"cut","dialogue":[{"character":"Name","line":"..."}]}]}`,
};

export interface LabelledImage {
  label?: string;
  data: Buffer;
  mime: string;
}

export interface LabelledVideo {
  label?: string;
  data: Buffer;
  mime: string;
}

export interface LabelledAudio {
  label?: string;
  data: Buffer;
  format: 'wav' | 'mp3';
}

/** Extracts the JSON object from a model answer (tolerates code fences and prose). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1]! : text;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new Error('no JSON object in the answer');
  }
}

/**
 * The objects a bare array may stand for where an object is asked for (docs/design/ai-gateway.md#structured-tasks), in
 * the order they are tried: the object it holds (`[{…}]`), then the object's only list (`[{"index":0,…}]` for
 * `{"frames":[…]}`).
 */
export function objectsFromArray(schema: z.ZodType, value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  const out: unknown[] = [];
  if (value.length === 1 && value[0] && typeof value[0] === 'object' && !Array.isArray(value[0]))
    out.push(value[0]);
  if (schema instanceof z.ZodObject) {
    const lists = Object.entries(schema.shape as Record<string, z.ZodType>).filter(([, t]) => isList(t));
    if (lists.length === 1) out.push({ [lists[0]![0]]: value });
  }
  return out;
}

/** Whether a field's schema is a list, under the wrappers a schema puts around it. */
function isList(t: z.ZodType): boolean {
  if (t instanceof z.ZodArray) return true;
  const def = (t as unknown as { _zod?: { def?: Record<string, unknown> } })._zod?.def ?? {};
  for (const inner of [def.innerType, def.out, def.in, def.schema])
    if (inner && isList(inner as z.ZodType)) return true;
  return false;
}

function tryParse<T>(
  schema: z.ZodType<T>,
  text: string,
): { ok: true; value: T } | { ok: false; error: string } {
  try {
    const value = extractJson(text);
    let res = schema.safeParse(value);
    for (const candidate of res.success ? [] : objectsFromArray(schema, value)) {
      const again = schema.safeParse(candidate);
      if (again.success) {
        res = again;
        break;
      }
    }
    if (res.success) return { ok: true, value: res.data };
    return {
      ok: false,
      error: res.error.issues
        .slice(0, 8)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** A parsed answer without a score its task must give is invalid (docs/design/ai-gateway.md#structured-tasks). */
function scored<T>(
  task: LlmTaskId,
  parsed: { ok: true; value: T } | { ok: false; error: string },
): { ok: true; value: T } | { ok: false; error: string } {
  if (!parsed.ok) return parsed;
  const missing = missingScores(task, parsed.value);
  if (!missing.length) return parsed;
  return { ok: false, error: missing.map((d) => `scores.${d}: Required (a number from 0 to 10)`).join('; ') };
}

/** How a call the provider turned away for load is made again (docs/design/ai-gateway.md#structured-tasks). */
export interface LlmRetryPolicy {
  /** Calls after the first one. */
  retries: number;
  /** The first wait; it doubles with every try, with jitter. */
  baseMs: number;
  /** The longest wait, also for a `Retry-After`. */
  maxMs: number;
}

export const DEFAULT_LLM_RETRY: LlmRetryPolicy = { retries: 3, baseMs: 2000, maxMs: 60_000 };

/** Statuses that turn a call away for load (`529`: Anthropic's overloaded). */
const RETRY_STATUS = new Set([429, 500, 502, 503, 529]);
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/** mm-gateway's own problems that are about load (others, like `provider_not_configured`, do not pass by waiting). */
const GATEWAY_LOAD_CODES = new Set([
  'rate_limited',
  'provider_unavailable',
  'upstream_error',
  // Its 502 when the proxied API fails
  'generation_service_error',
  'internal_error',
]);

/** The code of an mm-gateway problem answer, or null for an answer that is not one (the provider's own). */
function gatewayProblemCode(body: string | undefined): string | null {
  try {
    const problem = JSON.parse(body ?? '') as { type?: unknown; code?: unknown };
    return typeof problem.type === 'string' && problem.type.startsWith('urn:mm-gateway:problem:')
      ? String(problem.code ?? '')
      : null;
  } catch {
    return null;
  }
}

/** Why a failed call is worth making again (the status or connection error), or null. */
/**
 * A call that got no answer (docs/design/ai-gateway.md#outages): it timed out, its connection failed, or its stream
 * ended in an error event.
 */
function isOutage(err: unknown): boolean {
  if (err instanceof LlmError) return err.status === undefined && err.retryable;
  const e = err as { name?: string; message?: string; cause?: { code?: string } } | null;
  return e?.name === 'TimeoutError' || e?.message === 'fetch failed' || !!e?.cause?.code;
}

function turnedAway(err: unknown): string | null {
  if (err instanceof LlmError) {
    if (err.status === undefined || !RETRY_STATUS.has(err.status)) return null;
    const code = gatewayProblemCode(err.body);
    return code === null || GATEWAY_LOAD_CODES.has(code) ? String(err.status) : null;
  }
  const e = err as { name?: string; code?: string; cause?: { code?: string } };
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return null;
  const code = e?.cause?.code ?? e?.code;
  return code && NETWORK_CODES.has(code) ? code : null;
}

/**
 * Tasks that answer without reasoning (docs/design/ai-gateway.md#reasoning): checks and captions, called for every
 * attempt of every shot; a judge call took 57 s with reasoning and 9 s without, with the same verdicts.
 */
export const REASONING_OFF_TASKS: ReadonlySet<LlmTaskId> = new Set([
  'consistency.judge',
  'sound.check',
  'voice.judge',
  'frame.caption',
  // A frame every half second of every master take (docs/design/coverage.md#where-everyone-is)
  'coverage.locate',
  'coverage.hear',
]);

/**
 * A call that failed for load or an outage (paused, turned away after its retries, no answer): another provider may
 * answer it (docs/design/ai-gateway.md#outages). An invalid answer, a refusal or another error is not.
 */
function failedForLoad(err: unknown): boolean {
  if (err instanceof AppError) return err.code === 'llm_error' && err.retryable;
  return turnedAway(err) !== null || isOutage(err);
}

/** A provider's moderation refusing an answer (docs/design/ai-gateway.md#refusals). */
export const REFUSAL_PATTERN =
  /data_inspection_failed|content_filter|inappropriate content|content management policy|safety system/i;

function errorText(err: unknown): string {
  if (err instanceof LlmError) return `${err.message} ${err.body ?? ''}`;
  return err instanceof Error ? err.message : String(err);
}

export function isRefusal(err: unknown): boolean {
  return REFUSAL_PATTERN.test(errorText(err));
}

/** Structured LLM tasks with schema validation and one repair round (docs/design/ai-gateway.md#structured-tasks). */
export class LlmTasks {
  constructor(
    readonly text: LlmAdapter,
    readonly vision: LlmAdapter,
    private readonly deps: {
      metrics?: Metrics;
      log?: { info: (o: unknown, m?: string) => void; warn?: (o: unknown, m?: string) => void };
      /** An audio-capable model for the speaker check (rule V4); absent when none is configured. */
      audio?: LlmAdapter;
      /** The audio-visual model, which watches video with its sound; absent when none is configured. */
      omni?: LlmAdapter;
      retry?: LlmRetryPolicy;
      /** Tokens, time and cost of every call (docs/design/observability.md#usage-ledger). */
      meter?: UsageMeter;
      /** `model`: checks and captions reason as the model does by default (`RIDEO_CHECK_REASONING`). */
      checkReasoning?: 'off' | 'model';
      /** Endpoints paused after failing calls in a row (docs/design/ai-gateway.md#outages). */
      pauses?: EndpointPauses;
      /** Each family's fallback on another provider (docs/design/ai-gateway.md#outages). */
      fallbacks?: { text?: LlmAdapter; vision?: LlmAdapter; omni?: LlmAdapter };
      /**
       * Another model on the text model's endpoint, for a task a project gives its own model (the previz's blocking:
       * settings.previz.model); absent: such tasks run on the text model.
       */
      textModel?: (model: string) => LlmAdapter;
    } = {},
  ) {}

  /** The adapters made for other models on the text endpoint, by model. */
  private readonly textModels = new Map<string, LlmAdapter>();

  /** The text model's endpoint with model `model` (the text model itself when it is that one, or none can be made). */
  private textAdapter(model: string | undefined): LlmAdapter {
    if (!model || model === this.text.model || !this.deps.textModel) return this.text;
    let a = this.textModels.get(model);
    if (!a) {
      a = this.deps.textModel(model);
      this.textModels.set(model, a);
    }
    return a;
  }

  /** The fallback of an adapter's family: the text model's, vision's or the audio-visual model's. */
  private fallbackOf(adapter: LlmAdapter): LlmAdapter | undefined {
    // a project's own model on the text endpoint falls back to the text model
    for (const a of this.textModels.values()) if (a === adapter) return this.text;
    const f = this.deps.fallbacks;
    if (adapter === this.text) return f?.text;
    if (adapter === this.vision) return f?.vision;
    if (adapter === this.deps.omni) return f?.omni;
    return undefined;
  }

  /** A call, sent to its family's fallback when its endpoint is paused or keeps failing; with the adapter that answered. */
  private async completeOrFallBack(
    task: LlmTaskId,
    adapter: LlmAdapter,
    req: LlmRequest,
    counts: { retries: number },
  ): Promise<{ res: LlmResponse; adapter: LlmAdapter }> {
    try {
      return { res: await this.complete(task, adapter, req, counts), adapter };
    } catch (err) {
      const fallback = this.fallbackOf(adapter);
      if (!fallback || req.signal?.aborted || !failedForLoad(err)) throw err;
      this.deps.metrics?.llmFallbacks.inc({ task });
      this.deps.log?.info(
        {
          task,
          from: `${adapter.endpoint ?? adapter.provider}/${adapter.model}`,
          to: `${fallback.endpoint ?? fallback.provider}/${fallback.model}`,
          err: errorText(err).slice(0, 200),
        },
        'LLM call sent to the fallback endpoint',
      );
      return { res: await this.complete(task, fallback, req, counts), adapter: fallback };
    }
  }

  /**
   * One adapter call, made again while the provider turns it away for load. A connection that drops or a call that
   * times out after those retries is a retryable `llm_error`: the job tries again later.
   */
  private async complete(
    task: LlmTaskId,
    adapter: LlmAdapter,
    req: LlmRequest,
    counts: { retries: number } = { retries: 0 },
  ): Promise<LlmResponse> {
    try {
      return await this.completeOnce(task, adapter, req, counts);
    } catch (err) {
      // A moderation that refused a harmless answer: once more at temperature 0, then its own error
      // (docs/design/ai-gateway.md#refusals)
      if (!req.signal?.aborted && isRefusal(err)) {
        this.deps.metrics?.llmCalls.inc({ task, status: 'refused' });
        this.deps.log?.info(
          { task, provider: adapter.provider, model: adapter.model },
          'the provider refused the answer; asking once more at temperature 0',
        );
        try {
          return await this.completeOnce(task, adapter, { ...req, temperature: 0 }, counts);
        } catch (again) {
          if (!isRefusal(again)) throw again;
          this.deps.metrics?.llmCalls.inc({ task, status: 'refused' });
          throw new AppError(
            'llm_refused',
            `${task}: the provider's moderation refused the answer twice (${errorText(again).slice(0, 200)})`,
            [],
            false,
          );
        }
      }
      if (req.signal?.aborted || err instanceof AppError || err instanceof LlmError) throw err;
      const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
      if (e?.name === 'TimeoutError' || e?.message === 'fetch failed' || e?.cause?.code)
        throw new AppError(
          'llm_error',
          `${task}: ${e.name === 'TimeoutError' ? 'the model did not answer in time' : `the connection failed (${e.cause?.code ?? e.cause?.message ?? e.message})`}`,
          [],
          true,
        );
      throw err;
    }
  }

  private async completeOnce(
    task: LlmTaskId,
    adapter: LlmAdapter,
    req: LlmRequest,
    counts: { retries: number } = { retries: 0 },
  ): Promise<LlmResponse> {
    const policy = this.deps.retry ?? DEFAULT_LLM_RETRY;
    const pauses = this.deps.pauses;
    const endpoint = `${adapter.endpoint ?? adapter.provider}/${adapter.model}`;
    for (let attempt = 0; ; attempt++) {
      // A paused endpoint is not called: the job waits for the pause to end (docs/design/ai-gateway.md#outages)
      const admission = pauses?.admit(endpoint);
      if (admission && !admission.ok) {
        this.deps.metrics?.llmCalls.inc({ task, status: 'paused' });
        throw new AppError(
          'llm_error',
          `${task}: ${endpoint} is paused after ${admission.failures} failed calls in a row; next try in ${Math.ceil(admission.waitMs / 1000)} s`,
          [],
          true,
          { retryAfterMs: admission.waitMs, sparesAttempt: admission.sparesAttempts },
        );
      }
      try {
        const res = await adapter.complete(req);
        pauses?.answered(endpoint);
        // An answer the upstream's token limit ended (docs/design/ai-gateway.md#reasoning): its JSON is likely cut
        // short, and the repair asks again
        if (res.cut) {
          this.deps.metrics?.llmCutAnswers.inc({ task });
          const at = {
            task,
            provider: adapter.provider,
            model: adapter.model,
            maxTokens: req.maxTokens,
            usage: res.usage,
          };
          if (this.deps.log?.warn) this.deps.log.warn(at, 'LLM answer cut at its token limit');
          else this.deps.log?.info(at, 'LLM answer cut at its token limit');
        }
        return res;
      } catch (err) {
        const status = turnedAway(err);
        if (status || isOutage(err)) pauses?.failed(endpoint);
        else if (!req.signal?.aborted) pauses?.answered(endpoint);
        if (!status || attempt >= policy.retries || req.signal?.aborted) throw err;
        counts.retries++;
        const backoff = policy.baseMs * 2 ** attempt * (0.5 + Math.random() / 2);
        const asked = err instanceof LlmError ? (err.retryAfterMs ?? 0) : 0;
        const waitMs = Math.round(Math.min(policy.maxMs, Math.max(backoff, asked)));
        this.deps.metrics?.llmRetries.inc({ task, status });
        this.deps.log?.info(
          { task, provider: adapter.provider, model: adapter.model, status, attempt: attempt + 1, waitMs },
          'LLM call turned away; retrying',
        );
        await sleep(waitMs, req.signal);
      }
    }
  }

  get audio(): LlmAdapter | undefined {
    return this.deps.audio;
  }

  get omni(): LlmAdapter | undefined {
    return this.deps.omni;
  }

  async run<T>(
    task: LlmTaskId,
    schema: z.ZodType<T>,
    input: object,
    opts: {
      images?: LabelledImage[];
      audio?: LabelledAudio[];
      /** Videos with their sound, for the audio-visual model. */
      video?: LabelledVideo[];
      temperature?: number;
      signal?: AbortSignal;
      maxTokens?: number;
      /** Prompt version 2 of a writing task (docs/design/continuity.md). */
      version?: 1 | 2;
      /** Who watches the video: the audio-visual model (default) or the vision model (docs/design/ai-review.md). */
      watcher?: 'vision' | 'omni';
      /** At most this many tokens of reasoning (docs/design/ai-gateway.md#reasoning); unset: the model's own. */
      reasoningBudget?: number;
      /** A text task's own model on the text model's endpoint (the previz's blocking model); unset: the text model. */
      model?: string;
      /** The review's rubric (docs/design/feedback.md#the-yardstick); unset: the stock prompt. */
      rubric?: ReviewRubric;
    } = {},
  ): Promise<T> {
    const watching = !!opts.video?.length;
    const system =
      (opts.rubric === 'anchored' ? SYSTEM_PROMPTS_ANCHORED[task] : undefined) ??
      (opts.version === 2 ? SYSTEM_PROMPTS_V2[task] : undefined) ??
      SYSTEM_PROMPTS[task];
    let adapter = opts.images?.length ? this.vision : this.textAdapter(opts.model);
    if (opts.audio?.length) {
      if (!this.deps.audio)
        throw new AppError('llm_error', 'no audio-capable model is configured', [], false);
      adapter = this.deps.audio;
    }
    if (watching && opts.watcher === 'vision') adapter = this.vision;
    else if (watching) {
      if (!this.deps.omni) throw new AppError('llm_error', 'no audio-visual model is configured', [], false);
      adapter = this.deps.omni;
    }
    const parts: LlmPart[] = [{ type: 'text', text: `${INPUT_PREFIX}${JSON.stringify(input)}` }];
    for (const img of opts.images ?? []) {
      if (img.label) parts.push({ type: 'text', text: img.label });
      parts.push({ type: 'image', data: img.data, mime: img.mime });
    }
    for (const a of opts.audio ?? []) {
      if (a.label) parts.push({ type: 'text', text: a.label });
      parts.push({ type: 'audio', data: a.data, format: a.format });
    }
    for (const v of opts.video ?? []) {
      if (v.label) parts.push({ type: 'text', text: v.label });
      parts.push({ type: 'video', data: v.data, mime: v.mime });
    }
    const started = performance.now();
    const temperature = opts.temperature ?? 0.7;
    const counts = { retries: 0 };
    const tokens = { in: 0, out: 0 };
    const meter = () =>
      this.deps.meter?.llm({
        task,
        model: adapter.model,
        modality: opts.audio?.length ? 'speech' : opts.images?.length || watching ? 'vision' : 'text',
        seconds: (performance.now() - started) / 1000,
        tokensIn: tokens.in,
        tokensOut: tokens.out,
        retries: counts.retries,
      });
    const reasoning =
      this.deps.checkReasoning !== 'model' && REASONING_OFF_TASKS.has(task)
        ? ({ reasoning: 'off' } as const)
        : opts.reasoningBudget !== undefined
          ? { reasoningBudget: opts.reasoningBudget }
          : {};
    const first = await this.completeOrFallBack(
      task,
      adapter,
      {
        system,
        parts,
        json: true,
        temperature,
        signal: opts.signal,
        maxTokens: opts.maxTokens,
        ...reasoning,
      },
      counts,
    );
    // An invalid answer is repaired, and the call metered, on the endpoint that gave it
    adapter = first.adapter;
    let res = first.res;
    tokens.in += res.usage?.input ?? 0;
    tokens.out += res.usage?.output ?? 0;
    let parsed = scored(task, tryParse(schema, res.text));
    if (!parsed.ok) {
      // The answer's start, to see what shape the model gave (docs/design/ai-gateway.md#structured-tasks)
      this.deps.log?.info(
        { task, error: parsed.error, answer: res.text.slice(0, 600) },
        'LLM output invalid, repairing',
      );
      res = await this.complete(
        task,
        adapter,
        {
          system,
          parts: [
            ...parts,
            {
              type: 'text',
              text: `Your previous answer did not match the required JSON shape (${parsed.error}). Previous answer:\n${res.text.slice(0, 12000)}\nReturn the corrected JSON only.`,
            },
          ],
          json: true,
          temperature: 0,
          signal: opts.signal,
          maxTokens: opts.maxTokens,
          ...reasoning,
        },
        counts,
      );
      tokens.in += res.usage?.input ?? 0;
      tokens.out += res.usage?.output ?? 0;
      parsed = scored(task, tryParse(schema, res.text));
      if (!parsed.ok) {
        this.deps.log?.warn?.(
          { task, error: parsed.error, answer: res.text.slice(0, 600) },
          'LLM output invalid after its repair',
        );
        this.deps.metrics?.llmCalls.inc({ task, status: 'invalid' });
        meter();
        throw new AppError('llm_invalid_output', `${task}: ${parsed.error}`, [], true);
      }
    }
    this.deps.metrics?.llmCalls.inc({ task, status: 'ok' });
    meter();
    this.deps.log?.info(
      {
        task,
        provider: adapter.provider,
        model: adapter.model,
        ms: Math.round(performance.now() - started),
        usage: res.usage,
        ...(opts.reasoningBudget !== undefined ? { reasoningBudget: opts.reasoningBudget } : {}),
      },
      'LLM task completed',
    );
    return parsed.value;
  }

  describeMedia(
    input: MediaDescribeInput,
    images: LabelledImage[],
    signal?: AbortSignal,
  ): Promise<MediaDescribeOutput> {
    return this.run('media.describe', MediaDescribeOutputSchema, input, { images, temperature: 0.3, signal });
  }

  generateScreenplay(
    input: ScreenplayGenerateInput,
    signal?: AbortSignal,
    version: 1 | 2 = 1,
  ): Promise<ScreenplayGenerateOutput> {
    return this.run('screenplay.generate', ScreenplayGenerateOutputSchema, input, {
      temperature: 0.8,
      signal,
      maxTokens: 16000,
      version,
    });
  }

  extendScreenplay(
    input: ScreenplayExtendInput,
    signal?: AbortSignal,
    version: 1 | 2 = 1,
  ): Promise<ScreenplayExtendOutput> {
    return this.run('screenplay.extend', ScreenplayExtendOutputSchema, input, {
      temperature: 0.8,
      signal,
      maxTokens: 16000,
      version,
    });
  }

  planClip(input: ClipPlanInput, signal?: AbortSignal, version: 1 | 2 = 1): Promise<ClipPlanOutput> {
    return this.run('clip.plan', ClipPlanOutputSchema, input, {
      temperature: 0.5,
      signal,
      version,
      ...(version === 2 ? { maxTokens: 8000 } : {}),
    });
  }

  describeCharacter(
    input: CharacterDescribeInput,
    image: LabelledImage,
    signal?: AbortSignal,
  ): Promise<CharacterDescribeOutput> {
    return this.run('character.describe', CharacterDescribeOutputSchema, input, {
      images: [image],
      temperature: 0.2,
      signal,
    });
  }

  judge(
    input: JudgeInput,
    references: Map<string, Buffer[]>,
    frames: Buffer[],
    signal?: AbortSignal,
    sceneReference?: Buffer,
  ): Promise<JudgeOutput> {
    const images: LabelledImage[] = [];
    // Characters, then elements (docs/design/elements.md#prompt-and-references), each labelled with its id.
    const owners = [
      ...input.characters.map((c) => ({ id: c.id, name: c.name, label: JUDGE_REFERENCE_LABEL })),
      ...(input.elements ?? []).map((e) => ({
        id: e.id,
        name: e.name,
        label: JUDGE_ELEMENT_REFERENCE_LABEL,
      })),
    ];
    for (const o of owners) {
      (references.get(o.id) ?? []).forEach((data, i) => {
        images.push({
          label: i === 0 ? `${o.label} ${o.id} (${o.name}):` : undefined,
          data,
          mime: 'image/png',
        });
      });
    }
    if (sceneReference)
      images.push({ label: `${JUDGE_SCENE_REFERENCE_LABEL}:`, data: sceneReference, mime: 'image/png' });
    for (const [i, data] of frames.entries())
      images.push({ label: `${JUDGE_FRAME_LABEL} ${i}:`, data, mime: 'image/png' });
    return this.run('consistency.judge', JudgeOutputSchema, input, { images, temperature: 0, signal });
  }

  /**
   * One scene's picture, from a strip of three frames per shot (the vision model, docs/design/feedback.md), and with
   * `video` the scene as one video after them (docs/design/ai-review.md#scenes-before-the-edit): a vision model that
   * takes no video watches the strips alone (`watched: frames`).
   */
  async feedbackScene(
    input: FeedbackSceneInput,
    strips: { label: string; data: Buffer }[],
    signal?: AbortSignal,
    video?: Buffer,
    rubric: ReviewRubric = 'stock',
  ): Promise<FeedbackSceneOutput & { watched?: 'video' | 'frames' }> {
    const images = strips.map((s) => ({
      label: `${FEEDBACK_STRIP_LABEL} ${s.label}:`,
      data: s.data,
      mime: 'image/jpeg',
    }));
    const opts = { images, temperature: 0.2, maxTokens: 6000, signal, rubric };
    if (video && !this.visionRefusesVideo) {
      try {
        const out = await this.run(
          'feedback.scene',
          FeedbackSceneOutputSchema,
          { ...input, watching: true },
          {
            ...opts,
            video: [{ label: `${SCENE_WATCH_LABEL}:`, data: video, mime: 'video/mp4' }],
            watcher: 'vision',
          },
        );
        return { ...out, watched: 'video' };
      } catch (err) {
        if (!this.refusedVideo(err, 'feedback.scene')) throw err;
      }
    }
    const out = await this.run(
      'feedback.scene',
      FeedbackSceneOutputSchema,
      { ...input, watching: false },
      opts,
    );
    return video ? { ...out, watched: 'frames' } : out;
  }

  /** The vision endpoint answered that it takes no video: the audio-visual model watches from then on. */
  private visionRefusesVideo = false;

  /** Whether an error is the vision endpoint refusing a video part; remembers it (docs/design/ai-review.md). */
  private refusedVideo(err: unknown, task: LlmTaskId): boolean {
    if (!(err instanceof LlmError)) return false;
    const text = `${err.message} ${err.body ?? ''}`;
    // A 400 naming the video part, or an adapter whose API takes no video at all (Anthropic's)
    const status = err.status;
    const refused = status === 400 || status === 415 || status === 422 || status === undefined;
    if (!refused || !/video/i.test(text)) return false;
    this.visionRefusesVideo = true;
    this.deps.log?.info(
      { task, model: this.vision.model, err: text.slice(0, 200) },
      'the vision model takes no video; the audio-visual model watches instead',
    );
    return true;
  }

  /** Who watches a take whole: the vision model, else the audio-visual model; null when neither can. */
  get watcher(): 'vision' | 'omni' | null {
    if (!this.visionRefusesVideo) return 'vision';
    return this.deps.omni ? 'omni' : null;
  }

  /**
   * A take watched whole (docs/design/ai-review.md#takes-watched-whole): the cast's references, then the take as a
   * video, to the vision model (or the audio-visual model when the vision model takes no video).
   */
  async watchTake(
    input: TakeWatchInput,
    references: { name: string; data: Buffer }[],
    video: Buffer,
    signal?: AbortSignal,
  ): Promise<{ out: TakeWatchOutput; via: 'vision' | 'omni'; model: string }> {
    const images = references.map((r) => ({
      label: `${WATCH_REFERENCE_LABEL} ${r.name}:`,
      data: r.data,
      mime: 'image/png',
    }));
    const call = (watcher: 'vision' | 'omni') =>
      this.run('take.watch', TakeWatchOutputSchema, input, {
        images,
        video: [{ label: `${TAKE_WATCH_LABEL}:`, data: video, mime: 'video/mp4' }],
        watcher,
        temperature: 0,
        maxTokens: 2500,
        signal,
      });
    const first = this.watcher;
    if (!first) throw new AppError('llm_error', 'no model that watches video is configured', [], false);
    if (first === 'vision') {
      try {
        return { out: await call('vision'), via: 'vision', model: this.vision.model };
      } catch (err) {
        if (!this.refusedVideo(err, 'take.watch') || !this.deps.omni) throw err;
      }
    }
    return { out: await call('omni'), via: 'omni', model: this.deps.omni!.model };
  }

  /** One character's or element's references reviewed by the vision model (docs/design/ai-review.md#how-a-review-runs). */
  reviewCast(
    input: CastReviewInput,
    references: { label: string; data: Buffer }[],
    signal?: AbortSignal,
  ): Promise<StageReviewOutput> {
    return this.run('cast.review', StageReviewOutputSchema, input, {
      images: references.map((r) => ({
        label: `${CAST_REFERENCE_LABEL} ${r.label}:`,
        data: r.data,
        mime: 'image/png',
      })),
      temperature: 0.2,
      maxTokens: 4000,
      signal,
    });
  }

  /** The screenplay before the cast is made (docs/design/ai-review.md#how-a-review-runs). */
  reviewScreenplay(input: ScreenplayReviewInput, signal?: AbortSignal): Promise<StageReviewOutput> {
    return this.run('screenplay.review', StageReviewOutputSchema, input, {
      temperature: 0.2,
      maxTokens: 8000,
      signal,
    });
  }

  /** The screenplay rewritten where a review asks (docs/design/ai-review.md#how-a-review-runs). */
  reviseScreenplay(input: ScreenplayReviseInput, signal?: AbortSignal): Promise<ScreenplayReviseOutput> {
    return this.run('screenplay.revise', ScreenplayReviseOutputSchema, input, {
      temperature: 0.6,
      maxTokens: 12000,
      signal,
    });
  }

  /**
   * One scene blocked for its previz (docs/design/previz.md#the-blocking). Its answer is small, but a model that
   * reasons spends most of its tokens placing everyone (qwen3.8-max cut a re-blocking with its checks at 8000), and
   * qwen4-max reasoned through all 32,000 of a re-blocking's tokens and answered nothing: its reasoning is capped at
   * PREVIZ_BLOCK_REASONING_TOKENS, which leaves the answer its own room.
   */
  blockScene(input: PrevizBlockInput, signal?: AbortSignal, model?: string): Promise<PrevizBlockOutput> {
    return this.run('previz.block', PrevizBlockOutputSchema, input, {
      temperature: 0.3,
      // the answer may take 32,000: a project's own model then has 64,000 in all for its reasoning (the text model's
      // calls stay at the studio's ceiling)
      maxTokens: 32_000,
      reasoningBudget: PREVIZ_BLOCK_REASONING_TOKENS,
      signal,
      // the project's blocking model (settings.previz.model), on the text endpoint
      ...(model ? { model } : {}),
    });
  }

  /** One scene's previz, each shot's strip (start, middle and end) attached in shot order. */
  reviewPrevizScene(
    input: PrevizSceneReviewInput,
    strips: { label: string; data: Buffer }[],
    signal?: AbortSignal,
  ): Promise<StageReviewOutput> {
    return this.run('previz.review', StageReviewOutputSchema, input, {
      images: strips.map((f) => ({
        label: `Shot ${f.label} (start, middle, end):`,
        data: f.data,
        mime: 'image/jpeg',
      })),
      temperature: 0.2,
      maxTokens: 8000,
      signal,
    });
  }

  /** One storyboarded scene, its frames attached in shot order. */
  reviewStoryboardScene(
    input: StoryboardSceneReviewInput,
    frames: { label: string; data: Buffer }[],
    signal?: AbortSignal,
  ): Promise<StageReviewOutput> {
    return this.run('storyboard.review', StageReviewOutputSchema, input, {
      images: frames.map((f) => ({ label: `Frame ${f.label}:`, data: f.data, mime: 'image/png' })),
      temperature: 0.2,
      maxTokens: 8000,
      signal,
    });
  }

  /** One scene's sound, heard in its video (the audio-visual model): dialogue, sound and the transcript. */
  feedbackListen(
    input: FeedbackSceneInput,
    video: Buffer,
    signal?: AbortSignal,
  ): Promise<FeedbackSceneOutput> {
    return this.run('feedback.listen', FeedbackSceneOutputSchema, input, {
      video: [{ label: `${SCENE_VIDEO_LABEL}:`, data: video, mime: 'video/mp4' }],
      temperature: 0.2,
      maxTokens: 8000,
      signal,
    });
  }

  /**
   * A designed sound heard where it plays (docs/design/sound-design.md#review-by-the-audio-visual-model-and-re-edit):
   * the audio-visual model's scores, issues and edits.
   */
  reviewSound(input: SoundReviewInput, video: Buffer, signal?: AbortSignal): Promise<SoundReviewOutput> {
    return this.run('sound.review', SoundReviewOutputSchema, input, {
      video: [{ label: `${SOUND_VIDEO_LABEL}:`, data: video, mime: 'video/mp4' }],
      temperature: 0.2,
      maxTokens: 3000,
      signal,
    });
  }

  /** What a take sounds like (docs/design/continuity.md#quality-checks-in-the-gate), watched by the audio-visual model. */
  checkSound(input: SoundCheckInput, video: Buffer, signal?: AbortSignal): Promise<SoundCheckOutput> {
    return this.run('sound.check', SoundCheckOutputSchema, input, {
      video: [{ label: `${TAKE_VIDEO_LABEL}:`, data: video, mime: 'video/mp4' }],
      temperature: 0,
      maxTokens: 2000,
      signal,
    });
  }

  /** The whole film, from its scene reviews and the run's numbers (text only). */
  feedbackFilm(
    input: FeedbackFilmInput,
    signal?: AbortSignal,
    rubric: ReviewRubric = 'stock',
  ): Promise<FeedbackFilmOutput> {
    return this.run('feedback.film', FeedbackFilmOutputSchema, input, {
      temperature: 0.3,
      maxTokens: 6000,
      signal,
      rubric,
    });
  }

  /** Rule V4: each speaker's reference voice, then the take's audio. */
  judgeVoices(
    input: VoiceJudgeInput,
    references: Map<string, Buffer>,
    takeAudio: Buffer,
    signal?: AbortSignal,
  ): Promise<VoiceJudgeOutput> {
    const audio: LabelledAudio[] = [];
    for (const s of input.speakers) {
      const ref = references.get(s.characterId);
      if (ref)
        audio.push({
          label: `${VOICE_REFERENCE_LABEL} ${s.characterId} (${s.name}):`,
          data: ref,
          format: 'wav',
        });
    }
    audio.push({ label: `${TAKE_AUDIO_LABEL}:`, data: takeAudio, format: 'wav' });
    return this.run('voice.judge', VoiceJudgeOutputSchema, input, { audio, temperature: 0, signal });
  }

  planScore(input: ScorePlanInput, signal?: AbortSignal): Promise<ScorePlanOutput> {
    return this.run('score.plan', ScorePlanOutputSchema, input, { temperature: 0.6, signal });
  }

  planSfx(input: SfxPlanInput, signal?: AbortSignal): Promise<SfxPlanOutput> {
    return this.run('sfx.plan', SfxPlanOutputSchema, input, { temperature: 0.4, signal });
  }

  /**
   * Where each character is in one frame of a master take, the frame padded to a square picture
   * (docs/design/coverage.md#where-everyone-is).
   */
  locateCast(input: CoverageLocateInput, frame: Buffer, signal?: AbortSignal): Promise<CoverageLocateOutput> {
    return this.run('coverage.locate', CoverageLocateOutputSchema, input, {
      images: [{ label: `${LOCATE_FRAME_LABEL}:`, data: frame, mime: 'image/png' }],
      temperature: 0,
      maxTokens: 1500,
      signal,
    });
  }

  /** What is heard in a master take, with times (docs/design/coverage.md#what-is-heard). */
  hearTake(input: CoverageHearInput, video: Buffer, signal?: AbortSignal): Promise<CoverageHearOutput> {
    return this.run('coverage.hear', CoverageHearOutputSchema, input, {
      video: [{ label: `${TAKE_VIDEO_LABEL}:`, data: video, mime: 'video/mp4' }],
      temperature: 0.1,
      maxTokens: 8000,
      signal,
    });
  }

  /** Where the subject is in each frame (docs/design/finishing.md#auto-reframe-and-cut-downs). */
  focus(input: FocusInput, frames: Buffer[], signal?: AbortSignal): Promise<FocusOutput> {
    return this.run('reframe.focus', FocusOutputSchema, input, {
      images: frames.map((data, i) => ({ label: `${FOCUS_FRAME_LABEL} ${i}:`, data, mime: 'image/png' })),
      temperature: 0,
      signal,
    });
  }

  /** The best thumbnails among candidate frames (docs/design/finishing.md#thumbnails). */
  pickThumbnails(
    input: ThumbnailPickInput,
    frames: Buffer[],
    signal?: AbortSignal,
  ): Promise<ThumbnailPickOutput> {
    return this.run('thumbnail.pick', ThumbnailPickOutputSchema, input, {
      images: frames.map((data, i) => ({ label: `${FOCUS_FRAME_LABEL} ${i}:`, data, mime: 'image/png' })),
      temperature: 0,
      signal,
    });
  }

  /** One frame described for search (docs/design/search.md#captions). */
  /** The brief adapted for the video model (docs/design/first-pass.md#the-brief-adapted-for-the-video-model). */
  adaptBrief(input: BriefAdaptInput, signal?: AbortSignal): Promise<BriefAdaptOutput> {
    return this.run('brief.adapt', BriefAdaptOutputSchema, input, { temperature: 0.3, signal });
  }

  /** A reference as it is drawn, against its subject and the earlier views (docs/design/first-pass.md). */
  checkReference(
    input: ReferenceCheckInput,
    earlier: Buffer[],
    drawn: Buffer,
    signal?: AbortSignal,
  ): Promise<ReferenceCheckOutput> {
    return this.run('reference.check', ReferenceCheckOutputSchema, input, {
      images: [
        ...earlier.map((data, i) => ({
          label: `${REFERENCE_CHECK_EARLIER_LABEL} ${i + 1}:`,
          data,
          mime: 'image/png',
        })),
        { label: REFERENCE_CHECK_NEW_LABEL, data: drawn, mime: 'image/png' },
      ],
      temperature: 0,
      signal,
    });
  }

  /** The shot's text as its first frame shows it (docs/design/first-pass.md#the-video-reads-its-first-frame). */
  reconcileFrame(
    input: FrameReconcileInput,
    frame: Buffer,
    signal?: AbortSignal,
    opening?: Buffer,
    /** At most this many tokens of reasoning (docs/design/ai-gateway.md#reasoning); unset: the model's own. */
    reasoningBudget?: number,
  ): Promise<FrameReconcileOutput> {
    return this.run('frame.reconcile', FrameReconcileOutputSchema, input, {
      images: [
        { label: RECONCILE_FRAME_LABEL, data: frame, mime: 'image/png' },
        ...(opening ? [{ label: RECONCILE_OPENING_LABEL, data: opening, mime: 'image/png' }] : []),
      ],
      temperature: 0,
      signal,
      ...(reasoningBudget !== undefined ? { reasoningBudget } : {}),
    });
  }

  captionFrame(input: FrameCaptionInput, frame: Buffer, signal?: AbortSignal): Promise<FrameCaptionOutput> {
    return this.run('frame.caption', FrameCaptionOutputSchema, input, {
      images: [{ label: `${FOCUS_FRAME_LABEL} 0:`, data: frame, mime: 'image/png' }],
      temperature: 0.2,
      maxTokens: 300,
      signal,
    });
  }

  translate(input: TranslateInput, signal?: AbortSignal): Promise<TranslateOutput> {
    return this.run('dialogue.translate', TranslateOutputSchema, input, { temperature: 0.3, signal });
  }

  analyzeFootage(
    input: FootageAnalyzeInput,
    thumbnails: LabelledImage[],
    signal?: AbortSignal,
  ): Promise<FootageAnalyzeOutput> {
    return this.run('footage.analyze', FootageAnalyzeOutputSchema, input, {
      images: thumbnails,
      temperature: 0.4,
      signal,
    });
  }
}
