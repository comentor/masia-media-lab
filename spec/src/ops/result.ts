/** Shared result types and helpers for every op. Ops never throw on bad input: they return a Refusal. */
import { z } from 'zod';
import type { FilmSpec } from '../schema.ts';

export type RefusalCode =
  | 'BAD_ARGS'
  | 'STALE_DRAFT'
  | 'PLAN_REQUIRED'
  | 'PLAN_STALE'
  | 'SCENE_UNKNOWN'
  | 'LAYER_UNKNOWN'
  | 'SENTENCE_UNKNOWN'
  | 'ID_TAKEN'
  | 'SCENE_PARKED'
  | 'SCENE_DUR_BELOW_MATERIAL'
  | 'ORDER_ILLEGAL'
  | 'WINDOW_OUT_OF_SCENE'
  | 'NOT_VIDEO'
  | 'NOT_CITY'
  | 'NOT_FLIGHT'
  | 'NO_NARRATION'
  | 'SOURCE_DURATION_REQUIRED'
  | 'RETIME_OUT_OF_RANGE'
  | 'CAMERA_KEYS_ILLEGAL'
  | 'MASIA_ALREADY_ATTACHED'
  | 'MASIA_NOT_ATTACHED'
  | 'SHELF_EMPTY'
  | 'SPLIT_BEFORE_OUT_OF_RANGE'
  | 'SPLIT_NEW_ID_TAKEN'
  | 'SPLIT_SCENE_PARKED'
  | 'SPLIT_SENTENCE_STRADDLES_CUT'
  | 'RELAY_NOT_ABSORBABLE'
  | 'RENUMBER_ID_COLLISION'
  | 'NOT_PICTURE'
  | 'CUES_ILLEGAL'
  | 'LAYER_ILLEGAL'
  | 'NOT_PROCEDURAL'
  | 'PARAM_UNKNOWN'
  | 'CAMERA_KEY_UNKNOWN'
  | 'ARTIFACT_UNKNOWN'
  | 'ARTIFACT_IN_USE'
  | 'ARTIFACT_ILLEGAL'
  | 'LANGUAGE_UNKNOWN'
  | 'TEXT_MISSING'
  | 'TAKE_UNKNOWN'
  | 'SFX_UNKNOWN'
  | 'NO_BED'
  | 'SOUND_ILLEGAL';

export interface Refusal {
  ok: false;
  code: RefusalCode;
  message: string;
  details?: Record<string, unknown>;
}

export type ChangeKind =
  | 'scene.add'
  | 'scene.set'
  | 'scene.park'
  | 'scene.order'
  | 'scene.split'
  | 'scene.renumber'
  | 'scene.relay'
  | 'layer.add'
  | 'layer.shelve'
  | 'layer.restore'
  | 'layer.retime'
  | 'layer.set'
  | 'layer.remove'
  | 'sentences.set'
  | 'camera.set'
  | 'masia.attach'
  | 'masia.detach'
  | 'masia.span'
  | 'masia.seat'
  | 'bed.set'
  | 'sentence.set'
  | 'camera.key'
  | 'artifact.attach'
  | 'artifact.detach'
  | 'take.add'
  | 'take.pick'
  | 'take.remove'
  | 'sfx.add'
  | 'sfx.set'
  | 'sfx.remove';

/** One human-readable, machine-checkable line of what an op did. */
export interface Change {
  kind: ChangeKind;
  sceneId?: string;
  layerId?: string;
  field?: string;
  from?: unknown;
  to?: unknown;
  note?: string;
}

export interface OpOk {
  ok: true;
  spec: FilmSpec;
  changes: Change[];
}

export type OpResult = OpOk | Refusal;

/** Every write op takes the draft version the caller last read. A stale value is refused. */
export interface WriteOpts {
  expectedDraftVersion: number;
}

export const refuse = (code: RefusalCode, message: string, details?: Record<string, unknown>): Refusal => ({
  ok: false,
  code,
  message,
  ...(details ? { details } : {}),
});

/** Throw-style access for callers that prefer exceptions (tests, scripts). */
export class OpError extends Error {
  readonly refusal: Refusal;
  constructor(refusal: Refusal) {
    super(`${refusal.code}: ${refusal.message}`);
    this.name = 'OpError';
    this.refusal = refusal;
  }
}

export function unwrap<T extends { ok: boolean }>(result: T | Refusal): Exclude<T, Refusal> {
  if (!result.ok) throw new OpError(result as Refusal);
  return result as Exclude<T, Refusal>;
}

/** Validate op arguments with the op's zod schema; the message lists every issue. */
export function parseArgs<S extends z.ZodType>(schema: S, args: unknown): { ok: true; value: z.infer<S> } | Refusal {
  const r = schema.safeParse(args);
  if (r.success) return { ok: true, value: r.data };
  const issues = r.error.issues.map((i) => `${i.path.join('.') || '(args)'}: ${i.message}`);
  return refuse('BAD_ARGS', `Bad arguments: ${issues.join('; ')}`, { issues });
}

/** Optimistic concurrency: refuse a write made against a draft that has moved on. */
export function checkDraft(spec: FilmSpec, opts: WriteOpts): Refusal | null {
  if (!opts || !Number.isInteger(opts.expectedDraftVersion)) {
    return refuse('BAD_ARGS', 'expectedDraftVersion (an integer) is required for every write.');
  }
  if (opts.expectedDraftVersion !== spec.draft.version) {
    return refuse(
      'STALE_DRAFT',
      `The film is at draft version ${spec.draft.version}, but this write was made against ${opts.expectedDraftVersion}. Read it again and retry.`,
      { expected: opts.expectedDraftVersion, actual: spec.draft.version },
    );
  }
  return null;
}

/**
 * Close a write. No changes means a no-op: the same spec comes back and the draft version is NOT bumped
 * (a write that changes nothing must not invalidate other people's plans).
 */
export function commit(before: FilmSpec, next: FilmSpec, changes: Change[]): OpOk {
  if (changes.length === 0) return { ok: true, spec: before, changes: [] };
  return { ok: true, spec: { ...next, draft: { version: before.draft.version + 1 } }, changes };
}

export const clone = <T>(v: T): T => structuredClone(v);

/** Round to a step (0.001 for fractions, 0.1 for degrees), the precision the production editor stored. */
export const roundTo = (v: number, step: number): number => {
  const inv = Math.round(1 / step);
  return Math.round(v * inv) / inv;
};
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
