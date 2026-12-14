/**
 * The viewers the editor offers, found, not listed: every workspace package that declares `mediaLab.viewer` in its own
 * package.json (`@masia-media-lab/spec` viewers.ts holds the schema). A `three` viewer is a page the package builds; the editor
 * serves it under `/viewers/<package folder>/` (the folder its `build` writes, `<package>/dist/viewer/`, relative paths only),
 * building it on the first request, once. A `blender` viewer is a package that renders named Blender scenes; the editor's
 * Blender panel (blender-frame.ts) renders one frame through it. Adding a viewer is adding the declaration to a package.json;
 * nothing here names a package.
 *
 * A layer may also have a viewer of its own (`layer.viewer`): a published page (opened in a new tab, never framed), or a folder
 * inside the film's folder, served here under `/layer-viewers/<scene>/<layer>/` with a sandbox policy, so the page runs with an
 * opaque origin and cannot call the editor's API.
 *
 * The packages whose declaration has `pages` are also published (GitHub Pages, built from the same folders by site/).
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { basename, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { escapesOrIsPrivate, isPrivatePath } from '@masia-media-lab/player/node';
import { packageViewerOf, type FilmSpec, type PackageViewer } from '@masia-media-lab/spec';
import { PACKAGE_DIR } from './config';

export const VIEWERS_PATH = '/viewers/';
export const LAYER_VIEWERS_PATH = '/layer-viewers/';
export const PAGES_BASE = 'https://comentor.github.io/masia-media-lab/';

/** A package's declared viewer, as found: the package folder's name (its path under /viewers/), its name and folder. */
export interface FoundViewer {
  readonly id: string;
  readonly name: string;
  readonly dir: string;
  readonly viewer: PackageViewer;
}

export interface ViewerRegistry {
  readonly viewers: readonly FoundViewer[];
  /** Declarations that did not parse, said per package; they are left out, the rest still work. */
  readonly problems: readonly string[];
}

/** The workspace's package folders, from pnpm-workspace.yaml's `packages:` (plain entries and `dir/*`). */
export function workspaceDirs(repo: string): string[] {
  const file = join(repo, 'pnpm-workspace.yaml');
  if (!existsSync(file)) return [];
  const dirs: string[] = [];
  let inPackages = false;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (/^\S/.test(line)) inPackages = /^packages:\s*$/.test(line);
    if (!inPackages) continue;
    const m = /^\s*-\s*["']?([^"'\s]+)["']?\s*$/.exec(line);
    if (!m) continue;
    const entry = m[1]!;
    if (entry.endsWith('/*')) {
      const base = join(repo, entry.slice(0, -2));
      if (existsSync(base)) for (const d of readdirSync(base, { withFileTypes: true })) if (d.isDirectory()) dirs.push(join(base, d.name));
    } else dirs.push(join(repo, entry));
  }
  return dirs.filter((d) => existsSync(join(d, 'package.json')));
}

const registries = new Map<string, ViewerRegistry>();

/** Read every workspace package.json once per lab folder and keep the viewers they declare. */
export function discoverViewers(repo = REPO): ViewerRegistry {
  const known = registries.get(repo);
  if (known) return known;
  const viewers: FoundViewer[] = [];
  const problems: string[] = [];
  for (const dir of workspaceDirs(repo)) {
    let manifest: unknown;
    try {
      manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    } catch (err) {
      problems.push(`${relative(repo, dir)}/package.json: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    const viewer = packageViewerOf(manifest);
    if (viewer === undefined) continue;
    const id = basename(dir);
    if (viewer instanceof Error) problems.push(`${relative(repo, dir)}/package.json: ${viewer.message}`);
    else if (viewers.some((v) => v.id === id)) problems.push(`${relative(repo, dir)}/package.json: a viewer named "${id}" is already declared`);
    else viewers.push({ id, name: String((manifest as { name?: unknown }).name ?? id), dir, viewer });
  }
  const found = { viewers, problems };
  registries.set(repo, found);
  return found;
}

/** Forget what was read (a test that writes package.json files between reads). */
export const forgetViewers = (): void => registries.clear();

/** The page viewer a package declares, by its folder name. */
function threeViewer(id: string, repo: string): (FoundViewer & { viewer: Extract<PackageViewer, { kind: 'three' }> }) | undefined {
  const v = discoverViewers(repo).viewers.find((x) => x.id === id);
  return v && v.viewer.kind === 'three' ? (v as FoundViewer & { viewer: Extract<PackageViewer, { kind: 'three' }> }) : undefined;
}

export interface ViewerLinks {
  local: string;
  pages?: string;
}

/** The viewer links of a generator: the local page the editor serves, and the published one if any; null when none shows it. */
export function viewerLinks(generator: string, repo = REPO): ViewerLinks | null {
  const v = discoverViewers(repo).viewers.find((x) => x.viewer.kind === 'three' && x.viewer.generators.includes(generator));
  if (!v || v.viewer.kind !== 'three') return null;
  return { local: `${VIEWERS_PATH}${v.id}/`, ...(v.viewer.pages ? { pages: new URL(v.viewer.pages, PAGES_BASE).href } : {}) };
}

/** Every generator a page viewer shows, with its links: what the editor's page draws a button for. */
export function viewersByGenerator(repo = REPO): Record<string, ViewerLinks> {
  const out: Record<string, ViewerLinks> = {};
  for (const v of discoverViewers(repo).viewers) {
    if (v.viewer.kind !== 'three') continue;
    for (const g of v.viewer.generators) out[g] ??= viewerLinks(g, repo)!;
  }
  return out;
}

/** A Blender scene some package renders: the package, its folder, the generators it stands in for, its frame module. */
export interface BlenderSceneSource {
  package: string;
  dir: string;
  generators: string[];
  /** The module that renders one frame, as a path inside the package. */
  frame: string;
}

/** The Blender scenes the packages declare, by scene id. */
export function blenderScenes(repo = REPO): Record<string, BlenderSceneSource> {
  const out: Record<string, BlenderSceneSource> = {};
  for (const v of discoverViewers(repo).viewers) {
    if (v.viewer.kind !== 'blender') continue;
    for (const s of v.viewer.scenes) out[s] ??= { package: v.name, dir: v.dir, generators: [...v.viewer.generators], frame: v.viewer.frame };
  }
  return out;
}

/** A page that flies a Blender scene's world at full scale (a viewer's `explores`): its local address and the generators the scene stands in for. */
export interface WorldExplorer {
  href: string;
  generators: string[];
}

/** The world explorers the page viewers declare, by Blender scene: a layer showing that scene (or an engine it stands in for) links there. */
export function worldExplorers(repo = REPO): Record<string, WorldExplorer> {
  const scenes = blenderScenes(repo);
  const out: Record<string, WorldExplorer> = {};
  for (const v of discoverViewers(repo).viewers) {
    if (v.viewer.kind !== 'three' || !v.viewer.explores) continue;
    for (const [scene, page] of Object.entries(v.viewer.explores)) out[scene] ??= { href: `${VIEWERS_PATH}${v.id}/${page}`, generators: [...(scenes[scene]?.generators ?? [])] };
  }
  return out;
}

/** The lab this editor is part of. */
export const REPO = resolve(PACKAGE_DIR, '..');
const distOf = (v: FoundViewer): string => join(v.dir, 'dist', 'viewer');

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
  '.bin': 'application/octet-stream',
  '.gltf': 'model/gltf+json',
  '.map': 'application/json; charset=utf-8',
};

const builds = new Map<string, Promise<void>>();

/** Build a package's viewer if its folder is not there; one build at a time per package, its failure said in the error. */
export function ensureViewer(id: string, repo = REPO): Promise<void> {
  const v = threeViewer(id, repo);
  if (!v) return Promise.reject(new Error(`No viewer for "${id}".`));
  // built, with every page it declares (a folder built before a page was added is built again)
  const pages = ['index.html', ...Object.values(v.viewer.explores ?? {})];
  if (pages.every((p) => existsSync(join(distOf(v), p)))) return Promise.resolve();
  const key = `${repo}|${id}`;
  const running = builds.get(key);
  if (running) return running;
  const done = new Promise<void>((ok, fail) => {
    const child = spawn(process.execPath, [join(v.dir, v.viewer.build)], { cwd: v.dir, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString('utf8');
    });
    child.on('error', (e) => fail(new Error(`The ${id} viewer did not build: ${e.message}`)));
    child.on('close', (code) => (code === 0 ? ok() : fail(new Error(`The ${id} viewer did not build (exit ${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`))));
  }).finally(() => builds.delete(key));
  builds.set(key, done);
  return done;
}

/** Send one file of a folder, or 404; `extra` headers go with it. The caller has checked that `file` is inside the folder. */
async function sendFile(res: ServerResponse, file: string, extra: Record<string, string> = {}): Promise<void> {
  const info = await stat(file).catch(() => null);
  const path = info?.isDirectory() ? join(file, 'index.html') : file;
  const body = await readFile(path).catch(() => null);
  if (!body) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store', ...extra });
  res.end(body);
}

/** The part of a URL path after a folder, decoded; null when it does not decode. */
function decoded(parts: readonly string[]): string | null {
  try {
    return decodeURIComponent(parts.join('/'));
  } catch {
    return null;
  }
}

/**
 * Answer a request under /viewers/: `<package>/<file>` from that package's built viewer, a folder by its index.html, the
 * package's folder without its slash redirected (the viewers' paths are relative). Anything else is a 404. `repo` is the lab's
 * root (a test points it at a folder of its own).
 */
export async function serveViewer(res: ServerResponse, rest: string, repo = REPO): Promise<void> {
  const [id = '', ...parts] = rest.split('/');
  const v = threeViewer(id, repo);
  if (!v) {
    res.writeHead(404).end('No such viewer');
    return;
  }
  if (parts.length === 0) {
    res.writeHead(301, { location: `${VIEWERS_PATH}${id}/` }).end();
    return;
  }
  try {
    await ensureViewer(id, repo);
  } catch (err) {
    const pages = v.viewer.pages ? new URL(v.viewer.pages, PAGES_BASE).href : undefined;
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(`${err instanceof Error ? err.message : 'The viewer did not build.'}${pages ? `\nThe published viewer: ${pages}` : ''}\n`);
    return;
  }
  const root = distOf(v);
  const name = decoded(parts);
  if (name === null) {
    res.writeHead(400).end('Bad path');
    return;
  }
  const file = normalize(join(root, name === '' ? 'index.html' : name));
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(404).end('Not found');
    return;
  }
  await sendFile(res, file);
}

/**
 * The headers a layer's own viewer folder is served with: a sandbox, so the page gets an opaque origin (it cannot read the
 * editor's pages or call its API, which refuse any origin but the editor's own), and may still run scripts and fetch its own
 * files (`access-control-allow-origin: *`: they are files of the film's folder, read-only).
 */
export const LAYER_VIEWER_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': 'sandbox allow-scripts allow-pointer-lock allow-downloads',
  'access-control-allow-origin': '*',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

/**
 * Answer a request under /layer-viewers/: `<scene>/<layer>/<file>` from the folder the layer's `viewer.dir` names, inside the
 * film's folder. A layer without such a viewer, a folder or a file that leaves the film's folder (by `..`, an absolute path, a
 * link, an 8.3 name) or a private file (.git, the film's log) is refused.
 */
export async function serveLayerViewer(res: ServerResponse, rest: string, spec: FilmSpec, filmDir: string): Promise<void> {
  const [sceneId = '', layerId = '', ...parts] = rest.split('/');
  const layer = spec.scenes.find((s) => s.id === sceneId)?.layers.find((l) => l.id === layerId);
  const viewer = layer?.viewer;
  if (!viewer || viewer.kind !== 'three' || viewer.dir === undefined) {
    res.writeHead(404).end('This layer has no viewer folder');
    return;
  }
  if (parts.length === 0) {
    res.writeHead(301, { location: `${LAYER_VIEWERS_PATH}${sceneId}/${layerId}/` }).end();
    return;
  }
  const film = resolve(filmDir);
  const root = resolve(film, viewer.dir);
  const name = decoded(parts);
  if (name === null) {
    res.writeHead(400).end('Bad path');
    return;
  }
  const file = normalize(join(root, name === '' ? 'index.html' : name));
  const inFilm = (p: string): boolean => p === film || p.startsWith(film + sep);
  if (!inFilm(root) || (file !== root && !file.startsWith(root + sep)) || isPrivatePath(relative(film, file))) {
    res.writeHead(403).end('Not served');
    return;
  }
  const info = await stat(file).catch(() => null);
  const target = info?.isDirectory() ? join(file, 'index.html') : file;
  if (existsSync(target) && escapesOrIsPrivate(film, target)) {
    res.writeHead(403).end('Not served');
    return;
  }
  await sendFile(res, target, { ...LAYER_VIEWER_HEADERS });
}
