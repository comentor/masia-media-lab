// The browser module for `node:crypto`: src/rng.ts imports createHash for hashGrid, which no page calls. The esbuild bundles get it
// through node-crypto-stub.mjs, the editor's and the player's Vite through a `resolve.alias` to `@masia-media-lab/island/crypto-browser`.
export function createHash() {
  throw new Error('node:crypto is not available in the browser');
}
