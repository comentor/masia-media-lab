# city: a seeded sphere city, flown by a camera path

A procedural city generator and flight renderer: one seed builds a city of spheres arranged as a sphere (99,360 of them at film scale),
a camera path flies from a single home out to the whole city, and three.js draws every frame in headless Chromium at t = i / fps. The film used
it for scene 12, the last scene (4:09 to 4:28 of the 268.5 s cut): a camera that starts on one home, pulls back through
a family, a node and the city floor, and lands on the whole city under an aurora. This folder explains how, with real numbers, and ships a
miniature of the same idea that you can run: a seeded city, a flight with beats, and a deterministic headless render
(180 frames in about 80 s on software GL, identical bytes on every run).

![The Masia sphere, first beat](media/01-sphere.jpg) ![The node: three discs and twelve cradles](media/02-node.jpg)
![The city floor](media/03-floor.jpg) ![The whole city](media/04-city.jpg)

Stills: the production engine (it is not in this repository) in its short-film variant, flora off, probe mode, 720p, at 0 s, 7.4 s, 10 s and 22.5 s
of the 22.5 s flight. They match the look of the cut but are not frames of it: the cut's floor also carries lit mint panels
that this probe does not draw, and the engine now draws flora by default (the published clip is labelled "without flora").

## What scene 12 is, and what it is not

An earlier description called it a Blender orbit. It is not. The frames of the published cut between 4:09 and 4:28 are the
three.js world (flat-shaded homes, the node discs, the aurora curtains), the film plan lists the clip as the three.js flight,
and the clip baker handles it as the page-12 clip. A separate Blender tool, in Masia's private codebase, renders photo
references of the universe backdrop; nothing from it is in the cut.

## The world

One home is a sphere 33.02 m across. Everything else is counted in homes.

| Part | Rule | Count |
|---|---|---|
| Skin | the city sphere, R 1651 m (100 homes across); panels of one size, about 3.2 m | 1 |
| Layers | geodesic spheres of frequency 2, 4, 8 at R 4953, 8255, 11557 m (3302 m apart) | 3 |
| Nodes | every vertex of a layer: 42 + 162 + 642 | 846 |
| Gates | the 42 nodes of the first layer; their avenues start on the skin | 42 |
| Avenues | a direction seen one layer down goes straight out; a new direction is "born on a hoop" | 246 |
| Hoops | every edge of every layer, a straight strut between neighbours: 120 + 480 + 1920 | 2520 |
| Node | three discs 162.1 m across, 33.02 m thick: transport, life, cradles; 12 cradles on the rim | 3 discs |
| Grono | one family: a heart sphere and nine homes, seven of them settled, hung on a cradle | 9936 |
| Empty nodes | chosen by the seed, dark | 18 |

That is 10,152 cradles, 9,936 gronos (828 live nodes x 12) and 99,360 spheres. The seed trunk is the +X avenue: the same
direction is a vertex of all three layers, so one straight line crosses the whole city. Joints follow one rule: a thing that
continues a direction is a straight tube from its parent, a thing that does not is born on the hoop between neighbours.

Look: ACES tone mapping at exposure 1.85; one key (1.15, from [-1, 0.85, 0.62]), one rim (0.9), one fill (0.55); no point
light. A fresnel membrane shows the city's edge from outside, and an aurora
curtain (corona A) hangs on both poles.

## The flight

The baked flight is 22.5 s at 30 fps (675 frames) over six rungs; a rung is a place the voice names, framed from a distance:

| Rung | sphere | grono | node | floor | dandelions | city |
|---|---|---|---|---|---|---|
| Eye to target, m | 56.7 | 316.3 | 671.9 | 1255 | 14,164 | 53,959 |

- **Distance is exponential.** The scale grows about 1000x from one home to the whole city, so time is laid out in ln D. A
  cubic Hermite through the rungs gives every fly-out the same mean zoom speed (0.492 ln D per second).
- **Beats are slow, not still.** At a named rung the camera keeps a quarter of cruise speed, so the picture breathes:
  sphere 0.0 to 1.5 s, grono 4.69 to 5.69, node 6.94 to 7.94, floor 8.72 to 11.22, city 18.5 to 22.5.
- **Framing blends** target, direction and up between neighbouring rungs with a smootherstep; the eye also orbits slowly.
- **Clearance is planned, not hoped for.** The eye stays at least 600 m from every node centre after the node beat (367 m
  before planning, two detours), tube axes stay under 15 % of the frame width (2628 % before), and a clamp holds the eye
  3.22 m off any surface (20 bodies).
- **`--probe`** renders chosen frames and writes `contact.png`, `beats.json` and `diag.json` (per frame: rung, distance,
  triangles, draw calls, clamp, GPU ms). Frames show 6.3 million triangles near and 3.0 million at the city; on a desktop
  GPU a warm frame took 3 to 21 ms, and a frame drawn cold after a jump to another rung 0.3 to 8 s.

## From 22.5 s to the cut
The bake runs at 30 fps and the clip baker (not in this repository) interpolates it to 60 fps with RIFE 4.25. This clip is the one that needed
flow scale 2: it opens on a sub-pixel pull-back where scale 1 "snapped", and the 60 fps export alternated a duplicate and a
jump for 48 to 51 frames. Scale 2 removed that (leave-one-out 35.0 to 35.4 dB; the fastest two seconds lost 0.5 dB, so the
scale is set per clip, never globally). The slot is 19.5 s and the bake is 22.5 s: I did not trace how the clip is fitted
(trim or retime), so I do not claim it here.

## Determinism
Every frame is a pure function of its index: t = i / fps, camera from the path, scene from the seed. No requestAnimationFrame,
no wall clock, no `Math.random`. The bake renders any frame alone, in any order, and the same frame twice gives the same
pixels. That is what lets a long bake resume, lets a probe show one frame of a 675-frame flight, and lets the cut be rebuilt.

## The miniature

Same rule, same constants (the table above), a fraction of the detail. `src/`:

| File | What it does |
|---|---|
| `geodesic.ts`, `rng.ts`, `hash.ts` | icosphere subdivision with +X a vertex; labelled seeded streams; content hash |
| `city.ts` | `buildCity(seed)`: layers, avenues, hoops, discs, gronos, skin, hero, stars, one hash |
| `flight.ts` | the ln D flight: Hermite timeline, beats with frames, smootherstep framing |
| `clearance.ts`, `rungs.ts` | distance to every surface; picks the side the camera leaves from |
| `scene.ts` | three.js scene from the arrays: instanced meshes, sky, membrane, aurora, lights, ember |
| `frame.ts` | one frame as the bake draws it: the stage (city, rungs, flight, scene), a renderer at pixel ratio 1, frame i, its PNG |
| `page.ts`, `render.mjs` | browser entry of the bake; Playwright with a virtual clock, PNG frames, ffmpeg, contact sheet |
| `timeline.ts`, `viewer.ts`, `viewer-build.mjs` | the viewer (below): beat markers from the flight, the page, the esbuild build and dev server |

Four rungs (sphere, grono, node, city), 6 s at 30 fps, 180 frames, 1.4 million triangles in 16 draw calls. The hero grono hangs on the first cradle of the
layer-2 node on the +X avenue. Dropped: flora, the light orchestra, focus dimming, per-frame detail switching, interiors; skin
panels are about 80 m, not 3.2 m. The clearance planner turns the first three rungs
60 degrees about the seed avenue, because from the preferred side the eye clips a home (-2.6 m).

```
pnpm install
pnpm --filter @masia-media-lab/city exec playwright install chromium   # once; ffmpeg must be on PATH (or set FFMPEG)
pnpm --filter @masia-media-lab/city test              # 65 tests, 6 files, about 25 s (63 in about 1 s without Chromium)
pnpm --filter @masia-media-lab/city typecheck
pnpm --filter @masia-media-lab/city render            # 6 s, 1280x720 -> city/out/ (not committed): city-mini.mp4, contact.png,
                                          # beats.json, diag.json, frames/; about 80 s on software GL
pnpm --filter @masia-media-lab/city render:check      # the four beat frames in two fresh browsers, second time in reverse order
```

Options: `--gpu` (faster, pixels may differ), `--size 640x360`, `--only 0,60,120` (frames only), `--seed 7`.
Measured here: the geometry hash of seed 1 is `8bb53039830db463` in node and in Chromium; three full renders gave the same
render hash (`ce04a99c21d0...`) with 0 of 180 frames different; `render:check` matched 4 of 4. The tests pin the numbers of the
world (846, 42, 2520, 10152, 9936, 99360), same seed same hash, different seed different hash, beats on `round(at x fps)`,
a quarter-speed beat, monotone zoom, under 2.5 degrees of turn per frame, and 10 m of clearance on every frame.

## The viewer

An interactive look at the miniature. It builds the city, the rungs, the flight and the scene with the same `buildStage`
(`frame.ts`) the bake calls, so there is no second scene builder.

```
pnpm --filter @masia-media-lab/city dev            # http://127.0.0.1:5180/, rebuilds on save, opens the browser
pnpm --filter @masia-media-lab/city build:viewer   # city/dist/viewer/ (not committed): index.html, viewer.js, viewer.css
```

The static folder uses relative paths only, so it works from any sub-path such as `/masia-media-lab/city/`. `?seed=7` builds
another city; `?mode=exact&frame=120&size=640x360` opens one frame.

- **Free**: orbit, zoom and pan with mouse or touch (three.js OrbitControls). The eye stays 25 m to 110 km from what it
  looks at, and that point stays within 20 km of the centre. A beat button moves the camera to that rung's framing.
- **Flight**: the camera from `flightPath` at t. Play, pause, scrub; one marker per beat of the flight, at the beat's time,
  over its slow window. The miniature has four (sphere, grono, node, city), so the timeline has four.
- **Exact frame**: frame i drawn by the bake's own `renderFrame` on a renderer made by the bake's `frameTarget` (1280x720 or
  640x360, pixel ratio 1): the code path of `__mml.frame(i)` in `render.mjs`. It shows the frame index and the sha256 of
  the PNG (16 hex digits; hover for all 64). Arrow keys step one frame.

The stats panel shows the seed, the geometry hash, triangles, draw calls, frame time, the rung, the eye-to-target distance
and the GL renderer. Free and flight mode draw on requestAnimationFrame and read the clock: that is the viewer, not the
bake. An exact frame depends on its index alone.

**What the exact-frame check proves.** `test/viewer.test.ts` bakes five frames with `render.mjs --only` (the four beats and
frame 120) at 640x360, builds the viewer the way `build:viewer` does, serves it under `/masia-media-lab/city/` and opens it
in a fresh Chromium on the same software GL. It moves the camera by hand in free mode and by a marker in flight mode, then
clicks each beat marker in exact-frame mode and types 120 into the frame field. The sha256 the page shows equals the
bake's for all five frames, and the page asks for nothing outside its sub-path. So the frame in exact-frame mode is the
frame the bake writes, byte for byte, and the live modes leave nothing behind that changes it. It says nothing about other
GLs: on a GPU the picture is the same frame but the bytes differ, as they do with `render --gpu`. Like the export's render
tests, it needs Chromium: it skips without one, unless `MML_REQUIRE_RENDER` is set, as in CI's Ubuntu test job. Before the
viewer existed it failed (no build), and with exact-frame mode drawing frame i + 1 it failed on the first hash.

Measured here, in headless Chromium on a desktop GPU with a 180 Hz display: free and flight mode held 180 fps (5.6 ms a
frame, the display's rate) at 1440x900 and at 390x844 with device pixel ratio 3 (drawn at pixel ratio 2). From the start
of a frame to the GPU finishing it took a median of 2.5 to 3.1 ms and at most 5.3 ms at p95, paused on three rungs, while
playing and in free mode. An exact frame at 1280x720 took 24 to 30 ms to draw and encode as PNG. The viewer test takes
about 24 s on software GL.

## Limits

- The miniature is not the engine: no flora, no light orchestra, no focus dimming, one fixed detail level. It shares the
  rule and the numbers, not the code or the look.
- Pixel identity is claimed for software GL (SwiftShader) with the Chromium that Playwright 1.60 installs; `--gpu` is for speed.
  The same holds for the viewer's exact-frame hash: on a GPU it is that GPU's bytes, not the bake's.
- The stills are today's engine with flora off, not cut frames; the 22.5 s to 19.5 s fit is not traced; the cut's in-between
  frames come from RIFE (interpolated, not rendered).
