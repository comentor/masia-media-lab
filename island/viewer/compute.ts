import { hashGridBytes } from "../src/grid.ts";
import { DEFAULT_WORLD, buildWorld } from "../src/world.ts";
import { type ViewPayload, viewPayload } from "./payload.ts";

export interface ViewResult extends ViewPayload {
  /** wall time of buildWorld + viewPayload in this browser, ms */
  buildMs: number;
  /** first 16 hex digits of hashGrid(weld heights), as the demo prints them; null where WebCrypto is missing */
  weldHash: string | null;
}

/** The demo's world (DEFAULT_WORLD) with another seed if asked. Runs in the worker, or on the page if no worker starts. */
export async function computeView(seed: number): Promise<ViewResult> {
  const t0 = performance.now();
  const world = buildWorld({ ...DEFAULT_WORLD, seed });
  const payload = viewPayload(world);
  const buildMs = performance.now() - t0;
  let weldHash: string | null = null;
  // crypto.subtle exists only in a secure context (https, localhost); on plain http the hash is simply not shown.
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", hashGridBytes(world.height.weld));
    weldHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  }
  return { ...payload, buildMs, weldHash };
}
