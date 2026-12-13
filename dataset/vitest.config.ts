import { defineConfig } from 'vitest/config';

// The generator tests render on software GL in headless Chromium; on a slow runner a clip takes longer than vitest's 5 s
// default, so tests and hooks get five minutes, like the city's and the island's browser proofs get two.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node', testTimeout: 300_000, hookTimeout: 300_000 },
});
