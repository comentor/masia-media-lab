/**
 * The control pack's contract: what one frame's signals mean, as numbers. No three.js, no browser, no I/O — everything
 * here is arithmetic, so the tests that hold the encodings and the camera maths to their word run in node.
 *
 * A pack is four pictures and two files per flight:
 *   beauty   the frame the bake draws, byte for byte
 *   depth    linear eye-space depth in metres, log-encoded into a 16-bit grey PNG between that frame's near and far
 *   normals  view-space normals, one 16-bit channel each
 *   ids      which body every pixel belongs to, an indexed PNG whose palette index IS the legend id
 *   camera.json / manifest.json
 *
 * Nothing here is approximate on purpose: the encodings are stated so a reader can decode them, and the tests measure
 * what the quantisation actually costs instead of assuming it.
 */
import type { Vec3 } from './vec3';

export const PACK_VERSION = 1;

// -- the id legend ----------------------------------------------------------------------------------------------------

/**
 * One pixel of `ids` carries exactly one of these and nothing between them. `sky` is every pixel the solid city does not
 * cover: the sky gradient, the stars, the two aurora curtains and the membrane are additive layers with no depth of their
 * own, so they occlude nothing and the passes do not draw them.
 */
export const ID_LEGEND = [
  { id: 0, name: 'sky', color: 0x000000, what: 'nothing solid: sky gradient, stars, aurora curtains, membrane' },
  { id: 1, name: 'skin', color: 0x1b7f4b, what: "the city sphere's panels, and the lit mint panels over them" },
  { id: 2, name: 'gatePad', color: 0x7a5230, what: 'the pad where a gate avenue starts on the skin' },
  { id: 3, name: 'avenue', color: 0xe8531f, what: 'a straight tube out along one direction' },
  { id: 4, name: 'hoop', color: 0x3aa0e0, what: 'a strut between two neighbouring nodes of a layer' },
  { id: 5, name: 'disc', color: 0xf0c419, what: 'one of the three discs of a node (transport, life, cradles)' },
  { id: 6, name: 'blob', color: 0x8e44ad, what: 'one blob standing for a far grono' },
  { id: 7, name: 'home', color: 0xecf0f1, what: 'a home sphere, settled or dark' },
  { id: 8, name: 'heart', color: 0xe91e8c, what: 'the Masia sphere, the heart of the hero grono' },
  { id: 9, name: 'ember', color: 0x00e5d0, what: 'the glowing cap on the Masia sphere' },
] as const;

export type IdName = (typeof ID_LEGEND)[number]['name'];

export const ID: Readonly<Record<IdName, number>> = Object.fromEntries(ID_LEGEND.map((e) => [e.name, e.id])) as Record<IdName, number>;

export const ID_PALETTE: readonly number[] = ID_LEGEND.map((e) => e.color);

/**
 * Every drawable in the scene, by `object.name`, and the id its pixels carry. A name that is in neither this table nor
 * `NOT_SOLID` is a mistake, not a default: `passes.ts` throws on it, so geometry added to the scene later cannot fall out
 * of the pack unnoticed.
 */
export const ID_OF_OBJECT: Readonly<Record<string, number>> = {
  skin: ID.skin,
  'skin-lit': ID.skin,
  gatePads: ID.gatePad,
  avenues: ID.avenue,
  hoops: ID.hoop,
  discs: ID.disc,
  blobs: ID.blob,
  homesLit: ID.home,
  homesDark: ID.home,
  'masia-sphere': ID.heart,
  ember: ID.ember,
};

/** Drawn in beauty, never in a pass: no depth of its own, so it occludes nothing and leaves the pixel to the sky id. */
export const NOT_SOLID: readonly string[] = ['sky', 'stars', 'aurora-north', 'aurora-south', 'membrane'];

// -- depth ------------------------------------------------------------------------------------------------------------

/**
 * Depth is logarithmic between the frame's own near and far, in 16 bits, and code 0 is reserved for "no geometry here".
 *
 * Why log and not linear: one flight crosses three decades (an early beat holds a 33 m sphere at 41.5 m, the last
 * one the whole city 50 km away, with far at 151,748 m). Linear 16-bit metres over that far plane would step 2.31 m, which
 * leaves fourteen codes across the Masia sphere. A log code steps by a constant FRACTION of z instead — `depthRelativeStep` below, about
 * 1.8e-4 on the widest frame — so a millimetre matters where the picture is millimetres and a metre matters where it is
 * kilometres. Why not float: a single-channel 16-bit grey PNG is a picture every tool already opens, and the tests measure
 * the quantisation (the analytic ray-sphere check) instead of leaving it as a claim.
 */
export const DEPTH_CODE_NONE = 0;
export const DEPTH_CODE_MIN = 1;
export const DEPTH_CODE_MAX = 65535;
const DEPTH_CODE_SPAN = DEPTH_CODE_MAX - DEPTH_CODE_MIN;

/** The fraction of z one depth code is worth on a frame with this near and far (a relative, not absolute, step). */
export const depthRelativeStep = (near: number, far: number): number => Math.log(far / near) / DEPTH_CODE_SPAN;

/** Eye-space depth in metres to its 16-bit code; 0 metres, or anything not finite, is `DEPTH_CODE_NONE`. */
export function encodeDepth(z: number, near: number, far: number): number {
  if (!Number.isFinite(z) || z <= 0) return DEPTH_CODE_NONE;
  const u = Math.log(z / near) / Math.log(far / near);
  return DEPTH_CODE_MIN + Math.round(Math.min(1, Math.max(0, u)) * DEPTH_CODE_SPAN);
}

/** The code back to metres; `DEPTH_CODE_NONE` decodes to 0, which means no geometry, not a surface on the eye. */
export function decodeDepth(code: number, near: number, far: number): number {
  if (code === DEPTH_CODE_NONE) return 0;
  return near * Math.pow(far / near, (code - DEPTH_CODE_MIN) / DEPTH_CODE_SPAN);
}

// -- normals ----------------------------------------------------------------------------------------------------------

/**
 * One component of a view-space unit normal per 16-bit channel, centred so that -1, 0 and +1 are exact:
 * code = 32768 + round(c * 32767), one step = 1/32767 = 3.05e-5. A pixel with no geometry carries 32768 in all three
 * channels, which decodes to the zero vector (not a direction).
 */
export const NORMAL_CODE_ZERO = 32768;
const NORMAL_CODE_SPAN = 32767;

export const encodeNormalComponent = (c: number): number =>
  NORMAL_CODE_ZERO + Math.round(Math.min(1, Math.max(-1, c)) * NORMAL_CODE_SPAN);

export const decodeNormalComponent = (code: number): number => (code - NORMAL_CODE_ZERO) / NORMAL_CODE_SPAN;

// -- the camera -------------------------------------------------------------------------------------------------------

/**
 * What `camera.json` says once, for every frame of a pack.
 *
 * Both spaces are right-handed. In view space the camera sits at the origin looking down -Z, +Y up, +X right; a point in
 * front of the camera therefore has a NEGATIVE z, and `depth` stores -z. Pixels run x right from the left edge and y DOWN
 * from the top edge, and the centre of pixel (x, y) is at (x + 0.5, y + 0.5). The principal point is the image centre;
 * there is no skew and no lens distortion to undo.
 */
export interface PackIntrinsics {
  readonly width: number;
  readonly height: number;
  /** Vertical field of view, degrees (three.js names the vertical one `fov`). */
  readonly fovYDeg: number;
  /** The lens the flight is framed with, on a 36 x 24 mm frame. */
  readonly focalMm: number;
  readonly sensorHeightMm: number;
  /** The same lens in pixels: (height / 2) / tan(fovY / 2). Square pixels, so fx = fy. */
  readonly focalPx: number;
  readonly principalPointPx: readonly [number, number];
  readonly aspect: number;
}

export interface PackCameraFrame {
  readonly frame: number;
  /** Seconds into the flight: frame / fps, and nothing else. */
  readonly t: number;
  readonly near: number;
  readonly far: number;
  /** Eye-to-target distance, metres. */
  readonly distanceM: number;
  readonly eye: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  /** World to view, 16 numbers COLUMN-major (m[col * 4 + row]), so p_view = M * p_world with p a column vector. */
  readonly worldToCamera: readonly number[];
}

export const intrinsicsOf = (width: number, height: number, fovYDeg: number, sensorHeightMm = 24): PackIntrinsics => {
  const tanHalf = Math.tan((fovYDeg * Math.PI) / 360);
  return {
    width, height, fovYDeg,
    focalMm: sensorHeightMm / (2 * tanHalf),
    sensorHeightMm,
    focalPx: height / 2 / tanHalf,
    principalPointPx: [width / 2, height / 2],
    aspect: width / height,
  };
};

/** A column-major 4x4 applied to a point (w = 1, no perspective divide: these matrices are rigid). */
export function applyM4(m: readonly number[], p: Vec3): Vec3 {
  return [
    (m[0] as number) * p[0] + (m[4] as number) * p[1] + (m[8] as number) * p[2] + (m[12] as number),
    (m[1] as number) * p[0] + (m[5] as number) * p[1] + (m[9] as number) * p[2] + (m[13] as number),
    (m[2] as number) * p[0] + (m[6] as number) * p[1] + (m[10] as number) * p[2] + (m[14] as number),
  ];
}

/** The view-space point seen through the centre of pixel (x, y) at eye-space depth `z` metres. */
export function unproject(intr: PackIntrinsics, x: number, y: number, z: number): Vec3 {
  const tanHalf = intr.height / 2 / intr.focalPx;
  return [
    ((2 * (x + 0.5)) / intr.width - 1) * tanHalf * intr.aspect * z,
    (1 - (2 * (y + 0.5)) / intr.height) * tanHalf * z,
    -z,
  ];
}

/** Where a view-space point lands on the image, in pixels (continuous: a whole number is a pixel's centre). */
export function project(intr: PackIntrinsics, p: Vec3): readonly [number, number] {
  const z = -p[2];
  const tanHalf = intr.height / 2 / intr.focalPx;
  return [
    ((p[0] / (z * tanHalf * intr.aspect) + 1) * intr.width) / 2 - 0.5,
    ((1 - p[1] / (z * tanHalf)) * intr.height) / 2 - 0.5,
  ];
}
