import { describe, expect, it } from 'vitest';
import { countWallReads, FilmRenderer, totalReads } from '../src/index.ts';
import { loadMini } from './helpers/fixture.ts';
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
    expect(info.layers).toEqual(['sea', 'island', 'caption'].filter((id) => id !== 'caption'));
    expect(info.camera.zoom).toBeGreaterThan(1);
  });

  it('plays the opening dip, the crossfade into scene 2 and the cut into scene 3', () => {
    const { renderer } = make();
    expect(renderer.renderAt(300).transition).toEqual({ kind: 'dip', progress: 0.5 });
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

  it('holds layers that run to the scene end through the pause', () => {
    const { renderer } = make();
    expect(renderer.renderAt(4300).layers).toContain('stars'); // s01 pause: 4000..4500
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
