/**
 * Every number of the miniature in one place. The values are the ones of the full world (sizes in metres); the miniature
 * keeps the rule that builds the city and drops the detail that does not read at 720p (flora, interiors, light show).
 */
import type { Vec3 } from './vec3';

/** One home: a sphere of this diameter. Everything else is measured in homes. */
export const K0_DIAMETER_M = 33.02;
export const K0_R = K0_DIAMETER_M / 2;

/** The city sphere (its skin) is 100 homes across; its 42 gates sit on it. */
export const SKIN_R = 1651;
/** Distance between the layers of nodes, and the radial gap between the skin and the first layer. */
export const NODE_SPACING = 3302;
/** Frequency of the geodesic sphere of each layer: 42 + 162 + 642 = 846 nodes. */
export const LAYER_FREQ = [2, 4, 8] as const;
export const LAYER_R: readonly number[] = LAYER_FREQ.map((_, i) => SKIN_R + (i + 1) * NODE_SPACING);

/** A node is three equal discs on the avenue axis: transport, life, cradles. */
export const DISC_R = 81.05;
export const DISC_T = 33.02;
export const DISC_PITCH = DISC_T * 2;
export const CRADLES_PER_NODE = 12;
/** A grono (a family) hangs on a cradle: a heart sphere and nine homes inside a ball of this radius. */
export const GRONO_AXIS_M = 95;
export const GRONO_BOUND_M = 86;
export const HOMES_PER_GRONO = 9;
export const SETTLED_HOMES = 7;
/** Whole empty nodes, chosen by the seed; the seed node and its neighbours are never empty. */
export const EMPTY_NODES = 18;
/** Nodes drawn with every home as a sphere (the seed node and its nearest neighbours); the rest draw one blob per grono. */
export const DETAIL_NODES = 5;
export const FAR_BLOB_R = 62;

export const AVENUE_R: readonly number[] = [23.8, 19, 15];
export const HOOP_R = 4;
export const GATE_PAD_R = 60;

export const SKIN_FREQ = 24;
export const HEART_FREQ = 12;
export const MEMBRANE_R = 14000;
export const STAR_COUNT = 1800;

/** The avenue the flight leaves along: the +X vertex of the f = 2 sphere. */
export const SEED_DIR: Vec3 = [1, 0, 0];

/** Same tone and light constants as the full engine's night-forge look. */
export const RENDER = { exposure: 1.85, key: 1.15, rim: 0.9, fill: 0.55, keyDir: [-1, 0.85, 0.62] as Vec3 } as const;
