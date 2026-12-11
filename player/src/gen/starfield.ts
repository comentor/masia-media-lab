import { bandSpeed } from '../time/slowmo.ts';
import { hash2, mulberry32 } from './prng.ts';
import { memo } from './memo.ts';
import { num, rgba, seedOf, str } from './params.ts';
import type { GenArea, Generator } from './types.ts';

/**
 * Stars: a pure function of (seed, time). Each star has a depth d in [0.15, 1]; near stars (d to 1) are bigger,
 * brighter and drift faster. Drift speeds go through the log-band speed law (`bandSpeed`), so the fastest star is only
 * ~6.5x the slowest and the field moves as one body instead of racing.
 *
 * params: seed | count (420) | drift (px/s of the fastest star, 14) | twinkle (0..1, 0.5) | color ('#ffffff')
 */
export interface Star {
  x: number;
  y: number;
  depth: number;
  size: number;
  phase: number;
  rate: number;
  /** Drift speed, px/s (always to the right; wraps at the area's edge). */
  speed: number;
}

export function makeStars(seed: number, count: number, area: GenArea, driftPxPerS: number): Star[] {
  const rng = mulberry32(seed);
  const w = area.x1 - area.x0;
  const h = area.y1 - area.y0;
  const stars: Star[] = [];
  for (let i = 0; i < count; i += 1) {
    const depth = 0.15 + 0.85 * rng() ** 2; // many far stars, few near ones
    stars.push({
      x: rng() * w,
      y: rng() * h,
      depth,
      size: 0.5 + 2.2 * depth * depth,
      phase: rng() * Math.PI * 2,
      rate: 0.4 + rng() * 1.8,
      // nominal speed grows with depth; the band keeps the whole field within one pace
      speed: bandSpeed(0.2 + depth * 119.8, { nominal: [0.2, 120], band: [driftPxPerS / 6.5, driftPxPerS] }),
    });
  }
  return stars;
}

/** A star's position and brightness at time `tMs` (pure; the field wraps around the area). */
export function starAt(s: Star, area: GenArea, tMs: number, twinkle: number): { x: number; y: number; alpha: number } {
  const w = area.x1 - area.x0;
  const t = tMs / 1000;
  const x = area.x0 + (((s.x + s.speed * t) % w) + w) % w;
  const tw = 1 - twinkle * (0.5 + 0.5 * Math.sin(s.phase + t * s.rate * 2 * Math.PI * 0.35));
  return { x, y: area.y0 + s.y, alpha: Math.min(1, (0.25 + 0.75 * s.depth) * tw) };
}

export const drawStarfield: Generator = ({ ctx, area, params, layerId, tMs }) => {
  const count = Math.round(num(params, 'count', 420));
  const twinkle = num(params, 'twinkle', 0.5);
  const color = str(params, 'color', '#ffffff');
  const drift = num(params, 'drift', 14);
  const stars = memo(`stars:${seedOf(params, layerId)}:${count}:${area.w}x${area.h}:${drift}`, () => makeStars(seedOf(params, layerId), count, area, drift));
  for (const s of stars) {
    const p = starAt(s, area, tMs, twinkle);
    ctx.fillStyle = rgba(color, p.alpha);
    if (s.size > 1.4) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(p.x - s.size / 2, p.y - s.size / 2, s.size, s.size);
    }
  }
  // a few wide soft glints on the nearest stars, so the field has some depth
  const glints = Math.min(6, Math.floor(count / 70));
  for (let i = 0; i < glints; i += 1) {
    const s = stars[Math.floor(hash2(seedOf(params, layerId), i) * stars.length)]!;
    const p = starAt(s, area, tMs, twinkle);
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 14 * s.depth + 4);
    g.addColorStop(0, rgba(color, 0.35 * p.alpha));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(p.x - 20, p.y - 20, 40, 40);
  }
};
