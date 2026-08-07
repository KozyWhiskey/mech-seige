/**
 * Bot controllers (GDD §8).
 *
 * Difficulty is expressed as aim error and behavioural depth ONLY. A bot never gets
 * extra damage, extra armour, extra heatsink, or extra range — pillar 5, "fair fights",
 * applies to the AI too. Every tier runs the same solver against the same sim; the Ace
 * simply degrades its answer less and thinks about more things.
 *
 *   Recruit  ±6.0°   fires whatever is cool, ignores heat bands
 *   Regular  ±3.0°   respects heat, picks reasonable weapons
 *   Veteran  ±1.2°   manages heat + delay, uses terrain, targets components, repositions
 *   Ace      ±0.4°   full solve, utility timing, focus fire, repositions for angles
 */
import type {
  AiTier,
  ContentBundle,
  MatchState,
  MechId,
  MechSection,
  MechState,
  TurnCommand,
} from '@mech/sim';
import { createBotRng, type BotRng } from './rng.js';
import {
  CRITICAL_HEAT,
  ELEVATED_HEAT,
  OVERLOAD_HEAT,
  offensiveHardpoints,
  healthFraction,
  moveCostPerTick,
  usableHardpoints,
  utilityHardpoints,
  validateBotCommand,
  weaponDamagePotential,
  type HardpointOption,
} from './loadout.js';
import {
  clamp,
  clampAngle,
  createSandbox,
  sectionAimPoint,
  solveShot,
  toPx,
  type ShotSandbox,
  type ShotSolution,
} from './solver.js';
import { scoreTargets, type TargetScore } from './targeting.js';

const FIXED_ONE = 65536;
const toFixed = (px: number): number => Math.round(px * FIXED_ONE);

/** Assumed walk rate; movement commands are expressed in ticks of actuator charge. */
const MOVE_PX_PER_TICK = 1;

export interface BotController {
  readonly tier: AiTier;
  chooseCommand(state: MatchState, mechId: MechId, content: ContentBundle): TurnCommand;
}

export interface TierProfile {
  /** Peak aim error in degrees (GDD §8 table). Uniform in [-e, +e]. */
  angleErrorDeg: number;
  /** Peak power error as a fraction of the solved power. */
  powerErrorFrac: number;
  /** Obey heat bands when choosing a weapon. */
  respectsHeat: boolean;
  /** Weigh cycleCost (delay) when the delay system is on. */
  managesDelay: boolean;
  /** Aim at legs/arms rather than always the core. */
  targetsComponents: boolean;
  /** Fire repair / EMP at the right moment. */
  usesUtility: boolean;
  /** Evaluate reposition options before shooting. */
  repositions: number;
  /** How many different weapons get a full solve. */
  weaponCandidates: number;
  /** How many enemies get a full solve (focus fire falls out of the top-1 case). */
  targetCandidates: number;
  /** Sim calls granted to each individual solveShot. */
  solveBudget: number;
  /** Angle ladder resolution. Finer ladders find awkward arcs. */
  angleLadder: number[];
}

const COARSE_LADDER = [25, 45, 65];
const MEDIUM_LADDER = [15, 30, 45, 60, 75];
const FINE_LADDER = [12, 20, 30, 40, 50, 60, 70, 80];

export const TIER_PROFILES: Record<AiTier, TierProfile> = {
  recruit: {
    angleErrorDeg: 6,
    powerErrorFrac: 0.1,
    respectsHeat: false,
    managesDelay: false,
    targetsComponents: false,
    usesUtility: false,
    repositions: 0,
    weaponCandidates: 1,
    targetCandidates: 1,
    solveBudget: 14,
    angleLadder: COARSE_LADDER,
  },
  regular: {
    angleErrorDeg: 3,
    powerErrorFrac: 0.05,
    respectsHeat: true,
    managesDelay: false,
    targetsComponents: false,
    usesUtility: false,
    repositions: 0,
    weaponCandidates: 2,
    targetCandidates: 1,
    solveBudget: 24,
    angleLadder: MEDIUM_LADDER,
  },
  veteran: {
    angleErrorDeg: 1.2,
    powerErrorFrac: 0.02,
    respectsHeat: true,
    managesDelay: true,
    targetsComponents: true,
    usesUtility: true,
    repositions: 2,
    weaponCandidates: 2,
    targetCandidates: 2,
    solveBudget: 34,
    angleLadder: MEDIUM_LADDER,
  },
  ace: {
    angleErrorDeg: 0.4,
    powerErrorFrac: 0.008,
    respectsHeat: true,
    managesDelay: true,
    targetsComponents: true,
    usesUtility: true,
    repositions: 4,
    weaponCandidates: 3,
    targetCandidates: 2,
    solveBudget: 40,
    angleLadder: FINE_LADDER,
  },
};

// ---------------------------------------------------------------------------

export function createBotController(tier: AiTier): BotController {
  const profile = TIER_PROFILES[tier];
  return {
    tier,
    chooseCommand(state, mechId, content) {
      const command = decide(state, mechId, content, tier, profile);
      // Never emit something the authority would bounce. If we somehow built a bad
      // command, degrade to a pass rather than desyncing or crashing the match.
      const problem = validateBotCommand(state, command, content);
      return problem ? passCommand(state, mechId) : command;
    },
  };
}

function passCommand(state: MatchState, mechId: MechId): TurnCommand {
  return {
    turnIndex: state.turnIndex,
    mechId,
    moves: [],
    jump: false,
    hardpointIndex: 0,
    angleDeg: 45,
    power: 0,
    passed: true,
  };
}

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

interface Candidate {
  solution: ShotSolution;
  option: HardpointOption;
  target: TargetScore;
  section: MechSection;
  moves: { dir: -1 | 1; ticks: number }[];
  /** Composite ranking value; higher is better. */
  value: number;
}

function decide(
  state: MatchState,
  mechId: MechId,
  content: ContentBundle,
  tier: AiTier,
  profile: TierProfile,
): TurnCommand {
  const me = state.mechs[mechId];
  if (!me || !me.alive || me.shutdown || me.shutdownTurns > 0) return passCommand(state, mechId);

  const rng = createBotRng(state, mechId);
  const all = usableHardpoints(me, content);
  if (all.length === 0) return passCommand(state, mechId);

  const targets = scoreTargets(state, mechId, content, tier).slice(0, profile.targetCandidates);
  if (targets.length === 0) return passCommand(state, mechId);

  // One clone for the entire decision. resolveTurn is pure, so every solve can share
  // this sandbox — the 2 MB terrain mask is copied exactly once per turn.
  const sandbox: ShotSandbox = createSandbox(state);

  // --- Utility first: a well-timed repair or EMP beats a mediocre shot ------
  if (profile.usesUtility) {
    const util = considerUtility(state, sandbox, mechId, content, tier, profile, targets);
    if (util) return util;
  }

  const weapons = rankWeapons(state, me, offensiveHardpoints(me, content), profile, rng);
  if (weapons.length === 0) return passCommand(state, mechId);

  let best: Candidate | null = null;

  for (const target of targets) {
    const enemy = state.mechs[target.mechId];
    if (!enemy) continue;
    const section = profile.targetsComponents ? target.preferredSection : 'torso';
    const aim = sectionAimPoint(enemy, content.chassis[enemy.chassisId], section);

    for (const option of weapons.slice(0, profile.weaponCandidates)) {
      const solution = solveShot(sandbox.state, mechId, option.index, aim.x, aim.y, content, {
        maxSimCalls: profile.solveBudget,
        sandbox,
        angleLadder: profile.angleLadder,
      });
      const candidate: Candidate = {
        solution,
        option,
        target,
        section,
        moves: [],
        value: valueOf(solution, option, state, me, profile),
      };
      if (!best || candidate.value > best.value) best = candidate;
    }
  }

  // --- Reposition: does standing somewhere else give a better shot? ---------
  if (profile.repositions > 0 && canMove(me)) {
    const repositioned = considerReposition(
      state,
      sandbox,
      mechId,
      content,
      profile,
      targets,
      weapons,
      best,
    );
    if (repositioned) best = repositioned;
  }

  if (!best || !best.solution.found) {
    // Nothing landed anywhere. Take the least-bad option rather than idling: fire the
    // coolest weapon roughly at the best target so the match still progresses.
    return fallbackShot(state, mechId, content, targets[0], weapons, rng, profile);
  }

  // --- Heat discipline -----------------------------------------------------
  // "Never voluntarily overload unless it's a lethal shot" — this holds at every tier.
  if (best.option.wouldOverload && best.solution.kills.length === 0) {
    const cool = weapons.find((w) => !w.wouldOverload);
    if (!cool) return passCommand(state, mechId);
    if (cool.index !== best.option.index) {
      const enemy = state.mechs[best.target.mechId];
      const aim = sectionAimPoint(enemy, content.chassis[enemy.chassisId], best.section);
      const solution = solveShot(sandbox.state, mechId, cool.index, aim.x, aim.y, content, {
        maxSimCalls: profile.solveBudget,
        sandbox,
        angleLadder: profile.angleLadder,
      });
      best = { ...best, option: cool, solution, value: 0 };
    }
  }

  return applyAimError(state, mechId, best, rng, profile);
}

// ---------------------------------------------------------------------------
// Weapon ranking
// ---------------------------------------------------------------------------

function rankWeapons(
  state: MatchState,
  me: MechState,
  options: HardpointOption[],
  profile: TierProfile,
  rng: BotRng,
): HardpointOption[] {
  if (options.length === 0) return options;

  if (!profile.respectsHeat) {
    // Recruit: fires whatever it feels like. Still refuses a voluntary overload —
    // suiciding into emergency shutdown isn't "ignoring heat", it's broken.
    const safe = options.filter((o) => !o.wouldOverload);
    const pool = safe.length > 0 ? safe : options;
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  const delayOn = profile.managesDelay && state.config.delayEnabled;
  const scored = options.map((o) => {
    let value = weaponDamagePotential(o.weapon);

    // Heat: staying nominal is worth a lot, wobble bands cost accuracy, and an
    // overload is disqualifying unless it kills (checked later).
    if (o.heatAfter >= OVERLOAD_HEAT) value *= 0.15;
    else if (o.heatAfter >= CRITICAL_HEAT) value *= 0.45;
    else if (o.heatAfter >= ELEVATED_HEAT) value *= 0.75;

    // Delay: a 220-cycle siege cannon has to earn its skipped turn.
    if (delayOn) value *= 140 / (o.weapon.cycleCost + 60);

    // Ammo discipline: don't burn the last mortar shells on a chip hit.
    if (o.ammo > 0 && o.ammo <= 2) value *= 0.8;

    return { o, value };
  });

  scored.sort((a, b) => (b.value - a.value) || (a.o.index - b.o.index));
  return scored.map((s) => s.o);
}

/** Composite ranking of a solved shot. Kills dominate; friendly fire is punished hard. */
function valueOf(
  solution: ShotSolution,
  option: HardpointOption,
  state: MatchState,
  me: MechState,
  profile: TierProfile,
): number {
  let value = solution.predictedDamage;
  value += solution.kills.length * 500;
  value -= solution.predictedFriendlyDamage * 2;
  value -= solution.selfDamage * 3;
  if (!solution.found) value -= 1000;
  // Prefer accuracy even when the sim reports no damage (e.g. a near miss that will
  // become a hit once the terrain in the way is gone).
  value -= Math.min(solution.missDistance, 500) * 0.25;

  if (profile.respectsHeat) {
    const over = Math.max(0, option.heatAfter - ELEVATED_HEAT);
    value -= over * 0.6;
    if (option.wouldOverload && solution.kills.length === 0) value -= 400;
  }
  if (profile.managesDelay && state.config.delayEnabled) {
    value -= option.weapon.cycleCost * 0.05;
  }
  return value;
}

// ---------------------------------------------------------------------------
// Reposition
// ---------------------------------------------------------------------------

function canMove(me: MechState): boolean {
  return !me.deployed && me.moveRemaining > 0 && !me.sections.legs.destroyed;
}

function groundYAt(state: MatchState, x: number): number | null {
  const col = Math.round(x);
  if (col < 0 || col >= state.terrain.width) return null;
  const top = state.terrain.columnHeight[col];
  if (top === undefined || top >= state.terrain.height) return null;
  return top;
}

/**
 * Try standing a few metres left/right and re-solving. Higher tiers do this because
 * the reposition/shot tradeoff (GDD §4.1) is the turn's central decision — a Scout that
 * walks onto a ridge turns a blocked shot into a clean one.
 *
 * We mutate the shared sandbox rather than cloning per candidate; `resolveTurn` is
 * pure, so the sandbox is still pristine after each solve.
 */
function considerReposition(
  state: MatchState,
  sandbox: ShotSandbox,
  mechId: MechId,
  content: ContentBundle,
  profile: TierProfile,
  targets: TargetScore[],
  weapons: HardpointOption[],
  current: Candidate | null,
): Candidate | null {
  const me = state.mechs[mechId];
  const chassis = content.chassis[me.chassisId];
  const height = chassis?.height ?? 32;
  const originX = toPx(me.x);
  const originY = toPx(me.y);

  // Actuator charge is spent per tick and costs more when hot or on broken legs;
  // budget in ticks we can actually afford, not raw charge.
  const costPerTick = moveCostPerTick(me);
  const maxTicks = Math.floor(me.moveRemaining / costPerTick);
  if (maxTicks <= 0) return null;

  const fractions = profile.repositions >= 4 ? [1, 0.5] : [1];
  const candidates: { dir: -1 | 1; ticks: number }[] = [];
  for (const f of fractions) {
    const ticks = Math.max(1, Math.floor(maxTicks * f));
    candidates.push({ dir: 1, ticks });
    candidates.push({ dir: -1, ticks });
  }

  const sandMech = sandbox.state.mechs[mechId];
  const savedX = sandMech.x;
  const savedY = sandMech.y;
  const savedMove = sandMech.moveRemaining;

  let best = current;
  const target = targets[0];
  const weapon = weapons[0];
  if (!target || !weapon) return null;

  try {
    for (const move of candidates.slice(0, profile.repositions)) {
      const destX = originX + move.dir * move.ticks * MOVE_PX_PER_TICK;
      const ground = groundYAt(state, destX);
      if (ground === null) continue;
      // `y` is the mech's feet, parked on the ground column.
      const destY = ground;
      // Refuse cliffs the chassis could not walk anyway.
      if (Math.abs(destY - originY) > height * 1.5) continue;

      sandMech.x = toFixed(destX) as MechState['x'];
      sandMech.y = toFixed(destY) as MechState['y'];
      // The shot happens after the walk, so the charge is already spent.
      sandMech.moveRemaining = Math.max(0, savedMove - move.ticks * costPerTick);

      const enemy = sandbox.state.mechs[target.mechId];
      if (!enemy) continue;
      const section = profile.targetsComponents ? target.preferredSection : 'torso';
      const aim = sectionAimPoint(enemy, content.chassis[enemy.chassisId], section);

      const solution = solveShot(sandbox.state, mechId, weapon.index, aim.x, aim.y, content, {
        maxSimCalls: Math.max(12, Math.floor(profile.solveBudget / 2)),
        sandbox,
        angleLadder: profile.angleLadder,
      });

      const value = valueOf(solution, weapon, state, me, profile);
      // Moving costs tempo and the prediction is approximate, so only move for a
      // meaningfully better shot.
      const threshold = (best?.value ?? -Infinity) + Math.max(8, Math.abs(best?.value ?? 0) * 0.15);
      if (solution.found && value > threshold) {
        best = {
          solution,
          option: weapon,
          target,
          section,
          moves: [{ dir: move.dir, ticks: move.ticks }],
          value,
        };
      }
    }
  } finally {
    sandMech.x = savedX;
    sandMech.y = savedY;
    sandMech.moveRemaining = savedMove;
  }

  return best;
}

// ---------------------------------------------------------------------------
// Utility timing (Veteran / Ace)
// ---------------------------------------------------------------------------

function considerUtility(
  state: MatchState,
  sandbox: ShotSandbox,
  mechId: MechId,
  content: ContentBundle,
  tier: AiTier,
  profile: TierProfile,
  targets: TargetScore[],
): TurnCommand | null {
  const me = state.mechs[mechId];

  // Repair when genuinely hurt. Ace holds it slightly longer than Veteran, because a
  // repair spent at 80% health is a wasted turn.
  const repairThreshold = tier === 'ace' ? 0.45 : 0.5;
  if (healthFraction(me) < repairThreshold) {
    const repair = utilityHardpoints(me, content, 'repair')[0];
    if (repair) {
      // Repair is a detonation, not a targeted buff — the heal applies to friendlies
      // inside the blast. So we genuinely solve a shot onto our own feet rather than
      // guessing an angle and hoping the pod lands nearby.
      const self = sectionAimPoint(me, content.chassis[me.chassisId], 'legs');
      const solution = solveShot(sandbox.state, mechId, repair.index, self.x, self.y, content, {
        maxSimCalls: Math.max(10, Math.floor(profile.solveBudget / 3)),
        sandbox,
        angleLadder: profile.angleLadder,
        tolerancePx: Math.max(8, repair.weapon.splashRadius / 3),
      });
      if (solution.found && solution.missDistance <= Math.max(16, repair.weapon.splashRadius)) {
        return {
          turnIndex: state.turnIndex,
          mechId,
          moves: [],
          jump: false,
          hardpointIndex: repair.index,
          angleDeg: clampAngle(solution.angleDeg),
          power: clamp(solution.power, 0, 100),
        };
      }
    }
  }

  // EMP a rival that is one weapon cycle away from emergency shutdown. This is the
  // single highest-leverage utility play in the game (GDD §4.3) and it is Ace/Veteran
  // behaviour precisely because it requires reading someone else's heat bar.
  const emp = utilityHardpoints(me, content, 'emp')[0];
  if (emp && emp.weapon.utility?.kind === 'emp') {
    const added = emp.weapon.utility.heatAdded;
    for (const t of targets) {
      const enemy = state.mechs[t.mechId];
      if (!enemy || !enemy.alive) continue;
      if (enemy.shutdown || enemy.shutdownTurns > 0) continue;
      if (enemy.heat + added < OVERLOAD_HEAT) continue;

      const aim = sectionAimPoint(enemy, content.chassis[enemy.chassisId], 'torso');
      const solution = solveShot(sandbox.state, mechId, emp.index, aim.x, aim.y, content, {
        maxSimCalls: Math.max(12, Math.floor(profile.solveBudget / 2)),
        sandbox,
        angleLadder: profile.angleLadder,
        tolerancePx: Math.max(8, emp.weapon.utility.radius / 2),
      });
      if (solution.found && solution.missDistance <= Math.max(24, emp.weapon.utility.radius)) {
        return {
          turnIndex: state.turnIndex,
          mechId,
          moves: [],
          jump: false,
          hardpointIndex: emp.index,
          angleDeg: clampAngle(solution.angleDeg),
          power: clamp(solution.power, 0, 100),
          targetX: Math.round(aim.x),
          targetY: Math.round(aim.y),
        };
      }
    }
  }

  /**
   * Raise a shield when the mech is hurt enough to die to the next good hit but
   * not hurt enough to justify burning the repair charge. The pool is short-lived
   * (`turns`), so this is deliberately a narrow band rather than an opening move
   * — banking it early is exactly the waste the expiry exists to punish.
   *
   * Without this branch the bot would carry an Aegis Projector and never fire it:
   * `usableHardpoints` classifies every utility weapon as non-offensive, so a
   * `utility.kind` with no case here is simply never used.
   */
  const shield = utilityHardpoints(me, content, 'shield')[0];
  if (shield && shield.weapon.utility?.kind === 'shield' && me.shield <= 0) {
    const hurt = healthFraction(me);
    const underFire = targets.some((t) => {
      const enemy = state.mechs[t.mechId];
      return enemy && enemy.alive && !enemy.shutdown;
    });
    if (underFire && hurt < 0.75 && hurt >= repairThreshold) {
      const self = sectionAimPoint(me, content.chassis[me.chassisId], 'legs');
      const solution = solveShot(sandbox.state, mechId, shield.index, self.x, self.y, content, {
        maxSimCalls: Math.max(10, Math.floor(profile.solveBudget / 3)),
        sandbox,
        angleLadder: profile.angleLadder,
        tolerancePx: Math.max(8, shield.weapon.splashRadius / 3),
      });
      if (solution.found && solution.missDistance <= Math.max(16, shield.weapon.splashRadius)) {
        return {
          turnIndex: state.turnIndex,
          mechId,
          moves: [],
          jump: false,
          hardpointIndex: shield.index,
          angleDeg: clampAngle(solution.angleDeg),
          power: clamp(solution.power, 0, 100),
        };
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

/**
 * The one and only difficulty knob for aim (GDD §8.3). Note the jitter comes from a
 * seeded, state-derived stream — never `Math.random()` — so a replayed match reproduces
 * every bot shot exactly.
 */
function applyAimError(
  state: MatchState,
  mechId: MechId,
  best: Candidate,
  rng: BotRng,
  profile: TierProfile,
): TurnCommand {
  const angleDeg = clampAngle(best.solution.angleDeg + rng.jitter(profile.angleErrorDeg));
  const power = clamp(
    best.solution.power * (1 + rng.jitter(profile.powerErrorFrac)),
    1,
    100,
  );

  const me = state.mechs[mechId];
  const costPerTick = moveCostPerTick(me);
  const moves = best.moves.filter(
    (m) => m.ticks > 0 && m.ticks * costPerTick <= me.moveRemaining,
  );

  return {
    turnIndex: state.turnIndex,
    mechId,
    moves,
    jump: false,
    hardpointIndex: best.option.index,
    angleDeg,
    power,
  };
}

/** Nothing solved. Still take a shot in roughly the right direction. */
function fallbackShot(
  state: MatchState,
  mechId: MechId,
  content: ContentBundle,
  target: TargetScore | undefined,
  weapons: HardpointOption[],
  rng: BotRng,
  profile: TierProfile,
): TurnCommand {
  const me = state.mechs[mechId];
  const option = weapons.find((w) => !w.wouldOverload) ?? weapons[0];
  if (!option) return passCommand(state, mechId);

  const enemy = target ? state.mechs[target.mechId] : undefined;
  const dir = enemy ? (toPx(enemy.x) >= toPx(me.x) ? 1 : -1) : me.facing;
  const elevation = 45 + rng.jitter(profile.angleErrorDeg + 10);
  const angleDeg = clampAngle(dir === 1 ? elevation : 180 - elevation);

  const dist = enemy ? Math.abs(toPx(enemy.x) - toPx(me.x)) : 300;
  const power = clamp(30 + dist / 12 + rng.jitter(8), 5, 100);

  return {
    turnIndex: state.turnIndex,
    mechId,
    moves: [],
    jump: false,
    hardpointIndex: option.index,
    angleDeg,
    power,
  };
}
