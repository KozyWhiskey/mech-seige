/**
 * The renderer's terrain mirror must carve exactly what the authority carved.
 *
 * `presentationSync.test.ts` in `@mech/tools` proves the *event contract* — that
 * `TerrainDeformed` carries enough information to reproduce the sim's mask. This
 * file proves the client actually uses it, by driving the real `TerrainLayer`.
 *
 * The bug it guards: `carveCircle` used to stamp a plain jittered disc with no
 * material model, so on rock and concrete it removed up to twice the pixels the
 * sim did — the player read a sightline off a crater that was not there, and the
 * end-of-turn resync popped the wall back.
 */
import { describe, expect, it } from 'vitest';
import { cloneTerrain, deformCircle, terrainFromRle } from '@mech/sim';
import type { RleTerrain, TerrainState } from '@mech/sim';

import { TerrainLayer } from './TerrainLayer';

const W = 400;
const H = 300;
const SURFACE = 140;

/** Dirt over rock over concrete on bedrock — resistance has to matter. */
function layered(): TerrainState {
  const solid = new Uint8Array(W * H);
  for (let y = SURFACE; y < H - 1; y++) {
    const mat = y < SURFACE + 30 ? 1 : y < SURFACE + 70 ? 2 : 4;
    solid.fill(mat, y * W, (y + 1) * W);
  }
  solid.fill(5, (H - 1) * W, H * W);

  const runs: number[] = [];
  let cur = solid[0];
  let len = 1;
  for (let i = 1; i < W * H; i++) {
    if (solid[i] === cur) {
      len++;
    } else {
      runs.push(cur, len);
      cur = solid[i];
      len = 1;
    }
  }
  runs.push(cur, len);
  const rle: RleTerrain = { width: W, height: H, runs };
  return terrainFromRle(rle);
}

/** The layer's private mask, which is the thing under test. */
function mirrorOf(layer: TerrainLayer): Uint8Array {
  return (layer as unknown as { mirror: Uint8Array }).mirror;
}

function diffCount(a: Uint8Array, b: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

describe('TerrainLayer.carveCircle', () => {
  it.each([
    { where: 'dirt', y: SURFACE + 10 },
    { where: 'rock', y: SURFACE + 45 },
    { where: 'concrete', y: SURFACE + 90 },
    { where: 'the surface', y: SURFACE },
  ])('matches the authority when carving into $where', ({ y }) => {
    const authority = layered();
    const layer = new TerrainLayer();
    layer.setTerrain(authority);

    const budget = 55;
    layer.carveCircle(W / 2, y, budget);
    deformCircle(authority, W / 2, y, budget, 1);

    expect(diffCount(authority.solid, mirrorOf(layer))).toBe(0);
  });

  it('never breaches bedrock', () => {
    const authority = layered();
    const layer = new TerrainLayer();
    layer.setTerrain(authority);

    layer.carveCircle(W / 2, H - 5, 400);
    const m = mirrorOf(layer);
    for (let x = 0; x < W; x++) {
      expect(m[(H - 1) * W + x]).toBe(5);
    }
  });

  it('reports the material it destroyed, for debris tinting', () => {
    const authority = layered();
    const layer = new TerrainLayer();
    layer.setTerrain(authority);

    const res = layer.carveCircle(W / 2, SURFACE + 10, 40);
    expect(res.removed).toBeGreaterThan(0);
    expect(res.dominant).toBe(1); // dirt layer
  });

  it('stamps a slab the same way the authority does', () => {
    const authority = layered();
    const layer = new TerrainLayer();
    layer.setTerrain(authority);

    // Straddling the surface line is the case the old air-only fill got wrong:
    // it wrote fewer than half the slab's pixels and the riser animated hollow.
    const x = W / 2 - 13;
    const y = SURFACE - 20;
    layer.addRect(x, y, 26, 44, 4);

    const expected = cloneTerrain(authority);
    for (let yy = y; yy < y + 44; yy++) {
      for (let xx = x; xx < x + 26; xx++) {
        const i = yy * W + xx;
        if (expected.solid[i] === 5) continue;
        expected.solid[i] = 4;
      }
    }
    expect(diffCount(expected.solid, mirrorOf(layer))).toBe(0);
  });
});
