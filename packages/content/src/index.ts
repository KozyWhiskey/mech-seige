/**
 * @mech/content — the game's data package.
 *
 * Pure data plus deterministic map generators. No sim logic lives here; the
 * sim consumes `CONTENT` and never reaches past it.
 */

import type {
  ChassisDef,
  ChassisDefId,
  ContentBundle,
  Loadout,
  MapDef,
  MapDefId,
  SlotSize,
  WeaponDef,
  WeaponDefId,
} from '@mech/sim';

import { CHASSIS, CHASSIS_IDS, CHASSIS_LIST } from './chassis.js';
import { MAPS, MAP_IDS, MAP_LIST } from './maps/index.js';
import { WEAPONS, WEAPON_IDS, WEAPON_LIST } from './weapons.js';

export * from './schema.js';
export { CHASSIS, CHASSIS_IDS, CHASSIS_LIST } from './chassis.js';
export type { ChassisId } from './chassis.js';
export { WEAPONS, WEAPON_IDS, WEAPON_LIST } from './weapons.js';
export type { WeaponId } from './weapons.js';
export { MAPS, MAP_IDS, MAP_LIST } from './maps/index.js';
export type { MapId } from './maps/index.js';

// ---------------------------------------------------------------------------
// The bundle
// ---------------------------------------------------------------------------

export const CONTENT: ContentBundle = {
  chassis: CHASSIS,
  weapons: WEAPONS,
  maps: MAPS,
};

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export function getWeapon(id: WeaponDefId): WeaponDef {
  const w = CONTENT.weapons[id];
  if (!w) throw new Error(`Unknown weapon id: ${id}`);
  return w;
}

export function getChassis(id: ChassisDefId): ChassisDef {
  const c = CONTENT.chassis[id];
  if (!c) throw new Error(`Unknown chassis id: ${id}`);
  return c;
}

export function getMap(id: MapDefId): MapDef {
  const m = CONTENT.maps[id];
  if (!m) throw new Error(`Unknown map id: ${id}`);
  return m;
}

export function listMaps(): readonly MapDef[] {
  return MAP_LIST;
}

export function listWeapons(): readonly WeaponDef[] {
  return WEAPON_LIST;
}

export function listChassis(): readonly ChassisDef[] {
  return CHASSIS_LIST;
}

// ---------------------------------------------------------------------------
// Hardpoint fitting
// ---------------------------------------------------------------------------

const SLOT_RANK: Record<SlotSize, number> = { S: 1, M: 2, L: 3 };

/** A slot accepts its own size or smaller (GDD 5.1). */
export function slotAccepts(slot: SlotSize, weaponSlot: SlotSize): boolean {
  return SLOT_RANK[weaponSlot] <= SLOT_RANK[slot];
}

export interface LoadoutProblem {
  hardpointIndex: number;
  reason: string;
}

/** Returns every reason a loadout is illegal; empty array means it is legal. */
export function validateLoadout(loadout: Loadout): LoadoutProblem[] {
  const problems: LoadoutProblem[] = [];
  const chassis = CONTENT.chassis[loadout.chassisId];
  if (!chassis) {
    return [{ hardpointIndex: -1, reason: `unknown chassis "${loadout.chassisId}"` }];
  }
  if (loadout.hardpoints.length !== chassis.hardpoints.length) {
    problems.push({
      hardpointIndex: -1,
      reason: `expected ${chassis.hardpoints.length} hardpoints, got ${loadout.hardpoints.length}`,
    });
  }
  for (let i = 0; i < loadout.hardpoints.length; i++) {
    const weaponId = loadout.hardpoints[i];
    if (weaponId === null) continue;
    const weapon = CONTENT.weapons[weaponId];
    if (!weapon) {
      problems.push({ hardpointIndex: i, reason: `unknown weapon "${weaponId}"` });
      continue;
    }
    const slot = chassis.hardpoints[i];
    if (slot === undefined) {
      problems.push({ hardpointIndex: i, reason: 'no such hardpoint on this chassis' });
      continue;
    }
    if (!slotAccepts(slot, weapon.slot)) {
      problems.push({
        hardpointIndex: i,
        reason: `${weapon.slot}-size "${weapon.id}" does not fit a ${slot} hardpoint`,
      });
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Default loadouts — the fit a player sees the first time they pick a chassis
// ---------------------------------------------------------------------------

export const DEFAULT_LOADOUTS: Record<ChassisDefId, Loadout> = {
  // S / S / M — stay cool, stay mobile, chip and reposition.
  scout: {
    chassisId: 'scout',
    hardpoints: ['pulse_laser', 'repair_pod', 'lrm_swarm'],
  },
  // S / M / M — the tutorial fit: one of each family, nothing to run out of.
  skirmisher: {
    chassisId: 'skirmisher',
    hardpoints: ['autocannon', 'mortar', 'lrm_swarm'],
  },
  // S / M / L — hold a ridge, build your own cover, punish anyone who pushes.
  bulwark: {
    chassisId: 'bulwark',
    hardpoints: ['pulse_laser', 'terraformer', 'siege_cannon'],
  },
  // M / L / L — deploy, then alternate the big guns while the heat bleeds off.
  siege: {
    chassisId: 'siege',
    hardpoints: ['ppc', 'siege_cannon', 'breach_missile'],
  },
};

/**
 * Preferred starter fit for a chassis, clipped to weapons the pilot actually
 * owns. Empty slots are backfilled with the first unlocked weapon that fits so
 * a brand-new account never deploys unarmed.
 */
export function fittedDefaultLoadout(
  chassisId: ChassisDefId,
  unlockedWeapons: readonly string[] = STARTER_UNLOCKS.weapons,
): Loadout {
  const chassis = getChassis(chassisId);
  const preferred = DEFAULT_LOADOUTS[chassisId]?.hardpoints ?? [];
  const owned = unlockedWeapons.filter((id) => id in CONTENT.weapons);
  const hardpoints = chassis.hardpoints.map((slot, i) => {
    const pref = preferred[i] ?? null;
    if (pref && owned.includes(pref) && slotAccepts(slot, getWeapon(pref).slot)) {
      return pref;
    }
    for (const id of owned) {
      const w = CONTENT.weapons[id];
      if (w && slotAccepts(slot, w.slot)) return id;
    }
    return null;
  });
  return { chassisId, hardpoints };
}

// ---------------------------------------------------------------------------
// Starter unlocks — what a brand-new account owns
// ---------------------------------------------------------------------------

export interface UnlockSet {
  chassis: ChassisDefId[];
  weapons: WeaponDefId[];
}

/**
 * Two chassis with different hardpoint shapes and six weapons spanning all
 * four families, so the loadout screen has real decisions in it from minute
 * one. Bulwark, Siege, and the heavy hardware unlock through pilot level.
 */
export const STARTER_UNLOCKS: UnlockSet = {
  chassis: ['skirmisher', 'scout'],
  weapons: ['autocannon', 'mortar', 'pulse_laser', 'srm_pod', 'lrm_swarm', 'repair_pod'],
};

export function isUnlockedAtStart(id: string): boolean {
  return STARTER_UNLOCKS.chassis.includes(id) || STARTER_UNLOCKS.weapons.includes(id);
}

// ---------------------------------------------------------------------------
// Content-wide id list (used by tests and tooling)
// ---------------------------------------------------------------------------

export const ALL_IDS: readonly string[] = [...CHASSIS_IDS, ...WEAPON_IDS, ...MAP_IDS];
