/**
 * Mech Siege — canonical simulation contracts.
 *
 * THIS FILE IS THE SPINE OF THE PROJECT. Every other package builds against it.
 * Changing a type here is a cross-cutting change; treat it as an API break.
 *
 * Rules for this package (enforced by lint + CI):
 *   - No imports outside `packages/sim`.
 *   - No DOM, no Node builtins, no `Math.random()`, no `Date.now()`.
 *   - All gameplay arithmetic is fixed-point (`Fixed`), never raw floats.
 */

// ---------------------------------------------------------------------------
// Fixed-point
// ---------------------------------------------------------------------------

/** Q16.16 signed fixed-point, stored in an int32. Never do raw math on this — use `fixed/`. */
export type Fixed = number & { readonly __brand: 'Fixed' };

export const FIXED_SHIFT = 16;
export const FIXED_ONE = 1 << FIXED_SHIFT; // 65536

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

export type MechId = number; // dense index into MatchState.mechs
export type ProjectileId = number;
export type TeamId = number; // 0 = FFA (every mech its own team)
export type WeaponDefId = string;
export type ChassisDefId = string;
export type MapDefId = string;

export type SlotSize = 'S' | 'M' | 'L';
export type WeaponFamily = 'ballistic' | 'energy' | 'missile' | 'utility';
export type MechSection = 'legs' | 'torso' | 'arms';

/** Terrain material ids. 0 is always air. */
export const enum Material {
  Air = 0,
  Dirt = 1,
  Rock = 2,
  Scrap = 3,
  Concrete = 4,
  Bedrock = 5, // indestructible map floor/border
}

// ---------------------------------------------------------------------------
// Content definitions (data, supplied by @mech/content — sim only consumes them)
// ---------------------------------------------------------------------------

export interface WeaponDef {
  id: WeaponDefId;
  name: string;
  family: WeaponFamily;
  slot: SlotSize;
  /** Base damage at the point of detonation. */
  damage: number;
  /** Radius in world pixels over which damage falls off to zero. */
  splashRadius: number;
  /** Multiplier applied when the projectile strikes a mech directly. */
  directMultiplier: number;
  /** Heat added to the firing mech, 0-100 scale. */
  heat: number;
  /** Shots per match. -1 = unlimited (energy weapons). */
  ammo: number;
  /** Delay/turn-order cost. Higher = your next turn comes later. */
  cycleCost: number;
  /** 0 = immune to wind (gauss/beam), 1 = fully affected. */
  windCoefficient: number;
  /** Air resistance per tick. 0 = vacuum ballistic. */
  dragCoefficient: number;
  /** Multiplier on crater size relative to splashRadius. */
  terrainDamage: number;
  /** Number of sub-projectiles fired (LRM swarm = 8). */
  projectiles: number;
  /** Angular spread in degrees across sub-projectiles. */
  spreadDegrees: number;
  /** Muzzle velocity multiplier applied to the player's power input. */
  velocityScale: number;
  /** Weapons that pierce terrain rather than detonating on it (Beam Lance). */
  terrainPiercePixels: number;
  /**
   * Horizontal shove (world pixels) applied to a mech on a *direct* hit.
   * Sign follows the projectile's inbound direction. 0 / omitted = none.
   */
  knockbackPixels?: number;
  /** Utility behaviour, present only when family === 'utility'. */
  utility?: UtilityEffect;
  vfx: string;
  sfx: { launch: string; impact: string };
  /** Short player-facing description shown in the loadout screen. */
  description: string;
}

export type UtilityEffect =
  | { kind: 'repair'; amount: number }
  | { kind: 'terraform'; width: number; height: number; material: Material }
  | { kind: 'emp'; heatAdded: number; radius: number }
  | { kind: 'shield'; absorb: number; turns: number };

export interface ChassisDef {
  id: ChassisDefId;
  name: string;
  className: 'Scout' | 'Skirmisher' | 'Bulwark' | 'Siege';
  tons: number;
  /** Hardpoint slot sizes, in display order. */
  hardpoints: SlotSize[];
  /** Core/torso integrity. Legs = 40%, arms = 35% of this (see ARMOR_RATIOS). */
  armor: number;
  /** Actuator charge available per turn; movement consumes it. */
  moveBudget: number;
  /** Heat removed at the start of each of this mech's turns. */
  heatsink: number;
  /** Steepest slope (degrees) the mech can climb. */
  maxSlopeDegrees: number;
  /** Jump-jet impulse; 0 = no jump jets. */
  jumpPower: number;
  /** Siege chassis only: may deploy for +damage and wind immunity, losing movement. */
  canDeploy: boolean;
  deployDamageBonus: number;
  /** Collision box in world pixels. */
  width: number;
  height: number;
  description: string;
}

export interface MapDef {
  id: MapDefId;
  name: string;
  width: number;
  height: number;
  gravity: number; // world units/tick^2 before fixed-point conversion
  maxWind: number; // 0-10
  /** Run-length encoded material grid, produced by the map compiler. */
  terrainRLE: RleTerrain;
  /** Candidate spawn x positions; the match assigns them by seed. */
  spawnPoints: { x: number }[];
  /** Background theme key consumed by the renderer. */
  theme: string;
  description: string;
}

/** [material, runLength] pairs in row-major order. Compact and deterministic. */
export interface RleTerrain {
  width: number;
  height: number;
  runs: number[]; // flat [mat, len, mat, len, ...]
}

export interface ContentBundle {
  chassis: Record<ChassisDefId, ChassisDef>;
  weapons: Record<WeaponDefId, WeaponDef>;
  maps: Record<MapDefId, MapDef>;
}

// ---------------------------------------------------------------------------
// Loadout
// ---------------------------------------------------------------------------

export interface Loadout {
  chassisId: ChassisDefId;
  /** Parallel to ChassisDef.hardpoints; null = empty slot. */
  hardpoints: (WeaponDefId | null)[];
}

// ---------------------------------------------------------------------------
// Match state
// ---------------------------------------------------------------------------

export interface RngState {
  a: number;
  b: number;
  c: number;
  d: number;
}

export interface TerrainState {
  width: number;
  height: number;
  /** width*height bytes; value is a Material. Row-major, y=0 at top. */
  solid: Uint8Array;
  /** Topmost solid y per column, or height if the column is empty. */
  columnHeight: Int32Array;
}

export interface SectionState {
  hp: number;
  maxHp: number;
  destroyed: boolean;
}

export interface MechState {
  id: MechId;
  team: TeamId;
  name: string;
  /** Present for AI-controlled mechs; null for humans. */
  aiTier: AiTier | null;
  chassisId: ChassisDefId;
  loadout: Loadout;

  x: Fixed;
  y: Fixed;
  vx: Fixed;
  vy: Fixed;
  facing: -1 | 1;
  grounded: boolean;

  sections: Record<MechSection, SectionState>;
  alive: boolean;

  heat: number;
  shutdown: boolean;
  /** Turns remaining before this mech may act again (overload penalty). */
  shutdownTurns: number;

  /** Remaining actuator charge this turn. */
  moveRemaining: number;
  /** Ammo left per hardpoint index; -1 = unlimited. */
  ammo: number[];
  /** Siege chassis: currently deployed (immobile, bonus damage). */
  deployed: boolean;
  /** Active shield absorb pool from utility. */
  shield: number;
  /** Turns of this mech's own remaining before the pool lapses. 0 = no shield. */
  shieldTurns: number;

  /** Cumulative stats for the results screen. */
  stats: MechStats;
}

export interface MechStats {
  damageDealt: number;
  damageTaken: number;
  kills: number;
  shotsFired: number;
  directHits: number;
  overloads: number;
}

export type AiTier = 'recruit' | 'regular' | 'veteran' | 'ace';

export interface ProjectileState {
  id: ProjectileId;
  ownerId: MechId;
  weaponId: WeaponDefId;
  x: Fixed;
  y: Fixed;
  vx: Fixed;
  vy: Fixed;
  /** Ticks alive; projectiles expire to prevent infinite flight. */
  age: number;
  /** Remaining terrain pixels this projectile may pierce. */
  pierceLeft: number;
}

export interface DelayEntry {
  mechId: MechId;
  /** Virtual timeline position; lowest acts next. */
  scheduledAt: number;
}

export type MatchPhase = 'awaiting_command' | 'resolving' | 'ended';

export interface MatchState {
  /** Fixed 60 Hz simulation tick. */
  tick: number;
  rng: RngState;
  phase: MatchPhase;

  config: MatchConfig;

  activeMechId: MechId;
  /** Tick at which the active mech's turn expires. */
  deadlineTick: number;
  turnIndex: number;
  round: number;
  /** Delay-system queue; sorted ascending by scheduledAt. */
  queue: DelayEntry[];

  wind: { strength: Fixed; direction: -1 | 1 };
  gravity: Fixed;

  terrain: TerrainState;
  mechs: MechState[];
  projectiles: ProjectileState[];
  nextProjectileId: ProjectileId;

  /** Set once phase === 'ended'. */
  result: MatchResult | null;
}

export interface MatchResult {
  winningTeam: TeamId | null; // null = draw
  winnerIds: MechId[];
  endedOnTick: number;
  reason: 'elimination' | 'objective' | 'timeout';
}

export type GameMode = 'skirmish' | 'squad' | 'siege' | 'duel' | 'proving';

export interface MatchConfig {
  mode: GameMode;
  mapId: MapDefId;
  seed: number;
  /** Ticks a player has to act. 60 ticks = 1 second. */
  turnTimeTicks: number;
  /** Delay/turn-order system enabled (off in skirmish + tutorial). */
  delayEnabled: boolean;
  /** Rounds between Siege Events (barrage + resupply). 0 disables. */
  siegeEventInterval: number;
  friendlyFire: boolean;
}

/** Everything needed to construct a MatchState deterministically. */
export interface MatchSetup {
  config: MatchConfig;
  participants: {
    name: string;
    team: TeamId;
    loadout: Loadout;
    aiTier: AiTier | null;
  }[];
}

// ---------------------------------------------------------------------------
// Commands (client -> authority)
// ---------------------------------------------------------------------------

export interface TurnCommand {
  /** Must equal MatchState.turnIndex or the command is rejected. */
  turnIndex: number;
  mechId: MechId;
  /** Movement executed before firing, consuming moveRemaining. */
  moves: { dir: -1 | 1; ticks: number }[];
  /** Jump-jet activations, applied after moves. */
  jump: boolean;
  /** Index into the mech's hardpoints array. */
  hardpointIndex: number;
  /** Aim angle in degrees, [-180, 180]. 0 = right, 90 = up. */
  angleDeg: number;
  /** Firing power, [0, 100]. */
  power: number;
  /** Siege chassis toggling deploy stance this turn. */
  toggleDeploy?: boolean;
  /** Ground-targeted utility (terraform placement). */
  targetX?: number;
  targetY?: number;
  /** True when the turn timed out — resolves as a pass. */
  passed?: boolean;
}

// ---------------------------------------------------------------------------
// Events (sim -> everyone). The sim's ONLY output channel.
// ---------------------------------------------------------------------------

export type SimEvent =
  | { t: 'TurnStarted'; mechId: MechId; deadlineTick: number; turnIndex: number; round: number }
  | { t: 'MechMoved'; mechId: MechId; x: number; y: number; grounded: boolean }
  | { t: 'DeployToggled'; mechId: MechId; deployed: boolean }
  | { t: 'ProjectileSpawned'; id: ProjectileId; ownerId: MechId; weaponId: WeaponDefId; x: number; y: number; vx: number; vy: number }
  | { t: 'ProjectileMoved'; id: ProjectileId; x: number; y: number }
  | { t: 'ProjectileExpired'; id: ProjectileId }
  | { t: 'Detonation'; x: number; y: number; weaponId: WeaponDefId; radius: number; ownerId: MechId }
  /**
   * `radius` is what was actually carved (the furthest any ray reached) and is
   * for VFX sizing. `budget` is the radius that was *requested*; tough material
   * spends it faster, so the two differ. Presentation re-carves with `budget` so
   * its mask matches the authority's pixel for pixel.
   */
  | { t: 'TerrainDeformed'; x: number; y: number; radius: number; budget: number; shape: 'circle' }
  | { t: 'TerrainAdded'; x: number; y: number; width: number; height: number; material: Material }
  | { t: 'DamageDealt'; mechId: MechId; section: MechSection; amount: number; wasDirect: boolean; sourceId: MechId }
  | { t: 'ShieldAbsorbed'; mechId: MechId; amount: number }
  /** ADDITIVE: a shield pool lapsed before it was spent. */
  | { t: 'ShieldExpired'; mechId: MechId; lost: number }
  /** ADDITIVE: a shield pool was raised or topped up. */
  | { t: 'ShieldRaised'; mechId: MechId; amount: number; turns: number }
  | { t: 'Healed'; mechId: MechId; amount: number }
  | { t: 'HeatChanged'; mechId: MechId; from: number; to: number }
  | { t: 'Overload'; mechId: MechId }
  | { t: 'ShutdownRecovered'; mechId: MechId }
  | { t: 'ComponentDestroyed'; mechId: MechId; section: MechSection }
  | { t: 'MechDestroyed'; mechId: MechId; byMechId: MechId }
  | { t: 'MechLanded'; mechId: MechId; fallDamage: number }
  /**
   * ADDITIVE: emitted when a walk stops short of the ticks it was given.
   * `moveMech` used to fail silently, so a mech pinned by terrain looked
   * identical to one the player had not moved.
   */
  | { t: 'MoveBlocked'; mechId: MechId; reason: MoveBlockReason; movedPixels: number }
  | { t: 'WindChanged'; strength: number; direction: -1 | 1 }
  | { t: 'SiegeEvent'; round: number }
  | { t: 'AmmoChanged'; mechId: MechId; hardpointIndex: number; remaining: number }
  | { t: 'MatchEnded'; result: MatchResult }
  /**
   * ADDITIVE (sim core): `resolveTurn` never throws on bad input. An invalid
   * command returns the state unchanged plus exactly one of these.
   */
  | { t: 'CommandRejected'; mechId: MechId; turnIndex: number; reason: CommandRejectReason };

/** Why a walk stopped early. See SimEvent's 'MoveBlocked'. */
export type MoveBlockReason =
  /** Terrain rises more than the mech can step up — a wall, not a slope. */
  | 'wall'
  /** Ran out of actuator charge. */
  | 'charge'
  /** Reached the edge of the map. */
  | 'edge';

/** Why a TurnCommand was refused. See SimEvent's 'CommandRejected'. */
export type CommandRejectReason =
  | 'match_ended'
  | 'not_awaiting_command'
  | 'turn_index_mismatch'
  | 'not_active_mech'
  | 'unknown_mech'
  | 'mech_destroyed'
  | 'invalid_hardpoint'
  | 'hardpoint_offline'
  | 'unknown_weapon'
  | 'no_ammo'
  | 'angle_out_of_range'
  | 'power_out_of_range'
  | 'cannot_deploy';

// ---------------------------------------------------------------------------
// Step contract
// ---------------------------------------------------------------------------

export interface StepResult {
  state: MatchState;
  events: SimEvent[];
}

/**
 * Resolve one full turn: validate the command, apply movement, fire, integrate
 * every projectile to rest, settle mechs, advance turn order, check win.
 *
 * Pure. Same inputs -> byte-identical outputs on every platform, forever.
 */
export type ResolveTurn = (
  state: MatchState,
  command: TurnCommand,
  content: ContentBundle,
) => StepResult;

// ---------------------------------------------------------------------------
// Balance constants shared across packages
// ---------------------------------------------------------------------------

export const TICKS_PER_SECOND = 60;

export const ARMOR_RATIOS: Record<MechSection, number> = {
  legs: 0.4,
  torso: 1.0,
  arms: 0.35,
};

export const HEAT_BANDS = {
  elevated: 60,
  critical: 85,
  overload: 100,
} as const;

/** Aim deviation in degrees applied at each heat band. */
export const HEAT_WOBBLE_DEG = { nominal: 0, elevated: 2, critical: 4 } as const;

/** Overload penalty. */
export const OVERLOAD = {
  coreDamagePercent: 0.08,
  ventTo: 30,
  skipTurns: 1,
} as const;

/** Damage bleeding from a destroyed limb into the core. */
export const LIMB_OVERKILL_BLEED = 0.25;

export const MAX_PROJECTILE_AGE_TICKS = 60 * 20;
export const FALL_DAMAGE_THRESHOLD = 120; // pixels/sec impact velocity
