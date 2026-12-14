/**
 * The flight worlds of the island and the city, registered for the flight tools (`registerFlightWorld`) in the processes that edit
 * films (the editor's server, its MCP server, the evals): each engine's own flight read as keys, the clearance check a path must
 * pass (the island: `MIN_CLEARANCE_M` above the highest ground within that reach of the eye, or the sea; the city:
 * `MIN_CLEARANCE_M` from any surface) and the island's named points. A ground is built once per seed and kept (the island's takes
 * about a second). The scene renderer is `render.ts`.
 */
import { cityFlight, type FlightKeys, type ParamValue } from '@masia-media-lab/spec';
import { registerFlightWorld, type FlightWorld } from '@masia-media-lab/studio-tools';
import { islandParams } from '@masia-media-lab/island/params';
import { MIN_CLEARANCE_M as ISLAND_FLOOR_M, islandFlight } from '@masia-media-lab/island/flight';
import { flightKeysOf as islandKeysOf, islandGround, islandMarks, pathClearance } from '@masia-media-lab/island/path';
import { MIN_CLEARANCE_M as CITY_FLOOR_M } from '@masia-media-lab/city/clearance';
import { cityGround, flightKeysOf as cityKeysOf, pathLow } from '@masia-media-lab/city/path';
import { variantOf } from '@masia-media-lab/city/world';

/** A few built grounds, the last used kept: an editor flies one or two seeds. */
function kept<V>(make: (key: string) => V, size = 4): (key: string) => V {
  const map = new Map<string, V>();
  return (key) => {
    const hit = map.get(key);
    if (hit !== undefined) {
      map.delete(key);
      map.set(key, hit);
      return hit;
    }
    const made = make(key);
    map.set(key, made);
    for (const old of map.keys()) {
      if (map.size <= size) break;
      map.delete(old);
    }
    return made;
  };
}

const islandOf = kept((key) => {
  const p = islandParams(JSON.parse(key));
  const ground = islandGround(p.seed, p.weld);
  return { ground, own: islandKeysOf(islandFlight(ground)), named: islandMarks(ground) };
});
const islandKey = (params: Readonly<Record<string, unknown>>): string => {
  const p = islandParams({ ...params, path: '' });
  return JSON.stringify({ seed: p.seed, weld: p.weld });
};

export const ISLAND_WORLD: FlightWorld = {
  minClearanceM: ISLAND_FLOOR_M,
  floor: `the highest ground within ${ISLAND_FLOOR_M} m of it (or the sea)`,
  ownKeys: (params) => structuredClone(islandOf(islandKey(params)).own),
  low: (params, keys: FlightKeys) => pathClearance(islandOf(islandKey(params)).ground, keys),
  timing: (params) => {
    const p = islandParams({ ...params, path: '' });
    return `A layer second s plays path second ${p.startS} + s x ${p.speed}; past the last key the camera holds it.`;
  },
  marks: (params) => islandOf(islandKey(params)).named,
};

const cityOf = kept((key) => {
  const f = cityFlight(JSON.parse(key) as Record<string, ParamValue>);
  const { path, obstacles } = cityGround(f.seed, variantOf(f));
  return { obstacles, own: cityKeysOf(path) };
});
const cityKey = (params: Readonly<Record<string, unknown>>): string => {
  const { fromS: _, ...f } = cityFlight(params as Record<string, ParamValue>);
  return JSON.stringify(f);
};

export const CITY_WORLD: FlightWorld = {
  minClearanceM: CITY_FLOOR_M,
  floor: 'the nearest surface of the city (a home, a disc, the skin sphere)',
  ownKeys: (params) => structuredClone(cityOf(cityKey(params)).own),
  low: (params, keys) => pathLow(cityOf(cityKey(params)).obstacles, keys),
  timing: (params) => `A layer second s plays path second ${cityFlight(params as Record<string, ParamValue>).fromS} + s; past the last key the camera holds it.`,
};

let registered = false;

/** Register the island's and the city's flight worlds (once per process). */
export function registerFlightWorlds(): void {
  if (registered) return;
  registerFlightWorld('island', ISLAND_WORLD);
  registerFlightWorld('city', CITY_WORLD);
  registered = true;
}
