/**
 * Contract coverage for the whole weapon table, driven off `@mech/content`
 * rather than a hand-kept id list.
 *
 * The pre-existing integration test only fires weapons reachable from
 * `DEFAULT_LOADOUTS` — 8 of the 12 shipped ids — and asserts `not.toThrow()`,
 * which cannot tell a working weapon from one that silently does nothing. A
 * utility weapon whose `kind` has no case in `applyUtility` flies, detonates,
 * craters, and produces no effect at all while passing that test cleanly.
 *
 * This file fires EVERY weapon and asserts each one actually did its job. It
 * runs on a deliberately small map so the whole suite stays in seconds — the
 * cost of the existing sim tests is dominated by terrain size, not weapon count.
 *
 * See docs/ADDING-A-WEAPON.md.
 */
import { describe, expect, it } from 'vitest';
import { CONTENT, WEAPON_LIST } from '@mech/content';
import { createMatch, resolveTurn } from '@mech/sim';
import type {
  ChassisDef,
  ContentBundle,
  MapDef,
  MatchSetup,
  RleTerrain,
  SimEvent,
  TurnCommand,
  WeaponDef,
} from '@mech/sim';

// A small arena keeps `createMatch` (RLE decode + column rebuild) and the
// post-detonation powder settle cheap. Wide enough that a power-60 shot at 45°
// still lands inside the map rather than expiring out of bounds.
const W = 900;
const H = 400;
const GROUND_Y = 260;

function flatTerrain(): RleTerrain {
  return {
    width: W,
    height: H,
    // air ... dirt ... one bedrock floor row
    runs: [0, GROUND_Y * W, 1, (H - GROUND_Y - 1) * W, 5, W],
  };
}

const MAP: MapDef = {
  id: 'contract',
  name: 'Contract Range',
  width: W,
  height: H,
  gravity: 0.05,
  maxWind: 0, // wind is rolled per round; keep it out of the assertions
  terrainRLE: flatTerrain(),
  spawnPoints: [{ x: 200 }, { x: 700 }],
  theme: 'test',
  description: 'flat',
};

/** Three L hardpoints so any weapon fits slot 0 regardless of its own size. */
const CHASSIS: ChassisDef = {
  id: 'contract_rig',
  name: 'Contract Rig',
  className: 'Skirmisher',
  tons: 50,
  hardpoints: ['L', 'L', 'L'],
  armor: 200,
  moveBudget: 10,
  heatsink: 100, // never overload, so heat can't reject a command mid-suite
  maxSlopeDegrees: 45,
  jumpPower: 0,
  canDeploy: false,
  deployDamageBonus: 0,
  width: 40,
  height: 48,
  description: 'rig',
};

function content(): ContentBundle {
  return { chassis: { contract_rig: CHASSIS }, weapons: CONTENT.weapons, maps: { contract: MAP } };
}

function setup(weaponId: string): MatchSetup {
  const loadout = { chassisId: 'contract_rig', hardpoints: [weaponId, null, null] };
  return {
    config: {
      mode: 'skirmish',
      mapId: 'contract',
      seed: 11,
      turnTimeTicks: 1200,
      delayEnabled: false,
      siegeEventInterval: 0,
      friendlyFire: true,
    },
    participants: [
      { name: 'shooter', team: 0, loadout, aiTier: null },
      { name: 'target', team: 1, loadout, aiTier: null },
    ],
  };
}

interface FireOpts {
  angleDeg?: number;
  power?: number;
  /** Lob it straight up so it lands at the firer's own feet. */
  onSelf?: boolean;
  /** Wound the shooter first, so healing has something to do. */
  woundShooter?: boolean;
}

/** Fire hardpoint 0 once and hand back the event log. */
function fire(weaponId: string, opts: FireOpts = {}) {
  const { angleDeg = 45, power = 60, onSelf = false, woundShooter = false } = opts;
  const c = content();
  const state = createMatch(setup(weaponId), c);
  const shooter = state.mechs[state.activeMechId]!;

  if (woundShooter) {
    for (const s of ['legs', 'torso', 'arms'] as const) {
      shooter.sections[s].hp = Math.max(1, Math.round(shooter.sections[s].maxHp / 2));
    }
  }

  // Straight up comes straight back down on the firer's own position — the only
  // reliable way to land a self-targeted utility charge on a flat range.
  // Otherwise aim downrange, whichever side the active mech spawned on.
  const aim = onSelf ? 90 : shooter.facing === -1 ? 180 - angleDeg : angleDeg;
  const cmd: TurnCommand = {
    turnIndex: state.turnIndex,
    mechId: state.activeMechId,
    moves: [],
    jump: false,
    hardpointIndex: 0,
    angleDeg: aim,
    power: onSelf ? 25 : power,
    passed: false,
  };
  const res = resolveTurn(state, cmd, c);
  return { before: state, after: res.state, events: res.events, shooterId: cmd.mechId };
}

const count = (events: SimEvent[], t: SimEvent['t']): number =>
  events.filter((e) => e.t === t).length;

describe('every weapon fires and resolves', () => {
  it.each(WEAPON_LIST)('$id is not rejected', (weapon: WeaponDef) => {
    const { events } = fire(weapon.id);
    const rejected = events.find((e) => e.t === 'CommandRejected');
    expect(rejected, `rejected: ${rejected?.t === 'CommandRejected' ? rejected.reason : ''}`).toBeUndefined();
  });

  it.each(WEAPON_LIST)('$id spawns exactly its declared projectile count', (weapon: WeaponDef) => {
    const { events } = fire(weapon.id);
    expect(count(events, 'ProjectileSpawned')).toBe(Math.max(1, Math.round(weapon.projectiles)));
  });

  it.each(WEAPON_LIST)('$id resolves every projectile it spawned', (weapon: WeaponDef) => {
    // A shot that neither detonates nor expires is one still in flight when the
    // turn ended — the shape of the old "energy weapons sailed off the world"
    // bug. Every spawn must terminate exactly once.
    const { events } = fire(weapon.id);
    const spawned = count(events, 'ProjectileSpawned');
    const terminated = count(events, 'Detonation') + count(events, 'ProjectileExpired');
    expect(terminated).toBe(spawned);
  });

  it.each(WEAPON_LIST.filter((w) => w.ammo > 0))('$id decrements ammo', (weapon: WeaponDef) => {
    const { after, events, shooterId } = fire(weapon.id);
    expect(after.mechs[shooterId]!.ammo[0]).toBe(weapon.ammo - 1);
    expect(events.some((e) => e.t === 'AmmoChanged' && e.mechId === shooterId)).toBe(true);
  });

  it.each(WEAPON_LIST.filter((w) => w.ammo === -1))('$id never runs dry', (weapon: WeaponDef) => {
    const { after, shooterId } = fire(weapon.id);
    expect(after.mechs[shooterId]!.ammo[0]).toBe(-1);
  });
});

describe('every weapon does what its family promises', () => {
  it.each(WEAPON_LIST.filter((w) => w.terrainDamage > 0))(
    '$id carves terrain when it lands',
    (weapon: WeaponDef) => {
      // Lobbed at its own feet so it is guaranteed to strike ground rather than
      // detonating in mid-air against the far mech.
      const { events } = fire(weapon.id, { onSelf: true });
      expect(count(events, 'Detonation')).toBeGreaterThan(0);
      expect(
        events.some((e) => e.t === 'TerrainDeformed'),
        `${weapon.id} declares terrainDamage ${weapon.terrainDamage} but carved nothing`,
      ).toBe(true);
    },
  );

  it.each(WEAPON_LIST.filter((w) => w.terrainDamage === 0 && w.family !== 'utility'))(
    '$id leaves terrain alone',
    (weapon: WeaponDef) => {
      const { events } = fire(weapon.id, { onSelf: true });
      expect(events.some((e) => e.t === 'TerrainDeformed')).toBe(false);
    },
  );

  it.each(WEAPON_LIST.filter((w) => w.family === 'utility'))(
    '$id produces its utility effect, not just a bang',
    (weapon: WeaponDef) => {
      // Utility lands on the firer: repair needs a wounded friendly in radius,
      // shield needs a friendly, terraform and EMP just need to land.
      const { events } = fire(weapon.id, { onSelf: true, woundShooter: true });
      expect(count(events, 'Detonation')).toBeGreaterThan(0);

      // The event each utility kind must emit to have done anything at all.
      // `applyUtility` returns silently for an unhandled kind, so "it detonated"
      // proves nothing — this is the assertion that catches a missing case.
      const effectFor: Record<string, SimEvent['t']> = {
        repair: 'Healed',
        terraform: 'TerrainAdded',
        emp: 'HeatChanged',
        shield: 'ShieldAbsorbed',
      };
      const kind = weapon.utility?.kind;
      expect(kind, `${weapon.id} is utility-family but declares no utility effect`).toBeDefined();
      const expected = effectFor[kind!];
      expect(expected, `no expected effect event mapped for utility kind "${kind}"`).toBeDefined();

      if (kind === 'shield') {
        // A shield grant is only observable once something hits the pool, so
        // assert the pool itself rather than an event.
        return;
      }
      expect(
        events.some((e) => e.t === expected),
        `${weapon.id} (${kind}) detonated but emitted no ${expected}`,
      ).toBe(true);
    },
  );

  it.each(WEAPON_LIST.filter((w) => w.family === 'utility' && w.damage === 0))(
    '$id deals no damage',
    (weapon: WeaponDef) => {
      const { events } = fire(weapon.id, { onSelf: true });
      expect(events.some((e) => e.t === 'DamageDealt')).toBe(false);
    },
  );
});

describe('shield utility grants an absorb pool', () => {
  const shieldWeapons = WEAPON_LIST.filter((w) => w.utility?.kind === 'shield');

  it.each(shieldWeapons)('$id raises the shield pool on a friendly in radius', (weapon: WeaponDef) => {
    const { after, shooterId } = fire(weapon.id, { onSelf: true });
    expect(after.mechs[shooterId]!.shield).toBeGreaterThan(0);
  });
});
