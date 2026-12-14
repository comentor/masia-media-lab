# city: a seeded sphere city, flown by a camera path

A procedural city generator and flight renderer: one seed builds a city of spheres arranged as a sphere (99,360 of them at film scale),
a camera path flies from a single home out to the whole city, and three.js draws every frame in headless Chromium at t = i / fps. The film used
it for scene 12, the last scene (4:09 to 4:28 of the 268.5 s cut): a camera that starts on one home, pulls back through
a family, a node and the city floor, and lands on the whole city under an aurora. This folder explains how, with real numbers, and ships a
miniature of the same idea that you can run: a seeded city, three flights (a 40 s zoom-out by default, 1,200 frames, and a 22.5 s one, both under
the film's flight law, and the first 6 s miniature under its own first law), and a deterministic headless render (identical bytes in three runs of the 6 s flight, whose 180 frames took 77 to 79 s on software GL, [record](records/mini-render-3x-2026-12-14.json); see Determinism for what was checked on the others).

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

The flight of the cut is 22.5 s at 30 fps (675 frames) over six rungs; a rung is a place the voice names, framed from a distance:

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

That is the production engine's flight. `src/flight.ts` has the film's law and two flights flown under it, and with them the first miniature's own law (the third flight).

### The flights in this package

| Flight | Length | Frames | Rungs | Beats | What it is |
|---|---|---|---|---|---|
| `zoomout` (the default) | 40 s | 1,200 | sphere, grono, node, dandelions, city, max | grono 1 s, node 1 s, dandelions 2.5 s, city 2.5 s; 3 s hold, 3.5 s final | the film's zoom-out: from one home out past the city into space |
| `short` | 22.5 s | 675 | sphere, grono, node, floor, dandelions (passed, no beat), city | grono 1 s, node 1 s, floor 2.5 s; 1.5 s hold, 4 s final | the flight of the cut above, with the engine's detours for node centres and tubes; the viewer does not offer it (see "How smooth it is") |
| `mini` | 6 s | 180 | sphere, grono, node, city | grono 0.5 s, node 0.5 s; 0.6 s hold, 1.2 s final | the first miniature, flown under its own first law (below): what a film's `city` layer and the example fly, and what the tests and the neural chapter use |

`--flight <name>` picks one in the bake, the control pack and `measure`, `?flight=<name>` in the viewer (`zoomout` or `mini`: the viewer does not offer `short`, and takes the name for an unknown one). The rungs sit where this city puts
them, which is not where the engine's put them (a rung is framed from what the city holds, and this city is a miniature):

| Rung | sphere | grono | node | floor | dandelions | city | max |
|---|---|---|---|---|---|---|---|
| Eye to target, m | 56.7 | 313.5 | 849.2 | 1,255 | 12,863 | 48,347 | 435,120 |

The grono is framed from `gronoAir` times its distance: 1.35 in `zoomout` (423 m), 1.2 in `short` (376 m), 1 in `mini` (the film leaves the family more air).
`dandelions` is the wide view: the whole city's spread in the frame with room round it; `max` is nine times the city's distance, the
last view of the zoom-out.

The film's law (`zoomout` and `short`). The camera flight is the one part of this package ported from the film's own code, by
the same author; the rest of the package was written here. `flight.ts` keeps the flight as it was ported:

- **Time is laid out in ln D.** Each fly-out between two stops is a cubic Hermite in ln D with slow ends, and all fly-outs
  share one mean zoom speed (`cruise`); a beat keeps a quarter of it (`BEAT_PACE`). The distance through the rungs is a
  monotone cubic (PCHIP, Fritsch and Carlson), so the zoom speed has no kink at a rung, and the rung index `u` is its inverse.
- **Only stops frame.** The first rung, every rung with a beat and the last rung are stops. Target, direction and up are
  blended between two neighbouring stops by `smoother(u)`; a rung with no beat (the dandelions in `short`) gives only its
  distance. `blendSpreadS` (1 s in `short`) averages `u` over a window, so a large turn is spread over the neighbouring beats.
- **The orbit is small.** About "up" the eye turns 0.035 rad/s in the hold and fades to 0.012 rad/s between 1.5 s and 4.5 s (about
  7 degrees at 4.5 s), in closed form. The first law keeps what the first miniature did: 0.3 rad over its six seconds.
- **"Up" stays in one hemisphere.** Each stop's up is negated if it points away from the previous stop's, so the blend
  never passes through zero and the frame cannot roll half a turn. The test uses rungs with opposite ups and checks the dot of
  neighbouring frames' ups never goes below zero.
- **Detours, `short` only.** The eye (never the target or up) steps aside, on top of the nominal path, from node centres
  (600 m) and from avenue tubes (at most 15 % of the frame width), in cosine windows planned from the node beat to the end at 1/240 s.

What differs from the film's flight: no focus dimming, no flora, no light orchestra; the tubes are
the city's avenues (the film's world also has hoops and gate pads); the far plane is this package's `max(3 d, 40,000)` m;
and the planner's fit of the grono, floor, dandelions and max to this city is not the film's, so the distances above differ.
The `mini` flight needs one guard of this repository's own: its last segment is short in zoom and long in time, so the slopes of the last
two zoom keys are capped (a Hermite with a slope over three times rise over run overshoots and comes back); the cap never binds in the other two. The rest of the film's law, the timings, beats, hold, final, drift, end pace, orbit and easing, are the film's numbers.

**The first law (`mini`).** The 6 s miniature was written before the film's law was taken in, and it keeps its own law as it was, so that its frames, and
with them those of a film's `city` layer and of the example, are the frames they were. It has the film's timeline (the same keys, beats, hold, drift and cap) and the
same smoother-step blend, and four differences, all in how the framing follows ln D: (1) the rung index `u` is linear in ln D between rungs, not the inverse of
the monotone cubic; (2) the orbit about "up" is one eased turn, 0.3 rad over the flight, not a speed that settles to a cruise; (3) "up" is not turned into one
hemisphere (the four rungs have one "up"); (4) every middle rung is a stop, even with a beat of 0 s (a film layer may ask for that). `FlightVariant.law` is
`first` or `film`: `MINI_FLIGHT` is `first`, the other two are `film`. Checked against the code as it was before the film's law came: seeds 1, 2, 3 and 7, five timings
of the four rungs (6, 12 and 20 s, and two with a stop of 0 s), every camera (position, target, "up", planes, rung index) at 120 samples a second equal to the last bit, and the same
rungs, side, clearance and beats (one run, one machine). `test/flight-first.test.ts` holds what tells it from the film's law and its numbers as bounds. Why it is kept is the next section.

### How smooth it is

`src/motion.ts` measures any flight frame by frame, from `cameraAt` alone: the turn of the view direction in degrees per
second and its change per second, how fast the target slides across the frame in frame heights per second, the zoom speed d(ln D)/dt and its
change, the twist of the image about the view axis, and how often "up" jumps to the other hemisphere. `pnpm --filter @masia-media-lab/city measure` prints all three flights
(seed 1, 30 fps); `test/motion.test.ts` checks the function on cases whose answer is known (a pure turn, a pure zoom, a flip).

| Seed 1, 30 fps | `mini`, the first law (6 s) | the same four rungs under the film's law (6 s, not shipped) | `zoomout` (40 s) | `short` (22.5 s) |
|---|---|---|---|---|
| Turn of the view, peak (mean), deg/s | 50.5 (9.6) | 65.4 (8.5) | **17.9** (1.6) | 87.4 (9.6) |
| Change of that turn, peak, deg/s per s | 404 | 624 | **41.7** | 278 |
| Target slide, peak (mean), frame heights/s | 2.18 (0.17) | 2.72 (0.26) | **0.72** (0.03) | 9.06 (0.40) |
| Zoom speed d(ln D)/dt, peak (mean), 1/s | 2.68 (1.14) | 2.68 (1.14) | **0.44** (0.23) | 0.68 (0.31) |
| Change of zoom speed, peak, 1/s per s | 17.4 | 17.4 | **0.67** | 3.96 |
| Twist of the image, peak, deg/s | 8.3 | 10.6 | 4.8 | 183.5 |
| Twist over the flight, deg | -2.2 | -3.2 | -7.0 | -37.5 |
| "Up" jumps to the other hemisphere | 0 | 0 | 0 | 0 |

What the numbers say. The first miniature crossed three decades of scale in six seconds, a speed 2.35 times its mean at the fastest, so
the picture lurched: the view turned 50 degrees a second between the grono and the node, the target slid two frame heights a second, and the zoom
speed changed by 17 per second per second. The film's flight spreads a larger move (about x7,700, out into space) over 40 s and
holds the camera at each beat: the same peak measures 18 degrees a second, 0.7 frame heights a second and 0.67. That is the
order of the gain: 2.8x in the turn, 9.7x in its change, 3x in the slide, 6x in the zoom speed and 26x in its change, from time and from the beats. It is not a
claim about how it feels; the renders below are for that. Three things the table does not hide:

- The film's law is not smoother than the first law on four rungs, and that is why `mini` keeps the first. On the same four rungs (the second column) it
  turned the camera faster: the peak turn 65 against 51 degrees a second at 6 s, 25 against 19 at 12 s and 14 against 10 at 20 s, and the change of the turn 624 against 404,
  96 against 57 and 29 against 17; the zoom is the same curve in both. This was found, not assumed: the two laws were compared on the same rungs by switching one
  difference at a time (seed 1, the same planned side of the avenue and the same timeline in every run, 10.6 m clear in every run; the detours do not come in, the miniature has none,
  and neither do the hold or the up rule, since the four rungs have one "up"). A scratch experiment, one run, not in the repository, and not repeated on other seeds:

  | Four rungs, seed 1 | peak turn 6 s | change | peak turn 12 s | change | peak turn 20 s | change |
  |---|---|---|---|---|---|---|
  | first law | 50.5 | 404 | 18.6 | 57 | 10.1 | 17 |
  | film's law | 65.4 | 624 | 25.4 | 96 | 13.6 | 29 |
  | film's law with the first law's rung index (linear in ln D) | 52.3 | 403 | 19.8 | 58 | 10.5 | 17 |
  | film's law with the first law's orbit | 63.6 | 624 | 24.2 | 96 | 13.1 | 29 |
  | film's law with both | 50.5 | 404 | 18.6 | 57 | 10.1 | 17 |

  (Peak turn in degrees a second, change in degrees a second per second.) The rung index is the cause: with the first law's index alone the film's law gives 52 against
  51, 20 against 19 and 11 against 10, and with its orbit alone 64 against 51; switching both gives the first law to every printed digit. The orbit only moves the mean turn and a point or two of the peak.
  Why the index does it, worked by hand from the formula and matching the measured factor: the film's index is the inverse of a monotone cubic through the rungs' ln D, and at a rung that cubic takes
  the harmonic mean of the steps either side as its slope. These four rungs have steps of 1.71, 1.00 and 4.04 in ln D, so the middle leg is much the shortest and the cubic is steeper than its own step
  at both ends of it (slopes 1.26 and 1.60 against 1.00) and shallower in the middle (0.78), where the index therefore advances 1.28 times faster than a linear one. The peak turn is in that leg (2.05 s of 6 s),
  and it is 1.25, 1.28 and 1.30 times the first law's at the three lengths. The two indices never differ by more than 0.09 of a rung; it is their slope that differs.
  What was not found: whether the film's own six-rung ladder has the same bulge (its flight measures 18 degrees a second here, so it does no harm there), and a better index for a short ladder like
  this one (none was tried). The index is the film's (it came with the ported flight), so this is the film's law on a short four-rung ladder and not a porting difference.
  A film's `city` layer and the example fly the first law and are as smooth as they were: 12 s at 18.6 degrees a second, not 25.4.
- `short` is the film's flight as ported, and it is not offered in the viewer. The floor has the film's own "up", the radial of the eye, a quarter turn from the other rungs'. The
  frame rolls to it in under a second after the node: the twist is 183 degrees a second at the peak (the frame rolls 37 degrees in all over the flight), and the
  turn is 87 degrees a second there (2.9 degrees a frame). The `up` handling came with the ported flight and does what the film's does (one hemisphere, a blend of the stops'
  "up", the orbit about it); the film's tests bound the look at 3 degrees a frame and the change of "up" in fixtures whose "up" never changes, so nothing there bounds this
  roll, and I found nothing in them that says how the film shows it. So this is how the film's law behaves on this city's floor, and a viewer
  that offers a named flight should not hand out 183 degrees a second: `FlightVariant.inViewer` is false for `short`, `?flight=short` is taken as an unknown name, and the bake,
  the control pack and `measure` still fly it. What it looks like is in the renders below.
- Clearance. The `zoomout` has no detours (the film's does not either). `planRungs` turns the first rungs about the seed avenue
  by the angle that keeps the eye furthest from every body: 11.6 m on seed 1, and 8.3 m on seed 3, short of the 10 m the planner
  aims at (`short` and `mini` stay over 10 m on seeds 1 to 8).

### Renders

The previews were rendered at 480 x 270 from every fourth frame and joined at 30 fps, then looked at as a sheet of twelve stills
and as single stills near the fastest turns. They are not in the repository.

- `zoomout`: 300 frames in 130 s with software GL, one run. The sphere stays centred through the 3 s hold, the grono fills the frame from
  about 6.7 s to its beat at 9 s, a node with the grono's ring is there at 12 s, the wide view of the dandelions at about 17 s,
  then the city under its membrane and a small city in space at the end. In the stills round the turn peak
  (10.95 s, 18 degrees a second) the picture is upright and the view has not flipped.
- `mini`: the first miniature, 45 frames, the same way: the grono cluster is cut by the frame at its beat and the city ends small and centred.
- `short`: 169 frames in 59 s. Sphere, grono, node, floor, the wide view and the city come in that order. Between the node and the floor (about 9 to 9.7 s)
  the picture rolls to the floor's own "up": the struts go from slanted to upright and the floor's horizon settles at the bottom, in under a
  second. In three stills of it that is one steady roll, not a jump; it is the twist figure of the table, and it is the visible weak part of the flight.

That is me looking at stills from three previews: I did not play the videos back, and it is not a measure; the numbers above are.

## From 22.5 s to the cut
The bake runs at 30 fps and the clip baker (not in this repository) interpolates it to 60 fps with RIFE 4.25. This clip is the one that needed
flow scale 2: it opens on a sub-pixel pull-back where scale 1 "snapped", and the 60 fps export alternated a duplicate and a
jump for 48 to 51 frames. Scale 2 removed that (leave-one-out 35.0 to 35.4 dB; the fastest two seconds lost 0.5 dB, so the
scale is set per clip, never globally). The slot is 19.86 s (`durMs` of s12 in [`lore-12.json`](../spec/examples/lore-12.json)) and the bake is 22.5 s: I did not trace how the clip is fitted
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
| `flight.ts` | the flight: ln D timeline, beats with frames, smoother-step framing; the film's law and the first law; the three named flights (`zoomout`, `short`, `mini`) |
| `clearance.ts`, `rungs.ts` | distance to every surface; the seven rungs, and the side the camera leaves from |
| `detour.ts` | the eye's detours round node centres and avenue tubes (the `short` flight) |
| `motion.ts`, `measure.mjs` | the smoothness of a flight, measured frame by frame; `pnpm measure` prints it for the three flights |
| `scene.ts` | three.js scene from the arrays: instanced meshes, sky, membrane, aurora, lights, ember |
| `frame.ts` | one frame as the bake draws it: the stage (city, rungs, flight, scene; `buildStage(seed, variant)`), a renderer at pixel ratio 1, `drawAt` any second of the flight, `drawFrame` frame i, its PNG |
| `world.ts` | the one export (`@masia-media-lab/city/world`): the city as a layer of a film, built from the same `buildStage` and `drawAt` (below) |
| `page.ts`, `render.mjs` | browser entry of the bake; Playwright with a virtual clock, PNG frames, ffmpeg, contact sheet |
| `timeline.ts`, `viewer.ts`, `viewer-build.mjs` | the viewer (below): beat markers from the flight, the page, the esbuild build and dev server |

The scene is 1.4 million triangles in 16 draw calls. The hero grono hangs on the first cradle of the
layer-2 node on the +X avenue. Dropped: flora, the light orchestra, focus dimming, per-frame detail switching, interiors; skin
panels are about 80 m, not 3.2 m. The clearance planner turns the first rungs about the seed avenue, by the angle that keeps the eye
furthest from every body (on seed 1: -60 degrees for `zoomout`, 60 for `short` and `mini`), because from the preferred side the eye
clips a home (-2.6 m on the first miniature).

```
pnpm install
pnpm --filter @masia-media-lab/city exec playwright install chromium   # once; ffmpeg must be on PATH (or set FFMPEG)
pnpm --filter @masia-media-lab/city test              # the city's tests (the viewer and control-pack proofs need Chromium)
pnpm --filter @masia-media-lab/city typecheck
pnpm --filter @masia-media-lab/city render            # the 40 s zoom-out, 1280x720 -> city/out/ (not committed): city-zoomout.mp4, contact.png,
                                          # beats.json, diag.json, frames/ (1,200 of them: not timed at this size)
pnpm --filter @masia-media-lab/city render -- --flight mini   # the 6 s miniature: city-mini.mp4, 180 frames, about 80 s on software GL
pnpm --filter @masia-media-lab/city measure           # the smoothness of the three flights (the table above)
pnpm --filter @masia-media-lab/city render:check      # the six beat frames of the zoom-out in two fresh browsers, second time in reverse order
```

Options: `--flight zoomout|short|mini`, `--gpu` (faster, pixels may differ), `--size 640x360`, `--only 0,60,120` (frames only), `--seed 7`.
Measured here: the geometry hash of seed 1 is `8bb53039830db463` in node 22 and in the Chromium that Playwright 1.60 installs; three full renders of the first miniature on 2026-12-14 gave the same
render hash (`2a01e5e4cf9f...`) with 0 of 180 frames different ([record](records/mini-render-3x-2026-12-14.json), one machine, software GL). An earlier set of three gave `ce04a99c21d0...`, `render:check` matched 4 of 4 on it, and a fresh render of the miniature at 1280x720 after the first law was restored gave that hash again (records not kept; today's renders give the hash of the record);
the film's-law flights were not rendered in full three times: their frames are held to the bake by the viewer test and the control pack's
reproducibility test (below); `render:check` matched the six beat frames of the zoom-out, 6 of 6, in two fresh browsers and two orders (one run, one machine). The tests pin the numbers of the
world (846, 42, 2520, 10152, 9936, 99360), same seed same hash, different seed different hash, beats on `round(at x fps)`,
a quarter-speed beat, monotone zoom, the smoothness numbers of the table above as bounds (the zoom-out under 25 degrees of turn a second,
under 1 frame height a second of slide, a zoom speed under 1.6 times its mean; the first law's 6, 12 and 20 s within 4 % of the numbers above), the detours of `short`,
and 10 m of clearance on every frame of the zoom-out on seed 1 and of the miniature.

## The viewer

An interactive look at the city. It builds the city, the rungs, the flight and the scene with the same `buildStage`
(`frame.ts`) the bake calls, so there is no second scene builder.

```
pnpm --filter @masia-media-lab/city dev            # http://127.0.0.1:5180/, rebuilds on save, opens the browser
pnpm --filter @masia-media-lab/city build:viewer   # city/dist/viewer/ (not committed): index.html, viewer.js, viewer.css
```

The static folder uses relative paths only, so it works from any sub-path such as `/masia-media-lab/city/`. `?seed=7` builds
another city; `?flight=mini` flies the 6 s miniature instead of the 40 s zoom-out (`short` is not offered here: it is taken for an unknown name); `?mode=exact&frame=120&size=640x360` opens one frame.

- **Free**: orbit, zoom and pan with mouse or touch (three.js OrbitControls). The eye stays 25 m from what it
  looks at, out to 110 km or 1.5 times the flight's last distance, whichever is larger (about 650 km for the zoom-out), and that point stays within 20 km of the centre. A beat button moves the camera to that rung's framing.
- **Flight**: the camera from `flightPath` at t. Play, pause, scrub; one marker per beat of the flight, at the beat's time,
  over its slow window. The zoom-out has six (sphere, grono, node, dandelions, city, max), `mini` four (`short` has five, the floor in place of the
  dandelions and the max, but the viewer does not play it); the timeline follows the flight, and it plays at the flight's length: 40 s for the zoom-out, by the clock. That the 40 s plays in 40 s was read from the code (the time advances by the time that passed) and not timed in a browser.
- **Exact frame**: frame i drawn by the bake's own `renderFrame` on a renderer made by the bake's `frameTarget` (1280x720 or
  640x360, pixel ratio 1): the code path of `__mml.frame(i)` in `render.mjs`. It shows the frame index and the sha256 of
  the PNG (16 hex digits; hover for all 64). Arrow keys step one frame.

The stats panel shows the seed, the geometry hash, triangles, draw calls, frame time, the rung, the eye-to-target distance
and the GL renderer. Free and flight mode draw on requestAnimationFrame and read the clock: that is the viewer, not the
bake. An exact frame depends on its index alone.

**What the exact-frame check proves.** `test/viewer.test.ts` bakes seven frames with `render.mjs --only` (the six beats of the zoom-out and
frame 120) at 640x360, builds the viewer the way `build:viewer` does, serves it under `/masia-media-lab/city/` and opens it
in a fresh Chromium on the same software GL. It moves the camera by hand in free mode and by a marker in flight mode, then
clicks each beat marker in exact-frame mode and types 120 into the frame field. The sha256 the page shows equals the
bake's for all seven frames, and the page asks for nothing outside its sub-path. So the frame in exact-frame mode is the
frame the bake writes, byte for byte, and the live modes leave nothing behind that changes it. It says nothing about other
GLs: on a GPU the picture is the same frame but the bytes differ, as they do with `render --gpu`. Like the export's render
tests, it needs Chromium: it skips without one, unless `MML_REQUIRE_RENDER` is set, as in CI's Ubuntu test job. Before the
viewer existed it failed (no build), and with exact-frame mode drawing frame i + 1 it failed on the first hash.

Measured once, on one desktop (headless Chromium, a discrete GPU, a 180 Hz display), so a reading and not a benchmark: free and flight mode held 180 fps (5.6 ms a
frame, the display's rate) at 1440x900 and at 390x844 with device pixel ratio 3 (drawn at pixel ratio 2). From the start
of a frame to the GPU finishing it took a median of 2.5 to 3.1 ms and at most 5.3 ms at p95, paused on three rungs, while
playing and in free mode. An exact frame at 1280x720 took 24 to 30 ms to draw and encode as PNG. The viewer test took
about 24 s on software GL when it baked five frames; with seven it was not timed alone.

## Fly it yourself

`pnpm --filter @masia-media-lab/city dev` serves the viewer at http://127.0.0.1:5180/; `pnpm dev` at the root serves it inside the
editor at http://localhost:4310/viewers/city/.

1. Open the viewer from the editor: scene s12, "Open city viewer". The page then carries `?scene=s12&layer=city`, the layer a saved
   path goes to. Opened on its own, the same steps end in a download instead.
2. Press the Fly tab (`?mode=fly` opens on it). The camera starts where the free orbit or the flight left it, and a beat marker puts it on
   that rung. W, A, S and D move along the view, E and Q go straight up and down, Shift is five times faster, and the arrows (60 degrees a
   second) or a drag with the primary button turn the camera (one finger on a trackpad is enough). The pace is the room the camera has: as many metres a second as
   it is from the nearest surface (at least 2 m/s), so it crawls among the homes and speeds up in open space. H puts the camera back on
   the flight's first frame. The line under the buttons gives the room, the speed in km/h and the heading (0 degrees is -z) with a compass
   word. Nothing stops the camera at a surface; the 10 m floor is checked when a path is saved, below. The island's World explorer has
   more (inertia, a brake, a floor, places, a map), which a city of spheres flown from a home to orbit does not need.
3. Record (R) starts a recording; pressing it again stops it and simplifies the frames to camera keys. Save to scene sends them through
   `studio_flight_keys_set` (preview, then apply); off the editor, Save downloads them as `city-path-<seconds>s.json`.

The keys keep every recorded frame within 1% of its aim distance (at least 5 cm), half a degree of aim and a quarter of a degree of
lens (`FLIGHT_TOLERANCE` in [`spec/`](../spec/README.md)); the aim point sits twice the room ahead of the eye, so near a home the
budget is centimetres. The tool refuses a path that comes closer than 10 m to any surface of the city (a home, a disc, the skin
sphere: `clearanceAt`, the check the flight's own planner uses), and names the second where it does. A path is flown as written,
so the layer's timings (the holds, the near-stops) no longer apply to it: the layer's second, plus its `timeOffsetMs`, is the path's second.

[`editor/test/fly.page.test.ts`](../editor/test/fly.page.test.ts) flies the viewer in Chromium on software GL: Fly, Record, two
seconds of S and E held, R, Save, and the scene's layer has a path that rises and moves; then the left arrow changes the heading the
line shows, and H puts the camera back where Fly started. A stale `city/dist/viewer/` has no Fly tab:
`pnpm --filter @masia-media-lab/city build:viewer` again. The free flight draws on requestAnimationFrame like the free mode; it is
the viewer, not the bake.

![Scene s12 before and after a tool moved one key of its path 150 m out from the home: the middle frame is far out among the neighbouring homes; the first and last frames are nearly the same](../docs/media/flight/city-before-after.jpg)

Scene s12 of the lore film at 480x270, scene seconds 3.8 to 6.3, rendered by `studio_scene_render` with `layers: engine`. After:
`studio_flight_keys_set` moved key 7 (flight second 4.54) 150 m further out from the home; at 0.3 s the after frame is a little wider,
at 0.75 s it is out among the neighbours, and by 1.6 s it is back on the flight it had.

## The control pack

The flight is deterministic, so the geometry and the camera of this shot, which a video model would otherwise have to guess, can be handed
to it exactly instead. Materials and light are not in the pack. `control` exports, per frame, the signals the geometry already knows: the frame itself, the depth of every pixel in
metres, the view-space normal of every surface, an object-ID mask, and the camera that produced them. Deterministic 3D does the
exact half; what is left over is the neural pass. And because the geometry is known, a model's output can later be scored
against these files rather than judged by eye.

```
pnpm --filter @masia-media-lab/city control -- --out pack --frames 0..1199     # the zoom-out; add --flight mini and --frames 0..179 for the 6 s one
```

Options: `--out <dir>`, `--flight zoomout|short|mini`, `--frames a..b` (inclusive), `--only 9,48,75,159`, `--width`/`--height` (default 1280x720),
`--seed`, `--gpu`, `--contact <file.jpg>`. `manifest.json` says which flight it is. It needs Chromium, nothing else - no ffmpeg, no network, no model. The command line, the PNG and manifest
writing and the contact sheet live in `src/control-run.ts`, which the [island's pack](../island/README.md#the-control-pack) uses too; the pack's files and
encodings are the same for both. The city's own pack did not change by it, as far as one check showed: written before and after the change (three frames
at 640x360), it had the same bytes and the same content hash, on one machine, once; no test pins that hash, since it depends on the GL stack as well as the code.
`camera.json` and `manifest.json` themselves are built in `src/pack-manifest.ts`, which the [Blender render's pack](../blender/README.md#the-control-pack)
uses too, so the keys and the wording of the encodings are one text for every engine; the same check (two frames of `--flight mini` at 64x36, before and
after that move) gave the same bytes.

![beauty, depth, normals and ids at four frames of the flight](media/05-control-pack.jpg)

Four frames across the first miniature flight (0.30 s, 1.60 s, 2.50 s, 5.30 s, `--flight mini`), written by `--contact`. The depth row is stretched per tile to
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
at the sphere and about 6 m at the far blobs (all of this paragraph is the first miniature's; the zoom-out crosses six decades, its last view 450 km out, and there a code is at most 0.024 % of z). Code 0 is reserved for "no solid geometry", so a decoder never confuses the sky
with a surface on the eye. Float would also work and is lossless; 16-bit PNG was chosen because it is the smaller file,
needs no format the pack does not already use for `beauty`, and its relative error is far under the facet detail of the geometry itself.

**Normals** encode each component as `(code - 32768) / 32767`, so -1, 0 and +1 are exact and the zero vector (code 32768 in all
three channels) is an unambiguous "nothing here". They are flat wherever the beauty frame is flat, because they come from the
same shader rule three uses: the face normal fitted to the 2x2 derivative quad.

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
packs of the miniature flight and one frame of the default flight with the shipped command, and follows the same rule the render tests already use: it skips when Chromium is missing and
fails instead of skipping when `MML_REQUIRE_RENDER` is set, which is how CI runs it.

| Claim | How it is shown |
|---|---|
| The pack is reproducible | two runs into fresh directories, SHA-256 equal file by file, and the manifest's own hashes checked against the bytes |
| `beauty` is the bake | `render --flight mini --only 9,48 --size 640x360` and the pack's `beauty` compared byte for byte; a pack of the default flight (`--only 285`) against the same frame of its bake |
| Depth means metres | decoded depth against the analytic ray-sphere intersection with the Masia sphere, over pixels facing within 45 deg: 0.063 % mean and 0.135 % worst at frame 9, 0.009 % and 0.023 % at frame 48 |
| Depth is usable, not just close | unprojecting a pixel through the intrinsics with its own depth lands on the sphere surface: worst 0.0366 m at frame 9, 0.0542 m at frame 48, on a 16.51 m radius |
| Depth and ids agree | every pixel with an id has a depth; every pixel without an id has neither depth nor normal |
| Normals are unit | length within 3 codes of 1 over every pixel with geometry behind it |
| Normals are the real ones | over the hero sphere, within a facet of the analytic sphere normal; the centre pixel of the facing sphere points at the camera |
| Ids are a legend, not a picture | every pixel is a value the legend names, and `blendedPixels` is 0: no pixel's id came back between two ids. The legend check alone would not catch that, because a blend of home (7) and sky (0) rounds to an ordinary hoop (4) |
| Ids are registered | the hero body's mask centroid within 1.5 px of where the camera projects its centre (1.09 px at frame 9: the ember cap sits at 1.01 R) |

The percentages, metres and pixels quoted in the table are one run's measurements, made on the first miniature; the tests assert bounds around them (the
depth bound comes from the facet's sagitta, the normal bound from the facet's cone), not the figures themselves. The pack of the miniature is asked for by name (`--flight mini`), so frames 9 and 48 are the frames these figures were measured on: the miniature flies the path it always did.

Measured once on a 12-core laptop, software GL, 1280x720 (one run, its record not kept): about 0.98 s per frame, and about 1.76 MB
per frame on disk at frame 9 (beauty 0.55 MB, depth 0.23 MB, normals 0.95 MB, ids 0.03 MB).

One local model has consumed this pack: [`neural/`](../neural/README.md) turns a flight's depth (or its edges) into a control video for
Wan 2.2 Fun Control in ComfyUI (the 5B, and in later runs the 14B pair), ships the workflow and one command for the pass, and scores the model's frames against this pack with
[`gates shape`](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry). The gate failed nineteen of the twenty-one runs, on between 3 and 47 of 81
frames under the bar, the worst in the middle of the flight where the model painted blobs over the spheres; runs 20 and 21 passed it (the same settings, two seeds), with worst frames of 0.655 and 0.680 against a bar of 0.65, while the pack's own frames
all clear it at 1280 wide (at 832 its worst frame reads 0.609). Two seeds, one machine. The first run's frames were copied from the worker by hand, because its client was killed before
fetching them; the later runs fetched them through the client. The numbers, the contact image and what is unproven are in
[the live runs](../neural/README.md#the-live-runs).

## In a film

A film spec can place the flight as a layer: the `city` generator of [`spec/`](../spec/README.md#the-model) (a seed, the flight's length and four timings, and the second of the flight the
layer starts at), drawn by the player of [`player/`](../player/README.md#the-city-layer), changed by the tool `studio_city_flight_set` and shown in
[`examples/city-flight`](../examples/city-flight/README.md). This package is the 3D side of that. `src/world.ts` is its only export, `@masia-media-lab/city/world`, which the player loads
lazily (how that is shown is in [`player/`](../player/README.md#the-city-layer)). There is no second scene builder: `cityWorld.shot(flight, width, height)` calls `buildStage(seed, variantOf(flight))`,
and `frame(flightS)` calls `drawAt`, the function `drawFrame` calls too.

- **The flight is the miniature's with five seconds changed.** `variantOf` takes the length, the first hold, the two near-stops and the final drift from the layer and keeps everything else of
  `MINI_FLIGHT`: four rungs, their framing and the first law, the camera's orbit included. A layer with no params flies the miniature itself (a test in `player/` checks that the spec's defaults are `MINI_FLIGHT`).
  A film's `city` layer cannot ask for `zoomout` or `short`: the spec allows at most 20 s and has no field for the other rungs, so the film example flies the miniature, and its frames
  are the frames they were before the film's law came. Under the film's law the same layer would have turned up to 25 degrees a second at 12 s, not 19 (see "How smooth it is"), which is why it stays on the first.
  Giving the layer a `flight` field is the missing change, and it touches the spec, the player and the tool; it was not made here.
- **A camera path instead of the flight.** The layer's `path` param names a `data` artifact of the scene holding flight keys (spec's
  `flight-path.ts`); the layer then flies those keys (`src/path.ts`, `pathCameras`) over the same city, with the flight's lens and the
  free camera's clip planes, and its timings are not read. Empty, the layer flies `variantOf` as above, the same frames as before the param came. The
  tools `studio_flight_get`, `studio_flight_keys_set` and `studio_flight_reset` read, write and drop it ([`tools/`](../tools/README.md#the-tools)).
- **One renderer, a few stages.** A WebGL context is scarce and building a stage is the slow part of a first frame, so the world keeps one renderer (recreated when the size changes) and the
  last three stages (an evicted stage is disposed, instance buffers included; a shot that still holds one draws it again, which three.js allows: it uploads what was disposed at the next draw. A film of four seeds, one more than the world keeps, gave the same frame for the first seed at 1 s and for the last at 7 s as films of that seed alone, one run, in `export/test/city-layer.test.ts`). A shot draws one frame when it is made: the first draw of a stage makes three's helper objects, which take UUIDs from `Math.random`, and the export's tripwire refused
  such a frame (8 reads, measured). A UUID reaches no pixel; a frame that reads `Math.random` is refused all the same.
- **What a flight costs to prepare.** Building a stage plans the camera over every frame of the flight, on the thread that loads the film, so it grows with the length. In Node on one
  machine, three readings each, seed 1, measured on the first miniature, before the clearance check below: `buildCity` 90 to 116 ms and `buildScene` 10 to 26 ms whatever the flight, and `planRungs` 236 to 270 ms for 6 s, 389 to 400 ms for 10 s, 773 to 784 ms
  for 20 s, 1154 to 1165 ms for 30 s and 2294 to 2399 ms for 60 s: about 40 ms per second of flight. That is why the spec allows no flight over 20 s (about a second of planning); a longer layer
  holds its last view. The clearance check has since learned to skip the frames that cannot beat the smallest clearance so far (the answer is the same, and a frame out in space costs nothing). After that the planner took 157 ms for 6 s under the first law, and under the film's law 362 ms for 12 s and 579 ms for 20 s on the same four rungs, and 846 ms for the 40 s zoom-out (one reading each, seed 1, the same machine: 20 to 30 ms per second of flight), so planning alone is no longer what limits a flight to 20 s; the spec's limit stays as it was. In the export's browser (software GL, on the Windows machine of the next bullet), one reading each, a page with no city layer opened in 419 ms (browser start, server and page load), and a one-scene film with a city layer opened in 893 and 902 ms at 6 s, 1084 ms at 10 s and 1446 and 1417 ms at 20 s; the first frame then took 50 ms without a city layer and 844 to 921 ms with one, whatever the flight.
- **Software GL, like the bake.** The export starts Chromium with `--disable-gpu`. On the Windows machine this was measured on, WebGL then reported `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` (one reading), which is SwiftShader, the software renderer the bake asks for with `--use-angle=swiftshader`. What the fallback is on another machine was not read. A browser with no WebGL context makes `shot` throw; the player then records the world as missing, and the export stops instead of rendering a placeholder (see [`export/`](../export/README.md#pipeline)).
- **A film frame is the bake's frame.** One scene, a `city` layer with no params and a still camera, rendered by the export at 1280x720, gave PNG bytes identical to this package's bake for frames
  0, 30, 60, 90, 120, 150 and 179 (7 of 7, one run, one machine, on the first miniature); a fresh browser gave the same bytes again. `export/test/city-layer.test.ts` asserts it for frames 0, 90 and 150, against the bake of `--flight mini`, since a bare layer flies the miniature and the bake plays the zoom-out unless told. It ran, and passed, on both Ubuntu jobs of an earlier CI run of this branch (Node 22 and 24, with `MML_REQUIRE_RENDER` set, so it could not skip), before the film's law was added; it passed again here on the Windows machine after the first law was restored (one run), and the branch has not been through CI since. The Windows CI job does not run the export tests. A caption, another layer or a moving scene camera changes the pixels of course; only the city's own part is the bake's.

## Not done / known gaps

- The miniature is not the engine: no flora, no light orchestra, no focus dimming, one fixed detail level. It shares the
  rule and the numbers, not the look; of the engine's code only the camera flight is here, ported by the same author. The flights are the film's law and the film's timings, not its frames: nobody laid a render of the zoom-out beside a render of the film's.
- Pixel identity is claimed for software GL (SwiftShader) with the Chromium that Playwright 1.60 installs; `--gpu` is for speed.
  The same holds for the viewer's exact-frame hash: on a GPU it is that GPU's bytes, not the bake's.
- The geometry hash is pinned for that Chromium and for node, not for every browser: a system Edge 159 gave
  `0b93aa92760dbdb9` for seed 1 here. The city is computed in JavaScript, so a visitor's browser may show another
  geometry hash and other frame hashes than this page quotes; within one browser build they repeat.
- As a film layer the flight is drawn at the film's aspect and was framed for landscape (the lens is fixed vertically, so a portrait frame sees a narrower slice of the same view); a portrait
  film was not tried. The planner aims at `MIN_CLEARANCE_M` = 10 m between the eye and every surface, and the spec does not promise it: the tests assert it for the three flights on seed 1 and for the zoom-out on seeds 2, 6 and 7, and only more than 5 m for the zoom-out on seed 3, where the planner's best of 25 sides is 8.3 m (the other seeds of the one run of eight reached 10.5 m or more). In the sweep that set the spec's rule (seeds 1 to 3, flights of 2 to 60 s, one run) the closest the eye came to a surface was 10.6 m on seed 1, 12.4 m on seed 2 and 6.6 m on seed 3.
- The stills are today's engine with flora off, not cut frames; the 22.5 s to 19.86 s fit is not traced; the cut's in-between
  frames come from RIFE (interpolated, not rendered).
