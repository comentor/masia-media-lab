import { defineConfig } from "vitest/config";

// The browser proofs (the viewer's flight, the control pack) render on software GL beside the pure-maths files. On a two-core CI
// runner that pushed a render past vitest's 5 s test default and a browser's start past the 10 s hook default, so both get two
// minutes, as the city's do.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], environment: "node", testTimeout: 120_000, hookTimeout: 120_000 },
});
