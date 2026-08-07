/**
 * Target selection (GDD §8.1).
 *
 *   score = (damage potential) x (kill likelihood) / (exposure)
 *
 * `exposure` is read as the *cost of committing to this target*: intervening terrain,
 * range, and how much that mech can hurt you back. Dividing by it makes the AI prefer
 * the enemy it can cleanly reach over the one it would merely chip through a hill.
 *
 * Veteran and Ace additionally pick a *section* to aim at — legs on high-mobility
 * chassis (ground a runner), arms on heavily-armed ones (disarm a gun platform).
 */
import type { AiTier, ContentBundle, MatchState, MechId, MechSection, MechState } from '@mech/sim';
import { bestDamagePotential, healthFraction, offensiveHardpoints } from './loadout.js';
import { toPx } from './solver.js';

export interface TargetScore {
  mechId: MechId;
  score: number;
  damagePotential: number;
  killLikelihood: number;
  exposure: number;
  /** Fraction of the straight line to this mech that is blocked by terrain, 0..1. */
  cover: number;
  distance: number;
  preferredSection: MechSection;
}

/** Chassis at or above this move budget count as runners — shoot their legs. */
const RUNNER_MOVE_BUDGET = 75;
/** Total mounted damage at or above this counts as a gun platform — shoot its arms. */
// The heaviest reachable loadout (Siege: ppc + 2x siege_cannon) mounts ~36
// total damage against @mech/content's actual weapon table, not the ~90+
// this constant originally assumed — that made the "gun platform" path dead
// code, since no real build could ever cross it.
const GUN_PLATFORM_DAMAGE = 28;

export function isHostile(state: MatchState, a: MechState, b: MechState): boolean {
  if (a.id === b.id) return false;
  // FFA modes give every mech its own team conceptually; treat everyone as hostile.
  if (state.config.mode === 'skirmish' || state.config.mode === 'duel') return true;
  return a.team !== b.team;
}

export function enemiesOf(state: MatchState, mechId: MechId): MechState[] {
  const me = state.mechs[mechId];
  if (!me) return [];
  return state.mechs.filter((m) => m.alive && isHostile(state, me, m));
}

/**
 * Fraction of the straight segment between two points that passes through solid
 * terrain. 0 = clean line, 1 = fully buried. Sampled, not exact — it only has to rank.
 */
export function coverBetween(
  state: MatchState,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  samples = 48,
): number {
  const terrain = state.terrain;
  const { width, height, solid } = terrain;
  let blocked = 0;
  let counted = 0;
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const x = Math.round(ax + (bx - ax) * t);
    const y = Math.round(ay + (by - ay) * t);
    if (x < 0 || x >= width || y < 0 || y >= height) continue;
    counted++;
    if (solid[y * width + x] !== 0) blocked++;
  }
  return counted > 0 ? blocked / counted : 0;
}

/** Which section this bot would rather hit, given the enemy's build. */
export function preferredSection(
  enemy: MechState,
  content: ContentBundle,
  tier: AiTier,
): MechSection {
  if (tier !== 'veteran' && tier !== 'ace') return 'torso';
  if (enemy.sections.torso.hp <= 0) return 'torso';

  const chassis = content.chassis[enemy.chassisId];
  const mountedDamage = enemy.loadout.hardpoints.reduce((sum, id) => {
    const w = id ? content.weapons[id] : undefined;
    return sum + (w && w.family !== 'utility' ? w.damage : 0);
  }, 0);

  const isRunner =
    !!chassis && !enemy.sections.legs.destroyed && (chassis.moveBudget >= RUNNER_MOVE_BUDGET || chassis.jumpPower > 0);
  const isGunPlatform = !enemy.sections.arms.destroyed && mountedDamage >= GUN_PLATFORM_DAMAGE;

  // A nearly-dead core always wins: finishing is worth more than crippling.
  if (healthFraction(enemy) <= 0.3) return 'torso';
  if (isRunner && (!isGunPlatform || (chassis?.moveBudget ?? 0) >= 100)) return 'legs';
  if (isGunPlatform) return 'arms';
  return 'torso';
}

export function scoreTargets(
  state: MatchState,
  mechId: MechId,
  content: ContentBundle,
  tier: AiTier,
): TargetScore[] {
  const me = state.mechs[mechId];
  if (!me) return [];

  const myDamage = Math.max(1, bestDamagePotential(me, content));
  const mx = toPx(me.x);
  const my = toPx(me.y);
  const mapDiagonal = Math.hypot(state.terrain.width, state.terrain.height) || 1;

  const scores: TargetScore[] = [];
  for (const enemy of enemiesOf(state, mechId)) {
    const ex = toPx(enemy.x);
    const ey = toPx(enemy.y);
    const distance = Math.hypot(ex - mx, ey - my);
    const cover = coverBetween(state, mx, my, ex, ey);

    // Kill likelihood: can this turn's best shot actually finish them?
    const torsoHp = Math.max(1, enemy.sections.torso.hp);
    const lethalNow = myDamage >= torsoHp;
    const killLikelihood = lethalNow ? 1 : 0.15 + 0.85 * Math.min(1, myDamage / torsoHp);

    // Damage potential: what a landed shot is worth against this specific mech.
    // A shutdown or overloading mech is a free hit; a shielded one soaks.
    let damagePotential = myDamage;
    if (enemy.shutdown || enemy.shutdownTurns > 0) damagePotential *= 1.35;
    if (enemy.shield > 0) damagePotential *= Math.max(0.4, 1 - enemy.shield / (myDamage + 1));

    // Exposure: what this target costs me. Terrain in the way dominates.
    const retaliation = bestDamagePotential(enemy, content);
    const threat = retaliation / (myDamage + retaliation + 1);
    const exposure = Math.max(
      0.25,
      1 + cover * 2.5 + (distance / mapDiagonal) * 1.5 + threat * 0.8,
    );

    // Finish the wounded. This is the single biggest behavioural win for the AI.
    const woundBonus = 1 + 1.5 * (1 - healthFraction(enemy));

    scores.push({
      mechId: enemy.id,
      score: ((damagePotential * killLikelihood) / exposure) * woundBonus,
      damagePotential,
      killLikelihood,
      exposure,
      cover,
      distance,
      preferredSection: preferredSection(enemy, content, tier),
    });
  }

  // Deterministic ordering: score desc, then mechId asc so ties never depend on
  // array iteration luck.
  scores.sort((a, b) => (b.score - a.score) || (a.mechId - b.mechId));
  return scores;
}

/** Convenience: the single best target, or null when nothing is alive to shoot. */
export function selectTarget(
  state: MatchState,
  mechId: MechId,
  content: ContentBundle,
  tier: AiTier,
): TargetScore | null {
  return scoreTargets(state, mechId, content, tier)[0] ?? null;
}

/** Does this mech still have anything to shoot with? */
export function isArmed(mech: MechState, content: ContentBundle): boolean {
  return offensiveHardpoints(mech, content).length > 0;
}
