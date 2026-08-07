/**
 * Mech Siege — v1 chassis table (GDD 5.1).
 *
 * The four stat lines below are lifted verbatim from the GDD:
 *
 *   Class       Tons  Hardpoints  Move  Heatsink  Armor
 *   Scout        30   S, S, M     100   22        60
 *   Skirmisher   50   S, M, M      75   16       100
 *   Bulwark      75   S, M, L      45   11       150
 *   Siege        90   M, L, L      25    8       185
 *
 * Legs = 40% and arms = 35% of `armor` (see ARMOR_RATIOS in @mech/sim).
 * Only the Siege chassis may deploy (+25% damage, no wind drift, no movement
 * for the rest of the match).
 *
 * Collision boxes and slope limits are derived from tonnage: heavier mechs are
 * bigger targets that climb worse. Jump jets are a Scout-only identity feature.
 */

import type { ChassisDef, ChassisDefId } from '@mech/sim';

export const CHASSIS = {
  scout: {
    id: 'scout',
    name: 'Wasp',
    className: 'Scout',
    tons: 30,
    hardpoints: ['S', 'S', 'M'],
    armor: 60,
    moveBudget: 100,
    heatsink: 22,
    maxSlopeDegrees: 45,
    jumpPower: 260,
    canDeploy: false,
    deployDamageBonus: 0,
    width: 22,
    height: 26,
    description:
      'Thirty tons of jump jets and nerve. Wins by taking the angle nobody else can reach, and vents heat faster than anything on the field.',
  },

  skirmisher: {
    id: 'skirmisher',
    name: 'Centurion',
    className: 'Skirmisher',
    tons: 50,
    hardpoints: ['S', 'M', 'M'],
    armor: 100,
    moveBudget: 75,
    heatsink: 16,
    maxSlopeDegrees: 36,
    jumpPower: 0,
    canDeploy: false,
    deployDamageBonus: 0,
    width: 28,
    height: 32,
    description:
      'The baseline mech, and the one every other chassis is measured against. No standout strength, no exploitable gap.',
  },

  bulwark: {
    id: 'bulwark',
    name: 'Warden',
    className: 'Bulwark',
    tons: 75,
    hardpoints: ['S', 'M', 'L'],
    armor: 150,
    moveBudget: 45,
    heatsink: 11,
    maxSlopeDegrees: 30,
    jumpPower: 0,
    canDeploy: false,
    deployDamageBonus: 0,
    width: 34,
    height: 38,
    description:
      'Picks a ridge and refuses to leave it. Carries a Large hardpoint and enough armour to trade shots with anything short of a Siege.',
  },

  siege: {
    id: 'siege',
    name: 'Bastion',
    className: 'Siege',
    tons: 90,
    hardpoints: ['M', 'L', 'L'],
    armor: 185,
    moveBudget: 25,
    heatsink: 8,
    maxSlopeDegrees: 24,
    jumpPower: 0,
    canDeploy: true,
    deployDamageBonus: 0.25,
    width: 40,
    height: 44,
    description:
      'Twin Large hardpoints and a deploy stance: plant the feet for the rest of the match to gain +25% damage and total wind immunity. There is no undo.',
  },
} satisfies Record<ChassisDefId, ChassisDef>;

export type ChassisId = keyof typeof CHASSIS;

export const CHASSIS_LIST: readonly ChassisDef[] = Object.values(CHASSIS);
export const CHASSIS_IDS = Object.keys(CHASSIS) as ChassisId[];
