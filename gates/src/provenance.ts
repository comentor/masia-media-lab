/**
 * Where a measurement came from: the commit, whether the tree was clean, a hash of the thresholds the gates judged by, and the
 * platform. A number in a record is only worth quoting if someone can tell which code and which rules produced it. The git part is
 * shared with the evals' run records; the thresholds' hash and the platform are what a gate measurement adds.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { arch, platform, release } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { DEFAULTS, type Thresholds } from './thresholds.ts';

/** Commit and tree state of the repository a run was made in. */
export interface GitState {
  /** `git rev-parse HEAD`; null when git could not say (not a repository, no git): see `gitNote`. */
  commit: string | null;
  /**
   * Whether `git status --porcelain` was empty. Untracked files under the folders a run itself writes to do not count: the run's
   * own output must not make it dirty. A tracked file changed there still does. null when git could not say.
   */
  clean: boolean | null;
  /** The paths that made the tree dirty (at most 20), when it was. */
  dirty?: string[];
  /** Why `commit` and `clean` are null. */
  gitNote?: string;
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

/** Windows paths compare without case; both sides are real paths by now (a short 8.3 name and its long form are one folder). */
const fold = (path: string): string => (process.platform === 'win32' ? path.toLowerCase() : path);
const inside = (child: string, parent: string): boolean => {
  const c = fold(child);
  const p = fold(parent);
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep);
};

/** Commit and tree state of the repository around `cwd`, never throwing: a missing git is a recorded fact. */
export async function gitState(run: GitRunner, cwd: string, ignoreUntrackedIn: readonly string[] = []): Promise<GitState> {
  try {
    const commit = (await run(['rev-parse', 'HEAD'], cwd)).trim();
    const top = await real((await run(['rev-parse', '--show-toplevel'], cwd)).trim());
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

/** JSON with every object's keys sorted, so the same values give the same text whatever order they were written in. */
const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : v !== null && typeof v === 'object'
      ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`
      : JSON.stringify(v);

/** sha256 of the thresholds as canonical JSON: one changed number changes it; the order the fields are written in does not. */
export const thresholdsHash = (thresholds: Thresholds = DEFAULTS): string => createHash('sha256').update(canonical(thresholds)).digest('hex');

/** The machine a measurement ran on, as far as Node can say without asking anyone. */
export interface Platform {
  os: string;
  arch: string;
  node: string;
}

export const platformOf = (): Platform => ({ os: `${platform()} ${release()}`, arch: arch(), node: process.version });

/** What a measurement record carries about where it came from. */
export interface MeasurementProvenance extends GitState {
  /** {@link thresholdsHash} of the thresholds the gates judged by. */
  thresholdsHash: string;
  platform: Platform;
}

export interface MeasurementProvenanceOptions {
  /** Where git is asked (the package's own folder). */
  cwd: string;
  /** Folders the run writes into; untracked files there do not make the tree dirty. */
  outputDirs?: readonly string[];
  /** The thresholds the run judged by; the gates' defaults when not given. */
  thresholds?: Thresholds;
  git?: GitRunner;
  /** Test seam: the platform. */
  platform?: Platform;
}

/** Commit, tree state, thresholds' hash and platform, taken before a run writes anything; never throws for want of git. */
export async function measurementProvenance(opts: MeasurementProvenanceOptions): Promise<MeasurementProvenance> {
  return {
    ...(await gitState(opts.git ?? runGit, opts.cwd, opts.outputDirs ?? [])),
    thresholdsHash: thresholdsHash(opts.thresholds ?? DEFAULTS),
    platform: opts.platform ?? platformOf(),
  };
}
