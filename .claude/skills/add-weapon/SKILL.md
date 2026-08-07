---
name: add-weapon
description: Add, change, or remove a weapon in Mech Siege. Walks the content entry, unlock ladder, sim behaviour, preview art, range calibration and AI touchpoints, then runs the guardrail tests that catch a half-added weapon. Use whenever a weapon id is being added to or removed from packages/content/src/weapons.ts, or a new utility.kind is introduced.
---

# Adding a weapon to Mech Siege

`docs/ADDING-A-WEAPON.md` is the reference. This skill is the procedure.

**The governing fact:** every failure mode in this pipeline is silent. No lookup
in the client or server throws on an unknown weapon id — they are all
optional-chained with fallbacks. A half-added weapon does not crash; it renders
correctly in the loadout screen and quietly does nothing. Never assume a step
worked because nothing went wrong.

## Procedure

### Step 1 — Establish the balance target before writing the row

Read the `BALANCE FRAME` header of `packages/content/src/weapons.ts`. Decide the
slot tier first (S / M / L), which fixes effective damage per landed shot at
~11–13 / ~18–21 / ~26–30. Then pick the family, which fixes heat, ammo and wind
by contract — the schema and `content.test.ts` will reject a violation
(`energy` must have `ammo: -1` and `windCoefficient: 0`).

Choose a flight silhouette no existing weapon has. `content.test.ts` asserts
weapons are separable in the air by `velocityScale` / `dragCoefficient` /
`projectiles` / `spreadDegrees`.

### Step 2 — Add the content entry

Add the row to `WEAPONS` in `packages/content/src/weapons.ts`.

Run `npx vitest run packages/content` immediately. It **will** fail on
`covers the GDD 5.3 weapon list exactly`. That is the intended tripwire. Add the
id to that list — do not weaken the assertion — and note the count change in the
file header if the GDD weapon count is moving.

`vfx` and `sfx` are required by the schema but nothing reads them; both the VFX
and audio layers dispatch on `family`. Write something honest and move on.

### Step 3 — Grant it in the unlock ladder

Add the id to `UNLOCK_TABLE` in `packages/server/src/progression.ts` at an
appropriate level.

Skipping this makes the weapon **permanently unobtainable by every account**, with
the loadout screen still advertising it. `unlockCoverage.test.ts` fails if you
forget, in either direction.

### Step 4 — Sim behaviour, only if it is a new `utility.kind`

Ordinary weapons need no sim change at all. For a new kind, all five of:

1. `UtilityEffect` in `packages/sim/src/types.ts`
2. `utilityEffectSchema` in `packages/content/src/schema.ts`
3. `UtilityEffect` in `packages/client/src/render/sim-contract.ts`
4. a `case` in `applyUtility` in `packages/sim/src/weapons/index.ts`
5. a `case` in `utilityVfxKind` in `packages/client/src/render/index.ts`

4 and 5 are guarded by `never` assignments, so they are compile errors. Do not
"fix" those by adding a no-op case — the whole point is that a new kind must get
a real effect and a real read.

If the effect needs new mech state (the way `shield` needed `shieldTurns`), add
the field to `MechState`, initialise it in `createMechs`, fold it into
`hashState`, and decide where it decays in `startTurnUpkeep`.

### Step 5 — Presentation and tooling

- `packages/client/src/render/pixel/displayLoadouts.ts` — only if the weapon
  should appear on an empty-hardpoint chassis preview. No painter entry is
  needed; family art is the fallback.
- `packages/tools/src/weaponRange.ts` — add to `order` and `TARGETS` or the
  weapon is silently never range-calibrated.
- `packages/ai/src/controller.ts` — only for a new `utility.kind`. The bot
  treats every utility weapon as non-offensive and will never fire it without
  explicit logic.

### Step 6 — Run the gates

```bash
npx vitest run packages/content packages/sim packages/tools packages/server packages/client
```

~12 seconds. Everything must be green. Then:

```bash
npx tsc -b packages/sim packages/content packages/protocol packages/ai packages/server packages/client
```

### Step 7 — Verify the shot in the real game

Tests prove the contract; they do not prove it feels right. Start the client,
take the weapon into a quick match, and confirm:

- the aim guide arc lands where the shell lands,
- the crater (or the thing it creates) matches what the guide implied,
- the flight silhouette is distinguishable from its neighbours in the table,
- the UI stays responsive through the whole resolution.

## Anti-patterns

- **Adding an id to a hardcoded array in a test.** Every weapon test in this repo
  iterates the live table on purpose. `trajectory.test.ts` used to hold a
  hand-kept list and had silently drifted to 10 of 12 weapons. If a test makes
  you paste an id, fix the test to iterate `WEAPON_LIST`.
- **Deleting the id-list assertion in `content.test.ts`** to get to green. It is
  the only thing that makes a weapon change visible in review.
- **Adding a one-off branch in `MatchScreen.tsx`** for a weapon's behaviour.
  Behaviour belongs in the sim, read off the `WeaponDef`. Extend
  `UtilityEffect` rather than special-casing the UI.
- **Assuming `not.toThrow()` proves a weapon works.** It cannot distinguish a
  working weapon from one that silently no-ops. Assert the effect event.

## Removing a weapon

The same list in reverse. `unlockCoverage.test.ts` catches a stale ladder entry;
`compose.test.ts` catches a stale preview id. Both were real bugs found this way.
