import { flightKeysFromJson, flightKeysFromSrc, type Artifact, type FlightKeys } from '@masia-media-lab/spec';
import type { EngineInput } from '../gen/engine.ts';

/** What the engine adapters share: finding a scene's artifact, fetching it, decoding a picture, a canvas to draw into. */

/** 8-bit RGBA, row by row: what a decoded picture holds (the shape the comic-flip and papyrus engines read). */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** The scene's artifact with this id; throws naming the engine when the scene has none. */
export function artifactOf(engine: string, input: EngineInput, id: string): Artifact {
  const a = input.artifacts.find((x) => x.id === id);
  if (!a) throw new Error(`${engine}: the scene has no artifact "${id}"`);
  return a;
}

async function fetchOk(engine: string, url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${engine}: ${url}: HTTP ${res.status}`);
  return res;
}

export const fetchJson = async (engine: string, url: string): Promise<unknown> => (await fetchOk(engine, url)).json();

/**
 * The camera path an artifact holds: the keys in its `data:` URL, or its file fetched (the keys form, or frames that are
 * simplified into keys). `url` resolves a relative src.
 */
export async function flightKeysOfArtifact(engine: string, artifact: Pick<Artifact, 'src'>, url: (src: string) => string): Promise<FlightKeys> {
  return flightKeysFromSrc(artifact.src) ?? flightKeysFromJson(await fetchJson(engine, url(artifact.src)));
}

/** The camera path a 3D engine layer's `path` param names, or undefined when the param is empty (the engine's own flight). */
export async function pathKeysOf(engine: string, input: EngineInput): Promise<FlightKeys | undefined> {
  const id = input.params.path;
  if (typeof id !== 'string' || id === '') return undefined;
  return flightKeysOfArtifact(engine, artifactOf(engine, input, id), input.url);
}
export const fetchBytes = async (engine: string, url: string): Promise<Uint8Array> => new Uint8Array(await (await fetchOk(engine, url)).arrayBuffer());
export const fetchBitmap = async (engine: string, url: string): Promise<ImageBitmap> => createImageBitmap(await (await fetchOk(engine, url)).blob());

export function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no 2D canvas here');
  return ctx;
}

/** A picture's pixels, unpremultiplied RGBA at its own size. */
export async function fetchRgba(engine: string, url: string): Promise<Rgba> {
  const bitmap = await fetchBitmap(engine, url);
  const canvas = makeCanvas(bitmap.width, bitmap.height);
  const ctx = context2d(canvas);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width: img.width, height: img.height, data: img.data };
}

/**
 * The inputs of a pixel engine (comic-flip, papyrus) by artifact id: pictures and textures decoded to RGBA, data files parsed as
 * JSON, models as bytes. Code (`engine`) and footage (`video`, `audio`) are not loaded.
 */
export async function pixelInputs(engine: string, input: EngineInput): Promise<{ images: Record<string, Rgba>; json: Record<string, unknown>; bytes: Record<string, Uint8Array> }> {
  const images: Record<string, Rgba> = {};
  const json: Record<string, unknown> = {};
  const bytes: Record<string, Uint8Array> = {};
  await Promise.all(
    input.artifacts.map(async (a) => {
      const url = input.url(a.src);
      if (a.kind === 'image' || a.kind === 'texture') images[a.id] = await fetchRgba(engine, url);
      else if (a.kind === 'data') json[a.id] = await fetchJson(engine, url);
      else if (a.kind === 'model') bytes[a.id] = await fetchBytes(engine, url);
    }),
  );
  return { images, json, bytes };
}

/** A canvas that shows an RGBA frame; `show` copies one in (it may be any size: the canvas follows). */
export function rgbaCanvas(): { canvas: HTMLCanvasElement; show(frame: Rgba): HTMLCanvasElement } {
  const canvas = makeCanvas(1, 1);
  const ctx = context2d(canvas);
  return {
    canvas,
    show(frame) {
      if (canvas.width !== frame.width || canvas.height !== frame.height) {
        canvas.width = frame.width;
        canvas.height = frame.height;
      }
      const data = frame.data instanceof Uint8ClampedArray ? frame.data : new Uint8ClampedArray(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
      ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, frame.width, frame.height), 0, 0);
      return canvas;
    },
  };
}
