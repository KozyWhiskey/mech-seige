/**
 * Loadout introspection shared by targeting and the controller.
 *
 * Everything a bot is allowed to do is gated here: destroyed arms, spent ammo,
 * shutdown, and heat. A bot must never emit a command the authority would reject,
 * so this module is the single source of truth for "can I actually fire that?".
 */
import type { ContentBundle, MatchState, MechState, TurnCommand, WeaponDef } from '@mech/sim';

export const OVERLOAD_HEAT = 100;
export const ELEVATED_HEAT = 60;
export const CRITICAL_HEAT = 85;

/**
 * Actuator charge burned per tick of walking. Mirrors sim/entities' `moveCostPerTick`:
 * critical heat makes you sluggish (GDD §4.3) and blown legs double the cost (§4.4).
 * Kept local so the AI never depends on a sim internal that isn't part of the contract.
 */
export const MOVE_COST_PER_TICK = 1;
export const CRITICAL_HEAT_MOVE_COST_MULT = 1.5;
export const LEGS_DESTROYED_MOVE_COST_MULT = 2;

export function moveCostPerTick(mech: MechState): number {
  let cost = MOVE_COST_PER_TICK;
  if (mech.heat >= CRITICAL_HEAT) cost *= CRITICAL_HEAT_MOVE_COST_MULT;
  if (mech.sections.legs.destroyed) cost *= LEGS_DESTROYED_MOVE_COST_MULT;
  return cost;
}

export interface HardpointOption {
  index: number;
  weaponId: string;
  weapon: WeaponDef;
  /** -1 = unlimited. */
  ammo: number;
  /** Shooter heat immediately after firing this weapon. */
  heatAfter: number;
  /** heatAfter would trip emergency shutdown. */
  wouldOverload: boolean;
  /** heatAfter lands in the wobble bands (60+). */
  wouldWobble: boolean;
  isUtility: boolean;
}

/**
 * Hardpoints this mech may legally fire right now.
 *
 * v1 treats arms as a single combined section (GDD §4.4), and destroying it takes
 * every hardpoint offline permanently — so a mech with blown arms has nothing to fire.
 */
export function usableHardpoints(mech: MechState, content: ContentBundle): HardpointOption[] {
  const out: HardpointOption[] = [];
  if (!mech.alive || mech.shutdown || mech.shutdownTurns > 0) return out;
  if (mech.sections.arms.destroyed) return out;

  const slots = mech.loadout.hardpoints;
  for (let i = 0; i < slots.length; i++) {
    const weaponId = slots[i];
    if (!weaponId) continue;
    const weapon = content.weapons[weaponId];
    if (!weapon) continue;

    const ammo = mech.ammo[i] ?? weapon.ammo;
    if (ammo === 0) continue; // -1 is unlimited; 0 is genuinely dry

    const heatAfter = mech.heat + weapon.heat;
    out.push({
      index: i,
      weaponId,
      weapon,
      ammo,
      heatAfter,
      wouldOverload: heatAfter >= OVERLOAD_HEAT,
      wouldWobble: heatAfter >= ELEVATED_HEAT,
      isUtility: weapon.family === 'utility',
    });
  }
  return out;
}

/** Weapons that shoot things, i.e. everything that isn't a utility pod. */
export function offensiveHardpoints(mech: MechState, content: ContentBundle): HardpointOption[] {
  return usableHardpoints(mech, content).filter((h) => !h.isUtility);
}

export function utilityHardpoints(
  mech: MechState,
  content: ContentBundle,
  kind?: 'repair' | 'terraform' | 'emp' | 'shield',
): HardpointOption[] {
  return usableHardpoints(mech, content).filter(
    (h) => h.isUtility && (!kind || h.weapon.utility?.kind === kind),
  );
}

/** Crude single-shot damage ceiling for a weapon, used for target scoring. */
export function weaponDamagePotential(weapon: WeaponDef): number {
  return weapon.damage * Math.max(1, weapon.projectiles) * weapon.directMultiplier;
}

/** Best single-turn damage this mech could currently put out. */
export function bestDamagePotential(mech: MechState, content: ContentBundle): number {
  let best = 0;
  for (const h of offensiveHardpoints(mech, content)) {
    best = Math.max(best, weaponDamagePotential(h.weapon));
  }
  return best;
}

/** Total health fraction across the three sections, weighted toward the core. */
export function healthFraction(mech: MechState): number {
  const t = mech.sections.torso;
  return t.maxHp > 0 ? Math.max(0, t.hp) / t.maxHp : 0;
}

/**
 * Structural validation mirroring the authority's checks. Used by tests to assert
 * bots never emit garbage, and by the controller as a final self-check.
 */
export function validateBotCommand(
  state: MatchState,
  command: TurnCommand,
  content: ContentBundle,
): string | null {
  if (command.turnIndex !== state.turnIndex) return 'turnIndex mismatch';
  if (command.mechId !== state.activeMechId) return 'not this mech turn';
  const mech = state.mechs[command.mechId];
  if (!mech) return 'unknown mech';
  if (!Number.isFinite(command.angleDeg)) return 'angle not finite';
  if (command.angleDeg < -180 || command.angleDeg > 180) return 'angle out of range';
  if (!Number.isFinite(command.power)) return 'power not finite';
  if (command.power < 0 || command.power > 100) return 'power out of range';

  let moveTicks = 0;
  for (const m of command.moves) {
    if (m.dir !== 1 && m.dir !== -1) return 'bad move dir';
    if (!Number.isInteger(m.ticks) || m.ticks < 0) return 'bad move ticks';
    moveTicks += m.ticks;
  }
  if (moveTicks * moveCostPerTick(mech) > mech.moveRemaining) {
    return 'move exceeds actuator charge';
  }
  if (mech.deployed && moveTicks > 0) return 'deployed mech cannot move';

  if (command.passed) return null; // a pass needs no weapon

  const slots = mech.loadout.hardpoints;
  if (!Number.isInteger(command.hardpointIndex)) return 'hardpointIndex not an integer';
  if (command.hardpointIndex < 0 || command.hardpointIndex >= slots.length) {
    return 'hardpointIndex out of range';
  }
  const weaponId = slots[command.hardpointIndex];
  if (!weaponId) return 'empty hardpoint';
  if (!content.weapons[weaponId]) return 'unknown weapon';
  if (mech.sections.arms.destroyed) return 'arms destroyed, hardpoints offline';
  const ammo = mech.ammo[command.hardpointIndex];
  if (ammo === 0) return 'out of ammo';
  if (ammo < -1) return 'negative ammo';
  if (mech.shutdown || mech.shutdownTurns > 0) return 'mech is shut down';
  return null;
}
