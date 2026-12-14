/**
 * Where a placed layer is at a moment, and how visible: the one home of `place`, `placeKeys` and the fades (schema.ts). The player
 * draws from it, the split op cuts keys with it. Pure: no clock, no I/O.
 */
import type { Layer, LayerPlace, LayerPlaceKey } from './schema.ts';

/** A layer's place at one moment: centre and height in frame fractions, turn in degrees, and the opacity its keys give (x the layer's). */
export interface PlaceState {
  cx: number;
  cy: number;
  h: number;
  rotDeg: number;
  opacity: number;
}

const lerp = (a: number, b: number, u: number): number => a + (b - a) * u;

function state(p: LayerPlace | LayerPlaceKey, opacity = 1): PlaceState {
  return { cx: p.cx, cy: p.cy, h: p.h, rotDeg: p.rotDeg ?? 0, opacity: 'opacity' in p && p.opacity !== undefined ? p.opacity : opacity };
}

/** The keyed place at `layerMs` (ms from the layer's start): linear between two keys, the first before it, the last after it. */
export function placeKeysAt(keys: readonly LayerPlaceKey[], layerMs: number): PlaceState | null {
  if (keys.length === 0) return null;
  const first = keys[0]!;
  if (layerMs <= first.tMs) return state(first);
  const last = keys[keys.length - 1]!;
  if (layerMs >= last.tMs) return state(last);
  let i = 0;
  while (keys[i + 1]!.tMs < layerMs) i += 1;
  const a = keys[i]!;
  const b = keys[i + 1]!;
  const u = b.tMs > a.tMs ? (layerMs - a.tMs) / (b.tMs - a.tMs) : 1;
  return {
    cx: lerp(a.cx, b.cx, u),
    cy: lerp(a.cy, b.cy, u),
    h: lerp(a.h, b.h, u),
    rotDeg: lerp(a.rotDeg ?? 0, b.rotDeg ?? 0, u),
    opacity: lerp(a.opacity ?? 1, b.opacity ?? 1, u),
  };
}

/** Where a layer is `layerMs` after it starts; null for a layer that is not placed (it fills the frame by its `fit`). */
export function layerPlaceAt(layer: Pick<Layer, 'place' | 'placeKeys'>, layerMs: number): PlaceState | null {
  if (layer.placeKeys && layer.placeKeys.length > 0) return placeKeysAt(layer.placeKeys, layerMs);
  return layer.place ? state(layer.place) : null;
}

/** The fades' share of a layer's opacity at `layerMs` after it starts, 0..1 (1 with no fades). */
export function layerFadeAt(layer: Pick<Layer, 'startMs' | 'endMs' | 'fadeInMs' | 'fadeOutMs'>, layerMs: number): number {
  let a = 1;
  const len = layer.endMs - layer.startMs;
  if (layer.fadeInMs && layer.fadeInMs > 0) a = Math.min(a, layerMs / layer.fadeInMs);
  if (layer.fadeOutMs && layer.fadeOutMs > 0) a = Math.min(a, (len - layerMs) / layer.fadeOutMs);
  return Math.max(0, Math.min(1, a));
}

/**
 * The keys of a layer cut `intoMs` after its start, for the part that starts there: keys at or after the cut shifted to the new
 * start, with a key at 0 where the movement was at the cut. Undefined when the layer has no keys.
 */
export function placeKeysFrom(keys: readonly LayerPlaceKey[] | undefined, intoMs: number): LayerPlaceKey[] | undefined {
  if (!keys || keys.length === 0) return undefined;
  const at = placeKeysAt(keys, intoMs)!;
  const out: LayerPlaceKey[] = [{ tMs: 0, cx: at.cx, cy: at.cy, h: at.h, ...(at.rotDeg !== 0 ? { rotDeg: at.rotDeg } : {}), ...(at.opacity !== 1 ? { opacity: at.opacity } : {}) }];
  for (const k of keys) if (k.tMs > intoMs) out.push({ ...k, tMs: k.tMs - intoMs });
  return out;
}

/** The keys of a layer that now ends `untilMs` after its start: keys after the end dropped, with a key at the end. */
export function placeKeysUntil(keys: readonly LayerPlaceKey[] | undefined, untilMs: number): LayerPlaceKey[] | undefined {
  if (!keys || keys.length === 0) return undefined;
  const out = keys.filter((k) => k.tMs < untilMs).map((k) => ({ ...k }));
  const at = placeKeysAt(keys, untilMs)!;
  out.push({ tMs: untilMs, cx: at.cx, cy: at.cy, h: at.h, ...(at.rotDeg !== 0 ? { rotDeg: at.rotDeg } : {}), ...(at.opacity !== 1 ? { opacity: at.opacity } : {}) });
  return out;
}
