---
'@masia-media-lab/spec': minor
'@masia-media-lab/studio-tools': minor
---

A camera path as data for the `island` and `city` layers. The spec gains `flight-keys.ts` (frames and keys, their zod schemas, a
Hermite sampler and `simplifyFlight` with a stated tolerance), `fly.ts` (a hand-flown camera, a recorder and the save call a viewer
makes, with no DOM in it), a `path` param on the `city` generator, and two ops: `flightPathSet`, which keeps the keys as a `data`
artifact named by the layer's `path`, and `sceneRenderAdd`, which adds a render of a scene as a parked video layer. The tools gain
`studio_flight_get`, `studio_flight_keys_set` (times must rise; the engine's clearance floor is checked before a write),
`studio_flight_reset` and `studio_scene_render`, 52 in all. The flight tools need the engine's world registered
(`registerFlightWorld`) and the render tool a renderer (`registerSceneRenderer`); without one they refuse and say so.
