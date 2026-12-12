# @masia-media-lab/player

The film runtime: a FilmSpec goes in, the picture at any instant comes out. Canvas 2D, a 2.5D camera, crossfade and
dip transitions, seeded procedural generators, text and caption layers, a placeholder glyph for the character, and
frame-accurate video through MediaBunny and WebCodecs. `renderAt(t)` is a synchronous, pure function of `t`; it never
reads a clock.

![A frame of lore-short at 26.6 s: the island, the boats, a caption layer, the character glyph](media/lore-short-26s.png)

Rendered by `pnpm --filter @masia-media-lab/export film still spec/examples/lore-short.json --at 26.6 --out player/media/lore-short-26s.png`.

## Run

```
pnpm install
pnpm --filter @masia-media-lab/player dev        # dev page with a scrubber: plays spec/examples/lore-short.json
pnpm --filter @masia-media-lab/player test       # 130 tests, no browser, no network
pnpm --filter @masia-media-lab/player typecheck
```

The dev page takes `?spec=<url>` for another film; the repo is served read-only under `/repo/`, so a spec's relative
`src` paths resolve as they do in the export. That folder answers only a `localhost`, `127.0.0.1` or `[::1]` host, and
never serves `.git` or an `.env` file, however Windows may spell it (`.GIT`, `.git.`, `.env::$DATA`, `GIT~1`), nor a file whose real
path, after links, is one of those or outside the folder.

## Time model

- Film time is an integer millisecond. Scene i+1 starts at `start + durMs + pauseMs` of scene i (`sceneSpans`, from
  `@masia-media-lab/spec`; the player, the export and the ops all read the one function). Inside a pause the scene's local time
  stays on its last millisecond, so the last frame holds.
- Frame k of an f-fps film is sampled at `ceil(k * 1000 / f - 1e-6)` ms (`frameAtMs`). `ceil`, not `round`: at 60 fps
  the exact frame starts fall on thirds of a millisecond, and rounding would hold a 30 fps clip 3-1-2 frames instead of
  2-2-2.
- `VirtualClock` is a frame counter that moves only when told: the export steps it once per captured frame.
  `PlaybackClock` is the dev page's real-time clock; it is handed the `requestAnimationFrame` timestamp and reads
  nothing itself, so it is testable without a browser.
- `makeSlowmoClock({ bangMs, rampMs, rate })`: world speed 1 before the ramp, an ease-out cubic down to `rate` at the
  bang, `rate` after it. The world time is the closed-form integral of that rate (inverse by 60-step bisection), so
  every effect that reads it stays in step. At `rate` 0.1, one world second passes in 10 film seconds after the bang.
- `bandSpeed` is the log-band speed law: effects arrive with nominal speeds 0.2 to 120 (a 600x spread), slowed by one
  factor they would still differ 600x on screen. The law maps them monotonically into 3.25 to 21.25, a 6.54x spread:
  order kept, spread squeezed, outside values clamped to the band edge.

## Camera

Keys are `{ tMs, x, y, zoom, rotDeg?, ease? }`. Before the first key and after the last the camera holds. The ease of
the key that starts a span applies to that span (default linear), and zoom interpolates geometrically, so a 1 to 1.5
push-in is at 1.2247 (the square root of 1.5) at its midpoint, not 1.25. The numbers below are `sampleCamera` and
`layerView` at the midpoint of `x: 0 to 0.1`, `zoom: 1 to 1.5`, `inOutSine`:

| layer z | parallax p = 1/(1+z) | x shift (frame widths) | scale |
|---|---|---|---|
| -0.5 (closer) | 2 | 0.1000 | 1.449 |
| 0 (focal plane) | 1 | 0.0500 | 1.225 |
| 1 | 0.5 | 0.0250 | 1.112 |
| 3 | 0.25 | 0.0125 | 1.056 |
| 10 | 0.091 | 0.0045 | 1.020 |

Text layers ignore the camera. `applyLayerView` turns a view into one canvas transform about the frame centre; a test
checks it against a direct point projection.

## Transitions

A scene's `transitionIn` covers its first `ms`; the outgoing scene is drawn as its held last frame. At progress p:

- crossfade: the incoming scene at alpha p over the opaque outgoing frame, a straight mix that keeps full brightness
  (alpha 0.5 at the midpoint).
- dip: the black overlay rises 2p to 1 at p = 0.5 while the outgoing scene shows, then falls 2 - 2p under the incoming.
- cut: nothing. The film's first scene has no outgoing scene; a crossfade or dip fades it in from black over its `ms`.

Text layers fade in and out over 300 ms, except a fade-out where the layer runs to the end of its scene.

## Generators

All five are pure functions of their params and time. Randomness is a seeded mulberry32 from the layer's `seed`
param, plus a stateless integer hash for per-star values, so draw order never matters. The five: `gradient` and
`solid`; `starfield` (count, seed, twinkle, drift in frame widths per second); `traffic` (lanes of moving dots);
`gosper`. Drift and speed are frame widths per second, radius a fraction of the frame height. The Gosper island is
built exactly from Eisenstein-integer hex cells: order n has 7^n cells and 6 * 3^n boundary edges (order 4: 2,401
cells, 486 edges), traced by `drawOnMs`. A reserved param `timeOffsetMs` shifts any generator in time.

## Determinism

- No `Date.now`, `performance.now` or `Math.random` inside `renderAt`. A tripwire (`countWallReads`) counts those calls
  while a frame renders; the tests assert zero, and a source scan fails if such a call appears in the render path.
- Two renders of one instant make identical canvas call sequences (a recording context, in Node, no browser).
- In a real browser (`pnpm --filter @masia-media-lab/export test`): the same instant gives the same SHA-256 across fresh browsers,
  and a 2 s excerpt of lore-short rendered twice (60 frames, 221,184,000 bytes of RGBA) is identical byte for byte.
- Not promised: text is rasterized by the browser, so it follows the installed fonts and the Chromium build. The
  export pins Playwright 1.60.0 and a software canvas; identical on one machine, not guaranteed across machines.

## Video

MediaBunny demuxes and WebCodecs decodes. A video element is not used because a `currentTime` seek lands on the
nearest decodable frame, asynchronously, and differs between browsers. The rule is the one the cadence predictor
assumes: the frame drawn at t is the last one whose start is at or before t. `prepare(t)` decodes (async); `renderAt`
only reads the cache, so drawing never waits. `export/test/video.test.ts` plays a 48-frame clip that carries its own
frame number, once encoded as VP9 and once as H.264, at x1 and at x0.5 from an offset, and reads the drawn frame number
back from the pixels; both pass in the bundled Chromium.

## Cadence prediction

`predictFilmCadence(spec, ...)` walks the film's frame grid and counts how many clip frames pass per film frame. A
layer is irregular when the picture jolts at least once a second and a jolt changes its speed by 33 % or more.
`pnpm --filter @masia-media-lab/export film cadence --clip-fps 24 --film-fps 30` runs the same check on three numbers:

| clip | film | rate | verdict |
|---|---|---|---|
| 24 fps | 30 fps | 1 | irregular: 5.9 jolts/s, spread 0.62 |
| 24 fps | 60 fps | 1 | irregular: 3:2 pulldown, 11.9 jolts/s |
| 30 fps | 60 fps | 1 | calm: every clip frame held twice |
| 24 fps | 25 fps | 1.12 | irregular: advance 1 to 2, 1.8 jolts/s |

## Layout

`src/time` (clocks, camera, transitions, retime, cadence) and `src/gen` are DOM-free and run in Node
(`@masia-media-lab/player/engine`); `src/render` draws; `src/player.ts` owns the canvas and assets; `src/capture.ts` is the page
API the export drives; `src/dev` is the dev page.
