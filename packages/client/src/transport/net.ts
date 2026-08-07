/**
 * NetTransport — the same MatchTransport interface over a WebSocket.
 *
 * Nothing above this file knows whether the authority is in this tab or in a datacentre
 * (ARCHITECTURE §5.2). Going online was a transport swap, not a rewrite, precisely
 * because LocalTransport was built against this interface first.
 *
 * Reconnection: the socket is expected to drop. State is small and the server can
 * replay us to current from a `MatchSnapshot`, so a reconnect is a backoff loop plus
 * `match:rejoin` — not a resync protocol.
 */
import type {
  ClientMessage,
  MatchRewards,
  MatchSnapshot,
  MatchTransport,
  ServerMessage,
  TurnResolution,
} from '@mech/protocol';
import { PROTOCOL_VERSION } from '@mech/protocol';
import type { MatchResult, MechId, TurnCommand } from '@mech/sim';

export type NetStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface NetTransportOptions {
  /** Mechs this client drives. Otherwise derived from `match:begin` + our profile. */
  localMechIds?: MechId[];
  /** First reconnect delay in ms; doubles each attempt. */
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  /** Give up after this many consecutive failures. 0 = never give up. */
  maxRetries?: number;
  /** Keepalive interval; 0 disables. */
  pingIntervalMs?: number;
  onStatus?: (status: NetStatus) => void;
  onError?: (code: string, message: string) => void;
  /** Injectable for tests. */
  socketFactory?: (url: string) => WebSocket;
}

export interface NetTransport extends MatchTransport {
  status(): NetStatus;
  matchId(): string | null;
}

export function createNetTransport(
  wsUrl: string,
  token: string,
  matchId?: string,
  options: NetTransportOptions = {},
): NetTransport {
  const backoffBase = options.backoffBaseMs ?? 500;
  const backoffMax = options.backoffMaxMs ?? 15_000;
  const maxRetries = options.maxRetries ?? 0;
  const pingInterval = options.pingIntervalMs ?? 20_000;
  const makeSocket = options.socketFactory ?? ((url: string) => new WebSocket(url));

  const resolutionCbs = new Set<(r: TurnResolution) => void>();
  const snapshotCbs = new Set<(s: MatchSnapshot) => void>();
  const endedCbs = new Set<(result: MatchResult, rewards: MatchRewards[]) => void>();
  const rejectedCbs = new Set<(command: TurnCommand, reason: string) => void>();

  let socket: WebSocket | null = null;
  let status: NetStatus = 'connecting';
  let attempts = 0;
  let disposed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;

  let currentMatchId: string | null = matchId ?? null;
  let lastSnapshot: MatchSnapshot | null = null;
  let myMechIds: MechId[] = options.localMechIds ? [...options.localMechIds] : [];
  let displayName: string | null = null;
  /** Last command we tried to submit — paired with `error` / CommandRejected. */
  let lastSubmitted: TurnCommand | null = null;

  /**
   * Commands submitted while the socket is down are held, not dropped. The server's
   * `turnIndex` check makes this safe: a queued command that has gone stale by the time
   * we reconnect is rejected rather than applied to the wrong turn.
   */
  const outbox: ClientMessage[] = [];

  const emitRejected = (command: TurnCommand, reason: string) => {
    for (const cb of [...rejectedCbs]) cb(command, reason);
  };

  const setStatus = (next: NetStatus) => {
    if (status === next) return;
    status = next;
    options.onStatus?.(next);
  };

  const send = (msg: ClientMessage) => {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(msg));
    } else {
      outbox.push(msg);
    }
  };

  const flushOutbox = () => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    while (outbox.length > 0) {
      const msg = outbox.shift();
      if (msg) socket.send(JSON.stringify(msg));
    }
  };

  const handle = (msg: ServerMessage) => {
    switch (msg.t) {
      case 'welcome':
        displayName = msg.profile.displayName;
        if (msg.version !== PROTOCOL_VERSION) {
          options.onError?.(
            'version_mismatch',
            `server protocol ${msg.version}, client ${PROTOCOL_VERSION}`,
          );
        }
        // Rejoining an in-progress match is the whole reason we remember matchId.
        if (currentMatchId) send({ t: 'match:rejoin', matchId: currentMatchId });
        flushOutbox();
        break;

      case 'match:begin': {
        currentMatchId = msg.matchId;
        if (!options.localMechIds) myMechIds = deriveLocalMechs(msg.setup, displayName);
        lastSnapshot = msg.snapshot;
        for (const cb of [...snapshotCbs]) cb(msg.snapshot);
        break;
      }

      case 'match:snapshot':
        currentMatchId = msg.snapshot.matchId;
        lastSnapshot = msg.snapshot;
        for (const cb of [...snapshotCbs]) cb(msg.snapshot);
        break;

      case 'match:resolution': {
        // Defensive: if a server still broadcasts CommandRejected as a
        // resolution, treat it as a refusal so commandInFlight can clear.
        const refusal = msg.resolution.events.find((e) => e.t === 'CommandRejected');
        if (refusal && refusal.t === 'CommandRejected') {
          emitRejected(msg.resolution.command, refusal.reason);
          break;
        }
        for (const cb of [...resolutionCbs]) cb(msg.resolution);
        break;
      }

      case 'match:ended':
        for (const cb of [...endedCbs]) cb(msg.result, msg.rewards);
        break;

      case 'error':
        if (lastSubmitted && isCommandRejectCode(msg.code)) {
          emitRejected(lastSubmitted, msg.code);
        }
        options.onError?.(msg.code, msg.message);
        break;

      default:
        // lobby:*, pong, match:playerLeft — not this transport's concern.
        break;
    }
  };

  const scheduleReconnect = () => {
    if (disposed) return;
    if (maxRetries > 0 && attempts >= maxRetries) {
      setStatus('closed');
      options.onError?.('reconnect_failed', `gave up after ${attempts} attempts`);
      return;
    }
    // Exponential backoff with jitter, so a server restart doesn't get thundered.
    const delay = Math.min(backoffMax, backoffBase * 2 ** attempts);
    const jittered = delay * (0.75 + Math.random() * 0.5);
    attempts++;
    setStatus('reconnecting');
    reconnectTimer = setTimeout(connect, jittered);
  };

  function connect(): void {
    if (disposed) return;
    reconnectTimer = null;
    setStatus(attempts === 0 ? 'connecting' : 'reconnecting');

    let ws: WebSocket;
    try {
      ws = makeSocket(wsUrl);
    } catch {
      scheduleReconnect();
      return;
    }
    socket = ws;

    ws.onopen = () => {
      attempts = 0;
      setStatus('open');
      // `hello` always comes first; the server replies `welcome`, and only then do we
      // rejoin, so the rejoin is authenticated.
      ws.send(JSON.stringify({ t: 'hello', version: PROTOCOL_VERSION, token } satisfies ClientMessage));
      if (pingInterval > 0) {
        pingTimer = setInterval(() => send({ t: 'ping', nonce: Date.now() & 0xffff }), pingInterval);
      }
    };

    ws.onmessage = (ev: MessageEvent) => {
      let parsed: ServerMessage;
      try {
        parsed = JSON.parse(typeof ev.data === 'string' ? ev.data : '') as ServerMessage;
      } catch {
        options.onError?.('bad_message', 'unparseable server frame');
        return;
      }
      handle(parsed);
    };

    ws.onerror = () => {
      options.onError?.('socket_error', 'websocket error');
    };

    ws.onclose = () => {
      if (pingTimer !== null) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      socket = null;
      if (disposed) {
        setStatus('closed');
        return;
      }
      scheduleReconnect();
    };
  }

  connect();

  return {
    submit(command: TurnCommand) {
      if (disposed) return;
      lastSubmitted = command;
      send({ t: 'match:command', command });
    },

    onResolution(cb) {
      resolutionCbs.add(cb);
      return () => resolutionCbs.delete(cb);
    },

    onSnapshot(cb) {
      snapshotCbs.add(cb);
      if (lastSnapshot) cb(lastSnapshot);
      return () => snapshotCbs.delete(cb);
    },

    onEnded(cb) {
      endedCbs.add(cb);
      return () => endedCbs.delete(cb);
    },

    onRejected(cb) {
      rejectedCbs.add(cb);
      return () => rejectedCbs.delete(cb);
    },

    localMechIds: () => [...myMechIds],

    disconnect() {
      disposed = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      if (pingTimer !== null) clearInterval(pingTimer);
      pingTimer = null;
      if (socket) {
        try {
          send({ t: 'match:leave' });
          socket.close();
        } catch {
          /* already gone */
        }
      }
      socket = null;
      outbox.length = 0;
      lastSubmitted = null;
      resolutionCbs.clear();
      snapshotCbs.clear();
      endedCbs.clear();
      rejectedCbs.clear();
      setStatus('closed');
    },

    status: () => status,
    matchId: () => currentMatchId,
  };
}

/** Codes that mean "your last command was refused; you still own the turn". */
function isCommandRejectCode(code: string): boolean {
  switch (code) {
    case 'match_ended':
    case 'not_awaiting_command':
    case 'turn_index_mismatch':
    case 'stale_turn_index':
    case 'not_active_mech':
    case 'not_your_mech':
    case 'not_your_turn':
    case 'unknown_mech':
    case 'mech_destroyed':
    case 'invalid_hardpoint':
    case 'hardpoint_offline':
    case 'unknown_weapon':
    case 'no_ammo':
    case 'angle_out_of_range':
    case 'power_out_of_range':
    case 'cannot_deploy':
    case 'bad_command':
      return true;
    default:
      return false;
  }
}

/**
 * The protocol doesn't carry "which mechs are yours" explicitly — participants are
 * positional and `MechId` is the participant index. Match our display name against the
 * human participants; the caller can always override via options.
 */
function deriveLocalMechs(
  setup: { participants: { name: string; aiTier: unknown }[] },
  displayName: string | null,
): MechId[] {
  const ids: MechId[] = [];
  for (let i = 0; i < setup.participants.length; i++) {
    const p = setup.participants[i];
    if (p.aiTier === null && displayName !== null && p.name === displayName) ids.push(i);
  }
  return ids;
}
