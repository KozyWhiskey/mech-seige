/**
 * Oxblood Foundry material ramps — docs/ART-DIRECTION.md.
 * Max 4 albedo tones per material + optional 1px specular. Do not invent extras.
 * Canonical hexes live in `palette.WORLD` — this file only builds ramps.
 */

import { MECH_TONES, WORLD } from '../palette';

/** Re-export named palette for painters (same hexes as WORLD). */
export const OXBLOOD = WORLD;

export type ToneRamp = readonly number[];

/** Steel plate: Void → Predator Steel → Plate Facet. */
export const STEEL: ToneRamp = [
  WORLD.plateVoid,
  WORLD.predatorSteel,
  WORLD.plateFacet,
] as const;

/** Deep local shade for oxblood paint (Void-mixed, not a fifth named mid). */
const OXBLOOD_SHADE = 0x3a1518;
/** Dark brass cavity under Brass Rivet. */
const BRASS_SHADE = 0x4a3c2c;
/** Hot brass glint (1px specular only). */
const BRASS_GLINT = 0xb8a078;

/** Oxblood / crimson paint: shade → Oxblood → Crimson Hull. */
export const PAINT: ToneRamp = [OXBLOOD_SHADE, WORLD.oxblood, WORLD.crimsonHull] as const;

/** Brass / bronze: shade → Brass Rivet (+ glint used as 1px only). */
export const BRASS: ToneRamp = [BRASS_SHADE, WORLD.brassRivet] as const;
export const BRASS_SPEC = BRASS_GLINT;

/** Charred / torn from MECH_TONES. */
export const CHARRED: ToneRamp = [0x080808, MECH_TONES.charred, 0x2a2a30] as const;

export interface MechMaterials {
  /** Hull steel (Scout / Skirmisher primary). */
  steel: ToneRamp;
  /** Painted oxblood / crimson panels. */
  paint: ToneRamp;
  /** Brass joints. */
  brass: ToneRamp;
  brassSpec: number;
  /** Visor Bleed — never team-recolored away from red. */
  visor: number;
  /** Team stencil only (strips / tags). */
  teamStencil: number;
  wrecked: boolean;
}

export function materialsFor(teamAccent: number, wrecked: boolean): MechMaterials {
  if (wrecked) {
    return {
      steel: CHARRED,
      paint: CHARRED,
      brass: CHARRED,
      brassSpec: MECH_TONES.charred,
      visor: 0x3a3a42,
      teamStencil: 0x3a3a40,
      wrecked: true,
    };
  }
  return {
    steel: STEEL,
    paint: PAINT,
    brass: BRASS,
    brassSpec: BRASS_SPEC,
    visor: WORLD.visorBleed,
    teamStencil: teamAccent,
    wrecked: false,
  };
}

export function tone(ramp: ToneRamp, i: number): number {
  return ramp[Math.max(0, Math.min(ramp.length - 1, i))];
}
