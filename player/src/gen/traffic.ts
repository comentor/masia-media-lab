import { bandSpeed } from '../time/slowmo.ts';
import { memo } from './memo.ts';
import { mulberry32 } from './prng.ts';
import { num, rgba, seedOf, str } from './params.ts';
import type { GenArea, Generator } from './types.ts';

/**
 * Night traffic: glowing dots running along a street grid. A route is a seeded walk on a grid with 90-degree turns; each
 * dot sits at (phase + speed * t) along its route's length and wraps, so position is a pure function of time. Speeds go
 * through the log-band law (slow side streets and fast avenues stay within one pace).
 *
 * params: seed | routes (16) | dots (5 per route) | grid (px between streets, 90) | speed (px/s of the fastest dot, 110) |
 * color ('#ffd27a') | color2 ('#7ad2ff', every third route) | road (road line alpha, 0.12) | tail (4)
 */
export interface Route {
  points: { x: number; y: number }[];
  /** Cumulative length at each point. */
  cum: number[];
  length: number;
}

export function makeRoutes(seed: number, count: number, area: GenArea, grid: number): Route[] {
  const rng = mulberry32(seed);
  const cols = Math.max(2, Math.floor((area.x1 - area.x0) / grid));
  const rows = Math.max(2, Math.floor((area.y1 - area.y0) / grid));
  const routes: Route[] = [];
  for (let r = 0; r < count; r += 1) {
    let gx = Math.floor(rng() * cols);
    let gy = Math.floor(rng() * rows);
    let horizontal = rng() < 0.5;
    const pts = [{ x: area.x0 + gx * grid, y: area.y0 + gy * grid }];
    const legs = 4 + Math.floor(rng() * 4);
    for (let i = 0; i < legs; i += 1) {
      const steps = 2 + Math.floor(rng() * 6);
      const dir = rng() < 0.5 ? -1 : 1;
      if (horizontal) gx = Math.min(cols, Math.max(0, gx + dir * steps));
      else gy = Math.min(rows, Math.max(0, gy + dir * steps));
      const p = { x: area.x0 + gx * grid, y: area.y0 + gy * grid };
      const last = pts[pts.length - 1]!;
      if (p.x !== last.x || p.y !== last.y) pts.push(p);
      horizontal = !horizontal;
    }
    if (pts.length < 2) continue;
    const cum = [0];
    for (let i = 1; i < pts.length; i += 1) cum.push(cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y));
    routes.push({ points: pts, cum, length: cum[cum.length - 1]! });
  }
  return routes;
}

/** The point at `dist` along a route (wrapping; the route is run there and back so it never jumps). */
export function pointOnRoute(route: Route, dist: number): { x: number; y: number } {
  const L = route.length;
  const m = ((dist % (2 * L)) + 2 * L) % (2 * L);
  const d = m <= L ? m : 2 * L - m;
  let i = 1;
  while (i < route.cum.length - 1 && route.cum[i]! < d) i += 1;
  const a = route.points[i - 1]!;
  const b = route.points[i]!;
  const span = route.cum[i]! - route.cum[i - 1]! || 1;
  const u = (d - route.cum[i - 1]!) / span;
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

export const drawTraffic: Generator = ({ ctx, area, params, layerId, tMs }) => {
  const seed = seedOf(params, layerId);
  const count = Math.round(num(params, 'routes', 16));
  const grid = num(params, 'grid', 90);
  const dotsPer = Math.round(num(params, 'dots', 5));
  const top = num(params, 'speed', 110);
  const tail = Math.round(num(params, 'tail', 4));
  const colorA = str(params, 'color', '#ffd27a');
  const colorB = str(params, 'color2', '#7ad2ff');
  const roadAlpha = num(params, 'road', 0.12);
  const routes = memo(`routes:${seed}:${count}:${grid}:${area.w}x${area.h}`, () => makeRoutes(seed, count, area, grid));
  const t = tMs / 1000;

  if (roadAlpha > 0) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(colorA, roadAlpha);
    for (const r of routes) {
      ctx.beginPath();
      r.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
    }
  }
  const rng = mulberry32(seed ^ 0x9e3779b9);
  routes.forEach((route, ri) => {
    const color = ri % 3 === 2 ? colorB : colorA;
    for (let d = 0; d < dotsPer; d += 1) {
      const phase = rng() * route.length * 2;
      const speed = bandSpeed(5 + rng() * 115, { nominal: [5, 120], band: [top / 6.5, top] });
      for (let k = 0; k <= tail; k += 1) {
        const p = pointOnRoute(route, phase + speed * t - k * 5);
        const a = (1 - k / (tail + 1)) * 0.9;
        if (k === 0) {
          ctx.fillStyle = rgba(color, 0.18);
          ctx.beginPath();
          ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = rgba(color, a);
        ctx.beginPath();
        ctx.arc(p.x, p.y, k === 0 ? 2.2 : 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
};
