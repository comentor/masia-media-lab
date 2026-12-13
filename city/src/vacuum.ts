/**
 * The vacuum look, as numbers: the Sun, the exposure, the four surfaces and which body gets which. No three.js, no browser, no
 * clock: everything here is arithmetic on a seed, so a test in node can hold it to its word (`test/vacuum.test.ts`).
 *
 * What the look is for. In a photograph taken in space there is one light, parallel rays from one fixed direction, nothing
 * that scatters it, a black sky and black shadows; every surface is lit or it is not. The default look is the opposite (key,
 * rim and fill, a sky gradient, an aurora), so a frame in it tells a viewer, or a model that copies its reference, what a
 * night-forge looks like rather than what these bodies would look like in sunlight. The vacuum look draws the same bodies
 * with the Sun and four materials. `scene.ts` builds it; the README says what it does not do (no bounce light, no real
 * penumbra, no shadows from one body onto another).
 */
import { MEMBRANE_R } from './params';
import { rngFor } from './rng';
import { add, mul, norm, type Vec3 } from './vec3';

// -- the Sun ----------------------------------------------------------------------------------------------------------

/**
 * Unit vector from the scene to the Sun, in WORLD space. The light is a child of the scene and never of the camera, so it
 * does not move with the flight: the bodies turn their lit side to it and the camera goes round them.
 *
 * Chosen for the flight, not for the world, by looking at frames. The camera stays on the +X side of the city and looks in, so a
 * Sun straight behind it would flatten every frame to a full disc and a Sun straight ahead would leave only silhouettes. This one
 * is about 55 degrees off the line from the city to the camera at the end of the flight, to the side and a little above: the Masia
 * sphere shows a bright limb and a black terminator, and the bodies near the eye are lit on the side that turns to it. Measured once
 * from the control pack's normals at seven frames of the flight (0, 30, 60, 90, 119, 150, 170): the Sun lights between 59 and 87 %
 * of the pixels that show a solid.
 */
export const SUN_DIR: Vec3 = norm([0.64, 0.38, -0.66]);

/**
 * The Sun's radiance on a perfectly white diffuse surface facing it, in the linear units the tone curve takes. The light's
 * intensity in three.js is this times pi (three's diffuse BRDF is albedo / pi).
 */
export const SUN_RADIANCE = 1.0;

/** The vacuum look's exposure into the ACES curve (the default look's is 1.85, for a dim key, rim and fill). */
export const VACUUM_EXPOSURE = 1.0;

// -- the shadow of one body on another -----------------------------------------------------------------------------------

/** The shadow map is a square of this many texels on a side. */
export const SHADOW_MAP_SIZE = 4096;
/**
 * Half the side of what the map covers, in eye-to-target distances: the map is aimed at the point the camera looks at and covers
 * the square around it that the frame is about. A bigger square would spend texels on bodies too far from the eye to show a shadow.
 */
export const SHADOW_REACH = 3;
/** The map never covers more than the city (its outer shell is the membrane's radius). */
export const SHADOW_REACH_MAX = MEMBRANE_R;
/** How far toward the Sun, in reaches beyond the square, a body still throws its shadow into it. */
export const SHADOW_SUNWARD = 3;
/** How far a receiver is pushed out along its normal before it is compared with the map, in texels. */
export const SHADOW_NORMAL_BIAS_TEXELS = 1.5;

export interface ShadowFit {
  /** The point the map is aimed at. */
  readonly centre: Vec3;
  /** Half the side of the covered square, metres. */
  readonly reach: number;
  /** From the centre back along the Sun to the shadow camera, metres. */
  readonly lightDistance: number;
  readonly near: number;
  readonly far: number;
  /** Metres per texel across the map. */
  readonly texel: number;
  readonly normalBias: number;
  /** Where the shadow camera stands: the centre, back along the Sun. */
  readonly position: Vec3;
}

/**
 * Where to aim the one shadow map of a frame: a function of the camera's target and its distance from it, and of nothing else, so
 * a frame is the same pixels however it was reached. The Sun's direction does not change (a directional light has no place);
 * only the box that its shadow map covers follows the view.
 */
export function shadowFit(target: Vec3, distance: number, sun: Vec3 = SUN_DIR): ShadowFit {
  const reach = Math.min(SHADOW_REACH * distance, SHADOW_REACH_MAX);
  const lightDistance = reach * (1 + SHADOW_SUNWARD);
  const texel = (2 * reach) / SHADOW_MAP_SIZE;
  return {
    centre: target, reach, lightDistance, near: 1, far: lightDistance + reach, texel,
    normalBias: SHADOW_NORMAL_BIAS_TEXELS * texel,
    position: add(target, mul(sun, lightDistance)),
  };
}

// -- the four surfaces ------------------------------------------------------------------------------------------------

export const SURFACE_IDS = ['ceramic', 'aluminium', 'anodised', 'gold'] as const;
export type SurfaceId = (typeof SURFACE_IDS)[number];

export interface Surface {
  readonly id: SurfaceId;
  /** 0xRRGGBB, sRGB: the diffuse colour, and for the metalness share the colour of the specular reflection. */
  readonly albedo: number;
  readonly roughness: number;
  readonly metalness: number;
}

/**
 * Matte white ceramic (tile or paint: all diffuse), brushed aluminium (bright, a tight lobe, a little diffuse left because a
 * real oxide layer is not a mirror), dark anodised metal (dark, half metal, a soft sheen) and gold foil (a tinted metal with a
 * tight lobe). Metalness is below 1 on the three metals on purpose: with one light and no environment to reflect, a pure
 * metal is black everywhere except in its highlight, and the body would not read as a body.
 */
export const SURFACES: Readonly<Record<SurfaceId, Surface>> = {
  ceramic: { id: 'ceramic', albedo: 0xe6e3dc, roughness: 0.9, metalness: 0 },
  aluminium: { id: 'aluminium', albedo: 0xd5d9de, roughness: 0.42, metalness: 0.85 },
  anodised: { id: 'anodised', albedo: 0x5a616d, roughness: 0.5, metalness: 0.55 },
  gold: { id: 'gold', albedo: 0xe9b04a, roughness: 0.3, metalness: 0.8 },
};

/** The bodies that are many, one instance each: the part names of `scene.ts`. */
export const INSTANCED_PARTS = ['discs', 'avenues', 'hoops', 'gatePads', 'blobs', 'homesLit', 'homesDark'] as const;
export type InstancedPart = (typeof INSTANCED_PARTS)[number];

/** The bodies that are one each, by object name, and the surface they are made of. */
export const SINGLE_SURFACE = {
  skin: 'ceramic',
  // The lit mint panels are not lamps in this look (one light only): they are foil patches on the skin.
  'skin-lit': 'gold',
  'masia-sphere': 'ceramic',
  // The glowing cap is not a lamp either: a gold foil cap on the Masia sphere. Its id in the pass is still the ember's.
  ember: 'gold',
} as const satisfies Record<string, SurfaceId>;

/**
 * The share of each surface among the bodies of a part (each row adds up to 1). A node is metal, a home is mostly ceramic, a
 * hoop is a strut: what a spacecraft is made of, in the proportions the eye expects, and no more than that.
 */
export const SURFACE_MIX: Readonly<Record<InstancedPart, Readonly<Record<SurfaceId, number>>>> = {
  discs: { ceramic: 0.2, aluminium: 0.35, anodised: 0.45, gold: 0 },
  avenues: { ceramic: 0, aluminium: 0.6, anodised: 0.3, gold: 0.1 },
  hoops: { ceramic: 0, aluminium: 0.6, anodised: 0.2, gold: 0.2 },
  gatePads: { ceramic: 0, aluminium: 0.3, anodised: 0.7, gold: 0 },
  blobs: { ceramic: 0.4, aluminium: 0.25, anodised: 0.15, gold: 0.2 },
  homesLit: { ceramic: 0.55, aluminium: 0.2, anodised: 0, gold: 0.25 },
  homesDark: { ceramic: 0.15, aluminium: 0.15, anodised: 0.7, gold: 0 },
};

/** Each body's albedo is scaled by 1 +- this, so two bodies of one surface are not the same grey. */
export const TINT_SPREAD = 0.08;

export interface Assignment {
  /** Per body, an index into `SURFACE_IDS`. */
  readonly surface: Uint8Array;
  /** Per body, the factor on the surface's albedo, within 1 +- `TINT_SPREAD`. */
  readonly tint: Float32Array;
}

/**
 * Which surface every body of `part` is made of, for a seed. Drawn from the part's own labelled stream (`rng.ts`), so it is a
 * function of (seed, part, count) and nothing else: the same seed gives the same assignment in node and in the page, another
 * part's draws never shift it, and the city's own streams are untouched (the geometry hash does not change).
 */
export function assignSurfaces(seed: number, part: InstancedPart, count: number): Assignment {
  const rng = rngFor(seed, `vacuum-surface:${part}`);
  const mix = SURFACE_MIX[part];
  const upTo: number[] = [];
  let sum = 0;
  for (const id of SURFACE_IDS) { sum += mix[id]; upTo.push(sum); }
  const surface = new Uint8Array(count);
  const tint = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const u = rng() * sum;
    // The first surface whose cumulative share passes u; a share of 0 can never be that one.
    surface[i] = upTo.findIndex((edge) => u < edge);
    tint[i] = 1 + (rng() * 2 - 1) * TINT_SPREAD;
  }
  return { surface, tint };
}

// -- the tone of a painted body -----------------------------------------------------------------------------------------

/** How much of a painted body's panel-to-panel difference in brightness the vacuum look keeps (its hue it drops). */
export const PANEL_TONE_STRENGTH = 0.3;
const PANEL_TONE_LIMIT = 0.25;

/**
 * The skin and the Masia sphere are painted per panel in blues, greens and sand. In the vacuum look a panel is one surface, so
 * the hue goes and what is kept is how much lighter or darker a panel is than the mean, softened: it is what lets a plain
 * ceramic ball read as a ball of tiles. `colors` is the generator's 0..1 sRGB triples; the result is one grey factor per
 * vertex (three equal channels, centred on 1, within 1 +- PANEL_TONE_LIMIT).
 */
export function panelTone(colors: Float32Array): Float32Array {
  const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const n = colors.length / 3;
  const luma = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i += 1) {
    luma[i] = 0.2126 * lin(colors[i * 3] as number) + 0.7152 * lin(colors[i * 3 + 1] as number) + 0.0722 * lin(colors[i * 3 + 2] as number);
    mean += (luma[i] as number) / n;
  }
  const out = new Float32Array(colors.length);
  for (let i = 0; i < n; i += 1) {
    const rel = mean > 0 ? (luma[i] as number) / mean : 1;
    const k = 1 + Math.max(-PANEL_TONE_LIMIT, Math.min(PANEL_TONE_LIMIT, (rel - 1) * PANEL_TONE_STRENGTH));
    out[i * 3] = k; out[i * 3 + 1] = k; out[i * 3 + 2] = k;
  }
  return out;
}
