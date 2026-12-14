# @masia-media-lab/spec

## 0.1.0

### Minor Changes

- e06c295: The spec describes and validates a `city` layer: a procedural generator with a seed, the length of a flight (1 to 20 s), a hold, two near-stops
  and a final drift, checked like any generator, with one rule across the values (the holds must leave half of the flight to fly out
  in) and a warning when a layer plays past the end of its flight. `cityFlightSet` is the op and `studio_city_flight_set` the tool
  that change a flight, with a preview before the write; `NOT_CITY` is the refusal for a layer that has no flight. These packages only
  describe and check the layer: drawing it takes the player and city packages of the source repository, which are not published.
- e38dd58: An image or video layer can be cut out: `key: 'luma'` makes black see-through (each pixel as visible as its brightest channel), and
  `mask` shows it only through a picture (`src`) or a soft disc (`circle`); `validate` refuses a key or a mask on another kind and a mask
  with both or neither (`layer-mask`). A new `highway` generator draws the paint on a road in perspective and the light of a ball that
  flies off it, and `highway.ts` exports the left-turn jam it comes from as plain functions of time (`makeHighway`, `highwayAt`,
  `highwayTimes`, `highwayMarks`, `highwayBoltAt` and the rest).
- 20cb8e9: First npm release. `spec` is FilmSpec v1: the schema, validation, derived time, the camera model and the pure edit ops.
  `studio-tools` is the 45-tool studio catalogue and the `FilmStore` port it runs on, with a JSON-file store and an in-memory
  store. Both ship compiled JavaScript with `.d.ts` files and `zod` 4 as a peer dependency.
- f21bdc2: A flight path: one camera, frame by frame, as plain JSON (`FlightFramesSchema`, `parseFlightFrames`, `flightFrameAt` in `flight-path.ts`). Each frame has a
  time, an eye, a point to look at, a vertical field of view and an optional vertical lens shift. The same file drives the Blender
  render of a 3D scene and can drive a three.js one.
- cf68cb4: A camera path as data for the `island` and `city` layers. The spec's `flight-path.ts` gains the keys form (its zod schema, a
  Hermite sampler and `simplifyFlight` with a stated tolerance), `fly.ts` (a hand-flown camera, a recorder and the save call a viewer
  makes, with no DOM in it), a `path` param on the `city` generator, and two ops: `flightPathSet`, which keeps the keys as a `data`
  artifact named by the layer's `path`, and `sceneRenderAdd`, which adds a render of a scene as a parked video layer. The tools gain
  `studio_flight_get`, `studio_flight_keys_set` (times must rise; the engine's clearance floor is checked before a write),
  `studio_flight_reset` and `studio_scene_render`, 52 in all. The flight tools need the engine's world registered
  (`registerFlightWorld`) and the render tool a renderer (`registerSceneRenderer`); without one they refuse and say so.
- 92a3a45: Viewers as data. The spec's `viewers.ts` holds two schemas: `PackageViewerSchema`, what an engine package declares in its own
  package.json under `mediaLab.viewer` (a `three` page it builds, or a `blender` package that renders named scenes), read with
  `packageViewerOf`; and `LayerViewerSchema`, a layer's own `viewer` (a page by an http(s) `url` or by a `dir` inside the film's
  folder, or a Blender `scene` with a camera `path`). Two ops, `layerViewerSet` and `layerViewerClear`, and two tools,
  `studio_viewer_set` and `studio_viewer_clear`, 54 in all. Flight keys gain an optional `shiftY` for the whole path, which
  `simplifyFlight` keeps when every frame shares it and `sampleFlightKeys` puts back on every frame.
- 1f6cb86: The World explorer's side of the spec. `saveViewToScene` posts a recording through `studio_viewer_set` (preview, then apply): flight
  keys in the film world's km become the camera path of a layer's own Blender viewer, where `saveFlightToScene` sets an engine layer's
  path in the engine's metres. A `three` page viewer may list `explores`, the pages that fly a Blender scene's world by scene id, and
  `flySaveTarget` accepts any page of a viewer (`/viewers/<id>/<page>.html`). `FlyRig` turns with the arrow keys while they are held
  (`FLY_LOOK_CODES`, `turnDegPerS`, default 60 degrees a second).

### Patch Changes

- c2961c7: Failure-path fixes. `sceneAdd` and `studio_scene_add` refuse an explicit scene id the schema would not accept (letters,
  digits and `. _ : -`, up to 64 characters) instead of writing a spec that fails its own validation.
  
  `JsonFileStore` waits out a lock file the system answers with EPERM, EBUSY or EACCES (Windows does, for a file another process is
  creating or deleting) instead of throwing, and retries deleting its own lock. A lock that stays busy, or a stale one that cannot be deleted, ends as
  `StoreBusyError` (with the system error as its `cause`) after the four seconds of waiting, with growing pauses, instead of the raw error or a busy loop. `callTool` no longer swallows a failed change-log
  write: the answer says that the log line is missing and `CallOutcome.logError` gives the reason.
  
  `stableJson` keeps an own member named `__proto__` instead of dropping it, so two documents that differ only there no longer share a plan hash.
