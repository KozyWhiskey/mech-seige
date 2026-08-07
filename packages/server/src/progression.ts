/**
 * Progression maths. Every function here is PURE — no I/O, no clock, no random.
 *
 * GDD invariant (do not violate): **unlocks grant OPTIONS, never POWER.**
 * Nothing in this file scales a stat, multiplies damage, or otherwise makes a
 * higher-level account mechanically stronger. Levelling only widens the set of
 * chassis / weapons / refits an account is allowed to *choose*.
 */
import type { MatchResult, MechId, MechStats, TeamId, WeaponDefId } from '@mech/sim';
import type { CareerStats, MatchRewards, Unlocks } from '@mech/protocol';
import type { ProfileRecord } from './db.js';

export const MAX_LEVEL = 60;

// ---------------------------------------------------------------------------
// XP curve
// ---------------------------------------------------------------------------

/**
 * Cumulative XP required to *reach* `level`. Level 1 costs nothing.
 * Quadratic: gentle early, ~232k lifetime XP to hit 60.
 */
export function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  const capped = Math.min(level, MAX_LEVEL + 1);
  const n = capped - 1;
  return 400 * n + 60 * n * n;
}

/** Highest level whose cumulative requirement is satisfied by `xp`. */
export function levelForXp(xp: number): number {
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpForLevel(level + 1)) level++;
  return level;
}

// ---------------------------------------------------------------------------
// Reward weights
// ---------------------------------------------------------------------------

export const XP_RATES = {
  participation: 100,
  perDamage: 0.5,
  perKill: 150,
  perDirectHit: 10,
  winBonus: 250,
  survivalBonus: 50,
} as const;

export const SALVAGE_RATES = {
  participation: 25,
  perDamage: 0.1,
  perKill: 40,
  winBonus: 75,
} as const;

/** Proficiency points earned per landed shot, and the bonus for a direct hit. */
export const PROFICIENCY_RATES = {
  perLandedShot: 1,
  perDirectHit: 2,
} as const;

// ---------------------------------------------------------------------------
// Unlock schedule
// ---------------------------------------------------------------------------

export interface UnlockEntry {
  level: number;
  chassis?: string[];
  weapons?: string[];
}

/**
 * 60-level unlock ladder. Ids are the canonical @mech/content ids; entries that
 * do not resolve against the live ContentBundle are simply inert (see
 * `pruneUnlocksToContent`), so this table can lead content without breaking.
 *
 * Everything gated here is sidegrade-shaped: a different arc, a different heat
 * profile, a different slot fit. None of it is strictly better than the level-1
 * starting kit.
 */
/**
 * Ids must match live `@mech/content` exactly, in BOTH directions —
 * `unlockCoverage.test.ts` enforces it.
 *
 * A weapon that ships in content but is missing from this table is granted at no
 * level, so `loadoutGuard` rejects it as `weapon_locked` for every account
 * forever, while the loadout screen still lists it under "level up to
 * requisition it". Nothing else catches that: `WeaponDefId` is `string`, so it
 * is not a compile error, and every lookup is optional-chained, so it is not a
 * crash. `pruneUnlocksToContent` only filters this table *down* to content; it
 * has never checked the other way.
 */
export const UNLOCK_TABLE: UnlockEntry[] = [
  {
    level: 1,
    chassis: ['skirmisher', 'scout'],
    weapons: ['autocannon', 'mortar', 'pulse_laser', 'srm_pod', 'lrm_swarm', 'repair_pod'],
  },
  { level: 5, weapons: ['siege_cannon'] },
  { level: 8, chassis: ['bulwark'] },
  { level: 11, weapons: ['terraformer'] },
  { level: 14, weapons: ['ppc'] },
  { level: 18, chassis: ['siege'] },
  { level: 22, weapons: ['breach_missile'] },
  { level: 26, weapons: ['beam_lance'] },
  { level: 29, weapons: ['aegis_projector'] },
  { level: 32, weapons: ['emp_burst'] },
];

/**
 * Field Refits gated on weapon proficiency. Only grant ids that exist in
 * content — until mk2 defs ship, this stays empty so we never unlock ghosts.
 */
export const PROFICIENCY_REFITS: Record<WeaponDefId, Array<{ points: number; refitId: string }>> = {};

/** Everything a brand-new account may field. */
export function STARTING_UNLOCKS(): Unlocks {
  return unlocksThroughLevel(1);
}

export function unlocksThroughLevel(level: number): Unlocks {
  const chassis: string[] = [];
  const weapons: string[] = [];
  for (const entry of UNLOCK_TABLE) {
    if (entry.level > level) continue;
    if (entry.chassis) chassis.push(...entry.chassis);
    if (entry.weapons) weapons.push(...entry.weapons);
  }
  return { chassis, weapons, proficiency: {} };
}

/** Ids granted by crossing from `fromLevel` (exclusive) to `toLevel` (inclusive). */
export function unlocksBetween(fromLevel: number, toLevel: number): string[] {
  const out: string[] = [];
  for (const entry of UNLOCK_TABLE) {
    if (entry.level <= fromLevel || entry.level > toLevel) continue;
    if (entry.chassis) out.push(...entry.chassis);
    if (entry.weapons) out.push(...entry.weapons);
  }
  return out;
}

/** Drops ids the live content bundle does not define. Never removes proficiency. */
export function pruneUnlocksToContent(
  unlocks: Unlocks,
  content: { chassis: Record<string, unknown>; weapons: Record<string, unknown> },
): Unlocks {
  return {
    chassis: unlocks.chassis.filter((id) => id in content.chassis),
    weapons: unlocks.weapons.filter((id) => id in content.weapons),
    proficiency: unlocks.proficiency,
  };
}

// ---------------------------------------------------------------------------
// Match rewards
// ---------------------------------------------------------------------------

/** One participant's contribution, as observed by the match room. */
export interface ParticipantOutcome {
  mechId: MechId;
  team: TeamId;
  stats: MechStats;
  survived: boolean;
  /** weaponId -> shots that landed on a mech this match. Drives proficiency. */
  weaponHits?: Record<WeaponDefId, number>;
  /** weaponId -> direct hits with that weapon. */
  weaponDirectHits?: Record<WeaponDefId, number>;
}

export interface AppliedRewards {
  profile: ProfileRecord;
  rewards: MatchRewards;
}

/**
 * Pure. Returns a NEW profile record plus the wire-shape rewards summary.
 * The caller persists; this function touches nothing.
 */
export function applyMatchRewards(
  profile: ProfileRecord,
  matchResult: MatchResult,
  mechStats: ParticipantOutcome,
): AppliedRewards {
  const s = mechStats.stats;
  const won = matchResult.winningTeam !== null && matchResult.winningTeam === mechStats.team;

  // -- XP ------------------------------------------------------------------
  let xpGained =
    XP_RATES.participation +
    Math.floor(Math.max(0, s.damageDealt) * XP_RATES.perDamage) +
    Math.max(0, s.kills) * XP_RATES.perKill +
    Math.max(0, s.directHits) * XP_RATES.perDirectHit;
  if (won) xpGained += XP_RATES.winBonus;
  if (mechStats.survived) xpGained += XP_RATES.survivalBonus;
  xpGained = Math.max(0, Math.floor(xpGained));

  // -- Salvage -------------------------------------------------------------
  let salvageGained =
    SALVAGE_RATES.participation +
    Math.floor(Math.max(0, s.damageDealt) * SALVAGE_RATES.perDamage) +
    Math.max(0, s.kills) * SALVAGE_RATES.perKill;
  if (won) salvageGained += SALVAGE_RATES.winBonus;
  salvageGained = Math.max(0, Math.floor(salvageGained));

  // -- Level ---------------------------------------------------------------
  const xp = profile.xp + xpGained;
  const oldLevel = profile.level;
  const level = levelForXp(xp);
  const leveled = level > oldLevel;

  // -- Proficiency ---------------------------------------------------------
  const proficiencyGained: Record<string, number> = {};
  const hits = mechStats.weaponHits ?? {};
  const directs = mechStats.weaponDirectHits ?? {};
  for (const [weaponId, landed] of Object.entries(hits)) {
    const gain =
      Math.max(0, landed) * PROFICIENCY_RATES.perLandedShot +
      Math.max(0, directs[weaponId] ?? 0) * PROFICIENCY_RATES.perDirectHit;
    if (gain > 0) proficiencyGained[weaponId] = gain;
  }

  const proficiency: Record<string, number> = { ...profile.unlocks.proficiency };
  for (const [weaponId, gain] of Object.entries(proficiencyGained)) {
    proficiency[weaponId] = (proficiency[weaponId] ?? 0) + gain;
  }

  // -- Unlocks -------------------------------------------------------------
  const unlockedIds: string[] = [];
  const chassis = [...profile.unlocks.chassis];
  const weapons = [...profile.unlocks.weapons];

  if (leveled) {
    const granted = unlocksThroughLevel(level);
    for (const id of granted.chassis) {
      if (!chassis.includes(id)) {
        chassis.push(id);
        unlockedIds.push(id);
      }
    }
    for (const id of granted.weapons) {
      if (!weapons.includes(id)) {
        weapons.push(id);
        unlockedIds.push(id);
      }
    }
  }

  // Refits are proficiency-gated; they are alternate stat *shapes*, not upgrades.
  for (const [weaponId, points] of Object.entries(proficiency)) {
    for (const tier of PROFICIENCY_REFITS[weaponId] ?? []) {
      const before = profile.unlocks.proficiency[weaponId] ?? 0;
      if (before < tier.points && points >= tier.points && !weapons.includes(tier.refitId)) {
        weapons.push(tier.refitId);
        unlockedIds.push(tier.refitId);
      }
    }
  }

  // -- Career stats --------------------------------------------------------
  const stats: CareerStats = {
    matchesPlayed: profile.stats.matchesPlayed + 1,
    wins: profile.stats.wins + (won ? 1 : 0),
    kills: profile.stats.kills + Math.max(0, s.kills),
    deaths: profile.stats.deaths + (mechStats.survived ? 0 : 1),
    damageDealt: profile.stats.damageDealt + Math.max(0, Math.round(s.damageDealt)),
    shotsFired: profile.stats.shotsFired + Math.max(0, s.shotsFired),
    directHits: profile.stats.directHits + Math.max(0, s.directHits),
  };

  return {
    profile: {
      accountId: profile.accountId,
      level,
      xp,
      salvage: profile.salvage + salvageGained,
      stats,
      unlocks: { chassis, weapons, proficiency },
      presets: profile.presets,
    },
    rewards: {
      profileId: profile.accountId,
      xpGained,
      salvageGained,
      newLevel: leveled ? level : null,
      proficiencyGained,
      unlockedIds,
    },
  };
}
