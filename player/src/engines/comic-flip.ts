import { blank, prepareComicFlip, renderComicFlip, withPlayingLang, type Rgba } from '@masia-media-lab/comic-flip';
import type { EngineWorld } from '../gen/engine.ts';
import { pixelInputs, rgbaCanvas } from './load.ts';

/**
 * The `comic-flip` engine: scene 10, the comic page whose panels flip in a wave on their words (`@masia-media-lab/comic-flip`).
 * Its pictures are decoded to RGBA and its data files parsed once; each frame is rendered on the CPU at the page's own size.
 * A layer without `lang` flips on the words of the language the film plays in.
 */
export const comicFlipEngine: EngineWorld = {
  async shot(input) {
    const { images, json } = await pixelInputs('comic-flip', input);
    const prep = prepareComicFlip({ images, json }, withPlayingLang({ ...input.params }, input.lang));
    const view = rgbaCanvas();
    let out: Rgba | undefined;
    return {
      frame(layerS) {
        out = renderComicFlip(prep, layerS, out ?? blank(prep.base.width, prep.base.height));
        return view.show(out);
      },
    };
  },
};
