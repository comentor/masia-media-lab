/**
 * The island viewer's page: builds the demo's world in a web worker, draws it, and shows the seam meter's numbers for the
 * weld state on screen. The film island is a second subject, downloaded only when chosen.
 *
 * URL parameters (all optional): subject=mini|film, weld=paste|crossfade|weld, heat=1, view=overview|top|seam, seed=N,
 * fps=1 (draw every frame and show the frame rate). The page keeps the URL in step, so a state can be linked to.
 */
import { SEAM_HEAT_MAX, SEAM_HEAT_STOPS } from "../src/colour.ts";
import { seamCells } from "../src/table.ts";
import { DEFAULT_WORLD, type VariantName } from "../src/world.ts";
import { type ViewResult, computeView } from "./compute.ts";
import { VARIANTS, WELD_STATES } from "./payload.ts";
import { Stage, type Subject, type ViewName } from "./scene.ts";

/** The film island: a lite model baked by the production pipeline (not by this repository), served with CORS. */
export const FILM_ISLAND_URL = "https://media.masia.to/review/2026-11-01-island-k12-v2/island-pkg1-lite.glb";

const SCRIPT_SRC = (document.currentScript as HTMLScriptElement | null)?.src ?? location.href;
const VIEWS: readonly ViewName[] = ["overview", "top", "seam"];
const VARIANT_TITLE: Record<VariantName, string> = {
  paste: "before weld (hard paste)",
  crossfade: "crossfade (feather only)",
  weld: "after weld (feather + band matching)",
};

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const params = new URLSearchParams(location.search);
const pick = <T extends string>(v: string | null, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

const weldParam = params.get("weld");
const state = {
  subject: pick<Subject>(params.get("subject"), ["mini", "film"], "mini"),
  variant: weldParam === "before" ? WELD_STATES.before : weldParam === "after" ? WELD_STATES.after : pick(weldParam, VARIANTS, WELD_STATES.before),
  heat: params.get("heat") === "1",
  view: pick<ViewName>(params.get("view"), VIEWS, "overview"),
  seed: Number.isInteger(Number(params.get("seed"))) && params.get("seed") !== null ? Math.max(0, Number(params.get("seed"))) : DEFAULT_WORLD.seed,
  fps: params.get("fps") === "1",
  data: null as ViewResult | null,
  film: "idle" as "idle" | "loading" | "ready" | "error",
  filmProgress: "",
  filmError: "",
};

const stage = new Stage($<HTMLCanvasElement>("#view"), $("#stage"));
stage.continuous = state.fps;

// ------------------------------------------------------------------ the world, off the page

function buildInWorker(seed: number): Promise<ViewResult> {
  return new Promise((resolve, reject) => {
    const onPage = () => {
      note("Building on the page (no web worker here): it pauses for a few seconds.");
      setTimeout(() => computeView(seed).then(resolve, reject), 50);
    };
    let worker: Worker;
    try {
      worker = new Worker(new URL("worker.js", SCRIPT_SRC));
    } catch {
      onPage();
      return;
    }
    worker.onmessage = (e: MessageEvent<{ ok: true; result: ViewResult } | { ok: false; error: string }>) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data.result);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      e.preventDefault();
      worker.terminate();
      onPage();
    };
    worker.postMessage({ seed });
  });
}

function note(text: string, kind: "" | "bad" = ""): void {
  const el = $("#stage-note");
  el.textContent = text;
  el.className = `stage-note ${kind}`;
  el.hidden = text === "";
}

async function start(): Promise<void> {
  const t0 = performance.now();
  const tick = () => note(`Building the world: ${DEFAULT_WORLD.w} x ${DEFAULT_WORLD.h} cells, seed ${state.seed} (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
  tick();
  const timer = setInterval(tick, 500);
  try {
    state.data = await buildInWorker(state.seed);
    stage.setVariant(state.variant);
    stage.setOverlay(state.heat);
    stage.setMiniature(state.data);
    if (state.subject === "mini") stage.view(state.view, false);
    note("");
    document.body.dataset.state = "ready";
  } catch (err) {
    note(`The world could not be built: ${err instanceof Error ? err.message : String(err)}`, "bad");
    document.body.dataset.state = "error";
  } finally {
    clearInterval(timer);
  }
  sync();
  if (state.subject === "film") void chooseSubject("film");
}

// ------------------------------------------------------------------ the film island

async function chooseSubject(s: Subject): Promise<void> {
  if (s === "film" && state.film !== "ready") {
    if (state.film === "loading") return;
    state.film = "loading";
    state.filmProgress = "";
    document.body.dataset.film = "loading";
    sync();
    try {
      await stage.loadFilm(FILM_ISLAND_URL, (loaded, total) => {
        state.filmProgress = total > 0 ? `${(loaded / 1e6).toFixed(2)} of ${(total / 1e6).toFixed(2)} MB` : `${(loaded / 1e6).toFixed(2)} MB`;
        sync();
      });
      state.film = "ready";
      document.body.dataset.film = "ready";
    } catch (err) {
      state.film = "error";
      state.filmError = err instanceof Error ? err.message : String(err);
      document.body.dataset.film = "error";
      state.subject = "mini";
      stage.setSubject("mini");
      stage.view(state.view, false);
      sync();
      return;
    }
  }
  state.subject = s;
  stage.setSubject(s);
  if (!stage.canView(state.view)) state.view = "overview";
  stage.view(state.view, true);
  sync();
}

// ------------------------------------------------------------------ controls

function setVariant(v: VariantName): void {
  if (state.subject !== "mini") return;
  state.variant = v;
  stage.setVariant(v);
  sync();
}

function setHeat(on: boolean): void {
  if (state.subject !== "mini") return;
  state.heat = on;
  stage.setOverlay(on);
  sync();
}

function setView(v: ViewName): void {
  if (!stage.view(v, true)) return;
  state.view = v;
  sync();
}

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-subject]")) b.onclick = () => void chooseSubject(b.dataset.subject as Subject);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-variant]")) b.onclick = () => setVariant(b.dataset.variant as VariantName);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) b.onclick = () => setView(b.dataset.view as ViewName);
$<HTMLInputElement>("#heat").onchange = (e) => setHeat((e.target as HTMLInputElement).checked);

window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLElement && e.target.matches("input[type=text], textarea"))) return;
  const k = e.key.toLowerCase();
  if (k === "b") setVariant(state.variant === WELD_STATES.before ? WELD_STATES.after : WELD_STATES.before);
  else if (k === "c") setVariant("crossfade");
  else if (k === "h") setHeat(!state.heat);
  else if (k === "1" || k === "2" || k === "3") setView(VIEWS[Number(k) - 1]!);
  else return;
  e.preventDefault();
});

// ------------------------------------------------------------------ the page in step with the state

const legendGradient = SEAM_HEAT_STOPS.map(([t, [r, g, b]]) => `rgb(${r} ${g} ${b}) ${(t * 100).toFixed(0)}%`).join(", ");
$("#legend-bar").style.background = `linear-gradient(to right, ${legendGradient})`;
$("#legend-max").textContent = `${SEAM_HEAT_MAX}+`;

function sync(): void {
  const mini = state.subject === "mini";
  const data = state.data;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-subject]")) b.setAttribute("aria-pressed", String(b.dataset.subject === state.subject));
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-variant]")) {
    b.setAttribute("aria-pressed", String(b.dataset.variant === state.variant));
    b.disabled = !mini || !data;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    b.setAttribute("aria-pressed", String(b.dataset.view === state.view));
    b.disabled = !stage.canView(b.dataset.view as ViewName);
  }
  const heat = $<HTMLInputElement>("#heat");
  heat.checked = state.heat;
  heat.disabled = !mini || !data;
  $("#legend").classList.toggle("off", !mini || !state.heat);

  const film = $("[data-subject=film] small");
  film.textContent =
    state.film === "loading" ? `downloading ${state.filmProgress}` : state.film === "error" ? "could not load: try again" : "baked model, 2.65 MB download";
  $("#film-error").hidden = state.film !== "error";
  $("#film-error").textContent = `The film island could not be loaded (${state.filmError}). The miniature is unaffected.`;
  $("#about-mini").hidden = !mini;
  $("#about-film").hidden = mini;
  $("#mini-only").hidden = mini;
  const info = stage.filmInfo;
  if (info) {
    const size = info.sizeKm ? `${info.sizeKm[0].toFixed(0)} x ${info.sizeKm[1].toFixed(0)} km window` : "a window of the island";
    $("#film-facts").textContent = `${size}${info.gridM ? `, ${info.gridM} m grid` : ""}, ${info.triangles.toLocaleString("en")} triangles, true vertical scale (from the model's own metadata).`;
  }

  $("#hud-title").textContent = mini ? `Miniature · ${VARIANT_TITLE[state.variant]}${state.heat ? " · seam heat" : ""}` : "Film island · baked model (not built here)";
  const tris = stage.triangles;
  $("#hud-foot").textContent = mini
    ? `${DEFAULT_WORLD.w} x ${DEFAULT_WORLD.h} cells at ${DEFAULT_WORLD.cellM} m · seed ${state.seed} · true vertical scale${tris ? ` · ${tris.toLocaleString("en")} triangles` : ""}`
    : `downloaded from media.masia.to · true vertical scale${tris ? ` · ${tris.toLocaleString("en")} triangles` : ""}`;

  const readout = $("#readout");
  if (!mini) readout.textContent = "Miniature only: the film island is a finished model with no before and after in this viewer.";
  else if (data) {
    const row = data.rows.find((r) => r.key === state.variant)!;
    const c = seamCells(row);
    const [a, b] = data.rows.filter((r) => r.control).map((r) => seamCells(r).p99);
    readout.innerHTML = `Seam zone <b>p99 ${c.p99}</b> · max ${c.max} deg per 100 m <span class="muted">(each source alone: p99 ${a} and ${b})</span>`;
    const marker = $("#legend-p99");
    marker.style.left = `${Math.min(100, (row.p99 / SEAM_HEAT_MAX) * 100)}%`;
    marker.dataset.label = `p99 ${c.p99}`;
  } else readout.textContent = "Building the world…";

  const body = $("#rows");
  if (data && body.childElementCount === 0) {
    for (const r of data.rows) {
      const c = seamCells(r);
      const tr = document.createElement("tr");
      tr.dataset.key = r.key;
      if (r.control) tr.className = "control";
      tr.innerHTML = `<th scope="row">${r.label}</th><td>${c.max}</td><td>${c.p99}</td><td>${c.mean}</td><td>${c.texture}</td>`;
      body.append(tr);
    }
    const hash = data.weldHash ? `weld hash <code>${data.weldHash}</code>${state.seed === DEFAULT_WORLD.seed ? ", the one the demo prints" : ""}. ` : "";
    $("#table-note").innerHTML =
      `Slope break over the seam zone (${data.zoneCells.toLocaleString("en")} cells), deg per 100 m; texture = matched-band roughness over the parents' (1.00 = matched). ` +
      `The rows <code>pnpm --filter @masia-media-lab/island demo</code> prints, from the same function. ${hash}Built in ${(data.buildMs / 1000).toFixed(1)} s in this browser.`;
  }
  for (const tr of body.querySelectorAll<HTMLTableRowElement>("tr")) tr.classList.toggle("on", mini && tr.dataset.key === state.variant);
  $("#numbers").classList.toggle("off", !mini);

  const q = new URLSearchParams();
  if (state.subject !== "mini") q.set("subject", state.subject);
  if (state.variant !== WELD_STATES.before) q.set("weld", state.variant);
  if (state.heat) q.set("heat", "1");
  if (state.view !== "overview") q.set("view", state.view);
  if (state.seed !== DEFAULT_WORLD.seed) q.set("seed", String(state.seed));
  if (state.fps) q.set("fps", "1");
  const s = q.toString();
  history.replaceState(null, "", s ? `?${s}` : location.pathname);
}

// ------------------------------------------------------------------ frame rate (fps=1)

if (state.fps) {
  const el = $("#hud-fps");
  el.hidden = false;
  stage.controls.autoRotate = true;
  stage.controls.autoRotateSpeed = 1.5;
  let last = performance.now();
  let frames = stage.frames;
  setInterval(() => {
    const now = performance.now();
    const fps = ((stage.frames - frames) * 1000) / (now - last);
    last = now;
    frames = stage.frames;
    el.textContent = `${fps.toFixed(0)} fps · ${stage.gpu}`;
    document.body.dataset.fps = fps.toFixed(1);
  }, 2000);
}

sync();
void start();
