import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validate, type FilmSpec } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import {
  CUT_LAYER_ID,
  STILL_LAYER_ID,
  alignToWords,
  audioAt,
  cutUrl,
  footageFilm,
  footageLayer,
  isWordBoundary,
  pageRange,
  parseCue,
  sceneShowsCut,
  segmentsOf,
  snapToWordEdge,
  withStills,
  type Cue,
  type CuePage,
} from '../src/footage';
import { PACKAGE_DIR } from '../src/config';
import { bench, syntheticCue, type Bench } from './helpers';

/** The 12-scene film as stills only: each scene keeps nothing but its still, playing (the film before it had layers of its own). */
const stills = (): FilmSpec => {
  const film = structuredClone(lore12) as FilmSpec;
  for (const scene of film.scenes) {
    scene.layers = scene.layers.filter((l) => l.id === STILL_LAYER_ID).map(({ parked: _parked, ...l }) => l);
    scene.transitionIn = { kind: 'cut', ms: 0 };
  }
  return film;
};
/** The 12-scene film as it is: the published layers play, the still and the engines are parked. */
const published = (): FilmSpec => structuredClone(lore12) as FilmSpec;

const page = (words: Array<[number, number]>): CuePage => ({
  blockId: 'p',
  startMs: 5000,
  pageMs: 3000,
  voiceMs: 2800,
  words: words.map(([startMs, endMs], i) => ({ text: `w${i}`, startMs, endMs })),
});

describe('word boundaries', () => {
  const p = page([[100, 400], [500, 900], [1000, 1300]]);

  it('knows a point inside a word from one between words', () => {
    expect(isWordBoundary(p, 450)).toBe(true); // in the gap
    expect(isWordBoundary(p, 500)).toBe(true); // on a word's own edge
    expect(isWordBoundary(p, 700)).toBe(false);
    expect(isWordBoundary(p, 0)).toBe(true);
  });

  it('snaps a point inside a word to the nearer edge of that word, the earlier one on a tie', () => {
    expect(snapToWordEdge(p, 450)).toBe(450);
    expect(snapToWordEdge(p, 560)).toBe(500);
    expect(snapToWordEdge(p, 850)).toBe(900);
    expect(snapToWordEdge(p, 700)).toBe(500);
  });

  it('gives the cut time range a page covers', () => {
    expect(pageRange(p)).toEqual({ fromMs: 5000, toMs: 8000 });
  });
});

describe('putting the footage under the film', () => {
  it('replaces each scene\'s still with a video layer on its page of the cut and shelves the still', () => {
    const film = stills();
    const cue = syntheticCue(film);
    const made = footageFilm(film, cue);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    for (const [i, scene] of made.spec.scenes.entries()) {
      const clip = scene.layers.find((l) => l.id === CUT_LAYER_ID)!;
      expect(clip).toMatchObject({ kind: 'video', src: cutUrl(), startMs: 0, endMs: scene.durMs, video: { rate: 1, inMs: cue.pages[i]!.startMs } });
      expect(scene.layers.some((l) => l.kind === 'image')).toBe(false);
      expect(scene.shelf.find((r) => r.id === STILL_LAYER_ID)).toMatchObject({ kind: 'image' });
      expect(scene.camera.keys).toEqual([]);
      expect(scene.transitionIn).toEqual({ kind: 'cut', ms: 0 });
    }
    expect(validate(made.spec).filter((x) => x.severity === 'error')).toEqual([]);
  });

  it('keeps the published layers of a scene that draws itself, with its transition, and parks the cut under them to compare with', () => {
    const film = published();
    const made = footageFilm(film, syntheticCue(film));
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    for (const [i, scene] of made.spec.scenes.entries()) {
      const before = film.scenes[i]!;
      expect(scene.layers.at(-1)).toMatchObject({ id: CUT_LAYER_ID, kind: 'video', parked: true });
      const playing = (layers: FilmSpec['scenes'][number]['layers']) => layers.filter((l) => !l.parked).map((l) => l.id);
      expect(playing(scene.layers), scene.id).toEqual(playing(before.layers));
      expect(scene.transitionIn, scene.id).toEqual(before.transitionIn);
      expect(scene.layers.some((l) => l.id === STILL_LAYER_ID), scene.id).toBe(false);
      expect(scene.shelf.find((r) => r.id === STILL_LAYER_ID), scene.id).toMatchObject({ kind: 'image' });
    }
    expect(validate(made.spec).filter((x) => x.severity === 'error')).toEqual([]);
    // the parked cut is not the scene's footage, and offline its still stays parked under the film
    expect(segmentsOf(made.spec).some((s) => s.src === cutUrl())).toBe(false);
    const offline = withStills(made.spec, new Set([cutUrl()]));
    for (const scene of offline.scenes) expect(scene.layers.at(-1), scene.id).toMatchObject({ id: CUT_LAYER_ID, kind: 'image', parked: true });
  });

  it('keeps the cut silent in a scene that has voice takes of its own (the cut\'s sound is its English narration)', () => {
    const film = stills();
    delete film.scenes[0]!.voice;
    const made = footageFilm(film, syntheticCue(film));
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const cut = (i: number) => made.spec.scenes[i]!.layers.find((l) => l.id === CUT_LAYER_ID)!;
    expect(cut(0).audio).toBeUndefined();
    for (let i = 1; i < 12; i += 1) expect(cut(i).audio, made.spec.scenes[i]!.id).toEqual({ gainDb: 0, muted: true });
  });

  it('keeps the film as stills when it does not line up with the cut', () => {
    const film = stills();
    const cue = syntheticCue(film);
    const short = footageFilm(film, { ...cue, pages: cue.pages.slice(0, 11) });
    expect(short).toMatchObject({ ok: false });
    const off = structuredClone(cue);
    off.pages[2]!.pageMs += 40;
    const mismatch = footageFilm(film, off);
    expect(mismatch).toMatchObject({ ok: false });
    expect(mismatch.ok ? '' : mismatch.reason).toContain('s03');
  });

  it('moves only the sentence edges that fall inside a word, and says which', () => {
    const film = stills();
    const scene = film.scenes[0]!;
    const pg = page([[0, 300], [400, 700]]);
    scene.sentences = [
      { id: 'a', startMs: 0, endMs: 380, text: { en: 'a' } },
      { id: 'b', startMs: 380, endMs: 640, text: { en: 'b' } },
    ];
    const { scene: aligned, moved } = alignToWords(scene, pg);
    expect(moved).toEqual([{ scene: scene.id, sentence: 'b', field: 'endMs', from: 640, to: 700 }]);
    expect(aligned.sentences.map((s) => [s.startMs, s.endMs])).toEqual([[0, 380], [380, 700]]);
  });
});

describe('the footage film is a list of ranges of the cut', () => {
  let b: Bench;
  let cue: Cue;
  beforeEach(async () => {
    const film = stills();
    cue = syntheticCue(film);
    const made = footageFilm(film, cue);
    if (!made.ok) throw new Error(made.reason);
    b = await bench(made.spec);
  });
  afterEach(async () => {
    await b.cleanup();
  });

  it('plays the pages in order, back to back, from the start of the first', async () => {
    const segs = segmentsOf(await b.spec());
    expect(segs).toHaveLength(12);
    expect(segs[0]).toMatchObject({ scene: 's01', filmMs: 0, fromMs: 1000 });
    for (const [i, seg] of segs.entries()) {
      const { fromMs, toMs } = pageRange(cue.pages[i]!);
      expect([seg.fromMs, seg.toMs]).toEqual([fromMs, toMs]);
    }
  });

  it('moves a scene with its footage when scenes are reordered, and drops a parked one', async () => {
    const order = ['s02', 's01', ...Array.from({ length: 10 }, (_, i) => `s${String(i + 3).padStart(2, '0')}`)];
    await b.call('studio_scenes_order', { order });
    await b.call('studio_scene_park', { scene: 's05', parked: true });
    const segs = segmentsOf(await b.spec());
    expect(segs.map((s) => s.scene).slice(0, 3)).toEqual(['s02', 's01', 's03']);
    expect(segs.some((s) => s.scene === 's05')).toBe(false);
    expect(segs[0]).toMatchObject({ filmMs: 0, fromMs: cue.pages[1]!.startMs });
    expect(segs[1]!.filmMs).toBe(cue.pages[1]!.pageMs);
  });

  it('splits a scene on a word boundary: the second half continues the cut where the first one stopped', async () => {
    const before = (await b.spec()).scenes.find((s) => s.id === 's03')!;
    const second = before.sentences[1]!;
    const dry = await b.call('studio_scene_split', { scene: 's03', beforeSentence: second.id });
    expect(dry).toMatchObject({ success: true, dryRun: true });
    await b.call('studio_scene_split', { scene: 's03', beforeSentence: second.id, planHash: dry['planHash'] });
    const segs = segmentsOf(await b.spec());
    expect(segs).toHaveLength(13);
    const at = segs.findIndex((s) => s.scene === 's03');
    const [head, tail] = [segs[at]!, segs[at + 1]!];
    expect(tail.fromMs).toBe(head.toMs);
    expect(head.fromMs).toBe(cue.pages[2]!.startMs);
    expect(tail.toMs).toBe(pageRange(cue.pages[2]!).toMs);
    // where it cut, in the page's own time, is in the silence between two words
    expect(isWordBoundary(cue.pages[2]!, head.toMs - cue.pages[2]!.startMs)).toBe(true);
  });

  it('retimes a scene: half speed plays half as much of the cut, and the sound follows at that rate', async () => {
    const args = { scene: 's02', layer: CUT_LAYER_ID, rate: 0.5 };
    const preview = await b.call('studio_frame_retime', args);
    expect(preview).toMatchObject({ success: true });
    const applied = await b.call('studio_frame_retime', { ...args, apply: true, planHash: preview['planHash'] });
    expect(applied).toMatchObject({ success: true });
    const spec = await b.spec();
    const seg = segmentsOf(spec).find((x) => x.scene === 's02')!;
    expect(seg.fromMs).toBe(cue.pages[1]!.startMs);
    expect(seg.toMs - seg.fromMs).toBe(Math.round(cue.pages[1]!.pageMs / 2));
    expect(audioAt(spec, spec.scenes[0]!.durMs + 1000)).toMatchObject({ rate: 0.5, sourceMs: cue.pages[1]!.startMs + 500 });
  });
});

describe('the sound follows the picture', () => {
  it('says where in the cut the sound is at a film time, and when there is none', () => {
    const film = stills();
    const cue = syntheticCue(film);
    const made = footageFilm(film, cue);
    if (!made.ok) throw new Error(made.reason);
    const spec = made.spec;
    expect(audioAt(spec, 0)).toEqual({ src: cutUrl(), sourceMs: 1000, rate: 1 });
    const s2 = film.scenes[0]!.durMs + 2500;
    expect(audioAt(spec, s2)).toEqual({ src: cutUrl(), sourceMs: cue.pages[1]!.startMs + 2500, rate: 1 });
    expect(audioAt(spec, 10_000_000)).toBeNull();
    expect(audioAt(film, 0)).toBeNull(); // a film of stills is silent
  });

  it('is silent in the held frame of a pause and in a parked scene', () => {
    const film = stills();
    const made = footageFilm(film, syntheticCue(film));
    if (!made.ok) throw new Error(made.reason);
    const spec = structuredClone(made.spec);
    spec.scenes[0]!.pauseMs = 500;
    expect(audioAt(spec, spec.scenes[0]!.durMs + 100)).toBeNull();
    spec.scenes[1]!.parked = true;
    expect(audioAt(spec, spec.scenes[0]!.durMs + 500 + 100)).toMatchObject({ sourceMs: syntheticCue(film).pages[2]!.startMs + 100 });
  });
});

describe('when the footage cannot be opened', () => {
  it('draws the shelved stills in its place', () => {
    const film = stills();
    const made = footageFilm(film, syntheticCue(film));
    if (!made.ok) throw new Error(made.reason);
    const shown = withStills(made.spec, new Set([cutUrl()]));
    for (const scene of shown.scenes) {
      expect(scene.layers.every((l) => l.kind !== 'video')).toBe(true);
      expect(scene.layers[0]).toMatchObject({ kind: 'image', startMs: 0, endMs: scene.durMs });
    }
    expect(withStills(made.spec, new Set())).toBe(made.spec);
    expect(withStills(made.spec, new Set(['https://elsewhere.example/other.mp4']))).toEqual(made.spec);
  });
});

describe("Masia's windows onto the cut", () => {
  // The lore film shows Masia as a video layer of the cut seen through a disc around her seat (scenes 1, 5, 6, 9, 10, 11).
  const film = published();
  const scene = (id: string) => film.scenes.find((s) => s.id === id)!;
  const startOf = (id: string) => film.scenes.slice(0, film.scenes.findIndex((s) => s.id === id)).reduce((t, s) => t + s.durMs + s.pauseMs, 0);

  it('are not a scene\'s footage: the scene does not show the cut, and its footage is its own clip', () => {
    const s06 = scene('s06');
    expect(s06.layers.some((l) => l.id === 'masia' && l.src === cutUrl() && !l.parked)).toBe(true);
    expect(sceneShowsCut(s06)).toBe(false);
    expect(footageLayer(s06)?.id).toBe('world');
  });

  it('are not the sound: the preview sounds the scene\'s own clip, or nothing, never the cut through her window', () => {
    expect(audioAt(film, startOf('s06') + 5000)?.src).toBe(scene('s06').layers.find((l) => l.id === 'world')!.src);
    expect(audioAt(film, startOf('s01') + 1000)).toBeNull();
    expect(audioAt(film, startOf('s10') + 1000)?.src ?? null).not.toBe(cutUrl());
  });

  it('stay windows when the cut cannot be opened: no still in their place (a window without its picture draws nothing)', () => {
    const shown = withStills(film, new Set([cutUrl()]));
    for (const s of shown.scenes) for (const l of s.layers.filter((x) => x.id === 'masia')) expect(l, s.id).toMatchObject({ kind: 'video', src: cutUrl() });
    expect(shown).toEqual(film);
  });
});

const REAL_CUE = join(PACKAGE_DIR, '.work', 'footage', 'cut-en.2026-11-21c.json');
describe.skipIf(!existsSync(REAL_CUE))('against the published sidecar (when it is cached)', () => {
  it('lines up with the 12-scene film and puts every sentence edge between words', () => {
    const cue = parseCue(JSON.parse(readFileSync(REAL_CUE, 'utf8')));
    const made = footageFilm(stills(), cue);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(cue.pages).toHaveLength(12);
    for (const [i, scene] of made.spec.scenes.entries()) {
      for (const s of scene.sentences) {
        expect(isWordBoundary(cue.pages[i]!, s.startMs)).toBe(true);
        expect(isWordBoundary(cue.pages[i]!, s.endMs)).toBe(true);
      }
    }
    // at most a handful of edges had to move, each by less than a word
    expect(made.moved.length).toBeLessThanOrEqual(3);
    for (const m of made.moved) expect(Math.abs(m.to - m.from)).toBeLessThan(400);
  });
});
