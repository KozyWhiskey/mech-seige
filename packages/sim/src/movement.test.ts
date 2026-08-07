/**
 * Movement, settling and slope coverage.
 *
 * This surface had no tests at all, which is how three separate P0s survived in
 * it: craters were inescapable for 3 of the 4 chassis, jump jets moved a mech
 * zero pixels while destroying its own legs, and walking off a cliff of any
 * height was free. Every case below is a regression guard for one of those.
 */
import { describe, expect, it } from 'vitest';
import {
  jumpMech,
  moveMech,
  settleMech,
  maxSlopeFor,
  moveCostPerTick,
} from './entities/index.js';
import { deformCircle, groundYAt, materialAt, terrainFromRle } from './terrain/index.js';
import { fromFloat, fromInt, toFloat } from './fixed/index.js';
import { JUMP_COST } from './constants.js';
import {
  ARMOR_RATIOS,
  Material,
  type ChassisDef,
  type Fixed,
  type MechState,
  type RleTerrain,
  type SimEvent,
  type TerrainState,
} from './types.js';

const W = 600;
const H = 400;
const SURFACE = 220;

/** Flat ground of `material` from y=SURFACE down, with a bedrock floor row. */
function flatGround(material: Material = Material.Dirt): TerrainState {
  const rle: RleTerrain = {
    width: W,
    height: H,
    runs: [Material.Air, SURFACE * W, material, (H - SURFACE - 1) * W, Material.Bedrock, W],
  };
  return terrainFromRle(rle);
}

function chassis(over: Partial<ChassisDef> = {}): ChassisDef {
  return {
    id: 'rig',
    name: 'Rig',
    className: 'Skirmisher',
    tons: 50,
    hardpoints: ['S', 'M', 'M'],
    armor: 100,
    moveBudget: 200,
    heatsink: 16,
    maxSlopeDegrees: 36,
    jumpPower: 0,
    canDeploy: false,
    deployDamageBonus: 0,
    width: 28,
    height: 32,
    description: 'rig',
    ...over,
  };
}

function section(armor: number, ratio: number) {
  const hp = Math.round(armor * ratio);
  return { hp, maxHp: hp, destroyed: false };
}

function mech(c: ChassisDef, x: number, y: number, over: Partial<MechState> = {}): MechState {
  return {
    id: 0,
    team: 0,
    name: 'Pilot',
    aiTier: null,
    chassisId: c.id,
    loadout: { chassisId: c.id, hardpoints: [null, null, null] },
    x: fromInt(x),
    y: fromInt(y),
    vx: 0 as Fixed,
    vy: 0 as Fixed,
    facing: 1,
    grounded: true,
    sections: {
      legs: section(c.armor, ARMOR_RATIOS.legs),
      torso: section(c.armor, ARMOR_RATIOS.torso),
      arms: section(c.armor, ARMOR_RATIOS.arms),
    },
    alive: true,
    heat: 0,
    shutdown: false,
    shutdownTurns: 0,
    moveRemaining: c.moveBudget,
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
    ...over,
  };
}

const GRAVITY = fromFloat(0.05);

/** Walk until the mech either escapes past `targetX` or runs out of budget. */
function walkUntilStuck(
  terrain: TerrainState,
  m: MechState,
  c: ChassisDef,
  dir: -1 | 1,
  budgets = 20,
): number {
  const startX = Math.round(m.x / fromInt(1));
  for (let i = 0; i < budgets; i++) {
    m.moveRemaining = c.moveBudget;
    const moved = moveMech(terrain, m, c, dir, c.moveBudget, GRAVITY);
    if (moved === 0) break;
  }
  return Math.abs(Math.round(m.x / fromInt(1)) - startX);
}

// ---------------------------------------------------------------------------

describe('crater escape', () => {
  /**
   * A settled dirt crater rests at the powder angle of repose. Every chassis has
   * to be able to climb back out of one, or a single mortar hit removes the
   * target from the match with no counterplay and no feedback — the move bar
   * drains, the mech travels a few pixels, and nothing tells the player why.
   */
  const cases: Array<{ name: string; maxSlope: number }> = [
    { name: 'scout', maxSlope: 45 },
    { name: 'skirmisher', maxSlope: 36 },
    { name: 'bulwark', maxSlope: 30 },
    { name: 'siege', maxSlope: 24 },
  ];

  it.each(cases)('$name walks out of a mortar crater in dirt', ({ name, maxSlope }) => {
    const terrain = flatGround(Material.Dirt);
    // Thumper Mortar: splashRadius 34 * terrainDamage 1.2.
    deformCircle(terrain, W / 2, SURFACE, 34 * 1.2, 1);

    const c = chassis({ maxSlopeDegrees: maxSlope, moveBudget: 120 });
    const floorY = groundYAt(terrain, W / 2);
    const m = mech(c, W / 2, floorY);

    const travelled = walkUntilStuck(terrain, m, c, 1, 12);
    const endY = Math.round(m.y / fromInt(1));

    expect(
      endY,
      `${name} ended ${endY - SURFACE}px below the surface after walking ${travelled}px`,
    ).toBeLessThanOrEqual(SURFACE);
  });

  it.each(cases)('$name climbs out of a siege-cannon crater in rock', ({ name, maxSlope }) => {
    /**
     * Rock does not settle (powder mobility 1), so this crater keeps the raw
     * carved profile — the harshest ground the game can produce, and a circular
     * arc whose gradient is vertical at the rim. Escaping it should cost a lot
     * of charge and it should not be free, but it must be possible: the test is
     * whether the mech gets clear of the crater footprint, not whether it ends
     * at exactly the original surface height.
     */
    const terrain = flatGround(Material.Rock);
    // Devastator: splashRadius 52 * terrainDamage 2.4.
    deformCircle(terrain, W / 2, SURFACE, 52 * 2.4, 1);

    const c = chassis({ maxSlopeDegrees: maxSlope, moveBudget: 120 });
    const floorY = groundYAt(terrain, W / 2);
    const startDepth = floorY - SURFACE;
    const m = mech(c, W / 2, floorY);

    const travelled = walkUntilStuck(terrain, m, c, 1, 25);
    const endDepth = Math.round(m.y / fromInt(1)) - SURFACE;

    expect(startDepth, 'the crater should be deep enough to matter').toBeGreaterThan(30);
    expect(
      endDepth,
      `${name} started ${startDepth}px down and is still ${endDepth}px down after ${travelled}px`,
    ).toBeLessThan(12);
  });

  it('says so when terrain refuses the walk', () => {
    // A sheer wall is still a wall. The player has to be told, or a mech that
    // cannot move is indistinguishable from one the player forgot to move.
    const t = terrainFromRle({ width: W, height: H, runs: [Material.Air, W * H] });
    for (let x = 0; x < W; x++) {
      const top = x < 300 ? SURFACE : 40; // 180px sheer face at x=300
      for (let y = top; y < H - 1; y++) t.solid[y * W + x] = Material.Rock;
      t.solid[(H - 1) * W + x] = Material.Bedrock;
    }
    const terrain = terrainFromRle({ width: W, height: H, runs: encode(t) });

    const c = chassis({ moveBudget: 200 });
    const m = mech(c, 250, groundYAt(terrain, 250));
    const events: SimEvent[] = [];
    moveMech(terrain, m, c, 1, 150, GRAVITY, events);

    const ev = events.find((e) => e.t === 'MoveBlocked');
    expect(ev, 'walking into a cliff produced no feedback at all').toBeDefined();
    expect(ev && ev.t === 'MoveBlocked' && ev.reason).toBe('wall');
  });

  it('reports running out of charge', () => {
    const terrain = flatGround();
    const c = chassis({ moveBudget: 10 });
    const m = mech(c, 100, SURFACE);
    const events: SimEvent[] = [];
    moveMech(terrain, m, c, 1, 200, GRAVITY, events);
    const ev = events.find((e) => e.t === 'MoveBlocked');
    expect(ev && ev.t === 'MoveBlocked' && ev.reason).toBe('charge');
  });

  it('stays quiet when the whole walk succeeded', () => {
    const terrain = flatGround();
    const c = chassis({ moveBudget: 200 });
    const m = mech(c, 100, SURFACE);
    const events: SimEvent[] = [];
    moveMech(terrain, m, c, 1, 30, GRAVITY, events);
    expect(events.some((e) => e.t === 'MoveBlocked')).toBe(false);
  });
});

describe('jump jets', () => {
  const scout = () => chassis({ maxSlopeDegrees: 45, jumpPower: 260, moveBudget: 100 });

  it('moves the mech horizontally, not just up and back down', () => {
    const terrain = flatGround();
    const c = scout();
    const m = mech(c, 100, SURFACE, { facing: 1 });
    const before = Math.round(m.x / fromInt(1));
    expect(jumpMech(terrain, m, c, GRAVITY)).toBe(true);
    const after = Math.round(m.x / fromInt(1));
    expect(after, 'a jump that lands on the same column cannot clear anything').toBeGreaterThan(
      before,
    );
  });

  it('does not injure the mech that used it', () => {
    const terrain = flatGround();
    const c = scout();
    const m = mech(c, 100, SURFACE);
    const events: SimEvent[] = [];
    jumpMech(terrain, m, c, GRAVITY, events);
    expect(m.sections.legs.destroyed, 'jumping destroyed its own legs').toBe(false);
    expect(m.sections.legs.hp).toBe(m.sections.legs.maxHp);
  });

  it('can be used more than once in a match', () => {
    const terrain = flatGround();
    const c = scout();
    const m = mech(c, 100, SURFACE);
    expect(jumpMech(terrain, m, c, GRAVITY)).toBe(true);
    m.moveRemaining = c.moveBudget;
    expect(jumpMech(terrain, m, c, GRAVITY)).toBe(true);
  });

  it('always ends grounded, even in low gravity', () => {
    // orbital_platform runs at 0.018. A jump there used to exhaust
    // MAX_SETTLE_TICKS mid-flight and leave the mech thousands of pixels above
    // the map, still airborne three turns later.
    const terrain = flatGround();
    const c = scout();
    const m = mech(c, 100, SURFACE);
    jumpMech(terrain, m, c, fromFloat(0.018));
    expect(m.grounded).toBe(true);
    expect(Math.round(m.y / fromInt(1))).toBeGreaterThan(0);
  });

  it('costs JUMP_COST and refuses when the bar is short', () => {
    const terrain = flatGround();
    const c = scout();
    const m = mech(c, 100, SURFACE, { moveRemaining: JUMP_COST - 1 });
    expect(jumpMech(terrain, m, c, GRAVITY)).toBe(false);
    m.moveRemaining = JUMP_COST;
    expect(jumpMech(terrain, m, c, GRAVITY)).toBe(true);
    expect(m.moveRemaining).toBe(0);
  });
});

describe('falling', () => {
  it('hurts to walk off a tall cliff', () => {
    // Left half high, right half low: a 120px drop.
    const rle: RleTerrain = { width: W, height: H, runs: [] };
    const t = terrainFromRle({ width: W, height: H, runs: [Material.Air, W * H] });
    for (let x = 0; x < W; x++) {
      const top = x < W / 2 ? 120 : 240;
      for (let y = top; y < H - 1; y++) t.solid[y * W + x] = Material.Dirt;
      t.solid[(H - 1) * W + x] = Material.Bedrock;
    }
    void rle;
    // rebuild via a fresh construction path
    const terrain = terrainFromRle({ width: W, height: H, runs: encode(t) });

    const c = chassis({ moveBudget: 60 });
    const m = mech(c, W / 2 - 10, 120);
    const events: SimEvent[] = [];
    moveMech(terrain, m, c, 1, 40, GRAVITY, events);

    expect(Math.round(m.y / fromInt(1))).toBe(240);
    expect(
      events.some((e) => e.t === 'MechLanded'),
      'a 120px drop produced no landing at all',
    ).toBe(true);
    expect(m.sections.legs.hp, 'a 120px drop was completely free').toBeLessThan(
      m.sections.legs.maxHp,
    );
  });

  it('does not hurt to walk down a gentle slope', () => {
    const t = terrainFromRle({ width: W, height: H, runs: [Material.Air, W * H] });
    for (let x = 0; x < W; x++) {
      const top = 180 + Math.floor(x / 8);
      for (let y = top; y < H - 1; y++) t.solid[y * W + x] = Material.Dirt;
      t.solid[(H - 1) * W + x] = Material.Bedrock;
    }
    const terrain = terrainFromRle({ width: W, height: H, runs: encode(t) });

    const c = chassis({ moveBudget: 200 });
    const m = mech(c, 50, groundYAt(terrain, 50));
    const events: SimEvent[] = [];
    moveMech(terrain, m, c, 1, 150, GRAVITY, events);

    expect(m.sections.legs.hp).toBe(m.sections.legs.maxHp);
    expect(events.some((e) => e.t === 'MechLanded')).toBe(false);
  });
});

describe('movement cost accounting', () => {
  it('charges more per tick on destroyed legs and in critical heat', () => {
    const c = chassis();
    const base = mech(c, 100, SURFACE);
    expect(moveCostPerTick(base)).toBe(1);

    const hot = mech(c, 100, SURFACE, { heat: 90 });
    expect(moveCostPerTick(hot)).toBe(1.5);

    const lame = mech(c, 100, SURFACE);
    lame.sections.legs.destroyed = true;
    expect(moveCostPerTick(lame)).toBe(2);
  });

  it('caps slope at LEGS_DESTROYED_MAX_SLOPE_DEG once legs are gone', () => {
    const c = chassis({ maxSlopeDegrees: 45 });
    const m = mech(c, 100, SURFACE);
    expect(maxSlopeFor(m, c)).toBe(45);
    m.sections.legs.destroyed = true;
    expect(maxSlopeFor(m, c)).toBe(30);
  });
});

describe('settleMech', () => {
  it('drops a mech left floating over a fresh crater', () => {
    const terrain = flatGround();
    const c = chassis();
    const m = mech(c, W / 2, SURFACE);
    deformCircle(terrain, W / 2, SURFACE + 30, 60, 1);
    settleMech(terrain, m, c, GRAVITY, true);
    expect(m.grounded).toBe(true);
    expect(Math.round(m.y / fromInt(1))).toBe(groundYAt(terrain, W / 2));
  });
});

// ---------------------------------------------------------------------------

/** Re-encode a hand-painted terrain so it goes through the normal build path. */
function encode(t: TerrainState): number[] {
  const runs: number[] = [];
  let cur = t.solid[0];
  let len = 1;
  for (let i = 1; i < t.width * t.height; i++) {
    if (t.solid[i] === cur) {
      len++;
    } else {
      runs.push(cur, len);
      cur = t.solid[i];
      len = 1;
    }
  }
  runs.push(cur, len);
  return runs;
}

// Keep the unused-import checker honest about the material helper.
void materialAt;
void toFloat;
