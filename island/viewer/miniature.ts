/**
 * The miniature as a three.js scene part: the terrain's mesh (one piece, or one piece per id for the control pack), the
 * water, one material, the two lights and the fog. The viewer (`scene.ts`) and the control pack's page (`control-page.ts`)
 * both build what they draw from here, so the picture in the viewer and the pack's beauty frame are the same scene, in
 * everything but what stands behind it: the viewer inspects the miniature in a dark room (`BG`), the flight is flown under a
 * sky (`SKY`).
 *
 * The miniature is in km, as the viewer holds it (x east, y up, z south). The pack scales the whole `group` by 1000 and so
 * works in metres; nothing else in this file knows about the difference.
 */
import * as THREE from "three";
import { HYPSO_TOP_M, type Rgb, SEA_RGB, hypsometric, seamHeatRgb } from "../src/colour.ts";
import { FOREST_RGB, objectName } from "../src/classes.ts";
import { type ForestView, forestFill, forestNoise, forestShares } from "../src/field.ts";
import { WATER_M, type VariantName } from "../src/world.ts";
import { type TerrainFrame, buildTerrain, gridPoint, heightKm, landIndexById, writeHeights } from "./mesh.ts";
import type { ViewPayload } from "./payload.ts";

/** The viewer's ground: the dark room the miniature is inspected in. The flight does not use it; see `SKY`. */
export const BG = 0x0f1115;
/**
 * The sky the flight is flown under: the colour of every pixel where nothing solid is, in the control pack's beauty frames and
 * in the film's island layer (`stage-scene.ts` paints the background and the fog with it, so the sea and the far land fade into
 * the haze they would fade into in air). The viewer's dark ground would put a black band over the top of every frame the camera
 * takes above the horizon, which is the first half of the film's pull-back and whatever a model is given of it.
 */
export const SKY = 0x9fb6c9;
/** Light: one warm key from the west-north-west, a cool sky fill. Flat ground in the key's light shows about its own colour. */
const KEY = 0.95 * Math.PI;
const FILL = 0.55 * Math.PI;
export const KEY_DIR = new THREE.Vector3(-0.72, 0.62, -0.32).normalize();
/**
 * With the overlay on, the seam zone shows the heat colour mostly as it is (this share ignores the light) so it can be read
 * against the legend on any slope; the rest of the island keeps its own colour under dimmed light, so the zone stands out.
 */
const HEAT_GLOW = 0.6;
const HEAT_LIGHT = 0.4;
export const WATER_KM = WATER_M / 1000;

export const srgbToLinear = (c: number): number => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export const linearColour = (rgb: Rgb): THREE.Color => new THREE.Color(srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2]));
/** The forest modes' colours as the vertex colour buffer holds them (linear), in FOREST_MODES order. */
const FOREST_LINEAR: readonly Rgb[] = FOREST_RGB.map(([r, g, b]) => [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)] as const);

export interface Lights {
  readonly key: THREE.DirectionalLight;
  readonly fill: THREE.HemisphereLight;
}

/** The scene's two lights, at full strength; `lightLevel` dims them for the overlay. Add all three objects to the scene. */
export function makeLights(): Lights & { readonly all: THREE.Object3D[] } {
  const key = new THREE.DirectionalLight(0xfff1de, KEY);
  key.position.copy(KEY_DIR).multiplyScalar(100);
  const fill = new THREE.HemisphereLight(0xd6e2ff, 0x3a3026, FILL);
  return { key, fill, all: [key, key.target, fill] };
}

export function lightLevel(lights: Lights, heat: boolean): void {
  lights.key.intensity = KEY * (heat ? HEAT_LIGHT : 1);
  lights.fill.intensity = FILL * (heat ? HEAT_LIGHT : 1);
}

/** Fog for a subject of this radius, in the scene's own units: the view fades to the background from 2.6 to 7 radii out. */
export const fogFor = (radius: number): { near: number; far: number } => ({ near: 2.6 * radius, far: 7 * radius });

/** The box (km, scene axes) around the cells where `pick` is set, from sea level to the highest of `heights` there. */
function cellBox(frame: TerrainFrame, pick: ArrayLike<number>, heights: ArrayLike<number>[]): THREE.Box3 {
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let y = 0; y < frame.h; y++) {
    for (let x = 0; x < frame.w; x++) {
      const i = y * frame.w + x;
      if (pick[i]! <= 0.5) continue;
      const [gx, gz] = gridPoint(frame, x, y);
      let top = 0;
      for (const h of heights) top = Math.max(top, heightKm(h[i]!));
      box.expandByPoint(p.set(gx, 0, gz));
      box.expandByPoint(p.set(gx, top, gz));
    }
  }
  return box;
}

export class Miniature {
  /** The terrain's pieces and the water. */
  readonly group = new THREE.Group();
  readonly water: THREE.Mesh;
  /** one mesh per id when the miniature was built with ids (named by `objectName`), else one mesh named "land" */
  readonly pieces: THREE.Mesh[] = [];
  readonly data: ViewPayload;
  readonly frame: TerrainFrame;
  /** the land, sea level to the highest peak of any variant (km) */
  readonly land: THREE.Box3;
  /** the seam zone, likewise */
  readonly zone: THREE.Box3;

  private readonly material: THREE.MeshStandardMaterial;
  private readonly glow = { value: 0 };
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly colourAttr: THREE.BufferAttribute;
  private readonly colourCache = new Map<string, Float32Array>();
  private variant: VariantName;
  private overlay = false;
  private forest: ForestView | null = null;
  private noise: Float64Array | null = null;
  private modes: Uint8Array | null = null;
  private forestBuf: Float32Array | null = null;
  private shares: number[] | null = null;
  private fills = 0;

  /**
   * @param ids one id per grid cell: the terrain is split into one mesh per id, each triangle going to the id of its
   *            corners (`landIndexById`). Without it the terrain is one mesh, as the viewer draws it.
   */
  constructor(data: ViewPayload, variant: VariantName, ids?: ArrayLike<number>) {
    this.data = data;
    this.variant = variant;
    this.frame = { w: data.w, h: data.h, cellM: data.cellM };
    const t = buildTerrain(data.heights[variant], data.mask, this.frame);
    this.positions = t.positions;
    this.normals = t.normals;
    this.colourAttr = new THREE.BufferAttribute(new Float32Array(t.positions.length), 3);
    const attributes = {
      position: new THREE.BufferAttribute(t.positions, 3),
      normal: new THREE.BufferAttribute(t.normals, 3),
      color: this.colourAttr,
      glow: new THREE.BufferAttribute(Float32Array.from(data.zone), 1),
    };

    // One material; a per-vertex `glow` (1 on the seam zone) lets the overlay colour skip the light there.
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uGlow = this.glow;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float glow;\nvarying float vGlow;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlow = glow;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uGlow;\nvarying float vGlow;")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow * uGlow;");
    };

    const pieces: [string, Uint32Array][] = ids
      ? [...landIndexById(data.mask, this.frame, ids)].map(([id, index]) => [objectName(id), index])
      : [["land", t.index]];
    for (const [name, index] of pieces) {
      const geometry = new THREE.BufferGeometry();
      for (const [key, attr] of Object.entries(attributes)) geometry.setAttribute(key, attr);
      geometry.setIndex(new THREE.BufferAttribute(index, 1));
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.name = name;
      this.geometries.push(geometry);
      this.pieces.push(mesh);
      this.group.add(mesh);
    }

    this.water = new THREE.Mesh(
      new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2).translate(0, WATER_KM, 0),
      // matte, so the key light leaves no sheen on the sea that the fog would turn into a grey wash
      new THREE.MeshLambertMaterial({ color: linearColour(SEA_RGB) }),
    );
    this.water.name = "sea";
    this.group.add(this.water);

    const all = Object.values(data.heights);
    this.land = cellBox(this.frame, data.mask, all);
    this.zone = cellBox(this.frame, data.zone, all);
    this.applyColours();
  }

  get triangles(): number {
    return this.pieces.reduce((n, m) => n + (m.geometry.index?.count ?? 0) / 3, 0);
  }

  /** Half the land's diagonal, km: what the fog and the first camera are scaled by. */
  get radius(): number {
    const s = this.land.getSize(new THREE.Vector3());
    return 0.5 * Math.hypot(s.x, s.z);
  }

  setVariant(v: VariantName): void {
    this.variant = v;
    writeHeights(this.positions, this.normals, this.data.heights[v], this.frame);
    for (const g of this.geometries) {
      g.attributes.position!.needsUpdate = true;
      g.attributes.normal!.needsUpdate = true;
      g.computeBoundingSphere();
    }
    this.applyColours();
  }

  /**
   * Both ground colourings at once, with one pass over the cells: the seam heat (the seam zone shows its slope-break heat, the rest
   * keeps its own colour under dimmed light, see `lightLevel`) and the forest modes (null: the tint). The forest view wins where
   * both are asked for, as the colours are chosen. The page changes them together, so it asks once.
   */
  setLook(heat: boolean, forest: ForestView | null): void {
    this.overlay = heat;
    this.glow.value = heat ? HEAT_GLOW : 0;
    this.forest = forest;
    if (!forest) this.shares = null;
    this.applyColours();
  }

  /** Overlay on: the seam zone shows its slope-break heat, and the rest keeps its own colour under dimmed light (see `lightLevel`). */
  setOverlay(on: boolean): void {
    this.setLook(on, this.forest);
  }

  /**
   * The ground coloured by forest mode, read off the cold field the way `view` says (null: back to the tint). The modes come from
   * `forestFill`, the function the control pack's ids read them through, and follow the weld variant showing (the field reads the
   * ground's height). Sea and cells off the coast mask keep the tint.
   */
  setForest(view: ForestView | null): void {
    this.setLook(this.overlay, view);
  }

  /** How many times the field has been read into the colours (one per look change that has the forest on): for the tests. */
  get forestFills(): number {
    return this.fills;
  }

  /** Land cells in each forest mode (FOREST_MODES order) for the view showing, or null when the forest view is off. */
  get forestCells(): readonly number[] | null {
    return this.shares;
  }

  /** The vertex colour buffer as drawn (linear RGB, one triple per grid cell), for the tests. */
  get vertexColours(): Float32Array {
    return this.colourAttr.array as Float32Array;
  }

  private forestColours(v: VariantName, view: ForestView): Float32Array {
    const { heights, mask, w, h } = this.data;
    this.noise ??= forestNoise(w, h);
    const modes = (this.modes ??= new Uint8Array(w * h));
    forestFill(this.frame, mask, heights[v], this.noise, view, modes);
    this.fills++;
    this.shares = forestShares(modes);
    const out = (this.forestBuf ??= new Float32Array(w * h * 3));
    out.set(this.colours(v, false));
    for (let i = 0; i < modes.length; i++) {
      const m = modes[i]!;
      if (m === 0) continue;
      const c = FOREST_LINEAR[m - 1]!;
      out[3 * i] = c[0];
      out[3 * i + 1] = c[1];
      out[3 * i + 2] = c[2];
    }
    return out;
  }

  /** Vertex colours: the hypsometric tint, or with the overlay the seam heat on the zone and the tint elsewhere. */
  private colours(v: VariantName, heat: boolean): Float32Array {
    const k = `${v}:${heat}`;
    const hit = this.colourCache.get(k);
    if (hit) return hit;
    const { heights, breaks, zone } = this.data;
    const out = new Float32Array(heights[v].length * 3);
    for (let i = 0; i < heights[v].length; i++) {
      const c = heat && zone[i]! > 0.5 ? seamHeatRgb(breaks[v][i]!) : hypsometric(heights[v][i]! / HYPSO_TOP_M);
      out[3 * i] = srgbToLinear(c[0]);
      out[3 * i + 1] = srgbToLinear(c[1]);
      out[3 * i + 2] = srgbToLinear(c[2]);
    }
    this.colourCache.set(k, out);
    return out;
  }

  private applyColours(): void {
    (this.colourAttr.array as Float32Array).set(this.forest ? this.forestColours(this.variant, this.forest) : this.colours(this.variant, this.overlay));
    this.colourAttr.needsUpdate = true;
  }
}
