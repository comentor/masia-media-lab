import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { FilmSpecSchema, layerAdd, type FilmSpec, type Layer, type OpResult, type Refusal, type RefusalCode } from '../src/index.ts';

export function loadExample(name: 'lore-short' | 'lore-12'): FilmSpec {
  const raw = JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8'));
  return FilmSpecSchema.parse(raw);
}

/** Freeze deeply: any op that mutates its input throws in strict mode (ES modules are strict). */
export function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v as object)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

export const edit = (spec: FilmSpec, fn: (draft: FilmSpec) => void): FilmSpec => {
  const copy = structuredClone(spec);
  fn(copy);
  return copy;
};

export function ok(r: OpResult | { ok: boolean }): Extract<OpResult, { ok: true }> {
  if (!r.ok) throw new Error(`expected ok, got refusal: ${(r as Refusal).code} ${(r as Refusal).message}`);
  return r as Extract<OpResult, { ok: true }>;
}

export function refused(r: { ok: boolean }, code: RefusalCode): Refusal {
  expect(r.ok).toBe(false);
  expect((r as Refusal).code).toBe(code);
  return r as Refusal;
}

export const V0 = { expectedDraftVersion: 0 };
export const V1 = { expectedDraftVersion: 1 };

/** The args of a `city` layer on scene s01, from the start for `endMs`. */
export const cityLayer = (params: Layer['params'], endMs = 6_000): Parameters<typeof layerAdd>[1]['layer'] => ({ kind: 'procedural', generator: 'city', params, startMs: 0, endMs });

/** lore-short with one city layer, `world`, on scene s01, deep-frozen (draft version 1). */
export function withCity(params: Layer['params'] = {}, endMs = 6_000): FilmSpec {
  return deepFreeze(ok(layerAdd(loadExample('lore-short'), { sceneId: 's01', layer: { ...cityLayer(params, endMs), id: 'world' } }, V0)).spec);
}

export const worldOf = (spec: FilmSpec): Layer => spec.scenes[0]!.layers.find((l) => l.id === 'world')!;
