# gen: generation as a pipeline you can cap, resume and audit

The film's generation scripts shared one design: named stages, a dollar cap (`--max-usd`), a JSON log of every call and
evidence sheets. This package rebuilds that design as a small tested library (new code, not the original scripts),
with a content-addressed cache and keyed, resumable stages. 180 tests cover it and need no network, API key or GPU.
The offline demo is the whole idea in one run (abridged output; it also writes a PNG evidence sheet per take):

```
$ pnpm --filter @masia-media-lab/gen demo
1. hard cap $2.00: kling-std ran ($0.84), kling-pro ran ($1.12), then
   seedance: $0.13 would cross the cap of $2 (already $1.96) - job not started
2. cap raised to $3.00: both finished stages resumed from state, seedance runs ($0.13), then the shape score
     kling-std  min 100  aligned   [100 100 100]
     kling-pro  min  64  drifting  [100 83 64]
     seedance   min  31  moves     [100 38 31]
3. run again: every stage resumed, run total $2.09, no job submitted
```

Run it yourself (Node 22 or newer, from the repo root):

```
pnpm --filter @masia-media-lab/gen test        # 180 tests, fake provider, no network
pnpm --filter @masia-media-lab/gen typecheck
pnpm --filter @masia-media-lab/gen demo        # writes gen/gen-demo/: generation-log.json, state.json, evidence sheets
pnpm --filter @masia-media-lab/gen cli plan --source-fps 24 --frames 25 --target-fps 24 --duration 10 --rate 0.1
```

The demo writes `gen-demo/` in the folder it runs in: `pnpm --filter` runs it in `gen/`, so `gen/gen-demo/`; `node
--experimental-strip-types gen/src/cli.ts demo` from the repo root makes `./gen-demo/`; `--dir <path>` puts it elsewhere. Both
`gen-demo/` folders are git-ignored (`gen/.gitignore` and the root `.gitignore`), so a demo run leaves the tree clean.

The demo prices jobs with the real price table and fakes only the output (frames are synthetic landscapes). The
hosted-model adapter (`replicate`) has never been run live from this repo; it is tested against a fake `fetch`. The local
worker's `comfy` dialect has: [`neural/`](../neural/) ran a ComfyUI through it in several runs (below); every run after the first went through
to the 81 frames. The local `jobs` dialect has not. Every dollar figure below comes from the film's own run logs, not from
this package.

## Why orchestrate generation

- **Cost.** The scene 3 run logged 20 jobs for $9.21 (Kling v3 x5 was $6.72 of it). Scene 7's journal shows 31
  generations for $20.52 and a ceiling raised from $20 to $32. A capsule-opening attempt spent $6.84 of a $10
  allowance with no usable clip, then the provider answered 402 (no credit). A cap that is checked before submit
  turns that failure into a refusal.
- **Retries.** 429, 5xx and network errors retry with doubling backoff, `maxAttempts` tries in all (default 2). 402 and
  moderation refusals never do. A failed download after a paid job follows the same rule (only a failure the provider calls
  retryable is tried again, within `maxAttempts`) and is never answered by submitting again; the money is booked either way. A poll that
  fails is asked again about the same job (up to `maxPollErrors` in a row), never answered by submitting a second
  one. Every request to a provider carries an `AbortSignal` and ends at `requestTimeoutMs` (default 2 minutes), and a poll
  also at the job's deadline (`jobTimeoutMs`), whether or not the adapter listens to the signal: a hung request cannot
  outlive the timeout. A poll answer that is not JSON, or has no state the runner knows, is asked about again, never read
  as "finished". A prediction Replicate reports as `aborted` (ended before it started running) is a job that ended
  cancelled: the run stops at that poll, books nothing for it and cancels nothing. A job the runner stops watching
  (timeout, or a provider that stops answering) is cancelled and counts at its estimate, because nobody saw how it ended;
  a job that reports its own failure counts at the cost it reports, and at nothing when it reports none.
- **Crashes.** A submitted job's handle is written to `state.json` (`inflight`) before the first poll. If the process
  dies, or the download fails after the job was paid, the next run asks that job once more instead of paying for a new
  one; if that fails too, the handle is dropped and the job can be submitted afresh. A job that could not be cancelled
  keeps its handle until a run settles it. Only a missing `state.json` is a first run: one that is half written, or not
  a state, stops the run with an error instead of being read as empty, which would forget the jobs in it and pay for them again.
- **Determinism.** A job key is the hash of provider, model, prompt, params, seed, input hashes and clip length. The
  same key is never paid for twice, so a rerun is free and a changed prompt re-spends only what it touches.
- **Evidence.** Each attempt is one log entry: inputs and outputs by sha256, seed, model, estimated and billed cost,
  wall time, provider compute seconds. Takes are compared by number and by an evidence sheet, not by memory.

## The stage model

```ts
const stages = anchoredClipStages({ anchors, takes });   // anchors -> take-<id> ... -> score (src/pipeline.ts)
const runner = await Runner.open({ dir, providers, capUsd: 8 });
await runner.run(stages);                                // throws StageFailed; run again to resume
```

- A stage is `{ id, needs, params, run(ctx) }` and `ctx.generate(request)` is the only way to spend money. Its key is
  `hash(id, params, hashes of the outputs of the stages it needs)`. Same key and outputs still in the cache: the stage
  is skipped. Change a param or an upstream output and everything after it runs again; a rerun that produces
  identical bytes leaves the stages downstream skipped.
- `CostCap.reserve` is synchronous and counts spent money plus jobs in flight, so two parallel jobs cannot both slip
  under a cap that only one of them fits. Money already in the log counts, so a restart cannot reset the cap. A log that is
  there but cannot be read (damaged, or not a log) stops the run instead of being replaced by an empty one.
- A run directory has one run at a time. `run()` takes `runner.lock` there (pid, host, a token of its own) and reads the
  log and the state again under it, so money another runner spent since this one was opened counts against the cap and
  neither runner writes over the other's log entries. A second run, in this process or another, throws `RunnerBusy`
  while the first one lives; a lock whose process has ended is taken over, and a release deletes only its own lock.
- Outputs live in `cache/objects/<aa>/<hash>`; reads verify the hash and throw `CacheCorrupt` on a mismatch.

## Providers, by scene

| Scene | What was generated | Models (neutral terms) |
|---|---|---|
| 3 | Approach arc as first-to-last-frame clips; objects, signs, mattes | Kling v3 (clips), Seedance 1.5 pro (cheaper test), gpt-image-2 (anchors, objects), BiRefNet (mattes) |
| 4 | x10 slow-motion look, prompt versus interpolation bake-off | Hailuo-02, Veo 3.1 and 3.1 fast, Kling v3, FILM, Wan 2.2 on a local GPU worker; final look is code (a slow-motion clock) |
| 5-6 | Capsule-fall and wave clips, later confined to a mask over baked or original frames | Kling v3 pro (6 takes of the 10 s capsule fall, $13.44) |
| 7 | Island anchors and neural passes, all rejected for the final | nano-banana-pro (21 anchors), Kling v3 Omni (10 calls), a video-to-video model, Wan 2.2, SeedVR2 |
| most | Exact-time bakes for the 60 fps export | RIFE 4.25 on a local GPU worker |

`providers/replicate.ts` is the hosted-model adapter: files go to the provider's file API, the prediction is created and
polled, and the output is downloaded without the token. It is live only with `live: true` (CLI `--live`) and a key:
`REPLICATE_API_TOKEN` in the environment, else the one saved in the editor's Keys panel ([`keys/`](../keys/README.md)); the key
goes out in the API calls' auth header, not in their URLs (`test/keys.test.ts`). `providers/localGpu.ts` talks to a worker at `LOCAL_GPU_URL` in one of two
dialects: `jobs` (multipart `POST /jobs`, poll, fetch; what a RIFE service implements) or `comfy` (a ComfyUI-style queue
with a `{{placeholder}}` workflow; cancel interrupts and clears the queue so the card is freed).

The `comfy` dialect has these properties, each pinned by `test/comfy-http.test.ts` against `startFakeComfy`
(`src/providers/fake-comfy.ts`), a ComfyUI-shaped worker on a real local port that checks what it is sent:

- Inputs go up through `POST /upload/image` as `<sha16><ext>`, the extension from the bytes (PNG, JPEG, WebP, GIF, MP4) or else from the
  artifact's name, so a video stays an `.mp4` and the worker's loader node lists it. The stored name replaces `"{{key}}"` in the graph.
- A graph's placeholders are filled as whole values (a seed stays a number); one that was never given a value is an error, not a string.
- Every image an output node saved is fetched, in numeric order (`f2` before `f10`), one output per frame. A history entry that
  says it completed but names no file is a failed job, not an empty success.
- Cancel is `POST /interrupt` plus clearing the queue; the worker's address is read from `LOCAL_GPU_URL` only when `live`.

The fake worker is the author's reading of ComfyUI's HTTP API. A live ComfyUI has answered this dialect in several runs, from the
[`neural/`](../neural/) chapter, which is the first caller written for one. On the first run it accepted the uploads and the graph and
ran the job to `success`, and the client was killed before the frames came back. On every later run the client ran to the end: upload,
submit, poll, all 81 frames fetched over `/view` in frame order, no hand copying. One machine, one ComfyUI whose version was not
recorded, the 5B graph (the 14B one has not been queued); see [the live runs](../neural/README.md#the-live-runs).

## Anchor frames and the shape score

An anchor is a picture whose shapes a clip must keep, usually our own render of the geography at a keyframe time. The
first and last anchors go to the model as start and end image; every anchor is a reference the clip is scored against
at the same relative time. `pickKeyframes` chooses them evenly or by change.

`scoreShape` = 100 x (0.5 x contour F1 + 0.5 x SSIM) on frames downscaled to 320 px wide and normalised by local contrast,
so a re-grade does not count and a moved ridge does. Contours match within 2 px. Bands: 70 and up aligned, 40-70
drifting, below 40 the landforms moved (the film's own bands). Measured on synthetic 640 px landscapes: unchanged 100,
brightness +35 and -35 100 and 99, a slide of 2, 4, 8, 16, 32, 64 px 97, 93, 73, 49, 36, 28, a different landscape 34.

In the film, the first batch of generated anchors scored 73, 66, 49, 88, 69 and 77 against our render; one re-roll
reached 85. This is a tuned heuristic on small frames, not a perceptual metric; it is a gate that catches repainted landforms.

## Exact-time interpolation planning

A uniform "bake it x10" cannot hit arbitrary instants. `planInterpolation` goes the other way: each output instant
is mapped through a speed law to a source time, then to a source pair `j` and a position `tau`. Within 0.1 ms of an
original frame it copies it; across a hard cut it holds the nearer frame; otherwise it asks the interpolator for that
exact `tau`. Timestamps are the last 1/90000 tick strictly before the instant.

- x10 slow motion on a 24 fps clip at 24 fps: per source pair 1 exact frame and 9 requests, `tau` 0.1 to 0.9.
- The same clip on a 60 fps export: 1 exact and 24 requests, `tau` steps of 0.04. A uniform x10 bake misses 480 of 576
  instants by up to 1.67 ms (the `plan` command above with `--target-fps 60`); a x25 bake hits all (`test/interp.test.ts`).
- `makeSlowmoClock` (real time, an eased brake, then x10) is a speed law whose `tau` grid no uniform bake matches.

## Rejected, and why

- Gluing generated segments into one long take: seams at the joins (scene 7).
- A full-frame generated clip for scenes 5-6: the explosion clip jumped in brightness by 3.06 against 0.26-0.36 for ordinary
  frames, and the wave clip repainted the far shore. The chosen fix keeps the generated part inside a mask.
- A video-to-video model for a photographic look: the look held for 1-2 s. Wan 2.2 passes: seams and flicker.
- A hosted interpolation model: it returned 410 (gone) on 2026-10-04. Bakes moved to a local GPU worker.
- A uniform x-N bake: misses the export grid (above). Parallel jobs in one process on the old runner shared a tmp dir.

## Not done / known gaps

Cost estimates are exact only for per-second models; the table in `prices.ts` was read off the providers' pages in
autumn 2026 and must be rechecked. An unpriced model refuses to run unless the request quotes a price. `framesOfClip` needs
ffmpeg for real clips (`FFMPEG` env or on the path); the tests use the offline clip format instead. A submit that never answers is aborted and not repeated,
but the provider may have started the job anyway: it has no handle to cancel or poll, and nothing is booked for it. The directory lock is
advisory and judges its owner by process id: an unrelated process that was given the id of a crashed owner counts as that
owner (delete `runner.lock` then), and a lock written by another machine on a shared folder is never taken over.
