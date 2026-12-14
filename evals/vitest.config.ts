import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { keysTestRoot } from '../keys/test/where.ts';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // the tests never read the keys file of the person running them: a key saved there would answer a test that expects none
    env: { MML_KEYS_FILE: join(keysTestRoot(), `mml-evals-test-keys-${process.pid}`, 'keys.json') },
    testTimeout: 60_000,
    // the golden run plays every recorded answer through the editor loop before the tests: ten seconds is too close on a slow disk
    hookTimeout: 60_000,
  },
});
