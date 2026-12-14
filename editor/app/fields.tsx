/**
 * The inspector's fields. Each keeps what is typed until Enter or leaving the field, then hands one value on; the accessible name
 * is the key a tool or a test knows the field by (`opacity`, `charge`), the visible label is for people.
 */
import { useEffect, useId, useState } from 'react';
import { Icon } from './icons';

interface NumProps {
  name: string;
  value: number | undefined;
  onCommit: (v: number) => void;
  unit?: string | undefined;
  integer?: boolean | undefined;
  min?: number | undefined;
  max?: number | undefined;
  /** Shown in seconds, handed on in milliseconds. */
  seconds?: boolean | undefined;
  /** Draw how far the value is between min and max (0–1 values read at a glance). */
  fill?: boolean | undefined;
  bad?: boolean | undefined;
  id?: string | undefined;
  disabled?: boolean | undefined;
}

const shownNumber = (v: number | undefined, seconds: boolean | undefined): string => (v === undefined ? '' : seconds ? String(Number((v / 1000).toFixed(3))) : String(v));

export function NumInput({ name, value, onCommit, unit, integer, min, max, seconds, fill, bad, id, disabled }: NumProps): React.ReactElement {
  const shown = shownNumber(value, seconds);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = (): void => {
    const n = Number(text);
    if (text.trim() === '' || !Number.isFinite(n)) return setText(shown);
    const out = seconds ? Math.round(n * 1000) : integer ? Math.round(n) : n;
    if (out !== value) onCommit(out);
    else setText(shown);
  };
  const range = min !== undefined && max !== undefined ? max - min : null;
  const share = fill && range && typeof value === 'number' ? Math.max(0, Math.min(1, (value - (min ?? 0)) / range)) : null;
  return (
    <span className={`fld${bad ? ' bad' : ''}`}>
      {share !== null ? <i className="fill" style={{ width: `calc(${share * 100}% - 2px)` }} /> : null}
      <input
        id={id}
        value={text}
        inputMode={integer ? 'numeric' : 'decimal'}
        aria-label={name}
        aria-invalid={bad || undefined}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setText(shown);
            e.currentTarget.blur();
          }
        }}
      />
      {unit ? <span className="u">{unit}</span> : null}
    </span>
  );
}

export function TextInput({ name, value, onCommit, allowEmpty, bad, id, placeholder }: { name: string; value: string; onCommit: (v: string) => void; allowEmpty?: boolean; bad?: boolean; id?: string; placeholder?: string }): React.ReactElement {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = (): void => (text !== value && (allowEmpty || text.trim() !== '') ? onCommit(text) : setText(value));
  return (
    <span className={`fld left${bad ? ' bad' : ''}`}>
      <input
        id={id}
        value={text}
        aria-label={name}
        placeholder={placeholder}
        aria-invalid={bad || undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setText(value);
            e.currentTarget.blur();
          }
        }}
      />
    </span>
  );
}

export function SelectInput({ name, value, options, onCommit, empty, bad, id }: { name: string; value: string; options: readonly string[]; onCommit: (v: string) => void; empty?: string; bad?: boolean; id?: string }): React.ReactElement {
  return (
    <span className={`fld${bad ? ' bad' : ''}`}>
      <select id={id} value={value} aria-label={name} onChange={(e) => e.target.value !== value && onCommit(e.target.value)}>
        {empty !== undefined ? <option value="">{empty}</option> : null}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      <Icon name="down" />
    </span>
  );
}

/** Two to three choices side by side: a radio group the arrows walk. */
export function Seg({ name, value, options, onCommit, labels }: { name: string; value: string; options: readonly string[]; onCommit: (v: string) => void; labels?: Record<string, string> }): React.ReactElement {
  return (
    <span className="seg" role="radiogroup" aria-label={name}>
      {options.map((o, i) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={o === value}
          tabIndex={o === value || (!options.includes(value) && i === 0) ? 0 : -1}
          onClick={() => o !== value && onCommit(o)}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const next = options[(i + (e.key === 'ArrowRight' ? 1 : options.length - 1)) % options.length]!;
            onCommit(next);
            const group = e.currentTarget.parentElement;
            requestAnimationFrame(() => group?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus());
          }}
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </span>
  );
}

/** A delete that asks once: the first press arms it for three seconds. */
export function RemoveButton({ label, onConfirm, small = true }: { label: string; onConfirm: () => void; small?: boolean }): React.ReactElement {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button type="button" className={`btn${small ? ' sm' : ''} ${armed ? 'danger' : 'ghost'}`} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      {armed ? 'Really remove?' : label}
    </button>
  );
}

/** One labelled row: the changed mark, the label, the control, and a reset when the value is the layer's own. */
export function Row({ label, title, mod, wide, control, reset, msg, onFocus }: { label: string; title?: string | undefined; mod?: boolean; wide?: boolean; control: (id: string) => React.ReactNode; reset?: React.ReactNode; msg?: React.ReactNode; onFocus?: () => void }): React.ReactElement {
  const id = useId();
  return (
    <div className={`pf${mod ? ' mod' : ''}${wide ? ' wide' : ''}`} onFocus={onFocus} onMouseEnter={onFocus}>
      <span className="md" />
      <label className="pf-l" htmlFor={id} title={title}>
        {label}
      </label>
      {control(id)}
      <span>{reset}</span>
      {msg}
    </div>
  );
}
