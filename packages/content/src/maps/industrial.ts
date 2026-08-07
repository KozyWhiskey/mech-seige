import type { MapDef } from '@mech/sim';
import { MATERIAL } from '../schema.js';
import { Grid, fillColumns, makeRng, pickSpawns, smoothHeights, wave } from './terrain.js';

const W = 1600;
const H = 720;
const SEED = 0x11d05719;

interface Tower {
  x: number;
  halfWidth: number;
  top: number;
}

const TOWERS: Tower[] = [
  { x: 190, halfWidth: 32, top: 310 },
  { x: 430, halfWidth: 28, top: 372 },
  { x: 660, halfWidth: 34, top: 268 },
  { x: 940, halfWidth: 34, top: 268 },
  { x: 1170, halfWidth: 28, top: 372 },
  { x: 1410, halfWidth: 32, top: 310 },
];

/**
 * INDUSTRIAL — a flat reinforced apron studded with concrete cooling towers.
 *
 * Tactical character: the ground is boring on purpose. All the play is in the
 * towers — they are wide enough to stand on, tall enough to break line of
 * sight, and made of concrete, so chipping one down takes real investment.
 * Low wind and heavy gravity make this the map where flat energy weapons are
 * at their best.
 */
export function buildIndustrial(): MapDef {
  const g = new Grid(W, H);
  const rng = makeRng(SEED);
  const heights = new Int32Array(W);

  for (let x = 0; x < W; x++) {
    heights[x] = 474 + wave(Math.trunc((x * 5) / 8), 5) + rng.jitter(1);
  }
  smoothHeights(heights, 4, 1);

  fillColumns(g, heights, [
    { mat: MATERIAL.Concrete, depth: 18 },
    { mat: MATERIAL.Rock, depth: 0 },
  ]);

  // Towers: concrete shafts with a slightly wider cap you can perch on.
  for (const t of TOWERS) {
    const base = heights[t.x];
    g.fillRect(t.x - t.halfWidth, t.top, t.halfWidth * 2, base - t.top, MATERIAL.Concrete);
    g.fillRect(t.x - t.halfWidth - 6, t.top, t.halfWidth * 2 + 12, 14, MATERIAL.Concrete);
  }

  // Low scrap revetments between the towers — knee-high cover on the apron.
  for (const bx of [310, 800, 1290]) {
    g.fillRect(bx - 40, heights[bx] - 36, 80, 40, MATERIAL.Scrap);
  }

  g.addBedrockShell();

  return {
    id: 'industrial',
    name: 'Industrial Yard',
    width: W,
    height: H,
    gravity: 0.058,
    maxWind: 3,
    terrainRLE: g.toRle(),
    spawnPoints: pickSpawns(g, { count: 8, margin: 70, maxRoughness: 16 }),
    theme: 'refinery_smog',
    description:
      'A poured-concrete apron under six cooling towers. Almost no wind, heavy gravity, and cover that does not crumble.',
  };
}

export const industrial: MapDef = buildIndustrial();
