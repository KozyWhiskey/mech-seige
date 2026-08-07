import type { MapDef } from '@mech/sim';
import { MATERIAL } from '../schema.js';
import { Grid, fillColumns, makeRng, pickSpawns, smoothHeights, wave } from './terrain.js';

const W = 1600;
const H = 720;
const SEED = 0x5c2a9047;

/**
 * SCRAPYARD — a dirt floor buried under mounds of dead mechs.
 *
 * Tactical character: the only map where all four destructible materials
 * appear together. Scrap piles blow apart fast, the concrete slabs under them
 * do not, and the difference is invisible until you shoot it. Broken sightlines
 * everywhere; short-range missiles are unusually good.
 */
export function buildScrapyard(): MapDef {
  const g = new Grid(W, H);
  const rng = makeRng(SEED);
  const heights = new Int32Array(W);

  for (let x = 0; x < W; x++) {
    heights[x] = 512 + wave(Math.trunc((x * 4) / 9), 16) + rng.jitter(2);
  }
  smoothHeights(heights, 7, 2);

  fillColumns(g, heights, [
    { mat: MATERIAL.Dirt, depth: 20 },
    { mat: MATERIAL.Rock, depth: 0 },
  ]);

  // Half-buried concrete foundations — the hard skeleton of the yard.
  for (const fx of [240, 560, 880, 1200, 1440]) {
    g.fillRect(fx - 70, heights[fx] - 8, 140, 90, MATERIAL.Concrete);
  }

  // Scrap mounds, deterministically placed across ten bands.
  for (let i = 0; i < 10; i++) {
    const band = 110 + Math.trunc((i * (W - 260)) / 9);
    const mx = band + rng.jitter(26);
    const rx = rng.int(52, 88);
    const ry = rng.int(30, 58);
    const my = heights[Math.max(0, Math.min(W - 1, mx))] + Math.trunc(ry / 2);
    g.fillEllipse(mx, my, rx, ry, MATERIAL.Scrap);
  }

  // A few rusted spars poking out of the piles.
  for (let i = 0; i < 6; i++) {
    const sx = 180 + Math.trunc((i * (W - 360)) / 5) + rng.jitter(30);
    const top = g.topSolid(sx);
    if (top < H) g.fillRect(sx - 5, top - rng.int(26, 54), 10, 60, MATERIAL.Scrap);
  }

  g.addBedrockShell();

  return {
    id: 'scrapyard',
    name: 'Scrapyard',
    width: W,
    height: H,
    gravity: 0.052,
    maxWind: 5,
    terrainRLE: g.toRle(),
    spawnPoints: pickSpawns(g, { count: 8, margin: 72, maxRoughness: 28 }),
    theme: 'rust_overcast',
    description:
      'Mounds of dead mechs over old concrete footings. Soft cover on top, hard cover underneath, and you never know which you hit.',
  };
}

export const scrapyard: MapDef = buildScrapyard();
