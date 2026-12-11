import { isStale, takeState } from '../consistency';
import { figureColourName } from '../previz/colours';
import {
  compileShotPrompt,
  drawsOnPreviz,
  EXCLUSIONS_STILL,
  elementLines,
  orderedShotCharacters,
  orderedShotElements,
  promptVersionOf,
  type ShotContext,
  sceneLine,
  styleHeader,
} from '../prompt';
import type { Clip, Shot } from '../schemas/clip';
import { type ProjectDocs, sortedClips } from '../schemas/documents';
import type { GatewayImageRequest } from '../schemas/gateway';
import type { Scene } from '../schemas/screenplay';
import { fnv1a32 } from '../util/hash';

/**
 * The storyboard (docs/design/storyboard.md): which scenes are storyboarded, the state of each shot's frame, and
 * the shot list. Shared by the server, the studio and agents.
 */

export type BoardState = 'missing' | 'failed' | 'stale' | 'outdated' | 'unapproved' | 'approved';

type BoardDocs = Pick<ProjectDocs, 'characters' | 'elements' | 'screenplay' | 'project'> &
  Partial<Pick<ProjectDocs, 'clips'>>;

/**
 * The colour of each of the shot's cast in its clip's colour previz (docs/design/previz.md#the-render), in the shot's
 * order; none for a clay previz, or none ready.
 */
export function previzColoursOf(
  shot: Shot,
  docs: BoardDocs,
  clip: Clip | undefined,
): { name: string; colour: string }[] {
  const previz = clip?.previz;
  if (previz?.status !== 'ready' || previz.look !== 'colour') return [];
  const colourOf = new Map(previz.cast.map((f) => [f.castId, f.color]));
  return shot.characterIds.flatMap((id) => {
    const name = docs.characters[id]?.name;
    const color = colourOf.get(id);
    return name && color ? [{ name, colour: figureColourName(color) }] : [];
  });
}

/**
 * The desk's facts for a shot its clip's previz staged (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes):
 * the blocking line and the moves the staging stored, with `settings.previz.facts` on and the previz ready; null
 * otherwise, or for a shot the staging left out.
 */
export function deskFactsOf(
  shot: Pick<Shot, 'id'>,
  clip: Pick<Clip, 'previz'> | undefined,
  settings: Pick<ProjectDocs['project']['settings'], 'previz'>,
): { line: string; moves: string | null } | null {
  if (settings.previz?.facts !== true) return null;
  const previz = clip?.previz;
  if (previz?.status !== 'ready') return null;
  const staged = previz.shots.find((s) => s.shotId === shot.id);
  return staged?.line.trim() ? { line: staged.line, moves: staged.moves } : null;
}

/** The moves the desk staged for a shot (its moves sentence), or null: what `rendersPreviz` routes by. */
export function deskMovesOf(shot: Pick<Shot, 'id'>, clip: Pick<Clip, 'previz'> | undefined): string | null {
  const previz = clip?.previz;
  if (previz?.status !== 'ready') return null;
  return previz.shots.find((s) => s.shotId === shot.id)?.moves ?? null;
}

/**
 * What a shot's prompts are compiled from. With prompt version 2 that includes its scene and the end state of the shot
 * before it (docs/design/continuity.md#prompts-version-2); `clip` saves looking the shot's clip up.
 */
export function shotContextOf(shot: Shot, docs: BoardDocs, clip?: Clip): ShotContext {
  const owner = clip ?? Object.values(docs.clips ?? {}).find((c) => c.shots.some((s) => s.id === shot.id));
  const colours = previzColoursOf(shot, docs, owner);
  const facts = deskFactsOf(shot, owner, docs.project.settings);
  const ctx: ShotContext = {
    shot,
    characters: orderedShotCharacters(shot, docs.characters),
    elements: orderedShotElements(shot, docs.elements),
    screenplay: docs.screenplay,
    settings: docs.project.settings,
    ...(colours.length ? { previzColours: colours } : {}),
    ...(facts ? { deskFacts: facts } : {}),
  };
  if (promptVersionOf(docs.project.settings) < 2) return ctx;
  const scene = owner?.sceneId ? docs.screenplay?.scenes.find((x) => x.id === owner.sceneId) : undefined;
  const previous = owner?.shots.find((s) => s.index === shot.index - 1);
  // The clip's cast who are not in this shot: the scene reference frame shows them all
  const here = new Set(shot.characterIds);
  const offscreen = [...new Set((owner?.shots ?? []).flatMap((s) => s.characterIds))]
    .filter((id) => !here.has(id))
    .map((id) => docs.characters[id]?.name)
    .filter((n): n is string => !!n);
  return {
    ...ctx,
    offscreen,
    scene: scene
      ? {
          heading: scene.heading,
          location: scene.location,
          timeOfDay: scene.timeOfDay,
          continuity: scene.continuity ?? '',
        }
      : null,
    previousEndState: previous?.endState || null,
    // Version 3: what the shot does not show is not named (docs/design/first-pass.md#what-a-frame-does-not-show-is-not-named)
    ...(promptVersionOf(docs.project.settings) >= 3
      ? {
          hiddenProps: Object.values(docs.elements)
            .filter((e) => e.kind === 'prop' && !shot.elementIds.includes(e.id))
            .map((e) => e.name),
        }
      : {}),
    // Version 4: the scene line keeps what holds for the whole scene
    // (docs/design/first-pass.md#where-a-scene-starts-is-not-where-every-shot-is)
    ...(promptVersionOf(docs.project.settings) >= 4
      ? { castNames: Object.values(docs.characters).map((c) => c.name) }
      : {}),
  };
}

/**
 * Hash of what a frame is generated from: the keyframe prompt and the negative prompt. What the shot's neighbours lend
 * it is left out: the scene reference image (whether one was at hand depends on the order of generation), the
 * previous shot's end state and who is out of frame (moving or editing a frame on the board must not make the frames
 * around it outdated).
 */
export function boardPromptHash(ctx: ShotContext): string {
  // A frame drawn from a previz is outdated when the previz is attached, replaced or removed
  // (docs/design/director-desk.md#previz-the-take-re-renders-the-staged-shot), or used another way
  // (docs/design/previz.md#what-the-previz-carries-into-frames-and-takes); `exact` keeps the hashes made before
  const guide = ctx.settings.previz?.frameGuide ?? 'exact';
  const previz = drawsOnPreviz(ctx.shot, ctx.settings)
    ? `\nprevi:${ctx.shot.motionReference!.resourceId}${guide === 'exact' ? '' : `:${guide}`}`
    : '';
  return fnv1a32(
    `${compileShotPrompt({ ...ctx, sceneReference: false, previousEndState: null, offscreen: [], referenceLabels: [], previzFrame: false }, 'keyframe')}\n${ctx.shot.negativePrompt ?? ''}${previz}`,
  ).toString(16);
}

export function boardState(shot: Shot, docs: BoardDocs): BoardState {
  const b = shot.board;
  if (!b) return 'missing';
  if (b.consistency.status === 'failed') return 'failed';
  if (isStale(b, shot, docs.characters, docs.elements)) return 'stale';
  if (b.promptHash !== boardPromptHash(shotContextOf(shot, docs))) return 'outdated';
  return b.approved ? 'approved' : 'unapproved';
}

/** Frames that can be approved: current and not failed. */
export function boardApprovable(state: BoardState): boolean {
  return state === 'unapproved' || state === 'approved';
}

/** Frames `storyboard.generate` (re)generates. */
export function boardNeedsGeneration(state: BoardState): boolean {
  return state === 'missing' || state === 'failed' || state === 'stale' || state === 'outdated';
}

/** The storyboarded scenes: the first `settings.storyboard.scenes` written scenes. */
export function storyboardScenes(docs: Pick<ProjectDocs, 'screenplay' | 'project'>): Scene[] {
  const n = docs.project.settings.storyboard?.scenes ?? 3;
  return (docs.screenplay?.scenes ?? [])
    .slice()
    .sort((a, b) => a.index - b.index)
    .slice(0, n);
}

/** The clips of the storyboarded scenes, in order (scenes without a clip have none). */
export function storyboardClips(docs: Pick<ProjectDocs, 'screenplay' | 'project' | 'clips'>): Clip[] {
  const ids = new Set(storyboardScenes(docs).map((s) => s.id));
  return sortedClips(docs).filter((c) => c.sceneId && ids.has(c.sceneId));
}

export interface StoryboardProgress {
  scenes: number;
  planned: number;
  shots: number;
  approved: number;
  states: Record<BoardState, number>;
  /** `c1-s2 (stale)` for every frame that is not approved. */
  pending: string[];
}

export function storyboardProgress(docs: ProjectDocs): StoryboardProgress {
  const scenes = storyboardScenes(docs);
  const clips = storyboardClips(docs);
  const states: Record<BoardState, number> = {
    missing: 0,
    failed: 0,
    stale: 0,
    outdated: 0,
    unapproved: 0,
    approved: 0,
  };
  const pending: string[] = [];
  let shots = 0;
  for (const clip of clips) {
    for (const shot of [...clip.shots].sort((a, b) => a.index - b.index)) {
      shots++;
      const state = boardState(shot, docs);
      states[state]++;
      if (state !== 'approved') pending.push(`c${clip.index + 1}-s${shot.index + 1} (${state})`);
    }
  }
  return {
    scenes: scenes.length,
    planned: new Set(clips.map((c) => c.sceneId)).size,
    shots,
    approved: states.approved,
    states,
    pending,
  };
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const SHOT_LIST_COLUMNS = [
  'scene',
  'clip',
  'shot',
  'duration_sec',
  'framing',
  'movement',
  'continuity',
  'characters',
  'location',
  'props',
  'description',
  'action',
  'dialogue',
  'board',
  'take',
] as const;

/** One row per planned shot (docs/design/storyboard.md#shot-list). */
export function shotListRows(docs: ProjectDocs): Record<(typeof SHOT_LIST_COLUMNS)[number], string>[] {
  const scenes = new Map((docs.screenplay?.scenes ?? []).map((s) => [s.id, s]));
  const rows: Record<(typeof SHOT_LIST_COLUMNS)[number], string>[] = [];
  for (const clip of sortedClips(docs)) {
    const scene = clip.sceneId ? scenes.get(clip.sceneId) : undefined;
    for (const shot of [...clip.shots].sort((a, b) => a.index - b.index)) {
      const names = (ids: string[]) => ids.map((id) => docs.characters[id]?.name ?? id).join('; ');
      const elements = shot.elementIds.map((id) => docs.elements[id]).filter((e) => !!e);
      const take = shot.takes.find((t) => t.id === shot.selectedTakeId);
      rows.push({
        scene: scene ? `${scene.index + 1}. ${scene.heading}` : '',
        clip: String(clip.index + 1),
        shot: String(shot.index + 1),
        duration_sec: shot.durationSec.toFixed(1),
        framing: shot.camera.framing,
        movement: shot.camera.movement,
        continuity: shot.continuity,
        characters: names(shot.characterIds),
        location: elements
          .filter((e) => e!.kind === 'location')
          .map((e) => e!.name)
          .join('; '),
        props: elements
          .filter((e) => e!.kind !== 'location')
          .map((e) => e!.name)
          .join('; '),
        description: shot.description,
        action: shot.action,
        dialogue: shot.dialogue
          .map(
            (d) => `${d.characterId ? (docs.characters[d.characterId]?.name ?? '') : 'Narrator'}: ${d.line}`,
          )
          .join(' / '),
        board: boardState(shot, docs),
        take: take ? takeState(take, shot, docs.characters, docs.elements) : 'none',
      });
    }
  }
  return rows;
}

/** RFC 4180 CSV with a UTF-8 BOM (spreadsheet apps read the accents). */
export function shotListCsv(docs: ProjectDocs): string {
  const lines = [SHOT_LIST_COLUMNS.join(',')];
  for (const row of shotListRows(docs)) lines.push(SHOT_LIST_COLUMNS.map((c) => csvCell(row[c])).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/**
 * The context a scene's set plate is drawn from (docs/design/storyboard.md#set-plates): its first shot's scene and light,
 * the place and props of every shot of the scene, and nobody; null for a scene with no place or prop to draw.
 */
export function plateContextOf(clip: Clip, docs: BoardDocs): ShotContext | null {
  const shots = [...clip.shots].sort((a, b) => a.index - b.index);
  const first = shots[0];
  if (!first) return null;
  const set: Shot = {
    ...first,
    characterIds: [],
    elementIds: [...new Set(shots.flatMap((s) => s.elementIds))],
  };
  const elements = orderedShotElements(set, docs.elements).filter((e) => e.kind !== 'style');
  if (!elements.length) return null;
  const ctx = shotContextOf(set, docs, clip);
  return {
    ...ctx,
    characters: [],
    elements,
    offscreen: [],
    previousEndState: null,
    hiddenProps: [],
    deskFacts: undefined,
    previzColours: undefined,
    castNames: Object.values(docs.characters).map((c) => c.name),
  };
}

/** The words of a set plate's request (docs/design/storyboard.md#set-plates). */
export function platePrompt(ctx: ShotContext, referenceLabels: readonly string[] = []): string {
  const location = (ctx.elements ?? []).find((e) => e.kind === 'location');
  const lines = [
    styleHeader(ctx.screenplay, ctx.settings, 'still'),
    "The scene's set alone, empty: a wide establishing frame at eye height that shows every set piece of the scene where it stands. No people, animals or characters anywhere in the picture.",
  ];
  // The scene's light and the sentences that hold for its place; none that names someone
  const scene = sceneLine(ctx.scene ?? null, location, { cast: ctx.castNames ?? [], hidden: [] });
  if (scene) lines.push(scene);
  lines.push(...elementLines(ctx.elements ?? []));
  if (referenceLabels.length)
    lines.push(`Reference images, in order: ${referenceLabels.map((l, i) => `${i + 1} ${l}`).join('; ')}.`);
  lines.push(`Avoid: ${EXCLUSIONS_STILL}, people, animals, characters.`);
  return lines.join(' ');
}

/** The hash a plate keeps of its prompt: a scene, a place or a prop edited since draws it again. */
export function platePromptHash(ctx: ShotContext): string {
  return fnv1a32(platePrompt(ctx)).toString(16);
}

/** A set plate's image request, at the project's frame size, with the place's and props' references. */
export function compilePlateRequest(
  ctx: ShotContext,
  opts: { referenceUris: string[]; referenceLabels: string[]; model?: string },
): GatewayImageRequest {
  return {
    ...(opts.model && opts.model !== 'auto' ? { model: opts.model } : {}),
    input: [
      { type: 'text', text: platePrompt(ctx, opts.referenceLabels) },
      ...opts.referenceUris.map((uri) => ({ type: 'image' as const, uri })),
    ],
    parameters: {
      dimensions: { width: ctx.settings.resolution.width, height: ctx.settings.resolution.height },
      seed: fnv1a32(`plate:${ctx.shot.id}`) % 2147483647,
      output_count: 1,
    },
  };
}

/** Whether the clip's plate was drawn from its scene as it is now (docs/design/storyboard.md#set-plates). */
export function plateCurrent(clip: Clip, docs: BoardDocs): boolean {
  if (!clip.plate) return false;
  const ctx = plateContextOf(clip, docs);
  return !!ctx && clip.plate.promptHash === platePromptHash(ctx);
}
