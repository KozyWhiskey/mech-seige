/**
 * Persistence layer. SQLite via better-sqlite3, created and migrated on boot.
 *
 * A tiny driver shim is used so the store also runs on Node 22's built-in
 * `node:sqlite` when better-sqlite3's native binding has not been compiled
 * (common on a fresh Windows checkout without build tools). The two APIs are
 * close enough that the shim is ~20 lines, and it keeps the test suite green
 * regardless of which one is present.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { CareerStats, LoadoutPreset, PublicProfile, Unlocks } from '@mech/protocol';
import { CONFIG } from './config.js';
import { STARTING_UNLOCKS, xpForLevel } from './progression.js';

const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface Statement {
  run(...params: unknown[]): RunResult;
  get<T = unknown>(...params: unknown[]): T | undefined;
  all<T = unknown>(...params: unknown[]): T[];
}

export interface SqliteDriver {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}

function openDriver(file: string): SqliteDriver {
  try {
    const BetterSqlite3 = require('better-sqlite3') as new (f: string) => {
      exec(sql: string): void;
      prepare(sql: string): Statement;
      close(): void;
      pragma(p: string): unknown;
    };
    const db = new BetterSqlite3(file);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    return db;
  } catch (err) {
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (f: string) => {
        exec(sql: string): void;
        prepare(sql: string): {
          run(...p: unknown[]): RunResult;
          get(...p: unknown[]): unknown;
          all(...p: unknown[]): unknown[];
        };
        close(): void;
      };
    };
    // eslint-disable-next-line no-console
    console.warn(
      `[db] better-sqlite3 unavailable (${(err as Error).message.split('\n')[0]}); ` +
        'falling back to node:sqlite.',
    );
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    return {
      exec: (sql) => db.exec(sql),
      close: () => db.close(),
      prepare: (sql) => {
        const st = db.prepare(sql);
        return {
          run: (...p) => st.run(...p),
          get: <T,>(...p: unknown[]) => st.get(...p) as T | undefined,
          all: <T,>(...p: unknown[]) => st.all(...p) as T[],
        };
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Migrations
// ---------------------------------------------------------------------------

interface Migration {
  id: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    id: '0001_init',
    sql: `
      CREATE TABLE accounts (
        id            TEXT PRIMARY KEY,
        email         TEXT UNIQUE,
        password_hash TEXT,
        display_name  TEXT NOT NULL,
        is_guest      INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT NOT NULL
      );
      CREATE UNIQUE INDEX idx_accounts_display_name
        ON accounts (lower(display_name));

      CREATE TABLE profiles (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        level      INTEGER NOT NULL DEFAULT 1,
        xp         INTEGER NOT NULL DEFAULT 0,
        salvage    INTEGER NOT NULL DEFAULT 0,
        stats      TEXT NOT NULL DEFAULT '{}',
        unlocks    TEXT NOT NULL DEFAULT '{}',
        presets    TEXT NOT NULL DEFAULT '[]'
      );

      CREATE TABLE matches (
        id          TEXT PRIMARY KEY,
        config      TEXT NOT NULL,
        command_log TEXT NOT NULL DEFAULT '[]',
        result      TEXT,
        created_at  TEXT NOT NULL
      );
      CREATE INDEX idx_matches_created_at ON matches (created_at DESC);
    `,
  },
];

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export interface AccountRow {
  id: string;
  email: string | null;
  password_hash: string | null;
  display_name: string;
  is_guest: number;
  created_at: string;
}

interface ProfileRow {
  account_id: string;
  level: number;
  xp: number;
  salvage: number;
  stats: string;
  unlocks: string;
  presets: string;
}

export interface ProfileRecord {
  accountId: string;
  level: number;
  xp: number;
  salvage: number;
  stats: CareerStats;
  unlocks: Unlocks;
  presets: LoadoutPreset[];
}

export const EMPTY_CAREER_STATS: CareerStats = {
  matchesPlayed: 0,
  wins: 0,
  kills: 0,
  deaths: 0,
  damageDealt: 0,
  shotsFired: 0,
  directHits: 0,
};

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export class Store {
  readonly driver: SqliteDriver;

  constructor(file: string = CONFIG.dbPath) {
    if (file !== ':memory:') {
      const abs = resolve(file);
      mkdirSync(dirname(abs), { recursive: true });
      this.driver = openDriver(abs);
    } else {
      this.driver = openDriver(file);
    }
    this.migrate();
  }

  private migrate(): void {
    this.driver.exec(
      'CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)',
    );
    const applied = new Set(
      this.driver
        .prepare('SELECT id FROM schema_migrations')
        .all<{ id: string }>()
        .map((r) => r.id),
    );
    for (const m of MIGRATIONS) {
      if (applied.has(m.id)) continue;
      this.driver.exec('BEGIN');
      try {
        this.driver.exec(m.sql);
        this.driver
          .prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)')
          .run(m.id, new Date().toISOString());
        this.driver.exec('COMMIT');
      } catch (err) {
        this.driver.exec('ROLLBACK');
        throw err;
      }
    }
  }

  close(): void {
    this.driver.close();
  }

  // -- accounts -------------------------------------------------------------

  findAccountById(id: string): AccountRow | undefined {
    return this.driver.prepare('SELECT * FROM accounts WHERE id = ?').get<AccountRow>(id);
  }

  findAccountByEmail(email: string): AccountRow | undefined {
    return this.driver
      .prepare('SELECT * FROM accounts WHERE email = ?')
      .get<AccountRow>(email.toLowerCase());
  }

  displayNameTaken(displayName: string, exceptId?: string): boolean {
    const row = this.driver
      .prepare('SELECT id FROM accounts WHERE lower(display_name) = ?')
      .get<{ id: string }>(displayName.toLowerCase());
    if (!row) return false;
    return row.id !== exceptId;
  }

  emailTaken(email: string): boolean {
    return this.findAccountByEmail(email) !== undefined;
  }

  /**
   * Creates an account + its empty profile. `email`/`passwordHash` are null for guests.
   */
  createAccount(input: {
    email: string | null;
    passwordHash: string | null;
    displayName: string;
    isGuest: boolean;
  }): AccountRow {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.driver
      .prepare(
        'INSERT INTO accounts (id, email, password_hash, display_name, is_guest, created_at) VALUES (?,?,?,?,?,?)',
      )
      .run(
        id,
        input.email === null ? null : input.email.toLowerCase(),
        input.passwordHash,
        input.displayName,
        input.isGuest ? 1 : 0,
        createdAt,
      );
    this.driver
      .prepare(
        'INSERT INTO profiles (account_id, level, xp, salvage, stats, unlocks, presets) VALUES (?,?,?,?,?,?,?)',
      )
      .run(
        id,
        1,
        0,
        0,
        JSON.stringify(EMPTY_CAREER_STATS),
        JSON.stringify(STARTING_UNLOCKS()),
        '[]',
      );
    return this.findAccountById(id)!;
  }

  /**
   * Converts a guest account into a full one. Progression rows are untouched,
   * so level/xp/salvage/stats/unlocks/presets all carry over verbatim.
   */
  upgradeGuest(id: string, email: string, passwordHash: string, displayName: string): AccountRow {
    this.driver
      .prepare(
        'UPDATE accounts SET email = ?, password_hash = ?, display_name = ?, is_guest = 0 WHERE id = ?',
      )
      .run(email.toLowerCase(), passwordHash, displayName, id);
    return this.findAccountById(id)!;
  }

  // -- profiles -------------------------------------------------------------

  getProfile(accountId: string): ProfileRecord | undefined {
    const row = this.driver
      .prepare('SELECT * FROM profiles WHERE account_id = ?')
      .get<ProfileRow>(accountId);
    if (!row) return undefined;
    return {
      accountId: row.account_id,
      level: row.level,
      xp: row.xp,
      salvage: row.salvage,
      stats: { ...EMPTY_CAREER_STATS, ...(JSON.parse(row.stats) as Partial<CareerStats>) },
      unlocks: JSON.parse(row.unlocks) as Unlocks,
      presets: JSON.parse(row.presets) as LoadoutPreset[],
    };
  }

  saveProfile(p: ProfileRecord): void {
    this.driver
      .prepare(
        'UPDATE profiles SET level=?, xp=?, salvage=?, stats=?, unlocks=?, presets=? WHERE account_id=?',
      )
      .run(
        p.level,
        p.xp,
        p.salvage,
        JSON.stringify(p.stats),
        JSON.stringify(p.unlocks),
        JSON.stringify(p.presets),
        p.accountId,
      );
  }

  setPresets(accountId: string, presets: LoadoutPreset[]): void {
    this.driver
      .prepare('UPDATE profiles SET presets = ? WHERE account_id = ?')
      .run(JSON.stringify(presets), accountId);
  }

  /** Assembles the wire-shape profile from the account + progression rows. */
  publicProfile(accountId: string): PublicProfile | undefined {
    const acct = this.findAccountById(accountId);
    const prof = this.getProfile(accountId);
    if (!acct || !prof) return undefined;
    return {
      id: acct.id,
      displayName: acct.display_name,
      level: prof.level,
      xp: prof.xp,
      xpToNext: Math.max(0, xpForLevel(prof.level + 1) - prof.xp),
      salvage: prof.salvage,
      isGuest: acct.is_guest === 1,
      stats: prof.stats,
      unlocks: prof.unlocks,
      presets: prof.presets,
      createdAt: acct.created_at,
    };
  }

  leaderboard(limit = 50): Array<{
    id: string;
    displayName: string;
    level: number;
    wins: number;
    kills: number;
    matchesPlayed: number;
  }> {
    return this.driver
      .prepare(
        `SELECT a.id AS id,
                a.display_name AS displayName,
                p.level AS level,
                COALESCE(json_extract(p.stats, '$.wins'), 0) AS wins,
                COALESCE(json_extract(p.stats, '$.kills'), 0) AS kills,
                COALESCE(json_extract(p.stats, '$.matchesPlayed'), 0) AS matchesPlayed
         FROM profiles p JOIN accounts a ON a.id = p.account_id
         ORDER BY wins DESC, kills DESC, level DESC
         LIMIT ?`,
      )
      .all(limit) as Array<{
      id: string;
      displayName: string;
      level: number;
      wins: number;
      kills: number;
      matchesPlayed: number;
    }>;
  }

  // -- matches (replays) ----------------------------------------------------

  createMatchRecord(id: string, config: unknown): void {
    this.driver
      .prepare('INSERT INTO matches (id, config, command_log, result, created_at) VALUES (?,?,?,?,?)')
      .run(id, JSON.stringify(config), '[]', null, new Date().toISOString());
  }

  /** Appends one command to the replay log. Cheap enough at turn cadence. */
  appendCommand(matchId: string, command: unknown): void {
    this.driver
      .prepare(
        `UPDATE matches
         SET command_log = json_insert(command_log, '$[#]', json(?))
         WHERE id = ?`,
      )
      .run(JSON.stringify(command), matchId);
  }

  finishMatch(matchId: string, result: unknown): void {
    this.driver
      .prepare('UPDATE matches SET result = ? WHERE id = ?')
      .run(JSON.stringify(result), matchId);
  }

  getMatchRecord(matchId: string):
    | { id: string; config: unknown; commandLog: unknown[]; result: unknown; createdAt: string }
    | undefined {
    const row = this.driver
      .prepare('SELECT * FROM matches WHERE id = ?')
      .get<{ id: string; config: string; command_log: string; result: string | null; created_at: string }>(
        matchId,
      );
    if (!row) return undefined;
    return {
      id: row.id,
      config: JSON.parse(row.config),
      commandLog: JSON.parse(row.command_log) as unknown[],
      result: row.result ? JSON.parse(row.result) : null,
      createdAt: row.created_at,
    };
  }
}

let singleton: Store | null = null;

export function getStore(): Store {
  if (!singleton) singleton = new Store(CONFIG.dbPath);
  return singleton;
}

export function setStore(s: Store): void {
  singleton = s;
}
