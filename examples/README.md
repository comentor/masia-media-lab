# Examples

Two films, both FilmSpec v1 files: the player draws them, the export encodes them, the editor opens them.

| Example | What it is | Length | Media |
|---|---|---|---|
| [`hello-film/`](hello-film/) | A procedural dawn: seeded generators, camera moves, transitions, three captions about the spec. Start here. | 20.5 s | none |
| [`lore-film/`](lore-film/) | The 4.5-minute film these tools were built around: media, a 12-scene harness table, data checks. | 4:28 | 12 stills |

## Open one in the editor

From the repository root, after `pnpm install`. The page is at http://localhost:4310.

```bash
pnpm dev --demo lore-12                  # lore-film: the 12-scene spec, spec/examples/lore-12.json
mkdir -p editor/.work && cp examples/hello-film/hello-film.json editor/.work/hello-film.json
pnpm dev --spec .work/hello-film.json    # hello-film, as a copy so the committed file stays as it is
```

The editor writes each change to the file it opened, with a change log beside it.
