/**
 * The city as a layer of a film: the one entry a film player loads (lazily, `import('@masia-media-lab/city/world')`) when a spec
 * has a `city` layer. It adds no scene of its own. `shot` builds the bake's own stage (`buildStage`) for a seed and a flight, and
 * `frame` draws it with the bake's own renderer settings (`frameTarget`, `drawAt`), so a frame here is the bake's frame for the
 * same camera: the film player only copies the canvas into its own frame.
 *
 * Nothing here knows the film packages. The shapes below are what the player's port asks for, matched by structure.
 */
import type { FlightKeys } from '@masia-media-lab/spec';
import type { BufferGeometry, InstancedMesh, Material, Object3D } from 'three';
import { MINI_FLIGHT, type FlightVariant } from './flight';
import { buildStage, drawAt, drawCamera, frameTarget, type FrameTarget, type Stage } from './frame';
import { pathCameras } from './path';

/**
 * The miniature's flight, which a bare film layer reproduces: the table of the film spec's `city` generator has the same defaults.
 * It is the short four-rung flight (sphere, grono, node, city) under the first law (`flight.ts`), which keeps the frames of a layer as they were; the
 * longer flights (`ZOOMOUT_FLIGHT`, `SHORT_FLIGHT`, the film's law) are not reachable from a film's `city` layer, whose spec allows at most 20 s and has no field for the other rungs.
 */
export { MINI_FLIGHT };

/** What a film's `city` layer says about its flight: the city's seed, and the timing of the fly-out in seconds. */
export interface CityFlight {
  readonly seed: number;
  /** Length of the whole flight; after it the camera holds its last view. */
  readonly flightS: number;
  /** Hold on the first view before the zoom out begins. */
  readonly holdS: number;
  /** The camera nearly parks for this long at the family (grono) and at the node. */
  readonly gronoS: number;
  readonly nodeS: number;
  /** From arrival on the last view to the end of the flight. */
  readonly finalS: number;
  /** A camera path to fly in place of the zoom-out (the keys the layer's `path` param names); the stage is still the seed's. */
  readonly path?: FlightKeys;
}

/** The flight's timing as the city's own variant: the five seconds of a layer, the rest (the four rungs, the framing, the law) the miniature's. */
export function variantOf(f: CityFlight): FlightVariant {
  return { ...MINI_FLIGHT, seconds: f.flightS, holdS: f.holdS, beatS: { grono: f.gronoS, node: f.nodeS }, finalS: f.finalS };
}

/** One prepared flight at one size. */
export interface CityShot {
  /**
   * The flight at second `flightS`, drawn: a canvas that holds only until the next `frame` call of any shot (copy it at once).
   * Same second, same pixels, in any order.
   */
  frame(flightS: number): HTMLCanvasElement;
}

export interface CityWorld {
  /** Build the stage and the renderer for this flight at `width` x `height` pixels. Throws when WebGL is not there. */
  shot(flight: CityFlight, width: number, height: number): CityShot;
}

/**
 * Stages kept for a re-render of the same flight (an editor builds a new player for every edit, and building a stage is the slow
 * part of a first frame). A film with more distinct flights than this evicts the oldest while its shot is still in use: see
 * `disposeStage` for what that costs.
 */
const KEEP_STAGES = 3;
const stages = new Map<string, Stage>();

const stageKey = (f: CityFlight): string => [f.seed, f.flightS, f.holdS, f.gronoS, f.nodeS, f.finalS].join('/');

/**
 * Release what a stage put on the GPU: geometries, materials, and the per-instance buffers of every instanced mesh (the matrices
 * and colours of all the spheres, which `geometry.dispose()` does not free). The renderer outlives the stage, so they would stay.
 *
 * A shot does not tell when it is done with its stage, so an evicted stage may still be held by a shot that draws again. That
 * works: three.js uploads a disposed geometry, instance buffer and program again at the next draw. The export package has a test
 * for it: a film of four flights (one more than `KEEP_STAGES`) disposes its first stage while it loads and draws it afterwards,
 * and its frames are equal to those of a film of that flight alone.
 */
function disposeStage(stage: Stage): void {
  stage.view.scene.traverse((o) => {
    const { geometry, material } = o as Object3D & { geometry?: BufferGeometry; material?: Material | Material[] };
    if ((o as Partial<InstancedMesh>).isInstancedMesh) (o as InstancedMesh).dispose();
    geometry?.dispose();
    for (const m of Array.isArray(material) ? material : material ? [material] : []) m.dispose();
  });
}

function stageOf(f: CityFlight): Stage {
  const key = stageKey(f);
  const kept = stages.get(key);
  if (kept) {
    stages.delete(key);
    stages.set(key, kept);
    return kept;
  }
  const stage = buildStage(f.seed, variantOf(f));
  stages.set(key, stage);
  for (const [oldKey, old] of stages) {
    if (stages.size <= KEEP_STAGES) break;
    stages.delete(oldKey);
    disposeStage(old);
  }
  return stage;
}

/** One renderer for every shot: a WebGL context is a scarce thing, and a new player must not leave one behind. */
let shared: FrameTarget | null = null;

function targetOf(width: number, height: number): FrameTarget {
  if (shared && shared.width === width && shared.height === height) return shared;
  if (shared) {
    shared.renderer.dispose();
    shared.renderer.forceContextLoss();
  }
  shared = frameTarget(document.createElement('canvas'), width, height);
  return shared;
}

export const cityWorld: CityWorld = {
  shot(flight, width, height) {
    const stage = stageOf(flight);
    // One frame now, while the player prepares, so that every frame it draws afterwards is a steady one. The first draw of a stage
    // compiles its shaders and makes three's own helper objects, and three takes their UUIDs from Math.random (four reads a UUID):
    // the film export's tripwire counted 8 reads on a first frame and refused it. A UUID reaches no pixel, but a frame must read no
    // unseeded randomness, and the frame that does it once is the first one. (Any second would do: every draw repaints everything.)
    drawAt(targetOf(width, height), stage, 0);
    const camAt = flight.path ? pathCameras(stage.path, flight.path) : null;
    return {
      frame(flightS) {
        const target = targetOf(width, height);
        if (camAt) drawCamera(target, stage, camAt(flightS), flightS);
        else drawAt(target, stage, flightS);
        return target.renderer.domElement as HTMLCanvasElement;
      },
    };
  },
};
