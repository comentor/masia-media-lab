import { describe, expect, it } from 'vitest';
import { dirKey, geodesic } from '../src/geodesic';
import { len } from '../src/vec3';

describe('geodesic sphere', () => {
  for (const f of [1, 2, 4, 8, 12, 24]) {
    const g = geodesic(f);
    it(`f=${f}: 10f^2+2 vertices, 30f^2 edges, 20f^2 faces (Euler: V - E + F = 2)`, () => {
      expect(g.verts.length).toBe(10 * f * f + 2);
      expect(g.edges.length).toBe(30 * f * f);
      expect(g.faces.length).toBe(20 * f * f);
      expect(g.verts.length - g.edges.length + g.faces.length).toBe(2);
    });
    it(`f=${f}: every vertex is on the unit sphere`, () => {
      for (const v of g.verts) expect(len(v)).toBeCloseTo(1, 12);
    });
    it(`f=${f}: twelve vertices have five neighbours, the rest six`, () => {
      const degree = new Array<number>(g.verts.length).fill(0);
      for (const [a, b] of g.edges) { degree[a] = (degree[a] ?? 0) + 1; degree[b] = (degree[b] ?? 0) + 1; }
      expect(degree.filter((d) => d === 5).length).toBe(12);
      expect(degree.filter((d) => d === 6).length).toBe(g.verts.length - 12);
    });
  }

  it('faces wind counter-clockwise seen from outside', () => {
    const g = geodesic(4);
    for (const [a, b, c] of g.faces) {
      const [p, q, r] = [g.verts[a], g.verts[b], g.verts[c]] as [readonly number[], readonly number[], readonly number[]];
      const u = [q[0]! - p[0]!, q[1]! - p[1]!, q[2]! - p[2]!];
      const w = [r[0]! - p[0]!, r[1]! - p[1]!, r[2]! - p[2]!];
      const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      expect(n[0]! * p[0]! + n[1]! * p[1]! + n[2]! * p[2]!).toBeGreaterThan(0);
    }
  });

  it('+X is a vertex of f=2, f=4 and f=8, so the seed avenue is one straight line through all three layers', () => {
    for (const f of [2, 4, 8]) expect(geodesic(f).verts.map(dirKey)).toContain(dirKey([1, 0, 0]));
  });

  it('every vertex of f=2 is also a vertex of f=4 and f=8 (the avenues)', () => {
    const f4 = new Set(geodesic(4).verts.map(dirKey));
    const f8 = new Set(geodesic(8).verts.map(dirKey));
    const f2 = geodesic(2).verts.map(dirKey);
    expect(f2.filter((k) => !f4.has(k))).toEqual([]);
    expect(f2.filter((k) => !f8.has(k))).toEqual([]);
  });
});
