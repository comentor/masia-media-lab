import { drawPickup, loadPickupAssets, pickupFrame, pickupParams } from '@masia-media-lab/pickup';
import type { EngineWorld } from '../gen/engine.ts';
import { context2d, makeCanvas } from './load.ts';

/**
 * The `pickup` engine: scenes 8 and 9, the pickup through town (`@masia-media-lab/pickup`). The pictures the params name are the
 * scene's artifacts (the package's own list when the scene has none); `params.page` picks the page, and the layer second counts
 * from that page's start.
 */
export const pickupEngine: EngineWorld = {
  async shot(input) {
    const p = pickupParams({ ...input.params });
    const assets = await loadPickupAssets(p, {
      ...(input.artifacts.length > 0 ? { artifacts: input.artifacts } : {}),
      url: (a) => input.url(a.src),
    });
    const canvas = makeCanvas(input.width, input.height);
    const ctx = context2d(canvas);
    return {
      frame(layerS) {
        drawPickup(ctx, pickupFrame(p, layerS * 1000), assets);
        return canvas;
      },
    };
  },
};
