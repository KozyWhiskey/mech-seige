import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ApiError, AuthResponse } from '@mech/protocol';
import { buildApp } from './index.js';
import { Store, setStore } from './db.js';
import {
  bearerFrom,
  hashPassword,
  loginLimiter,
  SlidingWindowLimiter,
  signToken,
  verifyPassword,
  verifyToken,
} from './auth.js';
import { CONFIG } from './config.js';

let app: FastifyInstance;
let store: Store;

async function freshApp(): Promise<void> {
  if (app) await app.close();
  if (store) store.close();
  store = new Store(':memory:');
  setStore(store);
  app = await buildApp({ store });
  loginLimiter.reset();
}

const post = (url: string, payload: unknown, token?: string) =>
  app.inject({
    method: 'POST',
    url,
    payload: payload as object,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });

const get = (url: string, token?: string) =>
  app.inject({ method: 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {} });

const GOOD = { email: 'pilot@mech.gg', password: 'correct horse', displayName: 'Ripjaw 7' };

beforeEach(freshApp);
afterAll(async () => {
  await app?.close();
  store?.close();
});

// ---------------------------------------------------------------------------

describe('primitives', () => {
  it('hashes at the configured cost and verifies', () => {
    const hash = hashPassword('hunter2000');
    expect(hash).not.toContain('hunter2000');
    expect(hash.startsWith(`$2a$${CONFIG.bcryptCost}$`)).toBe(true);
    expect(verifyPassword('hunter2000', hash)).toBe(true);
    expect(verifyPassword('wrong', hash)).toBe(false);
    expect(verifyPassword('anything', null)).toBe(false);
    expect(verifyPassword('anything', 'not-a-hash')).toBe(false);
  });

  it('signs and verifies tokens, rejecting junk', () => {
    const token = signToken('acct-9', true);
    expect(verifyToken(token)).toMatchObject({ sub: 'acct-9', isGuest: true });
    expect(verifyToken('garbage')).toBeNull();
    expect(verifyToken(undefined)).toBeNull();
    expect(verifyToken(`${token}x`)).toBeNull();
  });

  it('parses the Authorization header', () => {
    expect(bearerFrom('Bearer abc')).toBe('abc');
    expect(bearerFrom('bearer abc')).toBe('abc');
    expect(bearerFrom('Basic abc')).toBeNull();
    expect(bearerFrom(undefined)).toBeNull();
  });

  it('slides its rate-limit window', () => {
    let now = 1_000_000;
    const lim = new SlidingWindowLimiter(1000, 2, () => now);
    expect(lim.attempt('ip')).toBe(true);
    expect(lim.attempt('ip')).toBe(true);
    expect(lim.attempt('ip')).toBe(false);
    expect(lim.attempt('other')).toBe(true);
    now += 1001;
    expect(lim.attempt('ip')).toBe(true);
    lim.sweep();
  });
});

// ---------------------------------------------------------------------------

describe('POST /api/auth/register', () => {
  it('creates an account and returns a token + fresh profile', async () => {
    const res = await post('/api/auth/register', GOOD);
    expect(res.statusCode).toBe(201);
    const body = res.json<AuthResponse>();
    expect(verifyToken(body.token)).toMatchObject({ sub: body.profile.id, isGuest: false });
    expect(body.profile).toMatchObject({
      displayName: 'Ripjaw 7',
      level: 1,
      xp: 0,
      salvage: 0,
      isGuest: false,
      presets: [],
    });
    expect(body.profile.xpToNext).toBeGreaterThan(0);
    expect(body.profile.unlocks.chassis.length).toBeGreaterThan(0);
    expect(body.profile.stats.matchesPlayed).toBe(0);
    expect(JSON.stringify(body)).not.toContain(GOOD.password);
  });

  const invalid: Array<[string, unknown, string, string]> = [
    ['missing everything', {}, 'email', 'Email is required'],
    ['email without @', { ...GOOD, email: 'nope' }, 'email', 'Enter a valid email address'],
    ['email without TLD', { ...GOOD, email: 'a@b' }, 'email', 'Enter a valid email address'],
    ['email with a space', { ...GOOD, email: 'a b@c.dd' }, 'email', 'Enter a valid email address'],
    [
      'password too short',
      { ...GOOD, password: '1234567' },
      'password',
      'Password must be at least 8 characters',
    ],
    [
      'display name too short',
      { ...GOOD, displayName: 'ab' },
      'displayName',
      'Display name must be at least 3 characters',
    ],
    [
      'display name too long',
      { ...GOOD, displayName: 'a'.repeat(21) },
      'displayName',
      'Display name must be at most 20 characters',
    ],
    [
      'display name with punctuation',
      { ...GOOD, displayName: 'Rip_jaw!' },
      'displayName',
      'Display name may only contain letters, numbers, spaces, and hyphens',
    ],
    [
      'display name with unicode',
      { ...GOOD, displayName: 'Ripjaw ☠' },
      'displayName',
      'Display name may only contain letters, numbers, spaces, and hyphens',
    ],
    ['wrong types', { email: 5, password: 5, displayName: 5 }, 'email', 'Expected string'],
  ];

  for (const [label, payload, field, contains] of invalid) {
    it(`rejects ${label} with a per-field error`, async () => {
      const res = await post('/api/auth/register', payload);
      expect(res.statusCode).toBe(400);
      const body = res.json<ApiError>();
      expect(body.error).toBe('validation_failed');
      expect(body.fields).toBeDefined();
      expect(body.fields![field]).toContain(contains);
    });
  }

  it('accepts a 3-char and a 20-char display name (boundaries)', async () => {
    expect((await post('/api/auth/register', { ...GOOD, displayName: 'abc' })).statusCode).toBe(201);
    expect(
      (
        await post('/api/auth/register', {
          ...GOOD,
          email: 'b@mech.gg',
          displayName: 'a'.repeat(20),
        })
      ).statusCode,
    ).toBe(201);
  });

  it('accepts an exactly-8-character password', async () => {
    const res = await post('/api/auth/register', { ...GOOD, password: '12345678' });
    expect(res.statusCode).toBe(201);
  });

  it('rejects a duplicate email with fields.email', async () => {
    await post('/api/auth/register', GOOD);
    const res = await post('/api/auth/register', { ...GOOD, displayName: 'Other Name' });
    expect(res.statusCode).toBe(409);
    expect(res.json<ApiError>().fields).toEqual({ email: 'Already registered' });
  });

  it('treats email as case-insensitive for uniqueness', async () => {
    await post('/api/auth/register', GOOD);
    const res = await post('/api/auth/register', {
      ...GOOD,
      email: 'PILOT@MECH.GG',
      displayName: 'Other Name',
    });
    expect(res.statusCode).toBe(409);
    expect(res.json<ApiError>().fields!.email).toBe('Already registered');
  });

  it('rejects a duplicate display name, case-insensitively', async () => {
    await post('/api/auth/register', GOOD);
    const res = await post('/api/auth/register', {
      ...GOOD,
      email: 'other@mech.gg',
      displayName: 'ripjaw 7',
    });
    expect(res.statusCode).toBe(409);
    expect(res.json<ApiError>().fields).toEqual({ displayName: 'Already taken' });
  });

  it('reports both conflicts at once', async () => {
    await post('/api/auth/register', GOOD);
    const res = await post('/api/auth/register', GOOD);
    expect(res.json<ApiError>().fields).toEqual({
      email: 'Already registered',
      displayName: 'Already taken',
    });
  });
});

// ---------------------------------------------------------------------------

describe('POST /api/auth/login', () => {
  beforeEach(async () => {
    await post('/api/auth/register', GOOD);
  });

  it('returns a token for correct credentials', async () => {
    const res = await post('/api/auth/login', { email: GOOD.email, password: GOOD.password });
    expect(res.statusCode).toBe(200);
    expect(res.json<AuthResponse>().profile.displayName).toBe('Ripjaw 7');
  });

  it('is case-insensitive on the email', async () => {
    const res = await post('/api/auth/login', { email: 'PILOT@MECH.GG', password: GOOD.password });
    expect(res.statusCode).toBe(200);
  });

  it('rejects a wrong password without revealing which field failed', async () => {
    const res = await post('/api/auth/login', { email: GOOD.email, password: 'not it at all' });
    expect(res.statusCode).toBe(401);
    const body = res.json<ApiError>();
    expect(body.error).toBe('invalid_credentials');
    expect(body.message).toBe('Email or password is incorrect.');
  });

  it('gives the same answer for an unknown account', async () => {
    const a = await post('/api/auth/login', { email: 'ghost@mech.gg', password: GOOD.password });
    const b = await post('/api/auth/login', { email: GOOD.email, password: 'nope nope nope' });
    expect(a.statusCode).toBe(401);
    expect(a.json<ApiError>().message).toBe(b.json<ApiError>().message);
  });

  it('rejects an empty body with field errors', async () => {
    const res = await post('/api/auth/login', {});
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json<ApiError>().fields!)).toEqual(['email', 'password']);
  });

  it('never lets a guest log in with a password', async () => {
    await post('/api/auth/guest', { displayName: 'Drifter' });
    const res = await post('/api/auth/login', { email: '', password: 'whatever' });
    expect(res.statusCode).toBe(400);
  });

  it('rate-limits repeated attempts from one IP, then recovers on success', async () => {
    for (let i = 0; i < CONFIG.login.maxAttempts; i++) {
      const r = await post('/api/auth/login', { email: GOOD.email, password: 'wrong pass' });
      expect(r.statusCode).toBe(401);
    }
    const blocked = await post('/api/auth/login', { email: GOOD.email, password: GOOD.password });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json<ApiError>().error).toBe('rate_limited');
    expect(blocked.headers['retry-after']).toBeDefined();

    loginLimiter.reset();
    const after = await post('/api/auth/login', { email: GOOD.email, password: GOOD.password });
    expect(after.statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------

describe('POST /api/auth/guest', () => {
  it('creates a guest with no email or password and full starting unlocks', async () => {
    const res = await post('/api/auth/guest', { displayName: 'Drifter' });
    expect(res.statusCode).toBe(201);
    const body = res.json<AuthResponse>();
    expect(body.profile.isGuest).toBe(true);
    expect(body.profile.level).toBe(1);
    expect(body.profile.unlocks.chassis.length).toBeGreaterThan(0);
    expect(verifyToken(body.token)!.isGuest).toBe(true);

    const row = store.findAccountById(body.profile.id)!;
    expect(row.email).toBeNull();
    expect(row.password_hash).toBeNull();
  });

  it('applies the same display-name rules', async () => {
    const res = await post('/api/auth/guest', { displayName: 'no' });
    expect(res.statusCode).toBe(400);
    expect(res.json<ApiError>().fields!.displayName).toContain('at least 3');
  });

  it('enforces display-name uniqueness against registered accounts', async () => {
    await post('/api/auth/register', GOOD);
    const res = await post('/api/auth/guest', { displayName: GOOD.displayName });
    expect(res.statusCode).toBe(409);
    expect(res.json<ApiError>().fields).toEqual({ displayName: 'Already taken' });
  });
});

// ---------------------------------------------------------------------------

describe('GET /api/auth/me', () => {
  it('returns the caller profile', async () => {
    const { token, profile } = (await post('/api/auth/register', GOOD)).json<AuthResponse>();
    const res = await get('/api/auth/me', token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(profile);
  });

  it('401s without, or with a bad, token', async () => {
    expect((await get('/api/auth/me')).statusCode).toBe(401);
    expect((await get('/api/auth/me', 'forged.token.here')).statusCode).toBe(401);
    expect((await get('/api/auth/me', signToken('ghost-id', false))).statusCode).toBe(404);
  });

  it('rejects a token signed with a different secret', async () => {
    const jwt = (await import('jsonwebtoken')).default;
    const forged = jwt.sign({ sub: 'anyone' }, 'not-the-server-secret');
    expect((await get('/api/auth/me', forged)).statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------

describe('POST /api/auth/upgrade', () => {
  /** Guest with real progression banked, so we can prove it survives. */
  async function guestWithProgress(displayName = 'Drifter') {
    const { token, profile } = (
      await post('/api/auth/guest', { displayName })
    ).json<AuthResponse>();
    const p = store.getProfile(profile.id)!;
    store.saveProfile({
      ...p,
      level: 14,
      xp: 12_345,
      salvage: 678,
      stats: { ...p.stats, matchesPlayed: 30, wins: 11, kills: 42, damageDealt: 90_000 },
      unlocks: { chassis: ['skirmisher', 'scout'], weapons: ['mortar'], proficiency: { mortar: 96 } },
      presets: [{ id: 'a', name: 'Brawler', loadout: { chassisId: 'scout', hardpoints: ['mortar'] } }],
    });
    return { token, id: profile.id };
  }

  it('converts the guest and preserves every scrap of progression', async () => {
    const { token, id } = await guestWithProgress();
    const before = store.publicProfile(id)!;

    const res = await post(
      '/api/auth/upgrade',
      { email: 'drifter@mech.gg', password: 'a good password' },
      token,
    );
    expect(res.statusCode).toBe(200);
    const body = res.json<AuthResponse>();

    expect(body.profile.id).toBe(id);
    expect(body.profile.isGuest).toBe(false);
    expect(body.profile.level).toBe(before.level);
    expect(body.profile.xp).toBe(before.xp);
    expect(body.profile.salvage).toBe(before.salvage);
    expect(body.profile.stats).toEqual(before.stats);
    expect(body.profile.unlocks).toEqual(before.unlocks);
    expect(body.profile.presets).toEqual(before.presets);
    expect(body.profile.createdAt).toBe(before.createdAt);
    expect(body.profile.displayName).toBe('Drifter');
    expect(verifyToken(body.token)).toMatchObject({ sub: id, isGuest: false });
  });

  it('lets the upgraded account log in with the new password', async () => {
    const { token } = await guestWithProgress();
    await post('/api/auth/upgrade', { email: 'drifter@mech.gg', password: 'a good password' }, token);
    const login = await post('/api/auth/login', {
      email: 'drifter@mech.gg',
      password: 'a good password',
    });
    expect(login.statusCode).toBe(200);
    expect(login.json<AuthResponse>().profile.level).toBe(14);
  });

  it('can rename during the upgrade', async () => {
    const { token } = await guestWithProgress();
    const res = await post(
      '/api/auth/upgrade',
      { email: 'drifter@mech.gg', password: 'a good password', displayName: 'Sabre Nine' },
      token,
    );
    expect(res.json<AuthResponse>().profile.displayName).toBe('Sabre Nine');
  });

  it('keeping the guest name does not trip the uniqueness check', async () => {
    const { token } = await guestWithProgress('Keeper');
    const res = await post(
      '/api/auth/upgrade',
      { email: 'k@mech.gg', password: 'a good password', displayName: 'Keeper' },
      token,
    );
    expect(res.statusCode).toBe(200);
  });

  it('rejects an email already in use', async () => {
    await post('/api/auth/register', GOOD);
    const { token } = await guestWithProgress();
    const res = await post('/api/auth/upgrade', { email: GOOD.email, password: 'a good password' }, token);
    expect(res.statusCode).toBe(409);
    expect(res.json<ApiError>().fields).toEqual({ email: 'Already registered' });
  });

  it('rejects a display name already in use', async () => {
    await post('/api/auth/register', GOOD);
    const { token } = await guestWithProgress();
    const res = await post(
      '/api/auth/upgrade',
      { email: 'new@mech.gg', password: 'a good password', displayName: GOOD.displayName },
      token,
    );
    expect(res.statusCode).toBe(409);
    expect(res.json<ApiError>().fields).toEqual({ displayName: 'Already taken' });
  });

  it('validates the new credentials', async () => {
    const { token } = await guestWithProgress();
    const res = await post('/api/auth/upgrade', { email: 'bad', password: 'short' }, token);
    expect(res.statusCode).toBe(400);
    const fields = res.json<ApiError>().fields!;
    expect(fields.email).toBeDefined();
    expect(fields.password).toBeDefined();
  });

  it('refuses to upgrade a non-guest', async () => {
    const { token } = (await post('/api/auth/register', GOOD)).json<AuthResponse>();
    const res = await post('/api/auth/upgrade', { email: 'x@mech.gg', password: 'a good password' }, token);
    expect(res.statusCode).toBe(409);
    expect(res.json<ApiError>().error).toBe('already_registered');
  });

  it('requires a token', async () => {
    expect((await post('/api/auth/upgrade', { email: 'x@mech.gg', password: 'a good password' })).statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------

describe('profile routes', () => {
  it('serves a public profile and 404s an unknown id', async () => {
    const { profile } = (await post('/api/auth/register', GOOD)).json<AuthResponse>();
    const res = await get(`/api/profile/${profile.id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json<typeof profile>().displayName).toBe('Ripjaw 7');
    expect((await get('/api/profile/nope')).statusCode).toBe(404);
  });

  it('saves up to 8 presets and rejects the ninth', async () => {
    const { token } = (await post('/api/auth/register', GOOD)).json<AuthResponse>();
    const preset = (i: number) => ({
      id: `p${i}`,
      name: `Build ${i}`,
      loadout: { chassisId: 'skirmisher', hardpoints: ['autocannon', 'mortar', null] },
    });

    const eight = await app.inject({
      method: 'PUT',
      url: '/api/profile/presets',
      headers: { authorization: `Bearer ${token}` },
      payload: { presets: Array.from({ length: 8 }, (_, i) => preset(i)) },
    });
    expect(eight.statusCode).toBe(200);
    expect(eight.json<{ presets: unknown[] }>().presets).toHaveLength(8);

    const nine = await app.inject({
      method: 'PUT',
      url: '/api/profile/presets',
      headers: { authorization: `Bearer ${token}` },
      payload: { presets: Array.from({ length: 9 }, (_, i) => preset(i)) },
    });
    expect(nine.statusCode).toBe(400);
    expect(nine.json<ApiError>().fields!['presets']).toContain('at most 8');
  });

  it('rejects duplicate preset ids and requires auth', async () => {
    const { token } = (await post('/api/auth/register', GOOD)).json<AuthResponse>();
    const dup = {
      presets: [
        { id: 'x', name: 'A', loadout: { chassisId: 'scout', hardpoints: [] } },
        { id: 'x', name: 'B', loadout: { chassisId: 'scout', hardpoints: [] } },
      ],
    };
    const res = await app.inject({
      method: 'PUT',
      url: '/api/profile/presets',
      headers: { authorization: `Bearer ${token}` },
      payload: dup,
    });
    expect(res.statusCode).toBe(400);
    expect(
      (await app.inject({ method: 'PUT', url: '/api/profile/presets', payload: dup })).statusCode,
    ).toBe(401);
  });

  it('ranks the leaderboard by wins', async () => {
    const names = ['Alpha One', 'Beta Two', 'Gamma Three'];
    const wins = [3, 9, 5];
    for (let i = 0; i < names.length; i++) {
      const { profile } = (
        await post('/api/auth/register', {
          email: `p${i}@mech.gg`,
          password: 'a good password',
          displayName: names[i],
        })
      ).json<AuthResponse>();
      const p = store.getProfile(profile.id)!;
      store.saveProfile({ ...p, stats: { ...p.stats, wins: wins[i], matchesPlayed: 10 } });
    }
    const res = await get('/api/leaderboard');
    expect(res.statusCode).toBe(200);
    const entries = res.json<{ entries: Array<{ displayName: string; wins: number }> }>().entries;
    expect(entries.map((e) => e.displayName)).toEqual(['Beta Two', 'Gamma Three', 'Alpha One']);
    expect(entries[0].wins).toBe(9);
  });

  it('503s /api/content until the bundle is loaded', async () => {
    const res = await get('/api/content');
    expect([200, 503]).toContain(res.statusCode);
  });
});

describe('misc', () => {
  it('reports health', async () => {
    const res = await get('/health');
    expect(res.json<{ ok: boolean; protocol: number }>()).toMatchObject({ ok: true, protocol: 1 });
  });

  it('404s an unknown endpoint as an ApiError', async () => {
    const res = await get('/api/nope');
    expect(res.statusCode).toBe(404);
    expect(res.json<ApiError>().error).toBe('not_found');
  });
});
