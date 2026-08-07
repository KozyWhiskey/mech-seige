/**
 * Proves the on-screen aim guide matches the authoritative shot.
 *
 * Fires each weapon through the real sim and compares the emitted projectile
 * positions, tick for tick, against what `trajectory()` predicts. If these ever
 * drift apart the guide is lying to the player about where the shell will go,
 * which is the bug this file exists to prevent.
 */
import { describe, expect, it } from 'vitest';
import { CONTENT, WEAPON_IDS } from '@mech/content';
import {
  createMatch,
  resolveTurn,
  POWER_TO_VELOCITY,
  WIND_ACCEL_SCALE,
  FIXED_ONE,
} from '@mech/sim';
import type { ChassisDef, ContentBundle, MapDef, MatchSetup, RleTerrain, TurnCommand } from '@mech/sim';
import { trajectory, type TrajectoryParams } from './trajectory';

const W = 4000;
const H = 900;
const GROUND_Y = 500;
const GRAVITY = 0.05;

function flatTerrain(): RleTerrain {
  return {
    width: W,
    height: H,
    runs: [0, GROUND_Y * W, 1, (H - GROUND_Y - 1) * W, 5, W],
  };
}

const MAP: MapDef = {
  id: 'traj',
  name: 'Trajectory Range',
  width: W,
  height: H,
  gravity: GRAVITY,
  maxWind: 0, // wind is rolled per round; keep it out of the comparison
  terrainRLE: flatTerrain(),
  spawnPoints: [{ x: 150 }, { x: W - 150 }],
  theme: 'test',
  description: 'flat',
};

const CHASSIS: ChassisDef = {
  id: 'traj_rig',
  name: 'Trajectory Rig',
  className: 'Skirmisher',
  tons: 50,
  hardpoints: ['L', 'L', 'L'],
  armor: 100,
  moveBudget: 0,
  heatsink: 100,
  maxSlopeDegrees: 45,
  jumpPower: 0,
  canDeploy: false,
  deployDamageBonus: 0,
  width: 40,
  height: 48,
  description: 'rig',
};

function content(): ContentBundle {
  return { chassis: { traj_rig: CHASSIS }, weapons: CONTENT.weapons, maps: { traj: MAP } };
}

function setup(weaponId: string): MatchSetup {
  const loadout = { chassisId: 'traj_rig', hardpoints: [weaponId, null, null] };
  return {
    config: {
      mode: 'skirmish',
      mapId: 'traj',
      seed: 3,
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

/** Runs one shot and returns the sim's own per-tick path for the first projectile. */
function simPath(weaponId: string, angleDeg: number, power: number) {
  const c = content();
  const state = createMatch(setup(weaponId), c);
  const shooter = state.mechs[state.activeMechId];
  const firingLeft = shooter.x / FIXED_ONE > W / 2;

  const cmd: TurnCommand = {
    turnIndex: state.turnIndex,
    mechId: state.activeMechId,
    moves: [],
    jump: false,
    hardpointIndex: 0,
    angleDeg: firingLeft ? 180 - angleDeg : angleDeg,
    power,
    passed: false,
  };
  const res = resolveTurn(state, cmd, c);

  let spawnId: number | null = null;
  let spawn: { x: number; y: number } | null = null;
  const path: { x: number; y: number }[] = [];
  for (const ev of res.events) {
    if (ev.t === 'ProjectileSpawned' && spawnId === null) {
      spawnId = ev.id;
      spawn = { x: ev.x, y: ev.y };
    } else if (ev.t === 'ProjectileMoved' && ev.id === spawnId) {
      path.push({ x: ev.x, y: ev.y });
    }
  }
  return { spawn, path, effectiveAngle: cmd.angleDeg };
}

function paramsFor(weaponId: string, angleDeg: number, power: number): TrajectoryParams {
  const w = CONTENT.weapons[weaponId]!;
  return {
    angleDeg,
    power,
    velocityScale: w.velocityScale,
    dragCoefficient: w.dragCoefficient,
    windCoefficient: w.windCoefficient,
    gravity: GRAVITY,
    windStrength: 0,
    windDirection: 1,
    powerToVelocity: POWER_TO_VELOCITY,
    windAccelScale: WIND_ACCEL_SCALE,
  };
}

/**
 * Every weapon the game ships, read from the live table rather than a hand-kept
 * list. The list used to be hardcoded and had drifted to 10 of 12 —
 * `repair_pod` and `terraformer` had no parity coverage at all, and any weapon
 * added later would silently have had none either. See docs/ADDING-A-WEAPON.md.
 */
const WEAPONS = WEAPON_IDS;

describe('aim guide trajectory', () => {
  it('covers every shipped weapon', () => {
    expect(WEAPONS.length).toBe(Object.keys(CONTENT.weapons).length);
  });

  it.each(WEAPONS)('tracks the real %s shot within a pixel or two per tick', (weaponId) => {
    const { spawn, path, effectiveAngle } = simPath(weaponId, 45, 100);
    expect(spawn).not.toBeNull();
    expect(path.length).toBeGreaterThan(30);

    // Multi-projectile weapons fan their sub-munitions across `spreadDegrees`,
    // so projectile 0 launches at `aim - spread/2`, not the centre of the cone.
    // The guide itself draws the centre line (where the player is aiming); here
    // we match the specific projectile we captured so the integrator is what's
    // under test, not the spread.
    const w = CONTENT.weapons[weaponId]!;
    const spreadOffset = w.projectiles > 1 && w.spreadDegrees !== 0 ? -w.spreadDegrees / 2 : 0;

    const predicted = [
      ...trajectory(
        paramsFor(weaponId, effectiveAngle + spreadOffset, 100),
        spawn!.x,
        spawn!.y,
        path.length,
      ),
    ];

    // Compare over the span the guide actually draws.
    const compared = Math.min(predicted.length, path.length, 120);
    let worst = 0;
    for (let i = 0; i < compared; i++) {
      const dx = predicted[i].x - path[i].x;
      const dy = predicted[i].y - path[i].y;
      worst = Math.max(worst, Math.hypot(dx, dy));
    }
    // Fixed-point rounding in the sim vs floats here; a couple of px over 120
    // ticks is invisible on screen. A model mismatch would be hundreds.
    expect(worst).toBeLessThan(4);
  });

  it('predicts a different curve per weapon (velocityScale is actually applied)', () => {
    const at = (id: string) => {
      const p = [...trajectory(paramsFor(id, 45, 100), 0, 0, 60)];
      return p[p.length - 1].x;
    };
    // Beam lance is the fastest, repair pod the slowest — if velocityScale were
    // ignored (the old bug) these would be identical.
    expect(at('beam_lance')).toBeGreaterThan(at('repair_pod') * 1.15);
  });

  it('bends downrange with wind and ignores it for wind-immune weapons', () => {
    const windy = (id: string, dir: 1 | -1) => {
      const p = { ...paramsFor(id, 45, 100), windStrength: 10, windDirection: dir };
      const pts = [...trajectory(p, 0, 0, 120)];
      return pts[pts.length - 1].x;
    };
    // Ballistic: wind pushes it measurably.
    expect(windy('mortar', 1)).toBeGreaterThan(windy('mortar', -1) + 20);
    // Energy: windCoefficient 0, so direction makes no difference at all.
    expect(windy('beam_lance', 1)).toBeCloseTo(windy('beam_lance', -1), 6);
  });
});
