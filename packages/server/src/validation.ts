/**
 * Shared Zod schemas + the ApiError shaping the client's forms expect.
 */
import { z } from 'zod';
import type { ApiError } from '@mech/protocol';

export const emailSchema = z
  .string({ required_error: 'Email is required' })
  .trim()
  .min(1, 'Email is required')
  .max(254, 'Email is too long')
  // Deliberately stricter than RFC 5322: one @, a dotted domain, no spaces.
  .regex(/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/, 'Enter a valid email address');

export const passwordSchema = z
  .string({ required_error: 'Password is required' })
  .min(8, 'Password must be at least 8 characters')
  .max(200, 'Password must be at most 200 characters');

export const displayNameSchema = z
  .string({ required_error: 'Display name is required' })
  .trim()
  .min(3, 'Display name must be at least 3 characters')
  .max(20, 'Display name must be at most 20 characters')
  .regex(/^[A-Za-z0-9 -]+$/, 'Display name may only contain letters, numbers, spaces, and hyphens');

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
});

export const loginSchema = z.object({
  email: z.string({ required_error: 'Email is required' }).trim().min(1, 'Email is required'),
  password: z.string({ required_error: 'Password is required' }).min(1, 'Password is required'),
});

export const guestSchema = z.object({
  displayName: displayNameSchema,
});

export const upgradeSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  /** Optional: keep the guest's name by omitting this. */
  displayName: displayNameSchema.optional(),
});

export const loadoutSchema = z.object({
  chassisId: z.string().min(1),
  hardpoints: z.array(z.string().min(1).nullable()).max(12),
});

export const presetSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1, 'Preset name is required').max(30),
  loadout: loadoutSchema,
});

export const presetsSchema = z.object({
  presets: z.array(presetSchema).max(8, 'You may save at most 8 presets'),
});

/** Flattens a ZodError into the `fields` map @mech/protocol's ApiError carries. */
export function fieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_';
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

export function validationError(err: z.ZodError, message = 'Please correct the errors below.'): ApiError {
  return { error: 'validation_failed', message, fields: fieldErrors(err) };
}

export function apiError(
  error: string,
  message: string,
  fields?: Record<string, string>,
): ApiError {
  return fields ? { error, message, fields } : { error, message };
}
