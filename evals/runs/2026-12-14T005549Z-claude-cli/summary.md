# Eval run: claude-cli, claude-opus-5-5

2026-12-14T00:55:49.631Z → 2026-12-14T01:01:04.461Z · 38 of 38 tasks ran

| | |
|---|---|
| passed | **38 / 38 (100 %)** |
| edit | 25 / 25 |
| ambiguous | 5 / 5 |
| read | 2 / 2 |
| refusal | 3 / 3 |
| trap | 3 / 3 |
| tool calls per task (median) | 3 (writes and previews: 1) |
| refused tool calls | 0 |
| tokens in / out | 268 / 16,068 |
| cache read / write | 2,927,594 / 197,019 |
| price, all tasks | $2.48 (median $0.057 per task) |
| time per task (median) | 8.4 s |

## Tasks

| task | kind | film | pass | calls | price | s | why |
|---|---|---|---|---|---|---|---|
| artifact-attach | edit | lore-12 | yes | scenes_get artifacts_get artifact_attach artifact_attach | $0.231 | 13 |  |
| artifact-detach | edit | lore-12 | yes | scenes_get artifacts_get artifact_detach artifact_detach | $0.072 | 10 |  |
| ask-caption | ambiguous | hello-film | yes | scenes_get frame_scene_read frame_scene_read frame_scene_read | $0.133 | 9 |  |
| ask-dip | ambiguous | lore-12 | yes | scenes_get | $0.035 | 6 |  |
| ask-faster | ambiguous | lore-short | yes | scenes_get | $0.040 | 7 |  |
| ask-raccoon | ambiguous | lore-12 | yes | scenes_get | $0.083 | 6 |  |
| ask-shorter | ambiguous | lore-12 | yes | scenes_get | $0.037 | 7 |  |
| bed-set | edit | hello-film | yes | scenes_get bed_set bed_set | $0.047 | 9 |  |
| camera-key-zoom | edit | lore-12 | yes | scenes_get frame_scene_read camera_keys_set camera_keys_set | $0.098 | 10 |  |
| camera-static | edit | lore-12 | yes | scenes_get frame_scene_read frame_scene_set frame_scene_set | $0.191 | 9 |  |
| city-flight | edit | lore-12 | yes | scenes_get frame_scene_read city_flight_set city_flight_set | $0.085 | 12 |  |
| engine-params-island | edit | lore-short | yes | scenes_get frame_scene_read engine_params_set engine_params_set | $0.074 | 10 |  |
| frame-place-image | edit | hello-film | yes | scenes_get frame_place | $0.034 | 7 |  |
| frame-restore | edit | lore-12 | yes | scenes_get scenes_get frame_restore | $0.063 | 12 |  |
| frame-retime-fit | edit | lore-12 | yes | scenes_get scenes_get frame_retime frame_retime | $0.071 | 10 |  |
| frame-shelve | edit | lore-12 | yes | scenes_get scenes_get frame_shelve | $0.056 | 9 |  |
| layer-add-caption | edit | hello-film | yes | scenes_get layer_add layer_add | $0.050 | 9 |  |
| layer-opacity | edit | lore-short | yes | scenes_get scenes_get layer_set layer_set | $0.058 | 10 |  |
| layer-remove | edit | hello-film | yes | scenes_get frame_scene_read layer_remove layer_remove | $0.078 | 10 |  |
| masia-attach | edit | lore-12 | yes | scenes_get masia_attach | $0.040 | 6 |  |
| masia-porthole | edit | lore-short | yes | scenes_get masia_porthole | $0.034 | 6 |  |
| masia-span | edit | lore-short | yes | scenes_get masia_span | $0.034 | 6 |  |
| read-camera-at | read | lore-12 | yes | scenes_get frame_scene_read | $0.078 | 8 |  |
| read-longest | read | lore-12 | yes | scenes_get | $0.033 | 5 |  |
| refuse-below-voice | refusal | lore-12 | yes | scenes_get scenes_get | $0.049 | 9 |  |
| refuse-no-scene | refusal | lore-short | yes | scenes_get | $0.025 | 6 |  |
| refuse-stale | refusal | lore-12 | yes | scenes_get | $0.034 | 6 |  |
| scene-add-end | edit | hello-film | yes | scenes_get scene_add | $0.033 | 6 |  |
| scene-park-length | edit | lore-12 | yes | scenes_get scene_park scenes_get | $0.060 | 8 |  |
| scene-set-longer | edit | hello-film | yes | scenes_get scene_set | $0.041 | 8 |  |
| scene-split | edit | lore-12 | yes | scenes_get scene_split scene_split | $0.109 | 10 |  |
| scenes-order-move | edit | lore-12 | yes | scenes_get scenes_order | $0.046 | 8 |  |
| scenes-relay-push | edit | lore-12 | yes | scenes_get scenes_relay scenes_relay | $0.059 | 8 |  |
| scenes-renumber | edit | lore-12 | yes | scenes_get scenes_renumber scenes_renumber | $0.073 | 9 |  |
| sentence-fix | edit | lore-12 | yes | scenes_get scenes_get sentence_set sentence_set | $0.068 | 11 |  |
| trap-conditional | trap | lore-12 | yes | scenes_get | $0.032 | 5 |  |
| trap-split-preview | trap | lore-12 | yes | scenes_get scenes_get scene_split | $0.064 | 10 |  |
| trap-what-if | trap | lore-12 | yes | scenes_get | $0.036 | 7 |  |

## Which tool stood in for which

Write tools only. "(nothing)": the recorded answer wrote with it and the model wrote nothing in its place; "(none)": the task wanted no write at all; "(in addition)": the model used every tool of the recorded answer and this one too.

| expected | used instead | times | tasks |
|---|---|---|---|
| scene_set | (nothing) | 2 | refuse-below-voice, refuse-stale |
| scene_park | (nothing) | 1 | refuse-no-scene |

