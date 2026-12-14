/**
 * The keyframes end to end with no model and no GPU (`keyframes demo`): a control pack (one given, or three discs drawn here that move for
 * two seconds), three keyframes, two candidates each from the fake image model, the first that passes the shape gate approved, the two
 * segments run with `fake-ends`, stitched; then keyframe two approved again with its other candidate, which makes the two segments that
 * touch it stale and no other, and the two run again and stitched again. Prints the board after each step and writes the sheet.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { encodePng } from '@masia-media-lab/gen';
import { approve, planBoard, propose, runSegment, sheet, statusOf, stitch, type Board } from './keyframe-board.ts';
import { readControlPack, writeControlPack, type PackInput } from './pack.ts';

/** Three discs that move over black for `frames` frames at 16 fps: each frame's picture, and its mask in the discs' colours. */
export function discsPack(frames = 33, width = 320, height = 176): PackInput {
  const discs = (t: number): { cx: number; cy: number; r: number; rgb: [number, number, number] }[] => [
    { cx: width * (0.18 + 0.3 * t), cy: height * 0.38, r: height * 0.17, rgb: [230, 90, 60] },
    { cx: width * (0.55 + 0.12 * Math.sin(Math.PI * t)), cy: height * (0.66 - 0.1 * t), r: height * 0.21, rgb: [60, 160, 230] },
    { cx: width * (0.86 - 0.26 * t), cy: height * 0.28, r: height * 0.12, rgb: [240, 215, 90] },
  ];
  const pictures: Uint8Array[] = [];
  for (let i = 0; i < frames; i += 1) {
    const ds = discs(i / Math.max(1, frames - 1));
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const d = ds.find((c) => (x - c.cx) ** 2 + (y - c.cy) ** 2 <= c.r * c.r);
        data.set(d ? [...d.rgb, 255] : [0, 0, 0, 255], (y * width + x) * 4);
      }
    }
    pictures.push(encodePng({ width, height, data }));
  }
  return { engine: 'discs-2d', fps: 16, width, height, written: pictures.map((_, i) => i), frames: pictures, masks: pictures };
}

export interface DemoOptions {
  /** The board's folder. */
  readonly dir: string;
  /** A control pack to use instead of the discs. */
  readonly pack?: string;
  /** The keyframes' times, ms (default: the start, the middle and the end of the pack). */
  readonly at?: readonly number[];
  readonly fps?: number;
  readonly video?: boolean;
  readonly say?: (line: string) => void;
}

/** Runs the whole loop on the fakes and gives back the board, the frame count of the stitched clip and the sheet's path. */
export async function demo(o: DemoOptions): Promise<{ board: Board; frames: number; sheet: string }> {
  const say = o.say ?? ((): void => undefined);
  let packDir = o.pack;
  if (packDir === undefined) {
    packDir = join(o.dir, 'pack');
    await mkdir(packDir, { recursive: true });
    await writeControlPack(packDir, discsPack());
    say(`pack: three discs, 33 frames at 16 fps, in ${packDir}`);
  }
  const pack = await readControlPack(packDir);
  const fps = o.fps ?? pack.fps ?? 16;
  const last = pack.written.at(-1)!;
  const first = pack.written[0]!;
  const at = o.at ?? [first, pack.written[Math.floor((pack.written.length - 1) / 2)]!, last].map((n) => Math.round((n * 1000) / fps));
  let { board } = await planBoard(o.dir, { pack: packDir, at, ...(o.fps !== undefined ? { fps: o.fps } : {}) });
  for (const k of board.track.keyframes) {
    const { candidates } = await propose(o.dir, k.id, { adapter: 'fake', count: 2, seed: 1 });
    const ok = candidates.find((c) => c.gates.shape.status === 'PASS');
    if (!ok) throw new Error(`${k.id}: no candidate passed the shape gate`);
    ({ board } = await approve(o.dir, k.id, ok.id));
  }
  for (const s of board.track.segments) ({ board } = await runSegment(o.dir, s.id, { adapter: 'fake-ends', seed: 1 }));
  let st = await stitch(o.dir, { ...(o.video ? { video: true } : {}) });
  say(`${statusOf(board)}\n\nstitched: ${st.frames} frames from ${st.segments.map((s) => `${s.id} (${s.frames})`).join(' + ')}, the seam frames once`);

  const middle = board.track.keyframes[1]!;
  const other = middle.candidates.find((c) => c.id !== middle.approved && c.gates.shape.status === 'PASS');
  if (other) {
    const re = await approve(o.dir, middle.id, other.id);
    say(`\n${middle.id}: approved ${other.id} instead of ${middle.approved}; stale: ${re.stale.map((s) => `${s.id} (${s.reasons.join('; ')})`).join(', ')}\n\n${statusOf(re.board)}`);
    board = re.board;
    for (const s of re.stale) ({ board } = await runSegment(o.dir, s.id, { adapter: 'fake-ends', seed: 2 }));
    st = await stitch(o.dir, { ...(o.video ? { video: true } : {}) });
    say(`\n${statusOf(board)}\n\nstitched again: ${st.frames} frames`);
  }
  const file = await sheet(o.dir, join(o.dir, 'sheet.png'));
  say(`sheet: ${file}`);
  return { board, frames: st.frames, sheet: file };
}
