import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashGrid, hashGridBytes } from "../src/grid.ts";
import { sha256Hex } from "../viewer/sha256.ts";
import { demoWorld } from "./fixture.ts";

// The control pack's page hashes the height grid with this, because a blank document has no WebCrypto. The hash it prints
// has to be the one the demo prints for the same grid, so the digest is held to node's on lengths that straddle the padding.
describe("the page's SHA-256", () => {
  it("agrees with node:crypto on lengths around every padding boundary", () => {
    for (const n of [0, 1, 3, 54, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 31 + n) & 255);
      expect(sha256Hex(bytes), `${n} bytes`).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
  });

  it("agrees with the test vector for 'abc'", () => {
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("hashes the height grid to the digits the demo prints", () => {
    const grid = demoWorld().height.weld;
    expect(sha256Hex(hashGridBytes(grid))).toBe(hashGrid(grid));
  });
});
