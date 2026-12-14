// src/rng.ts imports node:crypto for hashGrid, which the browser never calls (the viewer digests the same bytes with WebCrypto
// and the control pack's page with viewer/sha256.ts). A browser bundle gets node-crypto-browser.mjs for the module instead: it
// fails loudly if it is called. Shared by the viewer's build (build.mjs) and the control pack's bundle (src/control.ts).
import { fileURLToPath } from 'node:url';

const browserModule = fileURLToPath(new URL('./node-crypto-browser.mjs', import.meta.url));

export const noNodeCrypto = {
  name: 'no-node-crypto',
  setup(b) {
    b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: browserModule }));
  },
};
