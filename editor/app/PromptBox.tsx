import { useState } from 'react';
import { sendPrompt, stopRun, type Hello } from './api';
import type { RunView } from './run-view';

/** One line saying who answers, and on what. */
function whoAnswers(hello: Hello | null): string {
  if (!hello) return '';
  const llm = hello.llm;
  if (!llm.configured) return 'prompt box off';
  return llm.mode === 'api' ? `${llm.label} on your API key drives the same tools` : 'Claude Code on your sign-in drives the same tools over MCP';
}

export function PromptBox({ hello, run }: { hello: Hello | null; run: RunView }): React.ReactElement {
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const configured = hello?.llm.configured === true;
  const suggestions = hello?.suggestions ?? [];

  async function submit(prompt: string): Promise<void> {
    const wanted = prompt.trim();
    if (wanted === '' || run.active) return;
    setNotice(null);
    try {
      const answer = await sendPrompt(wanted);
      if (answer.ok) setText('');
      else setNotice(answer.help ?? 'The prompt was not accepted.');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="prompt" data-testid="prompt-box">
      <div className="prompt-head">
        <strong>Ask</strong>
        <span className="muted">{whoAnswers(hello)}</span>
      </div>
      {hello && !hello.llm.configured ? <p className="help" data-testid="prompt-help">{hello.llm.help}</p> : null}
      <div className="chips" data-testid="suggestions">
        {suggestions.map((example) => (
          <button key={example} type="button" className="chip" disabled={!configured || run.active} title="Run this prompt" onClick={() => void submit(example)}>
            {example}
          </button>
        ))}
      </div>
      <textarea
        value={text}
        placeholder={configured ? 'Ask for an edit, or click one above.  (Ctrl+Enter to run)' : 'The prompt box is off: see above for the command that turns it on'}
        disabled={!configured}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit(text);
        }}
      />
      <div className="prompt-actions">
        <span className="muted run-note">
          {run.active ? 'working…' : run.stopReason !== null ? `done in ${run.turns ?? 0} turns${run.costUsd !== null ? `, $${run.costUsd.toFixed(3)}` : ''}` : ''}
        </span>
        {run.active ? (
          <button type="button" onClick={() => void stopRun()}>Stop</button>
        ) : (
          <button type="button" className="primary" disabled={!configured || text.trim() === ''} onClick={() => void submit(text)}>Run</button>
        )}
      </div>
      {notice ? <p className="help">{notice}</p> : null}
    </section>
  );
}
