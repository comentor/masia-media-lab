/**
 * The bed: one film-global music track that plays from film time 0. bedSet sets or clears it, and sets or clears its duck (how far
 * it is pulled down under the voice: `duck`, whose envelope `audioTimeline` draws from the sentence windows).
 */
import { z } from 'zod';
import { LIMITS, type Bed, type FilmSpec } from '../schema.ts';
import { DUCK_DEFAULTS } from '../sound.ts';
import { checkDraft, clone, commit, parseArgs, refuse, roundTo, type OpResult, type WriteOpts } from './result.ts';

export const BedDuckArgs = z.object({
  /** How far the bed goes down under the voice, dB (0..40). */
  depthDb: z.number().optional(),
  /** How long before a sentence it starts going down, ms. */
  attackMs: z.number().int().min(0).optional(),
  /** How long after a sentence it takes to come back, ms. */
  releaseMs: z.number().int().min(0).optional(),
});

export const BedSetArgs = z.object({
  /** Media path or URL; null removes the bed. Left out (with a duck given): the bed's current file. */
  src: z.string().min(1).nullable().optional(),
  /** Default -14 dB: under the voice. */
  gainDb: z.number().optional(),
  fadeInMs: z.number().int().min(0).optional(),
  fadeOutMs: z.number().int().min(0).optional(),
  /** The duck under the voice: the numbers given are set, the others kept (or DUCK_DEFAULTS); null switches it off. */
  duck: BedDuckArgs.nullable().optional(),
});

export const BED_DEFAULTS = { gainDb: -14, fadeInMs: 1500, fadeOutMs: 3000 } as const;

export function bedSet(spec: FilmSpec, args: z.input<typeof BedSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(BedSetArgs, args);
  if (!a.ok) return a;
  const v = a.value;
  if (v.src === null) {
    if (!spec.bed) return commit(spec, spec, []);
    const next = clone(spec);
    delete next.bed;
    return commit(spec, next, [{ kind: 'bed.set', from: spec.bed, to: null, note: 'bed removed' }]);
  }
  const src = v.src ?? spec.bed?.src;
  if (src === undefined) return refuse('NO_BED', 'The film has no music bed: give its src to set one (the duck is a setting of the bed).');
  const gainDb = roundTo(v.gainDb ?? spec.bed?.gainDb ?? BED_DEFAULTS.gainDb, 0.1);
  const { min, max } = LIMITS.gainDb;
  if (gainDb < min || gainDb > max) return refuse('BAD_ARGS', `Bed gain ${gainDb} dB is outside ${min}..${max}.`, { gainDb, min, max });
  let duck = spec.bed?.duck;
  if (v.duck === null) duck = undefined;
  else if (v.duck) {
    const was = duck ?? DUCK_DEFAULTS;
    duck = { depthDb: roundTo(v.duck.depthDb ?? was.depthDb, 0.1), attackMs: v.duck.attackMs ?? was.attackMs, releaseMs: v.duck.releaseMs ?? was.releaseMs };
    const L = LIMITS;
    if (duck.depthDb < L.duckDb.min || duck.depthDb > L.duckDb.max) return refuse('BAD_ARGS', `A duck of ${duck.depthDb} dB is outside ${L.duckDb.min}..${L.duckDb.max}.`, { depthDb: duck.depthDb });
    if (duck.attackMs > L.duckAttackMs.max) return refuse('BAD_ARGS', `A duck attack of ${duck.attackMs} ms is over ${L.duckAttackMs.max}.`, { attackMs: duck.attackMs });
    if (duck.releaseMs > L.duckReleaseMs.max) return refuse('BAD_ARGS', `A duck release of ${duck.releaseMs} ms is over ${L.duckReleaseMs.max}.`, { releaseMs: duck.releaseMs });
  }
  // the hash and the peaks belong to the file: kept while the bed keeps its file, dropped with a new one
  const same = src === spec.bed?.src;
  const bed: Bed = {
    src,
    ...(same && spec.bed?.sha256 ? { sha256: spec.bed.sha256 } : {}),
    ...(same && spec.bed?.peaks ? { peaks: spec.bed.peaks } : {}),
    gainDb,
    fadeInMs: v.fadeInMs ?? spec.bed?.fadeInMs ?? BED_DEFAULTS.fadeInMs,
    fadeOutMs: v.fadeOutMs ?? spec.bed?.fadeOutMs ?? BED_DEFAULTS.fadeOutMs,
    ...(duck ? { duck } : {}),
  };
  if (JSON.stringify(bed) === JSON.stringify(spec.bed)) return commit(spec, spec, []);
  const next = clone(spec);
  next.bed = bed;
  const note = JSON.stringify(bed.duck) !== JSON.stringify(spec.bed?.duck) ? (bed.duck ? `ducks ${bed.duck.depthDb} dB under the voice` : 'no duck') : undefined;
  return commit(spec, next, [{ kind: 'bed.set', from: spec.bed ?? null, to: bed, ...(note ? { note } : {}) }]);
}
