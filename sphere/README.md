# @masia-media-lab/sphere

The home sphere with its 2 × 2 nest and the capsule sphere it ejects, as one model with one opening function, a swappable baked
skin and a deterministic headless render. The film draws scenes 3 to 6 with it: the approach ("Bam"), the nest opening and the
capsule leaving it in ×10 slow motion ("The button"), the capsule falling as a fireball and rolling in the snow ("Missing
pieces", "Signal lost").

## Viewer

`pnpm --filter @masia-media-lab/sphere dev` → http://127.0.0.1:5181/ (`--port <n>` for another port, `--no-open` to keep the browser closed)

![The viewer in free mode: the nest open, the capsule on its rails, the hatch lifted](media/viewer.jpg)

Free mode orbits with the mouse; the sliders move `open`, `eject`, `hatch`, `roll`, `rollAxis`, `heat` and `charge`, and the
skin switch swaps the atlas without rebuilding anything. A slider of a timed knob stops that knob's ramp, so the pose holds;
**Reset scene** brings back the scene's own knobs. The **Second sphere** and **Own nest** boxes add a second home sphere and
rebuild the scene; its sliders (distance, around, above, scale, spin, its petals) move it without a rebuild. **Scene camera** plays the scene with its own camera, and **Exact frame**
draws layer second t on a fixed-size renderer with the render's settings and shows the PNG's sha256 (`pnpm build:viewer`
writes a static copy into `dist/viewer/`).

## The four scenes

| s03 "Bam", t = 25 s | s04 "The button", t = 9.5 s |
|---|---|
| ![Scene 3](media/s03.jpg) | ![Scene 4](media/s04.jpg) |
| **s05 "Missing pieces", t = 6 s** | **s06 "Signal lost", t = 12 s** |
| ![Scene 5](media/s05.jpg) | ![Scene 6](media/s06.jpg) |

`FILM_SCENES` in `src/params.ts` holds what each scene changes against the defaults. In scene 3 the camera flies in at a steady
speed from 5 km to 160 m over the whole scene (`camDistFrom`, `camDist`, `camMoveS`, `camMoveEase: 'linear'`) with the nest shut.
In scene 4 the camera stands at `camAz` -28 and 52 m, so the home sphere sits left with the nest on its right; the petals open
from second 1 to 4 (`openS`), the capsule starts up its rails at 2.5 (`ejectAtS`) and flies 45 m along the rim (`releaseM`). Scenes
3 and 4 are matched to the public cut (§ Film and engine). In scene 5 the capsule alone burns (`heat: 1`) and rolls at 2.4 rad/s
(`rollRate`); in scene 6 it rolls slowly and cools (`heat: 0`). Each frame above:

```
pnpm --filter @masia-media-lab/sphere render -- --scene s05 --only 6 --seconds --size 960x540 --params '{"bg":"#0b0f1a"}'
```

## Film and engine

`pnpm --filter @masia-media-lab/sphere film-sheet -- --cut <cut.mp4> --ffmpeg <ffmpeg>` writes both sheets into `media/`.

![Scene 3: the cut over the engine at 2, 8, 14, 20 and 24.8 s](media/film-vs-engine-s03.jpg)

![Scene 4: the cut over the engine at 2.5, 6, 9.5, 12 and 16 s](media/film-vs-engine-s04.jpg)

The top row of each sheet is the public English cut (`https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4`,
1080p, scaled to 384 × 216). The bottom row is the engine at the same layer seconds with the scene's own params on a dark
background. Where a scene starts in the cut is the sum of the scenes before it in `spec/examples/lore-12.json` (s03 from 28.02 s,
s04 from 53.86 s). `--params JSON` puts knobs over the engine row, for example `'{"second":true}'`.

What the two rows agree on:

- **Scene 3:** one tiled sphere comes in from far away. It is a dot for the first half of the scene, starts to grow at about 14 s,
  and fills about a third of the frame height at 24.8 s (radius about 0.15 H in the cut and 0.16 H in the engine, read off the sheet). The capsule is not
  seen; the nest stays shut.
- **Scene 4:** two spheres, the home sphere and the capsule. The home sphere stands left at about 0.4 H radius with the nest on
  its right. The petals are half open at 2.5 s; the capsule is in the nest's mouth at 6 s, out beside the home sphere at 9.5 s,
  and gone by 16 s.

What the engine does not draw, or draws differently:

- **Backdrop.** The cut's painted sky (the galaxy, the clouds of stars, the planet behind the sphere, the ringed body and the sign
  in scene 3) is not this layer's: other layers of the film draw the sky and the stars.
- **Scene 3 path.** In the cut the sphere drifts across the frame, from the upper right to the left of centre. The engine keeps
  it at the centre, because the camera looks at the subject; no knob moves the subject off the centre of the frame.
- **Scene 4 framing.** The cut's home sphere is a little further left and higher (centre at about x 0.30 against 0.39).
- **Capsule flight.** In the cut the capsule moves slowly on the rails, then fast: still in frame at 12 s (at about x 0.72), gone by about
  14 s. The engine's one smootherstep ramp moves it evenly, so it reaches the frame's edge at 12 s, about 1.5 s early.
- **Rails.** The cut's capsule leaves along a curved arm. The engine has two straight telescoping rails.
- **Inside the nest.** From about 11 s the cut shows a raccoon looking out of the nest, and a glowing ring in it. The engine
  has an empty cradle.
- **Light.** The cut's sphere is lit from the front with a soft rim; the engine has a key light from the upper left and a dark
  side.
- **Second home sphere.** The cut has none in scenes 3 and 4. The engine can draw one (§ Second sphere); the film's params leave
  it off.

## Second sphere

![Scene 4 at 2.5 s with the second sphere on](media/second-sphere.jpg)

A second home sphere: the same model and skin, its own nest with four petals, rails and cradle (no capsule in it), or a whole
skin without a nest. It stands still where its knobs put it. The frame above is scene 4 at 2.5 s with `second: true` and the
placement defaults; it is not in the film. `pnpm --filter @masia-media-lab/sphere render -- --scene s04 --only 2.5 --seconds
--size 960x540 --params '{"bg":"#0b0f1a","second":true}'` draws it, and the viewer's **Second sphere** box turns it on live.

| knob | default | what |
|---|---|---|
| `second` | `false` | draw it |
| `secondDist` | 160 | metres from the home sphere's centre |
| `secondAz` | 119 | degrees around the home sphere's axis, 0 straight out of the nest |
| `secondEl` | -7 | degrees above the home sphere's equator |
| `secondScale` | 1 | size against the home sphere |
| `secondSpin` | -50 | rotation phase about its own axis, degrees |
| `secondNest` | `true` | its own nest; off: a whole skin |
| `secondOpen` | 0 | its petals, held (no ramp) |

The placement defaults put it behind the home sphere and right of it in the cameras of scenes 3 and 4. It never moves the home
sphere or the capsule: with `second` off the scene is built and posed as before, and with it on the home sphere and the capsule
keep their poses. In the control pack its parts have ids of their own (7 to 10), so a mask tells the two home spheres apart.
`second`, `secondNest`, `subject`, `tone` and `seed` decide what is built (`BUILD_KNOBS`); `sameBuild(a, b)` says whether a rig
can draw new params by `apply` alone.

## The lore-12 patch

`lore-12.patch.json` holds the sphere layer's params for scenes 3 and 4: `FILM_SCENES.s03` and `.s04`, nothing else.
`pnpm --filter @masia-media-lab/sphere lore-patch` writes it from `FILM_SCENES`, and `-- --check` fails when it is stale. To put it
in the film spec, from the root of the repository (the path is read from the folder the command is run in):

```
pnpm --filter @masia-media-lab/sphere lore-patch -- --apply spec/examples/lore-12.json
```

`spec/examples/lore-12.json` carries it: its builder (`pnpm --filter @masia-media-lab/spec gen:lore-12`) reads `FILM_SCENES` too,
and gives the same bytes as the patch.

This replaces the `params` of the layer with id `sphere` (generator `sphere`) in s03 and s04 and leaves the rest of the file
byte for byte as it was, including its indent and its `\u` escapes. It stops if a scene or the layer is missing or draws
another generator. With `--second` it also sets `second: true` in both scenes.

## Contact sheet

![Both bodies, four phases of opening, two skins](media/sheet.jpg)

Rows: the home sphere with the capsule in its nest (film skin, contrast skin), then the capsule alone (film skin, contrast
skin). Columns: `open` 0, 0.5, 1, then `open` 1 with `eject` 0.5 (the capsule at the end of its rails); for the capsule, `hatch`
0, 0.33, 0.67, 1. `pnpm --filter @masia-media-lab/sphere sheet -- --out <dir>` writes it (1024 × 866 px).

## The model

- **Home sphere:** 33.02 m across (the city's home, `K0_DIAMETER_M` of `@masia-media-lab/city`), a skin of 32 × 20 scutes,
  0.2 m thick.
- **Nest:** the 2 × 2 scutes on the equator facing +Z. Four petals hinge on the nest's outer edges as a pinwheel and swing out
  110°; under them a well, a cradle ring and two telescoping rails on the back diagonals. A lit seam outlines the shut nest.
- **Capsule:** 5 m across, 16 × 10 scutes (one tile of the skin atlas, where the home sphere wears 2 × 2), amber seams, a top
  hatch and a bottom hatch, each a cap the area of one equator scute.
- **One opening function:** `mechanism(open, eject, hatch)` in `src/pose.ts`. `open` turns all four petals by the same angle;
  `eject` 0 → 0.5 runs the rails 5 m out past the skin, 0.5 → 1 frees the capsule along the rim (`releaseM`, 33.8 m by default:
  16.6 m/s × 2.03 s). Time only decides the three numbers: each timed knob holds its start value until its world second
  (`openAtS`, `ejectAtS`, `hatchAtS`) and then eases to 1 over `openS` / `ejectS` / `hatchS` (smootherstep). A start of -1
  holds the knob at its start value.
- **Two paths for the nest and the capsule:** a layer that sets none of these knobs gets the defaults: the timings the package
  first drew scene 4 with (petals from world second 0.1 over 0.5, the capsule from 0.65 over 1.2, the top hatch shut). Its
  geometry hashes and frames are the same as before the hatch timing and the second sphere existed (a test pins them). A layer
  that sets them is moved by its own values.
- **Time:** `poseAt(params, t)` is a pure function. World seconds are `(t + timeOffsetMs / 1000) / slowmo`, so `slowmo: 10`
  (the default) plays the opening ten times slower.
- **What builds and what poses:** `buildSphere(params)` reads only `subject`, `tone`, `seed`, `second` and `secondNest`; every other knob is set per
  frame by `rig.apply(pose)` as a matrix or a material value. The vertex buffers are the same at every pose and every skin, and
  `rig.geometryHash()` (vertex buffers and world matrices) is how the tests tell geometry from skin.

## Knobs

`sphereParamsSchema` (zod) in `src/params.ts` is the only home of every knob, its range, its default and its doc; values are
numbers, strings or booleans, as `Layer.params` wants. `patchProblems(patch)` checks a patch without filling it (what a
`studio_engine_params_set` call applies), `knobDefs()` gives the generator table read off the JSON Schema, and
`sphereParamsJsonSchema` is the schema itself. The main knobs: `subject` (`city` | `capsule` | `both`), `open`, `eject`, `hatch`
(0…1), `roll` and `rollRate` (rad, rad per world second) about `rollAxis`, `skin` (artifact id), `tone` (`uniform` | `patina`),
`seed`, `heat`, `charge`, the second sphere (§ Second sphere), the camera (`camTarget`, `camDist`, `camAz`, `camEl`, `camFov`, a
move from `camDistFrom` over `camMoveS` that eases in log distance or, with `camMoveEase: 'linear'`, in distance), `slowmo`, `bg`.

Every knob also carries an editor title, a group and, where it has one, a unit, as zod metadata, so the JSON Schema an editor
reads has them (`SPHERE_GROUPS`, in the order the schema lists them: What is drawn, Nest and capsule, Capsule, Skin, Second
sphere, Camera, Time); a test holds the groups to the schema. The group **Nest and capsule** is Petals open, Open at, Open over,
Eject, Eject at, Eject over, Release distance, Hatch, Hatch at, Hatch over. A hand edit of `open`, `eject` or `hatch` also
writes that knob's start as -1, otherwise the ramp takes the knob to 1 anyway: the knob's metadata says so (`alsoSet`, read by
`alsoSetOf`), and the viewer's sliders and the editor's inspector both write it.

## Re-baking a skin

```
pnpm --filter @masia-media-lab/sphere bake:skin -- --texture <png|jpg> --out <dir>
```

`bakeSkin` lays the picture on the scutes by the model's own unwrap: it takes the picture's centred 2:1 window (around the body
: pole to pole), stretches it over the square 16 × 10 atlas, and gives every cell a seam groove, a bevel lit from the upper left
and a tone of its own (`--seed`, `--jitter`). `--as-atlas` only resamples a picture that already is an atlas. The command
writes the image and adds or updates its entry in `artifacts.json` (`sha256`, `bytes`, `src` relative to the film file); a
layer then names it with `params.skin`. Same picture and options, same bytes.

Two skins ship: `skin-film` (`skins/film.jpg`, 500 046 bytes, resampled from the public
`https://media.masia.to/review/2026-11-29-film-sphere-bake-2k/sphere-plate-uniform-albedo-1k.png`) and `skin-contrast`
(`skins/contrast.jpg`, 290 067 bytes, baked from `skins/src/contrast-source.png`, which `pnpm skin:contrast-source` draws),
there to show a skin swap.

## Render

```
pnpm --filter @masia-media-lab/sphere render -- --scene s04            every frame of scene 4 at 30 fps, 1280x720, into out/
pnpm --filter @masia-media-lab/sphere render -- --check                the same seconds twice in fresh browsers, reverse order
```

Playwright's Chromium draws on software GL (SwiftShader) with the page clock installed and paused; `out/diag.json` gets the
params, the GL string and the sha256 of every frame. One run on one Mac (SwiftShader): `--check --size 640x360`
found 6 frames of scene 4 identical across two browsers and two orders, and 90 frames of scene 4 at 1280 × 720 took a median of
44 ms each, with no read of `Math.random` on any of them.

## Control pack

`pnpm --filter @masia-media-lab/sphere control -- --scene 4 --frames 16 --size 256x144 --out <dir>` (scene 3, 4, 5 or 6)

![Scene 4, frames 0, 77, 192 and 346: beauty, depth, normals and part ids](media/control-sheet.jpg)

Rows are beauty, depth, normals and ids; columns are frames 0, 77, 192 and 346 of scene 4. In those frames the nest is shut (its petals carry the yellow hatch id), half open with the capsule (orange) inside, open with the capsule on its rails, and finally the capsule is let go and off to the right.

This is the city's control pack (see the city README, § The control pack) made for a film scene of the sphere. The same harness writes it (`@masia-media-lab/city/control-run`), with the same files, encodings and manifest. Per frame it writes:

- `beauty/`;
- `depth/`: 16-bit, in metres, log-encoded between that frame's near and far;
- `normals/`: 16-bit, view space;
- `ids/`: 8-bit indexed; the palette index is the id.

Once per pack it writes `camera.json` (the intrinsics, plus `worldToCamera`, eye, target, near and far for each frame) and `manifest.json` (every file with its sha256, plus a content hash). Frame i is layer second i / fps, so beauty is `pnpm render`'s frame byte for byte.

The other options are:

- `--frames F`: F frames spread over the scene, first and last included;
- `--frames F --from N --stride S`;
- `--frames a..b`;
- `--only i,j,…`;
- `--fps`, `--params JSON`, `--seed`;
- `--contact sheet.jpg`: this sheet;
- `--gpu`.

| id | name | parts |
|---|---|---|
| 0 | `sky` | nothing solid: the background, and the capsule's halo (additive, no depth) |
| 1 | `home-shell` | the home sphere's skin |
| 2 | `home-hatch` | the four nest petals: outer skin, underside, hinge pin |
| 3 | `home-nest` | the hole's cut edge, the well, the cradle ring, the glow, the lit seam of the shut nest |
| 4 | `home-rails` | the rail sleeves, both knees, the sled |
| 5 | `capsule-shell` | the capsule's skin, seams and inner face, its bottom hatch, the hatches' cut edges |
| 6 | `capsule-hatch` | the capsule's top hatch, both faces |
| 7 | `second-shell` | the second sphere's skin (`second` on) |
| 8 | `second-hatch` | the second sphere's four petals |
| 9 | `second-nest` | inside the second sphere's nest |
| 10 | `second-rails` | the second sphere's rails, folded |

`BODY_IDS` (`@masia-media-lab/sphere/control-ids`) groups these ids by sphere: the home sphere is 1 to 4, the capsule is 5 and 6, and the second sphere is 7 to 10. The second sphere's ids come after the others, so a pack without it keeps the ids it had (the palette of `ids/` grows, so their bytes change). `manifest.bodies` repeats the grouping with each body's radius and centre: the home sphere sits at the origin, the capsule sits at `poseAt(params, t).ball.centre`, and the second sphere, when it is on, at `secondPlacement(params)`. Every mesh the model draws has exactly one id or is listed as not solid. If a new mesh is neither, the pack stops instead of dropping it.

`sample-control/` is the pack that command writes: 16 frames of scene 4 at 256 × 144, 65 files and the manifest, 1 674 531 bytes, content hash `23051a1f…` (given in full in its `manifest.json`). That is more than the 1.5 MB planned for it. The encodings are the city's byte for byte, and at this size the 16-bit normals alone take 0.82 MB. `--frames 14` or `--size 192x108` would fit the budget.

`test/control-pack.test.ts` writes its packs with the command itself and reads them back from disk. The numbers below come from one run on one Mac (SwiftShader).

- Two runs give the same bytes.
- Another skin changes every beauty frame and leaves depth, normals, ids and the camera unchanged.
- Beauty equals the render's frame.
- The capsule mask is empty in all 11 frames where `open` = 0 (scene 4 with the capsule held in its cradle). Its first pixels appear at `open` 0.036, it is non-empty from 0.05 on, and it grows as the petals part. Through the eject, it is in the mask while the capsule's centre is in the picture, and it leaves once the capsule's disc has left.
- Reprojection: each frame k of scene 3 (frames 690–693 at 512 × 288, the camera flying in) is carried into k+1 through its depth and both cameras. On static parts the median relative depth error is 4.5e‑4, 98.2–99.2 % of pixels fall within 0.5 %, and 99.7 % land on the same id. The bounds are 2e‑3, 90 % and 98 %. As a negative control, holding the camera still raises the median to 9.1e‑3–9.3e‑3, with no pixel within 0.5 %.
- With the second sphere on (scene 4, frame 75), 1 217 pixels carry its ids and 10 857 the home sphere's; the 16 frames of the sample carry none of its ids.
- Static parts are found by comparing world matrices in node, so the opening petals are excluded, and they do not reproject.
- The sphere's pack and a city pack written by the city's own command pass one contract check (`test/pack-contract.ts`). It covers:
  - files and their hashes;
  - the encodings;
  - rigid cameras;
  - no depth and no normal on the sky;
  - a depth within near..far on every solid pixel;
  - unit normals within 3 codes;
  - zero blended pixels.

## Tests

`pnpm --filter @masia-media-lab/sphere test`: 83 tests in 10 files, all passing in one run on that Mac (the control pack's claims are listed above). They check that the
schema refuses `open: 2` and names the knob; that at `open = 0` every petal lies on the skin and touches both neighbours, and at
`open = 1` neighbouring petals stand more than a metre apart and nothing blocks the capsule's way out; that `poseAt` reads no
clock and no `Math.random`; that the same second gives the same PNG bytes in one browser and in a fresh one; that a skin swap
changes the frame and leaves the geometry hash as it was; that `bake:skin` records the sha256 and size of what it writes; and
that the viewer's exact-frame hash equals the render's; and that the film world draws the render's bytes for the same params,
skin and seconds. For the nest and the capsule they check both paths: with no params the pose follows the film timings and
equals the pose with those timings written out, the geometry hashes equal the ones taken before this change (and so does
scene 3's old params), and the second sphere off changes nothing wherever its knobs stand; with params set, the petals, the
capsule, the release distance and the top hatch follow the layer's own starts and durations. The second sphere is built only
when on, stands at its placement, and every part of it has an id of its own. Every knob has a title and a group, and
`lore-12.patch.json` is what `FILM_SCENES` gives. The browser tests skip without a Chromium unless `MML_REQUIRE_RENDER` is
set.

## In a film

`@masia-media-lab/sphere/world` is the entry a player loads lazily for a layer with `generator: "sphere"`:
`sphereWorld.shot(params, skin, width, height)` parses the layer's flat `params` (a bad knob throws), builds the stage once, and
its `frame(layerS)` draws on one shared renderer with the render's settings and returns the canvas. The player resolves the
`src` of the artifact `params.skin` names against the film file and hands the image in (`loadSkinImage(url)` does it). The same
module re-exports `sphereParamsSchema`, `knobDefs`, `patchProblems` and `SPHERE_GROUPS` for an editor.

## Artifacts

`artifacts.json` is the scene's list (the film spec's `Artifact`): the engine (`kind: "engine"`, generator `sphere`) and the two
skins. Every `src` is relative to `spec/examples/lore-12.json`.

## Not done / known gaps

- No GLB export: the model is built from code, so the geometry and the knobs stay one thing.
- The fall and the snow of scenes 5 and 6 (the trajectory, the ground, the trail) belong to other layers; this layer poses the
  capsule and its glow.
- The film's cut of scenes 3 to 6 was made from frames of another engine and a video model. The timings and cameras of scenes 3
  and 4 in `FILM_SCENES` are matched to it by eye (§ Film and engine); those of scenes 5 and 6 are this package's. The durations
  are the scenes' own.
