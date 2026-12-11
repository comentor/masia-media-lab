import { describe, expect, it } from "vitest";
import {
  coastDistance,
  gosperIsland,
  gosperVertexCount,
  hexagonArea,
  isSimple,
  placeIsland,
  polygonArea,
  rasterizeMask,
} from "../src/gosper.ts";

describe("Gosper outline", () => {
  it("has 6 * 3^L vertices at every level", () => {
    const counts = [0, 1, 2, 3, 4].map((l) => gosperIsland(l).length);
    expect(counts).toEqual([6, 18, 54, 162, 486]);
    for (let l = 0; l <= 4; l++) expect(gosperVertexCount(l)).toBe(gosperIsland(l).length);
  });

  it("keeps the hexagon's area at every level (the S-shaped edge is point-symmetric)", () => {
    const a0 = hexagonArea(1);
    for (let l = 0; l <= 4; l++) expect(polygonArea(gosperIsland(l)) / a0).toBeCloseTo(1, 9);
  });

  it("never crosses itself up to level 4", () => {
    for (let l = 0; l <= 4; l++) expect(isSimple(gosperIsland(l))).toBe(true);
  });

  it("reproduces the film island's area from its fit (R 144.44 km, aniso 1.1)", () => {
    const placed = placeIsland(gosperIsland(4), { R: 144.4374, aniso: 1.1, rotDeg: 10, cx: -18, cy: 99 });
    expect(placed).toHaveLength(486);
    expect(polygonArea(placed)).toBeGreaterThan(59_600);
    expect(polygonArea(placed)).toBeLessThan(59_650);
  });

  it("rasterises to the polygon's area and has a sensible coast distance", () => {
    const poly = placeIsland(gosperIsland(3), { R: 60, aniso: 1, rotDeg: 0, cx: 100, cy: 100 });
    const mask = rasterizeMask(poly, 200, 200);
    const cells = mask.data.reduce((s, v) => s + v, 0);
    expect(cells / polygonArea(poly)).toBeGreaterThan(0.99);
    expect(cells / polygonArea(poly)).toBeLessThan(1.01);
    const d = coastDistance(mask);
    expect(Math.max(...d.data)).toBeGreaterThan(30);
    expect(d.data[0]).toBe(0);
  });
});
