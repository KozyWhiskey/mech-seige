import { useMemo } from 'react';
import { HEAT_BANDS } from '@mech/sim';
import type { ChassisDef, ContentBundle, Loadout, WeaponDef, WeaponFamily } from '@mech/sim';

export interface EquippedSlot {
  index: number;
  slot: 'S' | 'M' | 'L';
  weapon: WeaponDef | null;
}

export interface BuildSummary {
  chassis: ChassisDef | null;
  slots: EquippedSlot[];
  weapons: WeaponDef[];
  /** Heat added if every equipped weapon fired once. */
  alphaHeat: number;
  /** Heat of the single hottest weapon — the realistic per-turn worst case. */
  hottestHeat: number;
  /** Heat left over after one turn firing the hottest weapon. */
  netHeatPerTurn: number;
  /** Turns of firing the hottest weapon before hitting Overload. Infinity = never. */
  turnsToOverload: number;
  /** Turns of firing the hottest weapon before the Elevated wobble band. */
  turnsToElevated: number;
  alphaDamage: number;
  totalAmmo: number;
  hasUnlimitedAmmo: boolean;
  averageCycleCost: number;
  weightClass: string;
  familyMix: Record<WeaponFamily, number>;
  windExposure: number;
  emptySlots: number;
  /** Human-readable build warnings — shown, not enforced. */
  notes: { tone: 'warn' | 'info' | 'bad'; text: string }[];
}

const WEIGHT_CLASS: [number, string][] = [
  [35, 'Light'],
  [55, 'Medium'],
  [80, 'Heavy'],
  [Infinity, 'Assault'],
];

export function useLoadoutMath(
  loadout: Loadout | null,
  content: ContentBundle | null,
): BuildSummary {
  return useMemo(() => computeBuild(loadout, content), [loadout, content]);
}

export function computeBuild(
  loadout: Loadout | null,
  content: ContentBundle | null,
): BuildSummary {
  const empty: BuildSummary = {
    chassis: null,
    slots: [],
    weapons: [],
    alphaHeat: 0,
    hottestHeat: 0,
    netHeatPerTurn: 0,
    turnsToOverload: Infinity,
    turnsToElevated: Infinity,
    alphaDamage: 0,
    totalAmmo: 0,
    hasUnlimitedAmmo: false,
    averageCycleCost: 0,
    weightClass: '—',
    familyMix: { ballistic: 0, energy: 0, missile: 0, utility: 0 },
    windExposure: 0,
    emptySlots: 0,
    notes: [],
  };
  if (!loadout || !content) return empty;

  const chassis = content.chassis[loadout.chassisId] ?? null;
  if (!chassis) return empty;

  const slots: EquippedSlot[] = chassis.hardpoints.map((slot, index) => ({
    index,
    slot,
    weapon: (loadout.hardpoints[index] && content.weapons[loadout.hardpoints[index]!]) || null,
  }));
  const weapons = slots.map((s) => s.weapon).filter((w): w is WeaponDef => w !== null);

  const alphaHeat = weapons.reduce((n, w) => n + w.heat, 0);
  const hottestHeat = weapons.reduce((n, w) => Math.max(n, w.heat), 0);
  const netHeatPerTurn = hottestHeat - chassis.heatsink;

  const turnsToOverload =
    netHeatPerTurn > 0 ? Math.ceil(HEAT_BANDS.overload / netHeatPerTurn) : Infinity;
  const turnsToElevated =
    netHeatPerTurn > 0 ? Math.ceil(HEAT_BANDS.elevated / netHeatPerTurn) : Infinity;

  const alphaDamage = weapons.reduce((n, w) => n + w.damage * w.projectiles, 0);
  const limited = weapons.filter((w) => w.ammo >= 0);
  const totalAmmo = limited.reduce((n, w) => n + w.ammo, 0);
  const hasUnlimitedAmmo = weapons.some((w) => w.ammo < 0);

  const averageCycleCost = weapons.length
    ? Math.round(weapons.reduce((n, w) => n + w.cycleCost, 0) / weapons.length)
    : 0;

  const weightClass = WEIGHT_CLASS.find(([max]) => chassis.tons <= max)?.[1] ?? 'Assault';

  const familyMix: Record<WeaponFamily, number> = {
    ballistic: 0,
    energy: 0,
    missile: 0,
    utility: 0,
  };
  for (const w of weapons) familyMix[w.family] += 1;

  const windExposure = weapons.length
    ? weapons.reduce((n, w) => n + w.windCoefficient, 0) / weapons.length
    : 0;

  const emptySlots = slots.filter((s) => s.weapon === null).length;

  const notes: BuildSummary['notes'] = [];
  if (emptySlots > 0) {
    notes.push({
      tone: 'warn',
      text: `${emptySlots} hardpoint${emptySlots > 1 ? 's' : ''} still empty.`,
    });
  }
  if (weapons.length && !hasUnlimitedAmmo && totalAmmo <= 12) {
    notes.push({
      tone: 'warn',
      text: `Only ${totalAmmo} shots for the whole match. Siege Event resupply is your lifeline.`,
    });
  }
  if (turnsToOverload <= 4 && turnsToOverload !== Infinity) {
    notes.push({
      tone: 'bad',
      text: `Redlines in ${turnsToOverload} turns of sustained fire. Mix in a ballistic.`,
    });
  }
  if (netHeatPerTurn <= 0 && weapons.length > 0) {
    notes.push({ tone: 'info', text: 'Runs cool indefinitely. Heat will never limit you.' });
  }
  if (familyMix.energy > 0 && familyMix.ballistic > 0) {
    notes.push({ tone: 'info', text: 'Mixed ballistic + energy. The intended optimum.' });
  }
  if (windExposure === 0 && weapons.length > 0) {
    notes.push({ tone: 'info', text: 'Immune to wind. Ignore the wind gauge entirely.' });
  }

  return {
    chassis,
    slots,
    weapons,
    alphaHeat,
    hottestHeat,
    netHeatPerTurn,
    turnsToOverload,
    turnsToElevated,
    alphaDamage,
    totalAmmo,
    hasUnlimitedAmmo,
    averageCycleCost,
    weightClass,
    familyMix,
    windExposure,
    emptySlots,
    notes,
  };
}
