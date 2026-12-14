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
**Reset scene** brings back the scene's own knobs. **Scene camera** plays the scene with its own camera, and **Exact frame**
draws layer second t on a fixed-size renderer with the render's settings and shows the PNG's sha256 (`pnpm build:viewer`
writes a static copy into `dist/viewer/`).

## The four scenes

| s03 "Bam", t = 22 s | s04 "The button", t = 9.5 s |
|---|---|
| ![Scene 3](media/s03.jpg) | ![Scene 4](media/s04.jpg) |
| **s05 "Missing pieces", t = 6 s** | **s06 "Signal lost", t = 12 s** |
| ![Scene 5](media/s05.jpg) | ![Scene 6](media/s06.jpg) |

Scene 4 is the defaults of the schema; `FILM_SCENES` in `src/params.ts` holds what scenes 3, 5 and 6 change: in scene 3 the camera
moves in from 900 m to 75 m (`camDistFrom`, `camDist`, `camMoveS`) with the nest shut; in scene 5 the capsule alone burns
(`heat: 1`) and rolls at 2.4 rad/s (`rollRate`); in scene 6 it rolls slowly and cools (`heat: 0`). Each frame above:

```
pnpm --filter @masia-media-lab/sphere render -- --scene s05 --only 6 --seconds --size 960x540 --params '{"bg":"#0b0f1a"}'
```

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
  (`openAtS`, `ejectAtS`) and then eases to 1 over `openS` / `ejectS` (smootherstep).
- **Time:** `poseAt(params, t)` is a pure function. World seconds are `(t + timeOffsetMs / 1000) / slowmo`, so `slowmo: 10`
  (the default) plays the opening ten times slower.
- **What builds and what poses:** `buildSphere(params)` reads only `subject`, `tone` and `seed`; every other knob is set per
  frame by `rig.apply(pose)` as a matrix or a material value. The vertex buffers are the same at every pose and every skin, and
  `rig.geometryHash()` (vertex buffers and world matrices) is how the tests tell geometry from skin.

## Knobs

`sphereParamsSchema` (zod) in `src/params.ts` is the only home of every knob, its range, its default and its doc; values are
numbers, strings or booleans, as `Layer.params` wants. `patchProblems(patch)` checks a patch without filling it (what a
`studio_engine_params_set` call applies), `knobDefs()` gives the generator table read off the JSON Schema, and
`sphereParamsJsonSchema` is the schema itself. The main knobs: `subject` (`city` | `capsule` | `both`), `open`, `eject`, `hatch`
(0…1), `roll` and `rollRate` (rad, rad per world second) about `rollAxis`, `skin` (artifact id), `tone` (`uniform` | `patina`),
`seed`, `heat`, `charge`, the camera (`camTarget`, `camDist`, `camAz`, `camEl`, `camFov`, a move from `camDistFrom`), `slowmo`,
`bg`.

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

## Tests

`pnpm --filter @masia-media-lab/sphere test`: 42 tests in 8 files, all passing in one run on that Mac. They check that the
schema refuses `open: 2` and names the knob; that at `open = 0` every petal lies on the skin and touches both neighbours, and at
`open = 1` neighbouring petals stand more than a metre apart and nothing blocks the capsule's way out; that `poseAt` reads no
clock and no `Math.random`; that the same second gives the same PNG bytes in one browser and in a fresh one; that a skin swap
changes the frame and leaves the geometry hash as it was; that `bake:skin` records the sha256 and size of what it writes; and
that the viewer's exact-frame hash equals the render's; and that the film world draws the render's bytes for the same params,
skin and seconds. The browser tests skip without a Chromium unless `MML_REQUIRE_RENDER` is
set.

## In a film

`@masia-media-lab/sphere/world` is the entry a player loads lazily for a layer with `generator: "sphere"`:
`sphereWorld.shot(params, skin, width, height)` parses the layer's flat `params` (a bad knob throws), builds the stage once, and
its `frame(layerS)` draws on one shared renderer with the render's settings and returns the canvas. The player resolves the
`src` of the artifact `params.skin` names against the film file and hands the image in (`loadSkinImage(url)` does it). The same
module re-exports `sphereParamsSchema`, `knobDefs` and `patchProblems` for an editor.

## Artifacts

`artifacts.json` is the scene's list (the film spec's `Artifact`): the engine (`kind: "engine"`, generator `sphere`) and the two
skins. Every `src` is relative to `spec/examples/lore-12.json`.

## Not done / known gaps

- No GLB export: the model is built from code, so the geometry and the knobs stay one thing.
- The fall and the snow of scenes 5 and 6 (the trajectory, the ground, the trail) belong to other layers; this layer poses the
  capsule and its glow.
- The film's cut of scenes 3 to 6 was made from frames of another engine and a video model; the timings in `FILM_SCENES` are
  this package's, the durations are the scenes' own.
