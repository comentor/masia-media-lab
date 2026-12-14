# Examples

Three films, all FilmSpec v1 files: the player draws them, the export encodes them, the editor opens them.

| Example | What it is | Length | Media |
|---|---|---|---|
| [`hello-film/`](hello-film/) | A procedural dawn: seeded generators, camera moves, transitions, three captions about the spec. Start here. | 20.5 s | none |
| [`city-flight/`](city-flight/) | One flight through a seeded 3D city, in two scenes that carry the flight on across the cut: the `city` layer, drawn by the `city/` package. | 12 s | none |
| [`lore-film/`](lore-film/) | The 4.5-minute film these tools were built around: media, a 12-scene harness table, data checks. | 4:28 | 12 stills |

## Open one in the editor

From the repository root, after `pnpm install`. The page is at http://localhost:4310.

```bash
pnpm dev                        # lore-film, the default: the 12-scene spec, playing the published cut
pnpm dev --demo hello-film      # hello-film, with three suggested prompts of its own
cp examples/city-flight/city-flight.json my-flight.json
pnpm dev --demo hello-film --spec "$PWD/my-flight.json"   # a film file of your own: the path must be absolute
```

The editor works on a copy in `editor/.work/<demo>/film.json`, with a change log beside it, so the committed files stay as
they are. A film given with `--spec` is the exception: the editor edits that file itself, which is why the lines above
copy `city-flight.json` first. `pnpm dev` runs inside `editor/`, so a relative path would name a file there, which the editor
would create as a copy of the demo film. city-flight has no demo of its own, so the three suggested prompts under the stage are
hello-film's and do not fit it. Its city layers draw in the preview, loaded from a separate chunk the first time a film needs it;
this was checked on the dev server in the bundled Chromium, not on the built editor page.

## Not done / known gaps

- `hello-film`'s voice is a stock voice of a local speech model, not a performance, and its two effects are generated from a
  seed. It has no video layer, no scene-engine layer and no music bed.
- `city-flight`'s `city` layer flies the 6 s miniature flight with its timings changed: the 40 s zoom-out of the city viewer
  cannot be asked for from a film spec (there is no field for it). Its render ran at about 2.6 frames a second on software GL.
- The render times in the two READMEs are one run each, on one machine. Each example README is held to 25 lines by its test.
