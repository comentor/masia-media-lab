import type { Surface } from '../../src/render/surface.ts';
import type { AssetView } from '../../src/render/assets.ts';

/**
 * A stand-in 2D context that records every call and property write as a line of text. Two renders are "the same
 * picture" when their logs are equal: a stricter and browser-free check than comparing pixels.
 */
export function recordingSurface(width = 1280, height = 720, log: string[] = []): Surface & { log: string[] } {
  const state: Record<string, unknown> = {};
  const gradient = (kind: string, args: unknown[]) => {
    const id = log.length;
    log.push(`${kind}(${args.join(',')})#${id}`);
    return { addColorStop: (o: number, c: string) => log.push(`stop#${id}(${o},${c})`) };
  };
  const ctx = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return (...a: unknown[]) => gradient(prop, a);
        if (prop === 'measureText') return (t: string) => ({ width: t.length * 11 });
        if (prop === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
        if (prop in state) return state[prop];
        return (...a: unknown[]) => {
          log.push(`${prop}(${a.map((x) => (typeof x === 'object' && x !== null ? '[obj]' : String(x))).join(',')})`);
        };
      },
      set(_t, prop: string, value: unknown) {
        state[prop] = value;
        log.push(`${prop}=${typeof value === 'object' && value !== null ? '[obj]' : String(value)}`);
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return { canvas: {} as HTMLCanvasElement, ctx, width, height, log };
}

export const noAssets: AssetView = { image: () => null, videoFrame: () => null, missing: new Set() };
