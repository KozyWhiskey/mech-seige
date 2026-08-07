/**
 * Shot solver.
 *
 * The architectural point (GDD §8, ARCHITECTURE §1): the simulation is pure and
 * headless, so the AI does not approximate ballistics — it *runs the real sim*.
 * Whatever the sim does about wind, drag, terrain piercing, sub-projectile spread,
 * gravity and deploy bonuses is automatically reflected here, for free, forever.
 *
 * Budget (ARCHITECTURE §8): < 20 ms, ~40 headless turn resolutions.
 */
import { resolveTurn } from '@mech/sim';
import type {
  ChassisDef,
  ContentBundle,
  Fixed,
  MatchState,
  MechId,
  MechSection,
  MechState,
  SimEvent,
  TurnCommand,
} from '@mech/sim';

const FIXED_ONE = 65536;

/** World-pixel value of a Q16.16 fixed. */
export function toPx(f: Fixed | number): number {
  return (f as number) / FIXED_ONE;
}

export interface Detonation {
  x: number;
  y: number;
}

/** Everything the AI needs to know about one hypothetical shot. */
export interface ShotOutcome {
  /** Primary impact point in world pixels. */
  impactX: number;
  impactY: number;
  /** False when nothing ever detonated (projectile expired / never spawned). */
  impacted: boolean;
  /** Every detonation this shot produced (multi-projectile weapons produce several). */
  detonations: Detonation[];
  /** Damage dealt, indexed by MechId. Dense, same length as state.mechs. */
  damageByMech: number[];
  /** Damage the shooter dealt to itself (splashing your own feet is a real risk). */
  selfDamage: number;
  /** Mechs destroyed by this shot. */
  killedMechIds: MechId[];
  /** At least one DamageDealt with wasDirect. */
  directHit: boolean;
  /** Shooter heat after the shot resolved (post heat-add, post any overload vent). */
  heatAfter: number;
  /** True if the shooter overloaded as a result. */
  selfOverload: boolean;
  events: SimEvent[];
}

// ---------------------------------------------------------------------------
// Sandbox — cloning discipline
// ---------------------------------------------------------------------------

/**
 * `resolveTurn` is pure, but `simulateShot` is a public API and must be safe even if
 * a sim build ever regresses on that. So the public entry point always clones. The
 * solver's inner loop instead reuses a single pre-cloned sandbox, which keeps the
 * ~40-call budget inside 20 ms (the terrain mask alone is 2 MB per clone).
 */
export interface ShotSandbox {
  readonly state: MatchState;
}

export function createSandbox(state: MatchState): ShotSandbox {
  return { state: cloneState(state) };
}

export function cloneState(state: MatchState): MatchState {
  return structuredClone(state);
}

// ---------------------------------------------------------------------------
// simulateShot
// ---------------------------------------------------------------------------

export function buildShotCommand(
  state: MatchState,
  mechId: MechId,
  hardpointIndex: number,
  angleDeg: number,
  power: number,
): TurnCommand {
  return {
    turnIndex: state.turnIndex,
    mechId,
    moves: [],
    jump: false,
    hardpointIndex,
    angleDeg: clampAngle(angleDeg),
    power: clamp(power, 0, 100),
  };
}

/**
 * Resolve one hypothetical shot against a *copy* of the state and report what happened.
 * Never mutates `state`.
 */
export function simulateShot(
  state: MatchState,
  mechId: MechId,
  hardpointIndex: number,
  angleDeg: number,
  power: number,
  content: ContentBundle,
): ShotOutcome {
  return simulateShotIn(createSandbox(state), mechId, hardpointIndex, angleDeg, power, content);
}

/** Sandbox variant — the caller guarantees `sandbox.state` is already a private copy. */
export function simulateShotIn(
  sandbox: ShotSandbox,
  mechId: MechId,
  hardpointIndex: number,
  angleDeg: number,
  power: number,
  content: ContentBundle,
): ShotOutcome {
  const base = sandbox.state;
  const command = buildShotCommand(base, mechId, hardpointIndex, angleDeg, power);

  let events: SimEvent[];
  let after: MatchState;
  try {
    const result = resolveTurn(base, command, content);
    events = result.events;
    after = result.state;
  } catch {
    // A rejected command is a legitimate answer: "this shot is not possible".
    return emptyOutcome(base, mechId);
  }

  return readOutcome(base, after, events, mechId);
}

function emptyOutcome(state: MatchState, mechId: MechId): ShotOutcome {
  const me = state.mechs[mechId];
  return {
    impactX: me ? toPx(me.x) : 0,
    impactY: me ? toPx(me.y) : 0,
    impacted: false,
    detonations: [],
    damageByMech: new Array(state.mechs.length).fill(0),
    selfDamage: 0,
    killedMechIds: [],
    directHit: false,
    heatAfter: me ? me.heat : 0,
    selfOverload: false,
    events: [],
  };
}

function readOutcome(
  before: MatchState,
  after: MatchState,
  events: SimEvent[],
  mechId: MechId,
): ShotOutcome {
  const damageByMech = new Array<number>(before.mechs.length).fill(0);
  const detonations: Detonation[] = [];
  const killedMechIds: MechId[] = [];
  let directHit = false;
  let selfOverload = false;
  let lastProjX: number | null = null;
  let lastProjY: number | null = null;

  for (const ev of events) {
    switch (ev.t) {
      case 'Detonation':
        if (ev.ownerId === mechId) detonations.push({ x: ev.x, y: ev.y });
        break;
      case 'ProjectileMoved':
        lastProjX = ev.x;
        lastProjY = ev.y;
        break;
      case 'DamageDealt':
        if (ev.sourceId === mechId) {
          if (ev.mechId < damageByMech.length) damageByMech[ev.mechId] += ev.amount;
          if (ev.wasDirect) directHit = true;
        }
        break;
      case 'MechDestroyed':
        if (ev.byMechId === mechId) killedMechIds.push(ev.mechId);
        break;
      case 'Overload':
        if (ev.mechId === mechId) selfOverload = true;
        break;
      default:
        break;
    }
  }

  const impacted = detonations.length > 0;
  const primary = detonations[0];
  const me = after.mechs[mechId] ?? before.mechs[mechId];

  return {
    impactX: primary ? primary.x : lastProjX ?? toPx(before.mechs[mechId].x),
    impactY: primary ? primary.y : lastProjY ?? toPx(before.mechs[mechId].y),
    impacted,
    detonations,
    damageByMech,
    selfDamage: damageByMech[mechId] ?? 0,
    killedMechIds,
    directHit,
    heatAfter: me ? me.heat : 0,
    selfOverload,
    events,
  };
}

// ---------------------------------------------------------------------------
// solveShot
// ---------------------------------------------------------------------------

export interface ShotSolution {
  hardpointIndex: number;
  angleDeg: number;
  power: number;
  /** Damage dealt to mechs the shooter is hostile to. */
  predictedDamage: number;
  /** Damage dealt to the shooter's own team (including itself). */
  predictedFriendlyDamage: number;
  selfDamage: number;
  /** Closest detonation distance to the requested aim point, in world pixels. */
  missDistance: number;
  kills: MechId[];
  impactX: number;
  impactY: number;
  /** How many headless sim runs this solve consumed. */
  simCalls: number;
  /** False when no candidate ever produced a detonation. */
  found: boolean;
}

export interface SolveOptions {
  /** Hard cap on headless sim runs. Default 40 (ARCHITECTURE §8). */
  maxSimCalls?: number;
  /** Stop early once a candidate lands this close, in world pixels. Default 6. */
  tolerancePx?: number;
  /** Reuse an existing sandbox (avoids a 2 MB terrain clone). */
  sandbox?: ShotSandbox;
  /** Candidate elevation angles, degrees above horizontal. */
  angleLadder?: number[];
}

const DEFAULT_ANGLES = [15, 25, 35, 45, 55, 65, 75];
const COARSE_POWERS = [35, 65, 95];

/**
 * Search (angle, power) for the pair landing nearest `(targetX, targetY)`.
 *
 * Strategy: a coarse angle x power grid over both high and low arcs and both facings,
 * then a bisection on power for the most promising angles. Power-vs-range is monotone
 * for a fixed angle in a vacuum and near-monotone with drag/wind, so bisecting the
 * *signed* longitudinal error converges in a handful of runs; terrain occlusion breaks
 * monotonicity, which is exactly why we keep the best-seen candidate rather than
 * trusting the bracket.
 */
export function solveShot(
  state: MatchState,
  mechId: MechId,
  hardpointIndex: number,
  targetX: number,
  targetY: number,
  content: ContentBundle,
  options: SolveOptions = {},
): ShotSolution {
  const budget = options.maxSimCalls ?? 40;
  const tolerance = options.tolerancePx ?? 6;
  const sandbox = options.sandbox ?? createSandbox(state);
  const me = state.mechs[mechId];

  const myTeam = me?.team ?? -1;
  const ffa = state.config.mode === 'skirmish' || state.config.mode === 'duel';
  const isEnemy = (m: MechState) => m.id !== mechId && (ffa || m.team !== myTeam);

  const originX = me ? toPx(me.x) : 0;
  const dirSign: 1 | -1 = targetX >= originX ? 1 : -1;

  let calls = 0;
  let best: ShotSolution | null = null;

  const evaluate = (angleDeg: number, power: number): { sol: ShotSolution; signedErr: number } | null => {
    if (calls >= budget) return null;
    calls++;
    const outcome = simulateShotIn(sandbox, mechId, hardpointIndex, angleDeg, power, content);

    let miss = Number.POSITIVE_INFINITY;
    let ix = outcome.impactX;
    let iy = outcome.impactY;
    for (const d of outcome.detonations) {
      const dist = Math.hypot(d.x - targetX, d.y - targetY);
      if (dist < miss) {
        miss = dist;
        ix = d.x;
        iy = d.y;
      }
    }
    if (!outcome.impacted) {
      miss = Math.hypot(outcome.impactX - targetX, outcome.impactY - targetY) + 10_000;
    }

    let enemyDamage = 0;
    let friendlyDamage = 0;
    for (const m of state.mechs) {
      const dmg = outcome.damageByMech[m.id] ?? 0;
      if (dmg <= 0) continue;
      if (isEnemy(m)) enemyDamage += dmg;
      else friendlyDamage += dmg;
    }

    const sol: ShotSolution = {
      hardpointIndex,
      angleDeg,
      power,
      predictedDamage: enemyDamage,
      predictedFriendlyDamage: friendlyDamage,
      selfDamage: outcome.selfDamage,
      missDistance: miss,
      kills: outcome.killedMechIds.filter((id) => {
        const m = state.mechs[id];
        return m ? isEnemy(m) : false;
      }),
      impactX: ix,
      impactY: iy,
      simCalls: 0,
      found: outcome.impacted,
    };

    if (best === null || betterSolution(sol, best, tolerance)) best = sol;
    // Negative => fell short of the target along the firing axis.
    return { sol, signedErr: (ix - targetX) * dirSign };
  };
  // `best` is only ever reassigned inside the `evaluate` closure above, so TS's
  // control-flow analysis can't see those writes from the outer scope and narrows
  // `best` to `null` here regardless of runtime value. Route reads through a typed
  // accessor to get the correct `ShotSolution | null` type back.
  const getBest = (): ShotSolution | null => best;

  const ladder = options.angleLadder ?? DEFAULT_ANGLES;
  // Absolute aim angles: 0 = right, 90 = up. Firing left mirrors about the vertical.
  const angles = ladder.map((a) => (dirSign === 1 ? a : 180 - a));

  // --- Pass 1: coarse grid -------------------------------------------------
  interface AngleProbe {
    angleDeg: number;
    samples: { power: number; signedErr: number }[];
    bestMiss: number;
  }
  const probes: AngleProbe[] = [];

  for (const angleDeg of angles) {
    if (calls >= budget) break;
    const probe: AngleProbe = { angleDeg, samples: [], bestMiss: Number.POSITIVE_INFINITY };
    for (const power of COARSE_POWERS) {
      const r = evaluate(angleDeg, power);
      if (!r) break;
      probe.samples.push({ power, signedErr: r.signedErr });
      probe.bestMiss = Math.min(probe.bestMiss, r.sol.missDistance);
    }
    probes.push(probe);
    {
      const b = getBest();
      if (b && b.missDistance <= tolerance) break;
    }
  }

  // --- Pass 2: bisect power on the most promising angles --------------------
  probes.sort((a, b) => a.bestMiss - b.bestMiss);
  for (const probe of probes.slice(0, 3)) {
    if (calls >= budget) break;
    {
      const b = getBest();
      if (b && b.missDistance <= tolerance) break;
    }

    // Find a bracket where the longitudinal error changes sign (short -> long).
    let lo = -1;
    for (let i = 0; i + 1 < probe.samples.length; i++) {
      const a = probe.samples[i];
      const b = probe.samples[i + 1];
      if (a.signedErr <= 0 && b.signedErr >= 0) {
        lo = i;
        break;
      }
    }

    let loP: number;
    let hiP: number;
    if (lo >= 0) {
      loP = probe.samples[lo].power;
      hiP = probe.samples[lo + 1].power;
    } else {
      // No bracket: everything fell short (push power up) or everything overshot.
      const allShort = probe.samples.every((s) => s.signedErr < 0);
      if (allShort) {
        loP = probe.samples[probe.samples.length - 1]?.power ?? 65;
        hiP = 100;
      } else {
        loP = 1;
        hiP = probe.samples[0]?.power ?? 35;
      }
      if (hiP - loP < 1) continue;
    }

    for (let iter = 0; iter < 8 && calls < budget; iter++) {
      if (hiP - loP < 0.25) break;
      const mid = (loP + hiP) / 2;
      const r = evaluate(probe.angleDeg, mid);
      if (!r) break;
      {
      const b = getBest();
      if (b && b.missDistance <= tolerance) break;
    }
      if (r.signedErr < 0) loP = mid;
      else hiP = mid;
    }
  }

  const result: ShotSolution = getBest() ?? {
    hardpointIndex,
    angleDeg: angles[0] ?? 45,
    power: 65,
    predictedDamage: 0,
    predictedFriendlyDamage: 0,
    selfDamage: 0,
    missDistance: Number.POSITIVE_INFINITY,
    kills: [],
    impactX: originX,
    impactY: me ? toPx(me.y) : 0,
    simCalls: calls,
    found: false,
  };
  result.simCalls = calls;
  return result;
}

/**
 * Ranking: land it first, kill second. Within `tolerance` of each other the shots are
 * effectively the same shot, so net damage decides.
 */
export function betterSolution(a: ShotSolution, b: ShotSolution, tolerance: number): boolean {
  const netA = a.predictedDamage - a.predictedFriendlyDamage * 1.5 + a.kills.length * 200;
  const netB = b.predictedDamage - b.predictedFriendlyDamage * 1.5 + b.kills.length * 200;
  if (Math.abs(a.missDistance - b.missDistance) <= tolerance) return netA > netB;
  return a.missDistance < b.missDistance;
}

// ---------------------------------------------------------------------------
// Geometry helpers shared with targeting/controller
// ---------------------------------------------------------------------------

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Normalise into [-180, 180], the range TurnCommand.angleDeg declares. */
export function clampAngle(deg: number): number {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a < -180) a += 360;
  return a;
}

/**
 * Aim point for a section of a mech, in world pixels.
 *
 * `MechState.x/y` is the mech's *feet* — `settleMech` parks `y` exactly on the ground
 * column. y grows downward (terrain row 0 is the top of the map), so the silhouette
 * occupies `[y - height, y]`: legs in the lower third, torso in the middle, arms up top
 * (GDD §4.4).
 */
export function sectionAimPoint(
  mech: MechState,
  chassis: ChassisDef | undefined,
  section: MechSection,
): { x: number; y: number } {
  const x = toPx(mech.x);
  const feetY = toPx(mech.y);
  const h = chassis?.height ?? 32;
  if (section === 'legs') return { x, y: feetY - h / 6 };
  if (section === 'arms') return { x, y: feetY - (h * 5) / 6 };
  return { x, y: feetY - h / 2 };
}

/** Straight-line distance between two mechs, in world pixels. */
export function mechDistance(a: MechState, b: MechState): number {
  return Math.hypot(toPx(a.x) - toPx(b.x), toPx(a.y) - toPx(b.y));
}
