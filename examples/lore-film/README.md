# lore-film - the lore film, and the harness behind every scene

![Ten-second silent loop of seven scenes](media/trailer-preview.webp)

[`media/trailer.mp4`](media/trailer.mp4) is a 50.6 s highlight cut (720p, H.264 + AAC, 9.2 MB). The loop above is a 10 s silent
excerpt of it. Both come from the published film, which is 4 min 28 s long, plays in three languages and is served from
`media.masia.to`.

**The film in one paragraph.** Masia, a "cosmic fluffball" and the assistant of the product, introduces herself in her own voice.
She is not the best pilot in the galaxy: she is so afraid of left turns on cosmic highways that she will fly into a neighbouring
galaxy to avoid one, pressed the "do not press" button and was catapulted onto Earth, and has lost some of her memory ("the
navigator is like: signal lost"). She likes the mountains, the snowy forests and the aurora, offers to untangle the seventeen-page
forms and household disasters of the people she lands among, asks for "a clear brief", and ends by showing the sphere city she lives
in: "There's room for everyone." The picture is twelve scenes, each made with a different engine. Each scene has a harness: a
script that renders it, or builds its layers, as a pure function of time and refuses to finish when a check fails. This folder
documents those harnesses, quotes the numbers they gate on, and ships the media you need to judge the result without running
anything.

> **Not runnable from this clone.** The harness code lives in the private Masia repository, next to the player it feeds. The
> `apps/`, `packages/` and `tools/` paths below are paths in that repository. What runs from this clone is the media tooling
> and the data checks (next section).

## Run it

```bash
# 1. The data checks: scene table against the published sidecar, trailer and still times, media budgets.
pnpm install && pnpm --filter @masia-media-lab/example-lore-film test

# 2. Rebuild the media from the published cut (needs ffmpeg + ffprobe on PATH, Node >= 22, no npm dependencies).
node examples/lore-film/scripts/make-media.mjs fetch                 # 235 MB cut + its sidecar into examples/lore-film/.cache (git-ignored)
node examples/lore-film/scripts/make-media.mjs trailer               # examples/lore-film/media/trailer.mp4   (two-pass x264, 1350 kb/s, <= 10 MB)
node examples/lore-film/scripts/make-media.mjs preview               # examples/lore-film/media/trailer-preview.webp (800 px, 15 fps, ~0.6 MB)
node examples/lore-film/scripts/make-media.mjs stills                # examples/lore-film/media/scene-01.jpg ... scene-12.jpg (1280 px, <= 150 KB)
```

The segment times for the trailer, the clips of the loop and the time of each still are data, not code:
[`data/trailer-segments.json`](data/trailer-segments.json), [`data/preview-clips.json`](data/preview-clips.json),
[`data/stills.json`](data/stills.json). The trailer is cut at phrase boundaries (word times from the cut's sidecar, checked against
the audio level), so every segment starts and ends on silence and the 0.15 s dissolves never cut a word.

## The 12 scenes

Times are the page starts in the published English cut's own sidecar (268.484 s in total); [`data/scenes.json`](data/scenes.json)
holds them and a test keeps this table equal to it. "Harness" paths are relative to the Masia repository.

| # | Time | On screen | Engine | Harness | Gates and numbers |
|---|---|---|---|---|---|
| 1 | 0:00-0:11 | A storybook on a nebula turns its pages | FilmScene v2: image veil, book image, two baked mp4 layers | `apps/hub/scripts/book-flip.mjs` | Spend cap `--max-usd` (default 8) from a generation log; matte about $0.01 per spread |
| 2 | 0:11-0:28 | A highway of ships with lane arrows | FilmScene v2: image veil + live `traffic` painter | `highway-v2-scene.mjs`, `packages/ui/src/film-scene/traffic-painter.ts` | The painter is a pure function of data and t: scrubbing equals frame-by-frame |
| 3 | 0:28-0:54 | The sphere approaches past a galaxy, a pulsar, a sign and the earth | FilmScene v2: 6 layers, a code-animated galaxy video and a baked 3D sphere video | `page2-approach.mjs`, `film-occluder-track.mjs` | Path keys 40 ms apart; occluder fitted per clip frame, failing = black exposed deeper than 2 px on any frame x 9 phases |
| 4 | 0:54-1:13 | The sphere stops, the shells of its nest open and a capsule-sphere flies out in slow motion; a raccoon looks out of the nest | FilmScene v2: earth, capsule occluder, x10 slow-motion model video | `page3-slowmo.mjs`, `lib/slowmo-clock.mjs`, `film-occluder-track.mjs` | One time constant (x10, a one-frame ramp); particle speeds squeezed into one 3.25-21.25 m/s band |
| 5 | 1:13-1:31 | A fireball lands in a snow-and-aurora world | Baked world C2, 440 frames | `tools/scene-bake/s56` | sha256 of every input and output; rebuilt from scratch with identical bytes |
| 6 | 1:31-1:57 | The sphere, ice shards and the navigator panel reading SIGNAL LOST | Baked world D3, 581 frames, plus sphere, 6 shards, cockpit map | `tools/scene-bake/s56` | D3 rebuilt byte-identical from its published matte; matte frames 300 and 468 identical (max diff 0) |
| 7 | 1:57-2:28 | An island fly-over under the aurora; puzzle seams crack the picture at the end | Blender Cycles, 900 frames at 30 fps, then browser-painted cracks | `tools/island`, `render-flight-cracks.mjs` | 256 spp + denoise, 88.41 s per frame in the final run (23.0 h); seam PSNR check at the splice. See [../../island/README.md](../../island/README.md) |
| 8 | 2:28-2:56 | A pickup truck drives through a town, passengers react | Deterministic browser render | `apps/hub/scripts/bake/scene8/scene8-render.mjs` | `--check` before any frame: wheel contact <= 2 px on 96 frames, wheel turn = road travel <= 0.5 px |
| 9 | 2:56-3:17 | Comic strips slide in over the truck | Same render, second part | `scene8-render.mjs --strips` | Strip timing bound to the voice's word list (`bindStripWords`), no millisecond value in code; face-occlusion probe over all 1185 frames of the shared render |
| 10 | 3:17-3:42 | The comic panes flip over, piece by piece, in a wave that starts at Masia | A second render, 26.9 s | `scene8-render.mjs --page10` | Frame 0 = last frame of scene 9 (checked); flips land on words; everything else unchanged |
| 11 | 3:42-4:09 | A papyrus unrolls and twelve-faced letters spell the brief | Deterministic browser render + WebGL, 25 fps, one video per language | `apps/hub/scripts/bake/scene11/scene11-render.mjs` | Frame 0 = last frame of scene 10 (max abs diff 0); the same t twice gives the same bytes |
| 12 | 4:09-4:28 | A flight over Masia's sphere city | three.js scene, headless Chromium, fixed time step | `apps/hub/scripts/bake/flight-city3d.mjs` | Frames at t = i/fps, never real time; `--probe` prints the camera steps without rendering. See [../../city/README.md](../../city/README.md) |

Rendering, pipeline and engine map: [`../../docs/rendering.md`](../../docs/rendering.md).

### Old script names

Several scripts were named when the film had fewer pages and kept their names after a renumbering. Map them like this:

| Script name | Published scene |
|---|---|
| `page2-approach.mjs` ("page 2") | scene 3 |
| `page3-slowmo.mjs` ("page 3") | scene 4 |
| `pages45.mjs` ("pages 4-5", the canvas, layers and model clips) and then `tools/scene-bake/s56` (the bake) | scenes 5 and 6 |
| `scene8` (pages 8-9, and page 10 under `--page10`) | scenes 8, 9, 10 |
| `scene11` | scene 11 |
| "scene 6" in the landing canon's older numbering (the island page and its finale) | scene 7 |

Scenes 8 and 9 are two parts of one 47.4 s render (in the Ukrainian voice; the English cut gives them 28.2 s and 20.3 s), so the
two scenes share a harness, and scene 10 is a second render.

## Scene by scene

Each still is one frame of the published cut, picked from six candidates by looking at them. All stills are drawings or renders;
none contains a photograph or a recognisable real person.

### Scene 1 - the book (0:00-0:11)

![Scene 1](media/scene-01.jpg)

FilmScene v2 is the layered scene format the player draws: an image veil, then layers that are images, videos or live painters,
each with a time path. Scene 1 has the veil, the book image and two video layers, `flip-12` and `flip-23`, the two page turns.
The clips are drawn with a mask and with `alphaFromLuma`, so alpha = max(r, g, b): what is black in the clip is transparent in
the film. The cover of the book is lettered in Ukrainian in every language version.

`book-flip.mjs` makes the clips in stages:

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
node apps/hub/scripts/book-flip.mjs --stage=matte          # matte spreads 2 and 3 (a segmentation model, about $0.01 each)
node apps/hub/scripts/book-flip.mjs --stage=align          # homography maps spreads 1 and 3 onto spread 2, one 16:9 frame
node apps/hub/scripts/book-flip.mjs --stage=sheet          # three spreads side by side + overlay + outlines, to check alignment
node apps/hub/scripts/book-flip.mjs --stage=gen --pair=12 --model=kling   # first-frame to last-frame clip from an image-to-video model
node apps/hub/scripts/book-flip.mjs --stage=post --pair=12 --take=<id>    # black outside the book envelope, exact ends, mp4 + mask + poster + storyboard
```

The spreads are artwork the script never repaints; it only does geometry, alpha and timing. Every paid call is appended to
`generation-log.json` (model, input, seed, prompt, price) and the script refuses a call that would take the folder over
`--max-usd` (default 8). `--dry` prints the prompt and the price without calling. Frame 1920x1080; the book is 0.56 of the frame width;
the video model gets the 1280x720 version of the same frame.

### Scene 2 - the highway (0:11-0:28)

![Scene 2](media/scene-02.jpg)

The only scene with a live painter: the ships are not in any video. `traffic-painter.ts` draws the road layer, the markings (stop
line, arrows, give-way) in the road's own perspective, and the flow of glowing spheres whose positions come from `trafficAt`, a pure
function of time in the shared package. A frame is a function of (data, t) plus a few instants just before t for the trail, the
motion blur and the brake lights. There is no state between frames, so scrubbing and the frame-by-frame export produce the same
picture. It draws on a 2D canvas on both the `full` and the `lite` device tier.

`highway-v2-scene.mjs` builds the scene: it takes the even-travel chain of the first pages and changes only the `traffic` layer.

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
node apps/hub/scripts/highway-v2-scene.mjs [--chaos=0.6] [--width=1.35] [--out=<file>]
```

The road is a new layer with soft markings, the lanes come from `highway-scene-v2.json` (the exit is wider), the sprite atlas
holds Masia's sphere as sprite 0 and seven generic ships seen from behind (the same seven from the front for oncoming traffic),
`play.chaos` sets how much the other ships wander, and `play.masiaScale` 1 keeps her readable. The output is a plan input, a file in
the form the film's `plan` command takes, so the change goes through the same dry-run as any other.

### Scene 3 - the approach (0:28-0:54)

![Scene 3](media/scene-03.jpg)

Six layers: a galaxy video (alphaFromLuma), a pulsar image, a sign image, the earth, a black occluder disk, and the approach
video of the sphere (alphaFromLuma). The sign is lettered in Ukrainian.

- **The galaxy is code-animated.** The artwork is rotated in its own disc plane with a differential law, angle = omega * t / (1 + r / r0),
  so the core turns faster than the rim (`--omega`, default 0.55 degrees per second at the core). Forty stars twinkle from a
  seeded generator, the colour is pulled toward the canvas and the paper grain of the canvas is laid over it. 25 fps, x264 crf 16.
- **The sphere is a baked 3D render.** `lib/approach-path.mjs` lifts five screen points into camera space (z = 1/d), runs a
  centripetal Catmull-Rom curve through them and projects back, so size follows 1/distance by itself. Time along the arc follows a
  profile: constant speed, then a smootherstep brake, so speed and acceleration are continuous and both end at zero. The scene
  render then draws the baked sphere along that path frame by frame at 25 fps, and the layer gets a path key every 40 ms.
- **The occluder.** A black disk under a transparent clip backs the sphere's dark tiles; where it sticks out past the sphere the
  viewer sees a black halo. `film-occluder-track.mjs` re-fits it (see scene 4, same tool).

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
node apps/hub/scripts/page2-approach.mjs --stage=refs|frames|board|gen|post|objects|signs|scene [--variant=a|b] [--max-usd=8]
node apps/hub/scripts/page2-approach.mjs --stage=sphere3 && --stage=sphere3post && --stage=galaxy3 && --stage=scene3
```

`--stage=board` writes a storyboard (desktop and phone framing and the time of each sentence) before anything is rendered, and the
same `generation-log.json` cap as scene 1 applies to the earlier model-driven takes.

### Scene 4 - the nest opens in slow motion (0:54-1:13)

![Scene 4](media/scene-04.jpg)

Earth, a capsule occluder and a x10 slow-motion video: the sphere stops, the 2x2 shells of its nest open like petals and the
capsule-sphere leaves in slow motion. A cartoon raccoon (no spacesuit) looks out of the same nest. The first stage of `page3-slowmo.mjs` compared video models on one moment in two modes, "slow motion
in the prompt" and "normal speed, then frame interpolation".

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
node apps/hub/scripts/page3-slowmo.mjs --stage=models                         # which engines are live and their input schema
node apps/hub/scripts/page3-slowmo.mjs --stage=keys                           # key frames: the sphere in the composition of the frame
node apps/hub/scripts/page3-slowmo.mjs --stage=gen --engine=kling --mode=slowmo|normal [--take=a] [--dry]
node apps/hub/scripts/page3-slowmo.mjs --stage=interp --clip=<id> --x=4 [--how=minterp|rife]
node apps/hub/scripts/page3-slowmo.mjs --stage=sheet --clip=<id>              # storyboard + metrics: sphere stability, motion outside it
```

`lib/slowmo-clock.mjs` is the one home of the slow-motion constants. The factor is 10 (`SLOWMO.factor`), the world rate is 0.1,
the switch moment is 23.296 s into the approach clip (frame 559 of it is frame 0 of this scene) and the ramp is one frame at 24 fps,
so the world goes x10 within one screen frame. After a review said dust and sparks flew too fast for slow motion and at different
paces, the fix was a single law: each emitter keeps its nominal speed (dust 0.2 m/s, ice jet up to 120 m/s) and `driftMps` squeezes
the whole range, logarithmically and monotonically, into one band of 3.25-21.25 m/s of world speed. Before the fix the on-screen
speeds spanned about 1 to 280 px/s, two orders of magnitude; the band is a spread of 6.5x. The pure part runs without a browser:
`node --test apps/hub/scripts/__tests__/slowmo-clock.test.mjs`.

**Occluder tracking** (`film-occluder-track.mjs`, scenes 3 and 4) is the most careful gate in the film:

1. *Measure.* Decode the clip, cast rays from the predicted centre per frame, find the silhouette edge on each ray with sub-pixel
   accuracy and fit an ellipse (a wide-angle render stretches an off-axis sphere) with a Tukey-reweighted least squares. A frame
   with rms <= 0.4 px over >= 55 % of the outline is an anchor. The old keys came from renderer telemetry at 6 keys/s and measured
   about 4 px ahead of the sphere and about 15 % too small.
2. *Fit.* One key per clip frame at its mid-time: the disk is the largest circle inside the silhouette (inset 2 px), inside the
   silhouettes of the +-1 neighbour frames, and left of the clip's baked right-edge fade. A closed loop shrinks keys until the
   measured silhouettes keep the inset at the key, at the frame boundaries and against the drift neighbours.
3. *Check.* For every clip frame times nine phases inside it, so any sampling grid is covered (60 fps times a language's play
   rate, the 25 fps export), draw the disk and the clip exactly as the shader does and count exposed pixels: disk alpha >= 0.25,
   clip alpha <= 0.5 and no sphere there. Depth over 2 px is a failure. The same check runs with the clip 1/2, 1 and 2 frames off
   the clock, because the live player lets a clip drift up to 80 ms (`VIDEO_RESYNC_S`) before it re-seeks.
4. *Patch.* Write a copy of the shots document where only the named layers' `path.keys` and `endMs` change, prove it with a
   structural diff and run the scene validator on every touched scene.

### Scene 5 - the snow world, baked (1:13-1:31)

![Scene 5](media/scene-05.jpg)

A video model repaints the static forest, sky and ice between frames, so a plain model "world" layer flickers. The bake takes one
sharp frame as the plate (scene 5: frame 60, 2.5 s) and lets the model's own pixels through only where a tight per-frame matte says
the model really adds something. Everything else is byte-still. Result: `s5_c2_full.mp4`, 440 frames, 18.33 s, 1920x1080, 24 fps,
x264 crf 14, one keyframe, 9.4 MB (the model's source clips are 15.6 MB and 17.1 MB).

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
py -X utf8 tools/scene-bake/s56/d5_raws.py                  # half-half-res raws of the event clip
py -X utf8 tools/scene-bake/s56/matte5b.py 30 60 14         # |E_t - E_0| ramp 30/60, closed with r=14, holes filled, soft
py -X utf8 tools/scene-bake/s56/matte5c.py                  # a last hole fill after the blur (2 of 440 frames had a pocket)
py -X utf8 tools/scene-bake/s56/s5_c2_build.py              # plate everywhere, the event clip (shifted 16 frames) inside the matte
```

`HANDOFF.md` in that folder records the sha256 and byte size of every input, intermediate and output, the run that applied the
result, and what was and was not re-verified. Scene 5 was rebuilt from nothing on 2026-11-01 and all four files matched their
hashes. A byte-identical rebuild needs the same ffmpeg/x264 and the same numpy/scipy/Pillow; with other builds the picture is the
same and the hash is not.

### Scene 6 - ice shards and the navigator (1:31-1:57)

![Scene 6](media/scene-06.jpg)

The same idea for the lake scene: D3, `d6_d3_full.mp4`, 581 frames, 24.21 s, 6.2 MB from a 23.4 MB model clip. The plate is frame
240 (10.0 s). Over it sit the sphere (an image layer), six ice shards and the cockpit map. D3 is the third matte: the water part
only where the monster appears, rings that fade by themselves, and a solid monster body (closed, holes filled, a hard 1 px contour).
The solid body came from a review comment that the first version left a see-through hole under the eyes.

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
py -X utf8 tools/scene-bake/s56/d_matte.py        # the D matte: what the model adds over land and sky, only in the splash zone
py -X utf8 tools/scene-bake/s56/d2_matte3.py      # the D3 matte: + water part + a solid body, written as 581x540x960 u8
py -X utf8 tools/scene-bake/s56/d3_build.py       # composite: plate everywhere, the clip through the matte (bicubic upscale)
py -X utf8 tools/scene-bake/s56/d2_matte3.py 19.5 # preview of one frame in about 15 s, with coverage numbers
```

What is verified and what is not, from the handoff: `d3_build.py` from the published matte reproduces the published mp4 byte for
byte, and `d2_matte3` reproduces the published matte frames 300 and 468 (plus the +-3 frames the temporal smoothing needs) with
max difference 0. `d_matte.py` was not re-run in the handoff (it takes long); the full 581-frame pass of `d2_matte3.py` was not
repeated either.

### Scene 7 - the island (1:57-2:28)

![Scene 7](media/scene-07.jpg)

A Blender fly-over of the island, 900 frames at 30 fps (30 s), described in [../../island/README.md](../../island/README.md).
What this scene adds in the film harness is the end: puzzle-piece seams (Gosper curves) crack the picture while the camera still
flies, seven pieces frost over and two are knocked out into dark sockets.

`render-flight-cracks.mjs` bakes that into the flight frame-exactly: ffmpeg decodes the flight's frames from the first one the
effect touches to PNG; the browser is served those files, never a seek in a video; the look is a pure function of the page's time,
so frame n is the same on every run; the frames before the splice are copied untouched, then the rendered ones, in one encode in the
island page's settings. The seam is measured: the splice frame, which has nothing drawn yet, is compared with the flight's own
frame by PSNR, both after the browser round trip and after the encode. A colour pop at the splice fails the run. `deal.json` records
which pieces were marked and what share of each stays inside a phone crop.

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
OUT_DIR=<dir> HUB_URL=<your own dev server> node apps/hub/scripts/render-flight-cracks.mjs --flight=<30 s mp4> [--keep-frames]
py tools/island/island.py render --store local-dir:<dir> --out <dir> --quality final --frames 0-899   # the flight itself
```

`apps/hub/scripts/render-film-finale.mjs` is a neighbour of this chain, not part of it. It films an interactive 12-second finale
puzzle for the end of the island page (the canon calls that page "scene 6" in its older numbering) and was parked on 2026-10-15 in
favour of the cracks above. It is kept green with its tests; its gate is that "ready to done" is 12 s +- a tolerance
(`LENGTH_TOLERANCE_S`), and it writes contact sheets and a gears sheet. It films the same dev-only lab page the crack renderer
uses. It has no connection to the s56 bakes of scenes 5 and 6.

### Scene 8 - the car, part one (2:28-2:56)

![Scene 8](media/scene-08.jpg)

`scene8-render.mjs` renders a frame as a pure function of time `t`. Geometry is code, the stills (the truck plate, the street
layers, the passenger sprites, the thought-bubble pictures) are the only thing an image model made. There is no dev server: the
harness page opens in headless Chromium from an ephemeral local HTTP server.

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
node apps/hub/scripts/bake/scene8/scene8-render.mjs --check --out <dir>        # every gate, no frames; exit 1 with a list
node apps/hub/scripts/bake/scene8/scene8-render.mjs --beats-only --out <dir>   # one frame per beat + seating and wheels sheets (~20 s)
node apps/hub/scripts/bake/scene8/scene8-render.mjs --chaos --out <dir>        # one frame per household gag (~45 s)
node apps/hub/scripts/bake/scene8/scene8-render.mjs --beat <id> --out <dir>    # one beat: contact sheet every 250 ms + a clip with sound
node apps/hub/scripts/bake/scene8/scene8-render.mjs --strips --out <dir>       # comic strips, 29-47.4 s, 720p with sound (~40 s)
node apps/hub/scripts/bake/scene8/scene8-render.mjs --page10 --out <dir>       # scene 10, see below
node apps/hub/scripts/bake/scene8/scene8-render.mjs --out <dir>                # the full 47.4 s, 1080p25, with sound (heavy step)
```

`--check` is the part worth reading. It runs before any frame is drawn and covers, among others: every enabled action in the beats
spec has an implementation; the duration equals the voice; wheel contact with the road is within 2 px on 96 frames; the wheels
turn exactly as far as the road moves (angle x radius against the shift, within 0.5 px, and the shift stands still on the hold
frame); tyre proportions; the oncoming cars leave the frame before their action ends and sit behind the main truck in the mask; each
passenger's head is inside the window glass; and a face-occlusion probe on every frame (1185 of them), which asserts that nothing
drawn on top of a character's face mask changes a pixel (no nearer passenger, prop, wiper or bubble). Every gag must be fully
visible for at least 1000 ms. Times of the beats come from the voice's word timings, never from numbers in code. Each constant
has one home: `scene8-design.mjs` for sizes and laws, `scene8-beats-spec.json` for what happens when.

### Scene 9 - the car, part two (2:56-3:17)

![Scene 9](media/scene-09.jpg)

The same render, from about 29 s (Ukrainian voice): comic strips fly in as panes, land on words of the voice and fill the window
until the picture is a comic page, with Masia's face emblem in the middle. The `--strips` run writes a contact sheet with the
landing frame of every pane, the two entrances, the hole in the truck filled by Masia's pane at 50 % and 100 %, and the last frame.
The strip timing is bound to the voice's word list (`bindStripWords`), with no millisecond value in code.

### Scene 10 - the puzzle wave (3:17-3:42)

![Scene 10](media/scene-10.jpg)

`--page10` renders a separate 26.9 s clip at 1080p25 with the voice of the page. It starts exactly on the last frame of scene 9
(panes standing, Masia in the middle) and, on words of the voice, flips the comic panes over in a wave: puzzle-shaped pieces (Gosper
islands, geometry from the shared UI package, not a copy) turn over one after another, farthest from Masia last, and the back of
each piece is the same piece of an "after" picture. Pieces where "after" is about equal to "before" do not flip. A flip is a card
turning about an axis perpendicular to the direction away from Masia (width follows |cos phi|), with a light edge and a lift, so the
frame is again a pure function of time (`page10At(t)`). `--check` covers the seam, flips on their words, the rest of the picture
unchanged, dead pieces and the audio. `--page10` writes `contact-seam.png`, one 1:1 window per pane every 100 ms around the word it lands
on, and the last frame at 1:1. The next scene depends on that last frame: scene 11 must begin on it.

### Scene 11 - the papyrus (3:42-4:09)

![Scene 11](media/scene-11.jpg)

A page that is rendered three times, once per language (Ukrainian, English, German), because the gestures land on different words;
three layers carry a `lang` field and the player shows the one for the screen language. The last frame of scene 10 dissolves
into Gosper pieces in a wave from Masia's pane, the world builds behind them (Earth on the left, a golden dandelion), two glowing orbs unroll a space
papyrus (nebula, stardust, glowing torn edges), a Gosper puzzle assembles on it, and real 3D twelve-faced letter stones settle one
by one onto their letters. The final letter triggers a warm flash and a synthesized choir sting; the text holds for at least
1800 ms. 25 fps, silent (the voice and the sting are laid in by the player), 693 frames per language in the harness's own length.

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
node apps/hub/scripts/bake/scene11/scene11-render.mjs --check --out <dir> --p10 <scene 10 video or png> --timings-dir <dir> --live-dir <dir>
node apps/hub/scripts/bake/scene11/scene11-render.mjs --stills --lang en --out <dir> --p10 <...>   # 9 frames + labelled contact sheet
node apps/hub/scripts/bake/scene11/scene11-render.mjs --at 0,500,1000 --lang en --out <dir> --p10 <...>
node apps/hub/scripts/bake/scene11/scene11-render.mjs --out <dir> --p10 <...> --lang en            # full render, 5-6 minutes per language
node --test apps/hub/scripts/bake/scene11/scene11-motion.test.mjs                                  # the pure motion maths, no browser
```

`--check` proves, among others: voice against design numbers (each gesture is tied to a word with a tolerance in ms, and the check
says which number moved); the seam, where frame 0 equals the last frame of scene 10 with max abs diff 0
(`CHECK.seamMaxDiff`); determinism, where the same t rendered twice gives the same bytes, including the WebGL stage (software
rasterisation through SwiftShader, so no GPU is involved); every letter stone stands with its true letter facing the camera;
Masia's box is free of intruders. The rotation of each stone stops by a cubic Hermite from its current speed to zero, and a test
guards a limit of 45 degrees per frame with a constant direction.

### Scene 12 - the city flight (4:09-4:28)

![Scene 12](media/scene-12.jpg)

A flight over Masia's sphere city, drawn from the same three.js scene the explorer uses, not from a second model. The camera path
is a pure function of time (`cameraAt(t)` in the city's `flight-path.ts`), the steps come from the city's presets, and the script
only films: `t = i / fps`, a fixed step, so there is nothing to wait for and no real-time clock in the picture. The variant the film
uses is `film11Short` (the header says 22.5 s of camera path that ends on the whole city).

```bash
# In the private Masia repository: shown for reference, not runnable from this clone.
node apps/hub/scripts/bake/flight-city3d.mjs --probe                            # steps, distances, three frames; no recording
node apps/hub/scripts/bake/flight-city3d.mjs --variant=film11Short --out=<dir>  # frames -> PNG -> mp4 (1920x1080, 30 fps, crf 16)
node apps/hub/scripts/bake/flight-city3d.mjs --variant=film11Short --w=780 --h=1688 --out=<dir>   # the phone framing
```

The output folder holds `frames/f0000.png...`, the mp4, a contact sheet with time and distance captions, `beats.json` (id, start,
end, distance per beat) and `diag.json` (per frame: step, distance, triangles, draw calls, clamp, milliseconds). The camera is kept
a minimum distance from every node and from the frame tubes by default (`--no-avoid`, `--no-tubes` turn that off for comparison).
This is also the scene where the exact-time RIFE bake needs its own setting (below): its slow opening snapped to the original
frames at flow scale 1.

## What all twelve scenes go through

The shared pipeline turns "twelve harnesses" into one film. The picture of it is in [`../../docs/rendering.md`](../../docs/rendering.md).

1. **The export** (`apps/hub/scripts/export-story-film.mjs`). The film is not screen-recorded. The real `StoryPlayer` is driven
   frame by frame in headless Chromium on a stepped clock: `performance.now()` is frozen inside a frame and moves 300 ms between
   frames, which tells every video layer "the clock jumped" and puts it in park mode, an exact seek per frame. A frame is: seek, wait
   until no layer is pending, every scene video is seeked and decoded and the canvas has repainted, put CSS and Web animations on the
   film clock, take a PNG, pipe it to ffmpeg. The grid is 60 fps (`STORY_FILM_FPS` in `story-cut.ts`, the one home of the rate);
   the 1080p master is the same 1280x720 layout at device pixel ratio 1.5. The sound is mixed by ffmpeg on the same grid from the
   timeline the player publishes, not captured.
   Gates in the run: the first frame must be the fullscreen stage of page 1 with a painted scene; the mix has level and no peak past
   -1 dBTP; no frame carries the player's subtitle; every page's first word is within 80 ms of her voice onset; Masia is in her seat on
   every frame.
2. **The cadence gate** (`packages/shared/src/landing/story-film-cadence.ts`). Scene clips are 24, 25, 30 or 36 fps and play at a
   per-language rate (x0.91 to x2.7) to fit the voice, so on a 60 fps grid their frames land unevenly (2-3-2-2-3) and motion
   judders. The gate predicts the landing pattern from clip fps x rate x scene speed before the first frame. `CADENCE_RULE`: a hitch
   that changes the picture's speed by a third (`CADENCE_SPREAD_MAX = 1/3`) or more, more than once a second
   (`CADENCE_HITCHES_PER_S_MAX = 1`), makes the page uneven. A measurement of the finished mp4 (`ydifCadence`, per-frame luma
   difference by ffmpeg `signalstats`) is the witness; the prediction is the gate because a still scene gives YDIF nothing to see.
   Why 60 and not 25: at 25 fps the clip frames landed unevenly, a double step twice a second on scene 4 and a 1-1-1-2 pattern on
   scene 7. The frame instant is the first whole millisecond at or after the frame, not a rounding, otherwise a 30 fps clip holds
   3-1-2 instead of 2-2-2.
3. **Exact-time RIFE bakes** (`apps/hub/scripts/bake-film-clips.mjs` and `.py`). A uniform 120 fps copy does not fix it because
   120 x rate / 60 is not a whole number. So every clip that moves gets, per language, a variable-frame-rate copy with one frame for
   every clip-media time t the film samples: a time within 0.1 ms of an original frame uses the original, a time between two uses
   RIFE 4.25 at exactly tau = frac(t x fps), and a hard cut uses the nearer original, never a morph. Each frame's presentation
   time is the last tick strictly before t (PTS < t and t - PTS <= 11 microseconds, the gate is under 0.5 ms), H.264 crf 15, no
   B-frames. The bake runs the interpolator in PyTorch on a local GPU worker and matched the ncnn build at 65 dB. The interpolator was
   chosen by a trial of RIFE 4.6, 4.22, 4.25, 4.25-heavy, 4.26, 4.26-large, ffmpeg minterpolate and Google FILM: leave-one-out PSNR,
   light leak on the luma-keyed clips, pumping and crop sheets. 4.25 led the fast fly-over and 4.25-heavy leaked least light on the
   luma-keyed sphere. Flow scale is per clip (`FLOW_SCALE`), never global: scene 12 uses 2; scene 9 flickers at 2 and is on the
   open list. The exporter swaps a clip's URL for its bake through a per-language manifest after checking sha256, length, frame count
   and PTS order; the live player keeps the published clips.
4. **The cut** (`apps/hub/scripts/cut-story-film.mjs`, ladder in `story-cut.ts`). Per language, x264 two-pass to a fixed bitrate
   (the bytes a view costs are known beforehand), High profile, a keyframe every 2 s of the rung's own frames, BT.709 tags, the
   master's AAC copied (one encode of the sound), `+faststart`, no subtitle track in the file because the player draws the karaoke.
   The ladder is one table:

   | Rung | Frame rate | Bitrate |
   |---|---|---|
   | 540p | 30 | 1700 kb/s |
   | 720p | 60 | 3900 kb/s |
   | 1080p | 60 | 7000 kb/s |

   540p keeps exactly every second master frame, which is proven by counting frames and by checking that the last timestamp is one
   30 fps step after the master's. A frame rate that does not divide the master is a refusal. These bitrates keep the quality of
   the earlier 25 fps ladder (1600, 3000, 5500 kb/s) on the same frames, measured on 10 s slices of scenes 4 and 7 with PSNR-Y and SSIM
   per frame and VMAF on a common 30 fps sampling (VMAF's motion term is not frame-rate aware, so a 60 fps rung is never scored whole). The cut also writes the sidecar (pages on the cut's clock, her words on the
   page's clock) and a poster, which is the film's first frame so that the picture does not change when playback starts.
   The karaoke proof: for every frame of the walk, the page and word the sidecar puts under that moment must be the page and word
   the live player showed. Both rules are imported from the shared package, never copied. A cut whose karaoke drifts by one word is
   refused here, not on the page. The published English cut measures 268.484 s, 1080p60, 234.7 MB at 6.99 Mb/s (the top rung).
5. **The browser check** (`apps/hub/scripts/check-story-cut.mjs`). A real browser on the page the way a visitor drives it: the
   chip says the film's length, one press seats one video of the screen language, the karaoke word lights, one Masia sits in the
   hidden seat, PageDown lands on the next page's start, a language switch plays the other file from the start of the same page
   in the same element, the end releases her seat. Desktop 1440x900 and a phone at 390x844 with the iOS-style CSS fullscreen layer.

## Numbers worth quoting

| What | Number |
|---|---|
| Published film (EN) | 268.484 s, 12 scenes, 1080p60 |
| Language lengths | Ukrainian 4:16, English 4:28, German 3:55 |
| Export grid | 60 fps = 16.7 ms, the single `STORY_FILM_FPS` |
| Ladder | 540p30 1700 / 720p60 3900 / 1080p60 7000 kb/s, x264 two-pass, keyframe every 2 s |
| Cadence rule | a hitch of 1/3 or more of the picture's speed, more than once a second = uneven |
| Exact bake | PTS < t and t - PTS <= 11 us; RIFE 4.25; 65 dB against the ncnn build |
| Occluder gate | no exposed black deeper than 2 px, over each clip frame x 9 phases, at 0, +-1 and +-2 frames of drift |
| Scene 4 slow motion | x10, one-frame ramp, particle speeds in one 3.25-21.25 m/s band |
| Scene 5 / 6 bakes | 440 frames, 18.33 s / 581 frames, 24.21 s; both rebuilt with identical bytes |
| Island | 900 frames, 30 fps, 256 spp + denoise, 88.41 s render per frame (92.12 s wall), 23.0 h render + 1.2 h post |
| Scene 8 gates | wheel contact <= 2 px, wheel travel <= 0.5 px, 1185-frame face-occlusion probe |
| Scene 11 gates | seam max abs diff 0, same t gives the same bytes |
| This chapter's media | trailer 9.2 MB / loop 0.6 MB / 12 stills 85-149 KB |

## Limits, and what is not here

- **The harnesses are not in this repository.** They sit in the private Masia monorepo with the player they feed and need its
  checkout, its package install and, for the model-driven ones, API keys. Their commands are quoted as they run there. What runs
  here is the media tooling and the data checks.
- **Nothing was re-rendered for this chapter.** The numbers come from the harness headers, the READMEs next to them, the bake
  hand-off and the landing canon. The ones cross-checked against the published cut are its duration, size, frame rate and the
  scene boundaries (from its sidecar).
- **Some harness numbers are for the Ukrainian voice.** The 47.4 s car render, the 26.9 s page 10, the 27.71 s (693 frames) scene 11
  and the 30 s island flight are the voice lengths the harnesses were tuned on. The English cut gives those scenes 48.5 s (8 and 9
  together), 24.9 s, 27.1 s and 31.5 s. How each clip is trimmed or retimed for the English cut was not traced.
- **Scene 12's nominal path is 22.5 s; the scene runs 19.9 s in the cut.** The header of `flight-city3d.mjs` gives 22.5 s for
  `film11Short`. Where the other 2.6 s go (a later shorter bake or a retime) was not checked.
- **The layer lists for scenes 3 to 6 come from the scene documents and bake notes**, not from the published shots document, so a
  layer may differ in detail from what the player holds today.
- **The sidecar's word alignment is clamped in places.** In scene 2 one whole sentence is aligned into 17.07-17.38 s. The trailer
  cuts there by audio level instead of by word times.
- **Scene 9's exact bake is known to flicker** at flow scale 2 and is on the open list. A passenger-sprite probe in scene 8 still
  needs a second look on a phone-height camera, and scene 11 has the same open item for its tall frame.
- **The model-driven stages are not deterministic.** The deterministic part is everything after a clip exists (matte, compositing,
  occluder, export). A re-generation gives a different clip, which is why every call is logged and every produced file hashed.
- **Single-language checks.** The browser check and the sync gate ran per language with recorded waivers (German pages 7 and 12
  waived the sync gate because the aligner clamped a first word to 0 ms); the canon records which.
- **Some stills carry Ukrainian lettering** (the book cover in scene 1, the "Neighbouring Galaxy" sign in scene 3): it is part of
  the artwork and the same in every language version. Scenes 8 to 10 show illustrated characters in a truck; they are drawings.
