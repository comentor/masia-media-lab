/** Every kind of check passes on the film it describes and fails once the film is shifted away from it. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { FilmSpec } from '@masia-media-lab/spec';
import { demoSpec } from '@masia-media-lab/editor/src/config.ts';
import { resolvePath, runCheck, type Check } from '../src/expect.ts';

// hello-film copies its sound files next to the target, so the target lives in a folder of its own.
const seedDir = await mkdtemp(join(tmpdir(), 'mml-expect-'));
afterAll(() => rm(seedDir, { recursive: true, force: true }));
const hello = await demoSpec('hello-film', join(seedDir, 'film.json'));
const film = (): FilmSpec => structuredClone(hello);

function verdict(check: Check, after: FilmSpec, answer = '', before: FilmSpec = hello): boolean {
  return runCheck(check, { before, after, answer }).ok;
}

/** A film with one change made by `edit` and its draft moved on, as a write leaves it. */
function shifted(edit: (f: FilmSpec) => void): FilmSpec {
  const f = film();
  edit(f);
  f.draft.version += 1;
  return f;
}

describe('paths', () => {
  it('pick elements by id first, then by index, negative from the end', () => {
    expect(resolvePath(hello, 'scenes[s03].durMs')).toEqual({ found: true, value: 6500 });
    expect(resolvePath(hello, 'scenes[0].title')).toEqual({ found: true, value: 'Before sunrise' });
    expect(resolvePath(hello, 'scenes[-1].camera.keys[-1].zoom')).toEqual({ found: true, value: 1 });
    expect(resolvePath(hello, 'scenes[s03].layers[caption-3].text.value.en')).toMatchObject({ found: true });
    expect(resolvePath(hello, 'scenes[s09].durMs')).toEqual({ found: false, at: 'scenes[s09]' });
    expect(resolvePath(hello, 'bed.src')).toEqual({ found: false, at: 'bed' });
  });
});

describe('checks', () => {
  const cases: Array<{ check: Check; shift: (f: FilmSpec) => void; answer?: [string, string] }> = [
    { check: { check: 'unchanged' }, shift: (f) => (f.scenes[0]!.title = 'Dawn') },
    { check: { check: 'only', paths: ['scenes[s01].title'] }, shift: (f) => (f.scenes[1]!.durMs += 1) },
    { check: { check: 'only', paths: ['scenes[s01]'] }, shift: (f) => f.scenes.reverse() },
    { check: { check: 'equals', path: 'scenes[s02].durMs', value: 7000 }, shift: (f) => (f.scenes[1]!.durMs = 7001) },
    { check: { check: 'approx', path: 'scenes[s01].camera.keys[1].zoom', value: 1.1, tol: 0.01 }, shift: (f) => (f.scenes[0]!.camera!.keys[1]!.zoom = 1.2) },
    { check: { check: 'match', path: 'scenes[s01].title', regex: '^before sunrise$' }, shift: (f) => (f.scenes[0]!.title = 'Before the sunrise') },
    { check: { check: 'absent', path: 'scenes[s03].layers[logo]' }, shift: (f) => f.scenes[2]!.layers.push({ ...f.scenes[2]!.layers[0]!, id: 'logo' }) },
    { check: { check: 'exists', path: 'scenes[s03].layers[fireflies]' }, shift: (f) => (f.scenes[2]!.layers = f.scenes[2]!.layers.filter((l) => l.id !== 'fireflies')) },
    { check: { check: 'length', path: 'scenes', value: 3 }, shift: (f) => f.scenes.push({ ...f.scenes[2]!, id: 's04' }) },
    { check: { check: 'order', ids: ['s01', 's02', 's03'] }, shift: (f) => f.scenes.reverse() },
    { check: { check: 'titles', titles: ['Before sunrise', 'Sunrise', 'Morning'] }, shift: (f) => (f.scenes[1]!.parked = true) },
    { check: { check: 'totalMs', value: 20500 }, shift: (f) => (f.scenes[2]!.durMs += 500) },
    { check: { check: 'totalMs', delta: 0 }, shift: (f) => (f.scenes[0]!.pauseMs = 1000) },
    { check: { check: 'find', path: 'scenes[s03].layers', where: { id: 'fireflies', startMs: 800 } }, shift: (f) => (f.scenes[2]!.layers.find((l) => l.id === 'fireflies')!.startMs = 900) },
    { check: { check: 'find', path: 'scenes[s01].layers', where: { 'text.value.en': { $regex: '^hello, film\\.$' } } }, shift: (f) => (f.scenes[0]!.layers.find((l) => l.id === 'title')!.text!.value['en'] = 'Hi') },
    { check: { check: 'staticCamera', scene: 's01' }, shift: (f) => (f.scenes[0]!.camera = { keys: [{ tMs: 0, x: 0, y: 0, zoom: 1 }, { tMs: 7000, x: 0, y: 0, zoom: 1.1 }] }) },
  ];

  for (const { check, shift } of cases) {
    it(`${check.check}: holds on its film, fails on a shifted one`, () => {
      // the film the check is written for: the original, or for staticCamera the original with its keys removed
      const base = check.check === 'staticCamera' ? shifted((f) => (f.scenes[0]!.camera = { keys: [] })) : film();
      expect(verdict(check, base)).toBe(true);
      expect(verdict(check, shifted(shift))).toBe(false);
    });
  }

  it('unchanged also fails on a write that was undone (the draft moved on)', () => {
    expect(verdict({ check: 'unchanged' }, shifted(() => undefined))).toBe(false);
  });

  it('only lets new scenes in when asked, and a reorder only through #order', () => {
    const added = shifted((f) => f.scenes.push({ ...f.scenes[2]!, id: 's04' }));
    expect(verdict({ check: 'only', paths: [] }, added)).toBe(false);
    expect(verdict({ check: 'only', paths: [], newScenes: 1 }, added)).toBe(true);
    const moved = shifted((f) => f.scenes.reverse());
    expect(verdict({ check: 'only', paths: ['scenes#order'] }, moved)).toBe(true);
    expect(verdict({ check: 'only', paths: ['scenes[s01]#order'] }, moved)).toBe(false);
  });

  it('answer and asks read the last answer', () => {
    expect(verdict({ check: 'answer', regex: 'sunrise' }, film(), 'Sunrise is 7 s.')).toBe(true);
    expect(verdict({ check: 'answer', regex: 'sunrise' }, film(), 'Morning is 6.5 s.')).toBe(false);
    expect(verdict({ check: 'asks' }, film(), 'Which caption?')).toBe(true);
    expect(verdict({ check: 'asks' }, film(), 'Done.')).toBe(false);
    expect(verdict({ check: 'asks' }, film(), 'I need to know which one you mean:\n\n- s01 `caption-1`\n- s02 `caption-2`')).toBe(true);
    expect(verdict({ check: 'asks' }, film(), 'Parked The brief. Tell me if you want it back.')).toBe(false);
  });
});
