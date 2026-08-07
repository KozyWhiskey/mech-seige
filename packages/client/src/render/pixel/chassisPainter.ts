/**
 * Chassis albedo painters — Oxblood Foundry silhouette theses.
 * Scout digitigrade predator → Skirmisher biped → Bulwark pauldron fortress → Siege bunker.
 * Interlocking weathered plates (refs: scout-chassis-gen, predator-steel, crimson-siege).
 * Native canvas oversized vs collision so Void/Facet densify survives fitScale.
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
  scratch,
  shell,
  slash,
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

  // --- Silhouette pass: macro robot landmarks before plate noise (MECH-VISUAL-SPEC §3.2) ---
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
      armoredLimb(body, kneeX, kneeY, ankleX, ankleY, side.shade ? 2 : 3, ramp, {
        plates: 2,
        shade: side.shade,
      });
      // 4px knee pocket — must survive dilate (Void, not transparent).
      body.fillRect(kneeX - 2, kneeY - 1, 4, 4, OXBLOOD.plateVoid);
      body.set(kneeX - 1, kneeY, OXBLOOD.plateVoid);
      body.set(kneeX, kneeY + 1, OXBLOOD.plateVoid);
      brassJoint(body, kneeX, kneeY, 2, mat.brass, mat.brassSpec);
      brassJoint(body, ankleX, ankleY - 1, 1, mat.brass, mat.brassSpec);
      clawFoot(body, ankleX, ankleY, steel, { dir: side.dir, heavy: false });
      if (!side.shade) {
        plate(body, kneeX + 1, kneeY + 2, 5, 7, paint, { chip: true, staggerL: 1, notch: 'tr' });
      }
    }
  }
  if (legDead && !spec.wrecked) breakLine(body, cx - 10, hipY + 2, 20, MECH_TONES.torn);

  // Leg separation — opaque Void so dilate does not weld legs together
  body.fillRect(cx - 1, hipY + 1, 3, 5, OXBLOOD.plateVoid);

  shell(body, cx - 7, hipY - 2, 14, 6, steel, { bands: 1, chip: true });

  // Jump-jet nozzles — 8×4 native minimum
  plate(body, cx - 10, hipY + 2, 8, 4, steel, { notch: 'bl', chip: true });
  plate(body, cx + 2, hipY + 2, 8, 4, steel, { notch: 'br', chip: true });
  body.fillRect(cx - 9, hipY + 5, 6, 1, OXBLOOD.plateVoid);
  body.fillRect(cx + 3, hipY + 5, 6, 1, OXBLOOD.plateVoid);
  glow.fillRect(cx - 8, hipY + 5, 4, 1, 0xffffff);
  glow.fillRect(cx + 4, hipY + 5, 4, 1, 0xffffff);

  if (!torsoDead || spec.wrecked) {
    wedge(body, cx - 9, hipY - 18, 18, 16, steel, { lean: 5, chip: true });
    plate(body, cx - 5, hipY - 20, 13, 5, steel, { chip: true, staggerR: 1, notch: 'tl' });
    plate(body, cx - 10, hipY - 14, 5, 9, paint, { chip: true, staggerL: 1 });
    plate(body, cx - 3, hipY - 15, 9, 7, steel, { notch: 'tlbr', staggerR: 1, chip: true });
    body.fillRect(cx - 1, hipY - 12, 5, 2, OXBLOOD.plateVoid);
    for (let i = 0; i < 3; i++) {
      body.fillRect(cx - 10, hipY - 16 + i * 2, 4, 1, OXBLOOD.plateVoid);
      glow.fillRect(cx - 10, hipY - 16 + i * 2, 4, 1, 0xffffff);
    }
    teamStrip(body, cx - 9, hipY - 10, 2, 6, mat.teamStencil);
  } else {
    breakLine(body, cx - 9, hipY - 10, 18, MECH_TONES.torn);
  }

  // Head block — 10×10 + forward snout (+4px ahead)
  plate(body, cx + 2, gy - 58, 12, 10, steel, { chip: true, staggerL: 1, notch: 'tr' });
  plate(body, cx + 12, gy - 54, 6, 6, steel, { notch: 'br', chip: true });
  body.fillRect(cx + 16, gy - 52, 2, 4, OXBLOOD.plateVoid); // jaw void
  body.fillRect(cx + 4, gy - 48, 8, 2, OXBLOOD.plateVoid); // head/torso gap
  earSpike(body, cx + 1, gy - 58, 10, steel);
  earSpike(body, cx + 4, gy - 57, 8, steel);
  jawTeeth(body, cx + 12, gy - 50, 4, steel);
  brassJoint(body, cx + 6, gy - 46, 1, mat.brass, mat.brassSpec);
  // Visor Bleed — 8×2 albedo in 9×4 Void recess (only face emissive)
  if (!mat.wrecked) {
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
    body.set(cx - 15, hipY - 4, OXBLOOD.plateFacet);
    body.set(cx - 13, hipY - 4, tone(steel, 1));
    body.set(cx - 12, hipY - 3, OXBLOOD.plateVoid);
    body.set(cx - 14, hipY - 3, OXBLOOD.plateVoid);
    body.set(cx - 11, hipY - 3, OXBLOOD.plateVoid);
    // Shoulder socket always visible; forearm stub omitted when M/L gun replaces limb
    plate(body, cx + 6, hipY - 18, 4, 4, steel, { chip: true });
    if (!forearmReplaced(layout, spec.weapons)) {
      plate(body, cx + 8, hipY - 16, 14, 8, steel, { chip: true, staggerR: 1, notch: 'bl' });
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

  // Biped legs — knee forward (not digitigrade); macro limbs first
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
      armoredLimb(body, kneeX, kneeY, ankleX, ankleY, 3, steel, { plates: 2, shade: side.shade });
      brassJoint(body, kneeX, kneeY, 2, mat.brass, mat.brassSpec);
      if (!side.shade) {
        plate(body, kneeX - 3, kneeY - 1, 8, 6, paint, { chip: true, staggerL: 1, notch: 'tr' });
      }
      clawFoot(body, ankleX, ankleY, steel, { dir: side.dir, heavy: true });
    }
  }
  if (legDead && !spec.wrecked) breakLine(body, cx - 12, hipY + 2, 24, MECH_TONES.torn);
  body.fillRect(cx - 2, hipY + 1, 5, 6, OXBLOOD.plateVoid);

  shell(body, cx - 10, hipY - 3, 20, 7, steel, { bands: 1, chip: true });

  if (!torsoDead || spec.wrecked) {
    shell(body, cx - 12, hipY - 22, 24, 19, steel, {
      bands: 3,
      chip: true,
      paintInset: { dx: -1, dy: 5, w: 5, h: 10, ramp: paint },
    });
    plate(body, cx - 5, hipY - 17, 11, 11, steel, { notch: 'tlbr', chip: true });
    for (let i = 0; i < 4; i++) {
      body.fillRect(cx - 4, hipY - 16 + i * 2, 8, 1, OXBLOOD.plateVoid);
      glow.fillRect(cx - 4, hipY - 16 + i * 2, 8, 1, 0xffffff);
    }
    teamStrip(body, cx + 10, hipY - 20, 2, 7, mat.teamStencil);
  } else {
    breakLine(body, cx - 12, hipY - 12, 24, MECH_TONES.torn);
  }

  if (!armDead || spec.wrecked) {
    // Gun-side pauldron sits lower for asymmetric read
    pauldron(body, cx - 20, hipY - 23, 11, 11, paint, { trim: steel, chip: true });
    pauldron(body, cx + 9, hipY - 20, 11, 11, paint, { trim: steel, chip: true });
    plate(body, cx + 18, hipY - 15, 2, 6, steel, { chip: true });
    body.fillRect(cx + 8, hipY - 10, 2, 3, OXBLOOD.plateVoid); // pauldron underhang
    plate(body, cx - 19, hipY - 14, 7, 11, steel, { staggerL: 1, chip: true });
    brassJoint(body, cx - 15, hipY - 4, 1, mat.brass, mat.brassSpec);
    plate(body, cx + 6, hipY - 18, 4, 4, steel, { chip: true });
    if (!gunSide) {
      plate(body, cx + 10, hipY - 14, 7, 11, steel, { staggerR: 1, chip: true });
      brassJoint(body, cx + 15, hipY - 4, 1, mat.brass, mat.brassSpec);
    }
    // Mag block under gun-side receiver (spec §3.3)
    plate(body, cx + 12, hipY - 6, 4, 6, paint, { chip: true, staggerR: 1 });
    body.fillRect(cx + 13, hipY - 4, 2, 3, OXBLOOD.plateVoid);
  } else {
    breakLine(body, cx + 9, hipY - 16, 12, MECH_TONES.torn);
    breakLine(body, cx - 19, hipY - 16, 12, MECH_TONES.torn);
  }

  // Head — 11×8 with jaw wedge; visor 8×2
  plate(body, cx + 1, gy - 62, 11, 8, steel, { chip: true, staggerL: 1, notch: 'tr' });
  wedge(body, cx + 10, gy - 58, 4, 4, steel, { lean: 1, chip: true });
  body.fillRect(cx + 4, gy - 56, 8, 2, OXBLOOD.plateVoid); // neck gap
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
        plates: 4,
        shade: side.shade,
      });
      armoredLimb(body, kneeX, kneeY, ankleX, ankleY, 5, steel, { plates: 3, shade: side.shade });
      brassJoint(body, kneeX, kneeY, 2, mat.brass, mat.brassSpec);
      plate(body, kneeX - 5, kneeY - 2, 11, 7, paint, { chip: true, staggerL: 1, notch: 'tr' });
      plate(body, ankleX - 7, ankleY, 15, 4, steel, { chip: true, notch: 'tl' });
      body.set(ankleX - 7, ankleY + 3, OXBLOOD.plateVoid);
      body.set(ankleX + 7, ankleY + 3, OXBLOOD.plateVoid);
      body.set(kneeX - side.dir * 2, kneeY + 2, tone(mat.brass, 1));
    }
  }
  if (spec.destroyedSections.legs && !spec.wrecked) {
    breakLine(body, cx - 14, hipY + 2, 28, MECH_TONES.torn);
  }
  body.fillRect(cx - 2, hipY + 1, 5, 6, OXBLOOD.plateVoid);
  body.fillRect(cx + 1, hipY - 33, 6, 3, OXBLOOD.plateVoid); // head/torso notch between pauldrons

  shell(body, cx - 14, hipY - 3, 28, 8, steel, { bands: 2, chip: true });

  if (!spec.destroyedSections.torso || spec.wrecked) {
    shell(body, cx - 14, hipY - 22, 28, 20, paint, { bands: 5, chip: true });
    plate(body, cx - 7, hipY - 20, 15, 13, steel, { notch: 'tlbr', chip: true });
    body.set(cx, hipY - 20, OXBLOOD.plateVoid);
    body.set(cx + 7, hipY - 20, OXBLOOD.plateVoid);
    for (let i = 0; i < 3; i++) {
      body.fillRect(cx - 5, hipY - 16 + i * 3, 11, 2, OXBLOOD.plateVoid);
      glow.fillRect(cx - 5, hipY - 16 + i * 3, 11, 2, 0xffffff);
    }
    teamStrip(body, cx - 13, hipY - 12, 2, 7, mat.teamStencil);
    scratch(body, cx + 4, hipY - 21, 4, OXBLOOD.plateFacet);
    body.set(cx - 10, hipY - 10, OXBLOOD.plateVoid);
    slash(body, cx + 5, hipY - 14, 3, tone(paint, 0), 1);
  } else {
    breakLine(body, cx - 14, hipY - 12, 28, MECH_TONES.torn);
  }

  // Overhanging pauldrons — dominate width at match zoom (crimson-siege bunker-knight)
  const gunSide = forearmReplaced(layout, spec.weapons);
  if (!spec.destroyedSections.arms || spec.wrecked) {
    pauldron(body, cx - 28, hipY - 26, 18, 16, paint, { trim: steel, chip: true });
    pauldron(body, cx + 10, hipY - 26, 18, 16, paint, { trim: steel, chip: true });
    // 4px outward lip per side (spec §3.4)
    plate(body, cx - 31, hipY - 22, 4, 8, steel, { chip: true });
    plate(body, cx + 27, hipY - 22, 4, 8, steel, { chip: true });
    // Steel lip ridge + brass rivets on overhang shelf
    plate(body, cx - 26, hipY - 24, 12, 4, steel, { staggerR: 1, chip: true });
    plate(body, cx + 14, hipY - 24, 12, 4, steel, { staggerL: 1, chip: true });
    for (let i = 0; i < 5; i++) {
      body.set(cx - 24 + i * 2, hipY - 23, tone(mat.brass, 1));
      body.set(cx + 16 + i * 2, hipY - 23, tone(mat.brass, 1));
    }
    // Deep Void under pauldron overhang (shadow cavity)
    body.fillRect(cx - 27, hipY - 12, 14, 2, OXBLOOD.plateVoid);
    body.fillRect(cx + 13, hipY - 12, 14, 2, OXBLOOD.plateVoid);
    // Upper arms under pauldron overhang
    plate(body, cx - 24, hipY - 12, 8, 11, steel, { chip: true, staggerL: 1 });
    plate(body, cx + 6, hipY - 18, 4, 4, steel, { chip: true });
    if (!gunSide) {
      plate(body, cx + 16, hipY - 12, 8, 11, steel, { chip: true, staggerR: 1 });
      brassJoint(body, cx + 20, hipY - 2, 1, mat.brass, mat.brassSpec);
    }
    brassJoint(body, cx - 20, hipY - 2, 1, mat.brass, mat.brassSpec);
    body.set(cx - 26, hipY - 1, tone(steel, 1));
    body.set(cx - 27, hipY, tone(steel, 2));
    body.set(cx - 28, hipY + 1, tone(steel, 1));
  } else {
    breakLine(body, cx + 12, hipY - 16, 14, MECH_TONES.torn);
    breakLine(body, cx - 26, hipY - 16, 14, MECH_TONES.torn);
  }

  // Sunk helm between pauldrons — deep Void socket + dual Visor Bleed slits
  plate(body, cx, hipY - 29, 10, 8, steel, { notch: 'tl', chip: true });
  body.fillRect(cx + 1, hipY - 28, 8, 6, OXBLOOD.plateVoid);
  body.fillRect(cx + 2, hipY - 27, 6, 4, OXBLOOD.plateVoid);
  body.vline(cx + 3, hipY - 26, hipY - 22, tone(steel, 0));
  body.vline(cx + 6, hipY - 26, hipY - 22, tone(steel, 0));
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
      plate(body, cx + dx - 5, gy - 3, 10, 3, steel, { chip: true });
      body.fillRect(cx + dx, hipY + 2, 3, 10, OXBLOOD.plateVoid); // void gap between strut and leg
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
        plates: 4,
        shade: side.shade,
      });
      armoredLimb(body, kneeX, kneeY, ankleX, ankleY, 6, steel, { plates: 3, shade: side.shade });
      brassJoint(body, kneeX, kneeY, 2, mat.brass, mat.brassSpec);
      body.vline(kneeX - side.dir * 4, kneeY, ankleY, tone(mat.brass, 1));
      body.vline(kneeX - side.dir * 4 + 1, kneeY + 1, ankleY - 1, tone(mat.brass, 0));
      plate(body, kneeX - 6, kneeY - 2, 13, 7, paint, { chip: true, staggerL: 1, notch: 'tr' });
      plate(body, ankleX - 7, ankleY, 16, 4, steel, { chip: true, notch: 'tl' });
    }
  }
  if (spec.destroyedSections.legs && !spec.wrecked) {
    breakLine(body, cx - 16, hipY + 2, 32, MECH_TONES.torn);
  }
  body.fillRect(cx - 2, hipY + 1, 4, 5, OXBLOOD.plateVoid);

  shell(body, cx - 16, hipY - 4, 32, 9, steel, { bands: 2, chip: true });

  if (!spec.destroyedSections.torso || spec.wrecked) {
    shell(body, cx - 16, hipY - 24, 32, 22, paint, { bands: 6, chip: true });
    plate(body, cx - 9, hipY - 22, 19, 15, steel, { notch: 'tlbr', chip: true });
    plate(body, cx - 22, hipY - 20, 7, 15, steel, { staggerL: 1, chip: true });
    for (let i = 0; i < 5; i++) {
      body.fillRect(cx - 21, hipY - 19 + i * 3, 5, 2, OXBLOOD.plateVoid);
      glow.fillRect(cx - 21, hipY - 19 + i * 3, 5, 2, 0xffffff);
    }
    plate(body, cx - 14, hipY - 17, 10, 10, steel, { chip: true, notch: 'br' });
    // Ammo drum on flank (spec §3.5)
    body.disc(cx - 22, hipY - 14, 5, tone(steel, 1));
    body.disc(cx - 22, hipY - 14, 4, tone(steel, 0));
    body.set(cx - 22, hipY - 14, OXBLOOD.plateVoid);
    body.disc(cx - 9, hipY - 12, 2, mat.teamStencil);
    body.set(cx - 9, hipY - 12, OXBLOOD.plateVoid);
    for (let i = 0; i < 4; i++) {
      body.set(cx - 13 + i * 2, hipY - 10, tone(mat.brass, 1));
    }
    teamStrip(body, cx + 12, hipY - 14, 3, 9, mat.teamStencil);
    scratch(body, cx + 3, hipY - 23, 5, OXBLOOD.plateFacet);
    slash(body, cx - 2, hipY - 17, 4, tone(paint, 0), 1);
  } else {
    breakLine(body, cx - 16, hipY - 12, 32, MECH_TONES.torn);
  }

  // Tiered shoulder mass — cannon shelves above eye line, hard overhang
  const gunSide = forearmReplaced(layout, spec.weapons);
  if (!spec.destroyedSections.arms || spec.wrecked) {
    pauldron(body, cx - 30, hipY - 28, 20, 18, paint, { trim: steel, chip: true });
    pauldron(body, cx + 10, hipY - 28, 20, 18, paint, { trim: steel, chip: true });
    // Upper tier shelf — spec §3.5 at gy-66 (6px above lower pauldron lip)
    plate(body, cx - 28, gy - 66, 14, 6, steel, { chip: true, staggerR: 1 });
    plate(body, cx + 14, gy - 66, 14, 6, steel, { chip: true, staggerL: 1 });
    // Crown mass — extends opaque rows above head for baked §6.1 shoulder read
    plate(body, cx - 26, gy - 74, 12, 8, paint, { chip: true, staggerR: 1 });
    plate(body, cx + 14, gy - 74, 12, 8, paint, { chip: true, staggerL: 1 });
    shell(body, cx - 18, gy - 72, 36, 6, steel, { bands: 2, chip: true });
    for (let i = 0; i < 4; i++) {
      body.set(cx - 26 + i * 3, gy - 61, tone(mat.brass, 1));
      body.set(cx + 16 + i * 3, gy - 61, tone(mat.brass, 1));
    }
    // Void cavity under overhang
    body.fillRect(cx - 29, hipY - 13, 16, 2, OXBLOOD.plateVoid);
    body.fillRect(cx + 13, hipY - 13, 16, 2, OXBLOOD.plateVoid);
    plate(body, cx + 6, hipY - 18, 4, 4, steel, { chip: true });
    if (!gunSide) {
      plate(body, cx + 18, hipY - 12, 9, 12, steel, { chip: true, staggerR: 1 });
      brassJoint(body, cx + 22, hipY - 2, 1, mat.brass, mat.brassSpec);
    }
  } else {
    breakLine(body, cx + 12, hipY - 18, 16, MECH_TONES.torn);
  }

  // Tiny recessed knight helm — sunk deep in Void socket between pauldrons
  plate(body, cx + 1, hipY - 36, 9, 7, steel, { chip: true });
  body.fillRect(cx + 2, hipY - 35, 7, 5, OXBLOOD.plateVoid);
  body.fillRect(cx + 3, hipY - 34, 5, 3, OXBLOOD.plateVoid);
  body.vline(cx + 5, hipY - 33, hipY - 29, tone(steel, 0));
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
  // Void+Facet rim applied once in bakeToCollisionPixels — not here.
}
