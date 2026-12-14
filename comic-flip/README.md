# comic-flip: comic panels that turn over piece by piece, on the words of the narration

The engine of scene 10 of the film ("How I help", 3:16.7 to 3:41.6 of the 268.5 s English cut). A comic page of seven panels
sits around Masia's box; each panel turns into its "after" picture in a wave of pieces that starts at Masia, and the wave of a
panel starts on the word of the narration that names it. The pieces are level-1 Gosper islands (seven hexagons, an 18-edge
outline) on one tiling for the whole frame, centred on Masia's box.

## Viewer

`pnpm --filter @masia-media-lab/comic-flip dev` → http://127.0.0.1:5190/viewer/ (port 5190; `--port` to change it).

![The viewer at 12.3 s](media/shot-viewer.jpg)

The viewer at 12.3 s: s4 and s7 have landed, s1 ("plans", 11.97 s) is in its wave. The list under the frame is the patch of the
layer's `params` the knobs on the right have made, and each panel's word, phase and landed pieces.

![Frame at 9.1 s: panel s4 halfway through its wave](media/shot-wave.jpg)

The frame at 9.1 s of the English narration: the pieces of panel s4 (middle row, left) turn over as cards, nearest to Masia
first; the word is "close" at 8.75 s. The slider moves the time; `wave.ms`, `wave.flipMs`, `wave.anchor` and `wave.order` change
the wave, `lang` swaps the narration and with it every panel's moment.

![The pieces mask](media/shot-pieces.jpg)

The pieces of the seven windows (`pieces` artifact): one colour per piece; a piece whose "after" equals its "before" (fewer than
`diff.frac` of its pixels differ by more than `diff.levels`) is dimmed and never turns. `lattice.sidePx`, `lattice.cx/cy` and
`lattice.mirror` recut it; the viewer's "show pieces mask" box draws it for the current knobs.

![The last frame](media/shot-last.jpg)

The last frame (24.859 s): every panel is its "after". Scene 11 starts from this frame (see `papyrus/`).

## How a frame is made

`src/scene.ts`, a pure function of the params and t (seconds), no clock and no randomness:

1. The page (`page-before`: frames, gutters, Masia's panel) with each panel's `before-sN` pasted into its window.
2. For every enabled panel, its pieces: a piece that has not started is "before", a piece that has landed is `after-sN`, a piece
   in its turn is a card turning about one axis per panel (`flip.axis` "dominant": vertical for panels left and right of Masia,
   horizontal above and below). Its face is "before" until the half turn, its back is "after" lit by `flip.backLight`; the table
   under it is "after" in the card's shadow (`flip.shadowAlpha`); a light rim (`flip.edge*`) runs along its edge.
3. A piece draws only inside its island and its window: frames, neighbours and Masia's panel never change (a test checks every
   third pixel outside the windows on five frames).

The wave of a panel: the delay of a piece is its distance from (`wave.cx`, `wave.cy`), stretched over `wave.ms` between the
nearest and the farthest piece that turns; each piece turns in `wave.flipMs`. `wave.anchor` "start" starts the wave on the
first sound of the word; "end" has the panel finish on it (the wave runs during the word before).

The words come from the word tables (`words-en`, `words-uk`, `words-de`, the published cuts' sidecars, ms from the start of the
scene); a knob names the word (`s4.word.en` = "close"), never a millisecond. A heard word may differ from the wanted one by
`match.maxEdits` edits when it has at least `match.editsFromLen` letters.

## Knobs

`src/params.ts`, `ComicFlipParamsSchema` (zod, strict, flat: every value is a number, a string or a boolean). The defaults are
the film's. An unknown key, an unknown language or a value out of range is refused with the key named.

| Knob | Default | What it moves |
|---|---|---|
| `lang` | the language the film plays in, else `en` | narration: `en`, `uk`, `de`. In a film, a layer without `lang` flips on the words of the voice the film plays (the player hands its language in, `withPlayingLang`); a language without a word table keeps `en` |
| `durMs` | 24860 | scene length; every flip must end inside it |
| `sN.on`, `sN.word.<lang>`, `sN.nth` | on, the film's words, 1 | which panels flip and on which word |
| `sN.before`, `sN.after` | `before-sN`, `after-sN` | artifact ids of the panel's pictures |
| `wave.anchor`, `wave.order` | `start`, `out` | wave on the word or ending on it; nearest first or last |
| `wave.ms`, `wave.flipMs`, `wave.offsetMs` | 600, 260, 0 | wave length, one card's turn, shift |
| `wave.cx`, `wave.cy` | 960, 540 | wave centre, px |
| `lattice.sidePx`, `lattice.cx`, `lattice.cy`, `lattice.mirror` | 110, 960, 540, false | the island tiling |
| `diff.levels`, `diff.frac` | 24, 0.02 | which pieces turn at all |
| `flip.*` | see the schema | the look of a turning card |

The English panels flip on close (8.75 s), chaos, plans, texts, stories, solutions, disaster (15.87 s).

The film itself was made with the Ukrainian narration and `wave.anchor` "end"; the published English cut kept the Ukrainian
timing of the flips, so in it the panels do not turn on the English words. The defaults here bind the flips to the English
words, starting on them.

## Artifacts

`artifacts.json` lists every input as its own file with sha256 and size (paths relative to `spec/examples/lore-12.json`):
`page-before` (1920x1080 PNG), `layout` (panel frames and windows, Masia's box), `before-s1`..`before-s7` and `after-s1`..`after-s7`
(PNG crops of the first and the last frame of the scene), `pieces` (mask), `words-en|uk|de`, the engine, and the source video
by URL. Local media: 6.9 MB.

`pnpm --filter @masia-media-lab/comic-flip prep -- --ffmpeg <ffmpeg> --video <cut-en mp4> --sidecars <dir>` makes them again
from the published cut (`https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4`, scene 10 at 196.700 s, last
frame at 221.533 s). The "after" pictures are frames of the H.264 cut, not the original paintings.

## Tests

`pnpm --filter @masia-media-lab/comic-flip test`: 23 tests. The same t twice gives the same bytes; no piece turns before its
panel's word (in all three languages); outside the windows nothing moves; the last frame is the "after" of every turning piece;
the schema refuses an unknown language and unknown keys; a layer without `lang` takes the playing language; every artifact file
matches its sha256 and size.

`pnpm --filter @masia-media-lab/comic-flip frames -- --ffmpeg <ffmpeg> --out <dir> [--lang uk]` draws a contact sheet of eight
moments.

## Mounting it in a film

Scene s10 of [`spec/examples/lore-12.json`](../spec/examples/lore-12.json) mounts it as one layer with the default knobs; the
scene's 25 artifacts are the 22 that `artifacts.json` lists and the narrator's audio in three languages:

```json
{ "id": "comic-flip", "kind": "procedural", "generator": "comic-flip", "params": {}, "startMs": 0, "endMs": 24860, "z": 0, "opacity": 1 }
```

A procedural layer with generator `comic-flip` and the scene's `artifacts` from `artifacts.json`. The host decodes the images to
RGBA and parses the data files, keyed by artifact id (`ComicFlipInputs`), then calls `comicFlipFrame(inputs, layer.params, t)`
or, for many frames, `prepareComicFlip` once and `renderComicFlip(prep, t)` per frame.

## Not done / known gaps

- **The panel pictures are frames of the H.264 cut**, not the original paintings, so the colours and the grain are the
  cut's.
- **The flips are not the published English cut's.** The film was made on the Ukrainian narration with `wave.anchor`
  "end"; the defaults here bind each wave to its English word and start on it, which lands the panels at other moments.
- The scene's sound is not here, and neither is the live character layer: Masia's box is a still picture.
- `diff.levels` and `diff.frac` decide which pieces turn by comparing pictures, so a panel whose "after" differs only in
  a way those two numbers miss will not turn.
