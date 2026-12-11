import { bandSpeed } from '../time/slowmo.ts';
import { memo } from './memo.ts';
import { mulberry32 } from './prng.ts';
import { num, rgba, str } from './params.ts';
import type { GenArea, Generator } from './types.ts';

/**
 * Traffic: dots moving along parallel lanes, each lane at its own speed and direction. A dot's x is
 * (phase + dir * speed * t) wrapped over the drawn width, so position is a pure function of time.
 * Lane speeds go through the log-band law (slow side lanes and a fast one stay within one pace) and are scaled so the
 * mean over the dots equals `speed`.
 *
 * params (spec): count (dots) | lanes | seed | speed (frame widths per second, mean) | radius (fraction of frame height)
 * | color | top | bottom (the band the lanes fill, fractions of frame height)
 */
export interface Lane {
  /** Lane centre line, design px. */
  y: number;
  /** +1 right, -1 left. */
  dir: number;
  /** Speed, px/s (always positive). */
  speed: number;
}

export interface Dot {
  lane: number;
  /** Start position along the drawn width, 0..1. */
  phase: number;
}

export interface Traffic {
  lanes: Lane[];
  dots: Dot[];
}

export function makeTraffic(seed: number, count: number, laneCount: number, area: GenArea, top: number, bottom: number, meanPxPerS: number): Traffic {
  const rng = mulberry32(seed);
  const y0 = Math.min(top, bottom) * area.h;
  const y1 = Math.max(top, bottom) * area.h;
  const lanes: Lane[] = [];
  for (let i = 0; i < laneCount; i += 1) {
    const y = laneCount === 1 ? (y0 + y1) / 2 : y0 + ((y1 - y0) * i) / (laneCount - 1);
    // alternate directions with a seeded flip, so a lane pair is not always head-on
    const dir = (i + (rng() < 0.3 ? 1 : 0)) % 2 === 0 ? 1 : -1;
    lanes.push({ y, dir, speed: bandSpeed(5 + rng() * 115, { nominal: [5, 120], band: [1, 6.54] }) });
  }
  const dots: Dot[] = [];
  for (let i = 0; i < count; i += 1) dots.push({ lane: Math.floor(rng() * laneCount), phase: rng() });
  const mean = dots.length ? dots.reduce((sum, d) => sum + lanes[d.lane]!.speed, 0) / dots.length : 0;
  const k = mean > 0 ? meanPxPerS / mean : 0;
  for (const l of lanes) l.speed *= k;
  return { lanes, dots };
}

/** The x of a dot at `tMs`, wrapped over [x0, x1). */
export function dotX(dot: Dot, lane: Lane, area: GenArea, tMs: number): number {
  const w = area.x1 - area.x0;
  return area.x0 + ((((dot.phase * w + lane.dir * lane.speed * (tMs / 1000)) % w) + w) % w);
}

export const drawTraffic: Generator = ({ ctx, area, p, tMs }) => {
  const count = Math.round(num(p, 'count'));
  const laneCount = Math.max(1, Math.round(num(p, 'lanes')));
  const seed = num(p, 'seed');
  const top = num(p, 'top');
  const bottom = num(p, 'bottom');
  const speedPx = num(p, 'speed') * area.w;
  const radius = Math.max(0.5, num(p, 'radius') * area.h);
  const color = str(p, 'color');
  const tr = memo(`traffic:${seed}:${count}:${laneCount}:${top}:${bottom}:${speedPx}:${area.w}x${area.h}`, () =>
    makeTraffic(seed, count, laneCount, area, top, bottom, speedPx),
  );
  const tail = 4;
  for (const dot of tr.dots) {
    const lane = tr.lanes[dot.lane]!;
    const x = dotX(dot, lane, area, tMs);
    // a glow, a short tail behind the dot, then the dot
    ctx.fillStyle = rgba(color, 0.16);
    ctx.beginPath();
    ctx.arc(x, lane.y, radius * 3, 0, Math.PI * 2);
    ctx.fill();
    for (let k = tail; k >= 1; k -= 1) {
      ctx.fillStyle = rgba(color, (1 - k / (tail + 1)) * 0.5);
      ctx.beginPath();
      ctx.arc(x - lane.dir * k * radius * 1.8, lane.y, radius * (1 - k * 0.12), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = rgba(color, 0.95);
    ctx.beginPath();
    ctx.arc(x, lane.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
};
