import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sha256 } from './hash.ts';
import type { Artifact } from './types.ts';

/** Thrown when bytes on disk no longer hash to the name they are stored under. */
export class CacheCorrupt extends Error {
  constructor(sha: string) {
    super(`cache object ${sha} does not match its hash`);
    this.name = 'CacheCorrupt';
  }
}

async function writeAtomic(file: string, data: Uint8Array | string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

/**
 * Content-addressed store: `objects/<aa>/<rest>` holds bytes under the sha256 of those bytes, `jobs/<key>.json` maps a job
 * key (model + prompt + params + seed + input hashes) to the outputs it produced. A job whose key is in the index never
 * reaches a provider again.
 */
export class ContentCache {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }

  private objectPath(sha: string): string {
    return join(this.dir, 'objects', sha.slice(0, 2), sha.slice(2));
  }

  async has(sha: string): Promise<boolean> {
    try {
      return (await stat(this.objectPath(sha))).isFile();
    } catch {
      return false;
    }
  }

  async put(name: string, data: Uint8Array): Promise<Artifact> {
    const sha = sha256(data);
    if (!(await this.has(sha))) await writeAtomic(this.objectPath(sha), data);
    return { name, sha256: sha, bytes: data.byteLength };
  }

  async get(sha: string): Promise<Uint8Array> {
    const data = new Uint8Array(await readFile(this.objectPath(sha)));
    if (sha256(data) !== sha) throw new CacheCorrupt(sha);
    return data;
  }

  async lookup(key: string): Promise<Artifact[] | null> {
    let outputs: Artifact[];
    try {
      outputs = JSON.parse(await readFile(join(this.dir, 'jobs', `${key}.json`), 'utf8')) as Artifact[];
    } catch {
      return null;
    }
    for (const o of outputs) if (!(await this.has(o.sha256))) return null; // an object was pruned: treat as a miss
    return outputs;
  }

  async record(key: string, outputs: Artifact[]): Promise<void> {
    await writeAtomic(join(this.dir, 'jobs', `${key}.json`), JSON.stringify(outputs));
  }

  /** Test helper and `--force`: forget one job so it runs again. */
  async forget(key: string): Promise<void> {
    await rm(join(this.dir, 'jobs', `${key}.json`), { force: true });
  }
}
