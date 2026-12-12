import { ensurePlayerBuild } from '../src/build.ts';

/**
 * Build the capture page once, before any test file starts. The files that render run in parallel workers, and on a
 * fresh checkout each of them finds no build and builds into the same folder at the same time: one build empties the
 * folder while another worker's page is loading its script from it, and that page never defines its API.
 */
export default async function setup(): Promise<void> {
  await ensurePlayerBuild();
}
