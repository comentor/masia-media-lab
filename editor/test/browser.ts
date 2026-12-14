/**
 * A browser for the page tests: the Chromium Playwright installs, else the system Edge or Chrome. Without one a page test skips,
 * unless MML_REQUIRE_RENDER is set (CI sets it), which turns a missing browser into a failure.
 */
import { chromium, type Browser } from 'playwright-core';

export const REQUIRE_RENDER = 'MML_REQUIRE_RENDER';

/** A browser, or why none starts here. `args`: Chromium flags (a page that draws WebGL wants software GL's). */
export async function launch(args: readonly string[] = []): Promise<Browser | string> {
  const tried: string[] = [];
  for (const channel of [undefined, 'msedge', 'chrome']) {
    try {
      return await chromium.launch({ ...(channel ? { channel } : {}), args: [...args] });
    } catch (err) {
      tried.push(`${channel ?? 'playwright chromium'}: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`);
    }
  }
  return tried.join('; ');
}
