/**
 * Shared loadout legality checks for lobby + preset saves.
 * Uses live `@mech/content` slot rules and the account's unlock sets.
 */
import { validateLoadout } from '@mech/content';
import type { Loadout } from '@mech/sim';
import type { Unlocks } from '@mech/protocol';

export function loadoutArmed(loadout: Loadout): boolean {
  return loadout.hardpoints.some((w) => w !== null);
}

export function assertLoadoutLegal(
  loadout: Loadout,
  unlocks: Unlocks,
): { ok: true } | { ok: false; code: string; message: string } {
  if (!unlocks.chassis.includes(loadout.chassisId)) {
    return { ok: false, code: 'chassis_locked', message: 'That chassis is not unlocked yet.' };
  }
  for (const wid of loadout.hardpoints) {
    if (wid === null) continue;
    if (!unlocks.weapons.includes(wid)) {
      return { ok: false, code: 'weapon_locked', message: `Weapon "${wid}" is not unlocked yet.` };
    }
  }
  const problems = validateLoadout(loadout);
  if (problems.length > 0) {
    return {
      ok: false,
      code: 'invalid_loadout',
      message: problems[0]?.reason ?? 'That loadout does not fit the chassis.',
    };
  }
  if (!loadoutArmed(loadout)) {
    return { ok: false, code: 'unarmed', message: 'Equip at least one weapon before deploying.' };
  }
  return { ok: true };
}
