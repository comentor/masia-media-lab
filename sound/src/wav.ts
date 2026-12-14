/**
 * 16-bit PCM WAV, mono, in and out: the one audio format this package writes. Every synthesis adapter and the effect makers hand
 * back float samples in -1..1; `encodeWav` clips and rounds them the same way every time, so the same samples give the same bytes.
 */

export interface Pcm {
  /** Samples per second. */
  readonly rate: number;
  /** Mono samples, -1..1. */
  readonly samples: Float32Array;
}

/** Bytes of a mono 16-bit WAV of these samples. */
export function encodeWav({ rate, samples }: Pcm): Uint8Array {
  if (!Number.isInteger(rate) || rate <= 0) throw new Error(`a sample rate is a whole number over 0, got ${rate}`);
  const data = samples.length * 2;
  const out = new Uint8Array(44 + data);
  const v = new DataView(out.buffer);
  const ascii = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i += 1) out[at + i] = s.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  v.setUint32(4, 36 + data, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ascii(36, 'data');
  v.setUint32(40, data, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
  return out;
}

/** Reads a PCM WAV (8/16/24/32-bit integer or 32-bit float, any channel count); channels are averaged to mono. */
export function decodeWav(bytes: Uint8Array): Pcm {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number): string => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file (no RIFF/WAVE header)');
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = tag(at);
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ') {
      let format = v.getUint16(body, true);
      if (format === 0xfffe && size >= 26) format = v.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE: the sub-format
      fmt = { format, channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before its fmt chunk');
      const width = fmt.bits / 8;
      const frames = Math.floor(Math.min(size, bytes.length - body) / (width * fmt.channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i += 1) {
        let sum = 0;
        for (let c = 0; c < fmt.channels; c += 1) sum += sampleAt(v, body + (i * fmt.channels + c) * width, fmt.format, fmt.bits);
        out[i] = sum / fmt.channels;
      }
      return { rate: fmt.rate, samples: out };
    }
    at = body + size + (size % 2);
  }
  throw new Error('WAV without a data chunk');
}

function sampleAt(v: DataView, at: number, format: number, bits: number): number {
  if (format === 3 && bits === 32) return v.getFloat32(at, true);
  if (format !== 1) throw new Error(`WAV sample format ${format} is not PCM`);
  if (bits === 16) return v.getInt16(at, true) / 0x8000;
  if (bits === 8) return (v.getUint8(at) - 128) / 128;
  if (bits === 24) {
    const n = v.getUint8(at) | (v.getUint8(at + 1) << 8) | (v.getInt8(at + 2) << 16);
    return n / 0x800000;
  }
  if (bits === 32) return v.getInt32(at, true) / 0x80000000;
  throw new Error(`WAV with ${bits}-bit samples`);
}

/** Length of the samples in whole ms (rounded up: a take is never said to be shorter than it is). */
export const durationMs = ({ rate, samples }: Pcm): number => Math.ceil((samples.length * 1000) / rate);
