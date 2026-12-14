# island: procedural terrain with a welded seam, and a meter for the seam

A procedural-terrain generator: seeded Perlin heightmaps inside a Gosper-island outline, a band-matched weld that joins a pasted piece
of ground to the world around it, and a seam meter (slope break, in degrees per 100 m) that tells whether the join shows. The film used
it for scene 7 (1:57 to 2:28 of https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4, 900 frames at 30 fps), a
flyover of the island. The data that rebuilds those 900 frames is 3,288,129,659 bytes in 38 manifest entries
(1,136 files, 17 constants, one camera route). This folder explains how the island is made and measured, and
ships a TypeScript miniature of the terrain weld that runs in a few seconds: no GPU, no key, no network. The
miniature also has a scripted [flight](#the-flight) and writes a [control pack](#the-control-pack) of it (depth in metres,
normals, ids, camera per frame), the same kind of pack as the [city's](../city/README.md#the-control-pack).
The 3.3 GB package itself stays in Masia's private codebase and is not mirrored here.

```
pnpm install
pnpm --filter @masia-media-lab/island test        # the tests, some of them in Chromium (typecheck: same filter, script `typecheck`)
pnpm --filter @masia-media-lab/island demo        # prints the table below, writes PNG previews to island/out/
pnpm --filter @masia-media-lab/island dev         # the 3D viewer of the miniature at http://localhost:5180/, the World explorer at /world.html
pnpm --filter @masia-media-lab/island forest-figures   # the numbers the forest view quotes, computed (a few seconds)
pnpm --filter @masia-media-lab/island control -- --out out/pack --only 18,346 --width 640 --height 360   # a control pack (needs Chromium)
```

| path | what |
|---|---|
| `src/`, `test/` | seeded Perlin heightmaps, level-N Gosper outline and mask, band-matched weld, slope-break seam meter, cold-field forest modes, PNG writer, the seam table and colour scales that `demo` and the viewer share; the flight route (`flight.ts`), the id classes (`classes.ts`) and the control-pack command (`control.ts`), and the forest figures (`forest-figures.ts`); tests for all of it, some in a real browser |
| `viewer/` | the 3D viewer (three.js): page, web worker, mesh, the miniature's scene builder, the pack's page, build script; see [The viewer](#the-viewer); and the World explorer (`world.html`, `world.ts`, `world-stage.ts`, its rules in `src/explore.ts`); see [The World explorer](#the-world-explorer) |
| `media/` | `terrain-map.jpg` (the world and the route), `seam-closeups.jpg` (the weld trial run), `flyover-valley.jpg` (film, about 2:07), `gosper-cracks.jpg` (film, about 2:25), `miniature-seam.jpg` (this miniature), `control-pack.jpg` (the control pack at the six beats of the flight, this miniature), `film-vs-viewer.jpg` (the published film beside the World explorer at six frames) |

## Terrain

The world is synthetic with real elevation pasted in: Copernicus GLO-30 (an Alps piece, a Tibet cut) and
USGS 3DEP (Yosemite). The world the film shipped is the Alps paste plus the Tibet cut inside ONE level-4 Gosper outline
and 68 Voronoi floes, stored as three tile levels: N 30 m, T1 80 m, T2 500 m. A local GPU worker grows fine
detail on the coarse DEM (`grow.py`); four grown crops are crossfaded back together (`stitch_n.py`).
The pictures in `media/`, except `miniature-seam.jpg`, are derived from this data; the attribution that Copernicus requires is in
[`NOTICE`](../NOTICE).

**Gosper outline.** A hexagon whose every edge becomes three edges of length 1/sqrt(7), turned by beta,
beta-60 deg, beta (beta = atan2(sqrt(3)/2, 2.5)). Vertices: 6, 18, 54, 162, 486 for levels 0 to 4 (6*3^L).
The replacement is point-symmetric about the edge midpoint, so the area equals the hexagon's at every level
(tested to 1e-9). Film fit: circumradius 144.44 km, x stretched by 1.1, rotation 10 deg, centre (-18, 99) km,
area 59,622 km2, 486 vertices; `test/gosper.test.ts` recomputes the area from that fit.

**Weld (a trial run on the real tiles).** Where a pasted piece meets the world there is a feather band (weight 0.02 to 0.98).
The seam zone is the band +-1 km; protected cells (water + 0.4 km, anchors, corridor) get zero delta.
The first step erodes on a 160 m grid (drainage over the whole world, implicit stream power K*S, 2 rounds, incision cap
80 m, thermal talus 45 deg capped at 60 m). The second is Laplacian band matching: local log-RMS inside the seam is
pulled to just outside it, R 1.5 km, gain clip 0.7 to 1.5 (0.8 to 1.25 for the 640 m band), channel guard,
pit fill under 30 m. Metric: slope break, |grad slope| of the 120 m-smoothed ground, deg per 100 m.
Measured: Yosemite T1 max 38.4 -> 28.9, p99 15.4 -> 12.8, pits 81 -> 52; Yosemite N max 56.5 -> 40.3;
Alps T1 28.9 -> 22.5, Alps N 44.6 -> 30.9; giants T1 34.4 -> 33.1; anchor cores moved 0.0 m.

**Caveat, checked cell by cell.** The weld run was never made the default world. In the cells it changed, the
shipped N tile equals the shipped world in 99.86 % and the weld run in 0 %; the T1 tile equals the shipped world in 44.6 % and the
weld run in 0 %. The shipped tiles are that world plus the later scene-7 edits. The numbers above measure the method on its run;
what stayed visible in frames was handled in picture space (the seam meter and the look engine, below).

**Terrain v8** (`terrain8.py`, never re-run: it overwrites the heal): spit coast, skerry chain, a travertine
lake pair (705 m, a fall of about 65 m, then 640 m), a badland escarpment, 11 islets, a class map.
`terrain8-v2` relabels 4,947 healed-clone cells.

## Geometry, materials, camera

Units: 1 Blender unit = 1 km. A curvature sink drops the ground with distance,
(x^2 + (y - YREF)^2) / (2 R_E), with YREF 6.6, R_E 6371, sea at z = -0.012. Trees: trees-v1 has 1,573,448
trees (876 prototypes, 33 species); trees-v2 has 2,792,686 = v1 + 1,219,238 infill trees on 250 m cells,
which keeps bare ground in view at or under about 10 % at 3 to 12 km. The grove mass and fog cards were
removed (the "honest forest" change).

Blender 5.2, 256 samples per pixel plus OIDN. Air is one node group, `island_air`: optical depth
tau = beta * H * (exp(-h1/H) - exp(-h2/H)) * L / (h2 - h1), a closed form checked in the scene proof to
an error below 1e-6. Terrain v8 ships a class map; the look engine (below) applies one season grade to
every class, with lava and ice rules.

The camera route: 900 entries {t, x, y, z, yaw, pitch}; frame index i is Blender frame i+1; a straight
flight, yaw 0. `camscan` counts the terms in the built scene that depend on the camera: 92 -> 41 (goal 0).

## The forest as a field

Forest modes are points on one cold field, not patches: S(x, y, h) = smoothstep(58.0, 61.2,
y + 0.9 n(x, y) + 2.5 (h - 1.8)), y northing in km, h height in km, n a world-locked fBm (50 m, seed 7707).
Guard smoothstep(60.4, 61.8, y + 0.3 n); cool = smoothstep(55, 60, q); blur 3 px; tree melt line 2.0 km
+-0.12 n. Later season tuning: q0 62, q1 64, cool [60, 62.5], guard [62, 63], melt 2.5, north_end [80, 81],
far_land 1. Every mode border is a level set of S, so borders cannot form islands (the viewer shows the field: [The viewer](#the-viewer)). Rejected: patches,
season-in-time, one finger of island per mode. `src/field.ts` keeps the form (constants as the film's
first values) and `test/field.test.ts` pins monotonicity in y and h.

## The data package

`manifest.json` lists 38 entries, 3,288,129,659 bytes, 1,136 files, 17 constants and the route. Storage is
content-addressed (sha256) with a local cache. The CLI is stdlib Python: `island.py validate | verify |
fetch | push | build | render`. `build/` makes the Blender 5.2 scene; `render.py` plus `render_settings.json`
render; `comp.py` runs 11 steps (`00-render` to `10-look8`) and is bit-exact on x86-64 (8 of 8 key frames,
0 px differ); `meter/` and `derive/` hold the meters and derived data. Cost, the final render run: 88.41 s per
frame render (92.12 s wall), 82,906 s render wall (23.0 h), post 4.74 s per frame on 3 workers (4,265 s),
87,171 s together (the author's run; its log is not in this repository). An earlier bench, 47.6 s per frame, was a copy of the old chain at 256 spp.

## Seam meter and look engine

The picture-space seam meter measures a regional paint-delta jump J (sigma 16, depth-banded normalized
convolution, probe half-span 32 px) with T_SEAM 18 dE, T_DISC 26, FLAT_R 0.40. One look engine, `look8`,
then smooths in screen space (SIG_FP 20), applies one season grade to every class and keeps 70 % of the
detail. Against the previous look on all 900 frames: seams 1.00 -> 0.81 % of land (p95 7.15 -> 5.28), cover edges
2.48 -> 1.81 %, washed texture 1.10 -> 0.05 %, flicker at most 1.003. A first pass without a valley-floor
test gave 9.5 % seams.

## Flicker meter

R = Y_t - (Y_(t-1) + Y_(t+1))/2 with DIS optical flow on the albedo pass. It reports F, F_n (compensated by
albedo), `sharp_coh`, events (24x24 tiles, |dev| above 8, same sign), water apart, and a noise ceiling
(32 vs 1024 spp). Baseline, an earlier scene-7 render: F 2.853, F_n 2.390, sharp_coh 5.23, 239 + 27 events; ceiling
F_q(256) 0.83 / 1.21 / 0.75. Bar: F_n at most 1.10 x render noise, a post step adds at most 10 % F_n,
0 events, sharpness at least 0.95. Film grain doubled F_n: render 0.808, final 1.607 with fixed grain.

## Rejected, by numbers

| tried | result | verdict |
|---|---|---|
| temporal filter +-3 frames, sigma 12 | F / 5.8, sharpness x 0.85 | blur |
| 1024 spp to cut noise | frame time x 5.1 | too slow |
| look engine with fixed bands | 41 events before, 41 after | no effect |
| look engine, first pass, no valley-floor test | 9.5 % seams | replaced |
| film grain on the final | F_n 0.808 -> 1.607 | fixed grain only |
| plain crossfade of tiles (miniature) | roughness 0.76 of target | band matching |
| four neural passes | Wan 2.2 full pass: seams and flicker, judged by eye, not metered here | out |
| SeedVR2 3B over 900 frames | parked as a detailer | out of the chain |
| Starlight | run only on request | out of the chain |

## Published chain

The final raw render -> the post step -> a finish (land -1.0 EV through a log-space AgX-like S-curve, sky
untouched; eight finishes tried, among them three haze strengths, film and grain) -> cranes and puzzle cracks ->
a colour-stability pass over 900 masters (cost $0; jumps of 3 dE or more 21 -> 0, blotch frames 95 -> 17, canyon
flicker -36 %) -> exact-time RIFE bake into the page clips (these 900 masters are the clip baker's default for
page 7).

## The miniature

`pnpm --filter @masia-media-lab/island demo` builds a 512 x 384 world at 60 m, a level-4 Gosper coast (486 vertices),
two synthetic alpine sources at different base levels, and joins them three ways: a hard paste, a plain
crossfade, and the weld (wide feather, base/detail split at 640 m, local roughness pulled to the log
interpolation of the parents, gain clip 0.7 to 1.5, protected rim near water). Seam zone = the feather
band on land, 1.5 km off the shore. Measured (slope break, deg per 100 m; texture = detail roughness over
the parents' interpolated roughness, 1.0 = matched; [record](records/seam-demo-2026-12-14.json): two runs on one machine, the
same report and PNGs byte for byte, and the weld's height hash equal to the one in the control-pack record from another machine):

| variant | max | p99 | mean | texture |
|---|---|---|---|---|
| paste | 51.4 | 31.9 | 5.76 | - |
| crossfade | 15.4 | 10.0 | 3.31 | 0.76 |
| weld | 17.8 | 10.9 | 3.67 | 0.90 |
| source A alone | 19.0 | 12.3 | 4.00 | no seam |
| source B alone | 17.9 | 11.0 | 3.50 | no seam |

The feather removes the seam (p99 31.9 -> 10.9; the sources alone score 12.3 and 11.0). **On the seam score the weld is worse
than a plain crossfade**: 10.9 against 10.0 at p99, 17.8 against 15.4 at the worst cell, 3.67 against 3.31 on the mean. Band
matching does not lower the slope-break score: it restores the roughness the crossfade lost (0.76 -> 0.90) and costs 0.9 deg per
100 m at p99. The texture ratio is the only number on which the weld wins, and it is the quantity the matcher controls, so it is a
consistency check, not an independent one. Same seed gives the same SHA-256 (`hashGrid`); tests cover the vertex counts, the
area, the score bound (weld under half the paste) and cells near water equal to the paste.

Not in the miniature: real DEMs, erosion, channel guard, pit fill, the picture-space meter, the
look engine, rendering. The synthetic pair is built so that the texture dip shows; the weld numbers on real tiles are the trial run's, above.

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
- **Forest field.** Colours the ground by forest mode (broadleaf, mixed, conifer, bare) read off the cold field of [The forest as a
  field](#the-forest-as-a-field), with a legend that gives each mode's slice of S and its share of the land. The slider, the cold offset
  (up to 6 km either way), adds that many km to the northing before the field is read, so a mode border slides north or south across the island; the
  field is continuous, so it slides rather than jumps. Beside it, **Latitude bands** is the naive alternative: the same slices of S from the
  northing alone, with neither the noise nor the height term, so the borders are straight lines. It shares the ground with the seam heat, so
  turning one on turns the other off, and it follows the weld variant showing, because the field reads heights. The modes come from `forestFill` in
  `src/field.ts`, the one function behind `forestGrid`, which the control pack's id mask also reads (see [The control pack](#the-control-pack)),
  and the colours are the id legend's own. The pack's beauty frames keep the hypsometric tint: this colouring is a viewer mode only.
  **The figures** below are computed, not remembered: `pnpm --filter @masia-media-lab/island forest-figures` prints each of them from `src/forest-figures.ts`
  (the demo's world, seed 1, the paste ground, 101,470 land cells, in node, a few seconds), and `test/forest-figures.test.ts` holds each to a bound a little around
  the value, so this paragraph cannot drift far from the code without a test failing. At offsets -6, 0 and +6 km the field puts 84.8, 51.4 and
  16.8 per cent of the land in broadleaf, 4.5, 5.1 and 4.1 in mixed, 4.3, 6.0 and 5.0 in conifer, and 6.4, 37.5 and 74.2 in bare; the bands, at 0, 39.6, 5.2, 5.6 and
  49.6. The two rules read 21.9 per cent of the land differently at 0, and 116 of the island's 360 land rows hold more than one mode under the
  field, none under the bands. A 0.1 km step of the slider changes at most 2.2 per cent of the land (1.7 on average; 2.0 and 1.7 for the bands), swept over
  all 121 steps of the slider, and no cell ever goes back towards warmer as the offset grows. The modes keep the field's order in space, which is the
  claim that broadleaf meets conifer only through mixed: on the weld and on the crossfade no two land cells side by side are more than one mode apart, at any of the 121
  offsets of the slider. On the hard paste that holds at the film's placement and at every offset from -3.3 to 0 km, but at 81 of the 121 offsets some pairs skip a mode, up to 0.023 per cent of the pairs
  (at 2.8 km); every one of them is in the seam zone, at a mean slope of 84 degrees against the land's 25, which is the paste's cliff. The timings are readings of
  the machine that runs the command, printed and not asserted: in node here, the world-locked noise took 51 to 74 ms and one fill of the modes 4.6 to 5.8 ms across the readings I took;
  the page was not timed in a browser. Mixed and conifer are narrow because the film's thresholds are: the ramp of S is 3.2 km of northing wide (before the noise and height terms move it) and the grid spans 23 km.
- **Numbers.** The table on screen is the one `demo` prints, from the same function (`seamTable`). The page also
  hashes the weld grid with WebCrypto and shows the hash `demo` prints (221ee80de59d0e12 for seed 1 in node 22 and in Playwright's Chromium;
  the terrain is computed in JavaScript, so another browser build may print another hash).
- **Camera.** Overview, top-down, along the seam, and Flight (see [The flight](#the-flight)). Drag to orbit, right-drag or two fingers to pan, wheel or pinch
  to zoom; keys B, C, H, F and 1 to 4, and P to play or pause the flight.
- **Film island.** A second subject behind its own button: a 2.65 MB GLB of a 56 x 60 km window of the film's
  terrain v8, baked by the private production pipeline from real elevation data. It is not built by this
  repository and not stored in it; the page downloads it from media.masia.to only when it is chosen and shows the
  elevation credit from [`NOTICE`](../NOTICE) beside it. The weld and heat controls apply to the miniature only and
  are disabled while the film island is shown. If the download fails, the page says so and the miniature keeps working.
- **URL.** `subject=film`, `weld=paste|crossfade|weld` (`before` and `after` are accepted too), `heat=1`, `forest=field|bands`, `cold=-1.5` (the forest field's offset in km, rounded to the slider's 0.1 km step and held to its 6 km range; the page writes it to the link when the slider is let go), `view=top|seam|flight`, `t=14.4` (seconds into the flight), `seed=N`, `fps=1`; the page
  keeps the URL in step with what it shows.

Tests: `test/mesh.test.ts` (every vertex at its cell's height for all three variants, the swap gives the weld's
heights, no all-sea triangle, every land quad drawn, unit normals), `test/view.test.ts` (the before and after rows
equal `seamScore` over the same grids, and the flight gets the seam's centre line), `test/colour.test.ts` (the heat scale is
monotone in lightness), `test/forest.test.ts` (the colours the viewer puts on every land cell are `forestMode(coldField(...))` worked out again from
the field's pieces, for both rules and offsets that are not zero; the pack's forest ids and the viewer's modes agree cell for cell on the weld; the field is read once for a change of look; the
sliding and the bands, as measured above), `test/forest-figures.test.ts` (the figures above, as loose bounds), `test/viewer.test.ts` (the page in Chromium: Flight opens from the link and from a beat button, the scrubber
and the link's time put the camera where `cameraAt` says, play and pause, the keys; the forest view's counts equal the field's for the link, the slider,
the bands and the weld). The browser tests skip where no Chromium starts,
and fail there if `MML_REQUIRE_RENDER` is set, which is how CI runs them.

Frame rate, measured once on one desktop (a reading, not a benchmark) with `fps=1` (draw every frame) in Chromium (Playwright 1.60, headless, ANGLE on Direct3D 11)
on an NVIDIA GeForce RTX 4070 Ti SUPER: 180 fps, the display's refresh rate, for the miniature (205,034 triangles),
the heat overlay and the film island (77,266 triangles), at 1440 x 900 and at 390 x 844 at 2x. With vsync and the
frame limit off, Chromium issued 3,600 to 5,400 draws a second.

## The flight

`src/flight.ts` is one camera move over the miniature: 30 s at 24 fps, 720 frames, a pure function of time. `islandFlight(ground).cameraAt(t)`
reads no clock and no random number and has no three.js in it, so any frame can be computed on its own, in any order, twice. Building the
whole route from a world took 10 to 24 ms in node (one machine, two runs). The viewer's Flight camera and the control pack both draw
`cameraAt`, so they put the camera in the same place for the same `t`.

**What is flown.** The procedural miniature, the same mesh the viewer draws, over the weld variant that is showing (the pack flies the weld
by default, the viewer opens on the paste). The film island is not flown and is not in the pack: it is a 2.65 MB model the page downloads from
another host when its button is pressed, this repository does not hold it, and the Flight button is disabled while it is shown.
The film's own flight, all 900 frames of route `s7v4`, is in [`flights/film.json`](flights/film.json) as a flight path of the spec; it is flown
over a model of the whole film world by the Blender render in [`blender/`](../blender/README.md) and by [The World explorer](#the-world-explorer), not by the miniature's viewer.

**The route is read off the world, not typed in.** Its six keys are placed from the seam's centre line, the coast where the seam leaves the
island, the highest cell and the centre of the land, so no number in `routeKeys` is a cell of one seed (`test/flight.test.ts` builds another
seed and gets another route with the same six beats). The keys are joined by cubic Hermite curves in the ground plane, so position and aim are
continuous in velocity. Height is not a key: the eye keeps its beat's clearance above the highest ground within 300 m of it, the floor
is widened by a running maximum and smoothed with a 0.4 s Gaussian, and a Gaussian of something that is nowhere under the floor is nowhere under the
floor, so the eye clears the ground by construction rather than by a pass that could miss a ridge. The aim rides the same smoothing without the
widening. The lens is the city's: 35 mm on a 24 mm sensor, 37.85 degrees vertical, imported from `@masia-media-lab/city/flight`.

| beat | at | frame | what the camera does |
|---|---|---|---|
| approach | 0.75 s | 18 | low over the sea south of the island, looking up at the mountains west of the seam |
| shore | 4.2 s | 101 | across the coast, the coast ramp underneath |
| forest | 9.0 s | 216 | up the lowland west of the seam, looking at the tree line |
| seam | 14.4 s | 346 | low and close west of the seam, looking up its centre line |
| summit | 20.4 s | 490 | over the highest peak, from the south-west |
| pullout | 29.25 s | 702 | backing out and climbing until the whole island is in frame |

Read off the route for seed 1 over the weld, once, with a scratch script that is not kept (`test/flight.test.ts` holds each of these as a bound, not as these figures; heights are above the ground
under the eye, with the sea counted at its 5 m): the eye is a median 491 m up (quartiles 295 m and 943 m), 80 m at its lowest, and never closer than
the 60 m floor; for the first 21 s it stays under 1 km above the ground (under 1.2 km over the paste); the pull-out climbs to about 11 km.
It is not a drone shot: the median speed is about 1.2 km/s, the peak about 4.5 km/s in the pull-out, the path is about 53 km, and the camera turns
at most about 20 degrees a second and pitches at most about 10 (between -25 and +8.5 degrees). Near is set to a fraction of the clearance
(20 to 150 m) and far to 120 km, so nothing solid is cut and the sea runs to the horizon.

In the viewer: Camera, Flight (key 4) turns the orbit controls off and shows a play button (P), a scrubber, and one button per beat; the page keeps
`view=flight&t=14.4` in its URL. Switching the weld swaps the ground and rebuilds the route over it, at the same time in the flight. One animation frame plays at most a quarter of a second of the route, so a tab that was hidden, or a page that stalled, does not make the camera jump ahead. If a route cannot be planned over a ground (it needs land under the seam's centre line; no seed of the demo's size lacks it, 400 were tried), the page says so, disables Flight for that ground and keeps the orbit views. The seam beat
looks along the seam, but with the weld the seam is not something the eye can pick out of the picture, which is what the weld is for: over the paste
it is a cliff with a saw-tooth edge, and the heat overlay and the pack's ids show where it is.

## Fly it yourself

`pnpm --filter @masia-media-lab/island dev` serves the viewer at http://localhost:5180/; `pnpm dev` at the root serves it inside the
editor at http://localhost:4310/viewers/island/.

1. Open the viewer from the editor: scene s07, "Open island viewer". The page then carries `?scene=s07&layer=island`, the layer a
   saved path goes to. Opened on its own, the same steps end in a download instead.
2. Press Fly (key 5). The camera starts where the current view left it. W, A, S and D move along the view at 300 m/s, E and Q go
   straight up and down, Shift is five times faster, and a drag with the primary button turns the camera (one finger on a trackpad is
   enough). The panel shows the eye's height and how clear it is of the ground around it, and warns under the 60 m a saved path keeps.
3. Record (R) starts a recording; pressing it again stops it and simplifies the frames to camera keys, and the panel says how many.
   Save to scene sends them through `studio_flight_keys_set` (preview, then apply); off the editor, Save downloads
   the keys as `island-path-<seconds>s.json`.

**The keys and the tolerance.** The page records the camera as it drew it, puts it on a 30 fps grid and keeps the fewest keys whose
curve stays within 1% of the aim distance of every recorded eye (at least 5 cm), 0.5 degrees of aim and 0.25 degrees of lens
(`FLIGHT_TOLERANCE` and `simplifyFlight` in [`spec/`](../spec/README.md)). The aim point is 3 km ahead of the eye, so the eye's
budget is 30 m; a steady pass costs a few keys, a turn a few more. The path is flown as written: nothing lifts it over a hill. The
tool refuses a path that comes closer than 60 m to the highest ground within 60 m of the eye (`pathClearance` in `src/path.ts`),
the floor the package's own flight keeps, and names the second and the clearance where it does.

[`editor/test/fly.page.test.ts`](../editor/test/fly.page.test.ts) flies the viewer in Chromium: Fly, Record, two seconds of E and D held,
Stop, Save, and the scene's layer has a path that climbs more than 300 m and moves more than 300 m. A stale
`island/dist/viewer/` (built before this change) has no Fly button: `pnpm --filter @masia-media-lab/island build:viewer` again.

![Scene s07 before and after a tool raised one key of its path by 300 m: the middle frame looks down on the summit from higher up; the first and last frames are the same](../docs/media/flight/island-before-after.jpg)

Scene s07 of the lore film at 480x270, scene seconds 19.3 to 21.8, rendered by `studio_scene_render` with `layers: engine`. After:
`studio_flight_keys_set` raised key 23 (path second 19.54, the key nearest the summit) by 300 m; only the frames near it change.

## The World explorer

`pnpm --filter @masia-media-lab/island dev` serves it at http://localhost:5180/world.html; `pnpm dev` at the root serves it inside the
editor at http://localhost:4310/viewers/island/world.html.

The film's whole world model, flown at full scale in the browser: `island-world` of [`blender/assets.json`](../blender/assets.json),
52,759,752 bytes, sha256 `a3e68e7663ea…`, the model [`blender/`](../blender/README.md) renders scene 7 from. It is in the frame the film
and Blender use, as it is: +X east, +Y up, -Z north, 1 unit = 1 km, nothing re-centred.

- **Where the model comes from.** Under the editor, from `/lab-assets/blender/a3e68e7663ea-island-world.glb`, which the editor answers
  from the lab's asset cache (`pnpm assets:fetch` fills it; when it is empty the editor fetches the file into it first and the page
  shows the editor's progress). Anywhere else, straight from `media.masia.to`. The page shows how many MB it has read; with no network it
  says "Offline: the world model (52.8 MB) could not be downloaded from media.masia.to (...)" and offers Try again.
- **The film's flight.** Play flight flies [`flights/film.json`](flights/film.json), its 900 frames at 30 fps, with the film's lens: a
  vertical field of view of 58.7 degrees, near and far at 0.02 and 700 km, and the picture shifted by 4% of its height
  (`setViewOffset`, the same shift Blender takes as `shift_y`). `?t=13` holds any second.
- **Exploring.** Any flying key or a drag takes the camera from where it is: W A S D, E up, Q down, the arrows or a drag to turn,
  Shift the afterburner (eight times over 1.5 s), Space to brake. The cruise is half the height above the ground or the water a second,
  between 10 m/s and 1.65 km/s, and the eye never goes lower than 30 m above either; there is no walk mode. H flies back to the film's
  start, N and Shift+N to the next and the previous place, a click picks a point on the ground and Enter or a double click flies there.
- **Places from the data**, not typed in: the film's first and last frame, where its flight first crosses the coast, the highest
  point of the near tile, the highest point of the whole model and the middle of its lakes. On this model: Film start 6.00 km up,
  Coast 0.01 km, Window peak 4.51 km, Lakes 0.57 km, Summit 7.89 km, Film end 1.61 km.
- **HUD and map.** Height above the sea (curved with the Earth) and above the ground or water, km/h, heading with a compass word, and
  x and z. The map is a hillshade of the model's own heights, north up, with the film's route, the places, the camera's arrow and a
  10 km bar. `?hud=0&panel=0` leaves the picture alone.
- **The look** is a port of the Blender scene's ([`blender/scene/island.json`](../blender/scene/island.json)): its moon, camera fill,
  sky and air (an exponential haze over height, applied before the tone mapping), the land's albedo scaled down, and the same
  exposure. The model's own materials (a texture on the near tile, vertex colours on the far tiles) are drawn as they are.
- **Record and save.** R starts and stops a recording: flight keys in km, in the film world's frame, with the film's lens on the first
  key and its shift. Opened by the editor for a layer (its "Explore the world" link carries `?scene=&layer=`), "Save to scene" gives
  that layer its own viewer, the Blender scene `island` flying these keys, through `studio_viewer_set`. Anywhere else the keys are
  downloaded as JSON for `pnpm --filter @masia-media-lab/blender render -- --path <file>`.

![The World explorer at the film's start: the HUD at the top left, the map at the top right, the places and the recorder in the panel](../docs/media/world-explorer/start.jpg)

The film's first frame, 6 km over the sea south of the island, at 1600x900 in headless Chromium on software GL. The crater island in
front and the coast at the right are where the film has them. What looks wrong: a column of moonlight on the sea (Blender draws
the same), the land shines as if wet, the snow is washed-out lavender, and the map's labels are small and Coast and Lakes overlap.

![The Summit place: the highest point of the model, seen from the south, 4.4 km above the ground](../docs/media/world-explorer/summit.jpg)

Summit (its button, or N until it comes): 7.89 km, the highest point of the model, from 10.06 km up. The 320 m tile shows its triangles on the
slopes, and the snow is one flat lavender white.

![Exploring north of the coast after turning left and flying on: the HUD heading reads 331 degrees NW](../docs/media/world-explorer/flown.jpg)

From Coast, after the left arrow and W: heading 331 degrees NW, 4.27 km above the ground, the lowland and the mountains of the
middle of the island. A click picked the point the foot line names.

**Against the published film.** [`media/film-vs-viewer.jpg`](media/film-vs-viewer.jpg): the published film's frames 60, 165, 270, 390,
450 and 600 at the left, this page at the same second (`?t=2` to `?t=20`, 1280x720, `hud=0&panel=0`) at the right.

![The published film's frames 60, 165, 270, 390, 450 and 600 beside the World explorer at the same seconds](media/film-vs-viewer.jpg)

The camera and the composition match: the horizon sits at the same height, and the coast, the crater island, the ridges, the peak right
of centre at frames 270 and 390 and the valley at 450 and 600 are where the film has them. The look does not. The film is a painted
composite: a night sky with the Milky Way, aurora and a moon disc, dark forests, sea ice, plumes and glows, and darker, more saturated
colour. This page has a plain lavender sky, pastel green lowland, pale snow with a sheen, a smooth sea with a moon glint, and no
forest, ice or effects; the far land fades into lavender air. It is what the Blender scene draws (same model, same light and air),
not what the film shows.

**Measured** (headless Chromium, Playwright 1.60, on one desktop; readings, not benchmarks). The model read from a local copy and
ready in 1.1 to 1.2 s; under the editor, from its cache, ready in 1.1 s. Flying north from Window peak at 1600x900 on software GL,
9.7 frames a second; headless with the GPU flags, 1.3. The page in a desktop browser on a GPU, and the download from
`media.masia.to` in a browser, were not timed.

**One answer for the units.** An island engine layer's `path` param (`studio_flight_keys_set`, artifact `path-<layer>`) is in the
engine's metres over the miniature. A layer's own Blender viewer (`studio_viewer_set`, artifact `view-<layer>`) flies km in the film
world's frame. The World explorer records km and saves only the second way: the layer's viewer, never its engine path. The editor's
"Render scene" renders engine layers alone, so it still renders the miniature's flight; the saved path is rendered by the layer's
Blender panel ("Render frame in Blender", one frame) or by `blender render --path` from the downloaded file. **The three.js island
layer cannot fly the full model**: it flies the procedural miniature in metres, and a 52.8 MB model in km is not something it loads.

Run once end to end on the editor (the demo film, scene s07, layer `island`): the page read the model from the editor's cache, R, W
held, R gave 5 keys from 4.59 s, Save to scene put `{ kind: blender, scene: island, path: view-island }` on the layer, and the layer's
Blender panel rendered its frame 30 at 960x540, 8 samples, in 18.9 s; the same keys as a file rendered with
`blender render --path <file> --only 0,120 --size 960x540 --samples 16`.

Tests: `test/explore.test.ts` (the rules, in node: the height grids off the model's lattices, land against water against the curved
sea, the pick, the cruise, the afterburner, never under the ground, the brake and the stop, the jump, the film's camera at a second,
the places on a small island in the model's shape, the lens on recorded keys), `test/world.test.ts` (the page in Chromium on that
small island, answered for the model's real address: the progress line, the places, the film's camera and lens at frame 390 where
a world point lands within 0.1 px of `projectPoint` in [`blender/src/project.ts`](../blender/src/project.ts), play and pause, flying
by the keys never under 30 m, N and H, the recorded keys and their download, the offline message and Try again), and
[`editor/test/lab-assets.test.ts`](../editor/test/lab-assets.test.ts) (the editor's asset route: from the cache, fetched with progress,
a failed fetch said once, unknown keys refused).

## In a film

A film spec plays the flight as an `island` layer: `{ "kind": "procedural", "generator": "island", "params": { ... } }`. The knobs are one zod
schema in `src/params.ts` (`IslandParamsSchema`), every one with the value the film's scene 7 uses, so `{}` is that scene:

| knob | default | what it does |
|---|---|---|
| `seed` | 1 | the world seed: outline, terrain and the route over them |
| `weld` | `weld` | the ground that is flown: `paste`, `crossfade` or `weld` |
| `startS` | 0 | the flight second the layer starts at (0 to 30) |
| `speed` | 0.95 | flight seconds per layer second; scene 7 runs 31.52 s, so at 0.95 the flight ends with the scene |
| `path` | `''` | a camera path to fly instead of the island's own flight: the id of a `data` artifact of the scene holding flight keys; `startS` and `speed` apply to it too |

`src/scene.ts` turns a layer second into a flight second (`flightSecond`: `startS + t * speed`, held at both ends of the flight), a pure
function the tests pin. `viewer/film.ts` (`islandWorld`, exported as `@masia-media-lab/island/film`) is the drawing side: it builds the
world and the miniature once per seed and ground (`viewer/stage-scene.ts`, the same scene the control pack renders), keeps one WebGL
renderer per frame size, and for each frame puts the camera at `cameraAt(flightSecond(...))` and returns the canvas. The player mounts it
through `@masia-media-lab/player/engines`; the spec's `timeOffsetMs` is added to the layer's time before the flight second is taken.
`artifacts.json` lists what a scene that uses this layer points at (the engine, the route, the terrain map, a frame of the film and the control sheet), each picture with
its SHA-256 and size.

## The control pack

The flight is deterministic, so the shape of the ground and the place of the camera, which a video model would otherwise have to guess, can be written
down exactly. `control` writes, per frame of the flight over the miniature: the frame itself, the depth of every pixel in metres, the view-space
normal of every surface, an id mask with a legend, and the camera. It is the [city's pack](../city/README.md#the-control-pack) with the island's
scene in it: the same files, the same encodings, the same manifest conventions, written by the same code (see [What is shared with
the city](#what-is-shared-with-the-city)). Materials and light are not in the pack. No model has consumed this pack from this repository: nothing here
has been conditioned on it, and nothing has been scored against it.

```
pnpm --filter @masia-media-lab/island control -- --out out/pack --frames 0..719 --width 1280 --height 720
pnpm --filter @masia-media-lab/island control -- --out out/pack --only 18,101,216,346,490,702 --width 640 --height 360 --contact out/contact.jpg
```

Options: `--out <dir>` (relative to `island/` when run through `pnpm --filter`), `--frames a..b` (inclusive, of 0..719), `--only 18,346`,
`--width`/`--height` (default 1280x720), `--seed` (default 1), `--weld paste|crossfade|weld` (default `weld`: the ground the flight is made
over), `--gpu` (use the machine's GPU instead of software GL), `--contact <file.jpg>`, a sheet of the frames written (the six beat frames by default).
It needs a headless Chromium and nothing else: no ffmpeg, no network, no model. The second command writes the pack that the picture below
was made from.

![beauty, depth, normals and ids at the six beats of the flight](media/control-pack.jpg)

The six beats of the flight at 640x360, as `--contact` writes them (the beauty, then depth stretched per tile, normals, ids). Sky is black in depth
and ids and grey (the zero normal) in normals, and in beauty it is the sky the flight is flown under (`SKY` in `viewer/miniature.ts`, `#9fb6c9`), which
the fog fades the far sea and the far land into. The seam beat's id row is mostly orange because the seam is a wide band of the ground, not a line.

| In `<out>/` | What |
|---|---|
| `beauty/f0346.png` | the miniature at the flight's camera: 8-bit sRGB, antialiased, the viewer's meshes, lights and fog, under the flight's sky |
| `depth/f0346.png` | 16-bit grey, linear eye-space depth in metres, log-encoded between that frame's own near and far; code 0 is no geometry |
| `normals/f0346.png` | 16-bit RGB, view-space unit normal; the zero vector is no geometry |
| `ids/f0346.png` | 8-bit indexed, no antialiasing: the palette index of a pixel is its id in the legend |
| `camera.json` | per frame: t, near, far, eye, target, up, the world-to-camera matrix, and the distance; plus the shared intrinsics |
| `manifest.json` | seed, weld variant, the hash of the heights, fps, frame range, units, every encoding, the legend, the object table, and a SHA-256 of every file |

The conventions and the depth and normal encodings are the city's, written into `manifest.json` and `camera.json` so a reader never has to infer them:
right-handed, the camera looks down -Z, `worldToCamera` is column-major, pixels are y-down, metres and seconds. The scene axes are x east, y up,
z south, and the units metres (the viewer's kilometres, scaled by 1000), so a pixel unprojected with its depth and the camera's matrix lands at the
ground's own coordinates in metres.

**The ids.** One pixel carries exactly one id, and the ids are land-cover classes, not objects:

| id | name | colour | what it is |
|---|---|---|---|
| 0 | sky | `#000000` | nothing solid: the sky, and the sea beyond the 120 km far plane |
| 1 | sea | `#1f5a9c` | the water plane, 5 m above the datum |
| 2 | shore | `#e3d28f` | land on the coast ramp (within 1.5 km of the sea) and the cells the coast mask cuts through |
| 3 | broadleaf | `#4f9a3c` | forest mode broadleaf: the cold field is below 0.2 |
| 4 | mixed | `#2f7a55` | forest mode mixed: 0.2 to 0.55 |
| 5 | conifer | `#1c4a3a` | forest mode conifer: 0.55 to 0.9 |
| 6 | bare | `#b3a9a0` | forest mode bare: 0.9 or more, above or beyond the tree line |
| 7 | seam | `#e8531f` | the cells the seam meter scores: a band on the seam's centre line, away from the coast |

The forest ids come from `forestGrid` in `src/field.ts`, the function `demo` draws its forest preview from, so the mask and the preview are one
function's output; they follow the weld variant that is flown (the cold field reads its heights). The viewer's [forest view](#the-viewer) reads the modes through the same
`forestFill`, in these colours, and `test/forest.test.ts` checks that on the weld every cell the mask calls a forest is the mode the viewer colours. The mask is not the
whole view: it gives the seam zone and the coast ramp their own ids over the forest, so it carries a forest id on about half of the land (`forest-figures` prints the count: 51,267 of 101,470 cells at seed 1), the
view on all of it. The ground is one surface: a border between two land ids is a
change of what the ground is called, not an edge in the geometry. Only sky/sea/land borders are real edges, and a reader who treats an id border
as a geometry edge will find edges that are not there. Each id is its own piece of the terrain mesh (a triangle takes the id its corners share, else its first corner's), so the id
of a pixel is the id of the triangle under it; the sea is its own object.

### The sky the flight is flown under

```
pnpm --filter @masia-media-lab/island control -- --out out/band --only 598,640,718 --width 832 --height 480
```

![the same three frames of the pull-back, drawn on the viewer's dark ground and under the sky](media/pack-sky.jpg)

Frames 598, 640 and 718 of the flight (the film's pull-back from the ridge to the whole island), left as the pack drew them until
now, right as it draws them since. The scene's background and fog were the viewer's dark ground, so every pixel where nothing
solid stands came out near-black: a band over 28 per cent of frame 598, 23 of 610 and 9 of 640, gone by 680, where the camera is
high enough to see only sea. The knob is `SKY` in `viewer/miniature.ts`; `stage-scene.ts` paints the background and the fog with
it, and `test/control-pack.test.ts` asks that every pixel the ids call sky is lit (luma 177 now, 17 before, against a bar of 96).
The viewer (`pnpm --filter @masia-media-lab/island dev`, http://localhost:5180/) keeps the dark ground: it is a room to inspect
the miniature in, not a sky to fly it under.

### What is shared with the city

The island imports these from `@masia-media-lab/city` and does not copy them: `pack.ts` (the file layout, the depth and normal codes, the
intrinsics and the unprojection), `png.ts` (the PNG encoder and decoder), `passes.ts` (the one multi-target draw that writes depth, normal and id from
the beauty frame's own objects; its `classify` takes the scene's id tables, the city's by default, and still throws on a drawable it was not told about),
`control-quant.ts` (depth, normals and ids to bytes, in the page), `control-run.ts` (the command line, the bundle, the browser, the virtual
clock, the manifest and the contact sheet) and the lens constants of `flight.ts`. What is the island's own: the scene and its ids (`classes.ts`,
`viewer/miniature.ts`), the route (`flight.ts`), the page (`viewer/control-page.ts`) and the text that says what the normals are. Making the
city's command shareable did not change the city's pack, as far as one check showed: a pack written before the change and one after it (three frames at 640x360, 13
files) had the same bytes and so the same content hash, on one machine, once. No test pins that hash, because it is the GL stack's as much as the code's; the city's own tests are unchanged and pass. One change does reach the city's code path without changing its output: the
pass now sets a scene background aside while it draws, because a background overrides the zero clear the attachments need (the island's scene has one, the city's does not).

### What the tests prove

`test/control-pack.test.ts` writes two real packs with the shipped command (four frames, then two of them again) and judges every signal against the
terrain it came from, worked out in node from the world and the route. It follows the rule the city's render tests use: it skips when Chromium is missing
and fails instead of skipping when `MML_REQUIRE_RENDER` is set, which is how CI runs it. `test/sha256.test.ts` and `test/classes.test.ts` are pure and run anywhere.

| Claim | How it is shown | Measured (six frames, 640x360) |
|---|---|---|
| The pack is reproducible | two runs into fresh directories: the frames they share are equal byte for byte, and the manifest's hashes match the bytes; a frame does not depend on which others were drawn | content hash `35999626e13c5ecd` in two runs on one machine, for the six frames above, every file equal ([record](records/control-pack-2026-12-14.json)); the test compares the runs with each other and pins no hash, as the hash is the GL stack's as much as the code's |
| The camera is the route's | `camera.json` against `cameraAt` at each frame's time; the matrix puts the eye at the origin and the target straight ahead | equal to within 5 mm |
| Depth means metres | a pixel unprojected with its own depth lands on the terrain (or the sea) within two depth codes along the ray, times 1.5, plus half a metre | land: median 0.02 to 0.46 m off, 99th percentile 0.1 to 1.7 m, worst 3.6 m, in the pull-out, where the ground is tens of kilometres away and one depth code is metres; the worst land pixel of a frame uses 0.15 to 0.60 of what the bound allows |
| The sea is flat at 5 m | the same unprojection, over the sea's pixels | median under 0.25 m off at every range; the 1st and 99th percentiles are within 5.4 m at 10 to 120 km, where one depth code is about 1 to 14 m |
| Depth and ids agree | every pixel with an id has a depth inside near..far; the sky has neither depth nor normal | 0 sky pixels wrong |
| Normals are unit | length within 3 codes of 1 | bounded by the test only |
| Normals are the shading normals | land normals against the mesh's vertex normals interpolated at the pixel's ground point | median 0.004 to 0.07 degrees, 99th percentile at most 0.41, worst 1.4 ([record](records/control-pack-2026-12-14.json)); the largest of each is the pull-out frame 702, which the test does not draw: over the test's four frames the median is at most 0.015, the 99th percentile at most 0.11 |
| The sea's normal is up | in the world, the sea's normals against +Y | under 0.001 degree in every frame with sea in it ([record](records/control-pack-2026-12-14.json)) |
| Ids are a legend | every pixel is a value the legend names, and `blendedPixels` is 0 | 0 |
| Ids are registered | the id of a land pixel is the id of the terrain triangle its unprojected position is in | 0 to 0.04 % of land pixels differ, which is what a depth code across a triangle's edge does; 0.04 % is frame 702, the test's four frames are at most 0.009 % ([record](records/control-pack-2026-12-14.json)) |
| Each beat shows what it is named for | the approach has sea and sky, the forest beat forest ids, the seam beat the seam, the summit bare ground | the approach's sea is 70,415 pixels ([record](records/control-pack-2026-12-14.json)); the test asks for 500 |

Figures without a record link come from one earlier run, and its record was not kept. The tests assert bounds around these, several times what a run measured, not the figures. Where a depth figure is in metres it is a bound on the pack
agreeing with the world; it is not a claim about any model.

### Limits

- **The miniature only.** The pack flies the procedural miniature. The film island is a model fetched from another host, is not flown and is
  not in the pack. The terrain is a 60 m grid with a 5 m sea, so the pack is exact about this mesh, not about any real place.
- **Same bytes, on one setup.** Two runs on the same machine, with the same Playwright 1.60 Chromium on software GL (SwiftShader), write the same bytes. I have not checked
  across machines, operating systems, `--gpu` or other browsers: the terrain is computed in JavaScript and the pictures by the GL stack, so another setup may differ,
  and the manifest records the `gl` string and the hash of the heights to show which was used.
- **Ids are zones, not edges** (above). The seam id is the feather band the meter scores, so at the seam beat it fills most of the foreground.
- **The normals are the beauty's shading normals**, smooth: the terrain's vertex normals (central differences of the height grid) interpolated across each
  triangle, with the water's straight up. They are not the faceted face normals, which differ from them by 5 to 7 degrees at the median, so a
  reader who wants the true surface slope should take it from the depth.
- **The sea is a flat plane with no waves and no depth**, and beyond the 120 km far plane it reads as sky. In the pack, and only there, the sea is cut into 2 km squares (the
  viewer keeps two triangles): over two triangles 800 km wide the depth of the sea's pixels was off by 1 to 9 m in the first pack measured, and cut into squares its median error is under 0.25 m.
- **Depth has a fixed relative step**, 0.010 to 0.012 % of z per code: millimetres near the ground, metres 30 km out. That is the encoding, not the world.
- **`--weld paste` shows the seam.** The default flies the weld, where the seam is not something a picture shows; with the paste the same route shows it as a cliff with a
  saw-tooth edge in the beauty and the normals, and the ids and the camera differ slightly (the route is built over its own ground).
- **Size and time.** About 0.72 MB a frame at 640x360 (beauty 150 KB, depth 76 KB, normals 494 KB, ids 2.5 KB, averaged over the six frames) and 2.47 MB at 1280x720 (the seam frame, one frame), [record](records/control-pack-2026-12-14.json); the whole 720-frame flight at 1280x720 has not been written, so its size is not measured. In the page on one desktop with software GL, in that record: 0.13 to 0.19 s a
  frame at 640x360 after the first (0.46 s, with the page's warm-up) and 0.70 s for the one frame at 1280x720.

## Not done / known gaps

- **The miniature is not the film island.** The 3.3 GB package that rebuilt scene 7 (900 frames at 256 spp + OIDN,
  88.41 s a frame, 23.0 h) stays private; what runs from a clone is a TypeScript miniature that shares the rules and the
  seam numbers. The film island in the viewer is a 2.65 MB model downloaded from `media.masia.to` and baked by that
  private pipeline; this repository does not build it. The World explorer flies the whole 52.8 MB world model, which the same
  pipeline made; this repository does not build that either.
- **The World explorer has the Blender scene's look, not the film's**: no painted sky, forest, ice or effects (see
  [Against the published film](#the-world-explorer)). Seen in its pictures and not fixed: a column of moonlight on the sea, a wet-looking
  sheen on the land, washed-out lavender snow, triangles on the 320 m tile, and small map labels that overlap. At 800 px wide the panel takes half the window.
- **The three.js island layer cannot fly the full model**, and "Render scene" renders engine layers only: a path saved from the World
  explorer is rendered by Blender, not by the scene render.
- **The weld was never made the default world** of the film: the weld run is a measured result, not something the published
  frames used.
- **Only the control bench has consumed the island control pack**: an 81-frame stretch of it was fed to video models as
  control and their clips scored against it ([the bench](../neural/README.md#the-control-bench-the-same-model-with-the-control-pack-and-without-it)),
  and no frame of any of them reached the shape bar of 0.65. Nothing has been trained on it. The limits of the pack itself
  are under [The control pack](#limits).
- The forest is a cold field, not placed trees; the sea is a flat plane with no waves.
