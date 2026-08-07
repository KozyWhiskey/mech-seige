/**
 * Projectile spawning, fixed-timestep integration, collision, detonation,
 * damage falloff and utility effects.
 *
 * The integrator is semi-implicit Euler at a fixed 60 Hz dt of exactly one
 * tick, so `dt` never appears as a term: velocities are already
 * pixels-per-tick and accelerations are pixels-per-tick-squared.
 */

import { MAX_PROJECTILE_AGE_TICKS } from '../types.js';
import type {
  ChassisDef,
  ContentBundle,
  Fixed,
  MatchState,
  MechSection,
  MechState,
  ProjectileState,
  SimEvent,
  WeaponDef,
} from '../types.js';
import {
  FRIENDLY_FIRE_MULTIPLIER,
  MUZZLE_OFFSET_PIXELS,
  POWER_TO_VELOCITY,
  WIND_ACCEL_SCALE,
} from '../constants.js';
import {
  FIXED_ONE,
  clampInt32,
  cos,
  fromFloat,
  fromInt,
  hypot,
  isqrt,
  sin,
  toFloat,
} from '../fixed/index.js';

/**
 * Convert a squared pixel distance into a distance, to 1/256 px, without
 * touching `Math.sqrt` (which is implementation-defined and would break
 * determinism).
 */
export function distanceFromSq(d2: number): number {
  if (d2 <= 0) return 0;
  return isqrt(d2 * 65536) / 256;
}
import { nextFixed01 } from '../rng/index.js';
import { addRect, deformCircle, isSolid, raycastTerrain } from '../terrain/index.js';
import {
  addHeat,
  applyDamage,
  chassisOf,
  distanceSqToBox,
  healMech,
  heatWobbleDegrees,
  mechBox,
  sectionBoxes,
  settleMech,
} from '../entities/index.js';

// ---------------------------------------------------------------------------
// Spawning
// ---------------------------------------------------------------------------

export interface FireOptions {
  /** Suppress the RNG-driven heat wobble (used by the AI's noiseless solver). */
  noWobble?: boolean;
}

/**
 * Convert a player's (angleDeg, power) into projectile velocities and push the
 * resulting projectiles onto the state. Mutates `state.rng` for the heat
 * wobble and sub-projectile spread.
 */
export function spawnProjectiles(
  state: MatchState,
  mech: MechState,
  chassis: ChassisDef,
  weapon: WeaponDef,
  angleDeg: number,
  power: number,
  events: SimEvent[],
  opts: FireOptions = {},
): ProjectileState[] {
  const out: ProjectileState[] = [];

  // Heat wobble: the true angle deviates from the input by up to the band's
  // allowance, drawn from the match RNG.
  let aim = angleDeg;
  const wobbleMax = opts.noWobble ? 0 : heatWobbleDegrees(mech.heat);
  if (wobbleMax > 0) {
    const r = nextFixed01(state.rng);
    state.rng = r.state;
    aim += (toFloat(r.value) * 2 - 1) * wobbleMax;
  }

  const count = Math.max(1, Math.round(weapon.projectiles));
  const spread = weapon.spreadDegrees;
  const speed = power * POWER_TO_VELOCITY * weapon.velocityScale;

  const box = mechBox(mech, chassis);
  const originX = fromInt(Math.round((box.left + box.right) / 2));
  const originY = fromInt(Math.round((box.top + box.bottom) / 2));

  for (let i = 0; i < count; i++) {
    let a = aim;
    if (count > 1 && spread !== 0) {
      // Evenly distribute across the cone, centred on the aim line.
      a += -spread / 2 + (spread * i) / (count - 1);
    }
    const af = fromFloat(a);
    const c = cos(af);
    const s = sin(af);
    const spd = fromFloat(speed);
    // Screen space: +y is down, so an upward shot has negative vy.
    const vx = clampInt32(Math.round((c * spd) / FIXED_ONE)) as Fixed;
    const vy = clampInt32(-Math.round((s * spd) / FIXED_ONE)) as Fixed;

    const px = clampInt32(originX + Math.round((c * MUZZLE_OFFSET_PIXELS) )) as Fixed;
    const py = clampInt32(originY - Math.round((s * MUZZLE_OFFSET_PIXELS) )) as Fixed;

    const p: ProjectileState = {
      id: state.nextProjectileId++,
      ownerId: mech.id,
      weaponId: weapon.id,
      x: px,
      y: py,
      vx,
      vy,
      age: 0,
      pierceLeft: weapon.terrainPiercePixels,
    };
    state.projectiles.push(p);
    out.push(p);
    events.push({
      t: 'ProjectileSpawned',
      id: p.id,
      ownerId: p.ownerId,
      weaponId: p.weaponId,
      x: Math.round(p.x / FIXED_ONE),
      y: Math.round(p.y / FIXED_ONE),
      vx: toFloat(p.vx),
      vy: toFloat(p.vy),
    });
  }

  mech.facing = angleDeg >= -90 && angleDeg <= 90 ? 1 : -1;
  return out;
}

// ---------------------------------------------------------------------------
// Collision
// ---------------------------------------------------------------------------

export interface MechHit {
  mechId: number;
  section: MechSection;
  x: Fixed;
  y: Fixed;
  /** Pixels travelled from the segment start. */
  distance: number;
}

/**
 * Swept AABB-per-section test against every living mech except the owner.
 * Sampled at 1px, matching the terrain sweep, so a projectile can never
 * tunnel through a mech.
 */
export function sweepMechs(
  state: MatchState,
  content: ContentBundle,
  ownerId: number,
  x0: Fixed,
  y0: Fixed,
  x1: Fixed,
  y1: Fixed,
): MechHit | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = hypot(Math.abs(dx) as Fixed, Math.abs(dy) as Fixed);
  const steps = Math.max(1, Math.ceil(len / FIXED_ONE));

  for (let s = 0; s <= steps; s++) {
    const px = x0 + Math.round((dx * s) / steps);
    const py = y0 + Math.round((dy * s) / steps);
    const ix = Math.round(px / FIXED_ONE);
    const iy = Math.round(py / FIXED_ONE);
    for (let m = 0; m < state.mechs.length; m++) {
      const mech = state.mechs[m];
      if (!mech.alive || mech.id === ownerId) continue;
      const chassis = chassisOf(mech, content);
      const box = mechBox(mech, chassis);
      if (ix < box.left || ix > box.right || iy < box.top || iy > box.bottom) continue;
      const boxes = sectionBoxes(mech, chassis);
      let section: MechSection = 'torso';
      for (const b of boxes) {
        if (iy >= b.box.top && iy <= b.box.bottom) {
          section = b.section;
          break;
        }
      }
      return {
        mechId: mech.id,
        section,
        x: px as Fixed,
        y: py as Fixed,
        distance: (s * len) / steps / FIXED_ONE,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Integration
// ---------------------------------------------------------------------------

function windAccelFor(state: MatchState, weapon: WeaponDef, owner: MechState | null): Fixed {
  if (weapon.windCoefficient === 0) return 0 as Fixed;
  // A deployed Siege chassis ignores wind entirely (GDD 5.1).
  if (owner && owner.deployed) return 0 as Fixed;
  const strength = toFloat(state.wind.strength) * state.wind.direction;
  return fromFloat(strength * WIND_ACCEL_SCALE * weapon.windCoefficient);
}

/**
 * Advance every live projectile by exactly one tick, resolving collisions and
 * detonations. Returns the number of projectiles still in flight.
 */
export function stepProjectiles(
  state: MatchState,
  content: ContentBundle,
  events: SimEvent[],
): number {
  const survivors: ProjectileState[] = [];

  for (let i = 0; i < state.projectiles.length; i++) {
    const p = state.projectiles[i];
    const weapon = content.weapons[p.weaponId];
    if (!weapon) {
      events.push({ t: 'ProjectileExpired', id: p.id });
      continue;
    }
    const owner = state.mechs[p.ownerId] ?? null;

    p.age++;
    if (p.age > MAX_PROJECTILE_AGE_TICKS) {
      events.push({ t: 'ProjectileExpired', id: p.id });
      continue;
    }

    // --- acceleration -----------------------------------------------------
    p.vy = clampInt32(p.vy + state.gravity) as Fixed;
    const wind = windAccelFor(state, weapon, owner);
    if (wind !== 0) p.vx = clampInt32(p.vx + wind) as Fixed;
    if (weapon.dragCoefficient > 0) {
      const k = fromFloat(weapon.dragCoefficient);
      p.vx = clampInt32(p.vx - Math.round((p.vx * k) / FIXED_ONE)) as Fixed;
      p.vy = clampInt32(p.vy - Math.round((p.vy * k) / FIXED_ONE)) as Fixed;
    }

    // --- sweep ------------------------------------------------------------
    const x0 = p.x;
    const y0 = p.y;
    const x1 = clampInt32(p.x + p.vx) as Fixed;
    const y1 = clampInt32(p.y + p.vy) as Fixed;

    const mechHit = sweepMechs(state, content, p.ownerId, x0, y0, x1, y1);
    const terrainHit = raycastTerrain(state.terrain, x0, y0, x1, y1);

    let resolved = false;

    if (mechHit && (!terrainHit.hit || mechHit.distance * FIXED_ONE <= terrainHit.distance)) {
      p.x = mechHit.x;
      p.y = mechHit.y;
      events.push({ t: 'ProjectileMoved', id: p.id, x: Math.round(p.x / FIXED_ONE), y: Math.round(p.y / FIXED_ONE) });
      detonate(state, content, weapon, p.x, p.y, p.ownerId, mechHit.mechId, mechHit.section, events);
      resolved = true;
    } else if (terrainHit.hit) {
      if (p.pierceLeft > 0) {
        const advanced = piercePast(state, p, x1, y1);
        if (advanced) {
          events.push({ t: 'ProjectileMoved', id: p.id, x: Math.round(p.x / FIXED_ONE), y: Math.round(p.y / FIXED_ONE) });
        } else {
          p.x = terrainHit.x;
          p.y = terrainHit.y;
          events.push({ t: 'ProjectileMoved', id: p.id, x: Math.round(p.x / FIXED_ONE), y: Math.round(p.y / FIXED_ONE) });
          detonate(state, content, weapon, p.x, p.y, p.ownerId, -1, null, events);
          resolved = true;
        }
      } else {
        p.x = terrainHit.x;
        p.y = terrainHit.y;
        events.push({ t: 'ProjectileMoved', id: p.id, x: Math.round(p.x / FIXED_ONE), y: Math.round(p.y / FIXED_ONE) });
        detonate(state, content, weapon, p.x, p.y, p.ownerId, -1, null, events);
        resolved = true;
      }
    } else {
      p.x = x1;
      p.y = y1;
      events.push({ t: 'ProjectileMoved', id: p.id, x: Math.round(p.x / FIXED_ONE), y: Math.round(p.y / FIXED_ONE) });
    }

    if (resolved) continue;

    // --- out of bounds ----------------------------------------------------
    const ix = Math.round(p.x / FIXED_ONE);
    const iy = Math.round(p.y / FIXED_ONE);
    if (ix < -512 || ix > state.terrain.width + 512 || iy > state.terrain.height + 512) {
      events.push({ t: 'ProjectileExpired', id: p.id });
      continue;
    }

    survivors.push(p);
  }

  state.projectiles = survivors;
  return survivors.length;
}

/**
 * Walk a piercing projectile forward through solid terrain, spending
 * `pierceLeft`. Returns true if it emerged (or ran out of solid) before the
 * budget was exhausted; false if it stalled inside and must detonate.
 */
function piercePast(state: MatchState, p: ProjectileState, x1: Fixed, y1: Fixed): boolean {
  const dx = x1 - p.x;
  const dy = y1 - p.y;
  const len = hypot(Math.abs(dx) as Fixed, Math.abs(dy) as Fixed);
  const steps = Math.max(1, Math.ceil(len / FIXED_ONE));
  const x0 = p.x;
  const y0 = p.y;
  let lastX = p.x;
  let lastY = p.y;
  for (let s = 1; s <= steps; s++) {
    const px = clampInt32(x0 + Math.round((dx * s) / steps)) as Fixed;
    const py = clampInt32(y0 + Math.round((dy * s) / steps)) as Fixed;
    if (isSolid(state.terrain, Math.round(px / FIXED_ONE), Math.round(py / FIXED_ONE))) {
      if (p.pierceLeft <= 0) {
        p.x = lastX;
        p.y = lastY;
        return false;
      }
      p.pierceLeft--;
    }
    lastX = px;
    lastY = py;
  }
  p.x = lastX;
  p.y = lastY;
  return true;
}

/** Run the projectile simulation to completion. Returns the ticks consumed. */
export function runProjectiles(
  state: MatchState,
  content: ContentBundle,
  events: SimEvent[],
): number {
  let ticks = 0;
  while (state.projectiles.length > 0 && ticks < MAX_PROJECTILE_AGE_TICKS + 2) {
    stepProjectiles(state, content, events);
    state.tick++;
    ticks++;
  }
  if (state.projectiles.length > 0) {
    for (const p of state.projectiles) events.push({ t: 'ProjectileExpired', id: p.id });
    state.projectiles = [];
  }
  return ticks;
}

// ---------------------------------------------------------------------------
// Detonation
// ---------------------------------------------------------------------------

/** Splash falloff: linear from 1.0 at the centre to 0 at splashRadius. */
export function splashFalloff(distance: number, splashRadius: number): number {
  if (splashRadius <= 0) return distance <= 0 ? 1 : 0;
  if (distance >= splashRadius) return 0;
  if (distance <= 0) return 1;
  return 1 - distance / splashRadius;
}

export function detonate(
  state: MatchState,
  content: ContentBundle,
  weapon: WeaponDef,
  x: Fixed,
  y: Fixed,
  ownerId: number,
  directMechId: number,
  directSection: MechSection | null,
  events: SimEvent[],
): void {
  const px = Math.round(x / FIXED_ONE);
  const py = Math.round(y / FIXED_ONE);

  events.push({
    t: 'Detonation',
    x: px,
    y: py,
    weaponId: weapon.id,
    radius: weapon.splashRadius,
    ownerId,
  });

  // --- terrain ------------------------------------------------------------
  if (weapon.terrainDamage > 0 && weapon.splashRadius > 0) {
    const craterR = weapon.splashRadius * weapon.terrainDamage;
    const res = deformCircle(state.terrain, px, py, craterR, 1);
    if (res.changed) {
      /**
       * Report what was actually carved, not the budget we asked for.
       *
       * `craterR` is the reach through pure dirt — an upper bound the carve only
       * hits over dirt, since each ray spends `1/resistance` per pixel and stops
       * dead at bedrock. Sending the budget made the presentation layer dig a
       * full-size hole in rock and concrete: on the foundry map the client
       * removed up to twice the sim's pixel count, the player read a sightline
       * off a crater that did not exist, and ~0.5s later 25k pixels of wall
       * snapped back at the end-of-turn resync.
       */
      events.push({
        t: 'TerrainDeformed',
        x: px,
        y: py,
        radius: res.reach,
        budget: craterR,
        shape: 'circle',
      });
    }
  }

  // --- utility ------------------------------------------------------------
  if (weapon.family === 'utility' && weapon.utility) {
    applyUtility(state, content, weapon, px, py, ownerId, events);
    return;
  }

  applySplashDamage(state, content, weapon, px, py, ownerId, directMechId, directSection, events);
}

export function applySplashDamage(
  state: MatchState,
  content: ContentBundle,
  weapon: WeaponDef,
  px: number,
  py: number,
  ownerId: number,
  directMechId: number,
  directSection: MechSection | null,
  events: SimEvent[],
): void {
  const owner = state.mechs[ownerId] ?? null;
  const ownerChassis = owner ? chassisOf(owner, content) : null;
  const deployBonus =
    owner && owner.deployed && ownerChassis ? 1 + ownerChassis.deployDamageBonus : 1;

  for (let i = 0; i < state.mechs.length; i++) {
    const target = state.mechs[i];
    if (!target.alive) continue;
    const chassis = chassisOf(target, content);
    const box = mechBox(target, chassis);
    const isDirect = target.id === directMechId;

    let total: number;
    if (isDirect) {
      total = weapon.damage * weapon.directMultiplier;
    } else {
      const d = distanceFromSq(distanceSqToBox(box, px, py));
      const f = splashFalloff(d, weapon.splashRadius);
      if (f <= 0) continue;
      total = weapon.damage * f;
    }

    total *= deployBonus;

    // Friendly fire (and self-damage) scaling.
    if (owner && target.id !== ownerId && target.team === owner.team) {
      if (!state.config.friendlyFire) continue;
      total *= FRIENDLY_FIRE_MULTIPLIER;
    } else if (owner && target.id === ownerId) {
      total *= FRIENDLY_FIRE_MULTIPLIER;
    }

    const amount = Math.round(total);
    if (amount <= 0) continue;

    let dealt = 0;
    let killed = false;

    if (isDirect && directSection) {
      const r = applyDamage(target, directSection, amount, true, ownerId, events);
      dealt += r.dealt;
      killed = killed || r.killed;
    } else {
      // Splash distributes across sections by proximity (GDD 4.4).
      const boxes = sectionBoxes(target, chassis);
      const weights: number[] = [];
      let wsum = 0;
      for (const b of boxes) {
        const d = distanceFromSq(distanceSqToBox(b.box, px, py));
        const w = Math.max(0, weapon.splashRadius - d);
        weights.push(w);
        wsum += w;
      }
      if (wsum <= 0) {
        const r = applyDamage(target, 'torso', amount, false, ownerId, events);
        dealt += r.dealt;
        killed = killed || r.killed;
      } else {
        let remaining = amount;
        for (let s = 0; s < boxes.length; s++) {
          const share = s === boxes.length - 1 ? remaining : Math.round((amount * weights[s]) / wsum);
          const give = Math.min(remaining, share);
          remaining -= give;
          if (give <= 0) continue;
          const r = applyDamage(target, boxes[s].section, give, false, ownerId, events);
          dealt += r.dealt;
          killed = killed || r.killed;
        }
      }
    }

    // Direct-hit knockback (PPC etc.) — shove away from the impact, then settle.
    const knock = weapon.knockbackPixels ?? 0;
    if (isDirect && knock > 0 && target.alive) {
      const cx = Math.round(target.x / FIXED_ONE);
      const dir = cx >= px ? 1 : -1;
      target.x = fromInt(cx + dir * Math.round(knock));
      target.grounded = false;
      settleMech(state.terrain, target, chassis, state.gravity, true, events, ownerId);
    }

    if (owner && target.id !== ownerId) {
      owner.stats.damageDealt += dealt;
      if (isDirect) owner.stats.directHits++;
      if (killed) owner.stats.kills++;
    }
  }
}

// ---------------------------------------------------------------------------
// Utility effects
// ---------------------------------------------------------------------------

/**
 * Decide what happens to a mech standing where a slab just appeared.
 *
 * `addRect` overwrites anything but bedrock, and `groundYAt` reports the topmost
 * solid pixel of the whole column, so before this the outcome depended purely on
 * where the mech's centre column happened to fall. A slab centred on a mech
 * teleported it instantly to the top — 44px of free elevation per charge, with
 * no fall, no cost, and no animation. A slab offset by as little as 16px left
 * the centre column unchanged, so the mech did not move at all and simply ended
 * up with several hundred pixels of concrete inside its collision box: visibly
 * buried, and pinned there because every direction was now a wall.
 *
 * Neither was a defined outcome. Now the slab either lifts the mech (it is
 * standing on the pillar) or shoves it clear (the pillar went up beside it),
 * and both are ordinary movement the presentation layer already knows how to
 * show.
 */
function resolveTerraformOverlap(
  state: MatchState,
  content: ContentBundle,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  events: SimEvent[],
): void {
  const left = rx;
  const right = rx + rw - 1;
  const top = ry;
  const bottom = ry + rh - 1;

  for (let i = 0; i < state.mechs.length; i++) {
    const mech = state.mechs[i];
    if (!mech.alive) continue;
    const chassis = chassisOf(mech, content);
    const box = mechBox(mech, chassis);
    if (box.right < left || box.left > right || box.bottom < top || box.top > bottom) continue;

    const cx = Math.round(mech.x / FIXED_ONE);
    if (cx >= left && cx <= right) {
      // Standing on the footprint: ride the pillar up.
      mech.y = fromInt(top);
    } else {
      // Beside it: shove out to the nearer face, clear of the slab.
      const halfW = Math.floor(chassis.width / 2);
      const toLeft = cx < left;
      const targetX = toLeft ? left - halfW - 1 : right + halfW + 1;
      const clamped = Math.min(Math.max(targetX, halfW), state.terrain.width - halfW - 1);
      mech.x = fromInt(clamped);
    }
    mech.grounded = false;
    settleMech(state.terrain, mech, chassis, state.gravity, true, events, mech.id);
    events.push({
      t: 'MechMoved',
      mechId: mech.id,
      x: Math.round(mech.x / FIXED_ONE),
      y: Math.round(mech.y / FIXED_ONE),
      grounded: mech.grounded,
    });
  }
}

export function applyUtility(
  state: MatchState,
  content: ContentBundle,
  weapon: WeaponDef,
  px: number,
  py: number,
  ownerId: number,
  events: SimEvent[],
): void {
  const u = weapon.utility;
  if (!u) return;
  const owner = state.mechs[ownerId] ?? null;

  switch (u.kind) {
    case 'repair': {
      for (let i = 0; i < state.mechs.length; i++) {
        const m = state.mechs[i];
        if (!m.alive) continue;
        if (owner && m.team !== owner.team) continue;
        const chassis = chassisOf(m, content);
        const d2 = distanceSqToBox(mechBox(m, chassis), px, py);
        if (weapon.splashRadius > 0 && d2 > weapon.splashRadius * weapon.splashRadius) continue;
        healMech(m, u.amount, events);
      }
      break;
    }
    case 'terraform': {
      const x = px - Math.round(u.width / 2);
      const y = py - u.height;
      const res = addRect(state.terrain, x, y, u.width, u.height, u.material);
      if (res.changed) {
        events.push({
          t: 'TerrainAdded',
          x,
          y,
          width: u.width,
          height: u.height,
          material: u.material,
        });
        resolveTerraformOverlap(state, content, x, y, u.width, u.height, events);
      }
      break;
    }
    case 'emp': {
      // Hits everyone in radius — including the firer and their teammates.
      // Friendly-fire config does not gate heat dumps; that's the weapon's job.
      for (let i = 0; i < state.mechs.length; i++) {
        const m = state.mechs[i];
        if (!m.alive) continue;
        const chassis = chassisOf(m, content);
        const d2 = distanceSqToBox(mechBox(m, chassis), px, py);
        if (d2 > u.radius * u.radius) continue;
        addHeat(m, u.heatAdded, ownerId, events);
      }
      break;
    }
    case 'shield': {
      for (let i = 0; i < state.mechs.length; i++) {
        const m = state.mechs[i];
        if (!m.alive) continue;
        if (owner && m.team !== owner.team) continue;
        const chassis = chassisOf(m, content);
        const d2 = distanceSqToBox(mechBox(m, chassis), px, py);
        if (weapon.splashRadius > 0 && d2 > weapon.splashRadius * weapon.splashRadius) continue;
        m.shield += u.absorb;
        // Re-shielding refreshes the window rather than stacking it, so a
        // second charge cannot be banked into a permanently shielded mech.
        m.shieldTurns = Math.max(m.shieldTurns, u.turns);
        events.push({
          t: 'ShieldRaised',
          mechId: m.id,
          amount: m.shield,
          turns: m.shieldTurns,
        });
      }
      break;
    }
    default: {
      /**
       * A utility kind with no case here is the worst failure this codebase can
       * produce: `detonate` has already emitted `Detonation` and carved the
       * crater by the time it calls us, so the weapon flies, bangs, and does
       * absolutely nothing — no throw, no warning, and every existing test that
       * only asserts `not.toThrow()` still passes.
       *
       * This assignment fails to compile the moment `UtilityEffect` grows a
       * variant that isn't handled above. Do not replace it with a no-op.
       */
      const unhandled: never = u;
      void unhandled;
      break;
    }
  }
}
