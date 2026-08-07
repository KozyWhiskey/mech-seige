import type { ChassisClassName, MechSection, SlotSize, WeaponFamily } from '../sim-contract';

export type LegPose = 'stand' | 'stepA' | 'stepB';

export interface PixelSize {
  w: number;
  h: number;
}

/**
 * Native canvas sizes per class (integer pixels). Fit to chassis collision via {@link chassisFitScale}.
 * Sized above collision so densify (Void cavities + Facet chips) survives match downscale.
 */
export const CHASSIS_PIXEL_SIZE: Record<ChassisClassName, PixelSize> = {
  Scout: { w: 48, h: 60 },
  Skirmisher: { w: 56, h: 68 },
  Bulwark: { w: 68, h: 80 },
  Siege: { w: 80, h: 92 },
};

/**
 * Legacy integer upscale hint for DOM/hangar previews.
 * Match sprites use {@link chassisFitScale} so world size ≈ collision box.
 */
export const DISPLAY_SCALE = 2;

/**
 * Scale art canvas → world so the sprite fits the chassis collision box.
 * Height is primary; width is clamped so neither axis overshoots.
 */
export function chassisFitScale(
  chassis: { width: number; height: number },
  canvas: PixelSize,
): number {
  const byH = chassis.height / canvas.h;
  const byW = chassis.width / canvas.w;
  return Math.min(byH, byW);
}

export type MountRole = 'shoulder' | 'arm_fore' | 'arm_back' | 'torso' | 'back';

export interface HardpointMount {
  /** Index into chassis.hardpoints / loadout.hardpoints. */
  index: number;
  size: SlotSize;
  role: MountRole;
  /** Anchor on chassis canvas (feet-origin: x from left, y from top). */
  x: number;
  y: number;
  /** Preferred draw facing: weapons paint to +x (forward). */
  forward: 1 | -1;
  /**
   * Whether this mount can drive the aiming turret.
   * Exactly one mount is the default aim; selection may override.
   */
  defaultAim: boolean;
}

export interface MountLayout {
  canvas: PixelSize;
  /** Ground contact y (feet). */
  groundY: number;
  /** Horizontal centre of stance. */
  centerX: number;
  /** Torso centre — heat glow / halo anchor. */
  torso: { x: number; y: number };
  /** Visor centre for emissive glow. */
  visor: { x: number; y: number };
  mounts: HardpointMount[];
  /** Pivot for the rotating aim weapon, chassis-canvas space. */
  aimPivot: { x: number; y: number };
}

export interface EquippedWeaponRef {
  id: string;
  family: WeaponFamily;
  slot: SlotSize;
}

export interface PixelMechSpec {
  className: ChassisClassName;
  pose: LegPose;
  deployed: boolean;
  destroyedSections: Record<MechSection, boolean>;
  wrecked: boolean;
  /** Team accent as 0xRRGGBB — tints visor + accent plating. */
  teamAccent: number;
  /** Parallel to chassis hardpoints; null = empty. */
  weapons: (EquippedWeaponRef | null)[];
  /** Which hardpoint index is currently aiming (turret). null = default aim mount. */
  aimHardpoint: number | null;
}

export interface ComposedMechPixels {
  /** Body + static weapon overlays (no aiming weapon). */
  body: import('./buffer').PixelBuffer;
  /** Additive glow mask (vents + visor emissive shapes as white). */
  glow: import('./buffer').PixelBuffer;
  /** White silhouette for hit flash. */
  flash: import('./buffer').PixelBuffer;
  /** Aiming weapon painted with pivot at (0, mid) along +x. */
  barrel: import('./buffer').PixelBuffer;
  layout: MountLayout;
  /** Pivot of barrel in body canvas space. */
  aimPivot: { x: number; y: number };
  /** Art → world scale that fits chassis collision width/height. */
  fitScale: number;
  /** World-space mount used by MechSprite turret (fitScale applied). */
  worldMount: { x: number; y: number; length: number; thickness: number };
}
