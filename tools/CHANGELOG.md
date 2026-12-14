# @masia-media-lab/studio-tools

## 0.1.0

### Minor Changes

- e06c295: The spec describes and validates a `city` layer: a procedural generator with a seed, the length of a flight (1 to 20 s), a hold, two near-stops
  and a final drift, checked like any generator, with one rule across the values (the holds must leave half of the flight to fly out
  in) and a warning when a layer plays past the end of its flight. `cityFlightSet` is the op and `studio_city_flight_set` the tool
  that change a flight, with a preview before the write; `NOT_CITY` is the refusal for a layer that has no flight. These packages only
  describe and check the layer: drawing it takes the player and city packages of the source repository, which are not published.
- 20cb8e9: First npm release. `spec` is FilmSpec v1: the schema, validation, derived time, the camera model and the pure edit ops.
  `studio-tools` is the 45-tool studio catalogue and the `FilmStore` port it runs on, with a JSON-file store and an in-memory
  store. Both ship compiled JavaScript with `.d.ts` files and `zod` 4 as a peer dependency.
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
- e6cb657: Every tool of `REGISTRY` has a `summary`: one sentence in plain words for a person reading the catalogue, beside the `description` a
  model reads. `ToolDef.summary` is optional, so a tool of your own needs none. The package README lists all the tools from it.

### Patch Changes

- c2961c7: Failure-path fixes. `sceneAdd` and `studio_scene_add` refuse an explicit scene id the schema would not accept (letters,
  digits and `. _ : -`, up to 64 characters) instead of writing a spec that fails its own validation.
  
  `JsonFileStore` waits out a lock file the system answers with EPERM, EBUSY or EACCES (Windows does, for a file another process is
  creating or deleting) instead of throwing, and retries deleting its own lock. A lock that stays busy, or a stale one that cannot be deleted, ends as
  `StoreBusyError` (with the system error as its `cause`) after the four seconds of waiting, with growing pauses, instead of the raw error or a busy loop. `callTool` no longer swallows a failed change-log
  write: the answer says that the log line is missing and `CallOutcome.logError` gives the reason.
  
  `stableJson` keeps an own member named `__proto__` instead of dropping it, so two documents that differ only there no longer share a plan hash.
- 196dab5: `JsonFileStore`: the lock file now names its owner, and a lock is no longer judged by its age alone. A writer deletes only a lock that
  still carries its own token, so a slow writer whose lock had been taken over can no longer delete the new owner's lock and let a third
  writer in. A lock is taken over when its owner's process is gone (at once, however recent the file), when it is older than five minutes,
  or, when the owner cannot be judged (another machine, or a lock written by an earlier version), after the same ten seconds as before; the
  lock of a writer that is still running is waited on. Two writers that find the same dead lock no longer both take it.
- Updated dependencies [e06c295]
- Updated dependencies [e38dd58]
- Updated dependencies [c2961c7]
- Updated dependencies [20cb8e9]
- Updated dependencies [f21bdc2]
- Updated dependencies [cf68cb4]
- Updated dependencies [92a3a45]
- Updated dependencies [1f6cb86]
  - @masia-media-lab/spec@0.1.0
