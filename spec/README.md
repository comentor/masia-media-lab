# @mml/spec - FilmSpec v1

## Changelog

- **0.1.0 (first push)**: schema (`FilmSpecSchema` + inferred types), `validate`, derived time (`sceneSpans`, `resolveTime`),
  camera model (`sampleCamera`, `layerView`), generator registry, ops `scenesGet` `sceneAdd` `sceneSet` `scenePark` `scenesOrder`.
  Examples: `examples/lore-short.json`. More ops (frames, camera, masia, bed, split, renumber, relay) follow; additive only.

Interim notes for implementers (the full README replaces this):

- Import from `@mml/spec` (TypeScript source, no build step; Node 22.18+ and Vite both load it as is).
- Every op: `op(spec, args, { expectedDraftVersion })` returns `{ ok: true, spec, changes }` or `{ ok: false, code, message, details? }`.
- Times inside a scene are ms from the scene start. Film time is derived: `sceneSpans(spec)`.
- Camera: `sampleCamera(scene.camera, localMs)` then `layerView(state, layer)`.
- `src` is resolved relative to the spec file.
