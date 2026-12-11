import { num, str } from './params.ts';
import type { Generator } from './types.ts';

/**
 * Two-color linear gradient over the frame (the overscan beyond it takes the end colors).
 *
 * params (spec): from | to | angleDeg. The angle is CSS-style: 0 runs bottom to top, 90 left to right, 180 (default) top
 * to bottom. The gradient line passes through the frame centre and is as long as CSS makes it, |w sin a| + |h cos a|,
 * so the corners get exactly the end colors, as in a CSS `linear-gradient`.
 */
export const drawGradient: Generator = ({ ctx, area, p }) => {
  const a = (num(p, 'angleDeg') * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const half = (Math.abs(area.w * dx) + Math.abs(area.h * dy)) / 2;
  const cx = area.w / 2;
  const cy = area.h / 2;
  const g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
  g.addColorStop(0, str(p, 'from'));
  g.addColorStop(1, str(p, 'to'));
  ctx.fillStyle = g;
  ctx.fillRect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
};

/** A single flat color. */
export const drawSolid: Generator = ({ ctx, area, p }) => {
  ctx.fillStyle = str(p, 'color');
  ctx.fillRect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
};
