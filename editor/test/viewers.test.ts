import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FilmSpec } from '@masia-media-lab/spec';
import { LAYER_VIEWER_HEADERS, PAGES_BASE, VIEWERS_PATH, blenderScenes, discoverViewers, serveLayerViewer, serveViewer, viewerLinks, viewersByGenerator } from '../src/viewers';

type Answer = { status: number; headers: Record<string, string>; body: string };

/** What a response gets: the status, the headers, the body. */
function capture(): { res: ServerResponse; out: Answer } {
  const out: Answer = { status: 0, headers: {}, body: '' };
  const res = {
    writeHead(status: number, headers: Record<string, string> = {}) {
      out.status = status;
      out.headers = headers;
      return res;
    },
    end(body?: string | Buffer) {
      out.body = body === undefined ? '' : body.toString();
      return res;
    },
  };
  return { res: res as unknown as ServerResponse, out };
}

async function get(rest: string, repo: string): Promise<Answer> {
  const { res, out } = capture();
  await serveViewer(res, rest, repo);
  return out;
}

const pkg = (name: string, viewer?: unknown): string => JSON.stringify({ name, ...(viewer ? { mediaLab: { viewer } } : {}) });

describe('the viewers the packages declare', () => {
  let repo: string;
  beforeAll(async () => {
    repo = await mkdtemp(join(tmpdir(), 'lab-viewers-'));
    await writeFile(join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - "island"\n  - "city"\n  - "plain"\n  - "broken"\n  - "render"\n  - "examples/*"\nonlyBuiltDependencies:\n  - esbuild\n');
    for (const d of ['island', 'city', 'plain', 'broken', 'render', 'examples/globe', 'esbuild']) await mkdir(join(repo, d), { recursive: true });
    await writeFile(join(repo, 'island', 'package.json'), pkg('@lab/island', { kind: 'three', build: 'viewer/build.mjs', generators: ['island'], pages: 'island/' }));
    await writeFile(join(repo, 'city', 'package.json'), pkg('@lab/city', { kind: 'three', build: 'src/viewer-build.mjs', generators: ['city'], pages: 'city/' }));
    await writeFile(join(repo, 'plain', 'package.json'), pkg('@lab/plain'));
    await writeFile(join(repo, 'broken', 'package.json'), pkg('@lab/broken', { kind: 'three', build: '../escape.mjs', generators: ['broken'] }));
    await writeFile(join(repo, 'render', 'package.json'), pkg('@lab/render', { kind: 'blender', scenes: ['island'], generators: ['island'], frame: 'src/frame.ts' }));
    await writeFile(join(repo, 'examples', 'globe', 'package.json'), pkg('@lab/globe', { kind: 'three', build: 'build.mjs', generators: ['sphere'] }));
    // not a workspace package (only named under another key of the yaml): never read
    await writeFile(join(repo, 'esbuild', 'package.json'), pkg('esbuild', { kind: 'three', build: 'x.mjs', generators: ['nope'] }));
    // a built island viewer: the folder its package's build writes
    await mkdir(join(repo, 'island', 'dist', 'viewer', 'assets'), { recursive: true });
    await writeFile(join(repo, 'island', 'dist', 'viewer', 'index.html'), '<!doctype html><script src="./main.js"></script>');
    await writeFile(join(repo, 'island', 'dist', 'viewer', 'main.js'), 'export {};');
    await writeFile(join(repo, 'island', 'dist', 'viewer', 'assets', 'index.html'), 'nested');
    await writeFile(join(repo, 'secret.txt'), 'outside');
  });
  afterAll(() => rm(repo, { recursive: true, force: true }));

  it('finds every workspace package that declares a viewer, and says which declaration is wrong', () => {
    const found = discoverViewers(repo);
    expect(found.viewers.map((v) => [v.id, v.name, v.viewer.kind])).toEqual([
      ['island', '@lab/island', 'three'],
      ['city', '@lab/city', 'three'],
      ['render', '@lab/render', 'blender'],
      ['globe', '@lab/globe', 'three'],
    ]);
    expect(found.problems).toHaveLength(1);
    expect(found.problems[0]).toMatch(/^broken[\\/]package\.json: "mediaLab\.viewer": build/);
  });

  it('links each generator to the local viewer and to the published one, and a Blender scene to its package', () => {
    expect(viewerLinks('island', repo)).toEqual({ local: `${VIEWERS_PATH}island/`, pages: `${PAGES_BASE}island/` });
    expect(viewerLinks('sphere', repo)).toEqual({ local: `${VIEWERS_PATH}globe/` });
    expect(viewerLinks('papyrus', repo)).toBeNull();
    expect(Object.keys(viewersByGenerator(repo)).sort()).toEqual(['city', 'island', 'sphere']);
    expect(blenderScenes(repo)).toEqual({ island: { package: '@lab/render', dir: join(repo, 'render'), generators: ['island'], frame: 'src/frame.ts' } });
  });

  it('serves a built viewer: its page, its files with their type, a folder by its index', async () => {
    const page = await get('island/', repo);
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/^text\/html/);
    expect(page.body).toContain('./main.js');
    const js = await get('island/main.js', repo);
    expect(js.headers['content-type']).toMatch(/^text\/javascript/);
    expect((await get('island/assets', repo)).body).toBe('nested');
  });

  it('adds the slash the relative paths need, and answers 404 for any other package, file or path out of the folder', async () => {
    expect(await get('island', repo)).toMatchObject({ status: 301, headers: { location: `${VIEWERS_PATH}island/` } });
    expect((await get('papyrus/', repo)).status).toBe(404);
    expect((await get('render/', repo)).status).toBe(404);
    expect((await get('broken/', repo)).status).toBe(404);
    expect((await get('', repo)).status).toBe(404);
    expect((await get('island/nope.js', repo)).status).toBe(404);
    expect((await get('island/../../../secret.txt', repo)).status).toBe(404);
    expect((await get('island/%2e%2e%2f%2e%2e%2f%2e%2e%2fsecret.txt', repo)).status).toBe(404);
    expect((await get('island/%E0%A4%A', repo)).status).toBe(400);
  });

  it('says where the published viewer is when the local one does not build', async () => {
    // the city's build script is not in this folder, so the build fails
    const res = await get('city/', repo);
    expect(res.status).toBe(500);
    expect(res.body).toContain('did not build');
    expect(res.body).toContain(`${PAGES_BASE}city/`);
  });

  it('in this lab: the island, the city, the sphere and the pickup declare a page, the blender package the island scene', () => {
    const lab = resolve(__dirname, '..', '..');
    const found = discoverViewers(lab);
    expect(found.problems).toEqual([]);
    expect(Object.keys(viewersByGenerator(lab)).sort()).toEqual(['city', 'island', 'pickup', 'sphere']);
    expect(viewerLinks('island', lab)).toEqual({ local: `${VIEWERS_PATH}island/`, pages: `${PAGES_BASE}island/` });
    expect(Object.keys(blenderScenes(lab))).toEqual(['island']);
  });
});

describe("a layer's own viewer folder", () => {
  let root: string;
  let film: string;
  const spec = (dir: string): FilmSpec => ({ scenes: [{ id: 's01', layers: [{ id: 'isle', viewer: { kind: 'three', dir } }, { id: 'page', viewer: { kind: 'three', url: 'https://example.org/' } }] }] }) as unknown as FilmSpec;
  const layerGet = async (rest: string, dir = 'viewers/isle'): Promise<Answer> => {
    const { res, out } = capture();
    await serveLayerViewer(res, rest, spec(dir), film);
    return out;
  };
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lab-layer-viewer-'));
    film = join(root, 'film');
    await mkdir(join(film, 'viewers', 'isle'), { recursive: true });
    await mkdir(join(film, '.git'), { recursive: true });
    await writeFile(join(film, 'viewers', 'isle', 'index.html'), '<!doctype html><p>isle</p>');
    await writeFile(join(film, 'viewers', 'isle', 'world.glb'), 'glTF');
    await writeFile(join(film, 'film.json'), '{}');
    await writeFile(join(film, '.git', 'config'), 'secret');
    await writeFile(join(root, 'outside.txt'), 'outside');
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it('serves the folder the layer names, sandboxed: an opaque origin that cannot reach the editor', async () => {
    const page = await layerGet('s01/isle/');
    expect(page.status).toBe(200);
    expect(page.body).toContain('isle');
    expect(page.headers).toMatchObject(LAYER_VIEWER_HEADERS);
    expect(page.headers['content-security-policy']).toMatch(/^sandbox allow-scripts/);
    expect(page.headers['content-security-policy']).not.toContain('allow-same-origin');
    expect((await layerGet('s01/isle/world.glb')).headers['content-type']).toBe('model/gltf-binary');
    expect(await layerGet('s01/isle')).toMatchObject({ status: 301 });
  });

  it('refuses a path out of the folder, out of the film folder, a private file, and a layer without a folder', async () => {
    expect((await layerGet('s01/isle/../../film.json')).status).toBe(403);
    expect((await layerGet('s01/isle/%2e%2e%2f%2e%2e%2f..%2foutside.txt')).status).toBe(403);
    expect((await layerGet('s01/isle/x', '../outside-dir')).status).toBe(403);
    expect((await layerGet('s01/isle/config', '.git')).status).toBe(403);
    expect((await layerGet('s01/page/')).status).toBe(404);
    expect((await layerGet('s01/nope/')).status).toBe(404);
    expect((await layerGet('s01/isle/missing.js')).status).toBe(404);
    expect((await layerGet('s01/isle/%E0%A4%A')).status).toBe(400);
  });
});
