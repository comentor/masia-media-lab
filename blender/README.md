# blender: the island flight rendered in Blender Cycles, headless in a container

The final render of a 3D scene after its flight has changed. The three.js viewers stay what they are, the way to look at a scene and
to render it quickly; this package renders the same camera in Blender Cycles, the engine the film's scene 7 was rendered in. One
scene so far, the island: the film's own flight (900 frames, [`island/flights/film.json`](../island/flights/film.json)) over a model of
the whole film world, with the film's light and air. Scene 12's city was not a Blender render in the film (it is the private three.js
engine), so it has no scene here.

```bash
pnpm --filter @masia-media-lab/blender render -- --out out/island --only 60,165,270     # three frames, PNG
pnpm --filter @masia-media-lab/blender render -- --out out/island.mp4 --from 0 --to 89  # three seconds, mp4
pnpm --filter @masia-media-lab/blender render -- --out out/pack --pack --only 60,270,600 # a control pack of three frames
pnpm --filter @masia-media-lab/blender test                                              # the tests (the container ones: see below)
MML_BLENDER_DOCKER=1 pnpm --filter @masia-media-lab/blender test                         # with the container ones, building the image
```

The first run builds the image (710 MB; 3 minutes on the machine of the record below) and downloads the world model (52.8 MB, checked by its sha256); both
are kept for the next run.

## What it needs

- **Docker that runs Linux containers**: Docker Desktop on Windows or macOS, Docker Engine on Linux. Without it the command stops and
  says what is missing (no `docker` on the PATH, a daemon that does not answer, or one that runs Windows containers). Nothing else is
  installed on the host: Blender, its Python and ffmpeg are in the image.
- **The network, once**: the image pulls `ubuntu:24.04` (pinned by digest) and Blender 5.2.3 from download.blender.org (or, if it
  refuses, one of two mirrors), whose sha256 the build checks; the world model comes from `media.masia.to` (or from a folder, below).
- **Memory**: the container is held to `--cpus 6 --memory 6g` unless told otherwise; the island fits in that.
- **A GPU is optional**: `--gpu` renders with OptiX and passes `--gpus all` to Docker, which needs an NVIDIA GPU and the NVIDIA Container
  Toolkit. It has not been run from this repository; every figure below is CPU.

| option | default | |
|---|---|---|
| `--scene` | `island` | the only scene |
| `--path` | `island/flights/film.json` | a flight path of the scene, in the film world's frame (km): frames (`FlightFramesSchema` of [`spec`](../spec/README.md)) as they are, or flight keys (`FlightKeysSchema`, a recording) sampled at 30 fps with the lens of their first key that names one |
| `--out` | (required) | a folder of `frame_NNNN.png` (NNNN = the frame's index in the path) and `render.json`, or a file ending in `.mp4` (H.264, CRF 18, at the path's fps) |
| `--from` `--to`, `--only` | the whole path | a range, or a list such as `0,100,450` (PNG only) |
| `--size` | `1280x720` | the film was 1920x1080 |
| `--samples` | `64` | the film used 256 |
| `--gpu` | off | OptiX on an NVIDIA GPU |
| `--cpus` `--memory` | `6` `6g` | the container's limits; Blender's threads follow `--cpus` unless `--threads` is given |
| `--world` | the manifest's model | a local `.glb` instead of the one in `assets.json` |
| `--pack` | off | `--out` becomes a control pack (below): `beauty/`, `depth/`, `normals/`, `ids/`, `camera.json`, `manifest.json` |

## The flight path and its frame

A flight path is one camera, frame by frame, as JSON (`FlightFramesSchema` in [`spec`](../spec/README.md)):
`{ version: 1, scene, fps, frames: [{ t, eye, look, fovDeg, shiftY? }] }`.

For the island, `eye` and `look` are in the frame of the world model, which is glTF's:

- **axes**: +X east, +Y up, −Z north (right-handed);
- **units**: 1 = 1 km;
- **origin**: the origin of the film's world (the film's sea level is −0.012, before the curve below); the flight starts 6 km straight above it and flies north (−Z);
- **the Earth's curve is baked into the model**: every vertex is lowered by (x² + (n − 6.6)²) / (2 · 6371) km, n being north, so a path
  flown over the model needs no correction for it;
- **`fovDeg` is vertical**: 58.7155° is the film's 90° horizontal at 16:9; a frame of another shape keeps the vertical angle;
- **`shiftY`** is the lens shift as a share of the frame height, plus looking up: the film's −0.04 puts the horizon of a level camera at
  0.46 of the height from the top. Blender takes it as `shift_y` with the sensor fitted vertically; three.js as
  `camera.setViewOffset(W, H, 0, -shiftY * H, W, H)`.

`film.json` is the film's route `s7v4` sampled at its 900 frames (30 fps): straight north along x = 0, level, from 6 km up to 1.6 km
over 101 km. `test/film-path.test.ts` checks those facts, and that a point projects where Blender puts it
(`src/project.ts`, the same projection in TypeScript).

## The world model

`island-world.glb` (52,759,752 bytes, sha256 `a3e68e76…`, [`assets.json`](assets.json)) is the film's terrain rebuilt for this package
from the film's own height tiles, coarser than the film's: the near tile at 120 m with a colour texture of its land classes (south of
about 62 km) and of height and slope (north of it), the 80 km tile at 320 m and the 500 km tile at 1 km with vertex colours, the sea and
two lakes. Its objects are named `terrain_n`, `terrain_t1`, `terrain_t2`, `sea` and `lakes`, which is how the scene script picks a
material for each. Its elevation is Copernicus GLO-30 and USGS 3DEP, so it carries their attribution ([NOTICE](../NOTICE)).

It is not in git (the repository keeps files of about 1 MB or less). `pnpm assets:fetch`, at the root or in this package, puts every
file of `assets.json` in `.cache/assets/` and checks its size and sha256; a file that does not match is deleted and the command fails.
`MML_ASSETS_DIR=<folder>` reads the files from `<folder>/lab/<package>/<sha12>-<name>` instead of the network, which is the bucket's
layout; `MML_ASSETS_CACHE` moves the cache.

## Against the film

![Six frames of the flight: the published film on the left, this package's render on the right](media/film-vs-blender.jpg)

The same six moments of the flight (frames 60, 165, 270, 390, 450 and 600), the published film on the left (its 720p stream, the frame
matched to the flight by the picture, not by a timecode) and this package's render on the right
([record](records/2026-12-14.json)). **The composition is the film's**: the camera, the horizon at 0.46 of the height, the coast and
the islands of frame 60, the peaks of frames 165, 270 and 390 and the valleys of 450 and 600 stand where the film has them, because
the model is built from the film's own height data and the camera is the film's own. **The look is not**, and each difference has
one cause:

- **The sky.** The film's sky is a painted plate (stars, the Milky Way, aurora, the moon's disc) composited behind the land, and the
  land is lit by an HDR dome made from the same paintings. Neither is published: they were made from paintings, and the
  licence of the result is not clear. Here the land is lit by a smooth profile of that dome by elevation (numbers only, in
  `scene/island.json`), and the camera sees the same profile dimmed to the film's mean sky brightness: an even blue, no moon, no stars.
- **The ground.** The film's land is a library of materials by land class (grass, rock, snow, the gravel beach, forest floor), a
  forest of scattered trees, lakes painted from the class mask, and a valley mist; none of it is ported. The model carries a display
  colour per class, and the scene scales it by 0.3 (`land.albedo_scale`) to the film's land brightness before its grade. So the land
  is flat colour without texture or trees, the dark forest of frames 390 to 600 is missing, and so is the lake in the middle of
  frame 600 (the model has two lake meshes, not the class mask's lakes).
- **The sea.** The film's sea carries ice floes (frames 60 and 165) and its own shader; here it is dark glossy water, and the moon's
  reflection is one hard streak.
- **The effects**: the volcano's glow and steam (frame 390), the fog (frame 450), the sparks and the flecks over the land:
  none.
- **The relief.** The model's grids are coarser than the film's data (120 m, 320 m and 1 km against 30 m, 80 m and 500 m), so near
  ridges are softer (frames 390 and 450).
- **The post.** The film relit and graded its frames (the land's gamma 0.86 among others), and the published cut is darker again; here
  the PNG is the render.
- **The settings**: 64 samples at 1280x720 on the CPU, against the film's 256 at 1920x1080 on an NVIDIA GPU with OptiX.

## Time

On the record's machine (AMD Ryzen 9 7900, Docker Desktop on WSL2, the container held to 6 CPUs and 6 GB, other programs running),
a 1280x720 frame at 64 samples on the CPU takes 27 to 34 s, 30.5 s on average over the six frames of the sheet, after 5 s to load
the scene once; the container stayed under about 2.7 GiB. **The whole flight, 900 frames, would take about 7.6 hours** at that rate; it
was not rendered, and frames along the flight differ. The film's own render, 256 samples at 1920x1080 on an NVIDIA GPU with OptiX, took
88.4 s a frame, 23 hours for the 900. Building the image takes about 3 minutes, once.

## Flying the same file in three.js

The model and the path need no conversion for three.js: `GLTFLoader` loads `island-world.glb` as it is (no Draco, no extensions; 946,239
vertices in five meshes), in km with +Y up. The far tiles colour by vertex, so their material needs `vertexColors: true`
(GLTFLoader sets it when a primitive has `COLOR_0`); the near tile has a texture. The camera is a `PerspectiveCamera` with `fov = fovDeg`
(vertical, as three.js takes it), placed at `eye` and `lookAt(look)`, near and far at 0.02 and 700 (km), and the shift by
`setViewOffset` as above. Light, air and sky are Blender's here; a three.js scene draws its own. The island package's
[World explorer](../island/README.md#the-world-explorer) does exactly this, with a port of `scene/island.json`'s moon, fill, sky and air,
and records flight keys in km that `--path` takes as they are: one recording from it, 5 keys over 4.57 s, rendered here with
`--path <file> --only 0,120 --size 960x540 --samples 16` (6.7 s a frame after 4.9 s of setup). The miniature's viewer still flies
the miniature, and its film-island button loads a smaller model of the near window, centred its own way.

## The control pack

`--pack` writes the city's control pack ([`city`](../city/README.md), the same files, encodings and `manifest.json`, built by the city's
own code) out of the same Cycles render, so neural's `readControlPack` and the gates' `readPack` take it unchanged: `beauty/fNNNN.png`
is the Cycles frame; `depth/` is the Z pass in metres along the view axis, log-coded between `camera.json`'s near and far; `normals/` is
the Normal pass turned from Blender's world into view space with the city's signs (+X right, +Y up, +Z toward the camera); `ids/` is the
object index pass, palette index = id, with the legend of `scene/island.json` (0 sky, 1 sea, 2 lake, 3 land: the three terrain tiles are
one id); `camera.json` is built from the flight path, not read back from Blender, and the run stops if Blender's camera differs from it
(eye over 5 cm, an axis over 1e-5, the angle, shift or clip planes); `manifest.json` lists every file with its sha256 and the content
hash, plus the world model, the path and `island.json` with theirs (`render.json`, Blender's own log of the run, sits beside them,
unlisted). It differs from the three.js pack in four ways: the film's lens shift puts the principal point at (W/2, 0.46 H), which
`camera.json` says in `intrinsics.principalPointPx` and `convention.projection`, while the city's `project` / `unproject` assume the
centre and would be 0.04 H off; depth and id come from each pixel's first Cycles sample, which lands anywhere in the 1.5 px filter
footprint, and the normal is the average of the samples, where three.js draws all three at the pixel centre without antialiasing (so the
ids stay whole numbers here too, and edges fall on either side of a pixel); near and far are the camera's clip planes, 20 m and 700 km
on every frame, so one code is 1.6e-4 of the depth (the city moves its near with each frame); and a pack holds one lens, refused
otherwise. Checked on frames 60, 270 and 600 of `film.json` at 1280x720 ([record](records/pack-2026-12-14.json)): at four pixels a frame
(the centre, the pixel under the view axis, two on near land) the decoded depth lies within the model's depths under the footprint
(`src/pack-check.ts`: rays from `camera.json` alone into the model's 1,882,862 triangles), within 8.5e-5 of the depth through the
pixel's centre (about half a code), and the sky pixel under the axis is sky in both; no code sits at the far plane (the farthest is 241
km), no sky pixel has a depth, and the mean normal of the land points up and toward the camera (0.04, 0.91, 0.21 on frame 60), of the
sea straight up. Rendered a second time, the pack came out the same 13 files byte for byte, so the same content hash (the frames carry
no PNG text for that: Blender's stamp holds the date and render times). Not checked: any model on the pack (neither the neural bench nor
an adapter was run, locally or paid), the depth of the sea beyond its surface (the Z pass holds the water's surface), other pixels and
frames than these, the GPU path, and the same bytes on another machine or image build.

![Frames 60, 270 and 600 of the film's flight as a pack: beauty, depth, normals and ids](media/pack-sheet.jpg)

The depth column is stretched per tile to the codes the frame holds (near light, far dark, no geometry black); the normals are shown as
stored, (n + 1) / 2, so a surface facing up is green and one facing the camera bluer.

## What the tests prove

- `test/render.test.ts`, the container proof: Blender renders a synthetic world (a grey ground named like the island's tiles and a green
  emissive cube) through `scene/island.py` for two frames of a flight path, one with the film's lens shift and one turned and tilted, and
  the cube's centroid lands within 1.5 px of where `src/project.ts` projects it. So the frame of the contract, the vertical field of view
  and the sign of `shiftY` are the same in Blender as in TypeScript. Where it runs is below.
- `test/film-path.test.ts`: `island/flights/film.json` passes the schema and is the film's flight (900 frames at 30 fps, the start
  and end eyes, 90° horizontal, the shift, level), and the horizon of the first frame projects at 0.46 of the height.
- `test/assets.test.ts`, offline: the manifest passes its schema, which ties each URL to its package and the first 12 characters of
  its sha256; a file is fetched from a local bucket folder and then from the cache; a file whose hash does not match is refused and
  leaves nothing behind; a damaged cache file is replaced; a missing file and a 404 fail with the file's name.
- `test/render.test.ts`, the same container proof with `--pack`: a ground and a box of lake rendered for two frames; at three pixels the
  id is the box's or the ground's, the normal is the face's turned into view space (within 0.01), and the depth decodes within the
  model's depths under the pixel's filter footprint (`src/pack-check.ts`, from the triangles and `camera.json`); neural's
  `readControlPack` reads the pack; no code is at the far plane. In both container tests the PNG frames carry no text (Blender's stamp of
  the date and render times), which would make the same render different bytes.
- `test/pack.test.ts`, offline: Cycles' raw passes made up from a scene whose depth and normals are known, turned into a pack, read by
  neural's `readControlPack` and the gates' `readPack` / `packTruth` as they are; every pixel's depth within half a code, normal within
  1e-4 and id exact; a point lands where `src/project.ts` puts it through `camera.json`'s matrix and shifted principal point; the
  manifest's keys and order are the city's; a Blender camera 1 m off the path, an id where the depth says sky, two lenses in one pack
  and `--pack` with an mp4 are refused.
- `test/cli.test.ts`: the options, their refusals and the frame selection, the `docker run` arguments (limits, mounts, GPU), and a
  failed `docker build` reported with the build's own reason (from the lines of a build that failed in CI: `curl: (22) … 403`).

### Where the two container tests run

They run in `test/render.test.ts` only when asked for or when the image is already built on the machine:

- **Asked for**: `MML_BLENDER_DOCKER=1 pnpm --filter @masia-media-lab/blender test`. Then they must run: with no Docker, or a build of the
  image that fails, they fail, and the error carries the reason (Docker's own words, or the lines of the build that say what went
  wrong, such as curl's HTTP error), not just an exit code. The first run builds the image, which downloads Blender (~385 MB).
- **The image is here**: on a machine where `masia-media-lab-blender:<version>-<hash of the Dockerfile>` exists (after a render or
  an asked-for run), a plain `pnpm test` runs them too. A changed Dockerfile is a new tag, so they skip again until it is built.
- **Skipped** everywhere else, listed as skipped with the reason in the test's name ("Docker is not installed …", "the image … is not
  built here and MML_BLENDER_DOCKER is not set …"). That is CI's default jobs: the Ubuntu runners (Node 22 and 24) and Windows.
  A public CI must not download ~385 MB of Blender on every push from a host that can refuse it (one run got HTTP 403).
- **On a runner**: the workflow "Blender render" (`.github/workflows/blender.yml`), started by hand only (`workflow_dispatch`, never on
  push), builds the image and runs this package's tests with `MML_BLENDER_DOCKER=1`. GitHub starts a manual workflow only once it is
  on the default branch.

Every other test of the package (the flight path's schema, the camera maths, the pack from made-up passes and its manifest, the
arguments, the asset manifest and its hash checks) needs neither Docker nor the network and runs in every CI job.

The Dockerfile tries download.blender.org and then two mirrors of it, each with retries; the sha256 is checked whichever answered.

## Files

| path | what |
|---|---|
| `Dockerfile` | Ubuntu 24.04 (by digest), Blender 5.2.3 for Linux x64 (by sha256), ffmpeg; the scene scripts are mounted, not baked in |
| `scene/island.py`, `scene/island.json` | the island scene: imports the world model, gives each object its material, the air, the sky, the moon and the fill, the camera from the flight path, the render settings; every number in `island.json` says where it comes from |
| `src/render.ts`, `src/cli.ts` | the command: checks the path and Docker, fetches the world, builds the image if it is missing, runs Blender in a container with the limits, and encodes the mp4 in the same image |
| `src/docker.ts` | what Docker is there, the image tag (Blender version and a hash of the Dockerfile), the `docker run` arguments |
| `src/assets.ts`, `src/assets-cli.ts`, `assets.json` | the manifest of large files, its schema, the fetch with the sha256 check and the cache |
| `src/project.ts` | the flight-path camera as a pinhole in TypeScript, for the tests |
| `src/pack.ts` | the control pack from Cycles' passes: depth to metres, the normal to view space, the ids, `camera.json` from the path checked against Blender's camera; the quantiser, PNG encoders and both JSON files are the city's (`@masia-media-lab/city`) |
| `src/pack-check.ts` | a pack's depth against the world model's own triangles, by a ray built from `camera.json` alone (`pnpm pack:check -- --pack <dir> --world <glb> [--pixel x,y]`) |
| `media/`, `records/` | the comparison sheet and the pack sheet, and the records of the renders they show |

## Not done

- **The whole flight has not been rendered** from this package: six frames, and the estimate above.
- **Determinism is checked on one machine only:** the pack's three frames rendered twice in one image gave the same bytes (above).
  The image pins Ubuntu by digest and Blender by sha256 but not the Ubuntu packages, so two builds can differ; no other machine or
  build was compared.
- **The GPU path has not been run** (`--gpu`); nor the image on an ARM machine (the Blender build is x64 only).
- **The film's look** (the list above): its painted sky, land materials, forest, ice, effects and post are not here.
- **The three.js island engine layer does not fly this model**: it flies the miniature in metres. The
  [World explorer](../island/README.md#the-world-explorer) flies `film.json` over it in a page, but a film's "Render scene" does not
  use that page; a path saved from it goes to the layer's Blender viewer.
- **The city (scene 12)** has no Blender scene: the film did not render it in Blender.
- **No model has been run on a pack from here** (the list under [The control pack](#the-control-pack)).
