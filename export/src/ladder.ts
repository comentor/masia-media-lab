/** The cut ladder: one master in, up to three x264 two-pass rungs out. Pure data and argument builders. */

export interface Rung {
  name: string;
  width: number;
  height: number;
  fps: number;
  /** Target video bitrate, kbit/s. */
  kbps: number;
}

export const RUNGS: readonly Rung[] = [
  { name: '540p30', width: 960, height: 540, fps: 30, kbps: 1700 },
  { name: '720p60', width: 1280, height: 720, fps: 60, kbps: 3900 },
  { name: '1080p60', width: 1920, height: 1080, fps: 60, kbps: 7000 },
];

export interface MasterFacts {
  width: number;
  height: number;
  fps: number;
  hasAudio?: boolean;
}

export interface Selection {
  rung: Rung;
  /** Null when the rung is cut; otherwise why it is skipped. */
  skip: string | null;
}

/**
 * Which rungs a master can feed. A rung is cut when it is no taller than the master and no faster: the ladder only ever
 * goes down, it never invents pixels or frames. `only` narrows by name.
 */
export function selectRungs(master: MasterFacts, only?: readonly string[]): Selection[] {
  const known = new Set(RUNGS.map((r) => r.name));
  for (const n of only ?? []) if (!known.has(n)) throw new Error(`unknown rung "${n}" (have ${[...known].join(', ')})`);
  return RUNGS.filter((r) => !only || only.includes(r.name)).map((rung) => {
    if (rung.height > master.height) return { rung, skip: `master is ${master.height}p, the rung is taller` };
    if (rung.fps > master.fps + 1e-6) return { rung, skip: `master runs at ${master.fps} fps, the rung needs ${rung.fps}` };
    return { rung, skip: null };
  });
}

/** The video filter that takes a master to a rung: drop frames to the rung's rate, then scale. */
export function rungFilter(master: MasterFacts, rung: Rung): string {
  const parts: string[] = [];
  const ratio = master.fps / rung.fps;
  if (Math.abs(ratio - 1) > 1e-6) {
    parts.push(Number.isInteger(Math.round(ratio)) && Math.abs(ratio - Math.round(ratio)) < 1e-6 ? `framestep=${Math.round(ratio)}` : `fps=${rung.fps}`);
  }
  if (master.width !== rung.width || master.height !== rung.height) parts.push(`scale=${rung.width}:${rung.height}:flags=lanczos`);
  return parts.length ? parts.join(',') : 'null';
}

const nullDevice = (): string => (process.platform === 'win32' ? 'NUL' : '/dev/null');

/** The x264 settings shared by both passes: a 2-second GOP, 1.5x max rate, a 2x buffer. */
function rateArgs(rung: Rung): string[] {
  const gop = Math.round(rung.fps * 2);
  return [
    '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-b:v', `${rung.kbps}k`, '-maxrate', `${Math.round(rung.kbps * 1.5)}k`, '-bufsize', `${rung.kbps * 2}k`,
    '-g', String(gop), '-keyint_min', String(gop), '-sc_threshold', '0', '-bf', '3',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  ];
}

/** The two ffmpeg invocations of one rung: an analysis pass into a log, then the encode. */
export function twoPassArgs(opts: { input: string; output: string; master: MasterFacts; rung: Rung; passLog: string }): { pass1: string[]; pass2: string[] } {
  const { input, output, master, rung, passLog } = opts;
  const vf = rungFilter(master, rung);
  const head = ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-vf', vf, ...rateArgs(rung)];
  const pass1 = [...head, '-pass', '1', '-passlogfile', passLog, '-an', '-f', 'null', nullDevice()];
  const audio = master.hasAudio ? ['-c:a', 'aac', '-b:a', '128k', '-ar', '48000'] : ['-an'];
  const pass2 = [...head, '-pass', '2', '-passlogfile', passLog, ...audio, '-movflags', '+faststart', output];
  return { pass1, pass2 };
}
