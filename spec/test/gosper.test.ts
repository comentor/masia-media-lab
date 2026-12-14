import { describe, expect, it } from 'vitest';
import { gosperBoundary, gosperCells, gosperOutline } from '../src/index.ts';

// The Gosper island as pure geometry: the spec holds it, so the player's generator and an engine that tiles with it (comic-flip)
// share one copy without depending on each other.
describe('the Gosper island', () => {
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
      expect(new Set(loop.map(([a, b]) => `${a},${b}`)).size).toBe(loop.length);
    }
    expect(gosperBoundary([])).toEqual([]);
  });

  it('normalises the outline into the unit box, centred, the same on every call', () => {
    const o = gosperOutline(4);
    const xs = o.points.map((p) => p.x);
    const ys = o.points.map((p) => p.y);
    expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))).toBeCloseTo(1, 9);
    expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(0, 9);
    expect(o).toMatchObject({ cells: 2401, edges: 486 });
    expect(gosperOutline(3)).toEqual(gosperOutline(3));
  });
});
