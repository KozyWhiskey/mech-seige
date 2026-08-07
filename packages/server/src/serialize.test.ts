import { describe, expect, it } from 'vitest';
import type { MatchState, TerrainState } from '@mech/sim';
import {
  decodeTerrainRuns,
  deserializeMatchState,
  deserializeTerrain,
  encodeTerrainRuns,
  rebuildColumnHeight,
  serializeMatchState,
  serializeTerrain,
} from './serialize.js';

function makeTerrain(width: number, height: number, fill: (x: number, y: number) => number): TerrainState {
  const solid = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) solid[y * width + x] = fill(x, y);
  }
  return { width, height, solid, columnHeight: rebuildColumnHeight(solid, width, height) };
}

describe('terrain RLE', () => {
  it('round-trips an empty mask', () => {
    const solid = new Uint8Array(0);
    expect(encodeTerrainRuns(solid)).toEqual([]);
    expect(decodeTerrainRuns([], 0)).toEqual(new Uint8Array(0));
  });

  it('round-trips a uniform mask as a single run', () => {
    const solid = new Uint8Array(1000).fill(2);
    const runs = encodeTerrainRuns(solid);
    expect(runs).toEqual([2, 1000]);
    expect(decodeTerrainRuns(runs, 1000)).toEqual(solid);
  });

  it('round-trips a striped mask exactly', () => {
    const solid = new Uint8Array(256);
    for (let i = 0; i < solid.length; i++) solid[i] = i % 6;
    const restored = decodeTerrainRuns(encodeTerrainRuns(solid), solid.length);
    expect(restored).toEqual(solid);
  });

  it('round-trips a realistic layered heightmap and compresses hard', () => {
    const width = 512;
    const height = 256;
    const t = makeTerrain(width, height, (x, y) => {
      const ground = 140 + Math.floor(30 * Math.sin(x / 40));
      if (y < ground) return 0;
      if (y < ground + 6) return 1; // dirt
      if (y < ground + 40) return 2; // rock
      return 5; // bedrock
    });
    const wire = serializeTerrain(t);
    expect(wire.runs.length).toBeLessThan(t.solid.length / 20);

    const back = deserializeTerrain(wire);
    expect(back.width).toBe(t.width);
    expect(back.height).toBe(t.height);
    expect(back.solid).toEqual(t.solid);
    expect(back.columnHeight).toEqual(t.columnHeight);
  });

  it('rebuilds columnHeight as the topmost solid row, or height when empty', () => {
    const t = makeTerrain(4, 4, (x, y) => (x === 3 ? 0 : y >= x + 1 ? 1 : 0));
    expect(Array.from(t.columnHeight)).toEqual([1, 2, 3, 4]);
  });

  it('tolerates a truncated run list without overflowing', () => {
    const out = decodeTerrainRuns([1, 999], 10);
    expect(out.length).toBe(10);
    expect(Array.from(out)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  });
});

describe('match state round-trip', () => {
  const state = (): MatchState =>
    ({
      tick: 4210,
      rng: { a: 1, b: 2, c: 3, d: 4 },
      phase: 'awaiting_command',
      config: {
        mode: 'skirmish',
        mapId: 'ravine',
        seed: 991,
        turnTimeTicks: 1200,
        delayEnabled: false,
        siegeEventInterval: 0,
        friendlyFire: true,
      },
      activeMechId: 1,
      deadlineTick: 5410,
      turnIndex: 17,
      round: 3,
      queue: [
        { mechId: 1, scheduledAt: 100 },
        { mechId: 0, scheduledAt: 240 },
      ],
      wind: { strength: 32768, direction: -1 },
      gravity: 26214,
      terrain: makeTerrain(64, 32, (_x, y) => (y > 20 ? 1 : 0)),
      mechs: [
        {
          id: 0,
          team: 0,
          name: 'Alpha',
          aiTier: null,
          chassisId: 'skirmisher',
          loadout: { chassisId: 'skirmisher', hardpoints: ['mortar', null] },
          x: 1310720,
          y: 655360,
          vx: 0,
          vy: 0,
          facing: 1,
          grounded: true,
          sections: {
            legs: { hp: 40, maxHp: 40, destroyed: false },
            torso: { hp: 88, maxHp: 100, destroyed: false },
            arms: { hp: 0, maxHp: 35, destroyed: true },
          },
          alive: true,
          heat: 42,
          shutdown: false,
          shutdownTurns: 0,
          moveRemaining: 60,
          ammo: [6, -1],
          deployed: false,
          shield: 0,
          stats: {
            damageDealt: 120,
            damageTaken: 47,
            kills: 1,
            shotsFired: 5,
            directHits: 2,
            overloads: 0,
          },
        },
      ],
      projectiles: [
        { id: 3, ownerId: 0, weaponId: 'mortar', x: 5, y: 6, vx: 7, vy: -8, age: 12, pierceLeft: 0 },
      ],
      nextProjectileId: 4,
      result: null,
    }) as unknown as MatchState;

  it('preserves every non-terrain field verbatim', () => {
    const original = state();
    const back = deserializeMatchState(serializeMatchState(original));
    const { terrain: _a, ...restBack } = back;
    const { terrain: _b, ...restOriginal } = original;
    expect(restBack).toEqual(restOriginal);
  });

  it('preserves terrain bit-for-bit and rebuilds the height cache', () => {
    const original = state();
    const back = deserializeMatchState(serializeMatchState(original));
    expect(back.terrain.solid).toEqual(original.terrain.solid);
    expect(back.terrain.columnHeight).toEqual(original.terrain.columnHeight);
    expect(back.terrain.solid).toBeInstanceOf(Uint8Array);
    expect(back.terrain.columnHeight).toBeInstanceOf(Int32Array);
  });

  it('emits JSON-safe output — no typed arrays survive serialization', () => {
    const wire = serializeMatchState(state());
    expect(Array.isArray(wire.terrain.runs)).toBe(true);
    expect(() => JSON.parse(JSON.stringify(wire))).not.toThrow();
    const rehydrated = deserializeMatchState(JSON.parse(JSON.stringify(wire)));
    expect(rehydrated.terrain.solid).toEqual(state().terrain.solid);
  });

  it('does not alias the source state', () => {
    const original = state();
    const wire = serializeMatchState(original);
    wire.mechs[0].heat = 999;
    expect(original.mechs[0].heat).toBe(42);
  });

  it('is idempotent across two round-trips', () => {
    const once = deserializeMatchState(serializeMatchState(state()));
    const twice = deserializeMatchState(serializeMatchState(once));
    expect(JSON.stringify(serializeMatchState(twice))).toBe(
      JSON.stringify(serializeMatchState(once)),
    );
  });
});
