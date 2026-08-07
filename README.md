# Mech Siege

A turn-based, physics-driven artillery combat game. Pilot a customizable mech, commit to a
loadout before the drop, then trade shots round-robin across fully destructible terrain
against up to 7 other mechs — human or AI.

Think **ShellShock Live**, rebuilt around a mech fantasy: chassis weight classes, hardpoint
loadouts, heat management, and component-level damage instead of a single health bar.

## Status

Playable local slice: guest or email signup → onboarding → hangar / loadout → quick match vs
AI → live PixiJS match (terrain, aim arc, fire, AI turns). Persistence is SQLite on the
server; no separate database process is required.

## Documents

| Doc | What it covers |
| --- | --- |
| [Game Design](docs/GDD.md) | Pillars, core loop, combat systems, loadouts, modes, progression, AI |
| [Architecture](docs/ARCHITECTURE.md) | Monorepo layout, deterministic sim, netcode, server, content pipeline |
| [Roadmap](docs/ROADMAP.md) | Milestones M0–M7, scope guardrails, risk register |
| [Build state](docs/BUILD-STATE.md) | Verified integration notes, known bugs, calibration history |

## Stack

- **Language:** TypeScript end to end (Node **≥ 22**)
- **Package manager:** **pnpm** `10.33.3` (see `packageManager` in root `package.json`)
- **Client:** Vite + React + PixiJS (WebGL 2D) on port **5173**
- **Server:** Node + Fastify (HTTP) + `ws` (WebSocket) on port **8080**
- **Persistence:** SQLite (`better-sqlite3`, with `node:sqlite` fallback) — file at
  `packages/server/data/mech.db` by default. Postgres remains the long-term target in the
  architecture docs; it is **not** needed for local play.
- **Simulation:** custom, pure, fixed-point deterministic — no third-party physics engine

## How to run locally

You need **two processes**: API/WS server **and** Vite client. The client alone cannot start
matches — Vite proxies `/api` and `/ws` to `localhost:8080`.

### 1. Install

```bash
# from repo root (C:\Coding\mech-seige on Windows)
pnpm install
```

`better-sqlite3` is listed under `pnpm.onlyBuiltDependencies` so its native binding builds on
install. If that fails on Windows, the server still boots via Node’s built-in `node:sqlite`
fallback (you’ll see a console warning). Do **not** remove `onlyBuiltDependencies`.

### 2. Start both servers

**Terminal A — server (required):**

```bash
pnpm dev:server
# same as: pnpm --filter @mech/server dev
```

Wait until you see something like:

```text
Mech Siege server listening on 0.0.0.0:8080 (ws at /ws)
```

A `JWT_SECRET is not set` warning is **normal in local dev**. Tokens use a shared
development secret. Set `JWT_SECRET` only when you care about production-like signing.

**Terminal B — client:**

```bash
pnpm dev
# same as: pnpm --filter @mech/client dev
```

Open **http://localhost:5173/**

Optional Claude/Cursor launch config: `.claude/launch.json` starts the same two commands on
ports 8080 and 5173.

### 3. Smoke-check

| Check | URL / action |
| --- | --- |
| Client UI | http://localhost:5173/ |
| API health | http://localhost:8080/health → `{ "ok": true, ... }` |
| Auth | Guest (“Play as guest”) or Sign up / Log in on the auth screen |
| Match | Hangar → Play → deploy into a vs-AI match |

### Environment variables (server)

All optional for local play. Set them in the shell before `pnpm dev:server`, or via your
editor’s run config.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | HTTP + WS listen port |
| `HOST` | `0.0.0.0` | Bind address |
| `JWT_SECRET` | shared dev constant | Auth token signing key |
| `JWT_EXPIRES_IN` | `30d` | Token lifetime |
| `DB_PATH` | `data/mech.db` | SQLite path **relative to `packages/server` cwd** when using `pnpm --filter @mech/server` |
| `CORS_ORIGIN` | allow all (`true`) | CORS origin |
| `LOG_LEVEL` | `info` | Pino log level |

Client overrides (rarely needed — Vite proxy is enough):

| Variable | Default | Meaning |
| --- | --- | --- |
| `VITE_API_BASE` | `/api` | REST base path |
| `VITE_WS_URL` | derived from page host | WebSocket URL |

### Useful root scripts

```bash
pnpm typecheck   # tsc project references across packages
pnpm test        # vitest run (note: AI balance suite can take several minutes)
pnpm build       # build all packages under packages/
```

## Common startup pitfalls

1. **Only the Vite client is running** — auth/match calls fail or hang. Always start
   `pnpm dev:server` first (or alongside). Confirm `/health` on 8080.
2. **Port already in use** — something else on 8080 or 5173. Stop the other process or set
   `PORT` / change Vite’s `server.port` in `packages/client/vite.config.ts`.
3. **“No such profile” after editing code** — `tsx watch` restarts the server when workspace
   packages change. A browser reload during that brief window can look like a missing profile.
   Wait for “listening on …8080” and refresh again; accounts in `data/mech.db` are not wiped.
4. **Hitting port 8080 in the browser for the UI** — the API root returns 404. Use
   **5173** for the game; 8080 is HTTP API + `/ws` only.
5. **Fresh clone on Windows without native build tools** — install may warn about
   `better-sqlite3`; server should still start with the `node:sqlite` fallback.
6. **Wrong Node / package manager** — use Node ≥ 22 and **pnpm** (not npm/yarn) so workspace
   filters and the lockfile resolve correctly.
7. **Existing SQLite DB from an older build** — new accounts get the full starter unlock set
   (2 chassis + 6 weapons). An older `packages/server/data/mech.db` may still have the lean
   level-1 set; delete the file (or re-register) if loadout options look wrong.

## Play loop (quick)

1. Open http://localhost:5173/
2. **Play as guest** (display name only) or **Sign up** / **Log in**
3. Finish onboarding if prompted (chassis → name → tutorial skip is fine) — onboarding now
   seeds Autocannon + Mortar (+ LRM when unlocked)
4. Hangar → Loadout (optional tweaks) → Play → Quick Match vs AI → Deploy
5. Aim with the trajectory preview; Space and HUD **Fire** both work from turn start
