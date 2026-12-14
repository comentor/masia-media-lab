import { join } from 'node:path';
import { defineConfig } from 'vitest/config';
import { keysTestRoot } from '../keys/test/where.ts';

// The pack is rendered in a headless Chromium on software GL (about a second a frame at 1280x704), and the gate scores whole frames in
// plain TypeScript: on a two-core CI runner either is slow, so a test and a hook get the city's two minutes.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // the tests never read the keys file of the person running them: a key saved there would answer a test that expects none
    env: { MML_KEYS_FILE: join(keysTestRoot(), `mml-neural-test-keys-${process.pid}`, 'keys.json') },
  },
});
