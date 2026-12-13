import type { VariantName, World } from "./world.ts";

/**
 * The seam meter's table: one row per variant and one per source alone. `demo` prints these rows and the viewer shows
 * them, so the two cannot disagree about a number or about how many digits it has.
 */
export interface SeamRow {
  key: VariantName | "sourceA" | "sourceB";
  label: string;
  /** slope break over the seam zone, deg per 100 m */
  max: number;
  p99: number;
  mean: number;
  /** matched-band roughness over the parents' interpolated roughness (1.0 = matched); null where it does not apply */
  texture: number | null;
  /** a source alone: the same cells with no seam, what seam-free ground scores here */
  control: boolean;
}

const VARIANTS: readonly VariantName[] = ["paste", "crossfade", "weld"];

export function seamTable(world: Pick<World, "scores" | "controls" | "texture">): SeamRow[] {
  const rows: SeamRow[] = VARIANTS.map((v) => {
    const s = world.scores[v];
    return { key: v, label: v, max: s.max, p99: s.p99, mean: s.mean, texture: v === "paste" ? null : world.texture[v], control: false };
  });
  for (const [k, key] of [["a", "sourceA"], ["b", "sourceB"]] as const) {
    const s = world.controls[k];
    rows.push({ key, label: `source ${k.toUpperCase()}`, max: s.max, p99: s.p99, mean: s.mean, texture: null, control: true });
  }
  return rows;
}

/** Digits per column, as printed. */
export const SEAM_DECIMALS = { max: 1, p99: 1, mean: 2, texture: 2 } as const;

export interface SeamCells {
  max: string;
  p99: string;
  mean: string;
  texture: string;
}

/** A row as text; "-" where the texture ratio does not apply. */
export function seamCells(row: SeamRow): SeamCells {
  return {
    max: row.max.toFixed(SEAM_DECIMALS.max),
    p99: row.p99.toFixed(SEAM_DECIMALS.p99),
    mean: row.mean.toFixed(SEAM_DECIMALS.mean),
    texture: row.texture === null ? "-" : row.texture.toFixed(SEAM_DECIMALS.texture),
  };
}
