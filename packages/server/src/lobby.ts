/**
 * In-memory lobbies keyed by a 6-character join code.
 *
 * This module is deliberately free of any runtime dependency on the sim: it
 * manipulates plain lobby records and, on `start`, hands back a `MatchSetup`
 * for the caller to feed to `createMatch`. That keeps it trivially testable.
 */
import { randomInt, randomUUID } from 'node:crypto';
import type { AiTier, GameMode, Loadout, MapDefId, MatchSetup, TeamId } from '@mech/sim';
import type { LobbyPlayer, LobbyView } from '@mech/protocol';

/** Ambiguous glyphs (0/O, 1/I) omitted so codes survive being read aloud. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

export const MAX_PLAYERS_BY_MODE: Record<GameMode, number> = {
  skirmish: 8,
  squad: 8,
  siege: 8,
  duel: 2,
  proving: 1,
};

export const DEFAULT_TURN_TIME_TICKS = 20 * 60; // 20 seconds at 60 Hz

export type LobbyResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string };

const fail = (code: string, message: string): LobbyResult<never> => ({ ok: false, code, message });
const ok = <T,>(value: T): LobbyResult<T> => ({ ok: true, value });

export interface LobbyMember extends LobbyPlayer {
  /** Bots are `bot:<uuid>` and have no connection. */
  isBot: boolean;
}

export interface Lobby {
  id: string;
  code: string;
  mode: GameMode;
  mapId: MapDefId;
  hostId: string;
  players: LobbyMember[];
  createdAt: number;
  /** Set once `start` succeeds; the lobby is then closed to further mutation. */
  startedMatchId: string | null;
}

export interface JoiningPlayer {
  profileId: string;
  displayName: string;
  level: number;
}

export interface LobbyManagerOptions {
  /** Injectable for deterministic tests. */
  randomCode?: () => string;
  randomSeed?: () => number;
  now?: () => number;
}

export class LobbyManager {
  private readonly byId = new Map<string, Lobby>();
  private readonly byCode = new Map<string, string>();
  /** profileId -> lobbyId. A player may be in at most one lobby. */
  private readonly membership = new Map<string, string>();

  private readonly updateHandlers = new Set<(lobby: LobbyView) => void>();
  private readonly closeHandlers = new Set<(lobbyId: string, reason: string) => void>();

  private readonly randomCode: () => string;
  private readonly randomSeed: () => number;
  private readonly now: () => number;

  constructor(opts: LobbyManagerOptions = {}) {
    this.randomCode = opts.randomCode ?? defaultRandomCode;
    this.randomSeed = opts.randomSeed ?? (() => randomInt(0, 2 ** 31 - 1));
    this.now = opts.now ?? (() => Date.now());
  }

  // -- subscriptions --------------------------------------------------------

  onUpdate(cb: (lobby: LobbyView) => void): () => void {
    this.updateHandlers.add(cb);
    return () => this.updateHandlers.delete(cb);
  }

  onClosed(cb: (lobbyId: string, reason: string) => void): () => void {
    this.closeHandlers.add(cb);
    return () => this.closeHandlers.delete(cb);
  }

  private broadcast(lobby: Lobby): void {
    const view = toView(lobby);
    for (const cb of this.updateHandlers) cb(view);
  }

  private close(lobby: Lobby, reason: string): void {
    for (const p of lobby.players) this.membership.delete(p.profileId);
    this.byId.delete(lobby.id);
    this.byCode.delete(lobby.code);
    for (const cb of this.closeHandlers) cb(lobby.id, reason);
  }

  // -- lookups --------------------------------------------------------------

  get(lobbyId: string): Lobby | undefined {
    return this.byId.get(lobbyId);
  }

  getByCode(code: string): Lobby | undefined {
    const id = this.byCode.get(normalizeCode(code));
    return id ? this.byId.get(id) : undefined;
  }

  lobbyOf(profileId: string): Lobby | undefined {
    const id = this.membership.get(profileId);
    return id ? this.byId.get(id) : undefined;
  }

  view(lobbyId: string): LobbyView | undefined {
    const l = this.byId.get(lobbyId);
    return l ? toView(l) : undefined;
  }

  get size(): number {
    return this.byId.size;
  }

  // -- mutations ------------------------------------------------------------

  create(host: JoiningPlayer, mode: GameMode, mapId: MapDefId): LobbyResult<Lobby> {
    if (!(mode in MAX_PLAYERS_BY_MODE)) return fail('bad_mode', `Unknown mode "${mode}".`);
    if (this.membership.has(host.profileId)) {
      return fail('already_in_lobby', 'Leave your current lobby first.');
    }

    let code = this.randomCode();
    let guard = 0;
    while (this.byCode.has(code)) {
      if (++guard > 100) return fail('no_code', 'Could not allocate a join code.');
      code = this.randomCode();
    }

    const lobby: Lobby = {
      id: randomUUID(),
      code,
      mode,
      mapId,
      hostId: host.profileId,
      players: [makeMember(host, 0, true)],
      createdAt: this.now(),
      startedMatchId: null,
    };
    this.byId.set(lobby.id, lobby);
    this.byCode.set(lobby.code, lobby.id);
    this.membership.set(host.profileId, lobby.id);
    this.broadcast(lobby);
    return ok(lobby);
  }

  join(code: string, player: JoiningPlayer): LobbyResult<Lobby> {
    const lobby = this.getByCode(code);
    if (!lobby) return fail('no_such_lobby', 'No lobby with that code.');
    if (lobby.startedMatchId) return fail('already_started', 'That match has already started.');
    if (this.membership.has(player.profileId)) {
      const existing = this.membership.get(player.profileId);
      if (existing === lobby.id) return ok(lobby);
      return fail('already_in_lobby', 'Leave your current lobby first.');
    }
    const max = MAX_PLAYERS_BY_MODE[lobby.mode];
    if (lobby.players.length >= max) return fail('lobby_full', 'That lobby is full.');

    lobby.players.push(makeMember(player, this.suggestTeam(lobby), false));
    this.membership.set(player.profileId, lobby.id);
    this.broadcast(lobby);
    return ok(lobby);
  }

  /**
   * Removes a player. If they were the host, the earliest-joined remaining
   * human is promoted; if no humans remain the lobby is closed.
   */
  leave(profileId: string): LobbyResult<Lobby | null> {
    const lobby = this.lobbyOf(profileId);
    if (!lobby) return fail('not_in_lobby', 'You are not in a lobby.');

    lobby.players = lobby.players.filter((p) => p.profileId !== profileId);
    this.membership.delete(profileId);

    const humans = lobby.players.filter((p) => !p.isBot);
    if (humans.length === 0) {
      this.close(lobby, 'empty');
      return ok(null);
    }

    if (lobby.hostId === profileId) {
      // Host migration: promote the longest-standing human still present.
      const next = humans[0];
      lobby.hostId = next.profileId;
      for (const p of lobby.players) p.isHost = p.profileId === next.profileId;
    }

    this.broadcast(lobby);
    return ok(lobby);
  }

  setLoadout(profileId: string, loadout: Loadout): LobbyResult<Lobby> {
    const lobby = this.lobbyOf(profileId);
    if (!lobby) return fail('not_in_lobby', 'You are not in a lobby.');
    const me = lobby.players.find((p) => p.profileId === profileId)!;
    me.loadout = loadout;
    // Changing kit clears ready so nobody starts with a stale loadout.
    me.ready = false;
    this.broadcast(lobby);
    return ok(lobby);
  }

  setReady(profileId: string, ready: boolean): LobbyResult<Lobby> {
    const lobby = this.lobbyOf(profileId);
    if (!lobby) return fail('not_in_lobby', 'You are not in a lobby.');
    const me = lobby.players.find((p) => p.profileId === profileId)!;
    if (ready && !me.loadout) return fail('no_loadout', 'Choose a loadout before readying up.');
    if (ready && me.loadout && !me.loadout.hardpoints.some((w) => w !== null)) {
      return fail('unarmed', 'Equip at least one weapon before readying up.');
    }
    me.ready = ready;
    this.broadcast(lobby);
    return ok(lobby);
  }

  addBot(hostId: string, tier: AiTier, team: TeamId, loadout: Loadout | null = null): LobbyResult<LobbyMember> {
    const lobby = this.lobbyOf(hostId);
    if (!lobby) return fail('not_in_lobby', 'You are not in a lobby.');
    if (lobby.hostId !== hostId) return fail('not_host', 'Only the host may add bots.');
    if (lobby.players.length >= MAX_PLAYERS_BY_MODE[lobby.mode]) {
      return fail('lobby_full', 'That lobby is full.');
    }
    const index = lobby.players.filter((p) => p.isBot).length + 1;
    const bot: LobbyMember = {
      profileId: `bot:${randomUUID()}`,
      displayName: `${capitalize(tier)} Bot ${index}`,
      level: 1,
      team,
      ready: true,
      isHost: false,
      aiTier: tier,
      loadout,
      isBot: true,
    };
    lobby.players.push(bot);
    this.broadcast(lobby);
    return ok(bot);
  }

  removeBot(hostId: string, botProfileId: string): LobbyResult<Lobby> {
    const lobby = this.lobbyOf(hostId);
    if (!lobby) return fail('not_in_lobby', 'You are not in a lobby.');
    if (lobby.hostId !== hostId) return fail('not_host', 'Only the host may remove bots.');
    const target = lobby.players.find((p) => p.profileId === botProfileId);
    if (!target || !target.isBot) return fail('no_such_bot', 'No such bot in this lobby.');
    lobby.players = lobby.players.filter((p) => p.profileId !== botProfileId);
    this.broadcast(lobby);
    return ok(lobby);
  }

  /** Host may move anyone; a player may move themselves. */
  setTeam(actorId: string, targetProfileId: string, team: TeamId): LobbyResult<Lobby> {
    const lobby = this.lobbyOf(actorId);
    if (!lobby) return fail('not_in_lobby', 'You are not in a lobby.');
    if (lobby.hostId !== actorId && actorId !== targetProfileId) {
      return fail('not_host', 'Only the host may move other players.');
    }
    const target = lobby.players.find((p) => p.profileId === targetProfileId);
    if (!target) return fail('no_such_player', 'No such player in this lobby.');
    if (!Number.isInteger(team) || team < 0 || team > 7) {
      return fail('bad_team', 'Team must be between 0 and 7.');
    }
    target.team = team;
    target.ready = target.isBot;
    this.broadcast(lobby);
    return ok(lobby);
  }

  setMap(hostId: string, mapId: MapDefId): LobbyResult<Lobby> {
    const lobby = this.lobbyOf(hostId);
    if (!lobby) return fail('not_in_lobby', 'You are not in a lobby.');
    if (lobby.hostId !== hostId) return fail('not_host', 'Only the host may change the map.');
    lobby.mapId = mapId;
    // The map is part of the deal everyone agreed to; changing it un-readies.
    for (const p of lobby.players) if (!p.isBot) p.ready = false;
    this.broadcast(lobby);
    return ok(lobby);
  }

  /**
   * Validates start conditions and produces the `MatchSetup`. The lobby is
   * marked started and removed; the caller owns the match room from here.
   */
  start(
    hostId: string,
    opts: { matchId?: string; defaultLoadout?: Loadout; seed?: number } = {},
  ): LobbyResult<{ lobby: Lobby; matchId: string; setup: MatchSetup }> {
    const lobby = this.lobbyOf(hostId);
    if (!lobby) return fail('not_in_lobby', 'You are not in a lobby.');
    if (lobby.hostId !== hostId) return fail('not_host', 'Only the host may start the match.');
    if (lobby.startedMatchId) return fail('already_started', 'That match has already started.');

    const minPlayers = lobby.mode === 'proving' ? 1 : 2;
    if (lobby.players.length < minPlayers) {
      return fail('not_enough_players', `Need at least ${minPlayers} participants.`);
    }

    const unready = lobby.players.filter((p) => !p.isBot && !p.ready && p.profileId !== hostId);
    if (unready.length > 0) {
      return fail('not_ready', `${unready.map((p) => p.displayName).join(', ')} not ready.`);
    }

    const missingKit = lobby.players.filter((p) => !p.loadout && !opts.defaultLoadout);
    if (missingKit.length > 0) {
      return fail(
        'no_loadout',
        `${missingKit.map((p) => p.displayName).join(', ')} has no loadout.`,
      );
    }

    // Team modes need at least two distinct teams to have a win condition.
    if ((lobby.mode === 'squad' || lobby.mode === 'siege') && lobby.players.length >= 2) {
      const teams = new Set(lobby.players.map((p) => p.team));
      if (teams.size < 2) return fail('one_team', 'A team mode needs at least two teams.');
    }

    const matchId = opts.matchId ?? randomUUID();
    const setup: MatchSetup = {
      config: {
        mode: lobby.mode,
        mapId: lobby.mapId,
        seed: opts.seed ?? this.randomSeed(),
        turnTimeTicks: DEFAULT_TURN_TIME_TICKS,
        // Delay is off in skirmish per the GDD.
        delayEnabled: lobby.mode !== 'skirmish' && lobby.mode !== 'proving',
        siegeEventInterval: lobby.mode === 'siege' ? 3 : 0,
        friendlyFire: lobby.mode === 'skirmish' || lobby.mode === 'duel',
      },
      participants: lobby.players.map((p) => ({
        name: p.displayName,
        // FFA modes give everyone their own team.
        team: lobby.mode === 'skirmish' || lobby.mode === 'duel' ? p.team : p.team,
        loadout: (p.loadout ?? opts.defaultLoadout)!,
        aiTier: p.aiTier,
      })),
    };

    lobby.startedMatchId = matchId;
    this.broadcast(lobby);
    for (const p of lobby.players) this.membership.delete(p.profileId);
    this.byId.delete(lobby.id);
    this.byCode.delete(lobby.code);

    return ok({ lobby, matchId, setup });
  }

  /** Called when a socket drops; identical to an explicit leave. */
  disconnect(profileId: string): void {
    if (this.membership.has(profileId)) this.leave(profileId);
  }

  private suggestTeam(lobby: Lobby): TeamId {
    if (lobby.mode === 'skirmish' || lobby.mode === 'duel' || lobby.mode === 'proving') {
      // FFA: every mech its own team. Take the lowest free slot.
      const used = new Set(lobby.players.map((p) => p.team));
      let t = 0;
      while (used.has(t)) t++;
      return t;
    }
    // Team modes: balance across teams 0 and 1.
    const a = lobby.players.filter((p) => p.team === 0).length;
    const b = lobby.players.filter((p) => p.team === 1).length;
    return a <= b ? 0 : 1;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function toView(lobby: Lobby): LobbyView {
  return {
    id: lobby.id,
    code: lobby.code,
    mode: lobby.mode,
    mapId: lobby.mapId,
    hostId: lobby.hostId,
    players: lobby.players.map(
      ({ profileId, displayName, level, team, ready, isHost, aiTier, loadout }) => ({
        profileId,
        displayName,
        level,
        team,
        ready,
        isHost,
        aiTier,
        loadout,
      }),
    ),
    maxPlayers: MAX_PLAYERS_BY_MODE[lobby.mode],
    countdownSeconds: null,
  };
}

function makeMember(p: JoiningPlayer, team: TeamId, isHost: boolean): LobbyMember {
  return {
    profileId: p.profileId,
    displayName: p.displayName,
    level: p.level,
    team,
    ready: false,
    isHost,
    aiTier: null,
    loadout: null,
    isBot: false,
  };
}

export function defaultRandomCode(): string {
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    out += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
