/**
 * Where `verify` draws the line, in one place: `verify` judges by these numbers and the data card quotes them.
 *
 * They were measured on 24 clean clips of both worlds at 256x144 (pair 0 -> 1 of each; `verify --stats` prints every
 * pair). Clean: the median relative depth error is 4e-5 to 1.3e-4 (the 16-bit log step is about 1e-4), 98.7 %
 * or more of the checked pixels are within 2e-3, and all of them land on their own id. Damage, on the same 24 clips: a depth
 * file scaled by 0.1 % puts the median at 9.4e-4 or more; a camera moved along its axis by 0.1 % of the median depth puts it
 * at 7.9e-4 or more; a camera moved sideways shows only where depth changes across the image, and passes 5e-4 in 20 of the
 * 24 clips at 0.2 % of the median depth and in all of them at 0.5 % (a flat surface square to the camera would hide a
 * sideways move from depth alone). Nothing solid moves in either world, so every covered pixel is a static pixel.
 */

/** What clean clips measured, for the data card and the README: the worst pair of 24 clips. */
export const MEASURED_CLEAN = { clips: 24, minInlierShare: 0.987, maxMedianRelError: 1.3e-4 } as const;

export const THRESHOLDS = {
  /** A checked pixel is an inlier when its relative depth error is at most this. */
  tolerance: 2e-3,
  /** Every pair of frames must have at least this share of inliers among its checked pixels (clean: 98.7 % or more). */
  minInlierShare: 0.95,
  /** And its median relative error must be at most this (clean: 1.3e-4 or less). */
  maxMedianRelError: 5e-4,
  /** And at least this share of checked pixels must land on their own id (clean: all of them). */
  minIdAgreement: 0.98,
  /**
   * A pair with fewer checked pixels than this is too thin to judge, and is counted, not judged (the whole city from 40 km
   * at 256x144 keeps about 150); a clip none of whose pairs can be judged fails.
   */
  minChecked: 50,
  /** A covered pixel's decoded normal must have a length within this of 1 (8-bit codes: at most sqrt(3) * 0.5 / 127 = 0.0068). */
  normalLength: 0.01,
  /** Matrices: rigid to this (absolute, rotation part), and translations equal to this times the eye's distance from the origin, or 1 m. */
  rigid: 1e-6,
  position: 1e-6,
} as const;

