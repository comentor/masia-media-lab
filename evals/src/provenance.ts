/**
 * Where a run came from: the commit, whether the tree was clean, and a hash of the task set. A number in a results file is
 * only worth quoting if someone can tell which code and which tasks produced it.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitState, runGit, type GitRunner, type GitState } from '@masia-media-lab/gates';
import { DEMOS } from '@masia-media-lab/editor/src/config.ts';
import type { Film } from './tasks.ts';

/** The git state (see the gates' `gitState`) and the task set's hash. */
export interface Provenance extends GitState {
  /** sha256 over the sorted paths and bytes of `tasks/*` and of every starting film the tasks use (see {@link hashTaskSet}). */
  taskSetHash: string;
}

/** The git part is the gates' measurement provenance, shared with every record that says where it came from. */
export { gitState, runGit, type GitRunner } from '@masia-media-lab/gates';

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(path)));
    else out.push(path);
  }
  return out;
}

/** The file of each starting film, where the editor seeds it from: the same DEMOS table the run seeds with. */
export function filmFile(film: Film): string {
  const editorConfig = fileURLToPath(import.meta.resolve('@masia-media-lab/editor/src/config.ts'));
  return createRequire(editorConfig).resolve(DEMOS[film]);
}

/**
 * One hash for the task set: every file under `tasksDir` (path relative to it) and the film file of each film in `films`
 * (path `films/<name>`), sorted by path, sha256 over path and bytes. A task file or a starting film that changes by one
 * byte changes it; the order files are found in, the machine and the clock do not. The films' stills and sounds are not in it:
 * no tool reads their bytes.
 */
export async function hashTaskSet(tasksDir: string, films: Iterable<{ name: string; file: string }>): Promise<string> {
  const entries = new Map<string, string>();
  for (const file of await walk(tasksDir)) entries.set(`tasks/${relative(tasksDir, file).split(sep).join('/')}`, file);
  for (const film of films) entries.set(`films/${film.name}`, film.file);
  const hash = createHash('sha256');
  for (const path of [...entries.keys()].sort()) {
    const bytes = await readFile(entries.get(path)!);
    hash.update(`${path}\0${bytes.length}\0`);
    hash.update(bytes);
    hash.update('\0');
  }
  return hash.digest('hex');
}

export interface ProvenanceOptions {
  tasksDir: string;
  /** The films the task set starts from. */
  films: Iterable<Film>;
  /** Folders the run writes into; untracked files there do not make the tree dirty. */
  outputDirs: readonly string[];
  /** Where git is asked (the evals' own folder). */
  cwd: string;
  git?: GitRunner;
  /** Test seam: where a film's file is. */
  filmPath?: (film: Film) => string;
}

export async function provenance(opts: ProvenanceOptions): Promise<Provenance> {
  const names = [...new Set(opts.films)].sort();
  const where = opts.filmPath ?? filmFile;
  const taskSetHash = await hashTaskSet(opts.tasksDir, names.map((name) => ({ name, file: where(name) })));
  return { ...(await gitState(opts.git ?? runGit, opts.cwd, opts.outputDirs)), taskSetHash };
}
