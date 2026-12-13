import { describe, expect, it } from 'vitest';
import { CITY_MIN_FLY_SHARE, crossParamProblems } from '@masia-media-lab/spec';
import { buildCity, type City } from '../src/city';
import { flightPath } from '../src/flight';
import { planRungs } from '../src/rungs';
import { variantOf } from '../src/world';

/**
 * What the film spec's fly-share rule protects. The spec refuses a `city` layer whose holds, two stops and final take more than
 * half of the flight (`CITY_MIN_FLY_SHARE`), because with less left to fly out in the camera has to cross the city in a blink and
 * the zoom out steps backwards: the distance to the city shrinks for a moment, which reads as a stutter. This file asks the city
 * itself: at exactly the share the rule allows, with each timing in turn taking all it may, is the zoom out monotone and the
 * camera finite, for more seeds than the three the rule was first set on? And is the rule a real edge: below it, does the zoom out
 * step back, and does the spec say so?
 *
 * The seeds and lengths are a sample, not a proof: eight seeds at 2 s and 6 s, two seeds at 20 s (the longest flight the spec allows).
 */

type Corner = readonly [holdS: number, gronoS: number, nodeS: number, finalS: number];
type CornerName = 'hold' | 'grono' | 'node' | 'final' | 'even' | 'beats' | 'bare';

/** The ways the time that is not the fly-out can be spent, `taken` seconds in all: the corners of what the rule allows. */
function corners(taken: number): Record<CornerName, Corner> {
  return {
    hold: [taken - 0.1, 0, 0, 0.1],
    grono: [0, taken - 0.1, 0, 0.1],
    node: [0, 0, taken - 0.1, 0.1],
    final: [0, 0, 0, taken],
    even: [taken / 4, taken / 4, taken / 4, taken / 4],
    beats: [0, (taken - 0.1) / 2, (taken - 0.1) / 2, 0.1],
    bare: [0, 0, 0, 0.1],
  };
}

const SAMPLES = 3000;

/** The flight sampled evenly over 1.2 flights (the last fifth is the camera holding its last view): how far it steps back, and what is not finite. */
function trace(city: City, seed: number, flightS: number, [holdS, gronoS, nodeS, finalS]: Corner): { stepBack: number; notFinite: number } {
  const variant = variantOf({ seed, flightS, holdS, gronoS, nodeS, finalS });
  const path = flightPath(planRungs(city, variant).rungs, variant);
  let stepBack = 0;
  let notFinite = 0;
  let previous = -Infinity;
  for (let i = 0; i <= SAMPLES; i += 1) {
    const s = (i / SAMPLES) * variant.seconds * 1.2;
    const cam = path.cameraAt(s);
    if ([...cam.position, ...cam.target, ...cam.up, cam.distance].some((x) => !Number.isFinite(x))) notFinite += 1;
    const ln = path.lnDistanceAt(s);
    stepBack = Math.max(stepBack, previous - ln);
    previous = ln;
  }
  return { stepBack, notFinite };
}

const params = (seed: number, flightS: number, [holdS, gronoS, nodeS, finalS]: Corner): Record<string, number> => ({ seed, flightS, holdS, gronoS, nodeS, finalS });
const errors = (p: Record<string, number>): string[] => crossParamProblems('city', p).filter((x) => x.severity === 'error').map((x) => x.message);

/** A step back smaller than this is rounding, not a camera move. */
const ROUNDING = 1e-9;

describe('the fly-share rule at its edge: what it lets through flies out without stepping back', () => {
  it('is the half the spec says', () => {
    expect(CITY_MIN_FLY_SHARE).toBe(0.5);
  });

  const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
  describe.each(SEEDS)('seed %i', (seed) => {
    for (const flightS of [2, 6]) {
      it(`${flightS} s flight: all seven ways of spending the other half are accepted by the spec, and are monotone and finite`, () => {
        const city = buildCity(seed);
        for (const [name, corner] of Object.entries(corners((1 - CITY_MIN_FLY_SHARE) * flightS)) as [CornerName, Corner][]) {
          expect(errors(params(seed, flightS, corner)), `${name}: the spec's verdict`).toEqual([]);
          const t = trace(city, seed, flightS, corner);
          expect(t.notFinite, `${name}: samples that are not finite`).toBe(0);
          expect(t.stepBack, `${name}: how far the zoom out steps back (ln of the distance)`).toBeLessThanOrEqual(ROUNDING);
        }
      });
    }
  });

  // the longest flight the spec allows is slow to plan (the plan walks every frame), so two seeds and the corners that failed first
  const LONG: ReadonlyArray<[seed: number, flightS: number]> = [[1, 20], [2, 20]];
  it.each(LONG)('seed %i, %i s flight: the corners that fail first below the edge are monotone and finite at it', (seed, flightS) => {
    const city = buildCity(seed);
    const all = corners((1 - CITY_MIN_FLY_SHARE) * flightS);
    for (const name of ['grono', 'node', 'beats'] as const) {
      const t = trace(city, seed, flightS, all[name]);
      expect(t.notFinite, `${name}: samples that are not finite`).toBe(0);
      expect(t.stepBack, `${name}: how far the zoom out steps back`).toBeLessThanOrEqual(ROUNDING);
    }
  });

  it('is a real edge: at 42% left to fly out, the spec refuses and the zoom out does step back, in the corners that spend the time on stops', () => {
    const seed = 1;
    const flightS = 6;
    const city = buildCity(seed);
    const all = corners(0.58 * flightS);
    for (const name of ['grono', 'node', 'beats'] as const) {
      expect(errors(params(seed, flightS, all[name])), `${name}: the spec's verdict`).toHaveLength(1);
      expect(trace(city, seed, flightS, all[name]).stepBack, `${name}: how far the zoom out steps back`).toBeGreaterThan(0.05);
    }
  });
});
