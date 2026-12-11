import type { Params } from '../types.ts';
import { hashSeed } from './prng.ts';

/** Typed reads from a layer's loose `params` record, with defaults. */
export const num = (p: Params | undefined, key: string, dflt: number): number => {
  const v = p?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : dflt;
};
export const str = (p: Params | undefined, key: string, dflt: string): string => {
  const v = p?.[key];
  return typeof v === 'string' ? v : dflt;
};
export const bool = (p: Params | undefined, key: string, dflt: boolean): boolean => {
  const v = p?.[key];
  return typeof v === 'boolean' ? v : dflt;
};
/** `params.seed` when given, else a stable seed from the layer id (two starfields in one film differ by id). */
export const seedOf = (p: Params | undefined, layerId: string): number => num(p, 'seed', hashSeed(layerId));

/** Parse `#rgb` / `#rrggbb` to [r, g, b]; anything else is mid grey. */
export function parseColor(text: string): [number, number, number] {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return [128, 128, 128];
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function mixColor(a: string, b: string, u: number): string {
  const [ar, ag, ab] = parseColor(a);
  const [br, bg, bb] = parseColor(b);
  const c = (x: number, y: number) => Math.round(x + (y - x) * u);
  return `rgb(${c(ar, br)},${c(ag, bg)},${c(ab, bb)})`;
}

export function rgba(color: string, alpha: number): string {
  const [r, g, b] = parseColor(color);
  return `rgba(${r},${g},${b},${Math.round(alpha * 1000) / 1000})`;
}
