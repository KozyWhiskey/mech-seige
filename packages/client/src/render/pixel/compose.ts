/**
 * Compose chassis + modular weapons into pixel buffers for MechSprite / hangar.
 */

import type { ChassisDef, WeaponDef } from '../sim-contract';
import { PixelBuffer } from './buffer';
import { paintChassis } from './chassisPainter';
import { buildMountLayout, resolveAimMount } from './mountLayout';
import type { ComposedMechPixels, EquippedWeaponRef, PixelMechSpec } from './types';
import { chassisFitScale } from './types';
import { paintAimWeapon, paintWeaponOnMount } from './weaponPainter';

export function weaponRef(def: WeaponDef | null | undefined): EquippedWeaponRef | null {
  if (!def) return null;
  return { id: def.id, family: def.family, slot: def.slot };
}

export function composeMechPixels(
  chassis: ChassisDef,
  spec: PixelMechSpec,
): ComposedMechPixels {
  const layout = buildMountLayout(chassis.className, chassis.hardpoints);
  const { w, h } = layout.canvas;

  const body = PixelBuffer.from({ w, h });
  const glow = PixelBuffer.from({ w, h });
  body.clear();
  glow.clear();

  paintChassis(body, glow, layout, spec);

  const aimMount = resolveAimMount(layout, spec.aimHardpoint);
  const aimIndex = aimMount?.index ?? -1;
  const armsDead = spec.destroyedSections.arms || spec.wrecked;

  // Static weapon overlays (everything except the aiming hardpoint).
  for (const mount of layout.mounts) {
    if (mount.index === aimIndex) continue;
    const weapon = spec.weapons[mount.index] ?? null;
    if (!weapon) continue;
    paintWeaponOnMount(body, mount, weapon, armsDead);
  }

  // Aim barrel buffer — L ballistic ~54px (30 * 1.8); tip + drum + belt margin.
  const barrelW = 64;
  const barrelH = 28;
  const barrel = PixelBuffer.from({ w: barrelW, h: barrelH });
  barrel.clear();
  const aimWeapon = aimIndex >= 0 ? (spec.weapons[aimIndex] ?? null) : null;
  const barrelMeta = paintAimWeapon(barrel, aimWeapon, armsDead);

  const flash = body.toWhiteMask();

  // World-space mount: canvas feet at (centerX, groundY) → world origin at ground.
  // Body sprite is anchored at feet; aim pivot relative to feet.
  const fitScale = chassisFitScale(chassis, layout.canvas);
  const pivotLocalX = layout.aimPivot.x - layout.centerX;
  const pivotLocalY = layout.aimPivot.y - layout.groundY; // negative = up
  const worldMount = {
    x: pivotLocalX * fitScale,
    y: pivotLocalY * fitScale,
    length: barrelMeta.length * fitScale,
    thickness: barrelMeta.thickness * fitScale,
  };

  return {
    body,
    glow,
    flash,
    barrel,
    layout,
    aimPivot: { ...layout.aimPivot },
    fitScale,
    worldMount,
  };
}

/** Convenience: resolve loadout weapon ids through a weapon table. */
export function resolveLoadoutWeapons(
  hardpoints: readonly (string | null)[],
  weapons: Record<string, WeaponDef>,
): (EquippedWeaponRef | null)[] {
  return hardpoints.map((id) => (id ? weaponRef(weapons[id]) : null));
}
