import { defineConfig } from 'vitest/config';

// Whole 1920x1080 frames are drawn in plain TypeScript; a slow runner needs more than vitest's 5 s for the sweeps.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node', testTimeout: 120_000, hookTimeout: 120_000 },
});
