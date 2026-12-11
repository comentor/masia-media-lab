import { drawGosper } from './gosper.ts';
import { drawSky } from './sky.ts';
import { drawStarfield } from './starfield.ts';
import { drawTraffic } from './traffic.ts';
import type { Generator } from './types.ts';

export { areaOf, OVERSCAN } from './types.ts';
export type { Ctx2D, GenArea, GenInput, Generator } from './types.ts';

/** The procedural generators the player knows. `spec/` validates `layer.generator` against this list. */
export const GENERATORS: Readonly<Record<string, Generator>> = Object.freeze({
  starfield: drawStarfield,
  sky: drawSky,
  gosper: drawGosper,
  traffic: drawTraffic,
});

export const GENERATOR_IDS: readonly string[] = Object.freeze(Object.keys(GENERATORS));
