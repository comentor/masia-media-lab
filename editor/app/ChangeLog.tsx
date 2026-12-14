/** Activity: every tool call on the film, whoever made it (the page, the model, an MCP client), newest first, with what it changed. */
import { formatChange } from '@masia-media-lab/studio-tools/diff';
import type { LogEntry } from '@masia-media-lab/studio-tools';

const time = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour12: false });

const WHO: Record<LogEntry['actor'], string> = { ui: 'You', llm: 'Model', mcp: 'MCP', script: 'Script' };

function Version({ entry }: { entry: LogEntry }): React.ReactElement {
  if (entry.mode === 'refused') return <span className="tag fail">Refused</span>;
  if (entry.mode === 'write') return <>v{entry.version.from} → v{entry.version.to}</>;
  return <>{entry.mode}</>;
}

function Entry({ entry }: { entry: LogEntry }): React.ReactElement {
  if (entry.tool === '(prompt)' || entry.tool === '(answer)') {
    const asked = entry.tool === '(prompt)';
    return (
      <li className={asked ? 'prompt-entry' : 'answer-entry'}>
        <span className="at">{time(entry.at)}</span>
        <span className="who">{asked ? 'You' : 'Model'}</span>
        <span className="msg">{entry.message}</span>
        <span className="ver">{asked ? 'asked' : 'answer'}</span>
      </li>
    );
  }
  return (
    <li data-testid="log-entry" className={entry.mode}>
      <span className="at">{time(entry.at)}</span>
      <span className="who" title={entry.client ? `${WHO[entry.actor]} · ${entry.client}` : WHO[entry.actor]}>
        {WHO[entry.actor]}
      </span>
      <span className="msg">
        <code className="tool">{entry.tool}</code>
        {entry.message}
        {entry.changes.map((c, i) => (
          <span key={i} className="chg">
            {formatChange(c)}
          </span>
        ))}
        {entry.truncated > 0 ? <span className="chg">… {entry.truncated} more</span> : null}
      </span>
      <span className="ver">
        <Version entry={entry} />
      </span>
    </li>
  );
}

export function ChangeLog({ log, hidden }: { log: LogEntry[]; hidden: boolean }): React.ReactElement {
  return (
    <div className="dock-body" role="tabpanel" id="dock-activity" aria-labelledby="tab-activity" hidden={hidden} data-testid="changelog">
      <ul className="log">
        {[...log].reverse().map((entry) => (
          <Entry key={entry.id} entry={entry} />
        ))}
        {log.length === 0 ? <li className="empty-log">No edits yet. Edits from the panels, the prompt and MCP clients all land here, newest first.</li> : null}
      </ul>
    </div>
  );
}
