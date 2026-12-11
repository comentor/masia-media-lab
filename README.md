# masia-media-lab

A video editor you drive with prompts. The film is a JSON spec and every edit is a typed tool call, so the same 18 tools
work from the page's prompt box, from a script, or from any MCP client.

![Three prompts re-cut the film: a split, a move, one more second for a scene](editor/docs/demo.webp)

```bash
pnpm i && pnpm dev
```

The page opens on a 4.5-minute animated film and plays its real footage with sound. Three prompts that work on this film
sit under the preview: split a scene at a sentence, move a scene, park one and ask how long the film is now. Click one and
the model answers in 6 to 10 seconds for 4 to 7 cents. The change log lists the tool calls it made, and Play runs the new
cut. Splits fall in the silence between words, so no word is chopped.

The prompt box uses `ANTHROPIC_API_KEY` when it is set (in the environment or in `editor/.env`, which git ignores), and a
signed-in `claude` CLI when one is on `PATH`. The page header says which. With neither, the box says what to run, and the
rest of the page still works. Node 22 or newer and pnpm 10 are all the editor needs.

## How an edit works

A prompt goes to the model together with the editor's 18 tools. Each tool is one pure operation on the spec (split a scene,
reorder, retime, park, place a frame, attach a character) and reports what moved. Larger edits run as a dry run first and
apply only with that plan's hash. Every write checks the spec version, so a stale edit cannot overwrite a newer one.

The editor reads and writes films through a `FilmStore` port. This repository ships a JSON-file store and an in-memory one,
and a database store plugs in at the same seam. Masia's studio, where these tools edited the real film, is being moved onto
this core through such an adapter over its Postgres tables. That work is in progress; the studio does not run on it yet.

More in [`editor/`](editor/): who answers the prompt box, how the footage streams, and the recorded session in numbers.

## The packages

| Component | What it does | Where | Try it |
|---|---|---|---|
| Media editor | A page where a prompt edits the film. The model calls the 18 studio tools over the page's prompt box or MCP, and the preview redraws live on real footage. | [`editor/`](editor/) | `pnpm dev` |
| Film engine | A film is one validated JSON document (FilmSpec v1): scenes, narration, layers, camera keys, transitions. Edits are pure ops with dry runs and optimistic concurrency. | [`spec/`](spec/) | `pnpm --filter @masia-media-lab/spec test` |
| Animation engine | Every frame is a pure function of `t`: one clock, camera paths, transitions, seeded generators. Scrubbing to second 93.2 shows the same pixels as playing up to it. | [`player/`](player/) | `pnpm --filter @masia-media-lab/player dev` |
| Rendering | Headless Chromium on a virtual 60 fps clock, then FFmpeg: a 540p, 720p and 1080p ladder and a word-level caption sidecar. [`docs/rendering.md`](docs/rendering.md) covers each renderer the film used and the number that bounds it. | [`export/`](export/) | `pnpm film render examples/hello-film/hello-film.json --out examples/hello-film/out/hello-film.mp4` |
| Evaluation | Eight PASS/FAIL gates over a finished video: cadence, black and frozen frames, loudness, silence, seams, flicker, the caption sidecar. Each threshold comes from a real failure. | [`gates/`](gates/) | `cd gates && pnpm gates check ../examples/hello-film/out/hello-film.mp4 --no-sound` (that example is silent) |
| Video generation | Generation as a pipeline: named stages, a dollar cap, a content-addressed cache, a log of every call, anchor frames scored for shape drift, interpolation timed to the output frame grid. | [`gen/`](gen/) | `pnpm --filter @masia-media-lab/gen demo` |
| Procedural worlds | An island on real elevation data inside a Gosper outline, rendered in Blender Cycles and checked by a meter that finds seams; a city of 99,360 spheres in three.js, flown by a camera path. | [`island/`](island/) · [`city/`](city/) | `pnpm --filter @masia-media-lab/island demo` |

## Use it as a library

Two packages are built to be published to npm under the `@masia-media-lab` scope. Both are plain ESM with `.d.ts` files,
have no side effects, need Node 22 or newer and take `zod` 4 as a peer dependency.

| Package | What you get |
|---|---|
| [`@masia-media-lab/spec`](spec/) | FilmSpec v1: the zod schema, `validate`, derived time, the camera model and every pure edit op |
| [`@masia-media-lab/studio-tools`](tools/) | the 18 studio tools, `callTool`, and the `FilmStore` port with a JSON-file store and an in-memory store |

They are not on npm yet: the first release waits on the one-time npm setup in [`docs/releasing.md`](docs/releasing.md).
Until then, use them from a clone: `pnpm build && pnpm check:packages` packs both the way a release will, installs the
tarballs into an empty project, imports every entry point and type-checks a consumer against the shipped `.d.ts` files.

```ts
import { emptyFilm } from '@masia-media-lab/spec';
import { MemoryStore, REGISTRY, callTool } from '@masia-media-lab/studio-tools';

const store = new MemoryStore(emptyFilm({ title: 'My film' }));
const { result } = await callTool(REGISTRY, 'studio_scenes_get', {}, { store, actor: 'script' });
```

To keep films somewhere else, implement `FilmStore` (seven methods, the contract is
[`tools/test/film-store.test.ts`](tools/test/film-store.test.ts)) and pass your store to `callTool`. Pin exact versions: until
1.0 any minor release may change an op or a tool. Every release is published from CI with an npm provenance statement and no
stored token; how to make one is in [`docs/releasing.md`](docs/releasing.md). The other packages (player, export, gates, gen,
island, city) are not published.

## Examples

| Example | What it is | Open it |
|---|---|---|
| [`hello-film/`](examples/hello-film/) | A 20.5-second procedural dawn in three scenes: seeded generators, camera moves, transitions, no media files. Start here to read a spec. | `pnpm dev --demo hello-film` |
| [`lore-film/`](examples/lore-film/) | The 4.5-minute film these tools were built around, with its 12-scene harness table. It is the story film of Masia, a family assistant app. | `pnpm dev` |

Watch the lore film's [full English cut](https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4) (4:28,
1080p) or its [50-second trailer](examples/lore-film/media/trailer.mp4).

Each of its scenes was made with whatever engine suited it, and each has a harness: a script that renders the scene as a
function of time and refuses to finish when a check fails.

- **Scenes 1 to 6** are layered scenes in the browser: painted plates, baked model clips, live painters, an occluder fitted
  per frame. They play on a 60 fps virtual clock, so the export seeks every frame exactly.
- **Scene 7** is the island, rendered in Blender Cycles, then cracked into puzzle pieces by a browser pass.
- **Scenes 8 to 11** are deterministic browser renders: a pickup truck through a town, comic strips timed to the voice's
  words, panes flipping in a wave, a papyrus spelled out in twelve-faced letters.
- **Scene 12** is a three.js flight over the sphere city, drawn at `t = i / fps`, never at wall-clock time.

Most edits to the film were made by Claude Code calling the studio tools over MCP, with a person watching the preview. The
editor here is that loop, rebuilt on the open spec so it runs without the product behind it.

## Numbers

| | |
|---|---|
| Editor | 18 tools; a recorded session of 3 prompts made 6 tool calls in 23.6 s for $0.124 |
| Film | 268.484 s, 12 scenes, 81 narration sentences, 3 languages |
| Island | 900 frames at 30 fps, 256 spp, 88.41 s per frame, 23.0 h of render; 3.3 GB of data in 38 content-addressed entries |
| City | 99,360 spheres; the miniature renders 180 frames with identical bytes on every run |
| Delivery | 540p30 at 1700, 720p60 at 3900, 1080p60 at 7000 kb/s, two-pass x264 |
| Gates | the published cut passes all 8 in about 95 s |
| Tests | 802 offline tests in eleven packages, all passing from a clean install; no network, API key or GPU needed (one more runs once the published sidecar is cached) |

## Everything else

```bash
pnpm test                          # every package, offline
pnpm dev --demo lore-short         # a 29-second procedural film in the editor
pnpm --filter @masia-media-lab/gen demo        # a capped, resumable generation run against a fake provider
```

The export, the gates and the film's media scripts need `ffmpeg` and `ffprobe` on `PATH` (with libx264; the export tests also
use libvpx-vp9). The export and the city render drive Playwright's Chromium:
`pnpm --filter @masia-media-lab/export exec playwright install chromium`, once.

## What is here and what is not

The packages are new code written for this repository. They rebuild the ideas of the production tools at a small scale and
carry their own tests. The production harnesses, named in the docs by paths such as `apps/...` and `tools/...`, live in
Masia's private repository and are described here rather than copied. Every image and video in this repository is a frame or
an excerpt of the published film, or a render made by the code here.

The code is under the [MIT license](LICENSE). Frames, stills and excerpts of the film are not; the license file says which.
