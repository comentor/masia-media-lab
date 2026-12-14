import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { cacheDir, playerDir, repoRoot } from './paths.ts';

export const distDir = join(cacheDir, 'player-dist');
const stamp = join(distDir, '.built');

/** The newest modification time under a file or folder (0 when it is missing). */
function newest(path: string): number {
  if (!existsSync(path)) return 0;
  const st = statSync(path);
  if (!st.isDirectory()) return st.mtimeMs;
  let m = st.mtimeMs;
  for (const name of readdirSync(path)) {
    if (name === 'node_modules' || name === 'test' || name === 'media') continue;
    m = Math.max(m, newest(join(path, name)));
  }
  return m;
}

/** Everything the capture page is built from: the player, the spec package, the city and the scene engines (the lazy chunks of their layers) it imports, and the Vite config. */
const inputs = [
  join(playerDir, 'src'),
  join(playerDir, 'capture.html'),
  join(playerDir, 'vite.config.ts'),
  join(playerDir, 'package.json'),
  join(repoRoot, 'spec', 'src'),
  join(repoRoot, 'city', 'src'),
  join(repoRoot, 'city', 'package.json'),
  ...['sphere', 'island', 'pickup', 'comic-flip', 'papyrus'].flatMap((pkg) => [join(repoRoot, pkg, 'src'), join(repoRoot, pkg, 'package.json')]),
  join(repoRoot, 'island', 'viewer'),
];

export function isStale(): boolean {
  if (!existsSync(stamp)) return true;
  return Math.max(...inputs.map(newest)) > statSync(stamp).mtimeMs;
}

/**
 * Build the player's capture page into the cache with a production Vite build. A render uses the build, never the dev
 * server: the dev server may re-optimise its dependencies and reload the page in the middle of a run, and a render must
 * not move under its own feet. Rebuilt only when a source file is newer than the last build.
 */
export async function ensurePlayerBuild(opts: { force?: boolean } = {}): Promise<{ distDir: string; rebuilt: boolean }> {
  if (!opts.force && !isStale()) return { distDir, rebuilt: false };
  await build({
    root: playerDir,
    configFile: join(playerDir, 'vite.config.ts'),
    logLevel: 'error',
    build: { outDir: distDir, emptyOutDir: true },
  });
  writeFileSync(stamp, new Date().toISOString());
  return { distDir, rebuilt: true };
}
