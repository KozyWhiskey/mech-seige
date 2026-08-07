/**
 * Zod schemas mirroring the canonical sim contracts in `@mech/sim`.
 *
 * These schemas are the runtime validation layer for hand-authored content.
 * The `AssertMutual*` type checks at the bottom of this file compare the
 * *inferred* schema types against the canonical interfaces in BOTH directions.
 * If `packages/sim/src/types.ts` gains, loses, or retypes a field and this file
 * is not updated in lockstep, the build breaks. That is the point.
 *
 * All imports from `@mech/sim` are type-only so this package carries no runtime
 * dependency on the sim (content is data; the sim consumes it).
 */

import { z } from 'zod';
import type {
  ChassisDef,
  MapDef,
  Material,
  RleTerrain,
  UtilityEffect,
  WeaponDef,
} from '@mech/sim';

// ---------------------------------------------------------------------------
// Material — `Material` is a `const enum` in the sim, so it has no runtime
// object to feed to `z.nativeEnum`. We validate the numeric domain and brand
// the parsed output back to `Material` so inference stays exact.
// ---------------------------------------------------------------------------

/** Mirror of the sim's `const enum Material`. Kept as plain data for runtime use. */
export const MATERIAL = {
  Air: 0,
  Dirt: 1,
  Rock: 2,
  Scrap: 3,
  Concrete: 4,
  Bedrock: 5,
} as const;

export type MaterialName = keyof typeof MATERIAL;

/** Cast a raw material number to the sim's `Material` const-enum type. */
export const asMaterial = (n: number): Material => n as Material;

export const materialSchema = z
  .number()
  .int()
  .min(MATERIAL.Air)
  .max(MATERIAL.Bedrock)
  .transform(asMaterial);

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

export const slotSizeSchema = z.enum(['S', 'M', 'L']);
export const weaponFamilySchema = z.enum(['ballistic', 'energy', 'missile', 'utility']);

const nonNegative = z.number().finite().min(0);
const positiveInt = z.number().int().positive();

/** Ammo: a positive integer count, or exactly -1 for "unlimited". */
const ammoSchema = z
  .number()
  .int()
  .min(-1)
  .refine((v) => v !== 0, { message: 'ammo must be -1 (unlimited) or >= 1' });

// ---------------------------------------------------------------------------
// UtilityEffect
// ---------------------------------------------------------------------------

export const utilityEffectSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('repair'),
    amount: z.number().finite().positive(),
  }),
  z.object({
    kind: z.literal('terraform'),
    width: positiveInt,
    height: positiveInt,
    material: materialSchema,
  }),
  z.object({
    kind: z.literal('emp'),
    heatAdded: z.number().finite().positive(),
    radius: z.number().finite().positive(),
  }),
  z.object({
    kind: z.literal('shield'),
    absorb: z.number().finite().positive(),
    turns: positiveInt,
  }),
]);

// ---------------------------------------------------------------------------
// WeaponDef
// ---------------------------------------------------------------------------

export const weaponDefSchema = z
  .object({
    id: z.string().min(1).regex(/^[a-z][a-z0-9_]*$/, 'ids are lower_snake_case'),
    name: z.string().min(1),
    family: weaponFamilySchema,
    slot: slotSizeSchema,
    damage: nonNegative,
    splashRadius: nonNegative,
    directMultiplier: z.number().finite().min(1),
    heat: z.number().finite().min(0).max(100),
    ammo: ammoSchema,
    cycleCost: positiveInt,
    windCoefficient: z.number().finite().min(0).max(1),
    dragCoefficient: z.number().finite().min(0).max(1),
    terrainDamage: nonNegative,
    projectiles: positiveInt,
    spreadDegrees: z.number().finite().min(0).max(180),
    velocityScale: z.number().finite().positive(),
    terrainPiercePixels: z.number().int().min(0),
    knockbackPixels: z.number().finite().min(0).optional(),
    utility: utilityEffectSchema.optional(),
    vfx: z.string().min(1),
    sfx: z.object({ launch: z.string().min(1), impact: z.string().min(1) }),
    description: z.string().min(1),
  })
  .superRefine((w, ctx) => {
    if (w.family === 'utility' && w.utility === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['utility'],
        message: 'utility-family weapons must declare a utility effect',
      });
    }
    if (w.family !== 'utility' && w.utility !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['utility'],
        message: 'only utility-family weapons may declare a utility effect',
      });
    }
    if (w.family === 'energy' && w.windCoefficient !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['windCoefficient'],
        message: 'energy weapons are wind-immune (GDD 4.6)',
      });
    }
    if (w.family === 'energy' && w.ammo !== -1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ammo'],
        message: 'energy weapons have unlimited ammo (GDD 5.2)',
      });
    }
    if (w.projectiles > 1 && w.spreadDegrees <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['spreadDegrees'],
        message: 'multi-projectile weapons need a non-zero spread',
      });
    }
  });

// ---------------------------------------------------------------------------
// ChassisDef
// ---------------------------------------------------------------------------

export const chassisDefSchema = z
  .object({
    id: z.string().min(1).regex(/^[a-z][a-z0-9_]*$/, 'ids are lower_snake_case'),
    name: z.string().min(1),
    className: z.enum(['Scout', 'Skirmisher', 'Bulwark', 'Siege']),
    tons: positiveInt,
    hardpoints: z.array(slotSizeSchema).min(1).max(6),
    armor: positiveInt,
    moveBudget: positiveInt,
    heatsink: positiveInt,
    maxSlopeDegrees: z.number().finite().min(0).max(90),
    jumpPower: nonNegative,
    canDeploy: z.boolean(),
    deployDamageBonus: z.number().finite().min(0).max(1),
    width: positiveInt,
    height: positiveInt,
    description: z.string().min(1),
  })
  .superRefine((c, ctx) => {
    if (!c.canDeploy && c.deployDamageBonus !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deployDamageBonus'],
        message: 'deployDamageBonus must be 0 when canDeploy is false',
      });
    }
  });

// ---------------------------------------------------------------------------
// MapDef
// ---------------------------------------------------------------------------

export const rleTerrainSchema = z
  .object({
    width: positiveInt,
    height: positiveInt,
    runs: z.array(z.number().int().min(0)).min(2),
  })
  .superRefine((t, ctx) => {
    if (t.runs.length % 2 !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['runs'],
        message: 'runs must be flat [material, length] pairs',
      });
      return;
    }
    let total = 0;
    for (let i = 0; i < t.runs.length; i += 2) {
      const mat = t.runs[i];
      const len = t.runs[i + 1];
      if (mat < MATERIAL.Air || mat > MATERIAL.Bedrock) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['runs', i],
          message: `unknown material ${mat}`,
        });
      }
      if (len <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['runs', i + 1],
          message: 'run length must be >= 1',
        });
      }
      total += len;
    }
    if (total !== t.width * t.height) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['runs'],
        message: `runs cover ${total} cells, expected ${t.width * t.height}`,
      });
    }
  });

export const spawnPointSchema = z.object({ x: z.number().int().min(0) });

export const mapDefSchema = z
  .object({
    id: z.string().min(1).regex(/^[a-z][a-z0-9_]*$/, 'ids are lower_snake_case'),
    name: z.string().min(1),
    width: positiveInt,
    height: positiveInt,
    gravity: z.number().finite().positive(),
    maxWind: z.number().finite().min(0).max(10),
    terrainRLE: rleTerrainSchema,
    spawnPoints: z.array(spawnPointSchema).min(8),
    theme: z.string().min(1),
    description: z.string().min(1),
  })
  .superRefine((m, ctx) => {
    if (m.terrainRLE.width !== m.width || m.terrainRLE.height !== m.height) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['terrainRLE'],
        message: 'terrainRLE dimensions must match the map dimensions',
      });
    }
    for (let i = 0; i < m.spawnPoints.length; i++) {
      if (m.spawnPoints[i].x >= m.width) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['spawnPoints', i, 'x'],
          message: 'spawn point outside map bounds',
        });
      }
    }
  });

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------

export type WeaponDefInput = z.infer<typeof weaponDefSchema>;
export type ChassisDefInput = z.infer<typeof chassisDefSchema>;
export type MapDefInput = z.infer<typeof mapDefSchema>;
export type RleTerrainInput = z.infer<typeof rleTerrainSchema>;
export type UtilityEffectInput = z.infer<typeof utilityEffectSchema>;

// ---------------------------------------------------------------------------
// Drift guards — bidirectional assignability against the canonical sim types.
// These are compile-time only; they erase to nothing at runtime.
// ---------------------------------------------------------------------------

/**
 * Compile error unless `A` is assignable to `B`. Asserting both directions
 * gives mutual assignability without a circular type-parameter constraint.
 */
type AssertAssignable<A extends B, B> = [A, B];

/* eslint-disable @typescript-eslint/no-unused-vars */

// Schema -> sim (a parsed definition is always a valid sim definition).
type _WeaponForward = AssertAssignable<WeaponDefInput, WeaponDef>;
type _ChassisForward = AssertAssignable<ChassisDefInput, ChassisDef>;
type _MapForward = AssertAssignable<MapDefInput, MapDef>;
type _RleForward = AssertAssignable<RleTerrainInput, RleTerrain>;
type _UtilityForward = AssertAssignable<UtilityEffectInput, UtilityEffect>;
type _MaterialForward = AssertAssignable<z.infer<typeof materialSchema>, Material>;

// Sim -> schema (the schema never omits or narrows a canonical field).
type _WeaponBack = AssertAssignable<WeaponDef, WeaponDefInput>;
type _ChassisBack = AssertAssignable<ChassisDef, ChassisDefInput>;
type _MapBack = AssertAssignable<MapDef, MapDefInput>;
type _RleBack = AssertAssignable<RleTerrain, RleTerrainInput>;
type _UtilityBack = AssertAssignable<UtilityEffect, UtilityEffectInput>;
type _MaterialBack = AssertAssignable<Material, z.infer<typeof materialSchema>>;

/* eslint-enable @typescript-eslint/no-unused-vars */
