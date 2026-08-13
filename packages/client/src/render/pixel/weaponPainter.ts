/**
 * Modular weapon overlays — Neo Foundry family language (ART-DIRECTION §5).
 * Boxy receivers that change silhouette; Foundry Red latch/tip accents (not full brass).
 * Painted at mount anchors; aiming weapon goes into a separate barrel buffer
 * with pivot at origin along +x.
 */

import { PixelBuffer } from './buffer';
import { plate } from './draw';
import { OXBLOOD, STEEL, tone } from './materials';
import type { EquippedWeaponRef, HardpointMount } from './types';
import type { SlotSize, WeaponFamily } from '../sim-contract';

/** Foundry Red latch / tip accent — sparingly on weapons. */
const FOUNDRY = OXBLOOD.crimsonHull;

function slotScale(slot: SlotSize): number {
  return slot === 'L' ? 2.0 : slot === 'M' ? 1.7 : 1.4;
}

/** M/L on forearm hardpoint replaces the limb plate cluster (§4.4). */
export function replacesForearm(mount: HardpointMount, weapon: EquippedWeaponRef): boolean {
  return mount.role === 'arm_fore' && (weapon.slot === 'M' || weapon.slot === 'L');
}

function clearForearm(buf: PixelBuffer, mount: HardpointMount): void {
  const x0 = mount.x - 8;
  const y0 = mount.y - 14;
  buf.fillRect(x0, y0, 20, 16, 0, 0);
  plate(buf, mount.x - 4, mount.y - 6, 4, 4, STEEL);
}

/** Paint a weapon centered on mount (x,y) into the chassis body buffer. */
export function paintWeaponOnMount(
  buf: PixelBuffer,
  mount: HardpointMount,
  weapon: EquippedWeaponRef,
  destroyed: boolean,
): void {
  if (destroyed) {
    paintDestroyedStub(buf, mount.x, mount.y, weapon.slot);
    return;
  }
  const s = slotScale(weapon.slot);
  if (replacesForearm(mount, weapon)) {
    clearForearm(buf, mount);
    paintFamily(buf, mount.x - 2, mount.y, weapon.family, weapon.slot, s, mount.forward);
    return;
  }
  paintFamily(buf, mount.x, mount.y, weapon.family, weapon.slot, s, mount.forward);
}

/**
 * Paint aiming weapon into a dedicated buffer. Pivot at (0, midY), barrel along +x.
 * Returns barrel length in pixels for world mount sizing.
 *
 * Empty + not destroyed → clear buffer, length 0 (never invent a hangar gun).
 * Destroyed stub only when `destroyed === true`.
 */
export function paintAimWeapon(
  buf: PixelBuffer,
  weapon: EquippedWeaponRef | null,
  destroyed: boolean,
): { length: number; thickness: number; pivotY: number } {
  const pivotY = Math.floor(buf.h / 2);

  if (!weapon) {
    buf.clear();
    if (!destroyed) {
      return { length: 0, thickness: 0, pivotY };
    }
    const slot: SlotSize = 'M';
    const s = slotScale(slot);
    const len = Math.round(18 * s);
    const thick = Math.round(6 * s);
    paintDestroyedStub(buf, 2, pivotY, slot);
    return { length: Math.round(len * 0.3), thickness: thick, pivotY };
  }

  const slot = weapon.slot;
  const s = slotScale(slot);
  const len = Math.round((slot === 'L' ? 30 : slot === 'M' ? 20 : 13) * s);
  const thick = Math.round((slot === 'L' ? 9 : slot === 'M' ? 6 : 4) * s);

  if (destroyed) {
    paintDestroyedStub(buf, 2, pivotY, slot);
    return { length: Math.round(len * 0.3), thickness: thick, pivotY };
  }

  paintFamily(buf, 0, pivotY, weapon.family, slot, s, 1);
  return { length: len, thickness: thick, pivotY };
}

function paintDestroyedStub(buf: PixelBuffer, x: number, y: number, slot: SlotSize): void {
  const w = slot === 'L' ? 8 : slot === 'M' ? 6 : 4;
  plate(buf, x, y - 2, w, 4, STEEL);
  buf.set(x + w, y - 1, OXBLOOD.plateVoid);
  buf.set(x + w + 1, y, 0x5a4a3e);
  buf.set(x + w, y + 1, 0x5a4a3e);
}

function paintFamily(
  buf: PixelBuffer,
  x: number,
  y: number,
  family: WeaponFamily,
  slot: SlotSize,
  s: number,
  forward: 1 | -1,
): void {
  const dir = forward;
  switch (family) {
    case 'energy':
      paintEnergy(buf, x, y, slot, s, dir);
      break;
    case 'missile':
      paintMissile(buf, x, y, slot, s, dir);
      break;
    case 'utility':
      paintUtility(buf, x, y, slot, s, dir);
      break;
    case 'ballistic':
    default:
      paintBallistic(buf, x, y, slot, s, dir);
      break;
  }
}

/** Ballistic — boxy receiver + barrel; Foundry Red tip/latch; drum mass on M/L. */
function paintBallistic(
  buf: PixelBuffer,
  x: number,
  y: number,
  slot: SlotSize,
  s: number,
  dir: 1 | -1,
): void {
  const len = Math.round((slot === 'L' ? 28 : slot === 'M' ? 18 : 11) * s);
  const h = Math.round((slot === 'L' ? 8 : slot === 'M' ? 5 : 3) * s);
  const bx = dir > 0 ? x : x - len;
  const midY = y;

  if (slot === 'L') {
    plate(buf, bx, midY - Math.floor(h / 2) - 1, Math.round(len * 0.42), h + 2, STEEL, {
      staggerR: 1,
      notch: 'tr',
    });
    const rearX = dir > 0 ? bx - 3 : bx + Math.round(len * 0.42);
    plate(buf, rearX, midY - 2, 4, 5, STEEL, { notch: 'bl' });

    const barrelX = dir > 0 ? bx + Math.round(len * 0.38) : bx;
    const barrelW = Math.round(len * 0.55);
    const bh = Math.max(3, h - 2);
    plate(buf, barrelX, midY - Math.floor(bh / 2), barrelW, bh, STEEL);
    for (let i = 0; i < 4; i++) {
      const rx = barrelX + 2 + i * Math.max(2, Math.floor(barrelW / 5));
      buf.vline(rx, midY - Math.floor(bh / 2) + 1, midY + Math.floor(bh / 2) - 1, tone(STEEL, 0));
    }

    const rotX = dir > 0 ? barrelX + barrelW - 8 : barrelX + 1;
    for (let i = 0; i < 4; i++) {
      buf.hline(rotX, rotX + 5, midY - 2 + i, i % 2 === 0 ? tone(STEEL, 0) : tone(STEEL, 2));
    }

    // Foundry Red muzzle latch + soot tip
    const tipX = dir > 0 ? bx + len - 5 : bx;
    plate(buf, tipX, midY - Math.floor(h / 2) - 1, 5, h + 2, STEEL);
    buf.fillRect(tipX + 1, midY - 1, 3, 2, FOUNDRY);
    buf.set(tipX + 2, midY - 1, OXBLOOD.plateVoid);
    buf.set(tipX + 2, midY + 1, OXBLOOD.plateVoid);
    buf.set(tipX + 4, midY, OXBLOOD.plateVoid);

    const drumR = 4;
    const drumX = dir > 0 ? bx + 5 : bx + Math.round(len * 0.25);
    const drumY = midY + Math.floor(h / 2) + 2;
    buf.disc(drumX, drumY, drumR, tone(STEEL, 1));
    buf.disc(drumX, drumY, drumR - 1, tone(STEEL, 0));
    buf.set(drumX, drumY, OXBLOOD.plateVoid);
    for (let i = 0; i < 4; i++) {
      buf.set(drumX + 2 + i, drumY - drumR + 1 + (i % 2), FOUNDRY);
    }
    return;
  }

  const recvH = slot === 'M' ? h + 2 : h;
  plate(buf, bx, midY - Math.floor(recvH / 2), Math.round(len * 0.48), recvH, STEEL, {
    staggerR: 1,
  });
  const barrelX = dir > 0 ? bx + Math.round(len * 0.42) : bx;
  const barrelW = Math.round(len * 0.58);
  plate(buf, barrelX, midY - Math.max(1, Math.floor(h / 2) - 1), barrelW, Math.max(2, h - 2), STEEL);

  const tipW = slot === 'M' ? 5 : 4;
  const tipX = dir > 0 ? bx + len - tipW : bx;
  plate(buf, tipX, midY - Math.floor(h / 2) - 1, tipW, h + 1, STEEL);
  buf.fillRect(tipX + 1, midY - 1, tipW - 2, 2, FOUNDRY);
  buf.set(tipX + tipW - 1, midY, OXBLOOD.plateVoid);

  if (slot === 'M') {
    const drumR = 3;
    const drumX = dir > 0 ? bx + 4 : bx + Math.round(len * 0.3);
    const drumY = midY + Math.floor(h / 2) + 2;
    buf.disc(drumX, drumY, drumR, tone(STEEL, 1));
    buf.disc(drumX, drumY, drumR - 1, tone(STEEL, 0));
    buf.set(drumX, drumY, OXBLOOD.plateVoid);
    buf.set(drumX + 2, drumY - drumR, FOUNDRY);
    const magW = 7;
    const magH = 7;
    const magX = dir > 0 ? bx + 1 : bx + Math.round(len * 0.28);
    plate(buf, magX, midY + Math.floor(h / 2), magW, magH, STEEL, { notch: 'br' });
    buf.fillRect(magX + 1, midY + Math.floor(h / 2) + magH - 2, magW - 2, 1, FOUNDRY);
  } else {
    const magW = 4;
    const magH = 4;
    const magX = dir > 0 ? bx + 1 : bx + Math.round(len * 0.35);
    plate(buf, magX, midY + Math.floor(h / 2), magW, magH, STEEL, { notch: 'br' });
    buf.set(magX + 1, midY + Math.floor(h / 2) + magH - 1, FOUNDRY);
  }
}

/** Energy — heat-sink housing + recessed Visor Slit aperture. */
function paintEnergy(
  buf: PixelBuffer,
  x: number,
  y: number,
  slot: SlotSize,
  s: number,
  dir: 1 | -1,
): void {
  const len = Math.round((slot === 'L' ? 26 : slot === 'M' ? 16 : 10) * s);
  const h = Math.round((slot === 'L' ? 7 : slot === 'M' ? 5 : 3) * s);
  const bx = dir > 0 ? x : x - len;
  const midY = y;

  plate(buf, bx, midY - Math.floor(h / 2), Math.round(len * 0.55), h, STEEL, {
    staggerL: 1,
    notch: 'tr',
  });

  const finCount = slot === 'L' ? 6 : 4;
  for (let i = 0; i < finCount; i++) {
    const fx = bx + 2 + i * 2;
    buf.set(fx, midY - Math.floor(h / 2) - 1, tone(STEEL, 0));
    buf.set(fx, midY + Math.floor(h / 2), tone(STEEL, 0));
    buf.set(fx, midY - Math.floor(h / 2), OXBLOOD.plateVoid);
  }

  const shaftX = dir > 0 ? bx + Math.round(len * 0.5) : bx;
  const shaftW = Math.round(len * 0.5);
  plate(buf, shaftX, midY - 1, shaftW, 3, STEEL);
  buf.hline(shaftX, shaftX + shaftW - 1, midY, tone(STEEL, 0));

  const apX = dir > 0 ? bx + len - 2 : bx + 1;
  buf.set(apX, midY, OXBLOOD.visorBleed);
  buf.set(apX, midY - 1, OXBLOOD.plateVoid);
  buf.set(apX, midY + 1, OXBLOOD.plateVoid);
  buf.set(apX - dir, midY, OXBLOOD.plateVoid);

  if (slot === 'L') {
    plate(buf, dir > 0 ? bx + Math.round(len * 0.45) : bx + 4, midY - 3, 4, 7, STEEL, {
      notch: 'tlbr',
    });
    buf.set(dir > 0 ? bx + Math.round(len * 0.45) + 1 : bx + 5, midY, FOUNDRY);
  }
}

/** Missile — rectangular cell pods / doors / exhaust bells. */
function paintMissile(
  buf: PixelBuffer,
  x: number,
  y: number,
  slot: SlotSize,
  s: number,
  dir: 1 | -1,
): void {
  const cols = slot === 'L' ? 3 : slot === 'M' ? 2 : 1;
  const rows = 2;
  const cellW = Math.round((slot === 'L' ? 6 : 5) * s);
  const cellH = Math.round((slot === 'L' ? 5 : 4) * s);
  const pad = 1;
  const totalW = cols * (cellW + pad) + pad + 2;
  const totalH = rows * (cellH + pad) + pad;
  const bx = dir > 0 ? x : x - totalW;
  const by = y - Math.floor(totalH / 2);

  plate(buf, bx, by, totalW, totalH, STEEL, { staggerR: 1 });

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = bx + 2 + c * (cellW + pad);
      const cy = by + 1 + r * (cellH + pad);
      buf.fillRect(cx, cy, cellW - 1, cellH - 1, OXBLOOD.plateVoid);
      buf.hline(cx, cx + cellW - 2, cy, tone(STEEL, 0));
      buf.set(cx + cellW - 2, cy + 1, FOUNDRY);
      if (dir > 0) buf.set(cx, cy + Math.floor(cellH / 2), tone(STEEL, 1));
      else buf.set(cx + cellW - 2, cy + Math.floor(cellH / 2), tone(STEEL, 1));
    }
  }

  const bellX = dir > 0 ? bx - 3 : bx + totalW;
  plate(buf, bellX, y - 2, 3, 5, STEEL);
  buf.set(bellX + (dir > 0 ? 0 : 2), y, OXBLOOD.plateVoid);
  buf.set(bellX + 1, y - 1, OXBLOOD.plateVoid);
  buf.set(bellX + 1, y + 1, OXBLOOD.plateVoid);

  buf.set(bx + 1, by - 1, tone(STEEL, 0));
  buf.set(bx + totalW - 2, by - 1, tone(STEEL, 0));
}

/** Utility — canister / stencil box / projector dish. */
function paintUtility(
  buf: PixelBuffer,
  x: number,
  y: number,
  slot: SlotSize,
  s: number,
  dir: 1 | -1,
): void {
  const w = Math.round((slot === 'L' ? 12 : slot === 'M' ? 9 : 6) * s);
  const h = Math.round((slot === 'L' ? 9 : 7) * Math.min(s, 1.2));
  const bx = dir > 0 ? x : x - w;
  const midY = y;

  plate(buf, bx, midY - Math.floor(h / 2), w, h, STEEL, { notch: 'tr' });
  plate(buf, bx + 2, midY - Math.floor(h / 2) + 2, w - 4, h - 4, STEEL, { staggerL: 1 });
  buf.set(bx + 2, midY - Math.floor(h / 2), FOUNDRY);
  buf.set(bx + w - 3, midY - Math.floor(h / 2), FOUNDRY);
  buf.set(bx + 2, midY + Math.floor(h / 2) - 1, FOUNDRY);
  buf.set(bx + w - 3, midY + Math.floor(h / 2) - 1, FOUNDRY);
  buf.fillRect(bx + 3, midY - 1, w - 6, 2, OXBLOOD.powderAsh);
  buf.set(bx + 3, midY - 1, OXBLOOD.plateVoid);
  const tip = dir > 0 ? bx + w : bx - 3;
  plate(buf, tip, midY - 3, 3, 6, STEEL, { notch: 'br' });
  buf.disc(tip + 1, midY, 2, tone(STEEL, 0));
  buf.set(tip + 1, midY, OXBLOOD.plateVoid);

  if (slot === 'L') {
    plate(buf, bx + 1, midY + Math.floor(h / 2) - 1, 5, 5, STEEL);
    buf.set(bx + 3, midY + Math.floor(h / 2) + 1, FOUNDRY);
  }
}
