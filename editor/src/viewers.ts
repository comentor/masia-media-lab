/**
 * The engine packages' own 3D viewers, served by the editor under `/viewers/<package>/`: the island and the city of scenes 7
 * and 12, the sphere and the pickup. Each viewer is the folder its package's `build:viewer` writes (`<package>/dist/viewer/`,
 * relative paths only); when that folder is not there yet the first request builds it, once, with the package's own build
 * script. So `pnpm dev` is the one command: the editor's Artifacts tab and a scene's engine layer link here.
 *
 * The island and city viewers are also published (GitHub Pages, built from the same folders by site/).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { PACKAGE_DIR } from './config';

export const VIEWERS_PATH = '/viewers/';
export const PAGES_BASE = 'https://comentor.github.io/masia-media-lab/';

interface ViewerSource {
  /** The build script, relative to the package folder; it writes dist/viewer/. */
  build: string;
  /** Where the published copy is, when there is one. */
  pages?: string;
}

/** The packages with a viewer the editor serves, by generator id. */
export const VIEWER_SOURCES: Readonly<Record<string, ViewerSource>> = {
  island: { build: 'viewer/build.mjs', pages: `${PAGES_BASE}island/` },
  city: { build: 'src/viewer-build.mjs', pages: `${PAGES_BASE}city/` },
  sphere: { build: 'src/viewer-build.mjs' },
  pickup: { build: 'src/viewer-build.mjs' },
};

/** The viewer links of a generator: the local one the editor serves, and the published one if any. */
export function viewerLinks(generator: string): { local: string; pages?: string } | null {
  const v = VIEWER_SOURCES[generator];
  if (!v) return null;
  return { local: `${VIEWERS_PATH}${generator}/`, ...(v.pages ? { pages: v.pages } : {}) };
}

const REPO = resolve(PACKAGE_DIR, '..');
const distOf = (pkg: string, repo: string): string => join(repo, pkg, 'dist', 'viewer');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.map': 'application/json; charset=utf-8',
};

const builds = new Map<string, Promise<void>>();

/** Build a package's viewer if its folder is not there; one build at a time per package, its failure said in the error. */
export function ensureViewer(pkg: string, repo = REPO): Promise<void> {
  const v = VIEWER_SOURCES[pkg];
  if (!v) return Promise.reject(new Error(`No viewer for "${pkg}".`));
  if (existsSync(join(distOf(pkg, repo), 'index.html'))) return Promise.resolve();
  const running = builds.get(pkg);
  if (running) return running;
  const done = new Promise<void>((ok, fail) => {
    const child = spawn(process.execPath, [join(repo, pkg, v.build)], { cwd: join(repo, pkg), stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString('utf8');
    });
    child.on('error', (e) => fail(new Error(`The ${pkg} viewer did not build: ${e.message}`)));
    child.on('close', (code) => (code === 0 ? ok() : fail(new Error(`The ${pkg} viewer did not build (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`))));
  }).finally(() => builds.delete(pkg));
  builds.set(pkg, done);
  return done;
}

/**
 * Answer a request under /viewers/: `<package>/<file>` from that package's built viewer, a folder by its index.html, the
 * package's folder without its slash redirected (the viewers' paths are relative). Anything else is a 404. `repo` is the lab's
 * root (a test points it at a folder of its own).
 */
export async function serveViewer(res: ServerResponse, rest: string, repo = REPO): Promise<void> {
  const [pkg = '', ...parts] = rest.split('/');
  if (!Object.hasOwn(VIEWER_SOURCES, pkg)) {
    res.writeHead(404).end('No such viewer');
    return;
  }
  if (parts.length === 0) {
    res.writeHead(301, { location: `${VIEWERS_PATH}${pkg}/` }).end();
    return;
  }
  try {
    await ensureViewer(pkg, repo);
  } catch (err) {
    const pages = VIEWER_SOURCES[pkg]!.pages;
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(`${err instanceof Error ? err.message : 'The viewer did not build.'}${pages ? `\nThe published viewer: ${pages}` : ''}\n`);
    return;
  }
  const root = distOf(pkg, repo);
  let name: string;
  try {
    name = decodeURIComponent(parts.join('/'));
  } catch {
    res.writeHead(400).end('Bad path');
    return;
  }
  let file = normalize(join(root, name === '' ? 'index.html' : name));
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(404).end('Not found');
    return;
  }
  const info = await stat(file).catch(() => null);
  if (info?.isDirectory()) file = join(file, 'index.html');
  const body = await readFile(file).catch(() => null);
  if (!body) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(body);
}
