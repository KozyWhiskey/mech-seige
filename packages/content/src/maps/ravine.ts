import type { MapDef } from '@mech/sim';
import { MATERIAL } from '../schema.js';
import {
  Grid,
  clamp,
  fillColumns,
  makeRng,
  pickSpawns,
  smoothHeights,
  wave,
} from './terrain.js';

const W = 1600;
const H = 720;
const SEED = 0x5ea51de1;

/**
 * RAVINE — rolling highlands split by a deep V-shaped chasm at dead centre.
 *
 * Tactical character: the two halves cannot walk to each other. Everything is
 * an indirect-fire duel across the gap, and knocking a mech into the ravine is
 * a legitimate win condition. Mortars and LRMs shine; flat energy weapons have
 * to find an angle over the lip.
 */
export function buildRavine(): MapDef {
  const g = new Grid(W, H);
  const rng = makeRng(SEED);
  const heights = new Int32Array(W);

  for (let x = 0; x < W; x++) {
    let h = 420;
    h += wave(Math.trunc((x * 3) / 8), 30);
    h += wave(Math.trunc((x * 9) / 8) + 120, 12);
    h += rng.jitter(2);
    heights[x] = h;
  }
  smoothHeights(heights, 6, 2);

  // The chasm: a quadratic V that bottoms out on the bedrock floor.
  const cx = 800;
  const halfW = 118;
  for (let x = cx - halfW; x <= cx + halfW; x++) {
    const d = halfW - Math.abs(x - cx);
    if (d <= 0) continue;
    heights[x] = clamp(heights[x] + Math.trunc((d * d) / 22), 0, H);
  }

  // Two ledges on the inner walls — the only cover you get near the edge.
  for (let x = cx - 108; x < cx - 74; x++) heights[x] = Math.min(heights[x], 512);
  for (let x = cx + 74; x < cx + 108; x++) heights[x] = Math.min(heights[x], 512);

  fillColumns(g, heights, [
    { mat: MATERIAL.Dirt, depth: 34 },
    { mat: MATERIAL.Rock, depth: 0 },
  ]);
  g.addBedrockShell();

  return {
    id: 'ravine',
    name: 'Ravine',
    width: W,
    height: H,
    gravity: 0.05,
    maxWind: 6,
    terrainRLE: g.toRle(),
    spawnPoints: pickSpawns(g, { count: 8, margin: 72 }),
    theme: 'highland_dusk',
    description:
      'A dry highland torn open by a chasm nothing can cross. Arc your shots or find a new line of work.',
  };
}

export const ravine: MapDef = buildRavine();
