// src/rng.ts imports node:crypto for hashGrid, which the browser never calls (the viewer digests the same bytes with WebCrypto
// and the control pack's page with viewer/sha256.ts). A browser bundle gets this stand-in for the module: it fails loudly if it is called.
// Shared by the viewer's build (build.mjs) and the control pack's bundle (src/control.ts).
export const noNodeCrypto = {
  name: 'no-node-crypto',
  setup(b) {
    b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: 'node:crypto', namespace: 'browser-stub' }));
    b.onLoad({ filter: /.*/, namespace: 'browser-stub' }, () => ({
      contents: 'export function createHash() { throw new Error("node:crypto is not available in the browser"); }',
      loader: 'js',
    }));
  },
};
