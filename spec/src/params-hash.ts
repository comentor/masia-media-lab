/**
 * Which params a control pack was rendered from. A pass records `packRendered.paramsHash` when its pack is rendered; when the scene's
 * params hash to something else later, the pack, and every run made from it, show an older picture than the scene draws now.
 */
import { sha256Hex, stableJson } from './hash.ts';
import type { NeuralPass, Scene } from './schema.ts';

/** A layer as the hash reads it: only engine layers count, with their generator and the params the film writes. */
type HashedLayer = Pick<Scene['layers'][number], 'id' | 'kind' | 'generator' | 'params'>;

/**
 * The hash of what a scene's engines draw from: the id, generator and params of every engine (procedural) layer, in id order, as
 * canonical JSON, SHA-256. A param is hashed as the film writes it: one left out (the engine's default) and one set to the same
 * value are two hashes. Picture, video and text layers do not count, so placing a run's video on the scene keeps its pack current.
 */
export function sceneParamsHash(scene: { readonly layers: readonly HashedLayer[] }): string {
  const engines = scene.layers
    .filter((l) => l.kind === 'procedural')
    .map((l) => ({ id: l.id, generator: l.generator ?? '', params: l.params ?? {} }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sha256Hex(stableJson(engines));
}

/** Whether a pass's pack was rendered from other params than the scene has now. A pass that does not say (`packRendered` left out) is not called stale. */
export function neuralPackStale(scene: { readonly layers: readonly HashedLayer[] }, pass: Pick<NeuralPass, 'packRendered'>): boolean {
  return pass.packRendered !== undefined && pass.packRendered.paramsHash !== sceneParamsHash(scene);
}
