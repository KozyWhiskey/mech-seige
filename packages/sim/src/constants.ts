/**
 * Simulation tuning constants that are NOT part of the cross-package contract
 * in `types.ts`. Everything here is internal to the sim but exported so the
 * balance harness, AI, and tests can reason about the same numbers.
 *
 * `types.ts` is the canonical contract and is never restructured; new
 * constants live here instead.
 */

import { Material } from './types.js';

// ---------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------

/**
 * How readily each material is removed by a deformation stamp.
 * 1.0 = dirt (baseline), 0.0 = indestructible.
 * A carve ray spends `1 / factor` of its radius budget per pixel travelled, so
 * tougher material shrinks the resulting crater.
 */
export const MATERIAL_RESISTANCE: Record<Material, number> = {
  [Material.Air]: 1.0,
  [Material.Dirt]: 1.0,
  [Material.Rock]: 0.65,
  [Material.Scrap]: 0.8,
  [Material.Concrete]: 0.45,
  [Material.Bedrock]: 0.0,
};

/** Angular resolution of a deformation stamp. Must divide 360 evenly. */
export const DEFORM_RAY_COUNT = 256;

/**
 * Powder / falling-sand mobility. 0 = immovable (Air destination / Bedrock),
 * 1 = sticky (falls straight down only), 2 = granular (falls + diagonal slip).
 * Dirt/Scrap pile like sand; Rock/Concrete hold shelves until the cell below
 * is empty; Bedrock never moves.
 */
export const MATERIAL_POWDER: Record<Material, number> = {
  [Material.Air]: 0,
  [Material.Dirt]: 2,
  [Material.Rock]: 1,
  [Material.Scrap]: 2,
  [Material.Concrete]: 1,
  [Material.Bedrock]: 0,
};

/** Extra columns settled on each side of a deform AABB so piles can spill. */
export const POWDER_SIDE_MARGIN = 32;

/**
 * Absolute ceiling on settle passes for a direct {@link settlePowder} call.
 * Also clamped to map height + diagonal budget inside settlePowder — a 4k-wide
 * range map × 2048 full-height passes hung tests.
 */
export const POWDER_MAX_PASSES = 512;

/**
 * Settle budget spent after a deformation, by BOTH the authority and the
 * presentation mirror. These two must stay equal: they are the same cellular
 * automaton run over the same mask, so any difference in budget is a difference
 * in the terrain the player sees versus the terrain they are shooting at.
 *
 * The authority used to run this uncapped, which was the single worst
 * performance bug in the game. `settlePowder` grows its window by a column per
 * pass whenever an edge cell moved, and rescans `height × window` every pass, so
 * one breach-missile crater in dirt cascaded across 71% of a 1600px map:
 *
 *   uncapped                 2984 ms   touched columns 176..1310
 *   maxPasses 48             125 ms    touched columns 526..999
 *
 * `resolveTurn` runs synchronously on the player's Fire keypress and inside the
 * bot solver's ~40 sim forks, so that uncapped cost showed up as a 2-10s hang on
 * Fire and a multi-minute hang on a bot turn. The capped run reaches the same
 * settled result for every crater the game can actually produce.
 */
export const POWDER_SETTLE_MAX_PASSES = 48;
/** Max columns a post-deform settle window may grow beyond its start span. */
export const POWDER_SETTLE_MAX_EXPAND = 96;

/** @deprecated Use {@link POWDER_SETTLE_MAX_PASSES} — authority and presentation share one budget. */
export const POWDER_PRESENTATION_MAX_PASSES = POWDER_SETTLE_MAX_PASSES;
/** @deprecated Use {@link POWDER_SETTLE_MAX_EXPAND}. */
export const POWDER_PRESENTATION_MAX_EXPAND = POWDER_SETTLE_MAX_EXPAND;

// ---------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------

/** World pixels travelled per tick of walking. */
export const MOVE_PIXELS_PER_TICK = 1;
/** Actuator charge consumed per tick of walking. */
export const MOVE_COST_PER_TICK = 1;
/** Multiplier on movement cost while in the Critical heat band (GDD 4.3). */
export const CRITICAL_HEAT_MOVE_COST_MULT = 1.5;
/** Movement is halved once legs are destroyed => each pixel costs double. */
export const LEGS_DESTROYED_MOVE_COST_MULT = 2;
/** Hard slope ceiling once legs are destroyed (GDD 4.4). */
export const LEGS_DESTROYED_MAX_SLOPE_DEG = 30;
/** Actuator charge consumed by a jump-jet burn. */
export const JUMP_COST = 20;
/**
 * Converts ChassisDef.jumpPower into an upward impulse in pixels/tick.
 *
 * At the old 0.1 a Scout (jumpPower 260) launched at 26 px/tick — 1560 px/s on
 * a map 720-900px tall. It cleared the top of the world, came down at terminal
 * velocity, and took 198 self-inflicted damage, which destroyed its own legs
 * and disabled the jets permanently. 0.0133 gives an apex of roughly 120px at
 * typical map gravity: enough to clear a crater rim or a terraformer slab.
 */
export const JUMP_IMPULSE_SCALE = 0.0133;
/** Converts ChassisDef.jumpPower into forward speed in pixels/tick, along `facing`. */
export const JUMP_FORWARD_SCALE = 0.0023;

/** Ticks of free-fall integration before settling gives up (anti-hang). */
export const MAX_SETTLE_TICKS = 600;
/** Terminal downward speed in pixels/tick. */
export const MAX_FALL_SPEED = 24;
/** @deprecated Fall damage is charged on net descent — see FALL_DAMAGE_PER_PIXEL. */
export const FALL_DAMAGE_PER_UNIT = 0.15;

/**
 * Net descent (pixels) a mech absorbs for free. Anything past this is damage.
 * Sized so a jump-jet arc and a normal walk down a slope are both free, and a
 * genuine cliff is not.
 */
export const FALL_DAMAGE_DROP_PIXELS = 64;
/** Damage per pixel of net descent beyond {@link FALL_DAMAGE_DROP_PIXELS}. */
export const FALL_DAMAGE_PER_PIXEL = 0.35;

/**
 * Charge multiplier for hauling up a grade steeper than the chassis rating.
 *
 * Without this a mech that took one mortar hit was deleted from the match: a
 * settled dirt crater rests at the powder repose angle of 45°, and only the
 * Scout is rated for 45°, so Skirmisher/Bulwark/Siege walked 7px and stopped
 * forever with no message. Steep ground should cost, not imprison — the wall
 * rule (MAX_STEP_UP_PIXELS) is what still says "no".
 */
export const SCRAMBLE_COST_MULT = 2.5;

// ---------------------------------------------------------------------------
// Weapons / ballistics
// ---------------------------------------------------------------------------

/**
 * Player power (0-100) -> muzzle speed in pixels/tick, before
 * WeaponDef.velocityScale. power 100 * scale 1.0 == 10 px/tick.
 *
 * Calibrated against content's actual map gravity range (0.018-0.06 px/tick^2,
 * see @mech/content maps) and weapon velocityScale range (0.85-3.2): a mid-power
 * mortar-class shot (velocityScale ~0.85) arcs in ~1-2.5s and lands within a
 * 1600-1920px map instead of exiting map bounds while still rising. The previous
 * value of 0.25 produced near-straight-line trajectories that always overshot
 * the map before gravity could bring them down — verified with sim/src/smoke.test.ts.
 */
export const POWER_TO_VELOCITY = 0.1;

/** Wind strength (0-10) -> horizontal acceleration in px/tick^2. */
export const WIND_ACCEL_SCALE = 0.004;

/** Distance from the mech centre at which projectiles are born. */
export const MUZZLE_OFFSET_PIXELS = 12;

/** Sub-steps are 1px, so this is only a safety cap on a single tick's sweep. */
export const MAX_SWEEP_PIXELS_PER_TICK = 512;

/** Splash damage never falls below this fraction of base at the very edge. */
export const MIN_SPLASH_FRACTION = 0.0;

/** Friendly-fire damage multiplier when MatchConfig.friendlyFire is on. */
export const FRIENDLY_FIRE_MULTIPLIER = 0.5;

// ---------------------------------------------------------------------------
// Turn flow
// ---------------------------------------------------------------------------

/** Cycle cost charged for a turn where nothing was fired. */
export const PASS_CYCLE_COST = 100;

/** Siege Event: how many barrage impacts are dropped on the tallest columns. */
export const SIEGE_EVENT_STRIKES = 12;
/** Radius of each Siege Event barrage crater. */
export const SIEGE_EVENT_RADIUS = 40;
/** Minimum horizontal spacing between barrage impacts. */
export const SIEGE_EVENT_MIN_SPACING = 64;

/** Wind is re-rolled at every round boundary. */
export const WIND_REROLL_EACH_ROUND = true;
