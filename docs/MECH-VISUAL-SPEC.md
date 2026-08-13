# Mech Siege — Mech & Map Visual Spec

**Status:** Critical design review (2026-08-06)  
**Audience:** Implementation loop (parent agent)  
**Canon:** [`docs/ART-DIRECTION.md`](./ART-DIRECTION.md) — **Neo Foundry** (sticker mechs, Foundry Terminal UI; Oxblood Foundry is prior only)  
**Refs:** `packages/client/public/art/refs/neo-foundry-*.png` (primary); legacy `predator-steel.png`, `crimson-siege.png`, `scout-chassis-gen.png` for silhouette history only

---

## 0. Executive verdict

**User complaint is valid.** Current procedural mechs read as **grey/red plate blobs**, not robots. The code comments and painter primitives reference the ref quality, but **macro anatomy was sacrificed for micro-plate noise** that does not survive match downscale.

**Bake pipeline: SALVAGEABLE — do not rewrite.**  
`compose → bake (NN downscale → dilateOpaque(1) → outlineFacetRim(1)) → MechSprite` is the correct architecture for collision-box sprites (Neo Foundry keeps modular hardpoints). Target bake outline: **2px Ink Void** (`#0B0C0F`) per `ART-DIRECTION.md`. Rework **silhouette authoring** in `chassisPainter.ts` / `weaponPainter.ts` / `mountLayout.ts`, not `bake.ts` or `MechSprite.ts` wiring. Do **not** zoom the match camera to enlarge mechs.

**Root cause (one sentence):** Landmarks are authored at native canvas scale as 1–2px features; after ~0.43–0.48 fitScale + dilate + dual Void/Facet ring on a **26–44px-tall** sprite, the robot grammar (head, shoulders, gun mass, leg Z, visor, claws) collapses into an undifferentiated lump.

---

## 1. Critical review — current mech silhouettes

### 1.1 What fails (all classes)

| Failure | Evidence in code | Why it doesn't read as a robot |
| --- | --- | --- |
| **No macro silhouette pass** | `chassisPainter.ts` stacks `plate`/`shell`/`wedge` without a prior filled limb/head/torso mask | Refs are readable as black cutouts; current art is readable as *texture*, not *creature/machine* |
| **Landmarks too small for bake budget** | Visor recess is 7×1px native (`visorSlit`); ear spikes 5–6px; knee void notch 3×3px | At Scout baked height **26px**, entire head is ~5px — visor becomes 0–1 visible red pixels |
| **Weapons absent in many views** | `composeMechPixels` skips empty hardpoints; `paintAimWeapon(null)` → zero barrel | Hangar chassis picker / auth hero often pass **no weapons** (`LoadoutScreen` line 164, `OnboardingScreen`, `AuthScreen`). Match mechs with partial loadouts look unarmed |
| **Gun mass doesn't change parked pose enough** | `slotScale` 1.2–1.8 helps but mounts sit *on* hull, not replacing limbs | Refs: gatling **is** the forearm; shoulder rail **overhangs** silhouette. Current: weapons are stickers |
| **Class differentiation weak** | Skirmisher ≈ Scout torso grammar; Bulwark/Siege pauldrons differ in width but share same plate vocabulary | At match zoom, player cannot call Scout vs Bulwark without reading UI |
| **Double exterior rim** | `outlineFacetRim` in `paintChassis` **and** `bakeToCollisionPixels` | Eats 2–4px of already tiny silhouette; merges digitigrade knee notch and claw talons |
| **`dilateOpaque(1)` after NN** | `bake.ts` | Saves thin limbs but **fills intentional void gaps** (Scout reverse-knee pocket, pauldron underhang cavities) → legs read as stumps |
| **Misplaced emissive** | Scout: lone `mat.visor` pixel at torso `(cx-1, hipY-8)` separate from head visor | Random red dot; breaks “visor = face” rule |
| **Hangar ≠ match parity** | Hangar uses unbaked native compose; match uses baked collision size | Hangar can look “okay” while match looks broken — loop must test **baked** output |

### 1.2 Per-class failure notes

#### Scout (`CHASSIS_PIXEL_SIZE` 48×60 → collision 22×26, fitScale ≈ **0.433**)

**Thesis (art dir):** Lean digitigrade predator — long shin, forward head, antenna, jet nozzles, claw feet.

**Current read at 26px:** Short symmetric blob with two dark sticks; **no visible Z-leg**, no snout, no antenna whip, no claw triangle.

**Specific misses vs `predator-steel.png` / `scout-chassis-gen.png`:**

- Reverse knee aft-offset (`kneeX = hipX - 11`) is correct in native space but void carve + dilate closes the Z.
- Head is two offset plates — lacks **forward snout extension** (+6–8px ahead of torso) and **open jaw** negative space.
- Ear spikes exist but are ≤6px — need **≥10px** native height to survive bake.
- Gun-arm is a 7×10 stub plate, not a gatling cluster; support claw is 3 pixels — unreadable.
- Jump-jet nozzles: 5×3 plates — need **≥8px wide black mouth** each.

#### Skirmisher (56×68 → 28×32, fitScale ≈ **0.471**)

**Thesis:** Balanced biped hunter; visible gun-arm vs support-arm; mid pauldrons.

**Current read:** Slightly wider Scout; pauldrons are paint blobs without overhang lip; **no asymmetric arm read** (both arms similar plates).

**Misses vs refs:**

- No ammo feed / mag block on silhouette.
- Head is flat plate + ear spike — missing **jaw/sensor wedge** forward.
- Torso vent slats vertical — good, but compete with pauldrons for limited pixel budget.

#### Bulwark (68×80 → 34×38, fitScale ≈ **0.475**)

**Thesis:** Wide squat fortress; **shoulder shelves dominate width**; head sunk between pauldrons.

**Current read:** Wide red-grey mass; pauldrons present in native but at bake width **~16px each**, merge with torso into trapezoid.

**Misses vs `crimson-siege.png`:**

- Pauldron overhang flare (`pauldron()` flare at bottom) too subtle — need **≥4px native outward lip** per side.
- Sunk helm void is good concept but **≤10×8px** — at match scale head vanishes.
- Feet are block plates, not **wide tread/claw block** (ref: flat-soled siege feet ~40% of width).

#### Siege (80×92 → 40×44, fitScale ≈ **0.478**)

**Thesis:** Top-heavy bunker; cannon mass **above eye line**; trunk legs; deploy braces.

**Current read:** Largest blob; tiered shoulders exist natively but second shoulder mount stacks behind without lateral separation; **cannon shelf not above head** in baked output.

**Misses:**

- Shoulder tier plates at `hipY - 32` — need **≥6px vertical separation** between shoulder tiers to read at 44px height.
- Deploy outriggers (`spec.deployed`) thin — need **≥3px thick struts** at baked scale.
- No visible ammo drum on flank (legacy `silhouettes.ts` had one — pixel painter dropped it).

---

## 2. Critical review — map / terrain readability

### 2.1 What works

- **Palette alignment:** `palette.ts` MATERIALS should track Neo Foundry art dir §2/§6 (ash terrain, Powder Ash edges, slate→ash sky). Legacy Oxblood/Predator Steel names are prior until Phase 1 retune.
- **Shader strata:** `terrainShader.ts` hard band quantization, 1–2px edge cap, grit as hash flecks (not fbm soup) — correct industrial read.
- **Sky/backdrop:** `background.ts` cold slate → Powder Ash horizon, low-chroma ridges — mechs *should* punch against horizon.

### 2.2 What fails or risks failure

| Issue | Location | Impact |
| --- | --- | --- |
| **Mech–ground contrast** | Dirt base `#6A5A48` vs Predator Steel `#3D3D44` | Feet and lower legs **lose edge** where mech Void outline meets warm dirt |
| **Strata seams at ground line** | Shader seam every 14px horizontal | Can **alias with mech shadow/ feet** — looks like mech is melting into banding |
| **Powder settle under-specified** | `TerrainLayer` mirror settle exists; shader has no dedicated surface dust pass | Art dir promises “powder-stained plates”; terrain reads clean unless craters recent |
| **Scrap oxblood weak on flat maps** | Scrap strata 0.35 | Foundry-war identity underplayed on dirt-heavy proving maps |
| **No mech-scale terrain landmark** | Maps are uniform material fields | Battlefield lacks **apron/concrete pad** under spawn zones for silhouette staging |

### 2.3 Terrain tuning targets (non-mech files)

1. **Ground contact strip:** Within 3px above surface, bias dirt toward Powder Ash edge (`#C4B8A0`) at 40% mix — “dust crust” under mechs.
2. **Spawn apron (content/maps):** 24–48px concrete or compacted dirt pad per spawn — mechs not floating on noisy strata.
3. **Reduce seam frequency near surface:** In shader, for `depth <= 4`, damp strata seam multiply toward 1.0 (less horizontal slicing at lip).
4. **Debris/VFX:** Ensure `vfx.ts` crater ejecta uses `debrisColor(material)` Powder Ash on dirt — already partially there; verify visible on first shot (parent sim fix separate).

---

## 3. Reference-driven requirements — per chassis archetype

Author in **native canvas pixels** (`CHASSIS_PIXEL_SIZE`). Numbers below are **minimum native px** unless marked “baked”.

### 3.1 Shared robot grammar (all classes)

Every mech MUST pass the **black cutout test**: export baked alpha silhouette PNG; at height **26px** (Scout) a non-artist must identify **head top, foot bottom, widest point, gun side**.

| Landmark | Native spec | Baked Scout (~26px) must show |
| --- | --- | --- |
| **Visor Slit** (Foundry Red) | Horizontal slit, **≥7×2px** albedo + **≥9×4px** Ink Void recess | ≥2 red pixels wide |
| **Head block** | Distinct bounding box separated from torso by **≥2px transparent or Void gap** | ≥4px tall region |
| **Shoulder line** | Widest horizontal extent; one side ≥10% wider if gun-heavy | Widest part identifiable |
| **Torso** | Central mass between shoulders and hips | — |
| **Leg separation** | **≥3px transparent gap** between legs at hip | ≥1px gap |
| **Feet** | Claw triangle or tread block **≥8px wide** native | ≥3px ground contact spread |
| **Foundry Red accent** | **≥3** accent pixels on joints / muzzle / stencil (not full-body) | ≥1 red accent pixel |
| **Team accent** | Stencil strip only; **≤2px wide** native | Optional at match scale |

**Paint order (implementers):**

1. Silhouette mask (Ink Void background, filled limb polygons — temporary solid Plate Mid ok).
2. Landmark carve (head gap, leg gap, visor recess, paw split).
3. Plate shading (flat ≤3-tone armor slabs per Neo Foundry).
4. Weathering (chips/pocks only).
5. Weapons (overlapping silhouette, not inset).
6. Single exterior outline — **2px Ink Void on bake**, remove pre-bake rim in `paintChassis`.

### 3.2 Scout — “Wasp” / predator digitigrade

**Ref primary:** `predator-steel.png` (profile); hangar target quality: `scout-chassis-gen.png`.

| Region | Native dimensions (48×60 canvas) | Shape language |
| --- | --- | --- |
| **Canvas feet** | `groundY = 58`, `centerX = 24` | — |
| **Head** | Box **x: cx+2..cx+14, y: gy-58..gy-48** (10×10) | Forward snout: extend **+4px** ahead of chest; jaw Void **≥4px** tall |
| **Visor** | **y = gy-54**, **x = cx+4..cx+11**, **2px tall** | Only face emissive |
| **Antenna** | Left spike **≥10px** at **(cx+2, gy-58)** | 2px base width |
| **Torso wedge** | **18×16** centered **cx±9, gy-42..gy-26** | Lean forward `lean: 5` |
| **Hips / jets** | Nozzles **(cx±9, gy-20)**, **8×4** each, Void mouth bottom row | Glow 2px inside mouth |
| **Legs (digitigrade Z)** | Thigh halfW **4**, shin halfW **2**; knee **≥11px** aft of hip; ankle **≥12px** forward of knee | **≥4px Void** in knee pocket — do not dilate closed |
| **Feet** | `clawFoot` **heavy: false**, spread **≥8px** | 3 talons + heel spur |
| **Gun arm** | Replace forearm stub with **≥14×8** gatling silhouette on mount `arm_fore` | Drum **r=4** under receiver |
| **Support arm** | Claw **≥5px** finger spread | Distinct from gun side |

**Class read at match:** Thin legs, forward head, one fat gun side, jet bumps under hips.

**Default preview weapons (hangar empty slots):** `autocannon` (arm), `null`, `mortar` (shoulder) — see §5.3.

### 3.3 Skirmisher — “Centurion” / balanced hunter

**Ref:** Mid-weight between predator and crimson; wolf-jaw optional.

| Region | Native (56×68) | Notes |
| --- | --- | --- |
| **Head** | **11×8** at **y = gy-62..gy-54** | Optional `jawTeeth` **4** wide |
| **Visor** | **8×2** at **y = gy-60** | |
| **Pauldrons** | **11×11** paint, steel trim, **≥2px** underhang Void | Asymmetric: gun-side pauldron **+2px** lower |
| **Torso** | **24×19** shell, chest vents **4** slats **8×1** | |
| **Legs** | Biped, knee forward (not digitigrade); halfW **4/3** | Knee guard plate **8×6** on front leg |
| **Feet** | `clawFoot heavy: true`, **11px** spread | |
| **Gun read** | M hardpoint weapon must add **≥12px** barrel extension beyond fist | Mag block **4×6** under receiver |

**Class read:** Symmetric shoulders, upright torso, visible knee caps, boxy feet.

### 3.4 Bulwark — “Warden” / pauldron fortress

**Ref primary:** `crimson-siege.png` (wide squat, sunk helm).

| Region | Native (68×80) | Notes |
| --- | --- | --- |
| **Pauldrons** | **18×16** each; outer lip extends **≥4px** beyond torso width | Void underhang **≥2px** row |
| **Head (sunk)** | **10×8** centered **cx..cx+10, gy-63..gy-55** inside pauldron gap | Dual visor **6×1** stacked **2px** apart |
| **Torso** | **28×20** paint shell; width **≥60%** of canvas | |
| **Legs** | Short: hipY **gy-20**; halfW **6/5**; **≤12px** shin length | Trunk — thigh dominates |
| **Feet** | **14×4** tread blocks, Void gaps at corners | No spindly claws |
| **Arms** | Upper arms **8×11** under pauldron lip | |

**Class read:** Widest mech; head is a **notch** between shoulders; legs short and thick.

### 3.5 Siege — “Bastion” / bunker knight

**Ref:** `crimson-siege.png` upper mass + deploy struts.

| Region | Native (80×92) | Notes |
| --- | --- | --- |
| **Shoulder tiers** | Lower pauldron **20×18**; upper shelf **14×6** at **y = gy-66** | Brass rivet row **≥4** dots |
| **Head** | **9×7** recessed; **y = gy-68** | Smallest head of all classes |
| **Visor** | Dual **5×1** slits | |
| **Torso** | **32×22** paint + **19×15** steel chest | Ammo drum **r=5** at **(cx-22, gy-46)** |
| **Legs** | halfW **7/6**; brass hydraulic **2px** lines on shin | |
| **Deploy** | Struts **3px** thick, **Void** between strut and leg | Only when `deployed` |
| **Shoulder weapons** | Dual L mounts must extend **≥18px** above head top native | |

**Class read:** Tallest/widest shoulder mass; head reads as **slot** between cannons; deploy = extra ground contact limbs.

---

## 4. Weapon overlay requirements

### 4.1 Family read (match + hangar)

| Family | Min baked silhouette tell | Native paint cues |
| --- | --- | --- |
| **Ballistic** | Brass tip **≥2px**; receiver block wider than barrel | Drum/disc for M/L; belt dots for L |
| **Energy** | Recessed aperture **1 red px** | Fin stacks **≥3** fins |
| **Missile** | **≥2** Void cell mouths | Pod rect **≥6×5** per cell |
| **Utility** | Powder Ash stencil face **≥4×2** | Box + dish tip |

### 4.2 Mount layout adjustments (`mountLayout.ts`)

| Class | Issue | Fix |
| --- | --- | --- |
| Scout | Shoulder mount too low/torso | Move `shoulder` to **y = h×0.30**, **x = cx+6** |
| Scout | `arm_fore` stub overlaps torso | **x = cx+10**, **y = h×0.44** — forward |
| Skirmisher | Gun arm same height as support | `arm_fore.y` **+4px** vs `arm_back` |
| Bulwark | L shoulder mount must sit on pauldron lip | **y = h×0.26** |
| Siege | Dual L shoulders need **±14px** horizontal separation | Second shoulder **x -= 12**, **y -= 6** |

### 4.3 `slotScale` floors (post-bake readable)

Increase minimums in `weaponPainter.ts`:

```ts
// Current → Spec minimum effective length at baked scale
S: 1.2 → 1.4  (autocannon stub ≥4px barrel)
M: 1.5 → 1.7
L: 1.8 → 2.0  (shoulder rail ≥10px on Scout)
```

### 4.4 Limb replacement rule

If hardpoint role is `arm_fore` and slot ≥ M:

- Paint weapon **instead of** forearm plate cluster (not on top of stub).
- Leave **shoulder socket** 4×4 steel visible.

---

## 5. Pixel-art production rules

### 5.1 Scales

| Context | Pixel height | Notes |
| --- | --- | --- |
| **Match collision (baked)** | Scout **26**, Skirmisher **32**, Bulwark **38**, Siege **44** | Author must preview this size every commit |
| **Native compose canvas** | Scout **48×60** … Siege **80×92** | Consider bumping Scout to **56×70** if landmarks still fail after silhouette pass |
| **Hangar display** | Integer upscale **≥2×**, `imageRendering: pixelated` | Use **baked** preview mode toggle for QA (see §6) |
| **Silhouette QA export** | Width **200px** height (art dir) | Black cutout screenshot test |

### 5.2 Tone / material caps

Per Neo Foundry `ART-DIRECTION.md` — enforce in `materials.ts` (Phase 1+):

- Armor slab: **≤3** tones (Plate Shade → Plate Mid → Plate Light).
- Outline: **2px Ink Void** `#0B0C0F` on bake.
- Accent / visor: Foundry Red `#E23D3D` only (no brass-primary / oxblood-primary ramps).
- **No dither** on mech albedo.
- Heat Amber for heat emissive only.

### 5.3 Default weapons for empty UI previews

When hangar/loadout/onboarding renders chassis **without** player weapons, use class **display loadouts** (visual only):

| Class | arm_fore | arm_back | shoulder |
| --- | --- | --- | --- |
| Scout S,S,M | `autocannon` | — | `mortar` |
| Skirmisher S,M,M | `autocannon` | `repair_kit` | `mortar` |
| Bulwark S,M,L | `autocannon` | `mortar` | `railgun` |
| Siege M,L,L | `mortar` | `railgun` | `railgun` |

Implement in `MechSilhouette` / `composeMechPixels` wrapper — **not** sim loadout.

### 5.4 Bake pipeline rules (keep)

1. `scaleNearest` to collision box (integer w/h).
2. `dilateOpaque(1)` — **after** silhouette landmarks verified; consider **dilate only legs/arms** if torso voids keep closing (future optimization).
3. `outlineFacetRim(1)` once — **remove** painter-time rim.
4. `fitScale = 1` after bake; textures uploaded with `nearest` (`texture.ts`).

### 5.5 Anti-patterns (reject in review)

- Plate stacks without prior silhouette.
- Features <2px native unless proven visible in baked PNG.
- Full-body team recolor.
- Cyan cockpit eyes.
- Soft blur / bilinear on mech textures.
- Hangar-only fixes without baked QA.

---

## 6. Acceptance criteria checklist

### 6.1 Mech — per class (baked collision size)

- [ ] **Black cutout test** at 200px width: class identifiable by silhouette alone.
- [ ] **Match zoom (~26px Scout height):** head, legs, feet, gun side identifiable in ≤1s glance test.
- [ ] **Visor Slit** visible on all classes (≥2 horizontal Foundry Red pixels on Scout baked).
- [ ] **Foundry Red accent** visible on at least one joint / muzzle / stencil per class (not brass-primary).
- [ ] **Scout:** digitigrade Z-leg or clear knee-forward asymmetry vs Skirmisher.
- [ ] **Bulwark:** widest pauldron span ≥1.25× Skirmisher width baked.
- [ ] **Siege:** shoulder mass extends above head bbox; deploy struts visible when deployed.
- [ ] **Weapons:** default display loadout shows family-readable gun mass in hangar **and** match.
- [ ] **Destroyed:** section `breakLine` removes landmark; wrecked uses charred ramp, visor dark.
- [ ] **Nearest-neighbor + integer snap** verified (`MechSprite` positions rounded).

### 6.2 Hangar full-res

- [ ] Hangar mech at **260px** matches Neo Foundry ref **composition** (gun dominates one side, thick ink outline, flat ≤3-tone panels, foundry-red accents).
- [ ] Heat glow additive on vents/visor only — no whole-body bloom.
- [ ] Barrel blitted at aim pivot for static pose matches turret mount in match.

### 6.3 Map / terrain

- [ ] Horizon Powder Ash band visible; mech Void outline separates from dirt at feet.
- [ ] Crater exposes **deep** stratum color within 1 frame of carve.
- [ ] Scrap tiles show Foundry Red / dark scrap fleck at least 1/20 visible pixels in scrap regions (Phase 3 retune).
- [ ] First-shot debris uses material-appropriate Powder Ash on dirt (VFX smoke + particles).
- [ ] Screenshot test (HUD cropped): industrial battlefield, not generic green/brown.

### 6.4 Regression tests (`compose.test.ts` + new)

- [ ] Existing bake Void/Facet ratio test passes.
- [ ] **New:** baked Scout silhouette has ≥N separated opaque components (head/torso/legs/gun).
- [ ] **New:** baked visor pixel count ≥2 for each class.
- [ ] **New:** `paintChassis` does not call `outlineFacetRim` (single rim in bake only).

---

## 7. Priority order

### P0 — Blockers (ship gate)

1. **Silhouette-first rewrite** of all four `paint*` functions — macro landmarks before plates (`chassisPainter.ts`).
2. **Remove double rim**; verify dilate doesn't fill knee/visor voids (`chassisPainter.ts`, `bake.ts`).
3. **Default display loadouts** for UI previews + ensure match always renders equipped weapons (`mech.tsx`, `weaponPainter.ts`).
4. **Weapon mount/layout + slotScale** so guns replace forearms and dominate silhouette (`mountLayout.ts`, `weaponPainter.ts`).
5. **Baked-size QA harness** — script or test exporting 26/32/38/44px PNGs for visual diff (`compose.test.ts` or `tools/`).

### P1 — High polish

6. Scout digitigrade Z-leg void preservation (selective dilate or pre-bake landmark mask).
7. Siege ammo drum + shoulder tier separation (`paintSiege`).
8. Bulwark pauldron overhang + sunk helm scaling (`paintBulwark`).
9. Terrain ground-contact Powder Ash bias (`terrainShader.ts` + optional `palette.ts` tweak).
10. Hangar **baked preview toggle** for parity debugging (`mech.tsx`).

### P2 — Nice to have

11. Bump `CHASSIS_PIXEL_SIZE` if P0 insufficient (+16% canvas).
12. Spawn concrete aprons in map content.
13. Section-destruction progressive sprites (torso half-break landmarks).
14. Match shadow ellipse tune for foot contact (`MechSprite.ts`).

---

## 8. Implementation file map

| Priority | File | Action |
| --- | --- | --- |
| P0 | `packages/client/src/render/pixel/chassisPainter.ts` | Silhouette-first landmarks; fix Scout torso visor bug; class differentiation |
| P0 | `packages/client/src/render/pixel/weaponPainter.ts` | slotScale floors; arm replacement; larger L/M silhouettes |
| P0 | `packages/client/src/render/pixel/mountLayout.ts` | Reposition mounts per §4.2 |
| P0 | `packages/client/src/screens/_ui/mech.tsx` | Default display loadouts; optional baked preview |
| P0 | `packages/client/src/render/pixel/compose.test.ts` | Silhouette pixel assertions |
| P0 | `packages/client/src/render/pixel/bake.ts` | Rim-only-here; document dilate policy |
| P1 | `packages/client/src/render/terrain/terrainShader.ts` | Surface dust / seam damp near depth≤4 |
| P1 | `packages/client/src/render/palette.ts` | Optional dirt edge tweak |
| P2 | `packages/client/src/render/pixel/types.ts` | Optional canvas size bump |
| Ref | `packages/client/public/art/refs/*.png` | Side-by-side diff during loop |
| Legacy | `packages/client/src/render/mech/silhouettes.ts` | Polygon proportions reference only — do not revert |

---

## 9. Visual / sim issues noted (parent agent — separate track)

These were observed in code review and may relate to “breaks on first shot” — **not fixed by art alone**:

- `PlayScreen` requires at least one weapon in loadout — verify player draft before match start.
- `MechSprite.rebuild` on pose change during walk — ensure sim movement doesn't trigger excessive rebuilds (perf, not art).
- Terrain settle mirror in `TerrainLayer` — presentation should match sim crater on first impact (verify event wiring).
- Barrel `worldMount.length` carried from pre-bake compose while texture is baked — confirm turret aim origin aligns after silhouette changes (`MechSprite.ts`).

---

## 10. Loop workflow (parent agent)

1. Implement **one class** (start **Scout**) to P0 checklist.
2. Export baked PNG at collision height; compare to ref side-by-side.
3. Run `compose.test.ts` + new silhouette tests.
4. Repeat Skirmisher → Bulwark → Siege.
5. Tune weapons/mounts globally.
6. Terrain P1 pass.
7. Full screenshot test per `ART-DIRECTION.md` §7.

**Done when:** A non-artist identifies “robot with gun” at Scout 26px height in under 1 second, and hangar at 260px matches ref composition language.
