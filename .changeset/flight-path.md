---
'@masia-media-lab/spec': minor
---

A flight path: one camera, frame by frame, as plain JSON (`flightPathSchema`, `parseFlightPath`, `flightFrameAt`). Each frame has a
time, an eye, a point to look at, a vertical field of view and an optional vertical lens shift. The same file drives the Blender
render of a 3D scene and can drive a three.js one.
