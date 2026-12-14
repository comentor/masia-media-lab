import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { projectPoint } from "@masia-media-lab/blender/project";
import { FlightKeysSchema, type FlightFrames } from "@masia-media-lab/spec";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SOFTWARE_GL } from "../../city/src/gl-flags.mjs";
import { renderReady, whyNoBrowser } from "../../city/test/render-env.ts";
import { serveSite, type SiteServer } from "../../site/serve.mjs";
import ASSETS from "../../blender/assets.json";
import FILM from "../flights/film.json";
import { type Ground, MIN_CLEARANCE_KM, filmCameraAt, heightGridOf, worldPlaces } from "../src/explore.ts";
import { fixtureMeshes, glbOf } from "./world-fixture.ts";

/**
 * The World explorer (viewer/world.html), in a browser: built the way `build:viewer` builds it, served under the published prefix,
 * opened in a fresh Chromium on software GL. The world model is a small one in the full model's shape (world-fixture.ts), answered
 * for the model's real address; nothing else leaves the page. It checks what the page shows against the same rules run here in
 * node: the places it names, the film's camera at a second, the lens (where a world point lands, against blender/src/project.ts,
 * the contract Blender meets), the floor under the drone, the keys a recording gives, and what the page says when the model cannot
 * be downloaded. It needs a Chromium and skips without one, unless MML_REQUIRE_RENDER is set (CI sets it): see render-env.ts.
 */
const ready = renderReady(await whyNoBrowser());

const BASE = "/masia-media-lab/island/";
const MODEL_URL = ASSETS.find((a) => a.id === "island-world")!.url;
const film = FILM as unknown as FlightFrames;
const exec = promisify(execFile);
const close = (got: readonly number[], want: readonly number[], tol: number): void =>
  want.forEach((w, i) => expect(Math.abs(got[i]! - w), `component ${i}: ${got[i]} against ${w}`).toBeLessThanOrEqual(tol));
const nums = (s: string | undefined): number[] => (s ?? "").split(",").map(Number);

describe.skipIf(!ready)("the World explorer in a browser", () => {
  let work: string;
  let site: SiteServer;
  let browser: Browser;
  const glb = glbOf(fixtureMeshes());
  const meshes = new Map(fixtureMeshes().map((m) => [m.name, heightGridOf(m.positions)]));
  const ground: Ground = { land: [meshes.get("terrain_n")!, meshes.get("terrain_t1")!], water: [meshes.get("sea")!, meshes.get("lakes")!] };
  const places = worldPlaces(film, ground, meshes.get("terrain_n")!, meshes.get("lakes")!);
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];

  /** A page of its own; the model's address answers with the fixture, or as a network with no route would (offline). */
  async function open(query: string, net: { offline: boolean } = { offline: false }, viewport = { width: 1280, height: 720 }): Promise<Page> {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    contexts.push(context);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === site.origin && url.pathname.startsWith(BASE)) return route.continue();
      if (url.href === MODEL_URL) {
        if (net.offline) return route.abort("internetdisconnected");
        return route.fulfill({ status: 200, body: Buffer.from(glb), headers: { "content-type": "model/gltf-binary", "content-length": String(glb.byteLength), "access-control-allow-origin": "*" } });
      }
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    page.on("pageerror", (e) => errors.push(e.message));
    // every line the status shows, kept as it changes (the progress line is gone once the model is read)
    await page.addInitScript(() => {
      const said: string[] = [];
      (window as unknown as { __said: string[] }).__said = said;
      document.addEventListener("DOMContentLoaded", () => {
        const el = document.getElementById("status")!;
        new MutationObserver(() => said.push(el.textContent ?? "")).observe(el, { childList: true, characterData: true, subtree: true });
      });
    });
    await page.goto(`${site.url}world.html${query}`);
    await page.waitForFunction(() => ["ready", "offline", "error"].includes(document.body.dataset.state ?? ""));
    return page;
  }
  const data = (page: Page, key: string): Promise<string | undefined> => page.evaluate((k) => document.body.dataset[k], key);
  /** Wait until the camera stands at `eye` (a jump takes 1.5 to 9 s) and the picture shows it. */
  const arrives = (page: Page, eye: readonly number[], tol: number): Promise<unknown> =>
    page.waitForFunction(
      ([want, t]) => {
        const got = (document.body.dataset.eye ?? "").split(",").map(Number);
        return document.body.dataset.jumping !== "1" && document.body.dataset.undrawn === "0" && want.every((w, i) => Math.abs(got[i]! - w) <= t);
      },
      [eye, tol] as const,
    );

  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), "mml-island-world-"));
    await exec(process.execPath, [resolve(import.meta.dirname, "../viewer/build.mjs"), "--out", work]);
    site = await serveSite({ dir: work, base: BASE });
    browser = await chromium.launch({ args: SOFTWARE_GL });
  }, 300_000);

  afterAll(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await browser?.close();
    await site?.close();
    if (work) rmSync(work, { recursive: true, force: true });
  });

  it("downloads the model with a progress line, then shows the film's first frame and the places the data gives", async () => {
    const page = await open("");
    expect(await data(page, "state")).toBe("ready");
    expect(await data(page, "source")).toBe("public");
    expect(await data(page, "progress")).toBe(`${glb.byteLength}/${glb.byteLength}`);
    const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said);
    expect(said.some((s) => /^Downloading the world model from media\.masia\.to: \d+\.\d of \d+\.\d MB$/.test(s))).toBe(true);
    expect(await page.locator("#status").isVisible()).toBe(false);
    close(nums(await data(page, "eye")), film.frames[0]!.eye, 1e-4);
    expect(await data(page, "mode")).toBe("film");
    // the places: the same ones node finds in the same meshes, by the same rules
    const got = await page.evaluate(() => (window as unknown as { __world: { places(): { id: string; at: number[]; pose: { eye: number[] } }[] } }).__world.places());
    expect(got.map((p) => p.id)).toEqual(places.map((p) => p.id));
    got.forEach((p, i) => {
      close(p.at, places[i]!.at, 1e-4);
      close(p.pose.eye, places[i]!.pose.eye, 1e-4);
    });
    expect(await page.locator("[data-place]").count()).toBe(places.length);
    expect(await page.locator("#map").isVisible()).toBe(true);
    expect(await page.locator("#hud-alt").innerText()).toMatch(/^6\.0\d km above the sea$/);
  }, 300_000);

  it("holds the film's camera at a second with the film's lens: a world point lands where Blender's contract puts it", async () => {
    const page = await open("?t=13&panel=0&hud=0");
    expect(await data(page, "frame")).toBe("390");
    const f = film.frames[390]!;
    close(nums(await data(page, "eye")), f.eye, 1e-4);
    const lens = await page.evaluate(() => (window as unknown as { __world: { lens(): { fov: number; near: number; far: number; view: { offsetY: number; fullHeight: number } | null } } }).__world.lens());
    expect(lens.fov).toBeCloseTo(f.fovDeg, 6);
    expect([lens.near, lens.far]).toEqual([0.02, 700]);
    expect(lens.view!.fullHeight).toBe(720);
    expect(lens.view!.offsetY).toBeCloseTo(0.04 * 720, 6);
    for (const p of [f.look, [f.eye[0] + 3, f.eye[1] - 1, f.eye[2] - 10], [f.eye[0] - 20, 0, f.eye[2] - 60], [f.eye[0] + 5, f.eye[1] + 2, f.eye[2] - 8]] as [number, number, number][]) {
      const want = projectPoint(f, p, 1280, 720)!;
      const got = await page.evaluate((q) => (window as unknown as { __world: { project(p: number[]): { x: number; y: number } } }).__world.project(q), p);
      expect(Math.abs(got.x - want.x), `x of ${p}`).toBeLessThan(0.1);
      expect(Math.abs(got.y - want.y), `y of ${p}`).toBeLessThan(0.1);
    }
    // the view axis sits 4% of the height above the middle
    const axis = projectPoint(f, f.look, 1280, 720)!;
    expect(axis.y).toBeCloseTo(360 - 28.8, 6);
  }, 300_000);

  it("plays the film's flight on its clock and holds it where it is paused", async () => {
    const page = await open("");
    await page.click("#film-play");
    await page.waitForFunction(() => Number(document.body.dataset.t) > 1);
    await page.click("#film-play");
    const t = Number(await data(page, "t"));
    await page.waitForTimeout(300);
    expect(Number(await data(page, "t"))).toBe(t);
    // the page shows t to 1e-4 s; the camera moves under 2 km/s
    close(nums(await data(page, "eye")), filmCameraAt(film, t).eye, 1e-3);
    expect(await page.locator("#film-play").innerText()).toBe("Play flight");
  }, 300_000);

  it("flies by the keys from where the film left it, and never goes under the ground", async () => {
    const page = await open("?place=window-peak");
    expect(await data(page, "mode")).toBe("explore");
    close(nums(await data(page, "eye")), places.find((p) => p.id === "window-peak")!.pose.eye, 1e-4);
    await page.focus("#view");
    await page.keyboard.down("ArrowDown");
    await page.waitForTimeout(600);
    await page.keyboard.up("ArrowDown");
    const from = nums(await data(page, "eye"));
    for (const k of ["KeyW", "KeyQ", "ShiftLeft"]) await page.keyboard.down(k);
    // held for 3 s and until the camera has gone 200 m: the page steps at most 0.1 s a frame, so a runner that draws a few
    // frames a second flies less far in the same 3 s; the clearance is read all the way
    let lowest = Infinity;
    let moved = 0;
    for (const start = Date.now(); (moved <= 0.2 || Date.now() - start < 3000) && Date.now() - start < 60_000; ) {
      await page.waitForTimeout(100);
      lowest = Math.min(lowest, Number(await data(page, "clearance")));
      const at = nums(await data(page, "eye"));
      moved = Math.hypot(at[0]! - from[0]!, at[2]! - from[2]!);
    }
    for (const k of ["KeyW", "KeyQ", "ShiftLeft"]) await page.keyboard.up(k);
    expect(lowest).toBeGreaterThanOrEqual(MIN_CLEARANCE_KM - 1e-4);
    expect(moved).toBeGreaterThan(0.2);
    expect(await page.locator("#hud-speed").innerText()).toMatch(/^[\d,]+ km\/h$/);
    expect(await page.locator("#hud-heading").innerText()).toMatch(/^heading \d+° (N|NE|E|SE|S|SW|W|NW) · pitch -?\d+°$/);
  }, 300_000);

  it("goes to the next place with N and back to the film's start with H, flying there", async () => {
    const page = await open("?place=film-start");
    await page.focus("#view");
    await page.keyboard.press("KeyN");
    expect(await data(page, "place")).toBe(places[1]!.id);
    await arrives(page, places[1]!.pose.eye, 1e-3);
    await page.keyboard.press("Shift+KeyN");
    await page.keyboard.press("Shift+KeyN");
    expect(await data(page, "place")).toBe(places.at(-1)!.id);
    await page.keyboard.press("KeyH");
    expect(await data(page, "place")).toBe("film-start");
    await arrives(page, film.frames[0]!.eye, 1e-3);
    expect(await data(page, "mode")).toBe("explore");
  }, 300_000);

  it("records the flight as keys in km with the film's lens, and downloads them where no editor opened it", async () => {
    const page = await open("?place=lakes");
    await page.focus("#view");
    await page.keyboard.press("KeyR");
    expect(await page.locator("#hud-rec").isVisible()).toBe(true);
    await page.keyboard.down("KeyD");
    await page.waitForTimeout(1200);
    await page.keyboard.up("KeyD");
    await page.keyboard.press("KeyR");
    expect(Number(await data(page, "keys"))).toBeGreaterThanOrEqual(2);
    expect(await page.locator("#save").innerText()).toBe("Download JSON");
    await page.click("#save");
    const keys = FlightKeysSchema.parse(JSON.parse((await data(page, "download"))!));
    expect(keys.scene).toBe("island");
    expect(keys.keys[0]!.fovDeg).toBeCloseTo(film.frames[0]!.fovDeg, 6);
    expect(keys.shiftY).toBe(-0.04);
    // km in the film world's frame: the path starts where the lakes' camera stands, and D moved it sideways
    const lakes = places.find((p) => p.id === "lakes")!;
    close(keys.keys[0]!.eye, lakes.pose.eye, 1e-3);
    const [a, b] = [keys.keys[0]!.eye, keys.keys.at(-1)!.eye];
    expect(Math.hypot(b[0] - a[0], b[2] - a[2])).toBeGreaterThan(0.01);
    expect(await page.locator("#said").innerText()).toContain("--path");
  }, 300_000);

  it("says plainly when the model cannot be downloaded, and loads it on Try again", async () => {
    const net = { offline: true };
    const page = await open("", net);
    expect(await data(page, "state")).toBe("offline");
    expect(await page.locator("#status").innerText()).toMatch(/^Offline: the world model \(52\.8 MB\) could not be downloaded from media\.masia\.to/);
    expect(await page.locator("#retry").isVisible()).toBe(true);
    expect(await page.locator("#film-play").isDisabled()).toBe(true);
    net.offline = false;
    await page.click("#retry");
    await page.waitForFunction(() => document.body.dataset.state === "ready");
    expect(await page.locator("#retry").isVisible()).toBe(false);
    expect(errors).toEqual([]);
  }, 300_000);
});
