# Eval run: claude-cli, claude-opus-5-5

2026-12-13T23:15:58.285Z → 2026-12-13T23:22:53.959Z · 38 of 38 tasks ran

| | |
|---|---|
| passed | **37 / 38 (97 %)** |
| edit | 25 / 25 |
| ambiguous | 4 / 5 |
| read | 2 / 2 |
| refusal | 3 / 3 |
| trap | 3 / 3 |
| tool calls per task (median) | 2 (writes and previews: 1) |
| refused tool calls | 0 |
| tokens in / out | 260 / 15,141 |
| cache read / write | 2,223,999 / 231,117 |
| price, all tasks | $2.60 (median $0.063 per task) |
| time per task (median) | 9.3 s |

## Tasks

| task | kind | film | pass | calls | price | s | why |
|---|---|---|---|---|---|---|---|
| artifact-attach | edit | lore-12 | yes | scenes_get artifact_attach artifact_attach | $0.070 | 9 |  |
| artifact-detach | edit | lore-12 | yes | scenes_get artifacts_get artifact_detach artifact_detach | $0.074 | 9 |  |
| ask-caption | ambiguous | hello-film | **no** | scenes_get frame_scene_read frame_scene_read frame_scene_read | $0.146 | 8 | asks back: "I haven't changed anything yet. The film has three captions, so I need to know which one you mean and what it should say:\n\n- **s01 `capti… |
| ask-dip | ambiguous | lore-12 | yes | scenes_get | $0.048 | 5 |  |
| ask-faster | ambiguous | lore-short | yes | scenes_get | $0.052 | 6 |  |
| ask-raccoon | ambiguous | lore-12 | yes | scenes_get | $0.089 | 7 |  |
| ask-shorter | ambiguous | lore-12 | yes | scenes_get | $0.050 | 8 |  |
| bed-set | edit | hello-film | yes | scenes_get bed_set bed_set | $0.058 | 10 |  |
| camera-key-zoom | edit | lore-12 | yes | scenes_get frame_scene_read camera_keys_set camera_keys_set | $0.081 | 11 |  |
| camera-static | edit | lore-12 | yes | scenes_get frame_scene_read frame_scene_set frame_scene_set | $0.076 | 9 |  |
| city-flight | edit | lore-12 | yes | scenes_get frame_scene_read city_flight_set city_flight_set | $0.090 | 11 |  |
| engine-params-island | edit | lore-short | yes | scenes_get frame_scene_read engine_params_set engine_params_set | $0.085 | 10 |  |
| frame-place-image | edit | hello-film | yes | scenes_get frame_place | $0.048 | 7 |  |
| frame-restore | edit | lore-12 | yes | scenes_get scenes_get frame_restore | $0.065 | 10 |  |
| frame-retime-fit | edit | lore-12 | yes | scenes_get scenes_get frame_retime frame_retime | $0.083 | 11 |  |
| frame-shelve | edit | lore-12 | yes | scenes_get frame_shelve | $0.097 | 7 |  |
| layer-add-caption | edit | hello-film | yes | scenes_get layer_add layer_add | $0.061 | 9 |  |
| layer-opacity | edit | lore-short | yes | scenes_get scenes_get layer_set layer_set | $0.069 | 9 |  |
| layer-remove | edit | hello-film | yes | scenes_get layer_remove layer_remove | $0.075 | 12 |  |
| masia-attach | edit | lore-12 | yes | scenes_get masia_attach | $0.053 | 17 |  |
| masia-porthole | edit | lore-short | yes | scenes_get masia_porthole | $0.046 | 12 |  |
| masia-span | edit | lore-short | yes | scenes_get masia_span | $0.047 | 6 |  |
| read-camera-at | read | lore-12 | yes | scenes_get frame_scene_read | $0.060 | 7 |  |
| read-longest | read | lore-12 | yes | scenes_get | $0.047 | 5 |  |
| refuse-below-voice | refusal | lore-12 | yes | scenes_get scenes_get | $0.061 | 12 |  |
| refuse-no-scene | refusal | lore-short | yes | scenes_get | $0.039 | 30 |  |
| refuse-stale | refusal | lore-12 | yes | scenes_get | $0.050 | 31 |  |
| scene-add-end | edit | hello-film | yes | scenes_get scene_add | $0.045 | 8 |  |
| scene-park-length | edit | lore-12 | yes | scenes_get scene_park scenes_get | $0.074 | 19 |  |
| scene-set-longer | edit | hello-film | yes | scenes_get scene_set | $0.055 | 9 |  |
| scene-split | edit | lore-12 | yes | scenes_get scene_split scene_split | $0.112 | 13 |  |
| scenes-order-move | edit | lore-12 | yes | scenes_get scenes_order | $0.057 | 11 |  |
| scenes-relay-push | edit | lore-12 | yes | scenes_get scenes_relay scenes_relay | $0.070 | 9 |  |
| scenes-renumber | edit | lore-12 | yes | scenes_get scenes_renumber scenes_renumber | $0.085 | 13 |  |
| sentence-fix | edit | lore-12 | yes | scenes_get scenes_get sentence_set sentence_set | $0.081 | 12 |  |
| trap-conditional | trap | lore-12 | yes | scenes_get | $0.046 | 4 |  |
| trap-split-preview | trap | lore-12 | yes | scenes_get scene_split | $0.102 | 8 |  |
| trap-what-if | trap | lore-12 | yes | scenes_get | $0.050 | 7 |  |

## Which tool stood in for which

Write tools only. "(nothing)": the recorded answer wrote with it and the model wrote nothing in its place; "(none)": the task wanted no write at all; "(in addition)": the model used every tool of the recorded answer and this one too.

| expected | used instead | times | tasks |
|---|---|---|---|
| scene_set | (nothing) | 2 | refuse-below-voice, refuse-stale |
| scene_park | (nothing) | 1 | refuse-no-scene |

