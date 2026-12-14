/**
 * A highway seen in perspective, and the traffic on it: the jam at a left turn the lore film plays in its second scene.
 *
 * The geometry and the law live here, once: `spec/scripts/import-published.mjs` samples the traffic into image layers, and the
 * player's `highway` generator paints the road marks and the light of the bolt from the same functions.
 *
 * The story, as the film tells it: traffic flows up both lanes of our side and comes down both oncoming lanes; Masia (the silver
 * ball, sprite 0) rolls up her left lane to the stop line by the end of the first sentence and waits to turn left. The oncoming
 * lanes never yield: ships come down them in small batches of uneven spacing, each at its own constant speed. In a couple of
 * longer gaps she eases forward and brakes again as the next batch comes into sight, flinching back a hair as it rushes past. At
 * the start of the third sentence she gives up on the turn and bolts off the road, up and away into the sky.
 *
 * Units: a road picture's own pixels ("road px"). Distances along a lane are in lane widths (px over the lane's width there), so a
 * steady speed slows on screen towards the horizon and every ball is the same size in lane widths. The others on our side follow
 * one another with the intelligent driver model on rings (a lane plus an unseen run-in and run-out), each with a seeded wish for
 * speed (`chaos`). Everything is seeded (mulberry32) and nothing reads a clock: the same numbers give the same traffic.
 */

export type HighwayPoint = readonly [x: number, y: number, w: number];
export interface HighwayLane {
  /** The lane's centre in travel direction: [x, y, lane width] in road px. */
  points: readonly HighwayPoint[];
  /** Where a ball waiting on this lane stands (road px). */
  stop?: readonly [number, number];
}
export type HighwayLaneId = 'mineLeft' | 'mineRight' | 'oncomingInner' | 'oncomingOuter' | 'exit';
export type HighwayLanes = Record<HighwayLaneId, HighwayLane>;

/** The painted marks' perspective: a lane width at depth Z (lane widths) is focal / Z px, at row vanishY + (focal / Z) / laneK. */
export interface HighwayMarkings {
  focal: number;
  vanishY: number;
  laneK: number;
  /** The road's centre line: x = x0 + k * (y0 - y). */
  axis: { x0: number; k: number; y0: number };
  /** The stop line's row on our side (px) and its thickness (lane widths). */
  stopMineY: number;
  lineThickness: number;
  /** Lane arrows: length, and their tails this far before the line (lane widths). */
  arrowLength: number;
  arrowFromLine: number;
  /** The give-way triangle: its apex this far before the line, its size (lane widths). */
  yieldFromLine: number;
  yieldSize: { w: number; l: number };
}

/** What the film's shots document gives for the traffic (`play`), plus how many pictures the other ships have. */
export interface HighwayPlay {
  preset: string;
  seed: number;
  count: number;
  /** The three sentences the scene is told over, ms. */
  spanMs: readonly number[];
  chaos?: number;
  masiaScale?: number;
  batch?: readonly [number, number];
  creeps?: number;
  finale?: string;
  otherSprites?: number;
}

/** A ball's diameter in lane widths. */
export const HIGHWAY_BALL = 0.45;
/** Her ball is this much bigger than the others when the play does not say (`HighwayPlay.masiaScale`). */
export const HIGHWAY_MASIA_SCALE = 1.12;
/** The bolt, in road px: a quadratic arc from where she stands, bent by the control offset, to the target in the sky; the burst is the share of the flight in which her speed jumps to its peak. */
export const HIGHWAY_BOLT = { target: { x: 1390, y: 120 }, control: { dx: -60, dy: -300 }, burst: 0.05 } as const;

const COUNT: readonly [number, number] = [12, 36];
const BATCH_RANGE: readonly [number, number] = [2, 8];
const CREEPS_RANGE: readonly [number, number] = [1, 4];
const MASIA_SCALE_RANGE: readonly [number, number] = [0.5, 1.5];
/** Where the jam's moments fall: [sentence, fraction of it]. She is at her line at 0.8 of the first; she bolts at 0.15 of the third. */
const MOMENTS = { arrive: [0, 0.8], bolt: [2, 0.15], boltEnd: [2, 0.47], resume: [2, 0.62] } as const;

// her creeps (ms, lane widths)
const ACCEL_MS = 650;
const BRAKE_MS = 450;
const ROLL_MS = 520;
const SEE_MS = 1050;
const REACT: readonly [number, number] = [300, 450];
const CREEP_V_MAX = 0.0008;
const GAP_CREEP: readonly [number, number] = [1500, 2000];
const GAP_SHORT: readonly [number, number] = [280, 800];
const HEADWAY_MS: readonly [number, number] = [40, 240];
// the oncoming ships: lane widths per ms, their spread by lane and by ship, the least room between two in a lane
const V_ONCOMING = 0.00205;
const V_LANE: readonly [number, number] = [0.9, 1.18];
const V_SHIP = 0.05;
const SAME_LANE_GAP = 0.85;
const JAM_SALT = 0x2c1b3c6d;
const CONFLICT_HALF = 0.55;
const ROLL: readonly [number, number] = [0.025, 0.055];
const REACH: Readonly<Record<number, readonly number[]>> = { 1: [1], 2: [0.55, 1], 3: [0.4, 0.72, 1], 4: [0.3, 0.55, 0.8, 1] };

// the followers on our side (lane widths per scene, the scene being 1)
const STEPS = 1200;
const V0 = 22;
const A_MAX = 140;
const B_COMF = 150;
const GAP0 = 0.35;
const HEADWAY = 0.01;
const RUN_IN_MINE_LEFT = 6;
const RUN_IN = 1.5;
const RUN_OUT = 1.5;
const QUEUE_MARGIN = 0.22;
const BRAKE = 0.15;
const RIGHT_GAPS = 0.5;
const CHAOS_SALT = 0x5bd1e995;
const CHAOS_CRUISE = 0.3;
/** Her route through the junction after her line: [fraction of the way to the exit lane's start, across in lane widths]. */
const ROUTE = { s3: [0.43, 0.32], s4: [0.57, 0.18], t1: [0.72, -0.1], t2: [0.83, -0.75], t3: [0.94, -1.4] } as const;

/** mulberry32: a 32-bit seeded generator of numbers in [0, 1) (the player's generators use the same one; the spec cannot import theirs). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth = (v: number): number => { const x = clamp01(v); return x * x * (3 - 2 * x); };
const pmod = (v: number, m: number): number => ((v % m) + m) % m;
/** ∫₀ˣ smoothstep: an eased start in closed form (past 1, the steady part). */
const smoothInt = (x: number): number => (x <= 0 ? 0 : x < 1 ? x * x * x - (x * x * x * x) / 2 : 0.5 + (x - 1));
const window01 = (u: number, a: number, b: number): number => (u <= a || u >= b ? 0 : Math.sin(Math.PI * ((u - a) / (b - a))));
const at = <T>(arr: readonly T[], i: number): T => arr[i] as T;

interface LaneTable {
  pts: readonly HighwayPoint[];
  /** Arc length (lane widths) at each point. */
  cum: number[];
  length: number;
  /** Where the lane's stop point projects onto it, or null. */
  stopS: number | null;
}

function laneTable(lane: HighwayLane): LaneTable {
  const pts = lane.points;
  if (pts.length < 2) throw new Error('highway: a lane needs at least 2 points');
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) {
    const a = at(pts, i - 1), b = at(pts, i);
    cum.push(at(cum, i - 1) + Math.hypot(b[0] - a[0], b[1] - a[1]) / ((a[2] + b[2]) / 2));
  }
  const length = at(cum, cum.length - 1);
  let stopS: number | null = null;
  if (lane.stop) {
    const [sx, sy] = lane.stop;
    let best = Infinity;
    for (let i = 1; i < pts.length; i += 1) {
      const a = at(pts, i - 1), b = at(pts, i);
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy || 1;
      const f = Math.max(0, Math.min(1, ((sx - a[0]) * dx + (sy - a[1]) * dy) / l2));
      const d = Math.hypot(a[0] + f * dx - sx, a[1] + f * dy - sy);
      if (d < best) { best = d; stopS = at(cum, i - 1) + f * (at(cum, i) - at(cum, i - 1)); }
    }
  }
  return { pts, cum, length, stopS };
}

interface LanePoint { x: number; y: number; w: number; tx: number; ty: number }

/** The point at arc length s (held at the ends), its lane width and the unit direction of travel there. */
function laneAt(t: LaneTable, s: number): LanePoint {
  const c = Math.max(0, Math.min(t.length, s));
  let i = 1;
  while (i < t.cum.length - 1 && at(t.cum, i) < c) i += 1;
  const a = at(t.pts, i - 1), b = at(t.pts, i);
  const seg = at(t.cum, i) - at(t.cum, i - 1) || 1;
  const f = (c - at(t.cum, i - 1)) / seg;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { x: a[0] + f * (b[0] - a[0]), y: a[1] + f * (b[1] - a[1]), w: a[2] + f * (b[2] - a[2]), tx: (b[0] - a[0]) / len, ty: (b[1] - a[1]) / len };
}

/** Where a lane crosses the row y: its x and width (the nearer end when it does not). */
function laneAtY(t: LaneTable, y: number): { x: number; w: number } {
  const p = t.pts;
  for (let i = 1; i < p.length; i += 1) {
    const a = at(p, i - 1), b = at(p, i);
    if ((a[1] - y) * (b[1] - y) <= 0 && a[1] !== b[1]) {
      const f = (y - a[1]) / (b[1] - a[1]);
      return { x: a[0] + f * (b[0] - a[0]), w: a[2] + f * (b[2] - a[2]) };
    }
  }
  const first = at(p, 0), last = at(p, p.length - 1);
  const e = Math.abs(first[1] - y) < Math.abs(last[1] - y) ? first : last;
  return { x: e[0], w: e[2] };
}

/** The arc length where a lane crosses the row y (0 when it does not). */
function laneSAtY(t: LaneTable, y: number): number {
  for (let i = 1; i < t.pts.length; i += 1) {
    const a = at(t.pts, i - 1), b = at(t.pts, i);
    if ((a[1] - y) * (b[1] - y) <= 0 && a[1] !== b[1]) return at(t.cum, i - 1) + ((y - a[1]) / (b[1] - a[1])) * (at(t.cum, i) - at(t.cum, i - 1));
  }
  return 0;
}

/** A smooth curve through ctrl[1] .. ctrl[n-2] (centripetal Catmull-Rom: no loops, no overshoot); the end points only set the tangents. */
function catmullRom(ctrl: readonly HighwayPoint[], perSeg: number): HighwayPoint[] {
  const out: HighwayPoint[] = [];
  const knot = (a: HighwayPoint, b: HighwayPoint): number => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  const mix = (a: HighwayPoint, b: HighwayPoint, ta: number, tb: number, t: number): HighwayPoint => {
    const f = (t - ta) / (tb - ta);
    return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])];
  };
  for (let i = 1; i < ctrl.length - 2; i += 1) {
    const p0 = at(ctrl, i - 1), p1 = at(ctrl, i), p2 = at(ctrl, i + 1), p3 = at(ctrl, i + 2);
    const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
    for (let k = 0; k < perSeg; k += 1) {
      const t = t1 + (k / perSeg) * (t2 - t1);
      const a1 = mix(p0, p1, t0, t1, t), a2 = mix(p1, p2, t1, t2, t), a3 = mix(p2, p3, t2, t3, t);
      const b1 = mix(a1, a2, t0, t2, t), b2 = mix(a2, a3, t1, t3, t);
      const c = mix(b1, b2, t1, t2, t);
      out.push([c[0], c[1], Math.max(1, c[2])]);
    }
  }
  out.push(at(ctrl, ctrl.length - 2));
  return out;
}

// ── the painted marks ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Depth (lane widths) of the road row y. */
export const highwayDepthAt = (m: Pick<HighwayMarkings, 'focal' | 'vanishY' | 'laneK'>, y: number): number => m.focal / (m.laneK * (y - m.vanishY));

/** A point on the ground (X across in lane widths from the road's centre line, Z deep in lane widths) as road px. */
export function highwayGround(m: Pick<HighwayMarkings, 'focal' | 'vanishY' | 'laneK' | 'axis'>, X: number, Z: number): [number, number] {
  const w = m.focal / Z;
  const y = m.vanishY + w / m.laneK;
  return [m.axis.x0 + m.axis.k * (m.axis.y0 - y) + X * w, y];
}

/**
 * Our side's marks as polygons in road px: the stop line across the left lane, a straight arrow on each of our two lanes (the left
 * one with a branch bending left, ending in a head), and the give-way triangle before them, its centre cut out (`hole`).
 */
export function highwayMarks(m: HighwayMarkings): { points: [number, number][]; hole: boolean }[] {
  const Z0 = highwayDepthAt(m, m.stopMineY);
  // a: along the travel (deeper is further), b: to the left; lane widths
  const P = (X: number, a: number, b: number): [number, number] => highwayGround(m, X - b, Z0 + a);
  const out: { points: [number, number][]; hole: boolean }[] = [];
  const add = (points: [number, number][], hole = false) => out.push({ points, hole });
  const t = m.lineThickness / 2;
  add([highwayGround(m, 0.08, Z0 - t), highwayGround(m, 0.97, Z0 - t), highwayGround(m, 0.97, Z0 + t), highwayGround(m, 0.08, Z0 + t)]);
  const L = m.arrowLength, a0 = -m.arrowFromLine, sw = 0.065, hw = 0.21, head = 0.5;
  for (const X of [0.5, 1.5]) add([P(X, a0, sw), P(X, a0 + L - head, sw), P(X, a0 + L - head, hw), P(X, a0 + L, 0), P(X, a0 + L - head, -hw), P(X, a0 + L - head, -sw), P(X, a0, -sw)]);
  const X = 0.5, n = 12, R = 0.34;
  const bend = (i: number): [number, number, number] => { const ang = (i / n) * (Math.PI / 2); return [a0 + 0.42 + R * Math.sin(ang), R * (1 - Math.cos(ang)), ang]; };
  const band: [number, number][] = [];
  for (let i = 0; i <= n; i += 1) { const [a, b, ang] = bend(i); band.push(P(X, a - sw * Math.sin(ang), b + sw * Math.cos(ang))); }
  for (let i = n; i >= 0; i -= 1) { const [a, b, ang] = bend(i); band.push(P(X, a + sw * Math.sin(ang), b - sw * Math.cos(ang))); }
  add(band);
  const [ea, eb] = bend(n);
  add([P(X, ea - hw, eb), P(X, ea, eb + head * 0.62), P(X, ea + hw, eb)]);
  const { w: yw, l: yl } = m.yieldSize, y0 = -m.yieldFromLine;
  add([P(X, y0, 0), P(X, y0 + yl, yw / 2), P(X, y0 + yl, -yw / 2)]);
  const k = 0.5, ac = y0 + (2 / 3) * yl;
  add([P(X, ac + (y0 - ac) * k, 0), P(X, ac + (y0 + yl - ac) * k, (yw / 2) * k), P(X, ac + (y0 + yl - ac) * k, (-yw / 2) * k)], true);
  return out;
}

/** Where a ball's centre halts so its front edge stops `clearance` px short of a line across its lane at row lineY. */
function stopBeforeLine(lane: HighwayLane, lineY: number, diameter: number, clearance = 3): [number, number] {
  const t = laneTable(lane);
  const s = laneSAtY(t, lineY);
  const p = laneAt(t, s);
  const q = laneAt(t, s - diameter / 2 - clearance / p.w);
  return [q.x, q.y];
}

/** The lanes with her stop point where the painted stop line says: her front edge 3 px short of its near edge. */
export function highwayWithStopLine(lanes: HighwayLanes, m: HighwayMarkings, masiaScale: number): HighwayLanes {
  const half = (y: number) => (m.lineThickness / 2) * (m.focal / (m.laneK * highwayDepthAt(m, y) ** 2));
  return { ...lanes, mineLeft: { ...lanes.mineLeft, stop: stopBeforeLine(lanes.mineLeft, m.stopMineY + half(m.stopMineY), HIGHWAY_BALL * masiaScale) } };
}

// ── the bolt ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface HighwayBoltTimes { boltMs: number; boltEndMs: number }
export interface HighwayArc { target: { x: number; y: number }; control: { dx: number; dy: number }; burst: number }

/**
 * Her flight at time t (ms): where she is (road px), how far along (e: 0 on the road, 1 gone), how big she still looks (1 to 0) and
 * the flight's own clock tau (0 at take-off, 1 gone; not held, so the twinkle after it can read it).
 */
export function highwayBoltAt(from: { x: number; y: number }, b: HighwayBoltTimes, t: number, arc: HighwayArc = HIGHWAY_BOLT): { x: number; y: number; e: number; depthScale: number; tau: number } {
  const tau = (t - b.boltMs) / Math.max(1e-9, b.boltEndMs - b.boltMs);
  const c = clamp01(tau);
  const e = (1 - (1 - c) ** 2) * smooth(c / arc.burst);
  const cx = from.x + arc.control.dx, cy = from.y + arc.control.dy;
  return {
    x: (1 - e) ** 2 * from.x + 2 * e * (1 - e) * cx + e * e * arc.target.x,
    y: (1 - e) ** 2 * from.y + 2 * e * (1 - e) * cy + e * e * arc.target.y,
    e, depthScale: (1 - e) / (1 + 2 * e), tau,
  };
}

/** The take-off flash (in the first 0.16 of the flight) and the twinkle where she vanishes (from 0.82 to halfway to `resumeMs`), 0 to 1. */
export function highwayBoltLight(b: HighwayBoltTimes & { resumeMs: number }, t: number): { flash: number; twinkle: number } {
  const span = Math.max(1e-9, b.boltEndMs - b.boltMs);
  const tau = (t - b.boltMs) / span;
  return { flash: window01(tau, 0, 0.16), twinkle: window01(tau, 0.82, 1 + 0.5 * ((b.resumeMs - b.boltEndMs) / span)) };
}

// ── the jam ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

type OncomingId = 'oncomingInner' | 'oncomingOuter';
type RingId = Exclude<HighwayLaneId, 'exit'>;

interface Creep { t0: number; vc: number; tb: number; vb: number; ts: number; tr: number; roll: number }
interface Ship { id: string; lane: OncomingId; sprite: number; tcMs: number; v: number }

/** The jam's plan: when she reaches her line, when she bolts, the oncoming ships (each passing the conflict point at `tcMs`) and her creeps. */
export interface HighwayJam {
  durationMs: number;
  arriveMs: number;
  boltMs: number;
  conflictS: Record<OncomingId, number>;
  batches: readonly { from: number; to: number; ships: number }[];
  ships: readonly Ship[];
  creeps: readonly Creep[];
}

const atSentence = (spanMs: readonly number[], [i, f]: readonly [number, number]): number => spanMs.slice(0, i).reduce((a, b) => a + b, 0) + f * at(spanMs, i);

/** Step through the others' pictures by 7, or by the first of 5, 11, 13 that shares no factor with their count. */
function spriteStride(n: number): number {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  return [7, 5, 11, 13].find((k) => gcd(k, n) === 1) ?? 1;
}

/** Her movement after her line in one creep (lane widths at ms t): an eased start, a soft brake, a small flinch back. */
function creepAt(c: Creep, t: number): number {
  if (t <= c.t0) return 0;
  let d = c.vc * ACCEL_MS * smoothInt((Math.min(t, c.tb) - c.t0) / ACCEL_MS);
  if (t > c.tb) { const y = Math.min(1, (t - c.tb) / BRAKE_MS); d += c.vb * BRAKE_MS * (y - smoothInt(y)); }
  if (t > c.tr) { const z = Math.min(1, (t - c.tr) / ROLL_MS); d -= c.roll * (z - Math.sin(2 * Math.PI * z) / (2 * Math.PI)); }
  return d;
}

/**
 * The oncoming batches and her creeps, laid out against the sentences. Ships are placed in time order; one that would close on
 * the ship ahead in its lane anywhere on the lane gets a speed that keeps the room, so no oncoming ship ever brakes.
 */
function planJam(o: {
  seed: number; durationMs: number; spanMs: readonly number[]; batch: readonly [number, number]; creeps: number; finale: string;
  lanes: Record<OncomingId, LaneTable>; conflictY: number; otherSprites: number; sH: number; s4: number;
}): HighwayJam {
  const T = o.durationMs;
  const rnd = mulberry32((o.seed ^ JAM_SALT) >>> 0);
  const R = ([a, b]: readonly [number, number]): number => a + (b - a) * rnd();
  const arriveMs = atSentence(o.spanMs, MOMENTS.arrive);
  const boltMs = o.finale === 'bolt' ? atSentence(o.spanMs, MOMENTS.bolt) : Infinity;
  const ids: readonly OncomingId[] = ['oncomingInner', 'oncomingOuter'];
  const conflictS = { oncomingInner: laneSAtY(o.lanes.oncomingInner, o.conflictY), oncomingOuter: laneSAtY(o.lanes.oncomingOuter, o.conflictY) };
  const half = CONFLICT_HALF;
  const ships: Ship[] = [];
  const batches: { from: number; to: number; ships: number }[] = [];
  const last: Record<OncomingId, { tc: number; v: number } | null> = { oncomingInner: null, oncomingOuter: null };
  const spriteNo: Record<OncomingId, number> = { oncomingInner: 0, oncomingOuter: 3 };
  const stride = spriteStride(o.otherSprites);
  const [bMin, bMax] = o.batch;

  const fit = (lane: OncomingId, tcWish: number, vWish: number): { tc: number; v: number } => {
    const prev = last[lane];
    if (!prev) return { tc: tcWish, v: vWish };
    const sc = conflictS[lane];
    const P = o.lanes[lane].length + 0.6 - sc, Q = sc + 0.6;
    const ai = 1 / prev.v, g = SAME_LANE_GAP, h = tcWish - prev.tc;
    if (h < g * ai) return { tc: prev.tc + g * ai * (1 + 1e-9), v: prev.v };
    const aLo = ai + (g * ai - h) / P, aHi = ai + (h - g * ai) / Q;
    return { tc: tcWish, v: 1 / Math.max(aLo, Math.min(aHi, 1 / vWish)) };
  };
  const placeBatch = (entryMs: number, nMax = bMax): { from: number; to: number } => {
    const n = bMin + Math.floor(rnd() * (Math.max(bMin, nMax) - bMin + 1));
    const laneV = { oncomingInner: V_ONCOMING * R(V_LANE), oncomingOuter: V_ONCOMING * R(V_LANE) };
    let lane: OncomingId = rnd() < 0.6 ? 'oncomingInner' : 'oncomingOuter';
    let tcFront = 0, offset = 0, from = Infinity, to = -Infinity;
    for (let k = 0; k < n; k += 1) {
      if (k > 0) {
        if (rnd() < 0.72) lane = lane === 'oncomingInner' ? 'oncomingOuter' : 'oncomingInner';
        offset += R(HEADWAY_MS);
      }
      const vWish = laneV[lane] * (1 + V_SHIP * (2 * rnd() - 1));
      if (k === 0) tcFront = entryMs + half / vWish;
      const { tc, v } = fit(lane, tcFront + offset, vWish);
      if (k === 0) tcFront = tc;
      else offset = tc - tcFront;
      last[lane] = { tc, v };
      const no = spriteNo[lane]++;
      ships.push({ id: `${lane === 'oncomingInner' ? 'in' : 'out'}-${no}`, lane, sprite: 1 + ((no * stride + o.seed + (lane === 'oncomingOuter' ? 3 : 0)) % o.otherSprites), tcMs: tc, v });
      from = Math.min(from, tc - half / v);
      to = Math.max(to, tc + half / v);
    }
    batches.push({ from, to, ships: n });
    return { from, to };
  };

  // the flow covers every ship that is on the drawn lanes at any moment of the scene
  const vMin = V_ONCOMING * V_LANE[0] * (1 - V_SHIP) * 0.9;
  const tStart = -Math.max(...ids.map((id) => o.lanes[id].length - conflictS[id])) / vMin - 500;
  const tEnd = T + Math.max(...ids.map((id) => conflictS[id])) / vMin + 500;
  const avgBatch = ((bMin + bMax) / 2 - 1) * ((HEADWAY_MS[0] + HEADWAY_MS[1]) / 2) + (2 * half) / V_ONCOMING;

  // before she reaches her line: batches with short gaps, the last passing as she arrives
  let now = tStart;
  let b = placeBatch(now);
  const b0At = arriveMs - 350;
  while (b.to + GAP_SHORT[1] + avgBatch < b0At) b = placeBatch(b.to + R(GAP_SHORT) * (rnd() < 0.3 ? 1.7 : 1));
  b = placeBatch(Math.max(b.to + GAP_SHORT[0], b0At));
  now = b.to;

  // the longer gaps she tries, before the bolt (a short gap and a batch between them when there is room)
  const limit = o.finale === 'bolt' ? boltMs - 700 : T - 900;
  const gaps: [number, number][] = [];
  const want = Math.max(CREEPS_RANGE[0], Math.min(CREEPS_RANGE[1], Math.round(o.creeps)));
  for (let k = 0; k < want; k += 1) {
    const left = want - k;
    const spare = limit - now - left * GAP_CREEP[0] - (left - 1) * avgBatch;
    if (spare > GAP_SHORT[1] + avgBatch + 200 && rnd() < 0.75) now = placeBatch(now + R(GAP_SHORT)).to;
    const fair = (limit - now - (left - 1) * avgBatch) / left;
    const g = Math.max(GAP_CREEP[0], Math.min(GAP_CREEP[1], fair * (0.86 + 0.14 * rnd())));
    if (now + g > limit) break;
    const nb = placeBatch(now + g, k < want - 1 ? Math.ceil((bMin + bMax) / 2) : bMax);
    gaps.push([now, nb.from]);
    now = nb.to;
  }
  // after: short gaps only, until the lanes are covered to the end
  while (now < tEnd) now = placeBatch(now + R(GAP_SHORT)).to;

  const reach = REACH[gaps.length] ?? [];
  const creeps: Creep[] = [];
  let cur = o.sH, free = arriveMs + 300;
  gaps.forEach(([e, a], k) => {
    const t0 = Math.max(e + R(REACT), free);
    const tb = a - SEE_MS + R(REACT);
    const roll = R(ROLL);
    const rollAt = rnd();
    if (tb - t0 < 120) return;
    const x = (tb - t0) / ACCEL_MS, sb = smooth(Math.min(1, x));
    const shape = ACCEL_MS * smoothInt(x) + (sb * BRAKE_MS) / 2;
    const wantS = o.sH + (o.s4 - o.sH) * at(reach, k) - cur;
    const vc = Math.min(CREEP_V_MAX, Math.max(0, wantS) / shape);
    const ts = tb + BRAKE_MS;
    const tr = Math.max(ts + 40, a - 60 + 120 * rollAt);
    creeps.push({ t0, vc, tb, vb: vc * sb, ts, tr, roll });
    cur += vc * shape - roll;
    free = tr + ROLL_MS + 60;
  });
  return { durationMs: T, arriveMs, boltMs, conflictS, batches, ships, creeps };
}

/** The intelligent driver model: the acceleration wished at speed v, wishing v0, with a leader `gap` ahead closing at dv. */
function idm(v: number, v0: number, gap: number, dv: number): number {
  const free = 1 - (v / v0) ** 4;
  if (!Number.isFinite(gap)) return A_MAX * free;
  const sStar = GAP0 + Math.max(0, v * HEADWAY + (v * dv) / (2 * Math.sqrt(A_MAX * B_COMF)));
  return A_MAX * (free - (sStar / Math.max(gap, 1e-3)) ** 2);
}

interface Drive { cruise: number; waves: readonly (readonly [number, number, number])[]; events: readonly (readonly [number, number, number])[] }

/** A follower's wish for speed under chaos: its own cruise, two slow waves and now and then a soft slow-down or surge. */
function chaosDrive(rnd: () => number, chaos: number): Drive {
  const cruise = 1 + chaos * CHAOS_CRUISE * (2 * rnd() - 1);
  const waves = [
    [chaos * (0.05 + 0.04 * rnd()), 1.1 + 1.6 * rnd(), 2 * Math.PI * rnd()],
    [chaos * (0.03 + 0.03 * rnd()), 3 + 2.5 * rnd(), 2 * Math.PI * rnd()],
  ] as const;
  const events: (readonly [number, number, number])[] = [];
  for (const [k, p] of [0.75, 0.3].entries()) {
    const roll = rnd(), u0 = 0.02 + 0.84 * rnd(), width = 0.1 + 0.1 * rnd(), kind = rnd(), size = rnd();
    if (roll >= p * chaos) continue;
    events.push([u0, width, k === 0 && kind < 0.66 ? -(0.3 + 0.2 * size) : 0.2 + 0.18 * size]);
  }
  return { cruise, waves, events };
}
function chaosWish(d: Drive, u: number): number {
  let m = 1;
  for (const [amp, f, ph] of d.waves) m += amp * Math.sin(2 * Math.PI * f * u + ph);
  for (const [u0, w, amp] of d.events) { const x = (u - u0) / w; if (x > 0 && x < 1) m += amp * Math.sin(Math.PI * x) ** 2; }
  return d.cruise * Math.max(0.05, m);
}

/** Starting places on a ring, walking back from `lead`: a few tight clusters, mostly ordinary gaps, a couple of long ones. */
function spreadOnRing(rnd: () => number, n: number, lead: number, ringLength: number, gapScale = 1): number[] {
  const minGap = HIGHWAY_BALL + GAP0 + 0.12;
  const gaps: number[] = [];
  for (let k = 0; k < n; k += 1) {
    const r = rnd();
    gaps.push(r < 0.25 ? minGap + rnd() * 0.3 : (r < 0.8 ? 1.5 + rnd() * 1.8 : 3.8 + rnd() * 2.4) * gapScale);
  }
  const total = gaps.slice(1).reduce((a, b) => a + b, 0);
  const room = ringLength - minGap;
  const k = total > room ? room / total : 1;
  const out = [lead];
  for (let i = 1; i < n; i += 1) out.push(at(out, i - 1) - Math.max(minGap, at(gaps, i) * k));
  return out;
}

/** The highway worked out for one `play`: read it with `highwayAt`. */
export interface Highway {
  durationMs: number;
  masiaScale: number;
  /** Her moments, as fractions of the scene. */
  beats: { arrive: number; bolt: number; boltEnd: number; resume: number };
  jam: HighwayJam;
  /** Her route: her lane to her line, then the curve through the junction. */
  path: LaneTable;
  /** Her line on her route, and her arc length on it at scene fraction u. */
  sH: number;
  masiaS: (u: number) => number;
  lanes: Record<HighwayLaneId, LaneTable>;
  ring: Record<RingId, { runIn: number; length: number }>;
  actors: readonly { id: string; lane: RingId; sprite: number; s: Float64Array }[];
}

/**
 * The highway for a `play` (the shots document's numbers) on `lanes` (with her stop point: `highwayWithStopLine`). Only the jam at
 * the left turn (`preset: 'left-turn-jam'`), the one the film plays.
 */
export function makeHighway(play: HighwayPlay, lanes: HighwayLanes): Highway {
  if (play.preset !== 'left-turn-jam') throw new Error(`highway: only the left-turn jam is done here, not ${play.preset}`);
  if (play.spanMs.length !== 3) throw new Error(`highway: the jam is told over 3 sentences, got ${play.spanMs.length}`);
  const spanMs = [...play.spanMs];
  const durationMs = spanMs.reduce((a, b) => a + b, 0);
  const seed = play.seed >>> 0;
  const count = Math.round(Math.max(COUNT[0], Math.min(COUNT[1], play.count)));
  const otherSprites = Math.max(1, Math.round(play.otherSprites ?? 6));
  const chaos = clamp01(Number.isFinite(play.chaos) ? (play.chaos as number) : 0);
  const masiaScale = Math.max(MASIA_SCALE_RANGE[0], Math.min(MASIA_SCALE_RANGE[1], play.masiaScale ?? HIGHWAY_MASIA_SCALE));
  const [batchA, batchB] = (play.batch ?? [3, 6]).map((x) => Math.max(BATCH_RANGE[0], Math.min(BATCH_RANGE[1], Math.round(x)))) as [number, number];
  const batch: [number, number] = [Math.min(batchA, batchB), Math.max(batchA, batchB)];
  const creeps = Math.max(CREEPS_RANGE[0], Math.min(CREEPS_RANGE[1], Math.round(play.creeps ?? 2)));
  const finale = play.finale === 'wait' ? 'wait' : 'bolt';

  const L: Record<HighwayLaneId, LaneTable> = {
    mineLeft: laneTable(lanes.mineLeft), mineRight: laneTable(lanes.mineRight),
    oncomingInner: laneTable(lanes.oncomingInner), oncomingOuter: laneTable(lanes.oncomingOuter), exit: laneTable(lanes.exit),
  };
  const holdS = L.mineLeft.stopS;
  if (holdS === null) throw new Error('highway: her lane needs a stop point');
  const ringIds: readonly RingId[] = ['mineLeft', 'mineRight', 'oncomingInner', 'oncomingOuter'];
  const ring = Object.fromEntries(ringIds.map((id) => {
    const runIn = id === 'mineLeft' ? RUN_IN_MINE_LEFT : RUN_IN;
    return [id, { runIn, length: L[id].length + runIn + RUN_OUT }];
  })) as Record<RingId, { runIn: number; length: number }>;
  const wrapS = (lane: RingId, s: number): number => pmod(s + ring[lane].runIn, ring[lane].length) - ring[lane].runIn;
  const rnd = mulberry32(seed);

  // her route: her lane up to her line, then a smooth curve through the junction towards the exit lane she never takes
  const ML = L.mineLeft, OI = L.oncomingInner, EX = L.exit;
  const H = laneAt(ML, holdS);
  const B = laneAt(EX, 0);
  const exitK = laneAtY(ML, B.y).w / B.w;
  const across = ([f, X]: readonly [number, number]): HighwayPoint => {
    const y = H.y + f * (B.y - H.y);
    const m = laneAtY(ML, y), on = laneAtY(OI, y);
    return [m.x + (X - 0.5) * (m.x - on.x), y, m.w];
  };
  const exitPt = (s: number): HighwayPoint => { const p = laneAt(EX, s); return [p.x, p.y, p.w * exitK]; };
  const Hm = laneAt(ML, holdS - 0.3);
  const ctrl: HighwayPoint[] = [[Hm.x, Hm.y, Hm.w], [H.x, H.y, H.w], across(ROUTE.s3), across(ROUTE.s4), across(ROUTE.t1), across(ROUTE.t2), across(ROUTE.t3), exitPt(0), exitPt(1), exitPt(2)];
  const PER = 24;
  const lanePart = ML.pts.filter((_, i) => at(ML.cum, i) < holdS - 1e-6);
  const exitTail = EX.pts.filter((_, i) => at(EX.cum, i) > 1 + 1e-6).map((p): HighwayPoint => [p[0], p[1], p[2] * exitK]);
  const path = laneTable({ points: [...lanePart, ...catmullRom(ctrl, PER), ...exitTail] });
  const sAtCtrl = (k: number): number => at(path.cum, lanePart.length + (k - 1) * PER);
  const sH = sAtCtrl(1);
  const s4 = sAtCtrl(3);
  const jam = planJam({
    seed, durationMs, spanMs, batch, creeps, finale, lanes: { oncomingInner: L.oncomingInner, oncomingOuter: L.oncomingOuter },
    conflictY: laneAt(path, s4).y, otherSprites, sH, s4,
  });
  const u = (ms: number): number => ms / durationMs;
  const bolt = finale === 'bolt';
  const beats = {
    arrive: u(jam.arriveMs),
    bolt: bolt ? u(jam.boltMs) : Infinity,
    boltEnd: bolt ? u(atSentence(spanMs, MOMENTS.boltEnd)) : Infinity,
    resume: bolt ? u(atSentence(spanMs, MOMENTS.resume)) : Infinity,
  };
  const sBrake = sH - (V0 * BRAKE) / 2;
  const uBrake = beats.arrive - BRAKE;
  /** Her arc length on her route at scene fraction v: steady, a brake to her line, then her creeps (held from the bolt on). */
  const masiaS = (v: number): number => {
    if (v < uBrake) return sBrake - V0 * (uBrake - v);
    if (v < beats.arrive) { const t = v - uBrake; return sBrake + V0 * t - (V0 * t * t) / (2 * BRAKE); }
    const t = Math.min(v * durationMs, jam.boltMs);
    let s = sH;
    for (const c of jam.creeps) s += creepAt(c, t);
    return s;
  };
  const masiaV = (v: number): number => (masiaS(v + 1e-5) - masiaS(v - 1e-5)) / 2e-5;

  // who drives on our side: two ahead of her in her lane and up to three queued behind, the rest in the right lane
  const others = count - 1;
  const nLeft = Math.min(5, Math.max(3, Math.round(others * 0.2)));
  const nRight = Math.max(4, Math.round(others * 0.42)) + Math.max(0, Math.round(others * 0.2) - nLeft);
  const DM = HIGHWAY_BALL * masiaScale;
  const masiaS0 = masiaS(0);
  const inits: { id: string; lane: RingId; s0: number; v0: number }[] = [];
  const pushLane = (lane: RingId, prefix: string, ss: number[]) => ss.forEach((s0, k) => inits.push({ id: `${prefix}-${k}`, lane, s0, v0: V0 * (0.9 + 0.18 * rnd()) }));
  const nAhead = Math.min(2, nLeft - 1);
  const aheadLead = masiaS0 + 4.2 + 2.4 * rnd();
  const ahead = spreadOnRing(rnd, nAhead, aheadLead, ring.mineLeft.length).map((s) => Math.max(s, masiaS0 + 1.8));
  const behind: number[] = [];
  let behindAt = masiaS0 - (DM / 2 + HIGHWAY_BALL / 2 + GAP0 + 0.1 + 0.5 * rnd());
  for (let k = 0; k < nLeft - ahead.length; k += 1) {
    if (behindAt < -RUN_IN_MINE_LEFT + 0.1) break;
    behind.push(behindAt);
    behindAt -= HIGHWAY_BALL + GAP0 + 0.1 + 0.8 * rnd();
  }
  pushLane('mineLeft', 'ahead', ahead);
  pushLane('mineLeft', 'behind', behind);
  pushLane('mineRight', 'right', spreadOnRing(rnd, nRight, L.mineRight.length * (0.75 + 0.2 * rnd()), ring.mineRight.length, RIGHT_GAPS));

  const N = inits.length;
  const crnd = mulberry32((seed ^ CHAOS_SALT) >>> 0);
  const drives = chaos > 0 ? inits.map(() => chaosDrive(crnd, chaos)) : null;
  const wish = (i: number, v: number): number => (drives ? at(inits, i).v0 * chaosWish(at(drives, i), v) : at(inits, i).v0);
  const S = inits.map((a) => { const arr = new Float64Array(STEPS + 1); arr[0] = a.s0; return arr; });
  const Vv = inits.map((a, i) => { const arr = new Float64Array(STEPS + 1); arr[0] = Math.min(wish(i, 0), a.v0); return arr; });
  const dt = 1 / STEPS;
  for (let step = 0; step < STEPS; step += 1) {
    const v = step * dt;
    const ms = Math.min(masiaS(v), holdS);
    const mv = masiaS(v) < holdS ? masiaV(v) : 0;
    for (let i = 0; i < N; i += 1) {
      const me = at(inits, i);
      const Si = at(S, i), Vi = at(Vv, i);
      const sU = Si[step] ?? 0;
      const s = wrapS(me.lane, sU);
      const speed = Vi[step] ?? 0;
      const ringLength = ring[me.lane].length;
      let gap = Infinity;
      let dv = 0;
      for (let j = 0; j < N; j += 1) {
        if (j === i || at(inits, j).lane !== me.lane) continue;
        const d = pmod((at(S, j)[step] ?? 0) - sU, ringLength);
        if (d > 0 && d - HIGHWAY_BALL < gap) { gap = d - HIGHWAY_BALL; dv = speed - (at(Vv, j)[step] ?? 0); }
      }
      // she leads the queue behind her until the traffic resumes after her bolt
      if (me.lane === 'mineLeft' && v < beats.resume) {
        const d = ms - s;
        if (d > 0) {
          const g = d - (DM + HIGHWAY_BALL) / 2 - QUEUE_MARGIN;
          if (g < gap) { gap = g; dv = speed - mv; }
        }
      }
      const a = idm(speed, wish(i, v), gap, dv);
      const nv = Math.max(0, speed + a * dt);
      let ds = nv * dt;
      if (Number.isFinite(gap)) ds = Math.min(ds, Math.max(0, gap));
      Si[step + 1] = sU + ds;
      Vi[step + 1] = ds / dt;
    }
  }
  const stride = spriteStride(otherSprites);
  const actors = inits.map((a, i) => ({ id: a.id, lane: a.lane, sprite: 1 + ((i * stride + seed) % otherSprites), s: at(S, i) }));
  return { durationMs, masiaScale, beats, jam, path, sH, masiaS, lanes: L, ring, actors };
}

/** A ball on the road at one moment. */
export interface HighwayActor {
  id: string;
  kind: 'masia' | 'other';
  /** Which picture: 0 is hers. */
  sprite: number;
  /** Her lane is 'mineLeft', then 'turn' past her line, then 'sky' from the bolt on. */
  lane: RingId | 'turn' | 'sky';
  /** Arc length on its lane (hers: on her route), lane widths. */
  s: number;
  /** Centre and diameter, road px. */
  x: number;
  y: number;
  d: number;
  opacity: number;
}

/** A table value at scene fraction u, held at both ends. */
function tab(arr: Float64Array, u: number): number {
  const x = clamp01(u) * STEPS;
  const i = Math.min(STEPS - 1, Math.floor(x));
  return (arr[i] ?? 0) + (x - i) * ((arr[i + 1] ?? 0) - (arr[i] ?? 0));
}
/** Fading in and out over the first and last 0.6 lane widths of a lane; 0 off it. */
function laneOpacity(t: LaneTable, s: number): number {
  if (s <= 0 || s >= t.length) return 0;
  return Math.min(1, s / 0.6, (t.length - s) / 0.6);
}

/** Where she takes off from (road px) and the lane width there. */
export function highwayBoltFrom(h: Highway): { x: number; y: number; w: number } {
  const p = laneAt(h.path, h.masiaS(h.beats.bolt));
  return { x: p.x, y: p.y, w: p.w };
}

/** Her times in ms: at her line, take-off, gone, the traffic resumes. */
export function highwayTimes(h: Highway): { arriveMs: number; boltMs: number; boltEndMs: number; resumeMs: number } {
  const ms = (u: number) => u * h.durationMs;
  return { arriveMs: ms(h.beats.arrive), boltMs: ms(h.beats.bolt), boltEndMs: ms(h.beats.boltEnd), resumeMs: ms(h.beats.resume) };
}

function masiaAt(h: Highway, u: number): HighwayActor {
  const DM = HIGHWAY_BALL * h.masiaScale;
  const s = h.masiaS(u);
  const p = laneAt(h.path, s);
  if (u < h.beats.bolt) {
    const onLane = s <= h.sH + 1e-9;
    return { id: 'masia', kind: 'masia', sprite: 0, lane: onLane ? 'mineLeft' : 'turn', s, x: p.x, y: p.y, d: DM * p.w, opacity: onLane ? laneOpacity(h.lanes.mineLeft, s) : 1 };
  }
  const q = highwayBoltAt(p, highwayTimes(h), u * h.durationMs);
  return { id: 'masia', kind: 'masia', sprite: 0, lane: 'sky', s, x: q.x, y: q.y, d: DM * p.w * q.depthScale, opacity: clamp01((1 - q.tau) / 0.15) };
}

/** Every ball on the road at scene ms t (held at the scene's ends); hers first. */
export function highwayAt(h: Highway, tMs: number): HighwayActor[] {
  const u = clamp01(tMs / h.durationMs);
  const out = [masiaAt(h, u)];
  for (const a of h.actors) {
    const lt = h.lanes[a.lane];
    const r = h.ring[a.lane];
    const sa = pmod(tab(a.s, u) + r.runIn, r.length) - r.runIn;
    const q = laneAt(lt, sa);
    out.push({ id: a.id, kind: 'other', sprite: a.sprite, lane: a.lane, s: sa, x: q.x, y: q.y, d: HIGHWAY_BALL * q.w, opacity: laneOpacity(lt, sa) });
  }
  const t = u * h.jam.durationMs;
  for (const sh of h.jam.ships) {
    const lt = h.lanes[sh.lane];
    const s = h.jam.conflictS[sh.lane] + sh.v * (t - sh.tcMs);
    if (s <= 0 || s >= lt.length) continue;
    const q = laneAt(lt, s);
    out.push({ id: sh.id, kind: 'other', sprite: sh.sprite, lane: sh.lane, s, x: q.x, y: q.y, d: HIGHWAY_BALL * q.w, opacity: laneOpacity(lt, s) });
  }
  return out;
}

/** Which way up the road a ball on a lane points, clockwise from straight up (radians): towards the horizon. 0 off the lanes. */
export function highwayHeading(h: Highway, a: Pick<HighwayActor, 'lane' | 's'>): number {
  if (a.lane === 'turn' || a.lane === 'sky') return 0;
  const q = laneAt(h.lanes[a.lane], a.s);
  const up = q.ty <= 0 ? 1 : -1;
  return Math.atan2(up * q.tx, -up * q.ty);
}
