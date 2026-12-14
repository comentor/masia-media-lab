/**
 * `GET /lab-assets/<package>/<sha12>-<name>`: a large asset a workspace package lists in its `assets.json` (the blender package's
 * assets module holds the schema and the fetch), served from the lab's asset cache, so a viewer the editor serves reads a 50 MB
 * model from the disk and not from the network.
 *
 * - In the cache (`pnpm assets:fetch` puts it there): 200, the file with its length, so the page can show how far it has read.
 * - Not yet: the server fetches it into the cache once (checking every byte against the manifest's sha256) and answers 202
 *   `{ state: 'fetching', loaded, total }` until it is there; the page asks again.
 * - The fetch failed (offline, a wrong file): 502 `{ state: 'failed', error }`, once; the next request tries again.
 * - A key no manifest lists: 404. Nothing outside the cache is ever read.
 */
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { assetKey, cachedAssetPath, defaultCacheDir, fetchAsset, readManifest, type Asset } from '@masia-media-lab/blender/assets';
import { pipeFile } from '@masia-media-lab/player/node';
import { workspaceDirs } from './viewers';

export const LAB_ASSETS_PATH = '/lab-assets/';

export interface LabAssetsOptions {
  /** The lab's root, whose workspace packages' `assets.json` list the assets. */
  repo: string;
  /** The asset cache (default: the lab's, `MML_ASSETS_CACHE` or `<lab>/.cache/assets`). */
  cacheDir?: string;
  /** Who downloads a missing asset (default: fetch); a test hands in its own. */
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

interface Job {
  loaded: number;
  total: number;
  error?: string;
}

/** Every asset the workspace's packages list, by key; a manifest that does not parse is said once and left out. */
async function listedAssets(repo: string, log: (line: string) => void): Promise<Map<string, Asset>> {
  const out = new Map<string, Asset>();
  for (const dir of workspaceDirs(repo)) {
    const file = join(dir, 'assets.json');
    if (!existsSync(file)) continue;
    try {
      for (const a of await readManifest(file)) out.set(assetKey(a), a);
    } catch (err) {
      log(`lab-assets: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}

/** The `/lab-assets/` handler: `rest` is the path after it. */
export function labAssets(opts: LabAssetsOptions): (res: ServerResponse, rest: string) => Promise<void> {
  const cacheDir = opts.cacheDir ?? defaultCacheDir();
  const log = opts.log ?? (() => {});
  let assets: Promise<Map<string, Asset>> | null = null;
  const jobs = new Map<string, Job>();
  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  };
  return async (res, rest) => {
    let key: string;
    try {
      key = decodeURIComponent(rest);
    } catch {
      res.writeHead(400).end('Bad path');
      return;
    }
    assets ??= listedAssets(opts.repo, log);
    const a = (await assets).get(key);
    if (!a) {
      res.writeHead(404).end('No package lists this asset');
      return;
    }
    const job = jobs.get(key);
    if (job?.error !== undefined) {
      jobs.delete(key);
      json(res, 502, { state: 'failed', error: job.error });
      return;
    }
    if (job) {
      json(res, 202, { state: 'fetching', loaded: job.loaded, total: job.total });
      return;
    }
    const file = cachedAssetPath(a, cacheDir);
    // fetchAsset only ever renames a file into the cache after checking its sha256: the right size is the right file
    const info = await stat(file).catch(() => null);
    if (info?.isFile() && info.size === a.bytes) {
      res.writeHead(200, { 'content-type': key.endsWith('.glb') ? 'model/gltf-binary' : 'application/octet-stream', 'content-length': info.size, 'cache-control': 'no-store' });
      pipeFile(file, res);
      return;
    }
    const started: Job = { loaded: 0, total: a.bytes };
    jobs.set(key, started);
    log(`lab-assets: fetching ${a.id} (${a.bytes} bytes) into ${cacheDir}`);
    fetchAsset(a, {
      cacheDir,
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
      progress: (loaded, total) => Object.assign(started, { loaded, total }),
    }).then(
      () => {
        jobs.delete(key);
        log(`lab-assets: ${a.id} is in the cache`);
      },
      (err: unknown) => {
        started.error = err instanceof Error ? err.message : String(err);
        log(`lab-assets: ${started.error}`);
      },
    );
    json(res, 202, { state: 'fetching', loaded: 0, total: a.bytes });
  };
}
