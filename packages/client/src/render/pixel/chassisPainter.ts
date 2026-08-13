/**
 * Chassis albedo painters — Neo Foundry sticker mechs (ART-DIRECTION §3–4).
 * Scout digitigrade predator → Skirmisher biped → Bulwark pauldron fortress → Siege bunker.
 * Flat ≤3-tone steel slabs, sparse Foundry Red strips, bold glow-gated visor slits.
 * Exterior Ink Void outline is bake-only (outlineVoidRim) — not applied here.
 */

import { MECH_TONES } from '../palette';
import { PixelBuffer } from './buffer';
import {
  armoredLimb,
  brassJoint,
  breakLine,
  cable,
  clawFoot,
  earSpike,
  jawTeeth,
  pauldron,
  plate,
  shell,
  teamStrip,
  visorSlit,
  wedge,
} from './draw';
import { materialsFor, OXBLOOD, tone, type MechMaterials } from './materials';
import type { MountLayout, PixelMechSpec } from './types';

function legOffsets(pose: PixelMechSpec['pose']): { front: number; back: number } {
  if (pose === 'stepA') return { front: 4, back: -3 };
  if (pose === 'stepB') return { front: -3, back: 4 };
  return { front: 2, back: -2 };
}

/** True when an M/L weapon on arm_fore replaces the forearm stub (§4.4). */
function forearmReplaced(layout: MountLayout, weapons: PixelMechSpec['weapons']): boolean {
  const m = layout.mounts.find((mount) => mount.role === 'arm_fore');
  if (!m) return false;
  const w = weapons[m.index];
  return !!w && (w.slot === 'M' || w.slot === 'L');
}

/** Sparse Foundry Red accent strip — never full-body paint. */
function foundryStrip(
  body: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  paint: MechMaterials['paint'],
): void {
  body.fillRect(x, y, w, h, tone(paint, 2));
  body.set(x, y, OXBLOOD.plateVoid);
  if (h > 1) body.set(x, y + h - 1, OXBLOOD.plateVoid);
}

function paintScout(
  body: PixelBuffer,
  glow: PixelBuffer,
  mat: MechMaterials,
  layout: MountLayout,
  spec: PixelMechSpec,
): void {
  const { centerX: cx, groundY: gy } = layout;
  const hipY = gy - 24;
  const offs = legOffsets(spec.pose);
  const legDead = spec.destroyedSections.legs;
  const armDead = spec.destroyedSections.arms;
  const torsoDead = spec.destroyedSections.torso;
  const steel = mat.steel;
  const paint = mat.paint;

  // Digitigrade Z-legs — shin halfW raised so 2px Void rim leaves a steel core
  for (const side of [
    { dir: -1 as const, ox: offs.back, shade: true },
    { dir: 1 as const, ox: offs.front, shade: false },
  ]) {
    const hipX = cx + side.dir * 5;
    const kneeX = hipX - 11 + side.ox;
    const kneeY = hipY + 10;
    const ankleX = side.dir === 1 ? hipX + 12 + side.ox : hipX - 1 + side.ox;
    const ankleY = gy - 4;
    const ramp = side.shade ? ([tone(steel, 0), tone(steel, 0), tone(steel, 1)] as const) : steel;
    if (!legDead || spec.wrecked) {
      armoredLimb(body, hipX, hipY, kneeX, kneeY, side.shade ? 4 : 5, ramp, {
        plates: 2,
        shade: side.shade,
      });
      // halfW 4/5 (was 2/3) — densify+rim was leaving Void-only sticks
      armoredLimb(body, kneeX, kneeY, ankleX, ankleY, side.shade ? 4 : 5, ramp, {
        plates: 2,
        shade: side.shade,
      });
      // Compact knee pocket (was 4×4) — keep Z readable without eating shin core
      body.fillRect(kneeX - 1, kneeY, 3, 2, OXBLOOD.plateVoid);
      brassJoint(body, kneeX, kneeY, 2, mat.brass, mat.brassSpec);
      brassJoint(body, ankleX, ankleY - 1, 1, mat.brass, mat.brassSpec);
      clawFoot(body, ankleX, ankleY, steel, { dir: side.dir, heavy: false });
      // Shin slab AFTER knee carve so mid-shin Plate Mid survives bake
      const shinOx = side.dir === 1 ? 1 : -5;
      plate(body, kneeX + shinOx, kneeY + 2, 5, 7, steel, {
        staggerL: side.dir === 1 ? 1 : 0,
        notch: 'tr',
      });
      if (!side.shade) {
        foundryStrip(body, kneeX + 2, kneeY + 3, 3, 5, paint);
      }
    }
  }
  if (legDead && !spec.wrecked) breakLine(body, cx - 10, hipY + 2, 20, MECH_TONES.torn);

  body.fillRect(cx - 1, hipY + 1, 3, 5, OXBLOOD.plateVoid);

  shell(body, cx - 7, hipY - 2, 14, 6, steel, { bands: 1 });

  // Jump-jet nozzles — 8×4 with Void mouths
  plate(body, cx - 10, hipY + 2, 8, 4, steel, { notch: 'bl' });
  plate(body, cx + 2, hipY + 2, 8, 4, steel, { notch: 'br' });
  body.fillRect(cx - 9, hipY + 5, 6, 1, OXBLOOD.plateVoid);
  body.fillRect(cx + 3, hipY + 5, 6, 1, OXBLOOD.plateVoid);
  glow.fillRect(cx - 8, hipY + 5, 4, 1, 0xffffff);
  glow.fillRect(cx + 4, hipY + 5, 4, 1, 0xffffff);

  if (!torsoDead || spec.wrecked) {
    wedge(body, cx - 9, hipY - 18, 18, 16, steel, { lean: 5 });
    plate(body, cx - 5, hipY - 20, 13, 5, steel, { staggerR: 1, notch: 'tl' });
    plate(body, cx - 3, hipY - 15, 9, 7, steel, { notch: 'tlbr', staggerR: 1 });
    body.fillRect(cx - 1, hipY - 12, 5, 2, OXBLOOD.plateVoid);
    // Sparse vent slits (glow for heat pass, not albedo soup)
    for (let i = 0; i < 2; i++) {
      body.fillRect(cx - 10, hipY - 15 + i * 3, 4, 1, OXBLOOD.plateVoid);
      glow.fillRect(cx - 10, hipY - 15 + i * 3, 4, 1, 0xffffff);
    }
    // 3-wide torso strip — interior enough to survive outlineVoidRim(2)
    foundryStrip(body, cx - 8, hipY - 11, 3, 7, paint);
    teamStrip(body, cx + 6, hipY - 14, 2, 5, mat.teamStencil);
  } else {
    breakLine(body, cx - 9, hipY - 10, 18, MECH_TONES.torn);
  }

  // Head block — forward snout + bold visor on glow
  plate(body, cx + 2, gy - 58, 12, 10, steel, { staggerL: 1, notch: 'tr' });
  plate(body, cx + 12, gy - 54, 6, 6, steel, { notch: 'br' });
  body.fillRect(cx + 16, gy - 52, 2, 4, OXBLOOD.plateVoid);
  body.fillRect(cx + 4, gy - 48, 8, 2, OXBLOOD.plateVoid);
  earSpike(body, cx + 1, gy - 58, 10, steel);
  earSpike(body, cx + 4, gy - 57, 8, steel);
  jawTeeth(body, cx + 12, gy - 50, 4, steel);
  brassJoint(body, cx + 6, gy - 46, 1, mat.brass, mat.brassSpec);
  if (!mat.wrecked) {
    // Visor Bleed — 8×2 in Void recess; glow-gated for bake restamp
    body.fillRect(cx + 4, gy - 54, 9, 4, OXBLOOD.plateVoid);
    body.fillRect(cx + 4, gy - 54, 8, 2, mat.visor);
    glow.fillRect(cx + 4, gy - 54, 8, 2, 0xffffff);
  } else {
    body.fillRect(cx + 4, gy - 54, 8, 2, tone(steel, 0));
  }

  if (!armDead || spec.wrecked) {
    armoredLimb(body, cx - 5, hipY - 15, cx - 12, hipY - 6, 3, steel, { plates: 2 });
    brassJoint(body, cx - 5, hipY - 15, 1, mat.brass, mat.brassSpec);
    body.set(cx - 13, hipY - 6, tone(steel, 1));
    body.set(cx - 14, hipY - 5, tone(steel, 2));
    body.set(cx - 15, hipY - 4, tone(steel, 1));
    body.set(cx - 13, hipY - 4, tone(steel, 1));
    body.set(cx - 12, hipY - 3, OXBLOOD.plateVoid);
    body.set(cx - 14, hipY - 3, OXBLOOD.plateVoid);
    body.set(cx - 11, hipY - 3, OXBLOOD.plateVoid);
    plate(body, cx + 6, hipY - 18, 4, 4, steel);
    if (!forearmReplaced(layout, spec.weapons)) {
      plate(body, cx + 8, hipY - 16, 14, 8, steel, { staggerR: 1, notch: 'bl' });
      body.fillRect(cx + 10, hipY - 8, 10, 2, OXBLOOD.plateVoid);
      brassJoint(body, cx + 12, hipY - 7, 1, mat.brass, mat.brassSpec);
    }
  } else {
    breakLine(body, cx + 5, hipY - 12, 10, MECH_TONES.torn);
  }

  cable(body, [
    [cx - 6, hipY - 5],
    [cx - 9, hipY - 1],
    [cx - 8, hipY + 3],
  ]);
}

function paintSkirmisher(
  body: PixelBuffer,
  glow: PixelBuffer,
  mat: MechMaterials,
  layout: MountLayout,
  spec: PixelMechSpec,
): void {
  const { centerX: cx, groundY: gy } = layout;
  const hipY = gy - 26;
  const offs = legOffsets(spec.pose);
  const steel = mat.steel;
  const paint = mat.paint;
  const legDead = spec.destroyedSections.legs;
  const armDead = spec.destroyedSections.arms;
  const torsoDead = spec.destroyedSections.torso;
  const gunSide = forearmReplaced(layout, spec.weapons);

  for (const side of [
    { dir: -1 as const, ox: offs.back, shade: true },
    { dir: 1 as const, ox: offs.front, shade: false },
  ]) {
    const hipX = cx + side.dir * 6;
    const kneeX = hipX + side.dir * 3 + side.ox;
    const kneeY = hipY + 12;
    const ankleX = hipX + side.dir * 6 + side.ox;
    const ankleY = gy - 4;
    if (!legDead || spec.wrecked) {
      armoredLimb(body, hipX, hipY, kneeX, kneeY, side.shade ? 4 : 5, steel, {
        plates: 2,
        shade: side.shade,
      });
      // Raise shin halfW (was 3) so rim leaves a steel core like Scout
      armoredLimb(body, kneeX, kneeY, ankleX, ankleY, side.shade ? 4 : 5, steel, {
        plates: 2,
        shade: side.shade,
      });
      brassJoint(body, kneeX, kneeY, 2, mat.brass, mat.brassSpec);
      plate(body, kneeX - 3, kneeY - 1, 8, 6, steel, { staggerL: 1, notch: 'tr' });
      if (!side.shade) {
        foundryStrip(body, kneeX - 1, kneeY + 1, 3, 4, paint);
      }
      clawFoot(body, ankleX, ankleY, steel, { dir: side.dir, heavy: true });
    }
  }
  if (legDead && !spec.wrecked) breakLine(body, cx - 12, hipY + 2, 24, MECH_TONES.torn);
  body.fillRect(cx - 2, hipY + 1, 5, 6, OXBLOOD.plateVoid);

  shell(body, cx - 10, hipY - 3, 20, 7, steel, { bands: 1 });

  if (!torsoDead || spec.wrecked) {
    shell(body, cx - 12, hipY - 22, 24, 19, steel, { bands: 3 });
    plate(body, cx - 5, hipY - 17, 11, 11, steel, { notch: 'tlbr' });
    for (let i = 0; i < 3; i++) {
      body.fillRect(cx - 4, hipY - 15 + i * 3, 8, 1, OXBLOOD.plateVoid);
      glow.fillRect(cx - 4, hipY - 15 + i * 3, 8, 1, 0xffffff);
    }
    foundryStrip(body, cx - 10, hipY - 12, 3, 6, paint);
    teamStrip(body, cx + 10, hipY - 20, 2, 7, mat.teamStencil);
  } else {
    breakLine(body, cx - 12, hipY - 12, 24, MECH_TONES.torn);
  }

  if (!armDead || spec.wrecked) {
    // Steel pauldrons — Foundry Red only as trim strip
    pauldron(body, cx - 20, hipY - 23, 11, 11, steel, { trim: steel });
    pauldron(body, cx + 9, hipY - 20, 11, 11, steel, { trim: steel });
    foundryStrip(body, cx - 18, hipY - 20, 2, 5, paint);
    foundryStrip(body, cx + 16, hipY - 17, 2, 4, paint);
    plate(body, cx + 18, hipY - 15, 2, 6, steel);
    body.fillRect(cx + 8, hipY - 10, 2, 3, OXBLOOD.plateVoid);
    plate(body, cx - 19, hipY - 14, 7, 11, steel, { staggerL: 1 });
    brassJoint(body, cx - 15, hipY - 4, 1, mat.brass, mat.brassSpec);
    plate(body, cx + 6, hipY - 18, 4, 4, steel);
    if (!gunSide) {
      plate(body, cx + 10, hipY - 14, 7, 11, steel, { staggerR: 1 });
      brassJoint(body, cx + 15, hipY - 4, 1, mat.brass, mat.brassSpec);
    }
    plate(body, cx + 12, hipY - 6, 4, 6, steel, { staggerR: 1 });
    body.fillRect(cx + 13, hipY - 4, 2, 3, OXBLOOD.plateVoid);
  } else {
    breakLine(body, cx + 9, hipY - 16, 12, MECH_TONES.torn);
    breakLine(body, cx - 19, hipY - 16, 12, MECH_TONES.torn);
  }

  plate(body, cx + 1, gy - 62, 11, 8, steel, { staggerL: 1, notch: 'tr' });
  wedge(body, cx + 10, gy - 58, 4, 4, steel, { lean: 1 });
  body.fillRect(cx + 4, gy - 56, 8, 2, OXBLOOD.plateVoid);
  body.fillRect(cx + 4, gy - 54, 8, 2, OXBLOOD.plateVoid);
  jawTeeth(body, cx + 8, gy - 56, 4, steel);
  earSpike(body, cx, gy - 61, 7, steel);
  if (!mat.wrecked) {
    body.fillRect(cx + 4, gy - 60, 9, 4, OXBLOOD.plateVoid);
    body.fillRect(cx + 4, gy - 60, 8, 2, mat.visor);
    glow.fillRect(cx + 4, gy - 60, 8, 2, 0xffffff);
  }
  brassJoint(body, cx + 4, gy - 54, 1, mat.brass, mat.brassSpec);
}

function paintBulwark(
  body: PixelBuffer,
  glow: PixelBuffer,
  mat: MechMaterials,
  layout: MountLayout,
  spec: PixelMechSpec,
): void {
  const { centerX: cx, groundY: gy } = layout;
  const hipY = gy - 20;
  const offs = legOffsets(spec.pose);
  const steel = mat.steel;
  const paint = mat.paint;

  for (const side of [
    { dir: -1 as const, ox: offs.back, shade: true },
    { dir: 1 as const, ox: offs.front, shade: false },
  ]) {
    const hipX = cx + side.dir * 8;
    const kneeX = hipX + side.dir * 2 + side.ox;
    const kneeY = hipY + 9;
    const ankleX = hipX + side.dir * 3 + side.ox;
    const ankleY = gy - 4;
    if (!spec.destroyedSections.legs || spec.wrecked) {
      armoredLimb(body, hipX, hipY, kneeX, kneeY, side.shade ? 5 : 6, steel, {
        plates: 3,
        shade: side.shade,
      });
      armoredLimb(body, kneeX, kneeY, ankleX, ankleY, 5, steel, { plates: 2, shade: side.shade });
      brassJoint(body, kneeX, kneeY, 2, mat.brass, mat.brassSpec);
      plate(body, kneeX - 5, kneeY - 2, 11, 7, steel, { staggerL: 1, notch: 'tr' });
      foundryStrip(body, kneeX - 3, kneeY, 3, 4, paint);
      plate(body, ankleX - 7, ankleY, 15, 4, steel, { notch: 'tl' });
      body.set(ankleX - 7, ankleY + 3, OXBLOOD.plateVoid);
      body.set(ankleX + 7, ankleY + 3, OXBLOOD.plateVoid);
    }
  }
  if (spec.destroyedSections.legs && !spec.wrecked) {
    breakLine(body, cx - 14, hipY + 2, 28, MECH_TONES.torn);
  }
  body.fillRect(cx - 2, hipY + 1, 5, 6, OXBLOOD.plateVoid);
  body.fillRect(cx + 1, hipY - 33, 6, 3, OXBLOOD.plateVoid);

  shell(body, cx - 14, hipY - 3, 28, 8, steel, { bands: 2 });

  if (!spec.destroyedSections.torso || spec.wrecked) {
    shell(body, cx - 14, hipY - 22, 28, 20, steel, { bands: 4 });
    plate(body, cx - 7, hipY - 20, 15, 13, steel, { notch: 'tlbr' });
    body.set(cx, hipY - 20, OXBLOOD.plateVoid);
    body.set(cx + 7, hipY - 20, OXBLOOD.plateVoid);
    for (let i = 0; i < 2; i++) {
      body.fillRect(cx - 5, hipY - 15 + i * 4, 11, 2, OXBLOOD.plateVoid);
      glow.fillRect(cx - 5, hipY - 15 + i * 4, 11, 2, 0xffffff);
    }
    // Interior 3-wide strip so non-visor Foundry Red survives bake
    foundryStrip(body, cx - 12, hipY - 12, 3, 7, paint);
    teamStrip(body, cx + 10, hipY - 14, 2, 6, mat.teamStencil);
  } else {
    breakLine(body, cx - 14, hipY - 12, 28, MECH_TONES.torn);
  }

  const gunSide = forearmReplaced(layout, spec.weapons);
  if (!spec.destroyedSections.arms || spec.wrecked) {
    pauldron(body, cx - 28, hipY - 26, 18, 16, steel, { trim: steel });
    pauldron(body, cx + 10, hipY - 26, 18, 16, steel, { trim: steel });
    plate(body, cx - 31, hipY - 22, 4, 8, steel);
    plate(body, cx + 27, hipY - 22, 4, 8, steel);
    plate(body, cx - 26, hipY - 24, 12, 4, steel, { staggerR: 1 });
    plate(body, cx + 14, hipY - 24, 12, 4, steel, { staggerL: 1 });
    foundryStrip(body, cx - 24, hipY - 23, 8, 2, paint);
    foundryStrip(body, cx + 16, hipY - 23, 8, 2, paint);
    body.fillRect(cx - 27, hipY - 12, 14, 2, OXBLOOD.plateVoid);
    body.fillRect(cx + 13, hipY - 12, 14, 2, OXBLOOD.plateVoid);
    plate(body, cx - 24, hipY - 12, 8, 11, steel, { staggerL: 1 });
    plate(body, cx + 6, hipY - 18, 4, 4, steel);
    if (!gunSide) {
      plate(body, cx + 16, hipY - 12, 8, 11, steel, { staggerR: 1 });
      brassJoint(body, cx + 20, hipY - 2, 1, mat.brass, mat.brassSpec);
    }
    brassJoint(body, cx - 20, hipY - 2, 1, mat.brass, mat.brassSpec);
  } else {
    breakLine(body, cx + 12, hipY - 16, 14, MECH_TONES.torn);
    breakLine(body, cx - 26, hipY - 16, 14, MECH_TONES.torn);
  }

  // Sunk helm — dual Visor Slit on glow
  plate(body, cx, hipY - 29, 10, 8, steel, { notch: 'tl' });
  body.fillRect(cx + 1, hipY - 28, 8, 6, OXBLOOD.plateVoid);
  body.fillRect(cx + 2, hipY - 27, 6, 4, OXBLOOD.plateVoid);
  if (!mat.wrecked) {
    body.fillRect(cx + 2, hipY - 27, 7, 4, OXBLOOD.plateVoid);
    body.fillRect(cx + 2, hipY - 27, 7, 1, mat.visor);
    body.fillRect(cx + 2, hipY - 25, 7, 1, mat.visor);
    glow.fillRect(cx + 2, hipY - 27, 7, 1, 0xffffff);
    glow.fillRect(cx + 2, hipY - 25, 7, 1, 0xffffff);
  }
}

function paintSiege(
  body: PixelBuffer,
  glow: PixelBuffer,
  mat: MechMaterials,
  layout: MountLayout,
  spec: PixelMechSpec,
): void {
  const { centerX: cx, groundY: gy } = layout;
  const hipY = gy - 22;
  const offs = spec.deployed ? { front: 3, back: -3 } : legOffsets(spec.pose);
  const steel = mat.steel;
  const paint = mat.paint;

  if (spec.deployed) {
    for (const dx of [-16, -24]) {
      armoredLimb(body, cx + dx + 10, hipY, cx + dx, gy - 1, 3, steel, { plates: 2 });
      plate(body, cx + dx - 5, gy - 3, 10, 3, steel);
      body.fillRect(cx + dx, hipY + 2, 3, 10, OXBLOOD.plateVoid);
      body.fillRect(cx + dx + 1, hipY + 2, 3, 8, OXBLOOD.plateVoid);
      body.set(cx + dx + 3, hipY + 5, tone(mat.brass, 1));
    }
  }

  for (const side of [
    { dir: -1 as const, ox: offs.back, shade: true },
    { dir: 1 as const, ox: offs.front, shade: false },
  ]) {
    const hipX = cx + side.dir * 10;
    const kneeX = hipX + side.dir * 2 + side.ox;
    const kneeY = hipY + 10;
    const ankleX = hipX + side.dir * 3 + side.ox;
    const ankleY = gy - 4;
    if (!spec.destroyedSections.legs || spec.wrecked) {
      armoredLimb(body, hipX, hipY, kneeX, kneeY, side.shade ? 6 : 7, steel, {
        plates: 3,
        shade: side.shade,
      });
      armoredLimb(body, kneeX, kneeY, ankleX, ankleY, 6, steel, { plates: 2, shade: side.shade });
      brassJoint(body, kneeX, kneeY, 2, mat.brass, mat.brassSpec);
      body.vline(kneeX - side.dir * 4, kneeY, ankleY, tone(mat.brass, 1));
      plate(body, kneeX - 6, kneeY - 2, 13, 7, steel, { staggerL: 1, notch: 'tr' });
      foundryStrip(body, kneeX - 4, kneeY, 2, 4, paint);
      plate(body, ankleX - 7, ankleY, 16, 4, steel, { notch: 'tl' });
    }
  }
  if (spec.destroyedSections.legs && !spec.wrecked) {
    breakLine(body, cx - 16, hipY + 2, 32, MECH_TONES.torn);
  }
  body.fillRect(cx - 2, hipY + 1, 4, 5, OXBLOOD.plateVoid);

  shell(body, cx - 16, hipY - 4, 32, 9, steel, { bands: 2 });

  if (!spec.destroyedSections.torso || spec.wrecked) {
    shell(body, cx - 16, hipY - 24, 32, 22, steel, { bands: 5 });
    plate(body, cx - 9, hipY - 22, 19, 15, steel, { notch: 'tlbr' });
    plate(body, cx - 22, hipY - 20, 7, 15, steel, { staggerL: 1 });
    for (let i = 0; i < 4; i++) {
      body.fillRect(cx - 21, hipY - 19 + i * 3, 5, 2, OXBLOOD.plateVoid);
      glow.fillRect(cx - 21, hipY - 19 + i * 3, 5, 2, 0xffffff);
    }
    plate(body, cx - 14, hipY - 17, 10, 10, steel, { notch: 'br' });
    // Ammo drum flank
    body.disc(cx - 22, hipY - 14, 5, tone(steel, 1));
    body.disc(cx - 22, hipY - 14, 4, tone(steel, 0));
    body.set(cx - 22, hipY - 14, OXBLOOD.plateVoid);
    foundryStrip(body, cx + 12, hipY - 14, 3, 9, paint);
    teamStrip(body, cx - 8, hipY - 10, 2, 5, mat.teamStencil);
  } else {
    breakLine(body, cx - 16, hipY - 12, 32, MECH_TONES.torn);
  }

  const gunSide = forearmReplaced(layout, spec.weapons);
  if (!spec.destroyedSections.arms || spec.wrecked) {
    pauldron(body, cx - 30, hipY - 28, 20, 18, steel, { trim: steel });
    pauldron(body, cx + 10, hipY - 28, 20, 18, steel, { trim: steel });
    plate(body, cx - 28, gy - 66, 14, 6, steel, { staggerR: 1 });
    plate(body, cx + 14, gy - 66, 14, 6, steel, { staggerL: 1 });
    plate(body, cx - 26, gy - 74, 12, 8, steel, { staggerR: 1 });
    plate(body, cx + 14, gy - 74, 12, 8, steel, { staggerL: 1 });
    shell(body, cx - 18, gy - 72, 36, 6, steel, { bands: 2 });
    foundryStrip(body, cx - 24, gy - 68, 6, 2, paint);
    foundryStrip(body, cx + 18, gy - 68, 6, 2, paint);
    body.fillRect(cx - 29, hipY - 13, 16, 2, OXBLOOD.plateVoid);
    body.fillRect(cx + 13, hipY - 13, 16, 2, OXBLOOD.plateVoid);
    plate(body, cx + 6, hipY - 18, 4, 4, steel);
    if (!gunSide) {
      plate(body, cx + 18, hipY - 12, 9, 12, steel, { staggerR: 1 });
      brassJoint(body, cx + 22, hipY - 2, 1, mat.brass, mat.brassSpec);
    }
  } else {
    breakLine(body, cx + 12, hipY - 18, 16, MECH_TONES.torn);
  }

  plate(body, cx + 1, hipY - 36, 9, 7, steel);
  body.fillRect(cx + 2, hipY - 35, 7, 5, OXBLOOD.plateVoid);
  body.fillRect(cx + 3, hipY - 34, 5, 3, OXBLOOD.plateVoid);
  if (!mat.wrecked) {
    visorSlit(body, glow, cx + 3, hipY - 33, 5, 1, mat.visor);
    visorSlit(body, glow, cx + 3, hipY - 31, 5, 1, mat.visor);
  }
}

/** Paint chassis albedo + glow mask into the given buffers. */
export function paintChassis(
  body: PixelBuffer,
  glow: PixelBuffer,
  layout: MountLayout,
  spec: PixelMechSpec,
): void {
  const mat = materialsFor(spec.teamAccent, spec.wrecked);
  switch (spec.className) {
    case 'Scout':
      paintScout(body, glow, mat, layout, spec);
      break;
    case 'Bulwark':
      paintBulwark(body, glow, mat, layout, spec);
      break;
    case 'Siege':
      paintSiege(body, glow, mat, layout, spec);
      break;
    case 'Skirmisher':
    default:
      paintSkirmisher(body, glow, mat, layout, spec);
      break;
  }
  // Ink Void rim applied once in bakeToCollisionPixels — not here.
}
