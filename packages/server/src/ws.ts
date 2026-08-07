/**
 * WebSocket front door: ClientMessage in, ServerMessage out.
 *
 * Handshake contract: the first frame MUST be `hello` carrying a valid token
 * and a matching PROTOCOL_VERSION. Anything else — bad JSON, wrong version,
 * forged token, or a non-hello first frame — is answered with one `error` and
 * the socket is closed.
 */
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '@mech/protocol';
import type { Loadout } from '@mech/sim';
import { CONFIG } from './config.js';
import { verifyToken } from './auth.js';
import { getStore } from './db.js';
import { LobbyManager } from './lobby.js';
import { assertLoadoutLegal } from './loadoutGuard.js';
import { MatchRegistry, MatchRoom } from './matchRoom.js';

const HANDSHAKE_TIMEOUT_MS = 10_000;

interface Session {
  socket: WebSocket;
  profileId: string;
  displayName: string;
  level: number;
  alive: boolean;
  authed: boolean;
}

export interface WsDeps {
  lobbies: LobbyManager;
  matches: MatchRegistry;
}

export function createWsDeps(): WsDeps {
  return { lobbies: new LobbyManager(), matches: new MatchRegistry() };
}

export function attachWebSocketServer(server: HttpServer, deps: WsDeps): WebSocketServer {
  const store = getStore();
  const wss = new WebSocketServer({ server, path: '/ws' });

  /** profileId -> live session. One socket per account; the newest wins. */
  const sessions = new Map<string, Session>();

  const send = (socket: WebSocket, msg: ServerMessage): void => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
  };
  const sendTo = (profileId: string, msg: ServerMessage): void => {
    const s = sessions.get(profileId);
    if (s) send(s.socket, msg);
  };
  const fail = (socket: WebSocket, code: string, message: string, close = false): void => {
    send(socket, { t: 'error', code, message });
    if (close) socket.close(4001, code);
  };

  // Lobby changes fan out to that lobby's members only.
  deps.lobbies.onUpdate((view) => {
    for (const p of view.players) sendTo(p.profileId, { t: 'lobby:update', lobby: view });
  });

  wss.on('connection', (socket: WebSocket, _req: IncomingMessage) => {
    let session: Session | null = null;

    const handshakeTimer = setTimeout(() => {
      if (!session) fail(socket, 'handshake_timeout', 'No hello received.', true);
    }, HANDSHAKE_TIMEOUT_MS);

    socket.on('pong', () => {
      if (session) session.alive = true;
    });

    socket.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(raw)) as ClientMessage;
      } catch {
        fail(socket, 'bad_json', 'Message was not valid JSON.', !session);
        return;
      }
      if (!msg || typeof msg.t !== 'string') {
        fail(socket, 'bad_message', 'Message is missing a type.', !session);
        return;
      }

      // -- handshake --------------------------------------------------------
      if (!session) {
        if (msg.t !== 'hello') {
          fail(socket, 'not_authenticated', 'Send hello first.', true);
          return;
        }
        if (msg.version !== PROTOCOL_VERSION) {
          fail(
            socket,
            'version_mismatch',
            `Server speaks protocol ${PROTOCOL_VERSION}, client sent ${msg.version}.`,
            true,
          );
          return;
        }
        const claims = verifyToken(msg.token);
        if (!claims) {
          fail(socket, 'bad_token', 'Token is invalid or expired.', true);
          return;
        }
        const profile = store.publicProfile(claims.sub);
        if (!profile) {
          fail(socket, 'no_account', 'Account no longer exists.', true);
          return;
        }
        clearTimeout(handshakeTimer);

        // Displace any previous socket for this account.
        const previous = sessions.get(profile.id);
        if (previous && previous.socket !== socket) {
          send(previous.socket, { t: 'error', code: 'session_replaced', message: 'Signed in elsewhere.' });
          previous.socket.close(4002, 'session_replaced');
        }

        session = {
          socket,
          profileId: profile.id,
          displayName: profile.displayName,
          level: profile.level,
          alive: true,
          authed: true,
        };
        sessions.set(profile.id, session);
        send(socket, { t: 'welcome', profile, version: PROTOCOL_VERSION });

        // Reconnecting mid-match? Put them straight back in.
        const room = deps.matches.forProfile(profile.id);
        if (room && !room.ended) {
          room.attach({ profileId: profile.id, send: (m) => send(socket, m) });
        }
        const lobby = deps.lobbies.lobbyOf(profile.id);
        if (lobby) send(socket, { t: 'lobby:update', lobby: deps.lobbies.view(lobby.id)! });
        return;
      }

      handleMessage(session, msg);
    });

    socket.on('close', () => {
      clearTimeout(handshakeTimer);
      if (!session) return;
      if (sessions.get(session.profileId)?.socket === socket) {
        sessions.delete(session.profileId);
      }
      deps.lobbies.disconnect(session.profileId);
      deps.matches.forProfile(session.profileId)?.detach(session.profileId);
    });

    socket.on('error', () => socket.close());
  });

  // -- message dispatch -----------------------------------------------------

  function handleMessage(s: Session, msg: ClientMessage): void {
    const socket = s.socket;
    const me = { profileId: s.profileId, displayName: s.displayName, level: s.level };

    switch (msg.t) {
      case 'hello':
        fail(socket, 'already_authenticated', 'Handshake already completed.');
        return;

      case 'ping':
        send(socket, { t: 'pong', nonce: msg.nonce });
        return;

      case 'lobby:create': {
        const r = deps.lobbies.create(me, msg.mode, msg.mapId);
        if (!r.ok) fail(socket, r.code, r.message);
        return;
      }
      case 'lobby:join': {
        const r = deps.lobbies.join(msg.code, me);
        if (!r.ok) fail(socket, r.code, r.message);
        else send(socket, { t: 'lobby:update', lobby: deps.lobbies.view(r.value.id)! });
        return;
      }
      case 'lobby:leave': {
        const r = deps.lobbies.leave(s.profileId);
        if (!r.ok) fail(socket, r.code, r.message);
        else send(socket, { t: 'lobby:closed', reason: 'left' });
        return;
      }
      case 'lobby:setLoadout': {
        const profile = getStore().getProfile(s.profileId);
        if (!profile) {
          fail(socket, 'not_found', 'No such profile.');
          return;
        }
        const legal = assertLoadoutLegal(msg.loadout as Loadout, profile.unlocks);
        if (!legal.ok) {
          fail(socket, legal.code, legal.message);
          return;
        }
        const r = deps.lobbies.setLoadout(s.profileId, msg.loadout as Loadout);
        if (!r.ok) fail(socket, r.code, r.message);
        return;
      }
      case 'lobby:setReady': {
        const r = deps.lobbies.setReady(s.profileId, msg.ready);
        if (!r.ok) fail(socket, r.code, r.message);
        return;
      }
      case 'lobby:addBot': {
        const r = deps.lobbies.addBot(s.profileId, msg.tier, msg.team);
        if (!r.ok) fail(socket, r.code, r.message);
        return;
      }
      case 'lobby:removeBot': {
        const r = deps.lobbies.removeBot(s.profileId, msg.profileId);
        if (!r.ok) fail(socket, r.code, r.message);
        return;
      }
      case 'lobby:setTeam': {
        const r = deps.lobbies.setTeam(s.profileId, msg.profileId, msg.team);
        if (!r.ok) fail(socket, r.code, r.message);
        return;
      }
      case 'lobby:setMap': {
        const r = deps.lobbies.setMap(s.profileId, msg.mapId);
        if (!r.ok) fail(socket, r.code, r.message);
        return;
      }
      case 'lobby:start': {
        const lobby = deps.lobbies.lobbyOf(s.profileId);
        if (!lobby) {
          fail(socket, 'not_in_lobby', 'You are not in a lobby.');
          return;
        }
        const seats = lobby.players.map((p) => (p.isBot ? null : p.profileId));
        const r = deps.lobbies.start(s.profileId);
        if (!r.ok) {
          fail(socket, r.code, r.message);
          return;
        }
        let room: MatchRoom;
        try {
          room = new MatchRoom(r.value.setup, seats, {
            matchId: r.value.matchId,
            onEnded: (finished) => {
              setTimeout(() => deps.matches.remove(finished.id), 60_000).unref?.();
            },
          });
        } catch (err) {
          fail(socket, 'match_start_failed', (err as Error).message);
          return;
        }
        deps.matches.add(room);
        for (const seat of seats) {
          if (!seat) continue;
          const member = sessions.get(seat);
          if (member) room.attach({ profileId: seat, send: (m) => send(member.socket, m) });
        }
        room.begin();
        return;
      }

      case 'match:command': {
        const room = deps.matches.forProfile(s.profileId);
        if (!room) {
          fail(socket, 'not_in_match', 'You are not in a match.');
          return;
        }
        const r = room.submit(s.profileId, msg.command);
        if (!r.ok) fail(socket, r.code, r.message);
        return;
      }
      case 'match:rejoin': {
        const room = deps.matches.get(msg.matchId);
        if (!room || room.ended) {
          fail(socket, 'no_such_match', 'That match is not active.');
          return;
        }
        const joined = room.rejoin({ profileId: s.profileId, send: (m) => send(socket, m) });
        if (!joined) fail(socket, 'not_a_participant', 'You are not in that match.');
        return;
      }
      case 'match:leave': {
        deps.matches.forProfile(s.profileId)?.detach(s.profileId);
        return;
      }

      default: {
        const never: never = msg;
        fail(socket, 'unknown_message', `Unrecognised message ${JSON.stringify(never)}.`);
      }
    }
  }

  // -- heartbeat ------------------------------------------------------------

  const heartbeat = setInterval(() => {
    for (const [profileId, s] of sessions) {
      if (!s.alive) {
        sessions.delete(profileId);
        s.socket.terminate();
        continue;
      }
      s.alive = false;
      try {
        s.socket.ping();
      } catch {
        sessions.delete(profileId);
      }
    }
  }, CONFIG.heartbeatMs);
  heartbeat.unref?.();

  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}
