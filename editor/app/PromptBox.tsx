/**
 * The prompt: a line to ask for an edit, one-click suggestions, and the run as it happens — what the model says and each tool it
 * calls, with the answer of each call. Off (no key, no Claude Code), it says how to turn it on; the panels work either way.
 */
import { useEffect, useRef, useState } from 'react';
import { sendPrompt, stopRun, type Hello } from './api';
import { Icon } from './icons';
import { clock } from './model';
import type { RunView, Step } from './run-view';

export function argsLine(args: unknown): string {
  if (typeof args !== 'object' || args === null) return '';
  return Object.entries(args as Record<string, unknown>)
    .filter(([k]) => k !== 'expectedDraftVersion')
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' ');
}

function StepRow({ step }: { step: Step }): React.ReactElement {
  if (step.kind === 'text') {
    return (
      <li className="step think">
        <Icon name="dot3" />
        <span className="what">{step.text.trim()}</span>
      </li>
    );
  }
  const cls = step.status === 'running' ? '' : step.status === 'ok' ? ' ok' : ' bad';
  return (
    <li className={`step${cls}`}>
      {step.status === 'running' ? <span className="pulse" aria-label="running" /> : <Icon name={step.status === 'ok' ? 'check' : 'x'} />}
      <span className="what">
        <code>{step.name}</code> <span className="args">{argsLine(step.input)}</span>
        {step.message ? <span className="why">{step.message}</span> : null}
      </span>
    </li>
  );
}

/** Seconds since the run started, ticking while it works. */
function useElapsed(run: RunView): number {
  const [now, setNow] = useState(() => Date.now());
  const started = useRef<{ id: string | null; at: number }>({ id: null, at: Date.now() });
  if (run.runId !== started.current.id) started.current = { id: run.runId, at: Date.now() };
  useEffect(() => {
    if (!run.active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [run.active]);
  return Math.max(0, now - started.current.at);
}

export function PromptBox({ hello, run, hidden }: { hello: Hello | null; run: RunView; hidden: boolean }): React.ReactElement {
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const elapsed = useElapsed(run);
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

  let body: React.ReactElement;
  if (!hello) {
    body = (
      <div className="composer">
        <textarea aria-label="Ask for an edit" placeholder="Connecting to the editor server…" disabled rows={1} />
        <button type="button" className="btn primary lg" aria-label="Run" disabled>
          Run
        </button>
      </div>
    );
  } else if (!hello.llm.configured) {
    const [first, ...rest] = hello.llm.help.split('\n');
    body = (
      <div className="info" data-testid="prompt-help">
        <Icon name="info" />
        <div>
          <b>The prompt is off</b>
          <p>{first}</p>
          {rest.length > 0 ? <pre>{rest.join('\n')}</pre> : null}
        </div>
      </div>
    );
  } else {
    const ran = run.runId !== null;
    body = (
      <>
        {run.active ? null : (
          <div className="composer">
            <textarea
              ref={box}
              value={text}
              rows={1}
              aria-label="Ask for an edit"
              placeholder="Ask for an edit, or pick one below"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void submit(text);
                }
              }}
            />
            <button type="button" className="btn primary lg" aria-label="Run" title="Run (Ctrl + Enter)" disabled={text.trim() === ''} onClick={() => void submit(text)}>
              Run <kbd>Ctrl ↵</kbd>
            </button>
          </div>
        )}
        {!ran && suggestions.length > 0 ? (
          <div className="chips" data-testid="suggestions">
            {suggestions.map((example) => (
              <button key={example} type="button" className="chip" title={example} onClick={() => void submit(example)}>
                {example}
              </button>
            ))}
          </div>
        ) : null}
        {ran ? (
          <div className="run-head">
            <span className="ask" title={run.prompt}>
              {run.prompt}
            </span>
            {run.active ? (
              <>
                <span className="run-state run-note">
                  <span className="pulse" />
                  Working · {clock(elapsed)}
                </span>
                <button type="button" className="btn sm" aria-label="Stop" title="Stop the run (Esc)" onClick={() => void stopRun()}>
                  <Icon name="stop" small /> Stop <kbd>Esc</kbd>
                </button>
              </>
            ) : run.error ? (
              <span className="run-state bad run-note">
                <Icon name="alert" /> Stopped
              </span>
            ) : (
              <span className="run-state ok run-note">
                <Icon name="check" />
                Done in {run.turns ?? 0} turns{run.costUsd !== null ? `, $${run.costUsd.toFixed(3)}` : ''}
              </span>
            )}
          </div>
        ) : null}
        {run.error && !run.active ? (
          <div className="err" role="alert">
            <Icon name="alert" />
            <div>
              <b>The run stopped</b>
              <p>{run.error}</p>
            </div>
            <div className="acts">
              <button type="button" className="btn sm" onClick={() => void submit(run.prompt)}>
                Retry
              </button>
              <button
                type="button"
                className="btn sm ghost"
                onClick={() => {
                  setText(run.prompt);
                  box.current?.focus();
                }}
              >
                Edit prompt
              </button>
            </div>
          </div>
        ) : null}
        {ran && run.steps.length > 0 ? (
          <ol className="steps" aria-label="What the model did">
            {run.steps.map((step, i) => (
              <StepRow key={step.kind === 'tool' ? step.id : `t${i}`} step={step} />
            ))}
          </ol>
        ) : null}
      </>
    );
  }

  return (
    <div className="dock-body" role="tabpanel" id="dock-prompt" aria-labelledby="tab-prompt" hidden={hidden} data-testid="prompt-box">
      {body}
      {notice ? (
        <p className="notice" role="alert">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
