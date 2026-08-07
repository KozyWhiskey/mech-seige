/**
 * Mech Siege authoritative server: Fastify (HTTP) + ws (match traffic) on 8080.
 */
import { pathToFileURL } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { PROTOCOL_VERSION } from '@mech/protocol';
import { CONFIG, IS_DEV_SECRET } from './config.js';
import { getStore, setStore, Store } from './db.js';
import { authRoutes } from './routes/auth.js';
import { profileRoutes } from './routes/profile.js';
import { attachWebSocketServer, createWsDeps, type WsDeps } from './ws.js';
import { initSim } from './simBridge.js';

export interface BuiltServer {
  app: FastifyInstance;
  deps: WsDeps;
}

/** Builds the HTTP app. Exported so tests can drive it via `app.inject`. */
export async function buildApp(opts: { store?: Store } = {}): Promise<FastifyInstance> {
  if (opts.store) setStore(opts.store);
  else getStore();

  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : { level: process.env.LOG_LEVEL ?? 'info' },
    bodyLimit: 1024 * 512,
  });

  await app.register(cors, {
    origin: CONFIG.corsOrigin as boolean,
    credentials: true,
  });

  app.get('/health', async () => ({
    ok: true,
    protocol: PROTOCOL_VERSION,
    devSecret: IS_DEV_SECRET,
  }));

  await app.register(authRoutes);
  await app.register(profileRoutes);

  app.setNotFoundHandler(async (_req, reply) =>
    reply.code(404).send({ error: 'not_found', message: 'No such endpoint.' }),
  );

  return app;
}

export async function start(): Promise<BuiltServer> {
  await initSim();
  const app = await buildApp();
  const deps = createWsDeps();

  await app.listen({ port: CONFIG.port, host: CONFIG.host });
  attachWebSocketServer(app.server, deps);
  app.log.info(`Mech Siege server listening on ${CONFIG.host}:${CONFIG.port} (ws at /ws)`);

  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    app.log.info(`${signal} received, shutting down.`);
    deps.matches.disposeAll();
    try {
      await app.close();
      getStore().close();
    } catch (err) {
      app.log.error(err);
    }
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  return { app, deps };
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  start().catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
