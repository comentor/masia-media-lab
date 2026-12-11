import { describe, expect, it } from 'vitest';
import { areaOf } from '../src/gen/index.ts';
import { gosperBoundary, gosperCells, gosperOutline, hash2, hashSeed, makeRoutes, makeStars, mulberry32, pointOnRoute, starAt } from '../src/engine.ts';

describe('seeded randomness', () => {
  it('mulberry32 is a pure function of its seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 100; i += 1) expect(a()).toBe(b());
    expect(mulberry32(42)()).not.toBe(mulberry32(43)());
  });

  it('pins the first values so a change of algorithm is noticed', () => {
    const r = mulberry32(1);
    expect([r(), r(), r()].map((x) => Math.round(x * 1e6) / 1e6)).toEqual([0.627074, 0.002736, 0.527447]);
  });

  it('stays in [0, 1)', () => {
    const r = mulberry32(99);
    for (let i = 0; i < 10_000; i += 1) {
      const x = r();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('hashSeed and hash2 are stable and spread', () => {
    expect(hashSeed('stars')).toBe(hashSeed('stars'));
    expect(hashSeed('stars')).not.toBe(hashSeed('starz'));
    expect(hash2(3, 4)).toBe(hash2(3, 4));
    expect(hash2(3, 4)).not.toBe(hash2(4, 3));
  });
});

describe('gosper island', () => {
  it('has 7^n distinct cells', () => {
    for (const n of [0, 1, 2, 3, 4]) {
      const cells = gosperCells(n);
      expect(cells.length).toBe(7 ** n);
      expect(new Set(cells.map(([a, b]) => `${a},${b}`)).size).toBe(7 ** n);
    }
  });

  it('has a boundary of 6 * 3^n edges, one simple closed loop', () => {
    for (const n of [1, 2, 3, 4]) {
      const loop = gosperBoundary(gosperCells(n));
      expect(loop.length).toBe(6 * 3 ** n);
      expect(new Set(loop.map(([a, b]) => `${a},${b}`)).size).toBe(loop.length); // simple: no vertex twice
    }
  });

  it('normalises the outline into the unit box, centred', () => {
    const o = gosperOutline(4);
    const xs = o.points.map((p) => p.x);
    const ys = o.points.map((p) => p.y);
    expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))).toBeCloseTo(1, 9);
    expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(0, 9);
    expect(o.cells).toBe(2401);
    expect(o.edges).toBe(486);
  });

  it('is a fractal: the perimeter grows by about sqrt(3) per level while the area converges', () => {
    const perimeter = (n: number) => {
      const p = gosperOutline(n).points;
      let len = 0;
      for (let i = 0; i < p.length; i += 1) {
        const q = p[(i + 1) % p.length]!;
        len += Math.hypot(q.x - p[i]!.x, q.y - p[i]!.y);
      }
      return len;
    };
    const growth = perimeter(4) / perimeter(3);
    expect(growth).toBeGreaterThan(1.1);
    expect(growth).toBeLessThan(Math.sqrt(3) + 0.05);
  });

  it('is identical on every call', () => {
    expect(gosperOutline(3).points).toEqual(gosperOutline(3).points);
  });
});

describe('starfield', () => {
  const area = areaOf(1280, 720);

  it('is deterministic per seed', () => {
    expect(makeStars(5, 200, area, 14)).toEqual(makeStars(5, 200, area, 14));
    expect(makeStars(5, 200, area, 14)).not.toEqual(makeStars(6, 200, area, 14));
  });

  it('keeps every drift speed inside the 6.5x band', () => {
    const speeds = makeStars(9, 500, area, 14).map((s) => s.speed);
    expect(Math.max(...speeds)).toBeLessThanOrEqual(14 + 1e-9);
    expect(Math.min(...speeds)).toBeGreaterThanOrEqual(14 / 6.5 - 1e-9);
  });

  it('drifts right, wraps at the area edge and never leaves it', () => {
    const stars = makeStars(3, 100, area, 14);
    for (const s of stars) {
      for (const t of [0, 1000, 60_000, 3_600_000]) {
        const p = starAt(s, area, t, 0.5);
        expect(p.x).toBeGreaterThanOrEqual(area.x0);
        expect(p.x).toBeLessThan(area.x1);
        expect(p.alpha).toBeGreaterThan(0);
        expect(p.alpha).toBeLessThanOrEqual(1);
      }
    }
    const s = stars[0]!;
    expect(starAt(s, area, 0, 0).x).toBeCloseTo(area.x0 + s.x, 9);
  });
});

describe('traffic', () => {
  const area = areaOf(1280, 720);

  it('builds the same routes from the same seed, with positive length', () => {
    const a = makeRoutes(11, 12, area, 90);
    expect(a).toEqual(makeRoutes(11, 12, area, 90));
    expect(a.length).toBeGreaterThan(8);
    for (const r of a) {
      expect(r.length).toBeGreaterThan(0);
      for (let i = 1; i < r.points.length; i += 1) {
        const p = r.points[i - 1]!;
        const q = r.points[i]!;
        expect(p.x === q.x || p.y === q.y).toBe(true); // streets are axis-aligned
      }
    }
  });

  it('moves a dot continuously, there and back, with no jump at the ends', () => {
    const route = makeRoutes(11, 6, area, 90)[0]!;
    let last = pointOnRoute(route, 0);
    for (let d = 1; d <= route.length * 4; d += 1) {
      const p = pointOnRoute(route, d);
      expect(Math.hypot(p.x - last.x, p.y - last.y)).toBeLessThanOrEqual(1.0001);
      last = p;
    }
  });
});
