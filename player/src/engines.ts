import type { EngineLoaders } from './gen/engine.ts';

/**
 * Where the player's library meets the scene engines. Pass it as `engines` to `FilmPlayer.create` and a film's `sphere`, `island`,
 * `pickup`, `comic-flip` and `papyrus` layers draw; leave it out and they draw nothing (the layers under them stay) and are
 * reported missing. Like `./city.ts`, this file is not part of the `.` or `./engine` entries, and each import is dynamic, so a
 * bundler splits every engine into a chunk that is fetched only when a film has its layer.
 */
export const ENGINE_LOADERS: EngineLoaders = {
  sphere: () => import('./engines/sphere.ts').then((m) => m.sphereEngine),
  island: () => import('./engines/island.ts').then((m) => m.islandEngine),
  pickup: () => import('./engines/pickup.ts').then((m) => m.pickupEngine),
  'comic-flip': () => import('./engines/comic-flip.ts').then((m) => m.comicFlipEngine),
  papyrus: () => import('./engines/papyrus.ts').then((m) => m.papyrusEngine),
};
