/**
 * Parsers for ffmpeg / ffprobe text. Pure: text in, numbers out. The measuring layer (`ffmpeg.ts`) runs the
 * tools; these functions are what the tests feed canned output to.
 */
import type { Loudness, MediaInfo, SilenceInterval, VideoSeries } from './types.ts';

// signalstats

/**
 * Reads the output of `-vf signalstats,metadata=print:file=-`, which is a block per frame:
 *
 *   frame:12   pts:6144    pts_time:0.4
 *   lavfi.signalstats.YAVG=120.8
 *   lavfi.signalstats.YMAX=221
 *   lavfi.signalstats.YDIF=2.25
 *
 * The output of a 4.5-minute 60 fps film is ~20 MB, so the parser takes chunks as they arrive.
 */
export class SignalstatsParser {
  private rest = '';
  private readonly t: number[] = [];
  private readonly yavg: number[] = [];
  private readonly ymax: number[] = [];
  private readonly ydif: number[] = [];
  private open = false;

  push(chunk: string): void {
    const text = this.rest + chunk;
    const cut = text.lastIndexOf('\n');
    if (cut < 0) {
      this.rest = text;
      return;
    }
    this.rest = text.slice(cut + 1);
    for (const line of text.slice(0, cut).split('\n')) this.line(line);
  }

  finish(): VideoSeries {
    if (this.rest.length > 0) this.line(this.rest);
    this.rest = '';
    return { t: this.t, yavg: this.yavg, ymax: this.ymax, ydif: this.ydif };
  }

  private line(raw: string): void {
    const line = raw.trimEnd();
    if (line.startsWith('frame:')) {
      const pts = /pts_time:(\S+)/.exec(line);
      this.t.push(pts ? Number(pts[1]) : Number.NaN);
      this.yavg.push(Number.NaN);
      this.ymax.push(Number.NaN);
      this.ydif.push(0);
      this.open = true;
      return;
    }
    if (!this.open || !line.startsWith('lavfi.signalstats.')) return;
    const eq = line.indexOf('=');
    if (eq < 0) return;
    const key = line.slice('lavfi.signalstats.'.length, eq);
    const value = Number(line.slice(eq + 1));
    const last = this.t.length - 1;
    if (key === 'YAVG') this.yavg[last] = value;
    else if (key === 'YMAX') this.ymax[last] = value;
    else if (key === 'YDIF') this.ydif[last] = value;
  }
}

export function parseSignalstats(text: string): VideoSeries {
  const parser = new SignalstatsParser();
  parser.push(text);
  return parser.finish();
}

// ebur128

const num = (s: string | undefined): number => (s === undefined ? Number.NaN : s.includes('inf') ? (s.startsWith('-') ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY) : Number(s));

/**
 * The summary block that `ebur128=peak=true` prints when the stream ends:
 *
 *   Integrated loudness:   I:  -13.8 LUFS
 *   Loudness range:        LRA:   7.2 LU
 *   True peak:             Peak: -1.6 dBFS
 *
 * NaN for what the text does not hold (a file without sound prints no summary).
 */
export function parseEbur128(log: string): Loudness {
  const at = log.lastIndexOf('Summary:');
  const tail = at < 0 ? '' : log.slice(at);
  const pick = (re: RegExp): number => num(re.exec(tail)?.[1]);
  return {
    integrated: pick(/\bI:[ ]+(-?[\d.]+|-?inf)[ ]*LUFS/),
    range: pick(/\bLRA:[ ]+(-?[\d.]+|-?inf)[ ]*LU/),
    truePeak: pick(/\bPeak:[ ]+(-?[\d.]+|-?inf)[ ]*dBFS/),
  };
}

// silencedetect

/**
 * `silencedetect` prints `silence_start: 1.5` and later `silence_end: 3.0 | silence_duration: 1.5`. A silence that
 * runs to the end of the file has a start and no end: it is closed at `audioDurationS`.
 */
export function parseSilencedetect(log: string, audioDurationS: number): SilenceInterval[] {
  const out: SilenceInterval[] = [];
  let open: number | null = null;
  for (const m of log.matchAll(/silence_(start|end):[ ]*(-?[\d.]+)/g)) {
    const value = Number(m[2]);
    if (m[1] === 'start') {
      open = Math.max(0, value);
    } else if (open !== null) {
      out.push({ startS: open, endS: value });
      open = null;
    }
  }
  if (open !== null) out.push({ startS: open, endS: audioDurationS });
  return out;
}

// ffmpeg -progress

/**
 * What `-progress pipe:1` ends with: where the last decoded frame or sample lands, in seconds. This is the length of what was
 * actually decoded, which is what a file that does not state its own length has to be measured by. `out_time_us` is read first
 * (microseconds; `out_time_ms` is the same number under a wrong name), `out_time` after it; null when neither was printed or the
 * position is not past zero.
 */
export function parseProgressDuration(text: string): number | null {
  let last: number | null = null;
  for (const m of text.matchAll(/^out_time_us=(\d+)[ \t\r]*$/gm)) last = Number(m[1]) / 1e6;
  if (last === null) {
    for (const m of text.matchAll(/^out_time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)[ \t\r]*$/gm)) last = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return last !== null && Number.isFinite(last) && last > 0 ? last : null;
}

// ffprobe

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  sample_rate?: string;
  channels?: number;
  nb_read_packets?: string;
}

function ratio(text: string | undefined): number | null {
  if (!text) return null;
  const [a, b] = text.split('/');
  const n = Number(a);
  const d = b === undefined ? 1 : Number(b);
  return Number.isFinite(n) && Number.isFinite(d) && d > 0 && n > 0 ? n / d : null;
}

const numberOrNull = (v: string | undefined): number | null => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
/** A length: a file that says 0 s (or less) does not know its length, it is not a film of no length. */
const lengthOrNull = (v: string | undefined): number | null => {
  const n = numberOrNull(v);
  return n !== null && n > 0 ? n : null;
};

/** `ffprobe -show_format -show_streams -of json` (with `-count_packets` for the packet count). */
export function parseProbe(json: string): MediaInfo {
  const raw = JSON.parse(json) as { format?: { duration?: string; size?: string }; streams?: ProbeStream[] };
  const streams = raw.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video');
  const a = streams.find((s) => s.codec_type === 'audio');
  return {
    durationS: lengthOrNull(raw.format?.duration),
    sizeBytes: numberOrNull(raw.format?.size),
    video: v
      ? {
          codec: v.codec_name ?? 'unknown',
          width: v.width ?? 0,
          height: v.height ?? 0,
          fps: ratio(v.avg_frame_rate) ?? ratio(v.r_frame_rate),
          durationS: lengthOrNull(v.duration),
          packets: numberOrNull(v.nb_read_packets),
        }
      : null,
    audio: a
      ? {
          codec: a.codec_name ?? 'unknown',
          sampleRate: numberOrNull(a.sample_rate),
          channels: a.channels ?? null,
          durationS: lengthOrNull(a.duration),
        }
      : null,
    subtitleStreams: streams.filter((s) => s.codec_type === 'subtitle').length,
  };
}
