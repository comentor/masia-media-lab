# pickup: scenes 8 and 9, a pickup driving through town

Scene 8 ("Human chaos") and scene 9 ("Heart") of the film as one engine: a pickup drives right through a small town, the
family inside reacts on a schedule bound to the words of the narration, and on page 9 comic strips slide in over the
drive. Every frame is a pure function of the params and the time; nothing reads a clock or an unseeded random source.

## The viewer

`pnpm --filter @masia-media-lab/pickup dev` serves the viewer on http://127.0.0.1:5184/ and opens the browser.

```
pnpm install
pnpm --filter @masia-media-lab/pickup dev                       # http://127.0.0.1:5184/, rebuilds on save
pnpm --filter @masia-media-lab/pickup dev -- --port 5185 --no-open
pnpm --filter @masia-media-lab/pickup build:viewer              # pickup/dist/viewer/ (not committed), media/ copied in
```

The page has a time slider per scene (play, pause; arrow keys step 1/24 s, shift + arrow 1 s), the word under the
cursor, live motion knobs (speed, road bumps, body bounce, doll bob and lean, prop springs, bubble flow, strip entry, the
lead of a gag before its word, the freeze) and the list of all gags of both scenes. A tick keeps a gag, untick drops it
(the `gagsOff` param); the time next to a gag jumps there; gags that play at the cursor are lit.

![The viewer at 4.53 s of scene 8](media/readme-viewer.jpg)

Scene 8 at 4.53 s, opened with `pnpm --filter @masia-media-lab/pickup dev` and a click on 4.53 in the gag list: the six
gags that start on the word "chaos." are lit, the bubble still shows the yarn while the next picture starts to flow in.
The `bubbleFlowMs` knob sets how long that flow takes.

![Contact sheet: 8 moments of scene 8, 4 of scene 9](media/readme-sheet.jpg)

The contact sheet: 8 moments of scene 8 and 4 of scene 9, each a gag (or a strip landing) plus a few hundred ms, labelled
with scene, time and gag. `speedPxS` moves the street and turns the wheels together; on scene 9 `stripEnterMs` sets how
long a strip slides in. Made by `pnpm --filter @masia-media-lab/pickup sheet` (headless Chromium, 1024 x 486 px, written
to `pickup/dist/sheet/`; `-- --frames 960` also writes each moment 960 px wide; Chromium once with
`pnpm --filter @masia-media-lab/pickup exec playwright install chromium`).

![Scene 9 at 11.60 s: four strips landed, the wiper stuck up](media/readme-strips.jpg)

Scene 9 at 11.60 s: four strips have landed on their words, the wiper has jerked up and stuck on the windscreen, and the
fifth strip lands on "fixing" at 12.17 s. `stripOvershootPx` sets how far a strip swings past its place before it
settles. Live: the viewer, Scene 9, a click on 11.45 (b6-10) in the gag list.

## How a frame is made

`pickupFrame(params, tMs)` (`src/scene.ts`) returns the whole frame as plain state in px of the 1920 x 1080 design
frame; `drawPickup(ctx, frame, assets)` (`src/draw.ts`) paints it on any 2D canvas, scaled to the canvas width.

- **Words, not milliseconds.** Every gag starts and ends on a word of `data/words.json` (the English cut): `"8:31"` is
  word 31 of page 8 minus `leadMs`, `"9:34:end"` the end of a word, `"+500"` adds 500 ms. A strip lands on the start of
  its word, with no lead. The code holds no time of the schedule; a test reads the sources for one.
- **Two clocks.** The scene clock runs page 8, then page 9 (page 9 starts at the length of page 8). Motion reads τ,
  which stops on the freeze gag and then runs on from the same place; gags read th, which holds on the freeze and then
  follows the voice again.
- **One number rolls everything.** The path of the car is the shift of the near street layer, `speedPxS · τ`. The near
  wheels turn by path / radius, a far wheel turns with the near wheel of its axle, oncoming cars move against the path.
- **Wheels on the road.** The wheel is drawn by code (`src/wheel.ts`: three RGBA layers; the disc turns, the tyre and
  the shade stay). The near wheels stand on the road line. With `roadWavePx` above 0 each wheel follows a row of bumps
  under it and the body rises by the mean of the two.
- **The family.** Five dolls sit in two windows, scaled by their head. Each bobs, leans towards a side or another member,
  hops, changes face, or is replaced by a pose picture for the length of its gag. Props pop in on a spring, tilt, fly
  from one seat to another or rise from the bottom of a window. Each window is drawn on its own canvas and cut by the
  pane mask.
- **The bubble.** A cloud of lobes over the roof follows the body on a damped spring; each new picture flows over the
  last one from `bubbleLeadMs` before its word, and the cloud fades out before page 9.
- **The strips.** Seven panels in three rows; each slides in from its side with a small overshoot, lands on its word and
  then zooms slowly. The middle row keeps a hole for the live Masia layer, which fills with `masia-panel` when the last
  strip lands.

## Params and artifacts

`src/params.ts` is one flat zod schema, `PickupParamsSchema`: every knob, the film's value as its default, and a
description. A param that names an artifact (an image, a sprite pack, a data file, the engine, the wheel) carries
`{ artifact: kinds }` in its zod metadata, as the spec's `artifactParam()` does.

`artifacts.json` lists the scene's artifacts, `src` relative to `spec/examples`, with `sha256` and `bytes` for every
file; the engine and the wheel are code and carry no hash.

## Tests

```
pnpm --filter @masia-media-lab/pickup test        # 22 tests, 2 files, under 2 s here (1.61 to 1.72 s, three runs)
pnpm --filter @masia-media-lab/pickup typecheck
```

They check, over 96 frames of each scene: the lowest opaque pixel of every drawn tyre is within 2 px of the road (also
on a bumpy road); angle x radius of a near wheel equals the path within 0.5 px, frame to frame too, and the near street
layer moves by the same distance; doubling `speedPxS` doubles the path, every layer shift and every wheel angle; the
freeze stops the path and lets it run on. Every gag starts on a word ref; every strip is still sliding 1 ms before the
start of its word and has landed on it; shifting the words of page 9 by 250 ms shifts every strip by 250 ms; the sources
hold none of these times. The same time gives the same frame state and the same list of drawing calls (a recording
canvas, hashed); the wheel layers have the same bytes every time. The artifact list matches the files byte for byte.

## In a film

A layer of a film names the generator `pickup` (`PICKUP_GENERATOR_ID`) and keeps its params flat; `PickupParamsSchema`
validates them. Mounting it in a player takes three calls, all exported from `@masia-media-lab/pickup`:

```ts
const assets = await loadPickupAssets(params, { url: (a) => base + a.src });   // once per layer
const frame = pickupFrame(params, layerTimeMs);                                   // pure, any order
drawPickup(ctx, frame, assets);                                                   // any canvas size, 16:9
```

`params.page` picks scene 8 or 9; the layer time runs from the start of that page.

## Not done / known gaps

- **Simplified against the film.** The turn signal is a steady glow at the two lamps (no lamp mask); the warm glow of
  the town is one soft-light gradient over the far layer; the wiper is two lines drawn only while its gag plays (no glass
  mask); the tape is two plain strips. A new bubble picture fades over the last one instead of the film's pigment wipe.
- **Left out.** Street lamps and lit windows at the end of page 9 (they need light masks), the puddle splash, the arm
  inertia of the dolls, interiors with more than one frame, the tread drawn over the body, the sound, and the live Masia
  layer itself (the hole of the strips is filled with a still picture).
- **The road stays flat.** `roadWavePx` moves the wheels and the body; the street picture under them does not bend.
- **Sizes.** The pictures are copies at the frame's scale or below, WebP; all files of `artifacts.json` together are
  2,969,938 bytes (2.83 MiB).
