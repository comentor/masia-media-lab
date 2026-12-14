/**
 * `buildSphere(params)`: the three.js scene of the layer, from the arrays of `geometry.ts`. What it builds depends on five knobs
 * only (`BUILD_KNOBS`: `subject`, `tone`, `seed`, `second`, `secondNest`); every other knob is a pose (`poseAt`) or a look
 * (`heat`, `charge`, `bg`) and is set per frame by `rig.apply(pose)`, without touching a vertex. The skin is a texture handed in
 * (or swapped) from outside: building the scene reads no file and no clock. The second sphere is built after everything else, so
 * a scene without it is the same objects in the same order as before it existed.
 *
 * Light is the film's: a warm key from the upper left with a shadow on the nest, a cold fill, a blue rim, a dim sky and a warm
 * light in the well that comes on as the petals open.
 */
import * as THREE from 'three';
import { geometryHash, type Numeric } from '@masia-media-lab/city/hash';
import { rngFor } from '@masia-media-lab/city/rng';
import { capsuleArrays, homeArrays, railArrays, uniformTone, wholeSkinArrays, type Arrays, type ToneOf } from './geometry';
import { CAPSULE, HOME, dims } from './model';
import type { SphereParams } from './params';
import { HALO_PER_R, type Mechanism, type SpherePose, type Turn } from './pose';
import { N0 } from './geometry';

export { poseAt, mechanism, type SpherePose } from './pose';

/** Tone mapping of every renderer that draws the sphere. */
export const TONE = { mapping: THREE.ACESFilmicToneMapping, exposure: 1.0 } as const;

/** Patina: a scute's colour between fresh (brighter, bluer) and aged (darker, olive), by the seed. */
const FRESH = [1.06, 1.1, 1.12] as const;
const AGED = [0.62, 0.66, 0.5] as const;

export function toneOf(tone: SphereParams['tone'], seed: number, body: 'home' | 'capsule' | 'second'): ToneOf {
  if (tone === 'uniform') return uniformTone;
  const cols = body === 'capsule' ? CAPSULE.cols : HOME.cols;
  const rows = body === 'capsule' ? CAPSULE.rows : HOME.rows;
  const rng = rngFor(seed, `patina-${body}`);
  const ages = Array.from({ length: cols * rows }, () => rng() ** 1.6);
  return (col, row) => {
    const a = ages[row * cols + col] ?? 0;
    return [FRESH[0] + (AGED[0] - FRESH[0]) * a, FRESH[1] + (AGED[1] - FRESH[1]) * a, FRESH[2] + (AGED[2] - FRESH[2]) * a];
  };
}

function toGeometry(a: Arrays): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(a.pos, 3));
  if (a.nrm.length === a.pos.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(a.nrm, 3));
  if (a.uv.length > 0) g.setAttribute('uv', new THREE.Float32BufferAttribute(a.uv, 2));
  if (a.col.length > 0) g.setAttribute('color', new THREE.Float32BufferAttribute(a.col, 3));
  g.setIndex(a.idx);
  if (a.nrm.length !== a.pos.length) g.computeVertexNormals();
  return g;
}

export interface SphereMaterials {
  readonly skin: THREE.MeshStandardMaterial;
  readonly ballSkin: THREE.MeshStandardMaterial;
  readonly under: THREE.MeshStandardMaterial;
  readonly well: THREE.MeshStandardMaterial;
  readonly mast: THREE.MeshStandardMaterial;
  readonly ring: THREE.MeshStandardMaterial;
  readonly hinge: THREE.MeshStandardMaterial;
  readonly inner: THREE.MeshStandardMaterial;
  readonly seam: THREE.MeshStandardMaterial;
  readonly glow: THREE.MeshBasicMaterial;
  /** The re-entry glow: strongest at the capsule's outline, nothing at its own edge; `uniforms.opacity` is the heat. */
  readonly halo: THREE.ShaderMaterial;
}

/** The skin without a texture (tests in Node, or before the image arrives): the film atlas's mean blue. */
const BARE_SKIN = '#6f9fc4';

/**
 * The halo is a sphere seen from inside (its back faces). Where the view ray grazes the halo's edge the back face is edge-on, and
 * where it passes near the capsule it faces the eye; so a glow of (facing)^1.5 fades from the capsule's outline to nothing at the
 * edge of the halo, with no ring.
 */
function haloMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color('#ff7a2a') }, opacity: { value: 0 } },
    vertexShader: `
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 color;
      uniform float opacity;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float facing = abs(dot(normalize(vN), normalize(vV)));
        gl_FragColor = vec4(color * opacity * pow(facing, 1.5), 1.0);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false,
  });
}

function materials(): SphereMaterials {
  const std = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial(o);
  return {
    skin: std({ color: BARE_SKIN, vertexColors: true, roughness: 0.9, metalness: 0.04 }),
    ballSkin: std({ color: BARE_SKIN, vertexColors: true, roughness: 0.9, metalness: 0.04, emissive: '#ff5a14', emissiveIntensity: 0 }),
    under: std({ color: '#9a8a78', roughness: 0.82, metalness: 0.35, side: THREE.DoubleSide }),
    well: std({ color: '#4a4744', roughness: 0.85, metalness: 0.3, side: THREE.DoubleSide }),
    mast: std({ color: '#b8b4ae', roughness: 0.5, metalness: 0.75 }),
    ring: std({ color: '#d9e4ec', roughness: 0.4, metalness: 0.8 }),
    hinge: std({ color: '#6d6862', roughness: 0.55, metalness: 0.8 }),
    inner: std({ color: '#2a2622', roughness: 0.9, metalness: 0.1, side: THREE.DoubleSide }),
    seam: std({ color: '#3b2f25', roughness: 0.6, metalness: 0.4, emissive: '#ffa53c', emissiveIntensity: 0 }),
    glow: new THREE.MeshBasicMaterial({ color: '#ffb46a' }),
    halo: haloMaterial(),
  };
}

/** A group whose matrix is set by the pose, not by position/rotation. */
function posed(name: string): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.matrixAutoUpdate = false;
  return g;
}

function mesh(a: Arrays, mat: THREE.Material, name: string, shadow: { cast?: boolean; receive?: boolean } = {}): THREE.Mesh {
  const m = new THREE.Mesh(toGeometry(a), mat);
  m.name = name;
  m.castShadow = shadow.cast ?? false;
  m.receiveShadow = shadow.receive ?? false;
  return m;
}

const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpS = new THREE.Vector3();
const tmpM = new THREE.Matrix4();
const tmpA = new THREE.Matrix4();
const tmpB = new THREE.Matrix4();
/** Matrix of a turn about a hinge line: T(at) R(axis, angle) T(-at). */
function setTurn(g: THREE.Object3D, turn: Turn): void {
  const [x, y, z] = turn.at;
  tmpA.makeTranslation(-x, -y, -z);
  tmpB.makeRotationAxis(new THREE.Vector3(...turn.axis), turn.angle);
  tmpM.makeTranslation(x, y, z).multiply(tmpB).multiply(tmpA);
  g.matrix.copy(tmpM);
  g.matrixWorldNeedsUpdate = true;
}

function setSlide(g: THREE.Object3D, metres: number): void {
  g.matrix.makeTranslation(N0[0] * metres, N0[1] * metres, N0[2] * metres);
  g.matrixWorldNeedsUpdate = true;
}

export interface SphereRig {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly materials: SphereMaterials;
  /** What the rig was built for. */
  readonly built: BuildKnobs;
  /** Triangles in the scene (every part, drawn or not). */
  readonly triangles: number;
  /** Put every part where the pose says, set the looks, aim the camera. `aspect` is width / height of the frame. */
  apply(pose: SpherePose, aspect: number): void;
  /** Dress both bodies in a skin atlas (null: the bare colour). The rig does not own the texture. */
  setSkin(texture: THREE.Texture | null): void;
  /** Content hash of every vertex buffer and every part's world matrix at the last `apply`: the geometry, never the skin. */
  geometryHash(): string;
  dispose(): void;
}

/** The light in the well: candela at full opening. */
const WELL_LIGHT_CD = 60;

/** The knobs a rig is built from; any other knob is set per frame. A change of one of these needs a new rig. */
export const BUILD_KNOBS = ['subject', 'tone', 'seed', 'second', 'secondNest'] as const;
export type BuildKnobs = Pick<SphereParams, (typeof BUILD_KNOBS)[number]>;

export const builtFrom = (p: BuildKnobs): BuildKnobs => ({ subject: p.subject, tone: p.tone, seed: p.seed, second: p.second, secondNest: p.secondNest });

/** Whether a rig built for `built` can draw `next` by `apply` alone. */
export const sameBuild = (built: BuildKnobs, next: BuildKnobs): boolean => BUILD_KNOBS.every((k) => built[k] === next[k]);

/** The parts of one home sphere that the pose moves. */
interface HomeBody {
  readonly group: THREE.Group;
  readonly petals: THREE.Group[];
  readonly knee1: THREE.Group | null;
  readonly knee2: THREE.Group | null;
  readonly nestSeams: THREE.Mesh | null;
}

export function buildSphere(params: BuildKnobs): SphereRig {
  const d = dims();
  const mats = materials();
  const scene = new THREE.Scene();
  scene.name = 'sphere-layer';
  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 1000);
  const parts: THREE.Mesh[] = [];
  const add = (parent: THREE.Object3D, m: THREE.Mesh): THREE.Mesh => {
    parent.add(m);
    parts.push(m);
    return m;
  };

  // -- lights ---------------------------------------------------------------------------------------------------------------
  const key = new THREE.DirectionalLight('#fff0dc', 3.6);
  key.name = 'key';
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  const fill = new THREE.DirectionalLight('#9fb6d8', 0.3);
  const rim = new THREE.DirectionalLight('#8fc4ff', 1.8);
  const sky = new THREE.HemisphereLight('#33465f', '#0d0a08', 0.25);
  const keyDir = new THREE.Vector3(-0.86, 0.48, 0.2).normalize();
  fill.position.set(0.7, -0.1, 0.6);
  rim.position.set(0.9, 0.25, -0.7);
  scene.add(key, key.target, fill, rim, sky);
  const wellLight = new THREE.PointLight('#ffb46a', 0, 20, 2);
  wellLight.name = 'well-light';

  // -- the home sphere ------------------------------------------------------------------------------------------------------
  /**
   * One home sphere: its skin, and unless `nest` is false its nest (socket, well, cradle, glow, lit seams, four petals, the rails).
   * `prefix` names the parts: '' for the home sphere (the names the control pack's legend knows), 'second-' for the second one.
   */
  const buildHome = (prefix: '' | 'second-', group: THREE.Group, tone: ToneOf, nest: boolean): HomeBody => {
    const n = (name: string): string => `${prefix}${name}`;
    if (!nest) {
      add(group, mesh(wholeSkinArrays(d, tone), mats.skin, n('skin'), { receive: true }));
      return { group, petals: [], knee1: null, knee2: null, nestSeams: null };
    }
    const h = homeArrays(d, tone);
    add(group, mesh(h.skin, mats.skin, prefix ? n('skin') : 'home-skin', { receive: true }));
    add(group, mesh(h.socket, mats.under, n('nest-socket'), { receive: true }));
    add(group, mesh(h.well, mats.well, n('nest-well'), { receive: true }));
    add(group, mesh(h.cradle, mats.mast, n('nest-cradle'), { cast: true, receive: true }));
    add(group, mesh(h.glow, mats.glow, n('nest-glow')));
    const nestSeams = add(group, mesh(h.nestSeams, mats.glow, n('nest-seams')));
    const petals = h.petals.map((p, i) => {
      const g = posed(n(`petal-${i}`));
      add(g, mesh(p.outer, mats.skin, n(`petal-${i}-skin`), { cast: true, receive: true }));
      add(g, mesh(p.under, mats.under, n(`petal-${i}-under`), { cast: true, receive: true }));
      add(g, mesh(p.hinge, mats.hinge, n(`petal-${i}-hinge`)));
      group.add(g);
      return g;
    });
    const r = railArrays(d);
    add(group, mesh(r.fixed, mats.mast, n('rail-sleeves'), { cast: true }));
    const knee1 = posed(n('rail-knee1'));
    add(knee1, mesh(r.knee1, mats.ring, n('rail-knee1'), { cast: true }));
    const knee2 = posed(n('rail-knee2'));
    add(knee2, mesh(r.knee2, mats.mast, n('rail-knee2'), { cast: true }));
    add(knee2, mesh(r.sled, mats.mast, n('sled'), { cast: true }));
    group.add(knee1, knee2);
    return { group, petals, knee1, knee2, nestSeams };
  };
  /** The nest of one home sphere at a mechanism: petals turned, rails out, the lit seams only while it is shut. */
  const poseHome = (b: HomeBody, m: Mechanism): void => {
    b.petals.forEach((g, i) => setTurn(g, m.petals[i] as Turn));
    if (b.knee1) setSlide(b.knee1, m.railExt / 2);
    if (b.knee2) setSlide(b.knee2, m.railExt);
    if (b.nestSeams) b.nestSeams.visible = m.seamsLit;
  };

  let home: HomeBody | null = null;
  if (params.subject !== 'capsule') {
    const group = new THREE.Group();
    group.name = 'home';
    home = buildHome('', group, toneOf(params.tone, params.seed, 'home'), true);
    wellLight.position.set(N0[0] * (d.cDock + d.cr), N0[1] * (d.cDock + d.cr), N0[2] * (d.cDock + d.cr));
    group.add(wellLight);
    scene.add(group);
  }

  // -- the capsule ----------------------------------------------------------------------------------------------------------
  let ball: THREE.Group | null = null;
  let hatch: THREE.Group | null = null;
  let halo: THREE.Mesh | null = null;
  if (params.subject !== 'city') {
    ball = new THREE.Group();
    ball.name = 'capsule';
    const c = capsuleArrays(d, toneOf(params.tone, params.seed, 'capsule'));
    add(ball, mesh(c.skin, mats.ballSkin, 'capsule-skin', { cast: true, receive: true }));
    add(ball, mesh(c.inner, mats.inner, 'capsule-inner'));
    add(ball, mesh(c.seams, mats.seam, 'capsule-seams'));
    add(ball, mesh(c.hatchBottom, mats.ballSkin, 'capsule-hatch-bottom', { cast: true, receive: true }));
    add(ball, mesh(c.hatchBottomBack, mats.inner, 'capsule-hatch-bottom-back'));
    add(ball, mesh(c.rims, mats.under, 'capsule-hatch-rims'));
    hatch = posed('capsule-hatch');
    add(hatch, mesh(c.hatchTop, mats.ballSkin, 'capsule-hatch-top', { cast: true, receive: true }));
    add(hatch, mesh(c.hatchTopBack, mats.inner, 'capsule-hatch-top-back', { cast: true }));
    ball.add(hatch);
    halo = new THREE.Mesh(new THREE.SphereGeometry(d.cr * HALO_PER_R, 48, 24), mats.halo);
    halo.name = 'capsule-halo';
    halo.renderOrder = 1;
    ball.add(halo);
    parts.push(halo);
    scene.add(ball);
  }

  // -- the second sphere: built last, so the parts above keep their order and their ids -------------------------------------
  let second: HomeBody | null = null;
  if (params.second && params.subject !== 'capsule') {
    second = buildHome('second-', posed('second'), toneOf(params.tone, params.seed, 'second'), params.secondNest);
    scene.add(second.group);
  }

  let triangles = 0;
  for (const m of parts) triangles += (m.geometry.index?.count ?? 0) / 3;

  const rig: SphereRig = {
    scene, camera, materials: mats, built: builtFrom(params), triangles,
    apply(pose, aspect) {
      const m = pose.mech;
      if (home) poseHome(home, m);
      wellLight.intensity = WELL_LIGHT_CD * m.open;
      if (second && pose.second) {
        const sp = pose.second;
        second.group.matrix.compose(tmpV.set(...sp.centre), tmpQ.set(...sp.quat), tmpS.setScalar(sp.scale));
        second.group.matrixWorldNeedsUpdate = true;
        poseHome(second, sp.mech);
      }
      if (ball && pose.ball) {
        ball.position.set(...pose.ball.centre);
        ball.quaternion.set(...pose.ball.quat);
        if (hatch) setTurn(hatch, m.hatchTurn);
      }
      mats.ballSkin.emissiveIntensity = 1.4 * pose.heat;
      mats.seam.emissiveIntensity = 3 * Math.max(pose.charge, pose.heat);
      (mats.halo.uniforms.opacity as { value: number }).value = 0.9 * pose.heat;
      if (halo) halo.visible = pose.heat > 0;

      const cam = pose.camera;
      camera.position.set(...cam.position);
      camera.up.set(...cam.up);
      camera.fov = cam.fovDeg;
      camera.near = cam.near;
      camera.far = cam.far;
      camera.aspect = aspect;
      camera.lookAt(...cam.target);
      camera.updateProjectionMatrix();

      // The key light and its shadow box follow what the camera looks at, so the shadow is as sharp as its map allows there.
      const [tx, ty, tz] = cam.target;
      const span = pose.subject === 'capsule' ? d.cr * 2 : Math.max(10, d.nestW * 1.6);
      key.target.position.set(tx, ty, tz);
      key.position.set(tx + keyDir.x * 60, ty + keyDir.y * 60, tz + keyDir.z * 60);
      const sc = key.shadow.camera;
      sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span;
      sc.near = 1; sc.far = 60 + 2 * d.R + span;
      sc.updateProjectionMatrix();
      scene.updateMatrixWorld(true);
    },
    setSkin(texture) {
      for (const mat of [mats.skin, mats.ballSkin]) {
        mat.map = texture;
        mat.color.set(texture ? '#ffffff' : BARE_SKIN);
        mat.needsUpdate = true;
      }
    },
    geometryHash() {
      const hashed: Record<string, Numeric> = {};
      for (const m of parts) {
        const g = m.geometry;
        for (const [name, attr] of Object.entries(g.attributes)) hashed[`${m.name}/${name}`] = attr.array as Float32Array;
        if (g.index) hashed[`${m.name}/index`] = Uint32Array.from(g.index.array as ArrayLike<number>);
        hashed[`${m.name}/world`] = Float32Array.from(m.matrixWorld.elements);
        hashed[`${m.name}/visible`] = Uint32Array.of(m.visible && (m.parent?.visible ?? true) ? 1 : 0);
      }
      return geometryHash(hashed);
    },
    dispose() {
      for (const m of parts) m.geometry.dispose();
      for (const mat of Object.values(mats)) (mat as THREE.Material).dispose();
    },
  };
  return rig;
}

/** The background a frame is cleared to: a colour, or fully transparent. */
export function clearOf(bg: string): { color: string; alpha: number } {
  return bg ? { color: bg, alpha: 1 } : { color: '#000000', alpha: 0 };
}
