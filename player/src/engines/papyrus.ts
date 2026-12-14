import { preparePapyrus, renderPapyrus } from '@masia-media-lab/papyrus';
import type { EngineWorld } from '../gen/engine.ts';
import { pixelInputs, rgbaCanvas, type Rgba } from './load.ts';

/**
 * The `papyrus` engine: scene 11, the sheet and its twelve-sided letters (`@masia-media-lab/papyrus`). Pictures and textures are
 * decoded to RGBA, data files parsed, the stone's GLB read as bytes, once; each frame is rendered on the CPU.
 */
export const papyrusEngine: EngineWorld = {
  async shot(input) {
    const inputs = await pixelInputs('papyrus', input);
    const prep = preparePapyrus(inputs, { ...input.params });
    const view = rgbaCanvas();
    let out: Rgba | undefined;
    return {
      frame(layerS) {
        out = renderPapyrus(prep, layerS, out);
        return view.show(out);
      },
    };
  },
};
