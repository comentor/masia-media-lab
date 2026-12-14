/** The dock under the timeline: the prompt and the activity, one at a time, and who answers the prompt. */
import { useEffect, useRef, useState } from 'react';
import type { LogEntry } from '@masia-media-lab/studio-tools';
import type { Hello } from './api';
import { ChangeLog } from './ChangeLog';
import { PromptBox } from './PromptBox';
import type { RunView } from './run-view';

type DockTab = 'prompt' | 'activity';

/** One line naming who answers the prompt, and what it runs on. */
function whoAnswers(hello: Hello | null): { text: string; title: string } {
  if (!hello) return { text: 'Connecting…', title: '' };
  const llm = hello.llm;
  if (!llm.configured) return { text: 'No model connected', title: llm.help };
  return llm.mode === 'api'
    ? { text: `Answers: ${llm.label} on your API key · the same tools the panels use`, title: 'The prompt runs on your Anthropic key (ANTHROPIC_API_KEY, or the one saved under ⋯ → Keys).' }
    : { text: 'Answers: Claude Code on your sign-in · the same tools the panels use', title: 'No API key: the prompt runs through your Claude Code sign-in, with the MCP server of this editor.' };
}

export function Dock({ hello, run, log, onKeys }: { hello: Hello | null; run: RunView; log: LogEntry[]; onKeys?: () => void }): React.ReactElement {
  const [tab, setTab] = useState<DockTab>('prompt');
  const who = whoAnswers(hello);
  const edits = log.filter((e) => e.tool !== '(prompt)' && e.tool !== '(answer)').length;

  // a run that starts brings its steps into view
  const lastRun = useRef<string | null>(null);
  useEffect(() => {
    if (run.runId !== null && run.runId !== lastRun.current) {
      lastRun.current = run.runId;
      setTab('prompt');
    }
  }, [run.runId]);

  const tabs: { id: DockTab; label: string; count?: number }[] = [
    { id: 'prompt', label: 'Prompt' },
    { id: 'activity', label: 'Activity', count: edits },
  ];
  return (
    <section className="dock" aria-label="Prompt and activity">
      <div className="dock-tabs" role="tablist" aria-label="Dock">
        {tabs.map((t, i) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-controls={`dock-${t.id}`}
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            className="tab"
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              const next = tabs[(i + 1) % tabs.length]!;
              setTab(next.id);
              (e.currentTarget.parentElement?.querySelector(`#tab-${next.id}`) as HTMLElement | null)?.focus();
            }}
          >
            {t.label}
            {t.count !== undefined ? <span className="cnt">{t.count}</span> : null}
          </button>
        ))}
        <span className="dock-who" title={who.title} data-testid="prompt-mode">
          {who.text}
        </span>
        {hello && !hello.llm.configured && hello.keysPanel && onKeys ? (
          <button type="button" className="btn ghost sm" onClick={onKeys} data-testid="prompt-keys">
            Add a key
          </button>
        ) : null}
      </div>
      <PromptBox hello={hello} run={run} hidden={tab !== 'prompt'} />
      <ChangeLog log={log} hidden={tab !== 'activity'} />
    </section>
  );
}
