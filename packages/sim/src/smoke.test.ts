import { describe, it, expect } from 'vitest';
import { createMatch, resolveTurn, hashState } from './index.js';
import type {
  ChassisDef,
  WeaponDef,
  MapDef,
  ContentBundle,
  MatchSetup,
  TurnCommand,
  RleTerrain,
} from './types.js';

// Minimal self-contained fixtures. Sim must never depend on @mech/content —
// its own tests build content inline to keep the package's zero-dependency
// guarantee real, not just declared in package.json.

function flatTerrain(width: number, height: number, groundY: number): RleTerrain {
  const runs: number[] = [];
  // Air rows.
  runs.push(0, groundY * width);
  // Dirt rows down to the floor, with a 1-row bedrock floor.
  runs.push(1, (height - groundY - 1) * width);
  runs.push(5, width);
  return { width, height, runs };
}

const MAP: MapDef = {
  id: 'test_flat',
  name: 'Test Flat',
  width: 800,
  height: 400,
  gravity: 0.04,
  maxWind: 5,
  terrainRLE: flatTerrain(800, 400, 300),
  spawnPoints: [{ x: 150 }, { x: 650 }, { x: 300 }, { x: 500 }],
  theme: 'test',
  description: 'flat test arena',
};

const CHASSIS: ChassisDef = {
  id: 'test_chassis',
  name: 'Test Chassis',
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
  width: 40,
  height: 48,
  description: 'test',
};

const AUTOCANNON: WeaponDef = {
  id: 'test_autocannon',
  name: 'Test Autocannon',
  family: 'ballistic',
  slot: 'S',
  damage: 3.5,
  splashRadius: 20,
  directMultiplier: 1.8,
  heat: 2,
  ammo: 12,
  cycleCost: 100,
  windCoefficient: 1,
  dragCoefficient: 0.001,
  terrainDamage: 0.6,
  projectiles: 3,
  spreadDegrees: 4,
  velocityScale: 1,
  terrainPiercePixels: 0,
  vfx: 'test',
  sfx: { launch: 'test', impact: 'test' },
  description: 'test',
};

const MORTAR: WeaponDef = {
  id: 'test_mortar',
  name: 'Test Mortar',
  family: 'ballistic',
  slot: 'M',
  damage: 9,
  splashRadius: 45,
  directMultiplier: 2.2,
  heat: 3,
  ammo: -1,
  cycleCost: 135,
  windCoefficient: 1,
  dragCoefficient: 0.001,
  terrainDamage: 1.2,
  projectiles: 1,
  spreadDegrees: 0,
  velocityScale: 1,
  terrainPiercePixels: 0,
  vfx: 'test',
  sfx: { launch: 'test', impact: 'test' },
  description: 'test',
};

const CONTENT: ContentBundle = {
  chassis: { test_chassis: CHASSIS },
  weapons: { test_autocannon: AUTOCANNON, test_mortar: MORTAR },
  maps: { test_flat: MAP },
};

function fixtureSetup(): MatchSetup {
  return {
    config: {
      mode: 'skirmish',
      mapId: 'test_flat',
      seed: 12345,
      turnTimeTicks: 60 * 20,
      delayEnabled: false,
      siegeEventInterval: 0,
      friendlyFire: true,
    },
    participants: [
      { name: 'A', team: 0, loadout: { chassisId: 'test_chassis', hardpoints: ['test_autocannon', 'test_mortar', null] }, aiTier: null },
      { name: 'B', team: 1, loadout: { chassisId: 'test_chassis', hardpoints: ['test_autocannon', 'test_mortar', null] }, aiTier: null },
    ],
  };
}

function passCommand(state: ReturnType<typeof createMatch>): TurnCommand {
  return {
    turnIndex: state.turnIndex,
    mechId: state.activeMechId,
    moves: [],
    jump: false,
    hardpointIndex: 0,
    angleDeg: 45,
    power: 60,
    passed: false,
  };
}

describe('sim smoke', () => {
  it('creates a match with two grounded mechs', () => {
    const state = createMatch(fixtureSetup(), CONTENT);
    expect(state.mechs.length).toBe(2);
    expect(state.phase).toBe('awaiting_command');
    for (const m of state.mechs) {
      expect(m.alive).toBe(true);
      expect(m.sections.torso.hp).toBeGreaterThan(0);
    }
  });

  it('resolves a single turn without throwing and advances turn order', () => {
    const state = createMatch(fixtureSetup(), CONTENT);
    const { state: next, events } = resolveTurn(state, passCommand(state), CONTENT);
    expect(events.length).toBeGreaterThan(0);
    expect(next.turnIndex).toBeGreaterThan(state.turnIndex);
  });

  it('is deterministic: two independent runs of the same script hash identically', () => {
    function run(): number {
      let state = createMatch(fixtureSetup(), CONTENT);
      for (let i = 0; i < 10 && state.phase !== 'ended'; i++) {
        const res = resolveTurn(state, passCommand(state), CONTENT);
        state = res.state;
      }
      return hashState(state);
    }
    expect(run()).toBe(run());
  });

  it('deals damage, destroys components, and ends a match via elimination', () => {
    // One-sided: mech 0 fires the unlimited-ammo mortar at a fixed angle/power
    // every turn (aiming/solving is @mech/ai's job, not the sim's), mech 1
    // always passes so it never disarms its attacker. Proves damage,
    // component destruction, and the elimination win path all resolve
    // correctly over a full match.
    let state = createMatch(fixtureSetup(), CONTENT);
    let sawComponentDestroyed = false;
    let sawMechDestroyed = false;
    for (let i = 0; i < 300 && state.phase !== 'ended'; i++) {
      const shooter = state.mechs[state.activeMechId];
      if (!shooter) break;
      const isAttacker = state.activeMechId === 0;
      const target = state.mechs[1]!;
      const dx = target.x - shooter.x;
      const cmd: TurnCommand = isAttacker
        ? {
            turnIndex: state.turnIndex,
            mechId: state.activeMechId,
            moves: [],
            jump: false,
            hardpointIndex: 1, // mortar, unlimited ammo
            angleDeg: dx > 0 ? 45 : 135,
            power: 35,
            passed: false,
          }
        : {
            turnIndex: state.turnIndex,
            mechId: state.activeMechId,
            moves: [],
            jump: false,
            hardpointIndex: 0,
            angleDeg: 0,
            power: 0,
            passed: true,
          };
      const res = resolveTurn(state, cmd, CONTENT);
      state = res.state;
      for (const e of res.events) {
        if (e.t === 'ComponentDestroyed') sawComponentDestroyed = true;
        if (e.t === 'MechDestroyed') sawMechDestroyed = true;
      }
    }
    expect(sawComponentDestroyed).toBe(true);
    expect(sawMechDestroyed).toBe(true);
    expect(state.phase).toBe('ended');
    expect(state.result).not.toBeNull();
    expect(state.result?.winnerIds).toEqual([0]);
  });
});
