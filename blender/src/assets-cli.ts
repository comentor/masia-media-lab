/** `corepack pnpm assets:fetch`: every asset of blender/assets.json into the cache (.cache/assets), checked by sha256. */
import { defaultCacheDir, fetchAll, readManifest } from './assets.ts';

const assets = await readManifest();
const cacheDir = defaultCacheDir();
console.log(`assets: ${assets.length} in blender/assets.json -> ${cacheDir}${process.env.MML_ASSETS_DIR ? ` (from MML_ASSETS_DIR ${process.env.MML_ASSETS_DIR})` : ''}`);
try {
  await fetchAll(assets, { cacheDir, log: (l) => console.log(`  ${l}`) });
} catch (e) {
  console.error(`assets: ${(e as Error).message}`);
  process.exit(1);
}
