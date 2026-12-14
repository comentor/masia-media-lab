/**
 * The island's control pack: the per-frame signals a video model could be conditioned on, exported from the scripted flight
 * over the miniature. It is the city's pack (`@masia-media-lab/city/control-run`, same files, same encodings, same manifest
 * conventions) with the island's scene in it: beauty, 16-bit log depth, view-space normals, an id mask with a legend, and the
 * camera per frame. Nothing here calls a model or a network.
 *
 *   pnpm --filter @masia-media-lab/island control -- --out pack                      the whole flight, 1280x720
 *   pnpm --filter @masia-media-lab/island control -- --out pack --frames 0..23       the first second
 *   pnpm --filter @masia-media-lab/island control -- --out pack --only 0,100,240,480 only these frames
 *   pnpm --filter @masia-media-lab/island control -- --out pack --width 640 --height 360
 *   pnpm --filter @masia-media-lab/island control -- --out pack --contact contact.jpg  (defaults to the six beat frames)
 *   pnpm --filter @masia-media-lab/island control -- --out pack --weld paste --seed 7 --gpu
 *
 * Options besides the city's: `--weld paste|crossfade|weld` picks which variant of the ground is flown (default `weld`).
 * Writes <out>/{beauty,depth,normals,ids}/f0000.png, camera.json and manifest.json. Needs a headless Chromium.
 */
import { cliOf, runPack } from "@masia-media-lab/city/control-run";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { noNodeCrypto } from "../viewer/node-crypto-stub.mjs";
import type { IslandInfo } from "../viewer/control-page.ts";
import { ID_LEGEND } from "./classes.ts";
import type { VariantName } from "./world.ts";

const here = dirname(fileURLToPath(import.meta.url));
const WELDS: readonly VariantName[] = ["paste", "crossfade", "weld"];

/** Write a pack for `argv` (the command line without node and the script), exactly as the command does. */
export async function runIslandPack(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const weld = cliOf(argv).opt("weld", "weld") as VariantName;
  if (!WELDS.includes(weld)) throw new Error(`--weld wants one of ${WELDS.join(", ")}, not "${weld}"`);
  await runPack<IslandInfo>({
    pageEntry: join(here, "..", "viewer", "control-page.ts"),
    plugins: [noNodeCrypto],
    global: "__mmlIsland",
    initExtra: { weld },
    legend: ID_LEGEND,
    pack: "island-control-pack",
    beauty:
      "the miniature at the flight's camera: 8-bit sRGB PNG off the canvas, antialiased, no tone mapping, the viewer's meshes, lights and fog, under the flight's sky",
    normals:
      "view-space unit normal the beauty frame is shaded with: the terrain's vertex normals (central differences of the height grid) interpolated across each triangle, so smooth, not the faceted normal of the triangle; the water's is straight up",
    describe: (info) =>
      `island seed ${info.seed}, ${info.weld}: heights hash ${info.heightsHash}, ${info.triangles} triangles, ${info.world.w} x ${info.world.h} cells at ${info.world.cellM} m, GL ${info.gl}`,
    identity: (info) => ({ seed: info.seed, weld: info.weld, heightsHash: info.heightsHash, gl: info.gl }),
    extra: (info) => ({ world: info.world, triangles: info.triangles, flight: { ...info.flight, beats: info.beats } }),
    argv,
  });
}

// Run as the command; importing the file (a test, another script) writes nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runIslandPack().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
