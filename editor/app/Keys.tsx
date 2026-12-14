/**
 * The Keys panel: one row per model provider, its key's status (from the environment, saved, not set) and the last four characters
 * of the one in use, a field to save a key and a button to delete the saved one. A key typed here goes to the local server once and
 * is cleared from the field; the server keeps it in the keys file outside the project and never sends it back.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteProviderKey, getProviderKeys, saveProviderKey, type KeysAnswer, type KeysView } from './api';

const STATE_TEXT = { env: 'from the environment', file: 'saved', unset: 'not set' } as const;

export function KeysDialog({ open, onClose }: { open: boolean; onClose: () => void }): React.ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<KeysView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** What the last save or delete said, per provider id. */
  const [said, setSaid] = useState<Record<string, { text: string; bad: boolean }>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    getProviderKeys().then(
      (v) => {
        setView(v);
        setFailed(null);
      },
      (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)),
    );
  }, []);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      setSaid({});
      load();
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open, load]);

  const answered = (id: string, a: KeysAnswer, done: string): void => {
    if (a.ok) setView(a);
    setSaid((s) => ({ ...s, [id]: a.ok ? { text: done, bad: false } : { text: a.help ?? 'Not done.', bad: true } }));
  };
  const failedTo = (id: string) => (e: unknown) => setSaid((s) => ({ ...s, [id]: { text: e instanceof Error ? e.message : String(e), bad: true } }));

  return (
    // the page's own keys (Space plays, M mutes, Esc stops a run) stay out of the dialog; Esc here only closes it
    <dialog ref={dialog} className="provider-keys" aria-labelledby="provider-keys-title" onClose={onClose} onKeyDown={(e) => e.stopPropagation()}>
      <div className="pk-head">
        <h2 id="provider-keys-title">Provider keys</h2>
        <button type="button" className="btn ghost sm" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="pk-about">
        A key saved here is kept on this computer in <code>{view?.file ?? '…'}</code>, readable by your user only, never in the project folder. A variable set in the
        environment wins over it. This page is only ever shown the last four characters.
      </p>
      {failed ? (
        <p className="pk-msg bad" role="alert">
          {failed}
        </p>
      ) : null}
      {view?.problem ? (
        <p className="pk-msg bad" role="alert">
          {view.problem}
        </p>
      ) : null}
      <ul className="pk-list">
        {(view?.providers ?? []).map((p) => (
          <li key={p.id} className="pk-row" data-testid={`key-${p.id}`}>
            <div className="pk-name">
              <b>{p.name}</b>
              <span className="mono">{p.env}</span>
              <span className={`pk-state ${p.state}`} data-testid={`key-${p.id}-state`}>
                {STATE_TEXT[p.state]}
                {p.mask ? <span className="mono"> {p.mask}</span> : null}
              </span>
            </div>
            <p className="pk-use">
              {p.usedBy}
              {p.state === 'env' && p.saved ? ' A saved key is kept too, but the environment wins.' : ''}
            </p>
            <form
              className="pk-form"
              onSubmit={(e) => {
                e.preventDefault();
                const input = e.currentTarget.elements.namedItem('value') as HTMLInputElement;
                const value = input.value;
                // the field lets go of the key at once: it is not kept in the page, whatever the server answers
                input.value = '';
                if (value.trim() === '') return;
                setBusy(p.id);
                saveProviderKey(p.env, value)
                  .then((a) => answered(p.id, a, 'Saved.'), failedTo(p.id))
                  .finally(() => setBusy(null));
              }}
            >
              <span className="fld left">
                <input name="value" type="password" autoComplete="off" spellCheck={false} placeholder={p.saved ? 'Paste a new key to replace the saved one' : 'Paste a key'} aria-label={`${p.name} key`} />
              </span>
              <button type="submit" className="btn sm" disabled={busy === p.id}>
                Save
              </button>
              <button
                type="button"
                className="btn sm danger"
                disabled={!p.saved || busy === p.id}
                title={p.saved ? 'Delete the saved key' : 'No saved key'}
                onClick={() => {
                  setBusy(p.id);
                  deleteProviderKey(p.env)
                    .then((a) => answered(p.id, a, 'Deleted.'), failedTo(p.id))
                    .finally(() => setBusy(null));
                }}
              >
                Delete
              </button>
            </form>
            {said[p.id] ? (
              <p className={`pk-msg${said[p.id]!.bad ? ' bad' : ''}`} role="status">
                {said[p.id]!.text}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="pk-about">
        Nothing else needs a key: the film, the tools, the MCP server and the local neural adapters work without any. The prompt box also runs on a Claude Code sign-in.
      </p>
    </dialog>
  );
}
