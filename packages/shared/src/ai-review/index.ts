import { castIdsOf } from '../feedback';
import { previzEnabled, previzReviewSubject } from '../previz';
import { framingLedWith } from '../prompt';
import {
  DEFAULT_REVIEW_SETTINGS,
  REVIEW_DIMENSIONS,
  type ReviewDimension,
  type ReviewStage,
  type StageAction,
  type StageIssue,
  type StageRecommendation,
  type StageReview,
  type StageVerdict,
} from '../schemas/ai-review';
import type { Shot } from '../schemas/clip';
import type { ProjectDocs } from '../schemas/documents';
import type { LlmStageAction, StageReviewOutput } from '../schemas/llm';
import { storyboardClips } from '../storyboard';
import { fnv1a32 } from '../util/hash';
import { castReviewSubject, cutReviewSubject } from './gates';
import { belowFloor, DEFAULT_MIN_DIMENSION } from './rubric';

/**
 * A dimension below this fails the review whatever the score (docs/design/ai-review.md#the-verdict), unless the
 * project sets its own floor (`review.minDimension`, docs/design/first-pass.md#the-gate-at-8).
 */
export const REVIEW_MIN_DIMENSION = DEFAULT_MIN_DIMENSION;

const round1 = (n: number) => Math.round(n * 10) / 10;

const byIndex = <T extends { index: number }>(a: T, b: T) => a.index - b.index;

/**
 * Several judge answers as one review (docs/design/ai-review.md#the-verdict): each dimension's score is the mean of the
 * answers that scored it; the words (summary, strengths, issues, recommendations) are those of the answer nearest the
 * means, so the review stays one judge's coherent account.
 */
export function meanOfReviews(outs: StageReviewOutput[]): StageReviewOutput {
  if (outs.length <= 1) return outs[0]!;
  const dims = [...new Set(outs.flatMap((o) => Object.keys(o.scores)))];
  const mean: Record<string, number> = {};
  for (const d of dims) {
    const xs = outs.map((o) => o.scores[d]).filter((x): x is number => typeof x === 'number');
    if (xs.length) mean[d] = round1(xs.reduce((a, b) => a + b, 0) / xs.length);
  }
  const distance = (o: StageReviewOutput) =>
    Object.entries(mean).reduce((sum, [d, m]) => {
      const x = o.scores[d];
      return sum + (typeof x === 'number' ? (x - m) ** 2 : 100);
    }, 0);
  const nearest = outs.reduce((best, o) => (distance(o) < distance(best) ? o : best));
  return { ...nearest, scores: mean };
}

/**
 * The draft to keep of several reviewed at once (docs/design/first-pass.md#two-drafts-the-better-kept): one that passes
 * before one that does not, then the higher score, then the earlier; a draft that could not be reviewed (null) only when
 * none could.
 */
export function bestDraft(reviews: ({ score: number; passed: boolean } | null)[]): number {
  let best = 0;
  const rank = (r: { score: number; passed: boolean } | null) => (r ? (r.passed ? 1000 : 0) + r.score : -1);
  reviews.forEach((r, k) => {
    if (rank(r) > rank(reviews[best] ?? null)) best = k;
  });
  return best;
}

/** The verdict of a review, decided by rules rather than by the model (docs/design/ai-review.md#the-verdict). */
export function stageVerdict(
  stage: ReviewStage,
  scores: Record<string, number | null | undefined>,
  issues: Pick<StageIssue, 'severity' | 'title'>[],
  threshold: number,
  minDimension = REVIEW_MIN_DIMENSION,
): StageVerdict {
  const dims = REVIEW_DIMENSIONS[stage] as readonly string[];
  const values = dims.map((d) => scores[d]).filter((v): v is number => typeof v === 'number');
  const score = values.length ? round1(values.reduce((n, v) => n + v, 0) / values.length) : 0;
  const blocking: string[] = [];
  for (const i of issues) if (i.severity === 'critical') blocking.push(`critical: ${i.title}`.slice(0, 300));
  for (const d of dims) {
    const v = scores[d];
    if (typeof v === 'number' && v < minDimension) blocking.push(belowFloor(d, v, minDimension));
  }
  if (!values.length) blocking.push('no scores');
  else if (score < threshold) blocking.push(`score ${score} of ${threshold}`);
  return { passed: blocking.length === 0, score, blocking: blocking.slice(0, 30) };
}

/** Hash of what the screenplay review reads: the story, the scenes and the cast (docs/design/ai-review.md). */
export function screenplayReviewSubject(docs: Pick<ProjectDocs, 'screenplay' | 'characters'>): string {
  const sp = docs.screenplay;
  if (!sp) return '';
  return fnv1a32(
    JSON.stringify({
      t: [sp.title, sp.logline, sp.synopsis, sp.genre, sp.tone, sp.style],
      b: [...sp.outline].sort(byIndex).map((b) => [b.title, b.summary, b.purpose, b.estDurationSec]),
      s: [...sp.scenes]
        .sort(byIndex)
        .map((s) => [
          s.id,
          s.heading,
          s.location,
          s.timeOfDay,
          s.continuity,
          s.summary,
          s.action,
          s.dialogue.map((d) => [d.character, d.line]),
          s.characterIds,
          s.elementIds,
        ]),
      c: Object.values(docs.characters)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((c) => [c.id, c.name, c.role, c.summary]),
    }),
  ).toString(16);
}

/** Hash of what the storyboard review sees: the storyboarded shots and their frames. */
export function storyboardReviewSubject(docs: Pick<ProjectDocs, 'screenplay' | 'project' | 'clips'>): string {
  return fnv1a32(
    JSON.stringify(
      storyboardClips(docs).map((c) => [
        c.id,
        [...c.shots]
          .sort(byIndex)
          .map((s) => [
            s.id,
            s.durationSec,
            s.description,
            s.action,
            s.camera.framing,
            s.camera.movement,
            s.characterIds,
            s.dialogue.map((d) => [d.characterId, d.line]),
            s.board?.keyframe.hash ?? null,
          ]),
      ]),
    ),
  ).toString(16);
}

export function reviewSubject(docs: ProjectDocs, stage: ReviewStage): string {
  switch (stage) {
    case 'screenplay':
      return screenplayReviewSubject(docs);
    case 'cast':
      return castReviewSubject(docs);
    case 'previz':
      return previzReviewSubject(docs);
    case 'storyboard':
      return storyboardReviewSubject(docs);
    case 'cut':
      return cutReviewSubject(docs);
  }
}

export function reviewSettings(docs: Pick<ProjectDocs, 'project'>) {
  return { ...DEFAULT_REVIEW_SETTINGS, ...(docs.project.settings.review ?? {}) };
}

export function reviewEnabled(docs: Pick<ProjectDocs, 'project'>, stage: ReviewStage): boolean {
  if (stage === 'storyboard' && docs.project.settings.storyboard?.enabled === false) return false;
  if (stage === 'previz' && !previzEnabled(docs)) return false;
  if (stage === 'cut' && docs.project.kind !== 'story') return false;
  return reviewSettings(docs)[stage] === true;
}

export type ReviewState =
  | 'off'
  | 'missing'
  | 'running'
  | 'error'
  | 'outdated'
  | 'failed'
  | 'passed'
  | 'overridden';

/** Where a stage's review stands against the documents as they are now. */
export function reviewState(docs: ProjectDocs, stage: ReviewStage): ReviewState {
  if (!reviewEnabled(docs, stage)) return 'off';
  const r = docs.aiReviews[stage];
  if (!r) return 'missing';
  if (r.status === 'running') return 'running';
  if (r.status === 'failed') return 'error';
  const subject = reviewSubject(docs, stage);
  if (r.override && r.override.subject === subject) return 'overridden';
  if (r.subject !== subject) return 'outdated';
  return r.verdict?.passed ? 'passed' : 'failed';
}

/** The gate requirement of a stage's review (docs/design/ai-review.md#the-gates). */
export function reviewRequirement(
  docs: ProjectDocs,
  stage: ReviewStage,
): { ok: boolean; message: string; details?: string[] } {
  const r = docs.aiReviews[stage];
  const of = r?.verdict ? ` (${r.verdict.score} of ${r.threshold})` : '';
  switch (reviewState(docs, stage)) {
    case 'off':
      return { ok: true, message: `The ${stage} review is off` };
    case 'passed':
      return { ok: true, message: `The ${stage} review passed${of}` };
    case 'overridden':
      return { ok: true, message: `Continued without passing the ${stage} review` };
    case 'missing':
      return { ok: false, message: `Review the ${stage}` };
    case 'running':
      return { ok: false, message: `The ${stage} is being reviewed` };
    case 'error':
      return { ok: false, message: `The ${stage} review could not run: review again` };
    case 'outdated':
      return { ok: false, message: `The ${stage} changed since its review: review again` };
    default:
      return {
        ok: false,
        message: `The ${stage} review did not pass${of}`,
        details: r?.verdict?.blocking.slice(0, 5),
      };
  }
}

/** Where the reviewer's scene numbers and shot positions point (docs/design/ai-review.md#how-a-review-runs). */
export interface ReviewTargets {
  /** Scene number (1-based) → scene id. */
  scenes: Map<number, string>;
  /** Storyboard: scene number → its clip and its shots in order. */
  clips?: Map<number, { clipId: string; shots: { shotId: string; label: string }[] }>;
  /** Cast: names (lower case) → character and element ids. */
  characters?: Map<string, string>;
  elements?: Map<string, string>;
}

function dimensionOf(stage: ReviewStage, raw: string): ReviewDimension {
  const dims = REVIEW_DIMENSIONS[stage] as readonly string[];
  const d = raw.trim().toLowerCase();
  return (dims.includes(d) ? d : dims[0]) as ReviewDimension;
}

/** Words that lock a shot's camera off: "LOCKED OFF", "locked-off", a description that opens with "Locked". */
const LOCKED_OFF = [/\blocked[- ]off\b/i, /^\W*locked\b/i];
/** The focal length a shot's words name ("35 mm", "50mm"). */
const LENS_MM = /\b(\d{1,3}) ?mm\b/i;

/**
 * The camera a shot's words say beyond its framing (docs/design/previz.md#the-review): a locked-off camera is a
 * static one on the `locked_off` move, and the lens is the first focal length they name (8–800 mm). A review's fix
 * wrote "35 mm, LOCKED OFF" over a 28 mm tracking camera, and the desk moved it (the hiking film's round 23).
 */
export function cameraWords(description: string): {
  movement?: 'static';
  move?: 'locked_off';
  lensMm?: number;
} {
  const lens = Number(LENS_MM.exec(description)?.[1] ?? Number.NaN);
  const locked = LOCKED_OFF.some((re) => re.test(description));
  return {
    ...(locked ? { movement: 'static' as const, move: 'locked_off' as const } : {}),
    ...(Number.isInteger(lens) && lens >= 8 && lens <= 800 ? { lensMm: lens } : {}),
  };
}

/**
 * The change a previz review's shot revision makes to the shot (docs/design/previz.md#the-review): its words, its
 * camera (the framing `revisedFraming` gives with the shot's own words; the movement, else a locked-off camera its
 * words or the shot's own say, `cameraWords`, on the move that names it, since the desk keys a shot's move before
 * its movement; the lens they name), who is in it (by name), its length and its planned layout (by name: the
 * desk fits the camera to it). Applying a fix by hand and a review round's fixes both make it.
 */
export function revisionPatch(
  a: Pick<
    Extract<StageAction, { kind: 'revise_shot' }>,
    'description' | 'action' | 'framing' | 'movement' | 'characters' | 'durationSec' | 'layout'
  >,
  shot: Pick<Shot, 'description'> & { camera?: Pick<Shot['camera'], 'movement'> },
  characters: ProjectDocs['characters'],
): {
  description?: string;
  action?: string;
  camera?: {
    framing?: Shot['camera']['framing'];
    movement?: Shot['camera']['movement'];
    move?: Shot['camera']['move'];
    lensMm?: number;
  };
  characterIds?: string[];
  durationSec?: number;
  layout?: Shot['layout'];
} {
  const cast = a.characters?.length ? castIdsOf(a.characters, characters) : [];
  // the planned first frame, by name: the names the project knows, once each
  const layout: Shot['layout'] = [];
  for (const p of a.layout ?? []) {
    const [characterId] = castIdsOf([p.name], characters);
    if (characterId && !layout.some((x) => x.characterId === characterId))
      layout.push({ characterId, side: p.side, facing: p.facing });
  }
  const framing = revisedFraming(a, shot.description);
  // the fix's words, else (a fix that leaves them) the shot's own
  const said = cameraWords(a.description || shot.description || '');
  const movement = a.movement ?? said.movement;
  // a locked-off camera on its move; a movement the fix changes on the move that names it (static: locked_off;
  // else none, for the desk to make of the movement)
  const move =
    !a.movement && said.move
      ? { move: said.move }
      : a.movement && a.movement !== shot.camera?.movement
        ? { move: a.movement === 'static' ? ('locked_off' as const) : null }
        : {};
  const camera =
    framing || movement || said.lensMm
      ? {
          ...(framing ? { framing } : {}),
          ...(movement ? { movement, ...move } : {}),
          ...(said.lensMm ? { lensMm: said.lensMm } : {}),
        }
      : undefined;
  return {
    ...(a.description ? { description: a.description } : {}),
    ...(a.action ? { action: a.action } : {}),
    ...(camera ? { camera } : {}),
    ...(cast.length ? { characterIds: cast } : {}),
    ...(a.durationSec ? { durationSec: a.durationSec } : {}),
    ...(layout.length ? { layout } : {}),
  };
}

/**
 * The framing a shot revision sets: its own, else the one its new description leads with, else (a revision that
 * leaves the words) the one the shot's `current` description leads with, so the camera agrees with the words the
 * review judges (the desk frames from the camera's: docs/design/previz.md#the-review); null for none.
 */
export function revisedFraming<F extends string>(
  a: { framing?: F | null; description?: string | null },
  current?: string | null,
): F | Shot['camera']['framing'] | null {
  if (a.framing) return a.framing;
  if (a.description) return framingLedWith(a.description);
  return current ? framingLedWith(current) : null;
}

function actionOf(
  stage: ReviewStage,
  a: LlmStageAction | undefined,
  at: { scene?: number; shot?: number; character?: string; element?: string },
  fallback: string,
  targets: ReviewTargets,
): StageAction | null {
  if (!a) return null;
  const instruction = (a.instruction || a.direction || fallback).slice(0, 2000);
  if (stage === 'cast') {
    if (a.kind !== 'regenerate_refs') return { kind: 'note' };
    const characterId = at.character ? targets.characters?.get(at.character.trim().toLowerCase()) : undefined;
    const elementId = at.element ? targets.elements?.get(at.element.trim().toLowerCase()) : undefined;
    if (!characterId && !elementId) return { kind: 'note' };
    return {
      kind: 'regenerate_refs',
      ...(characterId ? { characterId } : { elementId: elementId! }),
      ...(a.instruction ? { instruction: a.instruction.slice(0, 2000) } : {}),
    };
  }
  if (stage === 'cut') return { kind: 'note' };
  if (stage === 'screenplay') {
    if (a.kind === 'revise_scene') {
      const sceneId = at.scene !== undefined ? targets.scenes.get(at.scene) : undefined;
      return sceneId && instruction ? { kind: 'revise_scene', sceneId, instruction } : { kind: 'note' };
    }
    if (a.kind === 'revise_outline')
      return instruction ? { kind: 'revise_outline', instruction } : { kind: 'note' };
    return { kind: 'note' };
  }
  const clip = at.scene !== undefined ? targets.clips?.get(at.scene) : undefined;
  if (stage === 'previz') {
    if (!clip) return { kind: 'note' };
    const shot = at.shot !== undefined ? clip.shots[at.shot] : undefined;
    if (a.kind === 'restage_scene') {
      if (!instruction) return { kind: 'note' };
      // an instruction about one shot names it, so the blocking knows where it applies
      const named = shot && !instruction.includes(shot.label) ? `${shot.label}: ${instruction}` : instruction;
      return { kind: 'restage_scene', clipId: clip.clipId, instruction: named.slice(0, 2000) };
    }
    if (a.kind === 'revise_shot' || a.kind === 'redraw_board') {
      if (!shot) return { kind: 'note' };
      const framing = revisedFraming(a);
      return {
        kind: 'revise_shot',
        clipId: clip.clipId,
        shotId: shot.shotId,
        ...(a.description ? { description: a.description } : {}),
        ...(a.action ? { action: a.action } : {}),
        ...(framing ? { framing } : {}),
        ...(a.movement ? { movement: a.movement } : {}),
        ...(a.characters?.length ? { characters: a.characters } : {}),
        ...(a.durationSec ? { durationSec: a.durationSec } : {}),
        ...(a.layout?.length ? { layout: a.layout } : {}),
      };
    }
    if (a.kind === 'replan_scene')
      return instruction
        ? { kind: 'replan_scene', clipId: clip.clipId, direction: instruction }
        : { kind: 'note' };
    return { kind: 'note' };
  }
  if (a.kind === 'redraw_board') {
    const shot = clip && at.shot !== undefined ? clip.shots[at.shot] : undefined;
    if (!clip || !shot) return { kind: 'note' };
    return {
      kind: 'redraw_board',
      clipId: clip.clipId,
      shotId: shot.shotId,
      ...(a.description ? { description: a.description } : {}),
      ...(a.action ? { action: a.action } : {}),
      ...(a.framing ? { framing: a.framing } : {}),
      ...(a.movement ? { movement: a.movement } : {}),
      ...(a.characters?.length ? { characters: a.characters } : {}),
      ...(a.durationSec ? { durationSec: a.durationSec } : {}),
    };
  }
  if (a.kind === 'replan_scene')
    return clip && instruction
      ? { kind: 'replan_scene', clipId: clip.clipId, direction: instruction }
      : { kind: 'note' };
  return { kind: 'note' };
}

/**
 * The document parts of a review from the model's answer: scores of the stage's dimensions, issues and
 * recommendations pointed at scenes and shots, recommendations by priority, and the verdict by rule.
 */
export function assembleStageReview(
  stage: ReviewStage,
  out: StageReviewOutput,
  targets: ReviewTargets,
  threshold: number,
  round = 1,
  minDimension = REVIEW_MIN_DIMENSION,
): Pick<StageReview, 'scores' | 'summary' | 'strengths' | 'issues' | 'recommendations' | 'verdict'> {
  // Later rounds number their own, so the fixes of earlier rounds keep their ids beside them
  const id = (kind: 'i' | 'r', k: number) => (round > 1 ? `${kind}${round}.${k + 1}` : `${kind}${k + 1}`);
  const scores: Record<string, number | null> = {};
  for (const d of REVIEW_DIMENSIONS[stage]) {
    const v = out.scores[d];
    scores[d] = typeof v === 'number' ? round1(Math.min(10, Math.max(0, v))) : null;
  }
  const place = (scene?: number, shot?: number, who?: { character?: string; element?: string }) => {
    const where: Partial<StageIssue> = {};
    const characterId = who?.character
      ? targets.characters?.get(who.character.trim().toLowerCase())
      : undefined;
    const elementId = who?.element ? targets.elements?.get(who.element.trim().toLowerCase()) : undefined;
    if (characterId) where.characterId = characterId;
    if (elementId) where.elementId = elementId;
    if (scene !== undefined) {
      where.scene = scene;
      const sceneId = targets.scenes.get(scene);
      if (sceneId) where.sceneId = sceneId;
      const clip = targets.clips?.get(scene);
      const s = clip && shot !== undefined ? clip.shots[shot] : undefined;
      if (clip && s) Object.assign(where, { clipId: clip.clipId, shotId: s.shotId, shot: s.label });
    }
    return where;
  };
  const issues: StageIssue[] = out.issues.map((i, k) => ({
    id: id('i', k),
    dimension: dimensionOf(stage, i.dimension),
    severity: i.severity,
    title: i.title,
    detail: i.detail,
    ...place(i.scene, i.shot, i),
  }));
  const recommendations: StageRecommendation[] = out.recommendations
    .map((r, k) => ({ r, k }))
    .sort((a, b) => a.r.priority - b.r.priority || a.k - b.k)
    .map(({ r }, k) => ({
      id: id('r', k),
      round,
      priority: r.priority as 1 | 2 | 3,
      dimension: dimensionOf(stage, r.dimension),
      title: r.title,
      detail: r.detail,
      issueIds: issues
        .filter((i) => {
          if (stage === 'cast') {
            const at = place(undefined, undefined, r);
            return (
              (!!at.characterId && i.characterId === at.characterId) ||
              (!!at.elementId && i.elementId === at.elementId)
            );
          }
          return (
            r.scene !== undefined &&
            i.scene === r.scene &&
            (r.shot === undefined || i.shot === place(r.scene, r.shot).shot)
          );
        })
        .map((i) => i.id)
        .slice(0, 50),
      action: actionOf(
        stage,
        r.action,
        { scene: r.scene, shot: r.shot, character: r.character, element: r.element },
        r.detail || r.title,
        targets,
      ),
      status: 'open' as const,
    }));
  return {
    scores,
    summary: out.summary,
    strengths: out.strengths,
    issues,
    recommendations,
    verdict: stageVerdict(stage, scores, issues, threshold, minDimension),
  };
}

/** The storyboard scenes' answers as one: scores weighted by the scenes' lengths, issues and fixes in scene order. */
export function mergeSceneReviews(
  parts: { number: number; durationSec: number; out: StageReviewOutput }[],
): StageReviewOutput {
  const scores: Record<string, number> = {};
  const weights: Record<string, number> = {};
  for (const p of parts)
    for (const [d, v] of Object.entries(p.out.scores)) {
      if (typeof v !== 'number') continue;
      const w = Math.max(1, p.durationSec);
      scores[d] = (scores[d] ?? 0) + v * w;
      weights[d] = (weights[d] ?? 0) + w;
    }
  for (const d of Object.keys(scores)) scores[d] = round1(scores[d]! / weights[d]!);
  return {
    scores,
    summary: parts
      .filter((p) => p.out.summary)
      .map((p) => `Scene ${p.number}: ${p.out.summary}`)
      .join(' ')
      .slice(0, 3000),
    strengths: parts.flatMap((p) => p.out.strengths).slice(0, 10),
    issues: parts
      .flatMap((p) => p.out.issues.map((i) => ({ ...i, scene: i.scene ?? p.number })))
      .slice(0, 60),
    recommendations: parts
      .flatMap((p) => p.out.recommendations.map((r) => ({ ...r, scene: r.scene ?? p.number })))
      .slice(0, 40),
  };
}

/** The recommendations a round applies by itself: open, priority 1 or 2, with something to do. */
export function autoApplicable(review: Pick<StageReview, 'recommendations'>): StageRecommendation[] {
  return review.recommendations.filter(
    (r) => r.status === 'open' && r.priority <= 2 && r.action && r.action.kind !== 'note',
  );
}

/** The fixes earlier rounds applied, kept beside a new round's recommendations. */
export function carriedFixes(
  previous: Pick<StageReview, 'recommendations'> | null | undefined,
): StageRecommendation[] {
  return (previous?.recommendations ?? []).filter((r) => r.status === 'applied');
}

export * from './clip-review';
export * from './gates';
export * from './rubric';
export * from './video';
