import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import { FFMPEG } from '../src/control.ts';

/** Set by CI's test job: with it, a test that cannot run here fails the run instead of skipping itself. */
export const REQUIRE_RENDER = 'MML_REQUIRE_RENDER';

/**
 * What stops the tests that render a pack and encode a film from running on this machine, or null when nothing does: an ffmpeg with
 * libx264 on the PATH (or at $FFMPEG) and a Chromium that starts.
 */
export async function whyNoPipeline(): Promise<string | null> {
  const listed = spawnSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  if (listed.error || listed.status !== 0) return 'ffmpeg is not on the PATH';
  if (!listed.stdout.includes('libx264')) return 'this ffmpeg has no libx264 encoder';
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
  } catch (err) {
    return `Chromium does not start (${(err instanceof Error ? err.message : String(err)).split('\n')[0]})`;
  }
  return null;
}

/**
 * Whether the pipeline tests can run. On a machine with no ffmpeg or no browser (`why` says which) they skip, so the rest of the
 * suite still runs there. With MML_REQUIRE_RENDER set, which CI does, that is an error instead: a green run has to mean the pipeline
 * was measured against a real pack, not that the tests which measure it were skipped.
 */
export function pipelineReady(why: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (why === null) return true;
  if (env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the pipeline tests may not skip, but ${why}.`);
  return false;
}
