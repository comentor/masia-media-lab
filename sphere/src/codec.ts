/** Read a PNG or a JPEG into 8-bit RGBA, and write RGBA as either; pure JavaScript (pngjs, jpeg-js), so the bytes are the same on any machine. */
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { Rgba } from './bake-skin';

export type ImageFormat = 'png' | 'jpg';

export function sniff(bytes: Uint8Array): ImageFormat | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  return null;
}

export function decodeImage(bytes: Uint8Array): Rgba {
  const kind = sniff(bytes);
  if (kind === 'png') {
    const png = PNG.sync.read(Buffer.from(bytes));
    return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) };
  }
  if (kind === 'jpg') {
    const img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
    return { width: img.width, height: img.height, data: img.data };
  }
  throw new Error('codec: the file is neither a PNG nor a JPEG');
}

/** JPEG at `quality` (1..100), or PNG at deflate level 9. */
export function encodeImage(img: Rgba, format: ImageFormat, quality = 90): Uint8Array {
  if (format === 'jpg') return new Uint8Array(jpeg.encode({ width: img.width, height: img.height, data: img.data }, quality).data);
  const png = new PNG({ width: img.width, height: img.height, deflateLevel: 9 });
  Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength).copy(png.data);
  return new Uint8Array(PNG.sync.write(png, { deflateLevel: 9 }));
}
