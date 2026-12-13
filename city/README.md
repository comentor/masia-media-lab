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
| `scene.ts` | three.js scene from the arrays: instanced meshes, sky, membrane, aurora, lights, ember; `buildScene(city, look)` |
| `look.mjs`, `vacuum.ts`, `vacuum-material.ts` | the vacuum look (below): the flag, the Sun and the four surfaces as numbers and seeded arithmetic, the three.js materials |
| `frame.ts` | one frame as the bake draws it: the stage (city, rungs, flight, scene; `buildStage(seed, variant, look)`), a renderer at pixel ratio 1, `drawAt` any second of the flight, `drawFrame` frame i, its PNG |
| `world.ts` | the one export (`@masia-media-lab/city/world`): the city as a layer of a film, built from the same `buildStage` and `drawAt` (below) |
| `page.ts`, `render.mjs` | browser entry of the bake; Playwright with a virtual clock, PNG frames, ffmpeg, contact sheet |
| `timeline.ts`, `viewer.ts`, `viewer-build.mjs` | the viewer (below): beat markers from the flight, the page, the esbuild build and dev server |

Four rungs (sphere, grono, node, city), 6 s at 30 fps, 180 frames, 1.4 million triangles in 16 draw calls. The hero grono hangs on the first cradle of the
layer-2 node on the +X avenue. Dropped: flora, the light orchestra, focus dimming, per-frame detail switching, interiors; skin
panels are about 80 m, not 3.2 m. The clearance planner turns the first three rungs
60 degrees about the seed avenue, because from the preferred side the eye clips a home (-2.6 m).

```
pnpm install
pnpm --filter @masia-media-lab/city exec playwright install chromium   # once; ffmpeg must be on PATH (or set FFMPEG)
pnpm --filter @masia-media-lab/city test              # 129 tests, 10 files, about 22 s (the viewer and control-pack proofs need Chromium)
pnpm --filter @masia-media-lab/city typecheck
pnpm --filter @masia-media-lab/city render            # 6 s, 1280x720 -> city/out/ (not committed): city-mini.mp4, contact.png,
                                          # beats.json, diag.json, frames/; about 80 s on software GL
pnpm --filter @masia-media-lab/city render:check      # the four beat frames in two fresh browsers, second time in reverse order
```

Options: `--gpu` (faster, pixels may differ), `--size 640x360`, `--only 0,60,120` (frames only), `--seed 7`, `--look vacuum` (below).
Measured here: the geometry hash of seed 1 is `8bb53039830db463` in node 22 and in the Chromium that Playwright 1.60 installs; three full renders gave the same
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
another city; `?mode=exact&frame=120&size=640x360` opens one frame; `?look=vacuum` draws it in the vacuum look (below), and the Look menu in the dock does the same without reloading.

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

Measured once, on one desktop (headless Chromium, a discrete GPU, a 180 Hz display), so a reading and not a benchmark: free and flight mode held 180 fps (5.6 ms a
frame, the display's rate) at 1440x900 and at 390x844 with device pixel ratio 3 (drawn at pixel ratio 2). From the start
of a frame to the GPU finishing it took a median of 2.5 to 3.1 ms and at most 5.3 ms at p95, paused on three rungs, while
playing and in free mode. An exact frame at 1280x720 took 24 to 30 ms to draw and encode as PNG. The viewer test takes
about 24 s on software GL.

## The vacuum look

The default look is a night forge: a warm key, a cold rim, a hemisphere fill, a gradient sky, stars and an aurora. A photograph taken in space has none of that: one light, a black sky, black shadows. The vacuum look draws the same bodies that way, as far as a rasteriser can. It is opt in and changes the beauty pass and nothing else.

```
pnpm --filter @masia-media-lab/city render -- --look vacuum --only 0,60,119
pnpm --filter @masia-media-lab/city control -- --look vacuum --out pack
```

`--look default` is the same as no flag, and any other word is refused. In the viewer it is `?look=vacuum` or the Look menu in the dock (exact-frame mode keeps working: it draws the frame the bake draws with that flag). `neural/` does not pass the flag, so it still prepares its pack in the default look.

![the same frames in both looks](media/06-looks.jpg)

What it does, each point tested in `test/vacuum-scene.test.ts`, `test/vacuum.test.ts` or `test/look-pack.test.ts`:

- **One light, the Sun.** A white directional light, so its rays are parallel and it has no position to be near. It is a child of the scene, never of the camera, and its direction is a constant in world space (`SUN_DIR`, in `src/vacuum.ts`): the flight goes round the bodies and the Sun stays where it is. Only the place its shadow map stands follows the view (below), along that direction, and a test checks that after each update of the scene for a camera the direction to the Sun is still `SUN_DIR`. It was chosen by looking at frames: the camera stays on one side of the city, so a Sun behind it flattens everything and a Sun ahead leaves silhouettes.
- **No ambient and no sky.** No ambient light, hemisphere light, light probe or environment, so a surface turned away from the Sun is black. The test takes the pixels that face well away from it and finds all but a sliver of them exactly 0 (the sliver is a body thinner than a pixel, drawn by the anti-aliased beauty and missed by the ids). There is no bounce parameter either, so there is nothing to turn up into a fake fill.
- **No fog, no depth fade, no tint with distance.** The background is black, with no stars. The sky, stars, aurora and membrane stay in the scene, hidden, because the control pack classifies them and throws on a scene without them. The test counts the pixels whose whole neighbourhood the ids call sky: nearly all are 0, and the few that are not are bodies thinner than a pixel (a strut at 3 km), which the ids sample at the pixel's centre and miss and the anti-aliased beauty does not. A gradient or a star field would be most of them.
- **Four materials.** Matte white ceramic, brushed aluminium, dark anodised metal and gold foil, in `SURFACES`. Each instanced body takes one from a seeded stream of its own (`rngFor(seed, "vacuum-surface:<part>")`, so the city's own streams and the geometry hash do not move), by the proportions of `SURFACE_MIX`: a disc is mostly metal, a lit home mostly ceramic and a dark one mostly dark anodised metal. The skin and the Masia sphere are ceramic, with the panels' brightness kept (softened, and grey) and their hue dropped. The lit mint panels and the ember are not lamps in this look: they are gold foil. The three metals have metalness between 0.55 and 0.85 and not 1 on purpose: with one light and no environment to reflect, a pure metal is black everywhere but its highlight and the body would not read as a body.
- **Smooth shading.** The skin and the Masia sphere are shaded as the spheres they are (the normal is the position), not facet by facet. The geometry is the default look's, and the passes still draw the default look's flat normals.
- **A filmic curve with a true black.** ACES, as in the default look, at exposure 1 instead of 1.85 (the default look has a dim key and a fill; this one has a Sun), output as sRGB. ACES maps 0 to 0, so the floor is black and not grey.
- **Hard shadows between bodies.** The Sun casts a shadow map, 4096 by 4096 texels, over one box that is aimed at the point the camera looks at and reaches three eye-to-target distances each way (`shadowFit` in `src/vacuum.ts`; never wider than the city's shell). Every solid body casts and receives, so a strut across a disc leaves a black bar on it and a node darkens its neighbour, and a surface in another body's shadow is exactly 0, like the dark side (`test/look-pack.test.ts` counts the pixels that face the Sun and are black, and `test/vacuum-scene.test.ts` checks that the default look has no shadow at all). The box is a function of the camera and of nothing else, so a frame is the same pixels however it was reached, and the pass that writes depth, normals and ids does not redraw the map. The edge is hard because the Sun is a direction: the map is filtered over about one texel and no wider, so there is no penumbra. It costs time: a frame took about 0.8 s against about 0.35 s without the map, at 1280x704 on the software GL of the machine this was made on.

What it does not do. Say so here rather than fake it.

- **No global illumination.** A body in the shade of another is black even when a lit white sphere stands next to it, where in a real photograph it would pick up a little of that light. That is the cost of having no ambient term.
- **No penumbra, and steps up close.** The Sun is a direction, not a disc. The terminator on a smooth body is the cosine falloff three computes, not a measured penumbra, and a cast shadow is as sharp as the map. One map covers the box (no cascades): a texel is about one to one and a half pixels wide where the camera looks and wider than a pixel on a body much nearer to the camera, where the edge of a shadow shows steps.
- **No lens.** No bloom, glare, flare, grain or noise. The Sun's radiance is 1 in the scene's own units, not a measured irradiance, and the curve is a film curve, not a photometric exposure.
- **No claim about a model.** The look exists so a frame can read as hardware in sunlight. What a video model does with such a frame as a reference is not shown here.

Under both looks the depth, normals, ids and the camera of the control pack are the same bytes (`test/look-pack.test.ts` compares the files), the manifest names the look only when it is not the default (a default pack is byte for byte what it was), and the vacuum frames repeat byte for byte from one run to the next on the same machine. `test/viewer.test.ts` opens the viewer with `?look=vacuum` in exact-frame mode and checks the hash it shows against the bake's `--look vacuum`, and that the menu takes it back to the default's hash. Like the other render tests it compares runs on one machine and pins no pixel from another GPU, and it skips without Chromium unless `MML_REQUIRE_RENDER` is set.

## The control pack

The flight is deterministic, so the geometry and the camera of this shot, which a video model would otherwise have to guess, can be handed
to it exactly instead. Materials and light are not in the pack. `control` exports, per frame, the signals the geometry already knows: the frame itself, the depth of every pixel in
metres, the view-space normal of every surface, an object-ID mask, and the camera that produced them. Deterministic 3D does the
exact half; what is left over is the neural pass. And because the geometry is known, a model's output can later be scored
against these files rather than judged by eye.

```
pnpm --filter @masia-media-lab/city control -- --out pack --frames 0..179
```

Options: `--out <dir>`, `--frames a..b` (inclusive), `--only 9,48,75,159`, `--width`/`--height` (default 1280x720),
`--seed`, `--gpu`, `--contact <file.jpg>`. It needs Chromium, nothing else - no ffmpeg, no network, no model.

![beauty, depth, normals and ids at four frames of the flight](media/05-control-pack.jpg)

Four frames across the flight (0.30 s, 1.60 s, 2.50 s, 5.30 s), written by `--contact`. The depth row is stretched per tile to
the codes that frame actually holds, because a frame uses a narrow slice of its own near..far and the honest stretch is black.

| In `<out>/` | What |
|---|---|
| `beauty/f0009.png` | the bake's own frame, byte for byte: `control` calls the same `init`/`frame` the renderer calls |
| `depth/f0009.png` | 16-bit grey, linear eye-space depth in metres, log-encoded between that frame's near and far |
| `normals/f0009.png` | 16-bit RGB, view-space unit normal |
| `ids/f0009.png` | 8-bit indexed, one id per pixel, no antialiasing |
| `camera.json` | per frame: t, near, far, eye, target, up, the world-to-camera matrix; plus the shared intrinsics |
| `manifest.json` | seed, geometry hash, fps, frame range, units, every encoding, the legend, and a SHA-256 of every file |

**Conventions**, also written into `manifest.json` and `camera.json` so a reader never has to infer them. Right-handed, the
camera looks down -Z, +X right and +Y up; `worldToCamera` is column-major, the order three.js and OpenGL use. Pixels are
y-down with centres at `(x + 0.5, y + 0.5)`. The lens is a pinhole: the flight holds one lens for the whole move (37.85 deg
vertical, 35.0 mm on a 24 mm sensor), and `control` re-checks that per frame rather than trusting it. Metres and seconds
throughout.

**Depth is logarithmic**, not linear, and that is the one real encoding decision here. The flight crosses three decades: the
Masia sphere is 33.02 m across at 41.5 m, and 5.3 s later the same city is 50 km away behind a far plane of 151,748 m. Spread
16 bits linearly over that far plane and a code is 2.31 m - fourteen codes across the entire hero sphere. Log-encoded between
each frame's own near and far, one code is a fixed *fraction* of z: 0.0098 % to 0.0180 % over these four frames, which is 7.5 mm
at the sphere and about 6 m at the far blobs. Code 0 is reserved for "no solid geometry", so a decoder never confuses the sky
with a surface on the eye. Float would also work and is lossless; 16-bit PNG was chosen because it is the smaller file,
needs no format the pack does not already use for `beauty`, and its relative error is far under the facet detail of the geometry itself.

**Normals** encode each component as `(code - 32768) / 32767`, so -1, 0 and +1 are exact and the zero vector (code 32768 in all
three channels) is an unambiguous "nothing here". They are flat wherever the default look's beauty frame is flat, because they come from the
same shader rule three uses: the face normal fitted to the 2x2 derivative quad. The rule is the default look's under every look, so the vacuum look's pack holds the same normals even though it shades the skin and the spheres smooth.

**The passes are the beauty frame's own objects.** `passes.ts` swaps each solid's material for one shader that writes depth,
normal and id to three attachments of a single multi-target draw - same scene graph, same instancing, same depth state, same
draw order, restored afterwards. There is no second scene to drift out of sync, and the three signals cannot disagree about
which object won a pixel. `classify()` sorts every drawable into the legend or the list of things that are not solid and
**throws** on anything it has not been told about, so new geometry fails loudly instead of silently landing in the sky.

A fragment can have no honest depth at all: the top tip of a hoop 3302 m long seen nearly end-on covered a single pixel on
frame 9 at 640x360, and the rasteriser handed back a negative `1/w` - a point behind the camera, inside a triangle wholly in
front of it. The pass discards such a fragment rather than writing an id over a number that is not a measurement, and lets
whatever stands behind it win the pixel.

### What the tests prove

`test/pack.test.ts` and `test/passes.test.ts` are pure maths and run anywhere. `test/control-pack.test.ts` writes two real
packs with the shipped command, and follows the same rule the render tests already use: it skips when Chromium is missing and
fails instead of skipping when `MML_REQUIRE_RENDER` is set, which is how CI runs it.

| Claim | How it is shown |
|---|---|
| The pack is reproducible | two runs into fresh directories, SHA-256 equal file by file, and the manifest's own hashes checked against the bytes |
| `beauty` is the bake | `render --only 9,48 --size 640x360` and the pack's `beauty` compared byte for byte |
| Depth means metres | decoded depth against the analytic ray-sphere intersection with the Masia sphere, over pixels facing within 45 deg: 0.063 % mean and 0.135 % worst at frame 9, 0.009 % and 0.023 % at frame 48 |
| Depth is usable, not just close | unprojecting a pixel through the intrinsics with its own depth lands on the sphere surface: worst 0.0366 m at frame 9, 0.0542 m at frame 48, on a 16.51 m radius |
| Depth and ids agree | every pixel with an id has a depth; every pixel without an id has neither depth nor normal |
| Normals are unit | length within 3 codes of 1 over every pixel with geometry behind it |
| Normals are the real ones | over the hero sphere, within a facet of the analytic sphere normal; the centre pixel of the facing sphere points at the camera |
| Ids are a legend, not a picture | every pixel is a value the legend names, and `blendedPixels` is 0: no pixel's id came back between two ids. The legend check alone would not catch that, because a blend of home (7) and sky (0) rounds to an ordinary hoop (4) |
| Ids are registered | the hero body's mask centroid within 1.5 px of where the camera projects its centre (1.09 px at frame 9: the ember cap sits at 1.01 R) |

The percentages, metres and pixels quoted in the table are one run's measurements; the tests assert bounds around them (the
depth bound comes from the facet's sagitta, the normal bound from the facet's cone), not the figures themselves.

Measured once on a 12-core laptop, software GL, 1280x720: about 0.98 s per frame, and about 2.0 MB per frame on disk (beauty 0.55 MB,
depth 0.23 MB, normals 0.95 MB, ids 0.03 MB at frame 9).

One local model has consumed this pack: [`neural/`](../neural/README.md) turns a flight's depth (or its edges) into a control video for
Wan 2.2 Fun Control 5B in ComfyUI, ships the workflow and one command for the pass, and scores the model's frames against this pack with
[`gates shape`](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry). The gate failed every run: between 13 and 47 of 81
frames under the bar, the worst in the middle of the flight where the model painted blobs over the spheres, while the pack's own frames
all clear it. One seed, one machine. The first run's frames were copied from the worker by hand, because its client was killed before
fetching them; the later runs fetched them through the client. The numbers, the contact image and what is unproven are in
[the live runs](../neural/README.md#the-live-runs).

## In a film

A film spec can place the flight as a layer: the `city` generator of [`spec/`](../spec/README.md#the-model) (a seed, the flight's length and four timings, and the second of the flight the
layer starts at), drawn by the player of [`player/`](../player/README.md#the-city-layer), changed by the tool `studio_city_flight_set` and shown in
[`examples/city-flight`](../examples/city-flight/README.md). This package is the 3D side of that. `src/world.ts` is its only export, `@masia-media-lab/city/world`, which the player loads
lazily (how that is shown is in [`player/`](../player/README.md#the-city-layer)). There is no second scene builder: `cityWorld.shot(flight, width, height)` calls `buildStage(seed, variantOf(flight))`,
and `frame(flightS)` calls `drawAt`, the function `drawFrame` calls too.

- **The flight is the miniature's with five seconds changed.** `variantOf` takes the length, the first hold, the two near-stops and the final drift from the layer and keeps everything else of
  `MINI_FLIGHT`: four rungs, the framing, the camera's orbit. A layer with no params flies the miniature itself (a test in `player/` checks that the spec's defaults are `MINI_FLIGHT`).
- **One renderer, a few stages.** A WebGL context is scarce and building a stage is the slow part of a first frame, so the world keeps one renderer (recreated when the size changes) and the
  last three stages (an evicted stage is disposed, instance buffers included; a shot that still holds one draws it again, which three.js allows: it uploads what was disposed at the next draw. A film of four seeds, one more than the world keeps, gave the same frame for the first seed at 1 s and for the last at 7 s as films of that seed alone, one run, in `export/test/city-layer.test.ts`). A shot draws one frame when it is made: the first draw of a stage makes three's helper objects, which take UUIDs from `Math.random`, and the export's tripwire refused
  such a frame (8 reads, measured). A UUID reaches no pixel; a frame that reads `Math.random` is refused all the same.
- **What a flight costs to prepare.** Building a stage plans the camera over every frame of the flight, on the thread that loads the film, so it grows with the length. In Node on one
  machine, three readings each, seed 1: `buildCity` 90 to 116 ms and `buildScene` 10 to 26 ms whatever the flight, and `planRungs` 236 to 270 ms for 6 s, 389 to 400 ms for 10 s, 773 to 784 ms
  for 20 s, 1154 to 1165 ms for 30 s and 2294 to 2399 ms for 60 s: about 40 ms per second of flight. That is why the spec allows no flight over 20 s (about a second of planning); a longer layer
  holds its last view. In the export's browser (software GL, on the Windows machine of the next bullet), one reading each, a page with no city layer opened in 419 ms (browser start, server and page load), and a one-scene film with a city layer opened in 893 and 902 ms at 6 s, 1084 ms at 10 s and 1446 and 1417 ms at 20 s; the first frame then took 50 ms without a city layer and 844 to 921 ms with one, whatever the flight.
- **Software GL, like the bake.** The export starts Chromium with `--disable-gpu`. On the Windows machine this was measured on, WebGL then reported `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` (one reading), which is SwiftShader, the software renderer the bake asks for with `--use-angle=swiftshader`. What the fallback is on another machine was not read. A browser with no WebGL context makes `shot` throw; the player then records the world as missing, and the export stops instead of rendering a placeholder (see [`export/`](../export/README.md#pipeline)).
- **A film frame is the bake's frame.** One scene, a `city` layer with no params and a still camera, rendered by the export at 1280x720, gave PNG bytes identical to this package's bake for frames
  0, 30, 60, 90, 120, 150 and 179 (7 of 7, one run, one machine); a fresh browser gave the same bytes again. `export/test/city-layer.test.ts` asserts it for frames 0, 90 and 150. That test ran, and passed, on both Ubuntu jobs of the CI run of this branch (Node 22 and 24, with `MML_REQUIRE_RENDER` set, so it could not skip), so the frames are equal on that CI runner and on the one Windows machine. The Windows CI job does not run the export tests. A caption, another layer or a moving scene camera changes the pixels of course; only the city's own part is the bake's.

## Limits

- The miniature is not the engine: no flora, no light orchestra, no focus dimming, one fixed detail level. It shares the
  rule and the numbers, not the code or the look.
- Pixel identity is claimed for software GL (SwiftShader) with the Chromium that Playwright 1.60 installs; `--gpu` is for speed.
  The same holds for the viewer's exact-frame hash: on a GPU it is that GPU's bytes, not the bake's.
- The geometry hash is pinned for that Chromium and for node, not for every browser: a system Edge 159 gave
  `0b93aa92760dbdb9` for seed 1 here. The city is computed in JavaScript, so a visitor's browser may show another
  geometry hash and other frame hashes than this page quotes; within one browser build they repeat.
- As a film layer the flight is drawn at the film's aspect and was framed for landscape (the lens is fixed vertically, so a portrait frame sees a narrower slice of the same view); a portrait
  film was not tried. The planner aims at `MIN_CLEARANCE_M` = 10 m between the eye and every surface, and the spec does not promise it: the test asserts it for seed 1 and the miniature's flight
  only. In the sweep that set the spec's rule (seeds 1 to 3, flights of 2 to 60 s, one run) the closest the eye came to a surface was 10.6 m on seed 1, 12.4 m on seed 2 and 6.6 m on seed 3.
- The stills are today's engine with flora off, not cut frames; the 22.5 s to 19.5 s fit is not traced; the cut's in-between
  frames come from RIFE (interpolated, not rendered).
