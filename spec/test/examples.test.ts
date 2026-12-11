import { describe, expect, it } from 'vitest';
import { FilmSpecSchema, hasErrors, sceneSpans, totalDurationMs, validate, resolveTime } from '../src/index.ts';
import { loadExample } from './helpers.ts';

describe('lore-short', () => {
  const spec = loadExample('lore-short');
  it('is about 30 s, 30 fps, 1280x720, English, four scenes, valid without warnings', () => {
    expect(spec.fps).toBe(30);
    expect(spec.size).toEqual({ w: 1280, h: 720 });
    expect(spec.languages).toEqual(['en']);
    expect(spec.scenes).toHaveLength(4);
    expect(totalDurationMs(spec)).toBeGreaterThan(28_000);
    expect(totalDurationMs(spec)).toBeLessThan(32_000);
    expect(validate(spec)).toEqual([]);
  });
  it('needs no downloaded media: every picture is procedural, every layer a generator or text', () => {
    const kinds = new Set(spec.scenes.flatMap((s) => s.layers.map((l) => l.kind)));
    expect([...kinds].sort()).toEqual(['procedural', 'text']);
    expect(spec.scenes.every((s) => s.layers.every((l) => l.src === undefined))).toBe(true);
  });
  it('uses every effect the player has to handle: crossfade, dip, a push-in, a pan, the character, a pause', () => {
    const tr = spec.scenes.map((s) => s.transitionIn.kind);
    expect(tr).toContain('crossfade');
    expect(tr).toContain('dip');
    expect(spec.scenes.some((s) => s.camera.keys.at(-1)!.zoom > s.camera.keys[0]!.zoom)).toBe(true);
    expect(spec.scenes.some((s) => s.camera.keys[0]!.x !== s.camera.keys.at(-1)!.x)).toBe(true);
    expect(spec.scenes.some((s) => s.masia)).toBe(true);
    expect(spec.scenes.some((s) => s.pauseMs > 0)).toBe(true);
    const generators = new Set(spec.scenes.flatMap((s) => s.layers.map((l) => l.generator)));
    for (const g of ['starfield', 'gradient', 'gosper', 'traffic']) expect(generators.has(g)).toBe(true);
  });
});

describe('lore-12', () => {
  const spec = loadExample('lore-12');
  const published = [11_220, 16_800, 25_840, 19_280, 18_160, 25_420, 31_520, 28_200, 20_260, 24_860, 27_060, 19_860];

  it('is the published cut: twelve scenes, 268484 ms, valid without warnings', () => {
    expect(spec.scenes.map((s) => s.durMs)).toEqual(published);
    expect(totalDurationMs(spec)).toBe(268_484);
    expect(validate(spec)).toEqual([]);
    expect(spec.scenes.map((s) => s.id)).toEqual(Array.from({ length: 12 }, (_, i) => `s${String(i + 1).padStart(2, '0')}`));
  });
  it('starts each scene where the published timeline does (0:00, 0:11, 0:28 ... 4:09)', () => {
    const starts = sceneSpans(spec).map((s) => Math.floor(s.startMs / 1000));
    expect(starts).toEqual([0, 11, 28, 53, 73, 91, 116, 148, 176, 196, 221, 248]);
  });
  it('keeps the published English text, typography included', () => {
    const text = (id: string) => spec.scenes.find((s) => s.id === id)!.sentences.map((x) => x.text.en).join(' ');
    expect(text('s01')).toBe("Toots! I\u2019m Masia. Cosmic fluffball, traveler, as they say, collector of spooky adventures, and, as it turns out, not the best pilot in the galaxy.");
    expect(text('s12')).toContain('Masia City. We started with one sphere.');
    expect(text('s12').endsWith('Pinky promise. Metaphorically.')).toBe(true);
    expect(spec.scenes.reduce((n, s) => n + s.sentences.length, 0)).toBeGreaterThan(75);
  });
  it('points every scene at its still next to the repo root', () => {
    spec.scenes.forEach((s, i) => {
      expect(s.layers).toHaveLength(1);
      expect(s.layers[0]).toMatchObject({ kind: 'image', src: `../../examples/lore-film/media/scene-${String(i + 1).padStart(2, '0')}.jpg` });
    });
  });
  it('resolves film time to the right scene, the pause and the transition', () => {
    expect(resolveTime(spec, 0)!.sceneId).toBe('s01');
    const r = resolveTime(spec, 11_220 + 100)!;
    expect(r).toMatchObject({ sceneId: 's02', localMs: 100 });
    expect(r.transition).toMatchObject({ kind: 'crossfade', fromSceneId: 's01' });
    expect(resolveTime(spec, 268_483)).toMatchObject({ sceneId: 's12', inPause: true });
    expect(resolveTime(spec, 268_484)).toBeNull();
  });
  it('is pure ASCII on disk (typographic characters are \\u escapes)', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['lore-12.json', 'lore-short.json']) {
      expect(/[^\x00-\x7f]/.test(readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8')), f).toBe(false);
    }
  });
  it('round-trips through the schema', () => {
    expect(FilmSpecSchema.parse(JSON.parse(JSON.stringify(spec)))).toEqual(spec);
    expect(hasErrors(validate(spec))).toBe(false);
  });
});
