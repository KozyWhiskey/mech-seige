/**
 * Local, type-only mirror of the canonical contracts in `packages/sim/src/types.ts`.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * `@mech/sim` currently declares `main: ./src/index.ts`, and that barrel does not exist
 * yet (the sim is being built concurrently). Importing `@mech/sim` therefore fails to
 * resolve, which would make the renderer and its dev harness unbuildable.
 *
 * Everything below is a *structural* copy of the canonical types, so once the sim ships
 * its barrel this whole file collapses to:
 *
 *     export type * from '@mech/sim';
 *     export { Material } from '@mech/sim';
 *
 * ...and nothing else in `src/render/**` has to change. TypeScript is structural, so
 * real `@mech/sim` values already satisfy these types today.
 *
 * DO NOT add renderer-specific types here. This file is a mirror, nothing more.
 */

// ---------------------------------------------------------------------------
// Fixed-point
// ---------------------------------------------------------------------------

/** Q16.16 signed fixed-point stored in an int32. */
export type Fixed = number & { readonly __brand: 'Fixed' };

export const FIXED_SHIFT = 16;
export const FIXED_ONE = 1 << FIXED_SHIFT;

/** Fixed -> float. The renderer is the only place this conversion is legal. */
export function fx(v: Fixed | number): number {
  return (v as number) / FIXED_ONE;
}

// ---------------------------------------------------------------------------
// Identifiers
// ---------------------------------------------------------------------------

export type MechId = number;
export type ProjectileId = number;
export type TeamId = number;
export type WeaponDefId = string;
export type ChassisDefId = string;
export type MapDefId = string;

export type SlotSize = 'S' | 'M' | 'L';
export type WeaponFamily = 'ballistic' | 'energy' | 'missile' | 'utility';
export type MechSection = 'legs' | 'torso' | 'arms';
export type ChassisClassName = 'Scout' | 'Skirmisher' | 'Bulwark' | 'Siege';

/**
 * Terrain material ids. Mirrors the sim's `const enum Material`; declared as a plain
 * frozen object so it survives `isolatedModules` and can be indexed at runtime by the
 * terrain shader palette builder.
 */
export const Material = {
  Air: 0,
  Dirt: 1,
  Rock: 2,
  Scrap: 3,
  Concrete: 4,
  Bedrock: 5,
} as const;
/** Structurally assignable from the sim's numeric const enum. */
export type Material = number;

export const MATERIAL_COUNT = 6;

// ---------------------------------------------------------------------------
// Content definitions
// ---------------------------------------------------------------------------

export interface WeaponDef {
  id: WeaponDefId;
  name: string;
  family: WeaponFamily;
  slot: SlotSize;
  damage: number;
  splashRadius: number;
  directMultiplier: number;
  heat: number;
  ammo: number;
  cycleCost: number;
  windCoefficient: number;
  dragCoefficient: number;
  terrainDamage: number;
  projectiles: number;
  spreadDegrees: number;
  velocityScale: number;
  terrainPiercePixels: number;
  utility?: UtilityEffect;
  vfx: string;
  sfx: { launch: string; impact: string };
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
  className: ChassisClassName;
  tons: number;
  hardpoints: SlotSize[];
  armor: number;
  moveBudget: number;
  heatsink: number;
  maxSlopeDegrees: number;
  jumpPower: number;
  canDeploy: boolean;
  deployDamageBonus: number;
  width: number;
  height: number;
  description: string;
}

export interface RleTerrain {
  width: number;
  height: number;
  runs: number[];
}

export interface MapDef {
  id: MapDefId;
  name: string;
  width: number;
  height: number;
  gravity: number;
  maxWind: number;
  terrainRLE: RleTerrain;
  spawnPoints: { x: number }[];
  theme: string;
  description: string;
}

export interface ContentBundle {
  chassis: Record<ChassisDefId, ChassisDef>;
  weapons: Record<WeaponDefId, WeaponDef>;
  maps: Record<MapDefId, MapDef>;
}

// ---------------------------------------------------------------------------
// Loadout / match state
// ---------------------------------------------------------------------------

export interface Loadout {
  chassisId: ChassisDefId;
  hardpoints: (WeaponDefId | null)[];
}

export interface RngState {
  a: number;
  b: number;
  c: number;
  d: number;
}

export interface TerrainState {
  width: number;
  height: number;
  solid: Uint8Array;
  columnHeight: Int32Array;
}

export interface SectionState {
  hp: number;
  maxHp: number;
  destroyed: boolean;
}

export type AiTier = 'recruit' | 'regular' | 'veteran' | 'ace';

export interface MechStats {
  damageDealt: number;
  damageTaken: number;
  kills: number;
  shotsFired: number;
  directHits: number;
  overloads: number;
}

export interface MechState {
  id: MechId;
  team: TeamId;
  name: string;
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
  shutdownTurns: number;

  moveRemaining: number;
  ammo: number[];
  deployed: boolean;
  shield: number;

  stats: MechStats;
}

export interface ProjectileState {
  id: ProjectileId;
  ownerId: MechId;
  weaponId: WeaponDefId;
  x: Fixed;
  y: Fixed;
  vx: Fixed;
  vy: Fixed;
  age: number;
  pierceLeft: number;
}

export interface DelayEntry {
  mechId: MechId;
  scheduledAt: number;
}

export type MatchPhase = 'awaiting_command' | 'resolving' | 'ended';
export type GameMode = 'skirmish' | 'squad' | 'siege' | 'duel' | 'proving';

export interface MatchConfig {
  mode: GameMode;
  mapId: MapDefId;
  seed: number;
  turnTimeTicks: number;
  delayEnabled: boolean;
  siegeEventInterval: number;
  friendlyFire: boolean;
}

export interface MatchResult {
  winningTeam: TeamId | null;
  winnerIds: MechId[];
  endedOnTick: number;
  reason: 'elimination' | 'objective' | 'timeout';
}

export interface MatchState {
  tick: number;
  rng: RngState;
  phase: MatchPhase;

  config: MatchConfig;

  activeMechId: MechId;
  deadlineTick: number;
  turnIndex: number;
  round: number;
  queue: DelayEntry[];

  wind: { strength: Fixed; direction: -1 | 1 };
  gravity: Fixed;

  terrain: TerrainState;
  mechs: MechState[];
  projectiles: ProjectileState[];
  nextProjectileId: ProjectileId;

  result: MatchResult | null;
}

export interface TurnCommand {
  turnIndex: number;
  mechId: MechId;
  moves: { dir: -1 | 1; ticks: number }[];
  jump: boolean;
  hardpointIndex: number;
  angleDeg: number;
  power: number;
  toggleDeploy?: boolean;
  targetX?: number;
  targetY?: number;
  passed?: boolean;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** Why a walk stopped early. Mirrors the sim's `MoveBlockReason`. */
export type MoveBlockReason = 'wall' | 'charge' | 'edge';

export type SimEvent =
  | { t: 'TurnStarted'; mechId: MechId; deadlineTick: number; turnIndex: number; round: number }
  | { t: 'MechMoved'; mechId: MechId; x: number; y: number; grounded: boolean }
  | { t: 'DeployToggled'; mechId: MechId; deployed: boolean }
  | {
      t: 'ProjectileSpawned';
      id: ProjectileId;
      ownerId: MechId;
      weaponId: WeaponDefId;
      x: number;
      y: number;
      vx: number;
      vy: number;
    }
  | { t: 'ProjectileMoved'; id: ProjectileId; x: number; y: number }
  | { t: 'ProjectileExpired'; id: ProjectileId }
  | { t: 'Detonation'; x: number; y: number; weaponId: WeaponDefId; radius: number; ownerId: MechId }
  | { t: 'TerrainDeformed'; x: number; y: number; radius: number; budget: number; shape: 'circle' }
  | { t: 'TerrainAdded'; x: number; y: number; width: number; height: number; material: Material }
  | {
      t: 'DamageDealt';
      mechId: MechId;
      section: MechSection;
      amount: number;
      wasDirect: boolean;
      sourceId: MechId;
    }
  | { t: 'ShieldAbsorbed'; mechId: MechId; amount: number }
  | { t: 'Healed'; mechId: MechId; amount: number }
  | { t: 'HeatChanged'; mechId: MechId; from: number; to: number }
  | { t: 'Overload'; mechId: MechId }
  | { t: 'ShutdownRecovered'; mechId: MechId }
  | { t: 'ComponentDestroyed'; mechId: MechId; section: MechSection }
  | { t: 'MechDestroyed'; mechId: MechId; byMechId: MechId }
  | { t: 'MechLanded'; mechId: MechId; fallDamage: number }
  | { t: 'MoveBlocked'; mechId: MechId; reason: MoveBlockReason; movedPixels: number }
  | { t: 'WindChanged'; strength: number; direction: -1 | 1 }
  | { t: 'SiegeEvent'; round: number }
  | { t: 'AmmoChanged'; mechId: MechId; hardpointIndex: number; remaining: number }
  | { t: 'MatchEnded'; result: MatchResult }
  | { t: 'CommandRejected'; mechId: MechId; turnIndex: number; reason: CommandRejectReason };

/** Why a TurnCommand was refused. Mirrors the sim's `CommandRejectReason`. */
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

export type SimEventType = SimEvent['t'];

// ---------------------------------------------------------------------------
// Shared balance constants
// ---------------------------------------------------------------------------

export const TICKS_PER_SECOND = 60;

export const HEAT_BANDS = {
  elevated: 60,
  critical: 85,
  overload: 100,
} as const;

export const ARMOR_RATIOS: Record<MechSection, number> = {
  legs: 0.4,
  torso: 1.0,
  arms: 0.35,
};
