/**
 * The scene's artifacts as the film file lists them (`Scene.artifacts`): every input the engine reads, each a separate file with
 * its sha256, plus the engine itself. `artifacts.json` in this package is that list for scene 10; its `src` paths are relative to
 * the film file `spec/examples/lore-12.json`. A layer names an artifact by its id in `params` (`base`, `layout`, `words.<lang>`,
 * `sN.after`).
 */
import { z } from 'zod';

/** The generator id a procedural layer uses for this engine. */
export const GENERATOR_ID = 'comic-flip';

/** One entry of `Scene.artifacts` (the FilmSpec contract; the spec package owns the shared schema). */
export const ArtifactSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
    kind: z.enum(['model', 'texture', 'sprite-pack', 'image', 'video', 'audio', 'data', 'engine']),
    title: z.string().min(1),
    src: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    bytes: z.number().int().nonnegative().optional(),
    note: z.string().optional(),
  })
  .strict();

export type Artifact = z.infer<typeof ArtifactSchema>;

export const ArtifactListSchema = z.array(ArtifactSchema).superRefine((list, ctx) => {
  const seen = new Set<string>();
  for (const a of list) {
    if (seen.has(a.id)) ctx.addIssue({ code: 'custom', message: `artifact id "${a.id}" twice` });
    seen.add(a.id);
  }
});

/** Where the film file sits relative to the repository root: artifact `src` paths are relative to it. */
export const FILM_FILE = 'spec/examples/lore-12.json';
