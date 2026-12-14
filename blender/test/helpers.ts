/** Test helpers: a tiny glTF writer (a synthetic world) and a PNG reader, so the container proof needs no other package. */
import { inflateSync } from 'node:zlib';

type V3 = [number, number, number];

interface MeshIn {
  name: string;
  pos: number[];
  nrm: number[];
  idx: number[];
  col?: number[];
  material: number;
  translation?: V3;
}

export function glb(meshes: MeshIn[], materials: object[], extensionsUsed: string[] = []): Buffer {
  const chunks: Buffer[] = [];
  let off = 0;
  const views: object[] = [];
  const accs: object[] = [];
  const add = (buf: Buffer, target: number) => {
    const pad = (4 - (buf.length % 4)) % 4;
    views.push({ buffer: 0, byteOffset: off, byteLength: buf.length, target });
    chunks.push(buf, Buffer.alloc(pad));
    off += buf.length + pad;
    return views.length - 1;
  };
  const f32 = (a: number[], type: string, minmax = false) => {
    const n = type === 'VEC3' ? 3 : 4;
    const acc: Record<string, unknown> = { bufferView: add(Buffer.from(new Float32Array(a).buffer), 34962), componentType: 5126, count: a.length / n, type };
    if (minmax) {
      acc.min = [0, 1, 2].map((k) => Math.min(...a.filter((_, i) => i % 3 === k)));
      acc.max = [0, 1, 2].map((k) => Math.max(...a.filter((_, i) => i % 3 === k)));
    }
    accs.push(acc);
    return accs.length - 1;
  };
  const gm = meshes.map((m) => {
    const attributes: Record<string, number> = { POSITION: f32(m.pos, 'VEC3', true), NORMAL: f32(m.nrm, 'VEC3') };
    if (m.col) attributes.COLOR_0 = f32(m.col, 'VEC4');
    accs.push({ bufferView: add(Buffer.from(new Uint32Array(m.idx).buffer), 34963), componentType: 5125, count: m.idx.length, type: 'SCALAR' });
    return { name: m.name, primitives: [{ attributes, indices: accs.length - 1, material: m.material }] };
  });
  const json = {
    asset: { version: '2.0', generator: 'masia-media-lab blender test' },
    extensionsUsed,
    scene: 0,
    scenes: [{ nodes: meshes.map((_, i) => i) }],
    nodes: meshes.map((m, i) => ({ name: m.name, mesh: i, ...(m.translation ? { translation: m.translation } : {}) })),
    meshes: gm,
    materials,
    accessors: accs,
    bufferViews: views,
    buffers: [{ byteLength: off }],
  };
  let j = Buffer.from(JSON.stringify(json));
  j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + j.length + 8 + bin.length, 8);
  const ch = (len: number, type: number) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  return Buffer.concat([head, ch(j.length, 0x4e4f534a), j, ch(bin.length, 0x004e4942), bin]);
}

/** A box of half-size h around the node origin, normals out. */
export function box(h: number): Pick<MeshIn, 'pos' | 'nrm' | 'idx'> {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const faces: [V3, V3, V3][] = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  ];
  for (const [n, u, v] of faces) {
    const o = pos.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      for (let k = 0; k < 3; k++) pos.push(h * (n[k]! + a * u[k]! + b * v[k]!));
      nrm.push(...n);
    }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  return { pos, nrm, idx };
}

/** The keys of a PNG's text chunks (tEXt, zTXt, iTXt): where Blender's metadata stamp (date, render time) would be. */
export function pngTextKeys(buf: Buffer): string[] {
  const keys: string[] = [];
  for (let p = 8; p < buf.length; ) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const body = buf.subarray(p + 8, p + 8 + len);
      keys.push(body.toString('latin1', 0, body.indexOf(0)));
    }
    p += 12 + len;
  }
  return keys;
}

/** An 8-bit RGB or RGBA, non-interlaced PNG -> { width, height, channels, data }. */
export function readPng(buf: Buffer): { width: number; height: number; channels: number; data: Uint8Array } {
  let p = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[12] !== 0) throw new Error('only 8-bit non-interlaced PNGs');
      channels = body[9] === 2 ? 3 : body[9] === 6 ? 4 : 0;
      if (!channels) throw new Error('only RGB / RGBA PNGs');
    } else if (type === 'IDAT') idat.push(body);
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels]! : 0;
      let v = src[x]!;
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = v & 255;
    }
  }
  return { width, height, channels, data: out };
}
