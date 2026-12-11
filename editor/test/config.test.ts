import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FilmSpec } from '@mml/spec';
import { DEFAULT_SPEC, PACKAGE_DIR, demoSpec, openStore, resolveDemo, resolveSpecPath, seedDemo } from '../src/config';
import { createEditorServer, type EditorServer } from '../src/server';

let dir: string;
let srv: EditorServer | undefined;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mml-editor-config-'));
});
afterEach(async () => {
  await srv?.close();
  srv = undefined;
  await rm(dir, { recursive: true, force: true });
});

describe('which film a process opens', () => {
  it('defaults to the short film at the default working copy', () => {
    expect(resolveDemo([], {})).toBe('lore-short');
    expect(resolveSpecPath([], {})).toBe(DEFAULT_SPEC);
  });

  it('keeps each demo in its own folder, and lets --spec and MML_FILM_SPEC win', () => {
    expect(resolveDemo(['--demo', 'lore-12'], {})).toBe('lore-12');
    expect(resolveDemo([], { MML_EDITOR_DEMO: 'lore-12' })).toBe('lore-12');
    expect(resolveSpecPath(['--demo', 'lore-12'], {})).toBe(join(PACKAGE_DIR, '.work', 'lore-12', 'film.json'));
    expect(resolveSpecPath(['--demo', 'lore-12', '--spec', join(dir, 'a.json')], {})).toBe(join(dir, 'a.json'));
    expect(resolveSpecPath(['--demo', 'lore-12'], { MML_FILM_SPEC: join(dir, 'b.json') })).toBe(join(dir, 'b.json'));
  });

  it('refuses an unknown demo name and says which exist', () => {
    expect(() => resolveDemo(['--demo', 'nope'], {})).toThrow(/lore-short, lore-12/);
  });
});

describe('seeding a working copy', () => {
  it('writes the short film without any media folder (it points at no files)', async () => {
    const target = join(dir, 'film.json');
    await seedDemo('lore-short', target);
    expect(await readdir(dir)).toEqual(['film.json']);
    expect((JSON.parse(await readFile(target, 'utf8')) as FilmSpec).scenes.length).toBeGreaterThan(0);
  });

  it('copies the twelve stills next to the 12-scene film and points the film at the copies', async () => {
    const target = join(dir, 'film.json');
    await seedDemo('lore-12', target);
    const spec = JSON.parse(await readFile(target, 'utf8')) as FilmSpec;
    expect(spec.scenes).toHaveLength(12);
    const sources = spec.scenes.flatMap((s) => s.layers.map((l) => l.src ?? ''));
    expect(sources).toEqual(Array.from({ length: 12 }, (_, i) => `media/scene-${String(i + 1).padStart(2, '0')}.jpg`));
    for (const src of sources) expect((await stat(join(dir, src))).size).toBeGreaterThan(10_000);
  });

  it('never touches a film that is already there', async () => {
    const target = join(dir, 'film.json');
    await seedDemo('lore-short', target);
    const before = await readFile(target, 'utf8');
    await openStore(target, 'lore-12');
    expect(await readFile(target, 'utf8')).toBe(before);
  });

  it('lets the server show the stills of the 12-scene film', async () => {
    const store = await openStore(join(dir, 'film.json'), 'lore-12');
    srv = await createEditorServer({ store, agent: null });
    const res = await fetch(`http://127.0.0.1:${srv.port}/media/media/scene-04.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
  });

  it('puts the 12-scene film back when the page resets the demo, not the short one', async () => {
    const store = await openStore(join(dir, 'film.json'), 'lore-12');
    srv = await createEditorServer({ store, agent: null, reseed: () => demoSpec('lore-12', store.path) });
    await store.write({ ...(await store.read()), title: 'edited', draft: { version: 1 } }, 0);
    const res = await fetch(`http://127.0.0.1:${srv.port}/api/reset`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(200);
    const after = await store.read();
    expect(after.scenes).toHaveLength(12);
    expect(after.title).not.toBe('edited');
    expect(after.scenes[3]!.layers[0]).toMatchObject({ src: 'media/scene-04.jpg' });
  });
});
