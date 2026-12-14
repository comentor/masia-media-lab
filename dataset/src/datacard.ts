/**
 * The data card, written from the run: what the folder holds, how it was made, how to read it, what it is not, and how to
 * make it again byte for byte. Everything on the card comes from the manifest and the clips' `meta.json`, never from the
 * clock, so the same run writes the same card, and the card's manifest sha256 pins every byte under it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CAMERA_CONVENTION, ENCODINGS, FORMAT, FORMAT_VERSION, FPS, WORLDS } from './format.ts';
import type { ManifestLine } from './seal.ts';
import { MEASURED_CLEAN, THRESHOLDS } from './thresholds.ts';

interface CardMeta {
  readonly render: { readonly browser: string; readonly gl: string; readonly softwareGl: boolean; readonly zlib: string };
  readonly masks: { readonly idKind: string; readonly legend: readonly { readonly id: number; readonly name: string; readonly color: string; readonly what: string }[] };
  readonly motion: string;
}

const mib = (bytes: number): string => `${(bytes / 1048576).toFixed(2)} MiB`;

/** The generator command that makes this folder again. */
export function commandOf(lines: readonly ManifestLine[], gpu: boolean): string {
  const worlds = WORLDS.filter((w) => lines.some((l) => l.world === w));
  const first = lines[0] as ManifestLine;
  const perWorld = Math.max(...worlds.map((w) => lines.filter((l) => l.world === w).length));
  return `pnpm --filter @masia-media-lab/dataset gen -- --world ${worlds.join(',')} --clips ${perWorld} --seed ${first.datasetSeed} --frames ${first.frames} --size ${first.width}x${first.height} --out <dir>${gpu ? ' --gpu' : ''}`;
}

export function renderDataCard(root: string, lines: readonly ManifestLine[], run: { readonly browser: string; readonly manifestSha256: string }): string {
  if (lines.length === 0) throw new Error('data card: no clips');
  const metas = new Map<string, CardMeta>();
  for (const l of lines) metas.set(l.world, metas.get(l.world) ?? (JSON.parse(readFileSync(join(root, l.meta), 'utf8')) as CardMeta));
  const any = [...metas.values()][0] as CardMeta;
  const first = lines[0] as ManifestLine;
  const total = lines.reduce((n, l) => n + l.bytes, 0);
  const frames = lines.reduce((n, l) => n + l.frames, 0);
  const count = (key: 'world' | 'shot'): string =>
    [...new Set(lines.map((l) => l[key]))].map((v) => `${v} ${lines.filter((l) => l[key] === v).length}`).join(', ');
  const enc = ENCODINGS;
  const out: string[] = [];
  const p = (...s: string[]): void => { out.push(...s); };

  p(
    '# Data card: paired control frames',
    '',
    `Format \`${FORMAT}\` version ${FORMAT_VERSION}. ${lines.length} clips, ${frames} frames, ${first.width}x${first.height} at ${FPS} fps, ${mib(total)}.`,
    `Manifest sha256 \`${run.manifestSha256}\`.`,
    '',
    '## What it is',
    '',
    'Clips of a moving camera through procedurally generated worlds. Every frame comes as a set of five things that were drawn',
    'from the same geometry in the same instant: the clean frame, its depth in metres, its surface normals, an object mask, and',
    'the camera (intrinsics and extrinsics). It is meant as paired data: control signal in, clean frame out, or the reverse.',
    '',
    '| | |',
    '|---|---|',
    `| clips per world | ${count('world')} |`,
    `| shots | ${count('shot')} |`,
    `| frames per clip | ${first.frames} (${((first.frames - 1) / FPS).toFixed(3)} s) |`,
    `| size | ${first.width}x${first.height} |`,
    `| renderer | ${run.browser}, ${any.render.softwareGl ? 'software GL' : 'hardware GL'} (${any.render.gl}) |`,
    '',
    '## How it was made',
    '',
    '- Each clip builds its own world from its own seed, derived from the dataset seed, the world and the clip index (`meta.json` `seeds`).',
    '- Each clip draws its camera path from a seeded stream of its own: a shot kind (orbit, dolly, truck, pan, drift) around a',
    '  subject the world picks. A path is accepted only if every frame\'s eye, and the eye\'s whole route between frames, keeps',
    "  the world's clearance margin from all geometry; otherwise the next path is drawn from the same stream (`meta.json` `path`).",
    '- The page draws the clean frame and, in one more pass over the same objects, depth, normal and object id per pixel. The',
    '  frame is antialiased; the three control signals are not, so a mask pixel is exactly one id.',
    '- No noise, blur, compression or lens distortion is added. The frames are PNG, lossless.',
    '',
    '## Layout',
    '',
    '```',
    'manifest.jsonl              one JSON line per clip: seeds, shot, size, bytes, sha256 of its meta.json',
    'DATACARD.md                 this card',
    '<clip>/frames/0000.png      clean frame',
    '<clip>/depth/0000.png       depth',
    '<clip>/normals/0000.png     normals',
    '<clip>/masks/0000.png       object ids',
    '<clip>/camera.json          intrinsics, and per frame: near, far, eye, target, up, K, worldToCamera, cameraToWorld',
    '<clip>/meta.json            seeds, world parameters, the camera path, renderer, legend, encodings, sha256 of every file',
    '```',
    '',
    '## Reading the files',
    '',
    `- **frames**: ${enc.frames}.`,
    `- **depth**: ${enc.depth.file}; ${enc.depth.units}; ${enc.depth.meaning}.`,
    `  Decode: \`${enc.depth.decode}\`. ${enc.depth.noGeometry}.`,
    `- **normals**: ${enc.normals.file}; ${enc.normals.meaning}. Decode: \`${enc.normals.decode}\`. ${enc.normals.noGeometry}.`,
    `- **masks**: ${enc.masks.file}; ${enc.masks.meaning}. ${enc.masks.noGeometry}.`,
    '',
    'Depth, normals and masks cover exactly the same pixels: a pixel has depth if and only if its normal is not the zero vector',
    'and its id is not 0.',
    '',
    '### Camera',
    '',
    ...Object.entries(CAMERA_CONVENTION).map(([k, v]) => `- **${k}**: ${v}.`),
    '',
    '### Object ids',
    '',
  );
  for (const [world, meta] of metas) {
    p(`**${world}**: ${meta.masks.idKind}. ${meta.motion[0]?.toUpperCase()}${meta.motion.slice(1)}.`, '', '| id | name | colour | what |', '|---|---|---|---|');
    for (const e of meta.masks.legend) p(`| ${e.id} | ${e.name} | \`${e.color}\` | ${e.what} |`);
    p('');
  }
  p(
    '## Limits',
    '',
    '- **These are not photographs.** Both worlds are stylised and procedural: a city of spheres, tubes and discs in space,',
    '  and an island terrain with flat-coloured land cover. A model trained only on this will learn these looks, not the world\'s.',
    '- The scenes are static. Only the camera moves; there are no moving objects, people, weather or changing light.',
    "- The island's ids are land-cover zones on one continuous ground, not object silhouettes: a border between two land ids",
    '  is not an edge in the geometry.',
    "- The city's id 0 covers the sky, the stars, the aurora curtains and the membrane: they are drawn in the frame but have no",
    '  depth, normal or id of their own.',
    '- The frames are clean: no sensor noise, no motion blur, no depth of field, no distortion, no compression artefacts.',
    '- Depth is quantised to 16 bits on a log scale between each frame\'s own near and far plane: a relative step of',
    '  ln(far / near) / 65534, about 1e-4.',
    '',
    '## License',
    '',
    'MIT, the same as the code that made it. See the repository\'s LICENSE.',
    '',
    '## Reproduce',
    '',
    'From the repository root, after `pnpm install` and `pnpm exec playwright install chromium`:',
    '',
    '```sh',
    commandOf(lines, !any.render.softwareGl),
    'pnpm --filter @masia-media-lab/dataset verify -- <dir>',
    '```',
    '',
    `Byte for byte needs the same renderer and the same compressor: ${run.browser} on ${any.render.softwareGl ? 'software GL (SwiftShader)' : 'the same GPU'}, and`,
    `Node's zlib ${any.render.zlib}. With them, \`manifest.jsonl\` has the sha256 above. Another browser build or GPU draws`,
    'frames that differ in a few low bits; another zlib packs the same pixels into other bytes.',
    '',
    '## What `verify` checks',
    '',
    '- the hash chain: this card names the manifest\'s sha256, each manifest line its `meta.json`\'s, each `meta.json` every file\'s; no file is missing or extra;',
    '- every image has the size, bit depth and colour type stated here, and the mask palette is the legend\'s;',
    '- the camera: every matrix is rigid, cameraToWorld is the inverse of worldToCamera, the eye and target match the matrix,',
    '  the intrinsics match the field of view, and every eye and target is the one the seeded path in `meta.json` gives;',
    '- coverage: depth, normals and masks cover the same pixels, normals are unit length, ids are in the legend;',
    '- depth against the camera: every pixel inside a surface in frame k is lifted to 3D through its depth and camera k and',
    '  projected into frame k + 1; where it lands inside one surface again, the depth frame k + 1 holds there (1/z blended',
    '  between the four nearest pixel centres) must be the depth the cameras predict. Every pair of frames needs',
    `  ${100 * THRESHOLDS.minInlierShare} % of those pixels within ${THRESHOLDS.tolerance} relative error and a median error of ${THRESHOLDS.maxMedianRelError} or less;`,
    `  the worst pair of ${MEASURED_CLEAN.clips} clean clips measured ${(100 * MEASURED_CLEAN.minInlierShare).toFixed(1)} % and ${MEASURED_CLEAN.maxMedianRelError}.`,
    '  Nothing solid moves in either world, so every covered pixel is a static one.',
    '',
  );
  return out.join('\n');
}
