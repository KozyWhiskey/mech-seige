import type { MapDef } from '@mech/sim';
import { MATERIAL } from '../schema.js';
import { Grid, clamp, fillColumns, makeRng, pickSpawns, smoothHeights, wave } from './terrain.js';

const W = 1400;
const H = 900;
const SEED = 0x0ca09401;

/**
 * CANYON — a narrow floor between two enormous rock walls, with mesas in the
 * middle that break the corridor into pockets.
 *
 * Tactical character: the tallest map in the rotation and the least windy (2).
 * Sightlines are short and mostly vertical, so high-arc weapons dominate and
 * flat energy weapons need to be walked around the mesas. The walls are 640px
 * of rock — nobody is boring through them in one match.
 */
export function buildCanyon(): MapDef {
  const g = new Grid(W, H);
  const rng = makeRng(SEED);
  const heights = new Int32Array(W);

  const floorY = 760;
  const wallRun = 250;

  for (let x = 0; x < W; x++) {
    let h = floorY + wave(Math.trunc((x * 3) / 4), 7) + rng.jitter(2);

    // Left wall rises quadratically toward the map edge.
    if (x < wallRun) {
      const d = wallRun - x;
      h -= Math.trunc((d * d * 640) / (wallRun * wallRun));
    }
    // Right wall, mirrored.
    if (x > W - 1 - wallRun) {
      const d = x - (W - 1 - wallRun);
      h -= Math.trunc((d * d * 640) / (wallRun * wallRun));
    }
    heights[x] = clamp(h, 40, H);
  }

  // Two mesas standing in the corridor.
  const mesas: { x0: number; x1: number; top: number }[] = [
    { x0: 470, x1: 660, top: 540 },
    { x0: 830, x1: 990, top: 620 },
  ];
  for (const m of mesas) {
    const shoulder = 46;
    for (let x = m.x0 - shoulder; x <= m.x1 + shoulder; x++) {
      if (x < 0 || x >= W) continue;
      let target = m.top;
      if (x < m.x0) target = m.top + Math.trunc(((m.x0 - x) * (floorY - m.top)) / shoulder);
      else if (x > m.x1) target = m.top + Math.trunc(((x - m.x1) * (floorY - m.top)) / shoulder);
      heights[x] = Math.min(heights[x], target);
    }
  }

  smoothHeights(heights, 3, 1);

  fillColumns(g, heights, [
    { mat: MATERIAL.Dirt, depth: 16 },
    { mat: MATERIAL.Rock, depth: 0 },
  ]);
  g.addBedrockShell();

  return {
    id: 'canyon',
    name: 'Slot Canyon',
    width: W,
    height: H,
    gravity: 0.055,
    maxWind: 2,
    terrainRLE: g.toRle(),
    spawnPoints: pickSpawns(g, { count: 8, margin: 60, maxRoughness: 20 }),
    theme: 'canyon_shade',
    description:
      'Six hundred metres of rock on either side and two mesas in the middle. Dead air, short sightlines, everything comes down from above.',
  };
}

export const canyon: MapDef = buildCanyon();
