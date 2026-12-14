/**
 * Film time. Scene order -> absolute time is derived in `@masia-media-lab/spec` (`sceneSpans`, `resolveTime`, `totalDurationMs`):
 *
 *   start(i + 1) = start(i) + durMs(i) + pauseMs(i)        parked scenes are skipped
 *
 * `resolveTime(spec, t)` says which scene owns instant t, the scene-local time (held on the scene's last millisecond
 * through its pause), and, while a scene's `transitionIn` runs, the outgoing scene and its held last frame. The player
 * and the exporter both read it, so what the editor shows is what the file contains.
 */
import type { Layer, Scene } from '@masia-media-lab/spec';

export { resolveTime, sceneSpans, totalDurationMs, type ResolvedTime, type SceneSpan } from '@masia-media-lab/spec';

/**
 * Is a layer on screen at scene-local time `localMs`? The window is [startMs, endMs). During the scene's pause the
 * local time is held on the last millisecond, so a layer that runs to the end of the scene stays on screen through the
 * pause and through the transition that follows it, with no special case.
 */
export function layerVisible(layer: Pick<Layer, 'startMs' | 'endMs' | 'parked'>, _scene: Pick<Scene, 'durMs'>, localMs: number): boolean {
  return !layer.parked && localMs >= layer.startMs && localMs < layer.endMs;
}
