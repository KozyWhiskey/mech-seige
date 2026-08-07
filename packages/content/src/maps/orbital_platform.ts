import type { MapDef } from '@mech/sim';
import { MATERIAL } from '../schema.js';
import { Grid, makeRng, pickSpawns } from './terrain.js';

const W = 1920;
const H = 800;
const SEED = 0x0b17a1de;

const ISLAND_COUNT = 9;

/**
 * ORBITAL PLATFORM — nine floating rock shelves over a bedrock catch-floor.
 *
 * Tactical character: gravity 0.018, roughly a third of standard, so shots
 * hang in the air for an age and the wind (ceiling 10) gets a very long time
 * to work on them. Falling off an island is survivable but strands you on the
 * floor with no way back up unless you brought jump jets — the Scout's map.
 */
export function buildOrbitalPlatform(): MapDef {
  const g = new Grid(W, H);
  const rng = makeRng(SEED);

  for (let i = 0; i < ISLAND_COUNT; i++) {
    const cx = 156 + Math.trunc((i * (W - 312)) / (ISLAND_COUNT - 1));
    // Alternating high/low shelves, plus a deterministic wobble.
    const cy = (i % 2 === 0 ? 330 : 452) + rng.jitter(28);
    const rx = rng.int(86, 108);
    const ry = rng.int(30, 44);

    g.fillEllipse(cx, cy, rx, ry, MATERIAL.Rock);
    // Stalactite root hanging beneath the shelf — pure silhouette.
    g.fillEllipse(cx + rng.jitter(20), cy + ry, Math.trunc(rx / 3), rng.int(30, 70), MATERIAL.Rock);

    // Concrete landing deck capping the shelf.
    for (let x = cx - rx; x <= cx + rx; x++) {
      const top = g.topSolid(x);
      if (top >= H) continue;
      for (let d = 0; d < 7; d++) g.set(x, top + d, MATERIAL.Concrete);
    }
  }

  // Two small stepping-stone rocks to make the gaps jumpable in places.
  g.fillEllipse(Math.trunc(W / 2) - 260, 592, 46, 20, MATERIAL.Rock);
  g.fillEllipse(Math.trunc(W / 2) + 260, 592, 46, 20, MATERIAL.Rock);

  g.addBedrockShell();

  return {
    id: 'orbital_platform',
    name: 'Orbital Platform',
    width: W,
    height: H,
    gravity: 0.018,
    maxWind: 10,
    terrainRLE: g.toRle(),
    spawnPoints: pickSpawns(g, { count: 8, margin: 60, maxRoughness: 18, headroom: 60 }),
    theme: 'orbital_void',
    description:
      'Nine drifting shelves and a very long way down. Third gravity, maximum wind: every shot is a guess you have to commit to.',
  };
}

export const orbitalPlatform: MapDef = buildOrbitalPlatform();
