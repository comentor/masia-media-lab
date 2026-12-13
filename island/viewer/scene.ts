/**
 * The 3D side of the viewer: renderer, lights, the miniature's mesh and water, the film island's model, the camera and its
 * named views. It draws only when something changed (a control moved, a camera glided, a state switched), unless
 * `continuous` is set for an FPS reading.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { FlightCamera } from "../src/flight.ts";
import type { VariantName } from "../src/world.ts";
import type { ViewResult } from "./compute.ts";
import type { ForestView } from "../src/field.ts";
import { BG, Miniature, fogFor, lightLevel, makeLights } from "./miniature.ts";

export type Subject = "mini" | "film";
export type ViewName = "overview" | "top" | "seam";

const FOV = 40;

export interface FilmInfo {
  sizeKm: [number, number] | null;
  gridM: number | null;
  triangles: number;
}

interface Pose {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

/** The orbit camera's state, kept while a flight has the camera. */
interface Orbit extends Pose {
  fov: number;
  near: number;
  far: number;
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

  private readonly lights = makeLights();
  private mini: Miniature | null = null;
  private film: { group: THREE.Group; box: THREE.Box3; info: FilmInfo } | null = null;
  private subject: Subject = "mini";
  private variant: VariantName = "paste";
  /** the orbit camera as the flight found it; set while the flight has the camera */
  private orbit: Orbit | null = null;
  private overlay = false;
  private forest: ForestView | null = null;
  /** how many times the picture has been asked to change, and how many of those the last render has answered */
  private asked = 1;
  private answered = 0;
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
    this.scene.add(...this.lights.all);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(87);
    this.controls.minDistance = 0.8;
    this.controls.maxDistance = 220;
    this.controls.addEventListener("change", () => this.invalidate());
    this.controls.addEventListener("start", () => (this.tween = null));

    const resize = () => {
      const r = host.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width));
      const h = Math.max(1, Math.round(r.height));
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.invalidate();
    };
    new ResizeObserver(resize).observe(host);
    resize();
    requestAnimationFrame(this.loop);
  }

  // ---------------------------------------------------------------- miniature

  setMiniature(data: ViewResult): void {
    if (this.mini) this.scene.remove(this.mini.group);
    this.mini = new Miniature(data, this.variant);
    this.mini.group.visible = this.subject === "mini";
    this.scene.add(this.mini.group);
    this.applyLook();
  }

  get triangles(): number {
    if (this.subject === "film") return this.film?.info.triangles ?? 0;
    return this.mini?.triangles ?? 0;
  }

  setVariant(v: VariantName): void {
    this.variant = v;
    // the miniature recolours itself for the new heights; the look (heat, forest) has not changed, so nothing else is read again
    this.mini?.setVariant(v);
    this.invalidate();
  }

  /**
   * The ground's colouring: the seam heat on or off, and the forest view (read the way `forest` says; null: the tint). Both in
   * one call, because the page changes them together and the colours are read off the field once per call.
   */
  setLook(heat: boolean, forest: ForestView | null): void {
    this.overlay = heat;
    this.forest = forest;
    this.applyLook();
  }

  /** Land cells per forest mode in what is showing, or null when the forest view is off. */
  get forestCells(): readonly number[] | null {
    return this.mini?.forestCells ?? null;
  }

  private applyLook(): void {
    const heat = this.overlay && this.subject === "mini";
    lightLevel(this.lights, heat);
    this.mini?.setLook(heat, this.forest);
    this.invalidate();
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
    this.invalidate();
    return info;
  }

  setSubject(s: Subject): void {
    this.subject = s;
    if (this.mini) this.mini.group.visible = s === "mini";
    if (this.film) this.film.group.visible = s === "film";
    const r = this.radius();
    const fog = this.scene.fog as THREE.Fog;
    ({ near: fog.near, far: fog.far } = fogFor(r));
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
      this.invalidate();
    } else {
      this.tween = { from: { position: this.camera.position.clone(), target: this.controls.target.clone() }, to: p, t0: performance.now(), ms: 750 };
    }
    return true;
  }

  // ---------------------------------------------------------------- flight

  /** True while a flight has the camera: the orbit controls and the glides stand aside. */
  get flying(): boolean {
    return this.orbit !== null;
  }

  /** The miniature, for building the flight over: null until the world has arrived. */
  get miniature(): Miniature | null {
    return this.mini;
  }

  canFly(): boolean {
    return this.subject === "mini" && this.mini !== null;
  }

  /**
   * Put the camera on a flight frame: metres in, the stage's km out, the flight's own lens and clip planes. The first call
   * keeps the orbit camera where it was; `null` gives it back, so leaving a flight returns to the view that was showing.
   */
  fly(cam: FlightCamera | null): void {
    const k = 1 / 1000;
    if (cam === null) {
      const o = this.orbit;
      if (!o) return;
      this.orbit = null;
      this.camera.fov = o.fov;
      this.camera.near = o.near;
      this.camera.far = o.far;
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(o.position);
      this.controls.target.copy(o.target);
      this.controls.enabled = true;
      this.controls.update();
      this.invalidate();
      return;
    }
    if (!this.orbit) {
      this.tween = null;
      const { fov, near, far } = this.camera;
      this.orbit = { position: this.camera.position.clone(), target: this.controls.target.clone(), fov, near, far };
      this.controls.enabled = false;
    }
    this.camera.fov = cam.fovDeg;
    this.camera.near = cam.near * k;
    this.camera.far = cam.far * k;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(cam.position[0] * k, cam.position[1] * k, cam.position[2] * k);
    this.camera.up.set(...cam.up);
    this.camera.lookAt(cam.target[0] * k, cam.target[1] * k, cam.target[2] * k);
    this.invalidate();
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
    const gliding = !this.orbit && this.stepTween(now);
    const moved = !this.orbit && this.controls.update();
    if (this.continuous || this.asked !== this.answered || gliding || moved) {
      this.renderer.render(this.scene, this.camera);
      this.answered = this.asked;
      this.frames++;
      document.body.dataset.undrawn = "0";
    }
  };

  /** Ask for a new picture. The count of the asks not yet drawn is on the page (`data-undrawn`), for the tests: a screenshot taken when it is 0 shows what was last changed. */
  private invalidate(): void {
    this.asked++;
    document.body.dataset.undrawn = String(this.asked - this.answered);
  }
}
