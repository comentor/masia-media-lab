/**
 * The id legend of the sphere's control pack: which part of which body every pixel of `ids/` belongs to. The pack itself is the
 * city's (`@masia-media-lab/city/control-run`: same files, same encodings, same manifest); this file is the part that knows the
 * sphere's meshes. No three.js, no browser: a test holds the scene to it in node.
 *
 * One id per part that moves on its own or that a mask is wanted for: the home sphere's shell, its hatch (the four nest petals),
 * the nest under them and the rails; the capsule's shell and its top hatch. `BODY_IDS` groups them by sphere, so a mask of one
 * whole body is the union of its ids.
 */
import type { IdTables } from '@masia-media-lab/city/passes';
import type { Subject } from './params';

/** One entry of the legend: the palette index IS the id; the colour only decides what a viewer shows. */
export interface SphereLegendEntry {
  readonly id: number;
  readonly name: string;
  readonly color: number;
  readonly what: string;
}

export const SPHERE_ID_LEGEND = [
  { id: 0, name: 'sky', color: 0x000000, what: "nothing solid: the background (transparent, or `bg`) and the capsule's re-entry halo, which is additive and has no depth" },
  { id: 1, name: 'home-shell', color: 0x2f7fc1, what: "the home sphere's skin of 32 x 20 scutes, all but the four the nest takes" },
  { id: 2, name: 'home-hatch', color: 0xf0c419, what: "the home sphere's hatch: the four nest petals, each its outer skin, underside and hinge pin" },
  { id: 3, name: 'home-nest', color: 0x7a5230, what: 'inside the nest: the cut edge of the hole, the well, the cradle ring, the amber glow, and the lit seam over the shut nest' },
  { id: 4, name: 'home-rails', color: 0x9aa7b4, what: 'the two telescoping rails: the sleeves, both knees and the sled' },
  { id: 5, name: 'capsule-shell', color: 0xe8531f, what: "the capsule's skin, its amber seams, its inner face, the bottom hatch (which never opens) and the cut edges of both hatches" },
  { id: 6, name: 'capsule-hatch', color: 0x00e5d0, what: "the capsule's top hatch, outer and inner face: the one part of the capsule that opens" },
] as const satisfies readonly SphereLegendEntry[];

export type SphereIdName = (typeof SPHERE_ID_LEGEND)[number]['name'];

export const SPHERE_ID: Readonly<Record<SphereIdName, number>> = Object.fromEntries(SPHERE_ID_LEGEND.map((e) => [e.name, e.id])) as Record<SphereIdName, number>;

/** Each sphere as the ids of its parts: a mask of the whole body is the union of these. */
export const BODY_IDS = {
  home: [SPHERE_ID['home-shell'], SPHERE_ID['home-hatch'], SPHERE_ID['home-nest'], SPHERE_ID['home-rails']],
  capsule: [SPHERE_ID['capsule-shell'], SPHERE_ID['capsule-hatch']],
} as const;

const PETALS = [0, 1, 2, 3] as const;

/**
 * Every mesh `buildSphere` draws, by `object.name`, and the id its pixels carry. A mesh in neither this table nor the not-solid
 * list is an error: `classify` (city's `passes.ts`) throws on it, so a part added to the model cannot fall out of the pack quietly.
 */
export const SPHERE_ID_OF_OBJECT: Readonly<Record<string, number>> = {
  'home-skin': SPHERE_ID['home-shell'],
  ...Object.fromEntries(PETALS.flatMap((i) => ['skin', 'under', 'hinge'].map((k) => [`petal-${i}-${k}`, SPHERE_ID['home-hatch']]))),
  'nest-socket': SPHERE_ID['home-nest'],
  'nest-well': SPHERE_ID['home-nest'],
  'nest-cradle': SPHERE_ID['home-nest'],
  'nest-glow': SPHERE_ID['home-nest'],
  'nest-seams': SPHERE_ID['home-nest'],
  'rail-sleeves': SPHERE_ID['home-rails'],
  'rail-knee1': SPHERE_ID['home-rails'],
  'rail-knee2': SPHERE_ID['home-rails'],
  sled: SPHERE_ID['home-rails'],
  'capsule-skin': SPHERE_ID['capsule-shell'],
  'capsule-inner': SPHERE_ID['capsule-shell'],
  'capsule-seams': SPHERE_ID['capsule-shell'],
  'capsule-hatch-bottom': SPHERE_ID['capsule-shell'],
  'capsule-hatch-bottom-back': SPHERE_ID['capsule-shell'],
  'capsule-hatch-rims': SPHERE_ID['capsule-shell'],
  'capsule-hatch-top': SPHERE_ID['capsule-hatch'],
  'capsule-hatch-top-back': SPHERE_ID['capsule-hatch'],
};

/** The halo is drawn in beauty and never in a pass: additive, no depth write, so it occludes nothing and leaves the pixel to the sky id. */
export const SPHERE_NOT_SOLID: readonly string[] = ['capsule-halo'];

/**
 * The tables `classify` sorts a sphere scene by. What is built depends on `subject` (no capsule, and so no halo, for 'city'), and
 * `classify` also throws when a not-solid name is missing from the scene, so the list is the subject's.
 */
export function sphereIdTables(subject: Subject): IdTables {
  return {
    idOfObject: SPHERE_ID_OF_OBJECT,
    notSolid: subject === 'city' ? [] : SPHERE_NOT_SOLID,
    home: 'sphere/src/control-ids.ts',
  };
}
