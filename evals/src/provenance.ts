/**
 * Where a run came from: the commit, whether the tree was clean, and a hash of the task set. A number in a results file is
 * only worth quoting if someone can tell which code and which tasks produced it.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMOS } from '@masia-media-lab/editor/src/config.ts';
import type { Film } from './tasks.ts';

export interface Provenance {
  /** `git rev-parse HEAD`; null when git could not say (not a repository, no git): see `gitNote`. */
  commit: string | null;
  /**
   * Whether `git status --porcelain` was empty. Untracked files under the folders a run itself writes to (its results folder,
   * its film copies) do not count: the run's own output must not make it dirty. A tracked file changed there still does.
   * null when git could not say.
   */
  clean: boolean | null;
  /** The paths that made the tree dirty (at most 20), when it was. */
  dirty?: string[];
  /** Why `commit` and `clean` are null. */
  gitNote?: string;
  /** sha256 over the sorted paths and bytes of `tasks/*` and of every starting film the tasks use (see {@link hashTaskSet}). */
  taskSetHash: string;
}

/** Runs `git <args>` in `cwd` and returns its stdout; rejects when git fails or is missing. */
export type GitRunner = (args: readonly string[], cwd: string) => Promise<string>;

export const runGit: GitRunner = (args, cwd) =>
  new Promise((done, fail) => {
    execFile('git', [...args], { cwd, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) fail(new Error(stderr.trim() || err.message));
      else done(stdout);
    });
  });

/** The `[code, path]` pairs of `git status --porcelain=v1`. */
function parsePorcelain(out: string): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const line of out.split('\n')) {
    if (line.length < 4) continue;
    const code = line.slice(0, 2);
    let path = line.slice(3);
    const arrow = path.indexOf(' -> ');
    if (arrow >= 0) path = path.slice(arrow + 4);
    if (path.startsWith('"') && path.endsWith('"')) path = JSON.parse(path) as string;
    entries.push([code, path]);
  }
  return entries;
}

/** The real path of `path`, or of its deepest existing folder with the rest put back (git reports real paths; a symlinked temp dir would not match). */
async function real(path: string): Promise<string> {
  const abs = resolve(path);
  try {
    return await realpath(abs);
  } catch {
    const up = dirname(abs);
    return up === abs ? abs : join(await real(up), relative(up, abs));
  }
}

const inside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/** Commit and tree state of the repository around `cwd`, never throwing: a missing git is a recorded fact. */
export async function gitState(run: GitRunner, cwd: string, ignoreUntrackedIn: readonly string[] = []): Promise<Pick<Provenance, 'commit' | 'clean' | 'dirty' | 'gitNote'>> {
  try {
    const commit = (await run(['rev-parse', 'HEAD'], cwd)).trim();
    const top = (await run(['rev-parse', '--show-toplevel'], cwd)).trim();
    const status = await run(['status', '--porcelain=v1', '--untracked-files=all'], cwd);
    const ignored = await Promise.all(ignoreUntrackedIn.map(real));
    const dirty = parsePorcelain(status)
      .filter(([code, path]) => !(code === '??' && ignored.some((dir) => inside(resolve(top, path), dir))))
      .map(([, path]) => path);
    return { commit, clean: dirty.length === 0, ...(dirty.length > 0 ? { dirty: dirty.slice(0, 20) } : {}) };
  } catch (err) {
    return { commit: null, clean: null, gitNote: `git unavailable: ${err instanceof Error ? err.message : String(err)}` };
  }
}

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
