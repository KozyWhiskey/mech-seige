/**
 * Bake composed native-resolution pixels down to collision box size, dilate
 * opaque silhouette by 1px so thin limbs keep Facet inward room, then
 * re-apply 1px Void+Facet dual-ring so the outline reads at on-screen pixels.
 */

import type { ChassisDef } from '../sim-contract';
import { outlineFacetRim } from './draw';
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

/** Re-stamp visor/brass landmarks after per-component body dilate. */
function restampDilatedLandmarks(
  body: import('./buffer').PixelBuffer,
  pre: import('./buffer').PixelBuffer,
  radius = 1,
): void {
  const mat = materialsFor(0xffb03a, false);
  const keep = new Set<number>([mat.visor, BRASS[1]!, BRASS_SPEC]);
  const { w, h } = body;
  const bd = body.data;

  const stampKeep = (src: Uint8ClampedArray): void => {
    for (let i = 0; i < w * h; i++) {
      const si = i * 4;
      if (src[si + 3]! === 0) continue;
      const hex = ((src[si]! << 16) | (src[si + 1]! << 8) | src[si + 2]!) >>> 0;
      if (!keep.has(hex)) continue;
      bd[si] = src[si]!;
      bd[si + 1] = src[si + 1]!;
      bd[si + 2] = src[si + 2]!;
      bd[si + 3] = src[si + 3]!;
    }
  };

  const layer = pre.clone();
  const ld = layer.data;
  for (let i = 0; i < w * h; i++) {
    const si = i * 4;
    if (ld[si + 3]! === 0) continue;
    const hex = ((ld[si]! << 16) | (ld[si + 1]! << 8) | ld[si + 2]!) >>> 0;
    if (!keep.has(hex)) ld[si + 3] = 0;
  }
  layer.dilateOpaque(radius);
  stampKeep(layer.data);

  const expanded = pre.clone();
  expanded.dilateOpaque(radius);
  stampKeep(expanded.data);
}

/**
 * Nearest-neighbour downscale to collision-fit size; dilate opaque 1px;
 * re-outline at 1px; fitScale → 1.
 * Hangar / DOM previews should keep using unbaked {@link composeMechPixels}.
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
  outlineFacetRim(body, 1);
  restampDilatedLandmarks(body, preDilate, 1);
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
