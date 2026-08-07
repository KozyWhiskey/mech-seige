/**
 * Typed fetch wrapper over the Mech Siege REST API.
 *
 * Every request/response body is a type declared in @mech/protocol — this file
 * only owns transport concerns: base URL, the bearer token, JSON encoding, and
 * turning a non-2xx response into a structured `ApiFailure` the UI can render
 * field-by-field. Errors are never swallowed; callers always see the server's
 * own `error` code and `message`.
 */
import type {
  ApiError,
  AuthResponse,
  GuestRequest,
  LoadoutPreset,
  LoginRequest,
  PublicProfile,
  RegisterRequest,
} from '@mech/protocol';
import type { ContentBundle } from '@mech/sim';

const TOKEN_KEY = 'mech.auth.token';

export const API_BASE = (import.meta.env?.VITE_API_BASE as string | undefined) ?? '/api';

export function wsUrl(): string {
  const explicit = import.meta.env?.VITE_WS_URL as string | undefined;
  if (explicit) return explicit;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

// ---------------------------------------------------------------------------
// Token storage
// ---------------------------------------------------------------------------

let memoryToken: string | null = null;

export function getToken(): string | null {
  if (memoryToken !== null) return memoryToken;
  try {
    memoryToken = localStorage.getItem(TOKEN_KEY);
  } catch {
    memoryToken = null;
  }
  return memoryToken;
}

export function setToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private browsing — the in-memory token still carries the session */
  }
}

// ---------------------------------------------------------------------------
// Failure shape
// ---------------------------------------------------------------------------

/** A request that did not succeed. Carries the server's own words. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;

  constructor(status: number, body: Partial<ApiError>) {
    super(body.message || `Request failed (${status})`);
    this.name = 'ApiFailure';
    this.status = status;
    this.code = body.error || (status === 0 ? 'network_unreachable' : `http_${status}`);
    this.fields = body.fields ?? {};
  }

  /** True when the session is gone and the user must sign in again. */
  get isAuthExpired(): boolean {
    return this.status === 401 || this.code === 'token_expired';
  }
}

export function asApiFailure(err: unknown): ApiFailure {
  if (err instanceof ApiFailure) return err;
  return new ApiFailure(0, {
    error: 'network_unreachable',
    message:
      err instanceof Error && err.message
        ? `Can't reach the server. ${err.message}`
        : "Can't reach the server. Check your connection and try again.",
  });
}

// ---------------------------------------------------------------------------
// Core request
// ---------------------------------------------------------------------------

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Skip the Authorization header (register/login/guest). */
  anonymous?: boolean;
  signal?: AbortSignal;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, anonymous = false, signal } = opts;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (!anonymous) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw asApiFailure(err);
  }

  if (res.status === 204) return undefined as T;

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const body = (parsed && typeof parsed === 'object' ? parsed : {}) as Partial<ApiError>;
    if (!body.message) {
      body.message =
        res.status >= 500
          ? 'The server hit an error. Try again in a moment.'
          : text.slice(0, 200) || `Request failed (${res.status}).`;
    }
    throw new ApiFailure(res.status, body);
  }

  return parsed as T;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const api = {
  register(body: RegisterRequest) {
    return request<AuthResponse>('/auth/register', { method: 'POST', body, anonymous: true });
  },

  login(body: LoginRequest) {
    return request<AuthResponse>('/auth/login', { method: 'POST', body, anonymous: true });
  },

  guest(body: GuestRequest) {
    return request<AuthResponse>('/auth/guest', { method: 'POST', body, anonymous: true });
  },

  /** Converts the signed-in guest account into a full account, keeping progress. */
  upgradeGuest(body: RegisterRequest) {
    return request<AuthResponse>('/auth/upgrade', { method: 'POST', body });
  },

  me() {
    // Server only registers GET /api/auth/me (packages/server/src/routes/auth.ts)
    // — there is no /api/profile/me. This 404'd on every session-restore (page
    // reload / auto-login from a stored JWT), surfacing as "No such profile"
    // and looking like the dev server was wiping accounts on restart when it
    // wasn't. Found live while QA-testing the match HUD.
    return request<PublicProfile>('/auth/me');
  },

  savePresets(presets: LoadoutPreset[]) {
    return request<{ presets: LoadoutPreset[] }>('/profile/presets', {
      method: 'PUT',
      body: { presets },
    });
  },

  async leaderboard(board: LeaderboardBoard = 'wins'): Promise<LeaderboardResponse> {
    // The server (GET /api/leaderboard, packages/server/src/routes/profile.ts)
    // returns `{ entries: [{id, displayName, level, wins, kills, matchesPlayed}] }`
    // — one fixed ranking by wins, no board param, no self row, no
    // damage/accuracy (it doesn't track those per-account). This client type
    // used to assume a richer API nothing ever implemented, which crashed the
    // whole app on `data.rows.length` (undefined). Adapt at the boundary
    // instead of building out unimplemented server features.
    const raw = await request<{
      entries: { id: string; displayName: string; level: number; wins: number; kills: number; matchesPlayed: number }[];
    }>(`/leaderboard`);
    const rows: LeaderboardRow[] = raw.entries.map((e, i) => ({
      rank: i + 1,
      profileId: e.id,
      displayName: e.displayName,
      level: e.level,
      wins: e.wins,
      kills: e.kills,
      matchesPlayed: e.matchesPlayed,
      damageDealt: 0,
      accuracy: 0,
    }));
    return {
      board: 'wins',
      updatedAt: new Date().toISOString(),
      rows,
      self: null,
    };
  },
};

export type LeaderboardBoard = 'wins' | 'kills' | 'damage' | 'accuracy' | 'level';

export interface LeaderboardRow {
  rank: number;
  profileId: string;
  displayName: string;
  level: number;
  wins: number;
  kills: number;
  matchesPlayed: number;
  /** Not tracked server-side yet; always 0. */
  damageDealt: number;
  /** Not tracked server-side yet; always 0. */
  accuracy: number;
}

export interface LeaderboardResponse {
  board: LeaderboardBoard;
  updatedAt: string;
  rows: LeaderboardRow[];
  /** The signed-in pilot's own row, even if outside the top N. Server doesn't provide this yet. */
  self: LeaderboardRow | null;
}

// ---------------------------------------------------------------------------
// Content bundle
// ---------------------------------------------------------------------------

/**
 * Loads the chassis/weapon/map definitions.
 *
 * @mech/content is a sibling workspace package being built in parallel, and its
 * export surface isn't pinned by a shared type yet — so we probe the module for
 * the shapes it could reasonably expose, then fall back to `GET /api/content`.
 * Whatever we get is validated as a ContentBundle before it reaches the UI.
 */
export async function loadContent(): Promise<ContentBundle> {
  try {
    const mod = (await import('@mech/content')) as Record<string, unknown>;
    const bundle = await resolveBundle(mod);
    if (bundle) return bundle;
  } catch {
    /* package not built yet — fall through to the server copy */
  }

  const remote = await request<unknown>('/content', { anonymous: true });
  const bundle = toBundle(remote);
  if (!bundle) {
    throw new ApiFailure(0, {
      error: 'content_unavailable',
      message: 'Chassis and weapon data failed to load. Reload to retry.',
    });
  }
  return bundle;
}

async function resolveBundle(mod: Record<string, unknown>): Promise<ContentBundle | null> {
  for (const key of ['loadContent', 'buildContent', 'createContent'] as const) {
    const fn = mod[key];
    if (typeof fn === 'function') {
      const bundle = toBundle(await (fn as () => unknown)());
      if (bundle) return bundle;
    }
  }
  for (const key of ['CONTENT', 'content', 'bundle', 'default'] as const) {
    const bundle = toBundle(mod[key]);
    if (bundle) return bundle;
  }
  return toBundle(mod);
}

function toBundle(value: unknown): ContentBundle | null {
  if (!value || typeof value !== 'object') return null;
  const c = value as Partial<ContentBundle>;
  const ok =
    c.chassis &&
    c.weapons &&
    c.maps &&
    typeof c.chassis === 'object' &&
    typeof c.weapons === 'object' &&
    typeof c.maps === 'object' &&
    Object.keys(c.chassis).length > 0 &&
    Object.keys(c.weapons).length > 0;
  return ok ? (c as ContentBundle) : null;
}
