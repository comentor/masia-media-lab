/**
 * A browser for the page tests: the Chromium Playwright installs, else the system Edge or Chrome. Without one a page test skips,
 * unless MML_REQUIRE_RENDER is set (CI sets it), which turns a missing browser into a failure.
 */
import { chromium, type Browser } from 'playwright-core';

export const REQUIRE_RENDER = 'MML_REQUIRE_RENDER';

/** The browsers tried, in order: Playwright's own Chromium, then the system Edge, then the system Chrome. */
const CHANNELS = [undefined, 'msedge', 'chrome'] as const;

/**
 * A browser, or why none starts here. `args`: Chromium flags (a page that draws WebGL wants software GL's). `ownOnly`: Playwright's
 * Chromium alone, as the island and city viewers' own browser tests take it: a page that draws the 3D world all the time in
 * software GL is slow enough in a system Edge on a shared Windows runner to hold its clicks for 30 s and to starve the other
 * page tests running beside it.
 */
export async function launch(args: readonly string[] = [], ownOnly = false): Promise<Browser | string> {
  const tried: string[] = [];
  for (const channel of ownOnly ? CHANNELS.slice(0, 1) : CHANNELS) {
    try {
      return await chromium.launch({ ...(channel ? { channel } : {}), args: [...args] });
    } catch (err) {
      tried.push(`${channel ?? 'playwright chromium'}: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`);
    }
  }
  return tried.join('; ');
}
