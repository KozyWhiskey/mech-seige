import { describe, expect, it } from 'vitest';
import type { MatchResult, MechStats } from '@mech/sim';
import { EMPTY_CAREER_STATS, type ProfileRecord } from './db.js';
import {
  applyMatchRewards,
  levelForXp,
  MAX_LEVEL,
  PROFICIENCY_RATES,
  SALVAGE_RATES,
  STARTING_UNLOCKS,
  UNLOCK_TABLE,
  unlocksBetween,
  unlocksThroughLevel,
  XP_RATES,
  xpForLevel,
  pruneUnlocksToContent,
  type ParticipantOutcome,
} from './progression.js';

const stats = (over: Partial<MechStats> = {}): MechStats => ({
  damageDealt: 0,
  damageTaken: 0,
  kills: 0,
  shotsFired: 0,
  directHits: 0,
  overloads: 0,
  ...over,
});

function profile(over: Partial<ProfileRecord> = {}): ProfileRecord {
  return {
    accountId: 'acct-1',
    level: 1,
    xp: 0,
    salvage: 0,
    stats: { ...EMPTY_CAREER_STATS },
    unlocks: STARTING_UNLOCKS(),
    presets: [],
    ...over,
  };
}

const result = (winningTeam: number | null): MatchResult => ({
  winningTeam,
  winnerIds: [],
  endedOnTick: 1234,
  reason: 'elimination',
});

const outcome = (over: Partial<ParticipantOutcome> = {}): ParticipantOutcome => ({
  mechId: 0,
  team: 0,
  stats: stats(),
  survived: true,
  ...over,
});

describe('xp curve', () => {
  it('costs nothing to be level 1', () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(0)).toBe(0);
    expect(xpForLevel(-5)).toBe(0);
  });

  it('is strictly increasing across all 60 levels', () => {
    for (let l = 1; l < MAX_LEVEL; l++) {
      expect(xpForLevel(l + 1)).toBeGreaterThan(xpForLevel(l));
    }
  });

  it('accelerates — each level costs more than the last', () => {
    for (let l = 2; l < MAX_LEVEL; l++) {
      const prevStep = xpForLevel(l) - xpForLevel(l - 1);
      const step = xpForLevel(l + 1) - xpForLevel(l);
      expect(step).toBeGreaterThan(prevStep);
    }
  });

  it('round-trips through levelForXp', () => {
    for (let l = 1; l <= MAX_LEVEL; l++) {
      expect(levelForXp(xpForLevel(l))).toBe(l);
      if (l > 1) expect(levelForXp(xpForLevel(l) - 1)).toBe(l - 1);
    }
  });

  it('clamps at MAX_LEVEL no matter how much xp is banked', () => {
    expect(levelForXp(999_999_999)).toBe(MAX_LEVEL);
  });
});

describe('unlock schedule', () => {
  it('grants a starting chassis and two weapons at level 1', () => {
    const start = STARTING_UNLOCKS();
    expect(start.chassis).toContain('skirmisher');
    expect(start.chassis).toContain('scout');
    expect(start.weapons).toEqual(
      expect.arrayContaining(['autocannon', 'mortar', 'pulse_laser', 'srm_pod', 'lrm_swarm', 'repair_pod']),
    );
    expect(start.weapons).toHaveLength(6);
    expect(start.proficiency).toEqual({});
  });

  it('is sorted, unique, and fits inside 60 levels', () => {
    const seen = new Set<string>();
    let last = 0;
    for (const entry of UNLOCK_TABLE) {
      expect(entry.level).toBeGreaterThanOrEqual(last);
      expect(entry.level).toBeLessThanOrEqual(MAX_LEVEL);
      last = entry.level;
      for (const id of [...(entry.chassis ?? []), ...(entry.weapons ?? [])]) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
    }
  });

  it('unlocks strictly more options as level rises', () => {
    let prev = 0;
    for (let l = 1; l <= MAX_LEVEL; l++) {
      const u = unlocksThroughLevel(l);
      const total = u.chassis.length + u.weapons.length;
      expect(total).toBeGreaterThanOrEqual(prev);
      prev = total;
    }
    expect(prev).toBeGreaterThan(STARTING_UNLOCKS().chassis.length + 2);
  });

  it('unlocksBetween returns exactly the newly crossed entries', () => {
    expect(unlocksBetween(1, 1)).toEqual([]);
    expect(unlocksBetween(1, 5)).toEqual(['siege_cannon']);
    expect(unlocksBetween(1, 8)).toEqual(['siege_cannon', 'bulwark']);
  });

  it('prunes ids the content bundle does not define', () => {
    const pruned = pruneUnlocksToContent(unlocksThroughLevel(60), {
      chassis: { skirmisher: {} },
      weapons: { autocannon: {} },
    });
    expect(pruned.chassis).toEqual(['skirmisher']);
    expect(pruned.weapons).toEqual(['autocannon']);
  });

  it('never encodes a stat — unlocks are options, not power', () => {
    for (const entry of UNLOCK_TABLE) {
      expect(Object.keys(entry).sort()).toEqual(
        expect.arrayContaining(Object.keys(entry).filter((k) => ['level', 'chassis', 'weapons'].includes(k))),
      );
      for (const k of Object.keys(entry)) {
        expect(['level', 'chassis', 'weapons']).toContain(k);
      }
    }
  });
});

describe('applyMatchRewards', () => {
  it('pays participation even for a scoreless loss', () => {
    const { rewards } = applyMatchRewards(profile(), result(1), outcome({ survived: false }));
    expect(rewards.xpGained).toBe(XP_RATES.participation);
    expect(rewards.salvageGained).toBe(SALVAGE_RATES.participation);
    expect(rewards.newLevel).toBeNull();
    expect(rewards.unlockedIds).toEqual([]);
  });

  it('sums damage, kills, direct hits, win and survival bonuses', () => {
    const { rewards } = applyMatchRewards(
      profile(),
      result(0),
      outcome({ stats: stats({ damageDealt: 400, kills: 2, directHits: 3 }), survived: true }),
    );
    expect(rewards.xpGained).toBe(
      XP_RATES.participation +
        400 * XP_RATES.perDamage +
        2 * XP_RATES.perKill +
        3 * XP_RATES.perDirectHit +
        XP_RATES.winBonus +
        XP_RATES.survivalBonus,
    );
    expect(rewards.salvageGained).toBe(
      SALVAGE_RATES.participation + 40 + 2 * SALVAGE_RATES.perKill + SALVAGE_RATES.winBonus,
    );
  });

  it('pays no win bonus on a draw', () => {
    const win = applyMatchRewards(profile(), result(0), outcome()).rewards;
    const draw = applyMatchRewards(profile(), result(null), outcome()).rewards;
    expect(win.xpGained - draw.xpGained).toBe(XP_RATES.winBonus);
  });

  it('is pure — the input profile is not mutated', () => {
    const p = profile();
    const before = JSON.stringify(p);
    applyMatchRewards(p, result(0), outcome({ stats: stats({ damageDealt: 999, kills: 5 }) }));
    expect(JSON.stringify(p)).toBe(before);
  });

  it('levels up and reports every id crossed on the way', () => {
    const p = profile({ level: 1, xp: xpForLevel(5) - 1 });
    const { profile: next, rewards } = applyMatchRewards(
      p,
      result(0),
      outcome({ stats: stats({ damageDealt: 100 }) }),
    );
    expect(next.level).toBeGreaterThanOrEqual(5);
    expect(rewards.newLevel).toBe(next.level);
    expect(rewards.unlockedIds).toContain('siege_cannon');
    expect(next.unlocks.weapons).toContain('siege_cannon');
  });

  it('accrues weapon proficiency per landed shot, with a direct-hit bonus', () => {
    const { profile: next, rewards } = applyMatchRewards(
      profile(),
      result(0),
      outcome({
        weaponHits: { mortar: 4, autocannon: 1 },
        weaponDirectHits: { mortar: 2 },
      }),
    );
    expect(rewards.proficiencyGained.mortar).toBe(
      4 * PROFICIENCY_RATES.perLandedShot + 2 * PROFICIENCY_RATES.perDirectHit,
    );
    expect(rewards.proficiencyGained.autocannon).toBe(PROFICIENCY_RATES.perLandedShot);
    expect(next.unlocks.proficiency.mortar).toBe(8);
  });

  it('does not grant ghost field-refit weapon ids (mk2 content not shipped yet)', () => {
    const p = profile({
      unlocks: { ...STARTING_UNLOCKS(), proficiency: { mortar: 49 } },
    });
    const first = applyMatchRewards(p, result(0), outcome({ weaponHits: { mortar: 1 } }));
    expect(first.rewards.unlockedIds).not.toContain('mortar-mk2');
    expect(first.profile.unlocks.weapons).not.toContain('mortar-mk2');
  });

  it('rolls career stats forward', () => {
    const { profile: a } = applyMatchRewards(
      profile(),
      result(0),
      outcome({ stats: stats({ damageDealt: 50, kills: 1, shotsFired: 6, directHits: 2 }) }),
    );
    expect(a.stats).toEqual({
      matchesPlayed: 1,
      wins: 1,
      kills: 1,
      deaths: 0,
      damageDealt: 50,
      shotsFired: 6,
      directHits: 2,
    });

    const { profile: b } = applyMatchRewards(a, result(1), outcome({ survived: false }));
    expect(b.stats.matchesPlayed).toBe(2);
    expect(b.stats.wins).toBe(1);
    expect(b.stats.deaths).toBe(1);
  });

  it('never produces negative rewards from garbage stats', () => {
    const { rewards } = applyMatchRewards(
      profile(),
      result(null),
      outcome({ stats: stats({ damageDealt: -1000, kills: -3, directHits: -9 }) }),
    );
    expect(rewards.xpGained).toBeGreaterThanOrEqual(0);
    expect(rewards.salvageGained).toBeGreaterThanOrEqual(0);
  });
});
