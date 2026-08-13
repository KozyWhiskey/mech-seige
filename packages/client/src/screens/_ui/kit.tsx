import { useEffect, useRef } from 'react';
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

// ---------------------------------------------------------------------------
// Plate — the structural unit of the whole interface
// ---------------------------------------------------------------------------

export interface PlateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** Stencilled bay index shown in the plate shoulder. */
  index?: string;
  title?: ReactNode;
  actions?: ReactNode;
  tone?: 'default' | 'flat' | 'sunk' | 'live' | 'alert';
  bracketed?: boolean;
  bodyClass?: string;
  children?: ReactNode;
}

export function Plate({
  index,
  title,
  actions,
  tone = 'default',
  bracketed = false,
  bodyClass,
  children,
  className = '',
  ...rest
}: PlateProps) {
  const toneClass = tone === 'default' ? '' : ` plate--${tone}`;
  return (
    <div className={`plate${toneClass}${bracketed ? ' brackets' : ''} ${className}`} {...rest}>
      {(title || actions) && (
        <div className="plate__head">
          {index && <span className="plate__index">{index}</span>}
          {title && <h2 className="plate__title u-grow">{title}</h2>}
          {actions}
        </div>
      )}
      <div className={`plate__body ${bodyClass ?? ''}`}>{children}</div>
    </div>
  );
}

export function Hazard({
  tone = 'amber',
  live = false,
}: {
  tone?: 'amber' | 'alert';
  live?: boolean;
}) {
  return (
    <div
      className={`hazard${tone === 'alert' ? ' hazard--alert' : ''}${live ? ' hazard--live' : ''}`}
      aria-hidden="true"
    />
  );
}

export function Eyebrow({ children, plain }: { children: ReactNode; plain?: boolean }) {
  return <p className={`eyebrow${plain ? ' eyebrow--plain' : ''}`}>{children}</p>;
}

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
  hotkey?: string;
}

export function Button({
  variant = 'default',
  size = 'md',
  block,
  hotkey,
  children,
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={[
        'btn',
        variant !== 'default' ? `btn--${variant}` : '',
        size !== 'md' ? `btn--${size}` : '',
        block ? 'btn--block' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {children}
      {hotkey && <span className="btn__key">{hotkey}</span>}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Small readouts
// ---------------------------------------------------------------------------

export function Readout({
  label,
  value,
  size = 'md',
  tone,
  suffix,
}: {
  label: string;
  value: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  tone?: string;
  suffix?: string;
}) {
  return (
    <div className="readout">
      <span className="readout__k">{label}</span>
      <span
        className={`readout__v${size === 'sm' ? ' readout__v--sm' : size === 'lg' ? ' readout__v--lg' : ''}`}
        style={tone ? { color: tone } : undefined}
      >
        {value}
        {suffix && <span className="u-dim u-tiny"> {suffix}</span>}
      </span>
    </div>
  );
}

export function KV({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="kv">
      <span className="kv__k">{k}</span>
      <span className="kv__v">{v}</span>
    </div>
  );
}

export function Chip({
  children,
  tone,
  className = '',
  style,
}: {
  children: ReactNode;
  tone?: 'amber' | 'ok' | 'bad';
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <span className={`chip${tone ? ` chip--${tone}` : ''} ${className}`} style={style}>
      {children}
    </span>
  );
}

export function Meter({
  value,
  max = 100,
  color,
  tall,
  ticked,
  label,
}: {
  value: number;
  max?: number;
  color?: string;
  tall?: boolean;
  ticked?: boolean;
  label?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div
      className={`meter${tall ? ' meter--tall' : ''}${ticked ? ' meter--ticked' : ''}`}
      role="meter"
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-label={label}
    >
      <div
        className="meter__fill"
        style={{ width: `${pct}%`, background: color ?? 'var(--foundry)' }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

export function Banner({
  code,
  children,
  tone = 'error',
}: {
  code?: string;
  children: ReactNode;
  tone?: 'error' | 'info' | 'warn';
}) {
  return (
    <div
      className={`banner${tone !== 'error' ? ` banner--${tone}` : ''}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <div>
        {code && <div className="banner__code">{code}</div>}
        <div>{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({ mark, title, children }: { mark: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty__mark">{mark}</div>
      <p className="u-stencil">{title}</p>
      {children && <p className="u-tiny">{children}</p>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="row" role="status">
      <div className="spinner" />
      {label && <span className="u-stencil u-tiny u-dim">{label}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal — focus-trapped, Escape-dismissable
// ---------------------------------------------------------------------------

export function Modal({
  title,
  index,
  onClose,
  children,
  actions,
  tone,
}: {
  title: string;
  index?: string;
  onClose?: () => void;
  children: ReactNode;
  actions?: ReactNode;
  tone?: PlateProps['tone'];
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    first?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && onClose) {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !ref.current) return;
      const focusables = Array.from(
        ref.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusables.length === 0) return;
      const firstEl = focusables[0];
      const lastEl = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };

    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      previous?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className="modal">
        <Plate index={index} title={title} tone={tone ?? 'default'}>
          <div className="stack">{children}</div>
          {actions && <div className="row row--end" style={{ marginTop: 'var(--s5)' }}>{actions}</div>}
        </Plate>
      </div>
    </div>
  );
}
