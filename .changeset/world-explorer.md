---
'@masia-media-lab/spec': minor
---

The World explorer's side of the spec. `saveViewToScene` posts a recording through `studio_viewer_set` (preview, then apply): flight
keys in the film world's km become the camera path of a layer's own Blender viewer, where `saveFlightToScene` sets an engine layer's
path in the engine's metres. A `three` page viewer may list `explores`, the pages that fly a Blender scene's world by scene id, and
`flySaveTarget` accepts any page of a viewer (`/viewers/<id>/<page>.html`). `FlyRig` turns with the arrow keys while they are held
(`FLY_LOOK_CODES`, `turnDegPerS`, default 60 degrees a second).
