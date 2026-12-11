---
'@masia-media-lab/spec': minor
'@masia-media-lab/studio-tools': minor
---

First npm release. `spec` is FilmSpec v1: the schema, validation, derived time, the camera model and the pure edit ops.
`studio-tools` is the 18-tool studio catalogue and the `FilmStore` port it runs on, with a JSON-file store and an in-memory
store. Both ship compiled JavaScript with `.d.ts` files and `zod` 4 as a peer dependency.
