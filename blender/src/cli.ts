/**
 * corepack pnpm --filter @masia-media-lab/blender render -- --scene island --path <flight.json> --out <dir|file.mp4>
 *     [--from N --to N | --only 0,100,...] [--size 1280x720] [--samples 64] [--gpu] [--cpus 6] [--memory 6g] [--threads N] [--pack]
 *
 * --path defaults to the film's own flight of the scene (island/flights/film.json); flight keys (a recording, km) are sampled at
 * 30 fps. The image is built on the first run.
 * --pack makes --out a control pack (beauty, depth, normals, ids, camera.json, manifest.json; see src/pack.ts).
 */
import { parseArgs } from 'node:util';
import { defaultPathFor, render, RenderSetupError, SCENES, type RenderOptions, type SceneId } from './render.ts';

const int = (name: string, v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(v)) throw new RenderSetupError(`--${name} must be a whole number, not ${v}`);
  return Number(v);
};

/** argv (after the script) -> options; pure, so the tests can check it. A bare `--` (pnpm passes it through) is ignored. */
export function parseRenderArgs(argv: string[]): RenderOptions {
  const { values } = parseArgs({
    args: argv.filter((a) => a !== '--'),
    options: {
      scene: { type: 'string', default: 'island' },
      path: { type: 'string' },
      out: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      only: { type: 'string' },
      size: { type: 'string', default: '1280x720' },
      samples: { type: 'string', default: '64' },
      gpu: { type: 'boolean', default: false },
      cpus: { type: 'string', default: '6' },
      memory: { type: 'string', default: '6g' },
      threads: { type: 'string' },
      world: { type: 'string' },
      pack: { type: 'boolean', default: false },
    },
    strict: true,
  });
  const scene = values.scene as string;
  if (!(scene in SCENES)) throw new RenderSetupError(`--scene ${scene}: known scenes are ${Object.keys(SCENES).join(', ')}`);
  if (!values.out) throw new RenderSetupError('--out is required: a folder for PNG frames, or a file ending in .mp4');
  const size = /^(\d+)x(\d+)$/i.exec(values.size as string);
  if (!size) throw new RenderSetupError(`--size must be WxH, like 1280x720, not ${values.size}`);
  const w = Number(size[1]);
  const h = Number(size[2]);
  if (w < 16 || h < 16 || w > 8192 || h > 8192) throw new RenderSetupError(`--size ${w}x${h} is outside 16..8192`);
  if (!/^\d+(\.\d+)?$/.test(values.cpus as string)) throw new RenderSetupError(`--cpus must be a number, not ${values.cpus}`);
  if (!/^\d+[kmg]?$/i.test(values.memory as string)) throw new RenderSetupError(`--memory must be like 6g, not ${values.memory}`);
  const only = values.only === undefined ? undefined : (values.only as string).split(',').filter((s) => s.trim() !== '').map((s) => int('only', s.trim())!);
  return {
    scene: scene as SceneId,
    path: (values.path as string | undefined) ?? defaultPathFor(scene as SceneId),
    out: values.out as string,
    world: values.world as string | undefined,
    from: int('from', values.from as string | undefined),
    to: int('to', values.to as string | undefined),
    only,
    size: { w, h },
    samples: Math.max(1, int('samples', values.samples as string)!),
    gpu: values.gpu as boolean,
    cpus: Number(values.cpus),
    memory: values.memory as string,
    threads: int('threads', values.threads as string | undefined),
    pack: values.pack as boolean,
  };
}

const isMain = process.argv[1] && /cli\.ts$/.test(process.argv[1]);
if (isMain) {
  try {
    const r = await render(parseRenderArgs(process.argv.slice(2)));
    const per = r.frames.reduce((s, f) => s + f.s, 0) / r.frames.length;
    console.log(`done    ${r.frames.length} frame(s), ${per.toFixed(1)} s a frame (+${r.setupS} s setup); image ${r.image} ${r.imageId.slice(0, 19)}${r.pack ? `; pack ${r.pack.contentHash}` : ''}`);
  } catch (e) {
    console.error(`render: ${(e as Error).message}`);
    process.exit(e instanceof RenderSetupError ? 2 : 1);
  }
}
