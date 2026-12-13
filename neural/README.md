# neural: a model that is handed the control pack, and a gate that checks it kept the shapes

> **Status: built and tested without a model, NOT YET RUN on one.** The control video, the ComfyUI workflow, the wiring through
> [`gen`](../gen/)'s local provider and the shape gate in [`gates`](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry) are
> tested end to end against a fake worker and against controls made from the pack's own frames. No ComfyUI, no GPU and no Wan weights
> have touched any of it from this repository. Every `LIVE_RUN_*` marker below is where the first live run's numbers and picture go.
> [`city/`](../city/README.md#the-control-pack) still says that no model has consumed the pack; that stays true until a live run is
> written into this file.

The city package writes, per frame of its camera flight, the picture, the depth of every pixel, the normals and an object mask. This
chapter hands the depth of a flight to a local video model that restyles it, and then scores whether the model's frames kept the
geometry the pack knows exactly.

```
city control pack ──► depth control video (8-bit, near = bright) ──┐
(seed, 81 of 180 flight frames,                                    ├──► ComfyUI (Wan 2.2 Fun Control 5B) ──► 81 frames
 1280x704)         ──► reference first frame (the beauty frame 0) ─┘            via gen's local provider
        │                                                                                       │
        └──────────────────────── the pack stays as ground truth ──► shape gate (gates) ◄───────┘
                                                                          │
                                         report.json · contact.png · output.mp4 · exit code
```

## Run it

Node 22 or newer, pnpm 10, `ffmpeg` with libx264 on the `PATH`, and the city's Chromium (once:
`pnpm --filter @masia-media-lab/export exec playwright install chromium`).

```bash
pnpm install

# no worker: a fake ComfyUI in this process answers with the pack's own beauty frames. Everything but the model runs.
pnpm neural:run -- --dry --out neural/out/dry

# the live pass, against a ComfyUI that has the three model files (below)
pnpm neural:run -- --url http://127.0.0.1:8188 --seed 1 --out neural/out/seed1
```

`--out` takes any directory. The live command is the whole pass: it renders the pack (81 frames at about a second each), makes the
control video and the reference frame, uploads both, queues the graph, polls, fetches the 81 frames, encodes them, runs the shape gate
and writes the report. It exits 0 when every frame's score reached the bar, 1 when the gate failed, 2 on bad usage or a broken run.
`pnpm neural:run -- --help` lists the options: `--frames` (4k + 1, default 81), `--size` (default 1280x704), `--fps` (16), `--stride`,
`--steps` (20), `--cfg` (3.5), `--shift` (8), `--prompt`, `--negative`, `--unet`, `--clip`, `--vae`, `--min-correlation` (0.65),
`--timeout-min` (45), `--reuse` (keep a pack already rendered for the same request). `--seed` is both the city's seed and the
sampler's. A second run of the same request into the same `--out` is a cache hit in `gen`: the worker is not called again.

A dry run of the full 81-frame clip took 164 s on the machine this was written on (software GL, one run): 101 s rendering the pack and
making the control video, 7 s encoding, 43 s in the gate, the rest the fake worker; `control.mp4` came to 7.5 MB. A live run adds the
model's time to that, which nobody has measured.

`pnpm --filter @masia-media-lab/neural controls --out <dir>` is the other command: it renders the pack for a seed and for the next seed,
makes the controls below from the pack's own frames (itself, regraded, the other seed, shifted, mirrored, blurred) at the clip's full
length, scores each with the gate and prints every control's lowest, median and highest frame against the bar. It needs no worker. Run it
to see what a bar means, and again beside a live run to put the model's frames next to them.

What a run leaves in `--out`:

| Path | What |
|---|---|
| `report.json` | the run's numbers (below) |
| `contact.png` | four moments of the clip, one row each: the pack's beauty frame, the depth control the model was given, the model's output |
| `output.mp4` | the model's frames as H.264 (crf 12) at `--fps` |
| `frames/f0000.png` ... | the model's frames, in order, as the worker returned them |
| `prepared/` | `pack/` (the control pack of the chosen flight frames, kept as ground truth), `control.mp4`, `ref.png`, `prepared.json` |
| `gen/` | `generation-log.json`, `state.json` and the content-addressed cache of the runner |

**Where ComfyUI's input files end up.** Nothing is copied by hand. `gen`'s ComfyUI dialect uploads the reference frame and the control video
through `POST /upload/image`, which stores any file in the server's input folder, as `<sha16>.png` and `<sha16>.mp4` (the extension comes
from the bytes, so the video stays a video), and writes the stored names into the graph's `LoadImage` and `LoadVideo`. The saved frames are
fetched back over `/view`; the copies ComfyUI wrote to its own output folder (under `neural/`) stay there.

**What the worker needs.** A ComfyUI recent enough to have the `Wan22FunControlToVideo`, `LoadVideo` and `GetVideoComponents` nodes (which
release that is has not been checked here), and these files in its models folders: `wan2.2_fun_control_5B_bf16.safetensors`
(`diffusion_models`), `umt5_xxl_fp8_e4m3fn_scaled.safetensors` (`text_encoders`) and `wan2.2_vae.safetensors` (`vae`). The names are
the defaults of `--unet`, `--clip` and `--vae`.

## The control video

`src/control.ts`. The pack's depth is 16-bit and logarithmic, exact, with code 0 for "no geometry". A control video is 8-bit and relative,
and is made per frame from the pack's depth:

```
v = 32 + (1/z - 1/zFar) / (1/zNear - 1/zFar) * (255 - 32)      for a pixel with geometry
v = 0                                                          for the sky
```

with `zNear` and `zFar` the nearest and farthest depth in that frame. Inverse depth, because a depth network's own picture is closer to
disparity (a surface twice as near is twice as bright, and the far field is compressed instead of the near one). The floor of 32 keeps the
farthest solid thing above the sky, so a distant sphere does not read as a hole. The normalisation is per frame, so a flight that starts
57 m from a sphere and ends tens of kilometres from the whole city keeps its contrast throughout; the price is that a frame's grey is not
comparable with the next one's, and the control can pump where the nearest surface jumps. Whether Wan reads that as intended is one of the
things the live run is for.

The clip takes 81 frames evenly spaced over the whole 180-frame flight (a step of 2 or 3 flight frames, from frame 0 to frame 179), so it ends on the city under its aurora.
Played at 16 fps it lasts 5.06 s for a flight of 6 s: about 1.19 times faster than the flight. The reference frame is the pack's beauty
frame 0, byte for byte. The control video is H.264, crf 10, yuv420p, one thread and no version stamp.

**What is deterministic.** The pack's PNGs are the city's own and are byte-identical for the same seed and size: the test prepares the same
request twice into different directories and compares the pack's content hash and every PNG, and the reference frame. The control mp4 came
out as the same bytes twice on the machine this was written on, and the test asserts it, but that is a claim about one ffmpeg build: the
encoder is single-threaded and writes no version, which is what makes it repeatable, and no one has compared two x264 builds. The model's
output is not deterministic by contract; `gen` records the seed and the inputs' hashes and does not promise the frames.

## The workflow

`workflows/wan22-fun-control-5b.json`, ComfyUI's API format with `{{placeholders}}` where a value belongs, run through the `comfy` dialect of
[`gen`'s local provider](../gen/README.md#providers-by-scene) (`createLocalGpuProvider({ dialect: 'comfy' })`; the same provider is
`LOCAL_GPU_URL` and `--local-dialect comfy` in `gen`'s own CLI). The graph:

| Node | |
|---|---|
| `CLIPLoader` (type `wan`) | `umt5_xxl_fp8_e4m3fn_scaled.safetensors`; two `CLIPTextEncode`: the prompt and the negative prompt |
| `VAELoader` | `wan2.2_vae.safetensors` |
| `LoadImage`, `LoadVideo` → `GetVideoComponents` | the reference frame and the control video |
| `Wan22FunControlToVideo` | 1280 x 704, 81 frames, batch 1, with the reference as `ref_image` and the control's frames as `control_video` |
| `UNETLoader` → `ModelSamplingSD3` | `wan2.2_fun_control_5B_bf16.safetensors`, shift 8 |
| `KSampler` | seed, 20 steps, cfg 3.5, `euler`, `simple`, denoise 1 |
| `VAEDecode` → `SaveImage` | a PNG per frame |

The prompt keeps the subject. The city is not buildings: it is a cluster of glowing spheres in space, joined by struts and discs, under an
aurora; the prompt says so and the negative prompt names what a model reaches for instead (buildings, skyscrapers, streets, windows). Both
are in `src/workflow.ts`.

The graph is the one proved by hand. What this repository did not have before this chapter was the path to it: a video upload that stays an
`.mp4`, and a provider that fetches an 81-image sequence in frame order. Both are fixed in `gen` and pinned by `gen/test/comfy-http.test.ts`
and by this chapter's dry run against `startFakeComfy`, a ComfyUI-shaped worker on a local port that refuses what ComfyUI refuses
(a link to a missing node, no output node, a loader naming a file nobody uploaded, an unfilled placeholder). That worker is the author's
reading of ComfyUI's HTTP API. A live ComfyUI is the first thing that can say it read it wrong.

The job runs under the same cost cap, cache and generation log as every other `gen` job: the cap is $0 (the card is ours, a priced job is
refused), the request is keyed by the graph, the prompt, the seed and the hashes of the two inputs, and `gen/generation-log.json` records it.

## The shape gate

`gates shape` (details, algorithm and the controls: [`gates/README.md`](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry)):
edges the pack knows exactly (an id changes between neighbours, depth jumps by a quarter of itself, the sky silhouette) against the
luminance edges of each output frame, softened by 0.3 % of the width, correlated per frame; the worst frame decides against 0.65.

The bar comes from controls made from the pack's own frames, with no model in the loop. At 1280x704, one machine, on the five frames the
tests use (flight frames 0, 45, 90, 134, 179):

| Control | worst frame | f0, f45, f90 | Gate |
|---|---|---|---|
| the pack's own beauty frames | 0.758 | 0.775, 0.773, 0.758 | PASS |
| inverted, dimmed, with grain | 0.738 | 0.786, 0.778, 0.738 | PASS |
| shifted 6 px | 0.636 | 0.701, 0.676, 0.636 | FAIL |
| shifted 12 px | 0.437 | 0.566, 0.513, 0.437 | FAIL |
| shifted 24 px | 0.239 | 0.415, 0.315, 0.239 | FAIL |
| the other seed's frames | 0.035 | 0.207, 0.129, 0.035 | FAIL |
| mirrored | -0.123 | -0.110, -0.123, -0.015 | FAIL |
| blurred to mush | 0.000 | 0.119, 0.071, 0.008 | FAIL |

And over the whole 81-frame clip, which is what a live run is judged on (`controls --out <dir>`, frames per control; "early" is flight
frames up to 120, 54 of the 81):

| Control | lowest (flight frame) | median | highest | under 0.65 | early: lowest, highest, under |
|---|---|---|---|---|---|
| the pack's own beauty frames | 0.692 (63) | 0.778 | 0.929 | 0 of 81 | 0.692, 0.833, 0 of 54 |
| inverted, dimmed, with grain | 0.697 (63) | 0.764 | 0.896 | 0 of 81 | 0.697, 0.813, 0 of 54 |
| shifted 6 px | 0.557 (65) | 0.689 | 0.895 | 19 of 81 | 0.557, 0.716, 17 of 54 |
| shifted 12 px | 0.357 (65) | 0.523 | 0.829 | 57 of 81 | 0.357, 0.579, 54 of 54 |
| shifted 24 px | 0.058 (125) | 0.334 | 0.754 | 59 of 81 | 0.147, 0.423, 54 of 54 |
| the other seed's frames | -0.053 (94) | 0.142 | 0.930 | 57 of 81 | -0.053, 0.207, 54 of 54 |
| mirrored | -0.132 (43) | -0.018 | 0.855 | 56 of 81 | -0.132, 0.104, 54 of 54 |
| blurred to mush | -0.004 (94) | 0.005 | 0.155 | 81 of 81 | -0.004, 0.155, 54 of 54 |

The bar sits between 0.697, the lowest frame of any control that keeps the shapes, and 0.579, the highest early frame of any control that
moves them by 12 px or more. A shift of 6 px (under half a percent of the width) is about the gate's resolution: it falls under the bar from about flight frame 58 to
frame 92, the same stretch where the unshifted frames score lowest, and clears it elsewhere. The gate reads the layout of edges to a few
pixels, not their exact place.

**The bar is tight, and this is the thing to watch in the first live run.** The pack's own frames, the pictures the geometry came from, clear it by
only 0.042 over the whole clip (0.692 against 0.65, at flight frame 63, in a dip of 0.69 to 0.74 around frames 58 to 85). A faithful restyle that
also moves a thin strut by a pixel or draws a halo can fall under it and still be right. The report therefore prints the ceiling beside the
result (the same gate on the pack's own beauty frames), every frame's score and which frame was worst, so a live run can be read, and the
bar moved with `--min-correlation` with the evidence in hand and not by feel. The last frames of the flight (the whole city on dark sky)
read 0.76 to 0.93 even for a mirrored city or another seed's, so only the earlier part of a clip (up to about flight
frame 120) can fail a wrong picture.

## What the report holds

`report.json`: `kind`, `dry`, `note` (a dry run says in words that it says nothing about a model), `seed`, `request` (frames and which
flight frames they are, size, fps, steps, cfg, shift, sampler, scheduler, the three model file names, the prompt and the negative prompt),
`generation` (`ran` or `resumed`, outputs, cost), `controlPack` (the pack's content hash and the sha256 of the control video and the
reference), `wallTimeS` (prepare, generate, encode, gate, total), `gate` (status, the bar, the sentence the gate prints, worst, median,
worst frame, failed frames, every frame's correlation), `ceiling`, `pass` and, in a dry run only, `dryWiring`: what the fake worker
received (the uploads by name, the graph's node classes and the values in its loaders and sampler). The worker's address is not in it.

## First live run

```
LIVE_RUN_STATUS: not run
```

| | |
|---|---|
| Command | `LIVE_RUN_COMMAND` |
| Machine and ComfyUI version | `LIVE_RUN_MACHINE` |
| Seed, frames, size | `LIVE_RUN_REQUEST` |
| Wall time (generate, total) | `LIVE_RUN_WALL_TIME` |
| Gate: worst frame, median, failed frames | `LIVE_RUN_GATE` |
| Ceiling of the pack's own frames | `LIVE_RUN_CEILING` |
| Verdict | `LIVE_RUN_VERDICT` |

`LIVE_RUN_CONTACT_IMAGE`: the contact image goes here (the pack's beauty frame, the depth control, the model's output; four rows). It is
`contact.png` from the run's `--out`, as a JPEG under `neural/media/`. Nothing has been made yet.

`LIVE_RUN_REPORT`: the run's `report.json`, as it was written, under `neural/media/`.

## What is not verified

- No live ComfyUI, GPU or Wan model has been run from this repository. The graph is the one proved by hand, not one this repository
  has queued; whether the fake worker reads the API as ComfyUI does is untested, and so is the 81-image fetch against a real `/view`.
- The bar (0.65) is set from controls, and the pack's own frames clear it by 0.042 at their worst. Whether a faithful Wan output reaches it, and whether the control's per-frame normalisation helps
  or hurts the model, are what the first live run is for.
- The tests that render the pack and encode the film need a Chromium and an ffmpeg with libx264. They skip on a machine without
  them, and fail instead of skipping when `MML_REQUIRE_RENDER` is set (which CI does on Ubuntu). The Windows CI job installs no Chromium, so they
  skip there; nothing in this chapter has run on CI yet.
- The numbers above are one machine's readings: the five-frame table from one run of `test/pipeline.test.ts` (`NEURAL_READINGS=<file>` writes
  them; repeated runs gave the same figures), the 81-frame table from one run of `controls`. The tests assert bounds, not the figures. The
  control video's byte stability is a claim for one ffmpeg build. The bar was measured at 1280 wide only.
- 81 frames spread over a 180-frame flight play 1.19 times faster than the flight; a `--stride` clip keeps the flight's speed and
  covers less of it.

## Tests

`pnpm --filter @masia-media-lab/neural test`: `test/units.test.ts` (which flight frames a clip is made of, the depth-to-control map, the
graph's placeholders against the request, the contact sheet, the controls' makers, the command lines' refusals; needs nothing) and `test/pipeline.test.ts`
(a real pack at 1280x704 from Chromium, the dry run through the ComfyUI dialect against the fake worker, exit codes, and the gate on
controls; a minute and a half on the machine above). `src/` holds `control.ts` (depth to control video), `prepare.ts` (pack, control, reference), `workflow.ts`
(graph, prompts, request), `run.ts` (the whole pass), `contact.ts` (the contact image), `clips.ts` and `controls.ts` (the controls, and the
command that measures them) and `cli.ts`.
