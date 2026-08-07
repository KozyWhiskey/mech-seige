/**
 * The aim dial has to produce angles the authority will actually accept.
 *
 * It did not. `normalizeAngle` folded into `[0, 360)`, and `resolveTurn` rejects
 * anything above 180 with `angle_out_of_range`. Holding aim-down past 0° gave
 * e.g. 359.2: the guide arc drew perfectly, Fire submitted the command, and the
 * sim returned `CommandRejected` — as a *value*, not a throw, so the local
 * transport's try/catch never ran, `onRejected` was never called, the turn did
 * not advance, and the renderer has no `CommandRejected` case. The player
 * pressed Fire and got complete silence. Half the aim circle was a dead key.
 *
 * These tests own that contract from both ends: the dial's output range, and the
 * sim's acceptance of it.
 */
import { describe, expect, it } from 'vitest';
import { CONTENT } from '@mech/content';
import { createMatch, resolveTurn } from '@mech/sim';
import type { ChassisDef, ContentBundle, MapDef, MatchSetup, TurnCommand } from '@mech/sim';

import { normalizeAngle } from './aim';

const W = 800;
const H = 400;
const GROUND = 240;

const MAP: MapDef = {
  id: 'aim',
  name: 'Aim Range',
  width: W,
  height: H,
  gravity: 0.05,
  maxWind: 0,
  terrainRLE: { width: W, height: H, runs: [0, GROUND * W, 1, (H - GROUND - 1) * W, 5, W] },
  spawnPoints: [{ x: 200 }, { x: 600 }],
  theme: 'test',
  description: 'flat',
};

const CHASSIS: ChassisDef = {
  id: 'aim_rig',
  name: 'Aim Rig',
  className: 'Skirmisher',
  tons: 50,
  hardpoints: ['L', 'L', 'L'],
  armor: 120,
  moveBudget: 10,
  heatsink: 100,
  maxSlopeDegrees: 40,
  jumpPower: 0,
  canDeploy: false,
  deployDamageBonus: 0,
  width: 32,
  height: 40,
  description: 'rig',
};

function content(): ContentBundle {
  return { chassis: { aim_rig: CHASSIS }, weapons: CONTENT.weapons, maps: { aim: MAP } };
}

function setup(): MatchSetup {
  const loadout = { chassisId: 'aim_rig', hardpoints: ['mortar', null, null] };
  return {
    config: {
      mode: 'skirmish',
      mapId: 'aim',
      seed: 5,
      turnTimeTicks: 1200,
      delayEnabled: false,
      siegeEventInterval: 0,
      friendlyFire: true,
    },
    participants: [
      { name: 'a', team: 0, loadout, aiTier: null },
      { name: 'b', team: 1, loadout, aiTier: null },
    ],
  };
}

/** True when the sim accepted the command and the turn actually advanced. */
function simAccepts(angleDeg: number): boolean {
  const c = content();
  const state = createMatch(setup(), c);
  const cmd: TurnCommand = {
    turnIndex: state.turnIndex,
    mechId: state.activeMechId,
    moves: [],
    jump: false,
    hardpointIndex: 0,
    angleDeg,
    power: 50,
    passed: false,
  };
  const res = resolveTurn(state, cmd, c);
  return !res.events.some((e) => e.t === 'CommandRejected');
}

describe('normalizeAngle', () => {
  it('folds into the sim command range', () => {
    for (let raw = -720; raw <= 720; raw += 1) {
      const a = normalizeAngle(raw);
      expect(a, `normalizeAngle(${raw}) = ${a}`).toBeGreaterThanOrEqual(-180);
      expect(a, `normalizeAngle(${raw}) = ${a}`).toBeLessThanOrEqual(180);
    }
  });

  it('keeps ordinary aim values untouched', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(45)).toBe(45);
    expect(normalizeAngle(90)).toBe(90);
    expect(normalizeAngle(135)).toBe(135);
    expect(normalizeAngle(180)).toBe(180);
  });

  it('maps below-horizon aim to negative degrees, not to 3xx', () => {
    // Dialling down past 0 is the exact motion that used to jam Fire.
    expect(normalizeAngle(-1)).toBe(-1);
    expect(normalizeAngle(359)).toBe(-1);
    expect(normalizeAngle(-45)).toBe(-45);
    expect(normalizeAngle(270)).toBe(-90);
  });

  it('is idempotent', () => {
    for (const raw of [-359.2, -180, -0.5, 0, 17.3, 180, 359.2, 720]) {
      expect(normalizeAngle(normalizeAngle(raw))).toBeCloseTo(normalizeAngle(raw), 9);
    }
  });
});

describe('the sim accepts everything the dial can produce', () => {
  // Sweeping the dial a full turn in each direction must never produce a
  // command the authority refuses.
  const sweep: number[] = [];
  for (let raw = -400; raw <= 400; raw += 7.3) sweep.push(raw);

  it.each(sweep.map((raw) => [raw] as const))('dial at %s° fires', (raw) => {
    expect(simAccepts(normalizeAngle(raw))).toBe(true);
  });

  it('rejects the raw un-normalized values, proving the guard matters', () => {
    // If this ever starts passing, the sim widened its range and the bug this
    // file guards is gone — but until then, these are the values the old
    // normalizer produced and the sim silently refused.
    expect(simAccepts(359.2)).toBe(false);
    expect(simAccepts(270)).toBe(false);
    expect(simAccepts(181)).toBe(false);
  });
});
