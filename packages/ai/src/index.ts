/**
 * @mech/ai — bot controllers and the shot solver.
 *
 * Depends on @mech/sim and @mech/content only. Contains no rendering, no timers, and
 * no `Math.random()`: given the same MatchState a controller returns the same command,
 * which is what makes bot turns replayable.
 */
export {
  simulateShot,
  simulateShotIn,
  solveShot,
  createSandbox,
  cloneState,
  buildShotCommand,
  betterSolution,
  sectionAimPoint,
  mechDistance,
  clamp,
  clampAngle,
  toPx,
  type ShotOutcome,
  type ShotSolution,
  type SolveOptions,
  type ShotSandbox,
  type Detonation,
} from './solver.js';

export {
  scoreTargets,
  selectTarget,
  preferredSection,
  coverBetween,
  enemiesOf,
  isHostile,
  isArmed,
  type TargetScore,
} from './targeting.js';

export {
  createBotController,
  TIER_PROFILES,
  type BotController,
  type TierProfile,
} from './controller.js';

export {
  usableHardpoints,
  offensiveHardpoints,
  utilityHardpoints,
  bestDamagePotential,
  weaponDamagePotential,
  healthFraction,
  moveCostPerTick,
  validateBotCommand,
  OVERLOAD_HEAT,
  ELEVATED_HEAT,
  CRITICAL_HEAT,
  type HardpointOption,
} from './loadout.js';

export { createBotRng, type BotRng } from './rng.js';
