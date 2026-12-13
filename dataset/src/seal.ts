/**
 * The hash chain of a dataset folder: every file of a clip is listed with its sha256 in the clip's `meta.json`, every
 * `meta.json` is hashed into its line of `manifest.jsonl`, and the data card states the sha256 of `manifest.jsonl`. One
 * number on the card therefore pins every byte, and `verify` walks the chain back down.
 *
 * Sealing reads the files from disk, so it hashes what was written, not what the generator meant to write. The tests use
 * `resealDataset` to sign a deliberately damaged folder again, so they can show that `verify` catches the damage by
 * geometry and not merely by a hash.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { renderDataCard } from './datacard.ts';

export const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

export interface FileEntry {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** One line of `manifest.jsonl`. */
export interface ManifestLine {
  readonly clip: string;
  readonly world: string;
  readonly index: number;
  readonly datasetSeed: number;
  readonly worldSeed: number;
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly shot: string;
  readonly subject: string;
  /** Total bytes of the clip's files, `meta.json` included. */
  readonly bytes: number;
  readonly meta: string;
  readonly metaSha256: string;
  /** sha256 over the clip's file list ("path sha256" lines, sorted by path), as `meta.json` states it. */
  readonly contentHash: string;
}

/** Every file under `dir`, as forward-slash paths relative to it, sorted. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

export const contentHashOf = (files: readonly FileEntry[]): string => sha256(files.map((f) => `${f.path} ${f.sha256}`).join('\n'));

const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

/**
 * Hash every file of a clip except `meta.json`, write `meta.json` as `meta` plus the file list and the content hash, and
 * return the clip's manifest line. `summary` holds the line's descriptive fields.
 */
export function sealClip(root: string, clip: string, meta: Record<string, unknown>, summary: Omit<ManifestLine, 'clip' | 'bytes' | 'meta' | 'metaSha256' | 'contentHash'>): ManifestLine {
  const dir = join(root, clip);
  const files: FileEntry[] = listFiles(dir)
    .filter((p) => p !== 'meta.json')
    .map((p) => {
      const bytes = readFileSync(join(dir, p));
      return { path: p, bytes: bytes.length, sha256: sha256(bytes) };
    });
  const contentHash = contentHashOf(files);
  const metaBytes = Buffer.from(json({ ...meta, files, contentHash }));
  writeFileSync(join(dir, 'meta.json'), metaBytes);
  return {
    clip, ...summary,
    bytes: files.reduce((n, f) => n + f.bytes, 0) + metaBytes.length,
    meta: `${clip}/meta.json`, metaSha256: sha256(metaBytes), contentHash,
  };
}

/** Write `manifest.jsonl` and the data card from the lines; returns the manifest's sha256. */
export function writeIndex(root: string, lines: readonly ManifestLine[], browser: string): string {
  const manifest = Buffer.from(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  writeFileSync(join(root, 'manifest.jsonl'), manifest);
  const manifestSha256 = sha256(manifest);
  writeFileSync(join(root, 'DATACARD.md'), renderDataCard(root, lines, { browser, manifestSha256 }));
  return manifestSha256;
}

export function readManifest(root: string): ManifestLine[] {
  return readFileSync(join(root, 'manifest.jsonl'), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as ManifestLine);
}

/** Seal every clip again from the files on disk and rewrite the manifest and the card: what a forger would do. */
export function resealDataset(root: string): void {
  const lines = readManifest(root);
  let browser = '';
  const fresh = lines.map((line) => {
    const meta = JSON.parse(readFileSync(join(root, line.meta), 'utf8')) as Record<string, unknown> & { render?: { browser?: string } };
    browser = meta.render?.browser ?? browser;
    const { files: _files, contentHash: _hash, ...rest } = meta;
    const { clip, bytes: _b, meta: _m, metaSha256: _s, contentHash: _c, ...summary } = line;
    return sealClip(root, clip, rest, summary);
  });
  writeIndex(root, fresh, browser);
}
