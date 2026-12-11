/**
 * Content hash of generated geometry. Two lanes of a multiply-xor mix over the 32-bit words of every typed array,
 * keyed by the part's name: cheap enough to run on a million floats, and good enough to say "same seed, same city".
 * It is not cryptographic and does not try to be.
 */
export type Numeric = Float32Array | Uint32Array;

export function geometryHash(parts: Readonly<Record<string, Numeric>>): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const mix = (w: number): void => {
    h1 = Math.imul(h1 ^ w, 2654435761);
    h2 = Math.imul(h2 ^ w, 1597334677);
  };
  for (const name of Object.keys(parts).sort()) {
    for (let i = 0; i < name.length; i += 1) mix(name.charCodeAt(i));
    const a = parts[name] as Numeric;
    const words = new Uint32Array(a.buffer, a.byteOffset, a.byteLength >> 2);
    mix(words.length);
    for (let i = 0; i < words.length; i += 1) mix(words[i] as number);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
