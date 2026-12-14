# @masia-media-lab/spec - FilmSpec v1

A whole film as one JSON document that zod validates, plus the pure functions that edit it: a player, an exporter and an
editor all read the same file, so they cannot disagree about what second 93.2 shows. Every edit is an op that returns a
new spec and a list of what moved.

```bash
npm install @masia-media-lab/spec zod   # once the first release is out; until then, from a clone
```

Not on npm yet: the first release waits on the npm setup in [`docs/releasing.md`](../docs/releasing.md). `zod` 4 is a peer
dependency. Node 22 or newer, or any bundler. The package is plain ESM with `.d.ts` files and no side effects, so
unused parts are dropped by a bundler. The first release writes its changelog to `CHANGELOG.md` beside this file.

```ts
import { emptyFilm, sceneAdd, validate } from '@masia-media-lab/spec';

const film = emptyFilm({ title: 'My film' });
const out = sceneAdd(film, { durMs: 4000, title: 'Opening' }, { expectedDraftVersion: film.draft.version });
// pure: { ok: true, spec, changes } or { ok: false, code, message }; `film` itself is never changed
if (out.ok) console.log(validate(out.spec), out.changes);
```

## What it is

A film as one JSON document, validated by zod, plus the pure functions that edit it. The same 12-scene lore film that runs
268.484 s on masia.to is `examples/lore-12.json` here: 81 narration sentences; the published film's own layers in each scene (the
painted canvas with its camera as keys, the pictures and clips over it, by their public URLs); its transitions, music bed and three
effects; no pixels; and the voice of the film's narrator as published: one take a scene in English and Ukrainian, in German for 3 of the 12 scenes (s02, s10,
s11). The text is English and Ukrainian for all 81 sentences and German for the 22 sentences of those three scenes.
`pnpm test` runs 276 tests offline, including a split at every sentence boundary of both examples (all results validate and keep
the runtime to the millisecond).

Why data: a player, an exporter and an editor all read the same file, so they cannot disagree about what second 93.2 shows.
An editor, a script or a language model changes the film with the same ops, and every change comes back as a list of what moved.
Nothing is hidden in a timeline UI's state.

```
pnpm install
pnpm --filter @masia-media-lab/spec test        # or: cd spec && npx vitest run
pnpm --filter @masia-media-lab/spec typecheck
node spec/scripts/build-lore-short.mjs   # regenerate the procedural example (29.4 s, no media); Node 22.18+ strips the types
node spec/scripts/import-published.mjs   # re-read the published film's layers into scripts/lore-12-published.json (network)
node spec/scripts/build-lore-12.mjs      # regenerate the 12-scene structure from it, offline
```

## Lab history (before the first npm release)

The contract is additive from the first push: new ops, new optional fields, new refusal codes. Nothing below was removed or renamed.

- **0.3.0** (not released): `Layer.place`, `placeKeys`, `fadeInMs`, `fadeOutMs`, `parked`; `layerPlaceAt`, `layerFadeAt`, `placeKeysAt`; problem kind
  `layer-place`. A parked layer no longer counts as the scene's picture for `no-picture`.
- **0.2.0**: the rest of the ops (frames, camera, character, bed, split, renumber, relay, layers, narration), `OPS` registry with
  `runOp` and `opJsonSchema`, `splitCamera`, `rewriteAddress`, `examples/lore-12.json`. `lore-short.json` re-paced to 29.4 s.
  New refusal codes `NOT_PICTURE`, `CUES_ILLEGAL`, `LAYER_ILLEGAL`; new change kinds `layer.set`, `layer.remove`, `sentences.set`.
- **0.1.0**: schema, `validate`, derived time, camera model, generator registry, scene ops, `lore-short.json`.

## The model

- **Time.** Everything inside a scene is integer ms from the scene start. A scene stores no absolute start: film time is derived,
  `start(i+1) = start(i) + durMs + pauseMs`, parked scenes skipped (`sceneSpans`, `resolveTime`). Reordering and relaying are cheap
  because only `durMs` and `pauseMs` are written. A transition takes the first `ms` of the incoming scene while the outgoing scene holds its
  last frame; the first scene fades in from black.
- **Camera.** Keys sorted by time, the ease of the earlier key, linear x/y/rotation, geometric zoom. A layer follows the camera by
  `1/(1+z)` (z 0 = focal plane, larger = farther); text layers are screen-locked. `sampleCamera` then `layerView`, so the browser and the encoder move a
  layer the same way.
- **Placed, faded and parked layers.** By default an image or a video fills the frame by its `fit`. With `place: { cx, cy, h, rotDeg? }` it is
  placed instead: its centre and height are fractions of the frame, its width comes from its own aspect, and it turns about its centre.
  `placeKeys` move it: keys in time order (`tMs` from the layer's start), linear between two, the first held before it and the last after it,
  each with an optional `opacity` that multiplies the layer's. `fadeInMs`/`fadeOutMs` fade the layer at its ends. `layerPlaceAt` and
  `layerFadeAt` (`src/place.ts`) are the one place these are read, so the player and an exporter agree. A layer with `parked: true` stays in the
  scene with its id, params and artifacts but is not drawn and its sound does not play: a reference, an alternative, or an experiment that
  is turned on by clearing the flag. A split carries the keys on from where the layer was at the cut and gives each fade to its own end.
  `validate` refuses a placed generator or text layer and keys out of order (`layer-place`).
- **Cut-out pictures.** An image or a video may be cut out: `key: 'luma'` makes black see-through (each pixel as visible as its brightest
  channel, whatever alpha the picture gave it), and `mask` shows it only where a mask is: `{ src }`, a picture whose brightness is the visibility, or `{ circle: { cx, cy, r, feather? } }`,
  a soft disc in fractions of the picture. With both, a pixel is as visible as the larger of the two. `validate` refuses a key or a mask on
  any other kind, and a mask with both or neither of `src` and `circle` (`layer-mask`).
- **Procedural layers.** `starfield`, `gradient`, `gosper`, `traffic`, `solid`, `highway`; `GENERATOR_DEFS` lists params, defaults and limits. A generator is a pure
  function of (params, layer-local time, frame size). The Gosper island's geometry is here too (`gosperCells`, `gosperBoundary`,
  `gosperOutline`: integer Eisenstein arithmetic, the same outline on every machine): the player draws it and comic-flip tiles with it. The reserved param `timeOffsetMs` is added to local time: a split scene keeps traffic moving
  across the seam through it, so a player must honour it.
- **The highway.** `src/highway.ts` is the left-turn jam of the lore film's scene 2 as plain functions of time: the road's perspective
  (`highwayDepthAt`, `highwayGround`), the paint on it (`highwayMarks`, `highwayWithStopLine`), the traffic (`makeHighway` builds it from a seed,
  `highwayAt` says where every ball is and how big, `highwayTimes` when Masia arrives, takes off and is gone) and her flight (`highwayBoltAt`,
  `highwayBoltLight`). The importer samples the balls from it into placed picture layers; the `highway` generator draws the paint and the flight.
- **The city layer.** `city` is one more generator, so it is validated, split and gated like the rest: `seed` (an integer), `flightS` (the length of the
  whole flight, 1 to 20 s: the camera path is planned when the film loads, which costs about 40 ms per second of flight, and a layer longer than its flight holds the last view)
  and four timings inside it. `holdS` is a hold on the first view (one home). `gronoS` and `nodeS` are how long the camera nearly parks at the second and
  third stop of the flight: a *grono* is the city's word for a family, one heart sphere with nine homes around it, and a *node* is a cluster of twelve gronos. `finalS` is the slow
  drift on the whole city at the end. Layer-local time is the second of the flight and `timeOffsetMs` is the second the layer starts at, so a scene split in two carries the flight on
  across the seam. This package, and the tools over it, only **describe and check** the layer: drawing it takes the `player/` and `city/` packages of the source repository,
  which are not published. A player without the city draws a placeholder card (see [`player/`](../player/README.md)), and the export stops instead of rendering one.
  `validate` reports an error, and `layerAdd`/`layerSet` refuse, a flight whose holds, stops and final take more than half of `flightS` (`CITY_MIN_FLY_SHARE`), and warn when a layer
  starts after the flight has ended or plays past it (the camera then holds its last view). Why half, as measured on one machine in one study whose record was not kept: the zoom out never stepped backwards with 46% of the
  flight left to fly out in, or more (seeds 1 to 12 at 2 s and 6 s, each timing in turn taking all it may; at exactly half also seeds 1 to 3 at 30 s and 60 s, which is longer than the 20 s a flight may now be), and it did step back with 45%
  (every seed at 6 s, by 0.002 in the logarithm of the distance, and up to 0.03 at 30 s and 60 s) and with 42% (by 0.07 at 2 s and 0.13 at 6 s). Half is a round number four points above
  the lowest share found clean, not a proof for other seeds and lengths. `city/test/fly-share.test.ts` repeats part of it on every run: at exactly half,
  seeds 1 to 8 at 2 s and 6 s and seeds 1 and 2 at 20 s fly out without stepping back, and at 42% the spec refuses seed 1 at 6 s, which steps back in the three ways that spend the time on stops.
- **Scene engines.** `sphere`, `island`, `pickup`, `comic-flip` and `papyrus` are generator ids too: each is a package of its own that registers the zod schema of ALL its
  params with `registerEngineParams(id, schema)` (every field with the film's default; numbers, strings and booleans only, since `params` is flat). `engineParams(id)` gives
  that schema, or one made from `GENERATOR_DEFS` for the built-in generators (`city` among them), or nothing: then any scalar is taken unchecked.
  `engineParamsJsonSchema(id)` is the same as JSON Schema for an editor's fields and a model's eyes; `resolveEngineParams` fills the defaults in. A param that names an
  artifact is declared with `artifactParam(kinds)`. A field may carry `.meta({ title, unit, group })` (a `ParamDef` the same three keys): the JSON Schema keeps them,
  and an editor shows the title in place of the key, the unit after the value and the field under its group. The key stays the name a film and a tool use.
- **Artifacts.** `Scene.artifacts` lists the files a scene is made of: `{ id, kind, title, src, sha256?, bytes?, note? }`, kind one of `model`, `texture`, `sprite-pack`,
  `image`, `video`, `audio`, `data`, `engine`. A layer uses one by naming its id in a param (`params.model = "globe"`). `validate` names a duplicate artifact id, an
  artifact param that names no artifact of the scene, and one that names the wrong kind.
- **Who uses an artifact.** `artifactUsers(scene, id, film?)` is the list the detach refusal and the tools' read go by; the editor's
  Artifacts tab starts from it and adds what the server's engine schemas say (param defaults and `reads`), since the page registers
  no engine. A user is:
  - a picture layer (image or video) whose `src` is the artifact's file: it draws it;
  - a layer whose param names the id, set in the layer or by the default of the engine's artifact param;
  - an engine layer, for an `engine` artifact whose id, file or title names the layer's generator (the scene's only engine layer
    when the file names none);
  - an engine layer whose engine reads the artifact by itself, with no param naming it: an engine declares those ids with
    `registerEngineReads(generator, ids)`, and `engineParamsJsonSchema` carries them as `reads` (the editor registers the data files of
    pickup, comic-flip and papyrus and papyrus's glyph atlas this way);
  - a neural pass or the keyframes, by their `controlPack`;
  - a voice take, of a sentence or of the whole scene, and a sound effect, by their `artifact`;
  - with the film given, its bed, for an `audio` artifact whose `src` is the bed's file.

  Anything else is not a user: an artifact named by none of these is "not used in this scene" and can be detached.
- **Neural passes.** `Scene.neural` records a video model run over a scene: `{ id, adapter, controlPack, packRendered?, runs: [{ id, model, seed, video, control?, gates: { shape, sky?, flicker? } }], pick? }`,
  each gate holding the numbers the checks read. `controlPack` is an artifact id and `pick` a run id; `validate` names either when it points nowhere. `control` says
  what steered a run (`depth`, `edges`, `masks`, or `none` for the run made without control as the other half of a pair to compare; another name is allowed).
  `packRendered: { paramsHash, draftVersion? }` says which params of the scene the control pack was rendered from: when they hash to something else now, the
  pack and its runs are out of date. Both are optional. `sceneParamsHash(scene)` is that hash: sha256 of the scene's engine layers (`{ id, generator, params }`,
  sorted by id, keys sorted), so a picture, video or text layer added to the scene does not change it; `neuralPackStale(scene, pass)` compares it with
  `packRendered.paramsHash` (a pass without `packRendered` is not called stale).
- **Keyframes.** `Scene.keyframes` holds the pictures a scene's clip is pinned to and the clips between them (the contract of
  [`neural/KEYFRAMES.md`](../neural/KEYFRAMES.md)): `{ controlPack, keyframes: [{ id, tMs, control: { pack, frame, sha256 }, candidates, approved?, approvedSha256? }],
  segments: [{ id: "<from>_<to>", inputs, inputsHash, runs, pick? }] }`. An approval is the candidate's id together with its picture's sha256, so a picture changed
  on disk no longer counts as approved; a segment whose ends or inputs changed after a run is stale. `validate` names a `controlPack` that is not an artifact of the
  scene and an approval that names no candidate or the wrong sha256. Optional, like the neural passes.
- **Sound.** A sentence holds voice takes per language (`voice.<lang>: { takes, pick? }`), each an `audio` artifact of the scene with its length and what made it
  (`made: { adapter, model?, voice?, seed?, settings?, textHash, at? }`); `Scene.sfx` holds effects, `Layer.audio` the gain of a video's own sound, `bed` the music
  bed and its duck (and, when known, its file's `sha256` and `peaks`, kept by `bedSet` while the file stays). `audioTimeline(spec, lang)` (`src/sound.ts`) is the one place sound gets its film time: four tracks (voice, sfx, footage, bed) of clips in
  film ms that the export mixes, the editor plays and draws, and the gates judge. A take whose text hashes to something other than its `textHash` is stale.
- **Scene takes.** `Scene.voice.<lang>: { takes, pick? }` holds takes of the whole scene: one file that reads every sentence, as a narrator reads a page
  (`{ id, artifact, speechStartMs, durMs, atMs?, marks?, sha256?, gainDb?, made }`). The film plays the file from `speechStartMs` for `durMs`, with
  `speechStartMs` at scene time `atMs` (left out: the first sentence's start); `marks: [{ sentence?, startMs, endMs, text? }]` say where each sentence is on the
  file's clock. `audioTimeline` gives it as one voice clip (`scope: 'scene'`, `offsetMs` = `speechStartMs`, the marks in film time). Its `textHash` hashes
  `sceneText(scene, lang)`, the sentences' texts one per line, so a change to any of them makes it stale. **The priority rule:** a scene with a scene take
  in a language (the picked one, else the last) plays it there, and none of its sentences' takes in that language; those stay in the spec, and removing the
  scene take (`voiceTakeRemove` without a sentence) brings them back. A split cuts a scene take at its mark of the chosen sentence; renumbering rewrites the
  marks. An artifact may name its waveform peaks (`peaks`: an `mml-peaks/1` JSON, see [`sound/`](../sound/README.md)) for an editor to draw.
- **Camera paths.** `src/flight-path.ts` is the one home of a camera path of a 3D scene as data, in two forms with their zod schemas:
  frames (`FlightFramesSchema`, `parseFlightFrames`: `{ version: 1, scene, fps, frames: [{ t, eye, look, fovDeg, shiftY? }] }`, one camera a
  frame, what a recorder writes and a renderer reads; `t` in seconds and strictly growing, `fovDeg` vertical, `shiftY` a share of the frame
  height, plus looks up; `flightFrameAt` gives the frame on screen at a second) and keys (`FlightKeysSchema`:
  `{ version: 1, scene, interpolation: 'hermite', keys: [{ at, eye, look, fovDeg?, ease? }] }`, what a person or a tool edits; times must rise).
  `scene` is `island` or `city` and names the world `eye` and `look` are in, y up: the engines fly metres in their own worlds, while
  [`island/flights/film.json`](../island/flights/film.json) is the film's island flight as frames in the film world model's km, which
  [`blender/`](../blender/README.md) renders. `flightSampler` gives the camera of keys at any second (cubic Hermite through every key, still at
  both ends), `sampleFlightKeys` the frames, and `simplifyFlight` the fewest keys whose curve keeps every frame within
  `FLIGHT_TOLERANCE`: 1% of the frame's eye-to-aim distance for the eye (at least 5 cm), 0.5 degrees of aim and 0.25 degrees of lens; keys
  carry one lens shift for the whole path (`shiftY`) when every frame has the same. In a film the keys are a `data` artifact of the scene whose `src` is the JSON itself (`flightKeysDataUrl`), or a
  file holding either form (`flightKeysFromJson`), named by the engine layer's `path` param; an empty `path` leaves the engine on its own
  flight, as before. `src/fly.ts` is the hand-flown side, with no DOM in it: `FlyRig` (W A S D, E and Q, Shift, the arrows or a drag to turn),
  `FlightRecorder` (what the page drew, on a 30 fps grid, then `simplifyFlight`), `saveFlightToScene` (the preview and apply of
  `studio_flight_keys_set` that a viewer's "Save to scene" posts: an engine layer's path, in the engine's metres) and `saveViewToScene`
  (the same through `studio_viewer_set`: keys in the film world's km become the camera path of the layer's own Blender viewer; the
  island's World explorer saves this way).
- **Paths.** `src` is resolved relative to the spec file. `lore-12.json` points at `../../examples/lore-film/media/scene-NN.jpg`, which is `<repo>/examples/lore-film/media/`
  from `spec/examples/`.
- **Unknown keys** are dropped on read, so a newer writer does not break an older reader. `validate` returns named problems (40 kinds, error or warning) instead of one schema error.

## Ops

All ops are pure: `op(spec, args, { expectedDraftVersion })` returns `{ ok: true, spec, changes }` or `{ ok: false, code, message, details }`, never mutates its
input (the tests run them on deep-frozen films), and returns the same object with no version bump when nothing would change.

| Op | What it does |
|---|---|
| `scenesGet` (read) | scenes with place, film start/end, counts, end of recorded material |
| `sceneAdd` `sceneSet` | insert an empty scene; change dur, pause, title, transition (refuses `SCENE_DUR_BELOW_MATERIAL`) |
| `scenePark` `scenesOrder` | skip/unskip a scene; reorder ALL scenes (a partial list is refused) |
| `planSceneSplit` / `sceneSplit` | cut a scene before a sentence, in the silence, with a continuous seam |
| `planScenesRenumber` / `scenesRenumber` | ids back to s01, s02, ... as one permutation |
| `planScenesRelay` / `scenesRelay` | push later scenes right or pull them left from one scene |
| `framePlace` `frameShelve` `frameRestore` | put a picture on the timeline, park it on the scene shelf, bring it back |
| `frameRetime` | video speed: constant rate, piecewise segments, or `fitToVoice` |
| `cameraRead` `cameraSet` | read keys (optionally sampled); replace keys |
| `masiaAttach` `masiaSpan` `masiaSeat` `masiaDetach` | the character overlay: when, where, porthole frame |
| `bedSet` | the film-wide music bed (gain, fades), or remove it |
| `layerAdd` `layerSet` `layerRemove` `sentencesSet` | extras for the editor: text/procedural layers and the narration cues |
| `engineParamsSet` | patch the params of a procedural layer, checked by its engine's schema; `null` puts a param back to its default; refuses `NOT_PROCEDURAL`, `PARAM_UNKNOWN` |
| `cameraKeysSet` | change, add and remove camera keys, each named by its time (`CAMERA_KEY_UNKNOWN`) |
| `sentenceSet` | one sentence: text per language, start, end |
| `artifactAttach` `artifactDetach` `artifactsRead` (read) | the files of a scene; a detach is refused `ARTIFACT_IN_USE` (with the users) while it has any user (`artifactUsers`, above); the read lists who uses what and the params schema of the scene's engines |
| `voiceTakeAdd` `voiceTakePick` `voiceTakeRemove` | the takes of a sentence, or without a sentence of the whole scene (a `src` attaches its artifact, a remove detaches it when unused) |
| `sfxAdd` `sfxSet` `sfxRemove` `layerAudioSet` | the effects of a scene; the gain or mute of a video layer's sound |
| `audioRead` (read) | `audioTimeline` with the state of every sentence (ok, missing, stale, too-long) and of every scene take |
| `cityFlightSet` (new here, not ported) | the flight of a `city` layer: seed, where in the flight it starts (`fromS`), its length and its four timings; a thin face on `layerSet`, refuses `NOT_CITY` for any other layer |
| `flightPathSet` (new here) | the camera path of an `island` or `city` layer: flight keys (`flight-path.ts`) kept as the scene's `data` artifact `path-<layer>` (the JSON in its `src`) and named by the layer's `path` param; `keys: null` clears the param and drops the artifact when nothing else names it; refuses `NOT_FLIGHT` for any other layer. Whether the eye clears the ground is the engine's to judge, before the call |
| `sceneRenderAdd` (new here) | a render of a stretch of one scene: a video artifact and a NEW parked video layer over the same stretch, in one draft version; nothing the scene plays changes |

`OPS` is the same list as data (name, kind, summary, zod args); `runOp(spec, name, args, opts)` runs one by name and `opJsonSchema(name)` gives its JSON Schema for tool calling.

## Concurrency

Every write takes `expectedDraftVersion` and bumps `draft.version` by one; a write against any other version is refused `STALE_DRAFT` and nothing is written.
Split, renumber and relay are destructive across scenes, so they are two calls: `plan*` returns what would happen plus a `planHash`, and the apply op
refuses `PLAN_REQUIRED` without one and `PLAN_STALE` when it no longer matches. The hash is sha256 over (op, args, plan, the whole spec), computed by a small
pure-JS implementation so the package runs in a browser too. A write that lands in between bumps the version, so the stale plan is refused as `STALE_DRAFT` first.

## Edge cases the planners handle

The three edge cases below come from the production tools that edited the real film; their ideas are ported, the code is new. `cityFlightSet` and the `city` generator are not ported: they are new in this repository and have no production counterpart.

1. **Split cuts in the silence, and the seam does not show.** The cut is the midpoint of the gap between the two sentences, never closer than 40 ms to the end of the
   previous one and never later than the next sentence's start (overlapping narration has no gap: `SPLIT_SENTENCE_STRADDLES_CUT`). Layers spanning the cut are cut with it; a
   video resumes at the source millisecond it reached (`inMs` 100 at rate 2 plus 1.5 s played gives 3100); generators get `timeOffsetMs`; the camera holds its exact state on both
   sides; the pause moves to the second half so the film stays the same length. Index-numbered sentences (`s02.5`) restart in the new scene (`s05.1`).
2. **Renumbering is one permutation, and only addresses are rewritten.** After a reorder, `s02 -> s01` and `s01 -> s02` happen together. Ids like `s02.3` or `s02:sky` follow
   their scene; `notes-for-s02` and `s020.x` are mentions and stay. If a rewrite would make two ids in one scene equal, the whole op is refused (`RENUMBER_ID_COLLISION`), and an
   already-numbered film is a no-op that does not bump the version.
3. **Relay only adds silence, and pulling never cuts material.** Pushing grows the scene's `pauseMs`; pulling takes the pause, then the empty tail after the last sentence,
   layer, character span or transition, and otherwise refuses with the number that would fit (`RELAY_NOT_ABSORBABLE`). The bed is film-global: the plan reports it unmoved
   instead of editing it. Also ported: `scenesOrder` refuses half a permutation, and `sceneSet` refuses a duration below recorded material.

## Not done / known gaps

- The spec holds no media metadata, so `frameRetime` with `fitToVoice` needs `sourceDurationMs` from the caller.
- Splitting an eased camera span re-eases each half: position and zoom are continuous at the cut, speed is not (linear spans are exact).
- `lore-12.json`: sentence times come from the public word alignment of the published cut (`media.masia.to/landing-video/story/cut-en.2026-11-21c.json`). Three sentences
  that the aligner collapsed to a few ms are stretched into the adjacent silence (`scripts/build-lore-12.mjs`, `repairCollapsed`). The titles are this example's
  choice. The layers, their camera keys and the transitions are read from the published shots document by `scripts/import-published.mjs`, which lists
  what it cannot express per scene (`gaps`; see [docs/film-parity.md](../docs/film-parity.md)). The lab's engine and the still of each scene are kept beside
  them, parked. The file is ASCII: typographic quotes are `\u` escapes.
- `lore-12.json` sound besides the voice: the published music bed (`landing-audio/fx/story-bed.v21.mp3`, -0.92 dB) and the effects of s04, s05 and
  s11, by their URLs, each with its sha256 and its peaks in `examples/lore-film/media/peaks/` (`bed.json`, `fx-<sha256 prefix>.json`).
- `lore-12.json` voice: each scene has a scene take (see The model, "Scene takes") in `en` and `uk`, and in `de` for s02, s10 and s11: the published
  file of the voice of the film's narrator, by its https URL on media.masia.to (not stored here, see [NOTICE](../NOTICE)), with its
  sha256, its speech start, the scene time it plays at and a mark per sentence (`scripts/lore-12-voice.mjs`). Its waveform peaks are
  in the repo (`examples/lore-film/media/peaks/`). The German files of s01 and s03-s09 read other words than those scenes (the German
  cut moved the text of scenes 3-9, and its s01 file starts at the second sentence), and the German s12 file ends inside its last two
  words (their timings are 35 and 65 ms long), so those scenes have no German take and no German text: `validate` warns `language-missing` for them, and nothing else. The Ukrainian file of s02, s08, s09, s11 and s12 reads the
  scene in fewer sentences than the English cut; its words are split over the English sentences by spoken time, at punctuation, so a
  sentence's `uk` text is what the file says in its place, not a translation of it. One published file is longer than its
  scene here: `uk` s11, by 160 ms (`studio_audio_get` reports it `too-long`; the voice gates fail it).
- The `city` layer is checked for its numbers and the rule across them, not for what the 3D scene will do with them: the city's own planner aims at 10 m between the eye and every
  surface and came closer on some seeds (6.6 m on seed 3 in the sweep, see [`city/`](../city/README.md)), so the spec does not promise a clearance. `cityFlightSet` changes a
  flight; adding a `city` layer to a scene is `layerAdd`, an op that has no tool.
- Rates outside 0.25..2 are refused by ops and only warned about by `validate` (a hand-edited file may still contain them).
