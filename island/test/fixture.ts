import { type FlightGround } from "../src/flight.ts";
import { DEFAULT_WORLD, type VariantName, type World, buildWorld } from "../src/world.ts";

/** The demo's world, built once per test file (under a second in node): the one the viewer and the control pack fly. */
export const demoWorld = (seed = DEFAULT_WORLD.seed): World => buildWorld({ ...DEFAULT_WORLD, seed });

/** What the flight is made from, read off a world, as the viewer's payload and the pack's page hand it over. */
export const groundOf = (world: World, variant: VariantName): FlightGround => ({
  w: world.opts.w,
  h: world.opts.h,
  cellM: world.opts.cellM,
  height: world.height[variant].data,
  mask: world.mask.data,
  centre: world.centre,
});
