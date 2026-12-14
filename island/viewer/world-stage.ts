/**
 * The World explorer's 3D side: the film's world model as the Blender scene lights it (`blender/scene/island.json`, read at build
 * time, so both renderers take their numbers from one file), drawn by three.js.
 *
 * - **Frame.** The model as it is: +X east, +Y up, -Z north, 1 unit = 1 km, no re-centring. The camera is the film's: a vertical
 *   field of view, near and far at 0.02 and 700 km (island.json `camera.clip_km`), and the lens shift by `setViewOffset`, so a
 *   point on the view axis lands at row H/2 + shiftY H (blender/src/project.ts is the contract).
 * - **Light.** The moon (a directional light: island.json `moon`, azimuth from north toward east, elevation, energy as three.js
 *   intensity, which like Cycles' sun strength is irradiance), the cold fill from behind the camera (`cam_fill`), and the film's
 *   dome as image light: the sky's elevation profile at the dome's strength, prefiltered (PMREM) for every material. The water
 *   sees the same sky at the strength the camera sees it (`camera_strength`), as island.py does for glossy rays.
 * - **Sky.** The profile at `camera_strength` behind everything, held at its horizon colour down to `below_el_deg` and near-black
 *   under that.
 * - **Air.** island.py's air on every surface: tau = beta L e^(-h/H) g(x), x = dy / H, g = (1 - e^-x) / x, mixed toward the
 *   haze colour by 1 - e^-tau, before the exposure. It replaces three.js's fog in the shader chunks of this page only.
 * - **Ground.** The model's own materials: the near tile's colour texture and the far tiles' vertex colours, scaled by
 *   `land.albedo_scale`, roughness 0.92; the sea and lakes the dark glossy water of `water`.
 * - **Exposure.** Linear tone mapping (a plain scale, clamped) by 2^`render.exposure`, then sRGB: Blender's "Standard" view.
 *
 * Not ported (blender/README.md lists the film's own): shadows (a shadow map over 500 km does not resolve a ridge), the bounce
 * light between surfaces, the moon's soft disc, and the denoiser. It draws only when something changed.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import LOOK from "@masia-media-lab/blender/scene/island.json";

export const CLIP_KM = LOOK.camera.clip_km as [number, number];

/** The look's numbers as the page reports them (for the tests and the panel). */
export const WORLD_LOOK = {
  moon: LOOK.moon,
  fill: LOOK.cam_fill,
  skyStrength: LOOK.sky.strength,
  cameraSkyStrength: LOOK.sky.camera_strength,
  airBeta: LOOK.air.beta,
  airH: LOOK.air.H,
  albedoScale: LOOK.land.albedo_scale,
  exposure: LOOK.render.exposure,
} as const;

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));
const v3 = (c: readonly number[]): string => `vec3(${c.map(f).join(", ")})`;

// The air: island.py's air_group, in GLSL, applied before the tone mapping (three.js applies its own fog after it, in the
// output's colour space, which would mix in sRGB). `vAirWorld` is the fragment's world position.
{
  const a = LOOK.air;
  const base = a.haze.map((h, i) => h * (1 - a.tint_mix) + a.tint[i]! * a.tint_mix);
  const air = `
#ifdef USE_FOG
{
  vec3 airToEye = cameraPosition - vAirWorld;
  float airL = length(airToEye);
  float airX = airToEye.y / ${f(a.H)};
  float airG = abs(airX) < 0.02 ? 1.0 - 0.5 * airX + airX * airX * (1.0 / 6.0 - airX / 24.0) : (1.0 - exp(-airX)) / airX;
  float airTau = ${f(a.beta)} * airL * exp(-vAirWorld.y / ${f(a.H)}) * airG;
  float airF = 1.0 - exp(-airTau);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, ${v3(base)} * (${f(a.dim[0]!)} + ${f(a.dim[1]!)} * airF), airF);
}
#endif
`;
  THREE.ShaderChunk.fog_pars_vertex = "#ifdef USE_FOG\nvarying float vFogDepth;\nvarying vec3 vAirWorld;\n#endif\n";
  THREE.ShaderChunk.fog_vertex = "#ifdef USE_FOG\nvFogDepth = - mvPosition.z;\nvAirWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#endif\n";
  THREE.ShaderChunk.fog_pars_fragment =
    "#ifdef USE_FOG\nuniform vec3 fogColor;\nvarying float vFogDepth;\nvarying vec3 vAirWorld;\n#ifdef FOG_EXP2\nuniform float fogDensity;\n#else\nuniform float fogNear;\nuniform float fogFar;\n#endif\n#endif\n";
  THREE.ShaderChunk.fog_fragment = "";
  THREE.ShaderChunk.tonemapping_fragment = air + THREE.ShaderChunk.tonemapping_fragment;
}

/** The sky: island.json's elevation profile (linear RGB) times a strength, the horizon colour held down to below_el_deg, then `below`. */
function skyMaterial(strength: number): THREE.ShaderMaterial {
  const s = LOOK.sky;
  const n = s.profile.length;
  return new THREE.ShaderMaterial({
    uniforms: {
      strength: { value: strength },
      prof: { value: s.profile.map((p) => new THREE.Vector3(...p.rgb)) },
      profEl: { value: s.profile.map((p) => p.elDeg) },
    },
    vertexShader: "varying vec3 vDir;\nvoid main() {\n  vDir = position;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}\n",
    fragmentShader: `
uniform float strength;
uniform vec3 prof[${n}];
uniform float profEl[${n}];
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float el = degrees(asin(clamp(d.y, -1.0, 1.0)));
  vec3 c = prof[0];
  for (int i = 0; i < ${n - 1}; i++) {
    if (el >= profEl[i]) c = mix(prof[i], prof[i + 1], clamp((el - profEl[i]) / (profEl[i + 1] - profEl[i]), 0.0, 1.0));
  }
  if (d.y < ${f(Math.sin((s.below_el_deg * Math.PI) / 180))}) c = ${v3(s.below)};
  gl_FragColor = vec4(c * strength, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
}

/** A light's direction in three.js from Blender's (x east, y north, z up). */
const fromBlender = (d: readonly number[]): THREE.Vector3 => new THREE.Vector3(d[0], d[2], -d[1]!).normalize();

export interface WorldMeshes {
  /** each mesh of the model by name, its positions in the world's frame (x, y, z triples) */
  readonly positions: ReadonlyMap<string, Float32Array>;
  readonly triangles: number;
  readonly vertices: number;
}

export class WorldStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58.7155, 1, CLIP_KM[0], CLIP_KM[1]);
  readonly gpu: string;
  frames = 0;
  private readonly sky: THREE.Mesh;
  private shiftY = 0;
  private asked = 1;
  private answered = 0;
  private model: THREE.Object3D | null = null;
  private marker: THREE.Mesh;

  constructor(canvas: HTMLCanvasElement, host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.LinearToneMapping;
    this.renderer.toneMappingExposure = 2 ** LOOK.render.exposure;
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    this.gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "unknown";

    // the fog object only switches the air on (USE_FOG); its own numbers are not used
    this.scene.fog = new THREE.Fog(0x000000, 1, 2);
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(400, 64, 32), skyMaterial(LOOK.sky.camera_strength));
    this.sky.renderOrder = -1;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);

    const m = LOOK.moon;
    const az = (m.az_deg * Math.PI) / 180;
    const el = (m.el_deg * Math.PI) / 180;
    const moon = new THREE.DirectionalLight(new THREE.Color().setRGB(m.colour[0]!, m.colour[1]!, m.colour[2]!, THREE.LinearSRGBColorSpace), m.energy);
    moon.position.copy(fromBlender([Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)]));
    const fl = LOOK.cam_fill;
    const fill = new THREE.DirectionalLight(new THREE.Color().setRGB(fl.colour[0]!, fl.colour[1]!, fl.colour[2]!, THREE.LinearSRGBColorSpace), fl.energy);
    fill.position.copy(fromBlender(fl.dir_from));
    this.scene.add(moon, fill);

    // the dome as image light: the sky at the dome's strength, prefiltered once
    const domeScene = new THREE.Scene();
    domeScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), skyMaterial(LOOK.sky.strength)));
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(domeScene, 0, 0.1, 100).texture;
    pmrem.dispose();

    // where a click picked: a small bright ring on the ground, sized by the camera's distance when it is drawn
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.6, 1, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd36b, fog: false, toneMapped: false, depthTest: false }));
    this.marker.visible = false;
    this.marker.renderOrder = 10;
    this.scene.add(this.marker);

    const resize = (): void => {
      const r = host.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width));
      const h = Math.max(1, Math.round(r.height));
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.applyLens();
      this.invalidate();
    };
    new ResizeObserver(resize).observe(host);
    resize();
    requestAnimationFrame(this.loop);
  }

  /** Read the model (a GLB's bytes), give each mesh the look's material, and keep its positions for the ground. */
  async load(bytes: ArrayBuffer): Promise<WorldMeshes> {
    const gltf = await new GLTFLoader().parseAsync(bytes, "");
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const positions = new Map<string, Float32Array>();
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    const w = LOOK.water;
    let triangles = 0;
    let vertices = 0;
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const g = o.geometry as THREE.BufferGeometry;
      const pos = g.attributes.position as THREE.BufferAttribute;
      const out = new Float32Array(pos.count * 3);
      const p = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        out[3 * i] = p.x;
        out[3 * i + 1] = p.y;
        out[3 * i + 2] = p.z;
      }
      const kind = o.name.split(".")[0]!;
      positions.set(kind, out);
      triangles += (g.index?.count ?? pos.count) / 3;
      vertices += pos.count;
      const old = o.material as THREE.MeshStandardMaterial;
      if (kind === "sea" || kind === "lakes") {
        o.material = new THREE.MeshStandardMaterial({
          color: new THREE.Color().setRGB(w.colour[0]!, w.colour[1]!, w.colour[2]!, THREE.LinearSRGBColorSpace),
          roughness: kind === "sea" ? w.roughness_sea : w.roughness_lakes,
          metalness: 0,
          // the water mirrors the sky the camera sees, not the brighter dome that lights the land
          envMapIntensity: LOOK.sky.camera_strength / LOOK.sky.strength,
        });
      } else {
        const mat = new THREE.MeshStandardMaterial({
          map: old.map ?? null,
          vertexColors: !!g.attributes.color,
          roughness: 0.92,
          metalness: 0,
          color: new THREE.Color(LOOK.land.albedo_scale, LOOK.land.albedo_scale, LOOK.land.albedo_scale),
          flatShading: false,
        });
        if (mat.map) mat.map.anisotropy = aniso;
        o.material = mat;
      }
      old.dispose();
    });
    if (this.model) this.scene.remove(this.model);
    this.model = root;
    this.scene.add(root);
    this.invalidate();
    return { positions, triangles, vertices };
  }

  /** The camera at an eye, looking at a point, with a lens: the vertical field of view and the vertical shift (a share of the height). */
  setCamera(eye: readonly number[], look: readonly number[], fovDeg: number, shiftY: number): void {
    this.camera.position.set(eye[0]!, eye[1]!, eye[2]!);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(look[0]!, look[1]!, look[2]!);
    this.camera.fov = fovDeg;
    this.shiftY = shiftY;
    this.applyLens();
    this.sky.position.copy(this.camera.position);
    this.invalidate();
  }

  /** The shift: the full picture is the camera's, the drawn window moves down by -shiftY of the height, so the view axis is at H/2 + shiftY H. */
  private applyLens(): void {
    const size = this.renderer.getSize(new THREE.Vector2());
    if (this.shiftY !== 0) this.camera.setViewOffset(size.x, size.y, 0, -this.shiftY * size.y, size.x, size.y);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /** Where a world point lands in the picture, in CSS pixels from the top left; null behind the camera. */
  project(p: readonly number[]): { x: number; y: number } | null {
    this.camera.updateMatrixWorld(true);
    const v = new THREE.Vector3(p[0], p[1], p[2]);
    const inView = v.clone().applyMatrix4(this.camera.matrixWorldInverse);
    if (inView.z >= 0) return null;
    v.project(this.camera);
    const size = this.renderer.getSize(new THREE.Vector2());
    return { x: ((v.x + 1) / 2) * size.x, y: ((1 - v.y) / 2) * size.y };
  }

  /** The ray from the eye through a picture point (CSS pixels): its direction in the world. */
  rayAt(x: number, y: number): [number, number, number] {
    const size = this.renderer.getSize(new THREE.Vector2());
    this.camera.updateMatrixWorld(true);
    const v = new THREE.Vector3((x / size.x) * 2 - 1, 1 - (y / size.y) * 2, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
    return [v.x, v.y, v.z];
  }

  /** Show the picked point (null hides it). */
  mark(p: readonly number[] | null): void {
    if (p) {
      this.marker.position.set(p[0]!, p[1]! + 0.002, p[2]!);
      this.marker.scale.setScalar(Math.max(0.02, 0.012 * this.camera.position.distanceTo(this.marker.position)));
    }
    this.marker.visible = !!p;
    this.invalidate();
  }

  private loop = (): void => {
    requestAnimationFrame(this.loop);
    if (this.asked === this.answered) return;
    this.renderer.render(this.scene, this.camera);
    this.answered = this.asked;
    this.frames++;
    document.body.dataset.undrawn = "0";
  };

  /** Ask for a new picture; `data-undrawn` counts the asks not yet drawn (a screenshot at 0 shows the last change). */
  invalidate(): void {
    this.asked++;
    document.body.dataset.undrawn = String(this.asked - this.answered);
  }
}
