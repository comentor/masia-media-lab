# masia-media-lab

[![CI](https://github.com/comentor/masia-media-lab/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/comentor/masia-media-lab/actions/workflows/ci.yml)

A short film here is one JSON file of scenes and layers that code plays frame by frame, so the same instant renders to the same
bytes: the city flight rendered three times on one machine gave 0 of 180 frames different
([record](city/records/mini-render-3x-2026-12-14.json)). An agent edits that file only through [54 typed tools](tools/README.md#the-tools)
(a live run passed all 44 film-editing tasks in [`evals/`](evals/README.md):
[run](evals/runs/2026-12-14T102022Z-claude-cli/results.json)), and eight PASS/FAIL [gates](gates/README.md) judge the finished
mp4. The city and the island run as 3D viewers in the browser, with nothing to install:
**[comentor.github.io/masia-media-lab](https://comentor.github.io/masia-media-lab/)**.

[![A ten-second silent loop of seven scenes of the published film](examples/lore-film/media/trailer-preview.webp)](https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4)

A loop from the published 4:28 film: watch the [full English cut](https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4)
(1080p) or the [50-second trailer](examples/lore-film/media/trailer.mp4). How each scene was made, and what of it this repository
redraws, is in [The film, scene by scene](#the-film-scene-by-scene) and [What this is not](#what-this-is-not). The editor plays
each scene from the published film's own layers and keeps the scene's engine beside them, parked, to turn on
([`docs/film-parity.md`](docs/film-parity.md)).

## Numbers, and where they are written down

| Number | What was run | Record |
|---|---|---|
| **0 of 180** frames differed across three renders | the 6 s miniature city flight, rendered in full three times on one machine (software GL, the Chromium Playwright 1.60 installs) | [record](city/records/mini-render-3x-2026-12-14.json) |
| **44 of 44** film-editing tasks passed | one live run on commit `7ead359`: a model typing into the editor's prompt box, the film file scored afterwards; $3.71, a median of 7.9 s a task | [run](evals/runs/2026-12-14T102022Z-claude-cli/results.json) |
| **Every file equal** in two writes of the island's control pack | six frames of the island flight, written twice into fresh directories on one machine: one content hash, `35999626e13c5ecd` | [record](island/records/control-pack-2026-12-14.json) |
| **0.05 → 0.63** city shape-gate median, without → with control | the local video model, the same 81-frame clip, prompt, seed and size each way, two seeds; no run of the bench passes the gate | [table](neural/README.md#the-control-bench-the-same-model-with-the-control-pack-and-without-it), [`neural/bench/`](neural/bench/) |

What each of these leaves out is under [Limits](#limits). Not every number in this repository has a record in it. These do: the
control bench in [`neural/bench/`](neural/bench/), the four eval runs in [`evals/runs/`](evals/runs/), the live model runs 1 to 21
in [`neural/media/`](neural/media/) (`live-run-report.json` for run 1, `live-run-<n>-report.json` for the others,
`live-runs-sky.json`, `live-runs-own-rule.json`), and the city render, the island's control pack and the dataset sample measured
again in [`city/records/`](city/records/), [`island/records/`](island/records/) and [`dataset/records/`](dataset/records/), where
the island's seam demo is recorded too. The other figures in the READMEs (timings, sizes, one-off measurements) are from the author's runs, whose output was not kept; many
are marked so, not all. Where a number is a bound a test asserts rather than something measured, the package README says so.

![The editor at 1440x900: twelve scenes on the left, scene s04 at 3 s in the preview drawn from the published film's layers, the scene's timeline with its sound tracks and music bed, and the inspector with the stack, where the cut and the sphere engine are parked](docs/media/studio/1440-dark-first-screen.jpg)

The editor on the 12-scene lore film. Every scene plays the published film's layers, and keeps its engine layer with typed
params beside them; a prompt or a field edit calls the same typed tool and the preview redraws. `pnpm i && pnpm dev` opens
this page.

## What this is not

Not a product and not a service: there is no hosted anything, no account and no API behind this. Not a model: no weights
are trained, fine-tuned or shipped here, and [`dataset/`](dataset/) is a four-clip sample of what paired control data
looks like, not a training set. Not the code that made the published film: that is private, and the island and the city
here are miniatures that share the production rules and numbers, not its look. No frame of the published 4:28 film
([its spec](spec/examples/lore-12.json)) was drawn by this repository's code (scenes 3 to 6 came from another engine and a video
model, scene 12 from the private production engine with in-between frames from RIFE; scene 10's engine here turns frames taken
from the finished cut, not the original paintings): the engines here are miniatures that redraw those scenes from params, and
the editor plays the published cut as a video layer of each scene under them. Of the production code only the city's camera flight
is here, ported from the film's own flight code by the same author, and the island's Blender scene in [`blender/`](blender/README.md),
ported from the film's render scripts; the rest was written for this repository. Not a finished creative
application: the editor is experimental, holds one film on one machine and has no undo. Neural video generation is the
least explored part — twenty-one runs of one local model family on one machine ([`neural/media/`](neural/media/)), and a bench of thirty runs ([`neural/bench/`](neural/bench/)) that adds three
hosted models and an upscaler (eight of the thirty are the upscaler's rows: four upscales of the local model's clips and four
re-readings of those clips that were sent nowhere) — and the deterministic half, which is the built and tested half, is what the rest of this
repository is about.

## Run it

Node 22 or newer and pnpm 10. Nothing below needs a key, a GPU or an account.

```bash
pnpm i
pnpm dev --demo hello-film              # start here: the editor on a 20.5 s procedural film, no network
pnpm dev                                # the editor on the 12-scene lore film; footage streams from media.masia.to
pnpm dev --demo lore-short              # a 29 s procedural film
pnpm test                               # every package, offline (export and gates need ffmpeg, below)
```

The editor opens at http://localhost:4310 and starts playing. Three suggested prompts sit under the preview; clicking one
runs it through the same typed tools a field edit calls. [`editor/README.md`](editor/README.md) is the tour of the page.

The export, the gates and the city render need `ffmpeg` and `ffprobe` on `PATH` (with libx264). The export and the city render
also need Playwright's Chromium: `pnpm --filter @masia-media-lab/export exec playwright install chromium`, once.

```bash
pnpm film render examples/hello-film/hello-film.json --out examples/hello-film/out/hello-film.mp4 --loudness=-14
pnpm film render examples/city-flight/city-flight.json --out examples/city-flight/out/city-flight.mp4   # the city as a layer of a film
cd gates && pnpm gates check ../examples/hello-film/out/hello-film.mp4 && pnpm gates sound ../examples/hello-film/hello-film.json && cd ..

pnpm --filter @masia-media-lab/city dev        # the city viewer -> http://127.0.0.1:5180/
pnpm --filter @masia-media-lab/island dev      # the island viewer -> http://localhost:5180/ (same port: one at a time); the film's whole world -> /world.html
pnpm --filter @masia-media-lab/city render     # the 40 s seeded city flight, 1,200 frames -> city/out/ (add -- --flight mini for the 6 s one)
pnpm --filter @masia-media-lab/island demo     # the terrain weld and its seam meter -> island/out/
pnpm --filter @masia-media-lab/sphere dev      # the home sphere and its capsule -> http://127.0.0.1:5181/
pnpm --filter @masia-media-lab/pickup dev      # scenes 8 and 9, with every gag on a slider -> http://127.0.0.1:5184/
pnpm --filter @masia-media-lab/comic-flip dev  # scene 10, the panels that turn over -> http://127.0.0.1:5190/viewer/
pnpm --filter @masia-media-lab/papyrus dev     # scene 11, the letter stones -> http://127.0.0.1:5191/viewer/
pnpm --filter @masia-media-lab/gen demo        # a capped, resumable generation run against a fake provider
pnpm neural:run -- --dry --out neural/out/dry  # a city flight's depth control video, a fake ComfyUI and the shape gate: the wiring, no model
```

CI runs the tests on Ubuntu (Node 22 and 24) and on Windows (all but the export, the gates and the browser tests of the city and island viewers, the control packs, the neural chapter and the site),
plus a secret scan. The two tests that render in Blender's container run only by hand, in the workflow "Blender render" (see [`blender/`](blender/README.md#where-the-two-container-tests-run)).

## What a video model is handed

Deterministic 3D can hand a video model what it would otherwise have to guess. For every frame of a camera flight this
repository writes the frame itself, the depth of every pixel, the normals, an object mask and the camera, all computed by
code and checked against known geometry. The model is left with the last pass only, and its output can be scored against
exact shape. That half is built and tested here. One local model has consumed it, in several runs that the
[neural chapter](neural/README.md) lists: the shape gate failed nineteen of twenty-one runs, and two passed it (the same
settings, two seeds). Both passes are weak ones: they used `--control edges`, which draws the very edges the gate measures,
with a reference picture chosen after run 18 had failed, and their worst frames cleared the bar of 0.65 by 0.005 and 0.030.
No run of the control bench passes the gate.

![The frame, depth, normals and ids at four frames of the city flight (the first 6 s miniature, `--flight mini`)](city/media/05-control-pack.jpg)

The city and an island run as 3D viewers in the browser, at
[comentor.github.io/masia-media-lab](https://comentor.github.io/masia-media-lab/). The city viewer plays the flight and shows
any frame as the city render draws it, with the same PNG hash in the same Chromium on the same GL. The island viewer draws the
seam meter on the terrain: the slope break across the join is p99 31.9 degrees per 100 m for a hard paste, 10.0 for a plain
crossfade and 10.9 for the weld ([record](island/records/seam-demo-2026-12-14.json), [`island/README.md`](island/README.md#the-miniature)).
So the weld is a little worse than the crossfade at p99; it wins only on the terrain's texture (0.90 of the parents' roughness
against 0.76), the quantity its own matcher pulls towards, so that is a consistency check rather than a measure. Its Flight camera plays a scripted
route over the miniature, and the same route writes an island control pack of the city's kind.

![The city viewer plays the flight from one home out to the whole city (recorded on the first 6 s miniature; the viewer now plays the 40 s zoom-out)](city/media/viewer-flight.webp)

Around that: a player in which every frame is a pure function of `t`, a film as one validated JSON spec that an agent edits
through typed tools, capped and logged generation, and gates that pass or fail a finished mp4.

## The film, scene by scene

The 4:28 lore film is [`spec/examples/lore-12.json`](spec/examples/lore-12.json): twelve scenes, 81 narration sentences,
no pixels. Each scene plays the published film's own layers from their public URLs: the painted canvas with its camera, depth
and placement, and the pictures and clips over it. [`spec/scripts/import-published.mjs`](spec/scripts/import-published.mjs)
reads them from the film's public shots document. The music bed and the three effects are the published ones. Ten of the
twelve scenes also carry a scene engine: a package whose frame is a pure function of flat, typed params and `t`, with the
film's own values as its defaults. The engine stays beside the film, parked; select it in the Layers tab and press Turn on to
draw it. What a frame still misses against the film is in [`docs/film-parity.md`](docs/film-parity.md). The frames below show
the editor 3 s into each scene, with its top playing layer open ([`docs/media/scenes/`](docs/media/scenes/)). "Layers"
counts the playing layers and then the parked ones (the still, the engine). "Artifacts" is what the scene's `artifacts` list
holds: the published files, Masia's lip timing, the narrator's takes, the engine's files and the still.

| # | Frame | Engine (parked) | Layers · artifacts | What the params turn | What the engine, turned on, does not reproduce |
|---|---|---|---|---|---|
| **s01** Toots<br>11.22 s | <img src="docs/media/scenes/scene-01.jpg" width="150"> | none | 11 + 1 · 15 | — | no engine redraws this scene: its picture is the published layers (the book, its page flips, the veil, the canvas) |
| **s02** Left turns<br>16.8 s | <img src="docs/media/scenes/scene-02.jpg" width="150"> | none | 29 + 1 · 23 | — | as s01: the road and its 25 ships are the published layers |
| **s03** Bam<br>25.84 s | <img src="docs/media/scenes/scene-03.jpg" width="150"> | [`sphere`](sphere/) | 8 + 2 · 15 | 39 params in 7 groups: what is drawn (`subject`, `bg`), the nest and capsule (`open`, `eject`, `hatch`, each with its start and length, and `releaseM`), the capsule (`roll`/`rollRate`/`rollAxis`, `heat`, `charge`), the skin (`skin`, `tone`, `seed`), a second sphere (8), the camera (`camTarget`, `camDist` from `camDistFrom` over `camMoveS`, `camMoveEase`, `camAz`/`camAzRate`, `camEl`, `camFov`) and time (`slowmo`, `timeOffsetMs`). s03 changes 11: the nest stays shut (`openAtS`, `ejectAtS` at -1), `slowmo: 1`, and the camera pulls back from 5,000 m to 160 m over the whole 25.84 s while it circles | the cut of s03 to s06 was made from frames of another engine and a video model. This engine poses the bodies; the look is not the cut's |
| **s04** The button<br>19.28 s | <img src="docs/media/scenes/scene-04.jpg" width="150"> | [`sphere`](sphere/) | 5 + 2 · 14 | the same schema; s04 changes 5 (`openS` 0.3, `ejectAtS` 0.25, `releaseM` 45, `camAz` -28, `camDist` 52) and keeps the default `slowmo: 10`, so the nest opens and the capsule leaves on the rails in slow motion | as s03 |
| **s05** Missing pieces<br>18.16 s | <img src="docs/media/scenes/scene-05.jpg" width="150"> | [`sphere`](sphere/) | 2 + 2 · 13 | changes 12: the capsule alone, burning (`heat: 1`, `charge` 0.6) and rolling at `rollRate` 2.4 rad/s, the camera on it from 16 m | the fall, the snow ground and the trail belong to other layers and are not in this package |
| **s06** Signal lost<br>25.42 s | <img src="docs/media/scenes/scene-06.jpg" width="150"> | [`sphere`](sphere/) | 10 + 2 · 21 | changes 11: the same capsule rolling slowly (`rollRate` 0.35), cold (`heat: 0`, the default), the camera on it from 13 m | as s05 |
| **s07** Aurora<br>31.52 s | <img src="docs/media/scenes/scene-07.jpg" width="150"> | [`island`](island/) | 2 + 2 · 10 | `seed`, `weld` (`paste`, `crossfade` or `weld`), `startS`, `speed` — the flight second a layer second maps to | the film island: a 2.65 MB model baked by a private Blender pipeline (900 frames at 256 spp + OIDN, 88.41 s a frame, 23.0 h) from 3.3 GB of data. The layer flies a procedural miniature that shares the rules and the seam numbers, not the look |
| **s08** Human chaos<br>28.2 s | <img src="docs/media/scenes/scene-08.jpg" width="150"> | [`pickup`](pickup/) | 2 + 2 · 35 | `page` (8 or 9), `speedPxS`, road bumps and body bounce, doll bob and lean, prop springs, `bubbleFlowMs`, the lead of a gag before its word, the freeze, and `gagsOff` to drop any gag | simplified: the turn signal is a steady glow, the town's warmth one gradient, the wiper two lines, the tape two plain strips, and a new bubble picture fades instead of the film's pigment wipe. Street lamps, lit windows, the puddle splash, arm inertia and the sound are left out; the road picture does not bend |
| **s09** Heart<br>20.26 s | <img src="docs/media/scenes/scene-09.jpg" width="150"> | [`pickup`](pickup/) | 2 + 2 · 38 | the same engine with `page: 9`, plus `stripEnterMs` and `stripOvershootPx` for the comic strips that slide in | as s08; the hole the strips leave is filled with a still picture rather than the live character layer |
| **s10** How I help<br>24.86 s | <img src="docs/media/scenes/scene-10.jpg" width="150"> | [`comic-flip`](comic-flip/) | 2 + 2 · 31 | `lang`, each panel's word and whether it flips, the wave (`wave.ms`, `flipMs`, `anchor`, `order`, centre), the Gosper tiling (`lattice.*`) and which pieces turn at all (`diff.*`) | the "after" pictures are frames of the H.264 cut, not the original paintings. The film was cut on the Ukrainian narration with `wave.anchor: "end"`; the defaults here start each wave on its English word, so the flips land at other moments than in the published English cut |
| **s11** The brief<br>27.06 s | <img src="docs/media/scenes/scene-11.jpg" width="150"> | [`papyrus`](papyrus/) | 2 + 2 · 24 | `lang` and the phrase, the moments of the glow, bump, sheet and puzzle (`tl.<lang>.*`), the break-up of the start frame, the rollers and sheet, the glass puzzle, the stones (size, layout, spin) and when each stops (`settle.*`), the hallelujah | the stones are flat-shaded convex polygons drawn by a software raster from the GLB's geometry — no WebGL and none of the GLB's material, so not the film's look. The sheet is a frame of the cut, and the scene's sound is not here |
| **s12** Masia City<br>19.86 s | <img src="docs/media/scenes/scene-12.jpg" width="150"> | [`city`](city/) | 2 + 2 · 11 | `seed`, `flightS`, where in the flight the layer starts, and the four timings inside it (`holdS`, `gronoS`, `nodeS`, `finalS`) | the production engine is private: no flora, no light orchestra, no focus dimming, one fixed detail level. The in-between frames of the cut come from RIFE. A film layer can only fly the miniature flight: the spec has no field for the 40 s zoom-out, and adding one would touch the spec, the player and the tool |

Scenes 1 and 2 have no engine: nothing in this repository rebuilds them, so the published layers are all that plays. Open any
scene with `pnpm dev` and its layers, artifacts and params are the panels on the right. Click an artifact to open it and
select the layer that uses it. Scenes 7 and 12 show "Open island viewer" and "Open city viewer": `pnpm dev` serves those viewers
at `/viewers/island/` and `/viewers/city/` and builds them on the first request.

## Make a film

A film is one JSON file. The editor changes it only through 54 typed tools, which a script, an agent or an MCP client can call
as well. [`docs/making-a-film.md`](docs/making-a-film.md) goes from an empty file to an mp4 that passes the gates, with what
every command printed when it ran: scenes and layers, an engine and its params, voice takes in a stock voice, effects and a
bed, a control pack, a neural pass and keyframes on the fake models, the export and the gates. What needs a GPU
or a key is marked there and was not run. The outline:

```bash
mkdir -p /tmp/hello/media /tmp/hello/out
cat > /tmp/hello/film.json <<'JSON'
{ "version": 1, "title": "Hello again", "fps": 30, "size": { "w": 1280, "h": 720 },
  "languages": ["en"], "scenes": [], "draft": { "version": 0 } }
JSON
MML_NO_OPEN=1 pnpm dev --demo hello-film --spec /tmp/hello/film.json   # the editor on that file
# then, in a second terminal: scenes, layers, params, voice, effects, a bed, a neural pass, keyframes (tool calls)
pnpm film render /tmp/hello/film.json --out /tmp/hello/out/hello.mp4 --loudness=-14
cd gates && pnpm gates check /tmp/hello/out/hello.mp4 && pnpm gates sound /tmp/hello/film.json --master /tmp/hello/out/hello.mp4
```

The 20 s film rendered in 85.4 s on an Apple M4 Max. Its first render failed one gate: the sphere scene held still for 5.6 s. One
param later, it rendered again in 86.6 s and passed (6 of the 8 gates, seam and sidecar skipped for want of inputs; the six sound gates).
These three figures are the author's run, record not kept: the walk-through quotes what each command printed, and no file of
the run is in the repository.

## Where it comes from

Media engineering experiments by Eugene, made while building [Masia](https://masia.to), an AI family assistant that is in
closed beta. They grew out of an old interest in film and animation (years ago he took part in several short films). While
working on Masia, that interest turned into a fictional world with its own lore: animated stories, a procedural island and a
space city of spheres. Some of it went into the product. Masia's 4.5-minute story film was made with the private versions of
these tools. Eugene directed the work and AI coding agents wrote most of the code ([Authorship](#authorship)).

The editor grew out of these experiments and is one practical way into the code, not the point of the repository.

<table>
<tr>
<td width="33%"><img src="examples/lore-film/media/scene-04.jpg" alt="Scene 4: the capsule sphere in slow motion"></td>
<td width="33%"><img src="island/media/flyover-valley.jpg" alt="Scene 7: the island fly-over"></td>
<td width="33%"><img src="island/media/gosper-cracks.jpg" alt="End of scene 7: puzzle seams over the flight"></td>
</tr>
<tr>
<td>Scene 4. The earth, an occluder fitted to every clip frame and a model-generated clip slowed ×10 by a code clock.</td>
<td>Scene 7. Real elevation data pasted into a synthetic terrain inside a Gosper outline, rendered in Blender Cycles: 900 frames at 256 samples per pixel.</td>
<td>End of scene 7. Gosper-curve seams painted over the Blender frames in a browser pass.</td>
</tr>
<tr>
<td><img src="examples/lore-film/media/scene-08.jpg" alt="Scene 8: the pickup truck"></td>
<td><img src="city/media/04-city.jpg" alt="Scene 12: the sphere city"></td>
<td><img src="editor/docs/demo.webp" alt="The editor: three prompts re-cut the film"></td>
</tr>
<tr>
<td>Scene 8. A deterministic browser render: the motion is code; the stills it moves (the truck, the street layers, the passengers, the thought bubbles) are the only thing an image model made.</td>
<td>Scene 12's sphere city: a still from the private production engine, not a frame of the cut. The miniature in <a href="city/"><code>city/</code></a> shares its rules and numbers; of the engine's code it carries only the camera flight, ported by the same author.</td>
<td>The editor. Three prompts split a scene, move one and give one a second more; the model calls typed tools. An edited recording: the waits are sped up 3×.</td>
</tr>
</table>

Watch the [full English cut](https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4) (4:28, 1080p) or the
[50-second trailer](examples/lore-film/media/trailer.mp4).

## What is explored here

| Question | What is here | Where |
|---|---|---|
| Programmatic and procedural animation | A player in which every frame is a pure function of `t`: one clock, camera paths, transitions, seeded generators | [`player/`](player/), [`examples/hello-film`](examples/hello-film/) |
| Deterministic rendering: the same frame every time | Export that steps a virtual clock one frame at a time, with a test that the same instant hashes the same in a fresh browser; a city miniature that gave identical bytes in three renders on one machine (the 6 s flight; software GL, pinned Chromium; not checked across machines) | [`export/`](export/), [`city/`](city/), [`docs/rendering.md`](docs/rendering.md) |
| Procedural 3D environments | An island: real elevation (Copernicus GLO-30, USGS 3DEP) pasted into a synthetic terrain inside a Gosper outline, with a meter for the seams; a seeded city of 99,360 spheres flown by a camera path. Both ship as miniatures with 3D viewers: the island's draws the seam meter on the terrain, the city's draws any frame of the flight as the city render does, to the byte in the same Chromium on the same GL. The city is also a layer of a film: a `city` layer in the spec (seed, flight length, where in the flight it starts), drawn by the player from the city's own stage code and retuned by a typed tool ([`examples/city-flight`](examples/city-flight/)) | [`island/`](island/), [`city/`](city/), [viewers](https://comentor.github.io/masia-media-lab/) |
| Exact geometry as control signals for a video model | Per frame of the city flight and of a scripted island flight: the frame, depth in metres, normals, an id mask and the camera, checked against known geometry; one local model family has consumed it, scored by a shape gate ([in detail](#control-signals-in-detail)) | [`city/`](city/README.md#the-control-pack), [`island/`](island/README.md#the-control-pack), [`neural/`](neural/) |
| Steering a clip a few frames at a time | A loop that makes a clip in steps, tries each step on a few seeds and lets the gates (or a person) lock one ([`STEER.md`](neural/STEER.md)); it runs, and it has not shown a gain ([in detail](#steering-a-clip-in-detail)) | [`neural/`](neural/README.md#steering-a-clip-step-by-step) |
| Compositing and camera movement | Layered scenes with painted plates, baked clips, live painters and per-frame occluders. The film's 12 scene harnesses are documented scene by scene; their code is private | [`examples/lore-film`](examples/lore-film/) |
| Structured editing that an agent can drive | A film as one validated JSON spec; 54 typed tools over a prompt box, scripts or MCP; dry runs and version checks | [`spec/`](spec/), [`tools/`](tools/), [`editor/`](editor/) |
| Generation and automatic evaluation of the output | Capped, resumable, logged generation: a dollar cap, a content-addressed cache and a call log (model outputs themselves do not reproduce); eight PASS/FAIL gates over a finished mp4 | [`gen/`](gen/), [`gates/`](gates/) |
| Scene engines a layer plays | Scenes 3 to 12 as engines with typed params and a frame that is a pure function of the params and `t`, each with the list of files it is made of: the home sphere (3 to 6), the island flight (7), the pickup drive (8, 9), the comic page that turns over (10), the brief in letter stones (11), the city (12). The 12-scene spec plays them as layers over each scene's still ([one frame of each](docs/media/scenes/)) | [`sphere/`](sphere/), [`island/`](island/), [`pickup/`](pickup/), [`comic-flip/`](comic-flip/), [`papyrus/`](papyrus/), [`city/`](city/) |
| Paired control data | The clean frame, depth, normals and object mask of each frame of the procedural worlds, as a sample set | [`dataset/`](dataset/) |
| Whether a model can be trusted to edit a film | Tasks typed into the editor's prompt box, scored against the spec afterwards | [`evals/`](evals/) |

### Control signals, in detail

Per frame of the city flight: the frame, 16-bit depth that decodes to metres, view-space normals, an id mask with a legend,
and the camera, with depth and normals checked against the analytic sphere at two frames of the 6 s miniature flight and the
ids against the camera's projection ([contact sheet](city/media/05-control-pack.jpg)). One local model family has consumed it
(Wan 2.2 Fun Control through ComfyUI, the 5B and then the 14B pair, twenty-one runs on one machine, all on seed 1 but the last),
and the shape gate failed nineteen of them and was passed twice, by one set of settings on two seeds. The 5B runs read 13 to 47
of 81 frames under the bar, the worst always at flight frame 119, in the middle of the flight where the model painted blobs over
the spheres; drawing the geometry's edges as the control instead of its depth read best there (17 under, median 0.82). The 14B
runs read 0 to 42 under, the worst frame at flight frame 63, 65, 110, 119 or 125, and what they changed most was how the frames
look: the reference image decided it, not the prompt. One run (run 18, 3 under) has a blue sky where its reference has a black
one, which an edge gate cannot see, so the shape gate is necessary and not sufficient. The two runs that pass (run 20: the same
request with a reference from the middle of the flight, 0 under, worst frame 0.655 against a bar of 0.65; run 21: the same on a
second seed, which is another city, 0 under, worst frame 0.680) passed with `--control edges`, which draws what the gate
measures, and a reference chosen after run 18 failed, and by eye they have a dark hole where an opening should glow and brown
dust through the dense middle. The control video, the ComfyUI workflow, the gate and the runs are in
[`neural/`](neural/README.md#the-live-runs); from the second run on, the client ran end to end (upload, queue, poll, fetch of
the 81 frames, encode, gate).

The island has the same pack over a scripted flight, checked against its own terrain
([README](island/README.md#the-control-pack)); the control bench fed it to the local model and one hosted one, and a hosted
upscaler read the local clip; one other hosted pair still reads an earlier island pack, drawn before the island had a sky
([its rows](neural/README.md#the-control-bench-the-same-model-with-the-control-pack-and-without-it) are marked old pack).

### Steering a clip, in detail

The loop makes a clip in steps, tries each step on a few seeds, lets the gates (or a person) lock one, and records the clip
([`STEER.md`](neural/STEER.md)). It runs, and it has been measured on the city once a mode, on one seed series; it has not
shown a gain. On the 81-frame clip, one job of the model, the steps gave none: on WAN 2.2 Fun Control 14B, 59 of 81 frames
under the gate's 0.65 with the gates' pick of three a step and 61 with no selection, against 46 in one shot (50, 52 and 29 under
the relative bar, which holds each frame to the lower of 0.65 and the pack's own reading of it less 0.10)
([records](neural/steer/city/)). On the whole flight, 177 frames and longer than a job, the picked clip read better: 92 of 177
under 0.65 against 111 (33 against 55 under the relative bar), and a median of 0.64 against 0.61
([records](neural/steer/city-177/)), which one clip a mode cannot separate from seed noise. A third mode on the whole flight,
steps of 16 with the gates' pick of three, read worst of the three: 164 of 177 under 0.65 (149 under the relative bar), median
0.52, its shape falling step after step as on the short clip
([record](neural/steer/city-177/comfy-wan-picked-16/steer.json)); one clip, one seed series.

Neural video generation has been explored only a little. Model-generated clips appear in four of the film's twelve scenes
(1, 4, 5 and 6). For slow motion, asking video models for it in the prompt was compared with interpolating normal-speed
clips; the final look is set by a code clock. The neural passes tried on the island were all rejected for the final film. [`gen/README.md`](gen/README.md) records the models,
the costs and what failed; its hosted-model adapter is tested against a fake `fetch` and has not been run live from this
repository (its local-worker adapter has, through ComfyUI, from the neural chapter). The [`neural/`](neural/) chapter is the next step, and it has been run live: a local Wan 2.2 Fun Control model restyling a city flight under depth or edge control, scored by a shape gate. The gate failed nineteen of twenty-one runs and was passed twice (the same settings, two seeds; edge control, a reference chosen after a failure, margins of 0.005 and 0.030), and [the chapter](neural/README.md#the-live-runs) says where it fails, how narrowly it passed, which changes were tried and what is still unproven. This is the area most open for further work.

## What is public and what is not

| Part | Where it lives | State |
|---|---|---|
| Masia's production tools | Masia's private repository | Made the published film: the 12 scene harnesses, the studio tools over Postgres, the Blender island pipeline and 3.3 GB of island render data. The docs describe them and cite their private paths (`apps/...`, `tools/...`); none of that code is here, except the port of the island's Blender scene in [`blender/`](blender/README.md). |
| The public packages | `spec`, `tools`, `player`, `export`, `gates`, `gen`, `sound`, `island`, `city`, `sphere`, `pickup`, `comic-flip`, `papyrus`, `neural`, `dataset`, `evals`, `keys`, `site` | Written for this repository, except the city's camera flight (`city/src/flight.ts`), ported from the film's own flight code by the same author. It rebuilds the production ideas at a smaller scale, runs from a clone, and its tests run offline. `island` and `city` ship runnable miniatures and their 3D viewers, not the film-scale renders. |
| The Blender render | [`blender/`](blender/README.md) | The final render of the island flight, after the flight changes: Blender Cycles in a container, flown by the film's own camera over a model of the film world. A port of the production scene's model, light and air, without its ground materials, forest and painted sky. |
| The experimental editor | [`editor/`](editor/) | A local page and an MCP server over the public packages. One film, one machine, no accounts, no undo. |
| Masia's private studio | Masia's private repository | Still runs its earlier copy of the tools. Moving it onto this core through a `FilmStore` adapter over its Postgres tables is planned; it does not run on it today. |

Every image and video here is a frame or an excerpt of the published film, a still from the production tools, a render made by
the code in this repository, or a screen recording of the editor or the city viewer.

## The editor

A prompt goes to a model together with 54 tools. Each tool is one pure operation on the spec (split a scene, reorder, retime,
park, place a frame, attach a character) and reports what it changed. Larger edits run as a dry run first and apply only with
that plan's hash. Every write checks the spec version, so a stale edit cannot overwrite a newer one. Films are read and written
through a `FilmStore` port; this repository ships a JSON-file store and an in-memory one. Most edits to the published film
were made the same way, by Claude Code calling the production studio tools over MCP while a person watched the preview.

The prompt box uses an Anthropic key if there is one ([Keys](#keys)), or a signed-in `claude` CLI on `PATH`; the prompt dock says which. Every
measured run went through the CLI. One session of 3 prompts made 6 tool calls in 23.6 s and cost $0.124 (the author's run, record not kept: its screen recording
is [`editor/docs/demo.mp4`](editor/docs/demo.mp4), and its log is not in the repository). The key path
has been tested only against a scripted client, never against the live API. More in [`editor/README.md`](editor/README.md).

The page is one screen in a dark and a light theme: the scenes, the preview over the timeline of the selected scene with its
sound tracks and keyframes lane, and an inspector of the scene's layers, artifacts, neural passes, camera and narration ([ten
frames at 1440 and 1024 px](docs/media/studio/)).

`spec` and `studio-tools` are built to be published to npm as `@masia-media-lab/spec` and `@masia-media-lab/studio-tools`. The
first release waits on a one-time npm setup ([`docs/releasing.md`](docs/releasing.md)); until then, use them from a clone
(see [`spec/`](spec/) and [`tools/`](tools/)). Pin exact versions: until 1.0 any minor release may change an op or a tool.

## Keys

Nothing in [Run it](#run-it) needs a key. Four providers take one:

| Provider | Variable | Needed by |
|---|---|---|
| Anthropic | `ANTHROPIC_API_KEY` | the editor's prompt box through the API (a signed-in `claude` needs none), the evals' `api` runner |
| Replicate | `REPLICATE_API_TOKEN` | the neural adapter `replicate`, `gen --live` |
| Runway | `RUNWAY_API_KEY` | the neural adapter `runway` |
| Topaz | `TOPAZ_API_KEY` | the neural adapter `topaz` |

Set the variable in the shell, or save the key in the editor under ⋯ → Keys: it is kept in `~/.config/masia-media-lab/keys.json`
(`%APPDATA%\masia-media-lab\keys.json` on Windows), readable by your user only (0600 on macOS and Linux, where root can still read it; on Windows
your user as owner and an access list of your user alone, no SYSTEM, no Administrators, where an administrator can still take the
file over, and a drive that keeps no access rights is refused) and never inside the project; the variable wins.
The page is only ever shown the last four characters. The process that calls the provider reads the key and sends it in the
request's auth header; it is not written into a film, a job or run file, a bench record, a log, an error message, a URL, a command
line or a child process's environment. Without a key, what needs one stops before sending anything and names the variable and the file. The tests check
this with made-up keys: [`keys/README.md`](keys/README.md) lists them.

## Fly it yourself

`pnpm dev`, then http://localhost:4310: the editor serves the island and city viewers at `/viewers/island/` and `/viewers/city/`.

1. Select scene s07 (the island) or s12 (the city) and press "Open island viewer" or "Open city viewer" in the scene's header.
   The viewer opens on that scene's engine layer (`/viewers/island/?scene=s07&layer=island`).
2. Press Fly. W, A, S and D move, E and Q go up and down, Shift is five times faster, and the arrows or a drag turn the camera (one finger
   on a trackpad is enough; no right button). In the city, H goes back to the flight's first camera. Record, or R, starts and stops a recording. Stop turns the frames into camera
   keys that stay within 1% of the aim distance of every recorded eye (at least 5 cm), half a degree of aim and a quarter of a
   degree of lens.
3. Save to scene writes the keys to that layer as its camera path through `studio_flight_keys_set`: a preview, then the apply
   with its `planHash`, the same calls a model makes. Back in the editor, "Render scene" renders the scene's engine layers alone
   and adds the video as a new parked layer. A viewer opened anywhere else, such as its own `dev` server or the published copy,
   downloads the keys as JSON instead.

The island's layer also has "Explore the world": the [World explorer](island/README.md#the-world-explorer), the film's whole 52.8 MB world
model at full scale (km), with the film's flight, places, a map and a recorder. Its "Save to scene" gives the layer its own Blender viewer
flying the recording (`studio_viewer_set`), which the layer's Blender panel renders a frame of; the engine layer's own path stays the
miniature's, in metres, and "Render scene" renders that. The three.js island layer cannot fly the full model.

A model edits the same path with `studio_flight_get`, `studio_flight_keys_set` and `studio_flight_reset`, and renders it with
`studio_scene_render` ([`tools/`](tools/README.md#the-tools)). Two such edits on a copy of the lore film, each rendered by `studio_scene_render` before and after, three frames of each:

![Scene s07, the island engine, before and after: at 1.25 s the after frame is higher, so the sea horizon sits higher and the summit lower; at 0.3 s and 2.2 s the two are the same](docs/media/flight/island-before-after.jpg)

Scene s07 at 480x270, scene seconds 19.3 to 21.8. The tool raised key 23 of the path (path second 19.54, the key nearest the
summit) by 300 m: the frame near that key looks down on the summit from higher up, and the frames a second away are the same.

![Scene s12, the city engine, before and after: at 0.75 s the after frame is pulled far out from the home, many homes in view; at 0.3 s and 1.6 s the two are nearly the same](docs/media/flight/city-before-after.jpg)

Scene s12 at 480x270, scene seconds 3.8 to 6.3. The tool moved key 7 (flight second 4.54) 150 m further out from the home: at
0.75 s the camera is out among the neighbouring homes, and by 1.6 s it is back on the flight it had.

## Numbers

Measured by the code in this repository. Only the city's three renders have a record file; the other figures are the author's
runs, record not kept:

| | |
|---|---|
| Export | lore-short at 720p30, 882 frames in 15.5 s; a 5 s excerpt of the 12-scene spec at 1080p60 in 39.8 s (one machine, software canvas; author's run, record not kept) |
| City | on the first 6 s miniature: three full renders, 0 of 180 frames different ([record](city/records/mini-render-3x-2026-12-14.json)), and the four beat frames matched in two fresh browsers (one earlier run, record not kept); on the 40 s flight: the six beat frames matched in two fresh browsers and two orders (6 of 6, one run, record not kept), and the exact frames of the viewer matched the PNG hashes of the bake, 7 of 7 (one run, record not kept) |
| Gates | the published cut passes all 8 in about 95 s (author's run, record not kept; its output is quoted in [`gates/README.md`](gates/README.md#run-it-on-the-published-film)) |

Quoted from the production logs and harnesses of the published film (the code that made them is private):

| | |
|---|---|
| Film | 268.484 s, 12 scenes, 81 narration sentences; published in 3 languages (the spec here is the English cut). The spec has English and Ukrainian text for all 81 sentences and German for 22 of them (scenes 2, 10 and 11), and the narrator's German voice for those three scenes only |
| Island | 900 frames at 30 fps, 256 spp + OIDN, 88.41 s of render per frame, 23.0 h for the flight |
| Delivery | 540p30 at 1700, 720p60 at 3900, 1080p60 at 7000 kb/s, two-pass x264 |
| Generation | scene 3: 20 jobs for $9.21; scene 7: 31 generations for $20.52; one capsule-opening attempt spent $6.84 of a $10 allowance with no usable clip |

Of the eight gates, three have thresholds set by failures the film actually had; the incident behind flicker, an island
shimmer, is one it cannot itself see (it reads whole-frame luma); the other four guard against failures that have not happened yet. A
pass is a floor: the gates do not judge pace, legibility or whether the karaoke words match the voice. An earlier promo-clip
pipeline passed one clip on 18 of 18 checks, and it was still turned down for its pace. [`gates/README.md`](gates/README.md) has
the incidents. [`docs/rendering.md`](docs/rendering.md) maps every renderer the film used and says what is deterministic and
what is not (the model clips and the voice are not).

## Limits

What the four numbers at the top leave out:

- **0 of 180** is one machine, software GL and the Chromium that Playwright 1.60 installs; it was not checked across machines.
  The island's control pack, written twice with every file equal, is also one machine
  ([record](island/records/control-pack-2026-12-14.json)).
- **44 of 44** is one run, and a set a model passes whole cannot tell two models apart. Three runs came before it, of the 38
  tasks the set had then, on 2026-12-13 and 14: 37 of 38, then 38 of 38 twice, $2.33 to $2.60 a run, a median of 8.4 to 9.3 s
  a task. The first met the film before commit `a15184c` (which put engine layers into all 12 scenes and dropped the
  `city-flight` task's `setup` step); its one fail was the scoring check's, and `463cc4e` loosened that `asks` check after it.
  The other two ran after both commits. A `results.json` now records its commit, tree state and task-set hash
  ([`provenance`](evals/README.md#run-it)); the fourth run is the only one that has it, the three before it name none
  ([`evals/README.md`](evals/README.md), one `results.json` a run in [`evals/runs/`](evals/runs/)).
- **0.05 → 0.63** is the local model's pair; no run of the bench passes the gate, which asks every frame to reach its bar. On
  three hosted models the same median went 0.07 → 0.57, 0.07 → 0.19 and 0.06 → 0.55 (two of those pairs are two models of one
  provider, not one model with a switch); one or two seeds a model. The side without control gets only the first frame (or, on
  one model, the text), so it cannot follow the camera: a pair says how far control lifts the reading, not that it is enough.
  Frames under the gate's 0.65 with control: 98 of 162 on the local model, 62 and 63 of 81 on the two Runway pairs, 162 of 162
  on LTX-Video; without, 485 of 486. The bench table gives these counts first, then a looser one marked *relative bar*,
  min(0.65, the pack's own reading − 0.10). The island's rows are left out of the top line: run again from a fresh pack, every
  frame stays under 0.65 with control and without, on every model (median with control 0.33 on the local model, 0.21 on
  LTX-Video; without, 0.05 and 0.07), and one hosted pair still reads an old pack, drawn before the island had a sky, and is
  marked so in [the table](neural/README.md#the-control-bench-the-same-model-with-the-control-pack-and-without-it).

And of the rest:

- The lore film's footage is streamed from an author-hosted URL (`media.masia.to`); the procedural demos need no network.
- The editor holds one film on one machine, has no undo, and runs tool calls one at a time. Making a scene longer plays on
  into the next scene's footage, which then plays twice.
- The island and the city are miniatures that share the production rules and numbers, not the look; of the production code
  only the city's camera flight and the island's Blender scene ([`blender/`](blender/README.md)) are here, ported by the same author. The
  island's seam weld, measured in a trial run on the real tiles, was never made the default world. The film island in the island viewer is a 2.65 MB model,
  and the World explorer's world a 52.8 MB one, both baked by the private pipeline and downloaded from `media.masia.to`; this repository builds neither.
- Pixel identity of the city is claimed for software GL with the Chromium that Playwright 1.60 installs. CI checks five frames
  of it, the render against the viewer on the same runner; the full renders and `render:check` do not run there.
- Some scene-harness figures in [`examples/lore-film`](examples/lore-film/) are for the Ukrainian voice, whose cut is 12 s shorter.
- German is partial: 22 of the 81 sentences have German text, and only scenes 2, 10 and 11 have the narrator's German take; for the
  other nine scenes the German cut's files read other words (s01, s03 to s09) or end inside the last words (s12), so they are left out ([`spec/`](spec/README.md)).

## Authorship

Eugene is a product engineer with 18 years in software and the technical co-founder of Masia.
This repository is personal exploration outside the product's scope. He set the direction and the architecture, designed the
experiments, reviewed the results and decided what to accept. AI coding agents (Claude Code) did most of the implementation,
testing, investigation and iteration. Most commits carry a `Co-Authored-By` trailer that names the model.

## License

Everything here, the code and the film's media, is under the [MIT license](LICENSE), with one exception, written in
[`NOTICE`](NOTICE): the narrator's voice in the film's sound is the cloned voice of a real person, a member of the author's family
who agreed to its use in this film. Play it with the film, but do not use it to make new speech or to clone the voice. The island
pictures are derived from Copernicus and USGS elevation data, and some of the film's pictures were made by models; the same
file gives the attributions. To report a security problem, see
[`SECURITY.md`](SECURITY.md).
