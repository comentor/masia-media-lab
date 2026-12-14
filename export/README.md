# @masia-media-lab/export

Turns a FilmSpec into an mp4 master, a cut ladder of smaller mp4s and a JSON cue sidecar. The frames come from the
player the dev page runs (`@masia-media-lab/player`), driven one instant at a time by Playwright, so export and preview agree.

```
spec.json -> frame grid -> Chromium + player (virtual clock) -> PNG/raw frames -> ffmpeg -> master.mp4 -> ladder
                                                                                      \-> master.cues.json
```

## Prerequisites

`ffmpeg` and `ffprobe` on the PATH (with libx264; the tests also use libvpx-vp9), Node 22 or newer, and the browser:

```
pnpm install
pnpm --filter @masia-media-lab/export exec playwright install chromium     # once
```

## Commands

Run from the repository root. Relative paths resolve against the directory you ran the command in.

```
pnpm --filter @masia-media-lab/export film render spec/examples/lore-short.json --out export/out/x.mp4 [--fps 30] [--from 2 --to 5]
pnpm --filter @masia-media-lab/export film render spec/examples/lore-12.json --scene s07 --layers engine --out export/out/s07.mp4 [--from 19 --to 22]
pnpm --filter @masia-media-lab/export film mix examples/hello-film/hello-film.json --out out/hello.wav [--lang en] [--loudness=-14] [--plan]
pnpm --filter @masia-media-lab/export film cut export/out/x.mp4 [--out DIR] [--rungs 540p30,720p60,1080p60]
pnpm --filter @masia-media-lab/export film still spec/examples/lore-short.json --at 26.6 --out out/frame.png
pnpm --filter @masia-media-lab/export film hash spec/examples/lore-short.json --at 1.5 --at 1.5
pnpm --filter @masia-media-lab/export film cadence --clip-fps 24 --film-fps 30
pnpm --filter @masia-media-lab/export test                                  # 76 tests, needs the browser and ffmpeg
```

`render` also takes `--scale K` (canvas size as a multiple of the spec's, so `--scale 1.5` turns 720p into 1080p),
`--lang`, `--captions off|sentence|karaoke` (off by default), `--capture png|raw`, `--crf`, `--no-masia`, `--no-audio`,
`--loudness=LUFS` (bring the mix to a loudness, see Sound), `--channel chrome` (installed Chrome, not the bundled Chromium) and `--root DIR` (what `/repo/` serves).

**One scene.** `--scene ID` renders that scene alone, from its first frame to its last; with it, `--from` and `--to` are seconds
inside the scene. `--layers film` (the default) plays the scene's layers as the film has them. `--layers engine` plays what the lab's
engines draw instead: in that scene the engine layers (`island`, `city`, `sphere`, `pickup`, `comic-flip`, `papyrus`) are turned on,
every other layer is parked and the transition in becomes a cut, in a copy of the spec written next to it (so relative `src` paths
resolve as for the film) and removed when the render ends; the spec file itself is not touched (`src/scene.ts`). A scene with no
engine layer, a parked scene or `--layers` without `--scene` is refused. The editor's "Render scene" and the tool
`studio_scene_render` call the same function and put the video back into the film as a new parked video layer of the scene.
`test/scene.test.ts` renders 0.2 s of a city scene in engine mode at 320x180 and checks that the first frame holds the city and
none of the scene's own colour.

## Pipeline

1. The spec is validated (`parseFilmSpec`); the frame grid is `frameAtMs(k, fps)` for the frames of `--from` to `--to`.
2. `player/capture.html` is built once with `vite build` into `export/.cache/player-dist` and rebuilt only when a
   source under `player/`, `spec/` or `city/src` is newer than the last build (the city is a lazy chunk of the page, fetched only by a film with a `city` layer).
3. A loopback server serves that build at `/` and the spec's repository, read-only, at `/repo/` (Range requests
   included, which video layers need). It answers only a loopback host name and never serves `.git` or an `.env` file.
4. Chromium starts with `--force-color-profile=srgb --font-render-hinting=none --disable-lcd-text --disable-gpu`:
   fixed colour management, glyph placement and a software canvas. A `city` layer needs WebGL. Under those flags Chromium reported
   `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` for its WebGL renderer on the Windows machine this was measured on (one reading), so the
   3D layer is drawn in software too; the flags are the same for it, nothing was added for it. A browser that cannot make a WebGL context cannot draw the city: see the next step.
5. If the film has a `city` layer and the page could not make its 3D world (no WebGL context, or the city's chunk did not load), `render`, `still` and `hash` stop with the reason
   before they write a frame: a master with a placeholder card where the city should be would pass for a finished film. (A missing picture or clip stays a warning.) `test/city-layer.test.ts`
   runs this in a real browser started with `--disable-3d-apis`, and `test/render-output.test.ts` checks the policy with the browser mocked.
6. For each frame the page is asked `__MML__.frame(t)`. It runs `prepare(t)` (video decode, async), then `renderAt(t)`
   (sync, pure) and returns the pixels. The next frame is requested while the current one is written to ffmpeg's
   stdin, which applies backpressure. If a frame read a wall clock or `Math.random`, the capture throws.
7. Master: libx264 CRF 16, preset medium, yuv420p, BT.709 tagged, a keyframe every 2 s, `+faststart`,
   `-fflags +bitexact -map_metadata -1` (no encode date in the file). The film's sound in `--lang` is mixed first
   (next section) and muxed as AAC; a film with nothing to hear gets no audio stream.
   ffmpeg writes `<out>.part`, and the master takes its name only when ffmpeg has finished, so a render that fails
   leaves the previous master as it was.
8. The master is read back with ffprobe (size, rate, frame count, audio); a mismatch is printed as a warning.

PNG is the default capture format: lossless, so the mp4 equals the raw one, and 5x faster at 1080p. Measured on 3 s of
1080p60: raw 7.8 frames/s, PNG 38.4 frames/s, identical mp4 SHA-256. `--capture raw` stays for the byte-equality test.

## Sound

`film mix` (and `render`, before it encodes) mixes every clip of `audioTimeline(spec, lang)` from `@masia-media-lab/spec`:
the picked voice take of each sentence (or the scene's own take, played from its speech start in the file), the scenes'
effects, the video layers' own sound and the bed. The plan
(`mixPlan` in `src/mix.ts`) is pure: the same spec, language and excerpt give the same inputs and the same filter graph,
string for string (`test/mix.test.ts` asserts it), and `--plan` prints it. Per clip: `atrim` from its source offset,
`atempo` for a retimed video (a chain inside 0.5..2), `atrim` to its film length, `volume` for its gain, then the bed's
fades and its duck as one straight-line gain envelope evaluated on 256-sample frames, and `adelay` to its film time.
`amix` sums the clips without normalising them. The duck is computed from the voiced sentences' windows in the spec,
not by a compressor that listens to the voice, so a mix is the same bytes every run (the test renders it twice).
The master is 48 kHz stereo, 24-bit WAV.

- A clip whose file is not on disk is a warning and silence on that clip; the rest plays. A muted layer and a video
  without a sound stream are left out without a warning.
- `--loudness=LUFS` (with `=`: the value starts with a dash) measures the mix with the gates' meter and applies one static
  gain towards that integrated loudness. When the gain would take the true peak past the gates' ceiling (-1 dBTP), a
  lookahead limiter (`alimiter`, 5 ms attack, 50 ms release, no auto level, its delay compensated) holds the sample peaks
  1 dB under it, and the gain is corrected once for what the limiter took. `examples/hello-film` measured -22.5 LUFS mixed,
  got +8.5 dB with the limiter, and came out at -14.1 LUFS and -1.8 dBTP; the mix of its 20.5 s took 0.93 s and gave the same
  SHA-256 on a second run (Apple M4 Max).
- One master per language: `--lang` picks the takes; the effects, the footage and the bed are the same in every one.

## The ladder

`film cut` takes one master to up to three rungs, each x264 two-pass (preset slow, High profile, maxrate 1.5x and
bufsize 2x the target, 2 s keyframes). A rung is cut only if the master is at least as tall and as fast: the ladder
goes down, it never invents pixels or frames. Integer frame-rate ratios drop frames (`framestep`); others use `fps`.

| rung | size | fps | target kbit/s | measured from a 1080p60 master (6 s) |
|---|---|---|---|---|
| 540p30 | 960x540 | 30 | 1700 | 180 frames, 1540 kbit/s |
| 720p60 | 1280x720 | 60 | 3900 | 360 frames, 3894 kbit/s |
| 1080p60 | 1920x1080 | 60 | 7000 | 360 frames, 6246 kbit/s |

Each rung is probed after it is written; two-pass landed within 1 % over to 11 % under its target here. A 720p30
master yields only 540p30 and `film cut` prints why the other two are skipped. For all three rungs, render the master
at 1080p60 (`--scale 1.5 --fps 60` on a 720p30 spec).

## Cue sidecar

`render` writes `<name>.cues.json` next to the mp4 (`cut` copies it beside the rungs; film time is the same in every
rung). Captions are never burned into the picture: a consumer reads the file for subtitles, karaoke or search.

```
{ "format": "mml-cues/1", "timing": "estimated", "fps": 30, "size": {...}, "durationMs": 5000, "languages": ["en"],
  "scenes": [{ "id", "title", "startMs", "endMs" }],
  "cues": [{ "id", "sceneId", "startMs", "endMs", "text": { "en": "..." }, "words": { "en": [{ "text", "startMs", "endMs" }] } }] }
```

Times are milliseconds from the first frame of the mp4. For an excerpt, cues outside it are dropped and cues that
straddle an edge keep their true times (the first may start below 0). Word times are an estimate, weighted by
characters inside the sentence's span, not forced alignment of a narration; the `timing` field says so.

## Measured

On the machine that wrote this (software canvas, one Chromium, one ffmpeg), PNG capture. The timings, the sizes and the mp4
comparison are the author's runs, record not kept. The frame-hash row is asserted by the test suite, and `test/determinism.test.ts`
renders a 2 s excerpt twice and compares its raw frame bytes:

| job | result |
|---|---|
| `render` lore-short, 720p30, all 882 frames | 15.5 s (57 frames/s), 2.95 MB, 802 kbit/s |
| `render` lore-short 0-6 s, `--scale 1.5 --fps 60` (1080p60) | 360 frames in 9.0 s (39.8 frames/s), 0.72 MB |
| `render` lore-12 10.5-15.5 s at 1080p60, with its watercolour images | 300 frames in 39.8 s (7.5 frames/s), 5.98 MB |
| `cut` of the lore-short master | 540p30 only: 6.29 MB, 1713 kbit/s for a 1700 target |
| `render` the same 1 s excerpt twice | identical mp4 SHA-256 |
| `hash` the same instant twice, and in a fresh browser | identical frame hash (the test suite asserts both) |
| `still` of lore-short at 26.6 s | 1280x720 PNG, 128 KB (ffmpeg recompresses the browser's 240 KB) |
| `render` of `examples/city-flight` (a 3D `city` layer), 1280x720p30, all 360 frames | 140.6 s (2.6 frames/s), 29.59 MB, 19,726 kbit/s (software GL; one run) |

## How the 268-second film was exported

The finished film is 268,484 ms. At 60 fps that is `framesBefore(268484, 60)` = 16,110 frames. It was exported the same
way by the private production compositor ([`docs/rendering.md`](../docs/rendering.md)): the player built with Vite,
Playwright stepping the virtual clock one frame at a time at 60 fps, every frame piped to ffmpeg, then the master cut
into the x264 two-pass ladder above, with the cue sidecar beside it. This package rebuilds that path. The film's
structure and one still per scene are in this repository (`examples/lore-film/media`), so
`film render spec/examples/lore-12.json` renders the film's timing and camera moves over those stills, not the
published frames: the clips and harness layers are not here, and the spec carries no sound, so that render is
silent. As an extrapolation, not a measurement: at the 7.5 frames/s of the excerpt above, 16,110 frames take about
36 minutes of capture on this machine.

## Not done / known gaps

- Text is rasterized by the browser, so frames follow the installed fonts and the Chromium build. Identical on one
  machine; not promised across machines. Playwright is pinned to 1.60.0 for that reason.
- One browser renders one film. There is no sharding yet; `--from` and `--to` render any range, but joining ranges
  is left to the caller.
- The bundled Chromium decodes H.264 and VP9 here: the video test plays a generated clip of each frame-accurately
  (x1, x0.5, from an offset). On a browser build that cannot open H.264 the layer is reported as missing media and
  drawn as a placeholder, and the H.264 case of that test skips itself.
- The render tests (the determinism file, the video file and the city-layer file) skip themselves on a machine with no ffmpeg or no Chromium, so the
  rest of the suite still runs there. With `MML_REQUIRE_RENDER=1` in the environment, which CI sets, a missing tool fails the run
  instead, and so does an H.264 clip the browser cannot decode.
- A missing image or clip never fails a render; it is drawn as a placeholder and listed as a warning. A `city` layer whose 3D world cannot be made does fail it, before any frame is written.
- The capture build in `export/.cache/player-dist` is not locked across processes. Two renders started together right
  after a change under `player/`, `spec/` or `city/src` can both rebuild it, and one can empty the folder while the other's page
  loads from it; that render then fails with "the capture page did not define its API: not loaded: 404 …". Start the
  second one after the first has opened its page, or run one render first. The tests build it once, before they start.
