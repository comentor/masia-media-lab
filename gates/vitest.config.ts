import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The ffmpeg fixtures are tiny, but a cold machine decodes slowly.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
