/**
 * The contact sheet: both spheres, four phases of their opening, two skins. Rows: the home sphere (with the capsule in its nest)
 * in the film skin, then in the contrast skin; the capsule in the film skin, then in the contrast skin. Columns: the phases.
 * Every cell is a still (no timed ramps), so the knobs alone say what it shows.
 */
import { SKIN_IDS, type SphereParamsInput } from './params';

export interface SheetSpec {
  readonly label: string;
  readonly params: SphereParamsInput;
  /** Artifact id of the cell's skin. */
  readonly skin: string;
}

/** The home sphere's phases: nest closed, half open, open, the capsule at the end of its rails. */
export const HOME_PHASES: readonly { label: string; knobs: SphereParamsInput }[] = [
  { label: 'open 0', knobs: { open: 0 } },
  { label: 'open 0.5', knobs: { open: 0.5 } },
  { label: 'open 1', knobs: { open: 1 } },
  { label: 'open 1, eject 0.5', knobs: { open: 1, eject: 0.5 } },
];

/** The capsule's phases: its top hatch from shut to open. */
export const CAPSULE_PHASES: readonly { label: string; knobs: SphereParamsInput }[] = [
  { label: 'hatch 0', knobs: { hatch: 0 } },
  { label: 'hatch 0.33', knobs: { hatch: 0.33 } },
  { label: 'hatch 0.67', knobs: { hatch: 0.67 } },
  { label: 'hatch 1', knobs: { hatch: 1 } },
];

const STILL: SphereParamsInput = { openAtS: -1, ejectAtS: -1, bg: '#0b0f1a' };
const HOME_VIEW: SphereParamsInput = { subject: 'both', camTarget: 'nest', camDist: 46, camAz: 30, camEl: 16 };
const CAPSULE_VIEW: SphereParamsInput = { subject: 'capsule', camDist: 12.5, camAz: 25, camEl: 32 };

export function sheetCells(skins: readonly string[] = [SKIN_IDS.film, SKIN_IDS.contrast]): SheetSpec[] {
  const rows: SheetSpec[] = [];
  for (const [view, phases, name] of [[HOME_VIEW, HOME_PHASES, 'home'], [CAPSULE_VIEW, CAPSULE_PHASES, 'capsule']] as const) {
    for (const skin of skins) {
      for (const ph of phases) {
        rows.push({ label: `${name} · ${skin.replace(/^skin-/, '')} · ${ph.label}`, params: { ...STILL, ...view, ...ph.knobs, skin }, skin });
      }
    }
  }
  return rows;
}

export const SHEET_COLS = 4;
/** 4 x 256 = 1024 px wide; 4 rows of 192 px plus labels and a title stay under 1024 px tall. */
export const SHEET_CELL = { width: 256, height: 192 } as const;
