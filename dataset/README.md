# dataset: paired control frames from the lab's procedural worlds

![Four clips of the sample, frame 8 of each: the clean frame, its depth, its normals and its object mask](media/sheet.jpg)

```
pnpm --filter @masia-media-lab/dataset gen -- --world city,island --clips 2 --seed 1 --frames 16 --size 256x144 --out dataset/sample
```

That command wrote [`sample/`](sample/): four clips of a moving camera, two through the [city](../city/README.md) and two over
the [island](../island/README.md). Every frame comes with its depth in metres, its normals, an object mask and its camera, all
drawn from the same geometry in the same instant. The sheet above is the middle frame of each clip, side by side.

The island clips in `sample/`, and the island half of the sheet, were drawn before the island's flight got its sky
([the island's README](../island/README.md#the-sky-the-flight-is-flown-under)), so `island-0000`'s frames still have the dark
ground over the horizon (`island-0001`, drawn again under the sky, comes out the same bytes). The command above draws them again — it needs a Chromium and nothing else, no model and no key — and it rewrites the
city's clips with them, so run it on the machine that made the sample: a different Chromium answers with different bytes for the
same scene (measured once, its record not kept: every clip's frames differ byte for byte, with the city's picture unchanged to
the eye; on the Chromium named in the card the city's clips come out byte for byte the sample's, [record](records/sample-2026-12-14.json)).

**What it is not:** photographs, or anything close to them. These are two stylised procedural worlds, the scene stands still
while only the camera moves, and there are no people, weather, noise or lens effects.

```
pnpm install
pnpm --filter @masia-media-lab/city exec playwright install chromium     # once
pnpm --filter @masia-media-lab/dataset test                              # 17 tests in node, 6 that render in Chromium
pnpm --filter @masia-media-lab/dataset verify -- dataset/sample           # the checks below; exit 1 on any failure
pnpm --filter @masia-media-lab/dataset sheet -- dataset/sample --out sheet.jpg
```

## A clip

```
manifest.jsonl              one JSON line per clip: seeds, shot, size, bytes, sha256 of its meta.json
DATACARD.md                 written by the run: what, how, limits, decoding, the manifest's sha256, how to reproduce
<clip>/frames/0000.png      the clean frame, 8-bit sRGB, as the renderer drew it (antialiased)
<clip>/depth/0000.png       16-bit grey: eye-space depth in metres, log-encoded between that frame's near and far
<clip>/normals/0000.png     8-bit RGB: view-space unit normal, component = (code - 128) / 127
<clip>/masks/0000.png       8-bit indexed: the palette index is the object id of the world's legend
<clip>/camera.json          intrinsics; per frame near, far, eye, target, up, K, worldToCamera, cameraToWorld
<clip>/meta.json            seeds, world parameters, the camera path, renderer, legend, encodings, sha256 of every file
```

Depth decodes as `z = near * (far / near) ** ((code - 1) / 65534)`, with code 0 meaning no geometry. That is the
[control pack's](../city/README.md#the-control-pack) encoding, so the same reader works for both. The step is about 1e-4 of z.
Depth, normals and mask cover exactly the same pixels, and the three control signals are not antialiased, so one mask pixel
is one id. The camera is right-handed with +Y up and the view looking down -Z (the OpenGL convention). Matrices are
column-major, and pixel centres sit at (x + 0.5, y + 0.5) with y pointing down. `camera.json` spells all of this out, along
with the flip to OpenCV axes. The island's ids are land-cover zones on one continuous ground, not object silhouettes. The
city's id 0 covers the sky, the stars, the aurora and the membrane, which are drawn in the frame but are not solid.

Normals are 8-bit here, while the control pack stores them at 16 bits. 8 bits is a step of 1/127, under half a degree.
16-bit normals were the biggest file of a frame and compressed worst: on four trial clips of the sample's size they took
6.1 MB, against 2.0 MB at 8 bits.

## The camera path

Each clip builds its own world from its own seed and draws its own camera path from a separate seeded stream. Both seeds
are derived from the dataset seed, the world and the clip index, so clip 7 of a run is the same clip whether the run asked
for 8 clips or 8,000. A path is one formula, a move around a subject the world picks:

```
eye(t)  = F + T t + D0 exp(rho t) dir(az0 + az t, el0 + el t)        look(t) = F + T t + P t
```

The shot kind (orbit, dolly, truck, pan, drift) decides which terms move, and the rates scale with the distance, so a sphere
33 m across and the whole city 30 km away move alike on screen. A path is kept only if it stays clear of the world.

- Every frame's eye keeps the world's margin from all geometry: 10 m in the city, 60 m above the island's ground. These are
  the margins the worlds' own scripted flights keep, measured with the same clearance functions (`clearanceAt` in the city,
  the highest ground under a 300 m ring on the island).
- So does the eye's whole route between two frames. The route is cut into chords until each chord is shorter than the two
  end clearances minus the margins, so every point of it lies inside one of two clear balls.

A path that fails is redrawn from the same stream, so a seed always gives the same path, attempts included. The near plane
is at most half the clearance, so nothing is clipped at the lens.

## Verify

`verify <dir>` reads the folder and nothing else: it rebuilds no world and starts no browser. It checks five things.

- **The hash chain.** `DATACARD.md` names the sha256 of `manifest.jsonl`, each line of the manifest names the sha256 of its
  clip's `meta.json`, and each `meta.json` lists every file with its sha256. No file may be missing or extra, and the seeds
  must be the ones the dataset seed derives.
- **The images.** Sizes, bit depths and colour types must match, and the mask palette must be the legend's.
- **The camera.** Every matrix is rigid, cameraToWorld is the inverse of worldToCamera, and the matrix is the look-at of the
  stored eye, target and up. The intrinsics match the field of view, and every eye and target is the one the seeded path in
  `meta.json` gives.
- **Coverage.** Depth, normals and mask cover the same pixels, normals are unit length, and every id is in the legend.
- **Depth against the cameras.** Every pixel inside a surface in frame k is lifted to 3D through its depth and camera k,
  then projected into frame k + 1. Where it lands inside one surface again, the depth stored there must be the depth the
  cameras predict. The check blends 1/z between the four nearest pixel centres, which is exact on a plane. Edges and
  bodies only a few pixels across are left out, because which body wins a pixel there changes from frame to frame. Nothing
  solid moves in either world, so every covered pixel is a static one.

The thresholds come from measurements ([`src/thresholds.ts`](src/thresholds.ts)), taken on pair 0 → 1 of 24 clean clips
from both worlds at 256x144:

| | clean (worst clip) | a pair fails at |
|---|---|---|
| median relative depth error | 1.3e-4 | over 5e-4 |
| share of pixels within 2e-3 | 98.7 % | under 95 % |
| share of pixels landing on their own id | 100 % | under 98 % |

On the same clips, three kinds of damage were measured.

- A depth file scaled by 0.1 % puts the median at 9.4e-4 or more.
- A camera moved 0.1 % of the median depth along its axis puts the median at 7.9e-4 or more.
- A camera moved sideways is caught in 20 of the 24 clips at 0.2 % of the median depth, and in all of them at 0.5 %.
  Depth alone cannot see a sideways move across a flat surface square to the camera; on such a surface only the ids at
  its edges can.

The tests damage a fresh dataset and then sign the damage again, so its hashes are valid. `verify` still fails it, on
reprojection: depth stretched by 1 % in one frame, and a camera moved forward by 1 % of the median depth.

## A bigger set

The command is the same with bigger numbers, for example:

```
pnpm --filter @masia-media-lab/dataset gen -- --world city,island --clips 500 --seed 1 --frames 48 --size 640x360 --out <dir>
```

None was made here. Timings of the sample command run again on 2026-12-14 (Apple M4 Max, Chromium 148.0.7778.96 on software
GL, one clip at a time, 16 frames at 256x144; [record](records/sample-2026-12-14.json)):

| clip | plan (node) | render and write |
|---|---|---|
| city, the whole city from 16 to 40 km | 0.07 s | 13.3 s |
| city, a node of a layer | 0.07 s | 9.2 s |
| island, a point of land (×2) | 1.4 s | 2.8 to 3.3 s |

On the island, planning is mostly the 1.4 s it takes to build the island's world. In the city, rendering is software
shading of 1.4 million triangles per frame. `--gpu` uses hardware GL, which is faster, but the bytes then belong to that
GPU. At 256x144 a clip is 1.1 to 2.0 MB, and the sample's 6,691,600 bytes (6.69 MB; `gen` prints it as "6.37 MB", counting
2^20 bytes to the MB) split into frames 2.38 MB, normals 2.26 MB, depth 1.74 MB, masks 0.15 MB, and JSON and the card 0.17 MB:
the sizes of the files in `sample/`.

## Reproducing

The same command writes the same bytes for the same code. Two runs of the sample command, at the commit that made the sample
(7db5962), wrote `manifest.jsonl` with sha256 `a09de7996973c245c785b98293bd0a0fc44fd380ac350cf040679f3c95f7b7b6`, which is
the one the card states (the author's runs; the sample is what they kept). On today's code, with the same Chromium and zlib,
the command writes `0f482f679389ce6168c27c26d30d39830fa61593309a661ad18b38f85be68643` ([record](records/sample-2026-12-14.json)):
the city clips and `island-0001` are the sample's byte for byte, and only `island-0000`'s 16 frames differ, because the island
is now flown under its sky (island 967af13). The committed sample is that command at 7db5962 until it is drawn again. A byte-for-byte match
needs the same renderer and the same compressor: the Chromium build (on software GL, SwiftShader) and Node's zlib (in
`meta.json` `render.zlib`). Another browser build or GPU draws frames that differ in a few low bits, and another zlib packs
the same pixels into other bytes. `verify` passes either way.

## Not done / known gaps

- The worlds are stylised and procedural: a city of spheres, tubes and discs in space, and an island terrain with
  flat-coloured land cover. A model trained only on this learns these looks.
- The scenes are static. There are no moving objects, no changing light, and no sensor noise, motion blur, depth of field,
  distortion or compression.
- A path is one smooth move. There is no handheld shake and no cut within a clip.
- On the island, clearance is a lower bound from the grid, so paths stay a little higher than they would need to.

## Files

| path | what |
|---|---|
| `src/format.ts` | the contract: layout, encodings, the camera convention, seed derivation |
| `src/path.ts`, `src/city-world.ts`, `src/island-world.ts` | the camera path and its clearance check; the two worlds as the path sees them (built by `@masia-media-lab/city` and `@masia-media-lab/island`) |
| `src/page.ts`, `src/render.ts` | the page (the city's scene and passes, the island control pack's stage) and the headless browser that draws a clip |
| `src/gen.ts`, `src/seal.ts`, `src/datacard.ts` | the command: write each clip, hash it, write the manifest and the card |
| `src/verify.ts`, `src/camera.ts`, `src/thresholds.ts`, `src/verify-cli.ts` | `verify` and the reprojection maths |
| `src/sheet.ts` | the contact sheet above |
| `sample/`, `media/` | the four clips and their card (6.69 MB), and the sheet |

MIT, like the rest of the repository.
