/**
 * Tiny films made by ffmpeg's lavfi sources, each with one deliberate flaw. 320x180, 30 fps, six seconds, so a whole
 * set builds in a few seconds and no test depends on a file in the repository, a network or a key.
 *
 * The picture is a sine texture panned at a constant 6 px a frame: a smooth, steady YDIF, so a repeated frame or a
 * double step stands out the way it does on a camera move, and the mean luma is flat, so any flicker is the one we add.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const FFMPEG = process.env.FFMPEG || 'ffmpeg';

export const W = 320;
export const H = 180;
export const FPS = 30;

async function ffmpeg(args: readonly string[]): Promise<void> {
  await exec(FFMPEG, ['-hide_banner', '-v', 'error', '-y', ...args], { maxBuffer: 16 * 1024 * 1024 });
}

interface PanOptions {
  /** The pan's frame counter: an ffmpeg expression in N (frame number) and T (seconds). Default `N`. */
  readonly step?: string;
  /** Added to the luma: an expression in N and T. Default none. */
  readonly extra?: string;
  /** Source frame rate; a rate other than the output's is converted with `fps` (24 on 30 repeats every fifth frame). */
  readonly sourceFps?: number;
  /** Seconds the source runs before the filters after it (a hold added by `tpad` needs the source to end first). */
  readonly sourceSeconds?: number;
  /** Filters after the picture is made. */
  readonly after?: string;
}

function pan({ step = 'N', extra = '0', sourceFps = FPS, sourceSeconds, after = '' }: PanOptions = {}): string {
  const convert = sourceFps === FPS ? '' : `,fps=${FPS}`;
  const length = sourceSeconds === undefined ? '' : `:d=${sourceSeconds}`;
  return `nullsrc=s=${W}x${H}:r=${sourceFps}${length},geq=lum='128+90*sin((X+6*(${step}))/12)*sin(Y/20)+(${extra})':cb=128:cr=128,format=yuv420p${convert}${after ? `,${after}` : ''}`;
}

/** Mono sine at a peak level (linear). 0.2818 is -11 dBFS: one channel at -14 LUFS. ffmpeg's sine source peaks at 0.125, hence the 8. */
function tone(level: number, seconds: number, shape = ''): string {
  return `sine=f=997:r=48000:d=${seconds},volume=${level * 8}${shape ? `,${shape}` : ''}`;
}

const LOSSY = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k'];
const LOSSLESS = ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-pix_fmt', 'yuv420p', '-an'];

async function film(file: string, video: string, audio: string | null, seconds: number, extraInput: readonly string[] = []): Promise<void> {
  const inputs = ['-f', 'lavfi', '-t', String(seconds), ...extraInput, '-i', video];
  if (audio) inputs.push('-f', 'lavfi', '-t', String(seconds), '-i', audio);
  await ffmpeg([...inputs, ...(audio ? LOSSY : ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-g', '30', '-pix_fmt', 'yuv420p', '-an']), file]);
}

/**
 * A film written to a pipe. Matroska seeks back to fill in its length when it is written to a file, and has nowhere to seek on a
 * pipe: the file that comes out does not say how long it is, neither for the container nor for any stream (ffprobe prints N/A).
 */
async function filmOnAPipe(file: string, video: string, audio: string, seconds: number): Promise<void> {
  const args = ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-t', String(seconds), '-i', video, '-f', 'lavfi', '-t', String(seconds), '-i', audio, ...LOSSY, '-f', 'matroska', 'pipe:1'];
  const { stdout } = await exec(FFMPEG, args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  await writeFile(file, stdout);
}

/**
 * A copy of an mp4 whose headers say every length is 0 (the movie, each track, each stream's media): what a file looks like when
 * the writer was cut off before it filled the lengths in. Only the version-0 headers ffmpeg writes for a short film are handled.
 */
async function withZeroLengths(from: string, to: string): Promise<void> {
  const bytes = await readFile(from);
  const walk = (start: number, end: number): void => {
    for (let at = start; at + 8 <= end; ) {
      const size = bytes.readUInt32BE(at);
      const type = bytes.toString('latin1', at + 4, at + 8);
      if (size < 8) throw new Error(`unexpected box size ${size} for ${type}`);
      if (type === 'moov' || type === 'trak' || type === 'mdia') walk(at + 8, at + size);
      if (type === 'mvhd' || type === 'mdhd' || type === 'tkhd') {
        if (bytes[at + 8] !== 0) throw new Error(`${type} is not version 0: the fixture would not be what it says`);
        bytes.writeUInt32BE(0, at + 8 + (type === 'tkhd' ? 20 : 16)); // after version/flags, two times, the timescale (or track id and a reserved word)
      }
      at += size;
    }
  };
  walk(0, bytes.length);
  await writeFile(to, bytes);
}

export interface Fixtures {
  readonly dir: string;
  readonly path: Readonly<Record<FixtureName, string>>;
  readonly cleanup: () => Promise<void>;
}

export type FixtureName =
  | 'good'
  | 'goodHalf'
  | 'loud'
  | 'gap'
  | 'judder'
  | 'dup'
  | 'black'
  | 'frozen'
  | 'flicker'
  | 'seamA'
  | 'seamCont'
  | 'seamJump'
  | 'inCont'
  | 'inJump'
  | 'oneFrame'
  | 'silentLead'
  | 'noLength'
  | 'noLengthGap'
  | 'noLengthTail'
  | 'noLengthLoud'
  | 'zeroLength';

const QUIET = 0.2818;

export async function buildFixtures(): Promise<Fixtures> {
  const dir = await mkdtemp(join(tmpdir(), 'mml-gates-'));
  const p = (name: string): string => join(dir, name);
  const path = {
    good: p('good.mp4'),
    goodHalf: p('good-half.mp4'),
    loud: p('loud.mp4'),
    gap: p('gap.mp4'),
    judder: p('judder.mp4'),
    dup: p('dup.mp4'),
    black: p('black.mp4'),
    frozen: p('frozen.mp4'),
    flicker: p('flicker.mp4'),
    seamA: p('seam-a.mp4'),
    seamCont: p('seam-b-continues.mp4'),
    seamJump: p('seam-b-jumps.mp4'),
    inCont: p('seam-in-file-continues.mp4'),
    inJump: p('seam-in-file-jumps.mp4'),
    oneFrame: p('one-frame.mp4'),
    silentLead: p('silent-lead.mp4'),
    noLength: p('no-length.mkv'),
    noLengthGap: p('no-length-gap.mkv'),
    noLengthTail: p('no-length-tail.mkv'),
    noLengthLoud: p('no-length-loud.mkv'),
    zeroLength: p('zero-length.mp4'),
  } satisfies Record<FixtureName, string>;

  // a held 24 fps source needs 6 s of input at 24 fps; the others 6 s at 30
  await Promise.all([
    film(path.good, pan(), tone(QUIET, 6), 6),
    film(path.loud, pan(), tone(1, 6), 6),
    // 1.5 s of silence at the start: over the 1 s the sound may take to begin, under the 2 s that makes a gap
    film(path.silentLead, pan(), tone(QUIET, 6, "volume=enable='between(t,0,1.5)':volume=0"), 6),
    film(path.gap, pan(), tone(QUIET, 6, "volume=enable='between(t,2,5)':volume=0"), 6),
    film(path.judder, pan({ sourceFps: 24 }), tone(QUIET, 6), 6),
    film(path.dup, pan({ after: 'loop=loop=1:size=1:start=90' }), tone(QUIET, 6), 6),
    film(path.black, pan({ after: "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='between(t,2,2.5)'" }), tone(QUIET, 6), 6),
    film(path.frozen, pan({ sourceSeconds: 3, after: 'tpad=stop_mode=clone:stop_duration=4' }), tone(QUIET, 7), 7),
    film(path.flicker, pan({ extra: '4*sin(2*PI*12*T)' }), tone(QUIET, 6), 6),
    // the same sounds as above, in files that do not say how long they are
    filmOnAPipe(path.noLength, pan(), tone(QUIET, 6), 6),
    filmOnAPipe(path.noLengthGap, pan(), tone(QUIET, 6, "volume=enable='between(t,2,5)':volume=0"), 6),
    filmOnAPipe(path.noLengthTail, pan(), tone(QUIET, 6, "volume=enable='gte(t,2)':volume=0"), 6),
    filmOnAPipe(path.noLengthLoud, pan(), tone(1, 6), 6),
  ]);
  await withZeroLengths(path.good, path.zeroLength);
  // The seam files are lossless, so two encodes of one picture are identical and the gate's tolerance is not leaned on.
  await Promise.all([
    ffmpeg(['-f', 'lavfi', '-i', pan(), '-frames:v', '90', ...LOSSLESS, path.seamA]),
    ffmpeg(['-f', 'lavfi', '-i', pan({ step: 'N+89' }), '-frames:v', '60', ...LOSSLESS, path.seamCont]),
    ffmpeg(['-f', 'lavfi', '-i', pan({ step: 'N+95' }), '-frames:v', '60', ...LOSSLESS, path.seamJump]),
    ffmpeg(['-f', 'lavfi', '-i', pan({ step: 'N-gte(N,90)' }), '-frames:v', '180', ...LOSSLESS, path.inCont]),
    ffmpeg(['-f', 'lavfi', '-i', pan({ step: 'N+6*gte(N,90)' }), '-frames:v', '180', ...LOSSLESS, path.inJump]),
  ]);
  await ffmpeg(['-f', 'lavfi', '-i', pan(), '-frames:v', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-an', path.oneFrame]);
  // a rendition at half the size and half the rate: every second frame of `good`
  await ffmpeg(['-i', path.good, '-vf', 'scale=160:90,fps=15', ...LOSSY, path.goodHalf]);

  return { dir, path, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
