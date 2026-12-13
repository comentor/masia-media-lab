import { defineConfig } from 'vitest/config';

// The browser proofs (viewer, control pack) render on software GL beside the pure-maths files. On a two-core CI runner that
// pushed a bake past vitest's 5 s test default and the city's own setup past the 10 s hook default, so both get two minutes.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node', testTimeout: 120_000, hookTimeout: 120_000 },
});
