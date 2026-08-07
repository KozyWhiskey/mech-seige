/**
 * LocalTransport — the authoritative sim, in-process.
 *
 * This is the same code path the server runs (ARCHITECTURE §5.2): validate the command,
 * `resolveTurn`, hash, broadcast. Nothing about the UI above it knows the difference
 * between this and a WebSocket, which is the entire point of the seam — if the boundary
 * is ever leaky, hotseat breaks immediately and loudly.
 *
 * Powers hotseat, vs-AI, and Proving Grounds. Bot turns are resolved here too, spaced
 * out by a small delay so the presentation layer has something to animate between.
 *
 * **Presentation gate:** `chooseCommand` runs real headless sims on the *main thread*
 * (there is no worker for local play). If we solve the next bot while the player's
 * shell is still animating, the frame loop freezes mid-arc and even F12 dies. The
 * store marks the gate busy/idle around the resolution queue so bot solves only run
 * between presentations.
 */
import type { MatchRewards, MatchTransport, TurnResolution } from '@mech/protocol';
import { createBotController, type BotController } from '@mech/ai';
import { createMatch, hashState, resolveTurn } from '@mech/sim';
import type {
  AiTier,
  ContentBundle,
  MatchResult,
  MatchSetup,
  MatchState,
  MechId,
  TurnCommand,
} from '@mech/sim';
import { makeSnapshot } from './serialize.js';

export interface LocalTransportOptions {
  /** Pause before a bot's turn resolves, so its shot doesn't stomp the previous one. */
  aiThinkDelayMs?: number;
  /** Stable id for snapshots. Defaults to a seed-derived string. */
  matchId?: string;
  /** Injectable timer, so tests can run a whole match synchronously. */
  scheduler?: (fn: () => void, ms: number) => unknown;
  cancelScheduled?: (handle: unknown) => void;
  /** Called when a submitted command is rejected. Defaults to a console warning. */
  onRejected?: (command: TurnCommand, reason: string) => void;
}

export interface LocalTransport extends MatchTransport {
  /** Current authoritative state. Read-only to callers — do not mutate. */
  getState(): MatchState;
  /** Resolve any pending bot turns immediately, ignoring the think delay. */
  flushAiTurns(): void;
  /** Presentation queue started playing — hold the next bot solve. */
  notifyPresentationBusy(): void;
  /** Presentation queue idle — bot solves may run. */
  notifyPresentationIdle(): void;
}

export function createLocalTransport(
  setup: MatchSetup,
  content: ContentBundle,
  localMechIds: MechId[],
  options: LocalTransportOptions = {},
): LocalTransport {
  const thinkDelay = options.aiThinkDelayMs ?? 450;
  const schedule = options.scheduler ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = options.cancelScheduled ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));

  let state: MatchState = createMatch(setup, content);
  const matchId = options.matchId ?? `local-${setup.config.seed}`;

  const resolutionCbs = new Set<(r: TurnResolution) => void>();
  const snapshotCbs = new Set<(s: import('@mech/protocol').MatchSnapshot) => void>();
  const endedCbs = new Set<(result: MatchResult, rewards: MatchRewards[]) => void>();
  const rejectedCbs = new Set<(command: TurnCommand, reason: string) => void>();

  const bots = new Map<AiTier, BotController>();
  const botFor = (tier: AiTier): BotController => {
    let bot = bots.get(tier);
    if (!bot) {
      bot = createBotController(tier);
      bots.set(tier, bot);
    }
    return bot;
  };

  let pending: unknown = null;
  let disposed = false;
  let endedEmitted = false;
  let presentationBusy = false;
  let presentationWaiters: Array<() => void> = [];
  let aiPumpGen = 0;

  // -------------------------------------------------------------------------

  const emitRejected = (command: TurnCommand, reason: string) => {
    (options.onRejected ?? defaultReject)(command, reason);
    for (const cb of [...rejectedCbs]) cb(command, reason);
  };
  const emitResolution = (r: TurnResolution) => {
    for (const cb of [...resolutionCbs]) cb(r);
  };
  const emitSnapshot = () => {
    const snap = makeSnapshot(matchId, state);
    for (const cb of [...snapshotCbs]) cb(snap);
  };
  const emitEndedIfOver = () => {
    if (endedEmitted || state.phase !== 'ended' || !state.result) return;
    endedEmitted = true;
    const result = state.result;
    for (const cb of [...endedCbs]) cb(result, localRewards(state));
  };

  const waitForPresentationIdle = (): Promise<void> => {
    if (!presentationBusy) return Promise.resolve();
    return new Promise((resolve) => {
      presentationWaiters.push(resolve);
    });
  };

  /**
   * The authority check. Mirrors the server's gate (ARCHITECTURE §5.1) *before* the
   * sim sees the command; the sim performs its own validation too, and disagreement
   * between the two is a bug worth hearing about.
   */
  const reject = (command: TurnCommand): string | null => {
    if (state.phase === 'ended') return 'match_ended';
    if (command.turnIndex !== state.turnIndex) return 'turn_index_mismatch';
    if (command.mechId !== state.activeMechId) return 'not_active_mech';
    const mech = state.mechs[command.mechId];
    if (!mech) return 'unknown_mech';
    if (!mech.alive) return 'mech_destroyed';
    return null;
  };

  const applyCommand = (command: TurnCommand): boolean => {
    const reason = reject(command);
    if (reason) {
      emitRejected(command, reason);
      return false;
    }

    let next: MatchState;
    let events;
    try {
      const step = resolveTurn(state, command, content);
      next = step.state;
      events = step.events;
    } catch (err) {
      emitRejected(command, err instanceof Error ? err.message : 'sim rejected the command');
      return false;
    }

    /**
     * `resolveTurn` never throws on bad input — it returns the state unchanged
     * plus a `CommandRejected` event. The catch above therefore never fires for
     * a validation failure, and this used to return `true`: the turn did not
     * advance, `onRejected` was never called, and the renderer has no
     * `CommandRejected` case, so the player pressed Fire and got total silence.
     */
    const refusal = events.find((e) => e.t === 'CommandRejected');
    if (refusal && refusal.t === 'CommandRejected') {
      emitRejected(command, refusal.reason);
      return false;
    }

    const turnIndex = state.turnIndex;
    state = next;

    emitResolution({ turnIndex, command, events, stateHash: hashState(state) });
    // Post-turn state is pulled via transport.getState() after animation completes
    // (store playResolution). Do not emitSnapshot here — it races ahead of
    // animating=true and would adopt state before the shot plays.
    emitEndedIfOver();
    return true;
  };

  // -------------------------------------------------------------------------
  // AI pump
  // -------------------------------------------------------------------------

  const activeIsBot = (): AiTier | null => {
    if (state.phase === 'ended') return null;
    const mech = state.mechs[state.activeMechId];
    if (!mech || !mech.alive) return null;
    if (localMechIds.includes(mech.id)) return null;
    return mech.aiTier;
  };

  const resolveOneBotTurn = (): void => {
    const tierNow = activeIsBot();
    if (tierNow === null) return;

    const mechId = state.activeMechId;
    const command = botFor(tierNow).chooseCommand(state, mechId, content);
    const ok = applyCommand(command);
    if (!ok) {
      // A bot that cannot produce a legal command must not stall the match.
      applyCommand({
        turnIndex: state.turnIndex,
        mechId,
        moves: [],
        jump: false,
        hardpointIndex: 0,
        angleDeg: 45,
        power: 0,
        passed: true,
      });
    }
  };

  /**
   * Keep resolving turns while the active mech is AI-controlled, so play flows back to
   * a local human (or the match ends) without the UI having to orchestrate anything.
   */
  const pumpAi = (immediate: boolean): void => {
    if (disposed) return;
    if (activeIsBot() === null) return;

    // Tests / flushAiTurns: drain synchronously. No presentation to protect.
    if (immediate || thinkDelay <= 0) {
      if (pending !== null) {
        cancel(pending);
        pending = null;
      }
      while (!disposed && activeIsBot() !== null) resolveOneBotTurn();
      return;
    }

    if (pending !== null) return;
    const gen = ++aiPumpGen;
    const run = () => {
      pending = null;
      if (disposed || gen !== aiPumpGen) return;
      void (async () => {
        // Hold until the current shell finishes animating — chooseCommand is a
        // multi-sim sync cost on the main thread and will freeze mid-flight.
        await waitForPresentationIdle();
        if (disposed || gen !== aiPumpGen) return;
        // One macrotask so the last painted frame can commit before we block.
        await new Promise<void>((r) => setTimeout(r, 0));
        if (disposed || gen !== aiPumpGen) return;
        if (activeIsBot() === null) return;
        resolveOneBotTurn();
        pumpAi(false);
      })();
    };
    pending = schedule(run, thinkDelay);
  };

  // A match can legitimately open on a bot's turn (vs-AI where the bot moves first),
  // so prime the pump once construction is complete and callbacks can be attached.
  pending = schedule(() => {
    pending = null;
    emitSnapshot();
    emitEndedIfOver();
    pumpAi(false);
  }, 0);

  // -------------------------------------------------------------------------

  return {
    submit(command) {
      if (disposed) return;
      if (applyCommand(command)) pumpAi(false);
    },

    onResolution(cb) {
      resolutionCbs.add(cb);
      return () => resolutionCbs.delete(cb);
    },

    onSnapshot(cb) {
      snapshotCbs.add(cb);
      // A late subscriber gets the current world immediately rather than waiting for
      // the next turn to learn what the board looks like.
      cb(makeSnapshot(matchId, state));
      return () => snapshotCbs.delete(cb);
    },

    onEnded(cb) {
      endedCbs.add(cb);
      if (state.phase === 'ended' && state.result) cb(state.result, localRewards(state));
      return () => endedCbs.delete(cb);
    },

    onRejected(cb) {
      rejectedCbs.add(cb);
      return () => rejectedCbs.delete(cb);
    },

    localMechIds: () => [...localMechIds],

    disconnect() {
      disposed = true;
      aiPumpGen++;
      if (pending !== null) cancel(pending);
      pending = null;
      presentationBusy = false;
      for (const w of presentationWaiters.splice(0)) w();
      resolutionCbs.clear();
      snapshotCbs.clear();
      endedCbs.clear();
      rejectedCbs.clear();
    },

    getState: () => state,

    flushAiTurns() {
      if (pending !== null) {
        cancel(pending);
        pending = null;
      }
      aiPumpGen++;
      // Tests ignore the presentation gate and drain immediately.
      presentationBusy = false;
      for (const w of presentationWaiters.splice(0)) w();
      pumpAi(true);
    },

    notifyPresentationBusy() {
      presentationBusy = true;
    },

    notifyPresentationIdle() {
      presentationBusy = false;
      const waiters = presentationWaiters.splice(0);
      for (const w of waiters) w();
    },
  };
}

/**
 * Local play awards nothing — progression is server-authoritative. Returning an empty
 * array keeps the `onEnded` signature identical across transports so the results screen
 * needs no special case.
 */
function localRewards(_state: MatchState): MatchRewards[] {
  return [];
}

function defaultReject(command: TurnCommand, reason: string): void {
  console.warn(`[local] rejected command for mech ${command.mechId}: ${reason}`);
}
