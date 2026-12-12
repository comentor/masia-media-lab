import type { Bed } from '@masia-media-lab/spec';

export type FrameFormat = 'raw' | 'png';

export interface MasterOptions {
  width: number;
  height: number;
  fps: number;
  format: FrameFormat;
  output: string;
  /** x264 constant rate factor of the master (lower is larger). */
  crf: number;
  /** Excerpt length, seconds; keeps an audio bed that outlasts the video from lengthening the file. */
  durationS: number;
  /** An audio input to mix in: the file and the filter chain that shapes it (see bedFilter). */
  audio?: { file: string; filter: string };
}

/** RGB to Rec. 709 limited-range YUV: stated, not left to the converter's default (which would be Rec. 601). */
export const COLOR_FILTER = 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p';

/**
 * The ffmpeg arguments that turn a stream of frames on stdin into the master mp4. Raw frames are RGBA at the render's
 * size; PNG frames are a PNG image sequence. Colour is tagged Rec. 709 so a player does not guess.
 */
export function masterArgs(o: MasterOptions): string[] {
  const input =
    o.format === 'raw'
      ? ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${o.width}x${o.height}`, '-framerate', String(o.fps), '-i', 'pipe:0']
      : ['-f', 'image2pipe', '-c:v', 'png', '-framerate', String(o.fps), '-i', 'pipe:0'];
  const audioIn = o.audio ? ['-i', o.audio.file] : [];
  // With an audio input the video filter has to live inside the filter graph too.
  const maps = o.audio
    ? ['-filter_complex', '[0:v]' + COLOR_FILTER + '[v];[1:a]' + o.audio.filter + '[a]', '-map', '[v]', '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000']
    : ['-vf', COLOR_FILTER, '-an'];
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    ...input, ...audioIn, ...maps,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', String(o.crf), '-pix_fmt', 'yuv420p',
    '-g', String(Math.round(o.fps * 2)),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-t', o.durationS.toFixed(3),
    '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1',
    '-movflags', '+faststart',
    // named, not guessed from the extension: a render writes `<out>.part` and renames it when ffmpeg is done
    '-f', 'mp4',
    o.output,
  ];
}

const sec = (ms: number): string => (ms / 1000).toFixed(3);

/**
 * The audio filter chain of the spec's bed for an excerpt `[fromMs, toMs)` of a film `totalMs` long. The bed plays from
 * film time 0; its gain and both fades are applied on the film's own timeline first, then the excerpt is cut out, so a
 * fade that falls inside the excerpt lands at the same film time it would in the full render. Silence pads the tail.
 */
export function bedFilter(bed: Pick<Bed, 'gainDb' | 'fadeInMs' | 'fadeOutMs'>, fromMs: number, toMs: number, totalMs: number): string {
  const parts = [`volume=${bed.gainDb}dB`];
  if (bed.fadeInMs > 0) parts.push(`afade=t=in:st=0:d=${sec(bed.fadeInMs)}`);
  if (bed.fadeOutMs > 0) parts.push(`afade=t=out:st=${sec(Math.max(0, totalMs - bed.fadeOutMs))}:d=${sec(bed.fadeOutMs)}`);
  parts.push(`atrim=start=${sec(fromMs)}:end=${sec(toMs)}`, 'asetpts=PTS-STARTPTS', 'apad');
  return parts.join(',');
}
