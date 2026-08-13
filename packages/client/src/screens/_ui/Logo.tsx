/**
 * The wordmark. A siege chevron punched into a hex plate — the same notched
 * geometry every panel in the game uses, at emblem scale.
 */
export function Emblem({ size = 40, animated = false }: { size?: number; animated?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={animated ? 'emblem emblem--spin' : 'emblem'}
      aria-hidden="true"
    >
      <polygon
        points="24,2 44,13 44,35 24,46 4,35 4,13"
        fill="none"
        stroke="var(--plate-steel)"
        strokeWidth="2"
      />
      <polygon
        points="24,7 39,15.5 39,32.5 24,41 9,32.5 9,15.5"
        fill="rgba(226,61,61,0.08)"
        stroke="var(--foundry)"
        strokeWidth="1.5"
      />
      <path d="M14 30 L24 16 L34 30" fill="none" stroke="var(--foundry)" strokeWidth="3.5" />
      <path d="M17 36 L24 26 L31 36" fill="none" stroke="var(--foundry-deep)" strokeWidth="2.5" opacity="0.85" />
    </svg>
  );
}

export function Wordmark({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  return (
    <div className={`wordmark wordmark--${size}`}>
      <Emblem size={size === 'xl' ? 72 : size === 'lg' ? 52 : size === 'sm' ? 26 : 36} />
      <span className="wordmark__text">
        <span className="wordmark__mech">Mech</span>
        <span className="wordmark__siege">Siege</span>
      </span>
    </div>
  );
}
