import type { ChassisDef, Loadout, MapDef, SlotSize, WeaponDef } from '@mech/sim';
import { describe, expect, it } from 'vitest';

import {
  ALL_IDS,
  CHASSIS,
  CONTENT,
  DEFAULT_LOADOUTS,
  MAPS,
  MATERIAL,
  STARTER_UNLOCKS,
  WEAPONS,
  chassisDefSchema,
  fittedDefaultLoadout,
  getChassis,
  getMap,
  getWeapon,
  listMaps,
  mapDefSchema,
  slotAccepts,
  validateLoadout,
  weaponDefSchema,
} from './index.js';
import { BEDROCK_FLOOR, BEDROCK_WALL } from './maps/terrain.js';
import { buildRavine } from './maps/ravine.js';
import { buildOrbitalPlatform } from './maps/orbital_platform.js';

const weaponEntries = Object.entries(WEAPONS) as [string, WeaponDef][];
const chassisEntries = Object.entries(CHASSIS) as [string, ChassisDef][];
const mapEntries = Object.entries(MAPS) as [string, MapDef][];
const loadoutEntries = Object.entries(DEFAULT_LOADOUTS) as [string, Loadout][];

/** Expands an RleTerrain back into a flat material array. */
function decode(runs: number[], expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let i = 0;
  for (let p = 0; p < runs.length; p += 2) {
    const mat = runs[p];
    const len = runs[p + 1];
    for (let k = 0; k < len; k++) {
      if (i < expected) out[i] = mat;
      i++;
    }
  }
  if (i !== expected) throw new Error(`decoded ${i} cells, expected ${expected}`);
  return out;
}

// ---------------------------------------------------------------------------

describe('schema validation', () => {
  it.each(weaponEntries)('weapon %s passes weaponDefSchema', (_id, weapon) => {
    const parsed = weaponDefSchema.safeParse(weapon);
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error.format(), null, 2));
    expect(parsed.success).toBe(true);
  });

  it.each(chassisEntries)('chassis %s passes chassisDefSchema', (_id, chassis) => {
    const parsed = chassisDefSchema.safeParse(chassis);
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error.format(), null, 2));
    expect(parsed.success).toBe(true);
  });

  it.each(mapEntries)('map %s passes mapDefSchema', (_id, map) => {
    const parsed = mapDefSchema.safeParse(map);
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error.format(), null, 2));
    expect(parsed.success).toBe(true);
  });

  it('rejects a weapon with a bad field', () => {
    expect(weaponDefSchema.safeParse({ ...WEAPONS.mortar, cycleCost: -5 }).success).toBe(false);
  });

  it('rejects an energy weapon that is affected by wind', () => {
    expect(weaponDefSchema.safeParse({ ...WEAPONS.ppc, windCoefficient: 0.5 }).success).toBe(false);
  });

  it('rejects RLE runs that do not cover the grid', () => {
    const bad = { ...MAPS.ravine, terrainRLE: { ...MAPS.ravine.terrainRLE, runs: [0, 4] } };
    expect(mapDefSchema.safeParse(bad).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('ids', () => {
  it('has no duplicate ids anywhere in the bundle', () => {
    expect(new Set(ALL_IDS).size).toBe(ALL_IDS.length);
  });

  it('keys match the id field of every definition', () => {
    for (const [key, def] of [...weaponEntries, ...chassisEntries, ...mapEntries]) {
      expect(def.id).toBe(key);
    }
  });

  it('ships exactly 13 weapons, 4 chassis, 8 maps', () => {
    expect(weaponEntries).toHaveLength(13);
    expect(chassisEntries).toHaveLength(4);
    expect(mapEntries).toHaveLength(8);
    expect(listMaps()).toHaveLength(8);
  });

  /**
   * The repo's single best tripwire: adding or removing a weapon lands here
   * first, which is the prompt to walk docs/ADDING-A-WEAPON.md. Do not relax it
   * into a count check — the explicit list is what makes the diff readable.
   */
  it('covers the GDD 5.3 weapon list exactly', () => {
    expect(Object.keys(WEAPONS).sort()).toEqual(
      [
        'aegis_projector',
        'autocannon',
        'beam_lance',
        'breach_missile',
        'emp_burst',
        'lrm_swarm',
        'mortar',
        'ppc',
        'pulse_laser',
        'repair_pod',
        'siege_cannon',
        'srm_pod',
        'terraformer',
      ].sort(),
    );
  });
});

// ---------------------------------------------------------------------------

describe('lookup helpers', () => {
  it('returns definitions by id', () => {
    expect(getWeapon('siege_cannon').cycleCost).toBe(220);
    expect(getChassis('siege').canDeploy).toBe(true);
    expect(getMap('ravine').id).toBe('ravine');
  });

  it('throws on unknown ids', () => {
    expect(() => getWeapon('nope')).toThrow(/Unknown weapon/);
    expect(() => getChassis('nope')).toThrow(/Unknown chassis/);
    expect(() => getMap('nope')).toThrow(/Unknown map/);
  });
});

// ---------------------------------------------------------------------------

describe('default loadouts', () => {
  it('defines a loadout for every chassis', () => {
    expect(Object.keys(DEFAULT_LOADOUTS).sort()).toEqual(Object.keys(CHASSIS).sort());
  });

  it.each(loadoutEntries)('%s default loadout is legal', (id, loadout) => {
    expect(loadout.chassisId).toBe(id);
    expect(validateLoadout(loadout)).toEqual([]);
  });

  it.each(loadoutEntries)(
    '%s default loadout references only real weapons that fit their slots',
    (id, loadout) => {
      const chassis = getChassis(id);
      expect(loadout.hardpoints).toHaveLength(chassis.hardpoints.length);
      loadout.hardpoints.forEach((weaponId: string | null, i: number) => {
        expect(weaponId).not.toBeNull();
        const weapon = CONTENT.weapons[weaponId!];
        expect(weapon, `weapon ${weaponId} missing`).toBeDefined();
        expect(
          slotAccepts(chassis.hardpoints[i], weapon.slot),
          `${weapon.id} (${weapon.slot}) in ${chassis.hardpoints[i]} slot`,
        ).toBe(true);
      });
    },
  );

  it('rejects an oversized weapon in a small hardpoint', () => {
    const problems = validateLoadout({
      chassisId: 'scout',
      hardpoints: ['siege_cannon', null, null],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0].hardpointIndex).toBe(0);
  });
});

// ---------------------------------------------------------------------------

describe('starter unlocks', () => {
  it('unlocks two chassis and six weapons that all exist', () => {
    expect(STARTER_UNLOCKS.chassis).toHaveLength(2);
    expect(STARTER_UNLOCKS.weapons).toHaveLength(6);
    for (const id of STARTER_UNLOCKS.chassis) expect(CONTENT.chassis[id]).toBeDefined();
    for (const id of STARTER_UNLOCKS.weapons) expect(CONTENT.weapons[id]).toBeDefined();
  });

  it('spans all four weapon families so the loadout screen has choices', () => {
    const families = new Set(STARTER_UNLOCKS.weapons.map((id) => getWeapon(id).family));
    expect(families).toEqual(new Set(['ballistic', 'energy', 'missile', 'utility']));
  });

  it('every starter chassis can be fully fitted from starter weapons', () => {
    for (const chassisId of STARTER_UNLOCKS.chassis) {
      const chassis = getChassis(chassisId);
      for (const slot of chassis.hardpoints) {
        const fits = STARTER_UNLOCKS.weapons.some((w) => slotAccepts(slot, getWeapon(w).slot));
        expect(fits, `nothing fits a ${slot} slot on ${chassisId}`).toBe(true);
      }
    }
  });

  it('every starter chassis default loadout uses only starter weapons', () => {
    for (const chassisId of STARTER_UNLOCKS.chassis) {
      for (const w of DEFAULT_LOADOUTS[chassisId].hardpoints) {
        if (w !== null) expect(STARTER_UNLOCKS.weapons).toContain(w);
      }
    }
  });

  it('fittedDefaultLoadout never leaves a starter chassis unarmed', () => {
    for (const chassisId of STARTER_UNLOCKS.chassis) {
      const loadout = fittedDefaultLoadout(chassisId);
      expect(loadout.hardpoints.some((w) => w !== null)).toBe(true);
      expect(validateLoadout(loadout)).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------

describe('chassis stat lines (GDD 5.1)', () => {
  interface StatLine {
    tons: number;
    hardpoints: SlotSize[];
    moveBudget: number;
    heatsink: number;
    armor: number;
  }

  const expected: Record<string, StatLine> = {
    scout: { tons: 30, hardpoints: ['S', 'S', 'M'], moveBudget: 100, heatsink: 22, armor: 60 },
    skirmisher: { tons: 50, hardpoints: ['S', 'M', 'M'], moveBudget: 75, heatsink: 16, armor: 100 },
    bulwark: { tons: 75, hardpoints: ['S', 'M', 'L'], moveBudget: 45, heatsink: 11, armor: 150 },
    siege: { tons: 90, hardpoints: ['M', 'L', 'L'], moveBudget: 25, heatsink: 8, armor: 185 },
  };

  it.each(Object.entries(expected))('%s matches the GDD', (id, want) => {
    const c = getChassis(id);
    expect(c.tons).toBe(want.tons);
    expect(c.hardpoints).toEqual(want.hardpoints);
    expect(c.moveBudget).toBe(want.moveBudget);
    expect(c.heatsink).toBe(want.heatsink);
    expect(c.armor).toBe(want.armor);
  });

  it('only the Siege chassis may deploy, for +25%', () => {
    const deployable = chassisEntries.filter(([, c]) => c.canDeploy).map(([id]) => id);
    expect(deployable).toEqual(['siege']);
    expect(getChassis('siege').deployDamageBonus).toBe(0.25);
  });

  it('only the Scout has jump jets', () => {
    const jumpers = chassisEntries.filter(([, c]) => c.jumpPower > 0).map(([id]) => id);
    expect(jumpers).toEqual(['scout']);
  });
});

// ---------------------------------------------------------------------------

describe('weapon balance targets (GDD 4.7 / 5.2)', () => {
  const AVERAGE_ARMOR =
    chassisEntries.reduce((sum, [, c]) => sum + c.armor, 0) / chassisEntries.length;

  const damaging = weaponEntries.filter(([, w]) => w.family !== 'utility');

  it('an average mech survives 6-9 well-placed hits from the average weapon', () => {
    const perHit =
      damaging.reduce((sum, [, w]) => sum + w.damage * w.directMultiplier, 0) / damaging.length;
    const hits = AVERAGE_ARMOR / perHit;
    expect(hits).toBeGreaterThanOrEqual(6);
    expect(hits).toBeLessThanOrEqual(9);
  });

  it('no single weapon kills the baseline Skirmisher in fewer than 3 direct hits', () => {
    for (const [id, w] of damaging) {
      const hits = getChassis('skirmisher').armor / (w.damage * w.directMultiplier * w.projectiles);
      expect(hits, `${id} kills in ${hits.toFixed(1)} hits`).toBeGreaterThan(2.5);
    }
  });

  it('direct hits are worth ~2.2x a splash-edge hit on average', () => {
    const avg =
      damaging.reduce((sum, [, w]) => sum + w.directMultiplier, 0) / damaging.length;
    expect(avg).toBeGreaterThan(1.9);
    expect(avg).toBeLessThan(2.4);
  });

  it('ballistic weapons are cool and ammo-limited', () => {
    for (const [id, w] of weaponEntries.filter(([, x]) => x.family === 'ballistic')) {
      expect(w.heat, id).toBeLessThanOrEqual(5);
      expect(w.ammo, id).toBeGreaterThan(0);
      expect(w.windCoefficient, id).toBeGreaterThan(0);
    }
  });

  it('energy weapons are unlimited, wind-immune, and hot', () => {
    for (const [id, w] of weaponEntries.filter(([, x]) => x.family === 'energy')) {
      expect(w.ammo, id).toBe(-1);
      expect(w.windCoefficient, id).toBe(0);
      expect(w.heat, id).toBeGreaterThanOrEqual(14);
    }
  });

  it('missile weapons fire multi-projectile spreads or trade for terrain damage', () => {
    for (const [id, w] of weaponEntries.filter(([, x]) => x.family === 'missile')) {
      expect(w.ammo, id).toBeGreaterThan(0);
      expect(w.projectiles > 1 || w.terrainDamage >= 3, id).toBe(true);
    }
  });

  it('utility weapons deal no damage and declare an effect', () => {
    for (const [id, w] of weaponEntries.filter(([, x]) => x.family === 'utility')) {
      expect(w.damage, id).toBe(0);
      expect(w.utility, id).toBeDefined();
      expect(w.ammo, id).toBeGreaterThan(0);
      expect(w.ammo, id).toBeLessThanOrEqual(3);
    }
  });

  it('honours the GDD cycle-cost anchors', () => {
    expect(getWeapon('siege_cannon').cycleCost).toBe(220);
    expect(getWeapon('autocannon').cycleCost).toBe(100);
  });

  it('cycle cost rises monotonically with slot size within a family', () => {
    const rank = { S: 0, M: 1, L: 2 } as const;
    const byFamily = new Map<string, { slot: 'S' | 'M' | 'L'; cost: number; id: string }[]>();
    for (const [id, w] of weaponEntries) {
      const list = byFamily.get(w.family) ?? [];
      list.push({ slot: w.slot, cost: w.cycleCost, id });
      byFamily.set(w.family, list);
    }
    for (const [family, list] of byFamily) {
      const sorted = [...list].sort((a, b) => rank[a.slot] - rank[b.slot]);
      for (let i = 1; i < sorted.length; i++) {
        if (rank[sorted[i].slot] === rank[sorted[i - 1].slot]) continue;
        expect(sorted[i].cost, `${family}: ${sorted[i].id}`).toBeGreaterThan(sorted[i - 1].cost);
      }
    }
  });

  it('gives every weapon a distinct flight silhouette', () => {
    const seen = new Set<string>();
    for (const [id, w] of weaponEntries) {
      const key = [w.velocityScale, w.dragCoefficient, w.projectiles, w.spreadDegrees].join('|');
      expect(seen.has(key), `${id} duplicates another weapon's flight profile`).toBe(false);
      seen.add(key);
    }
  });

  it('gives every weapon a real player-facing description', () => {
    for (const [id, w] of weaponEntries) {
      expect(w.description.length, id).toBeGreaterThan(30);
      expect(w.description.trim(), id).toBe(w.description);
      expect(w.name.length, id).toBeGreaterThan(2);
    }
  });
});

// ---------------------------------------------------------------------------

describe('maps', () => {
  it.each(mapEntries)('%s decodes to exactly width*height cells with no gaps', (id, map) => {
    const rle = map.terrainRLE;
    expect(rle.width).toBe(map.width);
    expect(rle.height).toBe(map.height);
    expect(rle.runs.length % 2).toBe(0);

    let total = 0;
    for (let i = 0; i < rle.runs.length; i += 2) {
      expect(rle.runs[i + 1], `${id} run ${i / 2} length`).toBeGreaterThan(0);
      expect(rle.runs[i], `${id} run ${i / 2} material`).toBeGreaterThanOrEqual(MATERIAL.Air);
      expect(rle.runs[i], `${id} run ${i / 2} material`).toBeLessThanOrEqual(MATERIAL.Bedrock);
      total += rle.runs[i + 1];
    }
    expect(total).toBe(map.width * map.height);

    // No adjacent runs of the same material (that would be a wasted run).
    for (let i = 2; i < rle.runs.length; i += 2) {
      expect(rle.runs[i], `${id} adjacent duplicate run at ${i}`).not.toBe(rle.runs[i - 2]);
    }

    expect(decode(rle.runs, map.width * map.height)).toHaveLength(map.width * map.height);
  });

  it.each(mapEntries)('%s is sealed by bedrock so nothing leaves the world', (id, map) => {
    const cells = decode(map.terrainRLE.runs, map.width * map.height);
    const at = (x: number, y: number): number => cells[y * map.width + x];

    for (let x = 0; x < map.width; x++) {
      expect(at(x, map.height - 1), `${id} floor gap at x=${x}`).toBe(MATERIAL.Bedrock);
      expect(at(x, map.height - BEDROCK_FLOOR), `${id} floor gap at x=${x}`).toBe(MATERIAL.Bedrock);
    }
    for (let y = 0; y < map.height; y++) {
      expect(at(0, y), `${id} left wall gap at y=${y}`).toBe(MATERIAL.Bedrock);
      expect(at(map.width - 1, y), `${id} right wall gap at y=${y}`).toBe(MATERIAL.Bedrock);
      expect(at(BEDROCK_WALL - 1, y), `${id} left wall thin at y=${y}`).toBe(MATERIAL.Bedrock);
    }
  });

  it.each(mapEntries)('%s has at least 8 spawn points on solid ground', (id, map) => {
    const cells = decode(map.terrainRLE.runs, map.width * map.height);
    expect(map.spawnPoints.length, id).toBeGreaterThanOrEqual(8);

    const xs = map.spawnPoints.map((s: { x: number }) => s.x);
    expect(new Set(xs).size, `${id} has duplicate spawn x`).toBe(xs.length);

    const floorTop = map.height - BEDROCK_FLOOR;
    for (const { x } of map.spawnPoints) {
      expect(x, id).toBeGreaterThanOrEqual(BEDROCK_WALL);
      expect(x, id).toBeLessThan(map.width - BEDROCK_WALL);

      let top = map.height;
      for (let y = 0; y < map.height; y++) {
        if (cells[y * map.width + x] !== MATERIAL.Air) {
          top = y;
          break;
        }
      }
      // Real terrain: standing above the bedrock floor, with air overhead.
      expect(top, `${id} spawn x=${x} has no ground`).toBeLessThan(floorTop);
      expect(top, `${id} spawn x=${x} has no headroom`).toBeGreaterThan(24);
      expect(cells[top * map.width + x], `${id} spawn x=${x} surface`).not.toBe(MATERIAL.Air);
      // And the ground beneath it is genuinely solid, not a one-pixel crust.
      expect(cells[(top + 3) * map.width + x], `${id} spawn x=${x} crust`).not.toBe(MATERIAL.Air);
    }
  });

  it.each(mapEntries)('%s spawn points are spread across the map', (id, map) => {
    const xs = [...map.spawnPoints.map((s: { x: number }) => s.x)].sort((a, b) => a - b);
    expect(xs[xs.length - 1] - xs[0], `${id} spawns are bunched up`).toBeGreaterThan(
      map.width * 0.6,
    );
  });

  it('varies gravity and wind meaningfully across the rotation', () => {
    const gravities = mapEntries.map(([, m]) => m.gravity);
    const winds = mapEntries.map(([, m]) => m.maxWind);
    expect(Math.max(...gravities) / Math.min(...gravities)).toBeGreaterThan(2.5);
    expect(Math.max(...winds) - Math.min(...winds)).toBeGreaterThanOrEqual(6);
    expect(new Set(mapEntries.map(([, m]) => m.theme)).size).toBe(mapEntries.length);
  });

  it('gives each map a distinct material palette or silhouette', () => {
    const signatures = new Set<string>();
    for (const [id, map] of mapEntries) {
      const cells = decode(map.terrainRLE.runs, map.width * map.height);
      const counts = new Array(6).fill(0) as number[];
      for (let i = 0; i < cells.length; i++) counts[cells[i]]++;
      const sig = `${map.width}x${map.height}:${counts.map((c) => Math.round((c * 100) / cells.length)).join(',')}`;
      expect(signatures.has(sig), `${id} is a duplicate of another map`).toBe(false);
      signatures.add(sig);
    }
  });
});

// ---------------------------------------------------------------------------

describe('map generation is deterministic', () => {
  it('re-running a generator produces byte-identical terrain', () => {
    const a = buildRavine();
    const b = buildRavine();
    expect(a.terrainRLE.runs).toEqual(b.terrainRLE.runs);
    expect(a.spawnPoints).toEqual(b.spawnPoints);

    const c = buildOrbitalPlatform();
    const d = buildOrbitalPlatform();
    expect(c.terrainRLE.runs).toEqual(d.terrainRLE.runs);
    expect(c.spawnPoints).toEqual(d.spawnPoints);
  });

  it('matches the shipped bundle', () => {
    expect(buildRavine().terrainRLE.runs).toEqual(MAPS.ravine.terrainRLE.runs);
  });

  it('uses integer coordinates everywhere', () => {
    for (const [id, map] of mapEntries) {
      for (const r of map.terrainRLE.runs) expect(Number.isInteger(r), id).toBe(true);
      for (const s of map.spawnPoints) expect(Number.isInteger(s.x), id).toBe(true);
    }
  });
});
