/**
 * The three.js scene of the miniature, built from the arrays of `buildCity`. Nothing here needs a GL context until
 * `renderer.render`, so the tests can build it in node and count what it holds.
 *
 * What is drawn, back to front: a sky gradient and stars that follow the eye, two aurora curtains over the poles, the
 * membrane (a fresnel shell seen from outside), the skin with its lit panels, 846 nodes (three discs each), the avenues and
 * hoops between them, one blob per far grono, the homes of the five nodes drawn in detail, and the Masia sphere with its
 * ember. Light: one key, one rim, one fill, no point light; ACES tone mapping at exposure 1.85.
 *
 * That is the default look. `buildScene(city, 'vacuum')` builds the same bodies, with the same geometry and instances, lit by one
 * Sun and nothing else, with no sky, stars, aurora or membrane drawn (they stay in the scene, hidden, because the passes classify
 * them) and with the materials of `vacuum.ts` instead of the painted ones. Only the beauty pass depends on the look.
 */
import * as THREE from 'three';
import type { City, Instances } from './city';
import type { FlightCamera } from './flight';
import { DEFAULT_LOOK, type Look } from './look.mjs';
import { NOT_SOLID } from './pack';
import { K0_R, MEMBRANE_R, RENDER } from './params';
import {
  INSTANCED_PARTS, panelTone, SHADOW_MAP_SIZE, shadowFit, SINGLE_SURFACE, SUN_DIR, SUN_RADIANCE, SURFACES, VACUUM_EXPOSURE, type InstancedPart,
} from './vacuum';
import { vacuumInstances, vacuumMaterial } from './vacuum-material';

/** The ember is a glowing cap on the Masia sphere, facing the first camera and a little down. */
const EMBER_AXIS = new THREE.Vector3(0.55, -0.7, 0.45).normalize();
const EMBER_ANGLE = 0.62;

export interface CityScene {
  readonly look: Look;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** Everything that must follow the eye (sky, stars). */
  readonly followers: readonly THREE.Object3D[];
  readonly uniforms: { readonly time: { value: number } };
  /** Place the camera on a flight sample and advance the shader clock to `t` seconds. */
  readonly update: (cam: FlightCamera, t: number) => void;
  /** What was added, by name: the tests check it against the generator's counts. */
  readonly stats: { readonly instances: Readonly<Record<string, number>>; readonly triangles: number };
}

/** 0xRRGGBB (sRGB) to a linear colour, which is what three.js shades with. */
const linear = (hex: number): THREE.Color => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);

function instanced(geometry: THREE.BufferGeometry, material: THREE.Material, data: Instances, name: string): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, data.count));
  mesh.name = name;
  mesh.count = data.count;
  (mesh.instanceMatrix.array as Float32Array).set(data.matrices);
  mesh.instanceMatrix.needsUpdate = true;
  for (let i = 0; i < data.count; i += 1) mesh.setColorAt(i, linear(data.colors[i] as number));
  // The instances span 100 km; the bounding sphere of one unit mesh says nothing about them.
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Whether the control pack describes a body's normals as flat. It is a fact about the pack and not about the look: the passes draw
 * the default look's shading rule (flat where the default look is flat) under every look, so that depth, normals and ids are the
 * same pictures whichever way beauty is lit. `passes.ts` reads it from `userData.packFlat`.
 */
const FLAT_IN_PACK: ReadonlySet<string> = new Set(['skin', 'masia-sphere', 'discs', 'avenues', 'gatePads', 'blobs', 'homesLit', 'homesDark']);
const tagged = <T extends THREE.Object3D>(o: T): T => { o.userData.packFlat = FLAT_IN_PACK.has(o.name); return o; };

/** The lit panels are drawn over the skin; the offset keeps them in front of it, in every look and in the passes. */
const OVER_SKIN = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 } as const;

function painted(positions: Float32Array, colors: Float32Array | null, material: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (colors) {
    // The generator stores sRGB 0..1; vertex colours are shaded as linear.
    const lin = new Float32Array(colors.length);
    const c = new THREE.Color();
    for (let i = 0; i < colors.length; i += 3) {
      c.setRGB(colors[i] as number, colors[i + 1] as number, colors[i + 2] as number, THREE.SRGBColorSpace);
      lin[i] = c.r; lin[i + 1] = c.g; lin[i + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(lin, 3));
  }
  g.computeVertexNormals(); // non-indexed: one normal per face, so the panels read as flat scutes
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  return mesh;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const SKY_FRAG = /* glsl */ `
  varying vec3 vDir;
  void main() {
    float h = vDir.y * 0.5 + 0.5;
    vec3 low = vec3(0.045, 0.030, 0.105);
    vec3 high = vec3(0.095, 0.060, 0.215);
    float haze = smoothstep(0.35, 0.0, abs(vDir.y)) * 0.35;
    vec3 c = mix(low, high, smoothstep(0.0, 1.0, h)) + vec3(0.06, 0.03, 0.10) * haze;
    gl_FragColor = vec4(c, 1.0);
  }`;

const MEMBRANE_VERT = /* glsl */ `
  varying vec3 vN; varying vec3 vV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
const MEMBRANE_FRAG = /* glsl */ `
  varying vec3 vN; varying vec3 vV;
  void main() {
    float f = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), 3.2);
    vec3 c = mix(vec3(0.38, 0.55, 0.95), vec3(0.62, 0.95, 0.85), f);
    gl_FragColor = vec4(c, 0.04 + 0.5 * f);
  }`;

const AURORA_VERT = /* glsl */ `
  varying vec2 vUv; varying float vAngle;
  void main() {
    vUv = uv;
    vAngle = atan(position.z, position.x);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const AURORA_FRAG = /* glsl */ `
  uniform float uTime; uniform float uPhase;
  varying vec2 vUv; varying float vAngle;
  void main() {
    // v runs from the sphere (0) to the free edge (1); the curtain is brightest low and fades away from the sphere.
    float v = vUv.y;
    float rays = 0.55 + 0.45 * sin(vAngle * 41.0 + uPhase + sin(vAngle * 7.0 + uTime * 0.35) * 2.2);
    float sweep = 0.6 + 0.4 * sin(vAngle * 3.0 - uTime * 0.18 + uPhase);
    float fade = pow(1.0 - v, 1.6) * smoothstep(0.0, 0.06, v);
    vec3 mint = vec3(0.25, 0.95, 0.62);
    vec3 violet = vec3(0.62, 0.32, 0.95);
    vec3 c = mix(mint, violet, smoothstep(0.25, 1.0, v));
    gl_FragColor = vec4(c * rays * sweep, fade * rays * 0.85);
  }`;

const EMBER_VERT = /* glsl */ `
  varying vec3 vP;
  void main() {
    vP = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const EMBER_FRAG = /* glsl */ `
  uniform vec3 uAxis; uniform float uCos;
  varying vec3 vP;
  void main() {
    float c = dot(normalize(vP), uAxis);
    float core = smoothstep(uCos, 1.0, c);
    vec3 edge = vec3(0.55, 0.16, 0.03);
    vec3 mid = vec3(0.95, 0.38, 0.05);
    vec3 hot = vec3(1.0, 0.82, 0.35);
    vec3 col = mix(edge, mid, smoothstep(0.0, 0.55, core));
    col = mix(col, hot, smoothstep(0.55, 1.0, core));
    gl_FragColor = vec4(col, 1.0);
  }`;

export function buildScene(city: City, look: Look = DEFAULT_LOOK): CityScene {
  const vacuum = look === 'vacuum';
  const scene = new THREE.Scene();
  const uniforms = { time: { value: 0 } };
  const followers: THREE.Object3D[] = [];
  let sun: THREE.DirectionalLight | null = null;
  const instances: Record<string, number> = {};
  let triangles = 0;
  const count = (g: THREE.BufferGeometry): number => (g.index ? g.index.count : (g.getAttribute('position') as THREE.BufferAttribute).count) / 3;

  // lights ---------------------------------------------------------------------------------------------------------------------
  if (vacuum) {
    // One light, white, parallel rays from a fixed direction in the world. A child of the scene, never of the camera.
    sun = new THREE.DirectionalLight(0xffffff, SUN_RADIANCE * Math.PI);
    sun.name = 'sun';
    sun.position.set(...SUN_DIR).multiplyScalar(1000);
    sun.castShadow = true;
    sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    sun.shadow.bias = 0;
    sun.shadow.radius = 1;
    scene.add(sun, sun.target);
  } else {
    const key = new THREE.DirectionalLight(0xfff0dc, RENDER.key * Math.PI);
    key.position.set(...RENDER.keyDir).multiplyScalar(1000);
    const rim = new THREE.DirectionalLight(0x9db8ff, RENDER.rim * Math.PI);
    rim.position.set(0.9, 0.25, -0.75).multiplyScalar(1000);
    const fill = new THREE.HemisphereLight(0xb7c4ff, 0x2a2140, RENDER.fill * Math.PI);
    scene.add(key, rim, fill);
  }

  // sky -------------------------------------------------------------------------------------------------------------------------
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthTest: false, depthWrite: false, toneMapped: false }),
  );
  sky.name = 'sky';
  sky.renderOrder = -20;
  sky.frustumCulled = false;
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(city.parts.stars, 3));
  const starSizes = new Float32Array(city.parts.stars.length / 3);
  for (let i = 0; i < starSizes.length; i += 1) starSizes[i] = 1 + ((i * 2654435761) % 1000) / 1000 * 2.2; // fixed by index, not random
  starGeometry.setAttribute('size', new THREE.BufferAttribute(starSizes, 1));
  const stars = new THREE.Points(
    starGeometry,
    new THREE.ShaderMaterial({
      vertexShader: 'attribute float size; void main(){ gl_PointSize = size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.15, length(d)); if (a < 0.35) discard; gl_FragColor = vec4(vec3(0.92, 0.94, 1.0) * a, 1.0); }',
      depthTest: false, depthWrite: false, toneMapped: false,
    }),
  );
  stars.name = 'stars';
  stars.renderOrder = -19;
  stars.frustumCulled = false;
  scene.add(sky, stars);
  followers.push(sky, stars);

  // aurora curtains over both poles ---------------------------------------------------------------------------------------------
  const curtainHeight = MEMBRANE_R * 0.7;
  for (const sign of [1, -1] as const) {
    const g = new THREE.CylinderGeometry(MEMBRANE_R * 0.62, MEMBRANE_R * 0.40, curtainHeight, 160, 1, true);
    const m = new THREE.ShaderMaterial({
      vertexShader: AURORA_VERT, fragmentShader: AURORA_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, toneMapped: false,
      uniforms: { uTime: uniforms.time, uPhase: { value: sign > 0 ? 0 : 2.1 } },
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.name = sign > 0 ? 'aurora-north' : 'aurora-south';
    mesh.position.y = sign * (MEMBRANE_R * 0.86 + curtainHeight / 2);
    mesh.rotation.x = sign > 0 ? 0 : Math.PI; // the narrow end sits on the sphere at both poles, the wide end flares away
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    scene.add(mesh);
  }

  // membrane ----------------------------------------------------------------------------------------------------------------------
  const membrane = new THREE.Mesh(
    new THREE.SphereGeometry(MEMBRANE_R, 96, 48),
    new THREE.ShaderMaterial({ vertexShader: MEMBRANE_VERT, fragmentShader: MEMBRANE_FRAG, transparent: true, depthWrite: false, toneMapped: false }),
  );
  membrane.name = 'membrane';
  membrane.renderOrder = 6;
  membrane.frustumCulled = false;
  scene.add(membrane);
  // The vacuum has no sky, no stars, no aurora and no membrane: exactly the layers the pack calls not solid. They stay in the
  // scene (the passes classify them, and a scene without them would throw) and are simply not drawn.
  if (vacuum) for (const name of NOT_SOLID) (scene.getObjectByName(name) as THREE.Object3D).visible = false;

  // skin ---------------------------------------------------------------------------------------------------------------------------
  const skin = painted(
    city.parts.skin.positions, vacuum ? null : city.parts.skin.colors,
    vacuum
      ? vacuumMaterial({ surface: SURFACES[SINGLE_SURFACE.skin], sphereNormals: true, vertexColors: true })
      : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.02, flatShading: true }),
  );
  skin.name = 'skin';
  if (vacuum) skin.geometry.setAttribute('color', new THREE.BufferAttribute(panelTone(city.parts.skin.colors), 3));
  const litMaterial = vacuum
    ? Object.assign(vacuumMaterial({ surface: SURFACES[SINGLE_SURFACE['skin-lit']], sphereNormals: true }), OVER_SKIN)
    : new THREE.MeshBasicMaterial({ color: linear(0x6fe3c0), ...OVER_SKIN });
  const lit = painted(city.parts.skinLit.positions, null, litMaterial);
  lit.name = 'skin-lit';
  scene.add(tagged(skin), tagged(lit));
  triangles += count(skin.geometry) + count(lit.geometry);

  // nodes, avenues, hoops, gronos --------------------------------------------------------------------------------------------------
  const cyl = (radial: number, open = false): THREE.CylinderGeometry => new THREE.CylinderGeometry(1, 1, 1, radial, 1, open);
  const concrete = (roughness: number, emissive = 0x000000): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ roughness, metalness: 0.08, flatShading: true, emissive: linear(emissive) });
  const parts: [string, THREE.BufferGeometry, THREE.Material, Instances][] = [
    ['discs', cyl(40), concrete(0.8, 0x040608), city.parts.discs],
    ['avenues', cyl(10), concrete(0.7), city.parts.avenues],
    ['hoops', cyl(6), new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.2, emissive: linear(0x1a2638) }), city.parts.hoops],
    ['gatePads', cyl(24), concrete(0.9), city.parts.gatePads],
    ['blobs', new THREE.IcosahedronGeometry(1, 1), concrete(0.85, 0x07101c), city.parts.blobs],
    ['homesLit', new THREE.IcosahedronGeometry(1, 2), concrete(0.75, 0x16212b), city.parts.homesLit],
    ['homesDark', new THREE.IcosahedronGeometry(1, 2), concrete(0.9), city.parts.homesDark],
  ];
  // One material for every body of every part: what differs between bodies is read per instance.
  const perInstance = vacuum ? vacuumMaterial({ perInstance: true }) : null;
  for (const [name, geometry, material, data] of parts) {
    if (perInstance && !(INSTANCED_PARTS as readonly string[]).includes(name)) throw new Error(`scene: "${name}" has no surface mix in vacuum.ts`);
    const mesh = tagged(perInstance ? vacuumInstances(geometry, perInstance, data, name, city.seed, name as InstancedPart) : instanced(geometry, material, data, name));
    scene.add(mesh);
    instances[name] = data.count;
    triangles += count(geometry) * data.count;
  }

  // the Masia sphere and its ember ------------------------------------------------------------------------------------------------------
  const hero = painted(
    city.parts.hero.positions, vacuum ? null : city.parts.hero.colors,
    vacuum
      ? vacuumMaterial({ surface: SURFACES[SINGLE_SURFACE['masia-sphere']], sphereNormals: true, vertexColors: true })
      : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05, flatShading: true }),
  );
  hero.name = 'masia-sphere';
  if (vacuum) hero.geometry.setAttribute('color', new THREE.BufferAttribute(panelTone(city.parts.hero.colors), 3));
  hero.position.set(...city.hero.center);
  const ember = new THREE.Mesh(
    new THREE.SphereGeometry(K0_R * 1.01, 40, 12, 0, Math.PI * 2, 0, EMBER_ANGLE),
    vacuum
      ? vacuumMaterial({ surface: SURFACES[SINGLE_SURFACE.ember] })
      : new THREE.ShaderMaterial({ vertexShader: EMBER_VERT, fragmentShader: EMBER_FRAG, uniforms: { uAxis: { value: new THREE.Vector3(0, 1, 0) }, uCos: { value: Math.cos(EMBER_ANGLE) } }, toneMapped: false }),
  );
  ember.name = 'ember';
  ember.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), EMBER_AXIS);
  ember.position.copy(hero.position);
  scene.add(tagged(hero), tagged(ember));
  triangles += count(hero.geometry) + count(ember.geometry);

  // Every solid casts and receives the Sun's shadow; the sky, stars, aurora and membrane (hidden) do not take part.
  if (vacuum) for (const o of scene.children) if (o instanceof THREE.Mesh && !NOT_SOLID.includes(o.name)) { o.castShadow = true; o.receiveShadow = true; }

  // camera ----------------------------------------------------------------------------------------------------------------------------------
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.3, 40000);
  const update = (cam: FlightCamera, t: number): void => {
    camera.fov = cam.fovDeg;
    camera.near = cam.near;
    camera.far = cam.far;
    camera.position.set(...cam.position);
    camera.up.set(...cam.up);
    camera.lookAt(...cam.target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    uniforms.time.value = t;
    if (sun) {
      // The Sun's direction never changes; only the box its shadow map covers follows the view (a directional light has no place).
      const fit = shadowFit(cam.target, cam.distance);
      sun.target.position.set(...fit.centre);
      sun.position.set(...fit.position);
      const box = sun.shadow.camera;
      box.left = -fit.reach; box.right = fit.reach; box.top = fit.reach; box.bottom = -fit.reach;
      box.near = fit.near; box.far = fit.far;
      box.updateProjectionMatrix();
      sun.shadow.normalBias = fit.normalBias;
    }
    for (const f of followers) {
      f.position.copy(camera.position);
      f.scale.setScalar(cam.far * 0.45);
    }
  };

  return { look, scene, camera, followers, uniforms, update, stats: { instances, triangles } };
}

/** The renderer settings the whole look depends on; the page and the tests read them from here. */
export const TONE = { mapping: THREE.ACESFilmicToneMapping, exposure: RENDER.exposure } as const;
/** The vacuum look's: the same curve, exposed for sunlit surfaces. */
export const VACUUM_TONE = { mapping: THREE.ACESFilmicToneMapping, exposure: VACUUM_EXPOSURE } as const;
export const toneOf = (look: Look): typeof TONE | typeof VACUUM_TONE => (look === 'vacuum' ? VACUUM_TONE : TONE);
