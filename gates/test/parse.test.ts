import { describe, expect, it } from 'vitest';
import { parseEbur128, parseProbe, parseProgressDuration, parseSignalstats, parseSilencedetect, SignalstatsParser } from '../src/parse.ts';

const SIGNALSTATS = `frame:0    pts:0       pts_time:0
lavfi.signalstats.YAVG=120.5
lavfi.signalstats.YMAX=221
lavfi.signalstats.YDIF=0
frame:1    pts:512     pts_time:0.0333333
lavfi.signalstats.YAVG=121.25
lavfi.signalstats.YMAX=222
lavfi.signalstats.YDIF=2.25
`;

describe('signalstats', () => {
  it('reads one entry per frame', () => {
    const s = parseSignalstats(SIGNALSTATS);
    expect(s.t).toEqual([0, 0.0333333]);
    expect(s.yavg).toEqual([120.5, 121.25]);
    expect(s.ymax).toEqual([221, 222]);
    expect(s.ydif).toEqual([0, 2.25]);
  });

  it('gives the same series however the text is cut into chunks', () => {
    const whole = parseSignalstats(SIGNALSTATS);
    const parser = new SignalstatsParser();
    for (let at = 0; at < SIGNALSTATS.length; at += 7) parser.push(SIGNALSTATS.slice(at, at + 7));
    expect(parser.finish()).toEqual(whole);
  });

  it('ignores lines that are not part of a frame block', () => {
    const s = parseSignalstats(`lavfi.signalstats.YAVG=1\nnoise\n${SIGNALSTATS}`);
    expect(s.t).toHaveLength(2);
  });
});

describe('ebur128', () => {
  const LOG = `[Parsed_ebur128_1 @ 0x1] Summary:

  Integrated loudness:
    I:         -13.8 LUFS
    Threshold: -24.0 LUFS

  Loudness range:
    LRA:         7.2 LU

  True peak:
    Peak:       -1.6 dBFS
`;
  it('reads the summary', () => {
    expect(parseEbur128(LOG)).toEqual({ integrated: -13.8, range: 7.2, truePeak: -1.6 });
  });
  it('reads digital silence as minus infinity', () => {
    const l = parseEbur128(` Summary:
 I: -inf LUFS
 LRA: 0.0 LU
 Peak: -inf dBFS
`);
    expect(l.integrated).toBe(Number.NEGATIVE_INFINITY);
    expect(l.truePeak).toBe(Number.NEGATIVE_INFINITY);
  });
  it('gives NaN when there is no summary', () => {
    expect(parseEbur128('nothing here').integrated).toBeNaN();
  });
});

describe('silencedetect', () => {
  it('pairs starts with ends and closes an open silence at the end of the sound', () => {
    const log = 'silence_start: 2\nsilence_end: 5.5 | silence_duration: 3.5\nsilence_start: 9';
    expect(parseSilencedetect(log, 12)).toEqual([
      { startS: 2, endS: 5.5 },
      { startS: 9, endS: 12 },
    ]);
  });
});

describe('ffmpeg -progress', () => {
  const block = (us: string, end = false): string =>
    `frame=0\nbitrate=N/A\ntotal_size=N/A\nout_time_us=${us}\nout_time_ms=${us}\nout_time=00:00:04.000000\nspeed= 280x\nprogress=${end ? 'end' : 'continue'}\n`;

  it('reads the position the pass ended at, in seconds', () => {
    expect(parseProgressDuration(block('4000000', true))).toBe(4);
  });

  it('takes the last position of a run with several progress blocks', () => {
    expect(parseProgressDuration(block('1000000') + block('2500000') + block('5750000', true))).toBe(5.75);
  });

  it('reads out_time when out_time_us is not printed, with Windows line endings', () => {
    expect(parseProgressDuration('out_time=00:01:02.500000\r\nprogress=end\r\n')).toBe(62.5);
    expect(parseProgressDuration(block('4000000', true).replace(/\n/g, '\r\n'))).toBe(4);
  });

  it('gives null when there is no position, or none past zero', () => {
    expect(parseProgressDuration('')).toBeNull();
    expect(parseProgressDuration('progress=end\n')).toBeNull();
    expect(parseProgressDuration(block('N/A', true).replace('out_time=00:00:04.000000', 'out_time=N/A'))).toBeNull();
    expect(parseProgressDuration(block('-9223372036854775808', true).replace('out_time=00:00:04.000000', 'out_time=-577014:32:22.77'))).toBeNull();
    expect(parseProgressDuration(block('0', true).replace('out_time=00:00:04.000000', 'out_time=00:00:00.000000'))).toBeNull();
  });
});

describe('ffprobe', () => {
  it('reads streams and the packet count', () => {
    const json = JSON.stringify({
      format: { duration: '10.5', size: '1000' },
      streams: [
        { codec_type: 'video', codec_name: 'h264', width: 640, height: 360, avg_frame_rate: '30/1', duration: '10.5', nb_read_packets: '315' },
        { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, duration: '10.52' },
      ],
    });
    const info = parseProbe(json);
    expect(info.video).toMatchObject({ width: 640, height: 360, fps: 30, packets: 315 });
    expect(info.audio).toMatchObject({ codec: 'aac', sampleRate: 48000 });
    expect(info.durationS).toBe(10.5);
  });
  it('does not take a length of 0 (or N/A) for a length: the file does not know how long it is', () => {
    const json = JSON.stringify({
      format: { duration: '0.000000' },
      streams: [
        { codec_type: 'video', codec_name: 'h264', width: 320, height: 180, avg_frame_rate: '30/1', duration: '0.000000' },
        { codec_type: 'audio', codec_name: 'aac', duration: 'N/A' },
      ],
    });
    const info = parseProbe(json);
    expect(info.durationS).toBeNull();
    expect(info.video!.durationS).toBeNull();
    expect(info.audio!.durationS).toBeNull();
  });
  it('reports a missing stream as null', () => {
    expect(parseProbe(JSON.stringify({ format: {}, streams: [] })).video).toBeNull();
  });
});
