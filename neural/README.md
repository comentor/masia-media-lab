# neural: a model that is handed the control pack, and a gate that checks it kept the shapes

## The control bench: the same model with the control pack and without it

`pnpm bench -- table --dir bench --write README.md` (in `neural/`) writes the table below from the records in [`bench/`](bench/). It reads
no model and needs no key.

<!-- bench-table -->
30 runs from 15 records. **N is the number of runs in the row; each is one run of one clip with one seed, on one machine for the local model and on the provider's for the hosted ones.** One run a clip is not a measure of a model: it says what these runs did, not what the model does. The gate holds every frame to 0.65; the relative bar holds each frame to the lower of 0.65 and the pack's own reading of it less 0.10, a looser count, given second. A scene marked *old pack* was read from a pack no command writes any more: its rows are not to be read against the others until its pairs are run again from a fresh pack.

| scene | model | control | shape gate (pass/N · frames under 0.65 · under the relative bar · worst · median) | sky lit share (not judged) | flicker | N | price |
|---|---|---|---|---|---|---|---|
| city | Aleph 2.0 v2v / Gen-4.5 i2v (Runway) | with | **0/1 pass** · 62/81 under 0.65 · 43/81 (relative bar) · worst 0.18 · median 0.57 | 0.79 median · 0.96 worst · 81/81 frames over 0.1 | PASS | 1 | 140 credits |
| city | Aleph 2.0 v2v / Gen-4.5 i2v (Runway) | without | **0/1 pass** · 81/81 under 0.65 · 81/81 (relative bar) · worst -0.04 · median 0.07 | 0.70 median · 1.00 worst · 81/81 frames over 0.1 | PASS | 1 | 60 credits |
| city | LTX-Video 13B 0.9.7: depth IC-LoRA / distilled | with | **0/2 pass** · 162/162 under 0.65 · 162/162 (relative bar) · worst -0.41 · median 0.19 | 0.60 median · 0.93 worst · 162/162 frames over 0.1 | 2 FAIL | 2 | $0.452 |
| city | LTX-Video 13B 0.9.7: depth IC-LoRA / distilled | without | **0/2 pass** · 162/162 under 0.65 · 162/162 (relative bar) · worst -0.12 · median 0.07 | 0.69 median · 0.76 worst · 162/162 frames over 0.1 | 2 PASS | 2 | $0.114 |
| city | Seedance 2.5 Flash (Runway): v2v edit / i2v | with | **0/1 pass** · 63/81 under 0.65 · 47/81 (relative bar) · worst 0.01 · median 0.55 | 0.93 median · 1.00 worst · 81/81 frames over 0.1 | FAIL | 1 | 131 credits |
| city | Seedance 2.5 Flash (Runway): v2v edit / i2v | without | **0/1 pass** · 80/81 under 0.65 · 80/81 (relative bar) · worst -0.10 · median 0.06 | 0.44 median · 0.67 worst · 78/81 frames over 0.1 | PASS | 1 | 100 credits |
| city | Topaz Proteus x2 of the local WAN clip | with | **0/2 pass** · 91/162 under 0.65 · 58/162 (relative bar) · worst 0.35 · median 0.64 | 0.00 median · 1.00 worst · 52/162 frames over 0.1 | 1 FAIL, 1 PASS | 2 | 2 credits |
| city | Topaz Proteus x2 of the local WAN clip | without | **0/2 pass** · 99/162 under 0.65 · 60/162 (relative bar) · worst 0.35 · median 0.63 | 0.00 median · 1.00 worst · 54/162 frames over 0.1 | 1 FAIL, 1 PASS | 2 | none sent |
| city | WAN 2.2 Fun Control 14B, 4-step LoRA (local) | with | **0/2 pass** · 98/162 under 0.65 · 60/162 (relative bar) · worst 0.35 · median 0.63 | 0.01 median · 1.00 worst · 55/162 frames over 0.1 | 1 FAIL, 1 PASS | 2 | this machine |
| city | WAN 2.2 Fun Control 14B, 4-step LoRA (local) | without | **0/2 pass** · 162/162 under 0.65 · 160/162 (relative bar) · worst -0.20 · median 0.05 | 0.72 median · 0.77 worst · 158/162 frames over 0.1 | 2 PASS | 2 | this machine |
| island, *old pack* | Aleph 2.0 v2v / Gen-4.5 i2v (Runway) | with | **0/1 pass** · 81/81 under 0.65 · 81/81 (relative bar) · worst 0.05 · median 0.08 | 1.00 median · 1.00 worst · 41/41 frames over 0.1 | PASS | 1 | 140 credits |
| island, *old pack* | Aleph 2.0 v2v / Gen-4.5 i2v (Runway) | without | **0/1 pass** · 81/81 under 0.65 · 79/81 (relative bar) · worst 0.05 · median 0.11 | 0.00 median · 0.00 worst · 0/41 frames over 0.1 | PASS | 1 | 60 credits |
| island | LTX-Video 13B 0.9.7: depth IC-LoRA / distilled | with | **0/2 pass** · 162/162 under 0.65 · 162/162 (relative bar) · worst 0.12 · median 0.21 | 1.00 median · 1.00 worst · 82/82 frames over 0.1 | 2 PASS | 2 | $0.413 |
| island | LTX-Video 13B 0.9.7: depth IC-LoRA / distilled | without | **0/2 pass** · 162/162 under 0.65 · 162/162 (relative bar) · worst -0.00 · median 0.07 | 1.00 median · 1.00 worst · 82/82 frames over 0.1 | 2 PASS | 2 | $0.107 |
| island | Topaz Proteus x2 of the local WAN clip | with | **0/2 pass** · 162/162 under 0.65 · 67/162 (relative bar) · worst 0.23 · median 0.33 | 1.00 median · 1.00 worst · 82/82 frames over 0.1 | 2 PASS | 2 | 2 credits |
| island | Topaz Proteus x2 of the local WAN clip | without | **0/2 pass** · 162/162 under 0.65 · 68/162 (relative bar) · worst 0.23 · median 0.33 | 1.00 median · 1.00 worst · 82/82 frames over 0.1 | 2 PASS | 2 | none sent |
| island | WAN 2.2 Fun Control 14B, 4-step LoRA (local) | with | **0/2 pass** · 162/162 under 0.65 · 66/162 (relative bar) · worst 0.24 · median 0.33 | 1.00 median · 1.00 worst · 82/82 frames over 0.1 | 2 PASS | 2 | this machine |
| island | WAN 2.2 Fun Control 14B, 4-step LoRA (local) | without | **0/2 pass** · 162/162 under 0.65 · 157/162 (relative bar) · worst 0.02 · median 0.05 | 1.00 median · 1.00 worst · 82/82 frames over 0.1 | 2 PASS | 2 | this machine |
<!-- /bench-table -->

**The island rows, run again from a fresh pack.** Six of the seven island records were run again from the pack the `control`
command writes now, the island under its sky; Runway's pair was not (why, and the commands, are below the sheets), and its two rows
keep the *old pack* mark. Every island frame is under 0.65 on both sides, on every model, as it was from the old pack, and no run
passed the gate. Under the relative bar, against the old pack's readings in brackets:
- WAN 2.2 Fun Control 14B: with control 66 of 162 frames under the relative bar, median 0.33 (61, 0.32); without it 157 of 162,
  median 0.05 (160, 0.12). The side without control reads lower than before: from the new first frame it hardly moves off the ridge.
- LTX-Video 13B: with control median 0.21 (0.24), without it 0.07 (0.07); all 162 frames under the relative bar on both sides, as
  before. Its side without control is made from the text alone, so the same seeds drew the same clips and read the same as before.
- Topaz x2: 67 frames under the relative bar with the upscale and 68 without it, median 0.33 on both (61 and 61, 0.32).
- Every side now reads the sky lit (1.00), because the pack's own sky is lit: on the island the sky diagnostic says nothing about
  the model.

**Two counts of frames under, 0.65 first.** The gate judges every frame by 0.65 (`gates.shape.failedFrames` in each
`bench.json`), and the table gives that count first. The second count, marked *relative bar*, is each record's
`failedFramesRelative`: frame k is held to min(0.65, own_k − 0.10), own_k being the pack's own render's reading of that frame
([the bar against the pack's own reading](#the-bar-against-the-packs-own-reading)), and at 832x480 that is under 0.65 on many
frames, so it is the looser count. The local model's 98 of 162 frames under 0.65 with control are 46 and 52 on its two seeds.

**The Seedance rows live in `bench/city/runway-s1/`.** The folder is named after the adapter (`runway`) and the seed, not the
model: Runway's adapter runs two pairs, Aleph 2.0 with Gen-4.5 (`bench/city/runway-aleph-s1/`) and Seedance 2.5 Flash on both
sides (`bench/city/runway-s1/`, `--set models=seedance`). The record's `label` names the model, and the folder keeps its name.

No run of the bench has every frame over either bar. **The 30 runs are not 30 generations.** Eight of them are the Topaz rows:
four are x2 upscales of the local model's with-control clips (sent to Topaz), and the four "without" sides are those same local
clips read again and sent nowhere, so they repeat the `comfy-wan` "with" readings (within one frame under 0.65, after a re-encode). The other 22
are a video model's output.

**What a row is.** One model, one scene, one side. Each record in `bench/<scene>/<model>-s<seed>/` is one clip run twice by
`pnpm bench`, with the same prompt, seed, length and size:
- **with**: the model is given the pack's motion (its depth, or its beauty frames as a video to follow);
- **without**: the same model is given only what it can start from without control, the first frame or the text. A side that has
  only the first frame does not know where the camera goes, so it cannot follow the flight: its low reading is what the setup
  predicts, not a finding about the model. The pair measures how far the control lifts the reading, not whether it is enough.

Both sides are read by the gates every pass here uses:
- the [shape gate](#the-shape-gate): does the clip keep the pack's geometry edges? A run passes when every frame reaches its bar.
  The cell gives the runs that passed of N, the frames under 0.65 of all frames and then under the relative bar, the worst frame
  and the median of the runs' medians;
- the sky diagnostic: the share of the pixels the pack calls sky that the clip lights up. It judges nothing, and it reads the model's
  invention only where the pack's own sky is dark, as the city's is: the island's flight has a sky of its own, so both sides of
  every island record run from the fresh pack read it lit;
- the flicker gate.

`sheet.jpg` beside each record shows five moments of the clip (start, quarter, middle, three quarters, end) in three columns: the
pack's own frame, the side without control, the side with it.

**The clips.** Two scenes, one clip each, 81 frames at 16 fps (5.06 s):
- `city`: the city flight that the rest of this chapter runs, 81 of its 180 frames;
- `island`: the island flight of [`island`](../island/), 81 of its frames 598 to 718 (the pull-back from the ridge to the whole island).
  Its control pack is made with that package's `control` command.

Every side was run with seed 1. The local model, LTX-Video and Topaz (on the local model's seed-2 clips) were run again with seed 2, so
their rows have N = 2; Runway's rows have N = 1, because a second pair did not fit its budget. The seed is the model's: the pack, the
prompt, the length and the size are the same for both seeds.
The local model and the upscaler read the 832x480 packs. Runway reads them too, scaled up to 854x494 on the way in, because it refuses
an input under 854x480. Replicate reads 1248x704 packs. Every answer is fitted back to its pack before the gates read it:
- scaled to cover and cut from the middle;
- sampled at 16 fps, or read frame for frame when a video-to-video answer has exactly the pack's frame count.

Each record's notes say what came back.

**The models, and why these.**

| adapter | with control | without control | why this one |
|---|---|---|---|
| `comfy-wan` (this machine) | WAN 2.2 Fun Control 14B, the 4-step lightx2v LoRAs, the depth video and the first frame | the same graph with the control video left out; the first frame stays | the model this chapter was built on |
| `replicate` | LTX-Video 13B 0.9.7 with Lightricks' depth IC-LoRA (`lucataco/ltx-video-iclora`), given the beauty frames; it makes its own depth from them | LTX-Video 13B 0.9.7 distilled (`lightricks/ltx-video-0.9.7-distilled`) from the text alone | of the video models on Replicate, this one takes a depth or edge control video. It takes no first frame, so neither side gets one |
| `runway` | Aleph 2.0 (`aleph2`), Runway's own video-to-video model, on the beauty frames | Gen-4.5 (`gen4.5`), Runway's own image-to-video model, from the first frame, 5 s | Runway's own models. Aleph only edits a video, so the side without it is their image-to-video model |
| `runway`, `--set models=seedance` | Seedance 2.5 Flash, video-to-video `edit` of the beauty frames | Seedance 2.5 Flash, image-to-video from the first frame, 5 s | one model on both sides: an edit mode, a seed, and image-to-video. Run on the city only, before Runway's own pair |
| `topaz` | Proteus (`prob-4`) x2 upscale of the local model's with-control clip, scaled back down to the pack's size | the same clip, not sent | the third kind of row: does post-processing keep the geometry? "Without" is the clip before the upscale |

Two of the pairs compare two models, not one model with a switch:
- **Replicate:** the IC-LoRA deployment samples 7 steps at guidance 1 and the distilled one its own schedule at guidance 3, each at its
  defaults.
- **Runway:** Aleph 2.0 and Gen-4.5 are different models.

**What the table says, model by model.** Every row is one run per seed, on one machine or one provider, and no run passed the shape
gate.
- **WAN 2.2 Fun Control 14B (local).** Control kept far more of the geometry on both scenes and both seeds (frames of 81, with
  control against without; seed 1, then seed 2):
  - city: under 0.65, 46 against 81, then 52 against 81; under the relative bar, 29 against 80, then 31 against 80; median 0.63
    against 0.05, then 0.62 against 0.05;
  - island: under 0.65, 81 against 81 on both seeds; under the relative bar, 38 against 79, then 28 against 78; median 0.33
    against 0.05, then 0.34 against 0.05.

  Without control the model flies its own way from the first frame; on the island it hardly leaves the ridge. With it, the city
  clip failed the flicker gate on seed 1 and passed it on seed 2.
- **LTX-Video 13B (Replicate).** The depth IC-LoRA raised the median on both seeds: on the city from 0.05 to 0.21, then from 0.08 to
  0.17; on the island from 0.08 to 0.18, then from 0.05 to 0.25. Every frame stayed under 0.65 (and under the relative bar) on both sides, and the city with
  control failed the flicker gate on both seeds. On the city it holds the layout through the first half and ends as one large sphere.
- **Aleph 2.0 / Gen-4.5 (Runway).** The two scenes went opposite ways:
  - **City:** Aleph kept the pack's layout frame for frame and painted an aurora into the empty sky: 62 of 81 frames under 0.65
    (43 under the relative bar), median 0.57. Gen-4.5 from the first frame read 81 under on both counts, median 0.07.
  - **Island (the old pack, not run again):** Aleph did not edit the input. It drew the prompt's island from scratch, a pull-back
    over a sea that the pack does not have: 81 under on both counts, median 0.08. The prompt describes a shot, and Aleph followed it over the video.

  Aleph answered the 81 frames it was sent at 16 fps with 81 frames labelled 24 fps, frame k being frame k of the input. Read by time,
  the first reading ran out at frame 54 and gave 66 under, median 0.05. The record is the same task read again frame for frame
  (`--set task=`), with no new generation.
- **Seedance 2.5 Flash (Runway), city.** With control: 63 under 0.65 (47 under the relative bar), median 0.55, flicker FAIL. Without: 80 under on both counts, median 0.06. The edit
  came back 4.7 s long, so its last 6 frames are held, and it lights the sky (0.93).
- **Topaz.** The upscale kept the geometry it was given. Frames under 0.65, before and after: 47 and 43 on the city, then 52 and
  48 (seed 1, then seed 2); 81 and 81 on the island on both seeds. Under the relative bar: 29 and 29 on the city, 39 and 39 on the
  island (seed 1); 31 and 29 on the city, 29 and 28 on the island (seed 2). The medians moved by 0.02 at most. No count rose:
  under 0.65 the city's fell by four frames on each seed, under the relative bar by two at most.

**So did control help?** On the shape reading, yes:
- for every model on the city, on every seed it was run with;
- for the local model and LTX-Video on the island, on both seeds;
- not for Aleph 2.0 on the island (the old pack), which did not follow its input.

On the gate, no: nothing passed. One or two runs per seed and model are not a measure of a model.

**Run it again without a key.** The records are the result: `pnpm bench -- table --dir bench` prints the table above from them.
Each `bench.json` keeps both sides' gate readings, cost, time and notes, and no path of the machine it ran on.
A side run from now on also keeps a `provenance` field (the commit, whether the tree was clean, a sha256 of the gates' thresholds,
the platform), and so does a new `steer.json`; every record published here was written before the field existed and has none.
A record the table cannot read stops the table (exit 2) with the file named: a `bench.json` that is not JSON or not a control
bench's record, and two folders that record the same run (scene, clip, model, adapter and seed), which the table would count twice.
Nothing is skipped. `--record` reads the record already in its folder the same way, so a broken one is named, not written over.

**Run it again with keys.** Each hosted model reads its key from the environment and nowhere else; without it the run stops before
anything is sent. Every run is priced before it is sent and refused over `--set maxCost`:
- Replicate: the price is the H100's per-second rate for the 5 minutes of work it is allowed;
- Runway: the price is from the model's per-second rate;
- Topaz: the price is the request's own estimate, before it is accepted.

```bash
# the packs: the city's (neural:run --dry writes it to <out>/prepared/pack) and the island's (island README, "control pack")
pnpm neural:run -- --dry --seed 1 --size 832x480 --out /tmp/packs/city-832x480

# local: a ComfyUI with the 14B pair and the 4-step LoRAs (see "Run it")
pnpm bench -- --pack /tmp/packs/city-832x480/prepared/pack --adapter comfy-wan --scene city --out /tmp/bench/city/comfy-wan \
  --record bench/city/comfy-wan-s1 --seed 1 --prompt "<the record's prompt>" --set model=14b --set lightning=true --set free=false

# hosted: the same, with the model's key in the environment (or saved under ⋯ → Keys, and then no NAME=... in front)
REPLICATE_API_TOKEN=... pnpm bench -- --pack <a 1248x704 pack> --adapter replicate --scene city --out <dir> --record bench/city/replicate-s1 --seed 1 --set maxCost=0.5 --timeout-min 15
RUNWAY_API_KEY=...      pnpm bench -- --pack <an 832x480 pack> --adapter runway --scene city --out <dir> --record bench/city/runway-aleph-s1 --seed 1 --set maxCost=170
TOPAZ_API_KEY=...       pnpm bench -- --pack <an 832x480 pack> --adapter topaz --scene city --out <dir> --record bench/city/topaz-s1 --seed 1 --set source=<the local with-control output.mp4> --set maxCost=3
```

Each record keeps its prompt (`prompt`). `--arm with|without` runs one side and keeps the other from the record already there.
`--set models=seedance` asks Runway for the Seedance pair.

What was spent the first time: on Replicate $0.97 for eight sides, $0.47 on seed 1 and $0.50 on seed 2 (by each prediction's
`predict_time`); on Runway 631 credits; on Topaz 4 credits. The island run again from the fresh pack: $0.52 on Replicate for its four
sides and 2 Topaz credits. Each record's `cost` gives its own.

![Five moments of the city clip: the pack, Gen-4.5 from the first frame, Aleph 2.0 on the pack's frames](bench/city/runway-aleph-s1/sheet.jpg)

The city clip, Runway's pair. Left to right: the pack's frame, Gen-4.5 from the first frame (it flies into the cluster on its own
path), and Aleph 2.0 on the pack's frames (the same layout, restyled, with an aurora where the pack's sky is empty).

![Five moments of the island clip: the pack, the local model without control, and with it](bench/island/comfy-wan-s1/sheet.jpg)

The island clip, the local model, from the fresh pack. Without control (middle) it hardly moves: the ridge under the sky from the
first frame to the last, with dark specks over the snow at the end. With control (right) it follows the pack's camera and ridge,
with the cliffs smeared into streaks.

**The island's records: six run again, Runway's not.** The island packs were first drawn when the island's scene stood in a dark
room, so the first third of the clip carried a near-black band over the top of the frame (28 per cent of its first frame, gone by
frame 680), and the side without control, which starts from that frame, carried it to the end. The island is flown under a sky since
([the island's README](../island/README.md#the-sky-the-flight-is-flown-under)). Both packs were drawn again with the commands below,
and the local model's, LTX-Video's and Topaz's pairs (six records, both seeds) were run again from them, with each record's own
prompt, seed and label. Runway's pair was not: before sending, the adapter priced it at 168 credits for Aleph 2.0 and 60 for
Gen-4.5, 228 in all (the first run was billed 200), more than this run's budget had left. Its record is still of the old pack: the
table marks its two rows *old pack*, and `RETIRED_PACKS` in `src/bench.ts` keeps that one hash; they are not to be read against
the others until the pair is run again. The city's records are untouched: its flight is in space, where nothing stands behind the
city but the scene itself, and no side carries a band.

```bash
# the two island packs the records read (no key, no model; 31 s and 59 s here): 81 of the flight's frames 598 to 718, every 1.5th
ONLY=$(node -e "console.log(Array.from({length: 81}, (_, k) => Math.round(598 + 1.5 * k)).join(','))")
pnpm --filter @masia-media-lab/island control -- --out /tmp/packs/island-832x480  --only $ONLY --width 832  --height 480
pnpm --filter @masia-media-lab/island control -- --out /tmp/packs/island-1248x704 --only $ONLY --width 1248 --height 704

# then the seven pairs, each with its record's own prompt and label (`prompt` and `label` in its bench.json)
pnpm bench -- --pack /tmp/packs/island-832x480 --adapter comfy-wan --scene island --out /tmp/bench/island/comfy-wan-s1 --record bench/island/comfy-wan-s1 --seed 1 --prompt "<the record's prompt>" --label "<the record's label>" --set model=14b --set lightning=true --set free=false
pnpm bench -- --pack /tmp/packs/island-832x480 --adapter comfy-wan --scene island --out /tmp/bench/island/comfy-wan-s2 --record bench/island/comfy-wan-s2 --seed 2 --prompt "<the record's prompt>" --label "<the record's label>" --set model=14b --set lightning=true --set free=false
REPLICATE_API_TOKEN=... pnpm bench -- --pack /tmp/packs/island-1248x704 --adapter replicate --scene island --out /tmp/bench/island/replicate-s1 --record bench/island/replicate-s1 --seed 1 --prompt "<the record's prompt>" --label "<the record's label>" --set maxCost=0.5 --timeout-min 15
REPLICATE_API_TOKEN=... pnpm bench -- --pack /tmp/packs/island-1248x704 --adapter replicate --scene island --out /tmp/bench/island/replicate-s2 --record bench/island/replicate-s2 --seed 2 --prompt "<the record's prompt>" --label "<the record's label>" --set maxCost=0.5 --timeout-min 15
TOPAZ_API_KEY=... pnpm bench -- --pack /tmp/packs/island-832x480 --adapter topaz --scene island --out /tmp/bench/island/topaz-s1 --record bench/island/topaz-s1 --seed 1 --prompt "<the record's prompt>" --label "<the record's label>" --set source=/tmp/bench/island/comfy-wan-s1/with/output.mp4 --set maxCost=3
TOPAZ_API_KEY=... pnpm bench -- --pack /tmp/packs/island-832x480 --adapter topaz --scene island --out /tmp/bench/island/topaz-s2 --record bench/island/topaz-s2 --seed 2 --prompt "<the record's prompt>" --label "<the record's label>" --set source=/tmp/bench/island/comfy-wan-s2/with/output.mp4 --set maxCost=3
RUNWAY_API_KEY=... pnpm bench -- --pack /tmp/packs/island-832x480 --adapter runway --scene island --out /tmp/bench/island/runway-s1 --record bench/island/runway-aleph-s1 --seed 1 --prompt "<the record's prompt>" --label "<the record's label>" --set maxCost=170

pnpm bench -- table --dir bench --write README.md    # and the table in this file again from the records
```

Topaz reads the local model's own clip, so its two records can only be made after the two `comfy-wan` runs of the same seed; the
record's `sides.with.what` names the file each one read. What the island cost when it was first run: Replicate $0.402 for its four
sides, Runway 200 credits, Topaz 2 credits. Run again, from the records' own `cost`: Replicate $0.521 for its four sides, Topaz 2
credits, Runway nothing. The local model and the upscaler's "without" side sent nothing.

## Steering a clip step by step

`pnpm steer -- table --records steer --into README.md` (in `neural/`) writes the table below from the records in [`steer/`](steer/). It
reads no model and needs no key. The loop itself (`plan`, `step`, `pick`, `stitch`), the contract and what goes stale are in
[STEER.md](STEER.md).

<!-- steer-table -->
9 clips, each made once with one seed (a steered clip: one seed a trial). **The shape median is the gate's median correlation over a step's new frames against the whole pack (the bar is 0.65); the seam is the mean difference in levels from the frame a step starts on to its first new frame, beside it in brackets the median difference between neighbouring frames inside the step; the thirds are the shape median over the clip's first, middle and last third of its frames, whatever its steps, beside each in brackets its frames under the relative bar.** The gate holds every frame to 0.65; the relative bar holds each frame to the lower of 0.65 and the pack's own reading of it less 0.10, a looser count, given second. One clip a mode is not a measure of a model: it says what these clips did.

**Clips of 81 frames.**

| scene | model | mode | step 1: shape · seam (motion) | step 2: shape · seam (motion) | step 3: shape · seam (motion) | step 4: shape · seam (motion) | step 5: shape · seam (motion) | thirds: shape (frames under the relative bar) | clip: frames under 0.65 · under the relative bar · median | flicker | jobs | price |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| city | LTX-Video 13B 0.9.7 depth IC-LoRA | one shot, with control | 0.35 · - (13.8) | 0.24 · 27.9 (19.3) | 0.26 · 14.8 (22.5) | -0.04 · 53.3 (49.0) | -0.34 · 3.4 (0.3) | 0.34 (27) · 0.24 (27) · -0.33 (27) | 81/81 under 0.65 · 81/81 (relative bar) · median 0.21 | FAIL | 1 | $0.222 |
| city | LTX-Video 13B 0.9.7 depth IC-LoRA | steps of 16, no selection | 0.23 · - (13.6) | 0.22 · 73.6 (17.6) | 0.23 · 64.3 (26.3) | 0.03 · 66.5 (53.1) | -0.44 · 47.1 (0.5) | 0.23 (27) · 0.20 (27) · -0.43 (27) | 81/81 under 0.65 · 81/81 (relative bar) · median 0.19 | FAIL | 5 | $0.178 |
| city | LTX-Video 13B 0.9.7 depth IC-LoRA | steps of 16, the gates pick | 0.23 · - (13.6) · s1 of 3 | 0.22 · 73.6 (17.6) · s1 of 3 | 0.17 · 56.0 (20.0) · s2 of 3 | 0.13 · 67.5 (45.7) · s2 of 3 | -0.32 · 37.2 (1.0) · s2 of 3 | 0.23 (27) · 0.17 (27) · -0.32 (27) | 81/81 under 0.65 · 81/81 (relative bar) · median 0.17 | FAIL | 15 | $0.565 |
| city | WAN 2.2 Fun Control 14B | one shot, with control | 0.61 · - (13.9) | 0.56 · 29.8 (23.8) | 0.66 · 22.5 (26.2) | 0.62 · 28.2 (30.0) | 0.90 · 5.7 (2.2) | 0.58 (15) · 0.64 (10) · 0.89 (4) | 46/81 under 0.65 · 29/81 (relative bar) · median 0.63 | FAIL | 1 | this machine, 11 min |
| city | WAN 2.2 Fun Control 14B | steps of 16, no selection | 0.61 · - (15.4) | 0.43 · 23.7 (18.5) | 0.33 · 12.3 (15.0) | 0.25 · 8.6 (10.7) | 0.70 · 3.8 (1.1) | 0.53 (17) · 0.31 (27) · 0.69 (8) | 61/81 under 0.65 · 52/81 (relative bar) · median 0.49 | PASS | 5 | this machine, 48 min |
| city | WAN 2.2 Fun Control 14B | steps of 16, the gates pick | 0.63 · - (14.9) · s2 of 3 | 0.44 · 27.2 (20.9) · s3 of 3 | 0.41 · 13.9 (19.3) · s3 of 3 | 0.33 · 12.9 (14.3) · s1 of 3 | 0.71 · 3.9 (1.2) · s1 of 3 | 0.56 (15) · 0.39 (27) · 0.70 (8) | 59/81 under 0.65 · 50/81 (relative bar) · median 0.49 | PASS | 15 | this machine, 109 min |

**Clips of 177 frames.**

| scene | model | mode | shape by step | seams: median · worst (motion) | thirds: shape (frames under the relative bar) | clip: frames under 0.65 · under the relative bar · median | flicker | jobs | price |
|---|---|---|---|---|---|---|---|---|---|
| city | WAN 2.2 Fun Control 14B | steps of 80, no selection | 0.61 0.60 0.77 | 9.0 · 14.6 (13.6) | 0.62 (10) · 0.59 (29) · 0.77 (16) | 111/177 under 0.65 · 55/177 (relative bar) · median 0.61 | PASS | 3 | this machine, 19 min |
| city | WAN 2.2 Fun Control 14B | steps of 80, the gates pick | 0.62 0.66 0.87 (s2 s3 s1 of 3) | 9.5 · 16.3 (14.1) | 0.63 (10) · 0.61 (13) · 0.87 (10) | 92/177 under 0.65 · 33/177 (relative bar) · median 0.64 | PASS | 9 | this machine, 51 min |
| city | WAN 2.2 Fun Control 14B | steps of 16, the gates pick | 0.65 0.60 0.52 0.50 0.30 0.33 0.38 0.13 0.57 0.63 0.63 (s2 s3 s2 s2 s3 s3 s3 s1 s3 s2 s1 of 3) | 9.6 · 28.3 (10.4) | 0.55 (31) · 0.33 (59) · 0.63 (59) | 164/177 under 0.65 · 149/177 (relative bar) · median 0.52 | PASS | 33 | this machine, 123 min |
<!-- /steer-table -->

**The three modes.** One clip, the city of the bench (81 frames at 16 fps), cut into five steps of 16 new frames (step 1 is frames 0
to 16, step 5 frames 64 to 80). Every clip is read the same way, whatever made it (`record`): the shape gate over the whole clip against
the whole pack, its frame-by-frame correlations cut into the steps.
- **one shot, with control**: the bench's seed-1 run with control (`bench/city/<model>-s1`), read step by step; not made again.
- **steps of 16, no selection**: one trial a step (seed 1), locked whatever it reached (`plan --trials 1 --no-floor`).
- **steps of 16, the gates pick**: three trials a step (seeds 1 to 3), the best score locked (`plan --trials 3 --no-floor`). The score is the
  shape median less 0.01 per level of seam, less 0.1 when the flicker gate fails (STEER.md). No floor, as in the mode before, so the
  two steered modes differ only in the number of trials. Where a step's inputs were exactly those of the no-selection clip's step (the
  same start frame, the same stretch, model and prompt: the same `inputsHash`), its seed-1 trial is that clip's trial, copied and not
  made again; its record's notes say so, and its jobs and price count it.

**The whole flight (the second table).** Eighty-one frames are one job of either model, so there one shot holds the whole clip and
steps can only add joints. The second table is the city's whole flight at its own speed, longer than a job: flight frames 0 to 176 one
by one, 177 frames (4k + 1, so steps of 80 and of 16 divide it; the flight's last three frames are left out), on WAN alone (this
machine). There is no one-shot row, as the flight does not fit one job.
- **steps of 80, no selection**: the model's window, joined end to end. Three jobs of 80, 80 and 16 new frames, each started on the
  last frame of the one before; seed 1.
- **steps of 80, the gates pick**: the same windows, three trials each; seed 1 is the no-selection clip's trial where the inputs are the same.
- **steps of 16, the gates pick**: eleven steps of 16, three trials each (seeds 1 to 3), as in the first table. Steps 1 to 3 were made
  before the ComfyUI worker crashed (an access violation in its VAE decode); steps 4 to 11 went on from the same board, with the same
  model and settings, once it ran again.

The two models start a step differently. WAN 2.2 Fun Control 14B is given the locked frame as frame 0 of the step. LTX-Video's IC-LoRA
on Replicate takes no start frame (`describe().steps.start` is false), so each of its steps is a new picture under the same control,
and the seam is whatever the model draws at the joint.

**What the records say.** Steering exists and has been measured, on one scene; the records do not show that it gains anything.
- **The 81-frame clip, one job of either model: the steps gave no gain.** On WAN, one shot left 46 of 81 frames under 0.65 (29
  under the relative bar; clip median 0.63, [record](steer/city/comfy-wan-one-shot/steer.json)), steps of 16 with no selection 61 of
  81 (52 under the relative bar; 0.49, [record](steer/city/comfy-wan-steps/steer.json)), and steps of 16 with the gates' pick of
  three a step 59 of 81 (50 under the relative bar; 0.49, [record](steer/city/comfy-wan-picked/steer.json)). Stepping lost geometry step after step, shape medians 0.61, 0.43, 0.33, 0.25 over
  steps 1 to 4 with no selection and 0.63, 0.44, 0.41, 0.33 with the pick, where one shot holds 0.56 to 0.66; the pick did not stop the
  fall. Step 5 is the far view, which reads high in every mode (0.70 to 0.90) and, as the chapter below found, cannot tell a wrong
  picture from a right one. Both stepped clips passed the flicker gate and the one-shot clip failed it. Wall time: 2,855 s with no
  selection, 6,556 s with the pick (each record's `wallTimeS`).
- **LTX-Video, the same clip.** Every frame of all three clips is under 0.65 and under the relative bar (81 of 81), clip medians 0.21, 0.19 and 0.17
  ([one shot](steer/city/replicate-one-shot/steer.json), [steps](steer/city/replicate-steps/steer.json),
  [the pick](steer/city/replicate-picked/steer.json)). It takes no start frame, so every joint is a cut: seams of 37 to 74 levels.
- **The whole flight, 177 frames, longer than a job (WAN only).** Here the picked clip reads better: 92 of 177 frames under 0.65
  against 111 with no selection (33 against 55 under the relative bar), clip median 0.64 against 0.61
  ([picked](steer/city-177/comfy-wan-picked-80/steer.json), [no selection](steer/city-177/comfy-wan-steps-80/steer.json)); by window
  0.62, 0.66, 0.87 against 0.61, 0.60, 0.77, and thirds with 10, 13 and 10 frames under the relative bar against 10, 29 and 16. One clip a mode cannot separate that from seed noise: it is one seed series, the
  records keep only the trial each step locked, and from the second window on the picked clip starts each window on another frame
  than the clip without selection does.
- **The third mode on the whole flight, steps of 16 with the gates' pick, reads worst of the three**: 164 of 177 frames under 0.65
  (149 under the relative bar), clip median 0.52 ([record](steer/city-177/comfy-wan-picked-16/steer.json)), against 111 and 92 (55
  and 33 under the relative bar) for the model's window joined end to end. It lost geometry step after step, as on the 81-frame clip: shape medians 0.65, 0.60, 0.52, 0.50 over steps 1 to 4, then 0.30
  to 0.38, and 0.13 at step 8 (flight frames 112 to 128; the worst frame, 122, reads 0.00). From step 3 on every new frame is under
  the relative bar, and so under 0.65, the far view too: the last third reads 0.63 with all 59 of its frames under, where the two
  window clips read 0.77 (16 under the relative bar) and 0.87 (10 under). Seams: median 9.6 levels, worst 28.3 (step 5). It passed the flicker gate. Thirty-three jobs, 7,403 s
  of wall time, against 1,110 s and 3,032 s for the two window clips. It is one clip on one seed series, like the others: it says
  what this clip did, not that steps of 16 lose more on every flight.

The flight's last third is the far view, where the gate reads high whatever is drawn, so drift there is read by the frames under
the bar, not by the median. The short clip spreads 81 frames over the 180-frame flight (2.2 flight frames to a frame), while the
whole flight goes one flight frame to a frame, so the two tables do not compare frame for frame.

![The city, LTX-Video: the pack's frame at the end of each step, then one shot, steps, the gates' pick](steer/city/sheet-replicate.jpg)

The city on LTX-Video, the last frame of each of the five steps (columns). Rows: the pack, one shot with control, steps with no
selection, steps with the gates' pick. The two stepped rows share steps 1 and 2 (the same trial) and both end on towers the pack does
not have. `pnpm steer -- sheet --pack <pack> --step 16 --row "one shot=<frames>" --row ... --out <file.jpg>` draws it.

![The city, WAN 2.2 Fun Control 14B: the pack's frame at the end of each step, then one shot, steps, the gates' pick](steer/city/sheet-comfy-wan.jpg)

The same on WAN 2.2 Fun Control 14B. The two stepped rows look alike and keep the pack's darkening; the one-shot clip brightens again
at steps 4 and 5 with a cyan haze the pack does not have.

![The whole city flight on WAN 2.2 Fun Control 14B: the pack every 32 frames, then the windows joined end to end with no selection and with the gates' pick, then steps of 16 with the gates' pick](steer/city-177/sheet-comfy-wan.jpg)

The whole flight on WAN, every 32nd frame and the last (columns; frames 32 to 176). Rows: the pack, the model's window joined end to
end with no selection, the same with the gates' pick, steps of 16 with the gates' pick. All three keep the cluster, the strut and the
ring of spheres the whole way. In the far view the two window rows draw the cluster as a glowing ball without the pack's aurora plumes,
and the picked one adds a diagonal streak of light; the steps of 16 wash the frame to a flat blue haze from frame 128 on and draw the
cluster as a dim ball with a violet rim.

**What this does not show.** One scene, one clip a mode, three seeds a step, on one machine for WAN and on Replicate for LTX-Video. It
does not measure a model: a different seed series could reorder the rows. The whole flight was steered on WAN alone. The island has
not been steered. The floor (`plan --floor`)
was not used, so nothing here says what a step that stays open costs. A person's pick (`pick`) was not exercised on these clips, only
in the tests.

**Run it again.** The records are the result: `pnpm steer -- table --records steer` prints the table from them with no model and no key.
To make a clip again (in `neural/`; the pack as for the bench, a ComfyUI with the 14B pair and the 4-step LoRAs, or the Replicate key in
the environment):

```bash
pnpm steer -- plan <pack> --step 16 --fps 16 --trials 3 --no-floor --dir <board>
pnpm steer -- step --dir <board> --adapter comfy-wan --set model=14b --set lightning=true --set free=false   # once a step, five times
pnpm steer -- step --dir <board> --adapter replicate --set frames=pack                                       # the same on LTX-Video
pnpm steer -- record --scene city --mode picked --pack <pack> --step 16 --label "<model>" --adapter comfy-wan --dir <board> --out steer/city/comfy-wan-picked
pnpm steer -- record --scene city --mode one-shot --pack <pack> --step 16 --label "<model>" --adapter comfy-wan --frames <bench run's frames> --bench bench/city/comfy-wan-s1/bench.json --out steer/city/comfy-wan-one-shot
pnpm steer -- table --records steer --into README.md
```

The whole flight's pack is the dry run's (`pnpm neural:run -- --dry --window 0..176 --size 832x480 --seed 1 --out <dir>`, from the repo
root); its boards are planned with `--step 80` (the model's window) or `--step 16`, and recorded with the same `--step` into
`steer/city-177/`; its sheet is `sheet --step 32` with one `--row` a clip.

What was spent on Replicate for the steered clips: $0.18 for the five steps with no selection and $0.46 for the twelve trials the
gates' pick sent (three seed-1 trials were the no-selection clip's), by each prediction's `predict_time`. A record's price counts every
trial it holds, copied ones too, so the picked row says $0.565.

## The chapter: a local model and the shape gate

> **Status: run twenty-one times on two local models; the shape gate failed nineteen runs, and two runs passed it (the same settings, two seeds).** The first nine runs used a Wan 2.2 Fun Control 5B model in ComfyUI, which was given the
> depth (or the edges) of a city flight and a reference frame, five times from noise and four times starting from the render itself, and made 81
> frames. Between 13 and 47 of them fall under the bar, the worst always at flight frame 119 (0.09 to 0.45; the pack's own frames read 0.692 at
> worst). Where the gate drops is where the contact image shows the model painting blobs or smearing the struts. A new prompt, 30 steps with cfg 5, and a
> reference frame from the middle of the clip did not help; drawing the geometry's edges as the control instead of its depth read best from noise
> (17 under, median 0.82), and starting the sampler from the render (`--init beauty`) took the depth control from 47 frames under to 19 and, with the
> edges and a start close to the render, to 13. Twelve more runs with the Fun Control 14B pair read 0 to 42 of 81 frames under the bar; what they changed most was how the frames look, and
> the reference image decided that, not the prompt. Run 18 (3 of 81 under the bar) has a blue sky where its reference has a black one, which the shape gate cannot see and a sky diagnostic reads. Run 20, the same request with a reference taken from the middle of the flight, passes, and so does run 21, the same settings on a second seed (which is also another city): 0 of 81 under in both, worst frames of 0.655 and 0.680 against a bar of 0.65, with that reference chosen after run 18 failed, with `--control edges`, on the old six-second miniature flight, and by eye a dark hole where the first sphere's opening should glow and brown dust through the dense middle in both ([runs 10 to 21](#runs-10-to-21-the-14b-pair)). The numbers, the pictures and what the runs did and did not prove are in [The live runs](#the-live-runs).
> Everything else here (the control video, the workflow, the wiring through [`gen`](../gen/)'s local provider, the shape gate in
> [`gates`](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry)) was also tested without a model, against a fake worker and
> against controls made from the pack's own frames.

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

Node 22.6 or newer (the scripts run the TypeScript with `--experimental-strip-types`), pnpm 10, `ffmpeg` with libx264 on the `PATH`, and the city's Chromium (once:
`pnpm --filter @masia-media-lab/export exec playwright install chromium`).

```bash
pnpm install

# no worker: a fake ComfyUI in this process answers with the pack's own beauty frames. Everything but the model runs.
pnpm neural:run -- --dry --out neural/out/dry

# the live pass, against a ComfyUI that has the three model files (below)
pnpm neural:run -- --url http://127.0.0.1:8188 --seed 1 --out neural/out/seed1

# the same pass with the 14B Fun Control pair instead of the 5B (832x480; the files are below), and with the 4-step LoRAs
pnpm neural:run -- --url http://127.0.0.1:8188 --seed 1 --model 14b --out neural/out/seed1-14b
pnpm neural:run -- --url http://127.0.0.1:8188 --seed 1 --model 14b --lightning --out neural/out/seed1-14b-lightning

# no worker, frames already on disk (a worker's output folder, after a client that died): score them against the pack kept in --out
pnpm neural:run -- --frames-dir <folder of 81 PNGs> --seed 1 --out neural/out/seed1 --reuse
```

`--out` takes any directory. The live command is the whole pass: it renders the pack (81 frames at about a second each), makes the
control video and the reference frame, uploads both, queues the graph, polls, fetches the 81 frames, encodes them, runs the shape gate
and writes the report. It exits 0 when every frame's score reached its bar (0.65, or lower on a frame where the pack's own render reads low: [below](#the-bar-against-the-packs-own-reading)), 1 when the gate failed, 2 on bad usage or a broken run.
`pnpm neural:run -- --help` lists the options: `--frames` (4k + 1, default 81), `--size` (default 1280x704), `--fps` (16), `--steps` (20),
`--cfg` (3.5), `--shift` (8), `--prompt`, `--negative`, `--model` (`5b` or `14b`), `--unet`, `--unet-low`, `--clip`, `--vae`, `--min-correlation` (0.65), `--own-margin` (0.1, or `none`), `--timeout-min` (45), `--reuse`
(keep a pack already rendered for the same request), and the [experiment knobs](#experiment-knobs) (the reference frame, the control, the
sampler, where the clip starts and how it is cut, starting from the beauty frames). `--seed` is both the city's seed and the
sampler's. A second run of the same request into the same `--out` is a cache hit in `gen`: the worker is not called again.
`--frames-dir <dir>` calls no worker at all: the PNGs in `<dir>` (as many as `--frames`, in name order) are copied to `<out>/frames`, encoded and
scored against the pack, and `report.json` says `"source": "disk"`, `"generation": "skipped"`, carries a hash of the frames and says in words that
the worker was not called and that its request section holds the command's arguments, not a record of what made the frames. Give it the
same `--seed`, `--frames`, `--stride`, `--from`, `--window`, `--windows` and `--size` the frames were made for; `--reuse` keeps a pack already in `<out>/prepared`.

A dry run of the full 81-frame clip took 164 s on the machine this was written on (software GL, one run): 101 s rendering the pack and
making the control video, 7 s encoding, 43 s in the gate (about 60 s since the readings that are not judged were added), the rest the fake worker; `control.mp4` came to 7.5 MB. A live run adds the
model's time to that: 268 to 427 s on the nine 5B runs below and 418 to 1037 s on the twelve 14B runs, on a 16 GB consumer GPU (each report's `wallTimeS.generate`; run 1's is from the worker's job history).

`pnpm --filter @masia-media-lab/neural controls --out <dir>` is the other command: it renders the pack for a seed and for the next seed,
makes the controls below from the pack's own frames (itself, regraded, the other seed, shifted, mirrored, blurred) and two that hand the pack's
answer back (the control video decoded, the geometry's edges drawn) at the clip's full length, scores each with the gate and prints every
control's lowest, median and highest frame against the bar, with the two readings the gate does not judge (the edge strength along the geometry,
the bodies kept). It needs no worker. Run it
to see what a bar means, and again beside a live run to put the model's frames next to them.

What a run leaves in `--out`:

| Path | What |
|---|---|
| `report.json` | the run's numbers (below) |
| `contact.png` | the moments of the clip, one row each: the pack's beauty frame, the control the model was given, the model's output. The moments are the first frame, a third in, the last, and two thirds in; when the gate failed a frame, the worst-scoring frame replaces the two-thirds one and the frame that passed nearest the middle of the clip is added (five rows), so a failing row has a passing one to be read against; `report.json` lists their flight frames |
| `output.mp4` | the model's frames as H.264 (crf 12) at `--fps` |
| `frames/f0000.png` ... | the model's frames, in order, as the worker returned them (or as `--frames-dir` supplied them) |
| `prepared/` | `pack/` (the control pack of the chosen flight frames, kept as ground truth), `control.mp4`, `ref.png` (not with `--ref-frame none`), `prepared.json`; with `--init` also `init.mp4`; with `--windows` the three files are in `window-<j>/` |
| `gen/` | `generation-log.json`, `state.json` and the content-addressed cache of the runner (not written by `--frames-dir`) |

**Where ComfyUI's input files end up.** Nothing is copied by hand. `gen`'s ComfyUI dialect uploads the reference frame and the control video
through `POST /upload/image`, which stores any file in the server's input folder, as `<sha16>.png` and `<sha16>.mp4` (the extension comes
from the bytes, so the video stays a video), and writes the stored names into the graph's `LoadImage` and `LoadVideo`. The saved frames are
fetched back over `/view`; the copies ComfyUI wrote to its own output folder (under `neural/`) stay there. The upload, the names and the two loaders
were accepted by a real ComfyUI on the live runs below, and from the second run on the client fetched the 81 frames back over `/view` itself.

**What the worker needs.** A ComfyUI with the `Wan22FunControlToVideo`, `LoadVideo` and `GetVideoComponents` nodes (the one on the live run had
them; its version was not recorded, so which release is the first to have them is not known here), and these files in its models folders:
`wan2.2_fun_control_5B_bf16.safetensors` (`diffusion_models`; capital B: a worker matches names exactly), `umt5_xxl_fp8_e4m3fn_scaled.safetensors`
(`text_encoders`) and `wan2.2_vae.safetensors` (`vae`). The names are the defaults of `--unet`, `--clip` and `--vae`. For `--model 14b` the
worker needs the pair `wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors` and `wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors`
(`--unet`, `--unet-low`) and the older `wan_2.1_vae.safetensors` (the 14B does not use the 5B's VAE), and for `--lightning` the two LoRAs
`wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors` and `..._low_noise.safetensors` (`loras`; `--lora-high`, `--lora-low`).

## Experiment knobs

Nineteen of the twenty-one live runs have failed the gate, and runs 20 and 21 passed it, the same settings on two seeds. On the 5B the worst frame was flight frame 119 in all nine, and the second run changed only the prompt, the third the steps and cfg
as well: those are not the lever ([the runs](#the-live-runs)); the twelve runs of the 14B pair read worst at flight frame 63, 65, 110, 119 or 125. The knobs below change what is handed to the model, one thing at a time: the reference frame, the control, how the control is drawn
and stored, the sampler, where the clip starts and how it is cut, and where the sampler starts. The defaults are what the live runs
used, except the negative prompt, which gained four phrases. Every knob is a flag, is recorded in `report.json` under `request`, is keyed in `prepared.json` (so `--reuse` makes again only the files
a changed knob touches, and keeps the rendered pack), and has a test on the dry path. **A knob has been run against a model only if a row of [the live runs](#the-live-runs) says so**; as this was
written those are `--ref-frame mid`, `--ref-frame none`, `--ref-image`, `--control edges`, the steps, cfg and shift, `--model 14b` with `--lightning`, `--cfg-high` and `--lora-strength-high` (both 14B), and `--init beauty --denoise` (5B only). The "why"
column is the reasoning that suggested the knob, taken from the model's published description and from reading the control, not a result
of this repository's. The result is in the paragraphs after the table.

| Flag | What it changes | Why it might help | `report.json` |
|---|---|---|---|
| `--ref-frame first\|mid\|k<n>\|<flight frame>` | which frame of the clip is the reference image. `first` (default), `mid` (45 % of the way in), the n-th frame, or a flight frame the clip holds. | The reference is an appearance donor: the model was trained with a frame from elsewhere in the same clip, and this flight's first frame is a close-up of one sphere. | `request.reference` |
| `--ref-frame none` | no reference image. The graph is the same one without it: `ref_image` of `Wan22FunControlToVideo` is left unconnected (it is an optional input of the node, in the node definitions of a ComfyUI that was queried, as `control_video` is) and the `LoadImage` that fed it is not in the graph, so no picture is uploaded and nothing is written as `ref.png`. The templates in `workflows/` are not changed: the variant is made from them (`withoutReference`). Both models, with `--init`, `--lightning` and `--windows` | the model copies what it is shown as the reference, and the pack's beauty frame is flat-shaded; with none, the look comes from the prompt and the control alone. Run against the 14B pair in runs 14 to 16: ComfyUI accepted the graph with `ref_image` unconnected and returned the 81 frames. Not run against the 5B | `request.reference` (`asked: "none"`, `position` and `flightFrame` null), `controlPack.refSha256` null |
| `--ref-image <file>` | a PNG or JPEG from outside the pack as the reference image, in place of a frame of it (not together with `--ref-frame`). The file is scaled until it covers the picture (both sides at least the request's, the proportions kept) and cut to size from the middle, by ffmpeg with Lanczos, and written as `ref.png`: 8-bit RGB, so an alpha channel is dropped, and the orientation a camera wrote into a JPEG is not applied. A file that is neither a PNG nor a JPEG by its first bytes (not by its name), or is not there, is refused before anything is rendered. With `--windows` the one picture is every window's reference (each window gets its own copy of the fitted file). Both models | a photograph is an appearance donor from outside the flat-shaded render. Run on the 14B pair in runs 17 to 21, with pictures that were already the size of the request, so the scaling and the cut were not exercised; not run against the 5B | `request.reference` (`asked: "image"`, `position` and `flightFrame` null, `external`: the file's base name, format, own size and sha256), `controlPack.refSha256` (the fitted picture the model was given) |
| `--sampler`, `--scheduler`, `--cfg`, `--shift`, `--steps` | the KSampler's numbers and the model-sampling shift | ComfyUI's own template for the 5B uses `uni_pc` / `simple`, cfg 5, shift 8, 20 steps; the defaults here (`euler`, cfg 3.5) are what the first runs used | `request.sampler` ... |
| `--frames 121 --fps 24` | the length and rate of the clip | the 5B was trained at 121 frames and 24 fps; 121 is 4 x 30 + 1 | `request.frames`, `fps` |
| `--frames 1 --from <n>` | a single still: a clip of one frame, flight frame n (frame 0 when `--from` is not given). One pack frame is rendered, `control.mp4` has one frame, the graph's `length` is 1, the reference is that frame (or none, or a picture, as `--ref-frame` and `--ref-image` say), and the gate reads the one frame: it is the clip's worst and its median. The node definition of a ComfyUI that was queried gives `Wan22FunControlToVideo` a `length` from 1 (in steps of 4), so 1 is a length it allows. Tested through the fake worker with `--model 14b` | a keyframe: one picture made from one pack frame, for a first frame or a reference. Not run against a model: that the node returns a single frame is its definition's word, not a run's | `request.frames` (1), `request.flightFrames` |
| `--negative` | the negative prompt, which now also names `soft, out of focus, blobs, melted shapes` | what a soft restyle of spheres turns into | `request.negativePrompt` |
| `--control depth\|edges\|depth-edges\|edges-over-depth` | what the control video draws: the depth (default), the outline of every body and the creases of its facets, the larger of the two, or the depth with the edges drawn dark over it | the model was trained on edge, line and depth controls; the depth of a sphere is a smooth disc with no edge in it, and a thin strut is a few grey levels. The edges are the gate's own geometry edges (an id changes between neighbours, depth jumps by a quarter of itself, the sky silhouette) plus creases | `request.control` |
| `--crease <deg>`, `--lod <px>`, `--facet-px <px>` | for the edge controls: the angle at which a surface turning is a crease (default 20); the screen radius under which a body is drawn as a filled dot, not outlined (default 6; 0 = no dots); and the facet width from which a smaller turn is a crease too (default 0 = off): a body of screen radius R (the radius of the disc of its area) whose neighbouring facets turn by t radians has facets about R x t wide, and a turn above half a degree (under that it is smooth shading) is drawn where R x t reaches the width asked for | a body of a few pixels has no outline to draw. The close sphere at the start of the flight is tiled with facets that turn by 3.5 degrees (median) to 7 (largest) against their neighbours, so at 20 degrees none is drawn and its control is an outline round a black disc. `--facet-px 12` draws them there (at flight frame 0, 22 % of the sphere's pixels become lines; at 20 none do) and, in the dense middle of the flight, on the mid-size spheres whose facets reach 12 px, where a frame's lines go from 18 % of its pixels to 26 % (flight frame 60, the pack's own normals, one machine). A far sphere, whose facets are a pixel or two wide, gets none. Not run against a model | `request.control` |
| `--depth-map minmax\|frame\|clip` | how the depth becomes grey. `minmax` (default): one frame's nearest and farthest pixel are the ends of an inverse-depth scale. `frame`: the same per frame, clamped to the 1st and 99th percentile and gamma 0.6. `clip`: one logarithmic scale for the whole clip (its 1st and 99th percentile), so a grey level means one distance | the per-frame scale pumps where the nearest surface jumps; `clip` removes the pumping and puts the far field under the floor, so a frame can come out nearly black | `request.control.depthMap`, `clipDepth` |
| `--control-codec h264\|lossless` | how `control.mp4` is compressed: crf 10, 4:2:0 (default), or x264 crf 0 in 4:4:4 (a larger file on a clip with noise or fine detail; on the five-frame test clip, which is smooth, a smaller one: 0.41 MB against 0.55 MB) | 8-bit 4:2:0 H.264 crushes small, low-contrast spheres | `request.control.codec` |
| `--from <frame>`, `--stride <n>`, `--window a..b` | where the clip starts and how far apart its frames are. `--window a..b` is the stretch from a to b at the stride (1 unless given), and sets the frame count itself | a clip of the stretch where the first run failed (flight frames 101 to 128) is 28 flight frames, not the whole flight | `request.flightFrames` |
| `--windows <n>` | the clip is n windows of `--frames` frames that share their boundary frame, each its own job with its own control video and reference (default: the middle of the window), the same seed. The clip is the windows joined without the first frame of every window after the first, 1 + n x (frames - 1) frames | the model makes a few seconds well and a whole flight badly; a window's reference is a frame from inside it | `request.windows`, `windows[]` |
| `--model 5b\|14b` | which graph. `5b` (default): one Fun Control 5B model, one `KSampler`, 1280x704. `14b`: the Fun Control 14B pair, 832x480, the graph of ComfyUI's own Wan 2.2 14B Fun Control template: a high-noise model denoises the first half of the steps and leaves its noise in, a low-noise model continues from there to the end, and the 2.1 VAE decodes. `--unet` is then the high-noise file, `--unet-low` the low-noise one; every other knob works as it does on the 5B | the 5B fails at the same dense frames in every run; a larger model is the next lever, and the 14B pair is what the published Fun Control weights come in | `request.model`, `request.models` |
| `--lightning` | with `--model 14b`: a lightx2v 4-step LoRA on each of the two models (strength 1, between the loader and `ModelSamplingSD3`, the order of ComfyUI's own lightning variant), 4 steps split 2 and 2, cfg 1, unless `--steps` and `--cfg` say otherwise. **These are the image-to-video LoRAs** (the files are named `i2v`), not made for Fun Control: whether they work with it is for a run to show (they ran in runs 10, 12 to 14 and 16 to 21, [the 14B runs](#runs-10-to-21-the-14b-pair)). `report.json` says so in `request.model.lightning.note` | about a fifth of the sampling time, if they work | `request.model.lightning`, `request.models.loraHigh`, `loraLow` |
| `--lora-strength-high <x>`, `--lora-strength-low <x>` | with `--lightning`: how strongly each of the two LoRAs is applied, the `strength_model` of its `LoraLoaderModelOnly` (a number from -100 to 100, the range ComfyUI gives it; default 1, which is the graph as it was, byte for byte). Refused without `--lightning`, and `--lora-strength-high` is refused when `--init --denoise` leaves the high-noise model out (the LoRA goes with its model and is not in the graph) | the LoRAs were not made for Fun Control; a smaller strength lets the model and its conditioning count for more. `--lora-strength-high 0.7` was run on the 14B pair in runs 16 and 19 (with `--cfg-high 3`); `--lora-strength-low` has not been run | `request.model.lightning.strengthHigh`, `strengthLow` (there when either flag is given; both are then the values used) |
| `--cfg-high <x>`, `--cfg-low <x>` | with `--model 14b`: the guidance of the high-noise sampler (the first half of the steps) and of the low-noise sampler on their own; the one not given keeps `--cfg`. Above 1 a sampler runs the model twice a step (the positive and the negative prompt), at 1 once. So with `--lightning --cfg 1 --cfg-high 3.5` the first half of the steps is guided at 3.5 and the second stays at 1. A number from 0 to 100, as the node takes it. Refused for the 5B, and `--cfg-high` when `--init --denoise` leaves the high-noise model out | the first half of the steps is where the layout is settled; guidance there with a weaker LoRA, while the second half keeps the cheap setting. `--cfg-high 3` over `--cfg 1` was run in runs 16 and 19 (with `--lora-strength-high 0.7`); `--cfg-low` has not been run | `request.model.twoModels.cfgHigh`, `cfgLow` (there when either flag is given; both are then the values used) |
| `--init beauty --denoise <x>` | the sampler starts from the window's beauty frames (a third upload, `init.mp4`, encoded by the VAE) and denoises the share x of the way, 0 < x < 1, with the control and the reference wired as before. Where it starts: sigma = shift x / (1 + (shift - 1) x), so shift 8 and x 0.25 begin near 0.73, shift 3 and x 0.45 near 0.71. With `--model 14b` the samplers (`KSamplerAdvanced`) have no denoise: the run starts at step steps - round(steps x), so 20 steps and 0.25 start at step 15 and run 5; from step 10 on (about x under a half) only the low-noise model works, and the high-noise one is not in the graph, so not loaded | the layout is then already the pack's, and the model restyles it. The control is still followed but no longer has to make the layout from noise | `request.init` |

Every window is its own stage in `gen`, so a run that stops after window 2 of 3 resumes there. With windows, `report.json` gets `windows[]`: each
window's frames and flight frames, its reference, its control and reference hashes, how it ran, and the gate's reading of the frames
it contributes. The first frame of a window after the first is the previous window's last, and is dropped when they are joined: the gate sees the clip once.

**The temporal diagnostic.** Not a knob: every run also reads each frame against the pack frames up to two places before and after its own
(`gates shape --temporal`), and `report.gate.temporal` holds, per frame, the offset of the pack frame it correlates with best and that correlation,
and the totals: how many frames read best elsewhere, and how many of the frames under the bar would reach it against a neighbour. The gate
has no tolerance in time, so a model that draws the right shapes a few frames early or late fails; this says that is what happened. It is
never judged. On the 81-frame pack with the beauty frames each one place late, 70 of 81 frames read best one place on.

**What is verified, and what is not.** The flags are parsed and refused when they contradict each other; the pack is kept and only the files a knob touches are
made again; the control frames, the windows' arithmetic, the request and the graph are unit tested; and the dry run exercises every flag through the
ComfyUI dialect against the fake worker, which checks every link and loaded file of the graph it is sent. Beyond what [the runs](#the-live-runs) show, nothing says a model does better with any of them. The
`--init` graph (three more core nodes: `LoadVideo`, `GetVideoComponents`, `VAEEncode`) was accepted by a real ComfyUI and ran to success in runs 6 to 9 on the 5B; on the 14B pair it has not been queued. The edge control draws what the gate
measures, so a model that follows it is being asked to draw the gate's own answer: a pass with `--control edges` is a weaker claim than one with the depth.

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

**The 14B graph** (`workflows/wan22-fun-control-14b.json`, `--model 14b`) is the shape of ComfyUI's own Wan 2.2 14B Fun Control template, with this chapter's inputs and a `SaveImage` in place of the template's video writer. The conditioning node is the same
`Wan22FunControlToVideo` (832 x 480, 81 frames, the reference and the control video), the VAE is `wan_2.1_vae.safetensors`, and the model is two chains:

| Node | |
|---|---|
| `UNETLoader` → `ModelSamplingSD3` → `KSamplerAdvanced` (high noise) | `wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors`, shift 8; adds the noise (seed), runs steps 0 to 10 of 20 with cfg 3.5, `euler`, `simple`, and returns its leftover noise |
| `UNETLoader` → `ModelSamplingSD3` → `KSamplerAdvanced` (low noise) | `wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors`, shift 8; adds no noise, takes the first sampler's latent and runs steps 10 to the end |
| `VAEDecode` → `SaveImage` | the low-noise sampler's latent, decoded with the 2.1 VAE; a PNG per frame |

The hand-over is after half the steps, as in the template (20 steps and shift 8: step 10, about sigma 0.889; `report.json` records the step and the sigma under
`request.model.twoModels`). With `--lightning` each chain gets a `LoraLoaderModelOnly` between its loader and its `ModelSamplingSD3`, with 4 steps (2 and 2) and cfg 1,
as in the template's own lightning variant. Where this graph differs from the template: the size (the template's 640 x 640 is the size of its example picture; 832 x 480
is the node's own default and what the 14B is made for, and the gate scales its tolerance with the width, so a score at 832 is read against the `packOwn` score of the same
run, not against the bar's 1280-wide calibration), the output (PNG frames instead of a video file) and the negative prompt (ours; the template's is a Chinese default text).
The node definitions it was written against were read from a running ComfyUI. **This graph was written and tested against the fake worker first. A real ComfyUI has since run it, in runs 10 to 21 ([the 14B runs](#runs-10-to-21-the-14b-pair)): the two-model graph with and without the lightning LoRAs, with the reference frame, without one and with a picture from outside, at 832x480 and 1280x704. The start from the beauty frames on this graph has not been queued.**

This repository added the path to the graph: a video upload that stays an
`.mp4`, and a provider that fetches an 81-image sequence in frame order. Both are fixed in `gen` and pinned by `gen/test/comfy-http.test.ts`
and by this chapter's dry run against `startFakeComfy`, a ComfyUI-shaped worker on a local port that refuses what ComfyUI refuses
(a link to a missing node, no output node, a loader naming a file nobody uploaded, an unfilled placeholder). That worker is the author's
reading of ComfyUI's HTTP API.

A real ComfyUI has answered that reading, twenty-one times. It accepted the uploads under the names the provider gave them, accepted the graph as
queued from this repository and ran it to `success` with 81 frames out, and from the second run on the client fetched the 81 frames over `/view`
in frame order. The first run also found what the fake worker cannot know, the files in a worker's model folders: the UNET file's name was spelled
with a lower-case b, and the worker matches names exactly (fixed, `5B`). See [the live runs](#the-live-runs).

The job runs under the same cost cap, cache and generation log as every other `gen` job: the cap is $0 (the card is ours, a priced job is
refused), the request is keyed by the graph, the prompt, the seed and the hashes of the two inputs, and `gen/generation-log.json` records it.

## The shape gate

`gates shape` (details, algorithm and the controls: [`gates/README.md`](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry)):
edges the pack knows exactly (an id changes between neighbours, depth jumps by a quarter of itself, the sky silhouette) against the
luminance edges of each output frame, softened by 0.3 % of the width, correlated per frame; the worst frame decides against 0.65.
A reading the gate did not give is an error, not a 0: a correlation of 0 is a measured picture that does not follow the pack.
When the gate's output, or a `neural:run` report read as a record, has no `worstCorrelation`, `worstFrame` or `medianCorrelation`,
the pass stops and names what was not measured; nothing is recorded.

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
| the control video itself, decoded | 0.727 (56) | 0.820 | 0.989 | 0 of 81 | 0.727, 0.836, 0 of 54 |
| the geometry's edges, drawn white on black | 0.876 (125) | 0.964 | 0.973 | 0 of 81 | 0.924, 0.973, 0 of 54 |

The last two are not restyles: they are the pack's answer handed back, the depth control video as ffmpeg decodes it and the gate's own geometry
edges drawn as a picture. Both pass, higher than the pack's own frames. A model that copied its control to its output would pass this gate; it
cannot tell a restyle from a copy (see [the limits](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry)), so read a run's contact image beside its numbers.

The bar sits between 0.697, the lowest frame of any control that keeps the shapes, and 0.579, the highest early frame of any control that
moves them by 12 px or more. A shift of 6 px (under half a percent of the width) is about the gate's resolution: it falls under the bar from about flight frame 58 to
frame 92, the same stretch where the unshifted frames score lowest, and clears it elsewhere. The gate reads the layout of edges to a few
pixels, not their exact place.

**The bar is tight, and a live run can fall under it for that reason alone.** The pack's own frames, the pictures the geometry came from, clear it by
only 0.042 over the whole clip (0.692 against 0.65, at flight frame 63, in a dip of 0.69 to 0.74 around frames 58 to 85). A faithful restyle that
also moves a thin strut by a pixel or draws a halo can fall under it and still be right. The report therefore prints the pack's own reading beside the
result (`packOwn`: the same gate on the pack's own beauty frames; it is where a faithful restyle lands, not a ceiling, and a copy of the control scores higher; the report lists it for every frame, beside the run's own), every frame's score and which frame was worst, so a live run can be read, and the
bar moved with `--min-correlation` with the evidence in hand and not by feel. The last frames of the flight (the whole city on dark sky)
read 0.76 to 0.93 even for a mirrored city or another seed's, so only the earlier part of a clip (up to about flight
frame 120) can fail a wrong picture. Those are the two limits of this gate. The live runs below were not decided by the first (their worst frames are far under the bar), and they show
the second: the far view at the end of a clip scores 0.86 to 0.94, which says little.

### The bar against the pack's own reading

A bar of 0.65 on every frame asks more of a smaller picture than the pack's own render gives (at 832x480 its worst frame reads 0.609, and 10 of 81 frames read under 0.65; at 1280x704 the worst is 0.692: [`gates/README.md`](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry) has the readings). From this version `neural:run` reads the pack's own beauty frames first, which it did already for `packOwn`, and judges frame k at

    min(0.65, own_k - own_margin)       own_margin: 0.10 unless --own-margin says otherwise

where own_k is the pack's own reading of frame k. A frame the pack's own render reads at 0.75 or more is judged at 0.65, as before; one it reads at 0.61 at 0.51. The verdict, the exit code and `pass` follow the count under each frame's own bar. `gate.failedFrames` stays the count under `gate.minCorrelation`, so a run's number is comparable with the 21 below, and `gate.failedFramesRelative` is the count under each frame's own bar; `gate.ownMargin` says which margin was used and `gate.bars` holds every frame's bar (three digits, in clip order). The command prints both counts when the rule is on. `--own-margin none` judges every frame at the bar, as the 21 runs below were judged (`ownMargin`, `failedFramesRelative` and `bars` are then null). `--min-correlation` still sets the 0.65 in the `min`, so raising it above 0.65 holds only the frames whose own reading is over that bar plus the margin to more. With `--windows` each window's gate reading holds both counts too.

What the rule does to runs 10 to 21 below, counted again from their saved frames (the frames are not in this repository; [`media/live-runs-own-rule.json`](media/live-runs-own-rule.json) holds every frame's reading, and each run's count under 0.65 is its report's): runs 20 and 21 pass under both; of the other 10 none passes under the rule. The nearest ones: run 18, 3 to 3 frames (under 0.65 to under the rule); run 19, 10 to 5; the 832-wide runs lose 8 to 32 frames. Runs 1 to 9 (the 5B) are not recalculated: the file says so, and gives no count under the rule for them. The table is in [`gates/README.md`](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry). The reports of runs 1 to 21 are not changed: they hold `failedFrames` and `status` as they were made.

The 0.10 is a choice, not a measurement: it lies in a window of about 0.07 to 0.14 that a faithful regrade and a 6 px slip of the pack's own frames give at 832 and 1280 (the numbers are in the gates README), from one pack. `--own-margin` moves it, and the controls command (`--own-margin`) prints the counts for a margin so that the choice can be read again.

## What the report holds

`report.json`: `kind`, `dry`, `note` (a dry run says in words that it says nothing about a model), `seed`, `request` (frames and which
flight frames they are, size, fps, steps, cfg, shift, sampler, scheduler, the three model file names, the prompt and the negative prompt),
`source` (`worker`, `dry` or `disk`), `generation` (`ran`, `resumed` or `skipped`, outputs, cost), `suppliedFrames` (`--frames-dir` only: how many frames and a hash of their hashes), `controlPack` (the pack's content hash and the sha256 of the control video and the
reference), `wallTimeS` (prepare, generate, encode, gate, total), `gate` (status, the bar, the sentence the gate prints, worst, median,
worst frame, failed frames (under the bar), `ownMargin`, `failedFramesRelative` (under each frame's own bar) and `bars`, every frame's correlation, and the four readings that are not judged: `temporal`, `strength`, `bodies` and `sky`, each per frame in clip order, see [the gates README](../gates/README.md#the-shape-gate-did-the-model-keep-the-geometry)), `packOwn` (the worst and median correlation of the pack's own beauty frames under the same gate, and its correlation on every frame in clip order, so a frame of the run can be read against the same frame of the pack, and the same `sky` reading of those frames), `pass`, `contactFlightFrames` (the flight frames of `contact.png`'s rows, four or, when a frame failed and another passed, five) and, in a dry run only, `dryWiring`: what the fake worker
received (the uploads by name, the graph's node classes and the values in its loaders and sampler). The worker's address is not in it.

## A pass over any engine's pack

`pnpm --filter @masia-media-lab/neural pass -- --pack <dir> --adapter fake --out <dir>` runs one pass with no model and no GPU.
`--adapter comfy-wan` runs WAN 2.2 Fun Control through a ComfyUI at 127.0.0.1:8188 (`--url` for another; `--model 5b|14b`, `--steps`). After the job, done or failed, it asks the worker to free the card: `POST /free` with `unload_models` and `free_memory`. `--no-free` leaves the models loaded.

Other flags:
- `--list-adapters` lists the adapters, and the environment variables each needs.
- `--set key=value` passes a setting to the adapter, for one that has no flag of its own. `--poll-ms` and `--timeout-min` (3000 ms, 45 min) set how the job is waited on.
- `--record <run dir>` prints the record of a run already made, read from a pass's `run.json` or a `neural:run`'s `report.json`.
- `--json` prints the new run's record and nothing else.

The exit code is 0 when the shapes held and the flicker gate did not fail, 1 when a check failed, and 2 when the command was used wrongly or the run broke. The pass is `src/pass.ts`, the command `src/pass-cli.ts`.

**The pack** (`src/pack.ts`) is the contract any engine writes, not only the city:

| File | What it holds |
|---|---|
| `frames/fNNNN.png` | the engine's own picture of frame NNNN (the city's folder is `beauty/`) |
| `masks/fNNNN.png` | one id per pixel: 8-bit grey or a palette index, or one colour per body with black for nothing solid (the city's folder is `ids/`) |
| `depth/fNNNN.png` | optional: 16-bit codes, 0 for nothing solid, log-encoded between the frame's near and far |
| `normals/fNNNN.png` | optional: 16-bit RGB |
| `camera.json` | each frame's near and far; needed when there is depth |
| `manifest.json` | the frame numbers, the size, the legend (the id named `sky` is nothing solid), every other file with its bytes and sha256, and `contentHash` |

`writeControlPack` writes a pack. `readControlPack` checks all of it before a pass reads it:
- every file against its sha256 and size;
- every frame of every layer, listed;
- the content hash;
- the camera, where there is depth.

The city's packs read as they are.

**What the shape gate reads of a pack without depth.** An engine that draws in 2D gives frames and masks, nothing more. The shape gate's truth is then the outlines of the masks and nothing else:
- no depth edge, so no line where a body passes in front of a part of itself;
- no crease inside a body.

A pass on such a pack says that the outlines held, not that the geometry did, and the record says which the gate read (`reads: masks` or `depth+masks`). For `comfy-wan`, the control video of such a pack is the outlines drawn white on black, where the city's is its depth. The island's pack, which has depth, has been through four models in [the control bench](#the-control-bench-the-same-model-with-the-control-pack-and-without-it); no pack without depth has been through a model yet.

**The adapter** (`src/adapter.ts`, `src/adapters/`) is the only part that changes with the model: one file, as below. `fake` answers with the pack's own frames, re-graded: 0.85 of the level, lifted by 12, with a grain of 6 levels drawn from the seed. The same pack and seed give the same bytes. `--shift-px n --shift-frames i,j` moves the picture off its shapes on those frames, for the gate to catch.

![Nine frames of the fake adapter on a 2D pack of three discs; the middle frame is moved 48 px to the right](media/pass-fake-moved.jpg)

The fake adapter on a pack of three discs drawn in 2D (masks, no depth), 384x224 at seed 3, with `--shift-px 48 --shift-frames 4`. The eight frames left in place read about 0.98 against the outlines of the masks. The middle frame, moved off them, reads 0.006, and the shape gate fails the run on it alone.

**What is recorded.** `run.json` holds both gates' answers in full. Its `record` is what a scene keeps of the run (`src/contract.ts`): `{ id, model, seed, video, gates: { shape, sky, flicker } }`. Its shape numbers are:
- the bar;
- the margin against the pack's own reading (0.10, unless `--own-margin none`);
- the frames under the bar, and under each frame's own bar;
- the worst and the median.

A scene keeps its control pack as one of its `artifacts`, and its passes as `neural: [{ id, adapter, controlPack, runs, pick }]`. `iterationTable(scene)` makes the table of every run. Four studio tools edit and read them (`tools/src/neural.ts`):
- `studio_neural_attach`
- `studio_neural_run_add`
- `studio_neural_pick`: the picked run becomes a video layer of the scene
- `studio_neural_get`

The types live in this package until the film's schema has them.

**Flicker** is read on the mean luma of the PNG frames, at full range, where a film's is read on an mp4 at limited range. The same swing reads 255/219 times as many levels here, so the gate is stricter here. A clip shorter than the gate's 2 s window skips it. A run passes when the shape gate passes and the flicker gate does not fail.

## Plug in your model

A model is one file, `src/adapters/<id>.ts`. The pass finds it by its name: nothing else is edited. Its default export is `{ id, needsEnv, describe, submit, poll }`:
- `needsEnv` names the environment variables it reads, such as an API key. A provider's key (one of the four in [Keys](#keys)) is read from the environment, else from the keys file; any other name, from the environment only. It is handed to the adapter in `options.env` and never written to a file. Without it the run stops before anything is sent: `<id>: no key: set NAME in the environment` (for a provider's key, followed by `, or save it in the editor's Keys panel ...` and the keys file's path).
- `submit(pack, options)` starts a job and gives back what is needed to ask about it later, as JSON. The pass writes it to `adapter/job.json`.
- `poll(job, options)` answers `running`, `failed` with a reason, or `done` with an mp4's bytes (`video`) or one PNG per frame (`frames`). A video is decoded at the pack's size.
- `release` and `cancel` are optional. `comfy-wan` frees the card in `release`, and interrupts the worker in `cancel` when the pass stops waiting.

`options` holds the seed, the fps, the prompt, the adapter's folder, the command's settings, the variables `needsEnv` names, and an abort signal. `comfy-wan` and `fake` are written this way. The example below is `test/fixtures/adapters/example-cloud.ts`. The tests run it against recorded answers: once with no key, once with a job that runs, and once with a job that fails.

```ts
export default {
  id: 'example-cloud',
  needsEnv: ['EXAMPLE_VIDEO_KEY'],
  describe: (config) => ({ model: String(config['model'] ?? 'example-video-1'), needs: 'api-key', deterministic: false, what: 'a hosted video model' }),
  async submit(pack, { config, env, seed, prompt, signal }) {
    const base = String(config['url'] ?? 'https://video.example/v1');
    const body = new FormData();
    body.append('image', new Blob([await readFile(framePath(pack, 'frames', pack.written[0]!))]), 'first.png');
    body.append('request', JSON.stringify({ seed, prompt: prompt ?? '', frames: pack.written.length }));
    const res = await fetch(`${base}/jobs`, { method: 'POST', headers: { authorization: `Bearer ${env['EXAMPLE_VIDEO_KEY']}` }, body, signal });
    if (!res.ok) throw new Error(`the service answered ${res.status}`);
    return { id: ((await res.json()) as { id: string }).id, base };
  },
  async poll(job, { env, signal }) {
    const headers = { authorization: `Bearer ${env['EXAMPLE_VIDEO_KEY']}` };
    const s = await (await fetch(`${job.base}/jobs/${job.id}`, { headers, signal })).json();
    if (s.status === 'failed') return { state: 'failed', error: s.error ?? 'no reason given' };
    if (s.status !== 'done') return { state: 'running' };
    return { state: 'done', video: new Uint8Array(await (await fetch(new URL(s.video, job.base), { headers, signal })).arrayBuffer()) };
  },
} satisfies ModelAdapter<{ id: string; base: string }>;
```

Run it with `EXAMPLE_VIDEO_KEY=... pnpm --filter @masia-media-lab/neural pass -- --pack <dir> --adapter example-cloud --out <dir>`, once the file is in `src/adapters/`. A model that takes the control video instead of the first frame makes it with `controlFramesOfPack` (`src/adapters/comfy-wan.ts`) and `encodeControlVideo` (`src/control.ts`). Three hosted models are wired in this way (`replicate`, `runway`, `topaz`; what they share is `src/hosted.ts`), and each has been called for [the control bench](#the-control-bench-the-same-model-with-the-control-pack-and-without-it).

## Keys

The hosted adapters need their provider's key; `fake` and `comfy-wan` (a ComfyUI on this machine) need none, and nor does
anything else in this package.

| Adapter | Variable | Set it |
|---|---|---|
| `replicate` | `REPLICATE_API_TOKEN` | in the environment, or saved in the editor's Keys panel |
| `runway` | `RUNWAY_API_KEY` | the same |
| `topaz` | `TOPAZ_API_KEY` | the same |

The environment wins over a saved key. The Keys panel (`pnpm dev`, then ⋯ → Keys) keeps saved keys in
`~/.config/masia-media-lab/keys.json` (`%APPDATA%\masia-media-lab\keys.json` on Windows; [`keys/README.md`](../keys/README.md)),
outside the project. The pass and the bench read the key in their own process and hand it to the adapter, which puts it in the
request's auth header only (`Authorization: Bearer`, Topaz's `X-API-Key`): not in `job.json`, `run.json`, a bench record, a
log line, an error, a URL or a command line; a saved key is not put into the environment either, so no child process gets it. `test/keys.test.ts` runs the whole round on a made-up key: save it, run the bench on `replicate` against a recorded
service (every API call carries it; the clip download does not), delete it, then search the working tree: no file holds it.
`--list-adapters` names each adapter's variables.

## The live runs

Nine runs, one seed (1), 81 of the 180 flight frames, 1280x704, 16 fps, on one machine with a 16 GB consumer GPU; the ComfyUI version was
not recorded. The model is `wan2.2_fun_control_5B_bf16.safetensors`. Each run is a result about this model, this control and one seed; none is a verdict on
depth- or edge-controlled video models. Runs 2 to 9 went through `pnpm neural:run` against the live worker (upload, queue, poll, fetch,
encode, gate); run 1's client was killed before the fetch and its frames were scored with `--frames-dir` (below). Runs 10 to 21 used the 14B pair and have [a table of their own](#runs-10-to-21-the-14b-pair).

| Run | What it changed | Under 0.65 (of 81) | Worst (flight frame) | Median | Best | Model time |
|---|---|---|---|---|---|---|
| 1 | the prompts of `src/workflow.ts`, depth control, the first frame as the reference | 17 | 0.115 (119) | 0.743 | 0.899 | 359 s |
| 2 | run 1 with a new prompt and negative prompt | 27 | 0.092 (119) | 0.686 | 0.757 | 401 s |
| 3 | run 2 with 30 steps and cfg 5 | 30 | 0.110 (119) | 0.672 | 0.759 | 427 s |
| 4 | run 2 with `--ref-frame mid` | 47 | 0.090 (119) | 0.608 | 0.793 | 268 s |
| 5 | run 4 with `--control edges` | 17 | 0.234 (119) | 0.822 | 0.941 | 270 s |
| 6 | run 4 starting from the beauty frames: `--init beauty --denoise 0.25`, shift 8 (starts at sigma 0.727) | 19 | 0.256 (119) | 0.735 | 0.861 | 360 s |
| 7 | run 4 with `--init beauty --denoise 0.45 --shift 3` (starts at sigma 0.711) | 19 | 0.266 (119) | 0.734 | 0.861 | 299 s |
| 8 | run 5 (edges) with `--init beauty --denoise 0.25`, shift 8 | 16 | 0.303 (119) | 0.746 | 0.883 | 282 s |
| 9 | run 8 with `--denoise 0.12` (starts at sigma 0.522) | 13 | 0.453 (119) | 0.749 | 0.890 | 297 s |

The pack's own frames read 0.692 at worst, 0.778 median, none under the bar. Run 1's prompt is the painterly default of `src/workflow.ts` (its negative prompt has since gained four phrases); runs 2
to 9 asked for faceted low-poly spheres with flat triangular panels, hard edges and a navy background, with a negative prompt against blobs,
smoke and soft forms (the full text is in each report's `request`). Run 1's model time is from the timestamps in ComfyUI's job history ([as the worker returned it](media/live-run-1-comfy-history.json)), because its client
died; the others are the report's `generate` time, which also holds the uploads, the polling and the fetch of 81 frames. The reports as written:
[run 1](media/live-run-report.json), [2](media/live-run-2-report.json), [3](media/live-run-3-report.json),
[4](media/live-run-4-report.json), [5](media/live-run-5-report.json), [6](media/live-run-6-report.json),
[7](media/live-run-7-report.json), [8](media/live-run-8-report.json), [9](media/live-run-9-report.json). Runs 2 to 8 were written before `ceiling` was renamed
`packOwn` and carry the old key; run 9's `packOwn` holds the worst and the median, and run 1's, written again, also the pack's score on every frame. Runs 2 to 5 predate the edge-strength and bodies readings, which run 1's rewritten report and runs 6 to 9 have. The report of run 1 is the scoring of copied frames (`"source": "disk"`); the others say `"source": "worker"`.

**What the table says.** The prompt did not move the failure: run 2 changed only the prompt and went from 17 frames under the bar to 27, with the worst frame
at the same place, and run 3 added steps and cfg and read the same (30). On one seed, a difference of a few frames between runs 1 to 3 is not evidence of anything,
and a change that moved the failure would have to move the worst frame, which stayed at flight frame 119 in all nine runs. The reference from the middle of the
clip made it worse: in run 4 every frame from 0 to 69 is under the bar (32 frames), then 96 and 101 to 130. One reading, not tested here: the model
starts from a picture of flight frame 81 and the first control frames ask for something else. Changing the control to the geometry's edges (run 5, the same
reference) left 17 frames under the bar but changed everything else: the worst frame rose to 0.234, the median to 0.822, the best to 0.941, and the frames
under the bar are 60 to 69 (5 frames), 96, 101 to 105, 110 to 114 and 119 to 128 (5), where run 4 had 47. From frame 139 to the end it reads 0.91 to 0.94.

Two cautions on run 5. The edge control draws what the gate measures, so a model that follows it is being asked to draw the gate's own answer; the geometry's edges
handed back as a picture score 0.876 at worst and 0.964 median ([the controls](#the-shape-gate)), and run 5's median is below that. And its failures are the dense
middle of the flight, which the control video fills with white lines (the contact image shows it). The temporal diagnostic says it is not timing: 8 of the 81 frames
read best against a neighbouring pack frame, and none of the 17 under the bar would reach 0.65 against one (run 4: 15 and none).

![The five moments of run 5: the pack's frame, the edge control the model was given, the model's frame, at flight frames 0, 60, 90, 119 and 179](media/live-run-5-contact.jpg)

Rows are flight frames 0, 60, 90 (the frame that passed nearest the middle of the clip), 119 (the worst-scoring frame) and 179; columns are the pack's frame, the control the model was given and the model's frame.
One reading by the author. Row 1: the big close sphere comes back a black disc with the orange opening kept; its control is an outline round a black interior
(the pack's facets turn by only 3 to 7 degrees, under the default `--crease`), so the model had nothing to hold inside it
(`--facet-px` draws them). Row 2: the control is the outline of many spheres, a disc and a strut; the model puts a rounded blob
at each, with the disc and the strut in place. Row 3, frame 90, a frame that passed (0.731, the pack's own 0.758 there): the ring of spheres, the strut and the big sphere are where the pack has them, in nearly its colours, so on this frame the gate and the eye agree. Row 4, the worst frame: the control is a tangle of white lines, the rings of spheres and the lattice
of struts, and the model returns a dark smear with a pale sphere in the middle. Row 5: the far view reads right, a sphere of blue dots; the pack's two beams of green light are not drawn.

**Starting from the render (runs 6 to 9).** `--init beauty --denoise x` hands the sampler the pack's own beauty frames, encoded, as its starting latent and
noises them only part of the way, so the model does not have to make the layout from noise; the control and the reference are wired as before. Run 6 is run 4
with that start (0.25 at shift 8, from sigma 0.727): 19 frames under the bar where run 4 had 47, the worst frame 0.256 where it was 0.090, the median 0.735 where it
was 0.608. The first 69 frames, which run 4 lost to a reference that no longer matched the control, are back; what is left are the stretches run 5 failed in, 58 to 67
(5 frames), 96, and 101 to 128 (13). Run 7 changed the share and the shift together (0.45 at shift 3, sigma 0.711, nearly the same place on the noise scale) and read the
same: 19 under, the same frames, median 0.734. With the edges as the control (run 8) it left 16 under against run 5's 17; the worst frame rose from 0.234 to 0.303, and the
median fell from 0.822 to 0.746 and the best from 0.941 to 0.883, which fits a start from the render pulling the frames toward the render's own reading (median 0.778)
and away from the control's lines. Run 9 started closer to the render still (0.12, sigma 0.522) and read 13 under, the worst 0.453, the median 0.749; the frames under the bar are
60 to 65 (3), 101 to 105 (3), 110 to 114 (3) and 119 to 125 (4). In run 9's contact image the near view and the far view are the render, frame 60 has its spheres with softened
edges, and frame 119, the worst, keeps the big sphere and the rings but the lattice of struts is smeared into a blue web. The edge-strength diagnostic agrees (median ratio
0.757 in run 6 and 0.876 in run 9, lowest 0.48 and 0.60), the bodies of 24 pixels or more are all kept (3986 of 3988; 3985 in run 7), and in none of the four would a failing
frame reach the bar against a neighbouring pack frame. One reading, not tested here: what is lost is smaller than a body, the one-pixel struts, which the 5B's VAE (a
higher compression than the 2.1 one, by its published description) cannot carry, so a pass through it smears them whatever the sampler does. A run at `--denoise 0.02`, about a
round trip through the VAE alone, would say, and had not been made as this was written. None of the four passes the gate.

### Runs 10 to 21: the 14B pair

Twelve more runs on the same machine, on seed 1 except the last (run 21, seed 2), with the 14B Fun Control pair (`--model 14b`; the files are named in each report's `request.models`) and `--control edges` in all of them, so the caution on run 5 applies to each. 81 of the 180 flight frames, 16 fps, at 832x480 unless a row says 1280x704. The gate and its bar (0.65) were not changed for them. At 832 the pack's own render reads 0.609 at its worst frame (flight frame 63) and 0.703 median, and 10 of its 81 frames, flight frames 60 to 81, read under 0.65; at 1280x704 it reads 0.692 and 0.778 and none does (seed 1's pack; run 21's, seed 2's, reads 0.753 and 0.801). The prompt of runs 10, 11 and 13 is the one of runs 2 to 9 (faceted low-poly spheres, a navy background). The photographic prompt of runs 12 and 14 to 21 begins "Photorealistic footage from a spacecraft camera flying slowly through an enormous orbital structure in space" and its negative prompt names illustration, cgi, haze and bloom; both texts are in each report's `request`. "Edge strength" is the median of the diagnostic above: the output's gradient along the geometry's edges as a share of the render's. Model time is the report's `generate` time, as in the table above.

| Run | What it changed | Under 0.65 (of 81) | Worst (flight frame) | Median | Best | Edge strength | Model time |
|---|---|---|---|---|---|---|---|
| 10 | the 14B pair with `--lightning` (4 steps, cfg 1), the first frame as the reference, the prompt of runs 2 to 9 | 34 | 0.339 (63) | 0.669 | 0.951 | 0.895 | 422 s |
| 11 | run 10 without the step LoRAs: 20 steps, cfg 3.5 | 39 | 0.362 (63) | 0.655 | 0.940 | 0.758 | 1010 s |
| 12 | run 10 with the photographic prompt and negative prompt (the reference is still the first frame, the stylised one) | 34 | 0.314 (63) | 0.671 | 0.942 | 0.910 | 538 s |
| 13 | run 10 at 1280x704 | 11 | 0.489 (119) | 0.772 | 0.971 | 0.915 | 619 s |
| 14 | run 12 with `--ref-frame none` | 16 | 0.485 (119) | 0.819 | 0.937 | 0.899 | 431 s |
| 15 | run 14 without `--lightning`: 20 steps, cfg 3.5 | 42 | 0.395 (125) | 0.649 | 0.939 | 0.589 | 1037 s |
| 16 | run 14 with `--cfg-high 3 --lora-strength-high 0.7` | 29 | 0.542 (119) | 0.694 | 0.958 | 0.615 | 424 s |
| 17 | run 12 with `--ref-image`: the city's first frame rendered with one hard sun, no ambient light and a black sky, 832x480 | 23 | 0.469 (63) | 0.722 | 0.965 | 1.298 | 418 s |
| 18 | run 17 at 1280x704, with that frame rendered at 1280x704 as the reference picture | 3 | 0.597 (119) | 0.846 | 0.968 | 1.362 | 558 s |
| 19 | run 18 with `--cfg-high 3 --lora-strength-high 0.7` | 10 | 0.571 (110) | 0.827 | 0.970 | 1.007 | 715 s |
| 20 | run 18 with the reference picture rendered at flight frame 90 instead of flight frame 0 | 0 | 0.655 (65) | 0.862 | 0.970 | 1.318 | 572 s |
| 21 | run 20 with `--seed 2`: another city as well as another sampler seed, the reference picture the same | 0 | 0.680 (65) | 0.888 | 0.969 | 1.234 | 589 s |

Runs 20 and 21 pass the gate, and the other ten do not (below). The reports as written: [10](media/live-run-10-report.json), [11](media/live-run-11-report.json), [12](media/live-run-12-report.json),
[13](media/live-run-13-report.json), [14](media/live-run-14-report.json), [15](media/live-run-15-report.json), [16](media/live-run-16-report.json), [17](media/live-run-17-report.json), [18](media/live-run-18-report.json), [19](media/live-run-19-report.json), [20](media/live-run-20-report.json), [21](media/live-run-21-report.json). Run 20's and run 21's carry `gate.sky`; the reports of runs 10 to 19 predate it.
The contact images of runs [10](media/live-run-10-contact.jpg), [12](media/live-run-12-contact.jpg), [13](media/live-run-13-contact.jpg), [14](media/live-run-14-contact.jpg), [17](media/live-run-17-contact.jpg), [18](media/live-run-18-contact.jpg), [19](media/live-run-19-contact.jpg), [20](media/live-run-20-contact.jpg) and [21](media/live-run-21-contact.jpg) have the layout of run 5's (the pack's frame, the control, the model's frame; the flight frames of the rows are in each report's `contactFlightFrames`).

**Steps and where the frames fail.** Without the step LoRAs (run 11: 20 steps, cfg 3.5) the request of run 10 took 1010 s against 422 s, 2.4 times as long, and read 39 frames under the bar where run 10 read 34, a median of 0.655 where it read 0.669, and an edge strength of 0.758 where it read 0.895. The same step from run 14 to run 15 (which also changed the cfg, 1 to 3.5) is 42 under and a median of 0.649 in 1037 s against 16 under and 0.819 in 431 s. In neither pair were 20 steps better on the gate than 4. The frames under the bar are in the middle of the flight: the first is flight frame 101 in run 18, 65 in run 19, 63 in runs 13 and 14, 36 in runs 16 and 17, 29 in runs 10, 12 and 15 and 2 in run 11, and the last is 125 or 128 in every run but 18 and 19 (119); runs 20 and 21 have none. The worst frame is flight frame 63 in runs 10 to 12 and 17, which is also the worst frame of the pack's own render at 832, 119 in runs 13, 14, 16 and 18, 125 in run 15, 110 in run 19 and 65 in runs 20 and 21. The temporal diagnostic puts 3 to 12 of the 81 frames best against a neighbouring pack frame, and in none of the twelve runs would a frame under the bar reach 0.65 against one. The bodies of 24 pixels or more are kept (2172 to 2198 of 2198 at 832, 3977 to 3987 of 3988 at 1280, and 4104 of 4105 in run 21's pack, which is another city).

**The reference decides the look.** One reading by the author. Runs 10 and 12 have the same reference (the first frame of the pack, a stylised render of spheres on navy), the same control and the same settings, and differ only in the prompt: run 12 asks for photographic footage of metal, ceramic and gold in hard sunlight. Their contact images, [run 10's](media/live-run-10-contact.jpg) and [run 12's](media/live-run-12-contact.jpg), are the same picture, blue spheres on a navy ground, and so are their numbers (34 and 34 under, median 0.669 and 0.671). The text did not move the look. Run 14 is run 12 without the reference: [its contact image](media/live-run-14-contact.jpg) shows white, grey and dark spheres with a brown opening on a grey-blue ground in the near and middle views (the far view is black), the materials and the light the prompt asks for, but a grey sky where it says black. Run 17 gives the model a reference from outside the pack: the city's own first frame rendered with one hard sun, no ambient light and a black sky. [Its contact image](media/live-run-17-contact.jpg) has a black sky, hard light, and matte white and dark spheres with gold ones, and holds that through the flight to the far view at 832 (run 18, below, is the same request at 1280x704). The same prompt and negative prompt with three references (the stylised frame, none, the hard-sun frame) gave three looks: with this model and these settings the reference image decided the look, and the text alone did not override it.

**The number and the look disagree on run 13.** Run 13 is run 10 at the size the 5B ran at. It had the fewest frames under the bar of the first 17 runs (11) and a median of 0.772 against run 10's 0.669. By one reading of [its contact image](media/live-run-13-contact.jpg) its frames are worse than run 10's: at flight frame 90 (row 3) the right half of the picture is a flat blue, and at frame 119 (row 4), the worst frame of the run (0.489), the picture is a smear of blue and violet patches with the sphere in the middle; [run 10's contact image](media/live-run-10-contact.jpg) shows a dark navy ground in every row where the ground is visible. The gate reads edges, not look: a frame with lines where the geometry has them and few elsewhere can score well and be washed out. That is a limit of the gate, not a finding about the model.

**The number and the look disagree on run 18, more than on run 13.** Run 18 is run 17 at 1280x704, with the same frame rendered at that size as its reference picture (the picture's sha256 is in the report and is not run 17's). Of the first eighteen runs it has the fewest frames under the bar (3 of 81; run 13's 11 was the fewest before), the highest worst frame (0.597, flight frame 119), the highest median (0.846, against the pack's own render's 0.778 at this size) and the highest edge strength of the 14B runs (1.362). It still fails, on flight frames 101 (0.646), 110 (0.648) and 119 (0.597). By one reading of [its contact image](media/live-run-18-contact.jpg) the look that run 17 held at 832 is lost from about a third of the flight on. Row 1 (flight frame 0) has the reference's look: hard light, matte spheres, a black sky. In rows 2 to 4 (flight frames 60, 90 and 119) the right half of the picture is a blue sky, and in row 5 (frame 179) a blue patch lies over the right half of the city; the reference, the prompt and run 17 all have a black sky. The gate does not see it: at flight frames 60 and 90 it reads 0.756 and 0.721, over the bar, where the pack's own render reads 0.719 and 0.758. The sky reading below puts numbers on it: 0.216 of the sky lit at the median frame, 0.685 at the most (flight frame 69), 47 of 81 frames with more than a tenth of it lit, from flight frame 22 to 125. This is the strongest evidence in this repository that the shape gate is necessary and not sufficient: the shapes were kept better than in any other run and the frames are wrong. It is not a finding about the size: runs 17 and 18 differ in the width of the picture and of the reference together, there is one seed, and nothing here says 832 is the better size for the model.

**A second reading: does the sky stay sky? (a diagnostic, not a gate.)** The shape gate reads edges and no colour, so a sky that is blue instead of black is outside what it can fail. `gates shape --sky` reads it, and the report carries it as `gate.sky` (the pack's own render's as `packOwn.sky`). The pack's id mask marks the pixels of "nothing solid" (the legend's `sky`, id 0, in `manifest.json`). Of those pixels, kept clear of every other id by 0.5 % of the width (4 px at 832, 6 at 1280, so that a softened or anti-aliased edge does not count), the reading is the share that is brighter than a luma of 30 in the output frame. It is not judged: no bar, no calibration, no effect on a verdict or an exit code, and its two constants (the luma, and the tenth of the sky above which a frame is counted as lit) are a first choice. The saved reports of runs 10 to 19 were written before it existed and have no `gate.sky`, so it was read from each of those runs' saved frames and pack, and from run 20's, with `gates shape <frames> --pack <pack> --sky --json`, with no worker; the same read gives each of the eleven reports' worst frame, median, failed frames and every frame's correlation again (to the report's three digits), and run 20's own `gate.sky` shares again. Run 21's row is its report's own `gate.sky`. The shares of every frame are in [`media/live-runs-sky.json`](media/live-runs-sky.json); the frames and the packs are not in this repository.

| Run | Share lit, median frame | Share lit, the frame with the most (flight frame) | Frames over a tenth (of 81) |
|---|---|---|---|
| 10 | 0.002 | 0.279 (128) | 2 |
| 11 | 0.034 | 0.714 (119) | 30 |
| 12 | 0.002 | 0.101 (119) | 1 |
| 13 | 0.650 | 1.000 (141) | 70 |
| 14 | 1.000 | 1.000 (0) | 58 |
| 15 | 0.997 | 1.000 (34) | 58 |
| 16 | 0.737 | 1.000 (114) | 57 |
| 17 | 0.000 | 0.027 (63) | 0 |
| 18 | 0.216 | 0.685 (69) | 47 |
| 19 | 0.221 | 0.759 (101) | 47 |
| 20 | 0.000 | 0.012 (63) | 0 |
| 21 | 0.000 | 0.068 (63) | 0 |
| the pack's own render, 832x480 | 0.007 | 0.509 (128) | 24 |
| the pack's own render, 1280x704 | 0.002 | 0.577 (128) | 24 |

Read as numbers: runs 14 to 16, which had no reference picture, have a median of 1.000, 0.997 and 0.737, with the sky lit from the first frame (1.000, 1.000, 0.998) to flight frame 125 or 128. Run 13, with the stylised reference at 1280x704, has 70 frames over, including the last one. Run 18 has a median of 0.216, 0.685 at the most (flight frame 69) and 47 frames over, from flight frame 22 to 125, none before and none after; run 17, the same request at 832x480, has 0.000 at the median, 0.027 at the most and no frame over. Run 19 reads as run 18 does (0.221, 0.759 at the most at flight frame 101, 47 frames over, from flight frame 22 to 125) run 20 as run 17 does (0.000, 0.012 at the most, no frame over) and run 21 as run 20 does (0.000, 0.068 at the most at flight frame 63, no frame over). In runs 10 and 12 the median is 0.002: their ground is navy, and at a luma of 30 navy reads as unlit.

Two limits, and no calibration. A dark navy sky reads as unlit at that constant, so the reading cannot tell navy from black. And the pack's own render is no reference for a black sky: its aurora and stars light its sky late in the flight (a median of 0.002 and 0.577 at the most at 1280, from flight frame 128; the pack of run 21, another city, reads 0.004 and 0.564 at the most, 24 frames over, from flight frame 128). What a gate on the sky would judge it against, the reference picture or a stated rule that the sky is black, and where its bar would sit, are for whoever builds one; no run here is failed by this reading.

**The negative prompt at cfg 1.** The `--lightning` runs (10, 12, 13, 14, 16 to 21) sample at cfg 1 (runs 16 and 19 at cfg 3 on the high-noise half), where classifier-free guidance, the unguided prediction plus cfg times (the guided minus the unguided), is the positive prompt alone: the negative prompt is not applied. That is how guidance works at cfg 1, not something these runs measured. Run 15 (cfg 3.5, 20 steps, no LoRA) is the only run of the photographic prompt in which the negative prompt can act, and it differs from run 14 in the cfg, the steps and the LoRAs together, so no pair of runs here isolates the negative prompt. Run 16 puts cfg 3 on the high-noise sampler alone, with that LoRA at 0.7, where the guidance applies to the first half of the steps: it reads 29 under against run 14's 16, a worst frame of 0.542 against 0.485, a median of 0.694 against 0.819 and an edge strength of 0.615 against 0.899, in 424 s against 431 s.

**Run 19: guidance on the high-noise half did not cure the sky.** Run 19 is run 18 with the two settings of run 16 (`--cfg-high 3 --lora-strength-high 0.7`), so that the negative prompt, which names haze, glow and bloom, acts on the first half of the steps. It reads 10 of 81 under the bar (flight frames 65, 74, 76, 78, 81, 83, 85, 101, 110 and 119) against run 18's 3, a worst frame of 0.571 (flight frame 110) against 0.597, a median of 0.827 against 0.846 and an edge strength of 1.007 against 1.362, in 715 s against 558 s. Its sky is lit as run 18's is: a median of 0.221 and 0.759 at the most, 47 frames over a tenth, from flight frame 22 to 125 (run 18: 0.216, 0.685, 47). The same two settings read worse on the gate from run 14 to run 16 as well (16 under to 29). One comparison on one seed: it says that the change cured neither the sky nor the shapes, and not why.

**Runs 20 and 21 passed the gate, on two seeds.** Run 20 is run 18 with one change: the reference picture is the same render (one hard sun, no ambient light, a black sky) of flight frame 90, the middle of the flight, where most of the picture is black sky, instead of flight frame 0 (the report's `request.reference` has the picture's file name and sha256). It reads 0 of 81 frames under the bar, the first of the runs to do so: a worst frame of 0.655 (flight frame 65), a median of 0.862 (the pack's own render's is 0.778 at this size), a best of 0.970, an edge strength of 1.318, in 572 s. Its sky reading is 0.000 at the median frame and 0.012 at the most (flight frame 63), with no frame over a tenth.

Run 21 is run 20 with `--seed 2`. `--seed` is the city's seed and the sampler's, so it is not the same pack: it is another city (`controlPack.hash` differs, and the pack has 4105 bodies of 24 pixels or more against 3988) restyled from the same reference picture, which is the render of the first city's flight frame 90 (the sha256 in `request.reference` is run 20's). It reads 0 of 81 frames under the bar: a worst frame of 0.680 (flight frame 65, as in run 20), then 0.684 (flight frame 67) and 0.688 (flight frame 63); a median of 0.888 (the pack's own render's is 0.801 for this city, whose worst frame reads 0.753); a best of 0.969; an edge strength of 1.234; in 589 s. Its sky reading is 0.000 at the median frame and 0.068 at the most (flight frame 63), with no frame over a tenth. Read the two with no more weight than this:

- **Two seeds of two, each a different city, and the margins are 0.005 and 0.030.** Run 20's worst frame is 0.655 against a bar of 0.65, and the next two read 0.658 (flight frame 63) and 0.663 (flight frame 67); run 21's is 0.680, in a city whose own render reads 0.753 at worst against 0.692 for the first. That is two draws of one request on one machine. It is a repeat of the pass, and it says nothing of a third seed, of another request, or of a reference picture rendered from the city it is used for.
- **A tuned result, not a prediction.** The reference frame was chosen after run 18 had failed, as a frame of the flight whose sky is black; this README compares no other frame. Run 21 repeats the choice, it does not test it: it uses the first city's render.
- **The weaker claim, and the old flight.** It is with `--control edges`, which draws what the gate measures (see the knobs above), and on the old six-second miniature flight, 81 of its 180 frames at a stride of 2.2 and shown at 16 fps; a pass on this is not a pass on a longer or slower flight.
- **By eye it is not right where the two readings cannot see it.** By one reading of [its contact image](media/live-run-20-contact.jpg), in row 1 (flight frame 0) the glowing orange opening of the first sphere, which the pack's own frame has, is a black hole; in row 3 (flight frame 119), the dense middle of the flight, the picture is brown dust on a black ground around the big sphere. Row 2 (flight frame 60) has matte spheres on a black sky and row 4 (flight frame 179) the far view on black. The shape gate reads edges and the sky reading reads the sky; a hole where an opening glows and dust where a lattice stands are in neither. By one reading of [run 21's contact image](media/live-run-21-contact.jpg) the same holds on seed 2: the sky is black throughout; the inside of the first sphere's opening (row 1) is dark again, a dark grey cap where run 20 has a black hole; the pack's blue patchwork spheres come out as plain white and grey ones (rows 1 and 2), so the colour of the render is not held, and nothing here reads colour apart from the sky; and the dense middle (row 3) is dust again, paler than in run 20.

Run 17's edge strength, 1.298, run 18's, 1.362, run 19's, 1.007, run 20's, 1.318 and run 21's, 1.234 are the five above 1: the output's gradient along the geometry's edges is stronger than the render's. Run 17's 23 frames under the bar are 20 between flight frames 36 and 83, and 119, 121 and 125; run 18's 3 are flight frames 101, 110 and 119; run 19's 10 are flight frames 65, 74, 76, 78, 81, 83, 85, 101, 110 and 119.

### Run 1 in detail

![The five moments of run 1: the pack's frame, the depth control, the model's frame, at flight frames 0, 60, 90, 119 and 179](media/live-run-contact.jpg)

Rows are flight frames 0, 60, 90 (the frame that passed nearest the middle of the clip), 119 (the worst-scoring frame) and 179; columns are the pack's frame, the depth control the model was given
and the model's frame. [`media/live-run-report.json`](media/live-run-report.json) is the `report.json` of the scoring (its
`request` section holds the command's arguments, see `--frames-dir` above). The scoring was made again, from the same 81 frames (the report's hash of them is the one it had), with the
code of this repository when the contact image gained its fifth row; every gate number is the one the first scoring printed, and the report now also holds the
readings that were added after it (`temporal`, `strength`, `bodies`) and the pack's score on every frame.

```
FAIL  81 frames; edge correlation worst 0.115 (frame 119), median 0.743, best 0.899; 17 below 0.65
the pack's own beauty frames, read by the same gate: worst 0.692, median 0.778
```

The second line is worded as the command now prints it; run 1 printed it as `ceiling (the pack's own beauty frames, same gate)`.

The command was `pnpm neural:run -- --url http://127.0.0.1:8188 --seed 1 --out <dir>`; the client was killed after the submit (below), and the frames the
worker had written were scored with `--frames-dir`. Scoring them with the pack kept took 57 s the first time, 101 s the second. The request: seed 1, 81 of the 180 flight frames (every
second or third), 1280x704, 16 fps, 20 steps, cfg 3.5, shift 8, `euler` / `simple`, the default prompts of `src/workflow.ts`.

**The curve, in words** (flight frame: the model's correlation; the pack's own frames read 0.69 to 0.79 on every frame up to 98 and
0.76 to 0.88 from 101 to 128). Frames 0 to 58 sit between 0.65 and 0.78, the pack's own band, with one frame under the bar, frame 29,
at 0.647. Frames 60, 63 and 65 drop to 0.339, 0.605 and 0.501 (the pack's own frames read 0.72, 0.69 and 0.70 there) and the clip is
back at 0.71 by frame 67. Frames 67 to 98 read 0.67 to 0.81. Frames 101 to 128, thirteen frames in a row, are all under the bar: 0.466,
0.497, 0.492, 0.604, 0.358, 0.416, 0.380, 0.498, **0.115**, 0.224, 0.212, 0.374, 0.453. From frame 130 the clip recovers, 0.67 and 0.74 at
130 and 132, and from frame 139 to the last frame every frame reads 0.86 to 0.90. The three stretches under the bar are 29, 60 to 65 and
101 to 128: 1 + 3 + 13 = 17 frames.

**What the eye sees on the contact image.** Row 1 (frame 0) is close to the reference frame, which is the pack's beauty frame 0: the model
returns it with a mean difference of 7.7 of 255 per colour sample, and 30 % of the samples differ by more than 8. It is not a copy, and it says little
about whether the control was followed. Row 2 (frame 60) is a flight between spheres: the model has painted cream, rounded blobs where
the pack has coloured spheres, and the big disc and strut of the pack have merged into one pale mass. Row 3 (frame 90, a frame that passed, 0.802 against the pack's own 0.758 there): the
ring of spheres, the strut and the big sphere are where the pack has them, and the model has painted the spheres cream where the pack has blue and teal and left the big sphere pale, so a
frame the gate passes still lost the colours. Row 4 (frame 119, the worst): the
pack has rings of blue spheres on a lattice of struts; the model has one pale mass in the middle and another at the left edge, no rings,
and the struts have become thin streaks. Row 5 (frame 179), the whole cluster far away: it reads right, a sphere of dots with a green
glow at the top (the pack's two beams of light are not drawn as beams). The stretches where the gate drops are the stretches where the
model replaced the spheres in the middle of the flight; the far view at the end is where it scores 0.86 to 0.90. This is one reading of
one contact image by the author.

**What the gate did on this run.** It located the failure in the stretches where the eye sees the spheres replaced, and it scored the clean stretches high.
That is one run read against one picture, not a validation of the gate.

**Run 1's client was killed.** The client process was killed by the machine for low memory right after it submitted the job, while the worker was running.
This repository holds no measurement of the client's memory use; the person who ran it took the cause to be the machine's memory pressure and not the client, and
nothing here shows otherwise. The 81 frames were copied by hand from the worker's output folder and scored with the same `scoreClip` and `gateShape` (first with a throwaway
script, then with `--frames-dir`, which gave the same numbers). The next four runs went through the same client to the end.

### What a real worker has proven, and what it has not

- Proven, in every run: the upload (`POST /upload/image`, a `.png` and an `.mp4` stored under the names the provider gave them), the
  `LoadVideo` and `GetVideoComponents` nodes on a control video from this repository, the graph as queued by this repository, a run to
  `success`, and 81 PNGs out in the worker's output folder.
- Proven, in runs 2 to 9: the client's own fetch of the 81 frames over `/view`, in frame order, and the encode and the gate after it, with
  nothing copied by hand.
- Proven, in runs 6 to 9: the `--init` graph's three more nodes (`LoadVideo` and `GetVideoComponents` on a third upload, `init.mp4`, and `VAEEncode`), as queued by this repository.
- Proven, in runs 10 to 21: the 14B graph as queued by this repository (two `UNETLoader` and `ModelSamplingSD3` chains, two `KSamplerAdvanced`, the 2.1 VAE), with and without the two lightning LoRAs, with the reference frame, without one and with a picture from outside, at 832x480 and 1280x704, and the two numbers of runs 16 and 19 (`--cfg-high`, `--lora-strength-high`) written into it.
- Shown, in runs 20 and 21: a pass of the shape gate by this model on two seeds (0 of 81 under in each, worst frames of 0.655 and 0.680 against 0.65), with `--control edges`, a reference picture chosen after run 18 failed, the old miniature flight, and one machine. Not shown: a third seed, another request, or a reference picture chosen before a failure.
- Shown, in runs 13 and 18: that the shape gate and the look can disagree. Run 18 has the fewest frames under the bar of the first eighteen runs and a blue sky where its reference has a black one. The gate is necessary and not sufficient; a diagnostic of the sky (`--sky`, above) reads it, and no gate on the sky is built.
- Not proven: any knob that no row above used (the depth maps, the codec, the other controls, the sampler, `--frames 121 --fps 24`, `--frames 1`, `--windows`,
  `--facet-px`, `--init` on the 14B pair, `--cfg-low`, `--lora-strength-low`), a seed other than 1 on any request but run 20's (its repeat is run 21), and anything about a ComfyUI version (one run was repeated on a second machine with a different one: below).

**The two limits found before the first run.** The bar of 0.65 is tight: the pack's own frames clear it by 0.042, so a model that
kept the shapes but redrew edges could have fallen under it too, and the report's `packOwn` reading and per-frame scores are what to read next
to a verdict. On these runs the margin is not what decided it: the worst frame is 0.09 to 0.45 and a stretch of frames sits under 0.61, far from
a 0.04 question; the tight bar did not decide any of them. Runs 20 and 21 are the exceptions: their worst frames are 0.655 and 0.680 and the bar is 0.65. The second limit is in them: the gate is blind on the late frames, where the whole city on dark sky reads
0.86 to 0.90 whatever the model drew (0.91 to 0.94 on run 5), so a pass on a clip's last third says little; the failures here are all in the first 136 flight frames.

**What would change the result is not known.** Another seed has been tried for one request only (run 21 of run 20's). Nobody has tried a clip cut to the stretch that fails
(`--window 101..128`), windows, the other depth maps, the combined controls (`depth-edges`, `edges-over-depth`), the sampler of ComfyUI's template, or the control
video at a different speed. The gate speaks for the first stretch of the clip: frames 0 to 58 of run 1 score in the pack's own band, a pass that can be
failed, except frame 0, which is the reference. It cannot speak for the far view at the end, where a wrong picture scores 0.76 to 0.93.
What failed is the middle of the flight, among the spheres.

## Not done / known gaps

- **The ComfyUI version and the GPU model were not recorded.** The nodes the graph needs (`Wan22FunControlToVideo`, `LoadVideo`,
  `GetVideoComponents`) were there on the machine used, so which release has them is not known here.
- **The start from the beauty frames on the 14B graph has not been run.** `--init` with `--model 14b` is tested against the fake worker (the samplers' steps and noise, the files named) and
  rests on `KSamplerAdvanced` noising the encoded frames to the sigma of its start step, which is the author's understanding of ComfyUI and has not been checked against one.
  The 14B graph and the lightning LoRAs (the image-to-video ones, which were not made for Fun Control) have run, in runs 10 to 21, and so have `--ref-frame none`, `--ref-image`, `--cfg-high` and `--lora-strength-high`;
  `--cfg-low`, `--lora-strength-low` and `--frames 1` (a length of 1, which the node definition allows) have not.
- **Two seeds, one machine.** Twenty runs on seed 1 and one on seed 2 (run 21, the repeat of run 20), on one machine. A repeat may differ: the worker's output is not deterministic by contract, and no run
  was repeated on that machine. One was repeated on a second machine, with a different operating system, GPU backend and ComfyUI version: the seed and the settings of run 5 gave 17 of 81 frames under
  the bar and a median of 0.820 there, against 17 of 81 and 0.822 here. The gate's reading was reproduced across the two machines; the pixels are not claimed to be the same.
- The bar (0.65) is set from controls, and the pack's own frames clear it by 0.042 at their worst at 1280 (at 832 they do not clear it on 10 of 81 frames). A faithful model could fall under it
  on edge style alone; no run so far needed that margin to fail. The bar against the pack's own reading (0.10 below it) is a choice from one pack at two widths (see above), was not read at 640, and has been applied to saved frames, not to a live run's verdict: `gate.failedFramesRelative` is first written by a run made after it.
- **The pass has run models once or twice a side.** The control bench's runs are passes: `comfy-wan` on this machine's ComfyUI and the three hosted adapters, with control and without, on two clips; Runway once a side, the others with two seeds. Their tests run on recorded answers and a fake ComfyUI, with no network. Two seeds are not a repeat, and the hosted models are not deterministic by contract.
- The report from `--frames-dir` is the gate's reading of hand-copied frames. Its `request` section is the command's arguments, which on run 1
  were the defaults the live command used, not a record read back from the worker.
- The tests that render the pack and encode the film need a Chromium and an ffmpeg with libx264. They skip on a machine without
  them, and fail instead of skipping when `MML_REQUIRE_RENDER` is set (which CI does on Ubuntu). The Windows CI job installs no Chromium, so they
  skip there.
- The numbers in the controls tables are one machine's readings: the five-frame table from one run of `test/pipeline.test.ts`
  (`NEURAL_READINGS=<file>` writes them; repeated runs gave the same figures), the 81-frame table from one run of `controls`. The tests
  assert bounds, not the figures. The control video's byte stability is a claim for one ffmpeg build. The bar of 0.65 was measured at 1280 wide; the bar against the pack's own reading at 832 and 1280.
- 81 frames spread over a 180-frame flight play 1.19 times faster than the flight; a `--stride` clip keeps the flight's speed and
  covers less of it.

## Tests

`pnpm --filter @masia-media-lab/neural test` runs 259 tests in seven files.

- **`test/units.test.ts`, 83 tests; needs nothing.** Which flight frames a clip is made of, the depth-to-control map, the graph's placeholders against the request, the contact sheet and which moments it shows, the controls' makers, the command lines' refusals, and `--frames-dir`'s refusals.
- **`test/pipeline.test.ts`, 80 tests.** A real pack at 1280x704 from Chromium, the dry run through the ComfyUI dialect against the fake worker, exit codes, the gate on controls, and frames supplied from disk scored against a kept pack with no worker. It takes a minute and a half on the machine above, and seven and a half on a shared one under load.
- **`test/pass.test.ts`, 17 tests; about 20 s.** It uses packs drawn by the test, three moving discs, one in 2D with colour masks alone and one with depth, 8-bit masks and a camera. It covers:
  - the pack's checks (a changed file, a frame not listed, depth without a camera);
  - the mask numbering and the gate's view of a pack;
  - the adapter registry;
  - the `fake` adapter end to end: pack, run, the checks, the record, the iteration table;
  - one frame moved 24 px off its shapes, which fails the shape gate on that frame alone;
  - a `neural:run` report read as a record;
  - the `pass` command;
  - `comfy-wan` against gen's fake ComfyUI, which must get one job and then `POST /free`. This test needs ffmpeg;
  - a model plugged in as one file, against a recorded service: refused without its key, run with it, the key kept out of `run.json` and `job.json`, and a job that fails;
  - a shape reading the gate did not give, which is an error, not a correlation of 0, from the gate and from a `neural:run` report.
- **`test/keyframes.test.ts`, 17 tests; about 10 s.** The contract in [`KEYFRAMES.md`](KEYFRAMES.md) on a board of three moving discs: a keyframe planned on the pack frame at its time, candidates read by the shape gate, an approval locked to the sha256 of its bytes (a picture changed on disk is refused), a segment that will not run until both its ends are approved, the seam gate on the first and last frame, stitching to the sum of the segments' frames less one a seam, approving another picture for a middle keyframe making exactly its two neighbouring segments stale, a new prompt doing the same, the board drawn as one sheet, an image model plugged in as one file against a recorded service with its key kept off the board, and the command's exit codes (a refusal 2, a failed check 1).
- **`test/bench.test.ts`, 37 tests; about a minute.** The control bench and the three hosted models, with no network and no GPU:
  - the prices, the settings and the switch;
  - `replicate`, `runway` (both pairs, the upload, a task read again) and `topaz` against recorded answers, each refused without its key; `runway` and `topaz` also refused over `maxCost` before anything is billed;
  - how an answer is fitted to the pack, by time or frame for frame;
  - `comfy-wan` with its control video left out, against the fake ComfyUI;
  - the bench on the `fake` adapter end to end: both sides, the record, the sheet, merging a side into a record, the table and the command;
  - a record the table cannot read (named with its file, never skipped), the same run recorded twice, and the table above against `bench table` over the records.
- **`test/keys.test.ts`, 3 tests; a few seconds; the last needs ffmpeg.** Every adapter's key is a provider's of [Keys](#keys); the
  message without a key; and a made-up key saved, a bench on `replicate` against recorded answers, the key deleted: it went out in
  every API call's auth header and in no log line, no child process's command line or environment, and no file of the working tree.
- **`test/steer.test.ts`, 22 tests.** Steering on three discs with the `fake` adapter: the steps and what goes stale, the gates' pick
  with and without a floor, a person's pick, the stitch, the step-by-step reading of a clip, a record the table cannot read (named with
  its file, never skipped) and the same clip recorded twice, the table above against `steer table` over the records, the two models
  that take steps (their requests, with no network and no GPU) and the command.

`src/` holds:
- `control.ts`: depth to control video;
- `prepare.ts`: pack, control, reference;
- `workflow.ts`: the two graphs, prompts, request;
- `run.ts`: the whole `neural:run`;
- `contact.ts`: the contact image;
- `clips.ts` and `controls.ts`: the controls, and the command that measures them;
- `cli.ts`;
- `pack.ts`, `adapter.ts` with `adapters/`, `pass.ts`, `pass-cli.ts` and `contract.ts`: a pass over any engine's pack;
- `hosted.ts`: what the hosted adapters share (the switch, the price limit, requests, fitting an answer to the pack);
- `bench.ts` and `bench-cli.ts`: the control bench, its records and its table;
- `steer.ts`, `steer-board.ts`, `steer-drift.ts` and `steer-cli.ts`: steering a clip, its board, its records and its table
  ([STEER.md](STEER.md)).
