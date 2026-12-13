/**
 * The viewer's timeline as data, taken from the flight and nothing else: one marker per beat, at the beat's middle (`at`, where
 * a click puts the playhead) and on the frame the bake renders for that beat (`frameAt`, where a click in exact-frame mode
 * goes). If the flight changes, the markers move with it.
 */
import { rungIndexAt, type FlightLaw, type FlightPath, type Rung, type RungId } from './flight';

export interface Marker {
  readonly id: RungId;
  /** The beat window and its middle, seconds. */
  readonly start: number;
  readonly end: number;
  readonly at: number;
  /** The frames the bake lands on for that window and middle. */
  readonly frameStart: number;
  readonly frameEnd: number;
  readonly frame: number;
  /** Where on a track that spans the flight, 0..1. */
  readonly x: number;
}

export function timelineMarkers(path: FlightPath): Marker[] {
  const seconds = path.variant.seconds;
  return path.beats.map((b) => ({
    id: b.id, start: b.start, end: b.end, at: b.at, frameStart: b.frameStart, frameEnd: b.frameEnd, frame: b.frameAt, x: b.at / seconds,
  }));
}

/** The frame nearest to `t` seconds, inside the flight. */
export function frameAtTime(path: FlightPath, t: number): number {
  return Math.min(path.frames - 1, Math.max(0, Math.round(t * path.variant.fps)));
}

/** Fractional rung index of an eye-to-target distance: where ln d sits between the rungs' ln D, as the flight (of this law) lays them out. */
export function rungAtDistance(rungs: readonly Rung[], distance: number, law: FlightLaw = 'film'): number {
  return rungIndexAt(rungs.map((r) => Math.log(r.distance)), Math.log(distance), law);
}

/** The rung nearest to a fractional rung index. */
export function rungName(path: FlightPath, rung: number): RungId {
  const i = Math.min(path.rungs.length - 1, Math.max(0, Math.round(rung)));
  return (path.rungs[i] as Rung).id;
}
