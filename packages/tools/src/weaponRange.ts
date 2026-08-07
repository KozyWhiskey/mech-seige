/**
 * Weapon range probe.
 *
 * Fires every weapon on a wide flat range and reports how far it actually
 * travels, so ballistics can be calibrated against real numbers instead of
 * guesswork. Run with:
 *
 *   npx tsx packages/tools/src/weaponRange.ts
 *
 * Reference: real maps are 1600-1920px wide with gravity 0.018-0.060, so a
 * max-power shot needs to cross a large fraction of ~1600px to be useful.
 */
import { CONTENT } from '@mech/content';
import { createMatch, resolveTurn } from '@mech/sim';
import type {
  ChassisDef,
  ContentBundle,
  MapDef,
  MatchSetup,
  RleTerrain,
  TurnCommand,
} from '@mech/sim';

const W = 4000; // far wider than any real map, so nothing clips the true range
const H = 900;
const GROUND_Y = 500;
const SHOOTER_X = 120;

function flatTerrain(): RleTerrain {
  const runs: number[] = [];
  runs.push(0, GROUND_Y * W); // air
  runs.push(1, (H - GROUND_Y - 1) * W); // dirt
  runs.push(5, W); // bedrock floor
  return { width: W, height: H, runs };
}

/** Standard gravity — ravine/scrapyard sit at 0.050-0.052, the common case. */
function rangeMap(gravity: number): MapDef {
  return {
    id: 'range',
    name: 'Range',
    width: W,
    height: H,
    gravity,
    maxWind: 0,
    terrainRLE: flatTerrain(),
    // Far apart, so a low-angle shot cannot clip the other mech on the way out
    // (that produced bogus ~40px ranges for flat trajectories). `measure` fires
    // whichever mech has the turn toward the open half of the range.
    spawnPoints: [{ x: SHOOTER_X }, { x: W - SHOOTER_X }],
    theme: 'test',
    description: 'flat calibration range',
  };
}

const CHASSIS: ChassisDef = {
  id: 'range_rig',
  name: 'Range Rig',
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
  description: 'calibration rig',
};

/** Optional per-weapon field overrides, so calibration can try values without editing content. */
type WeaponPatch = Partial<{ velocityScale: number; dragCoefficient: number }>;

function contentFor(weaponId: string, gravity: number, patch?: WeaponPatch): ContentBundle {
  const base = CONTENT.weapons[weaponId];
  const weapons = patch && base ? { ...CONTENT.weapons, [weaponId]: { ...base, ...patch } } : CONTENT.weapons;
  return {
    chassis: { range_rig: CHASSIS },
    weapons,
    maps: { range: rangeMap(gravity) },
  };
}

function setupFor(weaponId: string): MatchSetup {
  return {
    config: {
      mode: 'skirmish',
      mapId: 'range',
      seed: 7,
      turnTimeTicks: 1200,
      delayEnabled: false,
      siegeEventInterval: 0,
      friendlyFire: true,
    },
    participants: [
      {
        name: 'shooter',
        team: 0,
        loadout: { chassisId: 'range_rig', hardpoints: [weaponId, null, null] },
        aiTier: null,
      },
      {
        name: 'target',
        team: 1,
        loadout: { chassisId: 'range_rig', hardpoints: [weaponId, null, null] },
        aiTier: null,
      },
    ],
  };
}

interface Shot {
  range: number;
  flightTicks: number;
  peakHeight: number;
  impacted: boolean;
}

function measure(
  weaponId: string,
  angleDeg: number,
  power: number,
  gravity: number,
  patch?: WeaponPatch,
): Shot {
  const content = contentFor(weaponId, gravity, patch);
  const state = createMatch(setupFor(weaponId), content);
  // Measure from whoever actually has the turn — createMatch randomises turn
  // order by seed, so this is not necessarily mechs[0].
  const originX = state.mechs[state.activeMechId].x / 65536;

  // Fire toward the open half of the range, whichever end the shooter is on.
  const firingLeft = originX > W / 2;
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
  const res = resolveTurn(state, cmd, content);

  let impactX: number | null = null;
  let lastX = originX;
  let moves = 0;
  let minY = GROUND_Y;
  for (const ev of res.events) {
    if (ev.t === 'ProjectileMoved') {
      moves++;
      lastX = ev.x;
      minY = Math.min(minY, ev.y);
    }
    if (ev.t === 'Detonation' && impactX === null) impactX = ev.x;
  }
  // One ProjectileMoved is emitted per *live projectile* per tick, so divide by
  // the volley size to get real sim ticks (a raw count makes an LRM-8 look 8x
  // longer in the air than it is).
  const volley = Math.max(1, content.weapons[weaponId]?.projectiles ?? 1);
  return {
    range: Math.abs(Math.round((impactX ?? lastX) - originX)),
    flightTicks: Math.round(moves / volley),
    peakHeight: Math.round(GROUND_Y - minY),
    impacted: impactX !== null,
  };
}

const GRAVITY = 0.05;
const order = [
  'autocannon',
  'mortar',
  'siege_cannon',
  'pulse_laser',
  'ppc',
  'beam_lance',
  'srm_pod',
  'lrm_swarm',
  'breach_missile',
  'repair_pod',
  'terraformer',
  'emp_burst',
];

/* eslint-disable no-console */
console.log(`Flat range, gravity ${GRAVITY}, 45 degrees. Map width reference: 1600-1920px.\n`);
console.log(
  'weapon'.padEnd(17) +
    'vScale'.padStart(8) +
    'drag'.padStart(8) +
    'r@100'.padStart(8) +
    'r@75'.padStart(8) +
    'r@50'.padStart(8) +
    'ticks'.padStart(8) +
    'peak'.padStart(8) +
    '  hit',
);
for (const id of order) {
  const w = CONTENT.weapons[id];
  if (!w) continue;
  const full = measure(id, 45, 100, GRAVITY);
  const three = measure(id, 45, 75, GRAVITY);
  const half = measure(id, 45, 50, GRAVITY);
  console.log(
    id.padEnd(17) +
      String(w.velocityScale).padStart(8) +
      String(w.dragCoefficient).padStart(8) +
      String(full.range).padStart(8) +
      String(three.range).padStart(8) +
      String(half.range).padStart(8) +
      String(full.flightTicks).padStart(8) +
      String(full.peakHeight).padStart(8) +
      `  ${full.impacted ? 'yes' : 'NO'}`,
  );
}

console.log('\nMortar angle sweep at power 100:');
for (const a of [20, 30, 45, 60, 75]) {
  const s = measure('mortar', a, 100, GRAVITY);
  console.log(`  ${String(a).padStart(3)}deg -> range ${String(s.range).padStart(6)}  peak ${s.peakHeight}`);
}

// ---------------------------------------------------------------------------
// Calibration
// ---------------------------------------------------------------------------
//
// Design targets at 45 degrees / power 100 / gravity 0.05, against a 1600-1920px
// map: a full-power shot should cross most of the board but not trivially all of
// it, so positioning still matters. Drag is retuned alongside — it is applied
// per tick as v -= v*k, i.e. exponential decay over a multi-hundred-tick flight,
// so the old 0.01-0.03 values annihilated velocity mid-air (the mortar's
// horizontal range converged to vx/k, about 200px). Kept small here, and only
// as much as each weapon needs for character (how much the arc sags late).

interface Target {
  range: number;
  drag: number;
}

const TARGETS: Record<string, Target> = {
  // Ballistic — the workhorses.
  autocannon: { range: 1320, drag: 0.0006 },
  mortar: { range: 1080, drag: 0.0024 },
  siege_cannon: { range: 1220, drag: 0.001 },
  // Energy — flat and fast, so the longest reach. Wind-immune already.
  pulse_laser: { range: 1480, drag: 0 },
  ppc: { range: 1440, drag: 0 },
  beam_lance: { range: 1600, drag: 0 },
  // Missile — SRM is deliberately short ("rewards closing the distance"),
  // LRM is the long-range area-denial option.
  srm_pod: { range: 980, drag: 0.0012 },
  lrm_swarm: { range: 1460, drag: 0.0018 },
  breach_missile: { range: 1200, drag: 0.001 },
  // Utility — shortest, they are support tools not artillery.
  repair_pod: { range: 900, drag: 0.0016 },
  terraformer: { range: 900, drag: 0.0018 },
  emp_burst: { range: 1000, drag: 0.0014 },
};

/** Binary-search velocityScale so the weapon lands at its target range. */
function solveVelocityScale(id: string, target: Target): number {
  let lo = 0.05;
  let hi = 6;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const r = measure(id, 45, 100, GRAVITY, {
      velocityScale: mid,
      dragCoefficient: target.drag,
    }).range;
    if (r < target.range) lo = mid;
    else hi = mid;
  }
  return Math.round(((lo + hi) / 2) * 1000) / 1000;
}

console.log('\n--- Calibration: solved velocityScale for target range ---');
console.log(
  'weapon'.padEnd(17) + 'target'.padStart(8) + 'drag'.padStart(9) + 'vScale'.padStart(9) + 'actual'.padStart(8) + 'ticks'.padStart(8) + '  hit',
);
for (const id of order) {
  const t = TARGETS[id];
  if (!t) continue;
  const vScale = solveVelocityScale(id, t);
  const got = measure(id, 45, 100, GRAVITY, { velocityScale: vScale, dragCoefficient: t.drag });
  console.log(
    id.padEnd(17) +
      String(t.range).padStart(8) +
      String(t.drag).padStart(9) +
      String(vScale).padStart(9) +
      String(got.range).padStart(8) +
      String(got.flightTicks).padStart(8) +
      `  ${got.impacted ? 'yes' : 'NO'}`,
  );
}
