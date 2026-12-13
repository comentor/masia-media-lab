import type { CityWorldLoader } from './gen/city.ts';

/**
 * The one place the player's library meets the 3D code. Pass it as `city` to `FilmPlayer.create` and a film with a `city` layer
 * draws the city; leave it out and such a layer draws the placeholder card. Nothing else in `src` imports the city package, and
 * this file is not part of the `.` or `./engine` entries, so a host that never imports it never bundles it. The dynamic import
 * makes a bundler split the 3D code into a chunk that is fetched only when a film has a city layer.
 */
export const loadCityWorld: CityWorldLoader = () => import('@masia-media-lab/city/world').then((m) => m.cityWorld);
