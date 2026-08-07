/**
 * Unit coverage for component damage: shields, limb bleed, soft/hard kill.
 */
import { describe, expect, it } from 'vitest';
import { applyDamage, heatBand } from './entities/index.js';
import { fromInt } from './fixed/index.js';
import { ARMOR_RATIOS, LIMB_OVERKILL_BLEED, type ChassisDef, type MechState, type SimEvent } from './types.js';

const CHASSIS: ChassisDef = {
  id: 'test',
  name: 'Test',
  className: 'Skirmisher',
  tons: 50,
  hardpoints: ['S', 'M', 'M'],
  armor: 100,
  moveBudget: 75,
  heatsink: 16,
  maxSlopeDegrees: 35,
  jumpPower: 0,
  canDeploy: false,
  deployDamageBonus: 0,
  width: 28,
  height: 32,
  description: 'test',
};

function section(ratio: number) {
  const hp = Math.round(CHASSIS.armor * ratio);
  return { hp, maxHp: hp, destroyed: false };
}

function mech(over: Partial<MechState> = {}): MechState {
  const base: MechState = {
    id: 0,
    team: 0,
    name: 'Pilot',
    aiTier: null,
    chassisId: 'test',
    loadout: { chassisId: 'test', hardpoints: [null, null, null] },
    x: fromInt(100),
    y: fromInt(200),
    vx: 0 as MechState['vx'],
    vy: 0 as MechState['vy'],
    facing: 1,
    grounded: true,
    sections: {
      legs: section(ARMOR_RATIOS.legs),
      torso: section(ARMOR_RATIOS.torso),
      arms: section(ARMOR_RATIOS.arms),
    },
    alive: true,
    heat: 0,
    shutdown: false,
    shutdownTurns: 0,
    moveRemaining: CHASSIS.moveBudget,
    ammo: [0, 0, 0],
    deployed: false,
    shield: 0,
    shieldTurns: 0,
    stats: {
      damageDealt: 0,
      damageTaken: 0,
      kills: 0,
      shotsFired: 0,
      directHits: 0,
      overloads: 0,
    },
  };
  return {
    ...base,
    ...over,
    sections: {
      legs: { ...base.sections.legs, ...(over.sections?.legs ?? {}) },
      torso: { ...base.sections.torso, ...(over.sections?.torso ?? {}) },
      arms: { ...base.sections.arms, ...(over.sections?.arms ?? {}) },
    },
    stats: { ...base.stats, ...(over.stats ?? {}) },
  };
}

describe('applyDamage', () => {
  it('destroys the mech on torso kill (hard kill)', () => {
    const m = mech();
    const events: SimEvent[] = [];
    const r = applyDamage(m, 'torso', 999, true, 1, events);
    expect(r.killed).toBe(true);
    expect(m.alive).toBe(false);
    expect(m.sections.torso.destroyed).toBe(true);
    expect(events.some((e) => e.t === 'MechDestroyed')).toBe(true);
  });

  it('soft-kills arms without destroying the mech', () => {
    const m = mech();
    const events: SimEvent[] = [];
    const armHp = m.sections.arms.hp;
    applyDamage(m, 'arms', armHp, true, 1, events);
    expect(m.alive).toBe(true);
    expect(m.sections.arms.destroyed).toBe(true);
    expect(events.some((e) => e.t === 'ComponentDestroyed' && e.section === 'arms')).toBe(true);
    expect(events.some((e) => e.t === 'MechDestroyed')).toBe(false);
  });

  it('bleeds limb overkill into the torso', () => {
    const m = mech();
    const armHp = m.sections.arms.hp;
    const torsoBefore = m.sections.torso.hp;
    const overkill = 40;
    applyDamage(m, 'arms', armHp + overkill, true, 1);
    expect(m.sections.torso.hp).toBe(torsoBefore - Math.round(overkill * LIMB_OVERKILL_BLEED));
  });

  it('lets the shield pool absorb before section HP', () => {
    const m = mech({ shield: 30 });
    const events: SimEvent[] = [];
    const torsoBefore = m.sections.torso.hp;
    const r = applyDamage(m, 'torso', 20, true, 1, events);
    expect(r.absorbed).toBe(20);
    expect(r.dealt).toBe(0);
    expect(m.shield).toBe(10);
    expect(m.sections.torso.hp).toBe(torsoBefore);
    expect(events.some((e) => e.t === 'ShieldAbsorbed')).toBe(true);
  });
});

describe('heatBand', () => {
  it('classifies nominal / elevated / critical / overload thresholds', () => {
    expect(heatBand(0)).toBe('nominal');
    expect(heatBand(59)).toBe('nominal');
    expect(heatBand(60)).toBe('elevated');
    expect(heatBand(85)).toBe('critical');
    expect(heatBand(100)).toBe('overload');
  });
});
