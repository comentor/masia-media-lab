# @masia-media-lab/sound

A film's sound as data, made by code: voice takes from a local text-to-speech model with a stock voice, effects generated
from a seed, waveform peaks for a timeline, and a picture of the track layout. Every take is recorded in the spec with what
made it (adapter, model, voice, seed, settings, a SHA-256 of the text), so a take whose sentence changed is known to be stale.
The spec side (takes, effects, `audioTimeline`) is in [`spec/`](../spec/README.md), the mix in [`export/`](../export/README.md),
the checks in [`gates/`](../gates/README.md) (`gates sound`).

![The track layout of examples/hello-film: six voice takes, two effects, no footage sound, the windows a bed would duck under](media/hello-film-layout.svg)

## Commands

Run from the repository root; relative paths resolve against the directory the command was run in.

```
pnpm --filter @masia-media-lab/sound sound adapters
pnpm --filter @masia-media-lab/sound sound takes examples/hello-film/hello-film.json --adapter kokoro [--lang en] [--voice af_heart] [--speed 1] [--fit]
pnpm --filter @masia-media-lab/sound sound sfx whoosh|chime|tick --out <file.wav> [--dur MS] [--seed N] [--pitch HZ]
pnpm --filter @masia-media-lab/sound sound peaks <file> [--per-second 100] [--out peaks.json]
pnpm --filter @masia-media-lab/sound sound layout examples/hello-film/hello-film.json --out sound/media/hello-film-layout.svg
pnpm --filter @masia-media-lab/sound test        # 14 tests; the Kokoro one skips itself without the model
```

- `takes` voices every sentence of the played scenes that has no usable take in the language (none, or a stale one), writes
  each WAV to `media/vo/<sentence>.<lang>.<adapter>-<hash>.wav` next to the film, and adds it as a take with `voiceTakeAdd`.
  `--only s01.1,s02.1` and `--redo` voice those sentences again; `--no-pick` keeps the picked take; `--fit` makes a sentence
  longer (up to the next sentence or the scene's end) when its new take does not fit. The film file is written back.
- `sfx` writes a 24 kHz mono effect: a filtered-noise whoosh, a bell-like chime, a short tick. The same arguments give the same bytes.
- `peaks` writes the min and max of each slice (100 a second by default) as whole numbers -127..127, format `mml-peaks/1`, and
  caches them as `<sha256>-<perSecond>.json` under `$XDG_CACHE_HOME/mml-peaks` (else `~/.cache/mml-peaks`). A 4.16 s take gave
  416 slices in a 2,668-byte file; the second run read the cache.
- `layout` draws `audioTimeline(spec, lang)` as an SVG: four lanes, voiced windows shaded on the bed lane, the bed's gain
  envelope, a stale take or an anchor that was not found outlined in red, a muted video dashed.

## Voice adapters

An adapter (`src/adapter.ts`) says what it is (`describe`: model, voice, languages, settings, whether it is deterministic, what
it needs) and turns text into mono PCM (`say`). Keys and paths come from the environment only. Two are registered:

| id | what | needs |
|---|---|---|
| `fake` | a tone per word, as long as the text would take to say; for tests | nothing |
| `kokoro` | Kokoro-82M (ONNX, int8) through `kokoro-onnx`, 24 kHz, the 28 stock English voices (`af_heart` by default) | Python 3 with `kokoro-onnx` and `soundfile`, the two model files |

Setting up `kokoro` (120 MB of model files; nothing is downloaded at run time):

```
python3 -m venv ~/kokoro/venv && ~/kokoro/venv/bin/pip install kokoro-onnx==0.6.1 soundfile
# from https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
#   kokoro-v1.0.int8.onnx and voices-v1.0.bin into ~/kokoro/
export KOKORO_PYTHON=~/kokoro/venv/bin/python KOKORO_MODEL=~/kokoro/kokoro-v1.0.int8.onnx KOKORO_VOICES=~/kokoro/voices-v1.0.bin
```

The adapter runs `py/kokoro_say.py` with `python -I`, one process per take, the request as JSON on stdin. Only the model's stock voices are
offered; there is no voice cloning and no way to load a voice file.

## How the hello-film voiceover was made

The six sentences were written into `examples/hello-film/hello-film.json` with the spec's `sentencesSet` op, then:

```
pnpm --filter @masia-media-lab/sound sound takes examples/hello-film/hello-film.json --adapter kokoro --fit
pnpm --filter @masia-media-lab/sound sound takes examples/hello-film/hello-film.json --adapter kokoro --only s01.1 --redo --no-pick --speed 0.85
pnpm --filter @masia-media-lab/sound sound sfx whoosh --out examples/hello-film/media/sfx/whoosh.wav --dur 1200 --seed 7
pnpm --filter @masia-media-lab/sound sound sfx chime --out examples/hello-film/media/sfx/chime.wav --dur 1800 --pitch 880
```

and the two effects were placed with `sfxAdd` (the whoosh at the start of scene 2 at -6 dB, the chime 0.3 s into scene 3 at
-8 dB). Sentence s01.1 has a second, slower take that is not picked, to show a choice between takes. Its window was later moved
to start at 0.8 s: at 1.0 s the film opened on 1.04 s of quiet, over the silence gate's 1 s.

Measured on an Apple M4 Max: the six takes took 5.3 to 5.4 s per run, model load included. Two runs into separate folders
gave byte-identical files. The nine files (seven takes, two effects) are 830,476 bytes ([`examples/hello-film/media/`](../examples/hello-film/media/)). `film mix --loudness=-14` mixed the 20.5 s in
0.93 s: -22.5 LUFS before, +8.5 dB with the limiter holding the peaks, -14.1 LUFS and -1.8 dBTP after, the same SHA-256 on a
second run. The rendered film (615 frames in 7.3 s) passed `gates check` (6 pass, 2 skipped: seam and sidecar) and
`gates sound` (5 pass; `voice-over-bed` skipped, the film has no bed).

## Not done / known gaps

- One open local voice model, English voices only. Kokoro's phonemizer is espeak-ng (GPL-3.0), which `kokoro-onnx` loads at
  run time; nothing of it is in this repository. The licences are in [`NOTICE`](../NOTICE).
- Kokoro gave the same bytes across runs on one machine; across machines or onnxruntime builds this is not promised, so a
  take records its SHA-256 and a regenerated take is a new take, not a silent replacement.
- The effects are three recipes, not a library.
