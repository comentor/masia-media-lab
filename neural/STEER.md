# Steering a clip: a few frames at a time, a few takes of each, keep the best

> **Status:** the loop runs on the fake model in the tests and on two real models. The city clip of the control bench (81 frames,
> five steps of 16) was steered on LTX-Video 13B with its depth IC-LoRA (Replicate) and on WAN 2.2 Fun Control 14B (this machine),
> with one trial a step and with three, and read against the bench's one-shot runs. The city's whole flight (177 frames, longer than one
> job of the model) was steered on WAN in the model's window joined end to end, with one trial a window and with three, and in steps of
> 16 with three trials a step. The records show no gain from steering on the 81-frame clip; on the whole flight, a better reading for
> the gates' pick of windows that one clip a mode cannot separate from seed noise, and the worst reading of the three for steps of 16
> (164 of 177 frames under the gate's 0.65, against 111 and 92; 149 against 55 and 33 under the relative bar, which holds each
> frame to the lower of 0.65 and the pack's own reading of it less 0.10). The tables and what they say are in the
> [README](README.md#steering-a-clip-step-by-step). One clip a mode, one scene; the island has not been steered.

A scene is not made again whole when one stretch of it goes wrong. It is made a step at a time: a step is a few frames that go on
from the frame the step before was locked on. Each step is tried N times (N seeds). The gates read every trial against the pack's
own geometry, and the best trial that clears a floor is locked. A person can pick another trial over the gates. Then the next step
starts on the locked frame. A change at step k (its stretch of the pack, its prompt, its model, its pick) takes the lock off k and
every step after it; the steps before keep theirs.

```
locked frame of step k-1 ──┐
pack places a .. b ────────┼──► the model, N seeds ──► trials ──► shape gate (against the pack's stretch)
prompt, model ─────────────┘                                      seam (trial frame 0 against the locked frame)
                                                                  flicker (the last 2 s, the trial's frames at the end)
                                                                         │
                                         score, floor ──► the gates lock the best; or the step stays open, with why
                                                          a person: pick <step> <trial> (over the gates)
                                                                         │
                                         step k+1 starts on the locked frame ... stitch: the locked steps, each shared frame once
```

## The loop, one command at a time

`pnpm --filter @masia-media-lab/neural steer -- plan <pack> --step 16 --fps 16 --dir <board>`

| Command | What it does |
|---|---|
| `plan <pack> --step <S>` | Cuts the pack into steps of S new frames: step 1 is places 0..S, step 2 is S..2S, and so on; the last step takes what is left. `--trials` (N, default 3), `--floor <shape,seam>` (default 0.5,6) or `--no-floor`, `--model`, `--prompt`. Run it again on another pack, step or prompt: a step whose inputs still hold keeps its trials and its lock. |
| `step --adapter <id>` | Runs the next step that is not locked: N trials (seeds after the ones it already has), each from the locked frame of the step before and the pack's stretch under the step. The gates read each trial and the best that clears the floor is locked. Exit 1 when none clears it: the step stays open and the reasons are printed. `--trials`, `--seed`, `--prompt`, `--set key=value` (the adapter's settings), `--json`. |
| `pick <step> <trial>` | A person's pick over the gates: the step is locked on that trial, even under the floor. The steps after it lose their lock if it is not the trial they started on. |
| `status` | The steps: places, model, trials, the pick and who made it, and the state (`waiting`, `ready`, `open`, `locked`, `stale`) with the reason. `--json` prints the track. |
| `stitch` | The locked steps one after the other: the first step whole, every later one from its second frame (its first is the frame it started on). `--video` also writes `output.mp4` (needs ffmpeg). |
| `record`, `table`, `sheet` | Measure a clip a step at a time (below): a one-shot run or a steered board, read the same way. |

A model takes steps if its `describe()` says how (`steps: { start, minNew, multipleOf }`): whether it starts on a given frame, the
fewest new frames a step may add, and what they must be a multiple of. The command refuses a plan that does not fit. The code is
`src/steer.ts` (the contract and the pure functions), `src/steer-board.ts` (the board on disk) and `src/steer-cli.ts`.

## What goes stale, and why

A step is made from five things: the sha256 of the frame it starts on (the step before's locked last frame; none for step 1), the hash
of the pack's stretch under it (every layer of every frame, by the manifest's sha256, and the camera), its places, the model and the
prompt. Its `inputsHash` is the SHA-256 of them, as a keyframes segment's is. Every trial keeps the inputs it was made from.
- **Another pick at step k** changes k's locked frame, so step k+1 starts on another frame: its trials are stale, and so on down
  the clip. The steps before k keep their hash and their lock.
- **A new prompt or model at step k** (`step --prompt`, another adapter) applies from k on: k and every later step go stale, the earlier
  ones do not.
- **A new pack**: a step whose stretch did not change keeps its hash; the first step whose stretch changed and every one after it go
  stale.
- A locked frame changed on disk is refused: the next step reads it back and checks its sha256.

## The gates, the score, the floor

Each trial is read three ways:
- **shape**: the [shape gate](../gates/README.md) over the trial's frames against the pack's stretch, with the bar against the pack's
  own reading; the number is the median correlation;
- **seam**: trial frame 0 against the frame the step started on, mean |difference| in levels (the keyframes seam);
- **flicker**: the flicker gate over 2 s that end on the trial's last frame (the locked frames before the step, then the trial's new
  frames), so a jump at the joint counts.

The score is `shape median − 0.01 × seam − 0.1 if the flicker gate failed`. The floor is a shape median of at least 0.5 and a seam of at
most 6 levels; a trial under it is never locked by the gates. Both are run parameters (`plan --floor`), not facts about a model.

## How a model starts a step

- **`comfy-wan`** (WAN 2.2 Fun Control 14B): the step's control is the pack's stretch, and its first frame is given. The graph chains
  `WanImageToVideo` (which marks frame 0 as given in the mask) into `WanFunControlToVideo` (control latent and start latent), so the
  sampler keeps frame 0 and fills the rest under control (`withStartFrame` in `src/workflow.ts`). It needs the 14B model with control
  on; a step adds a multiple of 4 frames.
- **`replicate`** (LTX-Video IC-LoRA, depth): no start frame. Each step is made from the control alone, so the seam is whatever the
  model draws at the joint, and choosing the trial whose frame 0 is closest to the locked frame is all the steering it gets.
  `--set frames=pack` makes it ask for as many frames as the step spans at its own rate.
- **`fake`**: draws the pack's own frames with a seeded grain, and writes the given first frame as frame 0. `shiftSeeds` moves the
  seeds you name, which makes a trial the gates must not pick.

## The studio tools

`pnpm --filter @masia-media-lab/studio-tools exec vitest run test/tools.steer.test.ts`

`tools/src/steer.ts` keeps the same track on a scene, as `steer`. The tools keep the record; the command makes the frames.

| Tool | What it does |
|---|---|
| `studio_steer_step` | Adds the trials of a step, as `steer step --json` prints them, and the gates' pick. Starts the track on the first call. Refused when a trial's inputs or score do not match, or when the step it starts on is not locked. |
| `studio_steer_pick` | A person's pick over the gates. Its answer names the steps that went stale. |
| `studio_steer_get` | Every step, with its state, the pick, who made it, and the reason. |

A trial's gate numbers are the film schema's (`ShapeNumbersSchema`, `SeamNumbersSchema` and `FlickerNumbersSchema` in
`@masia-media-lab/spec`), as a keyframe segment's run has them. The step and track schemas and the pure functions are a copy of
`src/steer.ts`: a type test holds the schemas to the contract, and a test runs both copies on the same tracks. `STEER_TOOLS` is in the
studio `REGISTRY`, after the keyframe tools.

## Tests

`pnpm --filter @masia-media-lab/neural exec vitest run test/steer.test.ts` runs them with no model and no GPU, on a pack of drawn discs
and the fake model:
- a change at step k makes k and every later step stale, and the steps before keep their hash and their lock;
- the gates never lock a trial moved 14 px (`shiftSeeds`); a person's pick of it takes the lock off the steps after;
- a step starts on the frame it was locked on, byte for byte, and a locked frame changed on disk is refused;
- stitch gives the sum of the steps less the shared frames;
- the WAN graph with a start frame: which nodes feed the samplers, and what it refuses;
- the drift record and table read a steered board and a one-shot clip the same way;
- a record the table cannot read (not JSON, another kind, a number missing) is named with its file, never left out, and the same clip
  recorded twice is refused;
- the README's table is the output of `steer table` over the records in `steer/`;
- the command's exit codes.
