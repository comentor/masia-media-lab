import { chromium } from 'playwright';

/** Set by CI's test job: with it, a test that cannot run here fails the run instead of skipping itself. */
export const REQUIRE_RENDER = 'MML_REQUIRE_RENDER';

/**
 * What stops the control-pack tests from running on this machine, or null when nothing does. Unlike the export chapter's
 * render tests these need no ffmpeg — the pack writes its own PNGs and composes its contact sheet in the page — so the one
 * question is whether a headless Chromium starts.
 */
export async function whyNoControl(): Promise<string | null> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
  } catch (err) {
    return `Chromium does not start (${(err instanceof Error ? err.message : String(err)).split('\n')[0]})`;
  }
  return null;
}

/**
 * Whether the control-pack tests can run. On a machine with no browser (`why` says so) they skip, so the rest of the suite
 * still runs there. With MML_REQUIRE_RENDER set, which CI does, that is an error instead: a green run has to mean the pack
 * was measured against the geometry, not that the tests which measure it were skipped.
 */
export function controlReady(why: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (why === null) return true;
  if (env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the control-pack tests may not skip, but ${why}.`);
  return false;
}
