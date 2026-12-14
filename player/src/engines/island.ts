import { islandWorld } from '@masia-media-lab/island/film';
import type { EngineWorld } from '../gen/engine.ts';

/** The `island` engine: the seeded world flown by its camera (`@masia-media-lab/island`). It needs no artifact: the world grows from the seed. */
export const islandEngine: EngineWorld = {
  async shot(input) {
    const shot = islandWorld.shot(input.params, input.width, input.height);
    return { frame: (layerS) => shot.frame(layerS) };
  },
};
