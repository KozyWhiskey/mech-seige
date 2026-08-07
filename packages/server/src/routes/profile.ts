/**
 * GET /api/profile/:id
 * PUT /api/profile/presets
 * GET /api/content
 * GET /api/leaderboard
 */
import type { FastifyInstance } from 'fastify';
import type { LoadoutPreset, PublicProfile } from '@mech/protocol';
import { getStore } from '../db.js';
import { requireAuth } from '../auth.js';
import { apiError, presetsSchema, validationError } from '../validation.js';
import { assertLoadoutLegal } from '../loadoutGuard.js';
import { getContent } from '../simBridge.js';

export const MAX_PRESETS = 8;

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  const store = getStore();

  // -- public profile -------------------------------------------------------
  app.get<{ Params: { id: string } }>('/api/profile/:id', async (req, reply) => {
    const profile = store.publicProfile(req.params.id);
    if (!profile) return reply.code(404).send(apiError('not_found', 'No such profile.'));
    return reply.send(profile satisfies PublicProfile);
  });

  // -- presets --------------------------------------------------------------
  app.put('/api/profile/presets', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = presetsSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(validationError(parsed.error));

    const presets = parsed.data.presets as LoadoutPreset[];
    if (presets.length > MAX_PRESETS) {
      return reply.code(400).send(
        apiError('validation_failed', 'Please correct the errors below.', {
          presets: `You may save at most ${MAX_PRESETS} presets`,
        }),
      );
    }

    const seen = new Set<string>();
    for (const p of presets) {
      if (seen.has(p.id)) {
        return reply.code(400).send(
          apiError('validation_failed', 'Please correct the errors below.', {
            presets: 'Preset ids must be unique',
          }),
        );
      }
      seen.add(p.id);
    }

    const accountId = req.auth!.sub;
    const profile = store.getProfile(accountId);
    if (!profile) {
      return reply.code(404).send(apiError('not_found', 'Account no longer exists.'));
    }
    for (const p of presets) {
      const legal = assertLoadoutLegal(p.loadout, profile.unlocks);
      if (!legal.ok) {
        return reply.code(400).send(
          apiError('validation_failed', legal.message, { presets: legal.message }),
        );
      }
    }
    store.setPresets(accountId, presets);
    return reply.send(store.publicProfile(accountId)!);
  });

  // -- content bundle -------------------------------------------------------
  app.get('/api/content', async (_req, reply) => {
    try {
      return reply.header('cache-control', 'public, max-age=60').send(getContent());
    } catch {
      return reply
        .code(503)
        .send(apiError('content_unavailable', 'Content bundle is not loaded yet.'));
    }
  });

  // -- leaderboard ----------------------------------------------------------
  app.get('/api/leaderboard', async (_req, reply) => {
    return reply.send({ entries: store.leaderboard(50) });
  });
}
