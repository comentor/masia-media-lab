import { useState } from 'react';
import { sendPrompt, stopRun, type Hello } from './api';
import type { RunView } from './run-view';

const EXAMPLES = [
  'Park the last scene and give scene 3 two more seconds.',
  'Move scene 5 to the end.',
  'Split scene 4 before its second sentence.',
  'Add a one-second pause after every scene shorter than 15 seconds.',
];

export function PromptBox({ hello, run }: { hello: Hello | null; run: RunView }): React.ReactElement {
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const configured = hello?.llm.configured === true;

  async function submit(): Promise<void> {
    const prompt = text.trim();
    if (prompt === '' || run.active) return;
    setNotice(null);
    const answer = await sendPrompt(prompt);
    if (answer.ok) setText('');
    else setNotice(answer.help ?? 'The prompt was not accepted.');
  }

  return (
    <section className="prompt" data-testid="prompt-box">
      <div className="prompt-head">
        <strong>Ask</strong>
        <span className="muted">
          {configured && hello?.llm.configured ? `${hello.llm.model} drives the same tools` : 'prompt box off'}
        </span>
      </div>
      {hello && !hello.llm.configured ? <p className="help">{hello.llm.help}</p> : null}
      <textarea
        value={text}
        placeholder={configured ? 'What should change in the film?  (Ctrl+Enter to run)' : 'Set ANTHROPIC_API_KEY to enable this box'}
        disabled={!configured}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit();
        }}
      />
      <div className="prompt-actions">
        <div className="chips">
          {EXAMPLES.map((example) => (
            <button key={example} type="button" className="chip" disabled={!configured} onClick={() => setText(example)}>
              {example}
            </button>
          ))}
        </div>
        {run.active ? (
          <button type="button" onClick={() => void stopRun()}>Stop</button>
        ) : (
          <button type="button" className="primary" disabled={!configured || text.trim() === ''} onClick={() => void submit()}>Run</button>
        )}
      </div>
      {notice ? <p className="help">{notice}</p> : null}
    </section>
  );
}
