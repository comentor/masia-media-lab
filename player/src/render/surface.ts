/**
 * A drawing target: a canvas plus its 2D context. The renderer only sees this shape, so it runs against a real canvas
 * in the browser and against a recording stand-in in unit tests.
 */
export interface Surface {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  ctx: CanvasRenderingContext2D;
  /** Pixel size of the backing store. */
  width: number;
  height: number;
}

export type SurfaceFactory = (width: number, height: number) => Surface;

/**
 * A browser surface. `willReadFrequently` keeps the canvas on the CPU rasteriser: pixel read-back (export, hashing) is
 * cheap and the result does not depend on a GPU or its driver.
 */
export const domSurface: SurfaceFactory = (width, height) => {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: true }) as CanvasRenderingContext2D | null;
  if (!ctx) throw new Error('2D canvas is not available');
  return { canvas, ctx, width, height };
};

/** Wrap a canvas element the page already has (the visible one). */
export function surfaceOf(canvas: HTMLCanvasElement): Surface {
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: true });
  if (!ctx) throw new Error('2D canvas is not available');
  return { canvas, ctx, width: canvas.width, height: canvas.height };
}
