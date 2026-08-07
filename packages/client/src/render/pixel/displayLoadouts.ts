/**
 * Visual-only default weapons when UI renders a chassis with empty hardpoints.
 * See docs/MECH-VISUAL-SPEC.md §5.3 — does not affect sim loadouts.
 */

import type { ChassisClassName, ChassisDef, SlotSize, WeaponDef } from '../sim-contract';
import { weaponRef } from './compose';
import type { EquippedWeaponRef } from './types';

/**
 * Default weapon ids parallel to class hardpoint layout (S,S,M etc.).
 *
 * Every id here must exist in the live weapon table and fit its slot — the
 * table previously named `repair_kit` and `railgun`, neither of which has ever
 * shipped, so the Siege preview rendered one gun out of three and nothing
 * reported it. `compose.test.ts` now resolves this table against real content.
 */
export const DISPLAY_WEAPON_IDS: Record<ChassisClassName, readonly (string | null)[]> = {
  Scout: ['autocannon', 'pulse_laser', 'lrm_swarm'],
  Skirmisher: ['autocannon', 'mortar', 'ppc'],
  Bulwark: ['pulse_laser', 'mortar', 'siege_cannon'],
  Siege: ['ppc', 'siege_cannon', 'beam_lance'],
};

const SLOT_RANK: Record<SlotSize, number> = { S: 0, M: 1, L: 2 };

/**
 * A hardpoint takes its own size or smaller (GDD 5.1). Duplicated from
 * `@mech/content` rather than imported: the render package talks to the sim
 * contract only, and must not take a runtime dependency on the content bundle.
 */
export function displaySlotAccepts(slot: SlotSize, weaponSlot: SlotSize): boolean {
  return SLOT_RANK[weaponSlot] <= SLOT_RANK[slot];
}

/** Fill empty preview slots with class-representative guns. */
export function withDisplayWeapons(
  chassis: ChassisDef,
  equipped: readonly (EquippedWeaponRef | null)[],
  weaponsTable: Record<string, WeaponDef>,
): (EquippedWeaponRef | null)[] {
  if (equipped.some((w) => w !== null)) return [...equipped];
  const defaults = DISPLAY_WEAPON_IDS[chassis.className];
  return chassis.hardpoints.map((slot, i) => {
    const id = defaults[i] ?? null;
    if (!id) return null;
    const def = weaponsTable[id];
    if (!def || !displaySlotAccepts(slot, def.slot)) return null;
    return weaponRef(def);
  });
}
