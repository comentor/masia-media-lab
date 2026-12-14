# hello-film

A 20.5 s film whose picture needs no media files. Everything on screen is drawn by the engine from one JSON file: a gradient sky,
a seeded starfield, Gosper-island ridges, a seeded flock of dots, three scenes with camera moves, a dip and two crossfades, and
three captions about how the spec works. Its sound is an English voiceover in a stock voice of a local speech model and two
generated effects, recorded in the same file as takes and effects (`media/`, 840 KB; made as [`sound/`](../../sound/README.md) says).

![Scene 2 at 12 s: the sun between two ridges, with its caption](still.png)

Render it from the repository root (needs `ffmpeg` on `PATH` and Playwright's Chromium, see [`export/`](../../export/README.md)):

```bash
pnpm film render examples/hello-film/hello-film.json --out examples/hello-film/out/hello-film.mp4 --loudness=-14
```

On an Apple M4 Max that took 7.3 s for 615 frames at 1280x720 and 30 fps (3.79 MB, sound at -14.1 LUFS). The still above came
from the same engine, and the same instant gives the same frame hash every time:

```bash
pnpm film still examples/hello-film/hello-film.json --at 12 --out examples/hello-film/still.png
```

[`hello-film.json`](hello-film.json) is the whole film. Open it in the editor with the steps in [`../README.md`](../README.md).
`pnpm --filter @masia-media-lab/example-hello-film test` checks that it validates, keeps its three captions, voices every sentence
with a take that fits, and that every sound file has the size and SHA-256 the film records.

## Not done / known gaps

- The voice is a stock voice of a local speech model, not a performance; the two effects are generated from a seed.
- The film is 20.5 s of generators and captions: no video layer, no engine layer, no music bed.
- The render numbers above are from one machine, one run.
