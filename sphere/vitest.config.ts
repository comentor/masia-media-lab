import { defineConfig } from 'vitest/config';

// The render proofs draw on software GL in headless Chromium beside the pure-maths files; a slow runner gets two minutes.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node', testTimeout: 120_000, hookTimeout: 120_000 },
});
