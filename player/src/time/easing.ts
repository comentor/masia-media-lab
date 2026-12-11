import type { EaseName } from '../types.ts';

export const clamp01 = (u: number): number => (u < 0 ? 0 : u > 1 ? 1 : u);
export const lerp = (a: number, b: number, u: number): number => a + (b - a) * u;

export const linear = (u: number): number => clamp01(u);
export const inOutSine = (u: number): number => (1 - Math.cos(Math.PI * clamp01(u))) / 2;
/** Ease-out cubic: 1 - (1 - u)^3. Fast start, soft landing. */
export const outCubic = (u: number): number => 1 - (1 - clamp01(u)) ** 3;
/** C2-continuous smoothstep: zero velocity AND zero acceleration at both ends. */
export const smootherstep = (u: number): number => {
  const x = clamp01(u);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

const TABLE: Record<EaseName, (u: number) => number> = { linear, inOutSine, outCubic };

/** Eased progress for a named curve; an unknown or missing name is linear. */
export function ease(name: EaseName | undefined, u: number): number {
  return (name ? TABLE[name] : undefined)?.(u) ?? linear(u);
}
