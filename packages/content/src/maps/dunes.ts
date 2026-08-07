import type { MapDef } from '@mech/sim';
import { MATERIAL } from '../schema.js';
import { Grid, fillColumns, makeRng, pickSpawns, smoothHeights, wave } from './terrain.js';

const W = 1600;
const H = 720;
const SEED = 0x0d0e5a17;

/**
 * DUNES — deep rolling sand, nothing harder than dirt anywhere above bedrock.
 *
 * Tactical character: the softest map in the rotation. Every impact digs, so
 * cover erodes within a round or two and mechs sink into their own craters.
 * The highest wind ceiling in the game (9) makes ballistic and missile
 * families genuinely unreliable here, which is exactly when energy earns its
 * heat cost.
 */
export function buildDunes(): MapDef {
  const g = new Grid(W, H);
  const rng = makeRng(SEED);
  const heights = new Int32Array(W);

  for (let x = 0; x < W; x++) {
    let h = 408;
    h += wave(Math.trunc((x * 2) / 5), 72);
    h += wave(Math.trunc((x * 7) / 5) + 90, 26);
    h += wave(Math.trunc((x * 17) / 5) + 40, 9);
    h += rng.jitter(2);
    heights[x] = h;
  }
  smoothHeights(heights, 9, 2);

  // Sand is Dirt all the way down — maximum deformation, no hard layer.
  fillColumns(g, heights, [{ mat: MATERIAL.Dirt, depth: 0 }]);

  // A handful of half-buried rock ribs so the map is not entirely featureless.
  for (const rx of [270, 620, 1010, 1360]) {
    g.fillEllipse(rx, heights[rx] + 40, 60, 26, MATERIAL.Rock);
  }

  g.addBedrockShell();

  return {
    id: 'dunes',
    name: 'Shifting Dunes',
    width: W,
    height: H,
    gravity: 0.046,
    maxWind: 9,
    terrainRLE: g.toRle(),
    spawnPoints: pickSpawns(g, { count: 8, margin: 76, maxRoughness: 26 }),
    theme: 'desert_noon',
    description:
      'Soft sand and a howling crosswind. Cover you dig is cover you lose, and every shot needs re-solving.',
  };
}

export const dunes: MapDef = buildDunes();
