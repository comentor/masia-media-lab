import type { Artifact, FlightKeys } from '@masia-media-lab/spec';
import { num } from './params.ts';
import type { GenInput, Resolved } from './types.ts';

/**
 * The `city` generator: a 3D city flown by a camera, drawn by a separate package. This file is the player's side of that seam
 * and imports no 3D code. It says what it needs (`CityWorld`: a prepared flight that returns an image for a second of the
 * flight), the host hands one in (`FilmPlayer.create({ city })`, see `../city.ts` for the one that loads the city package),
 * and `Assets` prepares it before the first `renderAt`, so drawing stays synchronous. Without a world the layer draws the
 * placeholder card and the player reports it, as it does for a missing picture.
 */

/** What a `city` layer says about its flight: the generator's params, defaults filled in. */
export interface CityFlight {
  readonly seed: number;
  readonly flightS: number;
  readonly holdS: number;
  readonly gronoS: number;
  readonly nodeS: number;
  readonly finalS: number;
  /** The `src` of the camera path artifact the layer's `path` param names, flown in place of the zoom-out; absent: the zoom-out. */
  readonly pathSrc?: string;
}

/** One flight prepared at a pixel size. */
export interface CityShot {
  /**
   * The flight at second `flightS` as an image, valid until the next `frame` call of any shot: the caller copies it at once.
   * Same second, same pixels, whatever was asked before.
   */
  frame(flightS: number): CanvasImageSource;
}

/** The 3D side. `shot` throws when it cannot draw here (no WebGL): the player then reports the layer as missing. */
export interface CityWorld {
  /** `flight.path`: the keys of the layer's camera path, read by the player from `pathSrc`. */
  shot(flight: CityFlight & { readonly path?: FlightKeys }, width: number, height: number): CityShot;
}

/** How a host hands the world in: a function, so the 3D code is fetched only for a film that has a city layer. */
export type CityWorldLoader = () => Promise<CityWorld>;

/** The flight of a city layer; `artifacts`: its scene's, where the `path` param finds its camera path (none given: no path). */
export function cityFlightOf(p: Resolved, artifacts?: readonly Artifact[]): CityFlight {
  const flight = { seed: num(p, 'seed'), flightS: num(p, 'flightS'), holdS: num(p, 'holdS'), gronoS: num(p, 'gronoS'), nodeS: num(p, 'nodeS'), finalS: num(p, 'finalS') };
  const id = typeof p.path === 'string' ? p.path : '';
  const art = id === '' ? undefined : artifacts?.find((a) => a.id === id);
  return art ? { ...flight, pathSrc: art.src } : flight;
}

/** Two layers with the same key share one prepared flight. */
export const cityKey = (f: CityFlight): string => [f.seed, f.flightS, f.holdS, f.gronoS, f.nodeS, f.finalS].join('/') + (f.pathSrc !== undefined ? `|${f.pathSrc}` : '');

/**
 * Layer-local time (plus `timeOffsetMs`) is the flight second. The image fills the frame exactly: no overscan, because the
 * flight is framed for the frame, so a film camera that pans or zooms out shows the edge of the layer.
 */
export function drawCity({ ctx, area, p, tMs, env, artifacts }: GenInput): false | void {
  const shot = env?.cityShot?.(cityFlightOf(p, artifacts));
  if (!shot) return false;
  ctx.drawImage(shot.frame(tMs / 1000), 0, 0, area.w, area.h);
}
