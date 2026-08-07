/**
 * Server configuration, resolved once from the environment at import time.
 */

const DEV_JWT_SECRET = 'mech-siege-dev-secret-do-not-use-in-production';

function resolveJwtSecret(): string {
  const fromEnv = process.env.JWT_SECRET;
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  // eslint-disable-next-line no-console
  console.warn(
    '\n' +
      '################################################################\n' +
      '#  WARNING: JWT_SECRET is not set. Falling back to the shared  #\n' +
      '#  development constant. Tokens signed by this process are     #\n' +
      '#  forgeable by anyone with the source. DO NOT SHIP THIS.      #\n' +
      '################################################################\n',
  );
  return DEV_JWT_SECRET;
}

export const CONFIG = {
  port: Number(process.env.PORT ?? 8080),
  host: process.env.HOST ?? '0.0.0.0',
  jwtSecret: resolveJwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '30d',
  dbPath: process.env.DB_PATH ?? 'data/mech.db',
  corsOrigin: process.env.CORS_ORIGIN ?? true,
  /** Grace period before AI takes over a disconnected mech. */
  disconnectGraceMs: Number(process.env.DISCONNECT_GRACE_MS ?? 45_000),
  /** WebSocket heartbeat interval. */
  heartbeatMs: Number(process.env.HEARTBEAT_MS ?? 15_000),
  bcryptCost: 10,
  login: {
    /** Sliding-window rate limit for login attempts, per IP. */
    windowMs: 60_000,
    maxAttempts: 10,
  },
} as const;

export const IS_DEV_SECRET = CONFIG.jwtSecret === DEV_JWT_SECRET;
