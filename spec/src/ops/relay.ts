/**
 * scenesRelay: move everything after one scene later (deltaMs > 0) or earlier (deltaMs < 0).
 *
 * Film time is derived (start(i+1) = start(i) + durMs + pauseMs), so "moving the later scenes" means changing
 * how much room this scene takes. The planner decides where that room comes from and shows every scene's
 * old and new start before anything is written.
 *
 * Invariants ported from the production relay and tighten planners:
 *  - Pushing right only adds silence after the scene (its pauseMs); it never stretches or cuts recorded material.
 *  - Pulling left never cuts material. It takes the pause first, then the empty tail of the scene
 *    (durMs minus the end of the last sentence, layer, masia span or transition). If that is not enough the
 *    whole op is refused with the number that WOULD fit (RELAY_NOT_ABSORBABLE); a partial pull would leave
 *    a different film than the one the person asked for.
 *  - The last played scene has no later scene to move: the plan is a no-op.
 *  - The bed is film-global and keeps its own length. It is reported as unmoved, never edited, so a later
 *    scene can drift against the music. Re-fitting the bed is a separate, explicit bedSet.
 *  - Parked scenes have no film time, so they are untouched.
 */
import { z } from 'zod';
import { LIMITS, type FilmSpec } from '../schema.ts';
import { sceneSpans, totalDurationMs } from '../timeline.ts';
import { checkPlanHash, makePlan, runtimeImpact, type Computed, type PlanResult } from './plan.ts';
import { checkDraft, clone, commit, parseArgs, refuse, type Change, type OpResult, type Refusal, type WriteOpts } from './result.ts';
import { findScene, isRefusal, materialEndMs } from './util.ts';

export const ScenesRelayArgs = z.object({
  /** The scene whose room changes; every played scene after it moves. */
  fromId: z.string().min(1),
  /** Positive pushes later scenes right, negative pulls them left. 0 is a no-op. */
  deltaMs: z.number().int(),
});
export const ScenesRelayApplyArgs = ScenesRelayArgs.extend({ planHash: z.string().optional() });

export interface RelayPlan {
  fromId: string;
  deltaMs: number;
  noop: boolean;
  /** Why nothing happens, when noop. */
  reason?: 'zero-delta' | 'last-scene';
  /** What changes on the scene itself. */
  edit: { pauseMs: { from: number; to: number }; durMs: { from: number; to: number } } | null;
  /** Played scenes that move, with their derived film start before and after. */
  moves: Array<{ sceneId: string; place: number; fromStartMs: number; toStartMs: number; shiftMs: number }>;
  /** How much a pull could take from this scene (pause + empty tail), for the "how far can I go" question. */
  absorbableLeftMs: number;
  /** Parked scenes: no film time, nothing to move. */
  parked: string[];
  /** The bed is film-global: reported, never moved. */
  bed: { src: string; moved: false } | null;
  runtime: { beforeMs: number; afterMs: number; deltaMs: number };
}

type RelayArgs = z.output<typeof ScenesRelayArgs>;

export function computeRelay(spec: FilmSpec, a: RelayArgs): Computed<RelayPlan> | Refusal {
  const scene = findScene(spec, a.fromId);
  if (isRefusal(scene)) return scene;
  if (scene.parked) return refuse('SCENE_PARKED', `Scene ${scene.id} is parked: it has no place in film time, so there is nothing after it to move.`, { id: scene.id });

  const spans = sceneSpans(spec);
  const at = spans.findIndex((s) => s.sceneId === scene.id);
  const isLast = at === spans.length - 1;
  const tailSlack = Math.max(0, Math.min(scene.durMs - 1, scene.durMs - materialEndMs(scene)));
  const absorbableLeftMs = scene.pauseMs + tailSlack;
  const base = {
    fromId: scene.id,
    deltaMs: a.deltaMs,
    absorbableLeftMs,
    parked: spec.scenes.filter((s) => s.parked).map((s) => s.id),
    bed: spec.bed ? { src: spec.bed.src, moved: false as const } : null,
  };
  const total = totalDurationMs(spec);
  const noop = (reason: 'zero-delta' | 'last-scene'): Computed<RelayPlan> => ({
    plan: { ...base, noop: true, reason, edit: null, moves: [], runtime: runtimeImpact(total, total) },
    next: spec,
    changes: [],
  });
  if (a.deltaMs === 0) return noop('zero-delta');
  if (isLast) return noop('last-scene');

  let pauseTo = scene.pauseMs;
  let durTo = scene.durMs;
  if (a.deltaMs > 0) {
    pauseTo = scene.pauseMs + a.deltaMs;
    if (pauseTo > LIMITS.pauseMs.max) {
      return refuse(
        'RELAY_NOT_ABSORBABLE',
        `Pushing by ${a.deltaMs} ms would make the pause after ${scene.id} ${pauseTo} ms; the most a pause can be is ${LIMITS.pauseMs.max} ms. Push by at most ${LIMITS.pauseMs.max - scene.pauseMs} ms, or add a scene.`,
        { requestedMs: a.deltaMs, maxPushMs: LIMITS.pauseMs.max - scene.pauseMs },
      );
    }
  } else {
    const want = -a.deltaMs;
    if (want > absorbableLeftMs) {
      return refuse(
        'RELAY_NOT_ABSORBABLE',
        `Pulling by ${want} ms would cut recorded material: scene ${scene.id} has only ${absorbableLeftMs} ms of slack (${scene.pauseMs} ms pause + ${tailSlack} ms empty tail). Nothing was changed.`,
        { requestedMs: want, absorbableMs: absorbableLeftMs, pauseMs: scene.pauseMs, tailSlackMs: tailSlack, materialEndMs: materialEndMs(scene) },
      );
    }
    const fromPause = Math.min(want, scene.pauseMs);
    pauseTo = scene.pauseMs - fromPause;
    durTo = scene.durMs - (want - fromPause);
  }

  const next = clone(spec);
  const target = next.scenes.find((s) => s.id === scene.id)!;
  target.pauseMs = pauseTo;
  target.durMs = durTo;
  const after = sceneSpans(next);
  const moves = spans.slice(at + 1).map((s, i) => {
    const to = after[at + 1 + i]!;
    return { sceneId: s.sceneId, place: s.place, fromStartMs: s.startMs, toStartMs: to.startMs, shiftMs: to.startMs - s.startMs };
  });
  const changes: Change[] = [];
  if (pauseTo !== scene.pauseMs) changes.push({ kind: 'scene.relay', sceneId: scene.id, field: 'pauseMs', from: scene.pauseMs, to: pauseTo, note: `${moves.length} later scene(s) move by ${a.deltaMs} ms` });
  if (durTo !== scene.durMs) changes.push({ kind: 'scene.relay', sceneId: scene.id, field: 'durMs', from: scene.durMs, to: durTo, note: 'empty tail removed' });
  return {
    plan: {
      ...base,
      noop: false,
      edit: { pauseMs: { from: scene.pauseMs, to: pauseTo }, durMs: { from: scene.durMs, to: durTo } },
      moves,
      runtime: runtimeImpact(total, totalDurationMs(next)),
    },
    next,
    changes,
  };
}

/** Dry run: every later scene's old and new start, whether the room can be found, what the bed does. Writes nothing. */
export function planScenesRelay(spec: FilmSpec, args: z.input<typeof ScenesRelayArgs>): PlanResult<RelayPlan> {
  const a = parseArgs(ScenesRelayArgs, args);
  if (!a.ok) return a;
  const c = computeRelay(spec, a.value);
  if ('ok' in c) return c;
  return makePlan('scenesRelay', a.value, spec, c);
}

export function scenesRelay(spec: FilmSpec, args: z.input<typeof ScenesRelayApplyArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(ScenesRelayApplyArgs, args);
  if (!a.ok) return a;
  const { planHash, ...rest } = a.value;
  const c = computeRelay(spec, rest);
  if ('ok' in c) return c;
  const gate = checkPlanHash('scenesRelay', rest, spec, c, planHash);
  if (gate) return gate;
  return commit(spec, c.next, c.changes);
}
