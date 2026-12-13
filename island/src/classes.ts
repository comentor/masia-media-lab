import type { IdTables } from "@masia-media-lab/city/passes";
import { FOREST_MODES, forestGrid } from "./field.ts";
import { COAST_RAMP_M, type VariantName, type World } from "./world.ts";

/**
 * What a pixel of the island's control pack is, as a short list of land-cover classes. One pixel carries exactly one id.
 *
 * These are SEMANTIC zones, not silhouettes: the terrain is one surface, so a border between two land ids (forest mode
 * against forest mode, the seam band against its neighbours) is not an edge in the geometry, only a change of what the
 * ground is called. Only sky/sea/land borders are real edges. A reader who treats an id border as a geometry edge will
 * find edges that are not there.
 */
export const ID_LEGEND = [
  { id: 0, name: "sky", color: 0x000000, what: "nothing solid: the sky, and the sea beyond the far plane" },
  { id: 1, name: "sea", color: 0x1f5a9c, what: "the water plane, 5 m above the datum" },
  { id: 2, name: "shore", color: 0xe3d28f, what: "land on the coast ramp (within 1.5 km of the sea) and the cells the coast mask cuts through" },
  { id: 3, name: "broadleaf", color: 0x4f9a3c, what: "forest mode broadleaf: the cold field is below 0.2" },
  { id: 4, name: "mixed", color: 0x2f7a55, what: "forest mode mixed: the cold field is 0.2 to 0.55" },
  { id: 5, name: "conifer", color: 0x1c4a3a, what: "forest mode conifer: the cold field is 0.55 to 0.9" },
  { id: 6, name: "bare", color: 0xb3a9a0, what: "forest mode bare: the cold field is 0.9 or more, above or beyond the tree line" },
  { id: 7, name: "seam", color: 0xe8531f, what: "the cells the seam meter scores: a band on the seam centre line, away from the coast" },
] as const;

export type IdName = (typeof ID_LEGEND)[number]["name"];

export const ID: Readonly<Record<IdName, number>> = Object.fromEntries(ID_LEGEND.map((e) => [e.name, e.id])) as Record<IdName, number>;

export const ID_PALETTE: readonly number[] = ID_LEGEND.map((e) => e.color);

/** The id of the first forest mode; the others follow in FOREST_MODES order. */
const FOREST_BASE_ID = ID.broadleaf;
if (ID_LEGEND.slice(FOREST_BASE_ID, FOREST_BASE_ID + FOREST_MODES.length).map((e) => e.name).join() !== FOREST_MODES.join()) {
  throw new Error("classes: the legend's forest ids do not follow FOREST_MODES");
}

/**
 * The colour (sRGB, 0 to 255) of each forest mode in FOREST_MODES order: the id mask's own colours, so the viewer's forest
 * view and the pack's id mask paint the same mode the same way.
 */
export const FOREST_RGB: readonly (readonly [number, number, number])[] = FOREST_MODES.map((_, k) => {
  const c = ID_LEGEND[FOREST_BASE_ID + k]!.color;
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255] as const;
});

/** The drawable that carries an id in the scene: the terrain's pieces are named after the id they hold. */
export const objectName = (id: number): string => (id === ID.sea ? "sea" : `land-${(ID_LEGEND[id] as { name: string }).name}`);

/**
 * Every drawable of the miniature scene by `object.name`, and the id its pixels carry: the water, and one piece of terrain
 * per land id. A name in neither this table nor in the scene's own list is an error in `classify`, not a default.
 */
export const ID_OF_OBJECT: Readonly<Record<string, number>> = Object.fromEntries(
  ID_LEGEND.filter((e) => e.id !== ID.sky).map((e) => [objectName(e.id), e.id]),
);

/**
 * The tables the city's pass renderer classifies the scene by, for the miniature: the names above, and no drawable that is
 * left out of the ids (the scene has none: the sky is the background). `home` is the file its error messages point at.
 */
export const ISLAND_ID_TABLES: IdTables = { idOfObject: ID_OF_OBJECT, notSolid: [], home: "classes.ts" };

/** The land ids: what the terrain's cells and triangles can carry. */
export const LAND_IDS: readonly number[] = ID_LEGEND.filter((e) => e.id >= ID.shore).map((e) => e.id);

/**
 * The id of every cell of the grid, for one weld variant. Priority, first match wins:
 *   1. a cell the coast mask does not hold is `shore` (triangles reach it from the land, so it needs an id; the water
 *      plane covers it below 5 m, so it shows only where the ground there is above the waterline);
 *   2. a cell of the seam meter's zone is `seam`;
 *   3. a cell within the coast ramp of the sea is `shore`;
 *   4. otherwise the forest mode of the cold field, which reads this variant's ground heights.
 */
export function cellIds(world: Pick<World, "opts" | "mask" | "coastDist" | "zone" | "height">, variant: VariantName): Uint8Array {
  const { w, h, cellM } = world.opts;
  const { mode } = forestGrid(world, variant);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) {
    if (world.mask.data[i]! <= 0.5) out[i] = ID.shore;
    else if (world.zone.data[i]! > 0.5) out[i] = ID.seam;
    else if (world.coastDist.data[i]! * cellM < COAST_RAMP_M) out[i] = ID.shore;
    else out[i] = FOREST_BASE_ID + (mode.data[i]! - 1);
  }
  return out;
}

/** The id of a triangle from its three corners' ids: the id two of them share, else the first corner's. */
export function triangleId(a: number, b: number, c: number): number {
  if (a === b || a === c) return a;
  if (b === c) return b;
  return a;
}
