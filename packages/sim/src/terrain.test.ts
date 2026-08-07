/**
 * Powder settle + deform integration: overhang collapse, bedrock immovability,
 * determinism. Smoke coverage for full matches lives in smoke.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { Material } from './types.js';
import type { TerrainState } from './types.js';
import { hashTerrain } from './hash/index.js';
import {
  addRect,
  deformCircle,
  materialAt,
  rebuildColumns,
  settlePowder,
} from './terrain/index.js';

/** Empty sky, optional fill, 1-row bedrock floor. */
function boxTerrain(width: number, height: number, fill: (t: TerrainState) => void): TerrainState {
  const solid = new Uint8Array(width * height);
  solid.fill(Material.Bedrock, (height - 1) * width, height * width);
  const t: TerrainState = {
    width,
    height,
    solid,
    columnHeight: new Int32Array(width),
  };
  fill(t);
  rebuildColumns(t, 0, width - 1);
  return t;
}

function countMaterial(t: TerrainState, mat: Material): number {
  let n = 0;
  for (let i = 0; i < t.solid.length; i++) if (t.solid[i] === mat) n++;
  return n;
}

describe('powder settle', () => {
  it('collapses a dirt overhang into the gap below', () => {
    // Dirt shelf at y=4..5 over air, supported only on the left; ground below.
    const t = boxTerrain(16, 12, (terr) => {
      for (let y = 8; y <= 10; y++) {
        for (let x = 0; x < 16; x++) terr.solid[y * 16 + x] = Material.Dirt;
      }
      for (let y = 6; y <= 7; y++) {
        for (let x = 6; x <= 9; x++) terr.solid[y * 16 + x] = Material.Dirt;
      }
      for (let y = 4; y <= 5; y++) {
        for (let x = 10; x <= 13; x++) terr.solid[y * 16 + x] = Material.Dirt;
      }
    });

    expect(materialAt(t, 12, 4)).toBe(Material.Dirt);
    expect(materialAt(t, 12, 6)).toBe(Material.Air);

    const before = countMaterial(t, Material.Dirt);
    const res = settlePowder(t, 0, 15);
    expect(res.changed).toBe(true);
    expect(countMaterial(t, Material.Dirt)).toBe(before);

    expect(materialAt(t, 12, 4)).toBe(Material.Air);
    expect(materialAt(t, 12, 5)).toBe(Material.Air);
    let dirtBelow = 0;
    for (let y = 6; y <= 10; y++) {
      if (materialAt(t, 12, y) === Material.Dirt) dirtBelow++;
    }
    expect(dirtBelow).toBeGreaterThan(0);
  });

  it('never moves bedrock', () => {
    const t = boxTerrain(12, 10, (terr) => {
      for (let y = 2; y <= 3; y++) {
        for (let x = 4; x <= 7; x++) terr.solid[y * 12 + x] = Material.Dirt;
      }
      for (let y = 4; y <= 8; y++) terr.solid[y * 12 + 2] = Material.Bedrock;
    });

    const bedrockBefore = t.solid.slice();
    settlePowder(t, 0, 11);

    for (let i = 0; i < t.solid.length; i++) {
      if (bedrockBefore[i] === Material.Bedrock) {
        expect(t.solid[i]).toBe(Material.Bedrock);
      }
      if (t.solid[i] === Material.Bedrock) {
        expect(bedrockBefore[i]).toBe(Material.Bedrock);
      }
    }
    for (let y = 4; y <= 8; y++) {
      expect(materialAt(t, 2, y)).toBe(Material.Bedrock);
    }
  });

  it('is deterministic: identical masks hash identically after settle', () => {
    function build(): TerrainState {
      return boxTerrain(24, 16, (terr) => {
        for (let y = 10; y <= 14; y++) {
          for (let x = 0; x < 24; x++) terr.solid[y * 24 + x] = Material.Dirt;
        }
        for (let x = 8; x <= 14; x++) {
          terr.solid[6 * 24 + x] = Material.Scrap;
          terr.solid[7 * 24 + x] = Material.Scrap;
        }
        for (let x = 4; x <= 7; x++) {
          terr.solid[8 * 24 + x] = Material.Rock;
          terr.solid[9 * 24 + x] = Material.Rock;
        }
      });
    }

    const a = build();
    const b = build();
    settlePowder(a, 0, 23);
    settlePowder(b, 0, 23);
    expect(hashTerrain(0x811c9dc5, a)).toBe(hashTerrain(0x811c9dc5, b));

    const h = hashTerrain(0x811c9dc5, a);
    const again = settlePowder(a, 0, 23);
    expect(again.changed).toBe(false);
    expect(hashTerrain(0x811c9dc5, a)).toBe(h);
  });

  it('deformCircle runs powder settle so columns stay consistent', () => {
    const t = boxTerrain(40, 20, (terr) => {
      for (let y = 6; y <= 18; y++) {
        for (let x = 0; x < 40; x++) terr.solid[y * 40 + x] = Material.Dirt;
      }
    });

    deformCircle(t, 20, 12, 5, 1);

    for (let x = 0; x < 40; x++) {
      expect(materialAt(t, x, 19)).toBe(Material.Bedrock);
    }
    let air = 0;
    for (let y = 6; y <= 18; y++) {
      for (let x = 10; x <= 30; x++) {
        if (materialAt(t, x, y) === Material.Air) air++;
      }
    }
    expect(air).toBeGreaterThan(0);
    for (let x = 0; x < 40; x++) {
      let top = 20;
      for (let y = 0; y < 20; y++) {
        if (t.solid[y * 40 + x] !== Material.Air) {
          top = y;
          break;
        }
      }
      expect(t.columnHeight[x]).toBe(top);
    }
  });

  it('settles to a fixed point — the scan band never skips a movable cell', () => {
    /**
     * `settlePowder` narrows its row scan to the band that moved last pass,
     * which is only sound because powder propagates exactly one row per pass.
     * If that reasoning were wrong the settle would stop early and leave a cell
     * that could still fall. Re-running an uncapped settle over a wider window
     * has to find nothing: that is the definition of "finished".
     */
    const SIZE = 300;
    const t = boxTerrain(SIZE, 200, (terr) => {
      for (let y = 60; y < 199; y++) {
        for (let x = 0; x < SIZE; x++) terr.solid[y * SIZE + x] = Material.Dirt;
      }
      // A few scrap seams so mixed mobilities are exercised too.
      for (let y = 80; y < 90; y++) {
        for (let x = 100; x < 160; x++) terr.solid[y * SIZE + x] = Material.Scrap;
      }
    });

    deformCircle(t, SIZE / 2, 70, 45, 1);
    deformCircle(t, SIZE / 2 - 60, 90, 30, 1);

    // Uncapped, so this genuinely runs to completion. (The settle inside
    // deformCircle is budgeted — see POWDER_SETTLE_MAX_PASSES — so it may stop
    // short by design; that is a separate knob and not what is under test.)
    settlePowder(t, 0, SIZE - 1);
    const settled = hashTerrain(0x811c9dc5, t);

    const again = settlePowder(t, 0, SIZE - 1);
    expect(again.changed, 'a completed settle left a cell that could still fall').toBe(false);
    expect(hashTerrain(0x811c9dc5, t)).toBe(settled);
  });

  it('carves a smaller crater in tougher material at a surface', () => {
    /**
     * MATERIAL_RESISTANCE is supposed to be what makes bunkering behind
     * concrete meaningful (GDD 4.6). It only ever worked when the blast centre
     * was fully buried: the pixel→ray bucket lookup negated dy while the rays
     * themselves were marched in screen space, so each pixel was limited by the
     * reach of the ray that flew the *opposite* way. At a surface impact —
     * which is every shot in a real match — the pixels below the blast were
     * gated by a ray that had flown straight up through open air on a full
     * budget, and dirt, rock and concrete all carved to the identical depth.
     */
    const SURF = 40;
    const SIZE = 200;

    function depthIn(material: Material): number {
      const t = boxTerrain(SIZE, 160, (terr) => {
        for (let y = SURF; y < 159; y++) {
          for (let x = 0; x < SIZE; x++) terr.solid[y * SIZE + x] = material;
        }
      });
      deformCircle(t, SIZE / 2, SURF, 50, 1);
      let floor = SURF;
      for (let y = SURF; y < 159; y++) {
        if (materialAt(t, SIZE / 2, y) !== Material.Air) break;
        floor = y;
      }
      return floor - SURF;
    }

    const dirt = depthIn(Material.Dirt);
    const rock = depthIn(Material.Rock);
    const concrete = depthIn(Material.Concrete);

    expect(dirt).toBeGreaterThan(0);
    expect(rock, `rock (${rock}) should resist more than dirt (${dirt})`).toBeLessThan(dirt);
    expect(
      concrete,
      `concrete (${concrete}) should resist more than rock (${rock})`,
    ).toBeLessThan(rock);
  });

  it('never carves through bedrock, whatever the budget', () => {
    const t = boxTerrain(80, 60, (terr) => {
      for (let y = 20; y <= 58; y++) {
        for (let x = 0; x < 80; x++) terr.solid[y * 80 + x] = Material.Dirt;
      }
      for (let x = 0; x < 80; x++) terr.solid[40 * 80 + x] = Material.Bedrock;
    });
    deformCircle(t, 40, 20, 400, 4);
    for (let x = 0; x < 80; x++) {
      expect(materialAt(t, x, 40)).toBe(Material.Bedrock);
    }
    // Nothing below the bedrock shelf was reached either.
    expect(materialAt(t, 40, 45)).toBe(Material.Dirt);
  });

  it('addRect of floating dirt settles onto the ground', () => {
    const t = boxTerrain(20, 14, (terr) => {
      for (let y = 11; y <= 12; y++) {
        for (let x = 0; x < 20; x++) terr.solid[y * 20 + x] = Material.Dirt;
      }
    });

    addRect(t, 6, 2, 4, 3, Material.Dirt);

    for (let y = 2; y <= 4; y++) {
      for (let x = 6; x <= 9; x++) {
        expect(materialAt(t, x, y)).toBe(Material.Air);
      }
    }
    expect(countMaterial(t, Material.Dirt)).toBe(20 * 2 + 4 * 3);
    expect(materialAt(t, 7, 10)).toBe(Material.Dirt);
  });
});
