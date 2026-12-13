/**
 * The three geometry signals, drawn from the SAME objects as beauty and in ONE pass.
 *
 * Nothing is rebuilt and no second scene exists: each mesh keeps its geometry, its instance matrices and its draw order,
 * and only its MATERIAL is swapped for one that writes numbers instead of a colour. Side, polygon offset and depth state
 * are copied across, so the pass rasterises the pixels the beauty pass did.
 *
 * Why one pass and not three: three materials mean three vertex shaders, and three compiled vertex shaders do not have to
 * agree on the last bit of a clip coordinate. Measured, they did not: on a 640x360 frame one pixel of a hoop one pixel
 * wide was covered in the id pass and not in the depth pass. Depth, normal and id are therefore three outputs of one
 * fragment shader, into a render target with three attachments, which makes "one pixel describes one surface" a property
 * of the draw instead of a hope. There is no multisampling anywhere near it, and the numbers are read back as floats: no
 * colour space, no tone mapping, no antialiasing. Quantisation happens once, afterwards, against `pack.ts`.
 *
 * The vertex shader is three's own chunks (`project_vertex`, `defaultnormal_vertex`), so instancing, back faces and the
 * normal matrix come along for free; the flat-shading branch is `normal_fragment_begin`'s, which is what the beauty
 * materials shade with.
 */
import * as THREE from 'three';
import { ID_OF_OBJECT, NOT_SOLID } from './pack';

const PASS_VERT = /* glsl */ `
  #include <common>
  out vec3 vViewPosition;
  out vec3 vPassNormal;
  void main() {
    #include <begin_vertex>
    #include <beginnormal_vertex>
    #include <defaultnormal_vertex>
    #include <project_vertex>
    vViewPosition = -mvPosition.xyz;
    vPassNormal = transformedNormal;
  }`;

const PASS_FRAG = /* glsl */ `
  precision highp float;
  uniform float uId;
  in vec3 vViewPosition;
  in vec3 vPassNormal;
  layout(location = 0) out vec4 gDepth;
  layout(location = 1) out vec4 gNormal;
  layout(location = 2) out vec4 gId;
  void main() {
    #ifdef PACK_FLAT
      // normal_fragment_begin's flat branch: the face normal from the screen-space change of the view position. On a
      // primitive one pixel wide the two derivatives can be degenerate, and then the only normal left is the vertex one.
      vec3 fn = cross(dFdx(vViewPosition), dFdy(vViewPosition));
      float fl = length(fn);
      vec3 n = (fl > 0.0 && fl < 1e30) ? fn / fl : normalize(vPassNormal);
    #else
      vec3 n = normalize(vPassNormal);
      #ifdef DOUBLE_SIDED
        n *= gl_FrontFacing ? 1.0 : -1.0;
      #endif
    #endif
    // Eye-space depth from the rasteriser's own 1/w: gl_FragCoord.w is 1 / w_clip and w_clip is -z_eye, so this IS the
    // depth in metres, taken from the value the rasteriser itself interpolated for this sample.
    float z = 1.0 / gl_FragCoord.w;
    // A primitive one pixel wide can defeat that interpolation. Measured: the top tip of a hoop 3302 m long seen nearly
    // end-on, at (41, 346) of frame 9 at 640x360, came back with 1/w negative - a point behind the camera inside a
    // triangle that lies wholly in front of it. There is no honest depth for such a fragment, so the pack drops it and
    // lets whatever stands behind it win the pixel, rather than writing an id over a depth that is not a measurement.
    if (!(z > 0.0)) discard;
    gDepth = vec4(z, 0.0, 0.0, 1.0);
    gNormal = vec4(n, 1.0);
    gId = vec4(uId, 0.0, 0.0, 1.0);
  }`;

export const DEPTH_ATTACHMENT = 0;
export const NORMAL_ATTACHMENT = 1;
export const ID_ATTACHMENT = 2;

export interface PassBuffers {
  /** RGBA floats as read back, bottom row first (`readPixels` order). R holds the value, A is 1 where something was drawn. */
  readonly depth: Float32Array;
  readonly normals: Float32Array;
  readonly ids: Float32Array;
}

export interface Passes {
  /** Draw the signals for whatever the camera currently sees. The buffers are reused between frames. */
  readonly render: () => PassBuffers;
  readonly dispose: () => void;
  /** Id of every solid object, by name, as it was classified: the pack's manifest records it. */
  readonly classified: Readonly<Record<string, number>>;
}

export interface Classification {
  /** Every mesh that gets an id, with the id its pixels carry. */
  readonly solids: readonly { readonly object: THREE.Mesh; readonly id: number }[];
  /** Drawn in beauty, hidden in the pass. */
  readonly hidden: readonly THREE.Object3D[];
  readonly ids: Readonly<Record<string, number>>;
}

/** The two tables that sort a scene's drawables, by `object.name`: the ids of the solid ones and the names that are not solid. */
export interface IdTables {
  readonly idOfObject: Readonly<Record<string, number>>;
  readonly notSolid: readonly string[];
  /** Where the tables live, named in the error for a drawable that is in neither. */
  readonly home: string;
}

/** The city's tables (`pack.ts`); another scene brings its own and hands them to `classify`. */
export const CITY_ID_TABLES: IdTables = { idOfObject: ID_OF_OBJECT, notSolid: NOT_SOLID, home: 'pack.ts' };

/**
 * Sort everything the scene draws into "has an id" and "is not solid". Needs no GL, so a test can hold the whole scene to
 * it: a drawable in neither table is an error, not a default, and geometry added later cannot fall out of the pack quietly.
 */
export function classify(scene: THREE.Scene, tables: IdTables = CITY_ID_TABLES): Classification {
  const solids: { object: THREE.Mesh; id: number }[] = [];
  const hidden: THREE.Object3D[] = [];
  const ids: Record<string, number> = {};
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line)) return;
    if (tables.notSolid.includes(o.name)) { hidden.push(o); return; }
    const id = tables.idOfObject[o.name];
    if (id === undefined) {
      throw new Error(`passes: the scene draws "${o.name || '(unnamed)'}", which is in neither the id table nor the not-solid list; classify it in ${tables.home}`);
    }
    if (!(o instanceof THREE.Mesh)) throw new Error(`passes: "${o.name}" carries an id but is not a mesh`);
    solids.push({ object: o, id });
    ids[o.name] = id;
  });
  for (const name of tables.notSolid) {
    if (!hidden.some((o) => o.name === name)) throw new Error(`passes: the scene has no object named "${name}", which the not-solid list names`);
  }
  return { solids, hidden, ids };
}

/** Copy the state that decides which fragment wins, so the pass cannot z-fight differently from beauty. */
function matchRasterState(from: THREE.Material, to: THREE.Material): void {
  to.side = from.side;
  to.depthTest = from.depthTest;
  to.depthWrite = from.depthWrite;
  to.polygonOffset = from.polygonOffset;
  to.polygonOffsetFactor = from.polygonOffsetFactor;
  to.polygonOffsetUnits = from.polygonOffsetUnits;
  to.toneMapped = false;
}

const firstMaterial = (m: THREE.Material | THREE.Material[]): THREE.Material => (Array.isArray(m) ? (m[0] as THREE.Material) : m);

export function makePasses(
  renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, width: number, height: number,
  classification: Classification = classify(scene),
): Passes {
  if (!renderer.capabilities.isWebGL2) throw new Error('passes: the geometry pass needs WebGL2 (float render targets and three attachments)');
  const { solids: classes, hidden, ids: classified } = classification;
  const solids = classes.map(({ object, id }) => {
    const beauty = object.material;
    const src = firstMaterial(beauty);
    const flat = (src as THREE.MeshStandardMaterial).flatShading === true;
    const pass = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PASS_VERT,
      fragmentShader: PASS_FRAG,
      uniforms: { uId: { value: id } },
      // Flat where beauty is flat: the pack has to describe the normals the picture was actually shaded with.
      defines: flat ? { PACK_FLAT: '' } : {},
    });
    matchRasterState(src, pass);
    return { object, beauty, pass };
  });

  const target = new THREE.WebGLRenderTarget(width, height, {
    count: 3, type: THREE.FloatType, format: THREE.RGBAFormat, samples: 0, depthBuffer: true, stencilBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, colorSpace: THREE.NoColorSpace,
  });
  const buffers: PassBuffers = {
    depth: new Float32Array(width * height * 4),
    normals: new Float32Array(width * height * 4),
    ids: new Float32Array(width * height * 4),
  };

  const render = (): PassBuffers => {
    const clearColor = new THREE.Color();
    renderer.getClearColor(clearColor);
    const clearAlpha = renderer.getClearAlpha();
    // A scene background overrides the clear colour, and with it the zero the attachments need: it would paint the sky as covered.
    const background = scene.background;
    scene.background = null;
    for (const o of hidden) o.visible = false;
    for (const s of solids) s.object.material = s.pass;
    // Cleared to zero: depth 0 means no geometry, id 0 means sky, and alpha stays 0 where nothing was drawn.
    renderer.setClearColor(0x000000, 0);
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, buffers.depth, undefined, DEPTH_ATTACHMENT);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, buffers.normals, undefined, NORMAL_ATTACHMENT);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, buffers.ids, undefined, ID_ATTACHMENT);
    } finally {
      renderer.setRenderTarget(null);
      for (const s of solids) s.object.material = s.beauty;
      for (const o of hidden) o.visible = true;
      scene.background = background;
      renderer.setClearColor(clearColor, clearAlpha);
    }
    return buffers;
  };

  const dispose = (): void => {
    for (const s of solids) s.pass.dispose();
    target.dispose();
  };

  return { render, dispose, classified };
}
