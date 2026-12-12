---
'@masia-media-lab/spec': patch
'@masia-media-lab/studio-tools': patch
---

Failure-path fixes. `sceneAdd` and `studio_scene_add` refuse an explicit scene id the schema would not accept (letters,
digits and `. _ : -`, up to 64 characters) instead of writing a spec that fails its own validation.
