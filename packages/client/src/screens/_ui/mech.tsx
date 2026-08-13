import { useEffect, useMemo, useRef } from 'react';
import { HEAT_BANDS } from '@mech/sim';
import type { ChassisDef, MechSection, SectionState, SlotSize, WeaponDef, WeaponFamily } from '@mech/sim';
import {
  bakeToCollisionPixels,
  composeMechPixels,
  outlineVoidRim,
  paintBufferToCanvas,
  weaponRef,
  withDisplayWeapons,
  type EquippedWeaponRef,
} from '../../render/pixel';
import { TEAM_COLORS } from '../../render/palette';

// ---------------------------------------------------------------------------
// Heat
// ---------------------------------------------------------------------------

export type HeatBand = 'nominal' | 'elevated' | 'critical' | 'overload';

export function heatBand(heat: number): HeatBand {
  if (heat >= HEAT_BANDS.overload) return 'overload';
  if (heat >= HEAT_BANDS.critical) return 'critical';
  if (heat >= HEAT_BANDS.elevated) return 'elevated';
  return 'nominal';
}

export const HEAT_COLOR: Record<HeatBand, string> = {
  nominal: 'var(--heat-nominal)',
  elevated: 'var(--heat-elevated)',
  critical: 'var(--heat-critical)',
  overload: 'var(--heat-overload)',
};

export const HEAT_EFFECT: Record<HeatBand, string> = {
  nominal: 'No penalty',
  elevated: 'Aim wobble ±2°',
  critical: 'Wobble ±4° · move cost +50%',
  overload: 'Shutdown · skip turn · core damage',
};

/**
 * The heat bar, banded at 60 / 85 / 100 exactly as the sim reads it.
 * The band boundaries are drawn on the track so a player can see how far they
 * are from the next penalty without doing arithmetic.
 */
export function HeatBar({
  heat,
  compact = false,
  showBands = true,
}: {
  heat: number;
  compact?: boolean;
  showBands?: boolean;
}) {
  const band = heatBand(heat);
  const pct = Math.max(0, Math.min(100, heat));
  return (
    <div className={`heatbar${compact ? ' heatbar--compact' : ''}`} data-band={band}>
      <div
        className="heatbar__track"
        role="meter"
        aria-valuenow={Math.round(heat)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Heat ${Math.round(heat)} of 100, ${band}`}
      >
        <div
          className="heatbar__fill"
          style={{ width: `${pct}%`, background: HEAT_COLOR[band] }}
        />
        {showBands && (
          <>
            <span className="heatbar__mark" style={{ left: `${HEAT_BANDS.elevated}%` }} />
            <span className="heatbar__mark" style={{ left: `${HEAT_BANDS.critical}%` }} />
          </>
        )}
      </div>
      {!compact && (
        <div className="heatbar__legend">
          <span className="u-mono">{Math.round(heat)}<span className="u-dim">/100</span></span>
          <span className="heatbar__band" style={{ color: HEAT_COLOR[band] }}>
            {band}
          </span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Section integrity pips
// ---------------------------------------------------------------------------

export const SECTION_ORDER: MechSection[] = ['arms', 'torso', 'legs'];

/**
 * All three section bars (ARM/CORE/LEG) share one desaturated steel hue and shift
 * toward amber then red as the section's HP drops — a single "structural integrity"
 * language. Teal (--coolant) is reserved for the Move bar so it reads as a distinct
 * *kind* of stat, not another damage readout.
 */
export function sectionFillColor(pct: number): string {
  if (pct <= 0.25) return 'var(--alert)';
  if (pct <= 0.55) return 'var(--amber)';
  return 'var(--ink-2)';
}

export const SECTION_SHORT: Record<MechSection, string> = {
  legs: 'LEG',
  torso: 'CORE',
  arms: 'ARM',
};

export function SectionPips({
  sections,
  compact = false,
}: {
  sections: Record<MechSection, SectionState>;
  compact?: boolean;
}) {
  return (
    <div className={`pips${compact ? ' pips--compact' : ''}`}>
      {SECTION_ORDER.map((key) => {
        const s = sections[key];
        const pct = s.maxHp > 0 ? Math.max(0, s.hp / s.maxHp) : 0;
        return (
          <div
            key={key}
            className="pip"
            data-destroyed={s.destroyed}
            title={`${SECTION_SHORT[key]} ${Math.round(s.hp)}/${Math.round(s.maxHp)}`}
          >
            <span className="pip__label">{SECTION_SHORT[key]}</span>
            <span className="pip__track">
              <span
                className="pip__fill"
                style={{
                  width: `${pct * 100}%`,
                  background: s.destroyed ? 'var(--alert)' : sectionFillColor(pct),
                }}
              />
            </span>
            {!compact && (
              <span className="pip__num u-mono">{s.destroyed ? 'OUT' : Math.round(s.hp)}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shield
// ---------------------------------------------------------------------------

/**
 * Active hardlight absorb pool, with the turns left before it lapses.
 *
 * Without this the shield is invisible: the only presentation was a floating
 * "N SHIELD" number at the moment damage was eaten, so a player would watch a
 * clean hit do nothing and have no way to know a shield existed, how much was
 * left, or when it runs out — while the AI already reads the pool and
 * de-prioritises shielded targets. Renders nothing when there is no shield, so
 * it costs no space on the common card.
 */
export function ShieldBar({
  shield,
  turns,
  capacity,
}: {
  shield: number;
  turns: number;
  /** Pool size to scale the bar against. Falls back to the current value. */
  capacity?: number;
}) {
  if (shield <= 0) return null;
  const max = Math.max(shield, capacity ?? shield);
  const pct = max > 0 ? Math.max(0, Math.min(1, shield / max)) : 0;
  return (
    <div
      className="row row--wrap"
      style={{ gap: 'var(--s3)' }}
      title={`Shield absorbs ${Math.round(shield)} more damage, lapses in ${turns} turn${turns === 1 ? '' : 's'}`}
    >
      <span className="u-tiny u-dim">Shield</span>
      <div className="meter u-grow" style={{ height: 6 }}>
        <div
          className="meter__fill"
          style={{ width: `${pct * 100}%`, background: 'var(--shield, var(--ion))' }}
        />
      </div>
      <span className="u-mono u-tiny">
        {Math.round(shield)}
        <span className="u-dim"> · {turns}t</span>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

export const FAMILY_COLOR: Record<WeaponFamily, string> = {
  ballistic: 'var(--fam-ballistic)',
  energy: 'var(--fam-energy)',
  missile: 'var(--fam-missile)',
  utility: 'var(--fam-utility)',
};

export function FamilyBadge({ family }: { family: WeaponFamily }) {
  return (
    <span className="famtag" style={{ color: FAMILY_COLOR[family] }}>
      <span className="famtag__dot" />
      {family}
    </span>
  );
}

export function SlotBadge({
  size,
  filled,
  className = '',
}: {
  size: SlotSize;
  filled?: boolean;
  className?: string;
}) {
  return (
    <span className={`slotbadge ${className}`} data-size={size} data-filled={filled ? 'y' : 'n'}>
      {size}
    </span>
  );
}

export const TEAM_COLOR = [
  'var(--team-1)',
  'var(--team-2)',
  'var(--team-3)',
  'var(--team-4)',
  '#ff8fc7',
  '#8de26a',
  '#ffd166',
  '#c0c8d4',
];

export function teamColor(team: number): string {
  return TEAM_COLOR[team % TEAM_COLOR.length];
}

// ---------------------------------------------------------------------------
// Mech silhouette — shared Neo Foundry pixel painter (hangar / lobby)
// ---------------------------------------------------------------------------

function parseAccent(accent: string): number {
  if (accent.startsWith('#') && accent.length >= 7) {
    return parseInt(accent.slice(1, 7), 16);
  }
  // CSS vars / named — fall back to Foundry Red (team 0).
  return TEAM_COLORS[0];
}

/**
 * Hangar / lobby mech preview. Same chassis + weapon painters as MatchRenderer
 * (Neo Foundry), scaled with nearest-neighbour into a DOM canvas.
 * Unbaked path applies 2px Ink Void rim for sticker parity with match bake;
 * optional `baked` uses collision-scale bake (MECH-VISUAL-SPEC §6.2).
 */
export function MechSilhouette({
  chassis,
  heat = 0,
  accent = 'var(--foundry)',
  size = 240,
  destroyed = false,
  className = '',
  weapons,
  weaponsTable = {},
  baked = false,
}: {
  chassis: ChassisDef | null;
  heat?: number;
  accent?: string;
  size?: number;
  destroyed?: boolean;
  className?: string;
  /** Optional equipped weapons parallel to chassis.hardpoints. */
  weapons?: (EquippedWeaponRef | WeaponDef | null)[];
  /** Weapon table for default display loadouts when `weapons` is empty. */
  weaponsTable?: Record<string, WeaponDef>;
  /** Preview at baked collision scale (match parity QA — MECH-VISUAL-SPEC §6.2). */
  baked?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const classNameKey = chassis?.className ?? 'Skirmisher';
  const teamHex = parseAccent(accent);

  const weaponKey = useMemo(
    () =>
      (weapons ?? [])
        .map((w) => (w && 'id' in w ? w.id : w ? (w as EquippedWeaponRef).id : '-'))
        .join(','),
    [weapons],
  );

  const equipped = useMemo((): (EquippedWeaponRef | null)[] => {
    return (weapons ?? []).map((w) => {
      if (!w) return null;
      if ('family' in w && 'slot' in w && 'id' in w) {
        return weaponRef(w as WeaponDef);
      }
      return w as EquippedWeaponRef;
    });
  }, [weaponKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !chassis) return;

    const displayWeapons = withDisplayWeapons(chassis, equipped, weaponsTable);

    const composed = composeMechPixels(chassis, {
      className: chassis.className,
      pose: 'stand',
      deployed: chassis.canDeploy && chassis.className === 'Siege',
      destroyedSections: {
        legs: destroyed,
        torso: destroyed,
        arms: destroyed,
      },
      wrecked: destroyed,
      teamAccent: teamHex,
      weapons: displayWeapons,
      aimHardpoint: null,
    });

    // Composite body + barrel at aim pivot for a static hangar pose.
    // Empty aim hardpoint leaves barrel clear (no invented gun).
    let full = composed.body.clone();
    let glowSrc = composed.glow;
    let srcH = composed.layout.canvas.h;

    if (baked) {
      const collision = bakeToCollisionPixels(composed, chassis);
      full = collision.body.clone();
      glowSrc = collision.glow;
      srcH = collision.body.h;
      if (collision.worldMount.length > 0) {
        const pivot = collision.aimPivot;
        const by = pivot.y - Math.floor(collision.barrel.h / 2);
        full.blit(collision.barrel, pivot.x, by);
      }
    } else {
      if (composed.worldMount.length > 0) {
        const pivot = composed.aimPivot;
        const by = pivot.y - Math.floor(composed.barrel.h / 2);
        full.blit(composed.barrel, pivot.x, by);
      }
      // Sticker cutout at native painter resolution (match uses bake rim).
      outlineVoidRim(full, 2);
    }

    // Integer nearest-neighbour upscale; canvas sizes track class proportions.
    const scale = Math.max(2, Math.round(size / srcH));
    paintBufferToCanvas(full, scale, canvas);

    if (heat > 20 && !destroyed) {
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      const glowCanvas = paintBufferToCanvas(glowSrc, scale);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(0.85, heat / 100);
      ctx.drawImage(glowCanvas, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }, [chassis, classNameKey, teamHex, size, destroyed, heat, equipped, weaponKey, weaponsTable, baked]);

  const label = `${chassis?.name ?? 'Mech'} — ${chassis?.className ?? 'chassis'} silhouette`;

  return (
    <canvas
      ref={canvasRef}
      className={`mechsvg ${className}`}
      role="img"
      aria-label={label}
      style={{
        maxWidth: '100%',
        height: 'auto',
        imageRendering: 'pixelated',
        display: 'block',
      }}
    />
  );
}
