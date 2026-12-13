import { describe, expect, it } from 'vitest';
import { GENERATOR_DEFS } from '@masia-media-lab/spec';
import { MINI_FLIGHT, variantOf } from '@masia-media-lab/city/world';
import type { CityFlight } from '../src/index.ts';

/** Where the film side and the city package meet in a test (the fly-share rule is the other place: `city/test/fly-share.test.ts`): the numbers the spec's table promises are the numbers the city flies. */
describe('the city package and the spec table', () => {
  it("flies the miniature for a bare layer: the table's defaults are the miniature's own", () => {
    const d = Object.fromEntries(Object.entries(GENERATOR_DEFS.city.params).map(([k, def]) => [k, def.default]));
    expect(variantOf(d as unknown as CityFlight)).toEqual(MINI_FLIGHT);
  });

  it('takes the five timings of a layer and leaves the rest of the miniature alone', () => {
    const v = variantOf({ seed: 9, flightS: 12, holdS: 1, gronoS: 2, nodeS: 3, finalS: 4 });
    expect(v).toEqual({ ...MINI_FLIGHT, seconds: 12, holdS: 1, beatS: { grono: 2, node: 3 }, finalS: 4 });
  });
});
