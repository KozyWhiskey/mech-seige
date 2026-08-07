/**
 * The unlock ladder must cover the live content table, in both directions.
 *
 * `unlocksThroughLevel` builds an account's grant set by iterating UNLOCK_TABLE
 * and nothing else, and `pruneUnlocksToContent` only filters unlocks *down* to
 * content — never content *up* to unlocks. So a weapon that ships in
 * `@mech/content` but is missing from the ladder is granted at no level, gets
 * rejected by `loadoutGuard` as `weapon_locked` for every account forever, and
 * still renders in the loadout screen under a "level up to requisition it"
 * message that can never come true.
 *
 * Nothing else catches that: `WeaponDefId` is `string`, so it isn't a compile
 * error; every lookup is optional-chained, so it isn't a crash; and
 * `progression.test.ts` only checks the reverse direction (ghost ids get
 * pruned). This file is the forward check.
 *
 * See docs/ADDING-A-WEAPON.md.
 */
import { describe, expect, it } from 'vitest';
import { CHASSIS_IDS, WEAPON_IDS } from '@mech/content';

import { MAX_LEVEL, UNLOCK_TABLE, unlocksThroughLevel } from './progression.js';

function grantedIds(kind: 'weapons' | 'chassis'): string[] {
  return UNLOCK_TABLE.flatMap((entry) => entry[kind] ?? []);
}

describe('unlock ladder covers live content', () => {
  it.each(WEAPON_IDS)('grants %s at some level', (id) => {
    expect(grantedIds('weapons')).toContain(id);
  });

  it.each(CHASSIS_IDS)('grants %s at some level', (id) => {
    expect(grantedIds('chassis')).toContain(id);
  });

  it('grants nothing twice', () => {
    for (const kind of ['weapons', 'chassis'] as const) {
      const ids = grantedIds(kind);
      expect(new Set(ids).size, `${kind} ladder has duplicate grants`).toBe(ids.length);
    }
  });

  it('names no id that content does not ship', () => {
    // Ghost ids are *tolerated* at runtime (pruneUnlocksToContent drops them),
    // but a ghost is always either a typo or content that was removed without
    // cleaning up the ladder. Both are worth failing on.
    for (const id of grantedIds('weapons')) expect(WEAPON_IDS).toContain(id);
    for (const id of grantedIds('chassis')) expect(CHASSIS_IDS).toContain(id);
  });

  it('a max-level pilot owns the entire content table', () => {
    const all = unlocksThroughLevel(MAX_LEVEL);
    expect([...all.weapons].sort()).toEqual([...WEAPON_IDS].sort());
    expect([...all.chassis].sort()).toEqual([...CHASSIS_IDS].sort());
  });

  it('every unlock level is reachable', () => {
    for (const entry of UNLOCK_TABLE) {
      expect(entry.level).toBeGreaterThanOrEqual(1);
      expect(entry.level).toBeLessThanOrEqual(MAX_LEVEL);
    }
  });
});
