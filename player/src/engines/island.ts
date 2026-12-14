import { islandWorld } from '@masia-media-lab/island/film';
import type { EngineWorld } from '../gen/engine.ts';
import { pathKeysOf } from './load.ts';

/**
 * The `island` engine: the seeded world flown by its camera (`@masia-media-lab/island`). The world grows from the seed; the one
 * artifact it may read is the camera path its `path` param names, flown in place of the island's own flight.
 */
export const islandEngine: EngineWorld = {
  async shot(input) {
    const shot = islandWorld.shot(input.params, input.width, input.height, await pathKeysOf('island', input));
    return { frame: (layerS) => shot.frame(layerS) };
  },
};
