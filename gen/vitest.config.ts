import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // the end-to-end tests decode and score real PNG frames in plain TypeScript; a busy machine needs the room
    testTimeout: 60_000,
  },
});
