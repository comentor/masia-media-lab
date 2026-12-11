import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

export const exportDir = resolve(import.meta.dirname, '..');
export const repoRoot = resolve(exportDir, '..');
export const playerDir = join(repoRoot, 'player');
export const cacheDir = join(exportDir, '.cache');

/** Where a relative path on the command line resolves: where the user ran the command (pnpm sets INIT_CWD to it). */
export const invocationDir = (): string => process.env.INIT_CWD ?? process.cwd();

export const fromInvocation = (p: string): string => resolve(invocationDir(), p);

/**
 * The directory the capture server serves under `/repo/`: a spec's relative `src` values resolve against its own URL,
 * so everything the spec can reach has to sit under one served root. The nearest ancestor holding a workspace marker
 * or a `.git` entry; the spec's own folder if there is none.
 */
export function serveRootFor(specFile: string, explicit?: string): string {
  if (explicit) return resolve(explicit);
  let dir = dirname(resolve(specFile));
  const start = dir;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml')) || existsSync(join(dir, '.git'))) return dir;
    const up = dirname(dir);
    if (up === dir) return start;
    dir = up;
  }
}

/** The URL path of `file` under the served root, with every segment encoded. Throws if the file is outside it. */
export function servedPath(root: string, file: string): string {
  const rel = relative(resolve(root), resolve(file));
  if (rel === '..' || rel.startsWith('..' + sep) || resolve(rel) === rel) throw new Error('outside the served root: ' + file);
  return '/repo/' + rel.split(sep).map(encodeURIComponent).join('/');
}
