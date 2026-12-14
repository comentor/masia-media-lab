import type { Plugin } from "esbuild";

/** An esbuild plugin that stands in for `node:crypto` in a browser bundle. */
export const noNodeCrypto: Plugin;
