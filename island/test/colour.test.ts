import { describe, expect, it } from "vitest";
import { SEAM_HEAT_MAX, seamHeatRgb } from "../src/colour.ts";

/** OKLab lightness of an sRGB colour (0..255 per channel): 0 is black, 1 is white. */
function oklabL([r, g, b]: readonly [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
}

describe("seam heat colour scale", () => {
  it("gets lighter at every step as the slope break grows, over the whole range of the meter", () => {
    const steps = 400;
    let prev = -Infinity;
    const notLighter: number[] = [];
    for (let k = 0; k <= steps; k++) {
      const v = (k / steps) * SEAM_HEAT_MAX;
      const L = oklabL(seamHeatRgb(v));
      if (!(L > prev)) notLighter.push(Number(v.toFixed(2)));
      prev = L;
    }
    expect(notLighter).toEqual([]);
  });

  it("clamps outside the range: below 0 is the cold end, above the top the hot end", () => {
    expect(seamHeatRgb(-5)).toEqual(seamHeatRgb(0));
    expect(seamHeatRgb(SEAM_HEAT_MAX * 3)).toEqual(seamHeatRgb(SEAM_HEAT_MAX));
    expect(SEAM_HEAT_MAX).toBe(40);
  });

  it("spans most of the lightness range, so a seam stands out from untouched ground", () => {
    expect(oklabL(seamHeatRgb(0))).toBeLessThan(0.35);
    expect(oklabL(seamHeatRgb(SEAM_HEAT_MAX))).toBeGreaterThan(0.9);
  });
});
