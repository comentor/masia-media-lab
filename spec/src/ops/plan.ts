/**
 * Dry-run / apply for the destructive multi-scene ops (split, renumber, relay).
 *
 * plan*(spec, args)        -> { plan, planHash }   pure read: what the op would do, nothing written
 * op(spec, {...args, planHash}, opts) -> apply     refuses PLAN_REQUIRED without a hash, PLAN_STALE when the
 *                                                  hash no longer matches what the op would do now
 *
 * planHash = sha256 over (op name, args, the plan itself, the WHOLE spec). Hashing the whole spec is deliberate:
 * a plan that was reviewed against one film is not valid for any other film, even when the scene it touches is
 * byte-identical, because a shift in an earlier scene changes what "later scenes move by 2 s" means.
 */
import type { FilmSpec } from '../schema.ts';
import { sha256Hex, stableJson } from '../hash.ts';
import { refuse, type Change, type Refusal } from './result.ts';

export interface PlanOk<P> {
  ok: true;
  op: string;
  /** What the op would do. Plain data, safe to show a person before they confirm. */
  plan: P;
  /** Pass this back to the apply op. */
  planHash: string;
  /** The draft version the plan was computed against. */
  draftVersion: number;
}
export type PlanResult<P> = PlanOk<P> | Refusal;

export interface Computed<P> {
  plan: P;
  next: FilmSpec;
  changes: Change[];
}

export function planHashOf(op: string, args: unknown, plan: unknown, spec: FilmSpec): string {
  return sha256Hex(stableJson({ op, args, plan, spec }));
}

export function makePlan<P>(op: string, args: unknown, spec: FilmSpec, computed: Computed<P>): PlanOk<P> {
  return { ok: true, op, plan: computed.plan, planHash: planHashOf(op, args, computed.plan, spec), draftVersion: spec.draft.version };
}

/** The gate every apply op passes through before it writes. */
export function checkPlanHash(op: string, args: unknown, spec: FilmSpec, computed: Computed<unknown>, given: string | undefined): Refusal | null {
  if (!given) {
    return refuse('PLAN_REQUIRED', `${op} writes only against a reviewed plan: call plan${op[0]!.toUpperCase()}${op.slice(1)} first and pass its planHash.`);
  }
  const now = planHashOf(op, args, computed.plan, spec);
  if (given !== now) {
    return refuse('PLAN_STALE', `The plan for ${op} no longer matches the film (it changed after the dry run, or the arguments differ). Plan again and review the new plan.`, {
      given,
      current: now,
    });
  }
  return null;
}

/** Film length before and after, for every plan's "what does this do to the runtime" line. */
export const runtimeImpact = (before: number, after: number): { beforeMs: number; afterMs: number; deltaMs: number } => ({
  beforeMs: before,
  afterMs: after,
  deltaMs: after - before,
});
