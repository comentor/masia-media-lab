/**
 * Procedural layer generators: the vocabulary a spec can draw without any media file.
 *
 * This table is the contract between the spec and whoever draws it. A generator is a pure function of
 * (params, layer-local time, frame size): same inputs, same pixels, no clock and no unseeded randomness.
 * Every generator also honours the reserved param `timeOffsetMs` (added to the layer-local time), which is
 * how a split scene keeps traffic and twinkle continuous across the seam.
 */
import type { GeneratorId } from './schema.ts';
import { GENERATORS } from './schema.ts';

export type ParamValue = number | string | boolean;

export interface ParamDef {
  type: 'number' | 'string' | 'boolean';
  default: ParamValue;
  min?: number;
  max?: number;
  integer?: boolean;
  doc: string;
}

export const RESERVED_PARAMS: Record<string, ParamDef> = {
  timeOffsetMs: { type: 'number', default: 0, min: 0, integer: true, doc: 'Added to layer-local time before drawing.' },
};

export const GENERATOR_DEFS: Record<GeneratorId, { doc: string; params: Record<string, ParamDef> }> = {
  starfield: {
    doc: 'Seeded points of light with optional twinkle and slow drift.',
    params: {
      count: { type: 'number', default: 400, min: 1, max: 5000, integer: true, doc: 'Number of stars.' },
      seed: { type: 'number', default: 1, integer: true, doc: 'Random seed.' },
      twinkle: { type: 'number', default: 0.3, min: 0, max: 1, doc: 'Brightness modulation depth.' },
      drift: { type: 'number', default: 0.01, min: -1, max: 1, doc: 'Horizontal drift, frame widths per second.' },
      color: { type: 'string', default: '#ffffff', doc: 'CSS color of the stars.' },
    },
  },
  gradient: {
    doc: 'Two-color linear gradient, e.g. a sky.',
    params: {
      from: { type: 'string', default: '#0b1030', doc: 'CSS color at the start of the gradient.' },
      to: { type: 'string', default: '#5b7fb5', doc: 'CSS color at the end.' },
      angleDeg: { type: 'number', default: 180, min: -360, max: 360, doc: 'CSS-style angle: 180 runs top to bottom.' },
    },
  },
  gosper: {
    doc: 'Outline of a Gosper island: the closed fractal made of three Gosper-curve sides.',
    params: {
      order: { type: 'number', default: 3, min: 1, max: 5, integer: true, doc: 'Fractal order; the island has 7^order cells and a boundary of 6 * 3^order edges.' },
      cx: { type: 'number', default: 0.5, min: 0, max: 1, doc: 'Centre x, fraction of frame width.' },
      cy: { type: 'number', default: 0.55, min: 0, max: 1, doc: 'Centre y, fraction of frame height.' },
      size: { type: 'number', default: 0.6, min: 0.05, max: 2, doc: 'Island diameter, fraction of frame height.' },
      rotDeg: { type: 'number', default: 0, min: -360, max: 360, doc: 'Rotation of the island.' },
      stroke: { type: 'string', default: '#9fe3c0', doc: 'CSS color of the outline.' },
      width: { type: 'number', default: 2, min: 0.5, max: 20, doc: 'Outline width, px at 720p.' },
      fill: { type: 'string', default: '', doc: 'CSS fill color; empty = no fill.' },
      drawOnMs: { type: 'number', default: 0, min: 0, max: 60000, integer: true, doc: 'Draw the outline on over this many ms; 0 = whole outline at once.' },
    },
  },
  traffic: {
    doc: 'Dots moving along parallel lanes, each lane at its own speed and direction.',
    params: {
      count: { type: 'number', default: 60, min: 1, max: 2000, integer: true, doc: 'Number of dots.' },
      lanes: { type: 'number', default: 6, min: 1, max: 40, integer: true, doc: 'Number of lanes.' },
      seed: { type: 'number', default: 1, integer: true, doc: 'Random seed.' },
      speed: { type: 'number', default: 0.08, min: 0, max: 2, doc: 'Mean speed, frame widths per second.' },
      radius: { type: 'number', default: 0.004, min: 0.0005, max: 0.05, doc: 'Dot radius, fraction of frame height.' },
      color: { type: 'string', default: '#ffd27a', doc: 'CSS color of the dots.' },
      top: { type: 'number', default: 0.35, min: 0, max: 1, doc: 'Top of the lane band, fraction of frame height.' },
      bottom: { type: 'number', default: 0.75, min: 0, max: 1, doc: 'Bottom of the lane band.' },
    },
  },
  solid: {
    doc: 'A single flat color.',
    params: { color: { type: 'string', default: '#000000', doc: 'CSS color.' } },
  },
};

export function isGeneratorId(v: unknown): v is GeneratorId {
  return typeof v === 'string' && (GENERATORS as readonly string[]).includes(v);
}

/** Params with defaults filled in (and the reserved timeOffsetMs). Unknown keys are dropped. */
export function resolveGeneratorParams(
  id: GeneratorId,
  params: Record<string, ParamValue> | undefined,
): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  const all = { ...GENERATOR_DEFS[id].params, ...RESERVED_PARAMS };
  for (const [name, def] of Object.entries(all)) {
    const v = params?.[name];
    out[name] = v !== undefined && typeof v === def.type ? v : def.default;
  }
  return out;
}

/** What is wrong with one param value, or null. `known` is false for a name the generator does not define. */
export function paramProblem(
  id: GeneratorId,
  name: string,
  value: unknown,
): { severity: 'error' | 'warning'; message: string } | null {
  const def = GENERATOR_DEFS[id].params[name] ?? RESERVED_PARAMS[name];
  if (!def) return { severity: 'warning', message: `generator "${id}" has no param "${name}" (it will be ignored)` };
  if (typeof value !== def.type) return { severity: 'error', message: `param "${name}" of "${id}" must be a ${def.type}` };
  if (def.type === 'number') {
    const n = value as number;
    if (!Number.isFinite(n)) return { severity: 'error', message: `param "${name}" must be a finite number` };
    if (def.integer && !Number.isInteger(n)) return { severity: 'error', message: `param "${name}" must be an integer` };
    if (def.min !== undefined && n < def.min) return { severity: 'error', message: `param "${name}" is ${n}, below the minimum ${def.min}` };
    if (def.max !== undefined && n > def.max) return { severity: 'error', message: `param "${name}" is ${n}, above the maximum ${def.max}` };
  }
  return null;
}
