/**
 * The sphere as a layer of a film: the one entry a film player loads (lazily, `import('@masia-media-lab/sphere/world')`) when a
 * spec has a `sphere` layer. `shot` builds the render's own stage (`buildStage`) for a layer's params and skin, and `frame` draws
 * it with the render's own renderer settings (`frameTarget`, `drawAt`), so a frame here is the render's frame for the same params
 * and second: the player only copies the canvas into its own frame.
 *
 * Nothing here knows the film packages. The shapes below are what a player's port would ask for, matched by structure, as the
 * city package's world is.
 */
import type * as THREE from 'three';
import { buildStage, drawAt, frameTarget, skinTexture, type FrameTarget, type Stage } from './frame';
import { sphereParams, type SphereParams } from './params';

export { SPHERE_GENERATOR, SPHERE_DEFAULTS, sphereParamsSchema, sphereParamsJsonSchema, knobDefs, patchProblems, SPHERE_KNOB_UI, KNOB_GROUPS } from './params';

/** A layer's params as the film spec holds them: flat, any subset of the knobs (the rest are the defaults). */
export type LayerParams = Readonly<Record<string, number | string | boolean>>;

/**
 * The skin image of the artifact a layer's `params.skin` names, as the player loaded it (`src` resolved against the film file),
 * or null for the bare colour. An ImageBitmap is drawn into a canvas first, so it goes up the way an image element does.
 */
export type SkinImage = HTMLImageElement | HTMLCanvasElement | ImageBitmap | null;

/** One layer prepared at one size. */
export interface SphereShot {
  /** Layer second `layerS` (timeOffsetMs is in the params), drawn: a canvas that holds only until the next `frame` call of any shot. */
  frame(layerS: number): HTMLCanvasElement;
}

export interface SphereWorld {
  /** Parse the params (throws on a bad knob), build the stage and the renderer at `width` x `height`. Throws when WebGL is not there. */
  shot(params: LayerParams, skin: SkinImage, width: number, height: number): SphereShot;
}

/** Load a skin image from a URL (what the player resolved an artifact's `src` to). */
export async function loadSkinImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  return img;
}

const textures = new WeakMap<object, THREE.Texture>();
function textureOf(skin: SkinImage): THREE.Texture | null {
  if (!skin) return null;
  const kept = textures.get(skin);
  if (kept) return kept;
  let source: HTMLImageElement | HTMLCanvasElement;
  if (typeof ImageBitmap !== 'undefined' && skin instanceof ImageBitmap) {
    const c = document.createElement('canvas');
    c.width = skin.width;
    c.height = skin.height;
    (c.getContext('2d') as CanvasRenderingContext2D).drawImage(skin, 0, 0);
    source = c;
  } else {
    source = skin as HTMLImageElement | HTMLCanvasElement;
  }
  const tex = skinTexture(source);
  textures.set(skin, tex);
  return tex;
}

/** One renderer for every shot: a WebGL context is a scarce thing, and a new player must not leave one behind. */
let shared: FrameTarget | null = null;
function targetOf(width: number, height: number): FrameTarget {
  if (shared && shared.width === width && shared.height === height) return shared;
  if (shared) {
    shared.renderer.dispose();
    shared.renderer.forceContextLoss();
  }
  shared = frameTarget(document.createElement('canvas'), width, height);
  return shared;
}

export const sphereWorld: SphereWorld = {
  shot(layerParams, skin, width, height) {
    const params: SphereParams = sphereParams(layerParams);
    const stage: Stage = buildStage(params, textureOf(skin));
    // One frame now, while the player prepares: the first draw compiles the shaders and makes three's helper objects, whose UUIDs
    // read Math.random. A UUID reaches no pixel, but a frame must read no unseeded randomness, so the one that does is this one.
    drawAt(targetOf(width, height), stage, 0);
    return {
      frame(layerS) {
        const target = targetOf(width, height);
        drawAt(target, stage, layerS);
        return target.renderer.domElement as HTMLCanvasElement;
      },
    };
  },
};
