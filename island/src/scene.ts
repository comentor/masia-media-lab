/**
 * What an `island` layer shows at a layer second, as a pure function of its params and the time: the second of the flight. The
 * camera at that second is the flight's own (`islandFlight(...).cameraAt`), which needs the built world; `viewer/film.ts` draws it.
 */
import { ISLAND_FLIGHT } from "./flight.ts";
import type { IslandParams } from "./params.ts";

/** The flight second at layer second `layerS`: `startS + layerS * speed`, held at 0 and at the end of the flight. */
export function flightSecond(p: Pick<IslandParams, "startS" | "speed">, layerS: number, seconds: number = ISLAND_FLIGHT.seconds): number {
  const t = p.startS + Math.max(0, layerS) * p.speed;
  return Math.min(Math.max(t, 0), seconds);
}

/** The layer second at which the flight reaches its end (the camera holds from then on). */
export function flightEndsAt(p: Pick<IslandParams, "startS" | "speed">, seconds: number = ISLAND_FLIGHT.seconds): number {
  return Math.max(0, (seconds - p.startS) / p.speed);
}
