/** Scene-level ops: read, add, set, park, reorder. */
import { z } from 'zod';
import { LIMITS, SceneSchema, TransitionSchema, type FilmSpec, type Scene } from '../schema.ts';
import { sceneSpans, totalDurationMs } from '../timeline.ts';
import {
  checkDraft, clone, commit, parseArgs, refuse,
  type Change, type OpResult, type Refusal, type WriteOpts,
} from './result.ts';
import { findScene, isRefusal, materialEndMs, nextSceneId } from './util.ts';

const sceneId = z.string().min(1);
const dur = z.number().int().min(LIMITS.durMs.min).max(LIMITS.durMs.max);
const pause = z.number().int().min(LIMITS.pauseMs.min).max(LIMITS.pauseMs.max);

// -- scenesGet ------------------------------------------------------------------------------------
export const ScenesGetArgs = z.object({
  /** Only these scenes; omitted = all. */
  ids: z.array(sceneId).optional(),
  /** Include parked scenes (default true). */
  includeParked: z.boolean().optional(),
});

export interface SceneSummary {
  id: string;
  title: string;
  parked: boolean;
  /** 1-based position among played scenes; null when parked. */
  place: number | null;
  startMs: number | null;
  endMs: number | null;
  durMs: number;
  pauseMs: number;
  transitionIn: Scene['transitionIn'];
  sentences: number;
  layers: number;
  shelf: number;
  hasMasia: boolean;
  /** End of the recorded material; durMs may not go below it. */
  materialEndMs: number;
}

export interface ScenesGetResult {
  ok: true;
  draftVersion: number;
  totalMs: number;
  scenes: SceneSummary[];
}

/** Read op: no draft version needed. Lists scenes with their derived place and film time. */
export function scenesGet(spec: FilmSpec, args: z.input<typeof ScenesGetArgs> = {}): ScenesGetResult | Refusal {
  const a = parseArgs(ScenesGetArgs, args);
  if (!a.ok) return a;
  const { ids, includeParked = true } = a.value;
  if (ids) for (const id of ids) { const f = findScene(spec, id); if (isRefusal(f)) return f; }
  const spans = new Map(sceneSpans(spec).map((s) => [s.sceneId, s]));
  const scenes = spec.scenes
    .filter((s) => (ids ? ids.includes(s.id) : true) && (includeParked || !s.parked))
    .map((s): SceneSummary => {
      const span = spans.get(s.id);
      return {
        id: s.id, title: s.title, parked: s.parked,
        place: span?.place ?? null, startMs: span?.startMs ?? null, endMs: span?.endMs ?? null,
        durMs: s.durMs, pauseMs: s.pauseMs, transitionIn: s.transitionIn,
        sentences: s.sentences.length, layers: s.layers.length, shelf: s.shelf.length,
        hasMasia: s.masia !== undefined, materialEndMs: materialEndMs(s),
      };
    });
  return { ok: true, draftVersion: spec.draft.version, totalMs: totalDurationMs(spec), scenes };
}

// -- sceneAdd -------------------------------------------------------------------------------------
export const SceneAddArgs = z.object({
  /** Insert after this scene id; null = at the very start; omitted = at the end. */
  after: z.string().min(1).nullable().optional(),
  durMs: dur,
  title: z.string().optional(),
  /** Explicit id, by the schema's own rule (letters, digits and . _ : -); default is the next free sNN. */
  id: SceneSchema.shape.id.optional(),
});

export function sceneAdd(spec: FilmSpec, args: z.input<typeof SceneAddArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SceneAddArgs, args);
  if (!a.ok) return a;
  const { after, durMs, title, id } = a.value;
  if (id !== undefined && spec.scenes.some((s) => s.id === id)) return refuse('ID_TAKEN', `Scene id "${id}" is already used.`, { id });
  let at = spec.scenes.length;
  if (after === null) at = 0;
  else if (after !== undefined) {
    const idx = spec.scenes.findIndex((s) => s.id === after);
    if (idx < 0) return refuse('SCENE_UNKNOWN', `Cannot insert after "${after}": there is no such scene.`, { id: after });
    at = idx + 1;
  }
  const next = clone(spec);
  const newId = id ?? nextSceneId(spec);
  const scene: Scene = {
    id: newId, title: title ?? `Scene ${newId}`, durMs, pauseMs: 0, parked: false,
    sentences: [], layers: [], camera: { keys: [] }, transitionIn: { kind: 'cut', ms: 0 }, shelf: [],
  };
  next.scenes.splice(at, 0, scene);
  return commit(spec, next, [{ kind: 'scene.add', sceneId: newId, to: { index: at, durMs }, note: `inserted at index ${at}` }]);
}

// -- sceneSet -------------------------------------------------------------------------------------
export const SceneSetArgs = z.object({
  id: sceneId,
  durMs: dur.optional(),
  pauseMs: pause.optional(),
  title: z.string().optional(),
  transitionIn: TransitionSchema.optional(),
});

export function sceneSet(spec: FilmSpec, args: z.input<typeof SceneSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SceneSetArgs, args);
  if (!a.ok) return a;
  const { id, durMs, pauseMs, title, transitionIn } = a.value;
  const found = findScene(spec, id);
  if (isRefusal(found)) return found;
  if (transitionIn && transitionIn.ms > LIMITS.transitionMs.max) {
    return refuse('BAD_ARGS', `A transition is at most ${LIMITS.transitionMs.max} ms.`, { ms: transitionIn.ms });
  }
  const next = clone(spec);
  const scene = next.scenes.find((s) => s.id === id)!;
  const changes: Change[] = [];
  const set = <K extends 'durMs' | 'pauseMs' | 'title' | 'transitionIn'>(field: K, value: Scene[K] | undefined): void => {
    if (value === undefined || JSON.stringify(scene[field]) === JSON.stringify(value)) return;
    changes.push({ kind: 'scene.set', sceneId: id, field, from: scene[field], to: value });
    scene[field] = value;
  };
  // A scene cannot be shortened under what is already recorded in it (sentences, layers, masia, transition).
  const wantDur = durMs ?? scene.durMs;
  const wantTr = transitionIn ?? scene.transitionIn;
  const material = Math.max(materialEndMs({ ...scene, transitionIn: wantTr }));
  if (wantDur < material) {
    return refuse(
      'SCENE_DUR_BELOW_MATERIAL',
      `Scene ${id} cannot be ${wantDur} ms: something recorded in it runs to ${material} ms. Shorten or remove that first (scenesGet shows materialEndMs).`,
      { id, durMs: wantDur, materialEndMs: material },
    );
  }
  set('durMs', durMs);
  set('pauseMs', pauseMs);
  set('title', title);
  set('transitionIn', transitionIn);
  return commit(spec, next, changes);
}

// -- scenePark ------------------------------------------------------------------------------------
export const SceneParkArgs = z.object({ id: sceneId, parked: z.boolean() });

/** A parked scene keeps its id, layers and shelf; the player skips it and film time closes the gap. */
export function scenePark(spec: FilmSpec, args: z.input<typeof SceneParkArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SceneParkArgs, args);
  if (!a.ok) return a;
  const found = findScene(spec, a.value.id);
  if (isRefusal(found)) return found;
  if (found.parked === a.value.parked) return commit(spec, spec, []);
  const next = clone(spec);
  next.scenes.find((s) => s.id === a.value.id)!.parked = a.value.parked;
  return commit(spec, next, [{ kind: 'scene.park', sceneId: a.value.id, field: 'parked', from: found.parked, to: a.value.parked }]);
}

// -- scenesOrder ----------------------------------------------------------------------------------
export const ScenesOrderArgs = z.object({ ids: z.array(sceneId) });

/**
 * Put ALL scenes in a new order. Partial lists are refused: a half-specified order leaves scenes with no place
 * (the production guard calls that a half-permuted film). Each scene keeps its own transitionIn.
 */
export function scenesOrder(spec: FilmSpec, args: z.input<typeof ScenesOrderArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(ScenesOrderArgs, args);
  if (!a.ok) return a;
  const { ids } = a.value;
  const have = new Set(spec.scenes.map((s) => s.id));
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) problems.push(`scene ${id} appears twice`);
    seen.add(id);
    if (!have.has(id)) problems.push(`scene ${id} does not exist`);
  }
  const missing = spec.scenes.filter((s) => !seen.has(s.id)).map((s) => s.id);
  if (missing.length > 0) problems.push(`scenes missing from the order: ${missing.join(', ')} (give every scene, parked ones too)`);
  if (problems.length > 0) return refuse('ORDER_ILLEGAL', `Illegal order: ${problems.join('; ')}.`, { problems });
  if (ids.every((id, i) => spec.scenes[i]!.id === id)) return commit(spec, spec, []);
  const next = clone(spec);
  const byId = new Map(next.scenes.map((s) => [s.id, s]));
  next.scenes = ids.map((id) => byId.get(id)!);
  return commit(spec, next, [{ kind: 'scene.order', from: spec.scenes.map((s) => s.id), to: ids }]);
}
