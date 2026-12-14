# papyrus: a clear brief written in letter stones on a cosmic sheet

The engine of scene 11 of the film ("The brief", 3:41.56 to 4:08.62 of the 268.5 s English cut). It starts on the last frame of
scene 10 (`comic-flip`), breaks it into Gosper-island pieces that fly off while the night sky sits down piece by piece in its
place, then two rollers open a glowing sheet between them, a glass puzzle settles on it, and twelve-sided stones spin over the
puzzle until each stops on its letter of the phrase ("CLEAR BRIEF", "ЧЬОТКЕ ТЗ", "KLARES BRIEFING"). The last stone sets off a
burst of light ("hallelujah").

## Viewer

`pnpm --filter @masia-media-lab/papyrus dev` → http://127.0.0.1:5191/viewer/ (port 5191; `--port` to change it).

![The viewer at 18 s](media/shot-viewer.jpg)

The viewer at 18 s: the stones spin over the puzzle, each showing whichever face is turned to the camera. The list under the
frame is the patch of the layer's `params` the knobs on the right have made, the phase, and each stone's letter, state and
facing face. The query string opens the page on a moment and a patch (`?t=18000&lang=uk&settle.lastEndMs=24000`); ← and →
step one frame at 25 fps. The page draws with the same `renderPapyrus` as the tests: the canvas bytes equal the node render.

![The Ukrainian phrase at 27.6 s](media/shot-uk.jpg)

The Ukrainian narration near its end (27.6 s of 27.71 s): all eight stones stand on their letters, the rays and the bloom of
the hallelujah have calmed down.

![German: film values and with the settle patch](media/shot-de.jpg)

The last frame of the German narration (25.0 s). Left: the film's settle values, the last two stones still turn when the
scene ends. Right: `settle.startMs` 18800 and `settle.lastEndMs` 23200 (see Timing).

## How a frame is made

`src/scene.ts`, a pure function of the params and t (seconds); no clock, the randomness is a seeded generator. The raster is
plain TypeScript on a `Uint8ClampedArray`, so node and a browser draw the same bytes. `preparePapyrus` (once per params:
tilings, plans, stone layout, glyphs) → `papyrusState` (what moves at t, no pixels) → `renderPapyrus` (the pixels).

Back to front, with the English moments:

1. **The start frame** (`start-frame`) until 0.5 s; frame 0 is comic-flip's last frame byte for byte.
2. **Reassemble**: from 0.5 s the start frame's pieces (`reassemble.sidePx` 110) peel off in a 2.3 s wave and fly 260 to 520
   px, turning; from 1.25 s the pieces of the night `background` land in their places in a 3.2 s wave. A hole shows the
   background faintly (`reassemble.ghostAlpha`) until its piece lands; a landed piece flashes a light rim.
3. **The dandelion's glow** pulses at 5.08 s (`pulse.*`).
4. **Rollers** appear at 7.22 s; two glowing fists come towards each other, bump at 9.08 s and ride the lower ends of the
   rollers outwards while the `sheet` texture opens between them (9.54 s → 10.92 s).
5. **The glass puzzle** on the sheet from 11.05 s: the pieces of a tiling whose cells hold the stones land in a 2.1 s wave,
   with bright seams and lit sockets under the stones.
6. **Stones** appear after 55 % of the puzzle wave, one per letter, laid out on puzzle cells (one row up to
   `stones.maxOneRow` letters, else a row per word). Each is the convex twelve-sided body of the `stone-geometry` GLB, its
   faces shaded flat by one light, with a halo in the stone's own hue and a shadow. Face 0 carries the letter of the phrase,
   the other eleven faces other letters of the language. They spin freely, then stop one by one on face 0 (a cubic ease that
   meets the spin's speed), from 22.0 s; the last stops at 25.4 s.
7. **Hallelujah** when the last stone stops: rays from above, a warm bloom and sparkles, then calm.

Masia is not drawn here: in the film she is the player's own live layer above the scene.

## Knobs

`src/params.ts`, `PapyrusParamsSchema` (zod, strict, flat: every value is a number or a string). The defaults are the film's.
An unknown key, an unknown language or a value out of range is refused with the key named.

| Knob | Default | What it moves |
|---|---|---|
| `lang` | `en` | narration and phrase: `en`, `uk`, `de` |
| `durMs` | 27060 | scene length (English 27060, Ukrainian 27710, German 25001: the word tables' `durMs`) |
| `text.<lang>` | `Clear brief`, `Чьотке ТЗ`, `Klares Briefing` | the phrase; every letter needs a glyph in the atlas |
| `tl.<lang>.pulseMs`, `.bumpMs`, `.spreadFromMs`, `.spreadToMs`, `.puzzleStartMs` | en 5080, 9080, 9540, 10920, 11050; uk and de 5640, 9900, 10140, 12020, 12150 | the moments of the glow, the bump, the sheet and the puzzle |
| `start`, `background`, `sheet`, `glyphs`, `stone`, `words.<lang>` | the artifact ids | which artifacts the scene reads |
| `reassemble.*`, `peel.*`, `land.*` | 110 px tiles; peel 0.5 s + 2.3 s; land 1.25 s + 3.2 s | the break-up of the start frame |
| `pulse.*`, `rollers.*`, `papyrus.*`, `hands.*` | see the schema | glow, rollers, sheet edges and radii, fists |
| `puzzle.waveMs`, `.landMs`, `.glass`, `.seamAlpha` | 2100, 700, 0.09, 0.38 | the glass puzzle |
| `stones.sizeFrac`, `.maxPitchPx`, `.maxOneRow`, `.wordGapSlots`, `.spin` | 0.92, 200, 10, 1, 1 | stone size, layout, spin speed |
| `stones.appearAfterWave`, `.appearMs`, `.appearFromScale` | 0.55, 520, 0.72 | how the stones come in |
| `settle.startMs`, `.everyMs`, `.lastEndMs`, `.durMs`, `.pitch` | 22000, 260, 25400, 1000, -0.12 | when and how the stones stop on their letters |
| `letter.size`, `.fullDeg`, `.goneDeg` | 1.15, 22, 38 | letter size; the face angle at which it is full and gone |
| `light.*` | hue 160 over 220°, body `#24262e` | stone hues, body colour, light direction |
| `hallelujah.*` | rise 700, peak 500, calm 1200 ms; 9 rays; 120 sparkles | the burst |

## Timing

The moments are the film's. Two of them do not sit on the words of the published cuts:

- **English**: the voice runs ahead of the picture. "floof" is at 4.43 s and the glow at 5.08 s; the second "brief" is at 24.29 s
  and the last stone stops at 25.40 s. After it the phrase holds 1.66 s until the scene ends. `tl.en.*` and `settle.lastEndMs`
  bind them to the words; the tests do not check word timing.
- **German**: the cut is 25.001 s long, shorter than the film's settle (last stone at 25.4 s), so with the defaults the phrase
  never completes (left half of the still above). `settle.startMs: 18800, settle.lastEndMs: 23200` stops the last stone 1.8 s
  before the end, keeping the 260 ms step between the fourteen stones; the second "Briefing" is at 21.44 s.

## Artifacts

`artifacts.json` lists every input as its own file with sha256 and size (paths relative to `spec/examples/lore-12.json`):
`start-frame` (comic-flip's last frame, 1920x1080 PNG), `background` (night sky with Earth and the dandelion, from the public
`https://media.masia.to/universe/l1/manifest.json`), `sheet` (the open sheet with its torn glowing edges, a frame of the cut),
`glyph-atlas` and `glyphs` (stone letters in Shantell Sans, SIL Open Font License 1.1), `stone-geometry` (the GLB, also at
`https://media.masia.to/universe/gosper/2026-10-19/teyahedron12-lo.glb`), `texts` (narration and phrase per language),
`words-en|uk|de` (word tables of the published cuts' page 11), the engine, and the source video by URL. Local media: 4.4 MB.

`pnpm --filter @masia-media-lab/papyrus prep -- --ffmpeg <ffmpeg> --video <cut-en mp4> --sidecars <dir with cut-en|ua|de.json>
--glb <teyahedron12-lo.glb> --font-latin <woff2> --font-cyrillic <woff2>` makes them again (the start frame from
`comic-flip/media`, the sheet from the cut at 232.540 s, scene 11 = 221.560 s to 248.620 s of
`https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4`). The sheet is a frame of the H.264 cut, not the
original painting.

## Tests

`pnpm --filter @masia-media-lab/papyrus test`: 24 tests. The same t twice gives the same bytes; frame 0 is the start frame and
comic-flip's last frame byte for byte, and nothing moves before the first piece flies; the phases come in order; the last stone
stops exactly at `settle.lastEndMs` on face 0 and no stone turns more than 45° between two frames at 25 fps; the GLB gives
twelve faces; each language's phrase lays out as the film did (one row in English and Ukrainian, two in German) and no two
stones overlap; a letter without a glyph is refused; the schema refuses an unknown language and unknown keys; every artifact
file matches its sha256 and size, under 15 MB together.

`pnpm --filter @masia-media-lab/papyrus frames -- --ffmpeg <ffmpeg> --out <dir> [--lang uk] [--at 0,2.2,...]` draws a contact
sheet of eight moments.

## Not done / known gaps

- The look of the film's stones: they are drawn by the software raster as flat-shaded convex polygons from the GLB's
  geometry (no WebGL, no material of the GLB). A three.js view of the same state (`papyrusState`) is not made.
- The hallelujah sound and the rest of the scene's sound.
- `durMs` does not follow `lang` by itself: the host sets it from the word table, as the viewer does.

## Mounting it in a film

Scene s11 of [`spec/examples/lore-12.json`](../spec/examples/lore-12.json) mounts it as one layer with the default knobs; the
scene's 15 artifacts are the 12 that `artifacts.json` lists and the narrator's audio in three languages:

```json
{ "id": "papyrus", "kind": "procedural", "generator": "papyrus", "params": {}, "startMs": 0, "endMs": 27060, "z": 0, "opacity": 1 }
```

A procedural layer with generator `papyrus` and the scene's `artifacts` from `artifacts.json`. The host resolves them by
artifact id into `PapyrusInputs`: images and textures decoded to RGBA (`images`), data files parsed from JSON (`json`), the GLB
as bytes (`bytes`). Then `papyrusFrame(inputs, layer.params, t)` or, for many frames, `preparePapyrus` once and
`renderPapyrus(prep, t)` per frame. Put it right after the comic-flip layer: its frame 0 is that layer's last frame.
