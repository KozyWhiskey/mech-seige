/**
 * The whole game's colour vocabulary, in one file.
 *
 * Art direction: **Oxblood Foundry** (docs/ART-DIRECTION.md) + GDD §9.
 * Named world hexes are canonical — do not invent conflicting midtones.
 */

import { Material, MATERIAL_COUNT } from './sim-contract';

export type RGB = readonly [number, number, number];

export function hexToRgb(hex: number): RGB {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

export function rgbToHex(r: number, g: number, b: number): number {
  return ((r * 255) << 16) | ((g * 255) << 8) | (b * 255);
}

/** Linear blend between two packed 0xRRGGBB colours. */
export function mixHex(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  return (
    (((ar + (br - ar) * t) | 0) << 16) | (((ag + (bg - ag) * t) | 0) << 8) | ((ab + (bb - ab) * t) | 0)
  );
}

// ---------------------------------------------------------------------------
// Oxblood Foundry — named world palette (docs/ART-DIRECTION.md §2)
// ---------------------------------------------------------------------------

export const WORLD = {
  /** Exterior outline, deep cavity shade, wreck interiors. */
  plateVoid: 0x1a1b1f,
  /** Primary armor midtone (charcoal hull). */
  predatorSteel: 0x3d3d44,
  /** Top-lit plate / bevel highlight. */
  plateFacet: 0x5d5d66,
  /** Desaturated maroon armor panels. */
  oxblood: 0x6d2b31,
  /** Warm mid of red armor ramps. */
  crimsonHull: 0x8b3a3e,
  /** Joints, pistons, ammo belts, ballistic barrel tips. */
  brassRivet: 0x8b7355,
  /** Only concentrated mech emissive (sensor slit). */
  visorBleed: 0xff1a1a,
  /** Airborne dust, debris motes, horizon haze flecks. */
  powderAsh: 0xd8d2c0,
} as const;

// ---------------------------------------------------------------------------
// Sky / background — cold slate → bright powder horizon
// ---------------------------------------------------------------------------

export const SKY = {
  /** Cold slate zenith. */
  high: 0x1a1e24,
  /** Cool mid band. */
  mid: 0x4a5560,
  /** Bright powder horizon — lightest band so dark mechs punch. */
  low: 0xd8d2c0,
  /** Muted foundry sun (desaturated Brass Rivet blowout, not cream pastoral). */
  sun: 0xc4b49a,
  /** Flat low-chroma ridge silhouettes, back → front — industrial ash strata. */
  ridges: [0x4a4e52, 0x2f3236, 0x1a1b1f] as const,
  /** Powder Ash motes. */
  dust: WORLD.powderAsh,
} as const;

// ---------------------------------------------------------------------------
// Terrain strata — ash-brown, cool grey, scrap oxblood (never lush / candy)
// ---------------------------------------------------------------------------

export interface MaterialPalette {
  /** Body colour of the material. */
  base: number;
  /** Deeper stratum band — what a fresh crater exposes. */
  deep: number;
  /** Bright 1–2px cap along an air-facing top edge. */
  edge: number;
  /** Debris particle tint when this material is destroyed. */
  debris: number;
  /** How strongly the procedural strata banding shows through, 0..1. */
  strata: number;
  /** Per-pixel grit amount, 0..1 (reads as ash/metal flecks, not noise soup). */
  grain: number;
}

export const MATERIALS: Record<number, MaterialPalette> = {
  [Material.Air]: { base: 0x000000, deep: 0x000000, edge: 0x000000, debris: 0x000000, strata: 0, grain: 0 },
  // Powder-stained ash soil — foundry yard, not garden dirt / candy sand.
  [Material.Dirt]: {
    base: 0x6a5a48, // ash-brown mid (leans Powder Ash, not wet mud)
    deep: 0x3a2e24,
    edge: 0xc4b8a0, // Powder Ash lip — reads as dry dust crust
    debris: 0xd8d2c0, // Powder Ash ejecta
    strata: 0.95,
    grain: 0.7,
  },
  // Cool grey strata — Predator Steel family.
  [Material.Rock]: {
    base: 0x4a4a52,
    deep: 0x2e2e34,
    edge: 0x5d5d66, // Plate Facet
    debris: 0x3d3d44,
    strata: 0.55,
    grain: 0.28,
  },
  // Stratified scrap — oxblood rust plates in the fill.
  [Material.Scrap]: {
    base: 0x5a3838,
    deep: 0x3a2224,
    edge: 0x8b3a3e, // Crimson Hull fleck
    debris: 0x6d2b31, // Oxblood
    strata: 0.35,
    grain: 0.72,
  },
  // Slab concrete — cool industrial apron.
  [Material.Concrete]: {
    base: 0x7a7b76,
    deep: 0x52534e,
    edge: 0xb0b1aa,
    debris: 0x8a8b86,
    strata: 0.22,
    grain: 0.16,
  },
  // Map floor — Plate Void.
  [Material.Bedrock]: {
    base: 0x1a1b1f,
    deep: 0x121316,
    edge: 0x3d3d44, // Predator Steel
    debris: 0x2a2b30,
    strata: 0.1,
    grain: 0.12,
  },
};

/**
 * Flattens `MATERIALS` into the float array the terrain fragment shader consumes.
 * Layout per material: base.rgb, deep.rgb, edge.rgb, (strata, grain, 0) — 4 vec3s.
 */
export function buildMaterialUniform(): Float32Array {
  const out = new Float32Array(MATERIAL_COUNT * 12);
  for (let m = 0; m < MATERIAL_COUNT; m++) {
    const p = MATERIALS[m] ?? MATERIALS[Material.Dirt];
    const o = m * 12;
    const b = hexToRgb(p.base);
    const d = hexToRgb(p.deep);
    const e = hexToRgb(p.edge);
    out[o + 0] = b[0];
    out[o + 1] = b[1];
    out[o + 2] = b[2];
    out[o + 3] = 0;
    out[o + 4] = d[0];
    out[o + 5] = d[1];
    out[o + 6] = d[2];
    out[o + 7] = 0;
    out[o + 8] = e[0];
    out[o + 9] = e[1];
    out[o + 10] = e[2];
    out[o + 11] = 0;
  }
  return out;
}

export function buildMaterialParamUniform(): Float32Array {
  const out = new Float32Array(MATERIAL_COUNT * 4);
  for (let m = 0; m < MATERIAL_COUNT; m++) {
    const p = MATERIALS[m] ?? MATERIALS[Material.Dirt];
    out[m * 4 + 0] = p.strata;
    out[m * 4 + 1] = p.grain;
  }
  return out;
}

export function debrisColor(mat: number): number {
  return (MATERIALS[mat] ?? MATERIALS[Material.Dirt]).debris;
}

// ---------------------------------------------------------------------------
// Mech tones — Plate Void → Predator Steel → Plate Facet
// ---------------------------------------------------------------------------

/**
 * Hard plate ramp per ART-DIRECTION §2. `accent` (team) is applied separately as
 * stencil strips — never full-body neon.
 */
export const MECH_TONES = {
  base: WORLD.predatorSteel,
  plate: WORLD.plateFacet,
  shade: WORLD.plateVoid,
  /** Sensor slit — Visor Bleed. Only concentrated mech emissive in albedo. */
  glass: WORLD.visorBleed,
  /** Blackened, destroyed section. */
  charred: 0x121316,
  /** Exposed torn metal — Brass Rivet shadow. */
  torn: 0x5a4a3e,
  /** Heat glow ramp (vents/radiators), cool -> critical. */
  heatCool: 0x8a3a10,
  heatHot: 0xff7a1a,
  heatCritical: 0xfff0b0,
  /** Oxblood paint panel (optional kit accent). */
  oxblood: WORLD.oxblood,
  crimsonHull: WORLD.crimsonHull,
  brassRivet: WORLD.brassRivet,
} as const;

/** Team accents — stencil strips / fin flashes only (never full-body fill). */
export const TEAM_COLORS: readonly number[] = [
  0xf0a52a, // amber (Field Terminal signal)
  0x3fa9f5, // signal blue
  0xe8503a, // rust red
  0x54c98a, // acid green
  0xb87ce8, // violet
  0xe8d24a, // sulphur
  0x4ad6d0, // teal
  0xf07fb0, // magenta
];

export function teamColor(team: number): number {
  return TEAM_COLORS[((team % TEAM_COLORS.length) + TEAM_COLORS.length) % TEAM_COLORS.length];
}

/** Heat glow colour for a 0-100 heat value. */
export function heatColor(heat: number): number {
  const h = Math.max(0, Math.min(100, heat)) / 100;
  if (h < 0.6) return mixHex(MECH_TONES.heatCool, MECH_TONES.heatHot, h / 0.6);
  return mixHex(MECH_TONES.heatHot, MECH_TONES.heatCritical, (h - 0.6) / 0.4);
}

/** 0..1 emissive strength driven straight off `mech.heat` (GDD §9). */
export function heatIntensity(heat: number): number {
  const h = Math.max(0, Math.min(100, heat)) / 100;
  // Deliberately non-linear: nothing visible while nominal, then it ramps hard.
  return h < 0.25 ? h * 0.32 : Math.pow((h - 0.25) / 0.75, 0.72) * 0.92 + 0.08;
}

// ---------------------------------------------------------------------------
// UI / VFX
// ---------------------------------------------------------------------------

export const UI = {
  aimDot: 0xfff3d0,
  aimDotHot: 0xffb347,
  ghostArc: 0x8fa8bd,
  reticle: 0xffffff,
  powerLow: 0x5ad07a,
  powerMid: 0xf0c93a,
  powerHigh: 0xe8503a,
  damageNormal: 0xffe9b0,
  damageDirect: 0xffd23f,
  damageLegs: 0x9fd0ff,
  damageArms: 0xc7a5ff,
  damageTorso: 0xff8a6b,
  heal: 0x7ef0a8,
  emp: 0x9be8ff,
  shield: 0x74d8ff,
} as const;

export const FAMILY_COLORS: Record<string, { core: number; trail: number; flash: number }> = {
  ballistic: { core: 0xffd9a0, trail: 0xb8b2a6, flash: 0xffc55c },
  energy: { core: 0xc8f4ff, trail: 0x4fc3ff, flash: 0xa8ecff },
  missile: { core: 0xffb27a, trail: 0x8f8b84, flash: 0xff8f4a },
  utility: { core: 0xa8ffd8, trail: 0x6fd8ac, flash: 0xc4ffe8 },
};
