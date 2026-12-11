import { bandSpeed } from '../time/slowmo.ts';
import { hash2, mulberry32 } from './prng.ts';
import { memo } from './memo.ts';
import { num, rgba, str } from './params.ts';
import type { GenArea, Generator } from './types.ts';

/**
 * Stars: a pure function of (seed, time). Each star has a depth d in [0.15, 1]; near stars are bigger, brighter and
 * drift faster. Drift speeds go through the log-band speed law (`bandSpeed`), so the fastest star is only ~6.5x the
 * slowest and the field moves as one body instead of racing; the speeds are then scaled so the MEAN equals `drift`.
 *
 * params (spec): count | seed | twinkle (0..1) | drift (frame widths per second, signed: + moves right) | color
 */
export interface Star {
  x: number;
  y: number;
  depth: number;
  size: number;
  phase: number;
  rate: number;
  /** Drift speed, px/s (signed; the field wraps at the area's edge). */
  speed: number;
}

export function makeStars(seed: number, count: number, area: GenArea, meanDriftPxPerS: number): Star[] {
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
      // nominal speed grows with depth; the band keeps the whole field within one pace (6.5x from slowest to fastest)
      speed: bandSpeed(0.2 + depth * 119.8, { nominal: [0.2, 120], band: [1, 6.54] }),
    });
  }
  const mean = stars.reduce((sum, s) => sum + s.speed, 0) / Math.max(1, stars.length);
  const k = mean > 0 ? meanDriftPxPerS / mean : 0;
  for (const s of stars) s.speed *= k;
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

export const drawStarfield: Generator = ({ ctx, area, p, tMs }) => {
  const count = Math.round(num(p, 'count'));
  const seed = num(p, 'seed');
  const twinkle = num(p, 'twinkle');
  const color = str(p, 'color');
  const driftPx = num(p, 'drift') * area.w;
  const stars = memo(`stars:${seed}:${count}:${area.w}x${area.h}:${driftPx}`, () => makeStars(seed, count, area, driftPx));
  for (const s of stars) {
    const at = starAt(s, area, tMs, twinkle);
    ctx.fillStyle = rgba(color, at.alpha);
    if (s.size > 1.4) {
      ctx.beginPath();
      ctx.arc(at.x, at.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(at.x - s.size / 2, at.y - s.size / 2, s.size, s.size);
    }
  }
  // a few wide soft glints on the nearest stars, so the field has some depth
  const glints = Math.min(6, Math.floor(count / 70));
  for (let i = 0; i < glints; i += 1) {
    const s = stars[Math.floor(hash2(seed, i) * stars.length)]!;
    const at = starAt(s, area, tMs, twinkle);
    const g = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, 14 * s.depth + 4);
    g.addColorStop(0, rgba(color, 0.35 * at.alpha));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(at.x - 20, at.y - 20, 40, 40);
  }
};
