# Adding a weapon

The weapon table is data, and most of the pipeline is genuinely data-driven — a
new entry shows up in the loadout screen, gets family art, gets a real
trajectory, and resolves through the sim without anyone writing code for it.

That is also the danger. **Every failure mode in this system is silent by
construction.** There is no lookup in the client or server that throws on an
unknown weapon id; every one is optional-chained with a fallback. A half-added
weapon does not crash, it just quietly does nothing — and it looks completely
correct in the loadout screen while doing it.

This document is the list of places that are *not* automatic, and the tests that
now fail loudly when you miss one.

---

## The tripwire

Adding a key to `packages/content/src/weapons.ts` immediately turns
`content.test.ts` red on `covers the GDD 5.3 weapon list exactly`. That is
deliberate and it is the reason you are reading this file. Do not delete the
assertion to make it pass — update the list, then walk the checklist below.

`WeaponDefId` is `string`, and `WEAPONS satisfies Record<WeaponDefId, WeaponDef>`
therefore constrains the *shape of each value* and places **no constraint on the
key set**. Nothing about a new key is a compile event.

---

## Checklist

### 1. Content entry — `packages/content/src/weapons.ts`

Add the row. Compile errors cover missing or mistyped fields. Read the balance
frame at the top of the file first: the table is budgeted so an average weapon
needs 6–9 direct hits to kill an average mech, sliding by slot tier
(S ~11–13, M ~18–21, L ~26–30 effective damage per landed shot).

Family contracts are enforced by `content.test.ts`, not by convention:

| family | heat | ammo | wind | notes |
| --- | --- | --- | --- | --- |
| `ballistic` | 2–5 | limited | affected | arcing, ammo-anxious |
| `energy` | 14–42 | **must be `-1`** | **must be `0`** | schema rejects otherwise |
| `missile` | 8–14 | limited | affected | multi-projectile spreads |
| `utility` | varies | 1–3 | — | **must** declare `utility` |

Give it a flight silhouette no other weapon has — `velocityScale`,
`dragCoefficient`, `projectiles`, `spreadDegrees`. `content.test.ts` asserts
weapons are separable in the air, because GDD 4.7 requires a shot to be
identifiable before it lands.

> `vfx` and `sfx` are required by the schema but **nothing reads them.**
> `render/vfx.ts` and `render/audio.ts` both dispatch on `family`. Fill them in
> for documentation value; do not expect them to do anything.

### 2. Unlock ladder — `packages/server/src/progression.ts`

**This is the one that used to be unrecoverable.** `UNLOCK_TABLE` is the *only*
source of grants. A weapon missing from it is granted at no level up to
`MAX_LEVEL`, so `loadoutGuard` returns `weapon_locked` for every account forever
— while `LoadoutScreen` still lists it and toasts "Level up or complete
challenges to requisition it", which can never happen.

`pruneUnlocksToContent` filters the ladder *down* to content and has never
checked the other way.

→ Enforced now by `packages/server/src/unlockCoverage.test.ts` (both directions,
~5ms).

### 3. Sim behaviour — `packages/sim/src/weapons/index.ts`

Only needed for a **new `utility.kind`**. Ordinary weapons need no sim change:
damage, splash, terrain carve, pierce, knockback and ammo are all read off the
`WeaponDef`.

For a new kind you must:

1. add the variant to `UtilityEffect` in `packages/sim/src/types.ts`,
2. mirror it in `packages/content/src/schema.ts` (`utilityEffectSchema`),
3. mirror it in `packages/client/src/render/sim-contract.ts`,
4. add a `case` in `applyUtility`,
5. add a `case` in `utilityVfxKind` in `packages/client/src/render/index.ts`.

Steps 4 and 5 are compile-enforced by `never` assignments. Step 3 is
compile-enforced by the mirror's assignability check. Without step 4 the weapon
would fly, detonate, carve its crater and then do **nothing at all** — and pass
every `not.toThrow()` test in the repo.

→ Enforced by `packages/tools/src/weaponContract.test.ts`, which asserts each
utility weapon emits a real effect event (`Healed` / `TerrainAdded` /
`HeatChanged` / a raised shield pool), not merely a `Detonation`.

### 4. Preview art — `packages/client/src/render/pixel/displayLoadouts.ts`

Only if you want the new weapon on an empty-hardpoint chassis preview. Every id
here must exist and fit its slot; the table once named `repair_kit` and
`railgun`, neither of which ever shipped, and the Siege preview silently
rendered one gun out of three.

You do **not** need a painter entry — `weaponPainter.paintFamily` switches on
family with a `default`, so a new weapon inherits its family's art and can never
be invisible.

→ Enforced by `packages/client/src/render/pixel/compose.test.ts`.

### 5. Range calibration — `packages/tools/src/weaponRange.ts`

`order` and `TARGETS` are hardcoded id lists; a missing entry is skipped with
`if (!t) continue`, so the weapon is simply never calibrated. The whole table was
mis-calibrated in both directions once already (see `docs/BUILD-STATE.md`).

### 6. AI — `packages/ai/`

`loadout.ts` classifies any `family: 'utility'` weapon as non-offensive, so the
bot will not fire it unless `controller.ts` has explicit logic for that
`utility.kind`. Offensive weapons need nothing.

### 7. Docs — `docs/GDD.md` §5.3

The GDD names a hard weapon count. If you are changing it, change it
deliberately and say why in the `weapons.ts` header, the way
`aegis_projector` does.

---

## What is enforced, and by what

| Enforcement | Covers |
| --- | --- |
| **Compile error** | `WeaponDef` field shape · `UtilityEffect` variant shape · `sim-contract.ts` mirror drift · unhandled `utility.kind` in `applyUtility` and `utilityVfxKind` |
| **`content.test.ts`** | the id-list tripwire · schema conformance · balance envelope · family contracts · distinct flight silhouette |
| **`unlockCoverage.test.ts`** | content ↔ unlock ladder, both directions |
| **`weaponContract.test.ts`** | fires without rejection · spawns its declared projectile count · every projectile terminates · ammo decrements · carves terrain iff `terrainDamage > 0` · utility produces a real effect |
| **`trajectory.test.ts`** | aim guide matches the real shot, for **every** weapon in the table |
| **`compose.test.ts`** | preview weapon ids resolve and fit |

All of these are data-driven over the live weapon table. If you find yourself
adding an id to a hardcoded array in a test, that test has the same bug this
document exists to prevent — make it iterate `WEAPON_LIST` instead.

## Running the gates

```bash
npx vitest run packages/content packages/sim packages/tools packages/server packages/client
```

Roughly 12 seconds for the whole set.
