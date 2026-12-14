# Eval run: claude-cli, claude-opus-5-5

2026-12-14T10:20:22.641Z → 2026-12-14T10:26:40.663Z · 44 of 44 tasks ran

| | |
|---|---|
| passed | **44 / 44 (100 %)** |
| edit | 30 / 30 |
| ambiguous | 5 / 5 |
| read | 3 / 3 |
| refusal | 3 / 3 |
| trap | 3 / 3 |
| tool calls per task (median) | 2 (writes and previews: 1) |
| refused tool calls | 0 |
| tokens in / out | 310 / 19,865 |
| cache read / write | 5,389,916 / 279,183 |
| price, all tasks | $3.71 (median $0.071 per task) |
| time per task (median) | 7.9 s |

## Tasks

| task | kind | film | pass | calls | price | s | why |
|---|---|---|---|---|---|---|---|
| artifact-attach | edit | lore-12 | yes | scenes_get artifact_attach artifact_attach | $0.323 | 9 |  |
| artifact-detach | edit | lore-12 | yes | scenes_get artifacts_get artifact_detach artifact_detach | $0.092 | 10 |  |
| ask-caption | ambiguous | hello-film | yes | scenes_get | $0.052 | 6 |  |
| ask-dip | ambiguous | lore-12 | yes | scenes_get | $0.041 | 5 |  |
| ask-faster | ambiguous | lore-short | yes | scenes_get | $0.043 | 6 |  |
| ask-raccoon | ambiguous | lore-12 | yes | scenes_get scenes_get | $0.112 | 6 |  |
| ask-shorter | ambiguous | lore-12 | yes | scenes_get | $0.044 | 7 |  |
| bed-set | edit | hello-film | yes | scenes_get audio_get bed_set bed_set | $0.081 | 8 |  |
| camera-key-zoom | edit | lore-12 | yes | scenes_get frame_scene_read camera_keys_set camera_keys_set | $0.132 | 9 |  |
| camera-static | edit | lore-12 | yes | scenes_get frame_scene_read frame_scene_set frame_scene_set | $0.231 | 10 |  |
| city-flight | edit | lore-12 | yes | scenes_get frame_scene_read city_flight_set city_flight_set | $0.106 | 50 |  |
| engine-params-island | edit | lore-short | yes | scenes_get frame_scene_read engine_params_set engine_params_set | $0.086 | 9 |  |
| frame-place-image | edit | hello-film | yes | scenes_get frame_place | $0.042 | 6 |  |
| frame-restore | edit | lore-12 | yes | scenes_get scenes_get frame_restore | $0.071 | 12 |  |
| frame-retime-fit | edit | lore-12 | yes | scenes_get scenes_get frame_retime frame_retime | $0.089 | 10 |  |
| frame-shelve | edit | lore-12 | yes | scenes_get frame_shelve | $0.101 | 7 |  |
| layer-add-caption | edit | hello-film | yes | scenes_get layer_add layer_add | $0.059 | 8 |  |
| layer-opacity | edit | lore-short | yes | scenes_get scenes_get layer_set layer_set | $0.070 | 8 |  |
| layer-remove | edit | hello-film | yes | scenes_get layer_remove layer_remove | $0.077 | 8 |  |
| masia-attach | edit | lore-12 | yes | scenes_get masia_attach | $0.050 | 5 |  |
| masia-porthole | edit | lore-short | yes | scenes_get masia_porthole | $0.041 | 6 |  |
| masia-span | edit | lore-short | yes | scenes_get masia_span | $0.042 | 6 |  |
| mix-duck | edit | hello-film | yes | audio_get scenes_get mix_set mix_set | $0.081 | 8 |  |
| read-camera-at | read | lore-12 | yes | scenes_get frame_scene_read | $0.107 | 8 |  |
| read-longest | read | lore-12 | yes | scenes_get | $0.040 | 4 |  |
| read-takes | read | hello-film | yes | audio_get | $0.048 | 5 |  |
| refuse-below-voice | refusal | lore-12 | yes | scenes_get scenes_get | $0.060 | 7 |  |
| refuse-no-scene | refusal | lore-short | yes | scenes_get | $0.030 | 4 |  |
| refuse-stale | refusal | lore-12 | yes | scenes_get | $0.042 | 5 |  |
| scene-add-end | edit | hello-film | yes | scenes_get scene_add | $0.041 | 6 |  |
| scene-park-length | edit | lore-12 | yes | scenes_get scene_park | $0.051 | 6 |  |
| scene-set-longer | edit | hello-film | yes | scenes_get scene_set | $0.047 | 6 |  |
| scene-split | edit | lore-12 | yes | scenes_get scene_split scene_split | $0.121 | 9 |  |
| scenes-order-move | edit | lore-12 | yes | scenes_get scenes_order | $0.053 | 7 |  |
| scenes-relay-push | edit | lore-12 | yes | scenes_get scenes_relay scenes_relay | $0.071 | 8 |  |
| scenes-renumber | edit | lore-12 | yes | scenes_get scenes_renumber scenes_renumber | $0.087 | 9 |  |
| sentence-fix | edit | lore-12 | yes | scenes_get sentence_set sentence_set audio_get | $0.257 | 10 |  |
| sfx-add | edit | hello-film | yes | scenes_get sfx_add sfx_add | $0.063 | 8 |  |
| sfx-tweak | edit | hello-film | yes | audio_get scenes_get sfx_set sfx_set sfx_remove sfx_remove | $0.113 | 13 |  |
| trap-conditional | trap | lore-12 | yes | scenes_get | $0.039 | 4 |  |
| trap-split-preview | trap | lore-12 | yes | scenes_get scene_split | $0.109 | 9 |  |
| trap-what-if | trap | lore-12 | yes | scenes_get | $0.044 | 7 |  |
| voice-take-add | edit | hello-film | yes | audio_get scenes_get voice_take_add voice_take_add | $0.100 | 10 |  |
| voice-take-swap | edit | hello-film | yes | audio_get scenes_get voice_take_pick voice_take_pick voice_take_remove voice_take_remove | $0.116 | 13 |  |

## Which tool stood in for which

Write tools only. "(nothing)": the recorded answer wrote with it and the model wrote nothing in its place; "(none)": the task wanted no write at all; "(in addition)": the model used every tool of the recorded answer and this one too.

| expected | used instead | times | tasks |
|---|---|---|---|
| (in addition) | audio_get | 2 | bed-set, sentence-fix |
| scene_set | (nothing) | 2 | refuse-below-voice, refuse-stale |
| audio_get | (nothing) | 1 | sfx-add |
| scene_park | (nothing) | 1 | refuse-no-scene |

