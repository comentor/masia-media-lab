import { runOrThrow } from './ffmpeg.ts';

export interface Probe {
  codec: string;
  width: number;
  height: number;
  fps: number;
  /** Video frames in the file: the packets ffprobe counts (one per frame in these files), not a header field. */
  frames: number;
  durationS: number;
  pixFmt: string;
  colorSpace: string | null;
  hasAudio: boolean;
  bytes: number;
  /** Mean video bitrate, kbit/s, from the file size and duration. */
  kbps: number;
}

const ratio = (r: string): number => {
  const [a, b] = r.split('/').map(Number);
  return b ? a! / b : Number(r);
};

/** Facts of an mp4 by reading it back with ffprobe: what the render and the ladder are checked against. */
export async function probe(file: string): Promise<Probe> {
  const out = await runOrThrow('ffprobe', [
    '-v', 'error', '-count_packets', '-show_streams', '-show_format', '-of', 'json', file,
  ]);
  const j = JSON.parse(out) as {
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string; nb_read_packets?: string; pix_fmt?: string; color_space?: string }[];
    format: { duration?: string; size?: string };
  };
  const v = j.streams.find((s) => s.codec_type === 'video');
  if (!v) throw new Error('no video stream in ' + file);
  const durationS = Number(j.format.duration ?? 0);
  const bytes = Number(j.format.size ?? 0);
  return {
    codec: v.codec_name,
    width: v.width ?? 0,
    height: v.height ?? 0,
    fps: ratio(v.r_frame_rate ?? '0/1'),
    frames: Number(v.nb_read_packets ?? 0),
    durationS,
    pixFmt: v.pix_fmt ?? '',
    colorSpace: v.color_space ?? null,
    hasAudio: j.streams.some((s) => s.codec_type === 'audio'),
    bytes,
    kbps: durationS > 0 ? Math.round((bytes * 8) / durationS / 1000) : 0,
  };
}
