# Mech Siege — Art Direction

**Aesthetic codename:** Neo Foundry
**Canon:** the painted refs in `packages/client/public/art/refs/neo-foundry-*.png`.
**Superseded:** "sticker-mech" (flat ≤3-tone slabs, hard `4px 4px 0` shadows, amber-as-heat-only) and, before it, Oxblood Foundry. Both are history — do not restore them.

> **The refs win.** This document used to mandate flat ≤3-tone sticker art with no gradients and no soft shading, while the reference screens it pointed at were painted illustrations with dozens of tones, ambient occlusion and rim light. Those two things could never both be satisfied, and the UI drifted for as long as the contradiction stood. The refs are now the standard; this file describes them rather than arguing with them.

GDD §9 still holds where it is about *reading*, not *rendering*: silhouette first, heat readable on the hull, terrain that accumulates crater history.

---

## 1. Thesis

Mech Siege is **painted industrial war**: inked, weathered mechs in cold foundry bays, rendered like a graphic novel rather than a pixel toy. Armour is painted steel with real shading and a hard black outline. The world is warm near-black, oxidised red, and powder ash. UI is heavy chamfered plate over that same near-black, with condensed uppercase headers and every number set in a squarish mono.

Never neon nightclub, never purple-on-black AI-default sci-fi, never cream pastoral, never soft PBR chrome.

---

## 2. Palette

Every value below is **sampled from the refs** — the modal colour of a flat fill region, not chosen by eye. `packages/client/src/styles/tokens.css` is the implementation and carries the same numbers. **If you change one, re-sample the ref first.**

### Surfaces

| Name | Hex | Role |
| --- | --- | --- |
| Void | `#000000` | Page ground. The refs really are this black. |
| Hull | `#010101` | Panel header bands, deep frame interiors |
| Plate deep | `#060707` | Recessed wells, inputs |
| Plate | `#090A0A` | Default panel body |
| Plate warm | `#14140F` | Weapon card body (olive-black) |
| Plate hi | `#181816` | Raised / alternating rows |
| Plate steel | `#3D3C38` | Painted steel button face |
| Ink line | `#000000` | Outer stroke on every panel — **true black, never a grey border** |

### Signal

| Name | Hex | Role |
| --- | --- | --- |
| Foundry Red | `#AE1207` | Primary accent — oxidised, not a bright signal red |
| Foundry hi / deep | `#CC2314` / `#7A0C04` | Lit edge / pressed |
| Foundry wash | `#8A241C` | Warning bar fill |
| Amber | `#BF7320` | **Selection and primary CTA** |
| Amber hi | `#E5A33D` | Active chassis row, lit button face |
| Energy teal | `#19635A` | Energy weapon family |
| Missile | `#B94534` | Missile weapon family |
| Bone | `#918D8A` | Secondary label text |
| Powder ash | `#DCD5BE` | Primary light text, horizon haze |

### World

| Name | Hex | Role |
| --- | --- | --- |
| Sky top | `#242E34` | Cold upper sky |
| Sky horizon | `#DCD5BE` | Bright ash horizon band |
| Menu sky | `#41474B` | Main-menu overcast |

**Amber is no longer heat-only.** The hangar ref puts amber on the active chassis row and on DEPLOY. Heat still uses the amber→ember→white ramp, but amber in chrome is now legitimate and carries selection.

---

## 3. Rendering rules

The old hard pixel rules are replaced by these:

| Rule | Spec |
| --- | --- |
| Shading | **Painted.** Real tone ramps, ambient occlusion in the cavities, a warm top light. No tone cap. |
| Outline | Hard near-black exterior outline on mechs and weapons. This is what keeps it graphic rather than muddy. |
| Light | One key from the top, slightly left. Consistent across all chassis and weapon art. |
| Weathering | Paint chips, soot around muzzles and vents, scratches following plate grain, stencil numbers. Wear, not rust gradients. |
| Emissive | Sparse. A red visor slit, a few panel strips. One hot point per mech, not a light show. |
| Match scale | Mechs stay **tiny on a large map**; the match camera stays whole-map. Do not zoom to enlarge. |
| Anti-aliasing | Fine on painted art. Do not soft-blur silhouettes into the background. |

---

## 4. Chassis silhouette thesis

Unchanged — this part of the old doc was right. Readable as a black cutout at match scale and in hangar close-ups. Detail is *shape*, not texture.

| Class | Silhouette thesis | Read-at-distance tells |
| --- | --- | --- |
| **Scout** | Lean predator. Digitigrade, long shin, narrow torso, high CoM. | Thin legs, antenna whip, under-hip jets, clawed feet |
| **Skirmisher** | Balanced biped hunter. Clear gun-arm vs support-arm. | Visible ammo feed; stance ready to brace |
| **Bulwark** | Wide squat fortress. Overhanging pauldrons dominate width. | Shoulder shelves first; trunk legs |
| **Siege** | Top-heavy bunker. Tiny recessed helm, tiered shoulders. | Cannon mass above eye line; radiator stack |

Every chassis has a **horizontal red visor slit**. That is the face.

---

## 5. Weapon families

| Family | Form language | Card colour |
| --- | --- | --- |
| **Ballistic** | Boxy receivers, multi-barrel rotaries, visible mags and drums | Amber `#BF7320` |
| **Energy** | Recessed lens in a finned heat-sink housing | Teal `#19635A` |
| **Missile** | Rectangular cell pods, exhaust bells, stub fins | Missile red `#B94534` |
| **Utility** | Canisters, dishes, projectors, winch spools | Olive `#6A6F5C` |

Family must read before the specific gun name. Keep the procedural `compose → bake → MechSprite` path and modular hardpoints for the *match* renderer — the painted art is for menu screens.

---

## 6. UI chrome — Foundry Terminal

Owned by `styles/tokens.css`, `styles/foundry.css` (the shape vocabulary) and `styles/screens-neo.css` (per-screen layouts). Components in `screens/_ui/foundry.tsx`.

| Rule | Spec |
| --- | --- |
| Panel frame | Chamfered corners on a **2px true-black** outer stroke, fill inset inside it. Use `.nf-panel`, not `border`. |
| Depth | A hard black seat plus a narrow ambient pool. No glass blur, no coloured glow. |
| Ground | Flat near-black with a corner vignette. **No glowing grid, no coloured wash** — that is what made earlier passes read as a generic dark dashboard. |
| Steel | Painted top highlight → face → bottom shade on anything that reads as metal. |
| Type | Poster = **Anton**. Headers/buttons = **Saira Condensed** 600/700 uppercase, open tracking. Prose = **Barlow Condensed**. **Every number = Azeret Mono, tabular.** |
| Fonts | Bundled via `@fontsource` in `main.tsx`. Never CDN-linked — the refs' voice must survive offline and first paint. |

---

## 7. Assets — `public/art/neo/`

**Everything in that directory is a placeholder sliced out of the refs.** The refs were painted as finished screens, so some crops carry the concept's own baked-in labels and callout chips. `screens/_ui/art.ts` is the manifest and documents the contract final art must meet.

| Asset | Size | Notes |
| --- | --- | --- |
| `bay-<chassisId>.png` | 776×816 | Bay interior + mech. **Has the ref's own hardpoint chips painted in.** |
| `chassis-<id>.png` | 62×62 | Black silhouette, alpha-keyed off the ref's row fills |
| `wpn-<weaponId>.png` | 224×84 | Transparent, trimmed, centred. One per weapon, all thirteen. |
| `menu-scene.png` | 791×1024 | Right of x=745 in the menu ref — no baked title or plates |

### Weapon icons

All thirteen weapons have their own icon — nine from the loadout ref's card grid, four more from the hangar ref's right-hand LOADOUT panel. They are generated by **`tools/art/build-weapon-icons.mjs`**, which for each icon:

1. crops it out of a ref,
2. **flood-fills the painted card background away from the border** — connectivity is what makes this safe, since the fill can only reach the weapon's dark ink outline from outside and stops against the lit body behind it, where a plain luminance key would punch holes straight through the weapon's own shadows,
3. dilates 1px to restore the outline ring the fill nibbles,
4. drops isolated specks, then trims to the alpha bounding box,
5. fits the result to the shared 224×84 canvas.

Steps 3–5 are what make icons from three different source scales read at the same visual weight. Playwright is deliberately **not** a repo dependency — the script prints its own install line.

Final art can skip all of this: ship 224×84 transparent PNGs at the same paths, barrel pointing right, lit from top-left.

Known placeholder debts, worst first:

1. **Only two bays exist.** Bulwark and Siege reuse the Skirmisher and Scout bays. Most visible gap in the build.
2. **Baked-in chips.** Because `bay-*.png` already contains painted TURRET / UTILITY / PRIMARY / MOBILITY chips, the hangar draws **no live callouts over the mech** — they would double up, and `object-fit: cover` means live chips can never reliably register with painted ones. The right-hand LOADOUT panel is the interactive hardpoint UI instead. Once final art ships a chip-free bay render, re-enable the callouts (`.nf-callout` is already built).
3. **Weapon icons are recognisable but not bespoke.** Each weapon has a distinct icon chosen for its form language, but they come from a pool the refs painted for other guns — `wpn-lrm20` standing in for `emp_burst` reads as an emitter array, not an EMP specifically.

---

## 7b. The match view — `neo-foundry-battle-tiny.png`

The battle refs disagree with each other: `battle-scale` has a MATCH / UNIT STATUS / WEAPONS / SYSTEMS / DATA rail and unit nameplates; `battle-tiny` has a `> TURN / > UNIT / > WEAPON / > FIRE / > INFO` rail, a wind strip and a power scale. **`battle-tiny` is canon** — it matches the GDD's tiny-mechs-on-a-large-map framing, and its controls are the ones the game actually has.

| Layer | Direction |
| --- | --- |
| **Sky** | Cool blue-grey `#687B8A` at the zenith washing to a near-white `#CFD6D9` at the horizon. That horizon brightness is load-bearing: it is the only thing making near-black mechs read at match scale. Cloud shelves are horizontal — the gradient texture is 4px wide and stretched, so anything else smears. |
| **Ruins** | **Pale, not dark.** Hazy light silhouettes a shade under the sky. Drawn as *architecture* — rectangular blocks on a shared ground line, with sparse chimneys and lattice masts — not as a wavy roofline with stacks glued on. Buildings have vertical sides; hills don't. |
| **Mid-ground** | A receding plain banded darker with depth, meeting the terrain. A single flat slab from skyline to canvas bottom turns everything the terrain doesn't cover into uniform fog. |
| **Terrain** | Warm near-black ash. The lit face sits around `#625747`, the mass at `#2E2C29`, shadow to near-black. Edge highlights stay *inside* the earth ramp — a near-white `edge` puts bright tan piping along every surface, which was the loudest wrong note in the old match view. |
| **HUD** | Quieter than it looks: near-black panels on warm `#201F1B` chrome, **one amber accent per panel** (the value that matters), everything else dim bone mono. Reading it as "an amber HUD" and gilding every row is how you lose it. |
| **Meters** | Always discrete cells, never a continuous bar. Heat fills amber, armour bone, spent cells stay as empty outlines. |

Owned by `styles/battle-neo.css` (`hud2-*`), `render/background.ts` (sky, skyline, plain) and the `SKY` / `MATERIALS` tables in `render/palette.ts`.

### The per-mech status overlay

`MechSprite.updateHeatBar` draws heat and section damage above each unit. Two rules keep it from swamping the mech it describes:

1. **Size it off the chassis**, never a constant. It was a flat `40px` for every frame — nearly twice a Scout's 22px collision box — and `uiScale` (which counter-scales against camera zoom to stay legible) then multiplied it by up to 1.6 while the mech itself shrank. The result read as a grey plank floating over the unit, and the three "blocks" people saw were the bar's own black backing sliced up by its two white band ticks, showing through because a cool mech has no fill.
2. **Draw nothing unless there is something to say.** A mech at zero heat and full armour shows no chrome at all, because `battle-tiny`'s mechs are clean silhouettes. Clutter appears exactly when the player needs it — which is also the only time they will read it.

The band ticks are gone: at 3px tall they read as breaks in the bar rather than thresholds, and the rail's cell meter carries the bands properly.

**Known defects in the match view, worst first:**

1. **No unit nameplates.** `battle-scale` tags each mech with a name and caret, and at match scale the board genuinely needs them. Wiring them needs a per-frame world→screen callback out of `MatchRenderer` (the camera already has `worldToScreenX/Y`; the renderer exposes no frame hook). Not attempted — a half-wired overlay is worse than none.
2. **Terrain strata band too regularly**, reading as horizontal stripes rather than geology.

---

## 8. Signature element (screenshot test)

**Crop the UI. Still Mech Siege if you see:**

> An inked, weathered, **painted** mech with a red visor slit standing in a cold industrial bay or on powder-ash terrain, under a slate→ash sky, in warm near-black with oxidised red.

**With UI visible:** chamfered black-stroked plates on near-black, amber selection, condensed uppercase headers, mono numbers.

---

## 9. Anti-patterns

| Do not | Why |
| --- | --- |
| Grey `border` on panels | The refs stroke in true black; grey borders read as generic dark-mode |
| A glowing grid or coloured wash on the page ground | Competes with the art; this is the single biggest regression risk |
| Bright panel fills | Contrast comes from header bands and art, not from lifting the panels |
| Numbers in a proportional face | Every number in the refs is mono and tabular |
| Purple-on-black "AI default" sci-fi | Explicitly banned |
| Cream backgrounds + terracotta accents | Explicitly banned pastoral pack |
| Rainbow / multi-hue neon trails | Fights the visor slit as the only hot point |
| Zooming the match camera to enlarge mechs | Canon is tiny-on-large-map |
| Replacing compose→bake→MechSprite with stock robot packs | Breaks modular hardpoints |
| Anime faceplates, cute eyes | Wrong tone |
| Team colour as full-body paint | Accent strips only |
| Reverting to flat ≤3-tone sticker art | Superseded; the refs are painted |

---

## 10. Implementer checklist

- [ ] Class readable as a silhouette at match (tiny) and hangar scale
- [ ] Colours sampled from the refs, not eyeballed; `tokens.css` unchanged or re-sampled
- [ ] Panels use `.nf-panel` (chamfer + true-black stroke), not `border`
- [ ] Every number in `--f-data`, tabular
- [ ] Page ground stays flat near-black + vignette
- [ ] Red visor slit present and small
- [ ] Match camera remains whole-map
- [ ] Heat emissive still readable when hot (vents, not whole-body tint)
- [ ] Modular hardpoints + compose→bake→MechSprite preserved for the match renderer
- [ ] Passes the screenshot test with HUD cropped

---

## 11. Code touchpoints

| File | Owns |
| --- | --- |
| `packages/client/src/styles/tokens.css` | Ref-sampled palette, type stack, structure tokens |
| `packages/client/src/styles/foundry.css` | Chrome vocabulary (`nf-*`): panels, buttons, stat rows, weapon cards |
| `packages/client/src/styles/screens-neo.css` | Per-screen layouts traced from the refs |
| `packages/client/src/screens/_ui/foundry.tsx` | React half of the chrome vocabulary |
| `packages/client/src/screens/_ui/art.ts` | Asset manifest + placeholder debts |
| `packages/client/src/render/palette.ts` | World/sky/terrain/mech/VFX packed colours |
| `packages/client/src/render/mech/*` | Procedural compose → bake → MechSprite (match renderer) |
| `packages/client/public/art/refs/neo-foundry-*.png` | **Canonical refs** |
| `packages/client/public/art/neo/*.png` | Placeholder crops of the above |

`styles/screens.css` and `screens/_ui/kit.tsx` still drive the screens that have not been art-directed yet (play, lobby, match, results, settings, leaderboard, proving grounds). Mixing them with `nf-*` makes it impossible to tell which rules are canon — port a screen wholesale or leave it alone.
