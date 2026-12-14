import { describe, expect, it } from 'vitest';
import { isEngineId } from '../src/engine.ts';
import { countWallReads, FilmRenderer, sceneSpans, totalReads } from '../src/index.ts';
import { loadLore, loadLore12, loadMini } from './helpers/fixture.ts';
import { noAssets, recordingSurface } from './helpers/recording.ts';

function make(opts: { captions?: 'off' | 'sentence' | 'karaoke'; masia?: boolean; lang?: string } = {}) {
  const spec = loadMini();
  const surface = recordingSurface();
  const renderer = new FilmRenderer(spec, { surface, makeSurface: () => recordingSurface(), assets: noAssets, ...opts });
  return { spec, surface, renderer };
}

/** The draw-call log of one frame. */
function logOf(t: number, opts?: Parameters<typeof make>[0]): string[] {
  const { surface, renderer } = make(opts);
  surface.log.length = 0;
  renderer.renderAt(t);
  return [...surface.log];
}

describe('renderAt is a pure function of t', () => {
  it('draws the same calls for the same instant, across fresh renderers', () => {
    for (const t of [0, 250, 1500, 4600, 5100, 9000, 10_200, 13_400]) {
      expect(logOf(t)).toEqual(logOf(t));
    }
  });

  it('draws the same calls when rendered twice on one renderer, with other instants in between', () => {
    const { surface, renderer } = make();
    surface.log.length = 0;
    renderer.renderAt(1500);
    const first = [...surface.log];
    renderer.renderAt(9000);
    renderer.renderAt(300);
    surface.log.length = 0;
    renderer.renderAt(1500);
    expect(surface.log).toEqual(first);
  });

  it('draws different calls at different instants', () => {
    expect(logOf(1000)).not.toEqual(logOf(1033));
    expect(logOf(1000).join('\n')).not.toBe(logOf(2000).join('\n'));
  });

  it('reads no clock and no random source', () => {
    const { renderer } = make({ captions: 'karaoke' });
    for (const t of [0, 700, 1500, 4700, 5300, 11_000]) {
      const { reads } = countWallReads(() => renderer.renderAt(t));
      expect(totalReads(reads)).toBe(0);
    }
  });

  it('never mutates the spec', () => {
    const { spec, renderer } = make({ captions: 'sentence' });
    const before = JSON.stringify(spec);
    for (const t of [0, 1500, 5000, 12_000]) renderer.renderAt(t);
    expect(JSON.stringify(spec)).toBe(before);
  });
});

describe('what a frame contains', () => {
  it('reports the scene, local time and camera', () => {
    const { renderer } = make();
    const info = renderer.renderAt(5600);
    expect(info.sceneId).toBe('s02');
    expect(info.sceneIndex).toBe(1);
    expect(info.localMs).toBe(1100);
    expect(info.layers).toEqual(['sea', 'island']); // the caption layer starts at 3400
    expect(info.camera.zoom).toBeGreaterThan(1);
  });

  it('plays the opening dip, the crossfade into scene 2 and the cut into scene 3', () => {
    const { renderer } = make();
    expect(renderer.renderAt(300).transition).toEqual({ kind: 'dip', progress: 0.5 }); // the opening scene dips in from black
    expect(renderer.renderAt(900).transition).toBeNull();
    expect(renderer.renderAt(4500 + 450).transition).toEqual({ kind: 'crossfade', progress: 0.5 });
    expect(renderer.renderAt(4500 + 900).transition).toBeNull();
    expect(renderer.renderAt(10_100 + 5).transition).toBeNull();
  });

  it('renders the crossfade through a buffer and composites it at the incoming alpha', () => {
    const log = logOf(4500 + 450);
    expect(log.some((l) => l === 'drawImage([obj],0,0)')).toBe(true);
    const alphas = log.filter((l) => l.startsWith('globalAlpha=')).map((l) => Number(l.slice(12)));
    expect(alphas.some((a) => Math.abs(a - 0.5) < 1e-9)).toBe(true); // halfway through the 900 ms crossfade
  });

  it('holds the last frame through the pause, with the layers that run to the scene end', () => {
    const { renderer } = make();
    const info = renderer.renderAt(4300); // s01 pause: 4000..4500
    expect(info).toMatchObject({ sceneId: 's01', inPause: true, localMs: 3999 });
    expect(info.layers).toContain('stars');
    expect(info.layers).not.toContain('title'); // ended at 3400
  });

  it('holds the first or last frame for a time outside the film', () => {
    const { renderer } = make();
    expect(renderer.renderAt(-50)).toMatchObject({ sceneId: 's01', localMs: 0 });
    expect(renderer.renderAt(99_999)).toMatchObject({ sceneId: 's03', inPause: true });
  });

  it('fades a text layer in and out over 300 ms and leaves pictures hard-edged', () => {
    const alphas = (t: number) => logOf(t).filter((l) => l.startsWith('globalAlpha=')).map((l) => Number(l.slice(12)));
    expect(alphas(350).some((a) => Math.abs(a - 0.5) < 1e-9)).toBe(true); // title starts at 200: halfway through its fade-in
    expect(alphas(3250).some((a) => Math.abs(a - 0.5) < 1e-9)).toBe(true); // ends at 3400: halfway through its fade-out
    expect(logOf(210).some((l) => l.startsWith('fillText'))).toBe(true);
    expect(logOf(190).some((l) => l.startsWith('fillText'))).toBe(false);
  });

  it('draws the opening scene up from black', () => {
    const log = logOf(150); // a quarter of the way through the 600 ms dip
    const alphas = log.filter((l) => l.startsWith('globalAlpha=')).map((l) => Number(l.slice(12)));
    expect(alphas.some((a) => Math.abs(a - 0.75) < 1e-9)).toBe(true); // the black overlay is 1 - progress
  });

  it('draws captions only when asked, never burned in by default', () => {
    const none = logOf(3500); // no text layer is up; sentence 2 is
    const withCaps = logOf(3500, { captions: 'sentence' });
    expect(none.some((l) => l.startsWith('fillText'))).toBe(false);
    expect(withCaps.filter((l) => l.startsWith('fillText')).length).toBeGreaterThan(0);
    expect(withCaps.length).toBeGreaterThan(none.length);
  });

  it('takes the language for text and captions', () => {
    const en = logOf(1500, { captions: 'sentence', lang: 'en' }).filter((l) => l.startsWith('fillText'));
    const de = logOf(1500, { captions: 'sentence', lang: 'de' }).filter((l) => l.startsWith('fillText'));
    expect(en.join()).toContain('night');
    expect(de.join()).toContain('Nachthimmel');
  });

  it('draws Masia in her span only, and not when switched off', () => {
    const inside = logOf(2000);
    const off = logOf(2000, { masia: false });
    expect(inside.length).toBeGreaterThan(off.length);
    expect(logOf(500).length).toBe(logOf(500, { masia: false }).length); // before her span (800 ms)
  });

  it('draws a placeholder and reports the layer as missing when a generator is unknown', () => {
    const spec = loadMini();
    spec.scenes[0]!.layers[1] = { ...spec.scenes[0]!.layers[1]!, generator: 'nope' };
    const renderer = new FilmRenderer(spec, { surface: recordingSurface(), makeSurface: () => recordingSurface(), assets: noAssets });
    expect(renderer.renderAt(1500).missing).toEqual(['stars']);
  });

  it('renders at any scale with the same layout (design space is spec.size)', () => {
    const spec = loadMini();
    const half = recordingSurface(640, 360);
    new FilmRenderer(spec, { surface: half, makeSurface: () => recordingSurface(640, 360), assets: noAssets }).renderAt(1500);
    expect(half.log).toContain('setTransform(0.5,0,0,0.5,0,0)');
  });
});

describe('the example film', () => {
  const lore = loadLore();
  const renderer = () => new FilmRenderer(lore, { surface: recordingSurface(), makeSurface: () => recordingSurface(), assets: noAssets });

  it('renders every frame boundary of the film with nothing missing and no wall-clock read', () => {
    const r = renderer();
    const step = 1000 / lore.fps;
    let frames = 0;
    for (let k = 0; Math.ceil(k * step) < r.totalMs; k += 7) {
      const { value: info, reads } = countWallReads(() => r.renderAt(Math.ceil(k * step)));
      expect(info.missing).toEqual([]);
      expect(totalReads(reads)).toBe(0);
      frames += 1;
    }
    expect(frames).toBeGreaterThan(100);
  });

  it('draws the same calls twice at an instant inside each scene and each transition', () => {
    const at = sceneSpans(lore).flatMap((s) => [s.startMs + 100, s.startMs + lore.scenes[s.index]!.transitionIn.ms / 2, s.startMs + 3000]);
    for (const t of at) {
      const a = recordingSurface();
      const b = recordingSurface();
      new FilmRenderer(lore, { surface: a, makeSurface: () => recordingSurface(), assets: noAssets }).renderAt(t);
      new FilmRenderer(lore, { surface: b, makeSurface: () => recordingSurface(), assets: noAssets }).renderAt(t);
      expect(a.log.length).toBeGreaterThan(10);
      expect(a.log).toEqual(b.log);
    }
  });

  it('plays each crossfade and dip where the spec puts it, and the cut with no transition', () => {
    const r = renderer();
    const spans = sceneSpans(lore);
    let seen = 0;
    for (const span of spans.slice(1)) {
      const tr = lore.scenes[span.index]!.transitionIn;
      const before = r.renderAt(span.startMs - 1);
      expect(before.transition).toBeNull();
      expect(before.sceneId).toBe(spans[span.place - 2]!.sceneId);
      if (tr.kind === 'cut' || tr.ms === 0) {
        expect(r.renderAt(span.startMs).transition).toBeNull();
      } else {
        expect(r.renderAt(span.startMs + tr.ms / 2).transition).toEqual({ kind: tr.kind, progress: 0.5 });
        seen += 1;
      }
    }
    expect(seen).toBeGreaterThanOrEqual(2);
  });
});

describe('the twelve-scene example', () => {
  const film = loadLore12();

  it('renders at every scene start and mid-scene; with nothing loaded, the still and the 3D layers (engines, city) are what it misses', () => {
    const r = new FilmRenderer(film, { surface: recordingSurface(1920, 1080), makeSurface: () => recordingSurface(1920, 1080), assets: noAssets });
    const spans = sceneSpans(film);
    expect(spans).toHaveLength(12);
    for (const s of spans) {
      for (const t of [s.startMs, (s.startMs + s.endMs) >> 1, s.endMs - 1]) {
        const { value: info, reads } = countWallReads(() => r.renderAt(t));
        expect(info.sceneId).toBe(s.sceneId);
        // the first instant of a crossfade draws no incoming picture yet (alpha 0), so only later instants list it
        const scene = film.scenes.find((x) => x.id === s.sceneId)!;
        const worlds = scene.layers.filter((l) => isEngineId(l.generator) || l.generator === 'city').map((l) => l.id);
        if (t !== s.startMs) expect(info.missing).toEqual(['still', ...worlds]);
        expect(totalReads(reads)).toBe(0);
      }
    }
  });
});
