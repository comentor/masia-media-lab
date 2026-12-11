import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // the end-to-end render test drives a browser and ffmpeg; give it room
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
