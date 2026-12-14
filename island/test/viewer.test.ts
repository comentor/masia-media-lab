import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SOFTWARE_GL } from "../../city/src/gl-flags.mjs";
import { renderReady, whyNoBrowser } from "../../city/test/render-env.ts";
import { serveSite, type SiteServer } from "../../site/serve.mjs";
import { FOREST_RGB } from "../src/classes.ts";
import { type ForestView, forestFill, forestNoise, forestShares } from "../src/field.ts";
import { type IslandFlight, islandFlight } from "../src/flight.ts";
import type { VariantName } from "../src/world.ts";
import { demoWorld, groundOf } from "./fixture.ts";

/**
 * The viewer's Flight mode, in a browser: built the way `build:viewer` builds it, served under a sub-path as GitHub Pages
 * serves it, and opened in a fresh Chromium on software GL. It checks what the page SHOWS against the same route computed here
 * in node from the same world: each beat button, the scrubber and a typed time put the stage's own camera where the route says,
 * play moves the clock and pause holds it, and leaving the flight gives the orbit controls back. The forest view is held to the
 * same standard: the counts the page prints for each forest mode are the ones the field gives here in node, for the field and for
 * the latitude bands, at the offsets the link and the slider set, and the legend's swatches are the id mask's colours. It needs a Chromium (no GPU,
 * no network) and skips without one, unless MML_REQUIRE_RENDER is set (CI sets it), in which case it fails: see render-env.ts.
 *
 * The viewer's default weld is "paste", so that is the ground the route here is built from. The route is a pure function of
 * time, so the browser (which builds its own world in a web worker) and node agree on every number but the last digits of the
 * float: the tolerances are metres, not bits.
 */
const ready = renderReady(await whyNoBrowser());

const BASE = "/masia-media-lab/island/";
const SEAM_AT = 14.4;
/** The page prints the eye in metres to the centimetre (so it is at most half a centimetre off the double it holds): a tenth of a metre is generous. */
const EYE_TOL_M = 0.1;

const exec = promisify(execFile);
const near = (got: string | undefined, want: readonly number[], tol: number): void => {
  const values = (got ?? "").split(",").map(Number);
  expect(values).toHaveLength(want.length);
  values.forEach((v, i) => expect(Math.abs(v - want[i]!), `component ${i}: ${v} against ${want[i]}`).toBeLessThanOrEqual(tol));
};

describe.skipIf(!ready)("viewer: the flight and the forest field in a browser", () => {
  let work: string;
  let site: SiteServer;
  let browser: Browser;
  let page: Page;
  let flight: IslandFlight;
  const outside: string[] = [];
  const errors: string[] = [];

  const dataset = (key: string): Promise<string | undefined> => page.evaluate((k) => document.body.dataset[k], key);
  /** The time the page shows, as it holds it (not rounded), once it has settled on a flight frame. */
  const flightT = async (): Promise<number> => Number(await dataset("flightT"));
  /** The page counts what it was asked to draw and has not yet (`data-undrawn`): at 0, a screenshot shows what was last changed. No wall-clock wait. */
  const drawn = (): Promise<unknown> => page.waitForFunction(() => document.body.dataset.undrawn === "0");
  const expectAt = async (t: number): Promise<void> => {
    const cam = flight.cameraAt(t);
    expect(await flightT()).toBeCloseTo(t, 2);
    near(await dataset("flightEye"), cam.position, EYE_TOL_M);
    near(await dataset("flightTarget"), cam.target, EYE_TOL_M);
    // the stage's own camera, not the number the page prints: its eye, and the way it looks, are the route's
    near(await dataset("flightCam"), cam.position, EYE_TOL_M);
    const d = cam.target.map((v, i) => v - cam.position[i]!);
    const len = Math.hypot(d[0]!, d[1]!, d[2]!);
    near(await dataset("flightDir"), d.map((v) => v / len), 2e-4);
  };

  beforeAll(async () => {
    flight = islandFlight(groundOf(demoWorld(), "paste"));
    work = mkdtempSync(join(tmpdir(), "mml-island-viewer-"));
    await exec(process.execPath, [resolve(import.meta.dirname, "../viewer/build.mjs"), "--out", work]);
    site = await serveSite({ dir: work, base: BASE });
    browser = await chromium.launch({ args: SOFTWARE_GL });
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
    // Everything the page asks for passes here: inside the prefix it goes to the server, anything else is recorded and refused.
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === site.origin && url.pathname.startsWith(BASE)) return route.continue();
      outside.push(url.href);
      return route.abort("blockedbyclient");
    });
    page = await context.newPage();
    // A software-GL runner draws slowly and the page is busy between frames: a click can wait longer than Playwright's 30 s.
    page.setDefaultTimeout(120_000);
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
  }, 300_000);

  afterAll(async () => {
    await browser?.close();
    await site?.close();
    if (work) rmSync(work, { recursive: true, force: true });
  });

  it("opens in flight mode from the link, builds in a worker, and shows the route's first camera", async () => {
    await page.goto(`${site.url}?view=flight`);
    await page.locator('body[data-state="ready"]').waitFor();
    expect(site.log).toContainEqual({ path: `${BASE}worker.js`, status: 200 });
    await expectAt(0);
    expect(await page.locator("#flight").isVisible()).toBe(true);
    expect(await page.locator('[data-view="flight"]').getAttribute("aria-pressed")).toBe("true");
    expect(await page.locator("#flight-play").innerText()).toBe("Play");
    // six named beats, as buttons, in the route's order, with the times the route gives them
    const beats = await page.locator("[data-beat]").evaluateAll((bs) => bs.map((b) => (b as HTMLElement).dataset.beat));
    expect(beats).toEqual(flight.beats.map((b) => b.id));
    expect(Number(await page.locator("#flight-scrub").getAttribute("max"))).toBe(flight.spec.seconds);
  }, 300_000);

  it("a beat button puts the camera on that beat, and the seam beat looks along the seam", async () => {
    for (const beat of flight.beats) {
      await page.click(`[data-beat="${beat.id}"]`);
      await expectAt(beat.at);
      expect(await page.locator(`[data-beat="${beat.id}"]`).getAttribute("aria-pressed")).toBe("true");
    }
    await page.click('[data-beat="seam"]');
    expect(await flightT()).toBeCloseTo(SEAM_AT, 1);
    expect(await page.locator("#flight-clock").innerText()).toContain("Seam");
    expect(page.url()).toContain("view=flight");
    expect(page.url()).toContain(`t=${SEAM_AT.toFixed(2)}`);
  }, 300_000);

  it("the scrubber and the link's time put the camera on the route, and the picture changes with it", async () => {
    await page.locator("#flight-scrub").evaluate((el) => {
      (el as HTMLInputElement).value = "7.25";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expectAt(7.25);
    await drawn();
    const first = await page.locator("#view").screenshot();
    await page.click('[data-beat="summit"]');
    await drawn();
    const second = await page.locator("#view").screenshot();
    expect(first.equals(second)).toBe(false);

    await page.goto(`${site.url}?view=flight&t=21.5`);
    await page.locator('body[data-state="ready"]').waitFor();
    await expectAt(21.5);
  }, 300_000);

  it("a time that is not a round number still puts the camera on the route, where the route is fastest", async () => {
    // Where the route moves fastest, half a millisecond of time is metres of camera: the page must hold the time it was given, not a rounded one.
    let fast = 0;
    let top = 0;
    for (let t = 0; t < flight.spec.seconds; t += 0.01) {
      const [a, b] = [flight.cameraAt(t).position, flight.cameraAt(t + 0.01).position];
      const speed = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!) / 0.01;
      if (speed > top) [fast, top] = [t, speed];
    }
    const t = fast + 0.00049;
    const rounded = flight.cameraAt(Number(t.toFixed(3))).position;
    const exact = flight.cameraAt(t).position;
    // the test has teeth: rounding this time to a millisecond would move the camera well past the tolerance
    expect(Math.hypot(exact[0]! - rounded[0]!, exact[1]! - rounded[1]!, exact[2]! - rounded[2]!)).toBeGreaterThan(2 * EYE_TOL_M);
    await page.goto(`${site.url}?view=flight&t=${t}`);
    await page.locator('body[data-state="ready"]').waitFor();
    // the page's own time, read back, is the time it was given, and the camera is the route's at exactly that time
    const shown = await flightT();
    expect(shown).toBe(t);
    await expectAt(shown);
  }, 300_000);

  it("plays on the clock, pauses where it is, and leaves the camera to the orbit controls", async () => {
    await page.goto(`${site.url}?view=flight&t=5`);
    await page.locator('body[data-state="ready"]').waitFor();
    await page.click("#flight-play");
    expect(await page.locator("#flight-play").innerText()).toBe("Pause");
    await page.waitForFunction(() => Number(document.body.dataset.flightT) > 5.6);
    await page.click("#flight-play");
    // paused: the clock no longer moves, so the page's own time is what the camera it shows is checked against (no wall-clock figure enters the comparison)
    const held = await flightT();
    expect(held).toBeGreaterThan(5.6);
    await page.waitForTimeout(600);
    expect(await flightT()).toBe(held);
    await expectAt(held);

    // back to an orbit view: the flight's hooks go, the controls are the camera's again
    await page.click('[data-view="top"]');
    expect(await dataset("flightT")).toBeUndefined();
    expect(await page.locator("#flight").isVisible()).toBe(false);
    expect(await page.locator('[data-view="top"]').getAttribute("aria-pressed")).toBe("true");
    expect(page.url()).toContain("view=top");
    expect(page.url()).not.toContain("view=flight");

    // and the flight is one click away again, from where the playhead was
    await page.click('[data-view="flight"]');
    await expectAt(held);
  }, 300_000);

  it("plays a stretch of the route at most a quarter of a second long for one frame, however long the page was away", async () => {
    await page.goto(`${site.url}?view=flight&t=5`);
    await page.locator('body[data-state="ready"]').waitFor();
    await page.click("#flight-play");
    await page.waitForFunction(() => Number(document.body.dataset.flightT) > 5.1);
    // The main thread is held for a second and a half (as a hidden tab or a stalled page would be), and the page is asked for the
    // clock at the first step after it. In the page, so that no round trip to the test enters the measurement.
    const [before, after] = await page.evaluate(async () => {
      const t = (): number => Number(document.body.dataset.flightT);
      const before = t();
      const end = performance.now() + 1500;
      while (performance.now() < end);
      await new Promise<void>((done) => {
        const look = (): void => (t() !== before ? done() : void requestAnimationFrame(look));
        requestAnimationFrame(look);
      });
      return [before, t()] as const;
    });
    expect(after).toBeGreaterThan(before);
    // 0.25 s is the page's MAX_STEP_S; without it the clock would have jumped by the whole 1.5 s
    expect(after - before).toBeLessThanOrEqual(0.25 + 1e-9);
    await page.click("#flight-play");
  }, 300_000);

  it("takes the key 4 and P, and switches ground with the weld without losing its place", async () => {
    await page.goto(`${site.url}?view=flight&t=3`);
    await page.locator('body[data-state="ready"]').waitFor();
    await page.click('[data-variant="weld"]');
    // the weld's route is built from the weld's ground; the clock stays
    const weld = islandFlight(groundOf(demoWorld(), "weld"));
    expect(await flightT()).toBeCloseTo(3, 2);
    near(await dataset("flightEye"), weld.cameraAt(3).position, EYE_TOL_M);
    await page.keyboard.press("p");
    expect(await page.locator("#flight-play").innerText()).toBe("Pause");
    await page.keyboard.press("p");
    expect(await page.locator("#flight-play").innerText()).not.toBe("Pause");
    await page.keyboard.press("1");
    expect(await dataset("flightT")).toBeUndefined();
    await page.keyboard.press("4");
    expect(await dataset("flightT")).toBeDefined();
  }, 300_000);

  /** What the field says over the demo's world, counted in node: the land cells in each forest mode, as the page prints them. */
  const forestCounts = (variant: VariantName, view: ForestView): string => {
    const world = demoWorld();
    const { w, h, cellM } = world.opts;
    const mode = new Uint8Array(w * h);
    forestFill({ w, h, cellM }, world.mask.data, world.height[variant].data, forestNoise(w, h), view, mode);
    return forestShares(mode).join(",");
  };

  it("colours the ground by forest mode from the link, and the page's counts are the field's", async () => {
    await page.goto(`${site.url}?forest=field&cold=2`);
    await page.locator('body[data-state="ready"]').waitFor();
    expect(await dataset("forest")).toBe("field");
    expect(await dataset("forestCold")).toBe("2.0");
    expect(await dataset("forestCells")).toBe(forestCounts("paste", { coldKm: 2, bands: false }));
    expect(await page.locator("#forest").isChecked()).toBe(true);
    expect(await page.locator("#forest-cold").inputValue()).toBe("2");
    expect(await page.locator("#forest-cold-out").innerText()).toBe("+2.0 km");
    // the legend: four modes, each swatch the id mask's colour for the mode, each with its share of the land
    const swatches = await page.locator("#forest-legend i").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
    expect(swatches).toEqual(FOREST_RGB.map(([r, g, b]) => `rgb(${r}, ${g}, ${b})`));
    const counts = (await dataset("forestCells"))!.split(",").map(Number);
    const total = counts.reduce((a, b) => a + b, 0);
    const shares = await page.locator("#forest-legend b").allInnerTexts();
    expect(shares).toEqual(counts.map((n) => `${((100 * n) / total).toFixed(1)} %`));
    expect(await page.locator("#heat").isChecked()).toBe(false);
  }, 300_000);

  it("the slider moves the field, the second rule reads latitude bands, and the link keeps both", async () => {
    await drawn();
    const before = await page.locator("#view").screenshot();
    await page.locator("#forest-cold").evaluate((el) => {
      (el as HTMLInputElement).value = "-1.5";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(await dataset("forestCold")).toBe("-1.5");
    expect(await dataset("forestCells")).toBe(forestCounts("paste", { coldKm: -1.5, bands: false }));
    // the link follows when the slider is let go, not on every step of the drag (it still has the offset the page opened with)
    expect(page.url()).not.toContain("cold=-1.5");
    await page.locator("#forest-cold").dispatchEvent("change");
    expect(page.url()).toContain("cold=-1.5");
    await drawn();
    const slid = await page.locator("#view").screenshot();
    expect(before.equals(slid)).toBe(false);

    await page.click('[data-forest-rule="bands"]');
    expect(await dataset("forest")).toBe("bands");
    expect(await dataset("forestCells")).toBe(forestCounts("paste", { coldKm: -1.5, bands: true }));
    expect(page.url()).toContain("forest=bands");
    expect(await page.locator('[data-forest-rule="bands"]').getAttribute("aria-pressed")).toBe("true");
    await drawn();
    const bands = await page.locator("#view").screenshot();
    expect(slid.equals(bands)).toBe(false);

    // the forest follows the ground showing: the weld changes the heights, and so a few cells
    await page.click('[data-variant="weld"]');
    expect(await dataset("forestCells")).toBe(forestCounts("weld", { coldKm: -1.5, bands: true }));
  }, 300_000);

  it("writes the link once for a drag of the slider, when it is let go", async () => {
    await page.goto(`${site.url}?forest=field`);
    await page.locator('body[data-state="ready"]').waitFor();
    await page.evaluate(() => {
      const w = window as unknown as { replaced: number };
      w.replaced = 0;
      const replace = history.replaceState.bind(history);
      history.replaceState = (...args: Parameters<History["replaceState"]>) => {
        w.replaced++;
        return replace(...args);
      };
    });
    await page.locator("#forest-cold").evaluate((el) => {
      const slider = el as HTMLInputElement;
      for (let k = 1; k <= 40; k++) {
        slider.value = String(k / 10);
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    expect(await page.evaluate(() => (window as unknown as { replaced: number }).replaced)).toBe(0);
    expect(await dataset("forestCold")).toBe("4.0");
    await page.locator("#forest-cold").dispatchEvent("change");
    expect(await page.evaluate(() => (window as unknown as { replaced: number }).replaced)).toBe(1);
    expect(page.url()).toContain("cold=4.0");
  }, 300_000);

  it("rounds an offset from a link to the slider's step, so the number shown is the number applied, and never reads -0.0", async () => {
    await page.goto(`${site.url}?forest=field&cold=-0.04`);
    await page.locator('body[data-state="ready"]').waitFor();
    expect(await page.locator("#forest-cold-out").innerText()).toBe("0.0 km");
    expect(await dataset("forestCold")).toBe("0.0");
    expect(await dataset("forestCells")).toBe(forestCounts("paste", { coldKm: 0, bands: false }));
    expect(page.url()).not.toContain("cold=");
    await page.goto(`${site.url}?forest=field&cold=2.04`);
    await page.locator('body[data-state="ready"]').waitFor();
    expect(await page.locator("#forest-cold-out").innerText()).toBe("+2.0 km");
    expect(await dataset("forestCells")).toBe(forestCounts("paste", { coldKm: 2, bands: false }));
    // past the ends of the slider, an offset is held to them
    await page.goto(`${site.url}?forest=field&cold=-40`);
    await page.locator('body[data-state="ready"]').waitFor();
    expect(await page.locator("#forest-cold-out").innerText()).toBe("-6.0 km");
  }, 300_000);

  it("takes the ground from the seam heat and gives it back, and the key F switches it", async () => {
    await page.goto(`${site.url}?forest=field`);
    await page.locator('body[data-state="ready"]').waitFor();
    expect(await dataset("forestCold")).toBe("0.0");
    expect(page.url()).not.toContain("cold=");
    await page.click("#heat");
    expect(await dataset("forest")).toBeUndefined();
    expect(await page.locator("#forest").isChecked()).toBe(false);
    expect(page.url()).not.toContain("forest=");
    await page.keyboard.press("f");
    expect(await dataset("forest")).toBe("field");
    expect(await page.locator("#heat").isChecked()).toBe(false);
    await page.keyboard.press("f");
    expect(await dataset("forest")).toBeUndefined();
    expect(await dataset("forestCells")).toBeUndefined();
  }, 300_000);

  it("says why when no flight can be planned over the ground, keeps the orbit views, and does not call the world unbuildable", async () => {
    // A world whose seam centre line crosses no land (no seed of the demo's size makes one): the cells under the line are taken out
    // of the land mask on their way from the worker to the page, which is the only thing the route cannot do without.
    const p = await page.context().newPage();
    p.setDefaultTimeout(120_000);
    p.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    p.on("pageerror", (e) => errors.push(e.message));
    try {
      await p.addInitScript(() => {
        const own = Object.getOwnPropertyDescriptor(Worker.prototype, "onmessage")!;
        Object.defineProperty(Worker.prototype, "onmessage", {
          ...own,
          set(this: Worker, handler: ((e: MessageEvent) => void) | null) {
            own.set!.call(
              this,
              handler &&
                ((e: MessageEvent) => {
                  const r = e.data?.ok ? e.data.result : null;
                  if (r) for (let y = 0; y < r.h; y++) r.mask[y * r.w + Math.round(r.centre[y])] = 0;
                  handler(e);
                }),
            );
          },
        });
      });
      await p.goto(`${site.url}?view=flight`);
      await p.locator('body[data-state="ready"]').waitFor();
      expect(await p.locator("#stage-note").innerText()).toContain("The flight cannot be planned");
      expect(await p.locator("#flight").isVisible()).toBe(false);
      expect(await p.locator('[data-view="flight"]').isDisabled()).toBe(true);
      expect(await p.locator('[data-view="overview"]').getAttribute("aria-pressed")).toBe("true");
      expect(p.url()).not.toContain("view=flight");
      // the orbit views and the other controls are still there
      await p.click('[data-view="top"]');
      expect(await p.locator('[data-view="top"]').getAttribute("aria-pressed")).toBe("true");
      await p.click('[data-variant="weld"]');
      expect(await p.locator('[data-variant="weld"]').getAttribute("aria-pressed")).toBe("true");
    } finally {
      await p.close();
    }
  }, 300_000);

  /** What a refused request for the film island's model leaves on the test's lists: taken off them, once it has been seen to be the film's. */
  const expectFilmRefused = async (outsideFrom: number, errorsFrom: number): Promise<void> => {
    await page.waitForFunction(() => document.body.dataset.film === "error");
    expect(outside.slice(outsideFrom).map((u) => new URL(u).hostname)).toEqual(["media.masia.to"]);
    outside.length = outsideFrom;
    errors.length = errorsFrom;
  };

  it("keeps a flight in progress, camera and panel, when the film island cannot be fetched", async () => {
    await page.goto(`${site.url}?view=flight&t=3`);
    await page.locator('body[data-state="ready"]').waitFor();
    await expectAt(3);
    // forget what the page printed for the camera: it has to look again, not just leave the old print standing
    await page.evaluate(() => {
      delete document.body.dataset.flightCam;
      delete document.body.dataset.flightEye;
    });
    const [outsideFrom, errorsFrom] = [outside.length, errors.length];
    await page.click('[data-subject="film"]');
    await expectFilmRefused(outsideFrom, errorsFrom);
    expect(await page.locator("#flight").isVisible()).toBe(true);
    expect(await page.locator('[data-view="flight"]').getAttribute("aria-pressed")).toBe("true");
    expect(await page.locator('[data-subject="mini"]').getAttribute("aria-pressed")).toBe("true");
    await expectAt(3);
  }, 300_000);

  it("opens the miniature's orbit view for a link that asks for the flight over the film island, when the model cannot be fetched", async () => {
    const [outsideFrom, errorsFrom] = [outside.length, errors.length];
    await page.goto(`${site.url}?subject=film&view=flight`);
    await page.locator('body[data-state="ready"]').waitFor();
    await expectFilmRefused(outsideFrom, errorsFrom);
    expect(await page.locator("#flight").isVisible()).toBe(false);
    expect(await dataset("flightT")).toBeUndefined();
    expect(await page.locator('[data-view="overview"]').getAttribute("aria-pressed")).toBe("true");
    expect(await page.locator('[data-view="flight"]').getAttribute("aria-pressed")).toBe("false");
    expect(page.url()).not.toContain("view=flight");
    expect(await page.locator("#film-error").isVisible()).toBe(true);
  }, 300_000);

  it("links the World explorer, built next to it, with the scene and the layer the editor opened it for", async () => {
    await page.goto(`${site.url}?view=overview&scene=s01&layer=isle`);
    await page.locator('body[data-state="ready"]').waitFor();
    const link = page.locator("#world-link");
    expect(await link.evaluate((a) => (a as HTMLAnchorElement).href)).toBe(`${site.url}world.html?scene=s01&layer=isle`);
    expect(existsSync(join(work, "world.html"))).toBe(true);
  }, 300_000);

  it("asked for nothing outside its sub-path and raised no error", () => {
    expect(outside).toEqual([]);
    expect(site.log.filter((r) => r.status >= 400)).toEqual([]);
    expect(errors).toEqual([]);
  });
});
