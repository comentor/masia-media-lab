/**
 * Browser entry of the bake. The page does no animation of its own: `__sphere.frame(t)` poses the rig for layer second t, draws
 * it and hands back the PNG. No requestAnimationFrame, no Date, no Math.random is read for a frame, so a frame is the same
 * whenever and in whatever order it is asked for. The drawing itself is `frame.ts`, which the viewer and the film world call too.
 */
import type * as THREE from 'three';
import { sphereParams, type SphereParamsInput } from './params';
import { buildStage, frameTarget, glRendererName, renderAt, skinTexture, type FrameTarget, type RenderedFrame, type Stage } from './frame';

export interface InitConfig {
  readonly width: number;
  readonly height: number;
  readonly params: SphereParamsInput;
  /** The skin image as a data URL, or null for the bare colour. */
  readonly skin: string | null;
}

export interface PageInfo {
  readonly gl: string;
  readonly triangles: number;
}

// A tripwire, not a guard: every read of Math.random on the page is counted, and a frame reports the reads it made (none, after
// the first draw of a stage). The value read is the browser's own.
let randomReads = 0;
const browserRandom = Math.random.bind(Math);
Math.random = () => { randomReads += 1; return browserRandom(); };

let target: FrameTarget;
let stage: Stage;
let skin: THREE.Texture | null = null;

async function loadSkin(dataUrl: string | null): Promise<THREE.Texture | null> {
  if (!dataUrl) return null;
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  return skinTexture(img);
}

async function init(cfg: InitConfig): Promise<PageInfo> {
  target ??= frameTarget(document.getElementById('c') as HTMLCanvasElement, cfg.width, cfg.height);
  stage?.rig.dispose();
  skin?.dispose();
  skin = await loadSkin(cfg.skin);
  stage = buildStage(sphereParams(cfg.params), skin);
  // One frame now: the first draw compiles the shaders and makes three's helper objects (their UUIDs read Math.random). Every
  // frame asked for afterwards is a steady one, and any second would do here: every draw repaints everything.
  renderAt(target, stage, 0);
  return { gl: glRendererName(target.renderer), triangles: stage.rig.triangles };
}

/** Swap the skin without rebuilding anything else. */
async function setSkin(dataUrl: string | null): Promise<void> {
  const next = await loadSkin(dataUrl);
  stage.rig.setSkin(next);
  skin?.dispose();
  skin = next;
  renderAt(target, stage, 0);
}

function frame(t: number): RenderedFrame & { randomReads: number } {
  const before = randomReads;
  const f = renderAt(target, stage, t);
  return { ...f, randomReads: randomReads - before };
}

export interface SheetCell {
  readonly params: SphereParamsInput;
  readonly skin: string | null;
  readonly t: number;
  readonly label: string;
}

/** Draw every cell at cellW x cellH and lay them out in `cols` columns on one canvas, a label under each; PNG data URL. */
async function sheet(cells: readonly SheetCell[], cols: number, cellW: number, cellH: number, title: string): Promise<string> {
  const rows = Math.ceil(cells.length / cols);
  const labelH = 18;
  const titleH = 26;
  const out = document.createElement('canvas');
  out.width = cols * cellW;
  out.height = titleH + rows * (cellH + labelH);
  const ctx = out.getContext('2d') as CanvasRenderingContext2D;
  ctx.fillStyle = '#0b0f1a';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.fillStyle = '#e6edf5';
  ctx.font = '14px sans-serif';
  ctx.fillText(title, 8, 18);
  const cell = frameTarget(document.createElement('canvas'), cellW, cellH);
  const skins = new Map<string, THREE.Texture | null>();
  for (const [k, c] of cells.entries()) {
    const key = c.skin ?? '';
    if (!skins.has(key)) skins.set(key, await loadSkin(c.skin));
    const s = buildStage(sphereParams(c.params), skins.get(key) ?? null);
    renderAt(cell, s, c.t);
    const x = (k % cols) * cellW;
    const y = titleH + Math.floor(k / cols) * (cellH + labelH);
    ctx.drawImage(cell.renderer.domElement, x, y);
    ctx.fillStyle = '#c9d4e0';
    ctx.font = '12px sans-serif';
    ctx.fillText(c.label, x + 6, y + cellH + 13);
    s.rig.dispose();
  }
  cell.renderer.dispose();
  return out.toDataURL('image/png');
}

/** What the control pack's page (`control-page.ts`) draws its passes from: this page's own renderer and stage, not copies. */
export interface PageInternals {
  readonly target: FrameTarget;
  readonly stage: Stage;
}

function internals(): PageInternals {
  return { target, stage };
}

(window as unknown as { __sphere: object }).__sphere = { init, setSkin, frame, sheet, internals };
