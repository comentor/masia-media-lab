import { join } from 'node:path';
import { defineConfig } from 'vitest/config';
import { keysTestRoot } from '../keys/test/where.ts';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // the end-to-end tests decode and score real PNG frames in plain TypeScript; a busy machine needs the room
    testTimeout: 60_000,
    // and a hook: removing a test's run directory took more than the default 10 s once, on a loaded machine with a slow temp disk
    hookTimeout: 60_000,
    // the tests never read the keys file of the person running them: a key saved there would answer a test that expects none
    env: { MML_KEYS_FILE: join(keysTestRoot(), `mml-gen-test-keys-${process.pid}`, 'keys.json') },
  },
});
