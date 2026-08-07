/**
 * The turn loop: match construction, command validation, turn resolution,
 * turn order (round-robin and the Gunbound-style delay queue), round
 * boundaries (wind rolls, Siege Events) and win conditions.
 *
 * `resolveTurn` is PURE. It never mutates the state it is handed: it deep
 * clones first and returns the clone. An invalid command returns the ORIGINAL
 * state object plus a single `CommandRejected` event — it never throws.
 *
 * EVENT COORDINATE CONVENTION
 *   MechMoved / Projectile* / Detonation  -> integer world pixels
 *   TerrainDeformed / TerrainAdded        -> integer terrain pixels
 *   WindChanged.strength                  -> float (via toFloat), not Q16.16
 */

import type {
  CommandRejectReason,
  ContentBundle,
  DelayEntry,
  Fixed,
  MapDef,
  MatchResult,
  MatchSetup,
  MatchState,
  MechState,
  ResolveTurn,
  RngState,
  SimEvent,
  StepResult,
  TeamId,
  TurnCommand,
  WeaponDef,
} from '../types.js';
import {
  PASS_CYCLE_COST,
  SIEGE_EVENT_MIN_SPACING,
  SIEGE_EVENT_RADIUS,
  SIEGE_EVENT_STRIKES,
} from '../constants.js';
import { fromFloat, fromRatio, toFloat } from '../fixed/index.js';
import { createRng, nextBool, nextInt, shuffle } from '../rng/index.js';
import {
  cloneTerrain,
  columnsByHeight,
  createTerrain,
  deformCircle,
  groundYAt,
} from '../terrain/index.js';
import {
  addHeat,
  chassisOf,
  cloneMech,
  createMechs,
  dissipateHeat,
  jumpMech,
  moveMech,
  settleMech,
} from '../entities/index.js';
import { runProjectiles, spawnProjectiles } from '../weapons/index.js';
import { hashState } from '../hash/index.js';

export { hashState };

// ---------------------------------------------------------------------------
// State cloning
// ---------------------------------------------------------------------------

export function cloneState(s: MatchState): MatchState {
  return {
    tick: s.tick,
    rng: { a: s.rng.a, b: s.rng.b, c: s.rng.c, d: s.rng.d },
    phase: s.phase,
    config: { ...s.config },
    activeMechId: s.activeMechId,
    deadlineTick: s.deadlineTick,
    turnIndex: s.turnIndex,
    round: s.round,
    queue: s.queue.map((e) => ({ mechId: e.mechId, scheduledAt: e.scheduledAt })),
    wind: { strength: s.wind.strength, direction: s.wind.direction },
    gravity: s.gravity,
    terrain: cloneTerrain(s.terrain),
    mechs: s.mechs.map(cloneMech),
    projectiles: s.projectiles.map((p) => ({ ...p })),
    nextProjectileId: s.nextProjectileId,
    result: s.result === null ? null : { ...s.result, winnerIds: s.result.winnerIds.slice() },
  };
}

// ---------------------------------------------------------------------------
// Wind
// ---------------------------------------------------------------------------

function rollWind(rng: RngState, maxWind: number): { rng: RngState; strength: Fixed; direction: -1 | 1 } {
  const tenths = Math.max(0, Math.round(maxWind * 10));
  const r1 = nextInt(rng, 0, tenths + 1);
  const r2 = nextBool(r1.state);
  return {
    rng: r2.state,
    strength: fromRatio(r1.value, 10),
    direction: r2.value ? 1 : -1,
  };
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

export function createMatch(setup: MatchSetup, content: ContentBundle): MatchState {
  const map: MapDef | undefined = content.maps[setup.config.mapId];
  if (!map) throw new Error(`unknown map: ${setup.config.mapId}`);

  const terrain = createTerrain(map);
  const gravity = fromFloat(map.gravity);
  let rng = createRng(setup.config.seed);

  const built = createMechs(setup, content, map, terrain, rng, gravity);
  rng = built.rng;

  // Turn order is randomised once at match start (GDD 4.1).
  const ids = built.mechs.map((m) => m.id);
  const sh = shuffle(rng, ids);
  rng = sh.state;
  const queue: DelayEntry[] = sh.value.map((mechId, i) => ({ mechId, scheduledAt: i }));

  const w = rollWind(rng, map.maxWind);
  rng = w.rng;

  const state: MatchState = {
    tick: 0,
    rng,
    phase: 'awaiting_command',
    config: { ...setup.config },
    activeMechId: queue.length > 0 ? queue[0].mechId : 0,
    deadlineTick: setup.config.turnTimeTicks,
    turnIndex: 0,
    round: 1,
    queue,
    wind: { strength: w.strength, direction: w.direction },
    gravity,
    terrain,
    mechs: built.mechs,
    projectiles: [],
    nextProjectileId: 0,
    result: null,
  };

  return state;
}

// ---------------------------------------------------------------------------
// Win conditions
// ---------------------------------------------------------------------------

function distinctTeams(mechs: MechState[], aliveOnly: boolean): TeamId[] {
  const out: TeamId[] = [];
  for (let i = 0; i < mechs.length; i++) {
    if (aliveOnly && !mechs[i].alive) continue;
    const t = mechs[i].team;
    if (out.indexOf(t) === -1) out.push(t);
  }
  return out;
}

export function evaluateWin(state: MatchState): MatchResult | null {
  const alive = state.mechs.filter((m) => m.alive);
  const startingTeams = distinctTeams(state.mechs, false);

  if (alive.length === 0) {
    return { winningTeam: null, winnerIds: [], endedOnTick: state.tick, reason: 'elimination' };
  }
  if (startingTeams.length <= 1) {
    // Co-op / solo scenario: nothing to win by elimination.
    return null;
  }
  const aliveTeams = distinctTeams(state.mechs, true);
  if (aliveTeams.length === 1) {
    return {
      winningTeam: aliveTeams[0],
      winnerIds: alive.map((m) => m.id),
      endedOnTick: state.tick,
      reason: 'elimination',
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Siege Events
// ---------------------------------------------------------------------------

export function runSiegeEvent(
  state: MatchState,
  content: ContentBundle,
  events: SimEvent[],
): void {
  events.push({ t: 'SiegeEvent', round: state.round });

  // Barrage: flatten the tallest columns, spaced apart so the strikes spread
  // across the map instead of stacking on one peak.
  const cols = columnsByHeight(state.terrain);
  const chosen: number[] = [];
  for (let i = 0; i < cols.length && chosen.length < SIEGE_EVENT_STRIKES; i++) {
    const x = cols[i];
    if (state.terrain.columnHeight[x] >= state.terrain.height) continue;
    let ok = true;
    for (let c = 0; c < chosen.length; c++) {
      if (Math.abs(chosen[c] - x) < SIEGE_EVENT_MIN_SPACING) {
        ok = false;
        break;
      }
    }
    if (ok) chosen.push(x);
  }
  chosen.sort((a, b) => a - b);

  for (let i = 0; i < chosen.length; i++) {
    const x = chosen[i];
    const y = groundYAt(state.terrain, x) + Math.round(SIEGE_EVENT_RADIUS / 2);
    const res = deformCircle(state.terrain, x, y, SIEGE_EVENT_RADIUS, 1);
    if (res.changed) {
      events.push({
        t: 'TerrainDeformed',
        x,
        y,
        radius: res.reach,
        budget: SIEGE_EVENT_RADIUS,
        shape: 'circle',
      });
    }
  }

  // Resupply: every surviving mech tops up its ballistic/missile ammo.
  for (let i = 0; i < state.mechs.length; i++) {
    const mech = state.mechs[i];
    if (!mech.alive) continue;
    for (let h = 0; h < mech.loadout.hardpoints.length; h++) {
      const wid = mech.loadout.hardpoints[h];
      if (wid === null) continue;
      const w = content.weapons[wid];
      if (!w || w.ammo < 0) continue;
      if (mech.ammo[h] === w.ammo) continue;
      mech.ammo[h] = w.ammo;
      events.push({ t: 'AmmoChanged', mechId: mech.id, hardpointIndex: h, remaining: w.ammo });
    }
  }

  settleAll(state, content, events);
}

// ---------------------------------------------------------------------------
// Settling
// ---------------------------------------------------------------------------

function settleAll(state: MatchState, content: ContentBundle, events: SimEvent[]): void {
  for (let i = 0; i < state.mechs.length; i++) {
    const mech = state.mechs[i];
    if (!mech.alive) continue;
    settleMech(state.terrain, mech, chassisOf(mech, content), state.gravity, true, events, mech.id);
  }
}

// ---------------------------------------------------------------------------
// Turn order
// ---------------------------------------------------------------------------

function queueIndexOf(queue: DelayEntry[], mechId: number): number {
  for (let i = 0; i < queue.length; i++) if (queue[i].mechId === mechId) return i;
  return -1;
}

/** Sort the delay queue ascending by scheduledAt, ties broken by mechId. */
export function sortQueue(queue: DelayEntry[]): DelayEntry[] {
  return queue.slice().sort((a, b) => {
    if (a.scheduledAt !== b.scheduledAt) return a.scheduledAt - b.scheduledAt;
    return a.mechId - b.mechId;
  });
}

/**
 * Pick who acts next.
 * - delay off: strict round-robin over the (randomised) starting order.
 * - delay on:  lowest scheduledAt wins, ties by mechId.
 * Mechs serving an overload shutdown lose the turn here rather than acting.
 */
function selectNextMech(
  state: MatchState,
  content: ContentBundle,
  events: SimEvent[],
): number | null {
  const guard = state.mechs.length * 4 + 4;
  let current = state.activeMechId;

  for (let attempt = 0; attempt < guard; attempt++) {
    let candidate = -1;

    if (state.config.delayEnabled) {
      state.queue = sortQueue(state.queue);
      for (let i = 0; i < state.queue.length; i++) {
        const m = state.mechs[state.queue[i].mechId];
        if (m && m.alive) {
          candidate = m.id;
          break;
        }
      }
    } else {
      const n = state.queue.length;
      const start = queueIndexOf(state.queue, current);
      for (let k = 1; k <= n; k++) {
        const e = state.queue[(start + k + n) % n];
        const m = state.mechs[e.mechId];
        if (m && m.alive) {
          candidate = m.id;
          break;
        }
      }
    }

    if (candidate < 0) return null;
    const mech = state.mechs[candidate];

    if (mech.shutdownTurns > 0) {
      // The overload penalty consumes this turn.
      mech.shutdownTurns--;
      if (mech.shutdownTurns <= 0) {
        mech.shutdown = false;
        events.push({ t: 'ShutdownRecovered', mechId: mech.id });
      }
      if (state.config.delayEnabled) {
        const qi = queueIndexOf(state.queue, mech.id);
        if (qi >= 0) state.queue[qi].scheduledAt += PASS_CYCLE_COST;
      }
      current = mech.id;
      state.turnIndex++;
      continue;
    }

    return candidate;
  }
  return null;
}

/** Turn-start upkeep (GDD 4.1): heat dissipation, actuator refill, shield decay. */
function startTurnUpkeep(state: MatchState, content: ContentBundle, events: SimEvent[]): void {
  const mech = state.mechs[state.activeMechId];
  if (!mech) return;
  const chassis = chassisOf(mech, content);
  dissipateHeat(mech, chassis, events);
  mech.moveRemaining = mech.deployed ? 0 : chassis.moveBudget;

  /**
   * A shield is a timed window, not bonus HP. `UtilityEffect` has always
   * declared `turns`, but nothing read it — a shield granted on turn 1 simply
   * persisted until damage ate it, which is a strictly better mech rather than
   * a tactical decision about when to spend a charge.
   */
  if (mech.shieldTurns > 0) {
    mech.shieldTurns--;
    if (mech.shieldTurns <= 0 && mech.shield > 0) {
      const lost = mech.shield;
      mech.shield = 0;
      events.push({ t: 'ShieldExpired', mechId: mech.id, lost });
    }
  }
}

function aliveCount(state: MatchState): number {
  let n = 0;
  for (let i = 0; i < state.mechs.length; i++) if (state.mechs[i].alive) n++;
  return n;
}

/**
 * Close out the acting mech's turn and open the next one, rolling the round
 * over (wind + Siege Event) when the cycle completes.
 */
function advanceTurn(state: MatchState, content: ContentBundle, events: SimEvent[]): void {
  const prevRound = state.round;
  state.turnIndex++;

  const n = Math.max(1, aliveCount(state));
  if (state.turnIndex % n === 0) state.round++;

  const next = selectNextMech(state, content, events);
  if (next === null) {
    state.phase = 'ended';
    state.result = state.result ?? {
      winningTeam: null,
      winnerIds: [],
      endedOnTick: state.tick,
      reason: 'elimination',
    };
    events.push({ t: 'MatchEnded', result: state.result });
    return;
  }

  if (state.round !== prevRound) {
    const map = content.maps[state.config.mapId];
    const w = rollWind(state.rng, map ? map.maxWind : 0);
    state.rng = w.rng;
    state.wind = { strength: w.strength, direction: w.direction };
    // SimEvent fields are real numbers, not raw Q16.16 Fixed — same
    // conversion rule as the position fields fixed earlier (weapons/index.ts,
    // entities/index.ts). Missed here originally because this field is named
    // `strength`, not `x`/`y`.
    events.push({ t: 'WindChanged', strength: toFloat(w.strength), direction: w.direction });

    if (state.config.siegeEventInterval > 0 && state.round % state.config.siegeEventInterval === 0) {
      runSiegeEvent(state, content, events);
    }
  }

  state.activeMechId = next;
  state.deadlineTick = state.tick + state.config.turnTimeTicks;
  startTurnUpkeep(state, content, events);
  state.phase = 'awaiting_command';
  events.push({
    t: 'TurnStarted',
    mechId: state.activeMechId,
    deadlineTick: state.deadlineTick,
    turnIndex: state.turnIndex,
    round: state.round,
  });
}

// ---------------------------------------------------------------------------
// resolveTurn
// ---------------------------------------------------------------------------

function rejected(
  state: MatchState,
  command: TurnCommand,
  reason: CommandRejectReason,
): StepResult {
  return {
    state,
    events: [
      { t: 'CommandRejected', mechId: command.mechId, turnIndex: command.turnIndex, reason },
    ],
  };
}

export const resolveTurn: ResolveTurn = (state, command, content): StepResult => {
  // ---- validation, against the untouched input state ----------------------
  if (state.phase === 'ended') return rejected(state, command, 'match_ended');
  if (state.phase !== 'awaiting_command') return rejected(state, command, 'not_awaiting_command');
  if (command.turnIndex !== state.turnIndex) {
    return rejected(state, command, 'turn_index_mismatch');
  }
  if (command.mechId !== state.activeMechId) return rejected(state, command, 'not_active_mech');

  const srcMech = state.mechs[command.mechId];
  if (!srcMech) return rejected(state, command, 'unknown_mech');
  if (!srcMech.alive) return rejected(state, command, 'mech_destroyed');

  const passing = command.passed === true || srcMech.shutdown;
  let weapon: WeaponDef | null = null;

  if (!passing) {
    const hp = command.hardpointIndex;
    if (!Number.isInteger(hp) || hp < 0 || hp >= srcMech.loadout.hardpoints.length) {
      return rejected(state, command, 'invalid_hardpoint');
    }
    const wid = srcMech.loadout.hardpoints[hp];
    if (wid === null) return rejected(state, command, 'invalid_hardpoint');
    if (srcMech.sections.arms.destroyed) return rejected(state, command, 'hardpoint_offline');
    const w = content.weapons[wid];
    if (!w) return rejected(state, command, 'unknown_weapon');
    if (srcMech.ammo[hp] === 0) return rejected(state, command, 'no_ammo');
    if (!Number.isFinite(command.angleDeg) || command.angleDeg < -180 || command.angleDeg > 180) {
      return rejected(state, command, 'angle_out_of_range');
    }
    if (!Number.isFinite(command.power) || command.power < 0 || command.power > 100) {
      return rejected(state, command, 'power_out_of_range');
    }
    weapon = w;
  }

  if (command.toggleDeploy) {
    const chassis = content.chassis[srcMech.chassisId];
    if (!chassis || !chassis.canDeploy) return rejected(state, command, 'cannot_deploy');
  }

  // ---- resolution, on a private copy --------------------------------------
  const s = cloneState(state);
  const events: SimEvent[] = [];
  s.phase = 'resolving';

  const mech = s.mechs[command.mechId];
  const chassis = chassisOf(mech, content);

  // 1. movement
  if (!passing && Array.isArray(command.moves)) {
    for (let i = 0; i < command.moves.length; i++) {
      const mv = command.moves[i];
      if (!mv || (mv.dir !== -1 && mv.dir !== 1)) continue;
      const ticks = Math.max(0, Math.min(1000, Math.round(mv.ticks)));
      moveMech(s.terrain, mech, chassis, mv.dir, ticks, s.gravity, events);
      if (!mech.alive) break;
    }
  }

  // 2. jump jets
  if (!passing && command.jump && mech.alive) {
    jumpMech(s.terrain, mech, chassis, s.gravity, events);
  }

  // 3. deploy stance — permanent once planted (GDD §5.1 / chassis copy).
  if (command.toggleDeploy && chassis.canDeploy && mech.alive && !mech.deployed) {
    mech.deployed = true;
    mech.moveRemaining = 0;
    events.push({ t: 'DeployToggled', mechId: mech.id, deployed: true });
  }

  // 4. fire
  if (!passing && weapon && mech.alive) {
    const hp = command.hardpointIndex;
    spawnProjectiles(s, mech, chassis, weapon, command.angleDeg, command.power, events);
    mech.stats.shotsFired++;
    if (mech.ammo[hp] > 0) {
      mech.ammo[hp]--;
      events.push({
        t: 'AmmoChanged',
        mechId: mech.id,
        hardpointIndex: hp,
        remaining: mech.ammo[hp],
      });
    }
    addHeat(mech, weapon.heat, mech.id, events);
  }

  // 5. run every projectile to rest
  runProjectiles(s, content, events);

  // 6. terrain moved under everyone -- settle and take fall damage
  settleAll(s, content, events);

  // 7. delay scheduling for the mech that just acted
  if (s.config.delayEnabled) {
    const qi = queueIndexOf(s.queue, command.mechId);
    if (qi >= 0) {
      const cost = weapon ? weapon.cycleCost : PASS_CYCLE_COST;
      s.queue[qi].scheduledAt += cost;
    }
  }

  // 8. win check, then hand over
  const result = evaluateWin(s);
  if (result) {
    s.result = result;
    s.phase = 'ended';
    events.push({ t: 'MatchEnded', result });
    return { state: s, events };
  }

  advanceTurn(s, content, events);
  return { state: s, events };
};

/** Convenience: the state fingerprint used by golden replays and desync checks. */
export function stateHash(state: MatchState): number {
  return hashState(state);
}
