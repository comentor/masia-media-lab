/**
 * The scene's artifacts as the film file lists them (`Scene.artifacts`; the spec package owns the shared schema): every input
 * the engine reads, each a separate file with its sha256, plus the engine itself. `artifacts.json` in this package is that list
 * for scene 11; its `src` paths are relative to the film file `spec/examples/lore-12.json`. A layer names an artifact by its id
 * in `params` (`start`, `background`, `sheet`, `glyphs`, `stone`, `words.<lang>`).
 */

/** The generator id a procedural layer uses for this engine. */
export const GENERATOR_ID = 'papyrus';

/** Where the film file sits relative to the repository root: artifact `src` paths are relative to it. */
export const FILM_FILE = 'spec/examples/lore-12.json';

export interface Artifact {
  id: string;
  kind: 'model' | 'texture' | 'sprite-pack' | 'image' | 'video' | 'audio' | 'data' | 'engine';
  title: string;
  src: string;
  sha256?: string;
  bytes?: number;
  note?: string;
}
