# Examples

Two films, both FilmSpec v1 files: the player draws them, the export encodes them, the editor opens them.

| Example | What it is | Length | Media |
|---|---|---|---|
| [`hello-film/`](hello-film/) | A procedural dawn: seeded generators, camera moves, transitions, three captions about the spec. Start here. | 20.5 s | none |
| [`lore-film/`](lore-film/) | The 4.5-minute film these tools were built around: media, a 12-scene harness table, data checks. | 4:28 | 12 stills |

## Open one in the editor

From the repository root, after `pnpm install`. The page is at http://localhost:4310.

```bash
pnpm dev                        # lore-film, the default: the 12-scene spec, playing the published cut
pnpm dev --demo hello-film      # hello-film, with three suggested prompts of its own
```

The editor works on a copy in `editor/.work/<demo>/film.json`, with a change log beside it, so the committed files stay as
they are.
