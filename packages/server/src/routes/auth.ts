/**
 * POST /api/auth/register
 * POST /api/auth/login
 * POST /api/auth/guest
 * GET  /api/auth/me
 * POST /api/auth/upgrade
 */
import type { FastifyInstance } from 'fastify';
import type { AuthResponse } from '@mech/protocol';
import { getStore } from '../db.js';
import {
  hashPassword,
  loginLimiter,
  requireAuth,
  signToken,
  verifyPassword,
} from '../auth.js';
import {
  apiError,
  guestSchema,
  loginSchema,
  registerSchema,
  upgradeSchema,
  validationError,
} from '../validation.js';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const store = getStore();

  // -- register -------------------------------------------------------------
  app.post('/api/auth/register', async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(validationError(parsed.error));

    const { email, password, displayName } = parsed.data;
    const fields: Record<string, string> = {};
    if (store.emailTaken(email)) fields.email = 'Already registered';
    if (store.displayNameTaken(displayName)) fields.displayName = 'Already taken';
    if (Object.keys(fields).length > 0) {
      return reply
        .code(409)
        .send(apiError('conflict', 'Please correct the errors below.', fields));
    }

    const account = store.createAccount({
      email,
      passwordHash: hashPassword(password),
      displayName,
      isGuest: false,
    });
    const body: AuthResponse = {
      token: signToken(account.id, false),
      profile: store.publicProfile(account.id)!,
    };
    return reply.code(201).send(body);
  });

  // -- login ----------------------------------------------------------------
  app.post('/api/auth/login', async (req, reply) => {
    const ip = req.ip || 'unknown';
    if (!loginLimiter.attempt(ip)) {
      const retry = loginLimiter.retryAfter(ip);
      return reply
        .code(429)
        .header('retry-after', String(retry))
        .send(
          apiError(
            'rate_limited',
            `Too many login attempts. Try again in ${retry} second${retry === 1 ? '' : 's'}.`,
          ),
        );
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(validationError(parsed.error));

    const { email, password } = parsed.data;
    const account = store.findAccountByEmail(email);
    // Uniform response: never reveal whether the address exists.
    if (!account || account.is_guest === 1 || !verifyPassword(password, account.password_hash)) {
      return reply.code(401).send(
        apiError('invalid_credentials', 'Email or password is incorrect.', {
          password: 'Email or password is incorrect',
        }),
      );
    }

    loginLimiter.reset(ip);
    const body: AuthResponse = {
      token: signToken(account.id, false),
      profile: store.publicProfile(account.id)!,
    };
    return reply.send(body);
  });

  // -- guest ----------------------------------------------------------------
  app.post('/api/auth/guest', async (req, reply) => {
    const parsed = guestSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(validationError(parsed.error));

    const { displayName } = parsed.data;
    if (store.displayNameTaken(displayName)) {
      return reply
        .code(409)
        .send(apiError('conflict', 'Please correct the errors below.', { displayName: 'Already taken' }));
    }

    const account = store.createAccount({
      email: null,
      passwordHash: null,
      displayName,
      isGuest: true,
    });
    const body: AuthResponse = {
      token: signToken(account.id, true),
      profile: store.publicProfile(account.id)!,
    };
    return reply.code(201).send(body);
  });

  // -- me -------------------------------------------------------------------
  app.get('/api/auth/me', { preHandler: requireAuth }, async (req, reply) => {
    const profile = store.publicProfile(req.auth!.sub);
    if (!profile) {
      return reply.code(404).send(apiError('not_found', 'Account no longer exists.'));
    }
    return reply.send(profile);
  });

  // -- upgrade (guest -> full account, progression preserved) ---------------
  app.post('/api/auth/upgrade', { preHandler: requireAuth }, async (req, reply) => {
    const account = store.findAccountById(req.auth!.sub);
    if (!account) return reply.code(404).send(apiError('not_found', 'Account no longer exists.'));
    if (account.is_guest !== 1) {
      return reply
        .code(409)
        .send(apiError('already_registered', 'This account is already a full account.'));
    }

    const parsed = upgradeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(validationError(parsed.error));

    const { email, password } = parsed.data;
    const displayName = parsed.data.displayName ?? account.display_name;

    const fields: Record<string, string> = {};
    if (store.emailTaken(email)) fields.email = 'Already registered';
    if (store.displayNameTaken(displayName, account.id)) fields.displayName = 'Already taken';
    if (Object.keys(fields).length > 0) {
      return reply
        .code(409)
        .send(apiError('conflict', 'Please correct the errors below.', fields));
    }

    // Only the accounts row changes; the profiles row (level, xp, salvage,
    // stats, unlocks, presets) is untouched, so progression carries over.
    const upgraded = store.upgradeGuest(account.id, email, hashPassword(password), displayName);
    const body: AuthResponse = {
      token: signToken(upgraded.id, false),
      profile: store.publicProfile(upgraded.id)!,
    };
    return reply.send(body);
  });
}
