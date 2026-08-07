/**
 * Mech construction, placement, settling, movement, hit location, damage,
 * and heat.
 *
 * GEOMETRY CONVENTION (used by every other module):
 *   mech.x is the CENTRE of the collision box.
 *   mech.y is the mech's FEET, i.e. the bottom edge of the box.
 *   The box therefore spans [x - w/2, x + w/2] x [y - h, y].
 *   Screen space: +y is DOWN, so a smaller y is higher up.
 */

import {
  ARMOR_RATIOS,
  HEAT_BANDS,
  HEAT_WOBBLE_DEG,
  LIMB_OVERKILL_BLEED,
  OVERLOAD,
  TICKS_PER_SECOND,
} from '../types.js';
import type {
  ChassisDef,
  ContentBundle,
  Fixed,
  MapDef,
  MatchSetup,
  MechSection,
  MechState,
  MoveBlockReason,
  RngState,
  SimEvent,
  TerrainState,
} from '../types.js';
import {
  CRITICAL_HEAT_MOVE_COST_MULT,
  FALL_DAMAGE_DROP_PIXELS,
  FALL_DAMAGE_PER_PIXEL,
  JUMP_COST,
  JUMP_FORWARD_SCALE,
  JUMP_IMPULSE_SCALE,
  LEGS_DESTROYED_MAX_SLOPE_DEG,
  LEGS_DESTROYED_MOVE_COST_MULT,
  MAX_FALL_SPEED,
  MAX_SETTLE_TICKS,
  MOVE_COST_PER_TICK,
  MOVE_PIXELS_PER_TICK,
  SCRAMBLE_COST_MULT,
} from '../constants.js';
import { FIXED_ONE, atan2, fromFloat, fromInt, toFloat } from '../fixed/index.js';
import { groundYAt } from '../terrain/index.js';
import { shuffle } from '../rng/index.js';

/** Horizontal probe used when deciding whether a slope is climbable. */
export const SLOPE_PROBE_PIXELS = 4;
/** Rise the mech takes in stride, at normal charge cost. */
export const MAX_STEP_UP_PIXELS = 4;
/** Rise the mech can haul itself over at {@link LEDGE_COST_MULT}. Above this is a wall. */
export const LEDGE_CLIMB_PIXELS = 14;
/** Charge multiplier for a ledge pull-up. */
export const LEDGE_COST_MULT = 4;
/** Drop the mech steps down onto; anything deeper is walked off and fallen. */
export const MAX_STEP_DOWN_PIXELS = 4;

export type HeatBand = 'nominal' | 'elevated' | 'critical' | 'overload';

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export function chassisOf(mech: MechState, content: ContentBundle): ChassisDef {
  const c = content.chassis[mech.chassisId];
  if (!c) throw new Error(`unknown chassis: ${mech.chassisId}`);
  return c;
}

/** Collision box in whole pixels. */
export function mechBox(mech: MechState, chassis: ChassisDef): Box {
  const cx = Math.round(mech.x / FIXED_ONE);
  const by = Math.round(mech.y / FIXED_ONE);
  const halfW = Math.floor(chassis.width / 2);
  return {
    left: cx - halfW,
    right: cx + (chassis.width - halfW - 1),
    top: by - chassis.height,
    bottom: by,
  };
}

/** Per-section boxes, top to bottom: arms, torso, legs. */
export function sectionBoxes(
  mech: MechState,
  chassis: ChassisDef,
): { section: MechSection; box: Box }[] {
  const b = mechBox(mech, chassis);
  const h = chassis.height;
  const third = h / 3;
  const t1 = b.top + Math.round(third);
  const t2 = b.top + Math.round(2 * third);
  return [
    { section: 'arms', box: { left: b.left, right: b.right, top: b.top, bottom: t1 } },
    { section: 'torso', box: { left: b.left, right: b.right, top: t1, bottom: t2 } },
    { section: 'legs', box: { left: b.left, right: b.right, top: t2, bottom: b.bottom } },
  ];
}

/**
 * Hit location from an impact point. The mech silhouette is split into equal
 * vertical thirds (GDD 4.4); anything above the box counts as arms and
 * anything below counts as legs.
 */
export function sectionAtPoint(mech: MechState, chassis: ChassisDef, py: number): MechSection {
  const b = mechBox(mech, chassis);
  const h = chassis.height;
  if (h <= 0) return 'torso';
  const rel = py - b.top;
  if (rel < h / 3) return 'arms';
  if (rel < (2 * h) / 3) return 'torso';
  return 'legs';
}

export function pointInBox(box: Box, x: number, y: number): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/** Squared distance from a point to the nearest point of a box, in pixels^2. */
export function distanceSqToBox(box: Box, x: number, y: number): number {
  const dx = x < box.left ? box.left - x : x > box.right ? x - box.right : 0;
  const dy = y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0;
  return dx * dx + dy * dy;
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

function makeSections(chassis: ChassisDef): MechState['sections'] {
  const mk = (ratio: number) => {
    const hp = Math.round(chassis.armor * ratio);
    return { hp, maxHp: hp, destroyed: false };
  };
  return {
    legs: mk(ARMOR_RATIOS.legs),
    torso: mk(ARMOR_RATIOS.torso),
    arms: mk(ARMOR_RATIOS.arms),
  };
}

function initialAmmo(mech: Pick<MechState, 'loadout'>, content: ContentBundle): number[] {
  return mech.loadout.hardpoints.map((wid) => {
    if (wid === null) return 0;
    const w = content.weapons[wid];
    return w ? w.ammo : 0;
  });
}

/**
 * Build every mech for a match and place it on the terrain.
 * Spawn points are shuffled with the match RNG, so the same seed always yields
 * the same placement. Returns the advanced RNG state.
 */
export function createMechs(
  setup: MatchSetup,
  content: ContentBundle,
  map: MapDef,
  terrain: TerrainState,
  rng: RngState,
  gravity: Fixed,
): { mechs: MechState[]; rng: RngState } {
  const spawnXs = map.spawnPoints.map((p) => p.x);
  const sh = shuffle(rng, spawnXs);
  const order = sh.value;
  let st = sh.state;

  const mechs: MechState[] = setup.participants.map((p, i) => {
    const chassis = content.chassis[p.loadout.chassisId];
    if (!chassis) throw new Error(`unknown chassis: ${p.loadout.chassisId}`);
    const spawnX = order.length > 0 ? order[i % order.length] : Math.round(map.width / 2);
    const half = Math.floor(chassis.width / 2);
    const clampedX = Math.min(Math.max(spawnX, half), map.width - half - 1);
    const gy = groundYAt(terrain, clampedX);

    const mech: MechState = {
      id: i,
      team: p.team,
      name: p.name,
      aiTier: p.aiTier,
      chassisId: p.loadout.chassisId,
      loadout: { chassisId: p.loadout.chassisId, hardpoints: p.loadout.hardpoints.slice() },

      x: fromInt(clampedX),
      y: fromInt(Math.min(gy, map.height)),
      vx: 0 as Fixed,
      vy: 0 as Fixed,
      facing: clampedX < map.width / 2 ? 1 : -1,
      grounded: false,

      sections: makeSections(chassis),
      alive: true,

      heat: 0,
      shutdown: false,
      shutdownTurns: 0,

      moveRemaining: chassis.moveBudget,
      ammo: initialAmmo({ loadout: p.loadout }, content),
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
    settleMech(terrain, mech, chassis, gravity, false);
    return mech;
  });

  return { mechs, rng: st };
}

export function cloneMech(m: MechState): MechState {
  return {
    ...m,
    loadout: { chassisId: m.loadout.chassisId, hardpoints: m.loadout.hardpoints.slice() },
    sections: {
      legs: { ...m.sections.legs },
      torso: { ...m.sections.torso },
      arms: { ...m.sections.arms },
    },
    ammo: m.ammo.slice(),
    stats: { ...m.stats },
  };
}

// ---------------------------------------------------------------------------
// Settling / gravity
// ---------------------------------------------------------------------------

export interface SettleResult {
  fell: boolean;
  /** Impact speed in pixels/second at the moment of landing. */
  impactSpeed: number;
  fallDamage: number;
}

/**
 * Integrate the mech under gravity until it rests on terrain.
 * Returns the fall damage the caller should apply (already computed against
 * FALL_DAMAGE_THRESHOLD); `applyFallDamage` controls whether it is dealt here.
 */
export function settleMech(
  terrain: TerrainState,
  mech: MechState,
  chassis: ChassisDef,
  gravity: Fixed,
  applyFallDamage: boolean,
  events?: SimEvent[],
  sourceId = -1,
): SettleResult {
  const result: SettleResult = { fell: false, impactSpeed: 0, fallDamage: 0 };
  if (!mech.alive) return result;

  const maxFall = fromInt(MAX_FALL_SPEED);
  const startY = mech.y;
  const half = Math.floor(chassis.width / 2);
  const minX = fromInt(half);
  const maxX = fromInt(Math.max(half, terrain.width - half - 1));
  let landed = false;

  for (let t = 0; t < MAX_SETTLE_TICKS; t++) {
    const cx = Math.round(mech.x / FIXED_ONE);
    const groundY = groundYAt(terrain, cx);
    const feetY = Math.round(mech.y / FIXED_ONE);

    if (feetY >= groundY && mech.vy >= 0) {
      // Resting (or has just landed).
      mech.y = fromInt(groundY);
      const wasFalling = mech.vy > 0;
      result.impactSpeed = toFloat(mech.vy) * TICKS_PER_SECOND;
      mech.vy = 0 as Fixed;
      mech.vx = 0 as Fixed;
      mech.grounded = true;
      landed = true;
      if (wasFalling && t > 0) result.fell = true;
      break;
    }

    mech.grounded = false;
    mech.vy = Math.min(mech.vy + gravity, maxFall) as Fixed;
    const nextY = mech.y + mech.vy;
    // Do not tunnel past the ground within one tick.
    const gy = fromInt(groundY);
    mech.y = (nextY > gy && mech.vy > 0 ? gy : nextY) as Fixed;
    // Horizontal carry (jump jets). Clamp so an arc can never leave the map.
    const nextX = mech.x + mech.vx;
    mech.x = (nextX < minX ? minX : nextX > maxX ? maxX : nextX) as Fixed;
  }

  if (!landed) {
    /**
     * MAX_SETTLE_TICKS is an anti-hang guard, not an outcome. On a low-gravity
     * map a jump arc is longer than the budget, and bailing out mid-flight used
     * to leave the mech thousands of pixels above the world, un-grounded, for
     * several turns. Whatever happened, a settle always ends with the mech
     * standing on terrain.
     */
    mech.y = fromInt(groundYAt(terrain, Math.round(mech.x / FIXED_ONE)));
    mech.vy = 0 as Fixed;
    mech.vx = 0 as Fixed;
    mech.grounded = true;
    result.fell = mech.y > startY;
  }

  /**
   * Fall damage is charged on NET DESCENT, not on impact speed.
   *
   * Impact speed punished a mech for its own jump: a jet burn that returned to
   * the exact height it left from still landed at terminal-ish speed and cost
   * the Scout its legs (198 damage against 24 leg HP) — the chassis's signature
   * ability was a single-use self-destruct. Net descent is also gravity
   * independent, so a given drop reads the same on every map instead of being
   * harmless on the orbital platform and lethal in the foundry.
   */
  const dropPixels = Math.round((mech.y - startY) / FIXED_ONE);
  if (result.fell && dropPixels > FALL_DAMAGE_DROP_PIXELS) {
    result.fallDamage = Math.round((dropPixels - FALL_DAMAGE_DROP_PIXELS) * FALL_DAMAGE_PER_PIXEL);
  } else {
    result.fell = result.fell && dropPixels > 0;
  }

  if (result.fell) {
    if (events) events.push({ t: 'MechLanded', mechId: mech.id, fallDamage: result.fallDamage });
    if (applyFallDamage && result.fallDamage > 0) {
      applyDamage(mech, 'legs', result.fallDamage, false, sourceId, events);
    }
  } else if (mech.y !== startY && events) {
    events.push({
      t: 'MechMoved',
      mechId: mech.id,
      x: Math.round(mech.x / FIXED_ONE),
      y: Math.round(mech.y / FIXED_ONE),
      grounded: mech.grounded,
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------

export function heatBand(heat: number): HeatBand {
  if (heat >= HEAT_BANDS.overload) return 'overload';
  if (heat >= HEAT_BANDS.critical) return 'critical';
  if (heat >= HEAT_BANDS.elevated) return 'elevated';
  return 'nominal';
}

/** Max aim deviation in degrees for the mech's current heat band. */
export function heatWobbleDegrees(heat: number): number {
  const band = heatBand(heat);
  if (band === 'critical' || band === 'overload') return HEAT_WOBBLE_DEG.critical;
  if (band === 'elevated') return HEAT_WOBBLE_DEG.elevated;
  return HEAT_WOBBLE_DEG.nominal;
}

export function moveCostPerTick(mech: MechState): number {
  let cost = MOVE_COST_PER_TICK;
  if (heatBand(mech.heat) === 'critical' || heatBand(mech.heat) === 'overload') {
    cost *= CRITICAL_HEAT_MOVE_COST_MULT;
  }
  if (mech.sections.legs.destroyed) cost *= LEGS_DESTROYED_MOVE_COST_MULT;
  return cost;
}

export function maxSlopeFor(mech: MechState, chassis: ChassisDef): number {
  return mech.sections.legs.destroyed
    ? Math.min(chassis.maxSlopeDegrees, LEGS_DESTROYED_MAX_SLOPE_DEG)
    : chassis.maxSlopeDegrees;
}

/**
 * Walk `ticks` ticks in `dir`, consuming actuator charge. Stops early on a
 * wall, an unclimbable slope, the map edge, or an empty charge bar.
 * Returns the number of pixels actually travelled.
 */
export function moveMech(
  terrain: TerrainState,
  mech: MechState,
  chassis: ChassisDef,
  dir: -1 | 1,
  ticks: number,
  gravity: Fixed,
  events?: SimEvent[],
): number {
  if (!mech.alive || mech.deployed || ticks <= 0) return 0;
  const cost = moveCostPerTick(mech);
  const maxSlope = maxSlopeFor(mech, chassis);
  const half = Math.floor(chassis.width / 2);
  const minX = half;
  const maxX = terrain.width - half - 1;
  let moved = 0;
  let blocked: MoveBlockReason | null = null;

  mech.facing = dir;

  for (let t = 0; t < ticks; t++) {
    const curX = Math.round(mech.x / FIXED_ONE);
    const nextX = curX + dir * MOVE_PIXELS_PER_TICK;
    if (nextX < minX || nextX > maxX) {
      blocked = 'edge';
      break;
    }

    const groundCur = groundYAt(terrain, curX);
    const groundNext = groundYAt(terrain, nextX);
    const rise = groundCur - groundNext; // >0 means uphill

    if (rise > LEDGE_CLIMB_PIXELS) {
      blocked = 'wall';
      break;
    }

    let stepCost = cost;

    /**
     * Ledge pull-up. A carved circle always ends in a near-vertical lip — the
     * crater floor is a circular arc, so its gradient runs away to infinity at
     * the rim — and in rock or concrete nothing settles to soften it. With a
     * flat 4px step limit, every mech that fell into a rock crater stopped a
     * few pixels short of the top and stayed there for the rest of the match.
     * A mech tens of pixels tall can haul itself over a ledge this size; what it
     * cannot do is climb a cliff, which is what the wall rule above still says.
     */
    if (rise > MAX_STEP_UP_PIXELS) stepCost = cost * LEDGE_COST_MULT;

    // A grade steeper than the chassis rating is climbable, at a price.
    if (rise > 0 && stepCost === cost) {
      const probeX = Math.min(Math.max(curX + dir * SLOPE_PROBE_PIXELS, 0), terrain.width - 1);
      const probeRise = groundCur - groundYAt(terrain, probeX);
      const run = Math.abs(probeX - curX) || 1;
      const slopeDeg =
        toFloat(atan2(fromInt(Math.max(probeRise, rise)), fromInt(run))) as number;
      if (slopeDeg > maxSlope) stepCost = cost * SCRAMBLE_COST_MULT;
    }

    if (mech.moveRemaining < stepCost) {
      blocked = 'charge';
      break;
    }

    const drop = -rise; // >0 means the next column is lower
    if (drop > MAX_STEP_DOWN_PIXELS) {
      /**
       * Walk off the edge rather than teleporting down it. Snapping `y` to the
       * new ground made a fall of any height free — the mech arrived already
       * standing, so `settleMech` saw `vy === 0` and never registered a landing.
       * Stepping out over the drop lets gravity do the rest.
       */
      mech.x = fromInt(nextX);
      mech.moveRemaining -= stepCost;
      mech.grounded = false;
      moved++;
      blocked = null;
      break;
    }

    mech.x = fromInt(nextX);
    mech.y = fromInt(groundNext);
    mech.moveRemaining -= stepCost;
    moved++;
  }

  if (moved > 0) {
    mech.moveRemaining = Math.round(Math.max(0, mech.moveRemaining) * 1000) / 1000;
    settleMech(terrain, mech, chassis, gravity, true, events, mech.id);
    if (events) {
      events.push({
        t: 'MechMoved',
        mechId: mech.id,
        x: Math.round(mech.x / FIXED_ONE),
        y: Math.round(mech.y / FIXED_ONE),
        grounded: mech.grounded,
      });
    }
  }

  /**
   * Say so when the walk stopped short. `moveMech` used to return silently, so
   * a mech pinned in a crater produced no event at all: the player watched the
   * move bar drain, the mech travel a few pixels, and nothing explain why. The
   * client turns this into a toast.
   */
  if (blocked && moved < ticks && events) {
    events.push({ t: 'MoveBlocked', mechId: mech.id, reason: blocked, movedPixels: moved });
  }
  return moved;
}

/** Fire the jump jets. Returns true if the burn happened. */
export function jumpMech(
  terrain: TerrainState,
  mech: MechState,
  chassis: ChassisDef,
  gravity: Fixed,
  events?: SimEvent[],
): boolean {
  if (!mech.alive || mech.deployed) return false;
  if (chassis.jumpPower <= 0) return false;
  if (mech.sections.legs.destroyed) return false; // GDD 4.4
  if (mech.moveRemaining < JUMP_COST) return false;

  mech.moveRemaining -= JUMP_COST;
  mech.vy = fromFloat(-chassis.jumpPower * JUMP_IMPULSE_SCALE);
  /**
   * Jets throw the mech forward, not just up. A purely vertical burn landed on
   * the exact column it left from, so it could not clear a crater rim, a wall,
   * or anything else — the Scout's headline ability moved it zero pixels.
   */
  mech.vx = fromFloat(chassis.jumpPower * JUMP_FORWARD_SCALE * mech.facing);
  mech.grounded = false;
  settleMech(terrain, mech, chassis, gravity, true, events, mech.id);
  if (events) {
    events.push({
      t: 'MechMoved',
      mechId: mech.id,
      x: Math.round(mech.x / FIXED_ONE),
      y: Math.round(mech.y / FIXED_ONE),
      grounded: mech.grounded,
    });
  }
  return true;
}

// ---------------------------------------------------------------------------
// Damage
// ---------------------------------------------------------------------------

export interface DamageResult {
  dealt: number;
  absorbed: number;
  killed: boolean;
}

/**
 * Apply damage to one section.
 *
 * Order of operations: shield pool absorbs first, then the section takes what
 * it can hold; anything past a limb's remaining integrity bleeds into the core
 * at LIMB_OVERKILL_BLEED. Torso damage never bleeds anywhere — destroying it
 * destroys the mech.
 */
export function applyDamage(
  mech: MechState,
  section: MechSection,
  amount: number,
  wasDirect: boolean,
  sourceId: number,
  events?: SimEvent[],
): DamageResult {
  const res: DamageResult = { dealt: 0, absorbed: 0, killed: false };
  if (!mech.alive || amount <= 0) return res;

  let remaining = amount;

  if (mech.shield > 0) {
    const absorbed = Math.min(mech.shield, remaining);
    mech.shield -= absorbed;
    remaining -= absorbed;
    res.absorbed = absorbed;
    if (events && absorbed > 0) {
      events.push({ t: 'ShieldAbsorbed', mechId: mech.id, amount: absorbed });
    }
  }
  if (remaining <= 0) return res;

  const sec = mech.sections[section];

  if (section === 'torso') {
    const applied = Math.min(sec.hp, remaining);
    sec.hp -= applied;
    res.dealt += applied;
    if (events && applied > 0) {
      events.push({
        t: 'DamageDealt',
        mechId: mech.id,
        section: 'torso',
        amount: applied,
        wasDirect,
        sourceId,
      });
    }
    if (sec.hp <= 0 && !sec.destroyed) {
      sec.hp = 0;
      sec.destroyed = true;
      mech.alive = false;
      res.killed = true;
      if (events) {
        events.push({ t: 'ComponentDestroyed', mechId: mech.id, section: 'torso' });
        events.push({ t: 'MechDestroyed', mechId: mech.id, byMechId: sourceId });
      }
    }
    mech.stats.damageTaken += res.dealt;
    return res;
  }

  // Limb
  const applied = Math.min(sec.hp, remaining);
  const overkill = remaining - applied;
  sec.hp -= applied;
  res.dealt += applied;
  if (events && applied > 0) {
    events.push({
      t: 'DamageDealt',
      mechId: mech.id,
      section,
      amount: applied,
      wasDirect,
      sourceId,
    });
  }
  if (sec.hp <= 0 && !sec.destroyed) {
    sec.hp = 0;
    sec.destroyed = true;
    if (events) events.push({ t: 'ComponentDestroyed', mechId: mech.id, section });
  }

  if (overkill > 0) {
    const bleed = Math.round(overkill * LIMB_OVERKILL_BLEED);
    if (bleed > 0) {
      const torso = mech.sections.torso;
      const tApplied = Math.min(torso.hp, bleed);
      torso.hp -= tApplied;
      res.dealt += tApplied;
      if (events && tApplied > 0) {
        events.push({
          t: 'DamageDealt',
          mechId: mech.id,
          section: 'torso',
          amount: tApplied,
          wasDirect: false,
          sourceId,
        });
      }
      if (torso.hp <= 0 && !torso.destroyed) {
        torso.hp = 0;
        torso.destroyed = true;
        mech.alive = false;
        res.killed = true;
        if (events) {
          events.push({ t: 'ComponentDestroyed', mechId: mech.id, section: 'torso' });
          events.push({ t: 'MechDestroyed', mechId: mech.id, byMechId: sourceId });
        }
      }
    }
  }

  mech.stats.damageTaken += res.dealt;
  return res;
}

export function healMech(mech: MechState, amount: number, events?: SimEvent[]): number {
  if (!mech.alive || amount <= 0) return 0;
  let pool = amount;
  let healed = 0;
  const order: MechSection[] = ['torso', 'legs', 'arms'];
  for (const s of order) {
    const sec = mech.sections[s];
    if (sec.destroyed) continue;
    const room = sec.maxHp - sec.hp;
    if (room <= 0) continue;
    const give = Math.min(room, pool);
    sec.hp += give;
    pool -= give;
    healed += give;
    if (pool <= 0) break;
  }
  if (healed > 0 && events) events.push({ t: 'Healed', mechId: mech.id, amount: healed });
  return healed;
}

// ---------------------------------------------------------------------------
// Heat
// ---------------------------------------------------------------------------

/**
 * Add heat, emitting HeatChanged and, if the bar tops out, the full overload
 * penalty from OVERLOAD (core damage, vent, skipped turn).
 */
export function addHeat(
  mech: MechState,
  amount: number,
  sourceId: number,
  events?: SimEvent[],
): void {
  if (!mech.alive || amount === 0) return;
  const from = mech.heat;
  let to = from + amount;
  if (to < 0) to = 0;
  if (to > HEAT_BANDS.overload) to = HEAT_BANDS.overload;
  if (to === from) return;
  mech.heat = to;
  if (events) events.push({ t: 'HeatChanged', mechId: mech.id, from, to });

  if (to >= HEAT_BANDS.overload) {
    mech.stats.overloads++;
    if (events) events.push({ t: 'Overload', mechId: mech.id });
    const coreDamage = Math.round(mech.sections.torso.maxHp * OVERLOAD.coreDamagePercent);
    const beforeVent = mech.heat;
    mech.heat = OVERLOAD.ventTo;
    if (events) {
      events.push({ t: 'HeatChanged', mechId: mech.id, from: beforeVent, to: mech.heat });
    }
    mech.shutdown = true;
    mech.shutdownTurns = OVERLOAD.skipTurns;
    // Overload core damage bypasses shields — it is internal.
    const torso = mech.sections.torso;
    const applied = Math.min(torso.hp, coreDamage);
    torso.hp -= applied;
    mech.stats.damageTaken += applied;
    if (events && applied > 0) {
      events.push({
        t: 'DamageDealt',
        mechId: mech.id,
        section: 'torso',
        amount: applied,
        wasDirect: false,
        sourceId,
      });
    }
    if (torso.hp <= 0 && !torso.destroyed) {
      torso.hp = 0;
      torso.destroyed = true;
      mech.alive = false;
      if (events) {
        events.push({ t: 'ComponentDestroyed', mechId: mech.id, section: 'torso' });
        events.push({ t: 'MechDestroyed', mechId: mech.id, byMechId: sourceId });
      }
    }
  }
}

/** Turn-start heat dissipation by the chassis heatsink rating. */
export function dissipateHeat(
  mech: MechState,
  chassis: ChassisDef,
  events?: SimEvent[],
): void {
  if (mech.heat <= 0) return;
  const from = mech.heat;
  const to = Math.max(0, from - chassis.heatsink);
  if (to === from) return;
  mech.heat = to;
  if (events) events.push({ t: 'HeatChanged', mechId: mech.id, from, to });
}

/** True if the mech has at least one usable hardpoint left. */
export function hasUsableHardpoint(mech: MechState): boolean {
  if (mech.sections.arms.destroyed) return false;
  for (let i = 0; i < mech.loadout.hardpoints.length; i++) {
    if (mech.loadout.hardpoints[i] === null) continue;
    if (mech.ammo[i] !== 0) return true;
  }
  return false;
}
