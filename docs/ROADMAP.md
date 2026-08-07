# Mech Siege — Roadmap

Estimates assume one developer working steadily. They are ordered by risk retirement, not by
visible progress — the first two milestones look like almost nothing and are the most
important work in the project.

---

## M0 — Deterministic foundation `~1–2 weeks`

**Goal:** prove the core property before anything depends on it.

- pnpm monorepo, TypeScript strict, Vitest, ESLint with the `sim/` import firewall
- `sim/fixed` — Q16.16 arithmetic, sin/cos/atan2/sqrt lookup tables
- `sim/rng` — seeded xorshift128, state threaded through `MatchState`
- `sim/hash` — FNV-1a over `MatchState`
- CI: run an identical command sequence 100× in Node and once in headless Chrome, assert
  identical hashes

**Exit:** a trivial sim (one falling point) hashes identically across Node and Chrome, 100/100.
**Do not proceed until this is green.** Everything downstream assumes it.

---

## M1 — Ballistics & terrain `~2 weeks`

- `sim/terrain` — bitmask + material map + column height cache + deformation stamps
- `sim/weapons` — fixed-timestep projectile integration, gravity, wind, swept terrain collision
- Minimal PixiJS harness: render the terrain mask, fire on click, watch craters appear
- Map format + a loader that ingests a heightmap PNG and a material PNG

**Exit:** you can fire a mortar at a hillside and blow a satisfying hole in it. This is the
first moment the project is fun to look at, and the first honest read on whether the arc feels right.

---

## M2 — It's a game `~2 weeks`

- `sim/entities` — mechs, placement, settling after deformation, fall damage
- `sim/match` — turn order, phases, tick deadlines, damage resolution, win condition
- `SimEvent` stream + client `PresentationQueue` (camera follow, impact punch, shake)
- `LocalTransport` running the sim in a Web Worker
- Hotseat: 4 mechs, one weapon, take turns until one is left

**Exit:** a complete, winnable hotseat match. **First playtest checkpoint** — get 3 people on
one keyboard. If this isn't fun with one weapon and no systems, more systems won't save it.

---

## M3 — Mech identity `~3 weeks`

- 4 chassis with hardpoint slots and stat profiles
- Heat: accrual, dissipation, bands, wobble, overload shutdown
- Component damage: three sections, hit-location resolution, destruction effects
- Actuator charge / movement, jump jets, Siege deploy stance
- Delay turn-order queue + HUD turn queue widget
- 12 weapons in `content/`, all data-driven
- Loadout screen (DOM UI): chassis → hardpoints → save presets

**Exit:** the game the GDD describes is playable hotseat. **Second playtest checkpoint** —
this is where you learn whether heat and delay together are too much.

---

## M4 — AI `~2 weeks`

- Headless shot solver over the real sim (binary search on power across candidate angles)
- Target scoring, four difficulty tiers, heat/utility/positioning behavior at higher tiers
- AI backfill in hotseat lobbies
- Proving Grounds: 8 tutorial scenarios, one system each

**Exit:** you can play a full satisfying match alone at 2 a.m. This unblocks all future
solo iteration — from here you never need another person to test a change.

---

## M5 — Balance harness `~1 week`

- `tools/balance` — N headless AI-vs-AI matches across the chassis × loadout matrix
- Reports win rate, TTK, damage share, heat-overload frequency per weapon and chassis
- Nightly CI run; threshold breach opens an issue automatically
- First real balance pass on the 12 weapons and 4 chassis

**Exit:** balance data is generated, not guessed. Small milestone, disproportionate payoff.

---

## M6 — Online `~4 weeks`

- `protocol` package: message types, versioning, build-hash gating
- Fastify + `ws` server; match rooms as in-process actors; server-side turn timers
- `NetTransport` on the client (no other client changes — this is the payoff from M2)
- Accounts, Postgres persistence, simple queue-based matchmaking
- Reconnection with snapshot + command-log catch-up; AI takeover on disconnect
- `stateHash` desync detection and alerting
- Replay storage + `ReplayTransport` viewer

**Exit:** 8 strangers play a full online match, someone drops and reconnects, and no one
desyncs. **Closed alpha starts here.**

---

## M7 — Modes, meta & polish `~6 weeks`

- Squad Battle, **Siege** (the namesake asymmetric mode), ranked Duel ladder
- Siege Events (round-8 barrage + resupply crates)
- Progression: pilot levels, unlocks, Field Refits (Mk II / Mk III), Salvage, challenges
- Cosmetics and the customization screen
- 8 hand-authored maps; audio pass (weapon triads, heat hum, klaxon); full VFX pass
- Spectator mode, between-turn agency features (GDD §4.5)

**Exit:** open beta.

---

## Scope guardrails

Hold these lines. Each one is a place this genre's projects reliably die.

- **12 weapons. 4 chassis. 8 maps.** Not one more before beta. Every weapon is a permanent
  balance liability, and content is the easiest work to hide in when design is hard.
- **No 3D, no mobile, no clans, no marketplace** in v1. (GDD §10 is the full list.)
- **No lobby, account, or progression UI before M4.** If the shot doesn't feel good, none of
  it matters; if the core changes, all of it is thrown away.
- **Playtest at M2 and M3 with real people.** Not "later." The two checkpoints exist because
  those are the two moments a wrong answer is still cheap to fix.
- **If a milestone slips past 1.5× its estimate, cut scope from it — never push the exit
  criteria.** M3 without the delay system still ships; M3 that never ends does not.

---

## Immediate next steps

1. Scaffold the monorepo and CI (M0 setup)
2. Write `sim/fixed` and its test suite — this is the highest-leverage code in the project
3. Stand up the cross-engine determinism test *before* writing any gameplay
4. Author one map by hand to lock the map format early
