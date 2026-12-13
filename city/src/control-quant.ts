/**
 * The page-side half of a control pack that does not depend on what the scene is: turning the three float read-backs of
 * `passes.ts` into the bytes of the three PNG samples, and handing them across to node as base64. The city's page
 * (`control-page.ts`) and any other scene's page quantise through this one function, so a pack's depth, normals and ids mean
 * the same thing wherever they were drawn.
 *
 * No three.js and no DOM beyond `btoa`: a test can run it in node.
 */
import {
  DEPTH_CODE_NONE, NORMAL_CODE_ZERO, encodeDepth, encodeNormalComponent, type PackCameraFrame, type PackIntrinsics,
} from './pack.ts';
import type { PassBuffers } from './passes.ts';

/** What a page hands to the harness for one frame, whatever scene it drew. */
export interface PackFrame {
  /** The beauty frame, as a PNG data URL. */
  readonly beauty: string;
  /** Base64 of the PNG sample bytes of each pass: depth 16-bit grey, normals 16-bit RGB, ids one byte per pixel. */
  readonly depth: string;
  readonly normals: string;
  readonly ids: string;
  readonly camera: PackCameraFrame;
  /** Covered pixels whose id came back as something between two ids. Anything that blends makes this non-zero. */
  readonly idBlend: number;
}

/** What a page tells the harness once, after it has built its scene. */
export interface PackPageInfo {
  readonly seed: number;
  readonly fps: number;
  /** Frames in the whole flight. */
  readonly frames: number;
  readonly intrinsics: PackIntrinsics;
  /** Which id every drawable of the scene was classified as; the manifest records it. */
  readonly classified: Readonly<Record<string, number>>;
  /** The beats of the flight, as far as the contact sheet needs them: the frame each one is shown on. */
  readonly beats: readonly { readonly frameAt: number }[];
  /** The renderer string the browser reported. */
  readonly gl: string;
}

export interface Quantised {
  /** 16-bit big-endian grey, one sample per pixel. */
  readonly depth: Uint8Array;
  /** 16-bit big-endian RGB. */
  readonly normals: Uint8Array;
  /** One byte per pixel: the id. */
  readonly ids: Uint8Array;
  /** Covered pixels whose raw id was not a whole number. */
  readonly idBlend: number;
}

const B64_CHUNK = 0x8000;
export function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += B64_CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + B64_CHUNK));
  return btoa(s);
}

const be = (bytes: Uint8Array, at: number, code: number): void => { bytes[at] = code >>> 8; bytes[at + 1] = code & 0xff; };

/**
 * A quantiser for frames of one size. The byte arrays it returns are reused from frame to frame, so a caller encodes them
 * (`base64`) before it asks for the next one.
 */
export function quantiser(width: number, height: number): (bufs: PassBuffers, near: number, far: number) => Quantised {
  const depth = new Uint8Array(width * height * 2);
  const normals = new Uint8Array(width * height * 6);
  const ids = new Uint8Array(width * height);
  return (bufs, near, far) => {
    let idBlend = 0;
    // readPixels hands back the bottom row first; the pack is written top row first, like the beauty PNG.
    for (let y = 0; y < height; y += 1) {
      const src = (height - 1 - y) * width * 4;
      for (let x = 0; x < width; x += 1) {
        const s = src + x * 4;
        const p = y * width + x;
        // One coverage flag for all three passes: they draw the same objects with the same depth state, so they agree.
        const covered = (bufs.ids[s + 3] as number) > 0.5;
        be(depth, p * 2, covered ? encodeDepth(bufs.depth[s] as number, near, far) : DEPTH_CODE_NONE);
        for (let c = 0; c < 3; c += 1) {
          // The pass writes the view-space normal itself; a pixel with no geometry carries the zero vector.
          be(normals, p * 6 + c * 2, covered ? encodeNormalComponent(bufs.normals[s + c] as number) : NORMAL_CODE_ZERO);
        }
        // The pass writes the id as a whole number and nothing may average two of them: a blend between, say, home (7)
        // and sky (0) would round to a perfectly ordinary hoop (4), so the legend alone cannot tell. Count it here, at
        // the one place the raw value is still a float, and let the manifest carry the count.
        const rawId = bufs.ids[s] as number;
        if (covered && rawId !== Math.round(rawId)) idBlend += 1;
        ids[p] = covered ? Math.round(rawId) : 0;
      }
    }
    return { depth, normals, ids, idBlend };
  };
}
