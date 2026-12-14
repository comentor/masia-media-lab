import { loadSkinImage, sphereWorld } from '@masia-media-lab/sphere/world';
import type { EngineWorld } from '../gen/engine.ts';

/**
 * The `sphere` engine: the home sphere, its nest and the capsule (`@masia-media-lab/sphere`). The skin is the scene's artifact that
 * `params.skin` names (the film's by default); a scene without it draws the bare colour.
 */
export const sphereEngine: EngineWorld = {
  async shot(input) {
    const skinId = typeof input.params['skin'] === 'string' ? input.params['skin'] : 'skin-film';
    const art = input.artifacts.find((a) => a.id === skinId);
    const skin = art ? await loadSkinImage(input.url(art.src)) : null;
    const shot = sphereWorld.shot(input.params, skin, input.width, input.height);
    return { frame: (layerS) => shot.frame(layerS) };
  },
};
