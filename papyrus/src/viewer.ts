/**
 * The papyrus viewer: the frame at the slider's time, drawn by the same `renderPapyrus` the tests run, with the knobs that
 * change it most. The page reads `artifacts.json` and loads every file it lists from `media/`; each knob change is a patch of
 * the layer's `params`, shown under the frame together with what moves. ← / → step one frame at 25 fps.
 * The query string opens the page on a moment and a patch: `?t=18000&lang=uk&settle.lastEndMs=24000`.
 */
import { LANGS, PAPYRUS_DEFAULTS, type Lang, type PapyrusParamsInput } from './params.ts';
import { papyrusState, preparePapyrus, renderPapyrus, type PapyrusInputs, type PreparedPapyrus } from './scene.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('frame');
const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
const slider = $<HTMLInputElement>('t');
const tOut = $<HTMLOutputElement>('tOut');
const stateOut = $<HTMLPreElement>('state');
const knobs = $<HTMLElement>('knobs');
const playBtn = $<HTMLButtonElement>('play');
const DEFAULTS = PAPYRUS_DEFAULTS as unknown as Record<string, number | string>;
const FRAME_MS = 40;

async function image(src: string): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const blob = await (await fetch(src)).blob();
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
  g.drawImage(bmp, 0, 0);
  return { width: bmp.width, height: bmp.height, data: g.getImageData(0, 0, bmp.width, bmp.height).data };
}

/** Every artifact of the package that lives in `media/`, loaded by its kind. */
async function loadInputs(): Promise<PapyrusInputs> {
  const list = (await (await fetch('../artifacts.json')).json()) as { id: string; kind: string; src: string }[];
  const local = list.filter((a) => a.src.startsWith('../../papyrus/media/')).map((a) => ({ ...a, url: `../media/${a.src.split('/').pop()}` }));
  const of = (kinds: string[]) => local.filter((a) => kinds.includes(a.kind));
  const [images, json, bytes] = await Promise.all([
    Promise.all(of(['image', 'texture']).map(async (a) => [a.id, await image(a.url)] as const)),
    Promise.all(of(['data']).map(async (a) => [a.id, await (await fetch(a.url)).json()] as const)),
    Promise.all(of(['model']).map(async (a) => [a.id, new Uint8Array(await (await fetch(a.url)).arrayBuffer())] as const)),
  ]);
  return { images: Object.fromEntries(images), json: Object.fromEntries(json), bytes: Object.fromEntries(bytes) };
}

const inputs = await loadInputs();
const sceneMs = Object.fromEntries(LANGS.map((l) => [l, (inputs.json[`words-${l}`] as { durMs: number }).durMs])) as Record<Lang, number>;

const query = new URLSearchParams(location.search);
const patch: Record<string, number | string> = {};
for (const [k, v] of query) if (k !== 't') patch[k] = v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : v;
slider.max = String(Math.max(...Object.values(sceneMs)) - 1);
if (query.has('t')) slider.value = String(Number(query.get('t')));
let prep: PreparedPapyrus | null = null;
const out = ctx.createImageData(1920, 1080);

function prepare(): void {
  const p = { ...patch, durMs: sceneMs[(patch.lang as Lang | undefined) ?? 'en'] } as PapyrusParamsInput;
  try {
    prep = preparePapyrus(inputs, p);
    slider.max = String(prep.params.durMs - 1);
    if (Number(slider.value) > Number(slider.max)) slider.value = slider.max;
  } catch (e) {
    prep = null;
    stateOut.textContent = String(e instanceof Error ? e.message : e);
    return;
  }
  draw();
}

const f2 = (v: number): string => v.toFixed(2);

function draw(): void {
  if (!prep) return;
  const tMs = Number(slider.value);
  const img = renderPapyrus(prep, tMs / 1000, out);
  if (img !== out) out.data.set(img.data);
  ctx.putImageData(out, 0, 0);
  tOut.textContent = `${tMs} ms · f${Math.floor(tMs / FRAME_MS)}`;
  const st = papyrusState(prep, tMs / 1000);
  const stones = st.stones
    .map((s, i) => (s.visible ? `${prep?.layout.items[i]?.ch ?? '?'} ${s.rest ? 'rest' : 'spin'} face ${st.facing[i]?.face} ${f2(st.facing[i]?.share ?? 0)}` : null))
    .filter(Boolean);
  stateOut.textContent = [
    `patch: ${JSON.stringify(patch)}`,
    `phase ${st.phase} · pulse ${f2(st.pulse)} · sheet open ${f2(st.papyrus.u)} · rollers ${f2(st.papyrus.alpha)} · fists ${f2(st.hands.alpha)} · hallelujah ${f2(st.hallelujah)}`,
    stones.length ? stones.join('\n') : 'no stones yet',
  ].join('\n');
}

function knob(key: string, el: HTMLInputElement | HTMLSelectElement, read: () => number | string): void {
  const row = document.createElement('label');
  row.append(key, el);
  knobs.append(row);
  el.addEventListener('change', () => {
    const v = read();
    if (v === DEFAULTS[key]) delete patch[key];
    else patch[key] = v;
    prepare();
  });
}
function select(key: string, options: readonly string[]): void {
  const el = document.createElement('select');
  for (const o of options) el.append(new Option(o, o, false, o === (patch[key] ?? DEFAULTS[key])));
  knob(key, el, () => el.value);
}
function number(key: string, step: number): void {
  const el = document.createElement('input');
  el.type = 'number';
  el.step = String(step);
  el.value = String(patch[key] ?? DEFAULTS[key]);
  knob(key, el, () => Number(el.value));
}
function text(key: string): void {
  const el = document.createElement('input');
  el.type = 'text';
  el.value = String(patch[key] ?? DEFAULTS[key]);
  knob(key, el, () => el.value);
}

select('lang', LANGS);
for (const l of LANGS) text(`text.${l}`);
number('reassemble.sidePx', 5);
number('peel.waveMs', 100);
number('land.waveMs', 100);
number('papyrus.r0', 2);
number('puzzle.waveMs', 100);
number('puzzle.glass', 0.01);
number('stones.sizeFrac', 0.02);
number('stones.maxOneRow', 1);
number('stones.spin', 0.1);
number('settle.startMs', 100);
number('settle.lastEndMs', 100);
number('settle.durMs', 50);
number('letter.fullDeg', 1);
number('letter.goneDeg', 1);
number('light.hue', 5);
number('light.span', 10);
number('hallelujah.rays', 1);
number('hallelujah.sparkles', 10);

slider.addEventListener('input', draw);
addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (document.activeElement instanceof HTMLInputElement && document.activeElement !== slider) return;
  e.preventDefault();
  const next = Number(slider.value) + (e.key === 'ArrowRight' ? FRAME_MS : -FRAME_MS);
  slider.value = String(Math.max(0, Math.min(Number(slider.max), next)));
  draw();
});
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
