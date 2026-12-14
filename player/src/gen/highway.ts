import { HIGHWAY_BOLT, highwayBoltAt, highwayBoltLight, highwayMarks, type HighwayArc, type HighwayMarkings } from '@masia-media-lab/spec';
import { num, parseColor, str } from './params.ts';
import type { Ctx2D, Generator, Resolved } from './types.ts';

/**
 * The paint and the light of a highway seen in perspective, over a road picture placed in the frame: the picture's own pixels
 * ("road px") are `k` frame heights each, its left edge drifts from `left0` to `left1` over `spanMs`, its top is at `top`. The
 * geometry and the flight are the spec's (`highwayMarks`, `highwayBoltAt`), the same the film's traffic was sampled with.
 *
 * part "marks": the stop line, the lane arrows and the hollow give-way triangle of our side as matte pale paint, filled once (so
 * where shapes overlap the paint does not darken).
 *
 * part "bolt": the light of a ball that leaves the road at (fromX, fromY) at boltMs and is gone at boltEndMs: a fading trail along
 * the last 0.6 s of its flight, a flash as it takes off, a twinkle where it vanishes. The ball itself is a picture layer.
 */
export const drawHighway: Generator = ({ ctx, area, p, tMs }) => {
  const H = area.h;
  const k = num(p, 'k') * H;
  const u = Math.max(0, Math.min(1, tMs / Math.max(1, num(p, 'spanMs'))));
  const left = (num(p, 'left0') + (num(p, 'left1') - num(p, 'left0')) * u) * H;
  const top = num(p, 'top') * H;
  const at = (x: number, y: number): [number, number] => [left + x * k, top + y * k];
  if (str(p, 'part') === 'bolt') drawBolt(ctx, p, tMs, at, k, Math.max(area.w, area.h));
  else drawMarks(ctx, p, at);
};

type ToFrame = (x: number, y: number) => [number, number];

/** The generator's flat params as the spec's markings. */
export function markingsOf(p: Resolved): HighwayMarkings {
  return {
    focal: num(p, 'focal'), vanishY: num(p, 'vanishY'), laneK: num(p, 'laneK'),
    axis: { x0: num(p, 'axisX0'), k: num(p, 'axisK'), y0: num(p, 'axisY0') },
    stopMineY: num(p, 'stopY'), lineThickness: num(p, 'line'),
    arrowLength: num(p, 'arrowLength'), arrowFromLine: num(p, 'arrowFromLine'),
    yieldFromLine: num(p, 'yieldFromLine'), yieldSize: { w: num(p, 'yieldW'), l: num(p, 'yieldL') },
  };
}

function drawMarks(ctx: Ctx2D, p: Resolved, at: ToFrame): void {
  // one path, filled once (nonzero): every shape wound the same way, the holes the other way
  ctx.beginPath();
  for (const { points, hole } of highwayMarks(markingsOf(p))) {
    const pts = points.map(([x, y]) => at(x, y));
    const twice = pts.reduce((sum, [x, y], i) => { const [x2, y2] = pts[(i + 1) % pts.length]!; return sum + x * y2 - x2 * y; }, 0);
    const ordered = twice > 0 === !hole ? pts : [...pts].reverse();
    ordered.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  }
  const [r, g, b] = parseColor(str(p, 'color'));
  ctx.fillStyle = `rgba(${r},${g},${b},${num(p, 'alpha')})`;
  ctx.fill();
}

const TEAL: readonly [number, number, number] = [96, 236, 214];
const WHITE: readonly [number, number, number] = [255, 255, 255];
/** The trail: this many steps back, this many ms each. */
const TRAIL_STEPS = 18;
const TRAIL_STEP_MS = 34;

/** A soft round glow (a radial falloff) of `size` across, centred on (x, y). */
function glow(ctx: Ctx2D, [r, g, b]: readonly [number, number, number], x: number, y: number, size: number): void {
  const gr = ctx.createRadialGradient(x, y, 0, x, y, size / 2);
  for (const [o, a] of [[0, 0.7], [0.3, 0.62], [0.5, 0.26], [0.75, 0.07], [1, 0]] as const) gr.addColorStop(o, `rgba(${r},${g},${b},${a})`);
  ctx.fillStyle = gr;
  ctx.fillRect(x - size / 2, y - size / 2, size, size);
}

function drawBolt(ctx: Ctx2D, p: Resolved, t: number, at: ToFrame, k: number, longSide: number): void {
  const times = { boltMs: num(p, 'boltMs'), boltEndMs: num(p, 'boltEndMs'), resumeMs: num(p, 'resumeMs') };
  const arc: HighwayArc = { target: { x: num(p, 'targetX'), y: num(p, 'targetY') }, control: { dx: num(p, 'controlDX'), dy: num(p, 'controlDY') }, burst: HIGHWAY_BOLT.burst };
  const from = { x: num(p, 'fromX'), y: num(p, 'fromY') };
  const flight = (tt: number) => ({ ...highwayBoltAt(from, times, tt, arc), flying: tt >= times.boltMs });
  const now = flight(t);
  const { flash, twinkle } = highwayBoltLight(times, t);
  if (!(now.flying && now.e > 0) && twinkle <= 0 && !(flight(t - 600).e > 0)) return;
  // the ball's size at take-off, frame px: the trail and the flash scale with it
  const ballPx = num(p, 'ball') * k;
  const base = ctx.globalAlpha;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  const pts = Array.from({ length: TRAIL_STEPS + 1 }, (_, j) => flight(t - j * TRAIL_STEP_MS)).filter((s) => s.flying);
  for (let j = 1; j < pts.length; j += 1) {
    const s0 = pts[j - 1]!, s1 = pts[j]!;
    const [x0, y0] = at(s0.x, s0.y), [x1, y1] = at(s1.x, s1.y);
    if (Math.hypot(x1 - x0, y1 - y0) < 1e-6) continue;
    const fade = 1 - j / (TRAIL_STEPS + 1);
    const w0 = Math.max(1.2, ballPx * 0.42 * Math.max(0.12, s1.depthScale));
    ctx.globalAlpha = base * 0.75 * fade;
    ctx.strokeStyle = `rgba(${TEAL.join(',')},1)`;
    ctx.lineWidth = w0 * 1.8;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.strokeStyle = 'rgba(240,255,252,1)';
    ctx.lineWidth = w0 * 0.6;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }
  const [X, Y] = at(now.x, now.y);
  if (flash > 0) {
    const fs = ballPx * (1.5 + 1.5 * flash);
    ctx.globalAlpha = base * 0.8 * flash;
    glow(ctx, TEAL, X, Y, fs);
    glow(ctx, WHITE, X, Y, fs / 2);
  }
  if (twinkle > 0) {
    const R = longSide * 0.022 * twinkle;
    ctx.globalAlpha = base * twinkle;
    glow(ctx, WHITE, X, Y, R);
    ctx.strokeStyle = 'rgba(235,255,250,0.95)';
    ctx.lineWidth = Math.max(1, R * 0.06);
    ctx.beginPath(); ctx.moveTo(X - R, Y); ctx.lineTo(X + R, Y); ctx.moveTo(X, Y - R); ctx.lineTo(X, Y + R); ctx.stroke();
    ctx.lineWidth = Math.max(0.8, R * 0.035);
    ctx.beginPath();
    ctx.moveTo(X - R * 0.45, Y - R * 0.45); ctx.lineTo(X + R * 0.45, Y + R * 0.45);
    ctx.moveTo(X + R * 0.45, Y - R * 0.45); ctx.lineTo(X - R * 0.45, Y + R * 0.45);
    ctx.stroke();
  }
  ctx.restore();
}
