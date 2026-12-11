/** Turning GateResults into the table a person reads and the JSON a script reads. Pure. */
import type { GateResult, Status } from './types.ts';

export interface Report {
  readonly file: string;
  readonly status: Status;
  readonly counts: Readonly<Record<Status, number>>;
  readonly results: readonly GateResult[];
}

/** FAIL if any gate failed (or, with `strict`, was skipped); PASS if at least one passed; SKIP if nothing could be measured. */
export function summarize(file: string, results: readonly GateResult[], strict: boolean): Report {
  const counts: Record<Status, number> = { PASS: 0, FAIL: 0, SKIP: 0 };
  for (const r of results) counts[r.status] += 1;
  const status: Status = counts.FAIL > 0 || (strict && counts.SKIP > 0) ? 'FAIL' : counts.PASS > 0 ? 'PASS' : 'SKIP';
  return { file, status, counts, results };
}

export function exitCode(report: Report): number {
  return report.status === 'FAIL' ? 1 : 0;
}

export interface TableOptions {
  /** Print every gate's particulars, not only those of the gates that did not pass. */
  readonly verbose: boolean;
  /** Print the rule each gate judged by. */
  readonly rules: boolean;
}

export function formatTable(report: Report, header: string, opts: TableOptions): string {
  const idWidth = Math.max(4, ...report.results.map((r) => r.id.length));
  const lines: string[] = [header, ''];
  lines.push(`${'GATE'.padEnd(idWidth)}  STATUS  MEASURED`);
  for (const r of report.results) {
    lines.push(`${r.id.padEnd(idWidth)}  ${r.status.padEnd(6)}  ${r.measured}`);
    const showDetail = opts.verbose || r.status !== 'PASS';
    if (showDetail) for (const d of r.detail) lines.push(`${' '.repeat(idWidth + 8)}- ${d}`);
    if (opts.rules) lines.push(`${' '.repeat(idWidth + 8)}rule: ${r.rule}`);
  }
  const { PASS, FAIL, SKIP } = report.counts;
  lines.push('', `${report.status}  (${PASS} pass, ${FAIL} fail, ${SKIP} skipped)`);
  return lines.join('\n');
}

export function formatJson(report: Report, extra: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({ file: report.file, status: report.status, counts: report.counts, ...extra, gates: report.results }, null, 2);
}
