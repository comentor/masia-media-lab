/**
 * pnpm --filter @masia-media-lab/sphere bake:skin -- --texture <png|jpg> --out <dir> [options]
 *
 * Lays the picture on the scutes (`bakeSkin`), writes the atlas into <dir>, and puts it in `artifacts.json` (sha256, bytes, src
 * from the film file). The artifact id names the skin a layer asks for with `params.skin`.
 *
 *   --id skin-<name>      artifact id (default: skin-<file name of --texture>)
 *   --name <file>         output file name without extension (default: the id without "skin-")
 *   --format jpg|png      (default jpg)        --quality 1..100 (jpg, default 90)
 *   --size 1024           side of the square atlas
 *   --as-atlas            the picture already is a 16 x 10 scute atlas: resample only, no crop, no seams
 *   --seed 1 --jitter 0.12 --seam-m 0.018 --bevel-m 0.05
 *   --title "..." --note "..."
 *   --no-artifacts        write the file only
 *   --artifacts <file>    the artifacts.json to update (default: the package's own)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { digest, readArtifacts, srcOf, upsertArtifact, writeArtifacts, type Artifact } from './artifacts.mjs';
import { BAKE_DEFAULTS, bakeSkin } from './bake-skin';
import { decodeImage, encodeImage, type ImageFormat } from './codec';

const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (name: string): boolean => args.includes(`--${name}`);
function opt(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const num = (name: string, dflt: number): number => {
  const v = opt(name);
  if (v === undefined) return dflt;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} ${v} is not a number`);
  return n;
};

function main(): void {
  const texture = opt('texture');
  const outDir = opt('out');
  if (!texture || !outDir) throw new Error('usage: bake:skin -- --texture <png|jpg> --out <dir> [--id skin-x] [--as-atlas] ...');
  // pnpm runs the script in the package folder; paths the person typed are taken from where they typed them.
  const from = process.env.INIT_CWD ?? process.cwd();
  const input = resolve(from, texture);
  const stem = basename(input, extname(input)).replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  const id = opt('id') ?? `skin-${stem}`;
  const name = opt('name') ?? id.replace(/^skin-/, '');
  const format = (opt('format') ?? 'jpg') as ImageFormat;
  if (format !== 'jpg' && format !== 'png') throw new Error(`--format ${format}: jpg or png`);
  const asAtlas = flag('as-atlas');
  const t0 = performance.now();
  const src = decodeImage(readFileSync(input));
  const atlas = bakeSkin(src, {
    size: num('size', BAKE_DEFAULTS.size), asAtlas, seed: num('seed', BAKE_DEFAULTS.seed), jitter: num('jitter', BAKE_DEFAULTS.jitter),
    seamM: num('seam-m', BAKE_DEFAULTS.seamM), bevelM: num('bevel-m', BAKE_DEFAULTS.bevelM),
  });
  const bytes = encodeImage(atlas, format, num('quality', 90));
  const dir = resolve(from, outDir);
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `${name}.${format}`);
  writeFileSync(file, bytes);
  const { sha256, bytes: size } = digest(bytes);
  console.log(`${id}: ${src.width}x${src.height} -> ${atlas.width}x${atlas.height} ${format}, ${size} bytes, sha256 ${sha256.slice(0, 16)}, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  console.log(`wrote ${file}`);
  if (flag('no-artifacts')) return;
  const artifactsFile = opt('artifacts') ? resolve(from, opt('artifacts') as string) : undefined;
  const list = readArtifacts(artifactsFile);
  const before = list.find((a) => a.id === id);
  const artifact: Artifact = {
    id, kind: 'texture',
    title: opt('title') ?? before?.title ?? `Skin atlas "${name}" (16 x 10 scutes)`,
    src: srcOf(file), sha256, bytes: size,
    note: opt('note') ?? before?.note ?? `${asAtlas ? 'Resampled' : 'Baked'} from ${basename(input)} by bake:skin${asAtlas ? ' --as-atlas' : ''}.`,
  };
  writeArtifacts(upsertArtifact(list, artifact), artifactsFile);
  console.log(`artifacts.json: ${before ? 'updated' : 'added'} ${id} (src ${artifact.src})`);
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
