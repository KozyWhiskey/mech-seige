/**
 * Bake composed native-resolution pixels down to collision box size, dilate
 * opaque silhouette by 1px so thin limbs survive NN densify, then re-apply
 * 2px Ink Void exterior rim (Neo Foundry sticker edge — no Facet softener).
 */

import type { ChassisDef } from '../sim-contract';
import { outlineVoidRim } from './draw';
import { BRASS, BRASS_SPEC, OXBLOOD, materialsFor } from './materials';
import type { ComposedMechPixels, MountLayout } from './types';
import { chassisFitScale } from './types';

function scaleLayout(layout: MountLayout, sx: number, sy: number, tw: number, th: number): MountLayout {
  return {
    canvas: { w: tw, h: th },
    groundY: layout.groundY * sy,
    centerX: layout.centerX * sx,
    torso: { x: layout.torso.x * sx, y: layout.torso.y * sy },
    visor: { x: layout.visor.x * sx, y: layout.visor.y * sy },
    mounts: layout.mounts.map((m) => ({
      ...m,
      x: m.x * sx,
      y: m.y * sy,
    })),
    aimPivot: { x: layout.aimPivot.x * sx, y: layout.aimPivot.y * sy },
  };
}

/**
 * Re-stamp visor/brass landmarks after per-component body dilate.
 * Visor Slit hex equals Foundry Red — gate visor seed pixels through the glow
 * mask so paint-plate Foundry Red highlights are not treated as slits.
 */
function restampDilatedLandmarks(
  body: import('./buffer').PixelBuffer,
  pre: import('./buffer').PixelBuffer,
  glow: import('./buffer').PixelBuffer,
  radius = 1,
): void {
  const mat = materialsFor(0xffb03a, false);
  const brassKeep = new Set<number>([BRASS[1]!, BRASS_SPEC]);
  const visorHex = mat.visor;
  const { w, h } = body;
  const bd = body.data;
  const gd = glow.data;

  const stamp = (src: Uint8ClampedArray, visorNeedsGlow: boolean): void => {
    for (let i = 0; i < w * h; i++) {
      const si = i * 4;
      if (src[si + 3]! === 0) continue;
      const hex = ((src[si]! << 16) | (src[si + 1]! << 8) | src[si + 2]!) >>> 0;
      if (brassKeep.has(hex)) {
        /* keep */
      } else if (hex === visorHex) {
        if (visorNeedsGlow && gd[si + 3]! === 0) continue;
      } else {
        continue;
      }
      bd[si] = src[si]!;
      bd[si + 1] = src[si + 1]!;
      bd[si + 2] = src[si + 2]!;
      bd[si + 3] = src[si + 3]!;
    }
  };

  // Glow-gated visor seeds + brass → dilate → restamp (fringe may leave glow).
  const layer = pre.clone();
  const ld = layer.data;
  for (let i = 0; i < w * h; i++) {
    const si = i * 4;
    if (ld[si + 3]! === 0) continue;
    const hex = ((ld[si]! << 16) | (ld[si + 1]! << 8) | ld[si + 2]!) >>> 0;
    const keep =
      brassKeep.has(hex) || (hex === visorHex && gd[si + 3]! > 0);
    if (!keep) ld[si + 3] = 0;
  }
  layer.dilateOpaque(radius);
  stamp(layer.data, false);

  // Full opaque dilate, but only restamp brass + glow-true visor cores.
  const expanded = pre.clone();
  expanded.dilateOpaque(radius);
  stamp(expanded.data, true);
}

/**
 * Nearest-neighbour downscale to collision-fit size; dilate opaque 1px;
 * re-outline with 2px Ink Void (sticker cutout); fitScale → 1.
 * Hangar / DOM previews keep native {@link composeMechPixels} + {@link outlineVoidRim}
 * (see MechSilhouette) so hardpoint scale stays readable — do not force this bake there.
 */
export function bakeToCollisionPixels(
  composed: ComposedMechPixels,
  chassis: Pick<ChassisDef, 'width' | 'height'>,
): ComposedMechPixels {
  const nw = composed.layout.canvas.w;
  const nh = composed.layout.canvas.h;
  const fit = chassisFitScale(chassis, composed.layout.canvas);
  const tw = Math.max(1, Math.round(nw * fit));
  const th = Math.max(1, Math.round(nh * fit));
  const sx = tw / nw;
  const sy = th / nh;

  const body = composed.body.scaleNearest(tw, th);
  const glow = composed.glow.scaleNearest(tw, th);
  const preDilate = body.clone();
  body.dilateOpaquePerComponent(1, OXBLOOD.plateVoid);
  outlineVoidRim(body, 2);
  restampDilatedLandmarks(body, preDilate, glow, 1);
  const flash = body.toWhiteMask();

  const barrel = composed.barrel.scaleNearest(
    Math.max(1, Math.round(composed.barrel.w * sx)),
    Math.max(1, Math.round(composed.barrel.h * sy)),
  );

  const layout = scaleLayout(composed.layout, sx, sy, tw, th);
  const aimPivot = { ...layout.aimPivot };
  const worldMount = {
    x: aimPivot.x - layout.centerX,
    y: aimPivot.y - layout.groundY,
    length: composed.worldMount.length,
    thickness: composed.worldMount.thickness,
  };

  return {
    body,
    glow,
    flash,
    barrel,
    layout,
    aimPivot,
    fitScale: 1,
    worldMount,
  };
}
