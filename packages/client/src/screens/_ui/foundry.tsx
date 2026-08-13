/**
 * Neo Foundry chrome components.
 *
 * These are the React half of `styles/foundry.css` — the shapes lifted
 * directly from packages/client/public/art/refs/neo-foundry-*.png. They sit
 * alongside the older `kit.tsx` rather than replacing it: screens that have
 * been art-directed against the refs use these, everything else still uses
 * the kit until it gets its turn.
 */
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

const cx = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' ');

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export interface NFPanelProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode;
  /** Right-aligned content in the header band. */
  actions?: ReactNode;
  tone?: 'default' | 'warm' | 'deep';
  accent?: 'none' | 'amber' | 'red';
  /** Drop the body's inner padding — for panels whose content is edge-to-edge. */
  flush?: boolean;
  /** Draw the little corner L-brackets the refs put inside panel corners. */
  ticks?: boolean;
  bodyClass?: string;
  children?: ReactNode;
}

export function NFPanel({
  title,
  actions,
  tone = 'default',
  accent = 'none',
  flush,
  ticks,
  bodyClass,
  children,
  className,
  ...rest
}: NFPanelProps) {
  return (
    <div
      className={cx(
        'nf-panel',
        tone !== 'default' && `nf-panel--${tone}`,
        accent !== 'none' && `nf-panel--${accent}`,
        className,
      )}
      {...rest}
    >
      <div className="nf-panel__inner">
        {(title || actions) && (
          <div className={cx('nf-panel__head', accent === 'amber' && 'nf-panel__head--amber')}>
            {title && <h2 className="nf-panel__title nf-fill">{title}</h2>}
            {actions}
          </div>
        )}
        <div className={cx('nf-panel__body', flush && 'nf-panel__body--flush', bodyClass)}>
          {children}
        </div>
        {ticks && <span className="nf-ticks" aria-hidden="true" />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

export interface NFButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'steel' | 'amber' | 'red' | 'bone' | 'dark';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
}

export function NFButton({
  variant = 'steel',
  size = 'md',
  block,
  children,
  className,
  type = 'button',
  ...rest
}: NFButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'nf-btn',
        variant !== 'steel' && `nf-btn--${variant}`,
        size !== 'md' && `nf-btn--${size}`,
        block && 'nf-btn--block',
        className,
      )}
      {...rest}
    >
      <span>{children}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Stat row
// ---------------------------------------------------------------------------

export function NFStat({
  k,
  v,
  tone,
}: {
  k: ReactNode;
  v: ReactNode;
  tone?: 'alert' | 'amber';
}) {
  return (
    <div className={cx('nf-stat', tone && `nf-stat--${tone}`)}>
      <span className="nf-stat__k">{k}</span>
      <span className="nf-stat__v">{v}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Segmented meter — the discrete ten-cell bars in the loadout ref
// ---------------------------------------------------------------------------

export function NFSegs({ value, max = 10, cells = 10 }: { value: number; max?: number; cells?: number }) {
  const on = max > 0 ? Math.round((Math.max(0, Math.min(max, value)) / max) * cells) : 0;
  return (
    <span className="nf-segs" role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      {Array.from({ length: cells }, (_, i) => (
        <span key={i} className="nf-segs__cell" data-on={i < on} />
      ))}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Chip
// ---------------------------------------------------------------------------

export function NFChip({
  children,
  tone,
  className,
}: {
  children: ReactNode;
  tone?: 'amber' | 'red';
  className?: string;
}) {
  return <span className={cx('nf-chip', tone && `nf-chip--${tone}`, className)}>{children}</span>;
}
