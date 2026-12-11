/**
 * Geodesic sphere of frequency f built from an icosahedron: 10f^2 + 2 vertices, 30f^2 edges, 20f^2 faces.
 * The city uses it twice: its vertices are the nodes of a layer (f = 2, 4, 8), its edges are the hoops, and a
 * fine one (f = 24) is the skin. The icosahedron is turned so that +X is a vertex of the f = 2 sphere (an edge
 * midpoint of the icosahedron): that direction is the seed avenue, the one the camera flies out along.
 */
import { norm, type Vec3 } from './vec3';

const T = (1 + Math.sqrt(5)) / 2;
const RAW: readonly Vec3[] = [
  [-1, T, 0], [1, T, 0], [-1, -T, 0], [1, -T, 0], [0, -1, T], [0, 1, T],
  [0, -1, -T], [0, 1, -T], [T, 0, -1], [T, 0, 1], [-T, 0, -1], [-T, 0, 1],
];
/** (x, y, z) -> (y, -x, z): a proper rotation that carries the midpoint of edge 0-1 (+Y) onto +X. */
export const ICO_VERTICES: readonly Vec3[] = RAW.map((v) => norm([v[1], -v[0], v[2]]));
export const ICO_FACES: readonly (readonly [number, number, number])[] = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

export interface Geodesic {
  readonly verts: readonly Vec3[];
  /** Pairs of vertex indices, smaller first, in first-seen order. */
  readonly edges: readonly (readonly [number, number])[];
  readonly faces: readonly (readonly [number, number, number])[];
}

/** Direction key: shared vertices of neighbouring faces, and the same direction on two layers, get one id. */
export const dirKey = (d: Vec3): string => d.map((x) => Math.round(x * 1e6)).join(',');

export function geodesic(f: number): Geodesic {
  if (!Number.isInteger(f) || f < 1) throw new Error(`geodesic: frequency must be a positive integer, got ${f}`);
  const index = new Map<string, number>();
  const verts: Vec3[] = [];
  const edgeSet = new Set<string>();
  const edges: [number, number][] = [];
  const faces: [number, number, number][] = [];

  const at = (A: Vec3, B: Vec3, C: Vec3, i: number, j: number): number => {
    const k = f - i - j;
    const p = norm([(i * A[0] + j * B[0] + k * C[0]) / f, (i * A[1] + j * B[1] + k * C[1]) / f, (i * A[2] + j * B[2] + k * C[2]) / f]);
    const key = dirKey(p);
    let n = index.get(key);
    if (n === undefined) { n = verts.length; index.set(key, n); verts.push(p); }
    return n;
  };
  const edge = (a: number, b: number): void => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `${lo}-${hi}`;
    if (!edgeSet.has(key)) { edgeSet.add(key); edges.push([lo, hi]); }
  };

  for (const [a, b, c] of ICO_FACES) {
    const A = ICO_VERTICES[a] as Vec3; const B = ICO_VERTICES[b] as Vec3; const C = ICO_VERTICES[c] as Vec3;
    for (let i = 0; i <= f; i += 1) {
      for (let j = 0; j <= f - i; j += 1) {
        const v = at(A, B, C, i, j);
        if (i + 1 <= f - j) edge(v, at(A, B, C, i + 1, j));
        if (j + 1 <= f - i) edge(v, at(A, B, C, i, j + 1));
        if (i + 1 <= f - j && j + 1 <= f - i - 1) edge(at(A, B, C, i + 1, j), at(A, B, C, i, j + 1));
        if (i + j + 1 <= f) faces.push([v, at(A, B, C, i + 1, j), at(A, B, C, i, j + 1)]);
        if (i + j + 2 <= f) faces.push([at(A, B, C, i + 1, j), at(A, B, C, i + 1, j + 1), at(A, B, C, i, j + 1)]);
      }
    }
  }
  return { verts, edges, faces };
}
