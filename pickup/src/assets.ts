/**
 * Loading the images of a frame: every param that names an image, a texture or a sprite pack is looked up in the artifact
 * list and fetched once. The data artifacts (words, gags, strips, sprites) are bundled with the code (`FILM_DATA`).
 */
import artifactsJson from '../artifacts.json';
import { FILM_DATA, type PickupData } from './data.ts';
import type { ImageLike, PickupAssets } from './draw.ts';
import { artifactParams, type PickupParams } from './params.ts';

export interface ArtifactEntry {
  id: string;
  kind: string;
  title: string;
  /** path relative to `spec/examples` of the monorepo */
  src: string;
  sha256?: string;
  bytes?: number;
  note?: string;
}

/** The scene's artifacts (images, packs, data files, the engine and the wheel). */
export const PICKUP_ARTIFACTS: readonly ArtifactEntry[] = artifactsJson as ArtifactEntry[];

/** `src` of an artifact as a path inside this package (`media/car.webp`). */
export const packagePath = (src: string): string => src.replace(/^(\.\.\/)+pickup\//, '');

const PIXEL_KINDS = new Set(['image', 'texture', 'sprite-pack']);

/** Artifact ids of every image the params name, without repeats. */
export function imageIds(p: PickupParams): string[] {
  const q = p as unknown as Record<string, unknown>;
  const ids = new Set<string>();
  for (const [name, kinds] of Object.entries(artifactParams())) {
    if (!kinds.some((k) => PIXEL_KINDS.has(k))) continue;
    const v = q[name];
    if (typeof v === 'string' && v) ids.add(v);
  }
  return [...ids];
}

export interface LoadOptions {
  /** URL of an artifact; default: its package path relative to the page */
  url?: (a: ArtifactEntry) => string;
  /** default: fetch + createImageBitmap */
  loadImage?: (url: string) => Promise<ImageLike>;
  artifacts?: readonly ArtifactEntry[];
  data?: PickupData;
  makeCanvas?: PickupAssets['makeCanvas'];
}

async function fetchBitmap(url: string): Promise<ImageLike> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`pickup: ${url}: HTTP ${res.status}`);
  return createImageBitmap(await res.blob());
}

/** Fetch every image the params name. An id missing from the artifact list is an error. */
export async function loadPickupAssets(p: PickupParams, opts: LoadOptions = {}): Promise<PickupAssets> {
  const list = opts.artifacts ?? PICKUP_ARTIFACTS;
  const url = opts.url ?? ((a: ArtifactEntry) => packagePath(a.src));
  const load = opts.loadImage ?? fetchBitmap;
  const byId = new Map(list.map((a) => [a.id, a]));
  const images: PickupAssets['images'] = {};
  await Promise.all(
    imageIds(p).map(async (id) => {
      const a = byId.get(id);
      if (!a) throw new Error(`pickup: no artifact "${id}"`);
      images[id] = await load(url(a));
    }),
  );
  const out: PickupAssets = { images, frames: (opts.data ?? FILM_DATA).sprites.frames };
  if (opts.makeCanvas) out.makeCanvas = opts.makeCanvas;
  return out;
}
