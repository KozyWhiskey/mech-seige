/**
 * Mech Siege — v1 weapon table (GDD 5.3). Thirteen weapons, no more.
 *
 * The table shipped as twelve. `aegis_projector` is a deliberate amendment, not
 * drift: GDD 5.2 lists shields as one of the utility family's four archetypes
 * (`Repair, shields, terrain shaping, EMP, recon`), the sim has carried a
 * working `{ kind: 'shield' }` effect and a `MechState.shield` absorb pool since
 * the beginning, and with no content entry using it the whole path was dead
 * code. Adding the weapon is what makes the terrain/utility pillar symmetric:
 * you can already destroy ground and create it, and now you can also refuse
 * damage. Any further additions still need a design decision, not a PR.
 *
 * BALANCE FRAME (GDD 4.7)
 * -----------------------
 * Chassis torso integrity: scout 60, skirmisher 100, bulwark 150, siege 185.
 * The "average mech" for balance purposes is ~124 torso HP.
 *
 * A landed direct hit deals `damage * directMultiplier * projectilesOnTarget`.
 * Weapons are budgeted so the *average* weapon needs 6-9 direct hits to kill
 * that average mech (i.e. ~14-21 effective damage per landed shot), with the
 * slot tier sliding the number: S ~11-13, M ~18-21, L ~26-30.
 *
 * `directMultiplier` sits at ~2.2 across the table so that a clean direct hit
 * is worth roughly 2.2x a glancing splash-edge hit, per GDD 4.7.
 *
 * FAMILY CONTRACTS (GDD 5.2)
 * --------------------------
 *   ballistic — heat 2-5 (near zero), limited ammo, wind-affected, arcing.
 *   energy    — heat 14-42 (brutal), ammo -1 (unlimited), windCoefficient 0.
 *   missile   — heat 8-14, limited ammo, multi-projectile spreads.
 *   utility   — zero damage, 2-3 uses, effect-driven.
 *
 * FLIGHT SILHOUETTE
 * -----------------
 * Every weapon is separable in the air by `velocityScale` (how flat/fast),
 * `dragCoefficient` (how much the arc sags late), `projectiles` and
 * `spreadDegrees` (how wide the shape reads). No two rows share a profile.
 */

import type { WeaponDef, WeaponDefId } from '@mech/sim';
import { MATERIAL, asMaterial } from './schema.js';

export const WEAPONS = {
  // -------------------------------------------------------------------------
  // BALLISTIC — cool, ammo-anxious, wind-tossed
  // -------------------------------------------------------------------------

  autocannon: {
    id: 'autocannon',
    name: 'AC/5 Autocannon',
    family: 'ballistic',
    slot: 'S',
    damage: 3.5,
    splashRadius: 16,
    directMultiplier: 1.8,
    heat: 2,
    ammo: 12,
    cycleCost: 100,
    windCoefficient: 0.9,
    dragCoefficient: 0.0006,
    terrainDamage: 0.7,
    projectiles: 3,
    spreadDegrees: 2.5,
    velocityScale: 0.839,
    terrainPiercePixels: 0,
    vfx: 'tracer_burst_amber',
    sfx: { launch: 'ac_burst', impact: 'shell_crack' },
    description: 'Three-round burst on a flat, fast tracer. Cheap to cycle, cheap on heat.',
  },

  mortar: {
    id: 'mortar',
    name: 'Thumper Mortar',
    family: 'ballistic',
    slot: 'M',
    damage: 9,
    splashRadius: 34,
    directMultiplier: 2.2,
    heat: 3,
    ammo: 8,
    cycleCost: 135,
    windCoefficient: 1,
    dragCoefficient: 0.0024,
    terrainDamage: 1.2,
    projectiles: 1,
    spreadDegrees: 0,
    velocityScale: 0.861,
    terrainPiercePixels: 0,
    vfx: 'lob_smoke_grey',
    sfx: { launch: 'mortar_thump', impact: 'he_burst' },
    description: 'Lobs a fat shell over cover. Slow, wind-hungry, and forgiving on the splash.',
  },

  siege_cannon: {
    id: 'siege_cannon',
    name: 'Devastator Siege Cannon',
    family: 'ballistic',
    slot: 'L',
    damage: 13,
    splashRadius: 52,
    directMultiplier: 2.2,
    heat: 5,
    ammo: 4,
    cycleCost: 220,
    windCoefficient: 0.55,
    dragCoefficient: 0.001,
    terrainDamage: 2.4,
    projectiles: 1,
    spreadDegrees: 0,
    velocityScale: 0.831,
    terrainPiercePixels: 0,
    vfx: 'heavy_slug_shockring',
    sfx: { launch: 'siege_boom', impact: 'crater_blast' },
    description: 'One slug, one crater, and your next turn is a long way off. Make it count.',
  },

  // -------------------------------------------------------------------------
  // ENERGY — unlimited ammo, wind-immune, cooks you alive
  // -------------------------------------------------------------------------

  pulse_laser: {
    id: 'pulse_laser',
    name: 'Pulse Laser Array',
    family: 'energy',
    slot: 'S',
    damage: 3.2,
    splashRadius: 10,
    directMultiplier: 2,
    heat: 14,
    ammo: -1,
    cycleCost: 90,
    windCoefficient: 0,
    dragCoefficient: 0,
    terrainDamage: 0.35,
    projectiles: 2,
    spreadDegrees: 1.2,
    velocityScale: 0.85,
    terrainPiercePixels: 0,
    vfx: 'pulse_twin_cyan',
    sfx: { launch: 'laser_pulse', impact: 'flash_scorch' },
    description: 'Twin pulses that go where you point, near-instantly. Never runs dry, always runs hot.',
  },

  ppc: {
    id: 'ppc',
    name: 'Particle Projector Cannon',
    family: 'energy',
    slot: 'M',
    damage: 10,
    splashRadius: 22,
    directMultiplier: 2.1,
    heat: 30,
    ammo: -1,
    cycleCost: 145,
    windCoefficient: 0,
    dragCoefficient: 0,
    terrainDamage: 0.6,
    projectiles: 1,
    spreadDegrees: 0,
    velocityScale: 0.838,
    terrainPiercePixels: 0,
    knockbackPixels: 28,
    vfx: 'ppc_arc_violet',
    sfx: { launch: 'ppc_charge', impact: 'arc_discharge' },
    description: 'A flat lance of blue lightning that shoves whatever it hits. Two in a row and you redline.',
  },

  beam_lance: {
    id: 'beam_lance',
    name: 'Beam Lance',
    family: 'energy',
    slot: 'L',
    damage: 12,
    splashRadius: 16,
    directMultiplier: 2.2,
    heat: 42,
    ammo: -1,
    cycleCost: 190,
    windCoefficient: 0,
    dragCoefficient: 0,
    terrainDamage: 0.5,
    projectiles: 1,
    spreadDegrees: 0,
    velocityScale: 0.877,
    terrainPiercePixels: 48,
    vfx: 'beam_lance_white',
    sfx: { launch: 'lance_charge', impact: 'bore_hiss' },
    description: 'Bores straight through three metres of dirt to reach the mech hiding behind it.',
  },

  // -------------------------------------------------------------------------
  // MISSILE — spreads, area denial, medium heat
  // -------------------------------------------------------------------------

  srm_pod: {
    id: 'srm_pod',
    name: 'SRM-4 Pod',
    family: 'missile',
    slot: 'S',
    damage: 2.6,
    splashRadius: 18,
    directMultiplier: 1.9,
    heat: 8,
    ammo: 8,
    cycleCost: 110,
    windCoefficient: 0.85,
    dragCoefficient: 0.0012,
    terrainDamage: 0.8,
    projectiles: 4,
    spreadDegrees: 6,
    velocityScale: 0.744,
    terrainPiercePixels: 0,
    vfx: 'srm_quad_trail',
    sfx: { launch: 'srm_whoosh', impact: 'srm_crackle' },
    description: 'Four short-range rockets in a tight fan. Rewards closing the distance.',
  },

  lrm_swarm: {
    id: 'lrm_swarm',
    name: 'LRM-8 Swarm',
    family: 'missile',
    slot: 'M',
    damage: 2.2,
    splashRadius: 20,
    directMultiplier: 1.9,
    heat: 14,
    ammo: 6,
    cycleCost: 155,
    windCoefficient: 1,
    dragCoefficient: 0.0018,
    terrainDamage: 0.9,
    projectiles: 8,
    spreadDegrees: 18,
    velocityScale: 0.981,
    terrainPiercePixels: 0,
    vfx: 'lrm_swarm_fan',
    sfx: { launch: 'lrm_salvo', impact: 'rippling_bursts' },
    description: 'Eight missiles arc out in a wide curtain. Poor precision, excellent area denial.',
  },

  breach_missile: {
    id: 'breach_missile',
    name: 'Breach Missile',
    family: 'missile',
    slot: 'L',
    damage: 6,
    splashRadius: 66,
    directMultiplier: 2,
    heat: 12,
    ammo: 4,
    cycleCost: 175,
    windCoefficient: 0.7,
    dragCoefficient: 0.001,
    terrainDamage: 3.2,
    projectiles: 1,
    spreadDegrees: 0,
    velocityScale: 0.823,
    terrainPiercePixels: 0,
    vfx: 'breach_demolition',
    sfx: { launch: 'breach_launch', impact: 'demolition_roar' },
    description: 'Barely scratches armour. Deletes the hill your target was standing on.',
  },

  // -------------------------------------------------------------------------
  // UTILITY — no damage, changes the board
  // -------------------------------------------------------------------------

  repair_pod: {
    id: 'repair_pod',
    name: 'Repair Pod',
    family: 'utility',
    slot: 'S',
    damage: 0,
    splashRadius: 30,
    directMultiplier: 1,
    heat: 4,
    ammo: 2,
    cycleCost: 80,
    windCoefficient: 0.8,
    dragCoefficient: 0.0016,
    terrainDamage: 0,
    projectiles: 1,
    spreadDegrees: 0,
    velocityScale: 0.73,
    terrainPiercePixels: 0,
    utility: { kind: 'repair', amount: 45 },
    vfx: 'repair_canister_green',
    sfx: { launch: 'pod_launch', impact: 'nanite_hiss' },
    description: 'Fires a nanite canister that patches you or a squadmate back up. Two in the rack.',
  },

  terraformer: {
    id: 'terraformer',
    name: 'Terraformer Charge',
    family: 'utility',
    slot: 'M',
    damage: 0,
    splashRadius: 24,
    directMultiplier: 1,
    heat: 6,
    ammo: 3,
    cycleCost: 120,
    windCoefficient: 0.85,
    dragCoefficient: 0.0018,
    terrainDamage: 0,
    projectiles: 1,
    spreadDegrees: 0,
    velocityScale: 0.74,
    terrainPiercePixels: 0,
    utility: {
      kind: 'terraform',
      width: 26,
      height: 44,
      material: asMaterial(MATERIAL.Concrete),
    },
    vfx: 'terraform_pillar',
    sfx: { launch: 'charge_lob', impact: 'concrete_extrude' },
    description: 'Extrudes a slab of reinforced concrete wherever it lands. Cover on demand.',
  },

  aegis_projector: {
    id: 'aegis_projector',
    name: 'Aegis Projector',
    family: 'utility',
    slot: 'M',
    damage: 0,
    splashRadius: 40,
    directMultiplier: 1,
    heat: 8,
    ammo: 2,
    cycleCost: 125,
    windCoefficient: 0.75,
    dragCoefficient: 0.002,
    terrainDamage: 0,
    projectiles: 1,
    spreadDegrees: 0,
    velocityScale: 0.755,
    terrainPiercePixels: 0,
    // Two turns is deliberately short: the value is in *timing* the charge
    // against an incoming salvo, not in wearing it. It absorbs a little over
    // one clean direct hit from a medium weapon.
    utility: { kind: 'shield', absorb: 55, turns: 2 },
    vfx: 'aegis_bubble_azure',
    sfx: { launch: 'projector_lob', impact: 'field_snap' },
    description:
      'Snaps a hardlight bubble over you or a squadmate. Eats the next 55 damage, then lapses two turns later — read the incoming shot or waste it.',
  },

  emp_burst: {
    id: 'emp_burst',
    name: 'EMP Burst',
    family: 'utility',
    slot: 'M',
    damage: 0,
    splashRadius: 90,
    directMultiplier: 1,
    heat: 10,
    ammo: 2,
    cycleCost: 130,
    windCoefficient: 0.9,
    dragCoefficient: 0.0014,
    terrainDamage: 0,
    projectiles: 1,
    spreadDegrees: 0,
    velocityScale: 0.765,
    terrainPiercePixels: 0,
    utility: { kind: 'emp', heatAdded: 40, radius: 90 },
    vfx: 'emp_ring_white',
    sfx: { launch: 'emp_lob', impact: 'emp_thoom' },
    description:
      'Deals no damage. Dumps +40 heat into every nearby mech, including teammates and yourself.',
  },
} satisfies Record<WeaponDefId, WeaponDef>;

export type WeaponId = keyof typeof WEAPONS;

export const WEAPON_LIST: readonly WeaponDef[] = Object.values(WEAPONS);
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];
