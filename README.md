# masia-media-lab

[![CI](https://github.com/comentor/masia-media-lab/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/comentor/masia-media-lab/actions/workflows/ci.yml)

Deterministic 3D can hand a video model what it would otherwise have to guess. For every frame of a camera flight this
repository writes the frame itself, the depth of every pixel, the normals, an object mask and the camera, all computed by
code and checked against known geometry. The model is left with the last pass only, and its output can be scored against exact
shape. That half is built and tested here. One local model has consumed it, in several runs that the [neural chapter](neural/README.md)
lists: the shape gate failed nineteen of twenty-one runs, and two passed it (the same settings, two seeds).

![The frame, depth, normals and ids at four frames of the city flight (the first 6 s miniature, `--flight mini`)](city/media/05-control-pack.jpg)

The city and an island run as 3D viewers in the browser, at
[comentor.github.io/masia-media-lab](https://comentor.github.io/masia-media-lab/). The city viewer plays the flight and shows
any frame as the city render draws it, with the same PNG hash in the same Chromium on the same GL. The island viewer draws the
seam meter on the terrain: the slope break across the join is p99 31.9 degrees per 100 m for a hard paste, 10.0 for a plain
crossfade and 10.9 for the weld, which keeps the terrain's texture where the crossfade blurs it. Its Flight camera plays a scripted
route over the miniature, and the same route writes an island control pack of the city's kind.

![The city viewer plays the flight from one home out to the whole city (recorded on the first 6 s miniature; the viewer now plays the 40 s zoom-out)](city/media/viewer-flight.webp)

Around that: a player in which every frame is a pure function of `t`, a film as one validated JSON spec that an agent edits
through typed tools, capped and logged generation, and gates that pass or fail a finished mp4.

## Where it comes from

Media engineering experiments by Eugene, made while building [Masia](https://masia.to), an AI family assistant that is in
closed beta. They grew out of an old interest in film and animation (years ago he took part in several short films). While
working on Masia, that interest turned into a fictional world with its own lore: animated stories, a procedural island and a
space city of spheres. Some of it went into the product. Masia's 4.5-minute story film was made with the private versions of
these tools. Eugene directed the work and AI coding agents wrote most of the code ([Authorship](#authorship)).

This repository is a set of experiments, not a finished creative application. The editor in it grew out of them and is one
practical way into the code, not the point of the repository.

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
<td>Scene 12's sphere city: a still from the private production engine, not a frame of the cut. The miniature in <a href="city/"><code>city/</code></a> shares its rules and numbers, not its code.</td>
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
| Exact geometry as control signals for a video model | Per frame of the city flight: the frame, 16-bit depth that decodes to metres, view-space normals, an id mask with a legend, and the camera, with depth and normals checked against the analytic sphere at two frames of the 6 s miniature flight and the ids against the camera's projection ([contact sheet](city/media/05-control-pack.jpg)). One local model family has consumed it (Wan 2.2 Fun Control through ComfyUI, the 5B and then the 14B pair, twenty-one runs on one machine, all on seed 1 but the last), and the shape gate failed nineteen of them and was passed twice, by one set of settings on two seeds. The 5B runs read 13 to 47 of 81 frames under the bar, the worst always at flight frame 119, in the middle of the flight where the model painted blobs over the spheres; drawing the geometry's edges as the control instead of its depth read best there (17 under, median 0.82). The 14B runs read 0 to 42 under, the worst frame at flight frame 63, 65, 110, 119 or 125, and what they changed most was how the frames look: the reference image decided it, not the prompt. One run (run 18, 3 under) has a blue sky where its reference has a black one, which an edge gate cannot see, so the shape gate is necessary and not sufficient. The two runs that pass (run 20: the same request with a reference from the middle of the flight, 0 under, worst frame 0.655 against a bar of 0.65; run 21: the same on a second seed, which is another city, 0 under, worst frame 0.680) passed with a reference chosen after run 18 failed, and by eye they have a dark hole where an opening should glow and brown dust through the dense middle. The control video, the ComfyUI workflow, the gate and the runs are in [`neural/`](neural/README.md#the-live-runs); from the second run on, the client ran end to end (upload, queue, poll, fetch of the 81 frames, encode, gate) The island has the same pack over a scripted flight, checked against its own terrain ([README](island/README.md#the-control-pack)); the island pack has not been fed to a model. | [`city/`](city/README.md#the-control-pack), [`island/`](island/README.md#the-control-pack), [`neural/`](neural/) |
| Compositing and camera movement | Layered scenes with painted plates, baked clips, live painters and per-frame occluders. The film's 12 scene harnesses are documented scene by scene; their code is private | [`examples/lore-film`](examples/lore-film/) |
| Structured editing that an agent can drive | A film as one validated JSON spec; 40 typed tools over a prompt box, scripts or MCP; dry runs and version checks | [`spec/`](spec/), [`tools/`](tools/), [`editor/`](editor/) |
| Generation and automatic evaluation of the output | Capped, resumable, logged generation: a dollar cap, a content-addressed cache and a call log (model outputs themselves do not reproduce); eight PASS/FAIL gates over a finished mp4 | [`gen/`](gen/), [`gates/`](gates/) |
| Scene engines a layer plays | Scenes 3 to 12 as engines with typed params and a frame that is a pure function of the params and `t`, each with the list of files it is made of: the home sphere (3 to 6), the island flight (7), the pickup drive (8, 9), the comic page that turns over (10), the brief in letter stones (11), the city (12). The 12-scene spec plays them as layers over each scene's still ([one frame of each](docs/media/scenes/)) | [`sphere/`](sphere/), [`island/`](island/), [`pickup/`](pickup/), [`comic-flip/`](comic-flip/), [`papyrus/`](papyrus/), [`city/`](city/) |
| Paired control data | The clean frame, depth, normals and object mask of each frame of the procedural worlds, as a sample set | [`dataset/`](dataset/) |
| Whether a model can be trusted to edit a film | Tasks typed into the editor's prompt box, scored against the spec afterwards | [`evals/`](evals/) |

Neural video generation has been explored only a little. Model-generated clips appear in four of the film's twelve scenes
(1, 4, 5 and 6). For slow motion, asking video models for it in the prompt was compared with interpolating normal-speed
clips; the final look is set by a code clock. The neural passes tried on the island were all rejected for the final film. [`gen/README.md`](gen/README.md) records the models,
the costs and what failed; its hosted-model adapter is tested against a fake `fetch` and has not been run live from this
repository (its local-worker adapter has, through ComfyUI, from the neural chapter). The [`neural/`](neural/) chapter is the next step, and it has been run live: a local Wan 2.2 Fun Control model restyling a city flight under depth or edge control, scored by a shape gate. The gate failed nineteen of twenty-one runs and was passed twice (the same settings, two seeds), and [the chapter](neural/README.md#the-live-runs) says where it fails, how narrowly it passed, which changes were tried and what is still unproven. This is the area most open for further work.

## What is public and what is not

| Part | Where it lives | State |
|---|---|---|
| Masia's production tools | Masia's private repository | Made the published film: the 12 scene harnesses, the studio tools over Postgres, the Blender island pipeline and 3.3 GB of island render data. The docs describe them and cite their private paths (`apps/...`, `tools/...`); none of that code is here. |
| The public packages | `spec`, `tools`, `player`, `export`, `gates`, `gen`, `island`, `city`, `sphere`, `pickup`, `comic-flip`, `papyrus`, `neural`, `dataset`, `evals` | New code written for this repository. It rebuilds the production ideas at a smaller scale, runs from a clone, and its tests run offline. `island` and `city` ship runnable miniatures and their 3D viewers, not the film-scale renders. |
| The experimental editor | [`editor/`](editor/) | A local page and an MCP server over the public packages. One film, one machine, no accounts, no undo. |
| Masia's private studio | Masia's private repository | Still runs its earlier copy of the tools. Moving it onto this core through a `FilmStore` adapter over its Postgres tables is planned; it does not run on it today. |

Every image and video here is a frame or an excerpt of the published film, a still from the production tools, a render made by
the code in this repository, or a screen recording of the editor or the city viewer.

## Run it

Node 22 or newer and pnpm 10.

```bash
pnpm i && pnpm dev                      # the editor on the lore film; footage streams from media.masia.to
pnpm dev --demo hello-film              # a 20.5 s procedural film with a voiceover, no network
pnpm dev --demo lore-short              # a 29 s procedural film
pnpm test                               # every package, offline: no network, API key or GPU (export and gates need ffmpeg, below)
```

The export, the gates and the city render need `ffmpeg` and `ffprobe` on `PATH` (with libx264). The export and the city render
also need Playwright's Chromium: `pnpm --filter @masia-media-lab/export exec playwright install chromium`, once.

```bash
pnpm film render examples/hello-film/hello-film.json --out examples/hello-film/out/hello-film.mp4 --loudness=-14
pnpm film render examples/city-flight/city-flight.json --out examples/city-flight/out/city-flight.mp4   # the city as a layer of a film
cd gates && pnpm gates check ../examples/hello-film/out/hello-film.mp4 && pnpm gates sound ../examples/hello-film/hello-film.json && cd ..

pnpm --filter @masia-media-lab/city dev        # the city viewer -> http://127.0.0.1:5180/
pnpm --filter @masia-media-lab/island dev      # the island viewer -> http://localhost:5180/ (same port: one at a time)
pnpm --filter @masia-media-lab/city render     # the 40 s seeded city flight, 1,200 frames -> city/out/ (add -- --flight mini for the 6 s one)
pnpm --filter @masia-media-lab/island demo     # the terrain weld and its seam meter -> island/out/
pnpm --filter @masia-media-lab/gen demo        # a capped, resumable generation run against a fake provider
pnpm neural:run -- --dry --out neural/out/dry  # a city flight's depth control video, a fake ComfyUI and the shape gate: the wiring, no model
```

CI runs the tests on Ubuntu (Node 22 and 24) and on Windows (all but the export, the gates and the browser tests of the city and island viewers, the control packs, the neural chapter and the site),
plus a secret scan.

## The editor

A prompt goes to a model together with 45 tools. Each tool is one pure operation on the spec (split a scene, reorder, retime,
park, place a frame, attach a character) and reports what it changed. Larger edits run as a dry run first and apply only with
that plan's hash. Every write checks the spec version, so a stale edit cannot overwrite a newer one. Films are read and written
through a `FilmStore` port; this repository ships a JSON-file store and an in-memory one. Most edits to the published film
were made the same way, by Claude Code calling the production studio tools over MCP while a person watched the preview.

The prompt box uses `ANTHROPIC_API_KEY` if it is set, or a signed-in `claude` CLI on `PATH`; the page header says which. Every
measured run went through the CLI. One recorded session of 3 prompts made 6 tool calls in 23.6 s and cost $0.124. The key path
has been tested only against a scripted client, never against the live API. More in [`editor/README.md`](editor/README.md).

The page is one screen in a dark and a light theme: the scenes, the preview over the timeline of the selected scene with its
keyframes lane, and an inspector of the scene's layers, artifacts, neural passes, camera and narration ([six frames at 1440 and
1024 px](docs/media/studio/)).

`spec` and `studio-tools` are built to be published to npm as `@masia-media-lab/spec` and `@masia-media-lab/studio-tools`. The
first release waits on a one-time npm setup ([`docs/releasing.md`](docs/releasing.md)); until then, use them from a clone
(see [`spec/`](spec/) and [`tools/`](tools/)). Pin exact versions: until 1.0 any minor release may change an op or a tool.

## Numbers

Measured by the code in this repository:

| | |
|---|---|
| Export | lore-short at 720p30, 882 frames in 15.5 s; a 5 s excerpt of the 12-scene spec at 1080p60 in 39.8 s (one machine, software canvas) |
| City | on the first 6 s miniature: three full renders, 0 of 180 frames different, and the four beat frames matched in two fresh browsers; on the 40 s flight: the six beat frames matched in two fresh browsers and two orders (6 of 6, one run), and the exact frames of the viewer matched the PNG hashes of the bake, 7 of 7 |
| Gates | the published cut passes all 8 in about 95 s |

Quoted from the production logs and harnesses of the published film (the code that made them is private):

| | |
|---|---|
| Film | 268.484 s, 12 scenes, 81 narration sentences; published in 3 languages (the spec here is the English cut) |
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

- The lore film's footage is streamed from an author-hosted URL (`media.masia.to`); the procedural demos need no network.
- The editor holds one film on one machine, has no undo, and runs tool calls one at a time. Making a scene longer plays on
  into the next scene's footage, which then plays twice.
- The island and the city are miniatures that share the production rules and numbers, not the production code or look. The
  island's seam weld (run R4c) was never made the default world. The film island in the island viewer is a 2.65 MB model
  baked by the private pipeline and downloaded from `media.masia.to`; this repository does not build it.
- Pixel identity of the city is claimed for software GL with the Chromium that Playwright 1.60 installs. CI checks five frames
  of it, the render against the viewer on the same runner; the full renders and `render:check` do not run there.
- Some scene-harness figures in [`examples/lore-film`](examples/lore-film/) are for the Ukrainian voice, whose cut is 12 s shorter.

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
