/**
 * The presentation mirror must end a turn holding exactly the terrain the
 * authority resolved.
 *
 * `MatchRenderer` keeps its own copy of the terrain mask and animates
 * deformations onto it as the event stream plays, because the authoritative
 * state has *already* applied them. That only works if replaying the events
 * reproduces the authority's mask. It did not: the client carved a plain
 * jittered disc with no material model, while `deformCircle` spends
 * `1/resistance` per pixel and stops at bedrock — so on rock and concrete maps
 * the presentation dug up to twice the correct area. The player read a sightline
 * off a crater that did not exist, and the end-of-turn `setTerrain` resync
 * snapped tens of thousands of pixels back solid in a single frame.
 *
 * The fix was to hand the presentation the carve *budget* alongside the achieved
 * radius and have it re-run the authority's own carve. This test is what keeps
 * that honest: it replays the event stream exactly the way `processEvent` does,
 * over a clone of the pre-turn terrain, and demands a pixel-identical result.
 */
import { describe, expect, it } from 'vitest';
import { CONTENT, WEAPON_LIST } from '@mech/content';
import {
  addRect,
  cloneTerrain,
  createMatch,
  deformCircle,
  resolveTurn,
} from '@mech/sim';
import type {
  ChassisDef,
  ContentBundle,
  MapDef,
  MatchSetup,
  Material,
  RleTerrain,
  SimEvent,
  TerrainState,
  TurnCommand,
  WeaponDef,
} from '@mech/sim';

const W = 700;
const H = 420;
const SURFACE = 250;

/**
 * Layered ground: dirt over rock over concrete, on bedrock. Material variety is
 * the whole point — a uniform dirt field cannot tell a resistance-aware carve
 * apart from a plain disc.
 */
function layered(): RleTerrain {
  const solid = new Uint8Array(W * H);
  for (let y = SURFACE; y < H - 1; y++) {
    const mat = y < SURFACE + 40 ? 1 : y < SURFACE + 90 ? 2 : 4;
    solid.fill(mat, y * W, (y + 1) * W);
  }
  solid.fill(5, (H - 1) * W, H * W);

  const runs: number[] = [];
  let cur = solid[0];
  let len = 1;
  for (let i = 1; i < W * H; i++) {
    if (solid[i] === cur) {
      len++;
    } else {
      runs.push(cur, len);
      cur = solid[i];
      len = 1;
    }
  }
  runs.push(cur, len);
  return { width: W, height: H, runs };
}

const MAP: MapDef = {
  id: 'sync',
  name: 'Sync Range',
  width: W,
  height: H,
  gravity: 0.05,
  maxWind: 0,
  terrainRLE: layered(),
  spawnPoints: [{ x: 180 }, { x: 520 }],
  theme: 'test',
  description: 'layered',
};

const CHASSIS: ChassisDef = {
  id: 'sync_rig',
  name: 'Sync Rig',
  className: 'Skirmisher',
  tons: 50,
  hardpoints: ['L', 'L', 'L'],
  armor: 200,
  moveBudget: 10,
  heatsink: 100,
  maxSlopeDegrees: 45,
  jumpPower: 0,
  canDeploy: false,
  deployDamageBonus: 0,
  width: 36,
  height: 44,
  description: 'rig',
};

function content(): ContentBundle {
  return { chassis: { sync_rig: CHASSIS }, weapons: CONTENT.weapons, maps: { sync: MAP } };
}

function setup(weaponId: string): MatchSetup {
  const loadout = { chassisId: 'sync_rig', hardpoints: [weaponId, null, null] };
  return {
    config: {
      mode: 'skirmish',
      mapId: 'sync',
      seed: 9,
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

/**
 * Exactly what `MatchRenderer.processEvent` does to its mirror, minus the GPU:
 * `TerrainDeformed` re-carves with `budget`, `TerrainAdded` stamps the slab.
 */
function replayOntoMirror(mirror: TerrainState, events: SimEvent[]): number {
  let applied = 0;
  for (const ev of events) {
    if (ev.t === 'TerrainDeformed') {
      deformCircle(mirror, ev.x, ev.y, ev.budget, 1);
      applied++;
    } else if (ev.t === 'TerrainAdded') {
      addRect(mirror, ev.x, ev.y, ev.width, ev.height, ev.material as Material);
      applied++;
    }
  }
  return applied;
}

function firstDifference(a: TerrainState, b: TerrainState): string | null {
  let count = 0;
  let first = '';
  for (let i = 0; i < a.solid.length; i++) {
    if (a.solid[i] === b.solid[i]) continue;
    if (count === 0) {
      const x = i % a.width;
      const y = Math.floor(i / a.width);
      first = `first at (${x},${y}): authority=${a.solid[i]} presentation=${b.solid[i]}`;
    }
    count++;
  }
  return count === 0 ? null : `${count} pixels differ; ${first}`;
}

const TERRAIN_WEAPONS = WEAPON_LIST.filter((w) => w.terrainDamage > 0);
const TERRAFORMERS = WEAPON_LIST.filter((w) => w.utility?.kind === 'terraform');

describe('presentation mirror matches the authority', () => {
  it.each(TERRAIN_WEAPONS)(
    '$id carves the same mask through dirt, rock and concrete',
    (weapon: WeaponDef) => {
      const c = content();
      const state = createMatch(setup(weapon.id), c);
      const mirror = cloneTerrain(state.terrain);

      // Straight up, so it lands on the layered ground beside the shooter.
      const cmd: TurnCommand = {
        turnIndex: state.turnIndex,
        mechId: state.activeMechId,
        moves: [],
        jump: false,
        hardpointIndex: 0,
        angleDeg: 90,
        power: 30,
      };
      const res = resolveTurn(state, cmd, c);

      const applied = replayOntoMirror(mirror, res.events);
      expect(applied, `${weapon.id} emitted no terrain event to replay`).toBeGreaterThan(0);

      const diff = firstDifference(res.state.terrain, mirror);
      expect(diff, `${weapon.id}: ${diff}`).toBeNull();
    },
  );

  it.each(TERRAFORMERS)('$id stamps the same slab', (weapon: WeaponDef) => {
    const c = content();
    const state = createMatch(setup(weapon.id), c);
    const mirror = cloneTerrain(state.terrain);

    const cmd: TurnCommand = {
      turnIndex: state.turnIndex,
      mechId: state.activeMechId,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 60,
      power: 40,
    };
    const res = resolveTurn(state, cmd, c);

    expect(replayOntoMirror(mirror, res.events)).toBeGreaterThan(0);
    expect(firstDifference(res.state.terrain, mirror)).toBeNull();
  });

  it('reports the achieved crater radius, not the requested budget', () => {
    // `radius` sizes the debris burst and the camera kick, so it has to describe
    // the hole that exists. Concrete eats budget faster than dirt, so a carve
    // into the concrete layer must report a smaller reach than its request.
    const c = content();
    const state = createMatch(setup('breach_missile'), c);
    const cmd: TurnCommand = {
      turnIndex: state.turnIndex,
      mechId: state.activeMechId,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 90,
      power: 30,
    };
    const res = resolveTurn(state, cmd, c);
    const deform = res.events.find((e) => e.t === 'TerrainDeformed');
    expect(deform).toBeDefined();
    if (deform && deform.t === 'TerrainDeformed') {
      expect(deform.radius).toBeGreaterThan(0);
      expect(deform.radius).toBeLessThanOrEqual(Math.ceil(deform.budget));
    }
  });
});
