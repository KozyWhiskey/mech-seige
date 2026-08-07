# Mech Siege — Architectural Blueprint

**Version:** 0.1 (pre-production)
**Stack:** TypeScript · Vite + PixiJS client · Node server · custom deterministic simulation

---

## 1. The one decision everything else follows from

> **The game simulation is a pure, deterministic, headless function of state and commands.
> Nothing else in the codebase is allowed to mutate game state.**

```ts
step(state: MatchState, commands: Command[]): { state: MatchState; events: SimEvent[] }
```

No DOM, no PixiJS, no `Date.now()`, no `Math.random()`, no floats-of-convenience. Given the
same starting state and the same command sequence, it produces bit-identical output on every
machine, forever.

Everything valuable in this project falls out of that one property:

| Capability | How it's free |
| --- | --- |
| **Server authority / anti-cheat** | The server runs the same sim; clients send intents only |
| **Replays** | A match *is* `{ seed, commands[] }` — a few KB, no state snapshots |
| **Spectating** | Same stream a late-joining client replays to catch up |
| **AI that actually aims** | Bots run the real sim headless to solve trajectories (GDD §8) |
| **Balance testing** | 10,000 AI-vs-AI matches overnight in a Node process, no renderer |
| **Regression tests** | Golden replay + expected state hash = the entire test strategy |
| **Bug reports** | Users attach a replay; you reproduce it exactly |

The cost is discipline, paid up front in §3.2. Retrofitting determinism later is a rewrite.

---

## 2. Repository layout

pnpm workspaces monorepo. Dependency direction is strictly downward — `sim` imports nothing
from the packages above it.

```
mech-siege/
├─ packages/
│  ├─ sim/          # ← THE CORE. Pure, deterministic, zero runtime deps.
│  │  ├─ fixed/         Q16.16 fixed-point math + trig/sqrt tables
│  │  ├─ rng/           Seeded xorshift128 PRNG
│  │  ├─ terrain/       Bitmask terrain, deformation stamps, ground queries
│  │  ├─ entities/      Mech state, components, heat, hardpoints
│  │  ├─ weapons/       Projectile integration, detonation, damage resolution
│  │  ├─ match/         Turn order, delay queue, phases, win conditions
│  │  ├─ events/        SimEvent union — the sim's only output channel
│  │  └─ hash/          FNV-1a state hashing for desync detection
│  │
│  ├─ content/      # Data-only: chassis, weapons, maps, refits. JSON + Zod schemas.
│  ├─ protocol/     # Wire message types, versioning, (de)serialization
│  │
│  ├─ ai/           # Bot controllers. Depends on sim + content.
│  ├─ client/       # PixiJS renderer, input, UI, audio, transports
│  ├─ server/       # Fastify + ws. Match rooms, lobby, matchmaking, persistence.
│  └─ tools/        # Map editor, balance harness, replay viewer, content validator
│
└─ docs/
```

**Enforcement:** an ESLint `no-restricted-imports` rule plus a CI check forbids `sim/` from
importing anything outside itself. This rule is the project's spine — treat a violation as a
build break, not a warning.

---

## 3. The simulation core

### 3.1 State shape

`MatchState` is a plain, structurally-cloneable object — no classes with methods, no
closures, no `Map` of object references. This makes it trivially serializable, snapshotable,
and hashable.

```ts
interface MatchState {
  tick: number;                  // fixed 60 Hz sim ticks
  rngState: RngState;            // seeded, advanced only through sim/rng
  phase: 'awaiting_command' | 'resolving' | 'ended';
  turn: { activeMechId: MechId; deadlineTick: number; queue: DelayEntry[] };
  wind: { strength: Fixed; direction: -1 | 1 };
  gravity: Fixed;
  terrain: TerrainState;         // Uint8Array mask + Uint8Array materials + height cache
  mechs: MechState[];            // dense array, index === MechId
  projectiles: ProjectileState[];
  round: number;
}
```

### 3.2 Determinism rules (non-negotiable)

1. **Fixed-point arithmetic everywhere in `sim/`.** Q16.16 signed integers via `Fixed` (a
   branded `number` holding an int32). IEEE-754 `+ - * /` are deterministic across engines,
   but `Math.sin`, `Math.cos`, `Math.pow`, and `Math.sqrt` are **not** — they're
   implementation-defined. Fixed-point with our own lookup tables sidesteps the whole class
   of problem, including accumulated float drift over thousands of ticks.
2. **One PRNG, seeded, threaded through state.** `Math.random()` is banned in `sim/` by lint
   rule. All randomness (wind rolls, missile spread, crit rolls, crate contents) draws from
   `state.rngState`.
3. **No wall-clock time.** The sim only knows `tick`. Turn timers are tick deadlines.
4. **Deterministic iteration order.** Dense arrays indexed by ID. No `Object.keys()`,
   no `Set`/`Map` iteration over object keys in state-mutating paths.
5. **Fixed timestep.** 60 Hz, always. Rendering interpolates; the sim never varies dt.
6. **Verified by test, not by hope.** Every golden replay asserts a final `stateHash`, and CI
   runs the suite under both Node and headless Chrome to catch engine divergence.

### 3.3 No third-party physics engine

Matter.js, Planck, Box2D-wasm, and Rapier are all **rejected**. They use float math and
iterative solvers whose results vary across versions and platforms, which forfeits §1
entirely. They also solve a problem we don't have — we need no general rigid-body dynamics.

What we actually need is small and easy to own:

- **Projectiles:** point or small-circle, semi-implicit Euler at fixed dt, with gravity, wind
  (per-weapon coefficient), and optional drag. Swept segment test per tick, sub-stepped so
  fast projectiles can't tunnel through thin terrain.
- **Terrain collision:** sample the bitmask along the swept segment. Binary-refine the last
  clear point to get a precise impact position.
- **Mech collision:** capsule/AABB per section (legs, torso, arms). Impact point maps to a
  section for component damage.
- **Mech settling:** after terrain deforms, mechs fall via the same integrator until the
  height cache reports ground, taking fall damage past a threshold. No stacking, no friction,
  no joints.

That's a few hundred lines, fully under our control, and fully deterministic.

### 3.4 Terrain

```ts
interface TerrainState {
  width: number;  height: number;      // e.g. 2048 × 1024, 1px resolution
  solid: Uint8Array;                   // 1 byte per pixel: 0 = air, else material id
  columnHeight: Int32Array;            // cached topmost solid y per column — O(1) ground query
  dirtyColumns: Int32Array;            // deferred height-cache rebuild
}
```

- **2 MB per match**, structurally cloneable, cheap to snapshot.
- **Deformation** applies a stamp (circle, cone, or authored shape) with per-material
  resistance: a crater in reinforced concrete is smaller than the same charge in sand.
- Every deformation emits a `TerrainDeformed` event carrying `{ shape, x, y, radius, seed }`
  so clients reproduce it identically rather than receiving pixel data.
- **Rendering** mirrors `solid` into a GPU texture, re-uploading only dirty rects. The
  strata/edge look is a fragment shader over the mask, not baked art.

### 3.5 Events are the only output

The sim never draws, plays audio, or calls back. It appends to an event list:

```ts
type SimEvent =
  | { t: 'ProjectileSpawned';  id; weaponId; x; y; vx; vy }
  | { t: 'ProjectileMoved';    id; x; y }
  | { t: 'Detonation';         x; y; weaponId; radius }
  | { t: 'TerrainDeformed';    shape; x; y; radius }
  | { t: 'DamageDealt';        mechId; section; amount; wasDirect }
  | { t: 'HeatChanged';        mechId; from; to }
  | { t: 'Shutdown';           mechId }
  | { t: 'ComponentDestroyed'; mechId; section }
  | { t: 'MechDestroyed';      mechId; byMechId }
  | { t: 'TurnStarted';        mechId; deadlineTick }
  | { t: 'MatchEnded';         winners };
```

The renderer, audio system, HUD, AI, and analytics are all **independent consumers of this
one stream**. Adding a new reaction to gameplay never touches the sim.

---

## 4. Client architecture

```
input ──► IntentBuilder ──► Transport.submit(TurnCommand)
                                     │
                                     ▼
                            TurnResolution { events[], stateHash }
                                     │
              ┌──────────────────────┼──────────────────────┐
              ▼                      ▼                      ▼
      PresentationQueue        AudioDirector             HUD/Store
      (replays events at        (weapon triads,        (heat bars, turn
       animation speed)          heat hum)              queue, damage)
              │
              ▼
      PixiJS scene graph  ◄── terrain texture, mech sprites, particles, camera
```

**Separate sim time from presentation time.** The sim resolves a whole shot instantly; the
client plays the event stream back over ~2–4 seconds with camera work. This decoupling is
what allows fast-forward, replay scrubbing, and skipping AI turn animations.

- **PixiJS v8** for WebGL 2D batching, particles, and filters. It is a *rendering* dependency
  only — it never appears in `sim/`.
- **UI in the DOM**, overlaid on the canvas. Loadout screens, lobbies, and menus are far
  faster to build and make accessible in HTML/CSS than in a canvas UI toolkit.
- **Client-side prediction is trivial here.** Turn-based means the client can run its own
  copy of the sim for the local player's shot and start animating immediately, then reconcile
  against the server's authoritative resolution. With determinism holding, they always match;
  a mismatch is a desync alarm, not a gameplay correction.

---

## 5. Netcode

### 5.1 Command / resolution model

Clients never send positions or trajectories. They send an **intent**:

```ts
interface TurnCommand {
  matchId; mechId; turnIndex;              // turnIndex prevents replay/reorder
  moves: { dir: -1 | 1; ticks: number }[]; // validated against actuator charge
  weaponId; angleQ16; powerQ16;            // fixed-point, exactly as the sim consumes
  utility?: { id: string; targetX; targetY };
}
```

The server validates (is it your turn? is the weapon equipped? enough charge, ammo, heat
budget? is the angle in range?), runs the sim, and broadcasts:

```ts
interface TurnResolution {
  turnIndex; command; events: SimEvent[]; stateHash: number; nextTurn: { mechId; deadlineTick };
}
```

**Bandwidth:** a turn is roughly 1–3 KB with projectile movement events, and can be shrunk to
~100 bytes by omitting `ProjectileMoved` entirely — clients re-derive the path by running the
sim from the command. Send the command; derive the rest. A full match is a few KB.

### 5.2 Transport abstraction — how local-first becomes online

The client talks to one interface. Local play and online play differ only in which
implementation is wired in.

```ts
interface MatchTransport {
  submit(cmd: TurnCommand): void;
  onResolution(cb: (r: TurnResolution) => void): void;
  onMatchState(cb: (s: MatchSnapshot) => void): void;
  disconnect(): void;
}
```

| Implementation | Use | Notes |
| --- | --- | --- |
| `LocalTransport` | Hotseat, vs AI, Proving Grounds | Runs the authoritative sim **in a Web Worker**, same validation path as the server. Keeps the main thread free and proves the boundary is honest |
| `NetTransport` | Online | WebSocket to a server match room |
| `ReplayTransport` | Replays, spectate-from-start | Feeds a recorded command log |

Building `LocalTransport` first is not a shortcut that costs migration later — it is the
*same code path* the server uses, exercised locally. If the boundary is ever leaky, local
play breaks immediately and loudly.

### 5.3 Server topology

```
                    ┌──────────────┐
Browser ──HTTPS───► │   Fastify    │  auth, profile, unlocks, matchmaking, replay storage
                    └──────┬───────┘
                           │
Browser ──WSS─────► ┌──────▼───────┐   ┌─────────────────────┐
                    │  Match Rooms │◄─►│  SQLite (local now)  │  accounts, progression
                    │  (in-proc)   │   │  → Postgres later    │
                    └──────────────┘   └─────────────────────┘
                                       ┌─────────────────────┐
                                       │  Redis (defer M5)   │  matchmaking, presence
                                       └─────────────────────┘
```

**Local today:** persistence is SQLite (`packages/server/data/mech.db` by default via
`DB_PATH`). See the root README for how to boot client + server. Postgres remains the
production target below; do not block local play on it.

- **A match room is an in-process actor**: `{ MatchState, connections[], turnTimer }`.
  Turn-based games are astonishingly cheap — a room idles between turns and burns maybe 2 ms
  of CPU per shot. **One modest box holds thousands of concurrent matches.** Do not build a
  distributed match service; you will not need one for a long time.
- **Reconnection is nearly free.** State is small and hashable: send the joining client a
  `MatchSnapshot` plus the command log; they replay to current.
- **Disconnect policy:** a 45-second grace window during which the AI plays your turns at
  Regular tier. Better than a forfeit, and it reuses the AI package.
- **Turn timers are server-side.** The client's countdown is cosmetic.

### 5.4 Anti-cheat

A turn-based, perfect-information game has a small cheat surface, and server authority closes
almost all of it.

| Vector | Mitigation |
| --- | --- |
| Modified trajectory / damage | Impossible — the server simulates; clients send angle + power |
| Illegal loadout or weapon | Server validates the loadout against owned unlocks at match start |
| Out-of-turn or replayed commands | `turnIndex` + active-mech check |
| Aimbot | Real, and largely unsolvable in a full-information game. Mitigate socially: ranked ladder, replay review, statistical outlier flagging on accuracy-vs-distance |
| Client desync exploitation | `stateHash` compared per turn; mismatch drops the client and logs the replay |

---

## 6. Content pipeline

All balance data is **data, not code**.

```
content/
├─ chassis/     scout.json, skirmisher.json, bulwark.json, siege.json
├─ weapons/     autocannon.json, mortar.json, ppc.json, ...
├─ refits/      mortar-mk2.json, ...
├─ maps/        ravine.json  (heightmap PNG + material map + spawn points + gravity)
└─ schema.ts    Zod schemas — the single source of truth for shape
```

```jsonc
// weapons/mortar.json
{
  "id": "mortar", "family": "ballistic", "slot": "M",
  "damage": 34, "splashRadius": 48, "directMultiplier": 2.2,
  "heat": 6, "ammo": 8, "cycleCost": 140,
  "windCoefficient": 1.0, "dragCoefficient": 0.02,
  "terrainDamage": 1.4, "projectiles": 1,
  "vfx": "mortar_arc", "sfx": { "launch": "thump_heavy", "impact": "crump" }
}
```

- Zod validates at load; CI fails on invalid or unreferenced content.
- **Hot reload in dev**: tweak a JSON, the running match re-reads it. Balance iteration in
  seconds instead of minutes is the difference between a tuned game and a shipped-as-is one.
- The **balance harness** (`tools/balance`) runs N AI-vs-AI matches headless across the
  loadout matrix and emits win rate, average damage, and time-to-kill per chassis/weapon
  pairing. Run it in CI nightly; a weapon crossing a win-rate threshold opens an issue.
  This is the closest a solo dev gets to a playtest department.

---

## 7. Testing strategy

| Layer | Approach |
| --- | --- |
| **Determinism** | Golden replays: `{ seed, commands[] }` → asserted final `stateHash`. Run each 100× in-process, and once each under Node + headless Chrome. **This is the most important suite in the repo** |
| **Sim units** | Ballistics against analytic solutions, terrain stamp shapes, damage falloff, heat bands, delay queue ordering, win conditions |
| **Content** | Schema validation; every referenced asset, sfx, and refit parent exists |
| **Balance** | Nightly AI-vs-AI harness with win-rate thresholds |
| **Protocol** | Round-trip serialization; version-mismatch rejection |
| **Integration** | Scripted 4-player match over real WebSockets, including a mid-match reconnect |
| **Visual** | Screenshot diffs on the replay viewer at fixed ticks — catches renderer regressions |

Notably absent: heavy client-UI unit testing. The sim carries the correctness burden; the
client is a view over an event stream and is cheaper to verify by eye and by screenshot diff.

---

## 8. Performance budget

| Item | Budget | Notes |
| --- | --- | --- |
| Full turn resolution (server) | < 5 ms | ~600 ticks of a few projectiles |
| AI shot solve | < 20 ms | ~40 headless sim runs, off the main thread |
| Client frame | 16.6 ms @ 60 fps | Terrain is one textured quad; particles are batched |
| Terrain dirty-rect upload | < 2 ms | Only changed regions each deformation |
| Match memory (server) | < 4 MB | Dominated by the 2 MB terrain mask |
| Initial client download | < 6 MB | Code-split the loadout/lobby UI from the match renderer |

---

## 9. Deployment

- **Client:** static build to a CDN (Cloudflare Pages / Netlify). Versioned; the protocol
  carries a build hash and refuses mismatched match joins.
- **Server:** single Node container on Fly.io or Railway to start. Scale by adding regions,
  not by decomposing services — matches are region-local and stateless between rooms.
- **DB (production target):** managed Postgres. Replays as compressed command logs in object
  storage, not rows. **Local / current:** SQLite via `better-sqlite3` (with `node:sqlite`
  fallback) — see root README.
- **Observability:** structured logs, per-match traces, desync alerts as a paged event, and a
  balance dashboard fed by real match results (this closes the loop with §6).

---

## 10. Build order (why this sequence)

Each step exists to de-risk the one after it. Full milestone detail in [ROADMAP.md](ROADMAP.md).

1. **Fixed-point math + PRNG + hashing.** Nothing is trustworthy until this is proven.
2. **Terrain + a single projectile + one weapon.** First thing you can look at.
3. **Turn loop + damage + win condition.** The first thing that is a *game*.
4. **`LocalTransport` + hotseat.** Proves the command/resolution boundary before the network exists.
5. **Chassis, hardpoints, heat, component damage.** The design's identity lands here.
6. **AI.** Now you can playtest alone, at any hour, forever.
7. **Balance harness.** Now the AI works for you while you sleep.
8. **Server + `NetTransport`.** A transport swap, not a rewrite — because of step 4.
9. **Progression, cosmetics, modes, content.**

**Do not** build the lobby, account system, or progression UI before step 6. None of it
matters if the shot doesn't feel good, and all of it is dead weight if the core changes.

---

## 11. Key risks

| Risk | Severity | Mitigation |
| --- | --- | --- |
| **Determinism drift** across engines/versions | High | Fixed-point from day one; cross-engine golden replay tests in CI from M0. Not retrofittable |
| **Turn downtime** kills 8-player fun | High | 20s timer, between-turn agency (GDD §4.5), skippable AI animations, short matches. Measure real time-to-your-next-turn in playtests |
| **Heat + delay is too much cognitive load** | Medium | Delay is off by default in Skirmish; heat is visualized on the mech itself, not just a bar. Cut delay entirely if playtests confirm |
| **Scope creep on weapon count** | Medium | Hard cap at 12 for v1. Each weapon is a permanent balance liability |
| **Solo-dev art bottleneck** | Medium | Silhouette-first, flat-color style chosen precisely because it's achievable and ages well |
| **Empty-lobby death spiral** at launch | High | AI is good enough to backfill lobbies from day one; solo campaign is a real mode, not a menu item |
| **Component damage feels arbitrary** to players | Medium | Section outlines flash on hover and on hit; damage numbers are color-coded by section |
