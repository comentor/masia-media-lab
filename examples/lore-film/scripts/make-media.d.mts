export function joinGraph(
  durations: readonly number[],
  xf: number,
  options: { withAudio: boolean },
): { graph: string; v: string; a: string | null; total: number };
