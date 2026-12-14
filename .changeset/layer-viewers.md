---
'@masia-media-lab/spec': minor
'@masia-media-lab/studio-tools': minor
---

Viewers as data. The spec's `viewers.ts` holds two schemas: `PackageViewerSchema`, what an engine package declares in its own
package.json under `mediaLab.viewer` (a `three` page it builds, or a `blender` package that renders named scenes), read with
`packageViewerOf`; and `LayerViewerSchema`, a layer's own `viewer` (a page by an http(s) `url` or by a `dir` inside the film's
folder, or a Blender `scene` with a camera `path`). Two ops, `layerViewerSet` and `layerViewerClear`, and two tools,
`studio_viewer_set` and `studio_viewer_clear`, 54 in all. Flight keys gain an optional `shiftY` for the whole path, which
`simplifyFlight` keeps when every frame shares it and `sampleFlightKeys` puts back on every frame.
