import { chromium } from 'playwright';

/** Set by CI's test job: with it, a test that cannot run here fails the run instead of skipping itself. */
export const REQUIRE_RENDER = 'MML_REQUIRE_RENDER';

/** Whether a headless Chromium starts here. Without one the generator tests skip, unless MML_REQUIRE_RENDER is set. */
export async function renderReady(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch (err) {
    const why = `Chromium does not start (${(err instanceof Error ? err.message : String(err)).split('\n')[0]})`;
    if (env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the generator tests may not skip, but ${why}.`);
    return false;
  }
}
