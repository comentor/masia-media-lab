/**
 * What `measure.mjs` runs: builds the city of a seed, plans its rungs for each flight asked for and prints the motion
 * measures of the whole path (see motion.ts). It is a file of its own so esbuild can bundle it for node.
 */
import { buildCity } from './city';
import { flightPath, MINI_FLIGHT } from './flight';
import { formatMotion, measureMotion } from './motion';
import { planRungs } from './rungs';

const args = process.argv.slice(2);
const seedAt = args.indexOf('--seed');
const seed = seedAt >= 0 ? Number(args[seedAt + 1]) : 1;
const city = buildCity(seed);

for (const [name, variant] of [['mini', MINI_FLIGHT]] as const) {
  const plan = planRungs(city, variant);
  const path = flightPath(plan.rungs, variant);
  const report = measureMotion(path.cameraAt, path.frames, path.variant.fps);
  console.log(`${name}: ${path.variant.seconds} s, swing ${plan.swingDeg} degrees, ${path.rungs.length} rungs, seed ${seed}`);
  console.log(formatMotion(report));
  console.log('beats ' + path.beats.map((b) => `${b.id} ${b.start.toFixed(2)}-${b.end.toFixed(2)}`).join(', '));
  console.log('');
}
