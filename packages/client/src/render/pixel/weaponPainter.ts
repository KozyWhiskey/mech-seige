/**
 * Modular weapon overlays — family form language from docs/ART-DIRECTION.md §5.
 * Guns dominate parked silhouette (refs: scout-chassis-gen gatling + shoulder cannon).
 * Painted at mount anchors; aiming weapon is painted into a separate barrel buffer
 * with pivot at origin along +x.
 */

import { PixelBuffer } from './buffer';
import { plate } from './draw';
import { BRASS, BRASS_SPEC, OXBLOOD, STEEL, tone } from './materials';
import type { EquippedWeaponRef, HardpointMount } from './types';
import type { SlotSize, WeaponFamily } from '../sim-contract';

function slotScale(slot: SlotSize): number {
  // Spec minimums (MECH-VISUAL-SPEC §4.3) — guns must read at baked collision scale.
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
  // Shoulder socket stays — 4×4 steel anchor
  plate(buf, mount.x - 4, mount.y - 6, 4, 4, STEEL, { chip: true });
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

/**
 * Ballistic — L: gatling / long cannon with drum + brass muzzle brake + belt.
 * Dominates silhouette like scout-chassis-gen shoulder rail + arm rotary.
 */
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
    // Heavy receiver block
    plate(buf, bx, midY - Math.floor(h / 2) - 1, Math.round(len * 0.42), h + 2, STEEL, {
      chip: true,
      staggerR: 1,
      notch: 'tr',
    });
    // Recoil housing behind receiver
    const rearX = dir > 0 ? bx - 3 : bx + Math.round(len * 0.42);
    plate(buf, rearX, midY - 2, 4, 5, STEEL, { notch: 'bl' });

    // Long barrel with cooling ribs
    const barrelX = dir > 0 ? bx + Math.round(len * 0.38) : bx;
    const barrelW = Math.round(len * 0.55);
    const bh = Math.max(3, h - 2);
    plate(buf, barrelX, midY - Math.floor(bh / 2), barrelW, bh, STEEL);
    for (let i = 0; i < 5; i++) {
      const rx = barrelX + 2 + i * Math.max(2, Math.floor(barrelW / 6));
      buf.vline(rx, midY - Math.floor(bh / 2) + 1, midY + Math.floor(bh / 2) - 1, tone(STEEL, 0));
    }

    // Rotary multi-barrel cue near muzzle
    const rotX = dir > 0 ? barrelX + barrelW - 8 : barrelX + 1;
    for (let i = 0; i < 4; i++) {
      buf.hline(rotX, rotX + 5, midY - 2 + i, i % 2 === 0 ? tone(STEEL, 0) : tone(STEEL, 2));
    }

    // Brass muzzle brake — triple-slot tell + bright tip rivets for match zoom
    const tipX = dir > 0 ? bx + len - 5 : bx;
    plate(buf, tipX, midY - Math.floor(h / 2) - 1, 5, h + 2, BRASS);
    buf.set(tipX + 1, midY - Math.floor(h / 2) - 1, BRASS_SPEC);
    buf.set(tipX + 3, midY, BRASS_SPEC);
    buf.set(tipX + 2, midY - 1, OXBLOOD.plateVoid);
    buf.set(tipX + 2, midY + 1, OXBLOOD.plateVoid);
    // Soot at muzzle + Brass Rivet / spec tip glints (family read at fitScale)
    buf.set(tipX + 4, midY, OXBLOOD.plateVoid);
    buf.set(tipX + 4, midY - 1, BRASS_SPEC);
    buf.set(tipX + 3, midY - 1, tone(BRASS, 1));

    // Cylindrical ammo drum under receiver — silhouette mass
    const drumR = 4;
    const drumX = dir > 0 ? bx + 5 : bx + Math.round(len * 0.25);
    const drumY = midY + Math.floor(h / 2) + 2;
    buf.disc(drumX, drumY, drumR, tone(STEEL, 1));
    buf.disc(drumX, drumY, drumR - 1, tone(STEEL, 0));
    buf.set(drumX - 1, drumY - 1, tone(STEEL, 2));
    buf.set(drumX, drumY, OXBLOOD.plateVoid);
    // Brass belt links feeding into receiver
    for (let i = 0; i < 5; i++) {
      buf.set(drumX + 2 + i, drumY - drumR + 1 + (i % 2), tone(BRASS, 1));
    }
    return;
  }

  // M / S — boxy receiver + brass tip + mag/drum mass (must read at match scale)
  const recvH = slot === 'M' ? h + 2 : h;
  plate(buf, bx, midY - Math.floor(recvH / 2), Math.round(len * 0.48), recvH, STEEL, {
    chip: true,
    staggerR: 1,
  });
  const barrelX = dir > 0 ? bx + Math.round(len * 0.42) : bx;
  const barrelW = Math.round(len * 0.58);
  plate(buf, barrelX, midY - Math.max(1, Math.floor(h / 2) - 1), barrelW, Math.max(2, h - 2), STEEL);

  const tipW = slot === 'M' ? 5 : 4;
  const tipX = dir > 0 ? bx + len - tipW : bx;
  plate(buf, tipX, midY - Math.floor(h / 2) - 1, tipW, h + 1, BRASS);
  buf.set(tipX + 1, midY - Math.floor(h / 2) - 1, BRASS_SPEC);
  buf.set(tipX + 2, midY, BRASS_SPEC);
  buf.set(tipX + tipW - 1, midY, OXBLOOD.plateVoid);
  // Extra Brass Rivet / spec at muzzle so tip survives match densify
  buf.set(tipX + tipW - 1, midY - 1, BRASS_SPEC);
  buf.set(tipX + tipW - 2, midY - 1, tone(BRASS, 1));

  if (slot === 'M') {
    // Fat under-receiver drum + box mag — mortar / medium ballistic tell
    const drumR = 3;
    const drumX = dir > 0 ? bx + 4 : bx + Math.round(len * 0.3);
    const drumY = midY + Math.floor(h / 2) + 2;
    buf.disc(drumX, drumY, drumR, tone(STEEL, 1));
    buf.disc(drumX, drumY, drumR - 1, tone(STEEL, 0));
    buf.set(drumX, drumY, OXBLOOD.plateVoid);
    for (let i = 0; i < 4; i++) {
      buf.set(drumX + 2 + i, drumY - drumR + (i % 2), tone(BRASS, 1));
    }
    const magW = 7;
    const magH = 7;
    const magX = dir > 0 ? bx + 1 : bx + Math.round(len * 0.28);
    plate(buf, magX, midY + Math.floor(h / 2), magW, magH, STEEL, { chip: true, notch: 'br' });
    for (let i = 0; i < magW - 1; i++) {
      buf.set(magX + i, midY + Math.floor(h / 2) + magH - 2, tone(BRASS, 1));
    }
  } else {
    // S — stub mag block so Autocannon isn't a thin stick
    const magW = 4;
    const magH = 4;
    const magX = dir > 0 ? bx + 1 : bx + Math.round(len * 0.35);
    plate(buf, magX, midY + Math.floor(h / 2), magW, magH, STEEL, { notch: 'br' });
    buf.set(magX + 1, midY + Math.floor(h / 2) + magH - 1, tone(BRASS, 1));
  }
}

/** Energy lance — heat-sink housing + recessed Visor Bleed aperture. */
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

  // Core housing
  plate(buf, bx, midY - Math.floor(h / 2), Math.round(len * 0.55), h, STEEL, {
    chip: true,
    staggerL: 1,
    notch: 'tr',
  });

  // Finned radiators along top/bottom
  const finCount = slot === 'L' ? 6 : 4;
  for (let i = 0; i < finCount; i++) {
    const fx = bx + 2 + i * 2;
    buf.set(fx, midY - Math.floor(h / 2) - 1, tone(STEEL, 0));
    buf.set(fx, midY + Math.floor(h / 2), tone(STEEL, 0));
    buf.set(fx, midY - Math.floor(h / 2), OXBLOOD.plateVoid);
  }

  // Lance shaft
  const shaftX = dir > 0 ? bx + Math.round(len * 0.5) : bx;
  const shaftW = Math.round(len * 0.5);
  plate(buf, shaftX, midY - 1, shaftW, 3, STEEL);
  buf.hline(shaftX, shaftX + shaftW - 1, midY, tone(STEEL, 0));

  // Recessed aperture — Visor Bleed diode only
  const apX = dir > 0 ? bx + len - 2 : bx + 1;
  buf.set(apX, midY, OXBLOOD.visorBleed);
  buf.set(apX, midY - 1, OXBLOOD.plateVoid);
  buf.set(apX, midY + 1, OXBLOOD.plateVoid);
  buf.set(apX - dir, midY, OXBLOOD.plateVoid);

  if (slot === 'L') {
    // Heat coil ring mid-lance
    plate(buf, dir > 0 ? bx + Math.round(len * 0.45) : bx + 4, midY - 3, 4, 7, STEEL, {
      notch: 'tlbr',
    });
    buf.set(dir > 0 ? bx + Math.round(len * 0.45) + 1 : bx + 5, midY, tone(BRASS, 1));
  }
}

/** Missile — rectangular cell blocks / doors / exhaust bells. */
function paintMissile(
  buf: PixelBuffer,
  x: number,
  y: number,
  slot: SlotSize,
  s: number,
  dir: 1 | -1,
): void {
  const cols = slot === 'L' ? 3 : slot === 'M' ? 2 : 1;
  const rows = slot === 'L' ? 2 : 2;
  // Let slotScale push pod mass — do not clamp away M/L silhouette gains.
  const cellW = Math.round((slot === 'L' ? 6 : 5) * s);
  const cellH = Math.round((slot === 'L' ? 5 : 4) * s);
  const pad = 1;
  const totalW = cols * (cellW + pad) + pad + 2;
  const totalH = rows * (cellH + pad) + pad;
  const bx = dir > 0 ? x : x - totalW;
  const by = y - Math.floor(totalH / 2);

  // Pod shell
  plate(buf, bx, by, totalW, totalH, STEEL, { chip: true, staggerR: 1 });

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = bx + 2 + c * (cellW + pad);
      const cy = by + 1 + r * (cellH + pad);
      // Sooted Void cell interior
      buf.fillRect(cx, cy, cellW - 1, cellH - 1, OXBLOOD.plateVoid);
      // Cell door lip
      buf.hline(cx, cx + cellW - 2, cy, tone(STEEL, 0));
      // Brass latch
      buf.set(cx + cellW - 2, cy + 1, tone(BRASS, 1));
      // Exhaust bell hint inside cell
      if (dir > 0) buf.set(cx, cy + Math.floor(cellH / 2), tone(STEEL, 1));
      else buf.set(cx + cellW - 2, cy + Math.floor(cellH / 2), tone(STEEL, 1));
    }
  }

  // Exhaust bells at rear
  const bellX = dir > 0 ? bx - 3 : bx + totalW;
  plate(buf, bellX, y - 2, 3, 5, STEEL);
  buf.set(bellX + (dir > 0 ? 0 : 2), y, OXBLOOD.plateVoid);
  buf.set(bellX + (dir > 0 ? 1 : 1), y - 1, OXBLOOD.plateVoid);
  buf.set(bellX + (dir > 0 ? 1 : 1), y + 1, OXBLOOD.plateVoid);

  // Stub fins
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

  // Stencil box body
  plate(buf, bx, midY - Math.floor(h / 2), w, h, STEEL, { chip: true, notch: 'tr' });
  // Inner canister
  plate(buf, bx + 2, midY - Math.floor(h / 2) + 2, w - 4, h - 4, STEEL, { staggerL: 1 });
  // Brass fasteners
  buf.set(bx + 2, midY - Math.floor(h / 2), tone(BRASS, 1));
  buf.set(bx + w - 3, midY - Math.floor(h / 2), tone(BRASS, 1));
  buf.set(bx + 2, midY + Math.floor(h / 2) - 1, tone(BRASS, 1));
  buf.set(bx + w - 3, midY + Math.floor(h / 2) - 1, tone(BRASS, 1));
  // Powder Ash stencil face
  buf.fillRect(bx + 3, midY - 1, w - 6, 2, OXBLOOD.powderAsh);
  buf.set(bx + 3, midY - 1, OXBLOOD.plateVoid);
  // Projector dish / winch spool tip
  const tip = dir > 0 ? bx + w : bx - 3;
  plate(buf, tip, midY - 3, 3, 6, STEEL, { notch: 'br' });
  buf.disc(tip + 1, midY, 2, tone(STEEL, 0));
  buf.set(tip + 1, midY, OXBLOOD.plateVoid);

  if (slot === 'L') {
    // Side canister
    plate(buf, bx + 1, midY + Math.floor(h / 2) - 1, 5, 5, STEEL, { chip: true });
    buf.set(bx + 3, midY + Math.floor(h / 2) + 1, tone(BRASS, 1));
  }
}
