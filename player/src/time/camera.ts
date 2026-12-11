/**
 * The 2.5D camera. The model itself (keys, easing, parallax by z) lives in `@masia-media-lab/spec`, so a push-in looks the same
 * in the browser, in the exporter and in the editor; this file re-exports it and adds the one thing only a renderer
 * needs: turning a layer's view into a Canvas 2D transform.
 *
 * The spec's model, in numbers (see `spec/src/camera.ts`):
 *   - keys hold before the first and after the last; the span that STARTS at a key uses that key's ease (linear if none);
 *   - x, y, rotDeg interpolate linearly in the eased parameter, zoom geometrically: z0 * (z1 / z0)^e;
 *   - a layer at depth z moves by p = 1 / (1 + z) of the camera: z = 0 is the focal plane (p = 1), z = 1 half as much,
 *     z = 8 a ninth, z = -0.2 a quarter more (p = 1.25). Text layers ignore the camera.
 */
import { IDENTITY_CAMERA, layerView, parallaxFactor, sampleCamera, type CameraState, type LayerView } from '@masia-media-lab/spec';

export { IDENTITY_CAMERA, layerView, parallaxFactor, sampleCamera };
export type { CameraState, LayerView };

/**
 * Apply a layer view to a 2D context drawing in design pixels (`frame` = spec.size). The spec says: scale about the
 * frame centre, then translate by (dx, dy) frame widths / heights. Rotation (the camera's roll) is about the same
 * centre, between the two:   p' = c + (dx * w, dy * h) + R(rot) * scale * (p - c)
 */
export function applyLayerView(
  ctx: Pick<CanvasRenderingContext2D, 'translate' | 'rotate' | 'scale'>,
  view: LayerView,
  frame: { w: number; h: number },
): void {
  ctx.translate(frame.w / 2 + view.dx * frame.w, frame.h / 2 + view.dy * frame.h);
  if (view.rotDeg !== 0) ctx.rotate((view.rotDeg * Math.PI) / 180);
  if (view.scale !== 1) ctx.scale(view.scale, view.scale);
  ctx.translate(-frame.w / 2, -frame.h / 2);
}

/** Where a layer point lands on screen under a view (the formula above; for tests and hit-testing). */
export function projectPoint(view: LayerView, frame: { w: number; h: number }, p: { x: number; y: number }): { x: number; y: number } {
  const a = (view.rotDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const x = (p.x - frame.w / 2) * view.scale;
  const y = (p.y - frame.h / 2) * view.scale;
  return { x: frame.w / 2 + view.dx * frame.w + x * c - y * s, y: frame.h / 2 + view.dy * frame.h + x * s + y * c };
}
