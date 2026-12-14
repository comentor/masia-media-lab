import { defineConfig } from "vitest/config";

// The container proof builds the image on its first run (Blender is a 385 MB download) and renders in Cycles on the CPU: it gets
// fifteen minutes; everything else is pure and fast.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], environment: "node", testTimeout: 900_000, hookTimeout: 900_000 },
});
