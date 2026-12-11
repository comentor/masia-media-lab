import { createHash } from 'node:crypto';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json | undefined };

export const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');

/**
 * Canonical JSON: object keys sorted, `undefined` members dropped, no whitespace. Two requests that mean the same thing
 * hash the same regardless of the order the caller wrote the keys in.
 */
export function canonical(value: Json | undefined): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('canonical: NaN and Infinity have no JSON form');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v)).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

export const keyOf = (value: Json): string => sha256(canonical(value));

/** Money is summed in micro-dollars so a long log never drifts by float noise. */
export const roundUsd = (usd: number): number => Math.round(usd * 1e6) / 1e6;
