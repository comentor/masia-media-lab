/** Where the working copy of the film lives, and how a process finds it. One answer for the MCP server, the web server and the scripts. */
import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpecStore } from './store';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The film the editor starts from: the spec package's own example (the same cut the player and the exporter use). */
export const DEMO_FILM = createRequire(import.meta.url).resolve('@mml/spec/examples/lore-short.json');
export const DEFAULT_SPEC = resolve(PACKAGE_DIR, '.work/film.json');

/** `--spec <file>` wins, then MML_FILM_SPEC, then the default working copy. */
export function resolveSpecPath(argv: readonly string[], env: NodeJS.ProcessEnv): string {
  const at = argv.indexOf('--spec');
  const fromArg = at >= 0 ? argv[at + 1] : undefined;
  return resolve(fromArg ?? env['MML_FILM_SPEC'] ?? DEFAULT_SPEC);
}

/** Open the store; a missing film is seeded with a copy of the demo film (an existing one is never touched). */
export async function openStore(path: string): Promise<SpecStore> {
  const store = new SpecStore(path);
  if (!(await store.exists())) {
    await mkdir(dirname(path), { recursive: true });
    await copyFile(DEMO_FILM, path);
  }
  return store;
}
