# Making a film, from an empty file to the export

This page builds a 20 s film of three scenes from an empty JSON file, with the editor's typed tools and the packages' commands,
and ends with an mp4 that passes the gates. It is a shorter cousin of [`examples/hello-film`](../examples/hello-film/README.md):
the first scene is drawn the same way (a gradient sky, a starfield, a Gosper ridge, a caption, a camera move), and the other two
add an engine with params (the sphere) and the 3D city, so that a control pack, a neural pass and keyframes have something to
work on. The voice is a stock voice of a local speech model, as in hello-film.

Every command below was run once, in this order, on 2026-12-14 on an Apple M4 Max (macOS, Node 22.23.1, pnpm 10.34.10,
ffmpeg 8.0.1). The output under each command is what it printed. For a tool call it is the `message` of the answer, unless
the whole answer is shown. A command that needs a GPU, an API key or the network was not run, and its block says why. The
whole run took 2 min 13 s, the export 86 s of that.

| Step | Needs |
|---|---|
| [0](#0-an-empty-film-and-the-editor)-[4](#4-the-city) the file, scenes, layers, engines, stills | Node 22+, pnpm 10, Playwright's Chromium (for stills) |
| [5](#5-voice-sentences-takes-a-second-take) voice takes | `--adapter kokoro`: Python 3 with `kokoro-onnx` and 120 MB of model files, no GPU, no network when it runs ([`sound/`](../sound/README.md#voice-adapters)). `--adapter fake` needs nothing |
| [6](#6-effects-a-bed-ducking) effects, a bed | nothing (the bed here is made with `ffmpeg`; any audio file will do) |
| [7](#7-a-control-pack-and-a-neural-pass) control pack | Chromium; software GL is enough |
| [7](#7-a-control-pack-and-a-neural-pass)-[8](#8-keyframes) neural pass, keyframes | nothing with the `fake` adapters. A real video model: ComfyUI and an NVIDIA GPU. A hosted image model: its key. **Not run here** |
| [9](#9-export-and-the-gates) export, gates | `ffmpeg` and `ffprobe` with libx264, Chromium |

Once, from the repository root: `pnpm i`, and `pnpm --filter @masia-media-lab/export exec playwright install chromium`.
All commands run from the repository root unless they start with `cd`.

## 0. An empty film and the editor

```bash
mkdir -p /tmp/hello/media /tmp/hello/out
cat > /tmp/hello/film.json <<'JSON'
{ "version": 1, "title": "Hello again", "fps": 30, "size": { "w": 1280, "h": 720 },
  "languages": ["en"], "scenes": [], "draft": { "version": 0 } }
JSON
MML_NO_OPEN=1 pnpm dev --demo hello-film --spec /tmp/hello/film.json
```

The editor serves http://localhost:4310 and keeps no state of its own: the file is the film. It watches the file, so an edit by
hand or by another process shows on the page at once. Four things about the start command:

- `--spec` wants an **absolute path**. `pnpm dev` runs the editor inside `editor/`, and a relative path is looked up from there.
- `--demo hello-film` only chooses the demo whose suggested prompts the page shows. Without it the editor takes the lore film's,
  and downloads that film's word timings from `media.masia.to`, even though the film open is yours.
- A `--spec` file that does not exist is created as a copy of the demo film.
- `MML_NO_OPEN=1` keeps it from opening a browser tab.

Everything below can be done on the page, or by typing a prompt into its box (with a key or a signed-in `claude`, see
[`editor/`](../editor/README.md)). Here it is done over the editor's HTTP API, so that each step can be pasted. In a second
terminal:

```bash
tool() {  # tool <name> '<args as JSON>': one call; prints the tool's answer
  curl -s localhost:4310/api/tool -H 'content-type: application/json' \
    -d "$(jq -nc --arg n "$1" --argjson a "$2" '{name: $n, args: $a}')" | jq -c .result
}
write() {  # write <name> '<args as JSON>': the preview, then the write with the preview's planHash
  local hash
  hash=$(tool "$1" "$2" | jq -r .planHash)
  tool "$1" "$(jq -c --arg h "$hash" '. + {apply: true, planHash: $h}' <<<"$2")"
}
curl -s localhost:4310/api/state | jq -c '{title: .spec.title, scenes: (.spec.scenes | length), draft: .spec.draft.version}'
```
```
{"title":"Hello again","scenes":0,"draft":0}
```

Most tools that write answer a first call with a preview and a `planHash`, and write only when called again with the same
arguments, `apply: true` and that hash; `write` does both. A refused call answers `success: false` with a `code` and changes
nothing. Each write raises `draft.version` by one. A write whose preview no longer matches the film (it changed in between) is
refused with `PLAN_STALE`, and a call that passes `expectedDraftVersion` is refused when the draft has moved on. The 45 tools are
listed in [`tools/`](../tools/README.md).

## 1. Scenes

`studio_scene_add` and `studio_scene_set` write at once, without a preview.

```bash
tool studio_scene_add '{"durMs": 7000, "title": "Before sunrise"}'
```
```
{"success":true,"message":"Added scene s01 (7000 ms) at place 1 of 1. The film is now 7.0 s long.","draftVersion":1,"filmMs":7000,"changes":["scene add s01 inserted at index 0"]}
```
```bash
tool studio_scene_add '{"durMs": 7000, "title": "Sunrise"}'
tool studio_scene_add '{"durMs": 6000, "title": "The city"}'
tool studio_scene_set '{"scene": "s02", "transitionIn": {"kind": "crossfade", "ms": 1400}}'
```
```
Added scene s02 (7000 ms) at place 2 of 2. The film is now 14.0 s long.
Added scene s03 (6000 ms) at place 3 of 3. The film is now 20.0 s long.
Scene s02 updated: transitionIn {"kind":"cut","ms":0} -> {"kind":"crossfade","ms":1400}.
```

## 2. Layers, bottom to top

A scene draws its layers in the order of its list: the first is at the bottom, and a new layer goes on top (`"at": "bottom"`
puts it under the others). `z` is not the order. It is the depth the camera's parallax reads: a layer moves with the camera
by `1 / (1 + z)`, so the sky at `z` 9 moves a tenth as far as a layer at 0. Text layers do not move with the camera. Add the
caption last, or a layer added after it will cover it.

The first call shows the whole preview:

```bash
tool studio_layer_add '{"scene": "s01", "kind": "procedural", "generator": "gradient", "layer": "sky", "z": 9, "params": {"from": "#0a0e2e", "to": "#6b4a8e", "angleDeg": 180}}'
```
```
{"success":true,"preview":true,"message":"Preview, nothing was changed. This would: layer add s01/sky. The film would be 20.0 s long. To apply, call studio_layer_add again with the same arguments, apply: true and this planHash.","draftVersion":4,"filmMs":20000,"planHash":"89b0667279e9bc9fad52eb4bd7a891deb21a394b402c22c81481c39467353d66","changes":["layer add s01/sky"]}
```
```bash
write studio_layer_add '{"scene": "s01", "kind": "procedural", "generator": "gradient", "layer": "sky", "z": 9, "params": {"from": "#0a0e2e", "to": "#6b4a8e", "angleDeg": 180}}'
write studio_layer_add '{"scene": "s01", "kind": "procedural", "generator": "starfield", "layer": "stars", "z": 8, "params": {"count": 420, "seed": 7, "twinkle": 0.5, "drift": 0.002, "color": "#dfe6ff"}}'
```
```
Added procedural layer sky to s01 (top).
Added procedural layer stars to s01 (top).
```

A value out of its range is refused before anything is written. The Gosper ridge's centre `cy` is a fraction of the frame
height, at most 1:

```bash
tool studio_layer_add '{"scene": "s01", "kind": "procedural", "generator": "gosper", "layer": "ridge", "z": 5, "params": {"order": 3, "width": 1.6, "cx": 0.5, "cy": 1.05, "size": 0.9, "rotDeg": 12, "fill": "#4a3a7e", "stroke": "#8a62a0"}}'
```
```
{"success":false,"message":"param \"cy\" is 1.05, above the maximum 1","code":"LAYER_ILLEGAL","details":{"param":"cy"}}
```
```bash
write studio_layer_add '{"scene": "s01", "kind": "procedural", "generator": "gosper", "layer": "ridge", "z": 5, "params": {"order": 3, "width": 1.6, "cx": 0.5, "cy": 1, "size": 0.9, "rotDeg": 12, "fill": "#4a3a7e", "stroke": "#8a62a0"}}'
write studio_layer_add '{"scene": "s01", "kind": "text", "layer": "caption", "startMs": 800, "endMs": 6800, "text": {"en": "A film is one JSON file."}, "style": "caption"}'
write studio_camera_keys_set '{"scene": "s01", "add": [{"tMs": 0, "x": -0.04, "y": 0.06, "zoom": 1, "ease": "inOutSine"}, {"tMs": 7000, "x": 0.04, "y": 0, "zoom": 1.1}]}'
pnpm film still /tmp/hello/film.json --at 3 --out /tmp/hello/out/s01-3s.png
```
```
Added procedural layer ridge to s01 (top).
Added text layer caption to s01 (top).
Camera of s01: 2 key edits, 2 keys now.
/tmp/hello/out/s01-3s.png: 1280x720 PNG, frame at 3000 ms, 50 KB
```

![Scene 1 at 3 s: a violet gradient sky with stars, one Gosper ridge at the bottom, the caption "A film is one JSON file."](media/making-a-film/s01-3s.jpg)

`film still` draws one instant with the same engine the export uses (1.0 s here).

## 3. An engine and its params: the sphere

An engine is a generator with its own params schema, its own artifacts and often its own viewer. The sphere reads its skin
from an artifact of the scene; this one is the sphere package's own atlas.

```bash
cp sphere/skins/film.jpg /tmp/hello/media/skin-film.jpg
write studio_artifact_attach '{"scene": "s02", "kind": "texture", "id": "skin-film", "title": "Sphere skin", "src": "media/skin-film.jpg"}'
write studio_layer_add '{"scene": "s02", "kind": "procedural", "generator": "sphere", "layer": "home"}'
```
```
attached texture "Sphere skin" to s02 as skin-film.
Added procedural layer home to s02 (top).
```

`studio_engine_params_set` checks a change against the engine's schema, the same schema the inspector draws its fields from:

```bash
tool studio_engine_params_set '{"scene": "s02", "layer": "home", "params": {"open": 2}}'
```
```
{"success":false,"message":"param \"open\" of \"sphere\": Too big: expected number to be <=1","code":"LAYER_ILLEGAL","details":{"param":"open"}}
```
```bash
write studio_engine_params_set '{"scene": "s02", "layer": "home", "params": {"subject": "city", "openAtS": -1, "camAz": 30, "camDist": 60}}'
pnpm film still /tmp/hello/film.json --at 10 --out /tmp/hello/out/s02-10s.png
```
```
Params of s02/home (sphere) changed: subject "both" -> "city", openAtS 0.1 -> -1, camAz 28 -> 30, camDist 42 -> 60.
/tmp/hello/out/s02-10s.png: 1280x720 PNG, frame at 10000 ms, 415 KB
```

![Scene 2 at 10 s: the tiled home sphere on black, its 2 x 2 nest outlined](media/making-a-film/s02-10s.jpg)

The sphere's background is transparent (`bg` is empty) and nothing is under it, hence the black. `openAtS: -1` leaves the nest's
petals at `open`, which is 0: shut.
These params also leave the picture still, which the gates catch in [step 9](#9-export-and-the-gates). The sphere, the island,
pickup, comic-flip and papyrus register a schema like this one. The simple generators (gradient, starfield, gosper, traffic,
solid) and the city are range-checked as in step 2, and the city also has a tool of its own (next step). `studio_artifacts_get` says what uses each artifact.
It was run after step 6, so it also lists the voice take and the effect:

```bash
tool studio_artifacts_get '{"scene": "s02"}'
```
```
s02 has 3 artifacts: skin-film (texture, used by layer home (params.skin, by default)); vo.s02.1.en.t1 (audio 100 KB, used by take t1 of sentence s02.1 (en)); sfx.whoosh (audio, used by sound effect whoosh).
```

## 4. The city

```bash
write studio_layer_add '{"scene": "s03", "kind": "procedural", "generator": "city", "layer": "city"}'
tool studio_city_flight_set '{"scene": "s03", "layer": "city", "seed": 1}'
pnpm film still /tmp/hello/film.json --at 17 --out /tmp/hello/out/s03-17s.png
```
```
Added procedural layer city to s03 (top).
The city flight already looks like that.
/tmp/hello/out/s03-17s.png: 1280x720 PNG, frame at 17000 ms, 849 KB
```

![Scene 3 at 17 s: inside the city of spheres, a lattice of struts, a cluster of small spheres and one large teal sphere](media/making-a-film/s03-17s.jpg)

Seed 1 and a 6 s flight (the one the pack command calls `--flight mini`) are the layer's defaults, so the flight tool had
nothing to change. Another seed builds another city,
and the control pack of step 7 has to be rendered again. The city is three.js in the page: this still took 3.2 s.

## 5. Voice: sentences, takes, a second take

No tool adds a sentence (`studio_sentence_set` changes one that exists), so the four sentences are written into the file by
hand. The editor picks the change up from the file.

```bash
jq '.scenes[0].sentences = [
      {"id": "s01.1", "text": {"en": "Hello, film."}, "startMs": 800, "endMs": 2200},
      {"id": "s01.2", "text": {"en": "A film is one JSON file."}, "startMs": 2600, "endMs": 5000}]
  | .scenes[1].sentences = [{"id": "s02.1", "text": {"en": "Every frame is a pure function of time."}, "startMs": 1500, "endMs": 4500}]
  | .scenes[2].sentences = [{"id": "s03.1", "text": {"en": "Same file, same pixels."}, "startMs": 1200, "endMs": 3200}]
  | .draft.version += 1' /tmp/hello/film.json > /tmp/hello/film.next && mv /tmp/hello/film.next /tmp/hello/film.json
pnpm --silent --filter @masia-media-lab/sound sound adapters
```
```
fake     tone-pattern (voice tone; en, uk, de, fr, es; needs nothing; deterministic): a hum per word as long as the sentence would take to say, from the text and the seed
kokoro   kokoro-82m-v1.0 (voice af_heart; en; needs local-model; deterministic): Kokoro-82M through ONNX Runtime on this machine; stock voices only
```

`kokoro` needs `KOKORO_PYTHON`, `KOKORO_MODEL` and `KOKORO_VOICES` set as in [`sound/`](../sound/README.md#voice-adapters).
With `--adapter fake` the same commands run with nothing installed, and the takes are tones. `--fit` checks each take against
its sentence's window.

```bash
pnpm --silent --filter @masia-media-lab/sound sound takes /tmp/hello/film.json --adapter kokoro --fit
```
```
  s01.1: "Hello, film."
  s01.2: "A film is one JSON file."
  s02.1: "Every frame is a pure function of time."
  s03.1: "Same file, same pixels."
s01.1 t1: media/vo/s01.1.en.kokoro-add144b5eb.wav 1024 ms 49196 B
s01.2 t1: media/vo/s01.2.en.kokoro-8455464df2.wav 1899 ms 91180 B
s02.1 t1: media/vo/s02.1.en.kokoro-45a60f65a3.wav 2134 ms 102444 B
s03.1 t1: media/vo/s03.1.en.kokoro-5e555775a8.wav 1707 ms 81964 B
4 take(s) by kokoro (af_heart) in 3.4 s; wrote /tmp/hello/film.json
```

A second, slower take of the first sentence, kept beside the first and then picked:

```bash
pnpm --silent --filter @masia-media-lab/sound sound takes /tmp/hello/film.json --adapter kokoro --only s01.1 --redo --no-pick --speed 0.85
write studio_voice_take_pick '{"scene": "s01", "sentence": "s01.1", "lang": "en", "take": "t2"}'
```
```
  s01.1: "Hello, film."
s01.1 t2: media/vo/s01.1.en.kokoro-b84d266466.wav 1195 ms 57388 B
1 take(s) by kokoro (af_heart) in 0.8 s; wrote /tmp/hello/film.json
s01.1 (en) now plays take t2.
```

The model is deterministic: a trial run of this walkthrough an hour earlier made the same five files, with the same SHA-256
(the file names carry a hash of the text and the settings).

## 6. Effects, a bed, ducking

`sound sfx` does not create the folder it writes into, hence the `mkdir`.

```bash
mkdir -p /tmp/hello/media/sfx
pnpm --silent --filter @masia-media-lab/sound sound sfx whoosh --out /tmp/hello/media/sfx/whoosh.wav --dur 1200 --seed 7
pnpm --silent --filter @masia-media-lab/sound sound sfx chime --out /tmp/hello/media/sfx/chime.wav --dur 1800 --pitch 880
write studio_sfx_add '{"scene": "s02", "id": "whoosh", "src": "media/sfx/whoosh.wav", "startMs": 0, "durMs": 1200, "gainDb": -6}'
write studio_sfx_add '{"scene": "s03", "id": "chime", "src": "media/sfx/chime.wav", "startMs": 300, "durMs": 1800, "gainDb": -8}'
```
```
/tmp/hello/media/sfx/whoosh.wav: whoosh, 1200 ms, 57644 B, sha256 c2a3e0c26c54d1670d1bc10eb939790600b45314356babb7a61a80fa0fd9e45e
/tmp/hello/media/sfx/chime.wav: chime, 1800 ms, 86444 B, sha256 ac31bf738d079ec79b8ad882f490ccd6994b49a969b3ea21024a30a13a27bb02
s02 has a new sound effect: Sound effect whoosh at 0 ms, -6 dB.
s03 has a new sound effect: Sound effect chime at 300 ms, -8 dB.
```

The bed is any audio file; this one is two sine tones from `ffmpeg`. `volume=2` matters: `sine` is quiet by default, and the
voice-over-bed gate counts a bed below its silence level as no bed at all.

```bash
ffmpeg -v error -y -f lavfi -i "sine=frequency=220:duration=20" -f lavfi -i "sine=frequency=330:duration=20" \
  -filter_complex "[0][1]amix=inputs=2:normalize=0,volume=2,afade=t=in:d=2,afade=t=out:st=18:d=2" -ar 48000 -ac 2 /tmp/hello/media/bed.wav
write studio_bed_set '{"src": "media/bed.wav", "gainDb": -12, "fadeInMs": 1000, "fadeOutMs": 1500}'
write studio_mix_set '{"duck": {"depthDb": 9}}'
tool studio_audio_get '{"lang": "en"}' | jq -r .message
pnpm --silent --filter @masia-media-lab/sound sound layout /tmp/hello/film.json --out /tmp/hello/out/sound.svg
```
```
The music bed is media/bed.wav at -12 dB (fade in 1000 ms, out 1500 ms).
The bed ducks 9 dB under the voice (attack 200 ms, release 500 ms).
Sound in en: 4 voice clip(s), 2 effect(s), 0 footage clip(s), a bed, ducking 9 dB under the voice. Sentences: 4 ok, 0 missing, 0 stale, 0 too-long.
/tmp/hello/out/sound.svg: 4771 B
```

![The sound of the film on one timeline: four voice clips, the whoosh and the chime, an empty footage lane, and the bed with its gain dipping under each voice clip](media/making-a-film/sound.svg)

The voice gates read the film file and the audio it names; there is no master yet, so loudness is skipped:

```bash
cd gates && pnpm --silent gates sound /tmp/hello/film.json -v
```
```
gates sound film.json  (en, 4 of 4 sentences voiced, bed: media/bed.wav)

GATE            STATUS  MEASURED
voice-missing   PASS    4 of 4 sentences voiced in en
voice-stale     PASS    0 of 4 picked takes stale
voice-fit       PASS    4 takes fit their windows
voice-overlap   PASS    4 voice clips, none overlapping
voice-over-bed  PASS    the bed is at least 11.2 LU under the voice (4 clips)
loudness        SKIP    no master given (--master)

PASS  (5 pass, 0 fail, 1 skipped)
```

## 7. A control pack and a neural pass

A control pack is what a video model is handed: per frame, the picture, the depth of every pixel, the normals, an object mask
and the camera ([`city/`](../city/README.md), [`neural/`](../neural/README.md)). In this repository the city and the island
write one. The sphere, pickup, comic-flip and papyrus do not have a pack command. This pack covers the first 33 frames
(1.1 s) of the scene's flight, small:

```bash
pnpm --silent --filter @masia-media-lab/city control -- --out /tmp/hello/packs/city --flight mini --frames 0..32 --width 320 --height 180
```
```
city seed 1 (mini): hash 8bb53039830db463, 1394179 triangles, GL ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)
control pack: 33 frames of 180 (0..32), 320x180, into /tmp/hello/packs/city
frame    0  t=0.00 s  d=57 m  near 0.30  far 40000  1271 ms
frame   15  t=0.50 s  d=61 m  near 0.31  far 40000  483 ms
frame   30  t=1.00 s  d=139 m  near 0.70  far 40000  478 ms
frame   32  t=1.07 s  d=165 m  near 0.83  far 40000  485 ms
133 files, content hash dcaff4da45eb528a  (16.9 s, 504 ms a frame in the page)
```

A pass with the `fake` adapter. It runs no model: it re-grades the pack's own frames, so the result shows the plumbing and the
gates, not what a model would draw.

```bash
pnpm --silent --filter @masia-media-lab/neural pass -- --pack /tmp/hello/packs/city --adapter fake --out /tmp/hello/neural/p1-r1
```
```
pack: city-control-pack, 33 frames at 320x180, depth and masks
adapter: fake (no model: the pack's own frames, re-graded with a seeded grain of 6 levels)
fake: 33 frames from the pack's own, seed 1
shape PASS: 0 of 33 frames under their bar (33 under 0.65), worst 0.3883 at clip frame 12, median 0.4082; reads the depth and the masks
flicker PASS: 0 of 1 windows with a tone, 0 pops
sky, not judged: 0.4117 of the pack's sky lit at the median frame, 33 of 33 frames over
adapter: not moved
PASS: fake-s1 in 1.2 s; the journal is /tmp/hello/neural/p1-r1/run.json
```

The same pass with a real model. **Not run here: needs a ComfyUI at 127.0.0.1:8188 with the Wan 2.2 Fun Control models and an
NVIDIA GPU.** The recorded runs in [`neural/`](../neural/README.md) used 81 frames at 1280x704
(`--frames 0..80 --width 1280 --height 704` for the pack).

```bash
pnpm --silent --filter @masia-media-lab/neural pass -- --pack /tmp/hello/packs/city --adapter comfy-wan --model 5b --out /tmp/hello/neural/p1-r2
```

The film keeps the record: the pack as an artifact of the scene (its `sha256` is the pack's content hash), the pass, its run
(the record in `run.json`, with the video path made relative to the film file), and the pick, which becomes an ordinary video
layer. The run covers 1.1 s, so it is picked over the first 1.1 s of the scene and the city engine draws the rest.

```bash
PACK=$(jq -c '{id: "city-pack", kind: "data", title: "City control pack, frames 0..32", src: "packs/city", sha256: .contentHash}' /tmp/hello/packs/city/manifest.json)
write studio_neural_attach "$(jq -nc --argjson p "$PACK" '{scene: "s03", pass: "p1", adapter: "fake", controlPack: $p}')"
RUN=$(jq -c '.record | .video = "neural/p1-r1/output.mp4" | .control = "depth"' /tmp/hello/neural/p1-r1/run.json)
write studio_neural_run_add "$(jq -nc --argjson r "$RUN" '{scene: "s03", pass: "p1", run: $r}')"
write studio_neural_pick '{"scene": "s03", "pass": "p1", "run": "fake-s1", "endMs": 1100}'
```
```
Scene s03 has the neural pass p1 (fake) over the control pack city-pack, with no runs yet.
Pass p1 of scene s03 has the run fake-s1 (fake, seed 1, control depth, shape PASS: 0 of 33 frames under their bar), 1 runs in all.
Scene s03 shows the run fake-s1 of pass p1: layer neural-p1 plays neural/p1-r1/output.mp4 from 0.0 s to 1.1 s.
```

## 8. Keyframes

Keyframes come first, video between them second: a picture is proposed for each keyframe on its pack frame and approved
(locked by its SHA-256), then a model that takes a first and a last frame fills each segment, and the segments are stitched
([`neural/KEYFRAMES.md`](../neural/KEYFRAMES.md)). The board is a folder. This build has one image model, `fake`, and the video
models `comfy-wan`, `fake`, `fake-ends`, `replicate`, `runway` and `topaz`. Every step below uses the fakes.

```bash
K() { pnpm --silent --filter @masia-media-lab/neural keyframes -- "$@"; }
K plan /tmp/hello/packs/city --at 0,500,1000 --dir /tmp/hello/board --model fake-ends --prompt "a city at sunrise" --control-pack city-pack
for k in kf-0 kf-500 kf-1000; do
  K propose $k --adapter fake --count 2 --prompt "a city at sunrise" --dir /tmp/hello/board --json > /tmp/hello/board/$k.json
done
K status --dir /tmp/hello/board
```
```
pack city-control-pack dcaff4da45eb at 30 fps; model fake-ends

| Keyframe | Time | Pack frame | Candidates | Approved |
|---|---|---|---|---|
| kf-0 | 0.00 s | 0 | 2 (2 pass the shape gate) | not approved |
| kf-500 | 0.50 s | 15 | 2 (2 pass the shape gate) | not approved |
| kf-1000 | 1.00 s | 30 | 2 (2 pass the shape gate) | not approved |

| Segment | Pack frames | Model | Runs | Pick | State |
|---|---|---|---|---|---|
| kf-0_kf-500 | 0-15 (16) | fake-ends | 0 | - | waiting: kf-0 is not approved; kf-500 is not approved |
| kf-500_kf-1000 | 15-30 (16) | fake-ends | 0 | - | waiting: kf-500 is not approved; kf-1000 is not approved |
```
```bash
for k in kf-0 kf-500 kf-1000; do K approve $k fake-s1 --dir /tmp/hello/board; done
K run kf-0_kf-500 --adapter fake-ends --dir /tmp/hello/board --json > /tmp/hello/board/kf-0_kf-500.json
K run kf-500_kf-1000 --adapter fake-ends --dir /tmp/hello/board
K stitch --dir /tmp/hello/board --video
K sheet --dir /tmp/hello/board --out /tmp/hello/out/board.png
```
```
kf-0: approved fake-s1; stale: kf-0_kf-500 (kf-0: the approved image changed (none -> ad59551e))
kf-500: approved fake-s1; stale: kf-0_kf-500 (kf-500: the approved image changed (none -> ef86de0b)), kf-500_kf-1000 (kf-500: the approved image changed (none -> ef86de0b))
kf-1000: approved fake-s1; stale: kf-500_kf-1000 (kf-1000: the approved image changed (none -> 95c5d81f))
pack: city-control-pack, 16 frames at 320x180, depth and masks
adapter: fake-ends (no model: the pack's own frames, graded from the first frame's look to the last frame's, with a grain of 2 levels)
fake-ends: 16 frames between the two ends, seed 1
shape PASS: 16 of 16 frames under their bar, worst 0.3995
seams: first frame PASS (mean 0.9992, 0.00 % big), last frame PASS (mean 0.9946, 0.00 % big)
flicker SKIP
PASS: fake-ends-s1, 16 frames, picked
stitched 31 frames from kf-0_kf-500/fake-ends-s1 (16) + kf-500_kf-1000/fake-ends-s1 (16): 32 less 1 seam frame
seam at kf-500: PASS, mean 1.3719, 0.00 % big
frames in /tmp/hello/board/stitched/frames; /tmp/hello/board/stitched/output.mp4
/tmp/hello/out/board.png
```

"16 of 16 frames under their bar" next to PASS is the absolute bar (0.65). The pass is judged on each frame's own bar, and the
`--json` record has both: `failedFrames` 16, `failedFramesRelative` 0. `neural pass` prints the relative count first.

![The keyframe board. Rows 1 to 3: each keyframe's pack frame, then its two candidates, the approved one framed in green. Rows 4 and 5: five frames of each segment's run, the ends on the approved pictures framed in green. Row 6: the stitched clip at eight moments](media/making-a-film/keyframe-board.jpg)

A hosted image model is one file you add under `neural/src/adapters/image/`. **Not run here: there is none in this build, and it
would need its key.** `KEYFRAMES.md` shows one, `example-image`, which exists only as a test fixture run against recorded answers.

The film keeps the same track on the scene. The tools take what the commands print with `--json`, with the paths made relative to
the film file:

```bash
for i in 0 1 2; do
  write studio_keyframe_add "$(jq -c --argjson i $i '{scene: "s03", keyframe: (.track.keyframes[$i] | {tMs, control}), controlPack: "city-pack", model: "fake-ends", prompt: "a city at sunrise"}' /tmp/hello/board/keyframes.json)" | jq -r .message
done
for k in kf-0 kf-500 kf-1000; do
  write studio_keyframe_propose "$(jq -c --arg k $k '{scene: "s03", keyframe: $k, candidates: map(.image = "board/" + .image)}' /tmp/hello/board/$k.json)" | jq -r .message
  write studio_keyframe_approve "$(jq -nc --arg k $k '{scene: "s03", keyframe: $k, candidate: "fake-s1"}')" | jq -r .message
done
write studio_segment_run "$(jq -c '{scene: "s03", segment: "kf-0_kf-500", run: (.video = "board/" + .video)}' /tmp/hello/board/kf-0_kf-500.json)" | jq -r .message
tool studio_keyframes_get '{"scene": "s03"}' | jq -r .message
```
```
Scene s03 has 1 keyframe (kf-0) and 0 segments.
Scene s03 has 2 keyframes (kf-0, kf-500) and 1 segment.
Scene s03 has 3 keyframes (kf-0, kf-500, kf-1000) and 2 segments.
Keyframe kf-0 of scene s03 has 2 more candidates (fake-s1: shape PASS, fake-s2: shape PASS); no segment went stale.
Keyframe kf-0 of scene s03 is approved as fake-s1; stale now: kf-0_kf-500 (kf-0: the approved image changed (none -> ad59551e)).
Keyframe kf-500 of scene s03 has 2 more candidates (fake-s1: shape PASS, fake-s2: shape PASS); no segment went stale.
Keyframe kf-500 of scene s03 is approved as fake-s1; stale now: kf-0_kf-500 (kf-500: the approved image changed (none -> ef86de0b)), kf-500_kf-1000 (kf-500: the approved image changed (none -> ef86de0b)).
Keyframe kf-1000 of scene s03 has 2 more candidates (fake-s1: shape PASS, fake-s2: shape PASS); no segment went stale.
Keyframe kf-1000 of scene s03 is approved as fake-s1; stale now: kf-500_kf-1000 (kf-1000: the approved image changed (none -> 95c5d81f)).
Segment kf-0_kf-500 of scene s03 has the run fake-ends-s1 (fake-ends, seed 1, passed), picked; the segment is current.
3 keyframes (3 approved) and 2 segments (1 current) on 1 scene, draft version 37.
```

Only the first segment's run was recorded in the film, so the second segment is still waiting for its run there. Unlike a neural
pick, a keyframe track does not place its clip in the picture. To show the stitched clip, add
`board/stitched/output.mp4` as a video layer (`studio_layer_add` with `kind: "video"`). This walkthrough does not.

## 9. Export and the gates

```bash
pnpm film render /tmp/hello/film.json --out /tmp/hello/out/hello.mp4 --loudness=-14
cd gates && pnpm --silent gates check /tmp/hello/out/hello.mp4 --expect-fps 30 --expect-size 1280x720 --expect-duration 20
```
```
/tmp/hello/out/hello.mp4: 1280x720 30 fps, 600 frames, 20.00 s, 16.26 MB, 6506 kbit/s, rendered in 85.4 s (7.0 frames/s)
/tmp/hello/out/hello.cues.json: cue sidecar

gates check hello.mp4  (1280x720, 30 fps, 20 s)

GATE          STATUS  MEASURED
media         PASS    1280x720, 30 fps, 20 s, 600 frames, aac 48000 Hz
cadence       PASS    7 repeated + 7 double-step frames; worst film 0.7/s; 223/600 frames judged; 0 timestamp irregularities
black-frozen  FAIL    0 black runs (longest 0 s), 24 frozen runs (longest 5.6 s)
                    - frozen 0:08.4 - 0:14.0 (5.6 s)
loudness      PASS    -14.3 LUFS integrated, true peak -1.9 dBTP, range 5.2 LU
silence       PASS    0 quiet stretches below -50 dBFS, longest 0 s
seam          SKIP    no previous scene given (--prev) and no cut named (--seams)
flicker       PASS    19 windows; strongest tone 0.8 levels at 3 Hz (7x median); 0 flickering windows, 0 pops
sidecar       SKIP    no sidecar given (--sidecar)

FAIL  (5 pass, 1 fail, 2 skipped)
```

The gate is right: from the end of the crossfade (8.4 s) to the end of scene 2 (14.0 s) the sphere did not move, because of
the params set in step 3. Either say the hold is meant (`--hold 8.4-14`), or give the camera a drift, render again and check
again:

```bash
write studio_engine_params_set '{"scene": "s02", "layer": "home", "params": {"camAzRate": 60}}'
pnpm film render /tmp/hello/film.json --out /tmp/hello/out/hello.mp4 --loudness=-14
cd gates && pnpm --silent gates check /tmp/hello/out/hello.mp4 --expect-fps 30 --expect-size 1280x720 --expect-duration 20
```
```
Params of s02/home (sphere) changed: camAzRate 0 -> 60.
/tmp/hello/out/hello.mp4: 1280x720 30 fps, 600 frames, 20.00 s, 17.35 MB, 6938 kbit/s, rendered in 86.6 s (6.9 frames/s)
/tmp/hello/out/hello.cues.json: cue sidecar

gates check hello.mp4  (1280x720, 30 fps, 20 s)

GATE          STATUS  MEASURED
media         PASS    1280x720, 30 fps, 20 s, 600 frames, aac 48000 Hz
cadence       PASS    6 repeated + 8 double-step frames; worst film 0.7/s; 390/600 frames judged; 0 timestamp irregularities
black-frozen  PASS    0 black runs (longest 0 s), 23 frozen runs (longest 1.27 s)
loudness      PASS    -14.3 LUFS integrated, true peak -1.9 dBTP, range 5.2 LU
silence       PASS    0 quiet stretches below -50 dBFS, longest 0 s
seam          SKIP    no previous scene given (--prev) and no cut named (--seams)
flicker       PASS    19 windows; strongest tone 0.8 levels at 3 Hz (7x median); 0 flickering windows, 0 pops
sidecar       SKIP    no sidecar given (--sidecar)

PASS  (6 pass, 0 fail, 2 skipped)
```

`camAzRate` is in degrees per world second, and the sphere runs at a tenth of film time (`slowmo` 10), so 60 turns the camera
6 degrees a second. The voice gates again, now with the master:

```bash
cd gates && pnpm --silent gates sound /tmp/hello/film.json --master /tmp/hello/out/hello.mp4
```
```
GATE            STATUS  MEASURED
voice-missing   PASS    4 of 4 sentences voiced in en
voice-stale     PASS    0 of 4 picked takes stale
voice-fit       PASS    4 takes fit their windows
voice-overlap   PASS    4 voice clips, none overlapping
voice-over-bed  PASS    the bed is at least 11.2 LU under the voice (4 clips)
loudness        PASS    -14.3 LUFS integrated, true peak -1.9 dBTP, range 5.2 LU

PASS  (6 pass, 0 fail, 0 skipped)
```

The same instant gives the same frame. This was run twice, on the film before the drift, and printed the same two hashes:

```bash
pnpm --silent film hash /tmp/hello/film.json --at 3 --at 10
```
```
3 s (3000 ms)  0a140b9e50c5568bbc0568f8a70e6260a0bbec5a2d1b01a677942bdecc909a1e
10 s (10000 ms)  fd16e00f6d2761233f8541e2cdb482cd7bd61bbc40f1701988dcd54d7c93a8e2
film length 20000 ms at 30 fps
```

## What is on disk at the end

```
{"draft":37,"scenes":[{"id":"s01","layers":["sky","stars","ridge","caption"],"sentences":2,"artifacts":3},{"id":"s02","layers":["home"],"sentences":1,"artifacts":3},{"id":"s03","layers":["city","neural-p1"],"sentences":1,"artifacts":3}]}
4.7M	/tmp/hello/media
7.2M	/tmp/hello/packs
9.4M	/tmp/hello/neural
 25M	/tmp/hello/board
 19M	/tmp/hello/out
```

That is before the drift of step 9, which made the draft 38. `film.json` is the film. `film.json.changelog.jsonl` beside it has
a line for every tool call made through the editor (68 here: 32 writes, 29 previews, 5 reads, 2 refusals), with the tool, its
arguments, the changes and the draft versions. The hand edit and `sound takes` wrote the file themselves (draft 13 to 19) and
are not in it.

## Gaps this walkthrough ran into

- No tool adds a narration sentence; step 5 writes them with `jq`.
- `sound sfx --out` stops with ENOENT when the folder does not exist.
- `studio_sfx_add` takes a `src` path without checking that the file is there. A missing file shows up later, in the mix.
- `pnpm dev --spec` reads a relative path from `editor/`; without `--demo hello-film` the editor fetches the lore film's word
  timings over the network.
- Only the city and the island write control packs.
- No tool places a keyframe track's stitched clip in the picture; it is a video layer you add.
- `keyframes run` prints the absolute count of frames under the bar ("16 of 16") on a passing run; `neural pass` prints the
  relative one.
