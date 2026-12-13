import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hashGrid, makeGrid } from "./grid.ts";
import { FILM_COLD_FIELD, FOREST_MODES, coldField, forestMode } from "./field.ts";
import { fbm } from "./noise.ts";
import { type Image, colorMap, crop, encodePng, heat, scale, shade, sheet } from "./png.ts";
import { HYPSO_TOP_M, SEAM_HEAT_MAX } from "./colour.ts";
import { gosperIsland, gosperVertexCount, placeIsland, rasterizeMask } from "./gosper.ts";
import { seamCells, seamTable } from "./table.ts";
import { type VariantName, buildWorld } from "./world.ts";

const outDir = fileURLToPath(new URL("../out/", import.meta.url));
mkdirSync(outDir, { recursive: true });
const save = (name: string, img: Image) => writeFileSync(outDir + name, encodePng(img.w, img.h, img.px));

const t0 = Date.now();
const world = buildWorld();
const { w, h, cellM, level } = world.opts;
const variants: VariantName[] = ["paste", "crossfade", "weld"];
const hMax = HYPSO_TOP_M;

// 1. the two sources, the Gosper levels, the three variants
save("01-sources.png", sheet(2, [shade(world.sources.a, cellM, null, hMax), shade(world.sources.b, cellM, null, hMax)]));
const levels = [0, 1, 2, 3, 4].map((l) => {
  const poly = placeIsland(gosperIsland(l), { R: 70, aniso: 1, rotDeg: 0, cx: 80, cy: 80 });
  const m = rasterizeMask(poly, 160, 160);
  return heat(m, 1);
});
save("02-gosper-levels.png", sheet(5, levels));
for (const v of variants) save(`03-${v}.png`, shade(world.height[v], cellM, world.mask, hMax));

// 2. seam close-ups: shaded ground and slope-break heat for each variant
const cy = Math.round(h * 0.5);
const cx = Math.round(world.centre[cy]!);
const box = 176;
const x0 = Math.max(0, Math.min(w - box, cx - box / 2));
const y0 = Math.max(0, Math.min(h - box, cy - box / 2 - 20));
const shaded = variants.map((v) => scale(crop(shade(world.height[v], cellM, world.mask, hMax), x0, y0, box, box), 2));
const heats = variants.map((v) => scale(crop(heat(world.breaks[v], SEAM_HEAT_MAX, world.mask), x0, y0, box, box), 2));
save("04-seam-closeups.png", sheet(3, [...shaded, ...heats]));

// 3. the forest as a field: one cold scalar, modes are slices of it
const forest = makeGrid(w, h);
const cold = makeGrid(w, h);
const yBase = 49;
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const n = 2 * fbm(x / 22, y / 22, 7707, 4) - 1;
    const yKm = yBase + ((h - 1 - y) * cellM) / 1000;
    const s = coldField(yKm, world.height.weld.data[i]! / 1000, n);
    cold.data[i] = s;
    forest.data[i] = world.mask.data[i]! > 0.5 ? 1 + FOREST_MODES.indexOf(forestMode(s)) : 0;
  }
}
save("05-forest-modes.png", colorMap(forest, [[34, 62, 98], [86, 140, 70], [60, 110, 80], [34, 78, 62], [176, 170, 160]]));
save("06-cold-field.png", heat(cold, 1, world.mask));

// 4. numbers
const report = {
  grid: { w, h, cellM, gosperLevel: level, outlineVertices: world.outline.length },
  hashes: { sourceA: hashGrid(world.sources.a), sourceB: hashGrid(world.sources.b), weld: hashGrid(world.height.weld) },
  seamScore: world.scores,
  controls: world.controls,
  textureRatio: world.texture,
  coldField: FILM_COLD_FIELD,
  forestCells: Object.fromEntries(FOREST_MODES.map((m, k) => [m, forest.data.filter((v: number) => v === k + 1).length])),
};
writeFileSync(outDir + "report.json", JSON.stringify(report, null, 2) + "\n");

// The rows come from seamTable, the function the viewer shows its numbers with.
const col = (s: string) => s.padStart(7);
console.log(`world ${w}x${h} cells at ${cellM} m, Gosper level ${level} (${gosperVertexCount(level)} vertices), ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log("variant        max     p99    mean   texture   (slope break, deg per 100 m, seam zone; texture = matched-band roughness / target)");
for (const row of seamTable(world)) {
  const c = seamCells(row);
  const tail = row.control ? "   (no seam: the same cells on one source alone)" : col(c.texture);
  console.log(`${row.label.padEnd(10)}${col(c.max)}${col(c.p99)}${col(c.mean)}${tail}`);
}
console.log(`source A hash ${report.hashes.sourceA.slice(0, 16)}  weld hash ${report.hashes.weld.slice(0, 16)}`);
console.log(`previews and report.json written to out/`);
