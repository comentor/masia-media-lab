# Rendering - what renders where

The lore film (4 min 28 s in English, 12 scenes) is rendered by six tools, and no scene needs more than two of them. The rule that
holds them together: **every picture is a function of a time `t` the harness chooses, never of the wall clock**, and every
encode is checked against a number before it is published. This page maps each tool to what it renders, where it runs and the
number that bounds it. The scene harnesses are described in [`examples/lore-film/README.md`](../examples/lore-film/README.md).

> **Not runnable from this clone.** Paths below that start with `apps/`, `packages/` or `tools/` are paths in the private Masia
> repository, and so are the bare script names (`story-film-cadence.ts`, `scene8-render.mjs`, `scene11-render.mjs`,
> `render-flight-cracks.mjs`) and the code names `STORY_FILM_FPS`, `STORY_CUT_LADDER`, `alphaFromLuma` and `ydifCadence`. They say where each piece lives; the
> engine you can run here is the one in this repository's packages. The one path below that is in this repository is
> `examples/lore-film/scripts/make-media.mjs`.

| Tool | Renders | Where it runs | Bound by |
|---|---|---|---|
| FFmpeg | The film itself (frame pipe, sound mix, x264 ladder), the cut's sidecar, this chapter's trailer | Any machine; no GPU | Ladder 540p30 1700 / 720p60 3900 / 1080p60 7000 kb/s, two-pass |
| Browser compositor | Scenes 1 to 6 as layers, and the export of the whole film | Headless Chromium driven by Playwright | A 60 fps virtual clock; one exact seek per frame |
| Browser harnesses | Scenes 8 to 11 as video layers | Headless Chromium, software rasteriser for WebGL | Same `t` twice gives the same bytes |
| Three.js | Scene 12 (city flight) baked to a video | Headless Chromium | Frame i is drawn at `t = i / fps` |
| Blender (Cycles) | Scene 7 (island), 900 frames | A GPU worker | 256 spp + OIDN, 88.41 s render per frame (92.12 s wall; 23.0 h for the flight) |
| RIFE | Exact-time copies of the clips that move | A local GPU worker (PyTorch) | PTS < t and t - PTS <= 11 us |
| Remotion | Short promo films of the app, not the lore film | A developer's machine | A second road, see the last section |

## The whole pipeline, from spec to ladder

```mermaid
flowchart TD
  spec["Film spec: scenes, layers, path keys, voice timings"]

  subgraph sources["Scene sources, one per engine"]
    gen["Model clips from first and last frames"] --> bake["Bake: plate + matte, occluder track"]
    blender["Blender island, 900 frames"] --> cracks["Browser cracks baked into the flight"]
    harness["Browser harnesses: scenes 8 to 11"]
    three["Three.js city flight, scene 12"]
    painter["Live painters: scene 2 highway"]
  end

  spec --> player["FilmScene player: layers, tiers, virtual clock"]
  bake --> player
  cracks --> player
  harness --> player
  three --> player
  painter --> player

  rife["RIFE exact-time clip copies, one per language"] --> export
  player --> export["Export: 60 fps frame pipe + mixed sound"]
  export --> gates1{"Export gates: first frame, mix level, true peak, no subtitle, 80 ms first word, Masia in seat"}
  gates1 --> master["1080p60 master, 1280x720 layout at DPR 1.5"]
  master --> ladder["x264 two-pass ladder: 540p30, 720p60, 1080p60"]
  master --> sidecar["Sidecar: pages on the cut clock, words on the page clock"]
  ladder --> proof{"Karaoke proof per frame + browser check desktop and phone"}
  sidecar --> proof
  proof --> pub["Published ladder, sidecar and poster on media.masia.to"]
```

Everything left of "FilmScene player" is a producer of a layer: an image, a video or a painter. The player composites them with one
shader path (image veil, then layers in order, `alphaFromLuma` where a clip is drawn on black, device tiers `full`, `lite`, `still`),
so a scene made with Blender and a scene made with a canvas painter are the same kind of thing to the export.

## FFmpeg

Four jobs, all driven from Node scripts, none through a wrapper library.

- **The frame pipe.** `apps/hub/scripts/export-story-film.mjs` takes a PNG per frame from the browser and pipes it to ffmpeg. The
  film is never screen-recorded. The sound is not captured either: ffmpeg mixes it on the same grid from the timeline the player
  publishes, then the export checks the level and that nothing peaks past -1 dBTP.
- **The ladder.** `apps/hub/scripts/cut-story-film.mjs` reads the master and writes one mp4 per rung of `STORY_CUT_LADDER`
  (`packages/shared/src/landing/story-cut.ts`, the one home of the table): x264 two-pass to a fixed bitrate so the bytes of a view
  are known beforehand, High profile, a keyframe every 2 s of the rung's own frames, BT.709 tags, the master's AAC copied (one
  encode of the sound), `+faststart`, no subtitle track. 540p keeps exactly every second master frame: the frame count is the
  master's halved, and a frame rate that does not divide the master is a refusal. The published English cut measures 268.484 s and
  234.7 MB at 6.99 Mb/s on the top rung.
- **The sidecar.** The same script writes the JSON the player reads: the pages on the cut's clock, her words on the page's clock.
  Before it writes anything it proves, for every frame, that the page and word the sidecar puts under that moment are the page and
  word the live player showed. Both rules are imported from the shared package, not copied.
- **Glue.** It decodes the island flight to PNG for the crack render and re-encodes the spliced result in the island page's
  settings. In this repository `examples/lore-film/scripts/make-media.mjs` uses it for the trailer: `xfade` and `acrossfade` of twelve
  segments (0.15 s dissolves), a lossless mezzanine, then a two-pass x264 at 1350 kb/s so the file lands under 10 MB, and a
  `libwebp_anim` loop.

## Browser compositor and virtual clock

FilmScene v2 is the scene format the player draws. The export drives the real `StoryPlayer`, the same code a visitor runs, in
headless Chromium on a stepped clock:

1. `performance.now()` is frozen inside a frame and moves 300 ms between frames. Every video layer reads that as "the clock
   jumped" and goes into park mode: an exact seek per frame (1 ms tolerance, against 20 ms live).
2. A frame is: seek, wait until no layer is pending, every scene video seeked and decoded, the canvas repainted, CSS and Web
   animations put on the film clock, then a PNG.
3. The grid is 60 fps (`STORY_FILM_FPS`, one home). The 1080p master is the 1280x720 layout at device pixel ratio 1.5, so the
   layout a visitor sees is the layout that is filmed.

The 60 fps grid was chosen by measurement: clips run at 24, 25, 30 or 36 fps and are played at x0.91 to x2.7 to fit each language's
voice, and on a 25 fps grid their frames landed unevenly (a double step twice a second on scene 4, a 1-1-1-2 pattern on scene 7).
`story-film-cadence.ts` predicts the landing pattern before the first frame and refuses a page where a hitch of a third of the
picture's speed or more happens more than once a second. A luma-difference measurement of the finished file (`ydifCadence`) is the
witness, not the gate, because a still scene gives it nothing to see.

Scene 2 is the one scene with a live painter in the film: `packages/ui/src/film-scene/traffic-painter.ts` draws the ships from a
pure function of data and `t`, so scrubbing and frame-by-frame export give the same picture. Scenes 8 to 11 are rendered by their
own harnesses in the same kind of browser (`scene8-render.mjs`, `scene11-render.mjs`): each page exposes a `seek(t)` and the script
screenshots it. Scene 11's WebGL stage is drawn by SwiftShader, a software rasteriser, which is why the same `t` twice gives the
same bytes with no GPU involved.

## Three.js

Scene 12 flies over Masia's sphere city. The city is the same three.js scene the explorer page uses; the camera path is a pure
function of time, `cameraAt(t)`, and `apps/hub/scripts/bake/flight-city3d.mjs` only films it: headless Chromium, `t = i / fps`, a
fixed step, PNG frames, ffmpeg to a 1920x1080 mp4 at 30 fps, crf 16. It writes `diag.json` per frame (triangles, draw calls,
milliseconds) next to the video and keeps the camera a minimum distance from every node, so a frame that goes wrong is found by a
number. `--probe` prints the camera steps without rendering. The result is a video layer in scene 12, and the exact-time RIFE bake
treats it with its own flow scale (2), because its slow opening snapped to the original frames at 1.

## Blender

Scene 7 is a fly-over of a terrain island, rendered with Cycles in Blender 5.2:
900 frames at 30 fps, 256 samples per pixel with OpenImageDenoise and adaptive sampling off, which took 88.41 s of render per frame
in the final run (92.12 s wall per frame, 23.0 h of render wall time for the flight, plus 4.74 s per frame of post on 3 workers, about 1.2 h). An earlier bench of the old chain measured 47.6 s per frame. A 32 spp preview quality exists for looking at a route before the real render. The render
runs in chunks of 75 frames, one Blender process each; a compositing step (grain, passes) and an encode (libx264, crf 16) follow.
The settings live in one file with a "why" per value, and a change has to come through a gate that measures it. The post step
reproduces the reference frames of the earlier chain exactly: 8 of 8 key frames, 0 pixels differ. See [`../island/README.md`](../island/README.md).

The film adds the end of the scene in the browser, not in Blender: `render-flight-cracks.mjs` serves the flight's own frames to a
page that draws puzzle-seam cracks as a function of time, then splices them back and measures the seam by PSNR.

## RIFE on a local GPU worker

The player plays clips at a rate that is not a whole multiple of the grid, so the export swaps each moving clip for an
exact-time copy (`apps/hub/scripts/bake-film-clips.mjs` and `.py`). Per language, a variable-frame-rate file has one frame for
every clip-media time the film samples: a time within 0.1 ms of an original frame uses the original, a time between two uses RIFE
4.25 at exactly `tau = frac(t x fps)`, and a hard cut uses the nearer original. Each frame's presentation time is the last tick
strictly before `t`. The bake runs the interpolator in PyTorch on a local GPU worker and matches the ncnn build at
65 dB. The export checks sha256, length, frame count and PTS order of each bake against a manifest before it swaps the URL in; the
live player keeps the published clips.

The interpolator was chosen by a trial of RIFE 4.6, 4.22, 4.25, 4.25-heavy, 4.26, 4.26-large, ffmpeg `minterpolate` and Google FILM,
on leave-one-out PSNR, light leaking on the luma-keyed clips, pumping and crop sheets. Flow scale is set per clip, not globally.

## Remotion, the second road

The lore film does not use Remotion. It is used for short promo films of the app itself: the real frames of a guest walk, plus an
opening and closing card, titles with their own motion and joints between walks, in 16:9 and 9:16 from one JSON sheet.
`tools/promo-film` is a standalone package outside the pnpm workspace, so CI and the production install never pull
Remotion's tree. The path is: sheet, walks (which pass a privacy gate), plan, ffmpeg intermediates (one H.264 file per walk, CRF 12,
15-frame GOP, so a 270-frame walk is 7.1 MB instead of 345 MB of PNGs), Remotion render, then a poster and a contact sheet, and
`promo:accept` as the gate. Remotion is free up to three people; the decision names HyperFrames as the exit if that changes, and keeps
the dependence to one composition.

## What is deterministic and what is not

Deterministic: the compositor export, the harness scenes, the flight, the mattes and composites of scenes 5 and 6, the crack
splice and every encode. The same inputs give the same picture, and where it is cheap to check, the same bytes.

Not deterministic: the model-generated clips (scenes 1, 4, 5 and 6) and the voice. A re-generation gives a different clip, which is
why every paid call is logged with model, input, seed, prompt and price, and every produced file is hashed. Nothing was re-rendered
for this page; the numbers are quoted from the harnesses and the landing canon, and the one measured against the published file is
the cut's duration, size and rate.
