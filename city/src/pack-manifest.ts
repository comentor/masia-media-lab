/**
 * The two JSON files of a control pack, `camera.json` and `manifest.json`, as plain objects: one shape for every engine that writes
 * a pack the city's way. The three.js harness (`control-run.ts`, for the city and the island) and the Blender render
 * (`blender/src/pack.ts`) both build them here, so the keys, their order and the encodings' wording cannot drift apart. No I/O:
 * the caller writes the bytes.
 */
import { createHash } from 'node:crypto';
import {
  DEPTH_CODE_MAX, DEPTH_CODE_MIN, DEPTH_CODE_NONE, NORMAL_CODE_ZERO, PACK_VERSION, depthRelativeStep,
  type PackCameraFrame, type PackIntrinsics,
} from './pack.ts';

export interface LegendEntry {
  readonly id: number;
  readonly name: string;
  readonly color: number;
  readonly what: string;
}

export interface PackFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export const sha256 = (buf: Uint8Array | string): string => createHash('sha256').update(buf).digest('hex');

/** What `camera.json` says about its numbers; `projection` is the one line an engine with a lens shift has to change. */
export const CAMERA_CONVENTION = {
  spaces: 'right-handed; in view space the camera is at the origin looking down -Z, +Y up, +X right, so a point in front has a negative z and depth stores -z',
  worldToCamera: 'the 16 numbers are COLUMN-major (m[col * 4 + row]); p_view = M * p_world with p a column vector',
  pixels: 'x right from the left edge, y DOWN from the top edge; the centre of pixel (x, y) is at (x + 0.5, y + 0.5)',
  projection: 'pinhole: principal point at the image centre, square pixels, no skew, no lens distortion to undo',
  units: 'metres and seconds',
} as const;

/** `camera.json`: the convention once, the intrinsics once, one entry a frame written. */
export function packCameraFile(o: {
  readonly fps: number;
  readonly intrinsics: PackIntrinsics;
  readonly frames: readonly PackCameraFrame[];
  readonly projection?: string;
}): Record<string, unknown> {
  return {
    convention: o.projection === undefined ? CAMERA_CONVENTION : { ...CAMERA_CONVENTION, projection: o.projection },
    fps: o.fps,
    intrinsics: o.intrinsics,
    frames: o.frames,
  };
}

export interface PackManifestInput {
  /** The manifest's `pack` name. */
  readonly pack: string;
  /** Keys that come right after `version`: the scene's seed, hashes and renderer. */
  readonly identity: Record<string, unknown>;
  readonly fps: number;
  /** Frames in the whole flight. */
  readonly flightFrames: number;
  /** The frames written, in order. */
  readonly written: readonly number[];
  readonly width: number;
  readonly height: number;
  /** What `encodings.beauty` says. */
  readonly beauty: string;
  /** What `encodings.depth.meaning` says, when the default would mislead. */
  readonly depth?: string;
  /** What `encodings.normals.meaning` says, when the default would mislead. */
  readonly normals?: string;
  readonly legend: readonly LegendEntry[];
  /** Which id every drawable of the scene was classified as. */
  readonly classified: Readonly<Record<string, number>>;
  /** Covered pixels whose raw id fell between two ids, over every frame written. */
  readonly blendedPixels: number;
  /** Each written frame's near and far, for the depth step the manifest quotes. */
  readonly cameras: readonly { readonly near: number; readonly far: number }[];
  /** Keys that come right after `encodings`: what is particular to the scene. */
  readonly extra: Record<string, unknown>;
  /** Every file of the pack but the manifest. */
  readonly files: readonly PackFile[];
}

/** `manifest.json`, with its files in path order and the content hash of them (sha256 of the lines "<path> <sha256>"). */
export function packManifest(o: PackManifestInput): Record<string, unknown> & { readonly files: readonly PackFile[]; readonly contentHash: string } {
  const steps = o.cameras.map((c) => depthRelativeStep(c.near, c.far));
  const files = [...o.files].sort((a, b) => (a.path < b.path ? -1 : 1));
  const manifest = {
    pack: o.pack,
    version: PACK_VERSION,
    ...o.identity,
    fps: o.fps,
    flightFrames: o.flightFrames,
    frames: { first: o.written[0], last: o.written[o.written.length - 1], count: o.written.length, written: o.written },
    size: { width: o.width, height: o.height },
    units: 'metres; t in seconds; angles in degrees',
    encodings: {
      beauty: o.beauty,
      depth: {
        file: '16-bit grey PNG, one sample per pixel',
        meaning: o.depth ?? "linear eye-space depth in metres, log-encoded between that frame's own near and far (camera.json)",
        decode: `z = near * (far / near) ** ((code - ${DEPTH_CODE_MIN}) / ${DEPTH_CODE_MAX - DEPTH_CODE_MIN})`,
        noGeometry: `code ${DEPTH_CODE_NONE} means no solid geometry (the sky id), not a surface on the eye`,
        relativeStep: { min: Math.min(...steps), max: Math.max(...steps), what: 'one code is this fraction of z' },
      },
      normals: {
        file: '16-bit RGB PNG',
        meaning: o.normals ?? 'view-space unit normal, flat wherever the beauty material is flat',
        decode: `component = (code - ${NORMAL_CODE_ZERO}) / ${NORMAL_CODE_ZERO - 1}, so -1, 0 and +1 are exact`,
        noGeometry: `code ${NORMAL_CODE_ZERO} in all three channels: the zero vector, not a direction`,
      },
      ids: {
        file: '8-bit indexed PNG, drawn with no antialiasing, so one pixel is exactly one id',
        blendedPixelsMeans: 'pixels whose id came back between two ids, counted before rounding, over every frame written; 0 is the claim',
        meaning: 'the palette INDEX stored for a pixel is the legend id; the palette only decides what a viewer shows',
        legend: o.legend.map((e) => ({ id: e.id, name: e.name, color: `#${e.color.toString(16).padStart(6, '0')}`, what: e.what })),
        classified: o.classified,
        blendedPixels: o.blendedPixels,
      },
    },
    ...o.extra,
    files,
  };
  const contentHash = sha256(files.map((f) => `${f.path} ${f.sha256}`).join('\n'));
  return { ...manifest, contentHash };
}
