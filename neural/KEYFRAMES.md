# Keyframes: approve the pictures first, make video only between them

> **Status: tested on the fakes only.** The fake image model and `fake-ends` ran on two packs: three drawn discs, and 61 frames of the
> city's miniature flight. No image or video model has been called. Every number below comes from those runs. A real model will
> read differently. Above all, the seam bar has not been checked against a model that re-encodes its first frame (below).

A scene is settled one picture at a time, before any video is made. An image model proposes pictures for a moment of the scene (a
keyframe), and a person or an agent approves one. The approval is locked by the picture's sha256. Video is made only for a segment,
which runs between two approved neighbours. The video model starts on the first approved picture and ends on the second. If you
change one keyframe, only its two segments go stale.

```
                 image model            shape gate          a person / an agent
pack frame at t ────────────► candidates ──────────► PASS ─────────► approve: candidate id + sha256 (the lock)
                                                                             │
approved keyframe k ───────┐                                                 │
pack frames k .. k+1 ──────┼──► video model, given a first and a last frame ──► segment run ──► shape gate, flicker,
approved keyframe k+1 ─────┘                                                                    seam gate at both ends
                                                                                                        │
                                                stitch: the picked runs one after another, each keyframe frame once
```

`pnpm --filter @masia-media-lab/neural keyframes -- demo --dir /tmp/keyframes-demo`

The demo needs no model, no GPU and no ffmpeg. It draws a pack of three moving discs (33 frames at 16 fps) and puts keyframes at 0,
1 and 2 s. The fake image model proposes two candidates for each keyframe, and the first one that passes the shape gate is approved.
`fake-ends` then runs both segments, and stitch joins them into 33 frames (17 + 17, less the seam frame). Next, keyframe 2 is approved
again with its other candidate. That makes exactly two segments stale. They run again and are stitched again. The command prints the
board after each step and writes `sheet.png`.

![The board of a fake run on the city's miniature flight](media/keyframes-sheet.jpg)

The sheet above is the same loop run on 61 frames of the city's miniature flight (320x180, keyframes at 0, 1 and 2 s):

```bash
pnpm --filter @masia-media-lab/city control -- --out /tmp/city-pack --flight mini --frames 0..60 --width 320 --height 180
pnpm --filter @masia-media-lab/neural keyframes -- demo --pack /tmp/city-pack --at 0,1000,2000 --dir /tmp/keyframes-city
```

How to read the sheet:
- **Rows 1–3 are the keyframes.** The first picture is the pack's own frame. After it come the candidates: green is the approved one,
  red is one that failed the shape gate, grey is the rest. Keyframe 2's green candidate is the second one, because the demo
  approved it again.
- **Rows 4–5 are the segments.** Each shows five frames of its picked run, from the first frame to the last. The two green frames sit
  on the approved pictures.
- **Row 6 is the stitched clip at eight moments**: 61 frames from 31 + 31, with the frame on keyframe 2 kept once.

## The loop, one command at a time

`pnpm --filter @masia-media-lab/neural keyframes -- plan <pack> --at 0,2000,4000 --dir <board>`

A board is a folder whose record is `keyframes.json`. The steps:

| Command | What it does |
|---|---|
| `plan <pack> --at <ms,...>` | Puts a keyframe `kf-<ms>` on the pack frame at each time, and a segment between each pair of neighbours. Run it again with other times to move keyframes. A keyframe still on the same picture keeps its candidates and its approval, and a segment between two kept ends keeps its hash. `--fps` sets the rate when the pack's manifest has none. |
| `propose <keyframe> --adapter <id>` | Asks an image model for `--count` candidates (seeds from `--seed`). Each picture goes to `candidates/<keyframe>/<id>.png` with its sha256, and the shape gate reads it against the pack frame. An approved keyframe is refused unless `--reopen` is given. Reopening drops the approval. |
| `approve <keyframe> <candidate>` | Locks the keyframe to that candidate: its id and its sha256. A candidate that failed the shape gate is approved only with `--accept-failed`. The command prints which segments went stale. |
| `run <segment> --adapter <id>` | Refused unless both ends are approved and the model takes a first and a last frame (`describe()` says `ends: true`). The approved pictures are read back and checked against their sha256. The model gets the pack's stretch between the two keyframes, the first picture and the last. Its run is read by the shape gate, the flicker gate and the seam gate at both ends. A run that passed is picked unless `--no-pick` is given. `--prompt` sets a new prompt, and another adapter sets a new model. Either one makes the segment's earlier runs stale. |
| `status` | Prints two tables. The keyframes table shows each keyframe's time, pack frame, candidates and approval. The segments table shows each segment's frames, model, runs, pick and state. The state is `waiting`, `ready`, `unpicked`, `current`, `failed` or `stale`, with the reason. `--json` prints the track. |
| `stitch` | Joins the picked run of every segment: the first segment whole, then each later one from its second frame. The clip has the sum of the segments' frames, less one frame per seam. Refused unless every segment is `current`. With `--accept-failed`, a pick that failed a check is let in, but a stale pick never is. `--video` also encodes `output.mp4` (needs ffmpeg). |
| `sheet` | Draws the board as the picture above. |
| `adapters` | Lists the image and video models of this build. |

Exit codes: 0 when done (for `run`, also when the run passed its checks), 1 when a run failed a check, 2 when the command was used
wrongly or refused. The command is `src/keyframes-cli.ts`, the board is `src/keyframe-board.ts`, and the demo is
`src/keyframes-demo.ts`.

## What goes stale, and why

`pnpm --filter @masia-media-lab/neural keyframes -- status --dir <board>`

A segment is made from five things: the two approved pictures, the stretch of the pack between them, the model and the prompt. Its
`inputsHash` is the SHA-256 of `JSON.stringify([from, to, pack, firstFrame, lastFrame, model, prompt])`. Here `from` and `to` are the
approved pictures' sha256, and `pack` is the pack's `contentHash`. Every run keeps the inputs it was made from. A run whose hash is
not the segment's current hash is stale, and `status` gives the reason:
- **Another picture approved for keyframe k** makes the segments k−1 → k and k → k+1 stale (`kf-1000: the approved image changed
  (632d02ba -> be6d7d1e)`). Every other segment keeps its hash and its pick. The first and the last keyframe each have one neighbour.
- **A new model or prompt** for a segment makes that segment's earlier runs stale (`the model changed (fake-ends -> …)`,
  `the prompt changed`).
- **Moved keyframes** (`plan` with other times) give segments new ends or new frames.
- **A new pack** makes every segment stale. The board refuses to run on a pack whose `contentHash` is not the one it was planned on.
  Plan again on the new pack. The hash does not cover single frames of the pack, so a pack changed only outside a segment still
  makes that segment stale.

The contract is `src/keyframes.ts`: the types, and the pure functions `planSegments`, `staleSegments`, `canRun`, `whyNotRun`,
`segmentState` and `trackProblems`.

## The two checks

`pnpm --filter @masia-media-lab/neural exec vitest run test/keyframes.test.ts`

**Shape**: a candidate against the pack frame it stands on. This is the [shape gate](../gates/README.md) a pass uses. It correlates
the frame's geometry edges with the picture's luminance edges. The bar is the lower of 0.65 and the pack's own picture of that frame
(read by the same gate) less 0.1. On the city the fake's six candidates read 0.37 to 0.53, against bars of 0.27 to 0.43. On the discs, a
candidate moved 30 px sideways fails it.

**Seam**: a segment's first and last frames against the approved pictures they must start and end on. Stitch reads the same check
where two segments meet. The bar is the [seam gate](../gates/README.md)'s rule for frames that went through a model: **the mean
|difference| is at most 3 levels, and at most 1 % of the values are more than 32 levels apart.** The bar was set from these runs of
`fake-ends` (grain 2), with the last frame left in place or moved off the approved picture:

| | discs (320x176) | city (320x180) | shape gate on the run |
|---|---|---|---|
| seam held, 5 seeds × both ends | mean 0.99–1.00, 0 % over 32, max 2 | mean 0.99–1.00, 0 % over 32, max 2 | PASS |
| last frame moved 1 px | mean **3.13**, 0.63 % | mean **9.22**, 7.99 % | PASS |
| moved 2 px | mean 4.04, 1.25 % | mean 13.59, 12.5 % | PASS |
| moved 4 px | mean 5.84, 2.50 % | mean 19.73, 18.7 % | FAIL |
| moved 8 px | mean 9.45, 4.98 % | mean 28.72, 27.6 % | FAIL |

So a seam that holds reads a third of the bar. A slip of one pixel is over the bar on both packs, but only just on the discs, which
are mostly flat black. The shape gate lets one and two pixels through, so the seam catches what the shape gate cannot. The strip
below shows, from left to right: keyframe 2's approved picture, the last frame of a run that holds and its |difference| × 8, then the
last frame of a run moved 2 px and its |difference| × 8.

![A seam that holds and one moved two pixels](media/keyframes-seam.jpg)

**Not yet measured:** a real model that starts on a given first frame passes it through its own encoder and decoder, which comes
back a few levels off everywhere. That noise floor is above the fake's 2 levels. The bar is a parameter of `seamOf` (the gates'
`Thresholds`). Measure it on the first real run, as the shape gate's own-reading margin was measured, before trusting a FAIL.

## Plug in an image model

`EXAMPLE_IMAGE_KEY=... pnpm --filter @masia-media-lab/neural keyframes -- propose <keyframe> --adapter example-image --dir <board>`

An image model is one file, `src/adapters/image/<id>.ts`, and nothing else is edited to add one. Its default export is
`{ id, needsEnv, describe, submit, poll }`, as a video model's is ([Plug in your model](README.md#plug-in-your-model)). The
difference is what it gets and what it gives back:
- `submit(control, options)` gets the keyframe's control frame: the pack, the frame number, and the frame's picture, mask, depth and
  normals as files.
- `poll` answers `done` with one PNG (`image`) at the pack's size.

It runs inside the video runner as a clip of one frame, so the key, `job.json`, polling, the deadline and cancelling are handled the
same way. The key is read from the environment only, and never written to the board. `fake` (`src/adapters/image/fake.ts`) regrades
the pack's own picture per seed. `shiftPx` moves it, which makes a candidate the shape gate must catch. The example is
`test/fixtures/adapters/image/example-image.ts`. The tests run it against recorded answers, without its key and with it, and check
that the key appears in no file.

A **video model for segments** is a video adapter (`src/adapters/<id>.ts`) whose `describe()` says `ends: true`. It reads
`firstFrame` and `lastFrame` (PNG bytes) from its job options. `fake-ends` (`src/adapters/fake-ends.ts`) is one: it blends from the
first picture to the last over the pack's own frames, with a seeded grain. `shiftPx` and `shiftFrames` move the frames you name,
which makes a seam the gate must catch.

## The studio tools

`pnpm --filter @masia-media-lab/studio-tools exec vitest run test/tools.keyframes.test.ts`

`tools/src/keyframes.ts` keeps the same track on a scene, as `keyframes`, next to `artifacts` and `neural`. It has five tools, each
of which previews first and then writes with the preview's `planHash`:

| Tool | What it does |
|---|---|
| `studio_keyframe_add` | Adds a keyframe on a frame of the scene's control pack. The first keyframe names the control pack's artifact, and its `sha256` must be the pack's `contentHash`. |
| `studio_keyframe_propose` | Adds candidates, as `keyframes propose --json` prints them. An approved keyframe takes more only with `reopen: true`. |
| `studio_keyframe_approve` | Approves a candidate. The preview's `stale` lists the segments it would make stale. |
| `studio_segment_run` | Adds a run, as `keyframes run --json` prints it. Refused unless both ends are approved and the run was made from them. |
| `studio_keyframes_get` | Reads every keyframe and every segment, with its state and the reason. |

The tools do not make pictures or video: the command does, and the tools keep the record. The track is part of the film schema:
`Scene.keyframes` (`KeyframeTrackSchema` in the spec package, which `src/keyframes.ts` and the tools both take their types from),
and `validate` checks its control pack and its approvals. The pure functions (hashes, the segment state) are a copy on the tools'
side, and a test runs both copies on the same tracks. `KEYFRAME_TOOLS` is in the studio `REGISTRY`, and `studio_frame_scene_read`
returns a scene's keyframes with the rest of it.

## Tests

`pnpm --filter @masia-media-lab/neural test` runs them with the rest of the package: 17 in `test/keyframes.test.ts`. The tools
add 12 in `tools/test/tools.keyframes.test.ts`. They cover:
- an approval is its picture's hash, and a changed file is refused;
- approving another picture for keyframe k makes exactly k−1 → k and k → k+1 stale, and every other hash stays the same;
- `run` refuses a segment whose end is not approved;
- `stitch` gives the sum of the segments' frames less the seams (5 + 5 + 9 − 2 = 17);
- the seam gate fails on a last frame moved 2 px, which the shape gate passes;
- a candidate moved 30 px fails the shape gate and is not approved;
- the image models' registry;
- an image model plugged in as one file, run on recorded answers;
- the command's exit codes.
