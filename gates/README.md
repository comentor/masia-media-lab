# gates

Evaluation chapter of masia-media-lab. `gates check film.mp4` measures a finished video with ffmpeg and judges it by eight gates. On the published 4:28 cut (1080p60, 16 109 frames) it takes about 95 s on a shared dev machine and passes 8 of 8 (the author's run, record not kept: its output is quoted [below](#run-it-on-the-published-film), and the command there runs it again on the same public files). Each gate is a pure function over a measured series; the tests cover them (the eight, the shape gate and the voice gates below) on ffmpeg-generated fixtures and need nothing but ffmpeg (no keys, no GPU, no network).

**ffmpeg 5 or newer.** The loudness pass runs `ebur128=peak=true`. An ffmpeg 4.4 build on macOS was seen printing that filter's summary and then ending with `Error reinitializing filters!` and exit 1, which every caller reads as a failure, so the loudness tests, `gates check` and `gates sound --master` fail there; the gates that do not measure sound are unaffected. The tests pass with ffmpeg 8.0.1 and with 6.0.

## Why gates

The film has twelve scenes from different engines: a 2D comic harness, a page of 3D tetrahedra, a Blender island at 256 samples a frame, a three.js flight, clips from a video model re-timed with RIFE, a papyrus page at 25 fps. Each scene passes its own checks. The film can still go wrong where they meet: a clip that steps unevenly on the 60 fps grid, a cut that jumps, a mix that clips only where voice, bed and effects add up. The gates judge the delivered mp4, so twelve scenes stay one film.

`src/gates/*.ts` hold the judgements (no I/O; tests feed them synthetic series), `src/ffmpeg.ts` is the measuring layer (signalstats, ebur128, silencedetect, ffprobe), `src/thresholds.ts` holds every number.

## Run it on the published film

```sh
pnpm install
pnpm --filter @masia-media-lab/gates test                  # needs ffmpeg 5 or newer on PATH
cd gates
base=https://media.masia.to/landing-video/story
for f in 1080p.mp4 720p.mp4 540p.mp4 json; do curl -sSfO "$base/cut-en.2026-11-21c.$f"; done   # 410 MB
pnpm gates check cut-en.2026-11-21c.1080p.mp4 --sidecar cut-en.2026-11-21c.json \
  --rung cut-en.2026-11-21c.720p.mp4 --rung cut-en.2026-11-21c.540p.mp4 \
  --seams p10,p11 --expect-fps 60 --expect-duration 268.5
```

```
gates check cut-en.2026-11-21c.1080p.mp4  (1920x1080, 60 fps, 268.483 s)

GATE          STATUS  MEASURED
media         PASS    1920x1080, 60 fps, 268.483 s, 16109 frames, aac 48000 Hz
cadence       PASS    16 repeated + 35 double-step frames; worst page 6 0.59/s; 12038/16109 frames judged; 0 timestamp irregularities
black-frozen  PASS    0 black runs (longest 0 s), 112 frozen runs (longest 2 s)
loudness      PASS    -13.4 LUFS integrated, true peak -1.5 dBTP, range 3.3 LU
silence       PASS    0 quiet stretches below -50 dBFS, longest 0 s
seam          PASS    2 seams; worst mean |diff| 1.914, worst big share 0.492 %, worst max 195
flicker       PASS    267 windows; strongest tone 0.6 levels at 6 Hz (17.5x median); 0 flickering windows, 0 pops
sidecar       PASS    12 pages, 741 word cues, spans 268484 ms (file 268483.3 ms); 2 other renditions checked

PASS  (8 pass, 0 fail, 0 skipped)
```

The output is from one run on the published files, the author's run, record not kept: this block is all there is of it. The file is 268,483.3 ms long and holds
16,109 frames; the sidecar's pages span 268,484 ms, the length the spec and [`export/`](../export/README.md#how-the-268-second-film-was-exported)
count in, where `framesBefore(268484, 60)` is 16,110. The two lengths differ by 0.7 ms, and the frame counts by the one frame
that the spec's length starts but the file does not hold.

Exit 0 pass, 1 a gate failed, 2 bad usage or no ffmpeg. `--json` prints the verdicts, `-v --rules` adds each gate's particulars and the rule it judged by, `--only seam,loudness` runs some, `--strict` makes a skipped gate fail (a SKIP is printed, never counted as a pass), `--no-sound` lets a silent film pass (loudness and silence are skipped). The rendered `examples/hello-film`, which carries a voiceover, passes `--expect-fps 30 --expect-duration 20.5` with 6 gates run and 2 skipped (seam and sidecar). A scene file against the one before it: `gates check scene11.mp4 --prev scene10.mp4 --seam-exact`.

A measurement that could not be read fails, it does not pass or skip: frames whose luma or time ffmpeg's output did not give, a one-frame file, a loudness pass that printed no summary, a true peak or a loudness range that is not a number (the verdict says `true peak was not measured` or `loudness range was not measured`), a sidecar file that holds `null`. Digital silence is the one exception: its `-inf` peak is a reading, and the silence is named on its own. A file that does not say how long its sound is (a recording written to a pipe, headers that say 0 s) is not skipped either: the sound is measured and the length is taken from what was decoded; a length of 0 s counts as no length, so the media gate fails such a file too.

## The gates, their thresholds, and what each one caught

**media.** Length within 0.5 s of `--expect-duration`, fps and size as promised, decoded frame count agrees with the rate, sound ends within 0.1 s of the picture. It turns the film's promises (60 fps, 268.5 s) into an exit code; no incident on record, it exists so a re-export at the wrong rate cannot ship quietly.

**cadence.** YDIF (frame-to-frame luma change, ffmpeg `signalstats`) against the median of its four neighbours: under 0.5x is a repeated frame, over 1.5x a double step, near-still pictures are not judged. A span (a page of the sidecar) fails at one hitch per second or more, counting only hitches outside 3 sigma of the picture's own jitter; frame times must sit on the grid within half a frame. A picture with no frame to judge (every frame still, under YDIF 0.3, or too few to compare) has not shown that it moves evenly: cadence is a SKIP then, with the reason in its detail, and `--strict` makes it a FAIL; a broken clock still fails. Caught: on a 25 fps grid the 24 and 30 fps clips stepped unevenly, a double step twice a second on page 4 and a 1-1-1-2 staircase on page 7 (both seen by eye in a review of the cut). The fix was one 60 fps grid and RIFE bakes timed to the exact frame. The published cut reads 0.00 hitches/s on page 4 and 0.10 on page 7. The release's own YDIF check of the German cut found page 9 with 59 repeats: at RIFE flow scale 2 its in-betweens shimmer (YDIF per film frame 0.30 to 1.11, twice the source's own step), so it ships at scale 1 with a slight snap. `--strict-cadence` counts every repeat: on the English cut that is 56 on page 9, 3.31/s, a FAIL where the default reads 0.39/s.

**black-frozen.** Black: brightest pixel at luma 40 or under for 0.1 s or more (a fade on the first or last frame may last 1 s). Frozen: YDIF at 0.02 or under for 3 s or more; `--hold 10-14` lifts it for an intended hold, single keyframe-refresh blips are bridged. No black or frozen frame is on record in the published cut (its longest still is 2 s). An earlier promo-clip pipeline ran acceptance gates on length, loudness and frozen frames; one clip passed 18 of 18 and was still turned down in review, because its first readable claim came at 17.0 s; pace is why this chapter says what it does not judge (below).

**loudness.** EBU R128 through `ebur128=peak=true`: integrated -14 +/- 2 LUFS, true peak at or under -1 dBTP, loudness range at or under 12 LU. Caught: an offline render of the film in November summed voice, bed and effects to +2.6 dBTP in about 40 places from 54 s, because the player has no limiter. The exporter now limits at -1 dBTP and this gate holds the delivered AAC to the same line (AAC adds about 1 dB of overshoot). Published cuts: English -13.4 LUFS / -1.5 dBTP / 3.3 LU, Ukrainian -13.5 / -1.9, German -13.8 / -1.6.

**silence.** No gap of 2 s or more below -50 dBFS (`silencedetect`), sound begun within 1 s, at most 3 s of silence at the end. A 272 s sound-bed render was found silent at -97 dB nearly throughout, sound only at 220-230 s and 240-250 s; found by hand, after the master EQ had been tuned against it. This gate fails that file at its first 2 s gap (fixture `gap` has the same shape).

**seam.** The next scene starts on the picture the last one ended on. Scene 11's own check demands frame 0 equal scene 10's last frame, max channel difference 0, and the same `t` twice gives the same bytes; scenes 8 to 10 keep a contact sheet of the join. `--seam-exact` demands that on lossless frames. On the delivered mp4 two encodes of one picture differ by codec noise and a small moving overlay can swing a few pixels by 200 levels, so the default judges mean difference at 3 or under and at most 1 % of values over 32 levels. A different picture (the `seamJump` test fixture) scores mean 88.8 and 75.5 % of values over 32. The published page 9 to 10 cut reads mean 1.91, 0.49 % of values over 32, max 195: a small element, not a new picture; the amplified difference image is flat apart from a faint ring around the central sphere. No seam defect with a pixel number is on record; this gate is the precondition the scene checks enforce.

**flicker.** Spectrum (Hann window, direct DFT, 2 s windows) of the frame-to-frame change of mean luma, band 3-30 Hz. Fails a tone over 1 luma level that stands 6x over the band median, or a one-frame pop over 6 levels from both neighbours. Published cut: strongest tone 0.6 levels at 6 Hz, no pops. The incident behind it was in the island render, where the lighting pass shimmered under a frozen seed: 239 light events and 27 albedo events on the baseline run, 108 of 266 in frames 660-719 where sun and moon glints slide on the ripples, and one flash at frame 328 (+10.06 levels, thin squiggles in a dark forest). This gate sees none of those: it sees whole-frame pumping.

**sidecar.** The cut's `json` parses; pages sorted, from 0, contiguous, ending at the film's end (+/- 33.3 ms, one frame of the coarsest rendition); every word cue inside its page and the film, sorted, not overlapping. Ladder: each `--rung` has the same length within one frame, a whole-step frame rate (540p30 is every second frame of the master, not a resample) and the decimated frame count. Measured here: 741 cues, 33 under 20 ms (an aligner clamped the word; the karaoke lights each for one frame), noted and not failed.

## The voice gates: gates sound

`gates check` judges a finished file. `gates sound` judges a film's spoken track from its spec (FilmSpec, see `spec/`) in one
language, before anything is mixed, and the mixed master when it is given:

```
pnpm gates sound <film.json> [--lang en] [--master <mix.wav | film.mp4>] [--voice-over-bed 10] [--no-levels] [--json] [--strict] [-v] [--rules]
```

| gate | fails when |
|---|---|
| `voice-missing` | a sentence of a played scene has no picked take in the language |
| `voice-stale` | the picked take was voiced from text the sentence no longer has (the take records a hash of its text) |
| `voice-fit` | the picked take is longer than its sentence's window |
| `voice-overlap` | two voice clips sound at the same film time (a long take running into the next sentence, or across a crossfade) |
| `voice-over-bed` | under a voice clip the bed is less than 10 LU below the voice |
| `loudness` | the master given with `--master` misses the loudness gate above (skipped without one) |

The first four read the spec alone. `voice-over-bed` measures files: each take's integrated loudness plus its gain, and the
bed's integrated loudness over the stretch of the bed file under that clip, plus the bed's gain and the loudest its envelope
(fades and duck) gets there. That is the level the mix plays them at, so the gate holds without rendering a mix. 10 LU is a
choice, not a measurement: speech over music is commonly mixed that far apart or further. In the test, a 1 s take and a bed
from the same -14 LUFS tone read 4 LU apart with the bed at -4 dB (FAIL) and 13 LU apart under a 9 dB duck (PASS). A take or
bed file that is not on disk fails the gate with that reason; `--no-levels` skips it and reads no file. A film with no
sentence skips the voice gates, and a film with no bed skips `voice-over-bed`.

A scene voiced by a take of the whole scene (one file for all its sentences; `spec/README.md`, "Scene takes") voices every
sentence of it for `voice-missing`, and is judged once: stale when any sentence's text changed since it was read, and too long
when it runs past the scene and the pause after it (not past each sentence: the file has its own pauses between sentences).
`voice-overlap` names it by its scene. `voice-over-bed` measures only the stretch of the file the film plays.

## The shape gate: did the model keep the geometry

`gates check` judges a finished film. `gates shape` judges something else: whether a model's frames kept the shapes of the
[city's control pack](../city/README.md#the-control-pack) they were made from. It is a separate command because it needs the pack (the
frames of the flight, with their depth and ids) as well as the clip, and it has no ML in it: a clip is read as PNG frames or as a film,
and frame i of the clip answers the pack's i-th written frame.

```sh
pnpm gates shape <frames-dir | film.mp4> --pack <control pack dir> [--min-correlation 0.65] [--soft 0.003] [--temporal <n>] [--strength] [--bodies <px>] [--sky] [--own] [--own-margin 0.1] [--json] [-v] [--rules]
```

Exit 0 the shapes held, 1 they did not, 2 bad usage; a clip whose frame count or size differs from the pack's is a failure that says so, not an error.

**What is measured.** The pack gives exact edges: a pixel is on a geometry edge when the id mask changes between it and its right or
lower neighbour, or the depth jumps by more than a quarter of itself (both pixels are marked), and the silhouette of the sky is one of
those. The output frame's edges are the luminance edges (a 3x3 blur, a Sobel step at least 4 levels and 10 % of the frame's 99th
percentile, so a dim frame and a bright one are read alike). Both edge maps are softened by a box of 0.3 % of the width (4 px at 1280)
three times over and the frame's score is their Pearson correlation. The worst frame of the clip decides, against `shapeCorrMin`
(0.65, `src/thresholds.ts`); with `--own`, each frame against the lower of that and the pack's own reading of it less 0.1 (below).

**Why that measure.** The correlation is zero-mean, so a frame of noise (edges everywhere) and a frame blurred to mush (edges nowhere)
both score about nothing, whatever the geometry's density is; and it is smooth in the offset, so a picture slid by a dozen pixels of
1280 scores clearly below one that is not. Two plainer measures were tried first and are not in the verdict. An edge F1 within a
pixel tolerance has a high chance baseline in a frame full of small spheres (noise scored 0.92 on the densest frame, against 0.97
for the picture itself). A silhouette IoU from an Otsu split of the output read 0.28 to 0.58 on the pack's own beauty frames, because
the aurora is the brightest thing in a frame, so it could not tell a model's faithful frame from a wrong one. Recall and precision
within 0.5 % of the width stay in `-v` as diagnostics: lost outline against invented outline.

**Four readings that are not judged.** Each is off until asked for, none changes pass or fail, and each is in the `--json` of a frame next
to the number that is. They exist to say what the correlation cannot, and they were measured against it: none is better, so none judges.

- `--temporal <n>` reads every output frame against the pack frames up to n places before and after its own, and says how many frames
  correlate best with another frame's geometry and how many of the failed frames would reach the bar there (the numbers are in `data.temporal`
  and in each frame's `bestOffset`). It separates a model that drew the right shapes at the wrong time from one that drew the wrong shapes:
  on the 81-frame pack with the beauty frames each one place late, 70 of the 81 frames read best one place on and all 47 failed ones reach the
  bar there. It forgives nothing: the verdict is still the frame's own number.
- `--strength` is the mean gradient magnitude along the geometry's edge pixels in the output, divided by the same in the pack's own render of
  the frame (so 1 is as hard as the render, and the pack's beauty frames, the only thing here that opens them, are read). A model that keeps
  the layout and paints every sphere as a soft blob should read low.
- `--bodies <px>` cuts the pack frame into bodies (a connected set of pixels with one id and no depth jump inside it; the pack's ids are
  classes, not instances, so a body is as near to an instance as the pack gets) and, for those at least px across, gives the share of each
  body's outline that has an output edge within the tolerance: how many bodies keep half their outline or more, and the median and the
  worst. It is recall only. It names the frame where one big sphere went missing, which the pooled correlation hides.
- `--sky` reads colour, which the correlation does not. Of the pixels the pack marks as sky (the legend's `sky`, nothing solid), kept clear of every other id
  by 0.5 % of the width (6 px at 1280, so that a softened or anti-aliased edge and a thin strut do not count, only the open ground between them), it gives the
  share that is lit in the output: a luma over 30 (`shapeSkyLuma`). It reports that share at the median frame and at the worst one, and how many frames have
  more than a tenth of their sky lit (`shapeSkyShare`; `data.sky`, and `skyShare` in each frame). A sky that turned from black to blue is not something the
  correlation can fail, and this is the reading that sees it (the neural chapter's run 18). Two limits, and no calibration: at a luma of 30 a dark
  navy sky reads as unlit, so it cannot tell navy from black, and the pack's own render is no reference for a black sky, because its aurora and stars
  light the sky late in the flight. It reads the pack's ids and the output only, not the pack's beauty frames.

One machine's readings of all of them, on the 81-frame pack the live runs use (1280x704, bodies of 24 px or more, 3988 of them over the clip),
for the controls of the neural chapter (`controls --out <dir>`):

| Control | worst frame correlation (median) | edge strength, median (lowest frame) | bodies kept |
|---|---|---|---|
| the pack's own beauty frames | 0.692 (0.778) | 1.000 (1.000) | 3988 of 3988 |
| inverted, dimmed, with grain | 0.697 (0.764) | 0.600 (0.599) | 3987 of 3988 |
| shifted 6 px | 0.557 (0.689) | 0.548 (0.458) | 3988 of 3988 |
| shifted 12 px | 0.357 (0.523) | 0.465 (0.356) | 3980 of 3988 |
| shifted 24 px | 0.058 (0.334) | 0.439 (0.304) | 3939 of 3988 |
| mirrored | -0.132 (-0.018) | 0.400 (0.211) | 3478 of 3988 (fewest in a frame: 27 %) |
| blurred to mush | -0.004 (0.005) | 0.054 (0.027) | 54 of 3988 |

What the table says is why they are readings. The strength is a ratio of contrast and not of place: a regrade that the correlation passes
(0.697) reads 0.600 and a 6 px slip that it fails reads 0.548, so a restyle with its own contrast cannot be told from a misplaced picture, and
noise, which has gradient everywhere, reads high. The bodies recall is blind to a slip of 24 px (98.8 % of the bodies keep their outline,
because in a field of small spheres an outline lies near any pixel: the reason the edge F1 does not judge either) and finds only the blur and,
partly, the mirror. Each is useful at the extreme and no better than the correlation anywhere else. Neither moves the bar, and neither is a
reason to fail a clip.

**Controls, no model.** The test file `neural/test/pipeline.test.ts` renders a real pack (seeds 1 and 2, 1280x704, flight frames
0, 45, 90, 134 and 179) and builds the controls from the pack's own beauty frames. The correlations below are one machine's readings
of one run (software GL, the Chromium Playwright installs); the tests assert bounds around them, not the figures.

| Control | f0 | f45 | f90 | f134 | f179 | Gate |
|---|---|---|---|---|---|---|
| the pack's own beauty frames | 0.775 | 0.773 | 0.758 | 0.929 | 0.792 | PASS |
| the same, inverted, dimmed, with grain | 0.786 | 0.778 | 0.738 | 0.895 | 0.754 | PASS |
| shifted 6 px | 0.701 | 0.676 | 0.636 | 0.895 | 0.770 | FAIL (f90 under 0.65) |
| shifted 12 px | 0.566 | 0.513 | 0.437 | 0.829 | 0.729 | FAIL |
| the other seed's frames | 0.207 | 0.129 | 0.035 | 0.930 | 0.790 | FAIL |
| mirrored | -0.110 | -0.123 | -0.015 | 0.855 | 0.756 | FAIL |
| blurred to mush (12 px box, three passes) | 0.119 | 0.071 | 0.008 | 0.000 | 0.000 | FAIL |

The five frames above are what the tests assert on. A live run is judged on 81 frames, and over those (the table in
[the neural README](../neural/README.md#the-shape-gate)) the pack's own beauty frames read 0.692 at worst (flight frame 63) and the regrade
0.697, against a bar of 0.65: the margin of a picture that is the geometry is 0.042, not the 0.1 the five frames suggest. On the other side
the highest early frame (flight frames up to 120, where the gate can tell right from wrong) of a 12 px shift reads 0.579. The bar sits between
the two. It is tight on purpose and it is set from controls, not from a model's output: a faithful restyle may well score under it, and the
report of a live run prints the pack's own readings (the same gate on the beauty frames) beside the model's numbers so the two can be read
together. `--min-correlation` moves the bar.
Twenty-one live runs have been scored this way, a local Wan 2.2 Fun Control (nine on the 5B, twelve on the 14B pair). Nineteen failed, on 3 to 47 of 81 frames; runs 20 and 21, the same settings on two seeds, passed, with worst frames of 0.655 and 0.680 against the bar of 0.65:
see [the live runs](../neural/README.md#the-live-runs).

The two pictures at the bottom of the neural chapter's 81-frame table are the pack's own answer handed back and not a restyle: the control video
as ffmpeg decodes it, and the geometry's edges drawn white on black. They read 0.727 and 0.876 at worst (median 0.820 and 0.964), both above the
pack's own beauty frames (0.692), and both pass; see the limits below.

**The bar against the pack's own reading (`--own`, `--own-margin`).** A bar of 0.65 on every frame asks more of a smaller picture than the pack's own render gives. At 832x480 the pack's own beauty frames read 0.609 at worst (flight frame 63), and 10 of 81 frames, all between flight frames 60 and 81, read under 0.65; the regrade control reads 18 frames under it. At 1280x704 the worst is 0.692 (flight frame 63) and none is under. With `--own` the gate reads the pack's beauty frames as well, by the same measure, and judges frame k at

    min(0.65, own_k - 0.10)

where own_k is the pack's own reading of frame k: a frame the pack's own render reads at 0.75 or more is judged at 0.65, as before, and one it reads at 0.61 at 0.51. `data.failedFrames` stays the count under 0.65, so the number of a run stays comparable with the earlier ones; `data.failedFramesRelative` is the count under each frame's own bar, and the status and the exit code follow it. `-v` names the bar and the reading of every failing frame. `--json` has `own` and `bar` on every frame, and `own: { margin, framesRead, framesRelaxed }` in `data` (`framesRelaxed` is the number of frames judged below 0.65). A frame whose own reading is not a number is judged at 0.65. `--own` is off unless asked for: it reads the pack's beauty frames as well, so it takes longer, and a pack without them, or with another number of them than the clip has frames, is an error and not a verdict. `--own-margin <n>` sets the 0.10 and implies `--own`; it is a number from 0 to 1, and 0 judges a frame at the lower of 0.65 and what the pack's own picture reads.

**Why 0.10, and what it costs.** The 0.10 is a choice inside a window that two controls give, not a measurement. A faithful picture must pass: the regrade (the pack's frames inverted, dimmed, with grain) reads under the pack's own by 0.050 at most at 1280 and 0.067 at 832, so the margin must be more than that. A misplaced one must fail: the 6 px slip reads under the pack's own by 0.145 at most at 1280 (0.290 at 832), and at a margin of 0.145 or more no frame of it would fail at 1280. 0.10 is between 0.067 and 0.145. The evidence is one pack (seed 1) at two widths, and controls made from its own render; the other seed's pack was not read for it. (The deficits are the pack's own reading less the clip's, worst over the frames of the clip: `perFrame` in `--json` has both.)

The controls of the neural chapter (`pnpm --filter @masia-media-lab/neural controls --out <dir>`, and with `--size 832x480`), 81 frames each, counted under 0.65 and under the rule:

| Control | 1280x704: under 0.65 | under the rule | 832x480: under 0.65 | under the rule |
|---|---|---|---|---|
| the pack's own beauty frames | 0 | 0 | 10 | 0 |
| the same, inverted, dimmed, with grain | 0 | 0 | 18 | 0 |
| the other seed's frames | 57 | 57 | 57 | 57 |
| shifted 6 px | 19 | 19 | 58 | 58 |
| shifted 12 px | 57 | 57 | 79 | 79 |
| shifted 24 px | 59 | 59 | 81 | 81 |
| mirrored | 56 | 56 | 58 | 57 |
| blurred to mush (12 px box, three passes) | 81 | 81 | 81 | 81 |

The rule takes nothing from a picture that has lost the geometry: the other seed, the three shifts and the mush fail as many frames under it as under 0.65, and the mirror one frame fewer at 832 (58 and 57) and as many at 1280 (56). The 6 px slip fails 58 of 81 frames at 832 and 19 at 1280 under both (a slip of less than 6 px was not measured). What the rule changes is where the pack's own render reads low: at 832 the pack's own frames and the regrade fail 10 and 18 frames under 0.65 and none under the rule. At 832 the pack's own render reads under 0.75 on 68 of 81 frames, so the bar is under 0.65 on most of the clip; at 1280 on 13.

Frame 63 is the pack's own worst frame at both widths (0.609 at 832, 0.692 at 1280); its edge recall is 0.990 and 0.995 and its precision 0.752 and 0.784. With the softening radius at 3 and at 4 (`--soft 0.0036`, `--soft 0.0048`; the default is 2 at 832) the pack's own worst frame at 832 reads 0.606 (flight frame 65) and 0.600 (flight frame 65), against 0.609.

On the live runs the rule changes the count, and for every run that failed under 0.65 it leaves the run failed. The frames of 81 under 0.65 and under the rule, each of runs 10 to 21 (the 14B pair) read again from its saved frames with `gates shape <frames> --pack <pack> --own`; every frame's reading is in [`neural/media/live-runs-own-rule.json`](../neural/media/live-runs-own-rule.json), and each count under 0.65 is the one in the run's saved report:

| Run | Model | Size | Under 0.65 | Under the rule |
|---|---|---|---|---|
| 10 | 14B | 832x480 | 34 | 21 |
| 11 | 14B | 832x480 | 39 | 14 |
| 12 | 14B | 832x480 | 34 | 23 |
| 13 | 14B | 1280x704 | 11 | 8 |
| 14 | 14B | 832x480 | 16 | 8 |
| 15 | 14B | 832x480 | 42 | 10 |
| 16 | 14B | 832x480 | 29 | 5 |
| 17 | 14B | 832x480 | 23 | 6 |
| 18 | 14B | 1280x704 | 3 | 3 |
| 19 | 14B | 1280x704 | 10 | 5 |
| 20 | 14B | 1280x704 | 0 | 0 |
| 21 | 14B | 1280x704 | 0 | 0 |

Runs 1 to 9 (the 5B, 1280x704) are not recalculated here: their counts under 0.65 are in their saved reports, and their counts under the rule are not given.

Runs 20 and 21 pass under both. Of the other 10 none passes under the rule: the runs at 832 lose 8 to 32 frames, those at 1280 lose 0 to 5, and run 18, the nearest of them to a pass, keeps three frames under their bars (flight frames 101, 110, 119, whose own readings are 0.778, 0.792, 0.811, so their bars stay at 0.65).

**Limits that the table shows.**

- The last frames of the flight (the whole city, a cluster of spheres on dark sky) cannot tell the pack's geometry from another seed's or
  from a mirror image: the city is nearly the same silhouette from outside, so f134 and f179 read 0.73 to 0.93 whatever is on them (an
  earlier run over ten frames put the change at about frame 120 to 140). A clip is judged by its worst frame, and the frames from the
  middle of the flight carry the discrimination; a clip of only the whole-city end would pass wrong geometry.
- The threshold was measured at 1280 px wide. At 640 the pack's own frames read 0.56 to 0.69 in the middle of the flight (a reading from
  setting the threshold, not in the tests), because the softening radius drops to 2 px and the edges are thinner: use the default only at
  1280 or measure again (`--soft`, `--min-correlation`). `--own` (above) moves the bar with the pack's own reading; it was measured at 832 and 1280, not at 640.
- The judged number has no tolerance in time. Frame k of the clip answers pack frame k and no other, so a model that draws the right
  shapes one frame early or late fails, and reads like one that drew the wrong shapes. `--temporal` (below) tells the two apart; it does not
  forgive the first.
- A picture that already is the pack's answer passes. The control video itself, decoded, and the geometry's edges drawn white on black are
  the two such pictures (the neural `controls` command scores both: the table below), and they read as high as the pack's own beauty frames.
  A model that handed its control back unchanged would pass, and the gate cannot tell a restyle from a copy of what it was given: it is not
  a measure of what the model added. Read a run's contact image beside its numbers.
- Precision is measured against the geometry's edges only. An edge in the output that the geometry does not have (a texture, the lines of a
  window, a halo, the shading inside a sphere) is counted as invented outline, and a restyle that adds real detail loses correlation for
  it, though it kept every shape. The gate rewards a picture that is as plain as the geometry; the lower the bar is moved for that, the less a
  pass means.
- A model that keeps every edge in place but draws a different picture inside them passes; this gate says nothing about the look.
- Reading a film instead of the PNG frames adds the codec: the dry run's mp4 (H.264, crf 12) reads within 0.1 of its source frames.

**Published relatives.** Checking a controlled generation against the condition it was given is the usual way to evaluate one, and this
gate belongs to that family. Evaluations of conditional image and video generation commonly report *condition consistency*: an estimator is
run over the output to recover the condition (an edge map, a depth map, a pose), and the recovered condition is scored against the one that was
handed in, by an edge F1 or a depth error. They pair it with a CLIP-based frame and prompt consistency (does each frame match the prompt, and do
neighbouring frames match each other), for what a condition does not say. Here the output is compared with the exact geometry, which is code
(the pack's ids and depth), and not with a condition re-estimated from the output, so no estimator's error is in the loop: a frame that fails
failed against the truth, not against another model's opinion of the picture. What this gives up is everything such a pair reads about the
look: whether the frame is the prompt, and whether the clip is coherent in time apart from where its edges are. The edge F1 these evaluations
use is here too (`-v`: recall and precision within 0.5 % of the width) and does not judge, for the reason under "Why that measure".

## Not done / known gaps

- Cadence cannot judge mostly-still pages (coverage in `-v`: page 5 40 %, page 6 34 %, page 10 11 %) and cannot tell generated jitter from a hitch. Hence the 3 sigma default and `--strict-cadence`; page 9 is the case where they disagree.
- Flicker reads whole-frame luma. Per-pixel shimmer needs a per-pixel flow meter.
- Not judged: pace, text legibility, and whether the voice and the karaoke words line up. On a Nov 7 render the karaoke lit words 320 to 550 ms before the voice (word times started at 0 ms of clips with 130-570 ms of room tone); the sidecar gate checks structure, not that alignment.
- A pass is a floor. Passing 8 of 8 says the cut is intact, not that it is good.

## Layout

`src/gates/shape.ts` is the shape gate's judgement (pure), `src/shape-check.ts` reads a pack and a clip, `src/shape-cli.ts` is `gates shape`, and `src/png.ts` the PNG reader it needs (8 and 16 bit, every filter); `test/shape-scene.ts` makes the discs scene its tests use. `src/gates/voice.ts` holds the voice gates (pure), `src/sound-check.ts` reads a film and measures its files, `src/sound-cli.ts` is `gates sound`. `src/cli.ts` holds the orchestration and flags, `src/report.ts` the table, JSON and exit code, `src/provenance.ts` what a measurement record says of where it came from (commit, clean tree, a sha256 of the thresholds, the platform; the evals' runs and the neural bench and steer records use it), `src/index.ts` the library exports, `test/fixtures.ts` the lavfi fixtures (moving texture, sine, a duplicated frame, a black gap, a seam jump, a loud clip). Node 22 or newer; the bin launcher runs the TypeScript directly on 22.18+, `pnpm gates` goes through tsx on older ones.
