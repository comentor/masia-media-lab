/**
 * Large assets live outside git: a package lists them in `<package>/assets.json` and `assets:fetch` puts them in a cache that git
 * ignores, checking every byte against its sha256.
 *
 * A file is published at `https://media.masia.to/lab/<package>/<first 12 hex of its sha256>-<name>`, so a new version of a file is a
 * new URL and a cached copy can never be stale. Until a file is on the bucket, `MML_ASSETS_DIR` points at a local folder laid out
 * like the bucket (`<dir>/lab/<package>/<sha12>-<name>`) and the fetch copies from there instead of the network.
 *
 * Small files (up to about 1 MB each, 15 MB a package) stay in git and are not listed here.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const ASSET_BASE_URL = 'https://media.masia.to/lab/';

export const assetSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'an id: lower case letters, digits and dashes'),
    url: z.string().startsWith(ASSET_BASE_URL, `an asset is published under ${ASSET_BASE_URL}`),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, '64 lower-case hex digits'),
    bytes: z.number().int().positive(),
    license: z.string().min(1),
    source: z.string().min(1),
    note: z.string(),
  })
  .strict()
  .superRefine((a, ctx) => {
    const rest = a.url.slice(ASSET_BASE_URL.length);
    const m = /^([a-z0-9-]+)\/([0-9a-f]{12})-([A-Za-z0-9._-]+)$/.exec(rest);
    if (!m) ctx.addIssue({ code: 'custom', path: ['url'], message: `the url must be ${ASSET_BASE_URL}<package>/<sha12>-<name>` });
    else if (m[2] !== a.sha256.slice(0, 12)) ctx.addIssue({ code: 'custom', path: ['url'], message: `the url names ${m[2]} but the file's sha256 starts ${a.sha256.slice(0, 12)}` });
  });

export const assetsManifestSchema = z.array(assetSchema).superRefine((list, ctx) => {
  const seen = new Set<string>();
  list.forEach((a, i) => {
    if (seen.has(a.id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `the id ${a.id} is listed twice` });
    seen.add(a.id);
  });
});

export type Asset = z.infer<typeof assetSchema>;

/** The part of the URL after the base: `<package>/<sha12>-<name>`, also the file's path under `MML_ASSETS_DIR/lab/`. */
export function assetKey(a: Asset): string {
  return a.url.slice(ASSET_BASE_URL.length);
}

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The lab's root: the nearest folder up from here with a pnpm-workspace.yaml. */
export function repoRoot(from = PACKAGE_DIR): string {
  let d = from;
  for (;;) {
    if (existsSync(join(d, 'pnpm-workspace.yaml'))) return d;
    const up = dirname(d);
    if (up === d) return from;
    d = up;
  }
}

export function defaultCacheDir(env = process.env): string {
  return env.MML_ASSETS_CACHE ? resolve(env.MML_ASSETS_CACHE) : join(repoRoot(), '.cache', 'assets');
}

export async function readManifest(file = join(PACKAGE_DIR, 'assets.json')): Promise<Asset[]> {
  const raw = JSON.parse(await readFile(file, 'utf8')) as unknown;
  const r = assetsManifestSchema.safeParse(raw);
  if (!r.success) throw new Error(`${file}: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}

export async function sha256File(file: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest('hex');
}

export interface FetchOptions {
  cacheDir?: string;
  /** A folder laid out like the bucket (`<dir>/lab/<package>/<sha12>-<name>`); default `MML_ASSETS_DIR`. */
  localDir?: string;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  /** Bytes written so far of a download, and the size the manifest gives (a copy from MML_ASSETS_DIR reports once, at the end). */
  progress?: (loaded: number, total: number) => void;
}

/** Find a cached asset's path without reading it (no hash check): what a server answers from before it checks the bytes once. */
export function cachedAssetPath(a: Asset, cacheDir = defaultCacheDir()): string {
  return join(cacheDir, ...assetKey(a).split('/'));
}

/** Make sure the asset is in the cache with the right bytes; returns its path. Throws on any mismatch, leaving no bad copy. */
export async function fetchAsset(a: Asset, opts: FetchOptions = {}): Promise<string> {
  const cacheDir = opts.cacheDir ?? defaultCacheDir();
  const localDir = opts.localDir ?? process.env.MML_ASSETS_DIR;
  const log = opts.log ?? (() => {});
  const key = assetKey(a);
  const dest = cachedAssetPath(a, cacheDir);
  if (existsSync(dest)) {
    if ((await stat(dest)).size === a.bytes && (await sha256File(dest)) === a.sha256) {
      log(`ok      ${a.id} (cached)`);
      return dest;
    }
    log(`stale   ${a.id}: the cached copy does not match, fetching again`);
    await rm(dest, { force: true });
  }
  await mkdir(dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  await rm(tmp, { force: true });
  let from: string;
  if (localDir) {
    const src = join(resolve(localDir), 'lab', ...key.split('/'));
    if (!existsSync(src)) throw new Error(`${a.id}: MML_ASSETS_DIR is set but ${src} is not there`);
    await copyFile(src, tmp);
    opts.progress?.((await stat(tmp)).size, a.bytes);
    from = src;
  } else {
    let res: Response;
    try {
      res = await (opts.fetchImpl ?? fetch)(a.url);
    } catch (err) {
      // fetch's own "fetch failed" says nothing: its cause (no route, no name, refused) is the reason
      const cause = err instanceof Error && err.cause instanceof Error ? `: ${err.cause.message}` : '';
      throw new Error(`${a.id}: GET ${a.url} failed (${err instanceof Error ? err.message : String(err)}${cause})`);
    }
    if (!res.ok) throw new Error(`${a.id}: GET ${a.url} answered ${res.status}`);
    // written as it arrives, so a caller can show how far a 50 MB download is
    const out = await open(tmp, 'w');
    let loaded = 0;
    try {
      if (res.body) {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          await out.write(chunk);
          loaded += chunk.byteLength;
          opts.progress?.(loaded, a.bytes);
        }
      }
    } catch (err) {
      await out.close();
      await rm(tmp, { force: true });
      throw new Error(`${a.id}: the download from ${a.url} broke off after ${loaded} bytes (${err instanceof Error ? err.message : String(err)})`);
    }
    await out.close();
    from = a.url;
  }
  const size = (await stat(tmp)).size;
  const sha = await sha256File(tmp);
  if (size !== a.bytes || sha !== a.sha256) {
    await rm(tmp, { force: true });
    throw new Error(`${a.id}: ${from} has ${size} bytes, sha256 ${sha}; assets.json expects ${a.bytes} bytes, sha256 ${a.sha256}`);
  }
  await rename(tmp, dest);
  log(`fetched ${a.id} from ${from}`);
  return dest;
}

export async function fetchAll(assets: Asset[], opts: FetchOptions = {}): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const a of assets) out.set(a.id, await fetchAsset(a, opts));
  return out;
}
