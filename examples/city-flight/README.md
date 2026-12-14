# city-flight

A 12 s film with no media files and one 3D layer. A seeded city, a sphere of homes joined by a lattice, is flown through by a
camera that lives in the city's own code, [`city/`](../../city/README.md). The spec only says which seed and which seconds of
the flight. Two scenes share the flight: the second starts at flight second 5 (`timeOffsetMs`), so the cut hides nothing.

![Scene 2 at 10 s: the whole city seen from outside, with its caption](still.png)

Render it from the repository root (needs `ffmpeg` on `PATH` and Playwright's Chromium, see [`export/`](../../export/README.md)):

```bash
pnpm film render examples/city-flight/city-flight.json --out examples/city-flight/out/city-flight.mp4
```

Here that took 141 s for 360 frames at 1280x720 and 30 fps (29.6 MB), about 2.6 frames per second with software GL and no GPU.
One run. The still above came from the same engine:

```bash
pnpm film still examples/city-flight/city-flight.json --at 10 --out examples/city-flight/still.png
```

[`city-flight.json`](city-flight.json) is the whole film. To change the flight, ask the `studio_city_flight_set` tool
([`tools/`](../../tools/README.md)); to look at it live, open a copy in the editor (it edits the file it is given, in place):
`pnpm dev --demo hello-film --spec <absolute path of the copy>`. `pnpm --filter @masia-media-lab/example-city-flight test` checks that it validates,
needs no media and that the second scene picks the flight up where the first stops.
