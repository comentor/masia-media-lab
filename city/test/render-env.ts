import { chromium } from 'playwright';
import { SOFTWARE_GL } from '../src/gl-flags.mjs';

/** Set by CI's test job: with it, a render test that cannot run here fails the run instead of skipping itself. */
export const REQUIRE_RENDER = 'MML_REQUIRE_RENDER';

/** What stops the browser tests from running here (a Chromium that does not start), or null when nothing does. */
export async function whyNoBrowser(): Promise<string | null> {
  try {
    const browser = await chromium.launch({ args: SOFTWARE_GL });
    await browser.close();
  } catch (err) {
    return `Chromium does not start (${(err instanceof Error ? err.message : String(err)).split('\n')[0]})`;
  }
  return null;
}

/**
 * Whether a browser test can run: the same rule as the export's render tests (export/test/render-env.ts). Without a Chromium
 * the test skips, so a clone without one still runs the rest; with MML_REQUIRE_RENDER set, which CI does, that is an error.
 */
export function renderReady(why: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (why === null) return true;
  if (env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the browser tests may not skip, but ${why}.`);
  return false;
}
