/**
 * The 3D side of the viewer: renderer, lights, the miniature's mesh and water, the film island's model, the camera and its
 * named views. It draws only when something changed (a control moved, a camera glided, a state switched), unless
 * `continuous` is set for an FPS reading.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HYPSO_TOP_M, type Rgb, SEA_RGB, hypsometric, seamHeatRgb } from "../src/colour.ts";
import type { VariantName } from "../src/world.ts";
import type { ViewResult } from "./compute.ts";
import { type TerrainFrame, buildTerrain, gridPoint, heightKm, writeHeights } from "./mesh.ts";

export type Subject = "mini" | "film";
export type ViewName = "overview" | "top" | "seam";

const BG = 0x0f1115;
/** Light: one warm key from the west-north-west, a cool sky fill. Flat ground in the key's light shows about its own colour. */
const KEY = 0.95 * Math.PI;
const FILL = 0.55 * Math.PI;
const KEY_DIR = new THREE.Vector3(-0.72, 0.62, -0.32).normalize();
/**
 * With the overlay on, the seam zone shows the heat colour mostly as it is (this share ignores the light) so it can be read
 * against the legend on any slope; the rest of the island keeps its own colour under dimmed light, so the zone stands out.
 */
const HEAT_GLOW = 0.6;
const HEAT_LIGHT = 0.4;
const WATER_KM = 0.005;
const FOV = 40;

const srgbToLinear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const linearColour = (rgb: Rgb) => new THREE.Color(srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2]));

export interface FilmInfo {
  sizeKm: [number, number] | null;
  gridM: number | null;
  triangles: number;
}

interface Pose {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

interface Mini {
  data: ViewResult;
  frame: TerrainFrame;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  normals: Float32Array;
  colours: Map<string, Float32Array>;
  /** the land, sea level to the highest peak of any variant */
  land: THREE.Box3;
  /** the seam zone, likewise */
  zone: THREE.Box3;
}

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

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 800);
  readonly controls: OrbitControls;
  readonly gpu: string;
  /** render every frame (for an FPS reading) instead of only on change */
  continuous = false;
  /** frames drawn so far */
  frames = 0;

  private readonly key = new THREE.DirectionalLight(0xfff1de, KEY);
  private readonly fill = new THREE.HemisphereLight(0xd6e2ff, 0x3a3026, FILL);
  private readonly glow = { value: 0 };
  private readonly water: THREE.Mesh;
  private readonly material: THREE.MeshStandardMaterial;
  private mini: Mini | null = null;
  private film: { group: THREE.Group; box: THREE.Box3; info: FilmInfo } | null = null;
  private subject: Subject = "mini";
  private variant: VariantName = "paste";
  private overlay = false;
  private dirty = true;
  private tween: { from: Pose; to: Pose; t0: number; ms: number } | null = null;

  constructor(canvas: HTMLCanvasElement, host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(BG);
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    this.gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "unknown";

    this.scene.background = new THREE.Color(BG);
    this.scene.fog = new THREE.Fog(BG, 60, 200);
    this.key.position.copy(KEY_DIR).multiplyScalar(100);
    this.scene.add(this.key, this.key.target, this.fill);

    this.water = new THREE.Mesh(
      new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2).translate(0, WATER_KM, 0),
      // matte, so the key light leaves no sheen on the sea that the fog would turn into a grey wash
      new THREE.MeshLambertMaterial({ color: linearColour(SEA_RGB) }),
    );
    this.scene.add(this.water);

    // One material for the miniature; a per-vertex `glow` (1 on the seam zone) lets the overlay colour skip the light there.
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

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(87);
    this.controls.minDistance = 0.8;
    this.controls.maxDistance = 220;
    this.controls.addEventListener("change", () => (this.dirty = true));
    this.controls.addEventListener("start", () => (this.tween = null));

    const resize = () => {
      const r = host.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width));
      const h = Math.max(1, Math.round(r.height));
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.dirty = true;
    };
    new ResizeObserver(resize).observe(host);
    resize();
    requestAnimationFrame(this.loop);
  }

  // ---------------------------------------------------------------- miniature

  setMiniature(data: ViewResult): void {
    const frame: TerrainFrame = { w: data.w, h: data.h, cellM: data.cellM };
    const t = buildTerrain(data.heights[this.variant], data.mask, frame);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(t.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(t.normals, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(t.positions.length), 3));
    geometry.setAttribute("glow", new THREE.BufferAttribute(Float32Array.from(data.zone), 1));
    geometry.setIndex(new THREE.BufferAttribute(t.index, 1));
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, this.material);
    const all = Object.values(data.heights);
    this.mini = {
      data,
      frame,
      mesh,
      geometry,
      positions: t.positions,
      normals: t.normals,
      colours: new Map(),
      land: cellBox(frame, data.mask, all),
      zone: cellBox(frame, data.zone, all),
    };
    this.scene.add(mesh);
    this.applyLook();
  }

  get triangles(): number {
    if (this.subject === "film") return this.film?.info.triangles ?? 0;
    return (this.mini?.geometry.index?.count ?? 0) / 3;
  }

  setVariant(v: VariantName): void {
    this.variant = v;
    const m = this.mini;
    if (m) {
      writeHeights(m.positions, m.normals, m.data.heights[v], m.frame);
      m.geometry.attributes.position!.needsUpdate = true;
      m.geometry.attributes.normal!.needsUpdate = true;
      m.geometry.computeBoundingSphere();
    }
    this.applyLook();
  }

  setOverlay(on: boolean): void {
    this.overlay = on;
    this.applyLook();
  }

  /** Vertex colours: the hypsometric tint, or with the overlay the seam heat on the zone and the tint elsewhere. */
  private colours(v: VariantName, heat: boolean): Float32Array {
    const m = this.mini!;
    const k = `${v}:${heat}`;
    const hit = m.colours.get(k);
    if (hit) return hit;
    const { heights, breaks, zone } = m.data;
    const out = new Float32Array(heights[v].length * 3);
    for (let i = 0; i < heights[v].length; i++) {
      const c = heat && zone[i]! > 0.5 ? seamHeatRgb(breaks[v][i]!) : hypsometric(heights[v][i]! / HYPSO_TOP_M);
      out[3 * i] = srgbToLinear(c[0]);
      out[3 * i + 1] = srgbToLinear(c[1]);
      out[3 * i + 2] = srgbToLinear(c[2]);
    }
    m.colours.set(k, out);
    return out;
  }

  private applyLook(): void {
    const heat = this.overlay && this.subject === "mini";
    this.key.intensity = KEY * (heat ? HEAT_LIGHT : 1);
    this.fill.intensity = FILL * (heat ? HEAT_LIGHT : 1);
    this.glow.value = heat ? HEAT_GLOW : 0;
    if (this.mini) {
      const attr = this.mini.geometry.attributes.color as THREE.BufferAttribute;
      (attr.array as Float32Array).set(this.colours(this.variant, heat));
      attr.needsUpdate = true;
    }
    this.dirty = true;
  }

  // ---------------------------------------------------------------- film island

  get filmInfo(): FilmInfo | null {
    return this.film?.info ?? null;
  }

  async loadFilm(url: string, onProgress: (loaded: number, total: number) => void): Promise<FilmInfo> {
    const gltf = await new GLTFLoader().loadAsync(url, (e) => onProgress(e.loaded, e.total));
    const group = gltf.scene;
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    let triangles = 0;
    let terrain: THREE.Object3D | null = null;
    group.traverse((o) => {
      if (o.name === "terrain") terrain = o;
      if (o instanceof THREE.Mesh) {
        triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
        const map = (o.material as THREE.MeshStandardMaterial).map;
        if (map) map.anisotropy = aniso;
      }
    });
    const box = new THREE.Box3().setFromObject(terrain ?? group);
    const extras = (gltf.asset as { extras?: { size_km?: [number, number]; grid_m?: number } }).extras;
    const info: FilmInfo = { sizeKm: extras?.size_km ?? null, gridM: extras?.grid_m ?? null, triangles };
    group.visible = this.subject === "film";
    this.scene.add(group);
    this.film = { group, box, info };
    this.dirty = true;
    return info;
  }

  setSubject(s: Subject): void {
    this.subject = s;
    if (this.mini) this.mini.mesh.visible = s === "mini";
    this.water.visible = s === "mini";
    if (this.film) this.film.group.visible = s === "film";
    const r = this.radius();
    const fog = this.scene.fog as THREE.Fog;
    fog.near = 2.6 * r;
    fog.far = 7 * r;
    this.applyLook();
  }

  // ---------------------------------------------------------------- camera

  /** The shown subject's box: the miniature's land, or the film island's terrain. */
  private box(): THREE.Box3 | null {
    if (this.subject === "film") return this.film?.box ?? null;
    return this.mini?.land ?? null;
  }

  private radius(): number {
    const b = this.box();
    if (!b) return 20;
    const s = b.getSize(new THREE.Vector3());
    return 0.5 * Math.hypot(s.x, s.z);
  }

  /**
   * The pose that looks at `box` from the given direction (polar angle from straight up, azimuth from south towards east)
   * with every corner inside `fill` of the view, then shifts the aim so the box sits in the middle of the frame.
   */
  private fit(box: THREE.Box3, polarDeg: number, azimuthDeg: number, fill: number): Pose {
    const dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(polarDeg), THREE.MathUtils.degToRad(azimuthDeg));
    const forward = dir.clone().negate();
    const right = new THREE.Vector3().crossVectors(forward, THREE.Object3D.DEFAULT_UP).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward);
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * fill;
    const tanH = tanV * this.camera.aspect;
    const corners: THREE.Vector3[] = [];
    for (let i = 0; i < 8; i++) {
      corners.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    }
    const target = box.getCenter(new THREE.Vector3());
    const q = new THREE.Vector3();
    let d = 0;
    for (let pass = 0; pass < 3; pass++) {
      // A corner q (from the aim) at depth d - q.dir stays in view while |q.right| <= tanH * depth and |q.up| <= tanV * depth.
      d = 0;
      for (const c of corners) {
        q.subVectors(c, target);
        const along = q.dot(dir);
        d = Math.max(d, along + Math.abs(q.dot(right)) / tanH, along + Math.abs(q.dot(up)) / tanV);
      }
      // Centre the projected box: move the aim by the middle of its screen extent, measured at the aim's depth.
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (const c of corners) {
        q.subVectors(c, target);
        const depth = d - q.dot(dir);
        const sx = q.dot(right) / (depth * tanH);
        const sy = q.dot(up) / (depth * tanV);
        x0 = Math.min(x0, sx);
        x1 = Math.max(x1, sx);
        y0 = Math.min(y0, sy);
        y1 = Math.max(y1, sy);
      }
      target.addScaledVector(right, ((x0 + x1) / 2) * tanH * d).addScaledVector(up, ((y0 + y1) / 2) * tanV * d);
    }
    return { target, position: target.clone().addScaledVector(dir, d) };
  }

  canView(name: ViewName): boolean {
    if (name === "seam") return this.subject === "mini" && this.mini !== null;
    return this.subject === "mini" ? this.mini !== null : this.film !== null;
  }

  private pose(name: ViewName): Pose | null {
    if (!this.canView(name)) return null;
    // Top-down keeps north up (a hair of tilt towards south keeps the orbit's up axis defined).
    if (name === "top") return this.fit(this.box()!, 0.05, 0, 0.94);
    if (name === "overview") return this.fit(this.box()!, 54, 18, 0.9);
    // Along the seam: from the south-south-west, 28 degrees above the horizon, so the seam runs away up the frame and the
    // paste's step is seen from a little to the side rather than edge-on.
    return this.fit(this.mini!.zone, 62, -12, 0.98);
  }

  view(name: ViewName, animate: boolean): boolean {
    const p = this.pose(name);
    if (!p) return false;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reduce) {
      this.tween = null;
      this.camera.position.copy(p.position);
      this.controls.target.copy(p.target);
      this.controls.update();
      this.dirty = true;
    } else {
      this.tween = { from: { position: this.camera.position.clone(), target: this.controls.target.clone() }, to: p, t0: performance.now(), ms: 750 };
    }
    return true;
  }

  private stepTween(now: number): boolean {
    const tw = this.tween;
    if (!tw) return false;
    const u = Math.min(1, (now - tw.t0) / tw.ms);
    const e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
    this.camera.position.lerpVectors(tw.from.position, tw.to.position, e);
    this.controls.target.lerpVectors(tw.from.target, tw.to.target, e);
    if (u >= 1) this.tween = null;
    return true;
  }

  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    const gliding = this.stepTween(now);
    const moved = this.controls.update();
    if (this.continuous || this.dirty || gliding || moved) {
      this.renderer.render(this.scene, this.camera);
      this.dirty = false;
      this.frames++;
    }
  };
}
