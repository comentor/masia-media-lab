/**
 * The control bench and the hosted models, with no network and no GPU: the three hosted adapters (replicate, runway, topaz) on recorded
 * answers from a server in this process (what each sends, in what order, with which key, priced before it is sent, the key kept off
 * every file), the control switch of comfy-wan against gen's fake ComfyUI (no control video uploaded, none in the graph), the fake
 * adapter's side without control, the bench's record, sheet and table, and its command. Everything that encodes or fits an mp4 needs
 * ffmpeg with libx264: it skips without it unless MML_REQUIRE_RENDER is set.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { platformOf, thresholdsHash, type GitRunner } from '@masia-media-lab/gates';
import { encodePng, startFakeComfy } from '@masia-media-lab/gen';
import { adapterIds, adapterOf } from '../src/adapter.ts';
import { H100_USD_PER_S, LTX_DISTILLED, LTX_FPS, LTX_FRAMES, LTX_ICLORA, distilledFrame } from '../src/adapters/replicate.ts';
import { OFF_RATIO, RUNWAY_PAIRS, RUNWAY_VERSION, runwayInputSize, runwayPrice } from '../src/adapters/runway.ts';
import { scaleStep, TOPAZ_MODEL, topazPrice } from '../src/adapters/topaz.ts';
import { benchMain } from '../src/bench-cli.ts';
import { benchRecords, benchTable, recordProblems, recordProvenance, RETIRED_PACKS, runBench, TABLE_END, TABLE_START, withoutPaths, writeTableInto, type BenchRecord } from '../src/bench.ts';
import { FFMPEG } from '../src/control.ts';
import { beautyVideo, controlOf, fitClip, maxCostOf, resampleIndexes, targetOf } from '../src/hosted.ts';
import { grey8Png, readControlPack, writeControlPack, type PackInput } from '../src/pack.ts';
import { runPass, underText } from '../src/pass.ts';
import { loadWorkflow, restyleRequest, withoutControl, type RestyleSpec, MODEL_FILES, NEGATIVE_PROMPT, PROMPT, SAMPLING } from '../src/workflow.ts';
import { REQUIRE_RENDER } from './env.ts';

const W = 192;
const H = 112;
const N = 9;

/** Three discs that move: frame k has them k steps along (the pass test's pack, without depth). */
function discs(place: number): { frame: Uint8Array; ids: Uint8Array } {
  const all = [
    { cx: 40 + 3 * place, cy: 40, r: 18, rgb: [230, 80, 60], id: 1 },
    { cx: 104 + 2 * place, cy: 72, r: 22, rgb: [60, 160, 230], id: 2 },
    { cx: 160 - 2 * place, cy: 34, r: 14, rgb: [240, 220, 90], id: 3 },
  ];
  const rgba = new Uint8Array(W * H * 4);
  const ids = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const d = all.find((c) => (x - c.cx) ** 2 + (y - c.cy) ** 2 <= c.r * c.r);
      rgba.set(d ? [...d.rgb, 255] : [0, 0, 0, 255], (y * W + x) * 4);
      ids[y * W + x] = d?.id ?? 0;
    }
  }
  return { frame: encodePng({ width: W, height: H, data: rgba }), ids: grey8Png(W, H, ids) };
}
const packInput = (): PackInput => {
  const d = Array.from({ length: N }, (_, i) => discs(i));
  return { engine: 'discs-2d', fps: 16, width: W, height: H, written: d.map((_, i) => i), frames: d.map((x) => x.frame), masks: d.map((x) => x.ids), legend: [{ id: 0, name: 'sky' }] };
};

const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false);

let root: string;
let pack: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mml-neural-bench-'));
  pack = join(root, 'pack');
  await writeControlPack(pack, packInput());
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('the prices and the settings of the hosted models', () => {
  it('prices a Runway run from its whole seconds out and its seconds of input video, each model at its rate and its least', () => {
    expect(runwayPrice('seedance2_5_flash', 81 / 16, 81 / 16)).toBe(171);
    expect(runwayPrice('seedance2_5_flash', 0, 5)).toBe(100);
    expect(runwayPrice('seedance2_5_flash', 0, 1)).toBe(52);
    expect(runwayPrice('aleph2', 81 / 16, 81 / 16)).toBe(168);
    expect(runwayPrice('aleph2', 1, 1)).toBe(56);
    expect(runwayPrice('gen4.5', 0, 5)).toBe(60);
  });

  it('scales a Runway input under 480p up to it, the proportions kept, and leaves a large one alone', () => {
    expect(runwayInputSize(832, 480)).toEqual({ width: 854, height: 494 });
    expect(runwayInputSize(480, 832)).toEqual({ width: 494, height: 854 });
    expect(runwayInputSize(192, 112)).toEqual({ width: 854, height: 500 });
    expect(runwayInputSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(runwayInputSize(854, 480)).toEqual({ width: 854, height: 480 });
  });

  it('prices a Topaz upscale by the gigapixel at its scale step, a credit at least', () => {
    expect([1, 1.2, 1.5, 2, 2.4, 3, 4].map(scaleStep)).toEqual([1, 1, 2, 2, 2, 4, 4]);
    expect(topazPrice(832, 480, 81, 2)).toBe(1);
    expect(topazPrice(1920, 1080, 1000, 2)).toBe(Math.ceil((2 * 3840 * 2160 * 1000) / 1024 ** 3));
  });

  it('asks the distilled LTX for the aspect and height nearest the pack', () => {
    expect(distilledFrame(1248, 704)).toEqual({ aspect_ratio: '16:9', resolution: 720 });
    expect(distilledFrame(832, 480)).toEqual({ aspect_ratio: '16:9', resolution: 480 });
    expect(distilledFrame(480, 832)).toEqual({ aspect_ratio: '9:16', resolution: 480 });
  });

  it('holds frames to change the rate, the same seconds either way', () => {
    expect(resampleIndexes(4, 16, 24)).toEqual([0, 1, 1, 2, 3, 3]);
    expect(resampleIndexes(81, 16, 24)).toHaveLength(LTX_FRAMES + 1);
  });

  it('reads the switch and the price limit, and refuses what is neither', () => {
    expect(controlOf('x', {})).toBe('on');
    expect(controlOf('x', { control: 'off' })).toBe('off');
    expect(() => controlOf('x', { control: 'maybe' })).toThrow(/control is on or off/);
    expect(maxCostOf('x', {})).toBeNull();
    expect(maxCostOf('x', { maxCost: '0.5' })).toBe(0.5);
    expect(() => maxCostOf('x', { maxCost: '-1' })).toThrow(/maxCost/);
  });

  it('are three more files in the registry, each with the one key it reads', async () => {
    expect(await adapterIds()).toEqual(['comfy-wan', 'fake', 'fake-ends', 'replicate', 'runway', 'topaz']);
    expect((await adapterOf('replicate')).describe()).toMatchObject({ needs: 'api-key', needsEnv: ['REPLICATE_API_TOKEN'], model: 'ltx-video-13b-0.9.7+iclora-depth' });
    expect((await adapterOf('replicate', { control: 'off' })).describe()).toMatchObject({ model: 'ltx-video-13b-0.9.7-distilled' });
    expect((await adapterOf('runway')).describe()).toMatchObject({ needsEnv: ['RUNWAY_API_KEY'], model: 'aleph2+edit' });
    expect((await adapterOf('runway', { control: 'off' })).describe()).toMatchObject({ model: 'gen4.5+first-frame' });
    expect((await adapterOf('runway', { models: 'seedance' })).describe()).toMatchObject({ model: 'seedance2_5_flash+edit' });
    await expect(adapterOf('runway', { models: 'gen3' })).rejects.toThrow(/models is aleph or seedance, got gen3/);
    expect((await adapterOf('topaz', { control: 'off' })).describe()).toMatchObject({ needsEnv: ['TOPAZ_API_KEY'], model: 'topaz-source-as-is' });
    await expect(adapterOf('replicate', { controlType: 'normals' })).rejects.toThrow(/controlType/);
    await expect(adapterOf('topaz', { scale: 1 })).rejects.toThrow(/scale/);
    await expect(adapterOf('runway', { url: 'not an address' })).rejects.toThrow(/not an address/);
  });

  it('keeps the paths of this machine off a published line, and web addresses on it', () => {
    expect(withoutPaths('the source F:\\work\\runs\\with\\output.mp4 as it is')).toBe('the source …/with/output.mp4 as it is');
    expect(withoutPaths('see /home/someone/runs/a/b.mp4, then')).toBe('see …/a/b.mp4, then');
    expect(withoutPaths('from https://api.example.com/v1/x at 16:9')).toBe('from https://api.example.com/v1/x at 16:9');
  });
});

describe('the comfy-wan graph without control', () => {
  type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  const spec: RestyleSpec = {
    seed: 7, width: 832, height: 480, frames: 81, fps: 16, steps: SAMPLING.steps, cfg: SAMPLING.cfg, shift: SAMPLING.shift,
    sampler: SAMPLING.sampler, scheduler: SAMPLING.scheduler, prompt: PROMPT, negative: NEGATIVE_PROMPT, models: { ...MODEL_FILES },
  };
  const artifact = (name: string) => ({ name, sha256: 'ab'.repeat(32), bytes: 1 }) as unknown as Parameters<typeof restyleRequest>[2] & object;

  it('leaves control_video of the conditioning node unconnected and drops its loaders, in both graphs, and nothing else', async () => {
    for (const model of ['5b', '14b'] as const) {
      const workflow = await loadWorkflow(model);
      const plain = workflow as unknown as Graph;
      const graph = withoutControl(workflow) as unknown as Graph;
      expect(Object.values(graph).map((n) => n.class_type)).not.toContain('LoadVideo');
      expect(Object.values(graph).map((n) => n.class_type)).not.toContain('GetVideoComponents');
      const node = Object.values(graph).find((n) => n.class_type === 'Wan22FunControlToVideo')!;
      expect(node.inputs).not.toHaveProperty('control_video');
      expect(node.inputs).toHaveProperty('ref_image');
      expect(Object.keys(graph)).toEqual(Object.keys(plain).filter((id) => !['LoadVideo', 'GetVideoComponents'].includes(plain[id]!.class_type)));
      expect(() => withoutControl(withoutControl(workflow))).toThrow(/no control video/);
    }
  });

  it('is asked for with a reference and no control video, and refuses a control video it would not read', async () => {
    const workflow = await loadWorkflow();
    const request = restyleRequest({ ...spec, noControl: true }, workflow, artifact('ref.png'), null);
    expect(Object.keys(request.inputs ?? {})).toEqual(['ref_image']);
    expect(JSON.stringify(request.params?.['workflow'])).not.toContain('{{control_video}}');
    expect(() => restyleRequest({ ...spec, noControl: true }, workflow, artifact('ref.png'), artifact('control.mp4'))).toThrow();
    expect(() => restyleRequest(spec, workflow, artifact('ref.png'), null)).toThrow();
  });
});

// the bench cuts its sheets and reads its clips with ffmpeg: without one these skip, unless MML_REQUIRE_RENDER is set
const ffmpeg = spawnSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
const why = ffmpeg.error || ffmpeg.status !== 0 ? 'ffmpeg is not on the PATH' : !ffmpeg.stdout.includes('libx264') ? 'this ffmpeg has no libx264 encoder' : null;
if (why !== null && process.env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the hosted-model tests may not skip, but ${why}.`);

describe.skipIf(why !== null)('a bench with the fake adapter', () => {
  let record: BenchRecord;
  beforeAll(async () => {
    record = await runBench({ pack, adapter: 'fake', out: join(root, 'bench-fake'), record: join(root, 'records', 'discs', 'fake'), scene: 'discs', seed: 3, prompt: 'three discs' });
  });

  it('runs both sides on the same seed: with the pack\'s frames the shapes hold, with the first frame alone they drift off', () => {
    expect(record).toMatchObject({ kind: 'control-bench', scene: 'discs', clip: 'discs-s3', label: 'fake', adapter: 'fake', where: 'this machine', seed: 3, prompt: 'three discs' });
    expect(record.pack).toMatchObject({ engine: 'discs-2d', frames: N, width: W, height: H });
    expect(record.sides.with?.pass).toBe(true);
    expect(record.sides.with?.gates.shape.status).toBe('PASS');
    expect(record.sides.without?.pass).toBe(false);
    expect(record.sides.without?.gates.shape.status).toBe('FAIL');
    expect(record.sides.without?.gates.shape.worstFrame).toBe(N - 1);
    expect(record.sides.without?.what).toMatch(/first frame, held/);
    expect(JSON.stringify(record)).not.toMatch(/mml-neural-bench-/);
  });

  it('says where each side came from: the commit, whether the tree was clean, the thresholds\' hash, the platform', () => {
    for (const arm of ['with', 'without'] as const) {
      const p = record.sides[arm]!.provenance!;
      expect(p.thresholdsHash).toBe(thresholdsHash());
      expect(p.platform).toEqual(platformOf());
      if (p.commit === null) expect(p.gitNote).toMatch(/^git unavailable: /);
      else {
        expect(p.commit).toMatch(/^[0-9a-f]{40}$/);
        expect(typeof p.clean).toBe('boolean');
      }
    }
    expect(recordProblems(record)).toEqual([]);
  });

  it('writes its record beside a sheet, and a side run later joins the record of the same clip', async () => {
    const dir = join(root, 'records', 'discs', 'fake');
    expect(JSON.parse(await readFile(join(dir, 'bench.json'), 'utf8'))).toEqual(record);
    const again = await runBench({ pack, adapter: 'fake', out: join(root, 'bench-fake-2'), record: dir, scene: 'discs', seed: 3, prompt: 'three discs', arms: ['without'] });
    expect(again.sides.with).toEqual(record.sides.with);
    const other = await runBench({ pack, adapter: 'fake', out: join(root, 'bench-fake-3'), record: dir, scene: 'discs', seed: 4, arms: ['with'] });
    expect(other.sides.without).toBeUndefined();
    await runBench({ pack, adapter: 'fake', out: join(root, 'bench-fake-4'), record: join(root, 'records', 'discs', 'fake-s5'), scene: 'discs', seed: 5 });
  });

  it('becomes a table: a row per scene, model and side, N runs each, with what N is said above it', async () => {
    const found = await benchRecords(join(root, 'records'));
    expect(found.map((f) => f.path)).toEqual(['discs/fake/bench.json', 'discs/fake-s5/bench.json']);
    const table = benchTable(found.map((f) => f.record));
    const lines = table.split('\n');
    expect(lines[0]).toMatch(/^3 runs from 2 records\. \*\*N is the number of runs in the row; each is one run of one clip with one seed/);
    expect(lines[2]).toBe('| scene | model | control | shape gate (pass/N · frames under 0.65 · under the relative bar · worst · median) | sky lit share (not judged) | flicker | N | price |');
    expect(lines.slice(4)).toHaveLength(2);
    expect(lines[4]).toMatch(/^\| discs \| fake \| with \| \*\*2\/2 pass\*\* · 0\/18 under 0\.65(?: · 0\/18 \(relative bar\))? · worst 0\.\d\d · median 0\.\d\d \| .* \| 2 SKIP \| 2 \| this machine \|$/);
    expect(lines[5]).toMatch(/^\| discs \| fake \| without \| \*\*0\/1 pass\*\* · [1-9]\/9 under 0\.65(?: · [1-9]\/9 \(relative bar\))? · /);
  });

  it('marks the rows read from a pack no command writes any more, and says what the mark means', async () => {
    const [a, b] = (await benchRecords(join(root, 'records'))).map((f) => f.record);
    const moved: BenchRecord = { ...b!, scene: 'discs2', pack: { ...b!.pack, contentHash: 'retired' } };
    const lines = benchTable([a!, moved], new Set(['retired'])).split('\n');
    expect(lines[0]).toContain('A scene marked *old pack* was read from a pack no command writes any more');
    expect(lines.filter((l) => l.startsWith('| discs2, *old pack* | fake |')).length).toBeGreaterThan(0);
    expect(lines.filter((l) => l.startsWith('| discs | fake |')).length).toBeGreaterThan(0);
    expect(benchTable([a!])).not.toContain('old pack');
  });

  it('marks the published rows still read from a retired pack, and only those; every retired pack is one a published record reads', async () => {
    const records = (await benchRecords(join(import.meta.dirname, '..', 'bench'))).map((f) => f.record);
    const old = new Set(records.filter((r) => RETIRED_PACKS.has(r.pack.contentHash)).map((r) => `| ${r.scene}, *old pack* | ${r.label} |`));
    const rows = benchTable(records).split('\n').filter((l) => l.startsWith('| city') || l.startsWith('| island'));
    for (const row of rows) expect(row.includes('*old pack*'), row).toBe([...old].some((head) => row.startsWith(head)));
    for (const hash of RETIRED_PACKS) expect(records.some((r) => r.pack.contentHash === hash), hash).toBe(true);
    expect(rows.filter((l) => l.startsWith('| city |')).length).toBe(rows.filter((l) => l.startsWith('| city')).length);
  });

  it('puts the table between the README\'s markers and nowhere else', async () => {
    const file = join(root, 'README.md');
    await writeFile(file, `# Bench\n\n${TABLE_START}\nold\n${TABLE_END}\n\nbelow\n`);
    await writeTableInto(file, '| a |\n|---|');
    expect(await readFile(file, 'utf8')).toBe(`# Bench\n\n${TABLE_START}\n| a |\n|---|\n${TABLE_END}\n\nbelow\n`);
    await writeFile(join(root, 'plain.md'), '# no markers\n');
    await expect(writeTableInto(join(root, 'plain.md'), 'x')).rejects.toThrow(/no <!-- bench-table -->/);
  });
});

describe('a record that is not what the table reads', () => {
  const good = async (): Promise<BenchRecord> => (await benchRecords(join(import.meta.dirname, '..', 'bench')))[0]!.record;
  const put = async (name: string, body: string): Promise<string> => {
    const dir = join(root, 'corrupt', name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'bench.json'), body);
    return dir;
  };

  it('is named by the table, whatever is wrong with it: no JSON, a file of another kind, a shape the table cannot read', async () => {
    const r = await good();
    const withoutSide = { ...r, sides: { with: { ...r.sides.with!, gates: { shape: { status: 'PASS' } } } } };
    const cases: Array<[string, string, RegExp]> = [
      ['truncated', '{"kind": "control-bench", "ver', /bench\.json is not JSON/],
      ['empty', '', /bench\.json is not JSON/],
      ['other-kind', JSON.stringify({ kind: 'something-else' }), /not a record of a control bench: kind is not "control-bench"/],
      ['array', '[]', /not a record of a control bench: it is not an object/],
      ['no-sides', JSON.stringify({ ...r, sides: {} }), /sides has neither with nor without/],
      ['no-numbers', JSON.stringify(withoutSide), /sides\.with\.gates\.shape\.worstCorrelation is not a number/],
      ['no-scene', JSON.stringify({ ...r, scene: undefined }), /scene is not a name/],
    ];
    for (const [name, body, message] of cases) {
      const dir = await put(name, body);
      await expect(benchRecords(dir), name).rejects.toThrow(message);
      await expect(benchRecords(dir), name).rejects.toThrow(join(dir, 'bench.json'));
    }
  });

  it('is named when one corrupt record sits among good ones, not skipped', async () => {
    const r = await good();
    const dir = join(root, 'among');
    await mkdir(join(dir, 'a'), { recursive: true });
    await mkdir(join(dir, 'b'), { recursive: true });
    await writeFile(join(dir, 'a', 'bench.json'), JSON.stringify(r));
    await writeFile(join(dir, 'b', 'bench.json'), '{nope');
    await expect(benchRecords(dir)).rejects.toThrow(join(dir, 'b', 'bench.json'));
  });

  it('is named when the same run is recorded twice, since the table would count it twice', async () => {
    const r = await good();
    const dir = join(root, 'twice');
    for (const name of ['a', 'b']) {
      await mkdir(join(dir, name), { recursive: true });
      await writeFile(join(dir, name, 'bench.json'), JSON.stringify(r));
    }
    await expect(benchRecords(dir)).rejects.toThrow(new RegExp(`${join(dir, 'b', 'bench.json')} records the same run as ${join(dir, 'a', 'bench.json')}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });

  it('is not written over by a bench that would keep its sides: runBench stops and names the file', async () => {
    for (const [name, body] of [['bench-bad-json', '{"kind":'], ['bench-other-kind', '{"kind":"x"}']] as const) {
      const dir = await put(name, body);
      await expect(runBench({ pack, adapter: 'fake', out: join(root, `${name}-out`), record: dir, scene: 'discs', seed: 3 })).rejects.toThrow(join(dir, 'bench.json'));
      expect(await readFile(join(dir, 'bench.json'), 'utf8')).toBe(body);
    }
  });

  it('is reported by the table command with the file in its message, and exit code 2', async () => {
    const dir = await put('cmd', '{nope');
    const errs: string[] = [];
    expect(await benchMain(['table', '--dir', dir], () => undefined, (l) => void errs.push(l))).toBe(2);
    expect(errs.join('\n')).toContain(join(dir, 'bench.json'));
  });

  it('says what it finds wrong, and nothing of a published record', async () => {
    expect(recordProblems(await good())).toEqual([]);
    const r = await good();
    const bad = { ...r, sides: { with: { ...r.sides.with!, provenance: { commit: 7, clean: 'yes', platform: {} } } } };
    expect(recordProblems(bad)).toEqual([
      'sides.with.provenance.commit is neither null nor a commit',
      'sides.with.provenance.clean is neither null nor true or false',
      'sides.with.provenance.thresholdsHash is missing',
      'sides.with.provenance.platform is not an os, an arch and a Node version',
    ]);
    expect(recordProblems({ ...(await good()), seed: 'one', where: 'moon' })).toEqual(['where is neither "this machine" nor "provider"', 'seed is not a number']);
  });
});

describe('the published table', () => {
  it('is the output of `bench table` over the published records: README.md holds nothing the records do not say', async () => {
    const neural = join(import.meta.dirname, '..');
    const text = await readFile(join(neural, 'README.md'), 'utf8');
    const a = text.indexOf(TABLE_START);
    const b = text.indexOf(TABLE_END);
    expect(a, `README.md has ${TABLE_START}`).toBeGreaterThanOrEqual(0);
    expect(b, `README.md has ${TABLE_END} after it`).toBeGreaterThan(a);
    const lines: string[] = [];
    expect(await benchMain(['table', '--dir', join(neural, 'bench')], (l) => void lines.push(l), () => undefined)).toBe(0);
    const readme = text.slice(a + TABLE_START.length, b).trim();
    expect(readme.split('\n')).toEqual(lines.join('\n').trim().split('\n'));
    expect(readme).toBe(benchTable((await benchRecords(join(neural, 'bench'))).map((f) => f.record)));
  });
});

describe.skipIf(why !== null)('the bench command', () => {
  it('runs a pair, prints its rows, makes the table of a folder, and refuses a control set by hand', async () => {
    const lines: string[] = [];
    const errs: string[] = [];
    const say = (l: string): void => void lines.push(l);
    const err = (l: string): void => void errs.push(l);
    const dir = join(root, 'cli');
    expect(await benchMain(['--', '--pack', pack, '--adapter', 'fake', '--scene', 'discs', '--out', join(dir, 'runs'), '--record', join(dir, 'records', 'fake'), '--seed', '2', '--label', 'no model'], say, err)).toBe(0);
    expect(lines.join('\n').split('\n').filter((l) => l.startsWith('| discs | no model |'))).toHaveLength(2);
    lines.length = 0;
    expect(await benchMain(['table', '--dir', join(dir, 'records')], say, err)).toBe(0);
    expect(lines.join('\n')).toMatch(/^2 runs from 1 records/);
    await writeFile(join(dir, 'README.md'), `${TABLE_START}\n${TABLE_END}\n`);
    expect(await benchMain(['table', '--dir', join(dir, 'records'), '--write', join(dir, 'README.md')], say, err)).toBe(0);
    expect(await readFile(join(dir, 'README.md'), 'utf8')).toMatch(/\| discs \| no model \| without \|/);
    expect(await benchMain(['--pack', pack, '--adapter', 'fake', '--scene', 'discs', '--out', join(dir, 'x'), '--set', 'control=off'], say, err)).toBe(2);
    expect(errs.at(-1)).toMatch(/^control is what the bench sets/);
    expect(await benchMain(['--pack', pack, '--adapter', 'fake', '--out', join(dir, 'x')], say, err)).toBe(2);
    expect(errs.at(-1)).toMatch(/^--scene <name> is required/);
    expect(await benchMain(['--pack', pack, '--adapter', 'fake', '--scene', 'Discs!', '--out', join(dir, 'x')], say, err)).toBe(2);
    expect(errs.at(-1)).toMatch(/short lower-case name/);
    expect(await benchMain(['table', '--dir', join(dir, 'runs', 'with', 'frames')], say, err)).toBe(2);
    expect(errs.at(-1)).toMatch(/^no bench\.json under/);
  });
});


interface Answer { readonly status: number; readonly json?: unknown; readonly body?: Uint8Array; readonly headers?: Record<string, string> }
interface Asked { readonly what: string; readonly headers: Record<string, string | string[] | undefined>; readonly body: Buffer }

/** A provider that answers from a recording: each request gets the next answer recorded for it (the last one again when they run out). */
async function recorded() {
  const asked: Asked[] = [];
  const served = new Map<string, number>();
  let answers: Record<string, readonly Answer[]> = {};
  const server = createServer((req, res) => {
    const what = `${req.method} ${req.url}`;
    const parts: Buffer[] = [];
    req.on('data', (d: Buffer) => parts.push(d));
    req.on('end', () => {
      asked.push({ what, headers: req.headers, body: Buffer.concat(parts) });
      const list = answers[what];
      if (!list) return void res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `no recording for ${what}` }));
      const k = served.get(what) ?? 0;
      served.set(what, k + 1);
      const a = list[Math.min(k, list.length - 1)]!;
      if (a.body) return void res.writeHead(a.status, { 'content-type': 'video/mp4', ...a.headers }).end(a.body);
      res.writeHead(a.status, { 'content-type': 'application/json', ...a.headers }).end(a.json === undefined ? '' : JSON.stringify(a.json));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    asked,
    answer(next: Record<string, readonly Answer[]>): void {
      answers = next;
      served.clear();
      asked.length = 0;
    },
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

const KEYS = { REPLICATE_API_TOKEN: 'recorded-replicate-key-0001', RUNWAY_API_KEY: 'recorded-runway-key-0002', TOPAZ_API_KEY: 'recorded-topaz-key-0003' } as const;

describe.skipIf(why !== null)('the hosted models on recorded answers', () => {
  let service: Awaited<ReturnType<typeof recorded>>;
  /** The pack's own frames as the provider's clip: 24 fps for LTX, 16 for the others. */
  let clip24: Uint8Array;
  let clip16: Uint8Array;
  beforeAll(async () => {
    service = await recorded();
    const p = await readControlPack(pack);
    clip24 = await beautyVideo(p, 16, join(root, 'clip24.mp4'), 24);
    clip16 = await beautyVideo(p, 16, join(root, 'clip16.mp4'));
    for (const [k, v] of Object.entries(KEYS)) process.env[k] = v;
  });
  afterAll(async () => {
    for (const k of Object.keys(KEYS)) delete process.env[k];
    await service.close();
  });

  const keptOff = async (out: string): Promise<void> => {
    for (const file of [join(out, 'run.json'), join(out, 'adapter', 'job.json')]) {
      const text = await readFile(file, 'utf8');
      for (const key of Object.values(KEYS)) expect(text).not.toContain(key);
    }
  };

  it('fits a clip of another rate to the pack: frame k is the frame shown at k / fps', async () => {
    const fitted = await fitClip(clip24, targetOf(await readControlPack(pack)), 16, join(root, 'fit'));
    expect(fitted.frames).toHaveLength(N);
    expect(fitted.note).toMatch(/^the clip came back 192x112 at 24 fps; scaled to 192x112 and sampled at 16 fps$/);
    const short = await fitClip(clip16, { width: W, height: H, count: N + 3 }, 16, join(root, 'fit-short'));
    expect(short.frames).toHaveLength(N + 3);
    expect(short.note).toMatch(/3 frames short, its last frame held/);
  });

  it('reads a clip with the frame count of the pack frame for frame when asked, whatever rate it says; any other clip by time', async () => {
    const p = await readControlPack(pack);
    const relabelled = await beautyVideo(p, 24, join(root, 'relabelled.mp4')); // the pack's N frames, said to be at 24 fps
    const byTime = await fitClip(relabelled, targetOf(p), 16, join(root, 'fit-by-time'));
    expect(byTime.note).toMatch(/sampled at 16 fps; it was \d+ frames short/);
    const byFrame = await fitClip(relabelled, targetOf(p), 16, join(root, 'fit-by-frame'), { frameForFrame: true });
    expect(byFrame.note.endsWith(`at 24 fps; scaled to 192x112 and read frame for frame (it has the input's ${N} frames)`)).toBe(true);
    const b64 = (fit: { frames: Uint8Array[] }): string[] => fit.frames.map((x) => Buffer.from(x).toString('base64'));
    expect(new Set(b64(byFrame)).size).toBe(N); // every frame its own: none dropped, none held
    expect(b64(byTime).at(-1)).toBe(b64(byTime).at(-2)); // by time the clip ends early, its last frame held
    const other = await fitClip(clip24, targetOf(p), 16, join(root, 'fit-other'), { frameForFrame: true });
    expect(other.note).toMatch(/sampled at 16 fps$/);
  });

  it('replicate: the IC-LoRA with the beauty frames as its reference video, then the distilled model from text, each priced by its seconds', async () => {
    const out = join(root, 'replicate-on');
    service.answer({
      'POST /v1/files': [{ status: 201, json: { id: 'file-1', urls: { get: `${service.url}/files/reference.mp4` } } }],
      'POST /v1/predictions': [{ status: 201, json: { id: 'p-1', status: 'starting' } }],
      'GET /v1/predictions/p-1': [{ status: 200, json: { id: 'p-1', status: 'processing' } }, { status: 200, json: { id: 'p-1', status: 'succeeded', output: `${service.url}/out/p-1.mp4`, metrics: { predict_time: 40 } } }],
      'GET /out/p-1.mp4': [{ status: 200, body: clip24 }],
    });
    const on = await runPass({ pack, adapter: 'replicate', adapterConfig: { url: service.url, pollMs: 5, inlineMax: 0, maxCost: 1 }, out, seed: 9, prompt: 'discs', video: false });
    expect(service.asked.map((a) => a.what)).toEqual(['POST /v1/files', 'POST /v1/predictions', 'GET /v1/predictions/p-1', 'GET /v1/predictions/p-1', 'GET /out/p-1.mp4']);
    expect(service.asked.slice(0, 4).every((a) => a.headers.authorization === `Bearer ${KEYS.REPLICATE_API_TOKEN}`)).toBe(true);
    expect(service.asked[4]!.headers.authorization).toBeUndefined(); // the clip's address is fetched without the key
    const sent = JSON.parse(service.asked[1]!.body.toString('utf8')) as { version: string; input: Record<string, unknown> };
    expect(sent).toEqual({ version: LTX_ICLORA.version, input: { reference_video: `${service.url}/files/reference.mp4`, control_type: 'depth', prompt: 'discs', num_frames: LTX_FRAMES, fps: LTX_FPS, seed: 9, aspect_ratio: 'match_input_video' } });
    expect(on.model).toBe('ltx-video-13b-0.9.7+iclora-depth');
    expect(on.cost).toEqual({ amount: Math.round(40 * H100_USD_PER_S * 10000) / 10000, unit: 'usd', basis: expect.stringMatching(/predict_time 40\.0 s/) });
    expect(on.record.gates.shape.status).toBe('PASS');
    expect(JSON.parse(await readFile(join(out, 'adapter', 'job.json'), 'utf8'))).toMatchObject({ adapter: 'replicate', job: { id: 'p-1', version: LTX_ICLORA.version, control: 'on', controlType: 'depth' } });
    await keptOff(out);

    service.answer({
      'POST /v1/predictions': [{ status: 201, json: { id: 'p-2', status: 'starting' } }],
      'GET /v1/predictions/p-2': [{ status: 200, json: { id: 'p-2', status: 'succeeded', output: [`${service.url}/out/p-2.mp4`], metrics: { predict_time: 12.5 } } }],
      'GET /out/p-2.mp4': [{ status: 200, body: clip24 }],
    });
    const off = await runPass({ pack, adapter: 'replicate', adapterConfig: { url: service.url, pollMs: 5, control: 'off' }, out: join(root, 'replicate-off'), seed: 9, prompt: 'discs', video: false });
    const bare = JSON.parse(service.asked[0]!.body.toString('utf8')) as { version: string; input: Record<string, unknown> };
    expect(bare).toEqual({ version: LTX_DISTILLED.version, input: { prompt: 'discs', num_frames: LTX_FRAMES, fps: LTX_FPS, seed: 9, aspect_ratio: '16:9', resolution: 480 } });
    expect(off.model).toBe('ltx-video-13b-0.9.7-distilled');
    expect(off.cost?.amount).toBeCloseTo(12.5 * H100_USD_PER_S, 4);
  });

  it('replicate: a small reference goes inline; a failed prediction is a failed run, said once', async () => {
    service.answer({
      'POST /v1/predictions': [{ status: 201, json: { id: 'p-3', status: 'starting' } }],
      'GET /v1/predictions/p-3': [{ status: 200, json: { id: 'p-3', status: 'failed', error: 'CUDA out of memory' } }],
    });
    await expect(runPass({ pack, adapter: 'replicate', adapterConfig: { url: service.url, pollMs: 5 }, out: join(root, 'replicate-failed'), seed: 2, video: false })).rejects.toThrow(/replicate: the job failed: failed: CUDA out of memory/);
    const sent = JSON.parse(service.asked[0]!.body.toString('utf8')) as { input: { reference_video: string } };
    expect(sent.input.reference_video).toMatch(/^data:video\/mp4;base64,/);
    expect(service.asked.map((a) => a.what)).toEqual(['POST /v1/predictions', 'GET /v1/predictions/p-3']);
    await expect(runPass({ pack, adapter: 'replicate', adapterConfig: { url: service.url, pollMs: 5 }, out: join(root, 'replicate-seed0'), seed: 0, video: false })).rejects.toThrow(/the seed is 1 or more/);
  });

  it('runway: Aleph 2.0 on the beauty frames, then Gen-4.5 from the first frame, the same seed, each priced at its rate', async () => {
    service.answer({
      'POST /v1/video_to_video': [{ status: 200, json: { id: 'a-1', estimatedCost: { credits: 56 } } }],
      'GET /v1/tasks/a-1': [{ status: 200, json: { id: 'a-1', status: 'SUCCEEDED', output: [`${service.url}/out/a-1.mp4`], cost: { credits: 56 } } }],
      'GET /out/a-1.mp4': [{ status: 200, body: clip16 }],
    });
    const on = await runPass({ pack, adapter: 'runway', adapterConfig: { url: service.url, pollMs: 5, maxCost: 56 }, out: join(root, 'aleph-on'), seed: 11, prompt: 'discs', video: false });
    expect(service.asked[0]!.headers['x-runway-version']).toBe(RUNWAY_VERSION);
    const { videoUri, ...v2v } = JSON.parse(service.asked[0]!.body.toString('utf8')) as Record<string, unknown>;
    expect(videoUri).toMatch(/^data:video\/mp4;base64,/);
    expect(v2v).toEqual({ model: 'aleph2', promptText: 'discs', seed: 11 });
    expect(on.model).toBe('aleph2+edit');
    expect(on.notes.join(' ')).toMatch(/\(aleph2, video_to_video\), priced at 56 credits/);
    expect(on.cost).toEqual({ amount: 56, unit: 'credits', basis: "the task's cost.credits" });

    service.answer({
      'POST /v1/image_to_video': [{ status: 200, json: { id: 'a-2' } }],
      'GET /v1/tasks/a-2': [{ status: 200, json: { id: 'a-2', status: 'SUCCEEDED', output: [`${service.url}/out/a-2.mp4`], cost: { credits: 60 } } }],
      'GET /out/a-2.mp4': [{ status: 200, body: clip16 }],
    });
    const off = await runPass({ pack, adapter: 'runway', adapterConfig: { url: service.url, pollMs: 5, control: 'off', maxCost: 60 }, out: join(root, 'gen45-off'), seed: 11, prompt: 'discs', video: false });
    const { promptImage, ...i2v } = JSON.parse(service.asked[0]!.body.toString('utf8')) as { promptImage: { uri: string; position: string }[] } & Record<string, unknown>;
    expect(promptImage[0]).toMatchObject({ position: 'first', uri: expect.stringMatching(/^data:image\/png;base64,/) });
    expect(i2v).toEqual({ model: 'gen4.5', promptText: 'discs', ratio: OFF_RATIO, duration: 5, seed: 11 });
    expect(off.model).toBe('gen4.5+first-frame');
    expect(off.cost?.amount).toBe(60);
  });

  it('runway: the Seedance pair, an edit of the beauty frames, then image-to-video from the first frame, the version header on each', async () => {
    const out = join(root, 'runway-on');
    service.answer({
      'POST /v1/video_to_video': [{ status: 200, json: { id: 't-1', estimatedCost: { credits: 651 } } }],
      'GET /v1/tasks/t-1': [{ status: 200, json: { id: 't-1', status: 'RUNNING', progress: 0.5 } }, { status: 200, json: { id: 't-1', status: 'SUCCEEDED', output: [`${service.url}/out/t-1.mp4`], cost: { credits: 41 } } }],
      'GET /out/t-1.mp4': [{ status: 200, body: clip16 }],
    });
    const on = await runPass({ pack, adapter: 'runway', adapterConfig: { url: service.url, pollMs: 5, models: 'seedance', maxCost: 100 }, out, seed: 11, prompt: 'discs', video: false });
    expect(service.asked.map((a) => a.what)).toEqual(['POST /v1/video_to_video', 'GET /v1/tasks/t-1', 'GET /v1/tasks/t-1', 'GET /out/t-1.mp4']);
    expect(service.asked.slice(0, 3).every((a) => a.headers.authorization === `Bearer ${KEYS.RUNWAY_API_KEY}` && a.headers['x-runway-version'] === RUNWAY_VERSION)).toBe(true);
    const { promptVideo, ...edit } = JSON.parse(service.asked[0]!.body.toString('utf8')) as Record<string, unknown>;
    expect(promptVideo).toMatch(/^data:video\/mp4;base64,/);
    expect(edit).toEqual({ model: RUNWAY_PAIRS.seedance.on, promptText: 'discs', mode: 'edit', duration: 'auto', seed: 11, audio: false });
    expect(on.cost).toEqual({ amount: 41, unit: 'credits', basis: "the task's cost.credits" });
    expect(on.notes.join(' ')).toMatch(/priced at 52 credits before it was sent/);
    expect(on.notes.join(' ')).toMatch(/the input video was scaled up to 854x500/);
    await keptOff(out);

    service.answer({
      'POST /v1/image_to_video': [{ status: 200, json: { id: 't-2' } }],
      'GET /v1/tasks/t-2': [{ status: 200, json: { id: 't-2', status: 'SUCCEEDED', output: [`${service.url}/out/t-2.mp4`], estimatedCost: { credits: 100 } } }],
      'GET /out/t-2.mp4': [{ status: 200, body: clip16 }],
    });
    const off = await runPass({ pack, adapter: 'runway', adapterConfig: { url: service.url, pollMs: 5, models: 'seedance', control: 'off', maxCost: 100 }, out: join(root, 'runway-off'), seed: 11, prompt: 'discs', video: false });
    const { promptImage, ...i2v } = JSON.parse(service.asked[0]!.body.toString('utf8')) as { promptImage: { uri: string; position: string }[] } & Record<string, unknown>;
    expect(promptImage).toHaveLength(1);
    expect(promptImage[0]).toMatchObject({ position: 'first', uri: expect.stringMatching(/^data:image\/png;base64,/) });
    expect(Buffer.from(promptImage[0]!.uri.split(',')[1]!, 'base64').equals(await readFile(join(pack, 'frames', 'f0000.png')))).toBe(true);
    expect(i2v).toEqual({ model: RUNWAY_PAIRS.seedance.off, promptText: 'discs', ratio: OFF_RATIO, duration: 5, seed: 11, audio: false });
    expect(off.cost).toMatchObject({ amount: 100, unit: 'credits', basis: expect.stringMatching(/estimatedCost/) });
  });

  it('runway: an input over the data URI limit goes up first, and is sent as its runway:// address', async () => {
    service.answer({
      'POST /v1/uploads': [{ status: 200, json: { uploadUrl: `${service.url}/bucket`, fields: { key: 'k-1', policy: 'p-1' }, runwayUri: 'runway://upload-1' } }],
      'POST /bucket': [{ status: 204 }],
      'POST /v1/video_to_video': [{ status: 200, json: { id: 't-4' } }],
      'GET /v1/tasks/t-4': [{ status: 200, json: { id: 't-4', status: 'SUCCEEDED', output: [`${service.url}/out/t-4.mp4`], cost: { credits: 52 } } }],
      'GET /out/t-4.mp4': [{ status: 200, body: clip16 }],
    });
    await runPass({ pack, adapter: 'runway', adapterConfig: { url: service.url, pollMs: 5, inlineMax: 0 }, out: join(root, 'runway-upload'), seed: 3, video: false });
    expect(service.asked.map((a) => a.what)).toEqual(['POST /v1/uploads', 'POST /bucket', 'POST /v1/video_to_video', 'GET /v1/tasks/t-4', 'GET /out/t-4.mp4']);
    expect(JSON.parse(service.asked[0]!.body.toString('utf8'))).toEqual({ filename: 'input.mp4', type: 'ephemeral' });
    const form = service.asked[1]!;
    expect(form.headers.authorization).toBeUndefined();
    const text = form.body.toString('latin1');
    expect(text.indexOf('name="key"')).toBeLessThan(text.indexOf('name="file"'));
    expect(text).toMatch(/name="policy"\r\n\r\np-1/);
    expect(JSON.parse(service.asked[2]!.body.toString('utf8'))).toMatchObject({ model: 'aleph2', videoUri: 'runway://upload-1' });
  });

  it('runway: a run priced over maxCost sends nothing; a failed task says its code', async () => {
    service.answer({});
    await expect(runPass({ pack, adapter: 'runway', adapterConfig: { url: service.url, pollMs: 5, control: 'off', maxCost: 59 }, out: join(root, 'runway-dear'), seed: 1, video: false })).rejects.toThrow(/priced at 60 credits, over maxCost 59: nothing was sent/);
    expect(service.asked).toEqual([]);
    service.answer({
      'POST /v1/video_to_video': [{ status: 200, json: { id: 't-3' } }],
      'GET /v1/tasks/t-3': [{ status: 200, json: { id: 't-3', status: 'FAILED', failure: 'the input was refused', failureCode: 'SAFETY.INPUT' } }],
    });
    await expect(runPass({ pack, adapter: 'runway', adapterConfig: { url: service.url, pollMs: 5 }, out: join(root, 'runway-failed'), seed: 1, video: false })).rejects.toThrow(/runway: the job failed: FAILED SAFETY\.INPUT: the input was refused/);
  });

  it('runway: a task sent before is read again with GETs alone, its cost its own, and nothing is sent', async () => {
    const id = '70b97eb1-a4d0-4ddd-8542-f6f905194bd5';
    service.answer({
      [`GET /v1/tasks/${id}`]: [{ status: 200, json: { id, status: 'SUCCEEDED', output: [`${service.url}/out/again.mp4`], cost: { credits: 140 } } }],
      'GET /out/again.mp4': [{ status: 200, body: clip16 }],
    });
    const again = await runPass({ pack, adapter: 'runway', adapterConfig: { url: service.url, pollMs: 5, task: id, maxCost: 0 }, out: join(root, 'runway-again'), seed: 1, video: false });
    expect(service.asked.map((a) => a.what)).toEqual([`GET /v1/tasks/${id}`, 'GET /out/again.mp4']);
    expect(again.notes.join(' ')).toMatch(/read again: it was sent and paid for before, and nothing was sent this time/);
    expect(again.notes.join(' ')).toMatch(/read frame for frame/);
    expect(again.cost).toMatchObject({ amount: 140, unit: 'credits' });
    await expect(adapterOf('runway', { task: 'not-a-task' })).rejects.toThrow(/task is the id of a task sent before/);
  });

  it('topaz: the request, accepted, the clip put to its address, the upload completed, then the clip read back; off sends nothing', async () => {
    const out = join(root, 'topaz-on');
    const source = join(root, 'clip16.mp4');
    service.answer({
      'POST /video/': [{ status: 200, json: { requestId: 'r-1', estimates: { cost: [1, 2], time: [10, 20] } } }],
      'PATCH /video/r-1/accept': [{ status: 200, json: { uploadId: 'u-1', urls: [`${service.url}/upload/r-1?signed=1`] } }],
      'PUT /upload/r-1?signed=1': [{ status: 200, json: {}, headers: { etag: '"etag-1"' } }],
      'PATCH /video/r-1/complete-upload/': [{ status: 200, json: { message: 'ok' } }],
      'GET /video/r-1/status': [{ status: 200, json: { status: 'processing', progress: 40 } }, { status: 200, json: { status: 'complete', download: { url: `${service.url}/out/r-1.mp4` } } }],
      'GET /out/r-1.mp4': [{ status: 200, body: clip16 }],
    });
    const on = await runPass({ pack, adapter: 'topaz', adapterConfig: { url: service.url, pollMs: 5, source, maxCost: 2 }, out, seed: 1, video: false });
    expect(service.asked.map((a) => a.what)).toEqual(['POST /video/', 'PATCH /video/r-1/accept', 'PUT /upload/r-1?signed=1', 'PATCH /video/r-1/complete-upload/', 'GET /video/r-1/status', 'GET /video/r-1/status', 'GET /out/r-1.mp4']);
    const withKey = service.asked.filter((a) => !a.what.startsWith('PUT') && !a.what.startsWith('GET /out'));
    expect(withKey.every((a) => a.headers['x-api-key'] === KEYS.TOPAZ_API_KEY)).toBe(true);
    expect(service.asked[2]!.headers['x-api-key']).toBeUndefined(); // the signed upload address carries no key
    expect(service.asked[2]!.body.equals(await readFile(source))).toBe(true);
    expect(JSON.parse(service.asked[3]!.body.toString('utf8'))).toEqual({ uploadResults: [{ partNum: 1, eTag: '"etag-1"' }] });
    const request = JSON.parse(service.asked[0]!.body.toString('utf8')) as { source: Record<string, unknown>; filters: unknown[]; output: { resolution: unknown } };
    expect(request.source).toMatchObject({ resolution: { width: W, height: H }, container: 'mp4', frameCount: N, frameRate: 16 });
    expect(request.filters).toEqual([{ model: TOPAZ_MODEL, auto: 'Auto' }]);
    expect(request.output.resolution).toEqual({ width: 2 * W, height: 2 * H });
    expect(on.cost).toMatchObject({ amount: 1, unit: 'credits' });
    expect(on.model).toBe('topaz-prob-4-x2');
    await keptOff(out);

    service.answer({});
    const off = await runPass({ pack, adapter: 'topaz', adapterConfig: { url: service.url, pollMs: 5, source, control: 'off' }, out: join(root, 'topaz-off'), seed: 1, video: false });
    expect(service.asked).toEqual([]);
    expect(off.cost).toBeNull();
    expect(off.record.gates.shape.status).toBe('PASS');
  });

  it('topaz: an estimate over maxCost is not accepted, so nothing is billed', async () => {
    service.answer({ 'POST /video/': [{ status: 200, json: { requestId: 'r-2', estimates: { cost: [3, 4] } } }] });
    await expect(runPass({ pack, adapter: 'topaz', adapterConfig: { url: service.url, pollMs: 5, source: join(root, 'clip16.mp4'), maxCost: 2 }, out: join(root, 'topaz-dear'), seed: 1, video: false })).rejects.toThrow(/estimate is 3\.\.4 credits, over maxCost 2: the request was not accepted/);
    expect(service.asked.map((a) => a.what)).toEqual(['POST /video/']);
  });

  it('every hosted model is refused without its key, before anything is sent', async () => {
    service.answer({});
    for (const [id, key] of [['replicate', 'REPLICATE_API_TOKEN'], ['runway', 'RUNWAY_API_KEY'], ['topaz', 'TOPAZ_API_KEY']] as const) {
      const was = process.env[key];
      delete process.env[key];
      try {
        await expect(runPass({ pack, adapter: id, adapterConfig: { url: service.url, pollMs: 5 }, out: join(root, `nokey-${id}`), seed: 1, video: false })).rejects.toThrow(new RegExp(`${id}: no key: set ${key} in the environment`));
      } finally {
        process.env[key] = was;
      }
    }
    expect(service.asked).toEqual([]);
  });
});

describe.skipIf(why !== null)('comfy-wan without control, against a fake ComfyUI', () => {
  it('uploads the reference alone and queues a graph with no control video; the 14B with the 4-step LoRAs says so', async () => {
    const p = await readControlPack(pack);
    const frames = await Promise.all(p.written.map(async (n) => new Uint8Array(await readFile(join(pack, 'frames', `f${String(n).padStart(4, '0')}.png`)))));
    const fake = await startFakeComfy({ frames: () => frames, pollsUntilDone: 1 });
    try {
      const out = join(root, 'comfy-off');
      const j = await runPass({ pack, adapter: 'comfy-wan', adapterConfig: { url: fake.url, pollMs: 5, free: false, control: 'off', model: '14b', lightning: true }, out, seed: 2, video: false });
      expect(j.model).toMatch(/\+lightx2v-4steps\+no-control$/);
      expect(fake.uploads.map((u) => u.filename.split('.').pop())).toEqual(['png']);
      const graph = fake.prompts[0]!.graph;
      const classes = Object.values(graph).map((n) => n.class_type);
      expect(classes).not.toContain('LoadVideo');
      expect(classes.filter((c) => c === 'LoraLoaderModelOnly')).toHaveLength(2);
      expect(Object.values(graph).find((n) => n.class_type === 'Wan22FunControlToVideo')!.inputs).not.toHaveProperty('control_video');
      expect(Object.values(graph).filter((n) => n.class_type === 'KSamplerAdvanced').map((n) => [n.inputs['steps'], n.inputs['cfg']])).toEqual([[4, 1], [4, 1]]);
      expect(await exists(join(out, 'adapter', 'control.mp4'))).toBe(false);
      expect(fake.requests).not.toContain('POST /free');
    } finally {
      await fake.close();
    }
  });
});

describe('frames under: the gate\'s 0.65 first, the relative bar second and named', () => {
  const shape = (failedFrames: number, failedFramesRelative: number | null) => ({ frames: 81, bar: 0.65, failedFrames, failedFramesRelative });

  it('gives the count against 0.65 first and the looser count after it, marked as the relative bar', () => {
    expect(underText([shape(61, 52)])).toBe('61/81 under 0.65 · 52/81 (relative bar)');
  });

  it('sums the runs of a row, and a run with no relative count adds its count against 0.65 to the relative one', () => {
    expect(underText([shape(46, 29), shape(52, 31)])).toBe('98/162 under 0.65 · 60/162 (relative bar)');
    expect(underText([shape(46, 29), shape(52, null)])).toBe('98/162 under 0.65 · 81/162 (relative bar)');
  });

  it('says nothing of a relative bar when no reading has one', () => {
    expect(underText([shape(3, null)])).toBe('3/81 under 0.65');
  });

  it('reads the published records so: the city WAN pair, with control, is 98 of 162 under 0.65 and 60 under the relative bar', async () => {
    const found = await benchRecords(join(import.meta.dirname, '..', 'bench'));
    const wan = found.filter((f) => f.record.scene === 'city' && f.path.startsWith('city/comfy-wan-'));
    expect(wan).toHaveLength(2);
    expect(underText(wan.map((f) => f.record.sides.with!.gates.shape))).toBe('98/162 under 0.65 · 60/162 (relative bar)');
  });
});

describe('where a record came from', () => {
  const answering = (status: string): GitRunner => async (args) => {
    if (args[0] === 'rev-parse' && args[1] === 'HEAD') return 'abc123\n';
    if (args[0] === 'rev-parse') return '/repo\n';
    if (args[0] === 'status') return status;
    throw new Error(`unexpected ${args.join(' ')}`);
  };

  it('is the gates\' provenance, with the run\'s own untracked output not counted as a dirty tree', async () => {
    expect(await recordProvenance(['/repo/neural/out'], answering('?? neural/out/with/f0000.png\n'))).toEqual({ commit: 'abc123', clean: true, thresholdsHash: thresholdsHash(), platform: platformOf() });
    expect(await recordProvenance([], answering(' M neural/src/pass.ts\n'))).toMatchObject({ commit: 'abc123', clean: false, dirty: ['neural/src/pass.ts'] });
  });

  it('keeps git\'s words when git could not answer, without a path of this machine', async () => {
    const lost: GitRunner = async () => {
      throw new Error("fatal: detected dubious ownership in repository at 'C:/Users/someone/work/repo'");
    };
    const p = await recordProvenance([], lost);
    expect(p).toMatchObject({ commit: null, clean: null, thresholdsHash: thresholdsHash() });
    expect(p.gitNote).toBe("git unavailable: fatal: detected dubious ownership in repository at '…/work/repo'");
  });
});
