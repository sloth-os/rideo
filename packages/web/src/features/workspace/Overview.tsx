import {
  DIALOGUE_LEVELS,
  type DialogueLevel,
  type DialogueMode,
  FREESOUND_LICENSE_IDS,
  FREESOUND_LICENSES,
  formatDuration,
  isTerminalJob,
  LATEST_PROMPT_VERSION,
  type PrevizFrameGuide,
  type PrevizLook,
  type PrevizTakes,
  type PrevizVideoGuide,
  type ProjectSettings,
  withSettingsDefaults,
  workflowFor,
} from '@rideo/shared';
import {
  Bot,
  Check,
  CircleAlert,
  Copy,
  Download,
  FolderSync,
  HardDrive,
  RotateCcw,
  Settings2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { JobRow } from '../../components/JobProgress';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Field,
  Input,
  Progress,
  SectionHeader,
  Select,
} from '../../components/ui';
import { WorkflowStepper } from '../../components/WorkflowStepper';
import { api } from '../../lib/api';
import { useProjectRole } from '../../lib/auth';
import { useConfig } from '../../lib/config';
import { serverUrl } from '../../lib/runtime';
import { useProject } from '../../store/project';
import { reportError, useUi } from '../../store/ui';
import { workspaceEnabled, workspaceId } from '../../workspace';
import { exportProject } from '../dashboard/ProjectFiles';
import { PublicLinksCard } from '../links/PublicLinks';
import { ReviewsCard } from '../review/ReviewsCard';
import { BrandCard } from './BrandCard';
import { MembersCard } from './MembersCard';
import { RecipesCard } from './RecipesCard';

function SettingsDialog({
  open,
  onClose,
  settings,
  projectId,
}: {
  open: boolean;
  onClose: () => void;
  settings: ProjectSettings;
  projectId: string;
}) {
  // An older project's settings lack what was added since: the dialog shows (and saves) the defaults that apply
  const [s, setS] = useState(() => withSettingsDefaults(settings));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.updateProject(projectId, {
        settings: {
          targetDurationSec: s.targetDurationSec,
          pilotDurationSec: s.pilotDurationSec,
          autopilot: s.autopilot,
          consistency: s.consistency,
          approvals: s.approvals,
          generation: s.generation,
          watermark: s.watermark,
          disclosure: s.disclosure,
          dialogue: s.dialogue,
          storyboard: s.storyboard,
          // an empty blocking model is the text model's
          previz: { ...s.previz, model: s.previz.model.trim() || 'auto' },
          feedback: s.feedback,
          review: s.review,
          brief: s.brief,
          coverage: s.coverage,
          freesound: s.freesound,
        },
      });
      useUi.getState().toast('Settings saved', 'success');
      onClose();
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };
  // A review bar (docs/design/first-pass.md#the-gate-at-8): a score out of 10, in half points within its range
  const reviewBar = (
    label: string,
    value: number,
    min: number,
    max: number,
    onChange: (v: number) => void,
    testid: string,
  ) => (
    <Field label={label}>
      <Input
        type="number"
        step={0.5}
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, Math.round(v * 2) / 2)));
        }}
        data-testid={testid}
      />
    </Field>
  );
  const toggle = (label: string, checked: boolean, onChange: (v: boolean) => void, name: string) => (
    <label className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] border border-border bg-surface-2 px-3 py-2 text-[13px]">
      {label}
      <input
        type="checkbox"
        name={name}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-[var(--color-accent)]"
      />
    </label>
  );
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Project settings"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={save} data-testid="settings-save">
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Target length (min)">
            <Input
              type="number"
              min={1}
              max={180}
              value={Math.round(s.targetDurationSec / 60)}
              onChange={(e) => setS({ ...s, targetDurationSec: Math.max(10, Number(e.target.value) * 60) })}
            />
          </Field>
          <Field label="Pilot clip (s)">
            <Input
              type="number"
              min={10}
              max={180}
              value={s.pilotDurationSec}
              onChange={(e) =>
                setS({ ...s, pilotDurationSec: Math.min(180, Math.max(10, Number(e.target.value))) })
              }
            />
          </Field>
          <Field label="Consistency judge">
            <Select
              value={s.consistency.judge}
              onChange={(e) =>
                setS({
                  ...s,
                  consistency: { ...s.consistency, judge: e.target.value as 'vision-llm' | 'off' },
                })
              }
            >
              <option value="vision-llm">Vision LLM</option>
              <option value="off">Off (takes stay unverified)</option>
            </Select>
          </Field>
          <Field label="Threshold">
            <Input
              type="number"
              step={0.05}
              min={0}
              max={1}
              value={s.consistency.threshold}
              onChange={(e) =>
                setS({ ...s, consistency: { ...s.consistency, threshold: Number(e.target.value) } })
              }
            />
          </Field>
        </div>
        {toggle(
          'Autopilot: run each stage’s generation automatically',
          s.autopilot,
          (v) => setS({ ...s, autopilot: v }),
          'autopilot',
        )}
        {toggle(
          'Generate audio with video',
          s.generation.includeAudio,
          (v) => setS({ ...s, generation: { ...s.generation, includeAudio: v } }),
          'includeAudio',
        )}
        {toggle(
          'Render consecutive shots in one request when the video model is multi-shot',
          s.generation.multiShot === 'auto',
          (v) => setS({ ...s, generation: { ...s.generation, multiShot: v ? 'auto' : 'off' } }),
          'multiShot',
        )}
        {toggle(
          'Render a sequence again when the split misses its cuts',
          s.generation.rerenderMissedCuts,
          (v) => setS({ ...s, generation: { ...s.generation, rerenderMissedCuts: v } }),
          'rerenderMissedCuts',
        )}
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
          <Field label="A sequence on a model that takes a frame or references">
            <Select
              name="sequenceStart"
              value={s.generation.sequenceStart}
              onChange={(e) =>
                setS({
                  ...s,
                  generation: { ...s.generation, sequenceStart: e.target.value as 'frame' | 'references' },
                })
              }
            >
              <option value="references">The whole scene from its references, no frame</option>
              <option value="frame">From its first shot’s frame</option>
            </Select>
          </Field>
          <Field label="Renders of a scene while a shot fails">
            <Input
              type="number"
              name="sequenceRenders"
              min={1}
              max={3}
              value={s.generation.sequenceRenders}
              onChange={(e) =>
                setS({
                  ...s,
                  generation: {
                    ...s.generation,
                    sequenceRenders: Math.min(3, Math.max(1, Math.round(Number(e.target.value) || 1))),
                  },
                })
              }
            />
          </Field>
        </div>
        <div
          className="rounded-[var(--radius-control)] border border-border p-3"
          data-testid="coverage-settings"
        >
          <p className="mb-2 text-[13px] font-medium">Coverage</p>
          <div className="space-y-1">
            <Field label="A scene’s take (a model that plays a scene from its references; the camera locked)">
              <Select
                name="sceneTake"
                value={s.generation.sceneTake}
                onChange={(e) =>
                  setS({
                    ...s,
                    generation: { ...s.generation, sceneTake: e.target.value as 'cuts' | 'master' },
                  })
                }
                data-testid="scene-take"
              >
                <option value="master">One master take, every shot cut from it</option>
                <option value="cuts">Its shots one after another</option>
              </Select>
            </Field>
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
              <Field label="Largest punch-in (2: half the take’s rows)">
                <Input
                  type="number"
                  step={0.1}
                  min={1}
                  max={3}
                  value={s.coverage.maxPunch}
                  disabled={s.generation.sceneTake !== 'master'}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v))
                      setS({
                        ...s,
                        coverage: {
                          ...s.coverage,
                          maxPunch: Math.min(3, Math.max(1, Math.round(v * 10) / 10)),
                        },
                      });
                  }}
                  data-testid="coverage-max-punch"
                />
              </Field>
              <Field label="Sharpen a punched-in shot (0: never)">
                <Input
                  type="number"
                  step={0.1}
                  min={0}
                  max={1.5}
                  value={s.coverage.sharpen}
                  disabled={s.generation.sceneTake !== 'master'}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v))
                      setS({
                        ...s,
                        coverage: {
                          ...s.coverage,
                          sharpen: Math.min(1.5, Math.max(0, Math.round(v * 10) / 10)),
                        },
                      });
                  }}
                  data-testid="coverage-sharpen"
                />
              </Field>
            </div>
            {toggle(
              'A long hold on the whole frame becomes a slow push toward who is in it',
              s.coverage.push,
              (v) => setS({ ...s, coverage: { ...s.coverage, push: v } }),
              'coveragePush',
            )}
          </div>
        </div>
        <div
          className="rounded-[var(--radius-control)] border border-border p-3"
          data-testid="continuity-settings"
        >
          <p className="mb-2 text-[13px] font-medium">Continuity and quality</p>
          <div className="space-y-1">
            {toggle(
              'Continuity-aware prompts (scene line, voices, physics; prompt version 2)',
              s.generation.promptVersion >= 2,
              (v) =>
                setS({ ...s, generation: { ...s.generation, promptVersion: v ? LATEST_PROMPT_VERSION : 1 } }),
              'promptVersion',
            )}
            {toggle(
              'Check every take for jumps and physics, and retry the ones that fail',
              s.consistency.qualityChecks,
              (v) => setS({ ...s, consistency: { ...s.consistency, qualityChecks: v } }),
              'qualityChecks',
            )}
            {toggle(
              'Only the cast may appear: another person or animal fails the take',
              s.consistency.castOnly,
              (v) => setS({ ...s, consistency: { ...s.consistency, castOnly: v } }),
              'castOnly',
            )}
            {toggle(
              'Correct a flagged frame by editing it, not drawing it again',
              s.consistency.frameEdits,
              (v) => setS({ ...s, consistency: { ...s.consistency, frameEdits: v } }),
              'frameEdits',
            )}
            <Field label="Checking each frame against its shot">
              <Select
                value={s.consistency.stagingReasoning}
                onChange={(e) =>
                  setS({
                    ...s,
                    consistency: {
                      ...s.consistency,
                      stagingReasoning: e.target.value as 'full' | 'short',
                    },
                  })
                }
                data-testid="staging-reasoning"
              >
                <option value="short">Brief reasoning: about three times faster, the same decisions</option>
                <option value="full">Full reasoning: slowest</option>
              </Select>
            </Field>
            {toggle(
              'Music in a take fails it: generate it again (each retry is a paid take)',
              s.consistency.rejectMusic,
              (v) => setS({ ...s, consistency: { ...s.consistency, rejectMusic: v } }),
              'rejectMusic',
            )}
            {toggle(
              'Watch each scene’s takes before the edit and generate again the shots that break it',
              s.review.scenes,
              (v) => setS({ ...s, review: { ...s.review, scenes: v } }),
              'reviewScenes',
            )}
            {toggle(
              'Watch every take whole, not only some of its frames, and retry the ones that fail',
              s.review.watchTakes,
              (v) => setS({ ...s, review: { ...s.review, watchTakes: v } }),
              'reviewWatchTakes',
            )}
            {toggle(
              'Adapt the brief to what the video model can film before it is written',
              s.brief.adapt,
              (v) => setS({ ...s, brief: { adapt: v } }),
              'briefAdapt',
            )}
            {toggle(
              'Review the cast’s references before the cast is locked',
              s.review.cast,
              (v) => setS({ ...s, review: { ...s.review, cast: v } }),
              'reviewCast',
            )}
            {toggle(
              'Review the previz of the Director’s desk before the storyboard',
              s.review.previz,
              (v) => setS({ ...s, review: { ...s.review, previz: v } }),
              'reviewPreviz',
            )}
            {toggle(
              'Review the scenes production writes before they are planned',
              s.review.extensions,
              (v) => setS({ ...s, review: { ...s.review, extensions: v } }),
              'reviewExtensions',
            )}
            {toggle(
              'Review the cut, every take and every scene, before it is exported',
              s.review.cut,
              (v) => setS({ ...s, review: { ...s.review, cut: v } }),
              'reviewCut',
            )}
            <Field label="Shots a scene review may generate again (0: watch only)">
              <Input
                type="number"
                min={0}
                max={6}
                value={s.review.sceneFixes}
                onChange={(e) =>
                  setS({
                    ...s,
                    review: {
                      ...s.review,
                      sceneFixes: Math.min(6, Math.max(0, Math.round(Number(e.target.value)))),
                    },
                  })
                }
                data-testid="review-scene-fixes"
              />
            </Field>
            <Field label="Screenplay drafts, the best reviewed kept (each extra draft costs more and takes longer)">
              <Input
                type="number"
                min={1}
                max={3}
                value={s.review.screenplayDrafts}
                // Without a review of the screenplay there is nothing to choose by: one draft is written
                disabled={!s.review.screenplay}
                onChange={(e) =>
                  setS({
                    ...s,
                    review: {
                      ...s.review,
                      screenplayDrafts: Math.min(3, Math.max(1, Math.round(Number(e.target.value)))),
                    },
                  })
                }
                data-testid="review-screenplay-drafts"
              />
            </Field>
            <div className="pt-1" data-testid="review-gates">
              <p className="mb-1 text-[12px] font-medium">Review gates</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {reviewBar(
                  'A step passes at (overall)',
                  s.review.threshold,
                  5,
                  9.5,
                  (threshold) => setS({ ...s, review: { ...s.review, threshold } }),
                  'review-threshold',
                )}
                {reviewBar(
                  'A scene passes at (overall)',
                  s.review.sceneThreshold,
                  4,
                  9.5,
                  (sceneThreshold) => setS({ ...s, review: { ...s.review, sceneThreshold } }),
                  'review-scene-threshold',
                )}
                {reviewBar(
                  'Every dimension at least',
                  s.review.minDimension,
                  0,
                  10,
                  (minDimension) => setS({ ...s, review: { ...s.review, minDimension } }),
                  'review-min-dimension',
                )}
              </div>
            </div>
            {toggle(
              'Watch each export and write feedback',
              s.feedback.auto,
              (v) => setS({ ...s, feedback: { auto: v } }),
              'feedbackAuto',
            )}
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2" data-testid="review-yardstick">
              <Field label="Scenes and the film are scored">
                <Select
                  value={s.review.rubric}
                  onChange={(e) =>
                    setS({ ...s, review: { ...s.review, rubric: e.target.value as 'stock' | 'anchored' } })
                  }
                  data-testid="review-rubric"
                >
                  <option value="anchored">On finished films: 8 is a flaw a viewer does not notice</option>
                  <option value="stock">Stock: the first rubric</option>
                </Select>
              </Field>
              <Field label="Each review watched, the scores averaged">
                <Input
                  type="number"
                  min={1}
                  max={5}
                  value={s.review.judgeSamples}
                  onChange={(e) =>
                    setS({
                      ...s,
                      review: {
                        ...s.review,
                        judgeSamples: Math.min(5, Math.max(1, Math.round(Number(e.target.value) || 1))),
                      },
                    })
                  }
                  data-testid="review-judge-samples"
                />
              </Field>
            </div>
            {toggle(
              'Watch each scene’s video in the feedback, not only its stills',
              s.review.watchScenes,
              (v) => setS({ ...s, review: { ...s.review, watchScenes: v } }),
              'reviewWatchScenes',
            )}
          </div>
          <p className="mt-2 text-[12px] text-muted">
            Switching the prompt version makes current storyboard frames outdated.
          </p>
        </div>
        <div className="rounded-[var(--radius-control)] border border-border p-3">
          <p className="mb-2 text-[13px] font-medium">Director’s desk</p>
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
            {toggle(
              'Stage the storyboarded scenes in 3D and review their previz before the storyboard',
              s.previz.enabled,
              (v) => setS({ ...s, previz: { ...s.previz, enabled: v } }),
              'previzEnabled',
            )}
            {toggle(
              'Block each scene with a model: marks, poses and walks per shot',
              s.previz.blocking,
              (v) => setS({ ...s, previz: { ...s.previz, blocking: v } }),
              'previzBlocking',
            )}
            <Field label="Blocking model (auto: the studio’s 3D-Editor model)">
              <Input
                value={s.previz.model}
                placeholder="auto"
                maxLength={120}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                disabled={!s.previz.blocking}
                onChange={(e) => setS({ ...s, previz: { ...s.previz, model: e.target.value } })}
                data-testid="previz-model"
              />
            </Field>
            <Field label="Previz look">
              <Select
                value={s.previz.look}
                onChange={(e) => setS({ ...s, previz: { ...s.previz, look: e.target.value as PrevizLook } })}
                data-testid="previz-look"
              >
                <option value="colour">Colour: each cast member and thing in its own plain colour</option>
                <option value="clay">Clay: every figure and thing grey</option>
              </Select>
            </Field>
            {toggle(
              'Tell frames and takes the desk’s facts: who stands where, the light, the moves',
              s.previz.facts,
              (v) => setS({ ...s, previz: { ...s.previz, facts: v } }),
              'previzFacts',
            )}
            <Field label="Frames and their previz">
              <Select
                value={s.previz.frameGuide}
                onChange={(e) =>
                  setS({ ...s, previz: { ...s.previz, frameGuide: e.target.value as PrevizFrameGuide } })
                }
                data-testid="previz-frame-guide"
              >
                <option value="exact">Exact: keep its composition, framing, poses and positions</option>
                <option value="loose">Loose: keep sides, places, facings and light; frame freely</option>
                <option value="off">Off: draw frames from their words and references</option>
              </Select>
            </Field>
            <Field label="Takes of previz shots">
              <Select
                value={s.previz.takes}
                onChange={(e) =>
                  setS({ ...s, previz: { ...s.previz, takes: e.target.value as PrevizTakes } })
                }
                data-testid="previz-takes"
              >
                <option value="previz">Re-render the previz clip</option>
                <option value="frame">Animate the approved frame</option>
                <option value="route">By shot: re-render wordless moves, animate the rest</option>
              </Select>
            </Field>
            <Field label="A re-rendered take keeps">
              <Select
                value={s.previz.videoGuide}
                onChange={(e) =>
                  setS({ ...s, previz: { ...s.previz, videoGuide: e.target.value as PrevizVideoGuide } })
                }
                data-testid="previz-video-guide"
              >
                <option value="blueprint">Everything but the looks</option>
                <option value="motion">Only the camera, paths and timing</option>
              </Select>
            </Field>
          </div>
          <p className="mt-2 text-[12px] text-muted">
            Off: the project goes from Resources to the Storyboard, which draws its frames without a previz.
            The blocking model is any model the text model’s endpoint serves; a new model or look applies from
            the next staging. Facts and the frames’ previz change the frames’ requests: frames drawn before
            are outdated.
          </p>
        </div>
        <div className="rounded-[var(--radius-control)] border border-border p-3">
          <p className="mb-2 text-[13px] font-medium">Storyboard</p>
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
            {toggle(
              'Storyboard the first scenes before the pilot',
              s.storyboard.enabled,
              (v) => setS({ ...s, storyboard: { ...s.storyboard, enabled: v } }),
              'storyboardEnabled',
            )}
            {toggle(
              'Storyboard every production scene, reviewed and approved, before its video',
              s.storyboard.production,
              (v) => setS({ ...s, storyboard: { ...s.storyboard, production: v } }),
              'storyboardProduction',
            )}
            {toggle(
              'Draw each scene’s set empty first and give it to every frame',
              s.storyboard.plate,
              (v) => setS({ ...s, storyboard: { ...s.storyboard, plate: v } }),
              'storyboardPlate',
            )}
            <Field label="Scenes to storyboard">
              <Input
                type="number"
                min={1}
                max={50}
                value={s.storyboard.scenes}
                onChange={(e) =>
                  setS({
                    ...s,
                    storyboard: {
                      ...s.storyboard,
                      scenes: Math.min(50, Math.max(1, Number(e.target.value))),
                    },
                  })
                }
                data-testid="storyboard-scenes"
              />
            </Field>
          </div>
        </div>
        <div className="rounded-[var(--radius-control)] border border-border p-3">
          <p className="mb-2 text-[13px] font-medium">Dialogue</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Spoken lines">
              <Select
                value={s.dialogue.mode}
                onChange={(e) =>
                  setS({ ...s, dialogue: { ...s.dialogue, mode: e.target.value as DialogueMode } })
                }
                data-testid="dialogue-mode"
              >
                <option value="tts">Locked voices (TTS) + lip sync</option>
                <option value="native">Model audio, checked against the voices</option>
                <option value="off">Off (captions only)</option>
              </Select>
            </Field>
            <Field label="Language level">
              <Select
                value={s.dialogue.level}
                onChange={(e) =>
                  setS({ ...s, dialogue: { ...s.dialogue, level: e.target.value as DialogueLevel } })
                }
                data-testid="dialogue-level"
              >
                <option value="any">Any</option>
                {(Object.keys(DIALOGUE_LEVELS) as (keyof typeof DIALOGUE_LEVELS)[]).map((l) => (
                  <option key={l} value={l}>
                    {DIALOGUE_LEVELS[l].label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="mt-2 space-y-1">
            {toggle(
              'Lip-sync pass when the video model cannot take the dialogue',
              s.dialogue.lipSync,
              (v) => setS({ ...s, dialogue: { ...s.dialogue, lipSync: v } }),
              'lipSync',
            )}
            {toggle(
              'Check speakers against their voices (model audio)',
              s.consistency.judgeVoices,
              (v) => setS({ ...s, consistency: { ...s.consistency, judgeVoices: v } }),
              'judgeVoices',
            )}
          </div>
          <p className="mt-2 text-[12px] text-muted">
            Every character who speaks needs a locked voice (Cast). TTS dialogue plays on the timeline’s
            Dialogue track.
          </p>
        </div>
        {toggle(
          'Invisible watermark on generated media',
          s.watermark.enabled,
          (v) => setS({ ...s, watermark: { enabled: v } }),
          'watermark',
        )}
        <div className="rounded-[var(--radius-control)] border border-border p-3">
          <p className="mb-2 text-[13px] font-medium">Disclosure label</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Show">
              <Select
                value={s.disclosure.label}
                onChange={(e) =>
                  setS({
                    ...s,
                    disclosure: {
                      ...s.disclosure,
                      label: e.target.value as ProjectSettings['disclosure']['label'],
                    },
                  })
                }
                data-testid="disclosure-label"
              >
                <option value="auto">When real people appear</option>
                <option value="always">Always</option>
                <option value="off">Never (except real people)</option>
              </Select>
            </Field>
            <Field label="Text">
              <Input
                value={s.disclosure.text}
                maxLength={60}
                onChange={(e) => setS({ ...s, disclosure: { ...s.disclosure, text: e.target.value } })}
                data-testid="disclosure-text"
              />
            </Field>
            <Field label="Corner">
              <Select
                value={s.disclosure.position}
                onChange={(e) =>
                  setS({
                    ...s,
                    disclosure: {
                      ...s.disclosure,
                      position: e.target.value as ProjectSettings['disclosure']['position'],
                    },
                  })
                }
              >
                <option value="top_left">Top left</option>
                <option value="top_right">Top right</option>
                <option value="bottom_left">Bottom left</option>
                <option value="bottom_right">Bottom right</option>
              </Select>
            </Field>
          </div>
          <p className="mt-2 text-[12px] text-muted">
            Exports always carry C2PA Content Credentials. A visible label is added for the whole film; it
            cannot be turned off when a character's likeness is a real person (EU AI Act Article 50).
          </p>
        </div>
        {/* The licences of Freesound sounds the project may use (docs/design/freesound.md#licences) */}
        <div
          className="rounded-[var(--radius-control)] border border-border p-3"
          data-testid="freesound-licenses-setting"
        >
          <p className="mb-2 text-[13px] font-medium">Freesound licences</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {FREESOUND_LICENSE_IDS.map((id) =>
              toggle(
                `${FREESOUND_LICENSES[id].name}${FREESOUND_LICENSES[id].commercial === 'yes' ? '' : FREESOUND_LICENSES[id].commercial === 'no' ? ' (no commercial use)' : ' (limited)'}`,
                s.freesound.licenses.includes(id),
                (v) => {
                  const next = FREESOUND_LICENSE_IDS.filter((l) =>
                    l === id ? v : s.freesound.licenses.includes(l),
                  );
                  // At least one licence: the last one stays
                  if (next.length) setS({ ...s, freesound: { licenses: next } });
                },
                `freesound-license-${id}`,
              ),
            )}
          </div>
          <p className="mt-2 text-[12px] text-muted">
            What searches ask for and what may be placed in the cut. Every sound is credited in the export.
          </p>
        </div>
        {toggle(
          'Agents may approve gates and clips',
          s.approvals.allowAgents,
          (v) => setS({ ...s, approvals: { ...s.approvals, allowAgents: v } }),
          'allowAgents',
        )}
        {toggle(
          'Agents may override consistency checks',
          s.approvals.allowAgentOverrides,
          (v) => setS({ ...s, approvals: { ...s.approvals, allowAgentOverrides: v } }),
          'allowAgentOverrides',
        )}
      </div>
    </Dialog>
  );
}

export function Overview() {
  const { docs, workflow, jobs, syncIssues, projectId } = useProject();
  const cfg = useConfig();
  const [busy, setBusy] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reopen, setReopen] = useState('');
  const access = useProjectRole(docs?.project);
  if (!docs || !workflow || !projectId) return null;
  const project = docs.project;
  const current = workflow.stages[workflow.stageIndex];
  const gate = current?.gate;
  const active = Object.values(jobs).filter((j) => !isTerminalJob(j) && !j.parentId);
  const approve = async () => {
    if (!gate) return;
    setBusy('approve');
    try {
      await api.approve(projectId, gate.id);
      useUi.getState().toast(`${gate.title}: approved`, 'success');
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(null);
    }
  };
  // Under a subpath, and naming this browser when it keeps the projects (docs/design/browser-storage.md).
  const inBrowser = cfg?.features.storage === 'browser' || workspaceEnabled();
  const mcp = `claude mcp add --transport http rideo ${serverUrl('mcp')}${inBrowser ? `?workspace=${workspaceId()}` : ''}`;
  const exportFile = (
    <Button
      size="sm"
      icon={<Download className="size-3.5" />}
      onClick={() => void exportProject({ id: projectId, title: project.title }).catch(reportError)}
      data-testid="overview-export"
    >
      Export project file
    </Button>
  );
  const folder = `${cfg?.features.webdavRoot ?? '/rideo'}/projects/${projectId}/`;
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <SectionHeader
        title={project.title}
        subtitle={project.kind === 'story' ? project.brief.prompt || 'A generated film' : 'Footage edit'}
        actions={
          <Button
            icon={<Settings2 className="size-4" />}
            disabled={!access.can('project.manage')}
            title={access.can('project.manage') ? undefined : 'Directors change the settings'}
            onClick={() => setSettingsOpen(true)}
            data-testid="open-settings"
          >
            Settings
          </Button>
        }
      />
      <WorkflowStepper workflow={workflow} />
      {current ? (
        <Card className="p-4" data-testid="current-gate">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-medium tracking-wide text-muted uppercase">Current stage</div>
              <h3 className="text-lg font-semibold">{current.title}</h3>
              <p className="text-[13px] text-muted">{current.description}</p>
            </div>
            {gate && current.id !== 'brief' ? (
              <Button
                variant="primary"
                disabled={!gate.satisfied || !access.can('project.approve')}
                title={access.can('project.approve') ? undefined : 'Directors approve stages'}
                loading={busy === 'approve'}
                onClick={approve}
                data-testid="approve-gate"
                icon={<Check className="size-4" />}
              >
                {gate.title}
              </Button>
            ) : null}
          </div>
          {gate ? (
            <ul className="mt-3 space-y-1.5">
              {gate.requirements.map((r) => (
                <li
                  key={r.id}
                  className="flex items-start gap-2 text-[13px]"
                  data-requirement={r.id}
                  data-ok={r.ok}
                >
                  {r.ok ? (
                    <Check className="mt-0.5 size-4 shrink-0 text-success" />
                  ) : (
                    <X className="mt-0.5 size-4 shrink-0 text-warning" />
                  )}
                  <span>
                    {r.ok ? <span className="text-muted">{r.message}</span> : r.message}
                    {!r.ok && r.details?.length ? (
                      <span className="block text-[12px] text-muted">
                        {r.details.slice(0, 5).join(' · ')}
                      </span>
                    ) : null}
                  </span>
                </li>
              ))}
              {gate.requirements.length === 0 ? (
                <li className="text-[13px] text-muted">Nothing required — continue when ready.</li>
              ) : null}
            </ul>
          ) : (
            <p className="mt-3 text-[13px] text-muted">
              {workflow.done ? 'Done — an export is ready.' : 'Render an export to finish.'}
            </p>
          )}
          {workflow.stageIndex > 0 ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Select
                className="w-auto"
                value={reopen}
                onChange={(e) => setReopen(e.target.value)}
                aria-label="Stage to reopen"
              >
                <option value="">Reopen an earlier stage…</option>
                {workflowFor(project.kind)
                  .stages.slice(0, workflow.stageIndex)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
              </Select>
              <Button
                size="sm"
                icon={<RotateCcw className="size-3.5" />}
                disabled={!reopen}
                onClick={() =>
                  api
                    .reopen(projectId, reopen)
                    .then(() => setReopen(''))
                    .catch(reportError)
                }
              >
                Reopen
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}
      {project.kind === 'story' ? (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between text-[13px]">
            <span className="font-medium">Film length</span>
            <span className="tabular text-muted">
              {formatDuration(workflow.approvedDurationSec)} approved ·{' '}
              {formatDuration(workflow.plannedDurationSec)} planned ·{' '}
              {formatDuration(workflow.targetDurationSec)} target
            </span>
          </div>
          <div className="space-y-1.5">
            <Progress
              value={workflow.plannedDurationSec / Math.max(1, workflow.targetDurationSec)}
              label="planned"
            />
            <Progress
              value={workflow.approvedDurationSec / Math.max(1, workflow.targetDurationSec)}
              tone="success"
              label="approved"
            />
          </div>
        </Card>
      ) : null}
      {active.length ? (
        <div className="space-y-2 xl:hidden">
          <h3 className="text-[11px] font-medium tracking-wide text-muted uppercase">Running</h3>
          {active.map((j) => (
            <JobRow key={j.id} job={j} projectId={projectId} />
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="p-4">
          <div className="mb-2 flex items-center gap-2 font-medium">
            <Bot className="size-4 text-info" /> Let an agent drive
          </div>
          <p className="text-[13px] text-muted">
            Connect Claude Code (or any MCP client). Its actions appear here live and it can steer this page.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <code
              className="min-w-0 flex-1 truncate rounded bg-surface-2 px-2 py-1.5 font-mono text-[12px]"
              data-testid="mcp-command"
            >
              {mcp}
            </code>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Copy command"
              onClick={() =>
                navigator.clipboard?.writeText(mcp).then(() => useUi.getState().toast('Copied', 'success'))
              }
            >
              <Copy className="size-3.5" />
            </Button>
          </div>
        </Card>
        <MembersCard project={docs.project} />
        <ReviewsCard docs={docs} />
        <PublicLinksCard docs={docs} />
        <RecipesCard />
        <BrandCard project={docs.project} />
        {inBrowser ? (
          <Card className="p-4" data-testid="browser-project-card">
            <div className="mb-2 flex items-center gap-2 font-medium">
              <HardDrive className="size-4 text-warning" /> Stored in this browser
            </div>
            <p className="text-[13px] text-muted">
              Its documents, history and media are in this browser. Export a project file to keep a copy or to
              open it in another browser or studio.
            </p>
            <div className="mt-3">{exportFile}</div>
          </Card>
        ) : (
          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2 font-medium">
              <FolderSync className="size-4 text-muted" /> Assets on WebDAV
            </div>
            <p className="text-[13px] text-muted">
              Mount the share in Finder or Explorer; edits and files dropped into <code>inbox/</code> sync
              back here.
            </p>
            <div className="mt-2 font-mono text-[12px] break-all text-muted" data-testid="webdav-folder">
              {cfg?.features.davUrl ? `${cfg.features.davUrl.replace(/\/$/, '')}${folder}` : folder}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {exportFile}
              <Button
                size="sm"
                icon={<FolderSync className="size-3.5" />}
                onClick={() =>
                  api
                    .sync(projectId)
                    .then((r) =>
                      useUi
                        .getState()
                        .toast(
                          `Synced: ${r.changed.length} changed, ${r.imported.length} imported`,
                          'success',
                        ),
                    )
                    .catch(reportError)
                }
              >
                Sync now
              </Button>
            </div>
            {syncIssues.length ? (
              <ul className="mt-3 space-y-1">
                {syncIssues.map((i) => (
                  <li key={i.path} className="flex gap-2 text-[12px] text-warning">
                    <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {i.path}: {i.error}
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        )}
      </div>
      <div className="flex flex-wrap gap-2 text-[12px] text-muted">
        <Badge>{project.settings.aspectRatio}</Badge>
        <Badge>
          {project.settings.resolution.width}×{project.settings.resolution.height} @ {project.settings.fps}{' '}
          fps
        </Badge>
        <Badge>judge: {project.settings.consistency.judge}</Badge>
        <Badge>dialogue: {project.settings.dialogue.mode}</Badge>
        <Badge>threshold {project.settings.consistency.threshold}</Badge>
        {project.settings.autopilot ? <Badge tone="accent">autopilot</Badge> : null}
        <Badge>
          models: {project.settings.models.image} / {project.settings.models.video}
        </Badge>
      </div>
      <SettingsDialog
        key={JSON.stringify(project.settings)}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={project.settings}
        projectId={projectId}
      />
    </div>
  );
}
