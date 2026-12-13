import { describe, expect, it } from 'vitest';
import { resolveGeneratorParams, type FilmSpec, type Layer } from '@masia-media-lab/spec';
import { Assets, CITY_MISSING, FilmRenderer, type CityFlight, type CityShot, type CityWorld, type CityWorldLoader } from '../src/index.ts';
import { areaOf, drawGenerator } from '../src/gen/index.ts';
import { cityFlightOf, cityKey } from '../src/gen/city.ts';
import { loadMini } from './helpers/fixture.ts';
import { noAssets, recordingSurface } from './helpers/recording.ts';

/** A stand-in 3D world that records what it was asked for. Its "image" is a plain object the surface log prints as [obj]. */
function fakeWorld() {
  const shots: { flight: CityFlight; w: number; h: number; asked: number[] }[] = [];
  const world: CityWorld = {
    shot(flight, w, h) {
      const rec = { flight, w, h, asked: [] as number[] };
      shots.push(rec);
      const shot: CityShot = {
        frame(flightS) {
          rec.asked.push(flightS);
          return { flightS } as unknown as CanvasImageSource;
        },
      };
      return shot;
    },
  };
  return { world, shots };
}

const cityLayer = (id: string, params: Layer['params'] = {}, startMs = 0, endMs = 4000): Layer =>
  ({ id, kind: 'procedural', generator: 'city', params, startMs, endMs, z: 5, opacity: 1 }) as Layer;

/** The mini fixture with a city layer on every scene given. */
function filmWith(layers: Record<string, Layer[]>): FilmSpec {
  const spec = loadMini();
  for (const scene of spec.scenes) scene.layers.push(...(layers[scene.id] ?? []));
  return spec;
}

const loaderOf = (world: CityWorld): { load: CityWorldLoader; calls: () => number } => {
  let n = 0;
  return { load: async () => (n++, world), calls: () => n };
};

describe('the city generator in the player', () => {
  it('draws the shot it is given at the flight second, filling the frame exactly', () => {
    const { world, shots } = fakeWorld();
    const shot = world.shot(cityFlightOf(resolveGeneratorParams('city', {})), 1280, 720);
    const s = recordingSurface();
    expect(drawGenerator('city', s.ctx, areaOf(1280, 720), {}, 2500, { cityShot: () => shot })).toBe(true);
    expect(shots[0]!.asked).toEqual([2.5]);
    expect(s.log).toEqual(['drawImage([obj],0,0,1280,720)']);
  });

  it('adds timeOffsetMs to the flight second, so a layer can show a later stretch of the flight', () => {
    const { world, shots } = fakeWorld();
    const shot = world.shot(cityFlightOf(resolveGeneratorParams('city', {})), 1280, 720);
    drawGenerator('city', recordingSurface().ctx, areaOf(1280, 720), { timeOffsetMs: 3000 }, 500, { cityShot: () => shot });
    expect(shots[0]!.asked).toEqual([3.5]);
  });

  it('asks the host for the flight the layer names, defaults filled in', () => {
    const asked: CityFlight[] = [];
    drawGenerator('city', recordingSurface().ctx, areaOf(1280, 720), { seed: 9, flightS: 8 }, 0, { cityShot: (f) => (asked.push(f), null) });
    expect(asked).toEqual([{ seed: 9, flightS: 8, holdS: 0.6, gronoS: 0.5, nodeS: 0.5, finalS: 1.2 }]);
  });

  it('reports that it could not draw, and draws nothing, when no world was handed in', () => {
    const s = recordingSurface();
    expect(drawGenerator('city', s.ctx, areaOf(1280, 720), {}, 0)).toBe(false);
    expect(drawGenerator('city', s.ctx, areaOf(1280, 720), {}, 0, { cityShot: () => null })).toBe(false);
    expect(s.log).toEqual([]);
  });

  it('keys two layers with the same flight alike, and any other value apart', () => {
    const f = cityFlightOf(resolveGeneratorParams('city', {}));
    expect(cityKey(f)).toBe(cityKey(cityFlightOf(resolveGeneratorParams('city', { seed: 1 }))));
    const others: Record<string, number>[] = [{ seed: 2 }, { flightS: 7 }, { holdS: 0 }, { gronoS: 0.6 }, { nodeS: 0.6 }, { finalS: 1.3 }];
    for (const other of others) {
      expect(cityKey(cityFlightOf(resolveGeneratorParams('city', other)))).not.toBe(cityKey(f));
    }
  });
});

describe('Assets and the city world', () => {
  it('never asks for the world when the film has no city layer', async () => {
    const { world } = fakeWorld();
    const loader = loaderOf(world);
    const assets = new Assets('http://x/film.json', { city: loader.load, pixels: { w: 1280, h: 720 } });
    await assets.load(loadMini());
    expect(loader.calls()).toBe(0);
    expect(assets.missing.size).toBe(0);
  });

  it('asks for the world once and prepares each distinct flight once, at the frame size', async () => {
    const { world, shots } = fakeWorld();
    const loader = loaderOf(world);
    const assets = new Assets('http://x/film.json', { city: loader.load, pixels: { w: 640, h: 360 } });
    await assets.load(filmWith({ s01: [cityLayer('a'), cityLayer('b', { timeOffsetMs: 2000 })], s02: [cityLayer('c', { seed: 5 })] }));
    expect(loader.calls()).toBe(1);
    // a and b differ only in where they start, so they share one prepared flight; c is another city
    expect(shots.map((s) => s.flight.seed).sort()).toEqual([1, 5]);
    expect(shots.every((s) => s.w === 640 && s.h === 360)).toBe(true);
    expect(assets.cityShot(cityFlightOf(resolveGeneratorParams('city', {})))).not.toBeNull();
    expect(assets.cityShot(cityFlightOf(resolveGeneratorParams('city', { seed: 99 })))).toBeNull();
    expect(assets.missing.size).toBe(0);
  });

  it('skips the layers of a parked scene', async () => {
    const { world } = fakeWorld();
    const loader = loaderOf(world);
    const spec = filmWith({ s01: [cityLayer('a')] });
    spec.scenes[0]!.parked = true;
    await new Assets('http://x/film.json', { city: loader.load, pixels: { w: 640, h: 360 } }).load(spec);
    expect(loader.calls()).toBe(0);
  });

  it('records the world as missing, with the reason, when none was handed in', async () => {
    const assets = new Assets('http://x/film.json');
    await assets.load(filmWith({ s01: [cityLayer('a')] }));
    expect([...assets.missing]).toEqual([`${CITY_MISSING} (none was handed in)`]);
  });

  it('records the world as missing when the loader fails, and when a flight cannot start (no WebGL)', async () => {
    const failing = new Assets('http://x/film.json', { city: () => Promise.reject(new Error('chunk 404')), pixels: { w: 64, h: 36 } });
    await failing.load(filmWith({ s01: [cityLayer('a')] }));
    expect([...failing.missing]).toEqual([`${CITY_MISSING} (chunk 404)`]);

    const noGl: CityWorld = {
      shot() {
        throw new Error('WebGL is not available');
      },
    };
    const assets = new Assets('http://x/film.json', { city: async () => noGl, pixels: { w: 64, h: 36 } });
    await assets.load(filmWith({ s01: [cityLayer('a'), cityLayer('b', { seed: 2 })] }));
    expect([...assets.missing]).toEqual([`${CITY_MISSING} (WebGL is not available)`]);
    expect(assets.cityShot(cityFlightOf(resolveGeneratorParams('city', {})))).toBeNull();
  });

  it('forgets the shots on dispose', async () => {
    const { world } = fakeWorld();
    const assets = new Assets('http://x/film.json', { city: async () => world, pixels: { w: 64, h: 36 } });
    await assets.load(filmWith({ s01: [cityLayer('a')] }));
    const f = cityFlightOf(resolveGeneratorParams('city', {}));
    expect(assets.cityShot(f)).not.toBeNull();
    assets.dispose();
    expect(assets.cityShot(f)).toBeNull();
  });
});

describe('a film with a city layer, drawn by the renderer', () => {
  const draw = async (spec: FilmSpec, t: number, withWorld = true) => {
    const { world, shots } = fakeWorld();
    const assets = new Assets('http://x/film.json', { city: withWorld ? async () => world : undefined, pixels: { w: 1280, h: 720 } });
    await assets.load(spec);
    const surface = recordingSurface();
    const renderer = new FilmRenderer(spec, { surface, makeSurface: () => recordingSurface(), assets });
    surface.log.length = 0;
    renderer.renderAt(t);
    return { log: [...surface.log], shots, assets };
  };

  it('draws the flight second the layer is at: layer-local time, not film time', async () => {
    const spec = filmWith({ s01: [cityLayer('world', {}, 1000, 4000)] });
    const { shots, log } = await draw(spec, 2000);
    expect(shots[0]!.asked).toContain(1);
    expect(log.some((l) => l.startsWith('drawImage([obj],0,0,1280,720)'))).toBe(true);
  });

  it('is the same calls for the same instant, in any order of asking', async () => {
    const spec = filmWith({ s01: [cityLayer('world')] });
    const { log: first } = await draw(spec, 1500);
    await draw(spec, 3000);
    const { log: again } = await draw(spec, 1500);
    expect(again).toEqual(first);
  });

  it('draws the placeholder card for a city layer that has no world, and says what it needs', async () => {
    const spec = filmWith({ s01: [cityLayer('world')] });
    const { log, assets } = await draw(spec, 1000, false);
    expect(log.join('\n')).toContain('world (city: nothing to draw it with)');
    expect(assets.missing.size).toBe(1);
  });

  it('leaves a film without a city layer exactly as it was', async () => {
    const plain = recordingSurface();
    const r = new FilmRenderer(loadMini(), { surface: plain, makeSurface: () => recordingSurface(), assets: noAssets });
    plain.log.length = 0;
    r.renderAt(1500);
    const { log } = await draw(loadMini(), 1500, false);
    expect(log).toEqual(plain.log);
  });
});
