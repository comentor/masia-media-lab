/**
 * The comic-flip viewer: the frame at the slider's time, drawn by the same `renderComicFlip` the tests run, with the knobs that
 * change it most. Every change is a patch of the layer's `params`; the panel under the frame shows the patch and what moves.
 */
import { parseLayout } from './layout.ts';
import { COMIC_FLIP_DEFAULTS, LANGS, PANEL_IDS, type ComicFlipParamsInput, type Lang } from './params.ts';
import { comicFlipState, piecesMask, prepareComicFlip, renderComicFlip, type ComicFlipInputs, type PreparedComicFlip } from './scene.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('frame');
const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
const slider = $<HTMLInputElement>('t');
const tOut = $<HTMLOutputElement>('tOut');
const stateOut = $<HTMLPreElement>('state');
const knobs = $<HTMLElement>('knobs');
const playBtn = $<HTMLButtonElement>('play');

async function image(src: string): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const blob = await (await fetch(src)).blob();
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
  g.drawImage(bmp, 0, 0);
  return { width: bmp.width, height: bmp.height, data: g.getImageData(0, 0, bmp.width, bmp.height).data };
}
const json = async (src: string): Promise<unknown> => (await fetch(src)).json();

const layoutRaw = await json('../media/layout.json');
const layout = parseLayout(layoutRaw);
const ids = { images: ['page-before', ...layout.panels.flatMap((p) => [p.before, p.after])] };
const inputs: ComicFlipInputs = {
  images: Object.fromEntries(await Promise.all(ids.images.map(async (id) => [id, await image(`../media/${id}.png`)] as const))),
  json: Object.fromEntries([['layout', layoutRaw], ...(await Promise.all(LANGS.map(async (l) => [`words-${l}`, await json(`../media/words-${l}.json`)] as const)))]),
};
const sceneMs = Object.fromEntries(LANGS.map((l) => [l, (inputs.json[`words-${l}`] as { durMs: number }).durMs])) as Record<Lang, number>;

const patch: Record<string, number | string | boolean> = {};
let prep: PreparedComicFlip | null = null;
let showPieces = false;
const out = ctx.createImageData(1920, 1080);

function prepare(): void {
  const p: ComicFlipParamsInput = { ...patch, durMs: sceneMs[(patch.lang as Lang | undefined) ?? 'en'] } as ComicFlipParamsInput;
  try {
    prep = prepareComicFlip(inputs, p);
    slider.max = String(prep.params.durMs - 1);
  } catch (e) {
    prep = null;
    stateOut.textContent = String(e instanceof Error ? e.message : e);
  }
  draw();
}

function draw(): void {
  if (!prep) return;
  const tMs = Number(slider.value);
  const img = showPieces ? piecesMask(prep) : renderComicFlip(prep, tMs / 1000, out);
  if (img !== out) out.data.set(img.data);
  ctx.putImageData(out, 0, 0);
  tOut.textContent = `${tMs} ms`;
  const st = comicFlipState(prep, tMs / 1000);
  const rows = prep.panels.map((P, j) => {
    const s = st.panels[j];
    return `${P.id}  "${P.word.heard}" @ ${P.word.atMs} ms  ${s?.phase.padEnd(6)}  ${s?.done}/${s?.live} landed`;
  });
  stateOut.textContent = `patch: ${JSON.stringify(patch)}\n${rows.join('\n')}`;
}

function knob(label: string, el: HTMLInputElement | HTMLSelectElement, key: string, read: () => number | string | boolean): void {
  const row = document.createElement('label');
  row.append(label, el);
  knobs.append(row);
  el.addEventListener('change', () => {
    const v = read();
    if (v === (COMIC_FLIP_DEFAULTS as unknown as Record<string, unknown>)[key]) delete patch[key];
    else patch[key] = v;
    prepare();
  });
}
function select(key: string, options: readonly string[]): void {
  const el = document.createElement('select');
  for (const o of options) el.append(new Option(o, o, false, o === (COMIC_FLIP_DEFAULTS as unknown as Record<string, unknown>)[key]));
  knob(key, el, key, () => el.value);
}
function number(key: string, step: number): void {
  const el = document.createElement('input');
  el.type = 'number';
  el.step = String(step);
  el.value = String((COMIC_FLIP_DEFAULTS as unknown as Record<string, number>)[key]);
  knob(key, el, key, () => Number(el.value));
}
function check(key: string): void {
  const el = document.createElement('input');
  el.type = 'checkbox';
  el.checked = Boolean((COMIC_FLIP_DEFAULTS as unknown as Record<string, boolean>)[key]);
  knob(key, el, key, () => el.checked);
}

select('lang', LANGS);
select('wave.anchor', ['start', 'end']);
select('wave.order', ['out', 'in']);
number('wave.ms', 50);
number('wave.flipMs', 10);
number('wave.offsetMs', 50);
number('wave.cx', 10);
number('wave.cy', 10);
number('lattice.sidePx', 5);
check('lattice.mirror');
select('flip.axis', ['dominant', 'radial']);
number('flip.shadowAlpha', 0.05);
number('flip.lift', 0.005);
number('diff.frac', 0.01);
for (const id of PANEL_IDS) check(`${id}.on`);
const piecesRow = document.createElement('label');
const piecesBox = document.createElement('input');
piecesBox.type = 'checkbox';
piecesRow.append('show pieces mask', piecesBox);
knobs.append(piecesRow);
piecesBox.addEventListener('change', () => { showPieces = piecesBox.checked; draw(); });

slider.addEventListener('input', draw);
let playing = 0;
playBtn.addEventListener('click', () => {
  if (playing) { cancelAnimationFrame(playing); playing = 0; playBtn.textContent = 'Play'; return; }
  playBtn.textContent = 'Pause';
  let last = performance.now();
  const step = (now: number): void => {
    const next = Number(slider.value) + (now - last);
    last = now;
    slider.value = String(next >= Number(slider.max) ? 0 : Math.round(next));
    draw();
    playing = requestAnimationFrame(step);
  };
  playing = requestAnimationFrame(step);
});
prepare();
