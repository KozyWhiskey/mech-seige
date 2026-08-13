import { describe, expect, it } from 'vitest';
import { CHASSIS, WEAPONS } from '@mech/content';

import { bakeToCollisionPixels } from './bake';
import { PixelBuffer } from './buffer';
import { composeMechPixels } from './compose';
import { DISPLAY_WEAPON_IDS, displaySlotAccepts, withDisplayWeapons } from './displayLoadouts';
import { OXBLOOD, BRASS, BRASS_SPEC } from './materials';
import { paintChassis } from './chassisPainter';
import { buildMountLayout } from './mountLayout';
import { countColorPixels, countSolidComponents, shoulderMassAboveVisor } from './silhouetteQA';
import { chassisFitScale, CHASSIS_PIXEL_SIZE } from './types';
import { paintAimWeapon } from './weaponPainter';

describe('chassisFitScale', () => {
  it('fits Scout sprite world size to collision box', () => {
    const canvas = CHASSIS_PIXEL_SIZE.Scout;
    const chassis = CHASSIS.scout;
    const s = chassisFitScale(chassis, canvas);
    expect(canvas.w * s).toBeLessThanOrEqual(chassis.width + 1e-9);
    expect(canvas.h * s).toBeLessThanOrEqual(chassis.height + 1e-9);
    // Height is the tighter constraint for Scout (26/60 < 22/48).
    expect(s).toBeCloseTo(chassis.height / canvas.h, 6);
  });
});

describe('paintAimWeapon', () => {
  it('leaves buffer clear with length 0 when empty and not destroyed', () => {
    const buf = PixelBuffer.from({ w: 48, h: 20 });
    buf.fillRect(0, 0, 8, 8, 0xff0000);
    const meta = paintAimWeapon(buf, null, false);
    expect(meta.length).toBe(0);
    expect(meta.thickness).toBe(0);
    let opaque = 0;
    for (let i = 3; i < buf.data.length; i += 4) {
      if (buf.data[i] > 0) opaque++;
    }
    expect(opaque).toBe(0);
  });

  it('paints a stub only when destroyed', () => {
    const buf = PixelBuffer.from({ w: 48, h: 20 });
    buf.clear();
    const meta = paintAimWeapon(buf, null, true);
    expect(meta.length).toBeGreaterThan(0);
    let opaque = 0;
    for (let i = 3; i < buf.data.length; i += 4) {
      if (buf.data[i] > 0) opaque++;
    }
    expect(opaque).toBeGreaterThan(0);
  });
});

describe('PixelBuffer.scaleNearest', () => {
  it('samples integer nearest-neighbour into target size', () => {
    const src = PixelBuffer.from({ w: 4, h: 2 });
    src.clear();
    src.set(0, 0, 0xff0000);
    src.set(3, 1, 0x00ff00);
    const out = src.scaleNearest(2, 2);
    expect(out.w).toBe(2);
    expect(out.h).toBe(2);
    // (0,0) → src (0,0) red
    const tl = out.idx(0, 0);
    expect(out.data[tl]).toBe(255);
    expect(out.data[tl + 1]).toBe(0);
    expect(out.data[tl + 3]).toBe(255);
    // (1,1) → sx=floor(1*4/2)=2, sy=floor(1*2/2)=1 → src (2,1) empty;
    // place green at (3,1) which maps from x where floor(x*4/2)=3 → none for dw=2.
    // Upscale smoke: 1×1 → 3×3
    const one = PixelBuffer.from({ w: 1, h: 1 });
    one.set(0, 0, 0x112233);
    const up = one.scaleNearest(3, 3);
    expect(up.w).toBe(3);
    expect(up.h).toBe(3);
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        const i = up.idx(x, y);
        expect(up.data[i]).toBe(0x11);
        expect(up.data[i + 1]).toBe(0x22);
        expect(up.data[i + 2]).toBe(0x33);
        expect(up.data[i + 3]).toBe(255);
      }
    }
  });
});

describe('composeMechPixels', () => {
  it('applies fitScale to worldMount (not hard-coded DISPLAY_SCALE=2)', () => {
    const chassis = CHASSIS.skirmisher;
    const composed = composeMechPixels(chassis, {
      className: chassis.className,
      pose: 'stand',
      deployed: false,
      destroyedSections: { legs: false, torso: false, arms: false },
      wrecked: false,
      teamAccent: 0xffb03a,
      weapons: chassis.hardpoints.map(() => null),
      aimHardpoint: null,
    });
    const expected = chassisFitScale(chassis, composed.layout.canvas);
    expect(composed.fitScale).toBeCloseTo(expected, 6);
    expect(composed.worldMount.length).toBe(0);
    // World height ≈ collision height.
    expect(composed.layout.canvas.h * composed.fitScale).toBeCloseTo(
      Math.min(
        chassis.height,
        chassis.width * (composed.layout.canvas.h / composed.layout.canvas.w),
      ),
      5,
    );
  });
});

describe('bakeToCollisionPixels', () => {
  it('downscales to fitScale dims, sets fitScale=1, and re-applies 2px Ink Void rim', () => {
    const chassis = CHASSIS.scout;
    const native = composeMechPixels(chassis, {
      className: chassis.className,
      pose: 'stand',
      deployed: false,
      destroyedSections: { legs: false, torso: false, arms: false },
      wrecked: false,
      teamAccent: 0xffb03a,
      weapons: chassis.hardpoints.map(() => null),
      aimHardpoint: null,
    });
    const oldFit = native.fitScale;
    const baked = bakeToCollisionPixels(native, chassis);
    expect(baked.fitScale).toBe(1);
    expect(baked.body.h).toBe(Math.round(native.layout.canvas.h * oldFit));
    expect(baked.body.w).toBe(Math.round(native.layout.canvas.w * oldFit));
    expect(baked.layout.canvas.w).toBe(baked.body.w);
    expect(baked.layout.canvas.h).toBe(baked.body.h);

    // Neo Foundry: Void-only sticker rim (no Facet softener on exterior).
    const voidC = OXBLOOD.plateVoid;
    const { w, h, data } = baked.body;
    let voidCount = 0;
    let exteriorVoid = 0;
    let exteriorOpaque = 0;
    const hexAt = (x: number, y: number) => {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) return -1;
      return ((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!) >>> 0;
    };
    const isOpaque = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      return data[(y * w + x) * 4 + 3]! > 0;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const hex = hexAt(x, y);
        if (hex === voidC) voidCount++;
        if (hex < 0) continue;
        let border = false;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          if (!isOpaque(x + dx, y + dy)) {
            border = true;
            break;
          }
        }
        if (!border) continue;
        exteriorOpaque++;
        if (hex === voidC) exteriorVoid++;
      }
    }
    expect(voidCount).toBeGreaterThan(0);
    expect(exteriorOpaque).toBeGreaterThan(0);
    // Most of the silhouette edge should be Ink Void (2px sticker cutout).
    expect(exteriorVoid / exteriorOpaque).toBeGreaterThan(0.7);
  });
});

/** Visor Slit pixels — glow-gated when provided (Foundry Red paint shares the hex). */
function countVisorPixels(buf: PixelBuffer, visorHex: number, glow?: PixelBuffer): number {
  const { w, h, data } = buf;
  const gd = glow?.data;
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) continue;
      const hex = ((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!) >>> 0;
      if (hex !== visorHex) continue;
      if (gd && gd[i + 3]! === 0) continue;
      n++;
    }
  }
  return n;
}

/**
 * The preview table is hand-written ids with no compile-time link to content.
 * It shipped naming `repair_kit` and `railgun` — neither has ever existed — so
 * `withDisplayWeapons` silently returned null for those slots and the Siege
 * preview rendered one gun out of three. Nothing was red. These tests resolve
 * every id against the real table so that can't recur, including for a weapon
 * added later. See docs/ADDING-A-WEAPON.md.
 */
describe('display weapon table resolves against real content', () => {
  const classes = Object.keys(DISPLAY_WEAPON_IDS) as (keyof typeof DISPLAY_WEAPON_IDS)[];

  it.each(classes)('%s names only real weapons', (className) => {
    for (const id of DISPLAY_WEAPON_IDS[className]) {
      if (id === null) continue;
      expect(WEAPONS, `${className} preview names unknown weapon "${id}"`).toHaveProperty(id);
    }
  });

  it.each(Object.values(CHASSIS))('$className preview fills every hardpoint', (chassis) => {
    const filled = withDisplayWeapons(
      chassis,
      chassis.hardpoints.map(() => null),
      WEAPONS,
    );
    expect(filled).toHaveLength(chassis.hardpoints.length);
    // Every slot resolves — a null here means a bad id or a slot mismatch.
    for (let i = 0; i < chassis.hardpoints.length; i++) {
      const named = DISPLAY_WEAPON_IDS[chassis.className][i] ?? null;
      if (named === null) continue;
      expect(filled[i], `${chassis.className} slot ${i} ("${named}") did not resolve`).not.toBeNull();
    }
  });

  it.each(Object.values(CHASSIS))('$className preview weapons fit their slots', (chassis) => {
    DISPLAY_WEAPON_IDS[chassis.className].forEach((id, i) => {
      if (id === null) return;
      const def = WEAPONS[id as keyof typeof WEAPONS];
      if (!def) return; // reported by the id test above
      expect(
        displaySlotAccepts(chassis.hardpoints[i], def.slot),
        `${chassis.className} slot ${i} is ${chassis.hardpoints[i]} but "${id}" is ${def.slot}`,
      ).toBe(true);
    });
  });

  it('accepts a smaller weapon in a larger slot', () => {
    // The old strict `def.slot !== slot` check dropped legal fits like an S
    // weapon in an L hardpoint. GDD 5.1: a slot takes its own size or smaller.
    expect(displaySlotAccepts('L', 'S')).toBe(true);
    expect(displaySlotAccepts('M', 'M')).toBe(true);
    expect(displaySlotAccepts('S', 'M')).toBe(false);
  });
});

describe('MECH-VISUAL-SPEC baked QA', () => {
  const visorHex = 0xe23d3d; // Visor Slit (= Foundry Red)

  it('baked Scout has ≥2 visor pixels and display weapons when empty', () => {
    const chassis = CHASSIS.scout;
    const weapons = withDisplayWeapons(chassis, chassis.hardpoints.map(() => null), WEAPONS);
    expect(weapons.filter(Boolean).length).toBeGreaterThan(0);
    const baked = bakeToCollisionPixels(
      composeMechPixels(chassis, {
        className: chassis.className,
        pose: 'stand',
        deployed: false,
        destroyedSections: { legs: false, torso: false, arms: false },
        wrecked: false,
        teamAccent: 0xffb03a,
        weapons,
        aimHardpoint: null,
      }),
      chassis,
    );
    expect(countVisorPixels(baked.body, visorHex, baked.glow)).toBeGreaterThanOrEqual(2);
    // Ink Void landmarks (leg gap, knee pocket) — steel albedo is Shade→Mid→Light,
    // so Void islands are outline + explicit cavities only (fewer than when STEEL[0]=Void).
    expect(countColorPixels(baked.body, OXBLOOD.plateVoid)).toBeGreaterThan(4);
    expect(countSolidComponents(baked.body, OXBLOOD.plateVoid)).toBeGreaterThanOrEqual(2);
    const brassPx =
      countColorPixels(baked.body, BRASS[1]!) + countColorPixels(baked.body, BRASS_SPEC);
    expect(brassPx).toBeGreaterThanOrEqual(1);
  });

  it('baked Skirmisher meets visor and landmark thresholds', () => {
    const chassis = CHASSIS.skirmisher;
    const weapons = withDisplayWeapons(chassis, chassis.hardpoints.map(() => null), WEAPONS);
    const baked = bakeToCollisionPixels(
      composeMechPixels(chassis, {
        className: chassis.className,
        pose: 'stand',
        deployed: false,
        destroyedSections: { legs: false, torso: false, arms: false },
        wrecked: false,
        teamAccent: 0xffb03a,
        weapons,
        aimHardpoint: null,
      }),
      chassis,
    );
    expect(countVisorPixels(baked.body, visorHex, baked.glow)).toBeGreaterThanOrEqual(2);
    expect(countColorPixels(baked.body, OXBLOOD.plateVoid)).toBeGreaterThan(3);
    expect(countSolidComponents(baked.body, OXBLOOD.plateVoid)).toBeGreaterThanOrEqual(1);
  });

  it('baked Bulwark is wider than Skirmisher at collision scale', () => {
    const mkSpec = (ch: (typeof CHASSIS)[keyof typeof CHASSIS]) => ({
      className: ch.className,
      pose: 'stand' as const,
      deployed: false,
      destroyedSections: { legs: false, torso: false, arms: false },
      wrecked: false,
      teamAccent: 0xffb03a,
      weapons: withDisplayWeapons(ch, ch.hardpoints.map(() => null), WEAPONS),
      aimHardpoint: null,
    });
    const skirm = bakeToCollisionPixels(
      composeMechPixels(CHASSIS.skirmisher, mkSpec(CHASSIS.skirmisher)),
      CHASSIS.skirmisher,
    );
    const bulw = bakeToCollisionPixels(
      composeMechPixels(CHASSIS.bulwark, mkSpec(CHASSIS.bulwark)),
      CHASSIS.bulwark,
    );
    expect(bulw.body.w).toBeGreaterThan(skirm.body.w * 1.15);
    expect(countVisorPixels(bulw.body, visorHex, bulw.glow)).toBeGreaterThanOrEqual(2);
    expect(countSolidComponents(bulw.body, OXBLOOD.plateVoid)).toBeGreaterThanOrEqual(1);
  });

  it('baked Siege deployed meets visor and void structure thresholds', () => {
    const chassis = CHASSIS.siege;
    const weapons = withDisplayWeapons(chassis, chassis.hardpoints.map(() => null), WEAPONS);
    const baked = bakeToCollisionPixels(
      composeMechPixels(chassis, {
        className: chassis.className,
        pose: 'stand',
        deployed: true,
        destroyedSections: { legs: false, torso: false, arms: false },
        wrecked: false,
        teamAccent: 0xffb03a,
        weapons,
        aimHardpoint: null,
      }),
      chassis,
    );
    expect(baked.body.h).toBeGreaterThanOrEqual(40);
    expect(countVisorPixels(baked.body, visorHex, baked.glow)).toBeGreaterThanOrEqual(2);
    expect(countColorPixels(baked.body, OXBLOOD.plateVoid)).toBeGreaterThan(4);
    expect(shoulderMassAboveVisor(baked.body, visorHex, OXBLOOD.plateVoid, baked.glow)).toBe(true);
    expect(countSolidComponents(baked.body, OXBLOOD.plateVoid)).toBeGreaterThanOrEqual(1);
  });

  it('limb replacement clears forearm stub when autocannon equipped', () => {
    const chassis = CHASSIS.scout;
    const weapons = withDisplayWeapons(chassis, chassis.hardpoints.map(() => null), WEAPONS);
    const native = composeMechPixels(chassis, {
      className: chassis.className,
      pose: 'stand',
      deployed: false,
      destroyedSections: { legs: false, torso: false, arms: false },
      wrecked: false,
      teamAccent: 0xffb03a,
      weapons,
      aimHardpoint: null,
    });
    const baked = bakeToCollisionPixels(native, chassis);
    // Gun mass should extend further forward than stub-only native width at mount.
    const foreMount = native.layout.mounts.find((m) => m.role === 'arm_fore')!;
    let maxGunX = 0;
    const { w, h, data } = native.body;
    for (let y = foreMount.y - 8; y < foreMount.y + 8; y++) {
      for (let x = foreMount.x; x < w; x++) {
        const i = (y * w + x) * 4;
        if (data[i + 3]! > 0) maxGunX = Math.max(maxGunX, x);
      }
    }
    expect(maxGunX).toBeGreaterThan(foreMount.x + 8);
  });

  it('paintChassis does not apply outlineVoidRim (rim only in bake)', () => {
    const layout = buildMountLayout('Scout', CHASSIS.scout.hardpoints);
    const body = PixelBuffer.from({ w: layout.canvas.w, h: layout.canvas.h });
    const glow = PixelBuffer.from({ w: layout.canvas.w, h: layout.canvas.h });
    body.clear();
    glow.clear();
    paintChassis(body, glow, layout, {
      className: 'Scout',
      pose: 'stand',
      deployed: false,
      destroyedSections: { legs: false, torso: false, arms: false },
      wrecked: false,
      teamAccent: 0xffb03a,
      weapons: [],
      aimHardpoint: null,
    });
    // Pre-bake: outer edge should not be uniformly Void (rim is bake-only).
    let edgeVoid = 0;
    let edgeOpaque = 0;
    const { w, h, data } = body;
    for (let x = 0; x < w; x++) {
      for (const y of [0, h - 1]) {
        const i = (y * w + x) * 4;
        if (data[i + 3] === 0) continue;
        edgeOpaque++;
        const hex = ((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!) >>> 0;
        if (hex === OXBLOOD.plateVoid) edgeVoid++;
      }
    }
    expect(edgeOpaque).toBeGreaterThan(0);
    expect(edgeVoid / edgeOpaque).toBeLessThan(0.85);
  });
});
