import { FilmSpecSchema, type FilmSpec } from './schema.ts';
import { validate, hasErrors, type Problem } from './validate.ts';

export type ParseResult = { ok: true; spec: FilmSpec; problems: Problem[] } | { ok: false; problems: Problem[] };

/**
 * Parse unknown JSON into a FilmSpec. Unknown keys are dropped (a newer writer must not break an older reader).
 * `ok: true` still carries warnings; `ok: false` means at least one error-severity problem.
 */
export function parseFilmSpec(raw: unknown): ParseResult {
  const problems = validate(raw);
  if (hasErrors(problems)) return { ok: false, problems };
  return { ok: true, spec: FilmSpecSchema.parse(raw), problems };
}

/** An empty, valid film to start from. */
export function emptyFilm(init: { title: string; fps?: 30 | 60; size?: { w: number; h: number }; languages?: string[] }): FilmSpec {
  return {
    version: 1,
    title: init.title,
    fps: init.fps ?? 30,
    size: init.size ?? { w: 1280, h: 720 },
    languages: init.languages ?? ['en'],
    scenes: [],
    draft: { version: 0 },
  };
}
