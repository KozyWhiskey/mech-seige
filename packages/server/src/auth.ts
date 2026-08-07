/**
 * Password hashing, JWT issue/verify, and the Fastify auth preHandler.
 */
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '@mech/protocol';
import { CONFIG } from './config.js';

export interface TokenClaims {
  /** Account id. */
  sub: string;
  isGuest: boolean;
  iat?: number;
  exp?: number;
}

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, CONFIG.bcryptCost);
}

export function verifyPassword(plain: string, hash: string | null | undefined): boolean {
  if (!hash) return false;
  try {
    return bcrypt.compareSync(plain, hash);
  } catch {
    return false;
  }
}

export function signToken(accountId: string, isGuest: boolean): string {
  return jwt.sign({ sub: accountId, isGuest }, CONFIG.jwtSecret, {
    expiresIn: CONFIG.jwtExpiresIn,
  } as jwt.SignOptions);
}

/** Returns the claims, or null if the token is absent/expired/forged. */
export function verifyToken(token: string | undefined | null): TokenClaims | null {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, CONFIG.jwtSecret);
    if (typeof decoded === 'string' || !decoded || typeof decoded.sub !== 'string') return null;
    return {
      sub: decoded.sub,
      isGuest: Boolean((decoded as Record<string, unknown>).isGuest),
      iat: decoded.iat,
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

export function bearerFrom(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m ? m[1] : null;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: TokenClaims;
  }
}

/** Fastify preHandler. 401s unless a valid bearer token is present. */
export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const claims = verifyToken(bearerFrom(req.headers.authorization));
  if (!claims) {
    const body: ApiError = { error: 'unauthorized', message: 'A valid token is required.' };
    await reply.code(401).send(body);
    return;
  }
  req.auth = claims;
}

// ---------------------------------------------------------------------------
// Login rate limiting — in-memory sliding window, keyed by IP
// ---------------------------------------------------------------------------

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly max: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Records an attempt. Returns false when the caller is over the limit. */
  attempt(key: string): boolean {
    const t = this.now();
    const cutoff = t - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    list.push(t);
    this.hits.set(key, list);
    return list.length <= this.max;
  }

  /** Seconds until the caller's oldest hit falls out of the window. */
  retryAfter(key: string): number {
    const list = this.hits.get(key);
    if (!list || list.length === 0) return 0;
    return Math.max(1, Math.ceil((list[0] + this.windowMs - this.now()) / 1000));
  }

  reset(key?: string): void {
    if (key === undefined) this.hits.clear();
    else this.hits.delete(key);
  }

  /** Drops fully-expired buckets so the map cannot grow without bound. */
  sweep(): void {
    const cutoff = this.now() - this.windowMs;
    for (const [key, list] of this.hits) {
      const kept = list.filter((ts) => ts > cutoff);
      if (kept.length === 0) this.hits.delete(key);
      else this.hits.set(key, kept);
    }
  }
}

export const loginLimiter = new SlidingWindowLimiter(
  CONFIG.login.windowMs,
  CONFIG.login.maxAttempts,
);
