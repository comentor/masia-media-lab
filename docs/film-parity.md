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

The Artifacts tab lists the full set. Click an artifact to open it: a picture, a clip, a sound, the JSON of a data file, or the
path of a source file. The click also selects the layer that uses it. The scenes with an `island`, `city`, `sphere` or `pickup`
engine offer that package's 3D viewer. `pnpm dev` serves the viewer at `/viewers/<package>/` and builds it on the first request.
The island and city viewers are also published at
[comentor.github.io/masia-media-lab](https://comentor.github.io/masia-media-lab/).

## What a frame still misses

Each line below is the converter's own record (`gaps` per scene in `lore-12-published.json`). The verdicts come from one
"film | editor" sheet: three moments of each scene, taken from the published cut and from the editor at the same scene times.

| Scene | Verdict | What is missing |
|---|---|---|
| s01 | matches, apart from Masia | Masia's glyph in the opening (no renderer for her here; her lip timing is listed as data). The page flips are lighter than in the film: they should be cut out by their mask and their luma, but here a `screen` blend removes the black. The stars do not twinkle. No grain, no light motes, no camera drift. The veil does not breathe |
| s02 | the road, the ships and their order match | the lane arrows, the stop line and the left-turn jam with Masia; the ships run on a plain schedule, so they are not where the film has them at a given moment. Twinkle, grain, motes, drift |
| s03 | matches | the galaxy, the pulsar and the approach use `screen` instead of alpha from their luma; twinkle, grain, motes, drift; Masia |
| s04 | matches | the model clip's mask and luma (`screen` instead); twinkle, grain, motes, drift; Masia |
| s05 | matches | Masia in the sphere's porthole; grain |
| s06 | matches | Masia in the porthole; the world clip's mask; grain |
| s07 | matches: the published flight over the island | nothing recorded |
| s08 | matches | nothing recorded |
| s09 | matches; one comic panel changes a little later | Masia |
| s10 | matches, apart from Masia | Masia in the centre panel (a galaxy shows there instead) |
| s11 | matches | Masia |
| s12 | matches: the published flight over the city | nothing recorded |

**The neural passes are not on the scenes.** The bench's runs over the island and the city ([`neural/bench/`](../neural/bench/))
kept their numbers and contact sheets in this repository. Their output clips were never published, and this change uploads
nothing, so no run can be a layer to turn on.
