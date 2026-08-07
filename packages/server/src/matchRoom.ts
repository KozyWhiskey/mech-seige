/**
 * The authoritative match actor.
 *
 * One instance per live match, in-process. Owns the MatchState, the connected
 * sockets, and the server-side turn deadline. Clients send intents; nothing
 * else is trusted.
 */
import { randomUUID } from 'node:crypto';
import type {
  MatchResult,
  MatchSetup,
  MatchState,
  MechId,
  MechStats,
  SimEvent,
  TurnCommand,
  WeaponDefId,
} from '@mech/sim';
import type { MatchRewards, MatchSnapshot, ServerMessage, TurnResolution } from '@mech/protocol';
import { CONFIG } from './config.js';
import { getStore, type Store } from './db.js';
import { getBotController, getContent, getSim } from './simBridge.js';
import { serializeMatchState } from './serialize.js';
import { applyMatchRewards, type ParticipantOutcome } from './progression.js';

export interface MatchConnection {
  profileId: string;
  send(msg: ServerMessage): void;
}

export interface MatchRoomOptions {
  matchId?: string;
  store?: Store;
  /** Injectable timers keep the room testable without wall-clock waits. */
  setTimer?: (fn: () => void, ms: number) => NodeJS.Timeout | number;
  clearTimer?: (h: NodeJS.Timeout | number) => void;
  disconnectGraceMs?: number;
  onEnded?: (room: MatchRoom) => void;
}

const TICKS_PER_SECOND = 60;

export class MatchRoom {
  readonly id: string;
  readonly setup: MatchSetup;
  state: MatchState;

  /** mechId -> owning profileId. null for bot seats. */
  readonly owners: (string | null)[];

  private readonly connections = new Map<string, MatchConnection>();
  private readonly graceTimers = new Map<string, NodeJS.Timeout | number>();
  /** profileIds whose mechs the AI is currently driving. */
  private readonly aiControlled = new Set<string>();

  private turnTimer: NodeJS.Timeout | number | null = null;
  private readonly store: Store;
  private readonly setTimer: (fn: () => void, ms: number) => NodeJS.Timeout | number;
  private readonly clearTimer: (h: NodeJS.Timeout | number) => void;
  private readonly graceMs: number;
  private readonly onEnded?: (room: MatchRoom) => void;

  /** Per-mech, per-weapon landed-shot tallies feeding proficiency at match end. */
  private readonly weaponHits = new Map<MechId, Record<WeaponDefId, number>>();
  private readonly weaponDirectHits = new Map<MechId, Record<WeaponDefId, number>>();

  ended = false;

  constructor(setup: MatchSetup, ownerProfileIds: (string | null)[], opts: MatchRoomOptions = {}) {
    this.id = opts.matchId ?? randomUUID();
    this.setup = setup;
    this.owners = [...ownerProfileIds];
    this.store = opts.store ?? getStore();
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as NodeJS.Timeout));
    this.graceMs = opts.disconnectGraceMs ?? CONFIG.disconnectGraceMs;
    this.onEnded = opts.onEnded;

    this.state = getSim().createMatch(setup, getContent());
    this.store.createMatchRecord(this.id, setup.config);
  }

  // -- connections ----------------------------------------------------------

  attach(conn: MatchConnection): void {
    this.connections.set(conn.profileId, conn);
    const grace = this.graceTimers.get(conn.profileId);
    if (grace !== undefined) {
      this.clearTimer(grace);
      this.graceTimers.delete(conn.profileId);
    }
    this.aiControlled.delete(conn.profileId);
    conn.send({ t: 'match:snapshot', snapshot: this.snapshot() });
  }

  /** 45-second grace, then the AI takes the seat at Regular tier. */
  detach(profileId: string): void {
    this.connections.delete(profileId);
    if (this.ended) return;
    if (this.graceTimers.has(profileId)) return;
    const handle = this.setTimer(() => {
      this.graceTimers.delete(profileId);
      if (this.ended || this.connections.has(profileId)) return;
      this.aiControlled.add(profileId);
      for (const mechId of this.mechsOf(profileId)) {
        this.broadcast({ t: 'match:playerLeft', mechId, takenOverByAi: true });
      }
      // If it is their turn right now, let the bot act immediately.
      this.maybeRunAiTurn();
    }, this.graceMs);
    this.graceTimers.set(profileId, handle);
  }

  mechsOf(profileId: string): MechId[] {
    const out: MechId[] = [];
    for (let i = 0; i < this.owners.length; i++) if (this.owners[i] === profileId) out.push(i);
    return out;
  }

  ownerOf(mechId: MechId): string | null {
    return this.owners[mechId] ?? null;
  }

  hasConnection(profileId: string): boolean {
    return this.connections.has(profileId);
  }

  snapshot(): MatchSnapshot {
    return {
      matchId: this.id,
      turnIndex: this.state.turnIndex,
      state: serializeMatchState(this.state),
    };
  }

  rejoin(conn: MatchConnection): boolean {
    if (this.mechsOf(conn.profileId).length === 0) return false;
    this.attach(conn);
    return true;
  }

  broadcast(msg: ServerMessage): void {
    for (const c of this.connections.values()) c.send(msg);
  }

  // -- turn loop ------------------------------------------------------------

  /** Starts the clock for the current turn. Call once after construction. */
  begin(): void {
    this.broadcastBegin();
    this.armTurnTimer();
    this.maybeRunAiTurn();
  }

  private broadcastBegin(): void {
    const snapshot = this.snapshot();
    this.broadcast({ t: 'match:begin', matchId: this.id, setup: this.setup, snapshot });
  }

  private armTurnTimer(): void {
    if (this.turnTimer !== null) {
      this.clearTimer(this.turnTimer);
      this.turnTimer = null;
    }
    if (this.ended || this.state.phase === 'ended') return;
    const ticksLeft = Math.max(0, this.state.deadlineTick - this.state.tick);
    const ms = Math.max(250, Math.round((ticksLeft / TICKS_PER_SECOND) * 1000));
    this.turnTimer = this.setTimer(() => {
      this.turnTimer = null;
      this.onTurnTimeout();
    }, ms);
  }

  private onTurnTimeout(): void {
    if (this.ended || this.state.phase === 'ended') return;
    const mechId = this.state.activeMechId;
    this.applyCommand({
      turnIndex: this.state.turnIndex,
      mechId,
      moves: [],
      jump: false,
      hardpointIndex: 0,
      angleDeg: 0,
      power: 0,
      passed: true,
    });
  }

  /** True when the active mech is bot-owned or AI-substituted. */
  private activeIsAi(): boolean {
    const mechId = this.state.activeMechId;
    const owner = this.ownerOf(mechId);
    if (owner === null) return true;
    return this.aiControlled.has(owner);
  }

  private maybeRunAiTurn(): void {
    // Loop rather than recurse so a bot-vs-bot stretch cannot blow the stack.
    let guard = 0;
    while (!this.ended && this.state.phase !== 'ended' && this.activeIsAi()) {
      if (++guard > 512) break;
      const mechId = this.state.activeMechId;
      let command: TurnCommand;
      try {
        command = getBotController('regular').chooseCommand(this.state, mechId, getContent());
      } catch {
        command = {
          turnIndex: this.state.turnIndex,
          mechId,
          moves: [],
          jump: false,
          hardpointIndex: 0,
          angleDeg: 0,
          power: 0,
          passed: true,
        };
      }
      const applied = this.applyCommand({ ...command, mechId, turnIndex: this.state.turnIndex });
      if (!applied.ok) {
        // A bot that cannot produce a legal command must not stall the match.
        this.applyCommand({
          turnIndex: this.state.turnIndex,
          mechId,
          moves: [],
          jump: false,
          hardpointIndex: 0,
          angleDeg: 0,
          power: 0,
          passed: true,
        });
      }
    }
  }

  // -- commands -------------------------------------------------------------

  /**
   * Entry point for `match:command`. Validates ownership and turn index before
   * touching the sim; anything invalid is rejected without side effects.
   */
  submit(profileId: string, command: TurnCommand): { ok: true } | { ok: false; code: string; message: string } {
    if (this.ended || this.state.phase === 'ended') {
      return { ok: false, code: 'match_ended', message: 'This match has ended.' };
    }
    if (!Number.isInteger(command?.mechId)) {
      return { ok: false, code: 'bad_command', message: 'Malformed command.' };
    }
    if (this.ownerOf(command.mechId) !== profileId) {
      return { ok: false, code: 'not_your_mech', message: 'That is not your mech.' };
    }
    if (command.mechId !== this.state.activeMechId) {
      return { ok: false, code: 'not_your_turn', message: 'It is not your turn.' };
    }
    if (command.turnIndex !== this.state.turnIndex) {
      return {
        ok: false,
        code: 'stale_turn_index',
        message: `Expected turnIndex ${this.state.turnIndex}.`,
      };
    }
    // A player acting resumes control from any AI substitute.
    this.aiControlled.delete(profileId);
    return this.applyCommand(command);
  }

  /**
   * Runs the sim, broadcasts, persists. Returns ok:false on CommandRejected so
   * the submitting client can clear its in-flight flag — same contract as
   * LocalTransport.
   */
  private applyCommand(
    command: TurnCommand,
  ): { ok: true } | { ok: false; code: string; message: string } {
    const sim = getSim();
    const content = getContent();

    let result: { state: MatchState; events: SimEvent[] };
    try {
      result = sim.resolveTurn(this.state, command, content);
    } catch (err) {
      // A rejected command must not wedge the room: pass the turn instead.
      if (command.passed) throw err;
      return this.applyCommand({ ...command, passed: true, moves: [], jump: false, power: 0 });
    }

    const refusal = result.events.find((e) => e.t === 'CommandRejected');
    if (refusal && refusal.t === 'CommandRejected') {
      if (!command.passed) {
        // AI / deadline callers get a pass fallback; player submit returns the reason.
        return {
          ok: false,
          code: refusal.reason,
          message: refusal.reason.replace(/_/g, ' '),
        };
      }
      return { ok: false, code: refusal.reason, message: refusal.reason.replace(/_/g, ' ') };
    }

    this.state = result.state;
    this.tallyWeaponHits(command, result.events);

    const resolution: TurnResolution = {
      turnIndex: command.turnIndex,
      command,
      events: result.events,
      stateHash: sim.hashState(this.state),
    };
    this.store.appendCommand(this.id, command);
    this.broadcast({ t: 'match:resolution', resolution });

    if (this.state.phase === 'ended' && this.state.result) {
      this.finish(this.state.result);
      return { ok: true };
    }
    this.armTurnTimer();
    this.maybeRunAiTurn();
    return { ok: true };
  }

  /** Proficiency accrues per shot LANDED, so hits are read out of the events. */
  private tallyWeaponHits(command: TurnCommand, events: SimEvent[]): void {
    if (command.passed) return;
    const shooter = this.state.mechs[command.mechId];
    const weaponId = shooter?.loadout?.hardpoints?.[command.hardpointIndex];
    if (!weaponId) return;

    let landed = false;
    let direct = false;
    for (const ev of events) {
      if (ev.t !== 'DamageDealt') continue;
      if (ev.sourceId !== command.mechId) continue;
      if (ev.mechId === command.mechId) continue; // self-damage is not proficiency
      landed = true;
      if (ev.wasDirect) direct = true;
    }
    if (!landed) return;

    const hits = this.weaponHits.get(command.mechId) ?? {};
    hits[weaponId] = (hits[weaponId] ?? 0) + 1;
    this.weaponHits.set(command.mechId, hits);

    if (direct) {
      const d = this.weaponDirectHits.get(command.mechId) ?? {};
      d[weaponId] = (d[weaponId] ?? 0) + 1;
      this.weaponDirectHits.set(command.mechId, d);
    }
  }

  // -- end ------------------------------------------------------------------

  private finish(result: MatchResult): void {
    if (this.ended) return;
    this.ended = true;
    if (this.turnTimer !== null) {
      this.clearTimer(this.turnTimer);
      this.turnTimer = null;
    }
    for (const h of this.graceTimers.values()) this.clearTimer(h);
    this.graceTimers.clear();

    const rewards = this.computeAndPersistRewards(result);
    this.store.finishMatch(this.id, { result, rewards });
    this.broadcast({ t: 'match:ended', result, rewards });
    this.onEnded?.(this);
  }

  /** Human seats only — bots have no profile to reward. */
  private computeAndPersistRewards(result: MatchResult): MatchRewards[] {
    const out: MatchRewards[] = [];
    const seen = new Set<string>();
    for (let mechId = 0; mechId < this.owners.length; mechId++) {
      const profileId = this.owners[mechId];
      if (!profileId || profileId.startsWith('bot:') || seen.has(profileId)) continue;
      const mech = this.state.mechs[mechId];
      if (!mech) continue;
      const profile = this.store.getProfile(profileId);
      if (!profile) continue;

      const outcome: ParticipantOutcome = {
        mechId,
        team: mech.team,
        stats: mech.stats as MechStats,
        survived: mech.alive,
        weaponHits: this.weaponHits.get(mechId) ?? {},
        weaponDirectHits: this.weaponDirectHits.get(mechId) ?? {},
      };
      const applied = applyMatchRewards(profile, result, outcome);
      this.store.saveProfile(applied.profile);
      out.push(applied.rewards);
      seen.add(profileId);
    }
    return out;
  }

  /** Releases timers without emitting anything. Used on shutdown. */
  dispose(): void {
    if (this.turnTimer !== null) this.clearTimer(this.turnTimer);
    this.turnTimer = null;
    for (const h of this.graceTimers.values()) this.clearTimer(h);
    this.graceTimers.clear();
    this.connections.clear();
  }
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export class MatchRegistry {
  private readonly rooms = new Map<string, MatchRoom>();
  /** profileId -> matchId, so a reconnecting socket finds its match. */
  private readonly byProfile = new Map<string, string>();

  add(room: MatchRoom): void {
    this.rooms.set(room.id, room);
    for (const owner of room.owners) {
      if (owner && !owner.startsWith('bot:')) this.byProfile.set(owner, room.id);
    }
  }

  get(matchId: string): MatchRoom | undefined {
    return this.rooms.get(matchId);
  }

  forProfile(profileId: string): MatchRoom | undefined {
    const id = this.byProfile.get(profileId);
    return id ? this.rooms.get(id) : undefined;
  }

  remove(matchId: string): void {
    const room = this.rooms.get(matchId);
    if (!room) return;
    for (const owner of room.owners) {
      if (owner && this.byProfile.get(owner) === matchId) this.byProfile.delete(owner);
    }
    this.rooms.delete(matchId);
  }

  get size(): number {
    return this.rooms.size;
  }

  disposeAll(): void {
    for (const r of this.rooms.values()) r.dispose();
    this.rooms.clear();
    this.byProfile.clear();
  }
}
