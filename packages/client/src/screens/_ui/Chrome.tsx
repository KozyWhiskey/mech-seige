import type { ReactNode } from 'react';
import { useStore } from '../../store';
import type { Route } from '../../store';
import { Wordmark } from './Logo';
import { Button, Meter } from './kit';

/**
 * Persistent command bar. Present on every screen except boot, auth and match
 * (where the HUD owns the whole viewport).
 */
export function CommandBar() {
  const profile = useStore((s) => s.profile);
  const route = useStore((s) => s.route);
  const go = useStore((s) => s.go);

  if (!profile) return null;
  const xpPct = profile.xpToNext > 0 ? (profile.xp / profile.xpToNext) * 100 : 100;

  return (
    <header className="cmdbar">
      <button className="cmdbar__brand" onClick={() => go('hangar')} aria-label="Go to hangar">
        <Wordmark size="sm" />
      </button>

      <nav className="cmdbar__nav" aria-label="Primary">
        {(
          [
            ['hangar', 'Hangar'],
            ['loadout', 'Loadout'],
            ['play', 'Play'],
            ['proving', 'Proving Grounds'],
            ['leaderboard', 'Leaderboard'],
          ] as [Route, string][]
        ).map(([r, label]) => (
          <button
            key={r}
            className="cmdbar__link"
            aria-current={route === r ? 'page' : undefined}
            onClick={() => go(r)}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="cmdbar__pilot">
        <div className="pilotchip">
          <span className="pilotchip__lvl u-mono">{profile.level}</span>
          <span className="pilotchip__meta">
            <span className="pilotchip__name">{profile.displayName}</span>
            <span className="pilotchip__xp">
              <Meter
                value={xpPct}
                color="var(--foundry)"
                label={`${profile.xp} of ${profile.xpToNext} XP to level ${profile.level + 1}`}
              />
            </span>
          </span>
        </div>
        <div className="salvage" title="Salvage">
          <span className="salvage__mark">◆</span>
          <span className="u-mono">{profile.salvage.toLocaleString()}</span>
        </div>
        {profile.isGuest && <span className="chip chip--amber">Guest</span>}
        <Button size="sm" variant="ghost" onClick={() => go('settings')}>
          Settings
        </Button>
      </div>
    </header>
  );
}

/** Standard page frame: title block, optional actions, scrolling body. */
export function Screen({
  eyebrow,
  title,
  actions,
  children,
  wide = false,
  onBack,
}: {
  eyebrow?: string;
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  onBack?: () => void;
}) {
  return (
    <main className={`screen${wide ? ' screen--wide' : ''}`} id="main">
      {(title || actions) && (
        <div className="screen__head">
          <div>
            {onBack && (
              <button className="backlink" onClick={onBack}>
                ← Back
              </button>
            )}
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            {title && <h1 className="screen-title">{title}</h1>}
          </div>
          {actions && <div className="row row--wrap">{actions}</div>}
        </div>
      )}
      {children}
    </main>
  );
}
