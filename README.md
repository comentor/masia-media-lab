# masia-media-lab

![Ten seconds of the film, seven scenes](examples/lore-film/media/trailer-preview.webp)

A 4.5-minute animated film built as code: twelve scenes, six render engines, and one JSON spec that a player, an exporter,
a set of quality gates and a prompt-driven editor all read.

The film is the story film of Masia, a family assistant app. Watch the
[full English cut](https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4) (4:28, 1080p) or the
[50-second trailer](examples/lore-film/media/trailer.mp4). This repository rebuilds the pieces that made it as small, tested packages that
run from a clone, and documents the production harnesses that stay in Masia's private repository, with their real numbers.

## Seven components

| Component | What it shows | Where | Try it |
|---|---|---|---|
| Film engine | A film is one validated JSON document (FilmSpec v1): scenes, narration, layers, camera keys, transitions. Edits are pure ops that report what moved, with dry runs and optimistic concurrency. | [`spec/`](spec/) | `pnpm --filter @mml/spec test` |
| Animation engine | Every frame is a pure function of `t`: one clock, camera paths, transitions, seeded generators. Scrubbing to second 93.2 shows the same pixels as playing up to it. | [`player/`](player/) | `pnpm --filter @mml/player dev` (a scrubber on the short film) |
| 3D island | Scene 7: a procedural island on real elevation data, a Gosper outline, a welded seam and a meter that finds seams, 900 Blender frames. Scene 12: Masia's sphere city in three.js, flown by a camera path. | [`island/`](island/) · [`city/`](city/) | `pnpm --filter @mml/island demo` |
| Video generation | Generation as a pipeline: named stages, a dollar cap, a content-addressed cache, a log of every call, anchor frames scored for shape drift, exact-time interpolation. A local GPU and hosted models sit behind one provider seam. | [`gen/`](gen/) | `pnpm --filter @mml/gen demo` |
| Media editor | An experimental page where a prompt edits the film. The model calls the same 18 studio tools that edited the real film, over MCP or the page's own prompt box, and the preview redraws live. | [`editor/`](editor/) | `pnpm --filter @mml/editor dev` |
| Evaluation | PASS/FAIL gates over a finished video: measured series in, a verdict and the frame that failed out. | [`gates/`](gates/) | `cd gates && pnpm gates check <video.mp4>` |
| Rendering | Where each picture is rendered (FFmpeg, headless Chromium, Three.js, Blender Cycles, RIFE, Remotion) and the number that bounds each. | [`export/`](export/) · [`docs/rendering.md`](docs/rendering.md) | `pnpm --filter @mml/export film render spec/examples/lore-short.json --out export/out/short.mp4` |

The twelve scenes, each with its engine, its harness and the checks it gates on, are in [`examples/lore-film/`](examples/lore-film/).

## How the film was made

Each scene is made with whatever engine suits it, and each has a harness: a script that renders the scene as a function of
time and refuses to finish when a check fails.

- **Scenes 1 to 6** are layered scenes in the browser: painted plates, baked model clips, live painters, an occluder fitted per
  frame. They play on a 60 fps virtual clock, so the export seeks every frame exactly.
- **Scene 7** is the island, rendered in Blender Cycles, then cracked into puzzle pieces by a browser pass.
- **Scenes 8 to 11** are deterministic browser renders: a pickup truck through a town, comic strips timed to the voice's words,
  panes flipping in a wave, a papyrus spelled out in twelve-faced letters.
- **Scene 12** is a three.js flight over Masia's sphere city, drawn at `t = i / fps`, never at wall-clock time.

Most edits to the film were made by Claude Code calling studio tools over MCP against the spec, with a person watching the
preview. The editor here is that loop, rebuilt on the open spec, so it can be run without the product behind it.

## Numbers

| | |
|---|---|
| Film | 268.484 s, 12 scenes, 81 narration sentences, 3 languages |
| Island | 900 frames at 30 fps, 256 spp, 88.41 s per frame, 23.0 h of render; 3.3 GB of data in 38 content-addressed entries |
| City | 99,360 spheres; the miniature renders 180 frames with identical bytes on every run |
| Delivery | 540p30 at 1700, 720p60 at 3900, 1080p60 at 7000 kb/s, two-pass x264 |
| Tests | 705 offline tests in nine packages, all passing from a clean install; no network, API key or GPU needed |

## Quickstart

Node 22 or newer and pnpm 10. Clone this repository, then:

```bash
pnpm install
pnpm test                          # every package, offline
pnpm --filter @mml/editor dev      # the editor at http://localhost:4310
pnpm --filter @mml/gen demo        # a capped, resumable generation run against a fake provider
```

The export, the gates and the film's media scripts need `ffmpeg` and `ffprobe` on `PATH` (with libx264; the export tests also use
libvpx-vp9). The export and the city render drive Playwright's Chromium: `pnpm --filter @mml/export exec playwright install chromium`, once. The editor's prompt box needs `ANTHROPIC_API_KEY`; without it, drive the editor from any
MCP client with `node editor/bin/mcp.mjs`.

## What is here and what is not

The packages are new code written for this repository. They rebuild the ideas of the production tools at a small scale and
carry their own tests. The production harnesses, named in the docs by paths such as `apps/...` and `tools/...`, live in Masia's
private repository and are described here rather than copied. Every image and video in this repository is a frame or an excerpt
of the published film, or a render made by the code here.
