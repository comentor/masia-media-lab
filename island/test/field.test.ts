import { describe, expect, it } from "vitest";
import { FILM_COLD_FIELD, coldField, forestMode } from "../src/field.ts";

describe("forest cold field", () => {
  it("is monotone: further north or higher is never warmer", () => {
    for (let n = -1; n <= 1; n += 0.5) {
      let prev = -1;
      for (let y = 50; y <= 70; y += 0.25) {
        const s = coldField(y, 1.2, n);
        expect(s).toBeGreaterThanOrEqual(prev);
        prev = s;
      }
      prev = -1;
      for (let hKm = 0; hKm <= 3; hKm += 0.1) {
        const s = coldField(60, hKm, n);
        expect(s).toBeGreaterThanOrEqual(prev);
        prev = s;
      }
    }
  });

  it("spans 0..1 across the ramp and orders the modes along it", () => {
    expect(coldField(FILM_COLD_FIELD.y0 - 5, FILM_COLD_FIELD.hRef, 0)).toBe(0);
    expect(coldField(FILM_COLD_FIELD.y1 + 5, FILM_COLD_FIELD.hRef, 0)).toBe(1);
    const order = ["broadleaf", "mixed", "conifer", "bare"];
    const seen = [0, 0.3, 0.7, 1].map((s) => order.indexOf(forestMode(s)));
    expect(seen).toEqual([0, 1, 2, 3]);
  });
});
