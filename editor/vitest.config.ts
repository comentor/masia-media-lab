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
    env: { MML_KEYS_FILE: join(keysTestRoot(), `mml-editor-test-keys-${process.pid}`, 'keys.json') },
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
