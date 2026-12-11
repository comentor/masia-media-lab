import { useEffect, useMemo, useRef } from 'react';
import { formatChange } from '@masia-media-lab/studio-tools/diff';
import type { LogEntry } from '@masia-media-lab/studio-tools';
import type { RunView } from './run-view';

const time = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour12: false });

function argsLine(args: unknown): string {
  if (typeof args !== 'object' || args === null) return '';
  return Object.entries(args as Record<string, unknown>)
    .filter(([k]) => k !== 'expectedDraftVersion')
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' ');
}

function Entry({ entry }: { entry: LogEntry }): React.ReactElement {
  if (entry.tool === '(prompt)') {
    return (
      <li className="entry prompt-entry">
        <span className="who">you</span> {entry.message}
      </li>
    );
  }
  if (entry.tool === '(answer)') {
    return (
      <li className="entry answer-entry">
        <span className="who">model</span> {entry.message}
      </li>
    );
  }
  return (
    <li className={`entry ${entry.mode}`} data-testid="log-entry">
      <div className="entry-head">
        <span className="time">{time(entry.at)}</span>
        <span className={`actor ${entry.actor}`}>{entry.client && entry.actor === 'mcp' ? `mcp · ${entry.client}` : entry.actor}</span>
        <code className="tool">{entry.tool}</code>
        <span className={`mode ${entry.mode}`}>{entry.mode}</span>
        {entry.mode === 'write' ? <span className="ver">v{entry.version.from} → v{entry.version.to}</span> : null}
      </div>
      <div className="args">{argsLine(entry.args)}</div>
      <div className="msg">{entry.message}</div>
      {entry.changes.length > 0 ? (
        <pre className="diff">
          {entry.changes.map((c, i) => (
            <div key={i} className={c.op}>{formatChange(c)}</div>
          ))}
          {entry.truncated > 0 ? <div className="muted">… {entry.truncated} more</div> : null}
        </pre>
      ) : null}
    </li>
  );
}

export function ChangeLog({ log, run }: { log: LogEntry[]; run: RunView }): React.ReactElement {
  const end = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => log, [log]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [shown.length, run.steps.length, run.steps]);

  return (
    <section className="changelog" data-testid="changelog">
      <div className="prompt-head">
        <strong>Change log</strong>
        <span className="muted">every tool call, whoever made it</span>
      </div>
      <ul>
        {shown.map((entry) => (
          <Entry key={entry.id} entry={entry} />
        ))}
        {run.active || run.error ? (
          <li className="entry live">
            <div className="entry-head">
              <span className="actor llm">llm</span>
              <span className="muted">{run.active ? 'working…' : 'stopped'}</span>
            </div>
            {run.steps.map((step, i) =>
              step.kind === 'text' ? (
                <p key={i} className="live-text">{step.text}</p>
              ) : (
                <div key={step.id} className={`live-tool ${step.status}`}>
                  <code>{step.name}</code> <span className="muted">{argsLine(step.input)}</span> {step.status === 'running' ? '…' : null}
                </div>
              ),
            )}
            {run.error ? <p className="help">{run.error}</p> : null}
          </li>
        ) : null}
        {shown.length === 0 && !run.active ? <li className="muted pad">No tool calls yet. Edit the film from the page, from the prompt box, or from an MCP client.</li> : null}
      </ul>
      <div ref={end} />
    </section>
  );
}
