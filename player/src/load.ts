import { hasErrors, parseFilmSpec, type Problem } from '@masia-media-lab/spec';
import type { FilmSpec } from './types.ts';

export interface LoadedSpec {
  spec: FilmSpec;
  /** Warnings from the spec's validator (a clip that ends early, a param the generator ignores, ...). */
  warnings: Problem[];
}

/** Why a spec was refused: the validator's error list, one line each. */
export class SpecError extends Error {
  constructor(readonly problems: readonly Problem[]) {
    const lines = problems.filter((p) => p.severity === 'error').map((p) => `  ${p.path}: ${p.message}`);
    super(['invalid film spec', ...lines].join(String.fromCharCode(10)));
  }
}

/** Parse and validate spec JSON (already decoded). Errors throw a `SpecError`; warnings come back with the spec. */
export function readSpec(raw: unknown): LoadedSpec {
  const r = parseFilmSpec(raw);
  if (!r.ok || hasErrors(r.problems)) throw new SpecError(r.problems);
  return { spec: r.spec, warnings: r.problems };
}

/** Fetch a spec by URL and validate it. */
export async function loadSpec(url: string): Promise<LoadedSpec> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`cannot load ${url}: HTTP ${res.status}`);
  return readSpec(await res.json());
}
