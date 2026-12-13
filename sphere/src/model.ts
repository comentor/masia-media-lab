/**
 * The numbers of the two bodies, in metres. The home sphere is the city's home (`K0_DIAMETER_M` of the city package: one home is
 * a sphere 33.02 m across); everything else either is a design input written once below or follows from those by a named formula.
 */
import { K0_DIAMETER_M } from '@masia-media-lab/city/params';

const DEG = Math.PI / 180;

/** Design inputs of the home sphere. */
export const HOME = {
  /** Diameter of the skin: the city's home. */
  dM: K0_DIAMETER_M,
  /** The skin is a quilt of scutes: 32 columns around, 20 bands from pole to pole (9 degrees each). */
  cols: 32,
  rows: 20,
  /** Skin thickness. */
  skinT: 0.2,
  /** Rotor: angular speed (rad/s). A point on the rim moves at omega x r; the capsule leaves at that speed. */
  omega: 0.773,
} as const;

/** Design inputs of the capsule ("the same skin, smaller"). */
export const CAPSULE = {
  dM: 5,
  /** 16 x 10 = 160 scutes: one tile of the skin atlas, where the home sphere wears 2 x 2 tiles. */
  cols: 16,
  rows: 10,
  /** Rail travel, metres: the capsule's centre leaves the sled one capsule diameter outside the skin. */
  railM: 5,
  /** Nest petals and the capsule's hatch open this far. */
  openDeg: 110,
} as const;

/** Proportions of the render that no design number gives; each is derived from a design number and says so. */
export const RENDER_PROPORTIONS = {
  /** Gap between bodies that touch (capsule and petals, capsule and well wall). */
  clearM: 0.02,
  /** Rail sleeve diameter 1.5 x skin; knees 1.2 and 0.9 x skin, so each slides into the one before. */
  sleevePerSkin: 1.5,
  knee1PerSkin: 1.2,
  knee2PerSkin: 0.9,
  /** Knee overlap at full extension: 2 x skin. */
  overlapPerSkin: 2,
  /** The cradle ring sits 0.6 r from the capsule's centre toward the core ("an egg in a cup"). */
  cradleDepthPerR: 0.6,
  /** Well floor 1.5 x skin below the sleeves' feet. */
  wellFloorPerSkin: 1.5,
  /** Capsule seam ribbon: 3.5 cm wide, lifted 4 mm off the skin (no z-fighting). */
  seamW: 0.035,
  seamLift: 0.004,
} as const;

/** Every derived size, each by its formula. */
export interface Dims {
  /** Home sphere: skin radius, thickness, scute angles and sizes at the equator. */
  readonly R: number;
  readonly T: number;
  readonly dPhi: number;
  readonly dTheta: number;
  readonly scuteW: number;
  readonly scuteH: number;
  /** Capsule: radius and skin t = T x (d / D) (the home sphere's law), scute angles. */
  readonly cr: number;
  readonly ct: number;
  readonly cdPhi: number;
  readonly cdTheta: number;
  /** Hatch: a disc of the area of one equator scute; its angular radius on the capsule. */
  readonly hatchTheta: number;
  /** Nest: 2 x 2 scutes on the equator; width along the rim and height along the meridian. */
  readonly nestW: number;
  readonly nestH: number;
  /** Capsule centre docked: R - T - r - clear (under the petals). */
  readonly cDock: number;
  /** Capsule centre at the end of the rails: R + rail. */
  readonly rRelease: number;
  /** Sled travel = rRelease - cDock; release speed omega x rRelease. */
  readonly stroke: number;
  readonly vRelease: number;
  /** Rails: sleeve and knee radii, sleeve length, side offset of each rail from the nest axis. */
  readonly sleeveR: number;
  readonly knee1R: number;
  readonly knee2R: number;
  readonly sleeveL: number;
  readonly railOffset: number;
  /** Cradle ring: depth below the capsule centre and ring radius. */
  readonly cradleDepth: number;
  readonly cradleR: number;
  /** Well floor distance from the centre of the home sphere. */
  readonly wellBottom: number;
  /** Petal and hatch opening, radians. */
  readonly openRad: number;
}

export function dims(): Dims {
  const K = RENDER_PROPORTIONS;
  const R = HOME.dM / 2;
  const T = HOME.skinT;
  const dPhi = (2 * Math.PI) / HOME.cols;
  const dTheta = Math.PI / HOME.rows;
  const scuteW = R * dPhi;
  const scuteH = R * dTheta;
  const cr = CAPSULE.dM / 2;
  const nestH = 2 * scuteH;
  if (nestH < CAPSULE.dM + 2 * K.clearM) throw new Error(`sphere: a nest ${nestH.toFixed(2)} m tall does not take a ${CAPSULE.dM} m capsule`);
  const rRelease = R + CAPSULE.railM;
  const cDock = R - T - cr - K.clearM;
  const stroke = rRelease - cDock;
  const sleeveR = (T * K.sleevePerSkin) / 2;
  // A rail stands on a back diagonal of the nest: no nearer the axis than capsule + gap + sleeve, no farther than the rim of the
  // hole on that diagonal less the sleeve. The middle of that range.
  const railMin = cr + K.clearM + sleeveR;
  const railMax = (scuteH * Math.sin(dTheta) / dTheta - sleeveR) * Math.SQRT2;
  const sleeveL = stroke / 2 + T * K.overlapPerSkin;
  const cdPhi = (2 * Math.PI) / CAPSULE.cols;
  const cdTheta = Math.PI / CAPSULE.rows;
  const hatchR = Math.sqrt((cr * cdPhi * cr * cdTheta) / Math.PI);
  return {
    R, T, dPhi, dTheta, scuteW, scuteH,
    cr, ct: T * (CAPSULE.dM / HOME.dM), cdPhi, cdTheta, hatchTheta: hatchR / cr,
    nestW: 2 * scuteW, nestH,
    cDock, rRelease, stroke, vRelease: HOME.omega * rRelease,
    sleeveR, knee1R: (T * K.knee1PerSkin) / 2, knee2R: (T * K.knee2PerSkin) / 2, sleeveL, railOffset: (railMin + railMax) / 2,
    cradleDepth: cr * K.cradleDepthPerR, cradleR: cr * Math.sqrt(1 - K.cradleDepthPerR ** 2),
    wellBottom: cDock - sleeveL - T * K.wellFloorPerSkin,
    openRad: CAPSULE.openDeg * DEG,
  };
}

/** The nest in sphere parameters: two columns either side of phi = pi/2 (so the nest faces +Z), the two bands on the equator. */
export interface Rect { readonly phi0: number; readonly dPhi: number; readonly theta0: number; readonly dTheta: number }

export function nestRect(d: Dims = dims()): Rect {
  return { phi0: Math.PI / 2 - d.dPhi, dPhi: 2 * d.dPhi, theta0: Math.PI / 2 - d.dTheta, dTheta: 2 * d.dTheta };
}

/** Scute (column, band) of the home sphere that the nest takes. */
export function isNestScute(col: number, row: number): boolean {
  const c0 = HOME.cols / 4 - 1;
  const r0 = HOME.rows / 2 - 1;
  return (col === c0 || col === c0 + 1) && (row === r0 || row === r0 + 1);
}
