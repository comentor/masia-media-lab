import { describe, expect, it } from 'vitest';
import type { Artifact, FilmSpec, Layer } from '@masia-media-lab/spec';
import { Assets, ENGINE_MISSING, FilmRenderer, type EngineInput, type EngineLoader, type EngineShot, type EngineWorld } from '../src/index.ts';
import { DRAWERS, ENGINE_IDS, areaOf, drawGenerator, engineKey } from '../src/gen/index.ts';
import { loadMini } from './helpers/fixture.ts';
import { recordingSurface } from './helpers/recording.ts';

/** A stand-in engine that records what it was asked for. Its "image" is a plain object the surface log prints as [obj]. */
function fakeEngine() {
  const shots: { input: EngineInput; asked: number[] }[] = [];
  const world: EngineWorld = {
    async shot(input) {
      const rec = { input, asked: [] as number[] };
      shots.push(rec);
      return {
        frame(layerS) {
          rec.asked.push(layerS);
          return { layerS } as unknown as CanvasImageSource;
        },
      };
    },
  };
  let calls = 0;
  const load: EngineLoader = async () => (calls++, world);
  return { world, shots, load, calls: () => calls };
}

const ART: Artifact[] = [{ id: 'skin-film', kind: 'texture', title: 'skin', src: '../../sphere/skins/film.jpg' }];

const engineLayer = (id: string, generator: string, params: Layer['params'] = {}, startMs = 0, endMs = 4000, z = 5): Layer =>
  ({ id, kind: 'procedural', generator, params, startMs, endMs, z, opacity: 1 }) as Layer;

/** The mini fixture with these layers (and artifacts) on the scenes given. */
function filmWith(layers: Record<string, Layer[]>, artifacts: Record<string, Artifact[]> = {}): FilmSpec {
  const spec = loadMini();
  for (const scene of spec.scenes) {
    scene.layers.push(...(layers[scene.id] ?? []));
    if (artifacts[scene.id]) scene.artifacts = artifacts[scene.id];
  }
  return spec;
}

describe('the scene engines in the player', () => {
  it('has a drawer for every engine id the spec lists', () => {
    for (const id of ENGINE_IDS) expect(typeof DRAWERS[id]).toBe('function');
  });

  it('draws the shot of the layer at its second, filling the frame exactly', async () => {
    const { world, shots } = fakeEngine();
    const shot = await world.shot({ params: {}, artifacts: [], url: (s) => s, width: 1280, height: 720 });
    const s = recordingSurface();
    const key = engineKey('sphere', { camDist: 40 }, ART);
    const env = { engineShot: (k: string) => (k === key ? shot : null) };
    expect(drawGenerator('sphere', s.ctx, areaOf(1280, 720), { camDist: 40, timeOffsetMs: 1000 }, 2500, env, ART)).toBe(true);
    expect(shots[0]!.asked).toEqual([3.5]);
    expect(s.log).toEqual(['drawImage([obj],0,0,1280,720)']);
  });

  it('keys a layer by its engine, its own params and its scene artifacts, not by where it starts', () => {
    const k = engineKey('sphere', { camDist: 40 }, ART);
    expect(engineKey('sphere', { camDist: 40, timeOffsetMs: 5000 }, ART)).toBe(k);
    expect(engineKey('sphere', { camDist: 41 }, ART)).not.toBe(k);
    expect(engineKey('island', { camDist: 40 }, ART)).not.toBe(k);
    expect(engineKey('sphere', { camDist: 40 }, [])).not.toBe(k);
    expect(engineKey('sphere', { camDist: 40 }, [{ ...ART[0]!, src: 'other.jpg' }])).not.toBe(k);
  });

  it('says it could not draw, and draws nothing, without a prepared shot', () => {
    const s = recordingSurface();
    for (const id of ENGINE_IDS) {
      expect(drawGenerator(id, s.ctx, areaOf(1280, 720), {}, 0)).toBe(false);
      expect(drawGenerator(id, s.ctx, areaOf(1280, 720), {}, 0, { engineShot: () => null })).toBe(false);
    }
    expect(s.log).toEqual([]);
  });
});

describe('Assets and the scene engines', () => {
  it('never asks for an engine when the film has no layer of it', async () => {
    const e = fakeEngine();
    const assets = new Assets('http://x/film.json', { engines: { sphere: e.load }, pixels: { w: 1280, h: 720 } });
    await assets.load(loadMini());
    expect(e.calls()).toBe(0);
    expect(assets.missing.size).toBe(0);
  });

  it('loads an engine once and prepares each distinct layer once, at the frame size, with its scene artifacts and the spec URL', async () => {
    const e = fakeEngine();
    const assets = new Assets('http://x/films/film.json', { engines: { sphere: e.load }, pixels: { w: 640, h: 360 } });
    const spec = filmWith(
      { s01: [engineLayer('a', 'sphere'), engineLayer('b', 'sphere', { timeOffsetMs: 2000 })], s02: [engineLayer('c', 'sphere', { camDist: 9 })] },
      { s01: ART, s02: ART },
    );
    await assets.load(spec);
    expect(e.calls()).toBe(1);
    // a and b differ only in where they start, so they share one shot; c is another layer
    expect(e.shots.map((s) => s.input.params)).toEqual([{}, { camDist: 9 }]);
    expect(e.shots.every((s) => s.input.width === 640 && s.input.height === 360 && s.input.artifacts === ART)).toBe(true);
    expect(e.shots[0]!.input.url('../../sphere/skins/film.jpg')).toBe('http://x/sphere/skins/film.jpg');
    expect(assets.engineShot(engineKey('sphere', {}, ART))).not.toBeNull();
    expect(assets.engineShot(engineKey('sphere', { camDist: 1 }, ART))).toBeNull();
    expect(assets.missing.size).toBe(0);
  });

  it('hands every engine layer the language the film plays in, and keeps the shots of two languages apart', async () => {
    const e = fakeEngine();
    const spec = filmWith({ s01: [engineLayer('a', 'comic-flip')] });
    for (const lang of ['uk', 'de', 'uk']) {
      const assets = new Assets('http://x/lang/film.json', { engines: { 'comic-flip': e.load }, pixels: { w: 64, h: 36 }, lang });
      await assets.load(spec);
      expect(assets.engineShot(engineKey('comic-flip', {}, []))).not.toBeNull();
      assets.dispose();
    }
    // uk, then de, then uk again from the shot already prepared
    expect(e.shots.map((s) => s.input.lang)).toEqual(['uk', 'de']);
  });

  it('keeps a prepared shot for the next player of the same film (an editor makes one per version)', async () => {
    const e = fakeEngine();
    const spec = filmWith({ s01: [engineLayer('a', 'island')] });
    for (let k = 0; k < 3; k += 1) {
      const assets = new Assets('http://x/film.json', { engines: { island: e.load }, pixels: { w: 64, h: 36 } });
      await assets.load(spec);
      assets.dispose();
    }
    expect(e.calls()).toBe(1);
    expect(e.shots).toHaveLength(1);
  });

  it('skips the layers of a parked scene', async () => {
    const e = fakeEngine();
    const spec = filmWith({ s01: [engineLayer('a', 'pickup')] });
    spec.scenes[0]!.parked = true;
    await new Assets('http://x/film.json', { engines: { pickup: e.load }, pixels: { w: 64, h: 36 } }).load(spec);
    expect(e.calls()).toBe(0);
  });

  it('records an engine as missing, with the reason, when none was handed in, when it fails to load and when it cannot draw the layer', async () => {
    const none = new Assets('http://x/film.json', { pixels: { w: 64, h: 36 } });
    await none.load(filmWith({ s01: [engineLayer('a', 'papyrus')] }));
    expect([...none.missing]).toEqual([`${ENGINE_MISSING} papyrus (none was handed in)`]);

    const failing = new Assets('http://x/film.json', { engines: { papyrus: () => Promise.reject(new Error('chunk 404')) }, pixels: { w: 64, h: 36 } });
    await failing.load(filmWith({ s01: [engineLayer('a', 'papyrus')] }));
    expect([...failing.missing]).toEqual([`${ENGINE_MISSING} papyrus (chunk 404)`]);

    const refusing: EngineWorld = {
      shot: () => Promise.reject(new Error('the scene has no artifact "sheet"')),
    };
    const assets = new Assets('http://x/film.json', { engines: { papyrus: async () => refusing }, pixels: { w: 64, h: 36 } });
    await assets.load(filmWith({ s01: [engineLayer('a', 'papyrus')] }));
    expect([...assets.missing]).toEqual([`${ENGINE_MISSING} papyrus (the scene has no artifact "sheet")`]);
    expect(assets.engineShot(engineKey('papyrus', {}, []))).toBeNull();
  });
});

describe('a film with an engine layer, drawn by the renderer', () => {
  const draw = async (spec: FilmSpec, t: number, withEngine = true) => {
    const e = fakeEngine();
    const assets = new Assets('http://x/film.json', { engines: withEngine ? { 'comic-flip': e.load } : {}, pixels: { w: 1280, h: 720 } });
    await assets.load(spec);
    const surface = recordingSurface();
    const renderer = new FilmRenderer(spec, { surface, makeSurface: () => recordingSurface(), assets });
    surface.log.length = 0;
    const info = renderer.renderAt(t);
    return { log: [...surface.log], shots: e.shots, info };
  };

  it('draws the layer second: layer-local time, not film time', async () => {
    const spec = filmWith({ s01: [engineLayer('page', 'comic-flip', {}, 1000, 4000)] });
    const { shots, log, info } = await draw(spec, 2000);
    expect(shots[0]!.asked).toContain(1);
    expect(log.some((l) => l.startsWith('drawImage([obj],0,0,1280,720)'))).toBe(true);
    expect(info.layers).toContain('page');
  });

  it('draws nothing for an engine layer whose engine is not there, so the layers under it stay, and reports it missing', async () => {
    const spec = filmWith({ s01: [engineLayer('page', 'comic-flip', {}, 0, 4000)] });
    const { log, info } = await draw(spec, 1000, false);
    expect(log.join('\n')).not.toContain('page (');
    expect(info.missing).toContain('page');
    // the same pixels as the film without that layer: only the save/alpha/restore around it differ
    const drawn = (l: string[]) => l.filter((x) => /^(drawImage|fillRect|fillText|strokeText|fill|stroke|putImageData)\(/.test(x));
    const plain = await draw(filmWith({}), 1000, false);
    expect(drawn(log)).toEqual(drawn(plain.log));
    expect(drawn(log).length).toBeGreaterThan(0);
  });
});
