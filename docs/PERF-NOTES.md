# Performance notes — architecture direction

Measured on real shipped maps (Foundry / crater / orbital), mid-2026. Do not
re-derive these numbers; re-measure only after a terrain representation change.

| Path | Cost | Notes |
| --- | --- | --- |
| `resolveTurn` (player shot) | **40–130 ms** | Dominated by local powder cascade in `deformCircle` → `settlePowder` |
| Match-start settle-all (tried) | **1.2–1.3 s** | Hitch on three maps; shots afterwards still 40–130 ms — **rejected** |
| AI solver fork | **~50–100 ms × ~40** | Bot turn takes seconds; gated behind presentation-idle |
| `structuredClone` per fork | **~1.15 MB** | Full `MatchState` incl. byte-per-pixel terrain mask |

Presentation stays smooth today because bot solves run *between* turns, not
mid-arc. The player-shot hitch (up to ~130 ms on Fire) is the felt problem.

---

## Verdict

**The byte-per-pixel mask + cellular powder settle is the wrong long-term model
for a turn-based artillery game that carves every shot.** Keep determinism and
the event contract; change the representation underneath.

Do **not** rewrite terrain in the next polish pass. Sequence the work below.

---

## 1. Terrain representation (highest leverage)

### Why the current model hurts

- Every carve walks a disc of pixels, then `settlePowder` runs cellular passes
  over a vertical band. Cost scales with crater size × unsettled column height.
- Shipped RLE maps contain floating powder by construction, so the first deep
  carve on a column pays a cascade the map author already "owed."
- Settling at load was measured and rejected: you pay 1.2 s up front and still
  pay 40–130 ms per shot (fresh carve debris).

### Recommended direction

Replace (or dual-write behind a flag) the solid mask with a **column-span /
heightfield hybrid**:

1. **Per-column material stacks** (run-length segments: `{ material, height }[]`).
   A 1600×720 mask is ~1.15 MB; the same map as column stacks is typically
   tens of KB and clones in microseconds.
2. **Carve** becomes "subtract a circular wedge from column tops / punch holes
   as gaps in the stack," not a pixel flood + settle loop.
3. **Powder** becomes an explicit material that only exists as short unstable
   segments; settle is a stack compaction (O(columns touched)), not a cellular
   automaton over the full band.
4. Keep emitting today's `TerrainDeformed` / `TerrainAdded` events (or a
   versioned successor) so the client `TerrainLayer` can stay a GPU height/mask
   upload. Presentation does not need the authority's internal layout.

Determinism stays: fixed-point maths, no `Math.random`, same seed → same
stacks. Add golden hash tests on a handful of carve sequences before flipping
the default.

Expected outcome after cutover (order-of-magnitude, re-measure):
`resolveTurn` **sub-10 ms** on current maps; AI fork clone **≪ 1.15 MB**.

---

## 2. Sim in a worker?

**Yes for local play / AI, no as a substitute for (1).**

| Concern | Main thread today | Worker |
| --- | --- | --- |
| Player `resolveTurn` 40–130 ms | Blocks Fire → arc start | Offloads hitch; arc still waits on result |
| AI ~40 forks | Already gated (pause between turns) | Lets UI stay interactive during the pause |
| Net play | Server is authority | Client worker unused for authority |

Recommendation:

1. Keep authority on the server for online.
2. For local / Proving Grounds / AI: move `resolveTurn` + `chooseCommand` into a
   dedicated worker that speaks the same `MatchTransport` messages
   (`submit` / `onResolution` / `onRejected`). The store already treats
   transport as async — this is a transport swap, not a rewrite.
3. **Do the terrain cutover first.** A worker hiding 130 ms carves still leaves
   AI turns multi-second and clone bandwidth high; a fast terrain model makes
   the worker a nice-to-have for AI think, not a requirement for smoothness.

---

## 3. Avoiding the 1.15 MB `structuredClone` per solver fork

`packages/ai/src/solver.ts` clones the full match via `structuredClone` (~1.15
MB) about 40× per bot shot.

After column-stack terrain, a structural clone of mech/projectile/rng state plus
a cheap terrain copy is enough. Until then, intermediate options (in order of
preference):

1. **Copy-on-write terrain**: share the `Uint8Array` mask across forks; allocate
   a new mask only when a candidate shot actually carves. Most solver probes
   miss or skim air — they never need a private mask.
2. **Arena / pooled scratch states**: one reusable `MatchState` buffer per
   worker, restored from a baseline snapshot between probes (byte-copy the mask
   only when dirtied).
3. **Do not** deep-clone into the renderer or the store — those paths already
   adopt snapshots / event streams.

`cloneState` in `sim` should grow an explicit `cloneState(state, { terrain:
'share' | 'copy' })` so AI and `resolveTurn` (which must copy) stay honest.

---

## 4. What not to do

- **Settle-all at match start** — measured, rejected (1.2–1.3 s hitch, no
  lasting win on shot cost).
- **Lower settle pass budget further** for authority — already capped at 48;
  more cuts desync presentation from authority.
- **Fake client-side movement authority** — move/jump stay in the aim draft;
  the ghost preview (client) must keep calling `moveMech` / `jumpMech` on a
  cloned mech only.
- **Rewrite the AI search** before terrain — fork cost is terrain-dominated.

---

## 5. Suggested sequence

1. **Ship** rejection / move-ghost / HUD fixes (this pass) — turn loop correctness.
2. **Prototype** column-stack terrain behind a sim flag; golden-hash against mask
   model on 3 maps × 20 scripted shots.
3. **Flip** default; drop mask from `MatchState` (or keep as derived client
   upload only).
4. **COW / share terrain** in the AI solver; re-measure fork cost.
5. **Optional** local sim worker once shot resolve is consistently &lt; 16 ms.

Re-measure gate after step 3:

```
npx vitest run packages/sim packages/content packages/tools packages/server packages/client
npx tsc -b packages/sim packages/content packages/protocol packages/ai packages/server packages/client
```

Plus a one-page timing table (resolveTurn p50/p95 on Foundry mortar / breach /
LRM) committed next to this file.
