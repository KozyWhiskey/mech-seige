/**
 * Pure mount layout — where each hardpoint sits on a chassis canvas.
 * Tested; used by chassis/weapon painters and MechSprite.
 */

import type { ChassisClassName, SlotSize } from '../sim-contract';
import { CHASSIS_PIXEL_SIZE, type HardpointMount, type MountLayout, type MountRole } from './types';

/** Role assignment order by slot size preference within a class silhouette. */
const ROLE_BY_CLASS: Record<ChassisClassName, MountRole[]> = {
  // Scout S,S,M — claw-arm, secondary arm, over-shoulder rail (aim)
  Scout: ['arm_fore', 'arm_back', 'shoulder'],
  // Skirmisher S,M,M — forearm, off-arm, shoulder (aim)
  Skirmisher: ['arm_fore', 'arm_back', 'shoulder'],
  // Bulwark S,M,L — forearm twin, arm gatling, shoulder siege (aim)
  Bulwark: ['arm_fore', 'arm_back', 'shoulder'],
  // Siege M,L,L — arm mount, dual shoulder batteries (second L aims)
  Siege: ['arm_fore', 'shoulder', 'shoulder'],
};

interface Anchor {
  x: number;
  y: number;
  forward: 1 | -1;
}

function anchorsFor(className: ChassisClassName, size: { w: number; h: number }): Record<MountRole, Anchor> {
  const { w, h } = size;
  const cx = Math.floor(w / 2);
  switch (className) {
    case 'Scout':
      return {
        arm_fore: { x: cx + 10, y: Math.floor(h * 0.44), forward: 1 },
        arm_back: { x: cx - 2, y: Math.floor(h * 0.46), forward: 1 },
        shoulder: { x: cx + 6, y: Math.floor(h * 0.3), forward: 1 },
        torso: { x: cx, y: Math.floor(h * 0.42), forward: 1 },
        back: { x: cx - 8, y: Math.floor(h * 0.38), forward: -1 },
      };
    case 'Skirmisher':
      return {
        arm_fore: { x: cx + 12, y: Math.floor(h * 0.54), forward: 1 },
        arm_back: { x: cx - 10, y: Math.floor(h * 0.48), forward: 1 },
        shoulder: { x: cx + 8, y: Math.floor(h * 0.36), forward: 1 },
        torso: { x: cx, y: Math.floor(h * 0.44), forward: 1 },
        back: { x: cx - 12, y: Math.floor(h * 0.4), forward: -1 },
      };
    case 'Bulwark':
      return {
        arm_fore: { x: cx + 16, y: Math.floor(h * 0.52), forward: 1 },
        arm_back: { x: cx - 14, y: Math.floor(h * 0.5), forward: 1 },
        shoulder: { x: cx + 6, y: Math.floor(h * 0.26), forward: 1 },
        torso: { x: cx, y: Math.floor(h * 0.46), forward: 1 },
        back: { x: cx - 16, y: Math.floor(h * 0.36), forward: -1 },
      };
    case 'Siege':
    default:
      return {
        arm_fore: { x: cx + 18, y: Math.floor(h * 0.54), forward: 1 },
        arm_back: { x: cx - 16, y: Math.floor(h * 0.52), forward: 1 },
        shoulder: { x: cx + 4, y: Math.floor(h * 0.28), forward: 1 },
        torso: { x: cx, y: Math.floor(h * 0.48), forward: 1 },
        back: { x: cx - 18, y: Math.floor(h * 0.34), forward: -1 },
      };
  }
}

/**
 * Build hardpoint mounts for a chassis class given its slot sizes.
 * Dual shoulder mounts (Siege) stagger the second shoulder upward/back.
 */
export function buildMountLayout(
  className: ChassisClassName,
  hardpoints: readonly SlotSize[],
): MountLayout {
  const canvas = CHASSIS_PIXEL_SIZE[className];
  const roles = ROLE_BY_CLASS[className];
  const anchors = anchorsFor(className, canvas);
  const cx = Math.floor(canvas.w / 2);
  const groundY = canvas.h - 2;

  const mounts: HardpointMount[] = [];
  let shoulderCount = 0;

  for (let i = 0; i < hardpoints.length; i++) {
    const size = hardpoints[i];
    const role = roles[i] ?? 'torso';
    const base = anchors[role];
    let { x, y } = base;

    if (role === 'shoulder') {
      // Second shoulder stacks behind/above the first.
      if (shoulderCount > 0) {
        x -= className === 'Siege' ? 12 : 6;
        y -= className === 'Siege' ? 6 : 4;
      }
      shoulderCount++;
    }

    mounts.push({
      index: i,
      size,
      role,
      x,
      y,
      forward: base.forward,
      defaultAim: false,
    });
  }

  // Prefer largest slot as default aim; ties go to the last matching mount.
  const rank = (s: SlotSize) => (s === 'L' ? 3 : s === 'M' ? 2 : 1);
  let best = -1;
  let bestRank = -1;
  for (const m of mounts) {
    const r = rank(m.size);
    if (r >= bestRank) {
      bestRank = r;
      best = m.index;
    }
  }
  if (best >= 0) {
    const aimMount = mounts.find((m) => m.index === best)!;
    aimMount.defaultAim = true;
  }

  const aim = mounts.find((m) => m.defaultAim) ?? mounts[mounts.length - 1];
  const aimPivot = aim
    ? { x: aim.x, y: aim.y }
    : { x: cx + 6, y: Math.floor(canvas.h * 0.36) };

  return {
    canvas,
    groundY,
    centerX: cx,
    torso: { x: cx, y: Math.floor(canvas.h * 0.42) },
    visor: {
      x: cx + (className === 'Scout' ? 6 : className === 'Siege' ? 8 : 4),
      y: Math.floor(canvas.h * (className === 'Bulwark' || className === 'Siege' ? 0.3 : 0.28)),
    },
    mounts,
    aimPivot,
  };
}

/** Resolve which mount drives the rotating turret. */
export function resolveAimMount(
  layout: MountLayout,
  aimHardpoint: number | null,
): HardpointMount | null {
  if (layout.mounts.length === 0) return null;
  if (aimHardpoint !== null) {
    const selected = layout.mounts.find((m) => m.index === aimHardpoint);
    if (selected) return selected;
  }
  return layout.mounts.find((m) => m.defaultAim) ?? layout.mounts[layout.mounts.length - 1];
}
