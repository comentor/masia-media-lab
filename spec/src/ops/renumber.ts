/**
 * scenesRenumber: give every scene the id for its place in the list (s01, s02, ...), after reordering,
 * splitting or deleting have left gaps and out-of-order ids.
 *
 * Things this gets right, each one a bug the production tool hit:
 *  - It is ONE simultaneous permutation. After scenesOrder, "s02 -> s01" and "s01 -> s02" happen together;
 *    renaming one at a time would make the second rename collide with the first.
 *  - Only whole-string addresses are rewritten: a sentence "s02.3" or a layer "s02:sky" follows its scene,
 *    but an id that merely mentions a scene ("notes-for-s02", "s020.x") is left alone.
 *  - If rewriting would make two ids in one scene equal (a leftover "s01.1" next to an "s02.1" that becomes
 *    "s01.1"), the whole op is refused with RENUMBER_ID_COLLISION and nothing is written.
 *  - Already numbered = no-op: the same spec comes back and the draft version does not move.
 *  - Parked scenes are numbered in place too: they keep their slot so unparking does not reshuffle ids.
 */
import { z } from 'zod';
import type { FilmSpec } from '../schema.ts';
import { checkPlanHash, makePlan, type Computed, type PlanResult } from './plan.ts';
import { checkDraft, clone, commit, parseArgs, refuse, type Change, type OpResult, type Refusal, type WriteOpts } from './result.ts';
import { rewriteAddress } from './util.ts';

export const ScenesRenumberArgs = z.object({});
export const ScenesRenumberApplyArgs = z.object({ planHash: z.string().optional() });

export interface RenumberPlan {
  /** True when every scene already has the id of its place. */
  noop: boolean;
  /** Old id -> new id for EVERY scene (identity rows included), in list order. Anything outside the spec that stores a scene id needs this map. */
  mapping: Array<{ place: number; from: string; to: string; parked: boolean }>;
  /** Layer, shelf, sentence and sound-effect ids that moved with their scene. */
  rekeyed: Array<{ sceneId: string; what: 'layer' | 'shelf' | 'sentence' | 'sfx'; from: string; to: string }>;
}

const pad = (n: number, width: number): string => `s${String(n).padStart(width, '0')}`;

export function computeRenumber(spec: FilmSpec): Computed<RenumberPlan> | Refusal {
  const width = Math.max(2, String(spec.scenes.length).length);
  const mapping = spec.scenes.map((s, i) => ({ place: i + 1, from: s.id, to: pad(i + 1, width), parked: s.parked }));
  const rekeyed: RenumberPlan['rekeyed'] = [];
  const collisions: Array<{ sceneId: string; id: string }> = [];

  const next = clone(spec);
  next.scenes.forEach((scene, i) => {
    const { from, to } = mapping[i]!;
    scene.id = to;
    const seen = { layer: new Set<string>(), sentence: new Set<string>(), sfx: new Set<string>() };
    const rekey = (what: 'layer' | 'shelf' | 'sentence' | 'sfx', id: string, space: Set<string>): string => {
      const out = rewriteAddress(id, from, to);
      if (out !== id) rekeyed.push({ sceneId: to, what, from: id, to: out });
      if (space.has(out)) collisions.push({ sceneId: to, id: out });
      space.add(out);
      return out;
    };
    for (const l of scene.layers) l.id = rekey('layer', l.id, seen.layer);
    for (const r of scene.shelf) r.id = rekey('shelf', r.id, seen.layer);
    for (const s of scene.sentences) s.id = rekey('sentence', s.id, seen.sentence);
    for (const fx of scene.sfx ?? []) {
      fx.id = rekey('sfx', fx.id, seen.sfx);
      if (fx.anchor) fx.anchor.layerId = rewriteAddress(fx.anchor.layerId, from, to);
    }
    // a take of the whole scene marks its sentences by id: the marks follow them
    for (const v of Object.values(scene.voice ?? {})) {
      for (const t of v.takes) for (const m of t.marks ?? []) if (m.sentence !== undefined) m.sentence = rewriteAddress(m.sentence, from, to);
    }
  });
  if (collisions.length > 0) {
    return refuse(
      'RENUMBER_ID_COLLISION',
      `Renumbering would give two ids the same name: ${collisions.map((c) => `${c.id} in ${c.sceneId}`).join(', ')}. Rename the stray ids first; nothing was changed.`,
      { collisions },
    );
  }

  const noop = mapping.every((m) => m.from === m.to);
  const changes: Change[] = noop
    ? []
    : mapping.filter((m) => m.from !== m.to).map((m) => ({ kind: 'scene.renumber' as const, sceneId: m.to, field: 'id', from: m.from, to: m.to }));
  return { plan: { noop, mapping, rekeyed }, next: noop ? spec : next, changes };
}

/** Dry run: the old-to-new map and every id that follows its scene. Writes nothing. */
export function planScenesRenumber(spec: FilmSpec, args: z.input<typeof ScenesRenumberArgs> = {}): PlanResult<RenumberPlan> {
  const a = parseArgs(ScenesRenumberArgs, args);
  if (!a.ok) return a;
  const c = computeRenumber(spec);
  if ('ok' in c) return c;
  return makePlan('scenesRenumber', a.value, spec, c);
}

export function scenesRenumber(spec: FilmSpec, args: z.input<typeof ScenesRenumberApplyArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(ScenesRenumberApplyArgs, args);
  if (!a.ok) return a;
  const c = computeRenumber(spec);
  if ('ok' in c) return c;
  const gate = checkPlanHash('scenesRenumber', {}, spec, c, a.value.planHash);
  if (gate) return gate;
  return commit(spec, c.next, c.changes);
}
