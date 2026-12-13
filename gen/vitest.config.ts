import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // the end-to-end tests decode and score real PNG frames in plain TypeScript; a busy machine needs the room
    testTimeout: 60_000,
    // and a hook: removing a test's run directory took more than the default 10 s once, on a loaded machine with a slow temp disk
    hookTimeout: 60_000,
  },
});
