/**
 * Where the footage's sidecar comes from: a git-ignored cache first, the network second, nothing third.
 *
 * The sidecar is 35 KB and its URL is dated (`...2026-11-21c`), so a cached copy never goes stale. The video itself is not
 * downloaded: the host answers byte-range requests with `Access-Control-Allow-Origin: *`, so the page streams a rung of it
 * (540p, 720p or 1080p: the one the screen and network take, `pictureRung`) and fetches only the parts the playhead needs. The
 * film's layers name the rung picked here (540p unless MML_FOOTAGE_RUNG says otherwise). Offline, the page shows the stills
 * (see `withStills`).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CUE_URL, CUT_NAME, DEFAULT_RUNG, FOOTAGE_RUNGS, parseCue, wordCount, type Cue, type FootageRung } from './footage';
import type { DemoName } from './config';

/** The demos that have a cut to put under them. */
export const FOOTAGE_DEMOS: readonly DemoName[] = ['lore-12'];

export interface Footage {
  cue: Cue;
  rung: FootageRung;
  /** Where the sidecar came from this time. */
  origin: 'cache' | 'network';
}

export interface FootageOptions {
  /** Folder of the git-ignored cache. */
  cacheDir: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  /** One line per step; the default is silence (tests), main.ts prints them. */
  log?: (line: string) => void;
}

/** The sidecar: from the cache when it is there, else from the network (and cached). null when neither works. */
export async function loadCue(opts: FootageOptions): Promise<{ cue: Cue; origin: Footage['origin'] } | null> {
  const file = join(opts.cacheDir, `${CUT_NAME}.json`);
  try {
    return { cue: parseCue(JSON.parse(await readFile(file, 'utf8'))), origin: 'cache' };
  } catch {
    // not cached, or damaged: fetch it again
  }
  try {
    opts.log?.(`Footage: fetching the cut's word cues (35 KB) from ${new URL(CUE_URL).host} ...`);
    const res = await (opts.fetchFn ?? fetch)(CUE_URL, { signal: AbortSignal.timeout(opts.timeoutMs ?? 8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const cue = parseCue(await res.json());
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(cue)}\n`);
    return { cue, origin: 'network' };
  } catch (err) {
    opts.log?.(`Footage: the cut's word cues are not reachable (${err instanceof Error ? err.message : String(err)}); using the stills.`);
    return null;
  }
}

/** MML_FOOTAGE=off turns the footage off; MML_FOOTAGE_RUNG picks the rung the film's layers name: 540p (default), 720p or 1080p. */
export function footageChoice(env: NodeJS.ProcessEnv): { on: boolean; rung: FootageRung } {
  const rung = env['MML_FOOTAGE_RUNG'] ?? DEFAULT_RUNG;
  if (!(FOOTAGE_RUNGS as readonly string[]).includes(rung)) throw new Error(`Unknown MML_FOOTAGE_RUNG "${rung}". Available: ${FOOTAGE_RUNGS.join(', ')}.`);
  return { on: env['MML_FOOTAGE'] !== 'off', rung: rung as FootageRung };
}

/** The footage for a demo, or null: no cut for this demo, switched off, or unreachable and uncached. */
export async function resolveFootage(demo: DemoName, env: NodeJS.ProcessEnv, opts: FootageOptions): Promise<Footage | null> {
  const choice = footageChoice(env);
  if (!choice.on || !FOOTAGE_DEMOS.includes(demo)) return null;
  const loaded = await loadCue(opts);
  if (!loaded) return null;
  opts.log?.(`Footage: the published cut, ${loaded.cue.pages.length} scenes and ${wordCount(loaded.cue)} word cues (${loaded.origin === 'cache' ? 'cached' : 'fetched'}); the film names the ${choice.rung} file, the page streams the picture its screen takes (Quality, under the picture).`);
  return { cue: loaded.cue, rung: choice.rung, origin: loaded.origin };
}
