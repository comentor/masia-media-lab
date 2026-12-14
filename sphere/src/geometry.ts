/**
 * The meshes of both bodies as plain arrays (no three.js here), built at rest: nest closed, rails folded, capsule docked, hatch
 * shut. Motion is not baked into vertices: `pose.ts` says how each moving part turns or slides, and `scene.ts` sets it as a
 * matrix. So the vertices are the same at every pose and every skin, which is what the geometry hash checks.
 *
 * Coordinates. The home sphere: centre at the origin, rotor axis +Y, sphere parameters as three's `SphereGeometry` (phi around
 * from -X, theta from the +Y pole). The nest faces +Z: n0 = +Z (out of the nest), eT = +X (the way the rim moves, where the
 * capsule flies), eM = +Y. The capsule: centre at the origin, +Y up (top hatch), +X forward, +Z right.
 *
 * UVs are the whole skin's: u = phi / 2pi, v = 1 - theta / pi, times the number of atlas tiles across the body (2 x 2 on the home
 * sphere, 1 x 1 on the capsule). One 16 x 10 scute atlas therefore dresses both, every scute on its own cell.
 */
import { add, cross, dot, len, mul, norm, sub, type Vec3 } from '@masia-media-lab/city/vec3';
import { CAPSULE, HOME, RENDER_PROPORTIONS, isNestScute, nestRect, type Dims, type Rect } from './model';

export interface Arrays {
  pos: number[];
  nrm: number[];
  uv: number[];
  col: number[];
  idx: number[];
}

export const emptyArrays = (): Arrays => ({ pos: [], nrm: [], uv: [], col: [], idx: [] });

/** Direction on the sphere for (phi, theta), as three's `SphereGeometry` lays them out. */
export function sphereDir(phi: number, theta: number): Vec3 {
  const s = Math.sin(theta);
  return [-Math.cos(phi) * s, Math.cos(theta), Math.sin(phi) * s];
}

/** Tiles of the atlas across each body. */
export const UV_TILES = {
  home: [HOME.cols / CAPSULE.cols, HOME.rows / CAPSULE.rows] as const,
  capsule: [1, 1] as const,
};

interface BandOpts {
  readonly segW: number;
  readonly segH: number;
  /** Atlas tiles across the body (u, v). */
  readonly tiles: readonly [number, number];
  /** Faces and normals turned inward (the inner face of a shell). */
  readonly flip?: boolean;
  /** No UVs (frame material). */
  readonly noUv?: boolean;
  /** Per-vertex colour (RGB 0..1): the scute's tone. */
  readonly color?: readonly [number, number, number];
}

/** A patch of sphere of radius r over a parameter rectangle. */
export function pushBand(out: Arrays, r: number, b: Rect, o: BandOpts): void {
  const base = out.pos.length / 3;
  const row = o.segW + 1;
  for (let iy = 0; iy <= o.segH; iy += 1) {
    const theta = b.theta0 + (b.dTheta * iy) / o.segH;
    for (let ix = 0; ix <= o.segW; ix += 1) {
      const phi = b.phi0 + (b.dPhi * ix) / o.segW;
      const n = sphereDir(phi, theta);
      const k = o.flip ? -1 : 1;
      out.pos.push(n[0] * r, n[1] * r, n[2] * r);
      out.nrm.push(n[0] * k, n[1] * k, n[2] * k);
      if (!o.noUv) out.uv.push((o.tiles[0] * phi) / (2 * Math.PI), o.tiles[1] * (1 - theta / Math.PI));
      if (o.color) out.col.push(o.color[0], o.color[1], o.color[2]);
    }
  }
  for (let iy = 0; iy < o.segH; iy += 1) {
    for (let ix = 0; ix < o.segW; ix += 1) {
      const a = base + iy * row + ix + 1;
      const bb = base + iy * row + ix;
      const c = base + (iy + 1) * row + ix;
      const d = base + (iy + 1) * row + ix + 1;
      if (o.flip) out.idx.push(a, d, bb, bb, d, c);
      else out.idx.push(a, bb, d, bb, c, d);
    }
  }
}

/** A point of a parameter rectangle at (u, v) in [0, 1]^2, on radius r. */
export function rectPoint(rect: Rect, r: number, u: number, v: number): Vec3 {
  return mul(sphereDir(rect.phi0 + rect.dPhi * u, rect.theta0 + rect.dTheta * v), r);
}

/** The rectangle's outline in (u, v), n points per side, closed, clockwise from the north-west corner. */
export function rectLoop(n: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i += 1) pts.push([i / n, 0]);
  for (let i = 0; i < n; i += 1) pts.push([1, i / n]);
  for (let i = 0; i < n; i += 1) pts.push([1 - i / n, 1]);
  for (let i = 0; i < n; i += 1) pts.push([0, 1 - i / n]);
  return pts;
}

/** A band of quads between two closed loops of the same length (both faces drawn by the material). */
export function pushStrip(out: Arrays, a: readonly Vec3[], b: readonly Vec3[]): void {
  const base = out.pos.length / 3;
  const n = a.length;
  for (let i = 0; i < n; i += 1) {
    const p = a[i] as Vec3;
    const q = b[i] as Vec3;
    out.pos.push(p[0], p[1], p[2], q[0], q[1], q[2]);
  }
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    out.idx.push(base + 2 * i, base + 2 * i + 1, base + 2 * j, base + 2 * i + 1, base + 2 * j + 1, base + 2 * j);
  }
}

function perpendicular(t: Vec3): Vec3 {
  return norm(cross(t, Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
}

/** A tube of radius r along a polyline, `seg` sides; the frame is carried parallel so an arc does not twist. Open ends. */
export function pushTube(out: Arrays, pts: readonly Vec3[], r: number, seg: number): void {
  const n = pts.length;
  if (n < 2) return;
  const base = out.pos.length / 3;
  let prev: Vec3 | null = null;
  for (let i = 0; i < n; i += 1) {
    const p = pts[i] as Vec3;
    const tan = norm(sub(pts[Math.min(n - 1, i + 1)] as Vec3, pts[Math.max(0, i - 1)] as Vec3));
    let nn: Vec3 = prev ? norm(sub(prev, mul(tan, dot(prev, tan)))) : perpendicular(tan);
    if (len(nn) < 1e-6) nn = perpendicular(tan);
    prev = nn;
    const bb = cross(tan, nn);
    for (let k = 0; k < seg; k += 1) {
      const a = (2 * Math.PI * k) / seg;
      const dir = add(mul(nn, Math.cos(a)), mul(bb, Math.sin(a)));
      const q = add(p, mul(dir, r));
      out.pos.push(q[0], q[1], q[2]);
      out.nrm.push(dir[0], dir[1], dir[2]);
    }
  }
  for (let i = 0; i < n - 1; i += 1) {
    for (let k = 0; k < seg; k += 1) {
      const a = base + i * seg + k;
      const b = base + i * seg + ((k + 1) % seg);
      out.idx.push(a, a + seg, b, b, a + seg, b + seg);
    }
  }
}

/** A flat ribbon: centre points and the half-width vector at each. */
export function pushRibbon(out: Arrays, pts: readonly Vec3[], side: readonly Vec3[]): void {
  const base = out.pos.length / 3;
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i] as Vec3;
    const s = side[i] as Vec3;
    const a = add(p, s);
    const b = sub(p, s);
    out.pos.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  }
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = base + 2 * i;
    out.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
}

/** A circle of points around centre c in the plane of unit vectors e1, e2, from angle a0 to a1. */
export function arc(c: Vec3, e1: Vec3, e2: Vec3, r: number, n: number, a0 = 0, a1 = 2 * Math.PI): Vec3[] {
  const out: Vec3[] = [];
  for (let k = 0; k <= n; k += 1) {
    const a = a0 + ((a1 - a0) * k) / n;
    out.push(add(c, add(mul(e1, Math.cos(a) * r), mul(e2, Math.sin(a) * r))));
  }
  return out;
}

// -- the nest's frame and petals ----------------------------------------------------------------------------------------------

export const N0: Vec3 = [0, 0, 1];
export const ET: Vec3 = [1, 0, 0];
export const EM: Vec3 = [0, 1, 0];

/** The four petals: (column 0|1 along +phi, band 0 north | 1 south) and the outer edge each hinges on, as a pinwheel. */
export const PETALS = [
  { c: 0, b: 0, edge: 'n' },
  { c: 1, b: 0, edge: 'e' },
  { c: 1, b: 1, edge: 's' },
  { c: 0, b: 1, edge: 'w' },
] as const;

export function petalRect(nest: Rect, c: 0 | 1, b: 0 | 1): Rect {
  const dp = nest.dPhi / 2;
  const dt = nest.dTheta / 2;
  return { phi0: nest.phi0 + c * dp, dPhi: dp, theta0: nest.theta0 + b * dt, dTheta: dt };
}

/** A petal's hinge: a point on it, its unit direction, and the sign of the angle that swings the petal outward. */
export interface Hinge {
  readonly at: Vec3;
  /** The other end of the hinge line (for a pin drawn along it). */
  readonly to: Vec3;
  readonly axis: Vec3;
  readonly sign: 1 | -1;
}

/** Rotate p about the line through a with unit direction u by `ang` (Rodrigues). */
export function rotAbout(p: Vec3, a: Vec3, u: Vec3, ang: number): Vec3 {
  const v = sub(p, a);
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return add(a, add(add(mul(v, c), mul(cross(u, v), s)), mul(u, dot(u, v) * (1 - c))));
}

export function petalHinges(d: Dims): Hinge[] {
  const nest = nestRect(d);
  return PETALS.map((p) => {
    const rect = petalRect(nest, p.c, p.b);
    const at = (u: number, v: number): Vec3 => rectPoint(rect, d.R, u, v);
    const [A, B] = p.edge === 'n' ? [at(0, 0), at(1, 0)] : p.edge === 's' ? [at(0, 1), at(1, 1)] : p.edge === 'e' ? [at(1, 0), at(1, 1)] : [at(0, 0), at(0, 1)];
    const axis = norm(sub(B, A));
    const centre = at(0.5, 0.5);
    const sign = len(rotAbout(centre, A, axis, 0.05)) < len(centre) ? -1 : 1;
    return { at: A, to: B, axis, sign };
  });
}

// -- skin tone ---------------------------------------------------------------------------------------------------------------

/** A colour per scute that multiplies the atlas: white for `uniform`; fresh turquoise to aged olive for `patina`. */
export type ToneOf = (col: number, row: number) => readonly [number, number, number];

const WHITE = [1, 1, 1] as const;
export const uniformTone: ToneOf = () => WHITE;

// -- the home sphere ---------------------------------------------------------------------------------------------------------

/** Segments per scute of the home sphere (4 x 4: 128 around the equator). */
export const HOME_SEG = 4;
/** Segments per scute of the capsule. */
export const CAPSULE_SEG = 4;

export interface HomeArrays {
  readonly skin: Arrays;
  readonly petals: { readonly outer: Arrays; readonly under: Arrays; readonly hinge: Arrays }[];
  readonly socket: Arrays;
  readonly well: Arrays;
  readonly cradle: Arrays;
  readonly glow: Arrays;
  readonly nestSeams: Arrays;
}

/** The home sphere's skin with no nest cut in it: every one of its 32 x 20 scutes (a second sphere without a nest of its own). */
export function wholeSkinArrays(d: Dims, tone: ToneOf): Arrays {
  const skin = emptyArrays();
  for (let row = 0; row < HOME.rows; row += 1) {
    for (let col = 0; col < HOME.cols; col += 1) {
      const rect = { phi0: col * d.dPhi, dPhi: d.dPhi, theta0: row * d.dTheta, dTheta: d.dTheta };
      pushBand(skin, d.R, rect, { segW: HOME_SEG, segH: HOME_SEG, tiles: UV_TILES.home, color: tone(col, row) });
    }
  }
  return skin;
}

export function homeArrays(d: Dims, tone: ToneOf): HomeArrays {
  const tiles = UV_TILES.home;
  const skin = emptyArrays();
  for (let row = 0; row < HOME.rows; row += 1) {
    for (let col = 0; col < HOME.cols; col += 1) {
      if (isNestScute(col, row)) continue;
      const rect = { phi0: col * d.dPhi, dPhi: d.dPhi, theta0: row * d.dTheta, dTheta: d.dTheta };
      pushBand(skin, d.R, rect, { segW: HOME_SEG, segH: HOME_SEG, tiles, color: tone(col, row) });
    }
  }
  const nest = nestRect(d);
  const firstCol = Math.round(nest.phi0 / d.dPhi);
  const firstRow = Math.round(nest.theta0 / d.dTheta);
  const hinges = petalHinges(d);
  const petals = PETALS.map((p, i) => {
    const rect = petalRect(nest, p.c, p.b);
    const outer = emptyArrays();
    pushBand(outer, d.R, rect, { segW: HOME_SEG, segH: HOME_SEG, tiles, color: tone(firstCol + p.c, firstRow + p.b) });
    const under = emptyArrays();
    pushBand(under, d.R - d.T, rect, { segW: HOME_SEG, segH: HOME_SEG, tiles, flip: true, noUv: true });
    const loop = rectLoop(HOME_SEG);
    pushStrip(under, loop.map(([u, v]) => rectPoint(rect, d.R, u, v)), loop.map(([u, v]) => rectPoint(rect, d.R - d.T, u, v)));
    // The hinge: a pin along the outer edge inside the skin (R - T/2), so nothing sticks out when the nest is shut.
    const hinge = emptyArrays();
    const h = hinges[i] as Hinge;
    pushTube(hinge, [mul(h.at, (d.R - d.T / 2) / d.R), mul(h.to, (d.R - d.T / 2) / d.R)], d.T * 0.4, 8);
    return { outer, under, hinge };
  });

  // The rim of the hole (skin edge) and the well: a straight shaft along -n0 down to the floor.
  const loop = rectLoop(8);
  const rimOuter = loop.map(([u, v]) => rectPoint(nest, d.R, u, v));
  const rimInner = loop.map(([u, v]) => rectPoint(nest, d.R - d.T, u, v));
  const socket = emptyArrays();
  pushStrip(socket, rimOuter, rimInner);
  const well = emptyArrays();
  const bottom = rimInner.map((p) => sub(p, mul(N0, dot(p, N0) - d.wellBottom)));
  pushStrip(well, rimInner, bottom);
  const fc = mul(N0, d.wellBottom);
  const fb = well.pos.length / 3;
  well.pos.push(fc[0], fc[1], fc[2]);
  for (const p of bottom) well.pos.push(p[0], p[1], p[2]);
  for (let k = 0; k < bottom.length; k += 1) well.idx.push(fb, fb + 1 + k, fb + 1 + ((k + 1) % bottom.length));

  // The cradle: a ring below the docked capsule's centre that its top sits in, and amber light under it and around the mouth.
  const cradleC = mul(N0, d.cDock - d.cradleDepth);
  const cradle = emptyArrays();
  pushTube(cradle, arc(cradleC, ET, EM, d.cradleR + d.sleeveR, 48), d.sleeveR, 12);
  const glow = emptyArrays();
  pushTube(glow, arc(sub(cradleC, mul(N0, d.sleeveR * 2)), ET, EM, d.cradleR + d.sleeveR, 48), d.sleeveR * 0.55, 10);
  pushTube(glow, arc(mul(N0, d.R - d.T - d.sleeveR * 2), ET, EM, Math.min(d.nestH, d.nestW) / 2 - d.sleeveR * 3, 48), d.sleeveR * 0.4, 10);

  // The nest's seams when it is shut: outline and cross, a lit ribbon 4 mm above the skin.
  const nestSeams = emptyArrays();
  const w = RENDER_PROPORTIONS.seamW * 2;
  const line = (u0: number, v0: number, u1: number, v1: number): void => {
    const pts: Vec3[] = [];
    const side: Vec3[] = [];
    const along = norm(sub(rectPoint(nest, d.R, u1, v1), rectPoint(nest, d.R, u0, v0)));
    for (let k = 0; k <= 16; k += 1) {
      const p = rectPoint(nest, d.R + RENDER_PROPORTIONS.seamLift, u0 + ((u1 - u0) * k) / 16, v0 + ((v1 - v0) * k) / 16);
      pts.push(p);
      side.push(mul(norm(cross(norm(p), along)), w / 2));
    }
    pushRibbon(nestSeams, pts, side);
  };
  line(0, 0, 1, 0); line(1, 0, 1, 1); line(1, 1, 0, 1); line(0, 1, 0, 0); line(0.5, 0, 0.5, 1); line(0, 0.5, 1, 0.5);
  return { skin, petals, socket, well, cradle, glow, nestSeams };
}

/** The two rails stand on the nest's back diagonals (-eT +- eM): the capsule leaves the sled along +eT and touches neither. */
export const RAIL_DIRS: readonly Vec3[] = [norm(add(mul(ET, -1), EM)), norm(sub(mul(ET, -1), EM))];

export interface RailArrays {
  /** Fixed: the sleeve and the ring at its mouth. */
  readonly fixed: Arrays;
  /** Slides out by half the extension: the first knee and its ring. */
  readonly knee1: Arrays;
  /** Slides out by the whole extension: the second knee and the buffer at its tip. */
  readonly knee2: Arrays;
  /** Slides with the second knee: the half-ring sled and its three paws on the capsule. */
  readonly sled: Arrays;
}

export function railArrays(d: Dims): RailArrays {
  const fixed = emptyArrays();
  const knee1 = emptyArrays();
  const knee2 = emptyArrays();
  const T = d.T;
  for (const rd of RAIL_DIRS) {
    const lat = mul(rd, d.railOffset);
    const at = (r: number): Vec3 => add(mul(N0, r), lat);
    const foot = d.cDock - d.sleeveL;
    pushTube(fixed, [at(foot), at(d.cDock)], d.sleeveR, 12);
    pushTube(fixed, [at(d.cDock - T / 8), at(d.cDock + T / 8)], d.sleeveR * 1.15, 12);
    pushTube(knee1, [at(foot), at(d.cDock)], d.knee1R, 12);
    pushTube(knee1, [at(d.cDock - T / 8), at(d.cDock + T / 8)], d.knee1R * 1.3, 12);
    pushTube(knee2, [at(foot), at(d.cDock)], d.knee2R, 12);
    pushTube(knee2, [at(d.cDock + T * 0.05), at(d.cDock + T * 0.5)], d.sleeveR * 1.5, 12);
  }
  // The sled: a half ring in the capsule's equator plane, open toward +eT, and three paws reaching to the capsule's skin.
  const sled = emptyArrays();
  const c = mul(N0, d.cDock);
  pushTube(sled, arc(c, ET, EM, d.railOffset, 32, Math.PI / 2, (3 * Math.PI) / 2), d.knee2R * 1.2, 12);
  for (const a of [Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
    const dir = add(mul(ET, Math.cos(a)), mul(EM, Math.sin(a)));
    pushTube(sled, [add(c, mul(dir, d.railOffset)), add(c, mul(dir, d.cr + RENDER_PROPORTIONS.clearM + d.knee2R))], d.knee2R, 8);
  }
  return { fixed, knee1, knee2, sled };
}

// -- the capsule -------------------------------------------------------------------------------------------------------------

export interface CapsuleArrays {
  readonly skin: Arrays;
  readonly inner: Arrays;
  readonly seams: Arrays;
  readonly hatchTop: Arrays;
  readonly hatchBottom: Arrays;
  /** The lids' inner faces (plain, turned inward) and their cut edges: an open lid shows them. */
  readonly hatchTopBack: Arrays;
  readonly hatchBottomBack: Arrays;
  readonly rims: Arrays;
}

/** The top hatch's hinge in capsule coordinates: on the rim at -X (the lid swings back, away from the pilot). */
export function hatchHinge(d: Dims): Hinge {
  const at = mul(sphereDir(0, d.hatchTheta), d.cr);
  const axis: Vec3 = [0, 0, 1];
  const centre: Vec3 = [0, d.cr, 0];
  const sign = len(rotAbout(centre, at, axis, 0.1)) < len(centre) ? -1 : 1;
  return { at, to: add(at, axis), axis, sign };
}

export function capsuleArrays(d: Dims, tone: ToneOf): CapsuleArrays {
  const tiles = UV_TILES.capsule;
  const th0 = d.hatchTheta;
  const th1 = Math.PI - d.hatchTheta;
  const skin = emptyArrays();
  const inner = emptyArrays();
  for (let row = 0; row < CAPSULE.rows; row += 1) {
    const a = Math.max(th0, row * d.cdTheta);
    const b = Math.min(th1, (row + 1) * d.cdTheta);
    for (let col = 0; col < CAPSULE.cols; col += 1) {
      const rect = { phi0: col * d.cdPhi, dPhi: d.cdPhi, theta0: a, dTheta: b - a };
      pushBand(skin, d.cr, rect, { segW: CAPSULE_SEG, segH: CAPSULE_SEG, tiles, color: tone(col, row) });
      pushBand(inner, d.cr - d.ct, rect, { segW: 2, segH: 2, tiles, flip: true, noUv: true });
    }
  }
  // Seams: meridians, parallels and the two hatch rims, ribbons just above the skin.
  const seams = emptyArrays();
  const rs = d.cr + RENDER_PROPORTIONS.seamLift;
  const hw = RENDER_PROPORTIONS.seamW / 2;
  for (let c = 0; c < CAPSULE.cols; c += 1) {
    const phi = c * d.cdPhi;
    const pts: Vec3[] = [];
    const side: Vec3[] = [];
    for (let i = 0; i <= 40; i += 1) {
      pts.push(mul(sphereDir(phi, th0 + ((th1 - th0) * i) / 40), rs));
      side.push([Math.sin(phi) * hw, 0, Math.cos(phi) * hw]);
    }
    pushRibbon(seams, pts, side);
  }
  const parallels = [th0, th1];
  for (let r = 1; r < CAPSULE.rows; r += 1) parallels.push(r * d.cdTheta);
  for (const th of parallels) {
    const pts: Vec3[] = [];
    const side: Vec3[] = [];
    for (let i = 0; i <= 96; i += 1) {
      const phi = (2 * Math.PI * i) / 96;
      pts.push(mul(sphereDir(phi, th), rs));
      side.push(mul([-Math.cos(phi) * Math.cos(th), -Math.sin(th), Math.sin(phi) * Math.cos(th)], hw));
    }
    pushRibbon(seams, pts, side);
  }
  // Hatches: a cap of skin on each pole (outer face with the atlas, inner face plain) and the cut edge of the skin around it.
  const capRect = (top: boolean): Rect => ({ phi0: 0, dPhi: 2 * Math.PI, theta0: top ? 0 : th1, dTheta: d.hatchTheta });
  const cap = (top: boolean): Arrays => {
    const lid = emptyArrays();
    pushBand(lid, d.cr, capRect(top), { segW: 24, segH: 3, tiles, color: tone(0, top ? 0 : CAPSULE.rows - 1) });
    return lid;
  };
  const capBack = (top: boolean): Arrays => {
    const back = emptyArrays();
    pushBand(back, d.cr - d.ct, capRect(top), { segW: 24, segH: 3, tiles, flip: true, noUv: true });
    const th = top ? th0 : th1;
    const outer: Vec3[] = [];
    const innerLoop: Vec3[] = [];
    for (let i = 0; i < 32; i += 1) {
      const phi = (2 * Math.PI * i) / 32;
      outer.push(mul(sphereDir(phi, th), d.cr));
      innerLoop.push(mul(sphereDir(phi, th), d.cr - d.ct));
    }
    pushStrip(back, outer, innerLoop);
    return back;
  };
  const hatchTop = cap(true);
  const hatchBottom = cap(false);
  const hatchTopBack = capBack(true);
  const hatchBottomBack = capBack(false);
  const rims = emptyArrays();
  for (const th of [th0, th1]) {
    const outer: Vec3[] = [];
    const innerLoop: Vec3[] = [];
    for (let i = 0; i < 32; i += 1) {
      const phi = (2 * Math.PI * i) / 32;
      outer.push(mul(sphereDir(phi, th), d.cr));
      innerLoop.push(mul(sphereDir(phi, th), d.cr - d.ct));
    }
    pushStrip(rims, outer, innerLoop);
  }
  return { skin, inner, seams, hatchTop, hatchBottom, hatchTopBack, hatchBottomBack, rims };
}
