import type { MapDef } from '@mech/sim';
import { MATERIAL } from '../schema.js';
import { Grid, clamp, fillColumns, makeRng, pickSpawns, wave } from './terrain.js';

const W = 1600;
const H = 760;
const SEED = 0xf0117d29;

/** Terrace tops, left to right. A symmetric ziggurat with a high centre. */
const TIERS = [630, 552, 474, 396, 396, 474, 552, 630];
const BAND = W / TIERS.length; // 200px per terrace

/**
 * FOUNDRY — a stepped concrete ziggurat, high in the middle, with slag
 * trenches cut at every terrace joint.
 *
 * Tactical character: pure verticality with hard edges. Holding the centre
 * gives you elevation on everyone, but the terraces are flat concrete with no
 * cover on them, so the high ground is also the exposed ground. The trenches
 * are the only place to hide, and they eat low-arc shots.
 */
export function buildFoundry(): MapDef {
  const g = new Grid(W, H);
  const rng = makeRng(SEED);
  const heights = new Int32Array(W);

  for (let x = 0; x < W; x++) {
    const band = clamp(Math.trunc(x / BAND), 0, TIERS.length - 1);
    let h = TIERS[band];

    // Chamfer the terrace edges so mechs can climb between levels.
    const local = x - band * BAND;
    const prev = TIERS[clamp(band - 1, 0, TIERS.length - 1)];
    const next = TIERS[clamp(band + 1, 0, TIERS.length - 1)];
    const ramp = 54;
    if (local < ramp && prev !== h) {
      h += Math.trunc(((prev - h) * (ramp - local)) / ramp);
    } else if (local > BAND - ramp && next !== h) {
      h += Math.trunc(((next - h) * (local - (BAND - ramp))) / ramp);
    }

    heights[x] = h + wave(Math.trunc((x * 9) / 4), 2) + rng.jitter(1);
  }

  fillColumns(g, heights, [
    { mat: MATERIAL.Concrete, depth: 26 },
    { mat: MATERIAL.Rock, depth: 120 },
    { mat: MATERIAL.Dirt, depth: 0 },
  ]);

  // Slag trenches at the terrace joints: shallow, but they swallow flat shots.
  for (let i = 1; i < TIERS.length; i++) {
    const tx = Math.trunc(i * BAND);
    const top = g.topSolid(tx);
    if (top >= H) continue;
    g.fillRect(tx - 11, top, 22, 74, MATERIAL.Air);
  }

  // Scrap gantries bridging two of the trenches.
  for (const bx of [Math.trunc(BAND * 2), Math.trunc(BAND * 6)]) {
    g.fillRect(bx - 26, g.topSolid(bx - 30) - 4, 52, 8, MATERIAL.Scrap);
  }

  g.addBedrockShell();

  return {
    id: 'foundry',
    name: 'Foundry Terraces',
    width: W,
    height: H,
    gravity: 0.06,
    maxWind: 4,
    terrainRLE: g.toRle(),
    spawnPoints: pickSpawns(g, { count: 8, margin: 64, maxRoughness: 24 }),
    theme: 'foundry_ember',
    description:
      'Eight poured terraces climbing to a bare summit. The high ground here has no cover on it, and everyone can see you take it.',
  };
}

export const foundry: MapDef = buildFoundry();
