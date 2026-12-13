/**
 * The dataset's contract: how a dataset folder is laid out, what each file means as numbers, and how a clip's seeds are
 * derived from the dataset's one seed. No three.js, no browser, no I/O, so the generator, `verify` and the tests read the
 * same constants.
 *
 *   <out>/manifest.jsonl          one line per clip
 *   <out>/DATACARD.md             written from the run, not by hand
 *   <out>/<clip>/frames/0000.png  the clean frame: 8-bit sRGB
 *   <out>/<clip>/depth/0000.png   16-bit grey: metres, log-encoded between the frame's near and far (`camera.json`)
 *   <out>/<clip>/normals/0000.png 8-bit RGB: view-space unit normal
 *   <out>/<clip>/masks/0000.png   8-bit indexed: the palette index is the object id of the world's legend
 *   <out>/<clip>/camera.json      intrinsics once, extrinsics per frame, the axis convention spelled out
 *   <out>/<clip>/meta.json        seeds, world parameters, the camera path, the encodings, and a sha256 of every file above
 *
 * Depth and ids are encoded as in the control pack (`@masia-media-lab/city/pack`), so a dataset frame and a control pack
 * frame decode with the same formulas. Normals are not: the pack keeps 16 bits a channel, this keeps 8 (a step of 1/127,
 * under half a degree), because 16-bit normals were the largest file of a frame and compress worst (measured on four
 * 16-frame clips at 256x144: 6.1 MB as 16-bit PNG, 2.0 MB as 8-bit).
 */
import { hashString, mulberry32 } from '@masia-media-lab/city/rng';
import { DEPTH_CODE_MAX, DEPTH_CODE_MIN, DEPTH_CODE_NONE } from '@masia-media-lab/city/pack';

export const FORMAT = 'masia-media-lab/paired-control';
export const FORMAT_VERSION = 1;

/** Frames per second of every clip; a frame's time is `frame / FPS` seconds, nothing else. */
export const FPS = 24;

export const WORLDS = ['city', 'island'] as const;
export type WorldName = (typeof WORLDS)[number];

/** The four per-frame signals, by folder name, in the order a contact sheet shows them. */
export const SIGNALS = ['frames', 'depth', 'normals', 'masks'] as const;
export type Signal = (typeof SIGNALS)[number];

export const frameFile = (i: number): string => `${String(i).padStart(4, '0')}.png`;
export const clipName = (world: WorldName, index: number): string => `${world}-${String(index).padStart(4, '0')}`;

/** Bounds the CLI enforces, so a typo cannot ask for a 0-frame clip or a gigapixel frame. */
export const LIMITS = { clips: [1, 100_000], frames: [2, 2_000], width: [16, 4096], height: [16, 4096] } as const;

/**
 * A 32-bit number for a label: the label's FNV-1a hash, mixed by one step of mulberry32. FNV-1a alone would not do here:
 * labels that differ only in their last character ("…/0", "…/1") hash to numbers a fixed multiple apart, so clip seeds
 * would march in an arithmetic progression.
 */
export const seedOfLabel = (label: string): number => Math.floor(mulberry32(hashString(label))() * 2 ** 32);

/** How the two seeds below are made, in words, for meta.json. */
export const SEED_DERIVATION =
  'seed(label) = floor(2^32 * first output of mulberry32(fnv1a(label))); world = 1 + seed(`world/${dataset}/${world}/${index}`) mod 1e6; path = seed(`path/${dataset}/${world}/${index}`)';

/**
 * The world seed of a clip. Each clip builds its own world, so a dataset of N clips holds N worlds; the seed is derived from
 * the dataset seed, the world and the clip's index, so clip k of a run is the same whether the run asked for k + 1 clips or
 * a thousand. Island seeds stay at or under 1,000,000 because the island multiplies its seed by 1000 into a 32-bit noise seed.
 */
export function worldSeedOf(datasetSeed: number, world: WorldName, index: number): number {
  return 1 + (seedOfLabel(`world/${datasetSeed}/${world}/${index}`) % 1_000_000);
}

/** The seed of a clip's camera path: a stream of its own, so changing how a world is built never moves a path, nor the reverse. */
export function pathSeedOf(datasetSeed: number, world: WorldName, index: number): number {
  return seedOfLabel(`path/${datasetSeed}/${world}/${index}`);
}

/**
 * 8-bit normals: code = 128 + round(127 c), so -1, 0 and +1 are exact and (128, 128, 128), the zero vector, means "no
 * geometry" (a unit vector cannot round to it). Code 0 is never written.
 */
export const NORMAL8_ZERO = 128;
export const NORMAL8_SPAN = 127;
export const encodeNormal8 = (c: number): number => NORMAL8_ZERO + Math.round(Math.min(1, Math.max(-1, c)) * NORMAL8_SPAN);
export const decodeNormal8 = (code: number): number => (code - NORMAL8_ZERO) / NORMAL8_SPAN;

/** What `meta.json` says about the encodings, written once here so the generator and the data card say the same. */
export const ENCODINGS = {
  frames: '8-bit sRGB RGB PNG: the frame exactly as the renderer drew it (antialiased), its alpha (255 everywhere) dropped',
  depth: {
    file: '16-bit grey PNG, one sample per pixel',
    units: 'metres',
    meaning: "eye-space depth (distance along the camera's -Z axis, not along the ray), log-encoded between that frame's own near and far",
    decode: `z = near * (far / near) ** ((code - ${DEPTH_CODE_MIN}) / ${DEPTH_CODE_MAX - DEPTH_CODE_MIN}); near and far are per frame in camera.json`,
    noGeometry: `code ${DEPTH_CODE_NONE}: no solid geometry (sky), never a surface on the eye`,
  },
  normals: {
    file: '8-bit RGB PNG',
    meaning: 'view-space unit normal (same axes as the camera: +X right, +Y up, +Z towards the viewer), the normal the frame was shaded with',
    decode: `component = (code - ${NORMAL8_ZERO}) / ${NORMAL8_SPAN}`,
    noGeometry: `code ${NORMAL8_ZERO} in all three channels: the zero vector`,
  },
  masks: {
    file: '8-bit indexed PNG, drawn without antialiasing: one pixel is exactly one id',
    meaning: "the palette INDEX of a pixel is its object id in the world's legend (meta.json); the palette colours are only for viewing",
    noGeometry: 'id 0 (sky)',
  },
} as const;

/** The camera conventions, as `camera.json` states them. */
export const CAMERA_CONVENTION = {
  world: 'right-handed, +Y up, metres',
  view: 'right-handed; the camera sits at the origin looking down -Z, +X right, +Y up (the OpenGL convention); a point in front has negative z and depth stores -z',
  worldToCamera: '4x4, 16 numbers COLUMN-major (m[col * 4 + row]); p_view = M * p_world for a column vector p',
  cameraToWorld: 'the inverse of worldToCamera, also column-major; its last column is the eye',
  pixels: 'x right from the left edge, y DOWN from the top edge; the centre of pixel (x, y) is at (x + 0.5, y + 0.5)',
  intrinsics: 'pinhole: fx = fy = focalPx, principal point (cx, cy) at the image centre, no skew, no distortion',
  toOpenCV: 'flip the Y and Z axes of view space: R_cv = diag(1, -1, -1) * R_gl, t_cv = diag(1, -1, -1) * t_gl',
} as const;
