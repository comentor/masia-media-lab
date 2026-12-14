import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validate, type FilmSpec } from '@masia-media-lab/spec';
import { DEMOS, DEMO_PROMPTS, NoFilmFileError, PACKAGE_DIR, demoSpec, isDemoWorkingCopy, mediaName, openStore, resolveDemo, resolveSpecPath, seedDemo } from '../src/config';
import { cutUrl } from '../src/footage';
import { createEditorServer, type EditorServer } from '../src/server';
import { syntheticCue } from './helpers';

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
  it('defaults to the full film at its own working copy', () => {
    expect(resolveDemo([], {})).toBe('lore-12');
    expect(resolveSpecPath([], {})).toBe(join(PACKAGE_DIR, '.work', 'lore-12', 'film.json'));
  });

  it('keeps each demo in its own folder, and lets --spec and MML_FILM_SPEC win', () => {
    expect(resolveDemo(['--demo', 'lore-short'], {})).toBe('lore-short');
    expect(resolveDemo([], { MML_EDITOR_DEMO: 'lore-short' })).toBe('lore-short');
    expect(resolveSpecPath(['--demo', 'lore-short'], {})).toBe(join(PACKAGE_DIR, '.work', 'lore-short', 'film.json'));
    expect(resolveSpecPath(['--demo', 'lore-12', '--spec', join(dir, 'a.json')], {})).toBe(join(dir, 'a.json'));
    expect(resolveSpecPath(['--demo', 'lore-12'], { MML_FILM_SPEC: join(dir, 'b.json') })).toBe(join(dir, 'b.json'));
  });

  it('is on its own demo working copy only when neither --spec nor MML_FILM_SPEC picked a film file', () => {
    expect(isDemoWorkingCopy([], {})).toBe(true);
    expect(isDemoWorkingCopy(['--demo', 'hello-film'], { MML_EDITOR_DEMO: 'lore-short' })).toBe(true);
    expect(isDemoWorkingCopy(['--spec', join(dir, 'mine.json')], {})).toBe(false);
    expect(isDemoWorkingCopy([], { MML_FILM_SPEC: join(dir, 'mine.json') })).toBe(false);
    expect(isDemoWorkingCopy(['--demo', 'lore-12', '--spec', join(dir, 'mine.json')], {})).toBe(false);
  });

  it('reads a relative --spec or MML_FILM_SPEC from the folder the command was run in (pnpm\'s INIT_CWD), not from editor/', () => {
    expect(resolveSpecPath(['--spec', 'films/a.json'], { INIT_CWD: dir })).toBe(join(dir, 'films', 'a.json'));
    expect(resolveSpecPath([], { MML_FILM_SPEC: 'b.json', INIT_CWD: dir })).toBe(join(dir, 'b.json'));
    expect(resolveSpecPath(['--spec', 'c.json'], {})).toBe(join(process.cwd(), 'c.json'));
    expect(resolveSpecPath(['--spec', join(dir, 'd.json')], { INIT_CWD: tmpdir() })).toBe(join(dir, 'd.json'));
  });

  it('opens a film file the person chose only when it is there: a missing one is refused and nothing is made in its place', async () => {
    const missing = join(dir, 'nested', 'mine.json');
    await expect(openStore(missing, 'hello-film', null, { seed: false })).rejects.toThrow(NoFilmFileError);
    await expect(openStore(missing, 'hello-film', null, { seed: false })).rejects.toThrow(`No film file at ${missing}.`);
    expect(await readdir(dir)).toEqual([]);
    const there = join(dir, 'there.json');
    await writeFile(there, '{"version":1,"scenes":[]}\n');
    expect((await openStore(there, 'hello-film', null, { seed: false })).path).toBe(there);
    expect(await readFile(there, 'utf8')).toBe('{"version":1,"scenes":[]}\n');
  });

  it('`pnpm dev --spec <relative path>` of a file that is not there stops with the reason, and makes no demo copy', async () => {
    const run = await new Promise<{ code: number | null; stderr: string }>((done) => {
      const child = execFile(
        process.execPath,
        ['--import', 'tsx', join(PACKAGE_DIR, 'src', 'main.ts'), '--demo', 'hello-film', '--spec', 'nope/film.json'],
        { cwd: PACKAGE_DIR, env: { ...process.env, INIT_CWD: dir, MML_NO_OPEN: '1', PORT: '0', MML_FILM_SPEC: '' }, timeout: 60_000 },
        (_err, _stdout, stderr) => done({ code: child.exitCode, stderr }),
      );
    });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain(`No film file at ${join(dir, 'nope', 'film.json')}.`);
    expect(run.stderr).toContain('read from the folder the command was run in');
    expect(await readdir(dir)).toEqual([]);
    await expect(stat(join(PACKAGE_DIR, 'nope'))).rejects.toThrow(/ENOENT/);
  }, 90_000);

  it('refuses an unknown demo name and says which exist', () => {
    expect(() => resolveDemo(['--demo', 'nope'], {})).toThrow(/lore-short, lore-12, hello-film/);
  });
});

describe('seeding a working copy', () => {
  it('writes the short film without any media folder (it points at no files)', async () => {
    const target = join(dir, 'film.json');
    await seedDemo('lore-short', target);
    expect(await readdir(dir)).toEqual(['film.json']);
    expect((JSON.parse(await readFile(target, 'utf8')) as FilmSpec).scenes.length).toBeGreaterThan(0);
  });

  it('copies the twelve stills and every artifact file next to the 12-scene film and points the film at the copies', async () => {
    const target = join(dir, 'film.json');
    await seedDemo('lore-12', target);
    const spec = JSON.parse(await readFile(target, 'utf8')) as FilmSpec;
    expect(spec.scenes).toHaveLength(12);
    const all = spec.scenes.flatMap((s) => s.layers.filter((l) => l.src).map((l) => l.src!));
    const sources = all.filter((src) => !/^https:/.test(src));
    expect(sources).toEqual(Array.from({ length: 12 }, (_, i) => `media/scene-${String(i + 1).padStart(2, '0')}.jpg`));
    for (const src of sources) expect((await stat(join(dir, src))).size).toBeGreaterThan(10_000);
    // the published film's pictures and clips stay at their public URLs
    for (const src of all.filter((x) => /^https:/.test(x))) expect(src).toMatch(/^https:\/\/media\.masia\.to\/landing-video\/story\//);
    const artifacts = spec.scenes.flatMap((s) => s.artifacts ?? []).filter((a) => !/^https:/.test(a.src));
    expect(artifacts.length).toBeGreaterThan(50);
    for (const a of artifacts) {
      expect(a.src, a.id).toMatch(/^media\/[^/]+$/);
      const size = (await stat(join(dir, a.src))).size;
      if (a.bytes !== undefined) expect(size, a.id).toBe(a.bytes);
    }
    // the voice takes and the sound effects stay at their URLs; the waveform peaks drawn for them are copied like any other file
    const audio = spec.scenes.flatMap((s) => s.artifacts ?? []).filter((a) => a.kind === 'audio');
    expect(audio.length).toBe(27 + 3);
    // and so are the bed's
    expect(spec.bed?.src).toMatch(/^https:\/\//);
    expect(spec.bed?.peaks).toBe('media/bed.json');
    expect(JSON.parse(await readFile(join(dir, spec.bed!.peaks!), 'utf8'))).toMatchObject({ format: 'mml-peaks/1', sha256: spec.bed!.sha256 });
    for (const a of audio) {
      expect(a.src, a.id).toMatch(/^https:\/\//);
      expect(a.peaks, a.id).toMatch(/^media\/[^/]+\.json$/);
      expect(JSON.parse(await readFile(join(dir, a.peaks!), 'utf8')), a.id).toMatchObject({ format: 'mml-peaks/1', sha256: a.sha256 });
    }
    // two packages ship a words-en.json and an index.ts: each keeps its own copy
    const wordsEn = new Set(spec.scenes.flatMap((s) => s.artifacts ?? []).filter((a) => a.id === 'words-en').map((a) => a.src));
    expect(wordsEn.size).toBe(2);
  });

  it('names a copied file by its own name, and by its path when another file took the name', () => {
    expect(mediaName('../../examples/lore-film/media/scene-01.jpg', new Set())).toBe('scene-01.jpg');
    expect(mediaName('../../papyrus/media/words-en.json', new Set(['words-en.json']))).toBe('papyrus-media-words-en.json');
    expect(mediaName('../../papyrus/media/words-en.json', new Set(['words-en.json', 'papyrus-media-words-en.json']))).toBe('2-papyrus-media-words-en.json');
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
    await store.write({ ...((await store.read()).spec), title: 'edited', draft: { version: 1 } }, 0);
    const res = await fetch(`http://127.0.0.1:${srv.port}/api/reset`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(200);
    const after = (await store.read()).spec;
    expect(after.scenes).toHaveLength(12);
    expect(after.title).not.toBe('edited');
    expect(after.scenes[3]!.layers[0]).toMatchObject({ src: 'media/scene-04.jpg' });
  });
});

describe('the three films', () => {
  it('has the full film with its footage as the default, the short film, and the procedural one', () => {
    expect(Object.keys(DEMOS)).toEqual(['lore-short', 'lore-12', 'hello-film']);
    expect(resolveDemo([], {})).toBe('lore-12');
    expect(resolveDemo(['--demo', 'hello-film'], {})).toBe('hello-film');
  });

  it('offers three prompts for each, and every one is a sentence', () => {
    for (const name of Object.keys(DEMOS) as Array<keyof typeof DEMOS>) {
      expect(DEMO_PROMPTS[name]).toHaveLength(3);
      for (const prompt of DEMO_PROMPTS[name]) expect(prompt).toMatch(/^[A-Z].*[.]$/);
    }
  });

  it('seeds hello-film with its sound: a valid film whose voice takes and effects are copied into media/ beside it', async () => {
    const target = join(dir, 'film.json');
    await seedDemo('hello-film', target);
    expect((await readdir(dir)).sort()).toEqual(['film.json', 'media']);
    const spec = JSON.parse(await readFile(target, 'utf8')) as FilmSpec;
    expect(spec.scenes).toHaveLength(3);
    expect(validate(spec).filter((p) => p.severity === 'error')).toEqual([]);
    const srcs = spec.scenes.flatMap((s) => (s.artifacts ?? []).map((a) => a.src));
    expect(srcs).toHaveLength(9);
    for (const src of srcs) expect((await stat(join(dir, src!))).size, src).toBeGreaterThan(10_000);
    expect(await readdir(join(dir, 'media'))).toHaveLength(9);
  });

  it('parks the published cut on top of the 12-scene film when the cut is given, and keeps the stills on the shelf', async () => {
    const stills = await demoSpec('lore-12', join(dir, 'film.json'));
    const target = join(dir, 'footage', 'film.json');
    const footage = await demoSpec('lore-12', target, { cue: syntheticCue(stills) });
    expect(footage.scenes).toHaveLength(12);
    for (const scene of footage.scenes) {
      // the 12-scene film plays the published layers itself: the cut is parked on top, there to turn on and compare
      expect(scene.layers.at(-1)).toMatchObject({ id: 'cut', kind: 'video', src: cutUrl('540p'), parked: true });
      expect(scene.shelf[0]).toMatchObject({ id: 'still', kind: 'image', src: expect.stringMatching(/^media\/scene-\d\d\.jpg$/) });
    }
    // the stills are still copied: they are what the page shows offline
    expect((await stat(join(dir, 'footage', 'media', 'scene-04.jpg'))).size).toBeGreaterThan(10_000);
  });

  it('keeps the stills when the cut does not line up with the film', async () => {
    const stills = await demoSpec('lore-12', join(dir, 'film.json'));
    const cue = syntheticCue(stills);
    const spec = await demoSpec('lore-12', join(dir, 'other', 'film.json'), { cue: { ...cue, pages: cue.pages.slice(1) } });
    expect(spec.scenes[0]!.layers[0]).toMatchObject({ kind: 'image' });
  });
});
