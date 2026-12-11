import { clamp01, inOutSine } from '../time/easing.ts';
import { mixColor, num, rgba, str } from './params.ts';
import type { Generator } from './types.ts';

/**
 * A gradient sky with an optional horizon glow, and an optional slow shift of the horizon colour (dusk).
 *
 * params: top ('#070b1f') | mid ('' = none) | bottom ('#2b2350') | bottomTo ('' = no shift) | shiftMs (0: duration of the
 * shift) | glow ('#ff9a5a') | glowAlpha (0 = off) | glowY (0.82: horizon, fraction of frame height) | glowR (0.55)
 */
export const drawSky: Generator = ({ ctx, area, params, tMs }) => {
  const top = str(params, 'top', '#070b1f');
  const mid = str(params, 'mid', '');
  const bottomFrom = str(params, 'bottom', '#2b2350');
  const bottomTo = str(params, 'bottomTo', '');
  const shiftMs = num(params, 'shiftMs', 0);
  const bottom = bottomTo && shiftMs > 0 ? mixColor(bottomFrom, bottomTo, inOutSine(clamp01(tMs / shiftMs))) : bottomFrom;
  const g = ctx.createLinearGradient(0, area.y0, 0, area.y1);
  g.addColorStop(0, top);
  if (mid) g.addColorStop(0.55, mid);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);

  const glowAlpha = num(params, 'glowAlpha', 0);
  if (glowAlpha > 0) {
    const glow = str(params, 'glow', '#ff9a5a');
    const cy = area.h * num(params, 'glowY', 0.82);
    const r = area.w * num(params, 'glowR', 0.55);
    const rg = ctx.createRadialGradient(area.w / 2, cy, 0, area.w / 2, cy, r);
    rg.addColorStop(0, rgba(glow, glowAlpha));
    rg.addColorStop(1, rgba(glow, 0));
    ctx.fillStyle = rg;
    ctx.fillRect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
  }
};
