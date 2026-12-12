import { chromium } from 'playwright';
import { CHROMIUM_ARGS } from '../src/browser.ts';
import { ffmpegAvailable, run } from '../src/ffmpeg.ts';

/** Set by CI's test job: with it, a render test that cannot run here fails the run instead of skipping itself. */
export const REQUIRE_RENDER = 'MML_REQUIRE_RENDER';

/**
 * What stops the render tests from running on this machine, or null when nothing does: ffmpeg and ffprobe on the PATH (with
 * the `encoders` the test uses) and a Chromium that starts.
 */
export async function whyNoRender(encoders: readonly string[] = []): Promise<string | null> {
  if (!(await ffmpegAvailable())) return 'ffmpeg and ffprobe are not both on the PATH';
  if (encoders.length > 0) {
    const listed = await run('ffmpeg', ['-hide_banner', '-encoders']);
    const missing = encoders.filter((name) => !listed.stdout.includes(name));
    if (missing.length > 0) return `this ffmpeg has no ${missing.join(' or ')} encoder`;
  }
  try {
    const browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
    await browser.close();
  } catch (err) {
    return `Chromium does not start (${(err instanceof Error ? err.message : String(err)).split('\n')[0]})`;
  }
  return null;
}

/**
 * Whether a render test can run. On a machine that has no ffmpeg or no browser (`why` says what is missing) the tests skip, so
 * the rest of the suite still runs there. With MML_REQUIRE_RENDER set, which CI does, that is an error instead: a green run
 * has to mean that the determinism claim was measured, not that the tests which measure it were skipped.
 */
export function renderReady(why: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (why === null) return true;
  if (env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the render tests may not skip, but ${why}.`);
  return false;
}
