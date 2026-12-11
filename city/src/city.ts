/**
 * The generator: `buildCity(seed)` turns a seed into every array the scene draws. No three.js, no clock, no Math.random:
 * the same seed gives the same bytes in node (tests) and in the page (render), which is what `geometryHash` checks.
 *
 * The rule, in the order it runs:
 *   1. LAYERS   three geodesic spheres around the city sphere (skin), frequencies 2 / 4 / 8, 3302 m apart.
 *               A vertex is a NODE: 42 + 162 + 642 = 846.
 *   2. AVENUES  a direction that appears once keeps going straight out: the parent of a node is the node of the same
 *               direction one layer down (layer 1: the skin, which makes that node a GATE). A node whose direction is new
 *               has no parent; it is "born on a hoop".
 *   3. HOOPS    every edge of every layer sphere is a straight strut between neighbours: 120 + 480 + 1920 = 2520.
 *   4. NODES    a node is three equal discs on its avenue axis (transport, life, cradles). The outer disc carries 12
 *               cradles on its rim; each cradle holds a GRONO (one family: a heart sphere and nine homes).
 *   5. SEED     the seed picks which 18 nodes stay empty (dark), which 7 of 9 homes are settled, and every colour jitter.
 *   6. LOD      the seed node and its 4 nearest neighbours draw every home as a sphere; all other gronos are one blob.
 */
import { geodesic, dirKey, type Geodesic } from './geodesic';
import { geometryHash, type Numeric } from './hash';
import { rngFor, shuffled } from './rng';
import {
  AVENUE_R, CRADLES_PER_NODE, DETAIL_NODES, DISC_PITCH, DISC_R, DISC_T, EMPTY_NODES, FAR_BLOB_R, GATE_PAD_R, GRONO_AXIS_M,
  GRONO_BOUND_M, HEART_FREQ, HOMES_PER_GRONO, HOOP_R, K0_R, LAYER_FREQ, LAYER_R, SEED_DIR, SETTLED_HOMES, SKIN_FREQ, SKIN_R, STAR_COUNT,
} from './params';
import { add, cross, dist, mul, norm, perpendicular, sub, type Vec3 } from './vec3';

export interface CityNode {
  readonly p: Vec3;
  /** Unit direction out of the city: the avenue axis. */
  readonly dir: Vec3;
  readonly layer: 1 | 2 | 3;
  /** Index on its layer's geodesic sphere. */
  readonly index: number;
  /** Node of the same direction one layer down; -1 for a gate (the skin is its parent) or a node born on a hoop. */
  readonly parent: number;
  readonly empty: boolean;
}

/** Instanced draw: one 4x4 column-major matrix and one 0xRRGGBB colour per instance. */
export interface Instances {
  readonly count: number;
  readonly matrices: Float32Array;
  readonly colors: Uint32Array;
}

export interface City {
  readonly seed: number;
  readonly nodes: readonly CityNode[];
  /** Nodes of layer 1: the avenue starts on the skin there. */
  readonly gates: readonly number[];
  readonly seedNode: number;
  readonly detailNodes: readonly number[];
  /** The Masia sphere: heart of the first grono, on the first cradle of the seed node. */
  readonly hero: { readonly center: Vec3; readonly node: number };
  readonly counts: {
    readonly nodes: number; readonly gates: number; readonly avenues: number; readonly hoops: number; readonly cradles: number;
    readonly gronos: number; readonly emptyNodes: number; readonly detailGronos: number; readonly spheres: number;
  };
  readonly parts: {
    readonly skin: { readonly positions: Float32Array; readonly colors: Float32Array };
    readonly skinLit: { readonly positions: Float32Array };
    readonly hero: { readonly positions: Float32Array; readonly colors: Float32Array };
    readonly stars: Float32Array;
    readonly discs: Instances; readonly avenues: Instances; readonly hoops: Instances; readonly gatePads: Instances;
    readonly blobs: Instances; readonly homesLit: Instances; readonly homesDark: Instances;
  };
  /** Content hash of every array above. */
  readonly hash: string;
}

// -- matrices ---------------------------------------------------------------------------------------------------------

/** Column-major matrix with the local Y axis along `axis`, scaled (sx, sy, sz), placed at `p`. Right-handed: z = x cross y. */
function basis(p: Vec3, axis: Vec3, sx: number, sy: number, sz: number): number[] {
  const y = norm(axis);
  const x = perpendicular(y);
  const z = cross(x, y);
  return [x[0] * sx, x[1] * sx, x[2] * sx, 0, y[0] * sy, y[1] * sy, y[2] * sy, 0, z[0] * sz, z[1] * sz, z[2] * sz, 0, p[0], p[1], p[2], 1];
}

/** Unit cylinder (radius 1, height 1, axis Y) stretched between two points. */
function segment(a: Vec3, b: Vec3, radius: number): number[] {
  const d = sub(b, a);
  return basis(mul(add(a, b), 0.5), d, radius, Math.hypot(d[0], d[1], d[2]), radius);
}

class InstanceList {
  private readonly m: number[] = [];
  private readonly c: number[] = [];
  push(matrix: number[], color: number): void { this.m.push(...matrix); this.c.push(color); }
  get count(): number { return this.c.length; }
  build(): Instances { return { count: this.c.length, matrices: Float32Array.from(this.m), colors: Uint32Array.from(this.c) }; }
}

// -- colour -----------------------------------------------------------------------------------------------------------

const clamp8 = (x: number): number => Math.max(0, Math.min(255, Math.round(x)));
/** Scale an 0xRRGGBB colour by a factor. */
function tone(hex: number, k: number): number {
  return (clamp8(((hex >> 16) & 255) * k) << 16) | (clamp8(((hex >> 8) & 255) * k) << 8) | clamp8((hex & 255) * k);
}
function mixHex(a: number, b: number, w: number): number {
  const ch = (s: number): number => clamp8((((a >> s) & 255) * (1 - w)) + (((b >> s) & 255) * w));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
const rgb01 = (hex: number): [number, number, number] => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

const HEART_PALETTE = [0x2d6d8e, 0x3f8fb5, 0xd8c48c, 0x6fc3b2, 0x1f4261, 0x9fb7bf] as const;
const HOME_PALETTE = [0x3f8fb5, 0x6fc3b2, 0xd8c48c, 0x5b7fb8] as const;
const DISC_ROLE = { transport: 0x262d36, life: 0x2f5d68, cradles: 0x2b3542, empty: 0x10141a } as const;
const SKIN_BASE = 0x35574a;

// -- the generator ----------------------------------------------------------------------------------------------------

/** Cell of a unit direction on a (cols x rows) longitude/latitude grid; the same grid colours the heart and the skin. */
function cellOf(d: Vec3, cols: number, rows: number): number {
  const u = (Math.atan2(d[2], d[0]) / (2 * Math.PI) + 0.5) * cols;
  const v = (Math.asin(Math.max(-1, Math.min(1, d[1]))) / Math.PI + 0.5) * rows;
  return Math.min(rows - 1, Math.floor(v)) * cols + (Math.floor(u) % cols);
}

type FaceVerts = [Vec3, Vec3, Vec3];
const faceVerts = (g: Geodesic, f: readonly [number, number, number]): FaceVerts => f.map((v) => g.verts[v] as Vec3) as FaceVerts;
const centroidOf = ([a, b, c]: FaceVerts): Vec3 => norm([a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]]);

/** Flat-shaded sphere of `radius` from a geodesic sphere, coloured per face by `colorOf(face centroid)` (colours as 0..1 sRGB). */
function paintedSphere(g: Geodesic, radius: number, colorOf: (centroid: Vec3) => number) {
  const positions = new Float32Array(g.faces.length * 9);
  const colors = new Float32Array(g.faces.length * 9);
  g.faces.forEach((f, i) => {
    const tri = faceVerts(g, f);
    const rgb = rgb01(colorOf(centroidOf(tri)));
    tri.forEach((v, k) => {
      positions.set([v[0] * radius, v[1] * radius, v[2] * radius], i * 9 + k * 3);
      colors.set(rgb, i * 9 + k * 3);
    });
  });
  return { positions, colors };
}

export function buildCity(seed: number): City {
  // 1-2. layers, nodes, avenues, hoops ---------------------------------------------------------------------------------
  const nodes: CityNode[] = [];
  const gates: number[] = [];
  const avenueSegs: { a: Vec3; b: Vec3; r: number }[] = [];
  const hoopSegs: { a: Vec3; b: Vec3 }[] = [];
  const lastByDir = new Map<string, number>();
  LAYER_FREQ.forEach((f, li) => {
    const g = geodesic(f);
    const r = LAYER_R[li] as number;
    const layer = (li + 1) as 1 | 2 | 3;
    const ids = g.verts.map((d, index) => {
      const parent = lastByDir.get(dirKey(d)) ?? -1;
      const id = nodes.length;
      nodes.push({ p: mul(d, r), dir: d, layer, index, parent, empty: false });
      if (layer === 1) {
        gates.push(id);
        avenueSegs.push({ a: mul(d, SKIN_R), b: mul(d, r), r: AVENUE_R[0] as number });
      } else if (parent >= 0) {
        avenueSegs.push({ a: (nodes[parent] as CityNode).p, b: mul(d, r), r: AVENUE_R[li] as number });
      }
      return id;
    });
    g.verts.forEach((d, index) => lastByDir.set(dirKey(d), ids[index] as number));
    for (const [a, b] of g.edges) hoopSegs.push({ a: (nodes[ids[a] as number] as CityNode).p, b: (nodes[ids[b] as number] as CityNode).p });
  });

  // 5. seed choices: the seed node, the nodes drawn in detail, the empty nodes ------------------------------------------
  const seedNode = nodes.findIndex((n) => n.layer === 2 && dist(n.dir, SEED_DIR) < 1e-9);
  if (seedNode < 0) throw new Error('buildCity: the seed avenue (+X) is not a vertex of the layer-2 sphere');
  const seedP = (nodes[seedNode] as CityNode).p;
  const detailNodes = nodes
    .map((n, i) => ({ i, d: dist(n.p, seedP) }))
    .sort((x, y) => x.d - y.d || x.i - y.i)
    .slice(0, DETAIL_NODES)
    .map((x) => x.i);
  const protectedNodes = new Set(detailNodes);
  const emptyIds = shuffled(nodes.map((_, i) => i).filter((i) => !protectedNodes.has(i)), rngFor(seed, 'empty-nodes')).slice(0, EMPTY_NODES).sort((a, b) => a - b);
  const empty = new Set(emptyIds);
  nodes.forEach((n, i) => { if (empty.has(i)) (nodes as CityNode[])[i] = { ...n, empty: true }; });

  // 4. discs and gronos --------------------------------------------------------------------------------------------------
  const discs = new InstanceList();
  const blobs = new InstanceList();
  const homesLit = new InstanceList();
  const homesDark = new InstanceList();
  const spinRng = rngFor(seed, 'cradle-spin');
  const groRng = rngFor(seed, 'grono');
  const detail = new Set(detailNodes);
  let gronos = 0;
  let detailGronos = 0;
  let hero: Vec3 = [0, 0, 0];

  nodes.forEach((n, i) => {
    const spinDraw = spinRng();
    const spin = i === seedNode ? 0 : spinDraw * ((2 * Math.PI) / CRADLES_PER_NODE);
    const roles: [number, number][] = [[-DISC_PITCH, n.empty ? DISC_ROLE.empty : DISC_ROLE.transport], [0, n.empty ? DISC_ROLE.empty : DISC_ROLE.life], [DISC_PITCH, n.empty ? DISC_ROLE.empty : DISC_ROLE.cradles]];
    for (const [offset, color] of roles) discs.push(basis(add(n.p, mul(n.dir, offset)), n.dir, DISC_R, DISC_T, DISC_R), color);
    if (n.empty) return;

    const t0 = perpendicular(n.dir);
    const b0 = cross(n.dir, t0);
    for (let k = 0; k < CRADLES_PER_NODE; k += 1) {
      const a = spin + (k * 2 * Math.PI) / CRADLES_PER_NODE;
      const radial = add(mul(t0, Math.cos(a)), mul(b0, Math.sin(a)));
      const centre = add(add(n.p, mul(n.dir, DISC_PITCH)), mul(radial, DISC_R + GRONO_AXIS_M));
      // Which 7 of the 9 homes are settled, the home colours and the blob tint all come from one stream, drawn in a fixed order.
      const order = shuffled(Array.from({ length: HOMES_PER_GRONO }, (_, h) => h), groRng);
      const settled = new Set(order.slice(0, SETTLED_HOMES));
      const jitter = 0.9 + groRng() * 0.2;
      const azimuth = groRng() * 2 * Math.PI;
      const ring = 58 + groRng() * 8;
      const palette = Array.from({ length: HOMES_PER_GRONO }, () => HOME_PALETTE[Math.floor(groRng() * HOME_PALETTE.length)] as number);
      gronos += 1;
      if (!detail.has(i)) {
        blobs.push(basis(centre, n.dir, FAR_BLOB_R, FAR_BLOB_R, FAR_BLOB_R), tone(mixHex(0x1b2330, 0x35618f, SETTLED_HOMES / HOMES_PER_GRONO), jitter));
        continue;
      }
      detailGronos += 1;
      const isHero = i === seedNode && k === 0;
      if (isHero) hero = centre;
      else homesLit.push(basis(centre, [0, 1, 0], K0_R, K0_R, K0_R), 0xd8c48c);
      for (let h = 0; h < HOMES_PER_GRONO; h += 1) {
        const y = 1 - (2 * (h + 0.5)) / HOMES_PER_GRONO;
        const ry = Math.sqrt(1 - y * y);
        const phi = azimuth + h * 2.399963229728653; // golden angle
        const home = add(centre, mul([ry * Math.cos(phi), y, ry * Math.sin(phi)], ring));
        const m = basis(home, [0, 1, 0], K0_R, K0_R, K0_R);
        if (settled.has(h)) homesLit.push(m, tone(palette[h] as number, jitter)); else homesDark.push(m, 0x1a2130);
      }
    }
  });

  // 2-3. avenues, hoops, gate pads -----------------------------------------------------------------------------------------
  const avenues = new InstanceList();
  for (const s of avenueSegs) avenues.push(segment(s.a, s.b, s.r), 0x14171d);
  const hoops = new InstanceList();
  for (const s of hoopSegs) hoops.push(segment(s.a, s.b, HOOP_R), 0x6f86a3);
  const gatePads = new InstanceList();
  for (const g of gates) {
    const n = nodes[g] as CityNode;
    gatePads.push(basis(mul(n.dir, SKIN_R + 0.8), n.dir, GATE_PAD_R, 1.5, GATE_PAD_R), 0x0e1318);
  }

  // skin: one panel per face of a fine geodesic sphere; about one cell in twenty is lit mint ----------------------------------
  const skinRng = rngFor(seed, 'skin');
  const skinSphere = geodesic(SKIN_FREQ);
  const litCell = new Map<number, boolean>();
  const skin = paintedSphere(skinSphere, SKIN_R, (c) => {
    const cell = cellOf(c, 96, 48);
    if (!litCell.has(cell)) litCell.set(cell, skinRng() < 0.045);
    return tone(SKIN_BASE, 0.86 + skinRng() * 0.28);
  });
  // The lit panels are drawn a second time, 1.2 m above the skin, in mint.
  const litFaces: number[] = [];
  for (const f of skinSphere.faces) {
    const tri = faceVerts(skinSphere, f);
    if (!litCell.get(cellOf(centroidOf(tri), 96, 48))) continue;
    for (const v of tri) litFaces.push(v[0] * (SKIN_R + 1.2), v[1] * (SKIN_R + 1.2), v[2] * (SKIN_R + 1.2));
  }

  // the Masia sphere: scutes in patches of blue, teal and sand ------------------------------------------------------------------
  const heartRng = rngFor(seed, 'heart');
  const cells = Array.from({ length: 24 * 12 }, () => HEART_PALETTE[Math.floor(heartRng() * HEART_PALETTE.length)] as number);
  const heart = paintedSphere(geodesic(HEART_FREQ), K0_R, (c) => tone(cells[cellOf(c, 24, 12)] as number, 0.9 + heartRng() * 0.2));

  // stars ------------------------------------------------------------------------------------------------------------------------
  const starRng = rngFor(seed, 'stars');
  const stars = new Float32Array(STAR_COUNT * 3);
  for (let i = 0; i < STAR_COUNT; i += 1) {
    const z = starRng() * 2 - 1;
    const phi = starRng() * 2 * Math.PI;
    const r = Math.sqrt(1 - z * z);
    stars.set([r * Math.cos(phi), z, r * Math.sin(phi)], i * 3);
  }

  const parts = {
    skin: { positions: skin.positions, colors: skin.colors },
    skinLit: { positions: Float32Array.from(litFaces) },
    hero: { positions: heart.positions, colors: heart.colors },
    stars,
    discs: discs.build(), avenues: avenues.build(), hoops: hoops.build(), gatePads: gatePads.build(),
    blobs: blobs.build(), homesLit: homesLit.build(), homesDark: homesDark.build(),
  };
  const hashed: Record<string, Numeric> = {
    'skin.positions': parts.skin.positions, 'skin.colors': parts.skin.colors, 'skinLit.positions': parts.skinLit.positions,
    'hero.positions': parts.hero.positions, 'hero.colors': parts.hero.colors, stars,
  };
  for (const key of ['discs', 'avenues', 'hoops', 'gatePads', 'blobs', 'homesLit', 'homesDark'] as const) {
    hashed[`${key}.matrices`] = parts[key].matrices;
    hashed[`${key}.colors`] = parts[key].colors;
  }
  return {
    seed, nodes, gates, seedNode, detailNodes, hero: { center: hero, node: seedNode }, parts,
    counts: {
      nodes: nodes.length, gates: gates.length, avenues: avenueSegs.length, hoops: hoopSegs.length, cradles: nodes.length * CRADLES_PER_NODE,
      gronos, emptyNodes: emptyIds.length, detailGronos, spheres: gronos * (HOMES_PER_GRONO + 1),
    },
    hash: geometryHash(hashed),
  };
}

/** Radius of the ball that holds one grono, for the camera. */
export const GRONO_BOUND = GRONO_BOUND_M;
