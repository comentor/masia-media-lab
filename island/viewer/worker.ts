/**
 * Builds the world off the page: buildWorld takes several seconds at the demo's size, and the page stays responsive while
 * it runs. The grids are transferred, not copied.
 */
import { computeView } from "./compute.ts";
import { payloadBuffers } from "./payload.ts";

interface WorkerScope {
  onmessage: ((e: MessageEvent<{ seed: number }>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
}
const scope = globalThis as unknown as WorkerScope;

scope.onmessage = async (e) => {
  try {
    const result = await computeView(e.data.seed);
    scope.postMessage({ ok: true, result }, payloadBuffers(result));
  } catch (err) {
    scope.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) }, []);
  }
};
