import type { MapDef } from '@mech/sim';
import { MATERIAL } from '../schema.js';
import { Grid, fillColumns, makeRng, pickSpawns, smoothHeights, wave } from './terrain.js';

const W = 1600;
const H = 720;
const SEED = 0xc7a7e2f5;

/**
 * CRATER FIELD — ground that has already been shelled for a decade.
 *
 * Tactical character: nothing is flat and nothing is symmetrical. Crater rims
 * make excellent chest-high cover but block your own low shots, so the
 * dominant play is to sit *in* a crater and lob out of it. Light gravity
 * (0.042) stretches every arc, which makes the rims matter more than they
 * look like they should.
 */
export function buildCraterField(): MapDef {
  const g = new Grid(W, H);
  const rng = makeRng(SEED);
  const heights = new Int32Array(W);

  for (let x = 0; x < W; x++) {
    let h = 448;
    h += wave(Math.trunc((x * 5) / 16), 40);
    h += wave(Math.trunc((x * 11) / 8) + 200, 14);
    h += rng.jitter(3);
    heights[x] = h;
  }
  smoothHeights(heights, 5, 2);

  fillColumns(g, heights, [
    { mat: MATERIAL.Dirt, depth: 30 },
    { mat: MATERIAL.Rock, depth: 0 },
  ]);

  // Ejecta rims first, so the craters carved after them cut clean lips.
  const craters: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < 26; i++) {
    const band = 90 + Math.trunc((i * (W - 200)) / 25);
    const cx = Math.max(20, Math.min(W - 21, band + rng.jitter(24)));
    const r = rng.int(24, 62);
    const cy = heights[cx] + rng.jitter(14);
    craters.push({ x: cx, y: cy, r });
    g.fillEllipse(cx, cy + Math.trunc(r / 2), r + 10, Math.trunc(r / 2) + 8, MATERIAL.Dirt);
  }
  for (const c of craters) {
    g.carveCircle(c.x, c.y - Math.trunc(c.r / 3), c.r);
  }

  // Exposed bedrock knuckles where the shelling went all the way through.
  for (const kx of [420, 1180]) {
    g.fillEllipse(kx, heights[kx] + 70, 54, 34, MATERIAL.Rock);
  }

  g.addBedrockShell();

  return {
    id: 'crater_field',
    name: 'Crater Field',
    width: W,
    height: H,
    gravity: 0.042,
    maxWind: 7,
    terrainRLE: g.toRle(),
    spawnPoints: pickSpawns(g, { count: 8, margin: 76, maxRoughness: 30, headroom: 56 }),
    theme: 'ashfall_grey',
    description:
      'Ten years of off-map barrage, pocked and uneven. Sit in a hole and lob; the rim that protects you also blocks you.',
  };
}

export const craterField: MapDef = buildCraterField();
