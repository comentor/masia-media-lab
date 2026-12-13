/**
 *   pnpm --filter @masia-media-lab/dataset verify -- <dir> [--stats]
 *
 * Prints one line per clip (the worst pair of frames), then every failure; exits 1 if there is one. `--stats` adds every
 * pair of frames, which is how the thresholds in `verify.ts` were measured.
 */
import { resolve } from 'node:path';
import { THRESHOLDS, verifyDataset } from './verify.ts';

const args = process.argv.slice(2).filter((a) => a !== '--');
const dir = args.find((a) => !a.startsWith('--'));
if (!dir) {
  console.error('usage: verify <dir> [--stats]');
  process.exit(2);
}
const root = resolve(process.env.INIT_CWD ?? process.cwd(), dir);
const report = verifyDataset(root);
const pct = (x: number): string => `${(100 * x).toFixed(2)} %`;
for (const c of report.clips) {
  console.log(
    `${c.clip.padEnd(12)} inliers >= ${pct(c.minInlierShare).padStart(8)}  median <= ${c.maxMedianRelError.toExponential(2)}  ids >= ${pct(c.minIdAgreement).padStart(8)}  normal |n|-1 <= ${c.maxNormalLengthError.toFixed(4)}  coverage mismatches ${c.coverageMismatches}${c.thinPairs ? `  (${c.thinPairs} pairs too thin to judge)` : ''}`,
  );
  if (args.includes('--stats')) {
    for (const p of c.pairs) console.log(`    ${String(p.frame).padStart(4)} -> ${String(p.frame + 1).padEnd(4)} covered ${String(p.covered).padStart(6)}  checked ${String(p.checked).padStart(6)}  inliers ${pct(p.inlierShare).padStart(8)}  median ${p.medianRelError.toExponential(2)}  ids ${pct(p.idAgreement)}`);
  }
}
console.log(`thresholds: inlier at relative depth error <= ${THRESHOLDS.tolerance}; every pair >= ${pct(THRESHOLDS.minInlierShare)} inliers, median <= ${THRESHOLDS.maxMedianRelError}, ids >= ${pct(THRESHOLDS.minIdAgreement)}`);
for (const f of report.failures) console.log(`FAIL ${f.check}${f.clip ? ` ${f.clip}` : ''}: ${f.message}`);
console.log(report.ok ? `ok: ${report.clips.length} clips, manifest sha256 ${report.manifestSha256}` : `FAILED: ${report.failures.length} problems`);
process.exit(report.ok ? 0 : 1);
