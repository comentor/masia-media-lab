# The lore film's media and words

The code in this repository is under the MIT license in [`LICENSE`](LICENSE), and so is everything the code renders. The
lore film itself is not. Its pictures, its sound and its words belong to its author, Eugene. All rights are reserved,
with the exception below.

## What this covers

- **Images and videos of the film:** everything in [`examples/lore-film/media/`](examples/lore-film/media/) (the scene
  stills, the trailer and its preview loop), and the film files the editor and the media scripts fetch from
  `media.masia.to` (the published cuts and their sidecars).
- **Renders of the production tools:** [`city/media/`](city/media/), and in [`island/media/`](island/media/) every file
  except `miniature-seam.jpg`.
- **Screenshots of the editor playing the film:** [`editor/docs/`](editor/docs/) (`demo.mp4`, `demo.webp`,
  `first-screen.jpg`).
- **The film's words:** the narration text and the scene script, wherever they appear here: the text fields of
  [`spec/examples/lore-12.json`](spec/examples/lore-12.json) and [`spec/examples/lore-short.json`](spec/examples/lore-short.json),
  the scene descriptions in [`examples/lore-film/data/`](examples/lore-film/data/), and the lines quoted in the docs.

## What you may do with them

Use them with this repository: clone it, fork it, run its demos and tests, and read, play or render the film here. Quote
short parts when you write about it. Any other use, such as putting them in another film, product or dataset, or using them
to train a model, needs the author's written permission; open an issue to ask.

## What this does not cover

- [`examples/hello-film/`](examples/hello-film/), including its still, is MIT like the code.
- Every frame, still or video that the code here renders, including `island/media/miniature-seam.jpg`,
  `player/media/lore-short-26s.png` and anything you render yourself, is MIT like the code. A render of a lore spec also
  shows the film's own images and words; those stay covered by this file.
- The structure of the spec files (their fields, timings and layer setup) is data for the code and is MIT like it.
