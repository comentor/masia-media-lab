# island: procedural terrain with a welded seam, and a meter for the seam

A procedural-terrain generator: seeded Perlin heightmaps inside a Gosper-island outline, a band-matched weld that joins a pasted piece
of ground to the world around it, and a seam meter (slope break, in degrees per 100 m) that tells whether the join shows. The film used
it for scene 7 (1:57 to 2:28 of https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4, 900 frames at 30 fps), a
flyover of the island. The data that rebuilds those 900 frames is 3,288,129,659 bytes in 38 manifest entries
(1,136 files, 17 constants, route `s7v4`). This folder explains how the island is made and measured, and
ships a TypeScript miniature of the terrain weld that runs in a few seconds: no GPU, no key, no network.
The 3.3 GB package itself stays in Masia's private codebase and is not mirrored here.

```
pnpm install
pnpm --filter @masia-media-lab/island test        # 26 tests (typecheck: same filter, script `typecheck`)
pnpm --filter @masia-media-lab/island demo        # prints the table below, writes PNG previews to island/out/
pnpm --filter @masia-media-lab/island dev         # the 3D viewer of the miniature at http://localhost:5180/
```

| path | what |
|---|---|
| `src/`, `test/` | seeded Perlin heightmaps, level-N Gosper outline and mask, band-matched weld, slope-break seam meter, cold-field forest modes, PNG writer, the seam table and colour scales that `demo` and the viewer share; 26 tests |
| `viewer/` | the 3D viewer (three.js): page, web worker, mesh, build script; see [The viewer](#the-viewer) |
| `media/` | `terrain-map.jpg` (the world and the route), `seam-closeups.jpg` (R4c weld), `flyover-valley.jpg` (film, about 2:07), `gosper-cracks.jpg` (film, about 2:25), `miniature-seam.jpg` (this miniature) |

## Terrain

The world is synthetic with real elevation pasted in: Copernicus GLO-30 (an Alps piece, a Tibet cut) and
USGS 3DEP (Yosemite). The R4b world is the Alps paste plus the Tibet cut inside ONE level-4 Gosper outline
and 68 Voronoi floes, stored as three tile levels: N 30 m, T1 80 m, T2 500 m. A local GPU worker grows fine
detail on the coarse DEM (`grow.py`); four grown crops are crossfaded back together (`stitch_n.py`).
The pictures in `media/`, except `miniature-seam.jpg`, are derived from this data; the attribution that Copernicus requires is in
[`NOTICE`](../NOTICE).

**Gosper outline.** A hexagon whose every edge becomes three edges of length 1/sqrt(7), turned by beta,
beta-60 deg, beta (beta = atan2(sqrt(3)/2, 2.5)). Vertices: 6, 18, 54, 162, 486 for levels 0 to 4 (6*3^L).
The replacement is point-symmetric about the edge midpoint, so the area equals the hexagon's at every level
(tested to 1e-9). Film fit: circumradius 144.44 km, x stretched by 1.1, rotation 10 deg, centre (-18, 99) km,
area 59,622 km2, 486 vertices; `test/gosper.test.ts` recomputes the area from that fit.

**Weld (run R4c).** Where a pasted piece meets the world there is a feather band (weight 0.02 to 0.98).
The seam zone is the band +-1 km; protected cells (water + 0.4 km, anchors, corridor) get zero delta.
F1 erodes on a 160 m grid (drainage over the whole world, implicit stream power K*S, 2 rounds, incision cap
80 m, thermal talus 45 deg capped at 60 m). F2 is Laplacian band matching: local log-RMS inside the seam is
pulled to just outside it, R 1.5 km, gain clip 0.7 to 1.5 (0.8 to 1.25 for the 640 m band), channel guard,
pit fill under 30 m. Metric: slope break, |grad slope| of the 120 m-smoothed ground, deg per 100 m.
Measured: Yosemite T1 max 38.4 -> 28.9, p99 15.4 -> 12.8, pits 81 -> 52; Yosemite N max 56.5 -> 40.3;
Alps T1 28.9 -> 22.5, Alps N 44.6 -> 30.9; giants T1 34.4 -> 33.1; anchor cores moved 0.0 m.

**Caveat, checked cell by cell.** R4c was never made the default world. In the cells R4c changed, the
shipped N tile equals R4b in 99.86 % and R4c in 0 %; the T1 tile equals R4b in 44.6 % and R4c in 0 %.
The shipped tiles are R4b plus the later scene-7 edits. The numbers above measure the method on its run;
what stayed visible in frames was handled in picture space (seam meter and look8, below).

**Terrain v8** (`terrain8.py`, never re-run: it overwrites the heal): spit coast, skerry chain, a travertine
lake pair (705 m, a fall of about 65 m, then 640 m), a badland escarpment, 11 islets, a class map.
`terrain8-v2` relabels 4,947 healed-clone cells.

## Geometry, materials, camera

Units: 1 Blender unit = 1 km. A curvature sink drops the ground with distance,
(x^2 + (y - YREF)^2) / (2 R_E), with YREF 6.6, R_E 6371, sea at z = -0.012. Trees: trees-v1 has 1,573,448
trees (876 prototypes, 33 species); trees-v2 has 2,792,686 = v1 + 1,219,238 infill trees on 250 m cells,
which keeps bare ground in view at or under about 10 % at 3 to 12 km. The grove mass and fog cards were
removed (K15, "honest forest").

Blender 5.2, 256 samples per pixel plus OIDN. Air is one node group, `island_air`: optical depth
tau = beta * H * (exp(-h1/H) - exp(-h2/H)) * L / (h2 - h1), a closed form checked in the scene proof to
an error below 1e-6. Terrain v8 ships a class map; the look engine (below) applies one season grade to
every class, with lava and ice rules.

Camera route `s7v4`: 900 entries {t, x, y, z, yaw, pitch}; frame index i is Blender frame i+1; a straight
flight, yaw 0. `camscan` counts the terms in the built scene that depend on the camera: 92 -> 41 (goal 0).

## The forest as a field

Forest modes are points on one cold field, not patches: S(x, y, h) = smoothstep(58.0, 61.2,
y + 0.9 n(x, y) + 2.5 (h - 1.8)), y northing in km, h height in km, n a world-locked fBm (50 m, seed 7707).
Guard smoothstep(60.4, 61.8, y + 0.3 n); cool = smoothstep(55, 60, q); blur 3 px; tree melt line 2.0 km
+-0.12 n. Later season tuning: q0 62, q1 64, cool [60, 62.5], guard [62, 63], melt 2.5, north_end [80, 81],
far_land 1. Every mode border is a level set of S, so borders cannot form islands. Rejected: patches,
season-in-time, one finger of island per mode. `src/field.ts` keeps the form (constants as the film's
first values) and `test/field.test.ts` pins monotonicity in y and h.

## The data package

`manifest.json` lists 38 entries, 3,288,129,659 bytes, 1,136 files, 17 constants and the route. Storage is
content-addressed (sha256) with a local cache. The CLI is stdlib Python: `island.py validate | verify |
fetch | push | build | render`. `build/` makes the Blender 5.2 scene; `render.py` plus `render_settings.json`
render; `comp.py` runs 11 steps (`00-render` to `10-look8`) and is bit-exact on x86-64 (8 of 8 key frames,
0 px differ); `meter/` and `derive/` hold the meters and derived data. Cost, final K18 run: 88.41 s per
frame render (92.12 s wall), 82,906 s render wall (23.0 h), post 4.74 s per frame on 3 workers (4,265 s),
87,200.6 s in total. The earlier K2 bench, 47.6 s per frame, was a copy of the old chain at 256 spp.

## Seam meter and look engine

The picture-space seam meter measures a regional paint-delta jump J (sigma 16, depth-banded normalized
convolution, probe half-span 32 px) with T_SEAM 18 dE, T_DISC 26, FLAT_R 0.40. One look engine, `look8`,
then smooths in screen space (SIG_FP 20), applies one season grade to every class and keeps 70 % of the
detail. Against v421 on all 900 frames: seams 1.00 -> 0.81 % of land (p95 7.15 -> 5.28), cover edges
2.48 -> 1.81 %, washed texture 1.10 -> 0.05 %, flicker at most 1.003. A first pass without a valley-floor
test gave 9.5 % seams.

## Flicker meter

R = Y_t - (Y_(t-1) + Y_(t+1))/2 with DIS optical flow on the albedo pass. It reports F, F_n (compensated by
albedo), `sharp_coh`, events (24x24 tiles, |dev| above 8, same sign), water apart, and a noise ceiling
(32 vs 1024 spp). Baseline s7v8b: F 2.853, F_n 2.390, sharp_coh 5.23, 239 + 27 events; ceiling
F_q(256) 0.83 / 1.21 / 0.75. Bar: F_n at most 1.10 x render noise, a post step adds at most 10 % F_n,
0 events, sharpness at least 0.95. Film grain doubled F_n: render 0.808, final 1.607 with fixed grain.

## Rejected, by numbers

| tried | result | verdict |
|---|---|---|
| temporal filter +-3 frames, sigma 12 | F / 5.8, sharpness x 0.85 | blur |
| 1024 spp to cut noise | frame time x 5.1 | too slow |
| look8 fixed bands | 41 events before, 41 after | no effect |
| look8 first pass, no valley-floor test | 9.5 % seams | replaced |
| film grain on the final | F_n 0.808 -> 1.607 | fixed grain only |
| plain crossfade of tiles (miniature) | roughness 0.76 of target | band matching |
| four neural passes | Wan 2.2 full pass: seams and flicker, judged by eye, not metered here | out |
| SeedVR2 3B over 900 frames | parked as a detailer | out of the chain |
| Starlight | run only on request | out of the chain |

## Published chain

K18 raw render -> post C -> E1 finish V1 (land -1.0 EV through a log-space AgX-like S-curve, sky
untouched; variants V0 to V7 tried: haze L18/30/60, film, grain) -> cranes and puzzle cracks (g30) ->
K1d recipe over 900 masters (cost $0; jumps of 3 dE or more 21 -> 0, blotch frames 95 -> 17, canyon
flicker -36 %) -> exact-time RIFE bake into the page clips (these 900 masters are the clip baker's default for
page 7).

## The miniature

`pnpm --filter @masia-media-lab/island demo` builds a 512 x 384 world at 60 m, a level-4 Gosper coast (486 vertices),
two synthetic alpine sources at different base levels, and joins them three ways: a hard paste, a plain
crossfade, and the weld (wide feather, base/detail split at 640 m, local roughness pulled to the log
interpolation of the parents, gain clip 0.7 to 1.5, protected rim near water). Seam zone = the feather
band on land, 1.5 km off the shore. Measured (slope break, deg per 100 m; texture = detail roughness over
the parents' interpolated roughness, 1.0 = matched):

| variant | max | p99 | mean | texture |
|---|---|---|---|---|
| paste | 51.4 | 31.9 | 5.76 | - |
| crossfade | 15.4 | 10.0 | 3.31 | 0.76 |
| weld | 17.8 | 10.9 | 3.67 | 0.90 |
| source A alone | 19.0 | 12.3 | 4.00 | no seam |
| source B alone | 17.9 | 11.0 | 3.50 | no seam |

The feather removes the seam (p99 31.9 -> 10.9; the sources alone score 12.3 and 11.0). Band matching does not lower
the slope-break score: it restores the roughness the crossfade lost (0.76 -> 0.90) and costs 0.9 deg per
100 m at p99. The texture ratio is the quantity the matcher controls, so it is a consistency check, not
an independent one. Same seed gives the same SHA-256 (`hashGrid`); tests cover the vertex counts, the
area, the score bound (weld under half the paste) and cells near water equal to the paste.

Not in the miniature: real DEMs, erosion (F1), channel guard, pit fill, the picture-space meter, the
look engine, rendering. The synthetic pair is built so that the texture dip shows; the weld numbers on real tiles are the R4c ones above.

## The viewer

`pnpm --filter @masia-media-lab/island dev` serves a 3D viewer of the miniature at http://localhost:5180/.
`pnpm --filter @masia-media-lab/island build:viewer` writes a static copy to `island/dist/viewer/`: four files with
relative paths, so the folder works from a sub-path such as `/masia-media-lab/island/`. The page builds the same
world as `demo` with the package's own `buildWorld`, in a web worker (about 1 s in Chromium on a desktop), and draws its
heights as a lit mesh: one vertex per cell, true vertical scale, a triangle wherever one of its corners is land.

- **Weld.** Before weld, crossfade and after weld swap the mesh's heights in place: paste, crossfade, weld.
- **Seam heat.** Colours the cells the meter scores by their slope break, 0 to 40 deg per 100 m, with a legend
  that marks the p99. The ramp gets lighter at every step (`test/colour.test.ts` checks it in OKLab lightness).
  The PNG close-ups keep the demo's earlier ramp, which does not, so `media/miniature-seam.jpg` stays what the
  code writes.
- **Numbers.** The table on screen is the one `demo` prints, from the same function (`seamTable`). The page also
  hashes the weld grid with WebCrypto and shows the hash `demo` prints (221ee80de59d0e12 for seed 1 in node 22 and in Playwright's Chromium;
  the terrain is computed in JavaScript, so another browser build may print another hash).
- **Camera.** Overview, top-down, along the seam. Drag to orbit, right-drag or two fingers to pan, wheel or pinch
  to zoom; keys B, C, H and 1 to 3.
- **Film island.** A second subject behind its own button: a 2.65 MB GLB of a 56 x 60 km window of the film's
  terrain v8, baked by the private production pipeline from real elevation data. It is not built by this
  repository and not stored in it; the page downloads it from media.masia.to only when it is chosen and shows the
  elevation credit from [`NOTICE`](../NOTICE) beside it. The weld and heat controls apply to the miniature only and
  are disabled while the film island is shown. If the download fails, the page says so and the miniature keeps working.
- **URL.** `subject=film`, `weld=paste|crossfade|weld` (`before` and `after` are accepted too), `heat=1`, `view=top|seam`, `seed=N`, `fps=1`; the page
  keeps the URL in step with what it shows.

Tests: `test/mesh.test.ts` (every vertex at its cell's height for all three variants, the swap gives the weld's
heights, no all-sea triangle, every land quad drawn, unit normals), `test/view.test.ts` (the before and after rows
equal `seamScore` over the same grids), `test/colour.test.ts` (the heat scale is monotone in lightness).

Frame rate, measured once on one desktop (a reading, not a benchmark) with `fps=1` (draw every frame) in Chromium (Playwright 1.60, headless, ANGLE on Direct3D 11)
on an NVIDIA GeForce RTX 4070 Ti SUPER: 180 fps, the display's refresh rate, for the miniature (205,034 triangles),
the heat overlay and the film island (77,266 triangles), at 1440 x 900 and at 390 x 844 at 2x. With vsync and the
frame limit off, Chromium issued 3,600 to 5,400 draws a second.
