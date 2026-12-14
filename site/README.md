# site: the index and the two 3D viewers, under one link

The static site GitHub Pages serves at https://comentor.github.io/masia-media-lab/: an index page with a card for each
viewer, the city viewer at `city/` and the island viewer at `island/`. No framework: the index is one HTML file and one
stylesheet in the editor's palette, and each viewer is the folder its own package's `build:viewer` writes, copied as it is.
Every path is relative, so the same folder works under `/masia-media-lab/`, at the root of a server, or opened from a
subfolder.

```
pnpm install
pnpm site                                         # both viewers' build:viewer, then site/dist/ (not committed)
pnpm --filter @masia-media-lab/site preview       # serves site/dist on http://127.0.0.1:5190/masia-media-lab/
pnpm --filter @masia-media-lab/site test          # the browser test below, about 12 s
pnpm --filter @masia-media-lab/site shots         # remakes the two card pictures (then run `pnpm site` again)
```

`pnpm site` writes (sizes in KiB, 1,024 bytes, which the build's own listing labels KB; the page's files are the committed
ones, the two viewers' from one build here, its record not kept):

```
site/dist/
  index.html, site.css      3.3 KiB, 2.6 KiB the index (site/page/)
  media/city.jpg            128.6 KiB        card pictures (site/page/media/)
  media/island.jpg          77.3 KiB
  city/                     583.6 KiB        city/dist/viewer/: index.html, viewer.css, viewer.js
  island/                   676.8 KiB        island/dist/viewer/: index.html, viewer.css, main.js, worker.js
```

| file | what it does |
|---|---|
| `page/` | the index: `index.html`, `site.css`, `media/` |
| `build.mjs` | runs both `build:viewer` scripts and assembles `dist/`; `--out <folder>` writes elsewhere |
| `serve.mjs` | a static server that answers like Pages for a project site: one prefix, a folder by its `index.html`, a folder without its slash redirected, anything else 404; it logs every request |
| `shots.mjs` | the card pictures, from the viewers themselves |
| `test/site.test.ts` | the browser test |

## The pictures

The two pictures on the index are screenshots of the viewers, not renders made for the page. `shots.mjs` serves the built
site, opens each viewer at 1200 x 750 in headless Chromium on software GL (the GL the city's bake uses) and saves the page as
JPEG at quality 82, failing if a picture is over 200 KB:

- `city.jpg`: exact-frame mode on the grono beat (frame 285 of the 40 s flight, at 1280 x 720), stats folded to one line. The hash on screen is
  the PNG sha256 the bake writes for that frame on this GL.
- `island.jpg`: the miniature before the weld, with the seam heat on.

## The test

`test/site.test.ts` builds the site the way `pnpm site` does into a temporary folder, serves it under `/masia-media-lab/`
with `serve.mjs`, and opens it in a fresh Chromium on software GL. It opens the index, checks both pictures loaded and that
every link stays on the site or goes to the repository, then opens each viewer from its card's button and waits until it
has drawn: the city until its page reports ready, the island until its world is built (the server log shows the web worker
script was loaded from the prefix). It also reads the numbers the index quotes off the viewers: the city's triangle count,
the island's triangle count and its p99 before and after the weld, and it plays the card's claim about the flight: a click on
Flight and on the seam beat puts the island's camera on frame 346, and the frame count the card quotes is the one the page shows.

On every page it fails on any request outside `/masia-media-lab/`, any response of 400 or more (as the browser saw it and
as the server logged it), and any console error or uncaught exception. Requests outside the prefix are refused, so the
test needs no network. The island viewer can download one file from another host, the film island model on
media.masia.to (see [`island/README.md`](../island/README.md)), and only after a click on "Film island"; the test never
clicks it, so a request to that host fails the test too.

Checked by breaking it once: with the index's stylesheet linked as `/site.css`, the index test and the island test (which
goes back through the index) failed on `http://127.0.0.1:<port>/site.css` outside the prefix, and the city test passed.
Like the city's viewer test, it needs Chromium: it skips without one, unless `MML_REQUIRE_RENDER` is set, as in CI's Ubuntu
test job.

## The workflow

[`.github/workflows/pages.yml`](../.github/workflows/pages.yml) runs on every push to `main` and by hand. The build job,
which may only read the repository, installs with the same Node and pnpm setup as CI, runs `pnpm site` and uploads
`site/dist` with `actions/upload-pages-artifact`. The deploy job runs `actions/configure-pages` and `actions/deploy-pages`
to the `github-pages` environment; it alone has `pages: write` and `id-token: write`, and it checks out no code. One
deployment runs at a time; a newer push waits for it rather than cancelling it. Every action is pinned by commit SHA.

It needs the repository's Pages source set to GitHub Actions (Settings, Pages). While Pages is not enabled, the deploy job
stops at `configure-pages` with a message that says so.

## Not done / known gaps

- The site is the index and the two 3D viewers only; no other package has a page here.
- `site/dist/` is built, not committed, and GitHub Pages serves it from the workflow. The browser test runs on the built
  folder before the upload; nothing checks the published site after a deploy.
- The viewers compute their worlds in JavaScript in the visitor's browser, so a geometry hash or a frame hash a page
  shows is that browser's; the city's pixel identity is claimed only for the Chromium and software GL its bake uses.
