/**
 * What `measure.mjs` runs: builds the city of a seed, plans each flight (the rungs, the side to see them from, the detours)
 * and prints the motion measures of the whole path (see motion.ts). `--flight <name>` measures one flight, no flag all of them.
 * It is a file of its own so esbuild can bundle it for node.
 */
import { buildCity } from './city';
import { FLIGHTS, flightNamed } from './flight';
import { formatMotion, measureMotion } from './motion';
import { planRungs } from './rungs';

const args = process.argv.slice(2);
const seedAt = args.indexOf('--seed');
const seed = seedAt >= 0 ? Number(args[seedAt + 1]) : 1;
const flightAt = args.indexOf('--flight');
const variants = flightAt >= 0 ? [flightNamed(String(args[flightAt + 1]))] : Object.values(FLIGHTS);
const city = buildCity(seed);

for (const variant of variants) {
  const started = Date.now();
  const plan = planRungs(city, variant);
  const planMs = Date.now() - started;
  const path = plan.path;
  const report = measureMotion(path.cameraAt, path.frames, path.variant.fps);
  console.log(`${variant.id}: ${path.variant.seconds} s, ${path.frames} frames, swing ${plan.swingDeg} degrees, ${path.rungs.length} rungs, seed ${seed}, planned in ${planMs} ms`);
  console.log(formatMotion(report));
  console.log(`surface clearance ${plan.clearanceM.toFixed(1)} m`);
  const d = path.detours;
  if (d) {
    console.log(`detours: nodes keep ${d.minM.toFixed(0)} m of ${d.requiredM} m (nominal ${d.nominalMinM.toFixed(0)} m), ${d.bumps} windows`
      + (d.tubes ? `, tubes at most ${(d.tubes.maxFrameFraction * 100).toFixed(1)}% of the frame width (nominal ${(d.tubes.nominalMaxFrameFraction * 100).toFixed(1)}%)` : ''));
  }
  console.log('beats ' + path.beats.map((b) => `${b.id} ${b.start.toFixed(2)}-${b.end.toFixed(2)}`).join(', '));
  console.log('');
}
