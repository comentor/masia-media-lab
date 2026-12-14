# The editor's film against the published one

The editor opens the 12-scene lore film ([`spec/examples/lore-12.json`](../spec/examples/lore-12.json)). Before this change its
frames did not look like the published film's. This page says why, what the film is built from now, and what a frame still
misses, scene by scene.

## Why the frames differed

Each scene held the lab's own layers, and they were drawn over the published picture:

| Scene | What was seen | The layer that drew it |
|---|---|---|
| s01 | a second, talking head beside Masia | the scene's `masia` span: the player draws its own stand-in for her, with a mouth that moves while she speaks |
| s02 | fireflies over the road | the `traffic` generator's dots, and a `starfield` |
| s03 | not the film's background, not its content | an opaque `gradient` sky and a `starfield`, then the `sphere` engine on them |
| s04 to s06 | one sphere | the same sky, stars and `sphere` engine, over the cut |
| s07, s12 | a different flight over the island and the city | the `island` and `city` miniatures, over the cut |
| s08 to s11 | the scene's engine over the cut | `pickup`, `comic-flip`, `papyrus` |
| all | no music | the film had no `bed` |

## What the film is made of now

[`spec/scripts/import-published.mjs`](../spec/scripts/import-published.mjs) reads the published film's public shots document
(`https://media.masia.to/landing-video/story/shots.v63.json`). For each scene it writes the layers the film draws as ordinary
FilmSpec layers on the English cut's clock: the painted canvas with its camera as keys, the depth of each layer, where it is
placed, its paths, fades and page states, and the clips with their rates. The files they use become artifacts, among them
Masia's lip timing for each voice. The output is [`spec/scripts/lore-12-published.json`](../spec/scripts/lore-12-published.json).
[`spec/scripts/build-lore-12.mjs`](../spec/scripts/build-lore-12.mjs) puts these layers in each scene as the ones that play.
The lab's engine and the still go beside them, **parked**: kept with their params and artifacts, not drawn. Select one in the
Layers tab and press Turn on to draw it. In footage mode the editor parks the published cut on top as well, so it can be
turned on to compare.

The film's sound comes from public files: the music bed `landing-audio/fx/story-bed.v21.mp3` (270.159 s, sha256 `635d298f…`,
-0.92 dB) and the effects of s04, s05 and s11, each with its peaks in `examples/lore-film/media/peaks/`. None of the published
clips has a sound stream, so the Footage track lists them muted.

### Masia, the highway and the sphere

Three things the film shows were wrong in the editor after the first import, and are layers now:

- **Masia was missing.** The importer recorded her live spans only as a gap and her lip timings as data
  (`import-published.mjs`, the `page.live` lines), so nothing drew her in s01, s05, s06, s09, s10 and s11. Each scene where the
  film draws her live now has a `masia` layer: the published cut, at the scene's page time, seen through a soft disc
  (`mask.circle`) around her seat that reaches the glyph's corners or the sphere's rim and then fades. Her face, lips and moods
  are the film's own, because they are its pixels. It is the last layer that plays, so it is on top, as in the film. Select it
  in the Layers tab or click its artifact ("Masia: the published cut"): the artifact opens the cut's clip and selects her
  layer before the parked cut that draws the same file (`editor/test/masia.page.test.ts`). The editor treats it as a window, not as the scene's
  footage: it is not the scene's sound, it does not make the page offer a Quality setting, and offline it stays a window rather
  than becoming the scene's still.
- **The highway (s02) was a plain schedule.** The importer drove the ships down their lanes at fixed rates, with no paint on
  the road, no Masia and no take-off. [`spec/src/highway.ts`](../spec/src/highway.ts) is now the film's left-turn jam as
  plain functions of time: the road's perspective, the stop line and the lane arrows, 59 oncoming ships, the queue that creeps
  towards the stop line twice (from 4.05 s and from 8.64 s), Masia arriving in the left lane (2.8 s), her take-off (11.43 s), the arc into
  the sky and the twinkle where she vanishes (13.45 s), and the queue moving on (14.40 s). The importer samples every ball from
  it at 30 Hz into placed picture layers, stacked in one order worked out from where they overlap (the nearer one on top), and
  adds two `highway` generator layers: `marks` (the paint) and `bolt` (the flight's light). Against positions measured on the
  film, Masia's centre is within 0.006 of the frame at 3.5 s and 8 s, and the head of her trail within 0.012 at 12 s
  ([`spec/test/highway.test.ts`](../spec/test/highway.test.ts)).
- **The big sphere of s04 was see-through.** The film draws the model clip with alpha from its luma and through its mask, so
  the body is solid where the mask is white and only the glow outside it is cut by brightness. The importer turned "alpha from
  luma" into a `screen` blend and dropped the mask, so the dark parts of the sphere let the stars through. Layers now have
  `key: 'luma'` and `mask` ([`spec/`](../spec/README.md)), the player cuts a picture out by both (the larger visibility wins,
  [`player/src/render/cutout.ts`](../player/src/render/cutout.ts)), and the importer keeps both. The same holds for the page
  flips of s01, the galaxy, pulsar and approach of s03 and the world of s06. The luma takes the place of a picture's own
  alpha, as in the film: the pulsar is a picture with alpha whose glow fades out at its edge, and the film draws that edge as
  solid as it is bright.

The Artifacts tab lists the full set. Click an artifact to open it: a picture, a clip, a sound, the JSON of a data file, or the
path of a source file. The click also selects the layer that uses it. The scenes with an `island`, `city`, `sphere` or `pickup`
engine offer that package's 3D viewer. `pnpm dev` serves the viewer at `/viewers/<package>/` and builds it on the first request.
The island and city viewers are also published at
[comentor.github.io/masia-media-lab](https://comentor.github.io/masia-media-lab/).

## What a frame still misses

Each line below is the converter's own record (`gaps` per scene in `lore-12-published.json`). The verdicts come from
"film | editor" sheets made by [`editor/scripts/parity-sheet.ts`](../editor/scripts/parity-sheet.ts): the published cut and the
editor's stage at the same scene times, 3 to 8 moments a scene (8 for s01, s02 and s04), before this change and after it. The
captions on the editor's side are the editor's own overlay, not part of the film.

| Scene | Verdict | What is missing |
|---|---|---|
| s01 | matches: Masia's glyph in the opening, the page flips solid | Masia is the cut seen through a disc, so what the cut shows behind her inside the disc's soft edge comes with her. The stars do not twinkle. No grain, no light motes, no camera drift. The veil does not breathe |
| s02 | matches: the stop line, the arrows, the jam, Masia's ball, her take-off and the trail | the balls are not shaded (the film draws a shadow under the others, a brake glow, a slight motion blur at speed, her settle squash and the queue's shrug) and keep one stacking order each (the film re-sorts them by depth every frame); the paint is clean (the film wears and softens it). Twinkle, grain, motes, drift |
| s03 | matches, the pulsar solid | twinkle, grain, motes (the soft warm discs around the pulsar), drift |
| s04 | matches: the big sphere is opaque | twinkle, grain, motes, drift |
| s05 | matches: Masia in the sphere's porthole from 12.87 s | grain; Masia is the cut through a disc |
| s06 | matches: Masia in the porthole throughout | grain; Masia is the cut through a disc |
| s07 | matches: the published flight over the island | nothing recorded |
| s08 | matches | nothing recorded |
| s09 | matches: Masia in the centre panel from 11.2 s | Masia is the cut through a disc |
| s10 | matches: Masia in the centre panel | Masia is the cut through a disc |
| s11 | matches: Masia until 6.86 s | Masia is the cut through a disc |
| s12 | matches: the published flight over the city | nothing recorded |

**The neural passes are not on the scenes.** The bench's runs over the island and the city ([`neural/bench/`](../neural/bench/))
kept their numbers and contact sheets in this repository. Their output clips were never published, and this change uploads
nothing, so no run can be a layer to turn on.
