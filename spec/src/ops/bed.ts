/** The bed: one film-global music track that plays from film time 0. bedSet sets or clears it. */
import { z } from 'zod';
import { LIMITS, type Bed, type FilmSpec } from '../schema.ts';
import { checkDraft, clone, commit, parseArgs, refuse, roundTo, type OpResult, type WriteOpts } from './result.ts';

export const BedSetArgs = z.object({
  /** Media path or URL; null removes the bed. */
  src: z.string().min(1).nullable(),
  /** Default -14 dB: under the voice. */
  gainDb: z.number().optional(),
  fadeInMs: z.number().int().min(0).optional(),
  fadeOutMs: z.number().int().min(0).optional(),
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
  const gainDb = roundTo(v.gainDb ?? spec.bed?.gainDb ?? BED_DEFAULTS.gainDb, 0.1);
  const { min, max } = LIMITS.gainDb;
  if (gainDb < min || gainDb > max) return refuse('BAD_ARGS', `Bed gain ${gainDb} dB is outside ${min}..${max}.`, { gainDb, min, max });
  const bed: Bed = {
    src: v.src,
    gainDb,
    fadeInMs: v.fadeInMs ?? spec.bed?.fadeInMs ?? BED_DEFAULTS.fadeInMs,
    fadeOutMs: v.fadeOutMs ?? spec.bed?.fadeOutMs ?? BED_DEFAULTS.fadeOutMs,
  };
  if (JSON.stringify(bed) === JSON.stringify(spec.bed)) return commit(spec, spec, []);
  const next = clone(spec);
  next.bed = bed;
  return commit(spec, next, [{ kind: 'bed.set', from: spec.bed ?? null, to: bed }]);
}
