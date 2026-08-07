/**
 * FNV-1a 32-bit hashing of MatchState, for desync detection and golden replays.
 *
 * Field order is written out EXPLICITLY. `Object.keys` is never used: its order
 * is stable in practice but is not something a replay format should depend on,
 * and an accidental property reorder in `types.ts` must not silently change
 * every golden hash.
 */

import type {
  DelayEntry,
  MatchConfig,
  MatchResult,
  MatchState,
  MechState,
  ProjectileState,
  RngState,
  SectionState,
  TerrainState,
} from '../types.js';

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export function fnv1aInit(): number {
  return FNV_OFFSET_BASIS >>> 0;
}

export function fnv1aByte(h: number, byte: number): number {
  return Math.imul(h ^ (byte & 0xff), FNV_PRIME) >>> 0;
}

/** Feed a 32-bit integer, little-endian. */
export function fnv1aU32(h: number, v: number): number {
  const n = v | 0;
  let x = h;
  x = fnv1aByte(x, n & 0xff);
  x = fnv1aByte(x, (n >>> 8) & 0xff);
  x = fnv1aByte(x, (n >>> 16) & 0xff);
  x = fnv1aByte(x, (n >>> 24) & 0xff);
  return x;
}

/**
 * Feed an arbitrary JS number. Integers (including all `Fixed` values) go in
 * as int32. Non-integers are scaled by 2^16 and rounded so that any float that
 * sneaks into state still hashes deterministically.
 */
export function fnv1aNumber(h: number, v: number): number {
  if (Number.isInteger(v) && v >= -2147483648 && v <= 2147483647) {
    return fnv1aU32(h, v);
  }
  if (!Number.isFinite(v)) return fnv1aU32(h, v > 0 ? 0x7f800000 : 0xff800000);
  // Split into an int32 pair so large / fractional values are still covered.
  const scaled = Math.round(v * 65536);
  const lo = scaled % 4294967296;
  const hi = Math.trunc(scaled / 4294967296);
  return fnv1aU32(fnv1aU32(h, lo | 0), hi | 0);
}

export function fnv1aBool(h: number, v: boolean): number {
  return fnv1aByte(h, v ? 1 : 0);
}

export function fnv1aString(h: number, s: string): number {
  let x = fnv1aU32(h, s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    x = fnv1aByte(x, c & 0xff);
    x = fnv1aByte(x, (c >>> 8) & 0xff);
  }
  return x;
}

export function fnv1aBytes(h: number, bytes: Uint8Array): number {
  let x = fnv1aU32(h, bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    x = Math.imul(x ^ bytes[i], FNV_PRIME) >>> 0;
  }
  return x;
}

export function fnv1aInt32Array(h: number, arr: Int32Array): number {
  let x = fnv1aU32(h, arr.length);
  for (let i = 0; i < arr.length; i++) x = fnv1aU32(x, arr[i]);
  return x;
}

// ---------------------------------------------------------------------------
// Domain hashing — explicit field order throughout
// ---------------------------------------------------------------------------

export function hashRng(h: number, r: RngState): number {
  let x = h;
  x = fnv1aU32(x, r.a);
  x = fnv1aU32(x, r.b);
  x = fnv1aU32(x, r.c);
  x = fnv1aU32(x, r.d);
  return x;
}

export function hashTerrain(h: number, t: TerrainState): number {
  let x = h;
  x = fnv1aU32(x, t.width);
  x = fnv1aU32(x, t.height);
  x = fnv1aBytes(x, t.solid);
  x = fnv1aInt32Array(x, t.columnHeight);
  return x;
}

function hashSection(h: number, s: SectionState): number {
  let x = h;
  x = fnv1aNumber(x, s.hp);
  x = fnv1aNumber(x, s.maxHp);
  x = fnv1aBool(x, s.destroyed);
  return x;
}

export function hashMech(h: number, m: MechState): number {
  let x = h;
  x = fnv1aU32(x, m.id);
  x = fnv1aU32(x, m.team);
  x = fnv1aString(x, m.name);
  x = fnv1aString(x, m.aiTier ?? '');
  x = fnv1aString(x, m.chassisId);

  // loadout
  x = fnv1aString(x, m.loadout.chassisId);
  x = fnv1aU32(x, m.loadout.hardpoints.length);
  for (let i = 0; i < m.loadout.hardpoints.length; i++) {
    x = fnv1aString(x, m.loadout.hardpoints[i] ?? '');
  }

  x = fnv1aNumber(x, m.x);
  x = fnv1aNumber(x, m.y);
  x = fnv1aNumber(x, m.vx);
  x = fnv1aNumber(x, m.vy);
  x = fnv1aU32(x, m.facing);
  x = fnv1aBool(x, m.grounded);

  // sections: fixed order, never Object.keys
  x = hashSection(x, m.sections.legs);
  x = hashSection(x, m.sections.torso);
  x = hashSection(x, m.sections.arms);

  x = fnv1aBool(x, m.alive);
  x = fnv1aNumber(x, m.heat);
  x = fnv1aBool(x, m.shutdown);
  x = fnv1aNumber(x, m.shutdownTurns);
  x = fnv1aNumber(x, m.moveRemaining);

  x = fnv1aU32(x, m.ammo.length);
  for (let i = 0; i < m.ammo.length; i++) x = fnv1aNumber(x, m.ammo[i]);

  x = fnv1aBool(x, m.deployed);
  x = fnv1aNumber(x, m.shield);
  x = fnv1aNumber(x, m.shieldTurns);

  x = fnv1aNumber(x, m.stats.damageDealt);
  x = fnv1aNumber(x, m.stats.damageTaken);
  x = fnv1aNumber(x, m.stats.kills);
  x = fnv1aNumber(x, m.stats.shotsFired);
  x = fnv1aNumber(x, m.stats.directHits);
  x = fnv1aNumber(x, m.stats.overloads);
  return x;
}

export function hashProjectile(h: number, p: ProjectileState): number {
  let x = h;
  x = fnv1aU32(x, p.id);
  x = fnv1aU32(x, p.ownerId);
  x = fnv1aString(x, p.weaponId);
  x = fnv1aNumber(x, p.x);
  x = fnv1aNumber(x, p.y);
  x = fnv1aNumber(x, p.vx);
  x = fnv1aNumber(x, p.vy);
  x = fnv1aNumber(x, p.age);
  x = fnv1aNumber(x, p.pierceLeft);
  return x;
}

function hashQueue(h: number, q: DelayEntry[]): number {
  let x = fnv1aU32(h, q.length);
  for (let i = 0; i < q.length; i++) {
    x = fnv1aU32(x, q[i].mechId);
    x = fnv1aNumber(x, q[i].scheduledAt);
  }
  return x;
}

function hashConfig(h: number, c: MatchConfig): number {
  let x = h;
  x = fnv1aString(x, c.mode);
  x = fnv1aString(x, c.mapId);
  x = fnv1aU32(x, c.seed);
  x = fnv1aNumber(x, c.turnTimeTicks);
  x = fnv1aBool(x, c.delayEnabled);
  x = fnv1aNumber(x, c.siegeEventInterval);
  x = fnv1aBool(x, c.friendlyFire);
  return x;
}

function hashResult(h: number, r: MatchResult | null): number {
  if (r === null) return fnv1aByte(h, 0);
  let x = fnv1aByte(h, 1);
  x = fnv1aNumber(x, r.winningTeam === null ? -1 : r.winningTeam);
  x = fnv1aU32(x, r.winnerIds.length);
  for (let i = 0; i < r.winnerIds.length; i++) x = fnv1aU32(x, r.winnerIds[i]);
  x = fnv1aNumber(x, r.endedOnTick);
  x = fnv1aString(x, r.reason);
  return x;
}

/**
 * The canonical state fingerprint. Two MatchStates hash equal iff every
 * gameplay-relevant field is identical.
 */
export function hashState(state: MatchState): number {
  let h = fnv1aInit();

  h = fnv1aNumber(h, state.tick);
  h = hashRng(h, state.rng);
  h = fnv1aString(h, state.phase);
  h = hashConfig(h, state.config);

  h = fnv1aU32(h, state.activeMechId);
  h = fnv1aNumber(h, state.deadlineTick);
  h = fnv1aNumber(h, state.turnIndex);
  h = fnv1aNumber(h, state.round);
  h = hashQueue(h, state.queue);

  h = fnv1aNumber(h, state.wind.strength);
  h = fnv1aU32(h, state.wind.direction);
  h = fnv1aNumber(h, state.gravity);

  h = hashTerrain(h, state.terrain);

  h = fnv1aU32(h, state.mechs.length);
  for (let i = 0; i < state.mechs.length; i++) h = hashMech(h, state.mechs[i]);

  h = fnv1aU32(h, state.projectiles.length);
  for (let i = 0; i < state.projectiles.length; i++) h = hashProjectile(h, state.projectiles[i]);

  h = fnv1aU32(h, state.nextProjectileId);
  h = hashResult(h, state.result);

  return h >>> 0;
}
