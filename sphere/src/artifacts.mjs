// The package's artifacts (`artifacts.json`): what a film scene that uses the sphere carries. Every `src` is a path from the film
// file, as the film spec wants it; the film is `spec/examples/lore-12.json`, so a file of this package is `../../sphere/<path>`.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The folder of the film file every `src` is relative to. */
export const FILM_DIR = resolve(PKG_ROOT, '../spec/examples');
export const ARTIFACTS_FILE = resolve(PKG_ROOT, 'artifacts.json');

export const isUrl = (src) => /^[a-z][a-z0-9+.-]*:\/\//i.test(src);

export function readArtifacts(file = ARTIFACTS_FILE) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function writeArtifacts(list, file = ARTIFACTS_FILE) {
  writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
}

/** The file of an artifact on disk, or null for a URL. */
export function artifactPath(a) {
  return isUrl(a.src) ? null : resolve(FILM_DIR, a.src);
}

/** A path on disk as a `src`: relative to the film file, forward slashes. */
export function srcOf(path) {
  return relative(FILM_DIR, path).split(sep).join('/');
}

/** The file of a skin, by artifact id. */
export function skinFile(id, list = readArtifacts()) {
  const a = list.find((x) => x.id === id);
  if (!a) throw new Error(`sphere: no artifact "${id}" in artifacts.json (have: ${list.map((x) => x.id).join(', ')})`);
  if (a.kind !== 'texture') throw new Error(`sphere: artifact "${id}" is a ${a.kind}, not a texture`);
  const path = artifactPath(a);
  if (!path) throw new Error(`sphere: skin "${id}" is a URL (${a.src}); the render reads skins from disk`);
  return path;
}

/** sha256 and size of bytes. */
export function digest(bytes) {
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
}

/** Put `a` in the list in place of the artifact with its id (or at the end); returns a new list. */
export function upsertArtifact(list, a) {
  const at = list.findIndex((x) => x.id === a.id);
  return at < 0 ? [...list, a] : list.map((x, i) => (i === at ? a : x));
}
