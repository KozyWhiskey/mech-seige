/**
 * Legacy procedural Graphics silhouettes (flat-tone fallback).
 * Match play and hangar now use `render/pixel/` (Oxblood Foundry).
 * Kept for reference / emergency fallback — prefer composeMechPixels.
 */

import { Graphics } from 'pixi.js';

import type { ChassisClassName, MechSection } from '../sim-contract';
import { MECH_TONES } from '../palette';

export type LegPose = 'stand' | 'stepA' | 'stepB';

export interface MechPaint {
  base: number;
  plate: number;
  shade: number;
  accent: number;
  glass: number;
}

export interface MechDrawSpec {
  className: ChassisClassName;
  /** Collision box in world pixels. */
  width: number;
  height: number;
  pose: LegPose;
  deployed: boolean;
  destroyedSections: Record<MechSection, boolean>;
  /** Whole mech is wreckage. */
  wrecked: boolean;
  paint: MechPaint;
}

/** Where the turret pivots, in local space. Used to mount the aimable barrel. */
export interface MountPoint {
  x: number;
  y: number;
  /** Barrel length in world px. */
  length: number;
  /** Barrel thickness in world px. */
  thickness: number;
}

// ---------------------------------------------------------------------------
// Small drawing helpers
// ---------------------------------------------------------------------------

type Pt = [number, number];

function poly(g: Graphics, pts: Pt[], color: number, alpha = 1): void {
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.closePath();
  g.fill({ color, alpha });
}

function strokePoly(g: Graphics, pts: Pt[], color: number, width: number, alpha = 1): void {
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.stroke({ color, width, alpha, cap: 'round', join: 'round' });
}

/** A two-segment limb: hip -> knee -> foot, drawn as tapered quads. */
function limb(
  g: Graphics,
  hip: Pt,
  knee: Pt,
  ankle: Pt,
  upperW: number,
  lowerW: number,
  color: number,
): void {
  strokePoly(g, [hip, knee], color, upperW);
  strokePoly(g, [knee, ankle], color, lowerW);
  g.circle(knee[0], knee[1], upperW * 0.52).fill({ color });
}

function foot(g: Graphics, at: Pt, len: number, h: number, color: number, dir = 1): void {
  poly(
    g,
    [
      [at[0] - len * 0.35 * dir, at[1]],
      [at[0] + len * 0.65 * dir, at[1]],
      [at[0] + len * 0.5 * dir, at[1] + h],
      [at[0] - len * 0.3 * dir, at[1] + h],
    ],
    color,
  );
}

// ---------------------------------------------------------------------------
// Leg poses
// ---------------------------------------------------------------------------

interface LegGeom {
  /** hip x offset (fraction of W), knee/ankle offsets, per pose. */
  front: { dx: number; kx: number; ky: number; ax: number };
  back: { dx: number; kx: number; ky: number; ax: number };
}

function legGeom(pose: LegPose, reach: number, crouch: number): LegGeom {
  if (pose === 'stepA') {
    return {
      front: { dx: 0.10, kx: reach * 1.15, ky: crouch * 0.92, ax: reach * 1.5 },
      back: { dx: -0.10, kx: -reach * 0.5, ky: crouch * 1.1, ax: -reach * 1.15 },
    };
  }
  if (pose === 'stepB') {
    return {
      front: { dx: 0.10, kx: -reach * 0.45, ky: crouch * 1.08, ax: -reach * 1.0 },
      back: { dx: -0.10, kx: reach * 1.1, ky: crouch * 0.9, ax: reach * 1.35 },
    };
  }
  return {
    front: { dx: 0.13, kx: reach * 0.42, ky: crouch, ax: reach * 0.30 },
    back: { dx: -0.13, kx: -reach * 0.34, ky: crouch, ax: -reach * 0.26 },
  };
}

// ---------------------------------------------------------------------------
// Per-class silhouettes
// ---------------------------------------------------------------------------

/**
 * Draws the full mech into `g`. `glow` receives only the emissive shapes (vents, reactor
 * seams, eye) so the heat pass can be blended additively and scaled by `mech.heat`.
 */
export function drawMech(g: Graphics, glow: Graphics, spec: MechDrawSpec): MountPoint {
  switch (spec.className) {
    case 'Scout':
      return drawScout(g, glow, spec);
    case 'Bulwark':
      return drawBulwark(g, glow, spec);
    case 'Siege':
      return drawSiege(g, glow, spec);
    case 'Skirmisher':
    default:
      return drawSkirmisher(g, glow, spec);
  }
}

function tones(spec: MechDrawSpec) {
  if (spec.wrecked) {
    return {
      body: MECH_TONES.charred,
      plate: 0x24242a,
      shade: 0x101012,
      accent: 0x3a3a40,
      glass: 0x2a2a2e,
    };
  }
  return {
    body: spec.paint.base,
    plate: spec.paint.plate,
    shade: spec.paint.shade,
    accent: spec.paint.accent,
    glass: spec.paint.glass,
  };
}

function sectionColor(spec: MechDrawSpec, section: MechSection, fallback: number): number {
  return spec.destroyedSections[section] || spec.wrecked ? MECH_TONES.charred : fallback;
}

/** Jagged break edge drawn over a destroyed section. */
function breakEdge(g: Graphics, x: number, y: number, w: number, teeth = 5): void {
  const pts: Pt[] = [];
  for (let i = 0; i <= teeth; i++) {
    pts.push([x - w / 2 + (w * i) / teeth, y + (i % 2 === 0 ? -w * 0.07 : w * 0.09)]);
  }
  strokePoly(g, pts, MECH_TONES.torn, Math.max(1.2, w * 0.07));
}

// --- Scout -----------------------------------------------------------------
// Lean, long-legged, forward-canted. Reads as "fast" from the leg length alone.
function drawScout(g: Graphics, glow: Graphics, spec: MechDrawSpec): MountPoint {
  const W = spec.width;
  const H = spec.height;
  const t = tones(spec);
  const legDead = spec.destroyedSections.legs && !spec.wrecked;
  const armDead = spec.destroyedSections.arms && !spec.wrecked;

  const legColor = sectionColor(spec, 'legs', t.shade);
  const hipY = -H * 0.52;
  const geom = legGeom(spec.pose, W * 0.30, H * 0.26);

  // Back leg first so the front leg overlaps it.
  for (const side of ['back', 'front'] as const) {
    const l = geom[side];
    const shade = side === 'back' ? MECH_TONES.shade : legColor;
    const hip: Pt = [W * l.dx, hipY];
    const knee: Pt = [W * l.dx + l.kx, hipY + l.ky];
    const ankle: Pt = [W * l.dx + l.ax, -H * 0.03];
    limb(g, hip, knee, ankle, W * 0.13, W * 0.09, shade);
    foot(g, [ankle[0], -H * 0.01], W * 0.34, H * 0.035, shade);
  }
  if (legDead) breakEdge(g, 0, hipY + H * 0.06, W * 0.7);

  // Hip yoke.
  poly(
    g,
    [
      [-W * 0.24, hipY - H * 0.05],
      [W * 0.24, hipY - H * 0.05],
      [W * 0.20, hipY + H * 0.05],
      [-W * 0.20, hipY + H * 0.05],
    ],
    t.shade,
  );

  // Torso: a forward wedge, cockpit thrust ahead of the hips.
  const torso = sectionColor(spec, 'torso', t.body);
  poly(
    g,
    [
      [-W * 0.30, -H * 0.55],
      [W * 0.26, -H * 0.62],
      [W * 0.40, -H * 0.82],
      [W * 0.16, -H * 0.94],
      [-W * 0.28, -H * 0.88],
      [-W * 0.38, -H * 0.68],
    ],
    torso,
  );
  // Top-lit facet.
  poly(
    g,
    [
      [W * 0.16, -H * 0.94],
      [W * 0.40, -H * 0.82],
      [W * 0.20, -H * 0.79],
      [-W * 0.10, -H * 0.86],
    ],
    t.plate,
  );
  // Team stripe down the flank.
  poly(
    g,
    [
      [-W * 0.30, -H * 0.60],
      [-W * 0.06, -H * 0.64],
      [-W * 0.06, -H * 0.72],
      [-W * 0.32, -H * 0.68],
    ],
    t.accent,
  );

  // Sensor eye + antenna whip — the Scout's read-at-distance tell.
  g.circle(W * 0.29, -H * 0.80, W * 0.075).fill({ color: t.glass });
  glow.circle(W * 0.29, -H * 0.80, W * 0.075).fill({ color: 0xffffff, alpha: 0.9 });
  strokePoly(
    g,
    [
      [-W * 0.24, -H * 0.90],
      [-W * 0.40, -H * 1.22],
    ],
    t.shade,
    Math.max(1, W * 0.035),
  );

  // Jump-jet nozzles under the hips — Scout identity, and they glow with heat.
  for (const dx of [-0.16, 0.02]) {
    poly(
      g,
      [
        [W * dx, hipY - H * 0.01],
        [W * (dx + 0.12), hipY - H * 0.01],
        [W * (dx + 0.09), hipY + H * 0.06],
        [W * (dx + 0.03), hipY + H * 0.06],
      ],
      MECH_TONES.shade,
    );
    glow
      .ellipse(W * (dx + 0.06), hipY + H * 0.055, W * 0.045, H * 0.015)
      .fill({ color: 0xffffff, alpha: 0.85 });
  }

  // Vent slats on the back of the torso.
  for (let i = 0; i < 3; i++) {
    const y = -H * (0.66 + i * 0.055);
    glow.rect(-W * 0.34, y, W * 0.17, H * 0.022).fill({ color: 0xffffff, alpha: 0.8 });
  }

  // Arm pod.
  const armColor = sectionColor(spec, 'arms', t.body);
  poly(
    g,
    [
      [W * 0.02, -H * 0.78],
      [W * 0.30, -H * 0.74],
      [W * 0.30, -H * 0.62],
      [W * 0.02, -H * 0.64],
    ],
    armColor,
  );
  if (armDead) breakEdge(g, W * 0.22, -H * 0.70, W * 0.34, 4);

  return { x: W * 0.28, y: -H * 0.70, length: W * 0.62, thickness: W * 0.11 };
}

// --- Skirmisher ------------------------------------------------------------
// The baseline. Upright, boxy, symmetric; nothing exaggerated in either direction.
function drawSkirmisher(g: Graphics, glow: Graphics, spec: MechDrawSpec): MountPoint {
  const W = spec.width;
  const H = spec.height;
  const t = tones(spec);
  const legColor = sectionColor(spec, 'legs', t.shade);
  const hipY = -H * 0.44;
  const geom = legGeom(spec.pose, W * 0.24, H * 0.22);

  for (const side of ['back', 'front'] as const) {
    const l = geom[side];
    const shade = side === 'back' ? MECH_TONES.shade : legColor;
    const hip: Pt = [W * l.dx, hipY];
    const knee: Pt = [W * l.dx + l.kx, hipY + l.ky];
    const ankle: Pt = [W * l.dx + l.ax, -H * 0.045];
    limb(g, hip, knee, ankle, W * 0.19, W * 0.14, shade);
    foot(g, [ankle[0], -H * 0.012], W * 0.40, H * 0.045, shade);
    // Knee guard.
    poly(
      g,
      [
        [knee[0] - W * 0.10, knee[1] - W * 0.02],
        [knee[0] + W * 0.10, knee[1] - W * 0.05],
        [knee[0] + W * 0.09, knee[1] + W * 0.09],
        [knee[0] - W * 0.09, knee[1] + W * 0.08],
      ],
      side === 'front' ? t.plate : t.shade,
    );
  }
  if (spec.destroyedSections.legs && !spec.wrecked) breakEdge(g, 0, hipY + H * 0.05, W * 0.8);

  // Pelvis.
  poly(
    g,
    [
      [-W * 0.28, hipY - H * 0.06],
      [W * 0.28, hipY - H * 0.06],
      [W * 0.24, hipY + H * 0.06],
      [-W * 0.24, hipY + H * 0.06],
    ],
    t.shade,
  );

  // Torso: trapezoid, wider at the shoulders.
  const torso = sectionColor(spec, 'torso', t.body);
  poly(
    g,
    [
      [-W * 0.34, -H * 0.48],
      [W * 0.34, -H * 0.48],
      [W * 0.44, -H * 0.80],
      [W * 0.22, -H * 0.90],
      [-W * 0.22, -H * 0.90],
      [-W * 0.44, -H * 0.80],
    ],
    torso,
  );
  poly(
    g,
    [
      [-W * 0.22, -H * 0.90],
      [W * 0.22, -H * 0.90],
      [W * 0.30, -H * 0.83],
      [-W * 0.30, -H * 0.83],
    ],
    t.plate,
  );

  // Chest vent block — the main heat radiator, and the biggest glow surface.
  poly(
    g,
    [
      [-W * 0.14, -H * 0.76],
      [W * 0.14, -H * 0.76],
      [W * 0.11, -H * 0.56],
      [-W * 0.11, -H * 0.56],
    ],
    t.shade,
  );
  for (let i = 0; i < 4; i++) {
    glow
      .rect(-W * 0.115, -H * (0.74 - i * 0.048), W * 0.23, H * 0.026)
      .fill({ color: 0xffffff, alpha: 0.9 });
  }

  // Cockpit.
  poly(
    g,
    [
      [W * 0.16, -H * 0.87],
      [W * 0.36, -H * 0.81],
      [W * 0.34, -H * 0.73],
      [W * 0.16, -H * 0.76],
    ],
    t.glass,
  );
  glow
    .rect(W * 0.20, -H * 0.82, W * 0.13, H * 0.03)
    .fill({ color: 0xffffff, alpha: 0.55 });

  // Team pauldrons.
  const armColor = sectionColor(spec, 'arms', t.accent);
  poly(
    g,
    [
      [-W * 0.50, -H * 0.84],
      [-W * 0.20, -H * 0.90],
      [-W * 0.18, -H * 0.70],
      [-W * 0.48, -H * 0.66],
    ],
    armColor,
  );
  poly(
    g,
    [
      [W * 0.20, -H * 0.90],
      [W * 0.50, -H * 0.84],
      [W * 0.48, -H * 0.68],
      [W * 0.20, -H * 0.72],
    ],
    armColor,
  );
  if (spec.destroyedSections.arms && !spec.wrecked) {
    breakEdge(g, W * 0.36, -H * 0.78, W * 0.36, 4);
    breakEdge(g, -W * 0.36, -H * 0.76, W * 0.36, 4);
  }

  return { x: W * 0.36, y: -H * 0.74, length: W * 0.70, thickness: W * 0.15 };
}

// --- Bulwark ---------------------------------------------------------------
// Wide and squat: overhanging pauldrons, short thick legs, head sunk between shoulders.
function drawBulwark(g: Graphics, glow: Graphics, spec: MechDrawSpec): MountPoint {
  const W = spec.width;
  const H = spec.height;
  const t = tones(spec);
  const legColor = sectionColor(spec, 'legs', t.shade);
  const hipY = -H * 0.34;
  const geom = legGeom(spec.pose, W * 0.18, H * 0.16);

  for (const side of ['back', 'front'] as const) {
    const l = geom[side];
    const shade = side === 'back' ? MECH_TONES.shade : legColor;
    const hip: Pt = [W * l.dx * 1.5, hipY];
    const knee: Pt = [W * l.dx * 1.5 + l.kx, hipY + l.ky];
    const ankle: Pt = [W * l.dx * 1.6 + l.ax, -H * 0.06];
    limb(g, hip, knee, ankle, W * 0.26, W * 0.22, shade);
    foot(g, [ankle[0], -H * 0.02], W * 0.52, H * 0.055, shade);
    poly(
      g,
      [
        [knee[0] - W * 0.15, knee[1] - W * 0.04],
        [knee[0] + W * 0.15, knee[1] - W * 0.07],
        [knee[0] + W * 0.13, knee[1] + W * 0.12],
        [knee[0] - W * 0.13, knee[1] + W * 0.11],
      ],
      side === 'front' ? t.plate : t.shade,
    );
  }
  if (spec.destroyedSections.legs && !spec.wrecked) breakEdge(g, 0, hipY + H * 0.05, W * 0.9);

  // Wide hip girdle.
  poly(
    g,
    [
      [-W * 0.40, hipY - H * 0.07],
      [W * 0.40, hipY - H * 0.07],
      [W * 0.34, hipY + H * 0.07],
      [-W * 0.34, hipY + H * 0.07],
    ],
    t.shade,
  );

  // Torso: broad hexagonal slab.
  const torso = sectionColor(spec, 'torso', t.body);
  poly(
    g,
    [
      [-W * 0.44, -H * 0.38],
      [W * 0.44, -H * 0.38],
      [W * 0.52, -H * 0.58],
      [W * 0.34, -H * 0.78],
      [-W * 0.34, -H * 0.78],
      [-W * 0.52, -H * 0.58],
    ],
    torso,
  );
  poly(
    g,
    [
      [-W * 0.34, -H * 0.78],
      [W * 0.34, -H * 0.78],
      [W * 0.26, -H * 0.71],
      [-W * 0.26, -H * 0.71],
    ],
    t.plate,
  );

  // Reactor core seam across the chest.
  poly(
    g,
    [
      [-W * 0.20, -H * 0.62],
      [W * 0.20, -H * 0.62],
      [W * 0.17, -H * 0.48],
      [-W * 0.17, -H * 0.48],
    ],
    t.shade,
  );
  glow.rect(-W * 0.18, -H * 0.60, W * 0.36, H * 0.04).fill({ color: 0xffffff, alpha: 0.95 });
  glow.rect(-W * 0.14, -H * 0.53, W * 0.28, H * 0.03).fill({ color: 0xffffff, alpha: 0.7 });

  // Sunken head.
  poly(
    g,
    [
      [W * 0.02, -H * 0.86],
      [W * 0.22, -H * 0.86],
      [W * 0.24, -H * 0.76],
      [W * 0.02, -H * 0.76],
    ],
    t.body,
  );
  g.rect(W * 0.08, -H * 0.84, W * 0.13, H * 0.03).fill({ color: t.glass });
  glow.rect(W * 0.08, -H * 0.84, W * 0.13, H * 0.03).fill({ color: 0xffffff, alpha: 0.6 });

  // Overhanging pauldrons — the Bulwark's defining shape.
  const armColor = sectionColor(spec, 'arms', t.accent);
  poly(
    g,
    [
      [-W * 0.66, -H * 0.80],
      [-W * 0.24, -H * 0.88],
      [-W * 0.22, -H * 0.58],
      [-W * 0.62, -H * 0.52],
    ],
    armColor,
  );
  poly(
    g,
    [
      [W * 0.24, -H * 0.88],
      [W * 0.66, -H * 0.80],
      [W * 0.62, -H * 0.54],
      [W * 0.24, -H * 0.60],
    ],
    armColor,
  );
  // Rivet line reads as armour thickness at a glance.
  for (let i = 0; i < 4; i++) {
    g.circle(-W * (0.60 - i * 0.10), -H * (0.78 - i * 0.012), W * 0.022).fill({ color: t.shade });
    g.circle(W * (0.60 - i * 0.10), -H * (0.78 - i * 0.012), W * 0.022).fill({ color: t.shade });
  }
  if (spec.destroyedSections.arms && !spec.wrecked) {
    breakEdge(g, W * 0.46, -H * 0.72, W * 0.44, 5);
    breakEdge(g, -W * 0.46, -H * 0.70, W * 0.44, 5);
  }

  return { x: W * 0.46, y: -H * 0.68, length: W * 0.66, thickness: W * 0.20 };
}

// --- Siege -----------------------------------------------------------------
// Enormous. Bunker legs, an ammo drum, a cannon that dwarfs the other chassis, and the
// deploy brace (GDD §5.1: forfeit movement for the match, gain damage and wind immunity).
function drawSiege(g: Graphics, glow: Graphics, spec: MechDrawSpec): MountPoint {
  const W = spec.width;
  const H = spec.height;
  const t = tones(spec);
  const legColor = sectionColor(spec, 'legs', t.shade);
  const hipY = -H * 0.32;
  // Deployed = planted; the shuffle is suppressed.
  const geom = legGeom(spec.deployed ? 'stand' : spec.pose, W * 0.14, H * 0.14);

  // Deploy brace: two heavy struts driven into the ground behind the mech.
  if (spec.deployed) {
    for (const dx of [-0.30, -0.52]) {
      strokePoly(
        g,
        [
          [W * dx, hipY + H * 0.02],
          [W * (dx - 0.34), -H * 0.005],
        ],
        MECH_TONES.shade,
        W * 0.10,
      );
      poly(
        g,
        [
          [W * (dx - 0.46), 0],
          [W * (dx - 0.22), 0],
          [W * (dx - 0.26), H * 0.03],
          [W * (dx - 0.44), H * 0.03],
        ],
        MECH_TONES.shade,
      );
    }
  }

  for (const side of ['back', 'front'] as const) {
    const l = geom[side];
    const shade = side === 'back' ? MECH_TONES.shade : legColor;
    const hip: Pt = [W * l.dx * 1.8, hipY];
    const knee: Pt = [W * l.dx * 1.8 + l.kx, hipY + l.ky];
    const ankle: Pt = [W * l.dx * 1.9 + l.ax, -H * 0.07];
    limb(g, hip, knee, ankle, W * 0.30, W * 0.26, shade);
    foot(g, [ankle[0], -H * 0.02], W * 0.62, H * 0.065, shade);
    // Hydraulic ram on the shin.
    strokePoly(g, [knee, [ankle[0] - W * 0.08, ankle[1] + H * 0.02]], t.plate, W * 0.06);
  }
  if (spec.destroyedSections.legs && !spec.wrecked) breakEdge(g, 0, hipY + H * 0.05, W * 1.0);

  poly(
    g,
    [
      [-W * 0.46, hipY - H * 0.08],
      [W * 0.46, hipY - H * 0.08],
      [W * 0.40, hipY + H * 0.08],
      [-W * 0.40, hipY + H * 0.08],
    ],
    t.shade,
  );

  // Torso: a fortress slab with a stepped back.
  const torso = sectionColor(spec, 'torso', t.body);
  poly(
    g,
    [
      [-W * 0.50, -H * 0.36],
      [W * 0.46, -H * 0.36],
      [W * 0.54, -H * 0.56],
      [W * 0.40, -H * 0.80],
      [-W * 0.30, -H * 0.86],
      [-W * 0.44, -H * 0.72],
      [-W * 0.58, -H * 0.56],
    ],
    torso,
  );
  poly(
    g,
    [
      [-W * 0.30, -H * 0.86],
      [W * 0.40, -H * 0.80],
      [W * 0.30, -H * 0.73],
      [-W * 0.26, -H * 0.78],
    ],
    t.plate,
  );

  // Ammo drum on the shoulder.
  g.circle(-W * 0.34, -H * 0.66, W * 0.20).fill({ color: t.shade });
  g.circle(-W * 0.34, -H * 0.66, W * 0.10).fill({ color: t.accent });

  // Radiator stack down the flank — Siege runs hottest and shows it.
  poly(
    g,
    [
      [-W * 0.56, -H * 0.56],
      [-W * 0.30, -H * 0.52],
      [-W * 0.30, -H * 0.38],
      [-W * 0.52, -H * 0.40],
    ],
    t.shade,
  );
  for (let i = 0; i < 4; i++) {
    glow
      .rect(-W * 0.54, -H * (0.54 - i * 0.038), W * 0.24, H * 0.024)
      .fill({ color: 0xffffff, alpha: 0.9 });
  }
  glow.rect(-W * 0.02, -H * 0.50, W * 0.42, H * 0.035).fill({ color: 0xffffff, alpha: 0.8 });

  // Armoured visor.
  poly(
    g,
    [
      [W * 0.14, -H * 0.78],
      [W * 0.44, -H * 0.72],
      [W * 0.42, -H * 0.62],
      [W * 0.14, -H * 0.66],
    ],
    t.glass,
  );
  glow.rect(W * 0.18, -H * 0.74, W * 0.20, H * 0.028).fill({ color: 0xffffff, alpha: 0.6 });

  // Team banner plate.
  const armColor = sectionColor(spec, 'arms', t.accent);
  poly(
    g,
    [
      [W * 0.30, -H * 0.86],
      [W * 0.62, -H * 0.78],
      [W * 0.60, -H * 0.60],
      [W * 0.30, -H * 0.66],
    ],
    armColor,
  );
  if (spec.destroyedSections.arms && !spec.wrecked) breakEdge(g, W * 0.46, -H * 0.74, W * 0.40, 5);

  return { x: W * 0.42, y: -H * 0.64, length: W * 0.98, thickness: W * 0.26 };
}

// ---------------------------------------------------------------------------
// Barrel
// ---------------------------------------------------------------------------

/**
 * Draws an aimable barrel along +x from the origin. Kept separate from the body so the
 * turret can rotate without rebuilding the whole silhouette.
 */
export function drawBarrel(
  g: Graphics,
  mount: MountPoint,
  className: ChassisClassName,
  paint: MechPaint,
  destroyed: boolean,
): void {
  g.clear();
  const L = mount.length;
  const T = mount.thickness;
  const body = destroyed ? MECH_TONES.charred : paint.base;
  const plate = destroyed ? 0x24242a : paint.plate;

  // Shoulder housing.
  g.roundRect(-T * 0.7, -T * 0.75, T * 1.5, T * 1.5, T * 0.3).fill({ color: body });

  if (destroyed) {
    // Blown off just past the mantlet.
    g.rect(0, -T * 0.4, L * 0.28, T * 0.8).fill({ color: MECH_TONES.charred });
    g.moveTo(L * 0.28, -T * 0.4)
      .lineTo(L * 0.36, -T * 0.1)
      .lineTo(L * 0.26, T * 0.15)
      .lineTo(L * 0.34, T * 0.42)
      .lineTo(L * 0.28, T * 0.4)
      .closePath()
      .fill({ color: MECH_TONES.torn });
    return;
  }

  if (className === 'Siege') {
    g.rect(0, -T * 0.5, L * 0.86, T).fill({ color: body });
    g.rect(0, -T * 0.5, L * 0.86, T * 0.3).fill({ color: plate });
    // Muzzle brake.
    g.rect(L * 0.82, -T * 0.72, L * 0.18, T * 1.44).fill({ color: body });
    g.rect(L * 0.86, -T * 0.72, L * 0.04, T * 1.44).fill({ color: plate });
    // Recoil rails.
    g.rect(L * 0.1, -T * 0.86, L * 0.4, T * 0.2).fill({ color: plate });
  } else if (className === 'Scout') {
    g.rect(0, -T * 0.34, L, T * 0.68).fill({ color: body });
    g.rect(0, -T * 0.34, L, T * 0.22).fill({ color: plate });
    g.rect(L * 0.9, -T * 0.5, L * 0.1, T).fill({ color: body });
  } else if (className === 'Bulwark') {
    g.rect(0, -T * 0.46, L * 0.9, T * 0.92).fill({ color: body });
    g.rect(0, -T * 0.46, L * 0.9, T * 0.3).fill({ color: plate });
    g.rect(L * 0.86, -T * 0.6, L * 0.14, T * 1.2).fill({ color: body });
    // Underslung launcher tubes.
    g.roundRect(L * 0.1, T * 0.44, L * 0.42, T * 0.42, T * 0.14).fill({ color: paint.shade });
  } else {
    g.rect(0, -T * 0.4, L * 0.92, T * 0.8).fill({ color: body });
    g.rect(0, -T * 0.4, L * 0.92, T * 0.26).fill({ color: plate });
    g.rect(L * 0.88, -T * 0.55, L * 0.12, T * 1.1).fill({ color: body });
  }
}
