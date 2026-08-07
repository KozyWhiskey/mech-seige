import { useEffect, useId, useRef, useState } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: ReactNode;
}

export function TextField({ label, error, hint, id, ...rest }: TextFieldProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  const errorId = `${fieldId}-error`;
  const hintId = `${fieldId}-hint`;

  return (
    <div className={`field${error ? ' field--bad' : ''}`}>
      <label className="field__label" htmlFor={fieldId}>
        {label}
      </label>
      <input
        id={fieldId}
        className="field__input"
        aria-invalid={error ? true : undefined}
        aria-describedby={[error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined}
        {...rest}
      />
      {hint && !error && (
        <span className="field__hint" id={hintId}>
          {hint}
        </span>
      )}
      {error && (
        <span className="field__error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  error?: string;
  options: { value: string; label: string; disabled?: boolean }[];
}

export function SelectField({ label, error, options, id, ...rest }: SelectFieldProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <div className={`field${error ? ' field--bad' : ''}`}>
      <label className="field__label" htmlFor={fieldId}>
        {label}
      </label>
      <select id={fieldId} className="field__select" {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      {error && (
        <span className="field__error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * A fully custom listbox for the one spot in the UI that still leaked native
 * OS chrome (the map picker). Same visual language as `.field__select` but
 * an angular plate panel instead of the browser's own popup.
 */
export function Listbox<T extends string>({
  label,
  value,
  options,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, [open]);

  const move = (from: number, dir: 1 | -1) => {
    const enabled = options.map((o, i) => ({ o, i })).filter((x) => !x.o.disabled);
    if (!enabled.length) return;
    const pos = enabled.findIndex((x) => x.i === from);
    const next = enabled[(pos + dir + enabled.length) % enabled.length];
    (listRef.current?.children[next.i] as HTMLElement | undefined)?.querySelector('button')?.focus();
  };

  return (
    <div className="field listbox" ref={rootRef}>
      <span className="field__label" id={`${id}-label`}>
        {label}
      </span>
      <button
        type="button"
        className="listbox__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${id}-label`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="u-nowrap">{current?.label ?? placeholder ?? 'Select…'}</span>
        <span className="listbox__chevron" aria-hidden="true">▾</span>
      </button>
      {open && (
        <ul className="listbox__panel" role="listbox" aria-labelledby={`${id}-label`} ref={listRef}>
          {options.map((o, i) => (
            <li key={o.value}>
              <button
                type="button"
                className="listbox__opt"
                role="option"
                aria-selected={o.value === value}
                disabled={o.disabled}
                onClick={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    move(i, 1);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    move(i, -1);
                  } else if (e.key === 'Tab') {
                    setOpen(false);
                  }
                }}
              >
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Slider({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.05,
  onChange,
  format,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  const id = useId();
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="field">
      <div className="row row--between">
        <label className="field__label" htmlFor={id}>
          {label}
        </label>
        <span className="u-mono u-tiny">{format ? format(value) : Math.round(value * 100) + '%'}</span>
      </div>
      <input
        id={id}
        className="slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ['--fill' as string]: `${fill}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
}) {
  return (
    <label className="toggle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="toggle__box" aria-hidden="true" />
      <span>
        <span className="field__label" style={{ display: 'block' }}>
          {label}
        </span>
        {hint && <span className="field__hint">{hint}</span>}
      </span>
    </label>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  columns,
}: {
  label?: string;
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  /** Force an even NxN grid (e.g. 2 or 4) instead of ragged content-width wrapping. */
  columns?: 2 | 4;
}) {
  return (
    <div className="field">
      {label && <span className="field__label">{label}</span>}
      <div
        className={`seg${columns ? ` seg--cols-${columns}` : ''}`}
        role="group"
        aria-label={label}
      >
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className="seg__opt"
            aria-pressed={o.value === value}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
