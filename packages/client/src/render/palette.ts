/**
 * The whole game's colour vocabulary, in one file.
 *
 * Art direction: **Neo Foundry** (docs/ART-DIRECTION.md, docs/NEO-FOUNDRY-PROGRESS.md) + GDD §9.
 * Named world hexes are canonical — do not invent conflicting midtones.
 * Phase 1 hex lock: armor Shade→Mid→Light (Ink Void outline-only), slate→ash sky, Powder Ash, Heat Amber.
 * Phase 2: sticker mech painters + bake. Phase 3: terrain strata + powder VFX retune (this file owns hexes).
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
// Neo Foundry — named world palette (docs/ART-DIRECTION.md §2)
// ---------------------------------------------------------------------------

export const WORLD = {
  /** Ink Void — exterior outline, deep cavities, wreck interiors (not steel albedo). */
  plateVoid: 0x0b0c0f,
  /** Plate Shade — armor shadow / underside (steel tone 1). */
  plateShade: 0x2a2c32,
  /** Plate Mid — primary flat armor midtone (steel tone 2). */
  plateMid: 0x4a4d56,
  /** Plate Light — top-lit flat facet (steel tone 3). */
  plateLight: 0x6e727c,
  /** @deprecated alias → Plate Shade (legacy Oxblood name). */
  predatorSteel: 0x2a2c32,
  /** @deprecated alias → Plate Light (legacy facet highlight name). */
  plateFacet: 0x6e727c,
  /** Deep foundry-red paint shade (paint ramp, not §2 named mid). */
  oxblood: 0xa82828,
  /** Foundry Red — primary paint / UI accent. */
  crimsonHull: 0xe23d3d,
  /** Joints, pistons, ammo belts, ballistic barrel tips. */
  brassRivet: 0x8b7355,
  /** Visor Slit — concentrated mech emissive (= Foundry Red). */
  visorBleed: 0xe23d3d,
  /** Powder Ash — airborne dust, debris motes, haze flecks. */
  powderAsh: 0xd8d2c0,
} as const;

// ---------------------------------------------------------------------------
// Sky / background — Sky Slate zenith → Sky Ash horizon
// ---------------------------------------------------------------------------

/**
 * Sky + backdrop, sampled from `art/refs/neo-foundry-battle-tiny.png`.
 *
 * The ref's sky is a cool blue-grey that washes out almost to white at the
 * horizon — that brightness is load-bearing, because it's the only thing that
 * makes near-black mechs read at match scale.
 *
 * The distant ruins are **pale**, not dark: hazy light silhouettes standing
 * a shade under the sky, so they sit behind the terrain instead of competing
 * with it. Dark ridge layers (the previous values) read as hills in front of
 * the sky rather than a city dissolving into haze.
 */
export const SKY = {
  /** Cool upper sky. */
  high: 0x687b8a,
  /** Mid band. */
  mid: 0xa7b5bd,
  /** Bright hazy horizon so dark mechs punch. */
  low: 0xcfd6d9,
  /** Muted foundry sun (desaturated, not cream pastoral). */
  sun: 0xdfe4e6,
  /** Hazy industrial ruins, far → near. Each steps down out of the haze. */
  ridges: [0xb9c2c6, 0xa2acb2, 0x8b959c] as const,
  /** Powder Ash motes. */
  dust: WORLD.powderAsh,
} as const;

// ---------------------------------------------------------------------------
// Terrain strata — ash-brown, cool grey, scrap foundry red (never lush / candy)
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
  // Ash spoil. Sampled from the battle-tiny ref, whose ground is a warm
  // near-black with only a narrow lit face — the previous cool slate base and
  // near-white `edge` produced a bright tan piping along every surface, which
  // was the loudest wrong note in the match view. Edges are now a warm lit lip
  // a couple of steps above the base, not a bone highlight.
  [Material.Dirt]: {
    base: 0x4a4238, // warm ash mid (ref lit face #625747 sits above this)
    deep: 0x241f19, // charcoal shelf in crater walls
    edge: 0x6e6252, // sunlit crust lip, still inside the earth ramp
    debris: WORLD.powderAsh,
    strata: 0.92,
    grain: 0.68,
  },
  // Compacted spoil and buried slag — the darkest large mass on the board.
  [Material.Rock]: {
    base: 0x2e2c29,
    deep: 0x171615,
    edge: 0x4a463e,
    debris: WORLD.plateShade,
    strata: 0.6,
    grain: 0.3,
  },
  // Stratified scrap — oxidised, sooty. Reads as buried wreckage, not paint.
  [Material.Scrap]: {
    base: 0x4a2a22,
    deep: 0x241211,
    edge: 0x8a4030,
    debris: WORLD.oxblood,
    strata: 0.4,
    grain: 0.78,
  },
  // Slab concrete — pale industrial apron, the one cool material left.
  [Material.Concrete]: {
    base: 0x575552,
    deep: 0x333130,
    edge: 0x8a8781,
    debris: 0x7a8088,
    strata: 0.2,
    grain: 0.14,
  },
  // Map floor — Ink Void.
  [Material.Bedrock]: {
    base: WORLD.plateVoid,
    deep: 0x07080a,
    edge: WORLD.plateShade,
    debris: 0x1a1d24,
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
// Mech tones — Plate Shade → Plate Mid → Plate Light (≤3 steel; Ink Void outline-only)
// ---------------------------------------------------------------------------

/**
 * Hard plate ramp per ART-DIRECTION §2. `accent` (team) is applied separately as
 * stencil strips — never full-body neon.
 */
export const MECH_TONES = {
  base: WORLD.plateMid,
  plate: WORLD.plateLight,
  shade: WORLD.plateShade,
  /** Sensor slit — Visor Slit. Only concentrated mech emissive in albedo. */
  glass: WORLD.visorBleed,
  /** Blackened, destroyed section. */
  charred: 0x0a0b0d,
  /** Exposed torn metal — Brass Rivet shadow. */
  torn: 0x5a4a3e,
  /** Heat glow ramp (vents/radiators), cool -> Heat Amber -> critical. */
  heatCool: 0x8a5010,
  heatHot: 0xf0a020,
  heatCritical: 0xfff0b0,
  /** Foundry-red paint panel (optional kit accent). */
  oxblood: WORLD.oxblood,
  crimsonHull: WORLD.crimsonHull,
  brassRivet: WORLD.brassRivet,
} as const;

/** Team accents — stencil strips / fin flashes only (never full-body neon). */
export const TEAM_COLORS: readonly number[] = [
  0xe23d3d, // foundry red (team 1 / UI accent family)
  0x3fa9f5, // signal blue
  0xf0a020, // Heat Amber warning (heat-family, not primary chrome)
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
  powerHigh: 0xe23d3d,
  damageNormal: 0xffe9b0,
  damageDirect: 0xffd23f,
  damageLegs: 0x9fd0ff,
  damageArms: 0xc7a5ff,
  damageTorso: 0xff8a6b,
  heal: 0x7ef0a8,
  emp: 0x9be8ff,
  shield: 0x74d8ff,
} as const;

/** Restrained powder-industrial VFX — ash trails, ember flashes; no candy neon. */
export const FAMILY_COLORS: Record<string, { core: number; trail: number; flash: number }> = {
  ballistic: { core: 0xe8c090, trail: 0xa8a296, flash: 0xf0a020 }, // warm powder / Heat Amber flash
  energy: { core: 0xb0d8e8, trail: 0x6a9ab0, flash: 0xc8e4f0 }, // cool hard core, short trail
  missile: { core: 0xe09860, trail: 0x7a7670, flash: 0xe07040 }, // ember + soot trail
  utility: { core: 0x90c8b0, trail: 0x6a9888, flash: 0xb0dcc8 }, // soft functional, not party-lights
};
