/**
 * ReplayTransport — a recorded match, driven by the same interface as a live one.
 *
 * A match *is* `{ seed, commands[] }` (ARCHITECTURE §1), so a replay needs no stored
 * state at all: we re-run the real sim over the recorded command log. That also means
 * seeking backwards is just "replay from the start", which is fast enough to be
 * instant at this match length and cannot drift from the original.
 *
 * Powers the replay viewer, spectate-from-start, and the tutorial's scripted scenarios.
 */
import type { MatchRewards, MatchSnapshot, MatchTransport, TurnResolution } from '@mech/protocol';
import { createMatch, hashState, resolveTurn } from '@mech/sim';
import type { ContentBundle, MatchResult, MatchSetup, MatchState, MechId } from '@mech/sim';
import { makeSnapshot } from './serialize.js';

export interface ReplayTransportOptions {
  matchId?: string;
  /** Wall-clock gap between turns during playback. */
  turnIntervalMs?: number;
  /** Injectable timers for tests. */
  scheduler?: (fn: () => void, ms: number) => unknown;
  cancelScheduled?: (handle: unknown) => void;
  /** Reported by `localMechIds()`; a replay viewer controls nothing by default. */
  localMechIds?: MechId[];
}

export interface ReplayTransport extends MatchTransport {
  /** Advance exactly one recorded turn. Returns false at the end of the log. */
  step(): boolean;
  /** Begin automatic playback. `speed` multiplies the turn interval. */
  play(speed?: number): void;
  pause(): void;
  isPlaying(): boolean;
  /** Jump to a turn index, re-simulating from the start. Emits a snapshot. */
  seek(turnIndex: number): void;
  /** Turns consumed so far. */
  position(): number;
  /** Total turns in the log. */
  length(): number;
  getState(): MatchState;
}

export function createReplayTransport(
  setup: MatchSetup,
  commandLog: import('@mech/sim').TurnCommand[],
  content: ContentBundle,
  options: ReplayTransportOptions = {},
): ReplayTransport {
  const matchId = options.matchId ?? `replay-${setup.config.seed}`;
  const interval = options.turnIntervalMs ?? 1200;
  const schedule = options.scheduler ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = options.cancelScheduled ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));

  const resolutionCbs = new Set<(r: TurnResolution) => void>();
  const snapshotCbs = new Set<(s: MatchSnapshot) => void>();
  const endedCbs = new Set<(result: MatchResult, rewards: MatchRewards[]) => void>();
  const rejectedCbs = new Set<(command: import('@mech/sim').TurnCommand, reason: string) => void>();

  let state: MatchState = createMatch(setup, content);
  let cursor = 0;
  let playing = false;
  let timer: unknown = null;
  let speedMultiplier = 1;
  let disposed = false;
  let endedEmitted = false;

  const emitSnapshot = () => {
    const snap = makeSnapshot(matchId, state);
    for (const cb of [...snapshotCbs]) cb(snap);
  };

  const emitEndedIfOver = () => {
    if (endedEmitted || state.phase !== 'ended' || !state.result) return;
    endedEmitted = true;
    const result = state.result;
    for (const cb of [...endedCbs]) cb(result, []);
  };

  /** Apply the next recorded command. Emits a resolution exactly like a live turn. */
  const advance = (emit: boolean): boolean => {
    if (cursor >= commandLog.length || state.phase === 'ended') return false;
    const command = commandLog[cursor];
    const turnIndex = state.turnIndex;
    try {
      const step = resolveTurn(state, command, content);
      state = step.state;
      cursor++;
      if (emit) {
        for (const cb of [...resolutionCbs]) {
          cb({ turnIndex, command, events: step.events, stateHash: hashState(state) });
        }
        emitEndedIfOver();
      }
      return true;
    } catch (err) {
      // A log that no longer resolves means the sim or the content changed under it.
      // That is a real, reportable failure — not something to silently skip past.
      console.error(
        `[replay] command ${cursor} failed to resolve: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      pauseInternal();
      return false;
    }
  };

  function pauseInternal(): void {
    playing = false;
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  }

  const tick = () => {
    timer = null;
    if (disposed || !playing) return;
    if (!advance(true)) {
      pauseInternal();
      return;
    }
    if (cursor >= commandLog.length || state.phase === 'ended') {
      pauseInternal();
      return;
    }
    timer = schedule(tick, Math.max(0, interval / speedMultiplier));
  };

  return {
    // A replay is read-only. Swallowing input here (rather than throwing) is what lets
    // the match UI be mounted unchanged in the replay viewer.
    submit() {
      /* no-op: replays do not accept commands */
    },

    onResolution(cb) {
      resolutionCbs.add(cb);
      return () => resolutionCbs.delete(cb);
    },

    onSnapshot(cb) {
      snapshotCbs.add(cb);
      cb(makeSnapshot(matchId, state));
      return () => snapshotCbs.delete(cb);
    },

    onEnded(cb) {
      endedCbs.add(cb);
      if (state.phase === 'ended' && state.result) cb(state.result, []);
      return () => endedCbs.delete(cb);
    },

    onRejected(cb) {
      rejectedCbs.add(cb);
      return () => rejectedCbs.delete(cb);
    },

    localMechIds: () => [...(options.localMechIds ?? [])],

    disconnect() {
      disposed = true;
      pauseInternal();
      resolutionCbs.clear();
      snapshotCbs.clear();
      endedCbs.clear();
      rejectedCbs.clear();
    },

    step: () => advance(true),

    play(speed = 1) {
      if (disposed || playing) return;
      speedMultiplier = speed > 0 ? speed : 1;
      if (cursor >= commandLog.length || state.phase === 'ended') return;
      playing = true;
      timer = schedule(tick, Math.max(0, interval / speedMultiplier));
    },

    pause: pauseInternal,
    isPlaying: () => playing,

    seek(turnIndex: number) {
      pauseInternal();
      const target = Math.max(0, Math.min(turnIndex, commandLog.length));
      // Rebuild from the seed rather than snapshotting: determinism makes this exact,
      // and it keeps the replay format at "a few KB" instead of megabytes of state.
      state = createMatch(setup, content);
      cursor = 0;
      endedEmitted = false;
      while (cursor < target && advance(false)) {
        /* fast-forward silently */
      }
      emitSnapshot();
      emitEndedIfOver();
    },

    position: () => cursor,
    length: () => commandLog.length,
    getState: () => state,
  };
}
