/**
 * The pickup scene as a pure function: `pickupFrame(params, tMs)` → everything a frame shows, in px of the 1920 x 1080
 * design frame. No real time, no unseeded random, no images: the drawer (`draw.ts`) turns the state into pixels.
 *
 * Two clocks. τ (`sceneTime`) moves things: street layers, wheels, bob, the bubble spring; it stops on the freeze gag and
 * runs on from the same place. th (`heldTime`) plays the gag schedule: it holds on the freeze and then follows the voice
 * again. Everything that rolls reads one number, the path of the car on the road (`pathPx` = shift of the near layer):
 * the near layer, the wheel angle (path / radius) and the oncoming cars.
 */
import { DESIGN_H, DESIGN_W, type PickupParams } from './params.ts';
import { FILM_DATA, type Frame, type PickupData, type Role, type Vec2, type WindowSlot } from './data.ts';
import {
  DEG, IDENTITY, type Mat, apply, backFor, backOut, clamp, clamp01, hash2, noise1, rotate, scale, smoothstep01, springIn, translate,
} from './math.ts';
import { activeAt, bindTimeline, endOf, heldTime, sceneTime, type BoundAction, type Timeline } from './timeline.ts';

/* ── state types ────────────────────────────────────────────────────────────────────────────────────────────── */

/** one sprite: the atlas rect of `frame` in the pack image `image`, drawn into (x, y, w, h) under matrix `m` */
export interface SpriteDraw {
  id: string;
  image: string;
  frame: string;
  m: Mat;
  x: number;
  y: number;
  w: number;
  h: number;
  alpha: number;
}
export interface LayerState {
  id: 'far' | 'mid' | 'near';
  image: string;
  /** x of the first copy, y, size of one copy; copies repeat every `period` px */
  x: number;
  y: number;
  w: number;
  h: number;
  period: number;
  reps: number;
  shiftPx: number;
}
export interface WheelState {
  far: boolean;
  x: number;
  y: number;
  /** radius in the frame and the 3/4 squash */
  r: number;
  sx: number;
  /** rad, + = clockwise on screen */
  angle: number;
  /** radius of the drawn tyre face (near: r + overlap) */
  drawR: number;
  /** y of the road under the wheel and of the bottom of the drawn tyre */
  roadY: number;
  bottomY: number;
}
export interface Ellipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  alpha: number;
}
export interface PaneState {
  slot: WindowSlot;
  x: number;
  y: number;
  w: number;
  h: number;
  interior: string;
  kb: number;
  /** strength of the shade at the sill (bottom quarter of the pane) */
  sillAlpha: number;
  /** the pane shape: rect `mask` of the image `maskImage`, stretched over the window */
  maskImage: string;
  mask: [number, number, number, number];
  draws: SpriteDraw[];
  /** who sits in the window and what is drawn for them (doll, face or pose) */
  people: { seat: Role; image: string; pose: string | null }[];
}
export interface BubbleState {
  cx: number;
  cy: number;
  rotDeg: number;
  scale: number;
  vis: number;
  drawn: boolean;
  /** half axes of the core ellipse and the lobes around it, px relative to the centre */
  ea: number;
  eb: number;
  lobes: { x: number; y: number; r: number }[];
  w: number;
  h: number;
  tail: { x: number; y: number; r: number; alpha: number }[];
  /** the pictures: `to` flows over `from` with progress p; frame names in `pack` */
  pack: string;
  from: string | null;
  to: string | null;
  p: number;
  picSize: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface StripState {
  id: string;
  image: string;
  phase: 'off' | 'in' | 'landed';
  on: boolean;
  atMs: number;
  dx: number;
  rect: Rect;
  inner: Rect;
  zoom: number;
  focus: Vec2;
  cropZoom: number;
  overlays: NonNullable<PickupData['strips']['panels'][number]['overlays']>;
}
export interface PickupFrame {
  page: number;
  tMs: number;
  /** scene clock (page 9 starts at the length of page 8), clock of motion, clock of actions */
  T: number;
  tau: number;
  th: number;
  pathPx: number;
  bobPx: number;
  liftPx: number;
  layers: LayerState[];
  farGlow: { k: number; y: number; h: number; alpha: number };
  street: (SpriteDraw & { shadow: Ellipse })[];
  car: { image: string; x: number; y: number; w: number; h: number; s: number };
  bodyShadow: Ellipse;
  wheelShadows: (Ellipse & { core: Ellipse; far: boolean })[];
  wheels: WheelState[];
  wells: { x: number; y: number; rx: number; ry: number; clip: Rect; rgb: string }[];
  panes: PaneState[];
  turn: { level: number; pts: Vec2[]; glowPx: number };
  wiper: { x: number; y: number; len: number; deg: number } | null;
  tape: { x: number; y: number; deg: number; k: number; alpha: number; w: number; h: number }[];
  bubble: BubbleState | null;
  strips: StripState[];
  masia: { image: string; rect: Rect; inner: Rect; fill: number };
  stripLook: { shadow: PickupData['strips']['shadow']; paperRgb: [number, number, number]; inkRgb: [number, number, number]; paperPx: number; inkPx: number };
  paper: { image: string; alpha: number; vignetteAlpha: number };
  /** ids of the gags active now (for lists and tests) */
  active: string[];
}

/* ── constants of the look that are not motion (colours and shapes; motion lives in params) ──────────────────── */

const LOOK = {
  bobAmpClamp: [0.45, 1.6] as const,
  hopBounce: 0.3,
  shadowBobFade: 0.05,
  bodyShadow: { rxFrac: 0.48, ryPx: 16, dyPx: 3 },
  wheelShadow: { rxK: 1.15, ryK: 0.13, alpha: 0.5, core: { rxK: 0.5, ryK: 0.045, alpha: 0.85 }, farAlphaK: 0.8 },
  overlapPx: 1.5,
  treadFrac: 0.28,
  tail: [
    { at: 0.18, rPx: 17 },
    { at: 0.55, rPx: 11 },
    { at: 0.86, rPx: 6.5 },
  ],
  tailEndAboveFrac: 0.03,
  tailStepMs: 110,
  birthSpring: { decay: 5.5, hz: 1.6 },
  spring: { lagMs: 150, stepMs: 1000 / 240, warmupMs: 2000 },
  sway: { xPx: 5, xHz: 0.23, yPx: 3, yHz: 0.37, rotDeg: 0.8, rotHz: 0.19 },
  lobeRFrac: 0.25,
  lobeJitter: 0.18,
  picSizeFrac: 1.02,
  wiper: { pivot: [806, 301] as Vec2, lenPx: 112, tremble: { deg: 1.4, hz: 14 } },
  tape: {
    at: [711, 312] as Vec2,
    strips: [
      { w: 50, h: 9, deg: 28, delayMs: 0 },
      { w: 46, h: 9, deg: -22, delayMs: 350 },
    ],
    slapFrom: 1.35,
  },
};

const SEAT_MOTIONS = ['bob', 'wag', 'shake', 'pop'];
const ROLES: Role[] = ['dad', 'mom', 'elder', 'little', 'dog'];

/* ── params → names ─────────────────────────────────────────────────────────────────────────────────────────── */

const cap = (r: string) => r.charAt(0).toUpperCase() + r.slice(1);
function seatParams(p: PickupParams, role: Role): { x: number; y: number; head: number } {
  const q = p as unknown as Record<string, number>;
  return { x: q[`seat${cap(role)}X`]!, y: q[`seat${cap(role)}Y`]!, head: q[`seat${cap(role)}Head`]! };
}
/** the artifact id the params give for a pack named in the frame table */
export function packImage(p: PickupParams, pack: string): string {
  const map: Record<string, string> = {
    'pack-dad': p.packDad,
    'pack-mom': p.packMom,
    'pack-elder': p.packElder,
    'pack-little': p.packLittle,
    'pack-dog': p.packDog,
    'pack-props': p.packProps,
    'pack-street': p.packStreet,
    'pack-bubble': p.packBubble,
  };
  return map[pack] ?? pack;
}
const stripImage = (p: PickupParams, i: number, fallback: string): string =>
  ((p as unknown as Record<string, string>)[`strip${i + 1}`]) ?? fallback;

/* ── car geometry ───────────────────────────────────────────────────────────────────────────────────────────── */

export interface CarGeom {
  s: number;
  plateX: number;
  plateY: number;
  carH: number;
}
export function carGeom(p: PickupParams): CarGeom {
  const s = (p.carLengthFrac * DESIGN_W) / p.carBodyW;
  const plateX = p.carCenterXFrac * DESIGN_W - (p.carBodyX + p.carBodyW / 2) * s;
  const plateY = p.roadContactY - (p.carGroundY + 0.5) * s;
  return { s, plateX, plateY, carH: p.roadContactY - (plateY + p.carBodyY * s) };
}

/** shift of a street layer to the left at τ, px: strictly linear, x = v·k·τ */
export const layerShiftPx = (p: PickupParams, frac: number, tau: number): number => (p.speedPxS * frac * tau) / 1000;
/** path of the car on the road at τ = shift of the near layer: the one number everything that rolls reads */
export const carPathPx = (p: PickupParams, tau: number): number => layerShiftPx(p, p.parallaxNear, tau);
/** x of the first copy of a tile that covers the left edge, in (−period, 0] */
export function wrapX(shift: number, period: number): number {
  const m = shift % period;
  return m === 0 ? 0 : -m;
}
/** height of the road surface at world x (screen x + path), px (+ = down): a row of bumps, 0 for a flat road */
export function roadHeight(p: PickupParams, worldX: number): number {
  if (!(p.roadWavePx > 0)) return 0;
  return -p.roadWavePx * 0.5 * (1 - Math.cos((2 * Math.PI * worldX) / p.roadWaveLenPx));
}

/** body bounce on the suspension at τ, px (+ = down): sine + slow noise + bumps of the schedule (the wheels stay down) */
export function carBobPx(p: PickupParams, tl: Timeline, tau: number): number {
  const s = tau / 1000;
  let y = p.bobSinePx * Math.sin(2 * Math.PI * p.bobSineHz * s) + p.bobNoisePx * noise1(s * p.bobNoiseHz, p.bobSeed);
  for (const at of tl.bumpsMs) {
    const age = (tau - sceneTime(tl, at)) / 1000;
    if (age > 0 && age < p.bumpLifeMs / 1000) y += p.bumpPx * Math.exp(-p.bumpDecay * age) * Math.sin(2 * Math.PI * p.bumpHz * age);
  }
  return y;
}

/* ── the family ─────────────────────────────────────────────────────────────────────────────────────────────── */

interface Ctx {
  p: PickupParams;
  data: PickupData;
  tl: Timeline;
  T: number;
  tau: number;
  th: number;
  frames: Record<string, Frame>;
  headUnitPx: number;
}

/** an action touches the doll of its seat (motion, lean or face): same rule as the schedule's note */
function seatFx(a: BoundAction): boolean {
  return (
    (ROLES as string[]).includes(a.who) &&
    !['seat-pose', 'window-prop', 'street', 'bubble', 'bubble-empty', 'gag'].includes(a.kind) &&
    (!a.sprite || a.cell != null || a.dir != null || ['bob', 'wag', 'shake'].includes(a.motion ?? ''))
  );
}

function seatState(c: Ctx, role: Role) {
  const act = c.tl.actions.filter((a) => a.who === role && seatFx(a) && activeAt(c.tl, a, c.th, false));
  const latest = (f: (a: BoundAction) => boolean) => {
    for (let k = act.length - 1; k >= 0; k -= 1) if (f(act[k]!)) return act[k]!;
    return null;
  };
  const cellA = latest((a) => a.cell != null);
  const neutral = c.frames[`${role}-seat`]?.neutralCell ?? null;
  const cell = cellA && cellA.cell !== neutral ? cellA.cell! : null;
  return { act, last: act[act.length - 1] ?? null, dirA: latest((a) => a.dir != null), cell };
}

/** weight of an action at τ: eases in over `inMs` and out over `outMs`; none at the ends of the scene */
function weight(c: Ctx, a: BoundAction, inMs: number, outMs: number): number {
  const end = endOf(c.tl, a, false);
  const fin = a.fromMs <= 0 ? 1 : smoothstep01((c.tau - sceneTime(c.tl, a.fromMs)) / inMs);
  const fout = end >= c.tl.totalMs ? 1 : smoothstep01((sceneTime(c.tl, end) - c.tau) / outMs);
  return Math.min(fin, fout);
}

function motionOffsets(p: PickupParams, m: string, hz: number, s: number, ph: number, seed: number) {
  if (m === 'wag') return { dx: 0, dy: 0, rotDeg: p.puppetWagDeg * Math.sin(2 * Math.PI * p.puppetWagHz * s + ph) };
  if (m === 'shake') {
    return {
      dx: p.puppetShakeXFrac * noise1(s * p.puppetShakeHz, seed),
      dy: p.puppetShakeYFrac * noise1(s * p.puppetShakeHz, seed + 1),
      rotDeg: p.puppetShakeRotDeg * noise1(s * p.puppetShakeHz * 0.5, seed + 2),
    };
  }
  // bob (and pop, which hops on top): a fast bob is small, a slow one deep
  const amp = clamp(Math.sqrt(p.puppetBobHz / hz), LOOK.bobAmpClamp[0], LOOK.bobAmpClamp[1]);
  return {
    dx: 0,
    dy: p.puppetBobYFrac * amp * Math.sin(2 * Math.PI * hz * s + ph),
    rotDeg: p.puppetBobRotDeg * amp * Math.sin(2 * Math.PI * p.puppetBobRotHz * (hz / p.puppetBobHz) * s + 2 * ph),
  };
}

/** lean angle for `dir`: a side of the frame, or towards (`<role>`) / away from (`away:<role>`) a member of the family */
export function leanDeg(p: PickupParams, frames: Record<string, Frame>, role: Role, dir: string): number {
  const L: Record<string, number> = { left: p.leanLeftDeg, right: p.leanRightDeg, back: p.leanBackDeg, front: p.leanFrontDeg, up: p.leanUpDeg };
  if (dir in L) return L[dir]!;
  const away = dir.startsWith('away:');
  const other = (away ? dir.slice(5) : dir) as Role;
  const meW = frames[`${role}-seat`]?.window;
  const toW = frames[`${other}-seat`]?.window;
  if (!meW || !toW) return 0;
  // the car drives right: the front window is right of the rear one
  const side = (away ? -1 : 1) * (toW === meW ? Math.sign(seatParams(p, other).x - seatParams(p, role).x) : toW === 'front' ? 1 : -1);
  return side * Math.abs(side > 0 ? p.leanRightDeg : p.leanLeftDeg);
}

/** the pose of a doll: offsets in fractions of its width, rotation around its bottom, the face cell */
function seatPose(c: Ctx, role: Role) {
  const { p } = c;
  const meta = c.frames[`${role}-seat`]!;
  const seed = meta.seed ?? 0;
  const idle = meta.idle ?? 'bob';
  const s = c.tau / 1000;
  const ph = hash2(seed, 7, 1) * 2 * Math.PI;
  const st = seatState(c, role);
  const pose = { ...motionOffsets(p, idle, p.puppetBobHz, s, ph, seed), cell: st.cell };
  if (st.last) {
    const a = st.last;
    const m = SEAT_MOTIONS.includes(a.motion ?? '') ? a.motion! : idle;
    const k = weight(c, a, p.leanInMs, p.leanOutMs);
    const mo = motionOffsets(p, m, a.hz ?? p.puppetBobHz, s, ph, seed);
    pose.dx += (mo.dx - pose.dx) * k;
    pose.dy += (mo.dy - pose.dy) * k;
    pose.rotDeg += (mo.rotDeg - pose.rotDeg) * k;
    if (m === 'pop') {
      const x = (c.tau - sceneTime(c.tl, a.fromMs)) / p.hopMs;
      if (x > 0 && x < 1) pose.dy -= p.hopYFrac * Math.sin(Math.PI * x);
      else if (x >= 1 && x < 1.5) pose.dy -= p.hopYFrac * LOOK.hopBounce * Math.sin(Math.PI * (x - 1) * 2);
    }
  }
  if (st.dirA) {
    const k = weight(c, st.dirA, p.leanInMs, p.leanOutMs);
    pose.rotDeg += leanDeg(p, c.frames, role, st.dirA.dir!) * k;
    if (st.dirA.dir === 'up') pose.dy += p.leanUpDyFrac * k;
  }
  return pose;
}

/** the pose that stands in for the doll now (latest active seat-pose of the seat), or null */
function poseOn(c: Ctx, role: Role): BoundAction | null {
  let hit: BoundAction | null = null;
  for (const a of c.tl.actions) if (a.kind === 'seat-pose' && a.who === role && activeAt(c.tl, a, c.th, false) && c.frames[a.sprite ?? '']) hit = a;
  return hit;
}
const hiddenByPose = (c: Ctx, sprite: string): boolean =>
  c.tl.actions.some((a) => a.kind === 'seat-pose' && activeAt(c.tl, a, c.th, false) && (c.frames[a.sprite ?? '']?.hides ?? []).includes(sprite));

interface Win {
  slot: WindowSlot;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Geom {
  role: Role;
  meta: Frame;
  pose: ReturnType<typeof seatPose>;
  headPx: number;
  k: number;
  sw0: number;
  restBx: number;
  restBy: number;
  bx: number;
  by: number;
  rad: number;
  m: Mat;
}

/** the doll at rest in window w (px of the pane), scaled by its head: the head is `headPx` tall, its centre on the seat point */
function personaGeom(c: Ctx, role: Role, w: Win): Geom {
  const meta = c.frames[`${role}-seat`]!;
  const sp = seatParams(c.p, role);
  const headPx = c.headUnitPx * sp.head;
  const box = meta.head!.box;
  const k = headPx / (box[3] - box[1]);
  const hx = (box[0] + box[2]) / 2 - (meta.ox ?? 0);
  const hy = (box[1] + box[3]) / 2 - (meta.oy ?? 0);
  const ax = sp.x * w.w;
  const ay = sp.y * w.h;
  const restBx = ax + (meta.w / 2 - hx) * k;
  const restBy = ay + (meta.h - hy) * k;
  const sw0 = meta.w * k;
  const pose = seatPose(c, role);
  const bx = restBx + pose.dx * sw0;
  const by = restBy + pose.dy * sw0;
  const rad = pose.rotDeg * DEG;
  return { role, meta, pose, headPx, k, sw0, restBx, restBy, bx, by, rad, m: rotate(translate(IDENTITY, bx, by), rad) };
}

/** where a pose image sits in the doll's transform: its head the same height as the doll's, moved by `headShift` */
function poseGeom(c: Ctx, g: Geom, w: Win, pm: Frame) {
  const sp = seatParams(c.p, g.role);
  const box = pm.head!.box;
  const k = g.headPx / (box[3] - box[1]);
  const hx = (box[0] + box[2]) / 2 - (pm.ox ?? 0);
  const hy = (box[1] + box[3]) / 2 - (pm.oy ?? 0);
  const shift = pm.headShift ?? [0, 0];
  const ax = sp.x * w.w + shift[0] * g.headPx;
  const ay = sp.y * w.h + shift[1] * g.headPx;
  const bx = ax + (pm.w / 2 - hx) * k;
  const by = ay + (pm.h - hy) * k;
  return { x: bx - g.restBx - (pm.w * k) / 2, y: by - g.restBy - pm.h * k, w: pm.w * k, h: pm.h * k };
}

/** a point given in fractions of the whole seat sprite → local px of the doll's transform (bottom centre = 0, 0) */
function attachLocal(g: Geom, at: Vec2): Vec2 {
  const { meta, k } = g;
  return [(-meta.w / 2 + (at[0] * (meta.srcW ?? meta.w) - (meta.ox ?? 0))) * k, (-meta.h + (at[1] * (meta.srcH ?? meta.h) - (meta.oy ?? 0))) * k];
}

interface PropSt {
  k: number;
  rotDeg: number;
  dyFrac: number;
  alpha: number;
  fly: { u: number; turns: number; arcFrac: number } | null;
}

/** state of a prop of action a, or null outside it */
function propState(c: Ctx, a: BoundAction): PropSt | null {
  const { p, tl } = c;
  if (!activeAt(tl, a, c.th)) return null;
  const end = endOf(tl, a);
  const age = c.tau - sceneTime(tl, a.fromMs);
  const left = sceneTime(tl, end) - c.tau;
  const st: PropSt = { k: 1, rotDeg: 0, dyFrac: 0, alpha: 1, fly: null };
  const fade = Math.min(a.fromMs <= 0 ? 1 : clamp01(age / p.propFadeMs), end >= tl.totalMs ? 1 : clamp01(left / p.propFadeMs));
  const wob = (x: number) => (x > 0 ? p.propWobbleDeg * Math.exp(-p.propWobbleDecay * x) * Math.sin(2 * Math.PI * p.propWobbleHz * x) : 0);
  const pivot = c.frames[a.sprite ?? '']?.pivot ?? '';
  if (a.motion === 'pop' && a.kind === 'window-prop' && /bottom/.test(pivot)) {
    const up = springIn(age / p.popUpInMs, p.propSpringDecay, p.propSpringHz);
    const down = left < p.popUpOutMs ? (1 - left / p.popUpOutMs) ** 2 : 0;
    st.dyFrac = p.popUpDropFrac * (1 - up + down);
  } else if (a.motion === 'pop') {
    st.k = springIn(age / p.propPopInMs, p.propSpringDecay, p.propSpringHz) * (left < p.propPopOutMs ? smoothstep01(left / p.propPopOutMs) : 1);
  } else if (a.motion === 'tilt') {
    st.rotDeg =
      (a.angleDeg ?? p.propTiltDeg) * smoothstep01(age / p.propTiltInMs) * (left < p.propTiltOutMs ? smoothstep01(left / p.propTiltOutMs) : 1) +
      wob((age - p.propTiltInMs) / 1000);
    st.alpha = fade;
  } else if (a.motion === 'fly') {
    st.fly = { u: clamp01(age / (a.flyMs ?? 1000)), turns: p.flyTurns, arcFrac: p.flyArcFrac };
    st.alpha = fade;
  } else st.alpha = fade;
  if (a.motion !== 'tilt' && Number.isFinite(a.angleDeg)) st.rotDeg += a.angleDeg!;
  if (Number.isFinite(a.tiltFromDeg)) st.rotDeg += a.tiltFromDeg! * (1 - smoothstep01(age / p.propTiltInMs)) + wob((age - p.propTiltInMs) / 1000);
  if (a.propMotion === 'swing') st.rotDeg += p.propSwingDeg * Math.sin(2 * Math.PI * p.propSwingHz * (age / 1000));
  return st;
}

/** size of a prop by its `draw` rule: a share of the doll (seat-w / seat-h), of the window or of the frame */
function propSize(c: Ctx, a: BoundAction, g: Geom | null, w: Win): { w: number; h: number } {
  const sp = c.frames[a.sprite!]!;
  const d = a.draw ?? sp.draw ?? { ref: 'frame', axis: 'h', frac: 0.1 };
  const axis = d.axis === 'long' ? (sp.w >= sp.h ? 'w' : 'h') : d.axis;
  let len: number;
  if (d.ref === 'seat-w' && g) len = d.frac * (g.meta.srcW ?? g.meta.w) * g.k;
  else if (d.ref === 'seat-h' && g) len = d.frac * (g.meta.srcH ?? g.meta.h) * g.k;
  else if (d.ref === 'window-w') len = d.frac * w.w;
  else len = d.frac * (axis === 'w' ? DESIGN_W : DESIGN_H);
  const k = len / (axis === 'w' ? sp.w : sp.h);
  return { w: sp.w * k, h: sp.h * k };
}

function propDraw(c: Ctx, base: Mat, a: BoundAction, st: PropSt, x: number, y: number, size: { w: number; h: number }, extraRot = 0): SpriteDraw | null {
  if (st.k <= 0.001 || st.alpha <= 0) return null;
  const sp = c.frames[a.sprite!]!;
  const pf = sp.pivotFrac ?? [0.5, /bottom/.test(sp.pivot ?? '') ? 1 : 0.5];
  let m = translate(base, x, y + st.dyFrac * size.h);
  m = rotate(m, st.rotDeg * DEG + extraRot);
  m = scale(m, a.flip ? -st.k : st.k, st.k);
  return { id: a.id, image: packImage(c.p, sp.pack), frame: a.sprite!, m, x: -pf[0] * size.w, y: -pf[1] * size.h, w: size.w, h: size.h, alpha: st.alpha };
}

function spriteAt(c: Ctx, id: string, frameName: string, m: Mat, x: number, y: number, w: number, h: number, alpha = 1): SpriteDraw | null {
  const f = c.frames[frameName];
  if (!f) return null;
  return { id, image: packImage(c.p, f.pack), frame: frameName, m, x, y, w, h, alpha };
}

/** everything drawn inside window w: the family by depth, their props, poses spilling in from the other window, flights */
function windowCast(c: Ctx, w: Win, wins: Win[]): { draws: SpriteDraw[]; people: PaneState['people'] } {
  const draws: SpriteDraw[] = [];
  const people: PaneState['people'] = [];
  const push = (d: SpriteDraw | null) => {
    if (d) draws.push(d);
  };
  const inWin = (role: Role) => c.frames[`${role}-seat`]?.window === w.slot;
  const geoms = new Map<Role, Geom>();
  for (const role of ROLES) if (c.frames[`${role}-seat`] && inWin(role)) geoms.set(role, personaGeom(c, role, w));
  const after = new Map<Role, (() => void)[]>();
  const paneAfter = new Map<Role, (() => void)[]>();
  const flying: (() => void)[] = [];
  const add = (map: Map<Role, (() => void)[]>, role: Role, f: () => void) => {
    const l = map.get(role) ?? [];
    l.push(f);
    map.set(role, l);
  };
  for (const a of c.tl.actions) {
    if (a.kind !== 'seat-prop' || !a.sprite || !c.frames[a.sprite] || !a.attach) continue;
    const st = propState(c, a);
    if (!st || hiddenByPose(c, a.sprite)) continue;
    const seat = (a.attach.seat ?? a.who) as Role;
    const g = geoms.get(seat);
    if (!g) continue;
    const size = propSize(c, a, g, w);
    if (st.fly && st.fly.u < 1) {
      const fly = st.fly;
      flying.push(() => {
        const gFrom = a.flyFrom?.seat ? geoms.get(a.flyFrom.seat as Role) : undefined;
        const p0 = gFrom && a.flyFrom ? apply(gFrom.m, ...attachLocal(gFrom, a.flyFrom.at)) : apply(g.m, ...attachLocal(g, a.attach!.at));
        const p1 = apply(g.m, ...attachLocal(g, a.attach!.at));
        const e = smoothstep01(fly.u);
        const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const x = p0[0] + (p1[0] - p0[0]) * e;
        const y = p0[1] + (p1[1] - p0[1]) * e - fly.arcFrac * dist * Math.sin(Math.PI * e);
        push(propDraw(c, IDENTITY, a, st, x, y, size, 2 * Math.PI * fly.turns * e));
      });
    } else {
      const [lx, ly] = attachLocal(g, a.attach.at);
      const feature = c.frames[a.sprite]!.kind === 'seat-overlay';
      const f = () => push(propDraw(c, g.m, a, st, lx, ly, size));
      if (feature) (after.get(seat) ?? (after.set(seat, []), after.get(seat)!)).unshift(f);
      else add(after, seat, f);
    }
  }
  for (const a of c.tl.actions) {
    if (a.kind !== 'window-prop' || !a.place || a.place.window !== w.slot || !a.sprite || !c.frames[a.sprite]) continue;
    const st = propState(c, a);
    if (!st || hiddenByPose(c, a.sprite)) continue;
    const place = a.place;
    const f = () => push(propDraw(c, IDENTITY, a, st, place.cx * w.w, place.cy * w.h, propSize(c, a, null, w)));
    const owner = a.who as Role;
    if (geoms.has(owner)) add(paneAfter, owner, f);
    else flying.push(f);
  }
  const order = [...geoms.values()].sort((x, y) => (x.meta.z ?? 0) - (y.meta.z ?? 0));
  for (const g of order) {
    const { meta, k, role } = g;
    const pa = poseOn(c, role);
    const x0 = (-meta.w * k) / 2;
    const y0 = -meta.h * k;
    if (pa) {
      const pm = c.frames[pa.sprite!]!;
      const u = pm.underlay ? c.frames[pm.underlay] : undefined;
      if (u) push(spriteAt(c, `${pa.id}:under`, pm.underlay!, g.m, (-meta.w / 2 + ((u.ox ?? 0) - (meta.ox ?? 0))) * k, (-meta.h + ((u.oy ?? 0) - (meta.oy ?? 0))) * k, u.w * k, u.h * k));
      const pg = poseGeom(c, g, w, pm);
      push(spriteAt(c, pa.id, pa.sprite!, g.m, pg.x, pg.y, pg.w, pg.h));
      people.push({ seat: role, image: pa.sprite!, pose: pa.id });
    } else {
      const lookName = g.pose.cell != null ? meta.looks?.[String(g.pose.cell)] : undefined;
      const look = lookName ? c.frames[lookName] : undefined;
      if (look && lookName) {
        push(spriteAt(c, role, lookName, g.m, x0 + (look.ox ?? 0) * k, y0 + (look.oy ?? 0) * k, look.w * k, look.h * k));
        people.push({ seat: role, image: lookName, pose: null });
      } else {
        push(spriteAt(c, role, `${role}-seat`, g.m, x0, y0, meta.w * k, meta.h * k));
        people.push({ seat: role, image: `${role}-seat`, pose: null });
      }
    }
    for (const f of after.get(role) ?? []) f();
    for (const f of paneAfter.get(role) ?? []) f();
  }
  // a pose that reaches into this window from the other one (mum turning to the children, the elder girl passing a tablet)
  for (const o of wins) {
    if (o.slot === w.slot) continue;
    for (const role of ROLES) {
      if (c.frames[`${role}-seat`]?.window !== o.slot) continue;
      const pa = poseOn(c, role);
      if (!pa || c.frames[pa.sprite!]?.spill !== w.slot) continue;
      const g = personaGeom(c, role, o);
      const pg = poseGeom(c, g, o, c.frames[pa.sprite!]!);
      const m = rotate(translate(IDENTITY, o.x - w.x + g.bx, o.y - w.y + g.by), g.rad);
      push(spriteAt(c, `${pa.id}:spill`, pa.sprite!, m, pg.x, pg.y, pg.w, pg.h));
    }
  }
  for (const f of flying) f();
  return { draws, people };
}

/* ── the thought bubble ─────────────────────────────────────────────────────────────────────────────────────── */

const lobeCache = new Map<string, { ea: number; eb: number; lobes: { x: number; y: number; r: number }[] }>();
function cloudShape(w: number, h: number, n: number, seed: number) {
  const key = [w, h, n, seed].join('|');
  const hit = lobeCache.get(key);
  if (hit) return hit;
  const r0 = LOOK.lobeRFrac * h;
  const ea = w / 2 - r0;
  const eb = h / 2 - r0;
  const N = 720;
  const ring: { x: number; y: number; at: number }[] = [];
  let perim = 0;
  for (let k = 0; k <= N; k += 1) {
    const th = (k / N) * 2 * Math.PI;
    const x = ea * Math.cos(th);
    const y = eb * Math.sin(th);
    if (k > 0) perim += Math.hypot(x - ring[k - 1]!.x, y - ring[k - 1]!.y);
    ring.push({ x, y, at: perim });
  }
  const lobes = [];
  for (let i = 0; i < n; i += 1) {
    const at = ((i + 0.5 + 0.35 * (hash2(i, 1, seed) - 0.5)) / n) * perim;
    const q = ring.find((e) => e.at >= at) ?? ring[ring.length - 1]!;
    lobes.push({ x: q.x, y: q.y, r: r0 * (1 + LOOK.lobeJitter * (2 * hash2(i, 0, seed) - 1)) });
  }
  const out = { ea, eb, lobes };
  lobeCache.set(key, out);
  return out;
}

/** the bubble follows the body on a critically damped spring; integrated from −warmup at a fixed step every call */
export function bubbleSpringY(p: PickupParams, tl: Timeline, tau: number): number {
  const S = LOOK.spring;
  const w0 = 2 / (S.lagMs / 1000);
  let t = -S.warmupMs;
  let y = carBobPx(p, tl, t);
  let v = 0;
  const step = (hMs: number) => {
    const h = hMs / 1000;
    const a = w0 * w0 * (carBobPx(p, tl, t) - y) - 2 * w0 * v;
    v += a * h;
    y += v * h;
    t += hMs;
  };
  const n = Math.floor((tau + S.warmupMs) / S.stepMs);
  for (let i = 0; i < n; i += 1) step(S.stepMs);
  const rest = tau - t;
  if (rest > 1e-9) step(rest);
  return y;
}

function bubbleState(c: Ctx, geo: CarGeom, bob: number): BubbleState | null {
  const { p, tl, th, tau } = c;
  if (!p.bubble) return null;
  const head = { x: geo.plateX + (p.winFrontX + p.winFrontW / 2) * geo.s, y: geo.plateY + p.winFrontY * geo.s };
  const w = p.bubbleWFrac * DESIGN_W;
  const h = p.bubbleHFrac * DESIGN_H;
  const shape = cloudShape(w, h, p.bubbleLobes, p.bubbleSeed);
  const born = tl.actions.find((a) => a.kind === 'bubble-empty');
  const n = LOOK.tail.length;
  let birthScale = 1;
  let tailK = LOOK.tail.map(() => 1);
  if (born) {
    const age = th - born.fromMs;
    tailK = LOOK.tail.map((_, i) => clamp01((age - (n - 1 - i) * LOOK.tailStepMs) / LOOK.tailStepMs));
    const cloudAge = age - n * LOOK.tailStepMs;
    birthScale = cloudAge <= 0 ? 0 : springIn(cloudAge / p.bubbleBirthMs, LOOK.birthSpring.decay, LOOK.birthSpring.hz);
  }
  const vis = 1 - smoothstep01((th - (tl.bubbleUntilMs - p.bubbleOutMs)) / p.bubbleOutMs);
  const W = LOOK.sway;
  const s = tau / 1000;
  const sw = {
    x: W.xPx * Math.sin(2 * Math.PI * W.xHz * s + 0.7),
    y: W.yPx * Math.sin(2 * Math.PI * W.yHz * s + 1.9),
    rotDeg: W.rotDeg * Math.sin(2 * Math.PI * W.rotHz * s + 0.3),
  };
  const cx = head.x + p.bubbleDxFrac * DESIGN_W + sw.x;
  const cy = p.bubbleCenterYFrac * DESIGN_H + bubbleSpringY(p, tl, tau) + sw.y;
  const end = { x: head.x, y: head.y + bob - LOOK.tailEndAboveFrac * DESIGN_H };
  const dx = end.x - cx;
  const dy = end.y - cy;
  const e = 1 / Math.hypot(dx / (w / 2), dy / (h / 2));
  const start = { x: cx + dx * e, y: cy + dy * e };
  const tail = [];
  for (const [i, t] of LOOK.tail.entries()) {
    const k = tailK[i]!;
    if (k <= 0 || vis <= 0) continue;
    tail.push({ x: start.x + (end.x - start.x) * t.at, y: start.y + (end.y - start.y) * t.at, r: t.rPx * k, alpha: Math.min(1, 1.5 * k) * vis });
  }
  // pictures: slot k from its gag (minus bubbleLeadMs) to the next one; a new picture flows over the old one
  const pics = tl.actions.filter((a) => a.kind === 'bubble' && a.pic);
  const from0 = born ? born.fromMs : 0;
  let pic: { from: string | null; to: string | null; p: number } = { from: null, to: null, p: 0 };
  if (pics.length) {
    const at = (a: BoundAction) => Math.max(from0, a.fromMs - p.bubbleLeadMs);
    const segs = pics.map((a, k) => ({ from: k === 0 ? from0 : at(a), to: k + 1 < pics.length ? at(pics[k + 1]!) : tl.bubbleUntilMs, pic: `pic-${a.pic}` }));
    let k = segs.findIndex((g) => th < g.to);
    if (k < 0) k = segs.length - 1;
    const seg = segs[k]!;
    const u = (th - seg.from) / p.bubbleFlowMs;
    pic = k === 0 || u >= 1 ? { from: seg.pic, to: seg.pic, p: 0 } : { from: segs[k - 1]!.pic, to: seg.pic, p: smoothstep01(Math.max(0, u)) };
  }
  const known = (f: string | null) => (f && c.frames[f] ? f : null);
  return {
    cx,
    cy,
    rotDeg: sw.rotDeg,
    scale: birthScale,
    vis,
    drawn: birthScale > 0.001 && vis > 0,
    ea: shape.ea,
    eb: shape.eb,
    lobes: shape.lobes,
    w,
    h,
    tail,
    pack: packImage(p, 'pack-bubble'),
    from: known(pic.from),
    to: known(pic.to),
    p: pic.p,
    picSize: LOOK.picSizeFrac * h,
  };
}

/* ── comic strips of page 9 ─────────────────────────────────────────────────────────────────────────────────── */

export interface StripsGeom {
  rects: (Rect & { inner: Rect })[];
  hole: Rect;
  masia: Rect & { inner: Rect };
  motion: { sign: number; D: number; s: number }[];
}
const stripGeomCache = new WeakMap<PickupData['strips'], Map<string, StripsGeom>>();

/** page of strips: three rows, the middle one with a square hole for the live Masia layer; px of the design frame */
export function stripsGeom(p: PickupParams, S: PickupData['strips']): StripsGeom {
  const key = [p.stripTopPx, p.stripMarginXPx, p.stripGutterXPx, p.stripGutterYPx, p.stripPaperPx, p.stripInkPx, p.masiaHoleHFrac, p.masiaPadPx, p.stripOffPx, p.stripOvershootPx].join('|');
  let byKey = stripGeomCache.get(S);
  if (!byKey) {
    byKey = new Map();
    stripGeomCache.set(S, byKey);
  }
  const hit = byKey.get(key);
  if (hit) return hit;
  const ins = p.stripPaperPx + p.stripInkPx;
  const withInner = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, inner: { x: x + ins, y: y + ins, w: w - 2 * ins, h: h - 2 * ins } });
  const page = { left: p.stripMarginXPx, right: DESIGN_W - p.stripMarginXPx, top: p.stripTopPx, bottom: DESIGN_H - p.stripTopPx };
  const side = p.masiaHoleHFrac * DESIGN_H;
  const seatX = DESIGN_W / 2 - side / 2;
  const nT = S.tiers.length;
  const wsum = S.tiers.reduce((a, b) => a + b, 0);
  const avail = page.bottom - page.top - (nT - 1) * p.stripGutterYPx;
  const rects: (Rect & { inner: Rect })[] = [];
  let hole: Rect = { x: seatX - p.masiaPadPx, y: page.top, w: side + 2 * p.masiaPadPx, h: 0 };
  let y = page.top;
  for (const [k, weightK] of S.tiers.entries()) {
    const h = (avail * weightK) / wsum;
    const ps = S.panels.map((q, i) => ({ q, i })).filter((e) => e.q.tier === k);
    const cols: { x: number; w: number; ps: typeof ps }[] = [];
    if (k === S.masia.tier) {
      hole = { x: seatX - p.masiaPadPx, y, w: side + 2 * p.masiaPadPx, h };
      const rx = hole.x + hole.w + p.stripGutterXPx;
      cols.push({ x: page.left, w: hole.x - p.stripGutterXPx - page.left, ps: ps.filter((e) => e.q.from === 'left') });
      cols.push({ x: rx, w: page.right - rx, ps: ps.filter((e) => e.q.from === 'right') });
    } else cols.push({ x: page.left, w: page.right - page.left, ps });
    for (const col of cols) {
      const ws = col.ps.reduce((a, e) => a + e.q.w, 0);
      const availW = col.w - (col.ps.length - 1) * p.stripGutterXPx;
      let x = col.x;
      for (const { q, i } of col.ps) {
        const w = (availW * q.w) / ws;
        rects[i] = withInner(x, y, w, h);
        x += w + p.stripGutterXPx;
      }
    }
    y += h + p.stripGutterYPx;
  }
  const reach = 2 * S.shadow.blurPx + Math.abs(S.shadow.dxPx) + p.stripOffPx;
  const motion = S.panels.map((q, i) => {
    const r = rects[i] ?? withInner(0, 0, 1, 1);
    const sign = q.from === 'left' ? -1 : 1;
    const D = q.from === 'left' ? r.x + r.w + reach : DESIGN_W - r.x + reach;
    return { sign, D, s: backFor(p.stripOvershootPx / D) };
  });
  const out = { rects, hole, masia: withInner(hole.x, hole.y, hole.w, hole.h), motion };
  byKey.set(key, out);
  return out;
}

function stripsState(c: Ctx): StripState[] {
  const { p, data, tl, T } = c;
  const G = stripsGeom(p, data.strips);
  return data.strips.panels.map((q, i) => {
    const r = G.rects[i]!;
    const m = G.motion[i]!;
    const atMs = tl.strips[i]!.atMs;
    const enterMs = atMs - p.stripEnterMs;
    let phase: StripState['phase'] = 'off';
    let dx = 0;
    if (T >= enterMs) {
      if (T < atMs) {
        phase = 'in';
        dx = m.sign * m.D * (1 - backOut((T - enterMs) / p.stripEnterMs, m.s));
      } else phase = 'landed';
    }
    const kb = clamp01((T - enterMs) / (tl.totalMs - enterMs));
    const x = r.x + dx;
    return {
      id: q.id,
      image: stripImage(p, i, q.id),
      phase,
      on: phase !== 'off' && x + r.w > 0 && x < DESIGN_W,
      atMs,
      dx,
      rect: { x: r.x, y: r.y, w: r.w, h: r.h },
      inner: r.inner,
      zoom: 1 + p.stripZoom * kb,
      focus: q.focus ?? [0.5, 0.5],
      cropZoom: q.zoom ?? 1,
      overlays: q.overlays ?? [],
    };
  });
}

/* ── the frame ──────────────────────────────────────────────────────────────────────────────────────────────── */

/** layer time (ms from the start of the layer's page) → scene clock */
export function sceneClock(p: PickupParams, data: PickupData, tMs: number): number {
  return Math.max(0, tMs) + (p.page === 9 ? data.words.pages['8'].pageMs : 0);
}

/** length of the layer's page, ms */
export function pageMs(p: PickupParams, data: PickupData = FILM_DATA): number {
  return data.words.pages[p.page === 9 ? '9' : '8'].pageMs;
}

/** Everything the frame at layer time `tMs` shows. Pure: the same (params, tMs, data) give the same state. */
export function pickupFrame(p: PickupParams, tMs: number, data: PickupData = FILM_DATA): PickupFrame {
  const tl = bindTimeline(data, p);
  const T = sceneClock(p, data, tMs);
  const tau = sceneTime(tl, T);
  const th = heldTime(tl, T);
  const SP = data.sprites;
  const geo = carGeom(p);
  const c: Ctx = { p, data, tl, T, tau, th, frames: SP.frames, headUnitPx: p.headUnitPerCarLen * p.carLengthFrac * DESIGN_W };
  const path = carPathPx(p, tau);
  const bob = carBobPx(p, tl, tau);

  // street layers
  const layerDefs = [
    { id: 'far' as const, image: p.bgFar, frac: p.parallaxFar, y: p.bgFarY },
    { id: 'mid' as const, image: p.bgMid, frac: p.parallaxMid, y: p.bgMidY },
    { id: 'near' as const, image: p.bgNear, frac: p.parallaxNear, y: p.bgNearY },
  ];
  const layers: LayerState[] = layerDefs.map((L) => {
    const src = SP.street[L.id];
    const period = src.period * p.bgScale;
    const shiftPx = layerShiftPx(p, L.frac, tau);
    return { id: L.id, image: L.image, x: wrapX(shiftPx, period), y: L.y, w: src.w * p.bgScale, h: src.h * p.bgScale, period, reps: Math.ceil(DESIGN_W / period) + 1, shiftPx };
  });
  const far = layers[0]!;
  const glowA = tl.actions.find((a) => a.kind === 'gag' && a.gag === 'farGlow');
  const farGlow = { k: glowA ? smoothstep01((th - glowA.fromMs) / (glowA.toMs - glowA.fromMs)) : 0, y: far.y, h: far.h, alpha: p.farGlowAlpha };

  // wheels: near ones on the road under them, far ones on the far contact line; angle = path / radius
  const nearDefs = [
    { x: p.wheelRearX, y: p.wheelRearY, r: p.wheelRearR, sx: p.wheelRearSx },
    { x: p.wheelFrontX, y: p.wheelFrontY, r: p.wheelFrontR, sx: p.wheelFrontSx },
  ];
  const nearX = nearDefs.map((q) => geo.plateX + (q.x + 0.5) * geo.s);
  const roadDy = nearX.map((x) => roadHeight(p, x + path));
  const lift = (roadDy[0]! + roadDy[1]!) / 2;
  const near: WheelState[] = nearDefs.map((q, i) => {
    const r = q.r * geo.s;
    const y = geo.plateY + (q.y + 0.5) * geo.s + roadDy[i]!;
    const drawR = r + LOOK.overlapPx;
    return { far: false, x: nearX[i]!, y, r, sx: q.sx, angle: path / r, drawR, roadY: p.roadContactY + roadDy[i]!, bottomY: y + drawR };
  });
  const farDefs = [
    { x: p.farWheelRearX, r: p.farWheelRearR, near: 0 },
    { x: p.farWheelFrontX, r: p.farWheelFrontR, near: 1 },
  ];
  const farW: WheelState[] = farDefs.map((q) => {
    const r = q.r * geo.s;
    const x = geo.plateX + (q.x + 0.5) * geo.s;
    const dy = roadHeight(p, x + path);
    const y = p.roadFarContactY + dy - r;
    const nw = near[q.near]!;
    return { far: true, x, y, r, sx: nw.sx, angle: nw.angle, drawR: r, roadY: p.roadFarContactY + dy, bottomY: y + r };
  });
  const WS = LOOK.wheelShadow;
  const wheelShadows = [...farW, ...near].map((q) => {
    const a = q.far ? WS.farAlphaK : 1;
    return {
      far: q.far,
      cx: q.x,
      cy: q.roadY,
      rx: WS.rxK * q.r * q.sx,
      ry: WS.ryK * q.r,
      alpha: WS.alpha * a,
      core: { cx: q.x + (LOOK.treadFrac * q.r * q.sx) / 2, cy: q.roadY, rx: WS.core.rxK * q.r * q.sx, ry: WS.core.ryK * q.r, alpha: WS.core.alpha * a },
    };
  });
  const bodyLen = p.carBodyW * geo.s;
  const bodyShadow = {
    cx: p.carCenterXFrac * DESIGN_W,
    cy: p.roadContactY + LOOK.bodyShadow.dyPx + lift,
    rx: LOOK.bodyShadow.rxFrac * bodyLen,
    ry: LOOK.bodyShadow.ryPx,
    alpha: clamp01(p.shadowAlpha * (1 + LOOK.shadowBobFade * bob)),
  };
  const bodyDy = bob + lift;
  const wells = near.map((q) => ({
    x: q.x,
    y: q.y - roadDy[near.indexOf(q)]! + bodyDy,
    rx: q.r * q.sx,
    ry: q.r,
    clip: { x: q.x - q.r - 8, y: q.y - q.r - 8, w: 2 * q.r + 16, h: q.r + 8 },
    rgb: p.wellRgb,
  }));

  // street sprites, behind the car, far ground first
  const cabX = geo.plateX + (p.winRearX + 0.5 * (p.winFrontX + p.winFrontW - p.winRearX)) * geo.s;
  const street: PickupFrame['street'] = [];
  const live = tl.actions
    .filter((a) => a.kind === 'street' && a.sprite && SP.frames[a.sprite])
    .map((a) => {
      const t0 = sceneTime(tl, a.fromMs);
      const t1 = sceneTime(tl, a.toMs);
      const f = SP.frames[a.sprite!]!;
      const ground = f.ground ?? 'walk';
      return { a, f, t0, t1, gy: SP.road.ground[ground] ?? p.roadContactY, depthK: SP.road.depthK[ground] ?? 1 };
    })
    .filter((e) => tau >= e.t0 && tau < e.t1)
    .sort((x, y) => x.gy - y.gy);
  for (const { a, f, t0, t1, gy, depthK } of live) {
    const u = (tau - t0) / (t1 - t0);
    const age = (tau - t0) / 1000;
    const d = f.draw ?? { ref: 'frame', axis: 'h', frac: 0.3 };
    const h = d.frac * depthK * (d.ref === 'car' ? geo.carH : DESIGN_H);
    const w = (f.w * h) / f.h;
    const off = p.streetOffFrac * w;
    const rtl = a.dir === 'rtl';
    const x0 = rtl ? DESIGN_W + off : a.enter === 'cab' ? cabX : -off;
    const x1 = rtl ? -off : DESIGN_W + off;
    const v = f.ground === 'lane-far' && f.oncoming != null ? p.speedPxS * (p.parallaxNear + f.oncoming) : null;
    const cx = v ? x0 + Math.sign(x1 - x0) * v * age : x0 + (x1 - x0) * u;
    const hop = f.step ? depthK * f.step.px * Math.abs(Math.sin(Math.PI * f.step.hz * age)) : 0;
    const heading = rtl ? 'left' : 'right';
    const flip = (f.facing === 'left' || f.facing === 'right') && f.facing !== heading;
    const m = scale(translate(IDENTITY, cx, gy - hop), flip ? -1 : 1, 1);
    street.push({
      id: a.id,
      image: packImage(p, f.pack),
      frame: a.sprite!,
      m,
      x: -w / 2,
      y: -h,
      w,
      h,
      alpha: 1,
      shadow: { cx, cy: gy, rx: 0.4 * w, ry: 9 * depthK, alpha: p.streetShadowAlpha },
    });
  }

  // windows and the family in them
  const kb = 1 + (p.cabinZoomPerS * Math.max(tau, 0)) / 1000;
  const wins: Win[] = (['rear', 'front'] as const).map((slot) => {
    const R = slot === 'rear' ? { x: p.winRearX, y: p.winRearY, w: p.winRearW, h: p.winRearH } : { x: p.winFrontX, y: p.winFrontY, w: p.winFrontW, h: p.winFrontH };
    return { slot, x: geo.plateX + R.x * geo.s, y: geo.plateY + R.y * geo.s + bodyDy, w: R.w * geo.s, h: R.h * geo.s };
  });
  const panes: PaneState[] = wins.map((w) => {
    const cast = windowCast(c, w, wins);
    const def = SP.windows[w.slot];
    return {
      slot: w.slot,
      x: w.x,
      y: w.y,
      w: w.w,
      h: w.h,
      interior: w.slot === 'rear' ? p.interiorRear : p.interiorFront,
      kb,
      sillAlpha: p.sillShadeAlpha,
      maskImage: p.windowMasks,
      mask: def.mask,
      draws: cast.draws,
      people: cast.people,
    };
  });

  // car gags
  const platePt = (q: Vec2): Vec2 => [geo.plateX + (q[0] + 0.5) * geo.s, geo.plateY + (q[1] + 0.5) * geo.s + bodyDy];
  const turnA = tl.actions.find((a) => a.kind === 'gag' && a.gag === 'turn');
  const turnLevel = turnA && th >= turnA.fromMs && th < turnA.toMs ? smoothstep01((th - turnA.fromMs) / p.turnFadeMs) * smoothstep01((turnA.toMs - th) / p.turnFadeMs) : 0;
  const wiperA = tl.actions.find((a) => a.kind === 'wiper');
  let wiper: PickupFrame['wiper'] = null;
  if (wiperA && th >= wiperA.fromMs && th < wiperA.toMs) {
    const age = th - wiperA.fromMs;
    const upMs = wiperA.toMs - wiperA.fromMs - p.wiperBackMs;
    let deg: number;
    if (age >= upMs) deg = p.wiperUpDeg + (p.wiperRestDeg - p.wiperUpDeg) * smoothstep01((age - upMs) / p.wiperBackMs);
    else {
      const seg = upMs / p.wiperJerks;
      const k = Math.min(p.wiperJerks - 1, Math.floor(age / seg));
      const ag = age - k * seg;
      const at = (n: number) => p.wiperRestDeg + ((p.wiperUpDeg - p.wiperRestDeg) * n) / p.wiperJerks;
      const x = clamp01(ag / p.wiperJerkMs);
      const TR = LOOK.wiper.tremble;
      const trem = ag > p.wiperJerkMs ? TR.deg * Math.sin((2 * Math.PI * TR.hz * (ag - p.wiperJerkMs)) / 1000) : 0;
      deg = at(k) + (at(k + 1) - at(k)) * (1 - (1 - x) ** 3) + trem;
    }
    const [x, y] = platePt(LOOK.wiper.pivot);
    wiper = { x, y, len: LOOK.wiper.lenPx * geo.s, deg };
  }
  const tapeA = tl.actions.find((a) => a.kind === 'tape');
  const tape: PickupFrame['tape'] = [];
  if (tapeA && activeAt(tl, tapeA, th)) {
    const [x, y] = platePt(LOOK.tape.at);
    for (const s of LOOK.tape.strips) {
      const age = th - tapeA.fromMs - s.delayMs;
      if (age < 0) continue;
      const u = clamp01(age / p.tapeSlapMs);
      tape.push({ x, y, deg: s.deg, k: LOOK.tape.slapFrom + (1 - LOOK.tape.slapFrom) * (1 - (1 - u) ** 3), alpha: clamp01((2 * age) / p.tapeSlapMs), w: s.w * geo.s, h: s.h * geo.s });
    }
  }

  // strips and the Masia panel
  const strips = stripsState(c);
  const G = stripsGeom(p, data.strips);
  const fill = smoothstep01((T - tl.fillFromMs) / p.masiaFillMs);

  return {
    page: p.page,
    tMs,
    T,
    tau,
    th,
    pathPx: path,
    bobPx: bob,
    liftPx: lift,
    layers,
    farGlow,
    street,
    car: { image: p.car, x: geo.plateX, y: geo.plateY + bodyDy, w: SP.car.w * geo.s, h: SP.car.h * geo.s, s: geo.s },
    bodyShadow,
    wheelShadows,
    wheels: [...farW, ...near],
    wells,
    panes,
    turn: { level: turnLevel, pts: SP.car.turnPts.map(platePt), glowPx: p.turnGlowPx },
    wiper,
    tape,
    bubble: bubbleState(c, geo, bodyDy),
    strips,
    masia: { image: p.masiaPanel, rect: { x: G.masia.x, y: G.masia.y, w: G.masia.w, h: G.masia.h }, inner: G.masia.inner, fill },
    stripLook: { shadow: data.strips.shadow, paperRgb: data.strips.paperRgb, inkRgb: data.strips.inkRgb, paperPx: p.stripPaperPx, inkPx: p.stripInkPx },
    paper: { image: p.paper, alpha: p.paperAlpha, vignetteAlpha: p.vignetteAlpha },
    active: tl.actions.filter((a) => activeAt(tl, a, th)).map((a) => a.id),
  };
}
