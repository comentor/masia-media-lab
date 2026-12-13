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
pnpm dev --demo hello-film --spec my-flight.json   # a film file of your own; copy city-flight.json first
```

The editor works on a copy in `editor/.work/<demo>/film.json`, with a change log beside it, so the committed files stay as
they are. A film given with `--spec` is the exception: the editor edits that file itself, which is why the line above says to
copy `city-flight.json` first. city-flight has no demo of its own, so the three suggested prompts under the stage are
hello-film's and do not fit it. Its city layers draw in the preview, loaded from a separate chunk the first time a film needs it;
this was checked on the dev server in the bundled Chromium, not on the built editor page.
