import type { Layer, MaskCircle } from '../types.ts';
import type { DrawableImage } from './video.ts';
import type { Surface, SurfaceFactory } from './surface.ts';

/**
 * A layer's cut-out: its picture with black made see-through (`key: 'luma'`) and/or seen through its mask, made in an off-screen
 * buffer at the picture's own resolution (at most {@link CUT_MAX_PX} on the longer side), ready to be drawn where the picture goes.
 *
 * The laws, per pixel (0..255):
 * - luma: visibility = max(r, g, b), the colour divided back by it, so a clip made on black keeps its own colours where it is lit;
 *   the visibility replaces the picture's own alpha (a pixel left coloured but half see-through counts as its colour);
 * - mask: visibility = the mask's there (a mask picture's brightness 0.299 r + 0.587 g + 0.114 b times its alpha, or a disc's fall-off);
 * - both: visibility = max(luma, mask), the colour divided back: the mask keeps a body solid, the luma carries the lit parts outside it.
 *
 * A disc mask without the key only needs the square around the disc: that part of the picture is all the buffer holds.
 */
export const CUT_MAX_PX = 1280;

/** A part of a picture, in fractions of its width and height. */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CutOut extends DrawableImage {
  /** The part of the picture the cut-out covers; it is drawn there and nothing is drawn around it. */
  region: Region;
}

/** The luma key in place on RGBA pixels, with the mask's visibility (one byte a pixel) when there is one. */
export function lumaKey(d: Uint8ClampedArray, mask?: Uint8ClampedArray): void {
  for (let i = 0, p = 0; i + 3 < d.length; i += 4, p += 1) {
    const l = Math.max(d[i]!, d[i + 1]!, d[i + 2]!);
    const a = mask ? Math.max(l, mask[p] ?? 0) : l;
    if (a === 0) {
      d[i + 3] = 0;
      continue;
    }
    const k = 255 / a;
    d[i] = Math.min(255, Math.round(d[i]! * k));
    d[i + 1] = Math.min(255, Math.round(d[i + 1]! * k));
    d[i + 2] = Math.min(255, Math.round(d[i + 2]! * k));
    // the visibility replaces the picture's own alpha: a picture with alpha keyed by its luma is as visible as its colours are
    // bright, so the soft edge of a glow it fades out stays solid (the pulsar of scene 3); where it is fully see-through its
    // colour reads as black (a canvas keeps no colour under alpha 0), so that stays see-through
    d[i + 3] = a;
  }
}

/** The mask alone in place on RGBA pixels: each pixel's alpha times the mask's visibility there. */
export function applyMask(d: Uint8ClampedArray, mask: Uint8ClampedArray): void {
  for (let i = 0, p = 0; i + 3 < d.length; i += 4, p += 1) d[i + 3] = Math.round((d[i + 3]! * (mask[p] ?? 0)) / 255);
}

/** A mask picture's RGBA pixels as visibility, one byte a pixel: its brightness times its alpha. */
export function maskVisibility(d: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(Math.floor(d.length / 4));
  for (let i = 0, p = 0; i + 3 < d.length; i += 4, p += 1) {
    const l = 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
    out[p] = Math.round((l * d[i + 3]!) / 255);
  }
  return out;
}

/** How visible a disc is at `dist` from its centre (all in the same unit): 1 out to `r`, then a smooth fall to 0 over `feather`. */
export function discFalloff(dist: number, r: number, feather: number): number {
  if (dist <= r) return 1;
  if (feather <= 0 || dist >= r + feather) return 0;
  const t = 1 - (dist - r) / feather;
  return t * t * (3 - 2 * t);
}

/**
 * A disc's visibility over a `w` x `h` buffer that holds `region` of a picture of aspect `aspect` (its width over its height), one byte
 * a pixel, sampled at pixel centres.
 */
export function discVisibility(circle: MaskCircle, region: Region, w: number, h: number, aspect: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  const feather = circle.feather ?? 0;
  for (let y = 0; y < h; y += 1) {
    // in picture heights, the unit of r and feather
    const py = region.y + ((y + 0.5) / h) * region.h - circle.cy;
    for (let x = 0; x < w; x += 1) {
      const px = (region.x + ((x + 0.5) / w) * region.w - circle.cx) * aspect;
      out[y * w + x] = Math.round(255 * discFalloff(Math.hypot(px, py), circle.r, feather));
    }
  }
  return out;
}

/** The part of a picture a cut-out needs: the square around a disc (clipped to the picture) when only a disc mask cuts it, else all of it. */
export function regionOf(layer: Pick<Layer, 'key' | 'mask'>, aspect: number): Region {
  const c = layer.mask?.circle;
  if (!c || layer.key || layer.mask?.src) return { x: 0, y: 0, w: 1, h: 1 };
  const reach = c.r + (c.feather ?? 0);
  const x0 = Math.max(0, c.cx - reach / aspect);
  const x1 = Math.min(1, c.cx + reach / aspect);
  const y0 = Math.max(0, c.cy - reach);
  const y1 = Math.min(1, c.cy + reach);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** The buffers and mask visibilities a renderer keeps between frames: one buffer a size, one visibility a mask and size. */
export class CutOuts {
  readonly #buffers = new Map<string, Surface>();
  readonly #masks = new Map<string, Uint8ClampedArray>();

  constructor(private readonly makeSurface: SurfaceFactory) {}

  #buffer(w: number, h: number, slot: string): Surface {
    const key = `${slot}|${w}x${h}`;
    let s = this.#buffers.get(key);
    if (!s) {
      s = this.makeSurface(w, h);
      this.#buffers.set(key, s);
      // a film has a handful of cut-out sizes; past that, the oldest buffer goes
      if (this.#buffers.size > 8) this.#buffers.delete(this.#buffers.keys().next().value as string);
    }
    return s;
  }

  /**
   * The layer's picture cut out, or null when its mask picture is not there (`maskImage` gave nothing): the layer then draws nothing
   * rather than the whole picture.
   */
  cut(source: CanvasImageSource, mw: number, mh: number, layer: Pick<Layer, 'key' | 'mask'>, maskImage: (src: string) => DrawableImage | null): CutOut | null {
    if (mw <= 0 || mh <= 0) return null;
    const aspect = mw / mh;
    const region = regionOf(layer, aspect);
    const rw = region.w * mw;
    const rh = region.h * mh;
    if (rw < 1 || rh < 1) return null;
    const k = Math.min(1, CUT_MAX_PX / Math.max(rw, rh));
    const w = Math.max(1, Math.round(rw * k));
    const h = Math.max(1, Math.round(rh * k));

    let mask: Uint8ClampedArray | undefined;
    if (layer.mask?.src) {
      const img = maskImage(layer.mask.src);
      if (!img) return null;
      const key = `src:${layer.mask.src}|${w}x${h}`;
      mask = this.#masks.get(key);
      if (!mask) {
        const m = this.#buffer(w, h, 'mask');
        m.ctx.save();
        m.ctx.setTransform(1, 0, 0, 1, 0, 0);
        m.ctx.globalCompositeOperation = 'copy';
        m.ctx.drawImage(img.source, 0, 0, w, h);
        m.ctx.restore();
        mask = maskVisibility(m.ctx.getImageData(0, 0, w, h).data);
        this.#masks.set(key, mask);
      }
    } else if (layer.mask?.circle) {
      const c = layer.mask.circle;
      const key = `disc:${c.cx},${c.cy},${c.r},${c.feather ?? 0}|${region.x},${region.y},${region.w},${region.h}|${w}x${h}`;
      mask = this.#masks.get(key);
      if (!mask) {
        mask = discVisibility(c, region, w, h, aspect);
        this.#masks.set(key, mask);
      }
    }
    if (this.#masks.size > 32) this.#masks.delete(this.#masks.keys().next().value as string);

    const buf = this.#buffer(w, h, 'cut');
    const g = buf.ctx;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'copy';
    g.drawImage(source, region.x * mw, region.y * mh, rw, rh, 0, 0, w, h);
    g.restore();
    const im = g.getImageData(0, 0, w, h);
    if (layer.key === 'luma') lumaKey(im.data, mask);
    else if (mask) applyMask(im.data, mask);
    g.putImageData(im, 0, 0);
    return { source: buf.canvas as CanvasImageSource, width: w, height: h, region };
  }
}
