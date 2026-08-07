/**
 * Wire contracts between client and server.
 * Shared verbatim by @mech/client and @mech/server — do not fork these types.
 */
import type {
  AiTier,
  GameMode,
  Loadout,
  MatchResult,
  MatchSetup,
  MatchState,
  MechId,
  SimEvent,
  TurnCommand,
} from '@mech/sim';

/** Bumped on any breaking change; mismatched clients are refused at handshake. */
export const PROTOCOL_VERSION = 1;

// ---------------------------------------------------------------------------
// Accounts / auth (HTTP)
// ---------------------------------------------------------------------------

export interface PublicProfile {
  id: string;
  displayName: string;
  level: number;
  xp: number;
  /** XP required to reach the next level. */
  xpToNext: number;
  salvage: number;
  isGuest: boolean;
  stats: CareerStats;
  unlocks: Unlocks;
  /** Saved loadout presets, max 8. */
  presets: LoadoutPreset[];
  createdAt: string;
}

export interface CareerStats {
  matchesPlayed: number;
  wins: number;
  kills: number;
  deaths: number;
  damageDealt: number;
  shotsFired: number;
  directHits: number;
}

export interface Unlocks {
  chassis: string[];
  weapons: string[];
  /** weaponId -> proficiency points, drives Field Refit unlocks. */
  proficiency: Record<string, number>;
}

export interface LoadoutPreset {
  id: string;
  name: string;
  loadout: Loadout;
}

export interface RegisterRequest {
  email: string;
  password: string;
  displayName: string;
}
export interface LoginRequest {
  email: string;
  password: string;
}
export interface GuestRequest {
  displayName: string;
}
export interface AuthResponse {
  token: string;
  profile: PublicProfile;
}

export interface ApiError {
  error: string;
  message: string;
  /** Field-level validation problems for form display. */
  fields?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Lobby
// ---------------------------------------------------------------------------

export interface LobbyPlayer {
  profileId: string;
  displayName: string;
  level: number;
  team: number;
  ready: boolean;
  isHost: boolean;
  aiTier: AiTier | null;
  loadout: Loadout | null;
}

export interface LobbyView {
  id: string;
  code: string;
  mode: GameMode;
  mapId: string;
  hostId: string;
  players: LobbyPlayer[];
  maxPlayers: number;
  countdownSeconds: number | null;
}

// ---------------------------------------------------------------------------
// WebSocket messages
// ---------------------------------------------------------------------------

export type ClientMessage =
  | { t: 'hello'; version: number; token: string }
  | { t: 'lobby:create'; mode: GameMode; mapId: string }
  | { t: 'lobby:join'; code: string }
  | { t: 'lobby:leave' }
  | { t: 'lobby:setLoadout'; loadout: Loadout }
  | { t: 'lobby:setReady'; ready: boolean }
  | { t: 'lobby:addBot'; tier: AiTier; team: number }
  | { t: 'lobby:removeBot'; profileId: string }
  | { t: 'lobby:setTeam'; profileId: string; team: number }
  | { t: 'lobby:setMap'; mapId: string }
  | { t: 'lobby:start' }
  | { t: 'match:command'; command: TurnCommand }
  | { t: 'match:rejoin'; matchId: string }
  | { t: 'match:leave' }
  | { t: 'ping'; nonce: number };

export type ServerMessage =
  | { t: 'welcome'; profile: PublicProfile; version: number }
  | { t: 'error'; code: string; message: string }
  | { t: 'lobby:update'; lobby: LobbyView }
  | { t: 'lobby:closed'; reason: string }
  | { t: 'match:begin'; matchId: string; setup: MatchSetup; snapshot: MatchSnapshot }
  | { t: 'match:resolution'; resolution: TurnResolution }
  | { t: 'match:snapshot'; snapshot: MatchSnapshot }
  | { t: 'match:playerLeft'; mechId: MechId; takenOverByAi: boolean }
  | { t: 'match:ended'; result: MatchResult; rewards: MatchRewards[] }
  | { t: 'pong'; nonce: number };

/** Broadcast after the authority resolves a turn. Clients replay `events` to animate. */
export interface TurnResolution {
  turnIndex: number;
  command: TurnCommand;
  events: SimEvent[];
  /** FNV-1a over the post-resolution state; mismatch = desync. */
  stateHash: number;
}

/**
 * Full state for a joining/rejoining client. Terrain is sent RLE-compressed;
 * everything else is small enough to send plain.
 */
export interface MatchSnapshot {
  matchId: string;
  turnIndex: number;
  /** MatchState with `terrain.solid` replaced by RLE runs and typed arrays as plain arrays. */
  state: SerializedMatchState;
}

export type SerializedMatchState = Omit<MatchState, 'terrain'> & {
  terrain: { width: number; height: number; runs: number[] };
};

export interface MatchRewards {
  profileId: string;
  xpGained: number;
  salvageGained: number;
  newLevel: number | null;
  proficiencyGained: Record<string, number>;
  unlockedIds: string[];
}

// ---------------------------------------------------------------------------
// Transport abstraction — the seam between local and online play
// ---------------------------------------------------------------------------

export interface MatchTransport {
  submit(command: TurnCommand): void;
  onResolution(cb: (r: TurnResolution) => void): () => void;
  onSnapshot(cb: (s: MatchSnapshot) => void): () => void;
  onEnded(cb: (result: MatchResult, rewards: MatchRewards[]) => void): () => void;
  /**
   * Fired when a submitted command is refused without advancing the turn.
   * `reason` is a `CommandRejectReason` (or a transport-level code such as
   * `not_your_turn`). The store clears `commandInFlight` here — without this
   * callback a rejection wedges Fire / Pass forever.
   */
  onRejected(cb: (command: TurnCommand, reason: string) => void): () => void;
  /** Which mech(s) this client controls. Hotseat returns all human mechs. */
  localMechIds(): MechId[];
  disconnect(): void;
}
