# @masia-media-lab/studio-tools

The studio tool catalogue: 54 typed tools that edit a [FilmSpec](../spec/) (split a scene, reorder, retime, park, place a
frame, attach a character, set the music bed, change the flight of a 3D city layer, edit any layer, engine param, camera key
or sentence, attach the files a scene is made of), and the `FilmStore` port they run on. The editor in this repository, its MCP
server and its prompt box all call these tools. So can your own agent, script or service.

```bash
npm install @masia-media-lab/studio-tools zod   # once the first release is out; until then, from a clone
```

Not on npm yet: the first release waits on the npm setup in [`docs/releasing.md`](../docs/releasing.md). `zod` 4 is a peer
dependency. Node 22 or newer.

```ts
import { emptyFilm } from '@masia-media-lab/spec';
import { MemoryStore, REGISTRY, callTool } from '@masia-media-lab/studio-tools';

const store = new MemoryStore(emptyFilm({ title: 'My film' }));
const { result, entry } = await callTool(REGISTRY, 'studio_scenes_get', {}, { store, actor: 'script' });
// result: { success: true, message: '...', ... }   entry: the change-log line for this call
```

## What is in it

| Import | What it gives you |
|---|---|
| `REGISTRY` | the 54 tools ([table below](#the-tools)): name, `summary` (one plain sentence, for people), description (at most 600 characters, for a model), zod `schema`, `write` flag, `run` |
| `callTool(registry, name, args, ctx)` | validates the arguments, runs the tool, turns every failure into a refusal (`success: false`, never a throw) and writes a change-log entry; when that entry cannot be stored the answer says so (and `outcome.logError` carries the reason) instead of the line vanishing |
| `defineTool`, `makeRegistry` | make your own tools with the same contract and the same refusals |
| `FilmStore` | the storage port: `read`, `write(next, expectedVersion)`, `watch`, `appendLog`, `readLog`, `reset`, `exists` |
| `MemoryStore` | the smallest implementation of the port, in memory |
| `@masia-media-lab/studio-tools/json-file-store` | `JsonFileStore`: a JSON file, a lock file that names its owner (`pid`, host, token): a lock is taken over when that process is gone, a lock whose owner cannot be judged (another machine, a half-written file) when it is 10 s old, a live writer's lock never, and a release deletes only a lock that still carries its own token (a busy answer such as Windows' EPERM / EBUSY / EACCES is waited out, and a lock still busy or undeletable after 4 s throws `StoreBusyError`), a change log beside it (Node only) |
| `@masia-media-lab/studio-tools/diff` | `diffJson`, `formatChange`: the structural diff the change log is made of |
| `@masia-media-lab/studio-tools/keyframe-state` | `segmentState`, `planSegments`, `whyNotRun`, `runStale` and the rest of the keyframes contract's pure functions, with no node module, so an editor in a browser says a segment's state with the tools' own code |

## The tools

<!-- tools-table -->
54 tools, in the order of `REGISTRY`: 8 read the film, 46 can change it. Made from
`src/registry.ts` by `pnpm --filter @masia-media-lab/studio-tools readme`; `test/readme.test.ts` fails when this table and
the registry differ.

| Tool | Reads or writes | What it does |
|---|---|---|
| `studio_scenes_get` | read | Lists the film's scenes in order with their timing and, when asked, each scene's sentences, layers and character. |
| `studio_scene_add` | write | Adds an empty scene of a given length at the start, at the end or after a named scene. |
| `studio_scene_set` | write | Changes one scene's title, length, pause after it or transition into it. |
| `studio_scene_park` | write | Hides a scene from playback without deleting it, or brings a hidden scene back. |
| `studio_scenes_order` | write | Puts all the scenes in a new order, given as the full list of their ids. |
| `studio_scene_split` | write | Cuts one scene in two just before a chosen sentence of the narration, after showing where the cut falls. |
| `studio_scenes_renumber` | write | Renames the scenes s01, s02 and so on in their current order, after showing the old and new names. |
| `studio_scenes_relay` | write | Moves every scene after a given one later or earlier by lengthening or shortening that scene's pause, after showing which scenes move. |
| `studio_frame_place` | write | Puts a picture or a video clip on a scene's timeline. |
| `studio_frame_shelve` | write | Takes a picture off a scene's timeline and keeps it on the scene's shelf for later. |
| `studio_frame_restore` | write | Puts a picture from a scene's shelf back on its timeline. |
| `studio_frame_retime` | write | Changes how fast a video clip in a scene plays, or makes it end with the narration. |
| `studio_frame_scene_read` | read | Reads everything about one scene: camera moves, layers, narration, attached files and the settings its engines take. |
| `studio_frame_scene_set` | write | Replaces all of a scene's camera moves with a new list. |
| `studio_camera_keys_set` | write | Changes, adds or removes single camera positions of a scene. |
| `studio_layer_set` | write | Changes one layer of a scene: when it shows, its depth, opacity and fit, or its text. |
| `studio_layer_add` | write | Adds a picture, video, text or generated layer to a scene. |
| `studio_layer_remove` | write | Deletes one layer from a scene. |
| `studio_engine_params_set` | write | Changes the settings of a generated layer, such as the 3D island or city, checked against what that engine accepts. |
| `studio_sentence_set` | write | Changes the text or the timing of one sentence of the narration. |
| `studio_artifacts_get` | read | Lists the files attached to a scene and what uses each of them. |
| `studio_artifact_attach` | write | Attaches a file (a 3D model, texture, picture, video, sound or data) to a scene so that its layers can use it. |
| `studio_artifact_detach` | write | Takes a file off a scene, refused while anything still uses it. |
| `studio_masia_attach` | write | Puts the narrator character on a scene. |
| `studio_masia_span` | write | Changes when the narrator character is on screen in a scene. |
| `studio_masia_porthole` | write | Turns the round window frame around the narrator character on or off in a scene. |
| `studio_bed_set` | write | Sets or removes the film's background music, its volume and its fades. |
| `studio_city_flight_set` | write | Changes the camera flight of a 3D city layer: its seed, its length and which stretch of it the scene shows. |
| `studio_flight_get` | read | Reads the camera path of a 3D island or city layer as keys, with named points to aim at and the lowest the camera comes. |
| `studio_flight_keys_set` | write | Replaces or patches the camera path keys of a 3D island or city layer, refusing a path that runs backwards in time or into the ground. |
| `studio_flight_reset` | write | Takes the camera path off a 3D island or city layer: it flies its engine's own flight again. |
| `studio_scene_render` | write | Renders one scene (by default its parked 3D engine layers alone) to a video and adds it to the scene as a parked video layer. |
| `studio_viewer_set` | write | Gives a layer a viewer of its own: a published page, a folder of the film's, or a Blender scene with a camera path. |
| `studio_viewer_clear` | write | Takes a layer's own viewer away (and the camera path artifact it brought, when nothing else names it). |
| `studio_audio_get` | read | Reads the film's sound in one language (voice, effects, clip sound and music) and which sentences lack a recording that fits. |
| `studio_voice_take_add` | write | Adds a recorded reading of a sentence, or of a whole scene, in one language. |
| `studio_voice_take_pick` | write | Chooses which recorded reading of a sentence or a scene plays. |
| `studio_voice_take_remove` | write | Removes a recorded reading of a sentence or a scene. |
| `studio_sfx_add` | write | Adds a sound effect to a scene, at a time or on an event of an animated layer. |
| `studio_sfx_set` | write | Changes the time, volume, length or file of a sound effect. |
| `studio_sfx_remove` | write | Removes a sound effect from a scene. |
| `studio_mix_set` | write | Sets how far the music dips under the voice, or the volume of a video clip's own sound. |
| `studio_neural_attach` | write | Starts a video model pass on a scene, guided by depth or edge frames rendered from the scene. |
| `studio_neural_run_add` | write | Records one run of the video model on a scene, with the scores of the checks it went through. |
| `studio_neural_pick` | write | Chooses which run of the video model a scene shows, as a video layer. |
| `studio_neural_get` | read | Reads the video model passes, their runs and scores, and whether the guide frames are out of date. |
| `studio_keyframe_add` | write | Adds a fixed picture at a moment of a scene that a generated clip has to pass through. |
| `studio_keyframe_propose` | write | Adds candidate pictures for a keyframe, each with its shape score. |
| `studio_keyframe_approve` | write | Approves one candidate picture of a keyframe. |
| `studio_segment_run` | write | Records a generated clip between two approved keyframes, and picks it when its checks pass. |
| `studio_keyframes_get` | read | Reads a scene's keyframes, their candidates and the state of each clip between them. |
| `studio_steer_step` | write | Records the trial clips of one short step of a scene's clip, and lets the checks lock the best one. |
| `studio_steer_pick` | write | Picks a step's trial clip by hand instead of the checks' choice. |
| `studio_steer_get` | read | Reads a scene's clip made step by step: each step, its trials and whether it is locked. |
<!-- /tools-table -->

How the groups behave:

`studio_city_flight_set` is new in this repository (the production tools have no city layer) and is the tool for the 3D city layer (a `city` generator): seed, `fromS` (the flight second the layer starts at, from 0 up to `flightS`), `flightS` and the four timings of the fly-out. The published tools describe and check the layer; drawing it takes the unpublished `player/` and `city/` packages of the source repository. It previews first and applies with the preview's `planHash`, like `studio_frame_retime`. The preview and the applied answer both carry a `flight` object: the numbers after the change, where the layer's window ends in the flight (`toS`) and how long it holds the last view (`holdsLastViewS`). A layer that is not a city layer is refused `NOT_CITY`; a flight whose timings take more than half of it, and a `fromS` past the end of the flight, are `LAYER_ILLEGAL`; a negative `fromS` is `BAD_ARGS` that names `fromS`. One layer is one flight: after a scene split each half is its own layer, and a flight change made to one half moves the seam (the other half keeps flying the old flight). A city layer is added like any other layer, with `studio_layer_add`.

`src/flight.ts` holds four tools for the camera path of a 3D layer and for a single-scene render, in `REGISTRY` and exported as `FLIGHT_TOOLS`. A camera path is flight keys (`FlightKeysSchema` in the spec package, `spec/src/flight-path.ts`): `{ at, eye, look, fovDeg?, ease? }` in metres and path seconds, Hermite between the keys. It lives in the film as a `data` artifact of the scene (`path-<layer>`, the JSON in its `src` as a `data:` URL) that the layer's `path` param names; the op is `flightPathSet`. `studio_flight_get` (read) lists the keys a layer flies: its path, or, without one, its engine's own flight read as keys, with named points of the world (`marks`, each with the key nearest it), notes on what the world has, and the lowest clearance. `studio_flight_keys_set` replaces the keys or patches them (`move` by index with `at`, `eye`, `look`, `shiftEye`, `shiftLook`, `fovDeg`, `ease`; `remove` by index; `add`, placed by its second); times must rise (`BAD_KEYS`) and a path that comes closer than the engine's floor is refused `PATH_TOO_LOW` (the island: 60 m above the highest ground within 60 m of the eye, or the sea; the city: 10 m from any surface). `studio_flight_reset` takes the path off. Both writes preview first and apply with the preview's `planHash`. `studio_scene_render` renders one scene (by default its parked engine layers alone) to `renders/` in the film's folder and adds the video as a NEW parked video layer plus a video artifact (`sceneRenderAdd`); nothing the scene plays changes. The tools know no engine: a process registers each engine's `FlightWorld` (`registerFlightWorld`: its own flight as keys, the clearance check, the marks) and a `SceneRenderer` (`registerSceneRenderer`); the editor registers the island, the city and the film export. Without them a path is still read and reset, a write is refused `ENGINE_MISSING` and a render `RENDER_MISSING`.

The scene edits, one field or one param at a time, all preview first and write with the preview's `planHash`:

| Tool | What it changes |
|---|---|
| `studio_layer_set` | one layer: `startMs`, `endMs`, `z`, `opacity`, `blend`, `fit`, `parked` (kept, not drawn or heard); `rate` and `inMs` of a video layer; `text` per language and `style` of a text layer |
| `studio_layer_add` / `studio_layer_remove` | add a layer of any kind (an image or video `src` may be the id of an artifact of the scene), or delete one |
| `studio_engine_params_set` | patch the params of a procedural layer; `null` puts a param back to its default. The engine's params schema (`registerEngineParams` in the spec package) checks names, types, ranges and the artifacts a param names; an engine without a schema takes scalars unchecked and the answer says so (`checkedBy: "nothing"`) |
| `studio_camera_keys_set` | change, add or remove camera keys, each named by its time |
| `studio_sentence_set` | one narration sentence: text per language, start, end |
| `studio_artifact_attach` / `studio_artifact_detach` | the files of a scene (`model`, `texture`, `sprite-pack`, `image`, `video`, `audio`, `data`, `engine`); a detach is refused `ARTIFACT_IN_USE` while a layer or a neural pass names it |
| `studio_artifacts_get` (read) | the artifacts with the layers that use each, the artifact ids every layer names, the params schema of the scene's engines |

`studio_frame_scene_read` hands a model the same: camera, layers, sentences, artifacts and engine schemas of one scene.

`src/sound.ts` holds eight tools for the film's sound, in `REGISTRY` and exported as `SOUND_TOOLS`. The writes preview first and apply with the preview's `planHash`.
- `studio_audio_get` (read) returns the spec package's `audioTimeline` for one language (four tracks of clips in film ms: voice, sfx, footage, bed, with the bed's gain envelope and duck windows) and per sentence its takes and state: `ok`, `missing`, `stale` (the text changed after the take was read), `too-long`, and the scenes voiced by a take of the whole scene.
- `studio_voice_take_add` / `studio_voice_take_pick` / `studio_voice_take_remove`: the takes of a sentence per language. A take is an `audio` artifact of the scene (a `src` is attached as one) with its length and who made it; it keeps the hash of the text it read. Removing the picked take picks the newest remaining one. Without `sentence` the take is the whole scene's (one file for every sentence, with `speechStartMs`, `atMs` and `marks`); while a scene has one in a language it plays instead of the sentence takes there (`spec/README.md`, "Scene takes").
- `studio_sfx_add` / `studio_sfx_set` / `studio_sfx_remove`: the sound effects of a scene, at a scene time or on a named event of an engine layer (`anchor`). A `src` path that is not in the film file's folder is refused (`FILE_MISSING`) before any preview; a URL is not checked.
- `studio_mix_set`: the bed's duck under the voice (`duck`, or `null`), or the gain and mute of a video layer's own sound. One of the two per call; both at once is `BAD_ARGS`.

`src/neural.ts` holds four tools for a scene's neural pass ([`neural/`](../neural/README.md#a-pass-over-any-engines-pack)), in `REGISTRY` and exported as `NEURAL_TOOLS`.
- `studio_neural_attach` starts a pass on a scene over a control pack. The pack is given as the id of one of the scene's `artifacts`, or as a whole artifact, which is then added. An optional `packRendered: { paramsHash, draftVersion? }` says which params of the scene the pack was rendered from, so an editor can tell when the pack is out of date.
- `studio_neural_run_add` adds one run's record. The record's shape status must agree with its frames under the bar. An optional `control` says what steered the run: `depth`, `edges`, `masks`, `none` (the uncontrolled half of a pair to compare) or another name.
- `studio_neural_pick` makes a run the pass's `pick` and a video layer of the scene, `neural-<pass>` over the whole scene unless told otherwise. Picking again points that layer at the new run. A run that failed the shape gate is refused unless `acceptFailed: true`.
- `studio_neural_get` reads the passes, `control` and `packRendered` included. Each scene carries `paramsHash`, the hash of its engine params now (`sceneParamsHash` of the spec package), and each pass with `packRendered` carries `stale`: true when the pack was rendered from other params.

The three writes preview first and apply with the preview's `planHash`. A pass and its runs are the film schema's `Scene.neural` (`NeuralPassSchema` in the spec package); a run's record must also pass `neuralRunProblems`, the rule `validate` applies to a whole film. The neural package re-exports the same types, and `test/tools.neural.test.ts` fails to compile if they drift apart.

`src/keyframes.ts` holds five tools for a scene's keyframes ([`neural/KEYFRAMES.md`](../neural/KEYFRAMES.md)), in `REGISTRY` and exported as `KEYFRAME_TOOLS`: `studio_keyframe_add`, `studio_keyframe_propose` (a candidate picture with its shape numbers), `studio_keyframe_approve`, `studio_segment_run` (one run of the clip between two keyframes) and `studio_keyframes_get` (read, with each segment's state: waiting, ready, unpicked, current, failed or stale). The writes preview first and apply with the preview's `planHash`. The keyframes are the film schema's `Scene.keyframes` (`KeyframeTrackSchema` in the spec package); `validate` checks that the control pack is an artifact of the scene and that an approval names one of the keyframe's candidates by its sha256. `studio_frame_scene_read` returns them with the rest of the scene.

`src/steer.ts` holds three tools for a scene's clip steered a few frames at a time ([`neural/STEER.md`](../neural/STEER.md)), in `REGISTRY` and exported as `STEER_TOOLS`: `studio_steer_step` (the trials of one step as `steer step --json` prints them; the gates lock the best trial that clears the track's floor), `studio_steer_pick` (a person's pick over the gates; the answer names the steps that went stale) and `studio_steer_get` (read, with each step's state: waiting, ready, open, locked or stale, and why). The two writes preview first and apply with the preview's `planHash`. The scene keeps the track as `steer`, beside the fields the film schema knows; a trial's gate numbers are the schema's.

Every write is conditional: `write(next, expectedVersion)` stores the film only if it is still at that version and throws
`StaleDraftError` otherwise, so two writers cannot overwrite each other. A database adapter implements `FilmStore` and runs
the same tools; `tools/test/film-store.test.ts` is the contract it has to keep.

The tools are the ones described in [`editor/`](../editor/), and the packages are versioned with
[changesets](../docs/releasing.md).

## Not done / known gaps

- No npm release yet: use the package from a clone until the one-time setup in [`docs/releasing.md`](../docs/releasing.md)
  is done. Until 1.0 any minor release may change an op or a tool, so pin exact versions.
- The tools edit one film through one `FilmStore` at a time. There is no undo: the change log records what happened, it
  does not revert it. Calls are meant to run one at a time; two concurrent writers are refused by the version check
  rather than merged.
- `studio_city_flight_set` and the scene edits (layers, engine params, camera keys, sentences, artifacts) are new here
  and have no production counterpart, so they have not been used on a real film at the scale the ported ops have.
- The tools describe and check a `city` or engine layer; drawing it takes the `player/` and the engine's package, which
  are not published to npm.
- A database-backed `FilmStore` is a port with a contract test (`tools/test/film-store.test.ts`) and no implementation
  here.
