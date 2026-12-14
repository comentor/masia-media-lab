import { gosperOutline } from '@masia-media-lab/spec';
import { clamp01, inOutSine, smootherstep } from '../time/easing.ts';
import { num, rgba, str } from './params.ts';
import type { Generator } from './types.ts';

/**
 * The Gosper island, drawn. Its geometry (cells, boundary, the normalised outline) is pure and lives in the spec
 * (`@masia-media-lab/spec`, gosper.ts), so an engine that tiles with the island takes it from there without depending on the
 * player; `gosperCells`, `gosperBoundary` and `gosperOutline` are re-exported here so older imports keep working.
 *
 * params (spec): order (1..5: the island has 7^order hexagons and a boundary of 6 * 3^order edges) | cx, cy (centre, fractions
 * of the frame) | size (diameter, fraction of the frame height) | rotDeg | stroke | width (px at 720p) | fill ('' = none) |
 * drawOnMs (0 = the whole outline at once; else it traces itself over this many ms of layer time, the fill fading in
 * as it closes)
 */
export { gosperBoundary, gosperCells, gosperOutline } from '@masia-media-lab/spec';

/** How much of the outline is traced at `tMs` (0..1). `drawMs` <= 0 means fully drawn from the start. */
export function traceProgress(tMs: number, startMs: number, drawMs: number): number {
  if (!(drawMs > 0)) return 1;
  return inOutSine(clamp01((tMs - startMs) / drawMs));
}

export const drawGosper: Generator = ({ ctx, area, p, tMs }) => {
  const order = Math.min(5, Math.max(1, Math.round(num(p, 'order'))));
  const outline = gosperOutline(order);
  const size = num(p, 'size') * area.h;
  const cx = num(p, 'cx') * area.w;
  const cy = num(p, 'cy') * area.h;
  const rot = (num(p, 'rotDeg') * Math.PI) / 180;
  const progress = traceProgress(tMs, 0, num(p, 'drawOnMs'));
  const n = outline.points.length;
  const upTo = Math.max(2, Math.ceil(n * progress));
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const pts = outline.points.map((q) => {
    const x = q.x * size;
    const y = q.y * size;
    return { x: cx + x * cos - y * sin, y: cy + x * sin + y * cos };
  });

  const fill = str(p, 'fill');
  const fillAlpha = smootherstep((progress - 0.85) / 0.15);
  if (fill !== '' && fillAlpha > 0) {
    ctx.beginPath();
    pts.forEach((q, i) => (i === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y)));
    ctx.closePath();
    ctx.fillStyle = rgba(fill, fillAlpha);
    ctx.fill();
  }
  ctx.beginPath();
  for (let i = 0; i < upTo; i += 1) {
    const q = pts[i]!;
    if (i === 0) ctx.moveTo(q.x, q.y);
    else ctx.lineTo(q.x, q.y);
  }
  if (progress >= 1) ctx.closePath();
  ctx.lineWidth = num(p, 'width') * (area.h / 720);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = str(p, 'stroke');
  ctx.stroke();
};
