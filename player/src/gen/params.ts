import type { Resolved } from './types.ts';

/** Typed reads from resolved params (every key is present; the fallback only guards a hand-made table). */
export const num = (p: Resolved, key: string): number => {
  const v = p[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};
export const str = (p: Resolved, key: string): string => {
  const v = p[key];
  return typeof v === 'string' ? v : '';
};

const NAMED: Readonly<Record<string, string>> = { white: '#ffffff', black: '#000000', red: '#ff0000', gold: '#ffd700', orange: '#ffa500' };

/**
 * Parse a CSS color to [r, g, b]: `#rgb`, `#rrggbb`, `rgb(r, g, b)` and a few names. Anything else is mid grey.
 * Generators use it to draw one color at several alphas (halos, tails), which a bare CSS string cannot do.
 */
export function parseColor(text: string): [number, number, number] {
  const t = text.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(NAMED[t] ?? t);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(t);
  if (rgb) return [Math.min(255, Number(rgb[1])), Math.min(255, Number(rgb[2])), Math.min(255, Number(rgb[3]))];
  return [128, 128, 128];
}

export function rgba(color: string, alpha: number): string {
  const [r, g, b] = parseColor(color);
  return `rgba(${r},${g},${b},${Math.round(alpha * 1000) / 1000})`;
}
