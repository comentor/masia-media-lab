import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveGeneratorParams, type FilmSpec, type ParamValue } from '@masia-media-lab/spec';
import { ISLAND_FLIGHT, islandFlight } from '@masia-media-lab/island/flight';
import { islandParams } from '@masia-media-lab/island/params';
import { islandGround, layerCameras as islandLayerCameras } from '@masia-media-lab/island/path';
import { cityGround, layerCameras as cityLayerCameras } from '@masia-media-lab/city/path';
import { variantOf } from '@masia-media-lab/city/world';
import { pathKeysOf } from '../src/engines/load.ts';
import { cityFlightOf, cityKey } from '../src/gen/city.ts';
import type { EngineInput } from '../src/index.ts';

/**
 * A layer that names no camera path flies what it flew before the `path` param came. The fixtures are the cameras the lore film's
 * island (s07) and city (s12) layers drew with the code before it (commit 5411c46), every quarter of a second of the layer and at
 * its end: `viewer/film.ts` asked the island's own flight for `flightSecond(params, layerS)`, and the city's `world.ts` drew its
 * stage's planned zoom-out (`buildStage(seed, variantOf(cityFlightOf(params))).path`). Each sample must come back bit for bit.
 */
type Sample = { camera: Record<string, unknown> };
const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8')) as T;
const island = fixture<{ scene: string; params: Record<string, ParamValue>; samples: (Sample & { layerS: number })[] }>('own-flight-island.json');
const city = fixture<{ scene: string; params: Record<string, ParamValue>; flight: unknown; key: string; samples: (Sample & { flightS: number })[] }>('own-flight-city.json');

const film = JSON.parse(readFileSync(new URL('../../spec/examples/lore-12.json', import.meta.url), 'utf8')) as FilmSpec;
function layerOf(sceneId: string, generator: string) {
  const scene = film.scenes.find((s) => s.id === sceneId)!;
  return { scene, layer: scene.layers.find((l) => l.generator === generator)! };
}
/** As JSON keeps it: what the fixture could record. */
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

describe('a layer with no camera path flies its engine’s own flight, as before the path param', () => {
  it('the island of s07: no keys are read, and every camera is the recorded one', async () => {
    const { scene, layer } = layerOf(island.scene, 'island');
    expect(layer.params).toEqual(island.params);
    const input: EngineInput = { params: layer.params ?? {}, artifacts: scene.artifacts ?? [], url: (src) => src, width: 16, height: 9 };
    const keys = await pathKeysOf('island', input);
    expect(keys).toBeUndefined();
    const p = islandParams(layer.params);
    expect(p.path).toBe('');
    const ground = islandGround(p.seed, p.weld);
    const cameraAt = islandLayerCameras(p, ground, islandFlight(ground, ISLAND_FLIGHT), keys);
    expect(island.samples.length).toBe(128);
    for (const s of island.samples) expect(plain(cameraAt(s.layerS)), `layer second ${s.layerS}`).toEqual(s.camera);
  });

  it('the city of s12: the player makes the same flight of the layer, and every camera is the recorded one', () => {
    const { scene, layer } = layerOf(city.scene, 'city');
    expect(layer.params).toEqual(city.params);
    const resolved = resolveGeneratorParams('city', layer.params);
    expect(resolved.path).toBe('');
    const flight = cityFlightOf(resolved, scene.artifacts);
    expect(flight).toEqual(city.flight);
    expect(cityKey(flight)).toBe(city.key);
    const cameraAt = cityLayerCameras(cityGround(flight.seed, variantOf(flight)).path, undefined);
    expect(city.samples.length).toBe(81);
    for (const s of city.samples) expect(plain(cameraAt(s.flightS)), `flight second ${s.flightS}`).toEqual(s.camera);
  });
});
